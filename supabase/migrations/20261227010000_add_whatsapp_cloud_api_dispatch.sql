-- OFFFEED WhatsApp Cloud API queue.
-- Customer consent is explicit and separate from email/push preferences.
-- The Cloudflare Worker is the only dispatcher; Meta credentials stay in Worker secrets.

CREATE TABLE IF NOT EXISTS public.customer_whatsapp_preferences (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  phone_e164 text NOT NULL CHECK (phone_e164 ~ '^\\+[1-9][0-9]{7,14}$'),
  opted_in boolean NOT NULL DEFAULT false,
  opted_in_at timestamptz,
  opted_out_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((opted_in = false) OR opted_in_at IS NOT NULL)
);

CREATE TABLE IF NOT EXISTS public.offfeed_whatsapp_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  notification_id uuid NOT NULL UNIQUE REFERENCES public.customer_notifications(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  phone_e164 text NOT NULL CHECK (phone_e164 ~ '^\\+[1-9][0-9]{7,14}$'),
  title text NOT NULL,
  body text NOT NULL,
  destination_url text NOT NULL DEFAULT 'https://offfeed018.lovable.app/notifications',
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','processing','sent','failed','cancelled')),
  attempts integer NOT NULL DEFAULT 0,
  claimed_at timestamptz,
  provider_message_id text,
  provider_status text,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz
);
CREATE INDEX IF NOT EXISTS offfeed_whatsapp_jobs_due_idx
  ON public.offfeed_whatsapp_jobs(status, created_at)
  WHERE status IN ('pending','processing');

ALTER TABLE public.customer_whatsapp_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.offfeed_whatsapp_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.offfeed_whatsapp_jobs FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Customers manage own WhatsApp preferences" ON public.customer_whatsapp_preferences;
CREATE POLICY "Customers manage own WhatsApp preferences"
  ON public.customer_whatsapp_preferences FOR ALL TO authenticated
  USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());
REVOKE ALL ON public.offfeed_whatsapp_jobs FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.offfeed_whatsapp_jobs TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.customer_whatsapp_preferences TO authenticated;
REVOKE ALL ON public.customer_whatsapp_preferences FROM anon;

CREATE OR REPLACE FUNCTION public.enqueue_offfeed_whatsapp_notification()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  preference public.customer_whatsapp_preferences%ROWTYPE;
  account_kind text;
BEGIN
  SELECT account_type INTO account_kind
  FROM public.customer_notification_preferences
  WHERE user_id = NEW.user_id;

  IF coalesce(account_kind, 'customer') <> 'customer' THEN
    RETURN NEW;
  END IF;

  SELECT * INTO preference
  FROM public.customer_whatsapp_preferences
  WHERE user_id = NEW.user_id AND opted_in = true AND opted_in_at IS NOT NULL;

  IF NOT FOUND THEN
    RETURN NEW;
  END IF;

  INSERT INTO public.offfeed_whatsapp_jobs(
    notification_id, user_id, phone_e164, title, body, destination_url
  )
  VALUES (
    NEW.id, NEW.user_id, preference.phone_e164, NEW.title, NEW.body,
    coalesce(NEW.data->>'url', 'https://offfeed018.lovable.app/notifications')
  )
  ON CONFLICT (notification_id) DO NOTHING;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS customer_notifications_enqueue_whatsapp ON public.customer_notifications;
CREATE TRIGGER customer_notifications_enqueue_whatsapp
AFTER INSERT ON public.customer_notifications
FOR EACH ROW EXECUTE FUNCTION public.enqueue_offfeed_whatsapp_notification();

CREATE OR REPLACE FUNCTION public.offfeed_claim_whatsapp_jobs(
  p_worker_secret text,
  p_limit integer DEFAULT 10
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE v_jobs jsonb;
BEGIN
  PERFORM public.offfeed_assert_worker_secret(p_worker_secret);
  WITH due AS (
    SELECT j.id
    FROM public.offfeed_whatsapp_jobs j
    JOIN public.customer_whatsapp_preferences p
      ON p.user_id = j.user_id AND p.opted_in = true
    WHERE (j.status = 'pending' AND j.attempts < 5)
       OR (j.status = 'processing' AND j.claimed_at < now() - interval '10 minutes' AND j.attempts < 5)
    ORDER BY j.created_at
    FOR UPDATE OF j SKIP LOCKED
    LIMIT greatest(1, least(coalesce(p_limit, 10), 25))
  ),
  claimed AS (
    UPDATE public.offfeed_whatsapp_jobs j
       SET status = 'processing', attempts = j.attempts + 1, claimed_at = now()
      FROM due WHERE j.id = due.id
    RETURNING j.*
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'job_id', c.id,
    'phone_number', c.phone_e164,
    'title', c.title,
    'body', c.body,
    'destination_url', c.destination_url
  )), '[]'::jsonb)
  INTO v_jobs FROM claimed c;
  RETURN v_jobs;
END;
$$;

CREATE OR REPLACE FUNCTION public.offfeed_finish_whatsapp_job(
  p_worker_secret text,
  p_job_id uuid,
  p_status text,
  p_provider_message_id text DEFAULT NULL,
  p_error text DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM public.offfeed_assert_worker_secret(p_worker_secret);
  IF p_status NOT IN ('sent','failed','cancelled') THEN
    RAISE EXCEPTION 'Invalid WhatsApp job status.';
  END IF;
  UPDATE public.offfeed_whatsapp_jobs
     SET status = p_status,
         provider_message_id = coalesce(p_provider_message_id, provider_message_id),
         last_error = left(p_error, 1000),
         sent_at = CASE WHEN p_status = 'sent' THEN now() ELSE sent_at END,
         claimed_at = NULL
   WHERE id = p_job_id AND status = 'processing';
  RETURN FOUND;
END;
$$;

CREATE OR REPLACE FUNCTION public.offfeed_whatsapp_opt_out(
  p_worker_secret text,
  p_phone_e164 text
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE v_count integer;
BEGIN
  PERFORM public.offfeed_assert_worker_secret(p_worker_secret);
  UPDATE public.customer_whatsapp_preferences
     SET opted_in = false, opted_out_at = now(), updated_at = now()
   WHERE phone_e164 = p_phone_e164 AND opted_in = true;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  UPDATE public.offfeed_whatsapp_jobs
     SET status = 'cancelled', claimed_at = NULL, last_error = 'Recipient opted out.'
   WHERE phone_e164 = p_phone_e164 AND status IN ('pending','processing');
  RETURN v_count;
END;
$$;

CREATE OR REPLACE FUNCTION public.offfeed_update_whatsapp_delivery(
  p_worker_secret text,
  p_provider_message_id text,
  p_provider_status text,
  p_error text DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM public.offfeed_assert_worker_secret(p_worker_secret);
  IF p_provider_status NOT IN ('sent','delivered','read','failed') THEN
    RAISE EXCEPTION 'Invalid WhatsApp delivery status.';
  END IF;
  UPDATE public.offfeed_whatsapp_jobs
     SET provider_status = p_provider_status,
         last_error = coalesce(left(p_error, 1000), last_error)
   WHERE provider_message_id = p_provider_message_id;
  RETURN FOUND;
END;
$$;

REVOKE ALL ON FUNCTION public.offfeed_claim_whatsapp_jobs(text, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.offfeed_finish_whatsapp_job(text, uuid, text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.offfeed_whatsapp_opt_out(text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.offfeed_update_whatsapp_delivery(text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.offfeed_claim_whatsapp_jobs(text, integer) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.offfeed_finish_whatsapp_job(text, uuid, text, text, text) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.offfeed_whatsapp_opt_out(text, text) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.offfeed_update_whatsapp_delivery(text, text, text, text) TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.offfeed_whatsapp_can_send(
  p_worker_secret text,
  p_job_id uuid
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM public.offfeed_assert_worker_secret(p_worker_secret);
  RETURN EXISTS (
    SELECT 1
    FROM public.offfeed_whatsapp_jobs j
    JOIN public.customer_whatsapp_preferences p ON p.user_id = j.user_id
    WHERE j.id = p_job_id
      AND j.status = 'processing'
      AND p.opted_in = true
      AND p.opted_in_at IS NOT NULL
  );
END;
$$;
REVOKE ALL ON FUNCTION public.offfeed_whatsapp_can_send(text, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.offfeed_whatsapp_can_send(text, uuid) TO anon, authenticated, service_role;

-- Queue browser push for every new OFFFEED inbox notification when the recipient
-- has explicitly enabled push and has at least one registered browser subscription.
-- Cloudflare Worker calls the RPC functions below using the public anon key plus
-- a shared secret stored in Supabase Vault and Cloudflare Worker secrets.

CREATE TABLE IF NOT EXISTS public.offfeed_push_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  notification_id uuid NOT NULL UNIQUE REFERENCES public.customer_notifications(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  title text NOT NULL,
  body text NOT NULL,
  data jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','processing','sent','failed')),
  attempts integer NOT NULL DEFAULT 0,
  claimed_at timestamptz,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz
);

CREATE INDEX IF NOT EXISTS offfeed_push_jobs_due_idx
  ON public.offfeed_push_jobs(status, created_at)
  WHERE status IN ('pending','processing');

ALTER TABLE public.offfeed_push_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.offfeed_push_jobs FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.offfeed_push_jobs FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.offfeed_push_jobs TO service_role;

CREATE OR REPLACE FUNCTION public.enqueue_offfeed_browser_push()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.notification_type NOT IN ('sale_started','sale_reminder','sale_ending_soon') AND EXISTS (
    SELECT 1
    FROM public.customer_notification_preferences p
    JOIN public.customer_push_subscriptions s ON s.user_id = p.user_id
    WHERE p.user_id = NEW.user_id
      AND p.push_enabled = true
  ) THEN
    INSERT INTO public.offfeed_push_jobs(notification_id,user_id,title,body,data)
    VALUES (NEW.id,NEW.user_id,NEW.title,NEW.body,coalesce(NEW.data,'{}'::jsonb))
    ON CONFLICT (notification_id) DO NOTHING;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS customer_notifications_enqueue_browser_push ON public.customer_notifications;
CREATE TRIGGER customer_notifications_enqueue_browser_push
AFTER INSERT ON public.customer_notifications
FOR EACH ROW EXECUTE FUNCTION public.enqueue_offfeed_browser_push();

-- Verify the worker secret against Supabase Vault. Store a secret named
-- 'offfeed_worker_secret' in Vault and the identical value as Cloudflare's
-- OFFFEED_WORKER_SECRET. The secret itself is never stored in this migration.
CREATE OR REPLACE FUNCTION public.offfeed_assert_worker_secret(p_worker_secret text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, vault
AS $$
DECLARE expected_secret text;
BEGIN
  SELECT decrypted_secret INTO expected_secret
  FROM vault.decrypted_secrets
  WHERE name = 'offfeed_worker_secret'
  LIMIT 1;
  IF expected_secret IS NULL OR p_worker_secret IS NULL
     OR p_worker_secret <> expected_secret THEN
    RAISE EXCEPTION 'Unauthorized notification worker';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.offfeed_claim_push_jobs(
  p_worker_secret text,
  p_limit integer DEFAULT 10
)
RETURNS TABLE (
  job_id uuid,
  notification_id uuid,
  title text,
  body text,
  data jsonb,
  subscriptions jsonb
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM public.offfeed_assert_worker_secret(p_worker_secret);
  RETURN QUERY
  WITH due AS (
    SELECT j.id
    FROM public.offfeed_push_jobs j
    WHERE (j.status = 'pending')
       OR (j.status = 'processing' AND j.claimed_at < now() - interval '10 minutes')
    ORDER BY j.created_at
    FOR UPDATE SKIP LOCKED
    LIMIT greatest(1,least(coalesce(p_limit,10),50))
  ), claimed AS (
    UPDATE public.offfeed_push_jobs j
    SET status = 'processing', attempts = j.attempts + 1, claimed_at = now()
    FROM due
    WHERE j.id = due.id
    RETURNING j.*
  )
  SELECT c.id, c.notification_id, c.title, c.body, c.data,
    coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'endpoint',s.endpoint,'p256dh',s.p256dh,'auth',s.auth
      ))
      FROM public.customer_push_subscriptions s
      WHERE s.user_id = c.user_id
    ), '[]'::jsonb)
  FROM claimed c;
END;
$$;

CREATE OR REPLACE FUNCTION public.offfeed_finish_push_job(
  p_worker_secret text,
  p_job_id uuid,
  p_success boolean,
  p_error text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM public.offfeed_assert_worker_secret(p_worker_secret);
  UPDATE public.offfeed_push_jobs
  SET status = CASE WHEN p_success THEN 'sent' ELSE 'failed' END,
      sent_at = CASE WHEN p_success THEN now() ELSE NULL END,
      last_error = CASE WHEN p_success THEN NULL ELSE left(coalesce(p_error,'Push delivery failed'),900) END,
      claimed_at = NULL
  WHERE id = p_job_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.offfeed_remove_push_subscription(
  p_worker_secret text,
  p_endpoint text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM public.offfeed_assert_worker_secret(p_worker_secret);
  DELETE FROM public.customer_push_subscriptions WHERE endpoint = p_endpoint;
END;
$$;

REVOKE ALL ON FUNCTION public.offfeed_assert_worker_secret(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.offfeed_claim_push_jobs(text,integer) FROM PUBLIC, authenticated;
REVOKE ALL ON FUNCTION public.offfeed_finish_push_job(text,uuid,boolean,text) FROM PUBLIC, authenticated;
REVOKE ALL ON FUNCTION public.offfeed_remove_push_subscription(text,text) FROM PUBLIC, authenticated;
GRANT EXECUTE ON FUNCTION public.offfeed_claim_push_jobs(text,integer) TO anon, service_role;
GRANT EXECUTE ON FUNCTION public.offfeed_finish_push_job(text,uuid,boolean,text) TO anon, service_role;
GRANT EXECUTE ON FUNCTION public.offfeed_remove_push_subscription(text,text) TO anon, service_role;

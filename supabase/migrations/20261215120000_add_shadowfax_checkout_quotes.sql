-- Persist server-verified Shadowfax quotes on the prepaid checkout session.
-- Shipping is quoted server-side; callers cannot choose the amount charged.
ALTER TABLE public.offfeed_payment_sessions
  ADD COLUMN IF NOT EXISTS shipping_amount_paise bigint NOT NULL DEFAULT 0
    CHECK (shipping_amount_paise >= 0),
  ADD COLUMN IF NOT EXISTS shipping_quotes jsonb NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(shipping_quotes) = 'array');

CREATE OR REPLACE FUNCTION public.apply_offfeed_shipping_quote(
  p_session_id uuid,
  p_shipping_amount_paise bigint,
  p_shipping_quotes jsonb
)
RETURNS TABLE(amount_paise bigint)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  session_row public.offfeed_payment_sessions%ROWTYPE;
  product_amount bigint;
BEGIN
  IF p_shipping_amount_paise IS NULL OR p_shipping_amount_paise < 0 THEN
    RAISE EXCEPTION 'Shipping quote is invalid.';
  END IF;
  IF jsonb_typeof(p_shipping_quotes) IS DISTINCT FROM 'array'
     OR jsonb_array_length(p_shipping_quotes) NOT BETWEEN 1 AND 20 THEN
    RAISE EXCEPTION 'Shipping quote details are missing.';
  END IF;

  SELECT * INTO session_row
    FROM public.offfeed_payment_sessions
   WHERE id = p_session_id
   FOR UPDATE;
  IF NOT FOUND OR session_row.status <> 'created' OR session_row.expires_at <= now() THEN
    RAISE EXCEPTION 'Checkout session is no longer available.';
  END IF;

  product_amount := session_row.amount_paise - session_row.shipping_amount_paise;
  IF product_amount <= 0 THEN RAISE EXCEPTION 'Checkout amount is invalid.'; END IF;

  UPDATE public.offfeed_payment_sessions
     SET shipping_amount_paise = p_shipping_amount_paise,
         shipping_quotes = p_shipping_quotes,
         amount_paise = product_amount + p_shipping_amount_paise
   WHERE id = p_session_id
   RETURNING public.offfeed_payment_sessions.amount_paise INTO amount_paise;

  RETURN NEXT;
END;
$$;

REVOKE ALL ON FUNCTION public.apply_offfeed_shipping_quote(uuid, bigint, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.apply_offfeed_shipping_quote(uuid, bigint, jsonb) TO service_role;

COMMENT ON COLUMN public.offfeed_payment_sessions.shipping_quotes IS
  'Server-calculated Shadowfax parcel quotes, including base and GST in paise; authoritative for shipping policy allocation.';

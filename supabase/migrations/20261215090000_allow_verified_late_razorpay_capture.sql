-- A captured Razorpay payment is authoritative even if the shopper's browser callback arrives after the checkout session's display window.
-- Calls to this SECURITY DEFINER function are restricted to service_role; application code must first verify the Razorpay signature/API status and captured amount.

CREATE OR REPLACE FUNCTION public.complete_offfeed_razorpay_session(
  p_session_id uuid,
  p_razorpay_order_id text,
  p_razorpay_payment_id text
)
RETURNS TABLE(
  order_id uuid,
  order_number text,
  brand_name text,
  product_name text,
  quantity integer,
  line_total numeric,
  newly_created boolean
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  payment_session public.offfeed_payment_sessions%rowtype;
  item jsonb;
  new_order_id uuid;
  new_order_number text;
BEGIN
  SELECT * INTO payment_session
    FROM public.offfeed_payment_sessions
   WHERE id = p_session_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Payment session not found.';
  END IF;

  IF payment_session.razorpay_order_id IS DISTINCT FROM p_razorpay_order_id THEN
    RAISE EXCEPTION 'Payment order does not match this checkout.';
  END IF;

  IF payment_session.status = 'paid' THEN
    IF payment_session.razorpay_payment_id IS DISTINCT FROM p_razorpay_payment_id THEN
      RAISE EXCEPTION 'A different payment was already recorded for this checkout.';
    END IF;

    FOR order_id, order_number, brand_name, product_name, quantity, line_total IN
      SELECT bo.id, bo.order_number, a.brand_name, bo.product_name, bo.quantity, bo.unit_price * bo.quantity
        FROM public.brand_orders bo
        JOIN public.brand_applications a ON a.id=bo.brand_application_id
       WHERE bo.id = ANY(payment_session.order_ids)
       ORDER BY bo.created_at
    LOOP
      newly_created := false;
      RETURN NEXT;
    END LOOP;

    RETURN;
  END IF;

  -- Do not reject a real captured payment solely because its session display window elapsed.
  -- The trusted server calls this only after signature/API/amount verification.
  IF payment_session.status <> 'created' THEN
    RAISE EXCEPTION 'Checkout is no longer available.';
  END IF;

  FOR item IN SELECT value FROM jsonb_array_elements(payment_session.items) LOOP
    new_order_number := 'OFF-'||upper(substr(replace(gen_random_uuid()::text,'-',''),1,12));

    INSERT INTO public.brand_orders(
      order_number, brand_application_id, brand_user_id, customer_user_id,
      customer_name, customer_email, customer_phone, delivery_address, destination_pin_code,
      product_id, product_name, selected_size, selected_color, quantity, unit_price, currency, status,
      payment_provider, payment_status, payment_order_id, payment_id
    ) VALUES (
      new_order_number, (item->>'brand_application_id')::uuid, (item->>'brand_user_id')::uuid,
      payment_session.customer_user_id,
      payment_session.customer_name, payment_session.customer_email, payment_session.customer_phone,
      payment_session.delivery_address, payment_session.destination_pin_code,
      (item->>'product_id')::uuid, item->>'product_name', item->>'selected_size', item->>'selected_color',
      (item->>'quantity')::integer, (item->>'unit_price')::numeric, 'INR', 'pending',
      'razorpay', 'paid', p_razorpay_order_id, p_razorpay_payment_id
    )
    RETURNING id INTO new_order_id;

    payment_session.order_ids := array_append(payment_session.order_ids, new_order_id);
  END LOOP;

  UPDATE public.offfeed_payment_sessions
     SET status='paid',
         razorpay_payment_id=p_razorpay_payment_id,
         order_ids=payment_session.order_ids,
         paid_at=now()
   WHERE id=p_session_id;

  FOR order_id, order_number, brand_name, product_name, quantity, line_total IN
    SELECT bo.id, bo.order_number, a.brand_name, bo.product_name, bo.quantity, bo.unit_price * bo.quantity
      FROM public.brand_orders bo
      JOIN public.brand_applications a ON a.id=bo.brand_application_id
     WHERE bo.id = ANY(payment_session.order_ids)
     ORDER BY bo.created_at
  LOOP
    newly_created := true;
    RETURN NEXT;
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION public.complete_offfeed_razorpay_session(uuid,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.complete_offfeed_razorpay_session(uuid,text,text) TO service_role;

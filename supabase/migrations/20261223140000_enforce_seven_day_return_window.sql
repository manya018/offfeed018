-- Enforce OFFFEED's seven-day customer return window at the database boundary.
CREATE OR REPLACE FUNCTION public.request_offfeed_return_with_evidence(
  p_order_id uuid,
  p_reason text,
  p_details text DEFAULT '',
  p_evidence_url text DEFAULT '',
  p_photo_paths jsonb DEFAULT '[]'::jsonb
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, storage
AS $$
DECLARE
  order_row public.brand_orders%ROWTYPE;
  new_return_id uuid;
  photo_count integer;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Sign in to request a return.';
  END IF;
  IF p_reason NOT IN ('defective_damaged', 'wrong_item_colour', 'not_as_described', 'size_fit', 'other') THEN
    RAISE EXCEPTION 'Choose a valid return reason.';
  END IF;
  IF char_length(coalesce(p_details, '')) > 2000
     OR char_length(coalesce(p_evidence_url, '')) > 2048 THEN
    RAISE EXCEPTION 'Return details or evidence link is too long.';
  END IF;
  IF jsonb_typeof(p_photo_paths) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Add at least two return photos.';
  END IF;
  photo_count := jsonb_array_length(p_photo_paths);
  IF photo_count NOT BETWEEN 2 AND 6 THEN
    RAISE EXCEPTION 'Add between two and six return photos.';
  END IF;
  IF EXISTS (
    SELECT 1
    FROM jsonb_array_elements_text(p_photo_paths) AS submitted(path)
    WHERE submitted.path !~ ('^' || auth.uid()::text || '/[^/]+\\.(jpg|jpeg|png|webp)$')
       OR submitted.path LIKE '%..%'
       OR NOT EXISTS (
         SELECT 1
         FROM storage.objects obj
         WHERE obj.bucket_id = 'order-evidence'
           AND obj.name = submitted.path
           AND obj.owner = auth.uid()
       )
  ) THEN
    RAISE EXCEPTION 'A return photo is missing or does not belong to your account.';
  END IF;

  SELECT * INTO order_row
  FROM public.brand_orders
  WHERE id = p_order_id AND customer_user_id = auth.uid()
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order not found for your account.';
  END IF;
  IF order_row.status <> 'delivered' THEN
    RAISE EXCEPTION 'A return can be requested after delivery.';
  END IF;
  IF order_row.delivered_at IS NULL THEN
    RAISE EXCEPTION 'The delivery date could not be verified for this return.';
  END IF;
  IF now() > order_row.delivered_at + interval '7 days' THEN
    RAISE EXCEPTION 'The 7-day return window has ended.';
  END IF;
  IF EXISTS (SELECT 1 FROM public.order_returns WHERE order_id = p_order_id) THEN
    RAISE EXCEPTION 'A return request already exists for this order.';
  END IF;

  INSERT INTO public.order_returns (
    order_id, customer_user_id, brand_user_id, reason, customer_details, evidence_url,
    commission_decision, commission_amount, refund_amount
  ) VALUES (
    order_row.id, auth.uid(), order_row.brand_user_id, p_reason,
    coalesce(p_details, ''), coalesce(p_evidence_url, ''),
    'pending_review',
    round(order_row.unit_price * order_row.quantity * 0.18, 2),
    round(order_row.unit_price * order_row.quantity, 2)
  ) RETURNING id INTO new_return_id;

  INSERT INTO public.return_evidence (
    return_id, order_id, customer_user_id, photos, notes
  )
  SELECT
    new_return_id, order_row.id, auth.uid(),
    jsonb_agg(jsonb_build_object('path', submitted.path, 'kind', 'return_proof')),
    coalesce(p_details, '')
  FROM jsonb_array_elements_text(p_photo_paths) AS submitted(path);

  UPDATE public.brand_orders
  SET status = 'return_requested', updated_at = now()
  WHERE id = order_row.id;

  RETURN new_return_id;
END;
$$;

REVOKE ALL ON FUNCTION public.request_offfeed_return_with_evidence(uuid, text, text, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.request_offfeed_return_with_evidence(uuid, text, text, text, jsonb) TO authenticated;

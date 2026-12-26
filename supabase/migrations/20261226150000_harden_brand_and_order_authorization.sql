-- OFFFEED security hardening for brand data, size guides, products, orders and returns.
-- Public storefronts continue to receive only the intentionally public shipping fields
-- through the server-side storefront handler; pickup and return contact data stay private.

-- Private brand shipping profile fields must never be directly readable by visitors.
DROP POLICY IF EXISTS "Public can read shipping profiles of approved brands" ON public.brand_shipping_profiles;
REVOKE SELECT ON public.brand_shipping_profiles FROM anon;
GRANT SELECT (origin_pin_code, processing_days_min, processing_days_max, shipping_note)
  ON public.brand_shipping_profiles TO anon;
CREATE POLICY "Public can read storefront shipping fields for approved brands"
ON public.brand_shipping_profiles FOR SELECT TO anon
USING (
  EXISTS (
    SELECT 1 FROM public.brand_applications a
    WHERE a.id = brand_application_id
      AND a.status = 'approved'
      AND a.public_handle IS NOT NULL
  )
);

-- A size-guide row must belong to the signed-in user's own currently approved brand.
DROP POLICY IF EXISTS "Brands can read their own size guides" ON public.brand_size_guides;
DROP POLICY IF EXISTS "Brands can insert their own size guides" ON public.brand_size_guides;
DROP POLICY IF EXISTS "Brands can update their own size guides" ON public.brand_size_guides;
DROP POLICY IF EXISTS "Brands can delete their own size guides" ON public.brand_size_guides;
CREATE POLICY "Approved brands read their own size guides"
ON public.brand_size_guides FOR SELECT TO authenticated
USING (
  user_id = (SELECT auth.uid())
  AND EXISTS (
    SELECT 1 FROM public.brand_applications a
    WHERE a.id = brand_application_id AND a.user_id = (SELECT auth.uid()) AND a.status = 'approved'
  )
);
CREATE POLICY "Approved brands insert their own size guides"
ON public.brand_size_guides FOR INSERT TO authenticated
WITH CHECK (
  user_id = (SELECT auth.uid())
  AND EXISTS (
    SELECT 1 FROM public.brand_applications a
    WHERE a.id = brand_application_id AND a.user_id = (SELECT auth.uid()) AND a.status = 'approved'
  )
);
CREATE POLICY "Approved brands update their own size guides"
ON public.brand_size_guides FOR UPDATE TO authenticated
USING (
  user_id = (SELECT auth.uid())
  AND EXISTS (
    SELECT 1 FROM public.brand_applications a
    WHERE a.id = brand_application_id AND a.user_id = (SELECT auth.uid()) AND a.status = 'approved'
  )
)
WITH CHECK (
  user_id = (SELECT auth.uid())
  AND EXISTS (
    SELECT 1 FROM public.brand_applications a
    WHERE a.id = brand_application_id AND a.user_id = (SELECT auth.uid()) AND a.status = 'approved'
  )
);
CREATE POLICY "Approved brands delete their own size guides"
ON public.brand_size_guides FOR DELETE TO authenticated
USING (
  user_id = (SELECT auth.uid())
  AND EXISTS (
    SELECT 1 FROM public.brand_applications a
    WHERE a.id = brand_application_id AND a.user_id = (SELECT auth.uid()) AND a.status = 'approved'
  )
);

-- Brand tracking changes are performed by the authenticated server function after
-- it verifies the approved application and order ownership. Remove direct REST updates.
REVOKE UPDATE ON public.brand_orders FROM authenticated;
REVOKE UPDATE (status, tracking_provider, tracking_number, tracking_url, estimated_delivery_start, estimated_delivery_end, dispatched_at, delivered_at, updated_at)
  ON public.brand_orders FROM authenticated;

-- Brands may edit product content through scoped server functions, but cannot
-- rewrite ownership, approval state, or listing age directly through the REST API.
REVOKE UPDATE (brand_application_id, user_id, brand_approved, created_at)
  ON public.brand_products FROM authenticated;

-- Never rely only on the denormalized brand_approved flag for public product visibility:
-- approval may have been withdrawn since that flag was last refreshed.
DROP POLICY IF EXISTS "Public can view published products from approved brands" ON public.brand_products;
CREATE POLICY "Public can view published products from currently approved brands"
ON public.brand_products FOR SELECT TO anon, authenticated
USING (
  status = 'published'
  AND brand_approved = true
  AND EXISTS (
    SELECT 1 FROM public.brand_applications a
    WHERE a.id = brand_application_id
      AND a.user_id = brand_products.user_id
      AND a.status = 'approved'
      AND a.public_handle IS NOT NULL
  )
);

-- Apply the same live approval check to public product-image access.
DROP POLICY IF EXISTS "Shoppers can view published product photos" ON storage.objects;
CREATE POLICY "Shoppers can view published product photos from currently approved brands"
ON storage.objects FOR SELECT TO anon, authenticated
USING (
  bucket_id = 'brand-product-images'
  AND EXISTS (
    SELECT 1
    FROM public.brand_products p
    JOIN public.brand_applications a
      ON a.id = p.brand_application_id
     AND a.user_id = p.user_id
    WHERE p.status = 'published'
      AND p.brand_approved = true
      AND a.status = 'approved'
      AND a.public_handle IS NOT NULL
      AND (p.image_path = storage.objects.name OR storage.objects.name = ANY(p.image_paths))
      AND (storage.foldername(storage.objects.name))[1] = p.user_id::text
  )
);

-- A brand can review returns only while its application is approved.
CREATE OR REPLACE FUNCTION public.review_offfeed_return(
  p_return_id uuid,
  p_decision text,
  p_response text DEFAULT ''
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  return_row public.order_returns%ROWTYPE;
  final_decision text;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Sign in to review returns.';
  END IF;
  IF p_decision NOT IN ('approved','rejected','disputed') THEN
    RAISE EXCEPTION 'Invalid return decision.';
  END IF;
  IF char_length(coalesce(p_response,'')) > 2000 THEN
    RAISE EXCEPTION 'Response is too long.';
  END IF;

  SELECT r.* INTO return_row
  FROM public.order_returns r
  JOIN public.brand_applications a
    ON a.user_id = r.brand_user_id
   AND a.status = 'approved'
  WHERE r.id = p_return_id
    AND r.brand_user_id = auth.uid()
  FOR UPDATE OF r;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Return request not found for an approved brand account.';
  END IF;
  IF return_row.status <> 'requested' THEN
    RAISE EXCEPTION 'This request has already been reviewed.';
  END IF;

  final_decision := CASE WHEN p_decision = 'rejected' THEN 'disputed' ELSE p_decision END;

  UPDATE public.order_returns
  SET status = final_decision,
      brand_response = coalesce(p_response,''),
      commission_decision = CASE
        WHEN final_decision <> 'approved' THEN 'pending_review'
        WHEN reason IN ('defective_damaged','wrong_item_colour','not_as_described') THEN 'retain_brand_fault'
        WHEN reason = 'size_fit' THEN 'reverse_fit_return'
        ELSE 'pending_review'
      END,
      refund_status = CASE WHEN final_decision = 'approved' THEN 'pending' ELSE 'not_started' END,
      updated_at = now()
  WHERE id = p_return_id;
END;
$$;

REVOKE ALL ON FUNCTION public.review_offfeed_return(uuid,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.review_offfeed_return(uuid,text,text) TO authenticated;

-- Fix public Discover image signing without widening table or bucket access.
-- Storage RLS policies run as the requesting role. The previous policy queried
-- brand_products.image_paths and brand_applications.user_id directly, columns
-- intentionally not granted to anon, so signed-URL creation could fail.

CREATE OR REPLACE FUNCTION public.can_view_public_product_image(p_object_name text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.brand_products p
    JOIN public.brand_applications a
      ON a.id = p.brand_application_id
     AND a.user_id = p.user_id
    WHERE p.status = 'published'
      AND p.brand_approved = true
      AND a.status = 'approved'
      AND a.public_handle IS NOT NULL
      AND p.user_id::text = split_part(p_object_name, '/', 1)
      AND (
        p.image_path = p_object_name
        OR p_object_name = ANY(coalesce(p.image_paths, ARRAY[]::text[]))
      )
  );
$$;

REVOKE ALL ON FUNCTION public.can_view_public_product_image(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.can_view_public_product_image(text) TO anon, authenticated;

DROP POLICY IF EXISTS "Shoppers can view published product photos from currently approved brands"
  ON storage.objects;
DROP POLICY IF EXISTS "Shoppers can view published product photos"
  ON storage.objects;

CREATE POLICY "Shoppers can view published product photos from currently approved brands"
ON storage.objects FOR SELECT TO anon, authenticated
USING (
  bucket_id = 'brand-product-images'
  AND public.can_view_public_product_image(name)
);

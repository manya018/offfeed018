-- Expose only the AR metadata needed by the public Discover feed.
-- Product RLS still limits these columns to published products from approved brands.
GRANT SELECT (ar_image_path, ar_model_path, ar_width_mm, ar_height_mm, in_stock, size_chart)
ON public.brand_products TO anon;

-- Permit signed reads of AR assets only when the path is attached to the same
-- published product and its owning brand remains approved.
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
        OR p.ar_image_path = p_object_name
        OR p.ar_model_path = p_object_name
      )
  );
$$;

REVOKE ALL ON FUNCTION public.can_view_public_product_image(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.can_view_public_product_image(text) TO anon, authenticated;

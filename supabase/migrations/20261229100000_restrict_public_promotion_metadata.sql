-- Restrict public promotion reads to pricing fields only; promotion names are brand-private.
REVOKE SELECT ON public.brand_sales FROM anon, authenticated;
GRANT SELECT (id, brand_application_id, product_scope, discount_type, discount_value, starts_at, ends_at, status, created_at)
  ON public.brand_sales TO anon, authenticated;
REVOKE SELECT ON public.brand_sale_products FROM anon, authenticated;
GRANT SELECT (sale_id, product_id) ON public.brand_sale_products TO anon, authenticated;

-- Keep public Spotlight discovery limited to currently approved brands and products.
COMMENT ON FUNCTION public.review_offfeed_return(uuid,text,text) IS
  'Brand return decisions are scoped to the authenticated brand owner; non-approval decisions remain disputed for OFFFEED review.';

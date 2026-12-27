-- Keep product audience validation aligned with brand application audiences.
-- LIVING products are submitted with audience = ARRAY['home'].
-- Replace any stale constraint that still permits only HER/HIM.
ALTER TABLE public.brand_products
  DROP CONSTRAINT IF EXISTS brand_products_audience_check;

ALTER TABLE public.brand_products
  ADD CONSTRAINT brand_products_audience_check
  CHECK (
    cardinality(audience) > 0
    AND audience <@ ARRAY['her', 'him', 'home']::text[]
  );

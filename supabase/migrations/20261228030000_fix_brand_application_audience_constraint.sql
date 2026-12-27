-- Ensure brand applications accept all three OFFFEED collections.
-- The application UI and authenticated RPC submit: her, him, home.
-- Replace the stale/legacy CHECK constraint without changing existing rows.
ALTER TABLE public.brand_applications
  DROP CONSTRAINT IF EXISTS brand_applications_audience_check;

ALTER TABLE public.brand_applications
  ADD CONSTRAINT brand_applications_audience_check
  CHECK (
    cardinality(audience) > 0
    AND audience <@ ARRAY['her', 'him', 'home']::text[]
  );

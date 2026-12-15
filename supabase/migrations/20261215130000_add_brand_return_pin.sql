ALTER TABLE public.brand_shipping_profiles
  ADD COLUMN IF NOT EXISTS return_pin_code text;

ALTER TABLE public.brand_shipping_profiles
  DROP CONSTRAINT IF EXISTS brand_shipping_profiles_return_pin_code_valid;
ALTER TABLE public.brand_shipping_profiles
  ADD CONSTRAINT brand_shipping_profiles_return_pin_code_valid
  CHECK (return_pin_code IS NULL OR return_pin_code ~ '^[1-9][0-9]{5}$');

-- Existing profiles return parcels to their pickup location unless a distinct
-- return address was saved. Use the pickup PIN as that existing default.
UPDATE public.brand_shipping_profiles
   SET return_pin_code = origin_pin_code
 WHERE return_pin_code IS NULL
   AND (return_address IS NULL OR btrim(return_address) = ''
        OR lower(btrim(return_address)) = lower(btrim(pickup_address)));

COMMENT ON COLUMN public.brand_shipping_profiles.return_pin_code IS
  'PIN code for RTS parcels; set to the pickup PIN when the return address is the pickup address.';

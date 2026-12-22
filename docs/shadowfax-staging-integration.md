# Shadowfax shipping integration

OFFFEED can use Shadowfax staging or production for checkout serviceability and rates. Set `SHADOWFAX_PRODUCTION_TOKEN` to select production automatically; `SHADOWFAX_ENVIRONMENT=staging` explicitly keeps staging selected. Production shipment booking is skipped unless `RAZORPAY_MODE=live`, so test payments cannot trigger real pickups. Razorpay is currently test mode only.

## Checkout and booking flow

- Checkout reads approved brand shipping profiles server-side and checks seller pickup, seller return and customer delivery serviceability.
- Shadowfax's account rate card returns a quote per brand parcel, including GST. At a combined product subtotal below ₹999, the customer pays the quoted shipping. At ₹999 or more the customer pays no shipping; the quotes are retained per brand parcel for settlement accounting.
- After Razorpay verifies and captures payment, OFFFEED creates one prepaid Shadowfax shipment per brand parcel. COD is always zero. The AWB and promised delivery date are saved to the order.
- Booking fails closed for incomplete address details, parcels over 30 kg, and parcels valued at ₹50,000 or more because e-way bill capture is not implemented.
- Tracking callbacks update the order's shipped, out-for-delivery, delivered, cancelled or returned state. Events are deduplicated.

## Environment setup

- Keep `SHADOWFAX_TEST_TOKEN` and `SHADOWFAX_PRODUCTION_TOKEN` as server-side secrets. Never expose either to the browser.
- Add a separate random `SHADOWFAX_WEBHOOK_SECRET` as an Edge Function secret.
- In Shadowfax 360, register `https://wrqkpxvbbdsvfgvisyte.supabase.co/functions/v1/shadowfax-staging` as the callback URL and configure the Authorization header as `Bearer <same secret>`. Shadowfax's default callback body needs no OFFFEED-specific action field; the function routes and authenticates it by the static Authorization secret and accepts Shadowfax's documented event fields. Keep the secret private.
- Configure the callback for the environment being used. The callback endpoint authenticates status events with `SHADOWFAX_WEBHOOK_SECRET`.
- Every approved brand needs correct pickup/return PINs, address, contact, and parcel weight. A separate return address needs its own PIN.
- Shadowfax selects the service mode for the account and route. The quote uses the assigned rate card; there is no manual Regular/Surface selection.

## Limits

- Quotes at/above ₹999 are recorded but are not deducted automatically from brand payouts. Brand settlement allocation remains separate work.
- Returns are not automatically booked as Shadowfax reverse pickups.
- An uncertain booking result is saved for manual reconciliation and must not be retried blindly.
- If Shadowfax does not return a promised date, the order has no delivery estimate.
- Production quotes use the production token and API host when configured. Live shipment booking still requires Razorpay live credentials and mode, production wallet funding, and a production callback/readiness check. Do not enable live booking while Razorpay remains in test mode.

## Migrations

Apply these migrations in order before using the flow:

1. `20261215120000_add_shadowfax_checkout_quotes.sql`
2. `20261215130000_add_brand_return_pin.sql`
3. `20261215140000_add_shadowfax_shipments_and_tracking.sql`

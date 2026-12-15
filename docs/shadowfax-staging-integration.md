# Shadowfax staging shipping integration

OFFFEED uses Shadowfax staging for checkout quotes, forward parcel booking after captured prepaid payment, and delivery status callbacks. Razorpay is still test mode only.

## Checkout and booking flow

- Checkout reads approved brand shipping profiles server-side and checks seller pickup, seller return and customer delivery serviceability.
- Shadowfax's account rate card returns a quote per brand parcel, including GST. At a combined product subtotal below ₹999, the customer pays the quoted shipping. At ₹999 or more the customer pays no shipping; the quotes are retained per brand parcel for settlement accounting.
- After Razorpay verifies and captures payment, OFFFEED creates one prepaid Shadowfax shipment per brand parcel. COD is always zero. The AWB and promised delivery date are saved to the order.
- Booking fails closed for incomplete address details, parcels over 30 kg, and parcels valued at ₹50,000 or more because e-way bill capture is not implemented.
- Tracking callbacks update the order's shipped, out-for-delivery, delivered, cancelled or returned state. Events are deduplicated.

## Required staging setup

- Keep `SHADOWFAX_TEST_TOKEN` as a server-side Edge Function secret.
- Add a separate random `SHADOWFAX_WEBHOOK_SECRET` as an Edge Function secret.
- In Shadowfax 360, register `https://wrqkpxvbbdsvfgvisyte.supabase.co/functions/v1/shadowfax-staging` as the callback URL and configure the Authorization header as `Bearer <same secret>`. Shadowfax's default callback body needs no OFFFEED-specific action field; the function routes and authenticates it by the static Authorization secret and accepts Shadowfax's documented event fields. Keep the secret private.
- Configure this callback in Shadowfax staging; do not use production credentials or endpoints.
- Every approved brand needs correct pickup/return PINs, address, contact, and parcel weight. A separate return address needs its own PIN.
- Shadowfax selects the service mode for the account and route. The quote uses the assigned rate card; there is no manual Regular/Surface selection.

## Limits

- Quotes at/above ₹999 are recorded but are not deducted automatically from brand payouts. Brand settlement allocation remains separate work.
- Returns are not automatically booked as Shadowfax reverse pickups.
- An uncertain booking result is saved for manual reconciliation and must not be retried blindly.
- If Shadowfax does not return a promised date, the order has no delivery estimate.
- This implementation is staging-only. Production needs approved production credentials, wallet funding, callback registration, and a separate readiness review.

## Migrations

Apply these migrations in order before using the flow:

1. `20261215120000_add_shadowfax_checkout_quotes.sql`
2. `20261215130000_add_brand_return_pin.sql`
3. `20261215140000_add_shadowfax_shipments_and_tracking.sql`

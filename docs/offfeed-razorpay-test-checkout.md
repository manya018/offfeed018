# OFFFEED Razorpay prepaid checkout (test mode by default)

This integration accepts **online prepaid payments only**. Cash on Delivery and Pay After Delivery are not offered.

## Server settings

Keep these in the existing Lovable Cloud server environment:

- `RAZORPAY_MODE=test`
- `RAZORPAY_LIVE_PAYMENTS_ENABLED=false`
- `RAZORPAY_KEY_ID=rzp_test_...`
- `RAZORPAY_KEY_SECRET=...`

The server accepts Test Mode only with a `rzp_test_` key. Live Mode additionally requires `RAZORPAY_MODE=live`, `RAZORPAY_LIVE_PAYMENTS_ENABLED=true`, a `rzp_live_` Key ID, a Key Secret, and `RAZORPAY_WEBHOOK_SECRET`. The live flag is an explicit production switch; leave it false until the launch gates below are complete.

Never put any secret in browser code, a public environment variable, GitHub, or a chat.

The integration also uses the existing server settings `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`.

## Payment and recovery flow

1. Apply the migrations in `supabase/migrations`, including `20261215090000_allow_verified_late_razorpay_capture.sql`.
2. The server asks the database to validate the cart and snapshot current product, sale, brand, customer, address, and amount data into a private payment session.
3. The server creates a Razorpay Order using that server-calculated amount.
4. Razorpay Checkout collects the payment.
5. The server verifies the callback or a signed `payment.captured` webhook against Razorpay's API and the saved session amount.
6. Only then does the database create brand-visible orders. Repeated callbacks/webhooks are handled idempotently by the payment session.

Configure a Razorpay webhook to the published endpoint `https://<OFFFEED-domain>/api/razorpay-webhook`, subscribe to `payment.captured`, and save the generated webhook secret as `RAZORPAY_WEBHOOK_SECRET` in Lovable Cloud. The endpoint verifies the raw request body signature before processing and ignores unrelated event types.

## Go-live gates

Do not turn on `RAZORPAY_LIVE_PAYMENTS_ENABLED` until all of these are complete:

- Razorpay account activation/KYC and settlement bank verification are approved.
- The OFFFEED legal entity, marketplace collection/brand settlement approach, and responsibility for refunds are confirmed.
- The production shipping-price policy is decided. Current checkout charges the product subtotal only; live Shiprocket rate calculation and automatic shipping-cost settlement are not connected.
- The `payment.captured` webhook is configured and verified in Test Mode, including duplicate delivery and recovery when the browser callback is interrupted.
- Refund and return handling is operational. Refunds and customer-return decisions are currently manual.
- The database migration above is applied and the deployed build contains this code.

After the gates are met, switch Razorpay Dashboard to Live Mode, generate separate live API keys, and replace the existing `RAZORPAY_KEY_ID` and `RAZORPAY_KEY_SECRET` values in Lovable Cloud. Set `RAZORPAY_MODE=live` and `RAZORPAY_LIVE_PAYMENTS_ENABLED=true` only for the production environment. Set the webhook secret there as well. Keep Test Mode credentials and settings in the test environment.

## Test checklist

- Successful prepaid test payment creates one OFFFEED brand order per cart item and sends the normal order emails.
- Cancel or fail checkout: no brand order is created and the cart remains.
- Change the cart total in browser tools: the server-calculated amount must still be charged.
- Alter the payment signature: verification must fail and no brand order may be created.
- Repeat callback verification or webhook delivery for the same captured payment: it must return the already-created orders without duplicates.
- Browser callback interrupted after a capture: a valid `payment.captured` webhook must recover the order.

A Test Mode success is simulated only; it does not prove Razorpay account activation or move real funds.

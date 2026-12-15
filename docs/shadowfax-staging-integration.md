# Shadowfax staging rate quotes

OFFFEED's checkout requests Shadowfax staging quotes on the server before creating the Razorpay test order.

## What the staging flow does

- Reads each product's approved brand shipping profile on the server.
- Checks seller pickup, seller return, and customer delivery PINs through Shadowfax serviceability.
- Requests one forward rate quote for each brand parcel using the brand's saved packed weight multiplied by the cart quantity.
- Adds the sum of base charge and GST to checkout when the combined product subtotal is below ₹999.
- At a combined product subtotal of ₹999 or more, charges the customer no shipping and stores the per-brand quote breakdown with the payment session.

The customer sees a confirmation of the shipping amount and total before Razorpay opens. Razorpay remains test-mode only.

## Shadowfax setup

- Save `SHADOWFAX_TEST_TOKEN` as a Supabase/Lovable Cloud Edge Function secret.
- Do not add production credentials to this staging function.
- The rate calculator uses the account's assigned rate card. Shadowfax selects service routing for the quote based on its account and route.
- Every approved brand needs a dispatch PIN and return PIN. If the return address is the dispatch address, the return PIN may match the dispatch PIN. For another return address, enter that address's own PIN in the brand shipping profile.
- The Shadowfax quote endpoint returns base charge, GST, total, and serviceability results. It does not create or charge a shipment.

## Remaining before shipping is fully operational

This change does not book shipments or generate AWBs after payment. It also does not receive Shadowfax tracking callbacks or settle quoted shipping costs against brand payouts. Those steps need separate integration work. Production shipping will require Shadowfax's production API token, wallet funding, and a configured authenticated webhook.

## Migrations

Apply these migrations before using the checkout quote flow:

- `20261215120000_add_shadowfax_checkout_quotes.sql`
- `20261215130000_add_brand_return_pin.sql`

# OFFFEED WhatsApp Cloud API backend

This backend uses Meta's official WhatsApp Cloud API from the existing `offfeed-notifications` Cloudflare Worker. It does not depend on Lovable email connectors or a new Supabase project. The current Lovable Cloud database remains the data store.

## What this change adds

- A separate `customer_whatsapp_preferences` record per signed-in customer, with an E.164 phone number and explicit opt-in timestamp.
- A queue created from new customer inbox notifications only when the customer has explicitly opted in. Brand accounts are excluded.
- A Cloudflare Worker dispatcher using Meta's approved message-template API. It does not send free-form business-initiated messages.
- A signed Meta webhook endpoint at `/webhooks/whatsapp` for delivery status callbacks and inbound STOP/UNSUBSCRIBE opt-outs.
- Worker-secret-protected SQL RPCs for claiming, finishing, recording delivery status, and opting out.
- A hard fail-closed guard: WhatsApp sends remain disabled unless `WHATSAPP_LIVE_SEND_ENABLED=true`.

## Database migration

Apply `supabase/migrations/20261227010000_add_whatsapp_cloud_api_dispatch.sql` in the existing OFFFEED Lovable Cloud SQL editor.

This creates:
- `customer_whatsapp_preferences`
- `offfeed_whatsapp_jobs`
- trigger `customer_notifications_enqueue_whatsapp`
- RPCs `offfeed_claim_whatsapp_jobs`, `offfeed_finish_whatsapp_job`, `offfeed_whatsapp_opt_out`, and `offfeed_update_whatsapp_delivery`

The migration does not automatically opt anyone in. All customers remain unsubscribed until they actively enable WhatsApp notifications and record their own phone number and consent. The frontend preference/consent screen still needs to be added before customer enrollment can go live.

## Cloudflare Worker configuration

Keep existing Worker settings. Add the following encrypted secrets in the `offfeed-notifications` Worker:

- `WHATSAPP_ACCESS_TOKEN`: Meta permanent/system-user token for the production WhatsApp Business Account. Do not use the short-lived setup token for production.
- `WHATSAPP_APP_SECRET`: Meta app secret, used to verify webhook signatures.
- `WHATSAPP_WEBHOOK_VERIFY_TOKEN`: a new random string you create; use the same value in Meta webhook configuration.

Add these Worker variables:

- `WHATSAPP_PHONE_NUMBER_ID`: production sender phone-number ID from Meta.
- `WHATSAPP_GRAPH_VERSION`: a currently supported Graph API version shown in Meta's current documentation.
- `WHATSAPP_TEMPLATE_NAME`: approved template name (recommended: `offfeed_notification`).
- `WHATSAPP_TEMPLATE_LANGUAGE`: approved template language code (for example `en`, only if that is the approved template language).
- `SITE_URL`: `https://offfeed018.lovable.app`.

Do not set `WHATSAPP_LIVE_SEND_ENABLED` yet. Keep it unset or false until the production number, approved template, customer consent UI, webhook, and private end-to-end test are complete.

## Meta template

Create and get approval for a utility template named `offfeed_notification` with exactly three body parameters, for example:

`{{1}}` notification title
`{{2}}` notification body
`{{3}}` destination URL or short action text

Meta controls template category and approval. Use the approved category and language returned by Meta; do not assume approval. The Worker sends this template for all queued notification types, so template copy must be suitable for the categories of messages you intend to send. Promotional sale alerts may be classified as marketing rather than utility; use a separate approved marketing template for sale campaigns before enabling those messages.

## Meta webhook

Configure the WhatsApp Business Account webhook callback URL:

`https://offfeed-notifications.<your-workers-subdomain>.workers.dev/webhooks/whatsapp`

Subscribe to the `messages` field. Meta will call GET to verify the endpoint using `WHATSAPP_WEBHOOK_VERIFY_TOKEN`, and POST callbacks are checked against `WHATSAPP_APP_SECRET` using `X-Hub-Signature-256`.

The webhook records sent/delivered/read/failed statuses and processes exact opt-out keywords: STOP, STOPALL, UNSUBSCRIBE, CANCEL, END, QUIT. It does not auto-subscribe anyone.

## Customer enrollment UI still required

Before production:
1. Add a customer-only WhatsApp preference control in OFFFEED notification settings.
2. Collect a phone number in international E.164 format and display a clear consent statement explaining which WhatsApp alerts will be sent and that the customer can opt out at any time.
3. Only save `opted_in=true` and `opted_in_at=now()` after an affirmative customer action. Default must remain false.
4. Provide an off switch that sets `opted_in=false` and `opted_out_at=now()`.
5. Never infer consent from checkout phone numbers or a customer merely entering a phone number.

## Current status and go-live gates

The Worker and SQL queue/webhook backend are prepared in this PR, but they are not deployed or active. The test number is suitable for initial API testing only; production delivery requires a registered production sender number and permanent token. Also required: apply the migration, deploy the Worker, create/approve templates, configure webhook secrets and callback, add customer consent UI, and test STOP handling and delivery callbacks. Keep live sending disabled until all checks pass.

The existing in-app notification behavior and browser-push dispatcher are preserved. No Meta token, app secret, phone number, or other credential belongs in GitHub.

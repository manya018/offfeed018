# Cloudflare sale email dispatcher setup

This implementation processes `sale_notification_jobs` in the existing `offfeed-notifications` Cloudflare Worker. It does not require Lovable to deploy an Edge Function and does not create a separate Supabase project.

## Apply the SQL migration

In the existing OFFFEED Lovable Cloud SQL editor, run the complete migration:

`supabase/migrations/20261226230000_cloudflare_sale_email_dispatch.sql`

It adds two RPCs protected by the existing Vault-backed `OFFFEED_WORKER_SECRET`:
- `offfeed_claim_sale_email_jobs`
- `offfeed_finish_sale_email_job`

## Configure the existing Cloudflare Worker

Keep all current Worker secrets. Add these as encrypted Worker secrets:
- `LOVABLE_API_KEY`
- `GOOGLE_MAIL_API_KEY`

Add this Worker variable:
- `SALE_NOTIFICATION_TEST_USER_ID`: UUID of the dedicated OFFFEED test customer account.
- `SITE_URL`: `https://offfeed018.lovable.app`

The two Gmail connector credentials must be the same credentials already used by the existing Lovable Gmail connector. Never commit them or paste them into chat. If Lovable does not expose a way to retrieve/copy these connector credentials, do not guess them; this connector-based Worker route cannot send email until a supported credential source is available.

Leave `SALE_NOTIFICATION_LIVE_SEND_ENABLED` unset. The Worker refuses to claim/send sale jobs unless a test user is configured or live sending is explicitly enabled. Do not enable live sending until a private test email is verified.

## Deploy

Merge the PR. The existing GitHub Actions workflow for `cloudflare/offfeed-notifications/**` deploys the Worker to the already-configured Cloudflare account.

Do not configure `SALE_NOTIFICATION_FUNCTION_URL`; this Worker implementation no longer calls the Lovable Edge Function for sale jobs.

## Verify

1. Confirm the SQL migration succeeded.
2. Confirm GitHub Actions reports the Cloudflare Worker deployment succeeded.
3. Confirm the Worker has the Gmail connector secrets and test-user variable.
4. Run a due test sale notification and inspect the Worker logs and `sale_notification_jobs`.
5. Confirm the test inbox receives the email from the approved sender `offfeeed@gmail.com`.

The Worker writes sale in-app notifications for customers whose `in_app_enabled` preference is true, and sends sale emails only to customer accounts with `sale_email_enabled = true`.
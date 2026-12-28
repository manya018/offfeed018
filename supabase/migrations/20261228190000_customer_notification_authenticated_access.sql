-- Allow the authenticated notification handlers to operate through the user's
-- publishable-key Supabase client. RLS policies from
-- 20261121150000_harden_notification_and_return_authorization.sql remain enforced.
-- The service-role-only sale queue is intentionally not granted to authenticated.

grant select (user_id, in_app_enabled, sale_email_enabled, push_enabled)
  on public.customer_notification_preferences to authenticated;
grant insert (user_id, in_app_enabled, sale_email_enabled, push_enabled, updated_at)
  on public.customer_notification_preferences to authenticated;
grant update (in_app_enabled, sale_email_enabled, push_enabled, updated_at)
  on public.customer_notification_preferences to authenticated;

grant select (id, user_id, endpoint)
  on public.customer_push_subscriptions to authenticated;
grant insert (user_id, endpoint, p256dh, auth, user_agent, updated_at)
  on public.customer_push_subscriptions to authenticated;
grant update (p256dh, auth, user_agent, updated_at)
  on public.customer_push_subscriptions to authenticated;
grant delete on public.customer_push_subscriptions to authenticated;

grant select (id, user_id, notification_type, title, body, data, read_at, created_at)
  on public.customer_notifications to authenticated;
grant update (read_at)
  on public.customer_notifications to authenticated;

-- No privileges are granted on sale_notification_jobs. It remains service-role only.

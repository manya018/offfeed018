-- Owner-only sale notification dashboard metrics without a service-role secret.
-- The function is SECURITY DEFINER, but it returns only aggregate counts and a
-- bounded operational job list, and independently verifies the owner JWT email.

create or replace function public.get_owner_sale_notification_overview()
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, auth, pg_temp
as $$
declare
  owner_email text := lower(coalesce(auth.jwt() ->> 'email', ''));
  result jsonb;
begin
  if auth.uid() is null or owner_email <> 'manyagupta018@gmail.com' then
    raise exception 'Forbidden: OFFFEED owner access is required.'
      using errcode = '42501';
  end if;

  select jsonb_build_object(
    'pending', (
      select count(*)::integer
      from public.sale_notification_jobs
      where status in ('pending', 'processing')
    ),
    'failed', (
      select count(*)::integer
      from public.sale_notification_jobs
      where status = 'failed'
    ),
    'sent', (
      select count(*)::integer
      from public.sale_notification_jobs
      where status = 'sent'
    ),
    'inAppCustomers', (
      select count(*)::integer
      from public.customer_notification_preferences
      where in_app_enabled = true and account_type = 'customer'
    ),
    'recent', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', jobs.id,
          'event_type', jobs.event_type,
          'status', jobs.status,
          'scheduled_for', jobs.scheduled_for,
          'sent_at', jobs.sent_at,
          'attempts', jobs.attempts,
          'last_error', jobs.last_error,
          'brand_sales', case
            when sales.id is null then null
            else jsonb_build_object('name', sales.name)
          end
        )
        order by jobs.created_at desc
      )
      from (
        select id, sale_id, event_type, status, scheduled_for, sent_at,
               attempts, last_error, created_at
        from public.sale_notification_jobs
        order by created_at desc
        limit 30
      ) as jobs
      left join public.brand_sales as sales on sales.id = jobs.sale_id
    ), '[]'::jsonb)
  ) into result;

  return result;
end;
$$;

revoke all on function public.get_owner_sale_notification_overview() from public, anon;
grant execute on function public.get_owner_sale_notification_overview() to authenticated;

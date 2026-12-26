-- Cloudflare Worker RPCs for sale email delivery.
-- The Worker authenticates with the existing Vault-backed OFFFEED_WORKER_SECRET.
-- Email remains opt-in and test-user-only until explicitly enabled.

create or replace function public.offfeed_claim_sale_email_jobs(
  p_worker_secret text,
  p_limit integer default 10,
  p_test_user_id uuid default null,
  p_live_send_enabled boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public, vault
as $$
declare
  v_jobs jsonb;
begin
  perform public.offfeed_assert_worker_secret(p_worker_secret);

  if not coalesce(p_live_send_enabled, false) and p_test_user_id is null then
    raise exception 'Sale email dispatch is locked: configure a private test user first.';
  end if;

  with due as (
    select j.id
    from public.sale_notification_jobs j
    where (j.status = 'pending' and j.scheduled_for <= now())
       or (j.status = 'processing' and j.claimed_at < now() - interval '10 minutes')
    order by j.scheduled_for
    for update skip locked
    limit greatest(1, least(coalesce(p_limit, 10), 25))
  ),
  claimed as (
    update public.sale_notification_jobs j
       set status = 'processing',
           attempts = j.attempts + 1,
           claimed_at = now()
      from due
     where j.id = due.id
    returning j.*
  )
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'job_id', c.id,
      'sale_id', c.sale_id,
      'event_type', c.event_type,
      'sale_name', s.name,
      'sale_ends_at', s.ends_at,
      'sale_status', s.status,
      'in_app_count', (select count(*) from public.customer_notification_preferences ip where ip.account_type = 'customer' and ip.in_app_enabled = true),
      'recipients', coalesce((
        select jsonb_agg(jsonb_build_object('user_id', p.user_id, 'email', p.email, 'sale_email_enabled', p.sale_email_enabled))
        from public.customer_notification_preferences p
        where p.account_type = 'customer'
          and p.sale_email_enabled = true
          and p.email is not null
          and (coalesce(p_live_send_enabled, false) or p.user_id = p_test_user_id)
      ), '[]'::jsonb)
    )
  ), '[]'::jsonb)
  into v_jobs
  from claimed c
  join public.brand_sales s on s.id = c.sale_id
  ;

  -- In-app sale alerts are written separately from email preference.
  -- This preserves the existing in-app channel for customers who have it enabled.
  insert into public.customer_notifications(user_id, notification_type, title, body, data, dedupe_key)
  select p.user_id,
         j->>'event_type',
         case j->>'event_type'
           when 'sale_started' then coalesce(j->>'sale_name', 'A sale') || ' is live'
           when 'sale_reminder' then 'A sale worth revisiting'
           else 'Last call: ' || coalesce(j->>'sale_name', 'sale')
         end,
         case j->>'event_type'
           when 'sale_started' then coalesce(j->>'sale_name', 'A sale') || ' has started. Discover the offer on OFFFEED.'
           when 'sale_reminder' then coalesce(j->>'sale_name', 'A sale') || ' is still on. Take another look before it ends.'
           else coalesce(j->>'sale_name', 'A sale') || ' is ending soon. Explore it before time runs out.'
         end,
         jsonb_build_object('saleId', j->>'sale_id', 'url', '/discover'),
         (j->>'sale_id') || ':' || (j->>'event_type')
    from jsonb_array_elements(v_jobs) j
    join public.customer_notification_preferences p
      on p.account_type = 'customer' and p.in_app_enabled = true
    on conflict (user_id, dedupe_key) do nothing;

  return v_jobs;
end;
$$;

create or replace function public.offfeed_finish_sale_email_job(
  p_worker_secret text,
  p_job_id uuid,
  p_status text,
  p_error text default null
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.offfeed_assert_worker_secret(p_worker_secret);
  if p_status not in ('sent', 'failed', 'cancelled') then
    raise exception 'Invalid sale notification job status.';
  end if;

  update public.sale_notification_jobs
     set status = p_status,
         sent_at = case when p_status = 'sent' then now() else null end,
         last_error = left(p_error, 1000),
         claimed_at = null
   where id = p_job_id and status = 'processing';

  return found;
end;
$$;

revoke all on function public.offfeed_claim_sale_email_jobs(text, integer, uuid, boolean) from public;
revoke all on function public.offfeed_finish_sale_email_job(text, uuid, text, text) from public;
grant execute on function public.offfeed_claim_sale_email_jobs(text, integer, uuid, boolean) to anon, authenticated, service_role;
grant execute on function public.offfeed_finish_sale_email_job(text, uuid, text, text) to anon, authenticated, service_role;

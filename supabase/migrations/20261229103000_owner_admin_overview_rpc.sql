-- Owner-only marketplace overview metrics without a service-role secret.
-- The function verifies the authenticated owner JWT and returns counts only.

create or replace function public.get_owner_admin_overview()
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
    'totalBrands', (select count(*)::integer from public.brand_applications),
    'pendingBrands', (select count(*)::integer from public.brand_applications where status = 'under_review'),
    'totalProducts', (select count(*)::integer from public.brand_products),
    'totalOrders', (select count(*)::integer from public.brand_orders),
    'openReturns', (select count(*)::integer from public.order_returns)
  ) into result;

  return result;
end;
$$;

revoke all on function public.get_owner_admin_overview() from public, anon;
grant execute on function public.get_owner_admin_overview() to authenticated;

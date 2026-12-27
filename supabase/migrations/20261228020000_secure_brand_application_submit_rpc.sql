-- Secure brand application submission without requiring a service-role key.
-- The caller must be authenticated; file paths must belong to that caller.
create or replace function public.submit_brand_application(p_application jsonb)
returns table(id uuid, brand_name text, status text, created_at timestamptz)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user_id uuid := auth.uid();
  v_logo_path text := p_application->>'logoPath';
  v_cover_path text := p_application->>'coverPath';
  v_proof_path text := nullif(p_application->>'proofPath', '');
  v_audience text[];
begin
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  if coalesce((p_application->>'commissionAgreed')::boolean, false) is not true then
    raise exception 'Brand partner agreement must be accepted' using errcode = '22023';
  end if;

  if v_logo_path is null or v_cover_path is null
     or split_part(v_logo_path, '/', 1) <> v_user_id::text
     or split_part(v_cover_path, '/', 1) <> v_user_id::text
     or (v_proof_path is not null and split_part(v_proof_path, '/', 1) <> v_user_id::text) then
    raise exception 'Application files could not be verified' using errcode = '42501';
  end if;

  if not exists (select 1 from storage.objects o where o.bucket_id = 'brand-applications' and o.name = v_logo_path)
     or not exists (select 1 from storage.objects o where o.bucket_id = 'brand-applications' and o.name = v_cover_path)
     or (v_proof_path is not null and not exists (select 1 from storage.objects o where o.bucket_id = 'brand-applications' and o.name = v_proof_path)) then
    raise exception 'One or more application files are missing' using errcode = '22023';
  end if;

  select array_agg(value)
    into v_audience
    from jsonb_array_elements_text(coalesce(p_application->'audience', '[]'::jsonb));

  if coalesce(array_length(v_audience, 1), 0) = 0 then
    raise exception 'Choose at least one collection' using errcode = '22023';
  end if;

  return query
  insert into public.brand_applications (
    user_id, contact_name, email, brand_name, category, audience,
    audience_categories, brand_description, website_url, social_handle,
    logo_path, cover_path, proof_path, commission_rate,
    commission_agreed_at, status
  ) values (
    v_user_id,
    btrim(p_application->>'contactName'),
    btrim(p_application->>'email'),
    btrim(p_application->>'brandName'),
    p_application->>'category',
    v_audience,
    coalesce(p_application->'audienceCategories', '{"her":[],"him":[],"home":[]}'::jsonb),
    btrim(p_application->>'description'),
    coalesce(p_application->>'website', ''),
    nullif(btrim(p_application->>'socialHandle'), ''),
    v_logo_path, v_cover_path, v_proof_path, 0.18, now(), 'under_review'
  )
  returning brand_applications.id, brand_applications.brand_name,
            brand_applications.status, brand_applications.created_at;
end;
$$;

revoke all on function public.submit_brand_application(jsonb) from public, anon;
grant execute on function public.submit_brand_application(jsonb) to authenticated;

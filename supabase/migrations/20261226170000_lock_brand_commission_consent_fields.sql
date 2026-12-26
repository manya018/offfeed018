-- Applicants may edit ordinary pending application details, but may not
-- self-assert or rewrite OFFFEED's commercial agreement or review decision.
REVOKE UPDATE ON public.brand_applications FROM authenticated;

GRANT UPDATE (
  contact_name,
  email,
  brand_name,
  category,
  audience,
  audience_categories,
  brand_description,
  website_url,
  social_handle,
  logo_path,
  cover_path,
  proof_path,
  updated_at
) ON public.brand_applications TO authenticated;

-- Keep these server/admin controlled:
-- user_id, status, commission_rate, commission_agreed_at, created_at.

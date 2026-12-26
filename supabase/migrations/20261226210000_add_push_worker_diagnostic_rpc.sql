-- Non-mutating connectivity check for the OFFFEED Cloudflare push worker.
-- Validates the supplied secret against the value stored in Supabase Vault.
-- It does not claim, modify, or send any queued notification jobs.

CREATE OR REPLACE FUNCTION public.offfeed_check_worker_connection(
  p_worker_secret text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM public.offfeed_assert_worker_secret(p_worker_secret);
  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.offfeed_check_worker_connection(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.offfeed_check_worker_connection(text) TO anon, authenticated, service_role;

-- Permit a narrowly scoped recovery of a checkout whose Razorpay payment
-- has already been independently verified as captured by trusted server code.
-- This does not mark the session paid or create orders; completion still happens
-- through the existing idempotent, service-role-only completion RPC.

create or replace function public.authorize_offfeed_razorpay_recovery(
  p_session_id uuid,
  p_razorpay_order_id text,
  p_razorpay_payment_id text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_razorpay_payment_id is null or p_razorpay_payment_id !~ '^pay_[A-Za-z0-9]+$' then
    raise exception 'Invalid Razorpay payment reference.';
  end if;

  update public.offfeed_payment_sessions
     set expires_at = now() + interval '10 minutes'
   where id = p_session_id
     and status = 'created'
     and razorpay_order_id = p_razorpay_order_id
     and razorpay_payment_id is null;

  if not found then
    raise exception 'This checkout is not eligible for payment recovery.';
  end if;
end;
$$;

revoke all on function public.authorize_offfeed_razorpay_recovery(uuid,text,text) from public, anon, authenticated;
grant execute on function public.authorize_offfeed_razorpay_recovery(uuid,text,text) to service_role;

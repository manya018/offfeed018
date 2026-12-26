-- A single Razorpay payment can cover multiple brand_orders rows (one per cart item).
-- Payment-level uniqueness is enforced by offfeed_payment_sessions.razorpay_payment_id.
-- Do not enforce uniqueness on brand_orders.payment_id because it is shared across the
-- individual order rows created from one successful checkout.
DROP INDEX IF EXISTS public.brand_orders_payment_id_unique;

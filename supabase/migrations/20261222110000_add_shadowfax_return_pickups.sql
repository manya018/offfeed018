-- Shadowfax reverse pickup booking state and tracking.
ALTER TABLE public.order_returns
  ADD COLUMN IF NOT EXISTS shadowfax_return_client_order_id text,
  ADD COLUMN IF NOT EXISTS shadowfax_return_booking_status text NOT NULL DEFAULT 'not_requested'
    CHECK (shadowfax_return_booking_status IN ('not_requested','booking','booked','rejected','unknown')),
  ADD COLUMN IF NOT EXISTS shadowfax_return_status_code text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS shadowfax_return_status_display text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS shadowfax_return_failure_message text,
  ADD COLUMN IF NOT EXISTS return_tracking_location text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS return_tracking_updated_at timestamptz;

CREATE UNIQUE INDEX IF NOT EXISTS order_returns_shadowfax_return_client_order_id_uidx
  ON public.order_returns(shadowfax_return_client_order_id)
  WHERE shadowfax_return_client_order_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS order_returns_shadowfax_return_awb_idx
  ON public.order_returns(return_tracking_number)
  WHERE return_tracking_number <> '';

COMMENT ON COLUMN public.order_returns.shadowfax_return_booking_status IS
  'Server-managed reverse pickup state. Unknown outcomes must be reconciled before retry.';

-- One forward Shadowfax shipment per brand parcel in a paid OFFFEED checkout.
CREATE TABLE IF NOT EXISTS public.offfeed_shadowfax_shipments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL REFERENCES public.offfeed_payment_sessions(id) ON DELETE CASCADE,
  brand_application_id uuid NOT NULL REFERENCES public.brand_applications(id) ON DELETE RESTRICT,
  client_order_id text NOT NULL UNIQUE CHECK (char_length(client_order_id) BETWEEN 1 AND 100),
  order_ids uuid[] NOT NULL DEFAULT '{}',
  awb_number text UNIQUE,
  booking_status text NOT NULL DEFAULT 'booking'
    CHECK (booking_status IN ('booking', 'booked', 'rejected', 'unknown')),
  status_code text NOT NULL DEFAULT 'new',
  status_display text NOT NULL DEFAULT 'New',
  current_location text NOT NULL DEFAULT '',
  promised_delivery_date date,
  last_event_at timestamptz,
  failure_message text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (session_id, brand_application_id)
);

CREATE INDEX IF NOT EXISTS offfeed_shadowfax_shipments_awb_idx
  ON public.offfeed_shadowfax_shipments(awb_number);
CREATE INDEX IF NOT EXISTS offfeed_shadowfax_shipments_status_idx
  ON public.offfeed_shadowfax_shipments(booking_status, updated_at);

CREATE TABLE IF NOT EXISTS public.offfeed_shadowfax_tracking_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shipment_id uuid NOT NULL REFERENCES public.offfeed_shadowfax_shipments(id) ON DELETE CASCADE,
  event_key text NOT NULL UNIQUE CHECK (char_length(event_key) = 64),
  status_code text NOT NULL,
  status_display text NOT NULL DEFAULT '',
  event_at timestamptz NOT NULL,
  location text NOT NULL DEFAULT '',
  remarks text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS offfeed_shadowfax_tracking_events_shipment_idx
  ON public.offfeed_shadowfax_tracking_events(shipment_id, event_at);

ALTER TABLE public.offfeed_shadowfax_shipments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.offfeed_shadowfax_tracking_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.offfeed_shadowfax_shipments FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.offfeed_shadowfax_tracking_events FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.offfeed_shadowfax_shipments TO service_role;
GRANT ALL ON public.offfeed_shadowfax_tracking_events TO service_role;

CREATE OR REPLACE FUNCTION public.set_offfeed_shadowfax_shipment_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS set_offfeed_shadowfax_shipment_updated_at
  ON public.offfeed_shadowfax_shipments;
CREATE TRIGGER set_offfeed_shadowfax_shipment_updated_at
BEFORE UPDATE ON public.offfeed_shadowfax_shipments
FOR EACH ROW EXECUTE FUNCTION public.set_offfeed_shadowfax_shipment_updated_at();

COMMENT ON TABLE public.offfeed_shadowfax_shipments IS
  'Server-only per-brand forward shipment bookings and the current Shadowfax delivery state.';
COMMENT ON TABLE public.offfeed_shadowfax_tracking_events IS
  'Server-only deduplicated Shadowfax callbacks; customer-visible progress is mirrored to brand_orders.status.';

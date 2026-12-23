-- OFFFEED in-app order and return notifications.
-- Uses the existing per-user inbox and preference switch; no emails or push messages are sent here.

ALTER TABLE public.customer_notifications
  DROP CONSTRAINT IF EXISTS customer_notifications_notification_type_check;
ALTER TABLE public.customer_notifications
  ADD CONSTRAINT customer_notifications_notification_type_check
  CHECK (notification_type IN (
    'sale_started','sale_reminder','sale_ending_soon',
    'order_confirmed','order_shipped','order_out_for_delivery','order_delivered','order_cancelled',
    'new_order','return_requested','return_request_received','return_approved','return_rejected',
    'return_disputed','return_pickup_booked','return_shipped','return_received',
    'refund_pending','refund_processed','refund_failed','return_resolved'
  ));

CREATE OR REPLACE FUNCTION public.create_offfeed_in_app_notification(
  p_user_id uuid,
  p_type text,
  p_title text,
  p_body text,
  p_data jsonb,
  p_dedupe_key text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF p_user_id IS NULL OR NOT coalesce((
    SELECT in_app_enabled
    FROM public.customer_notification_preferences
    WHERE user_id = p_user_id
  ), true) THEN
    RETURN;
  END IF;

  INSERT INTO public.customer_notifications(user_id, notification_type, title, body, data, dedupe_key)
  VALUES (p_user_id, p_type, p_title, p_body, coalesce(p_data, '{}'::jsonb), p_dedupe_key)
  ON CONFLICT (user_id, dedupe_key) DO NOTHING;
END;
$$;
REVOKE ALL ON FUNCTION public.create_offfeed_in_app_notification(uuid,text,text,text,jsonb,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_offfeed_in_app_notification(uuid,text,text,text,jsonb,text) TO service_role;

CREATE OR REPLACE FUNCTION public.notify_offfeed_order_changes()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  became_paid boolean := false;
  customer_type text;
  customer_title text;
  customer_body text;
  brand_type text;
  brand_title text;
  brand_body text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    became_paid := NEW.payment_status = 'paid';
  ELSE
    became_paid := OLD.payment_status IS DISTINCT FROM NEW.payment_status
      AND NEW.payment_status = 'paid';
  END IF;

  IF became_paid THEN
    IF NEW.customer_user_id IS NOT NULL THEN
      PERFORM public.create_offfeed_in_app_notification(
        NEW.customer_user_id,
        'order_confirmed',
        'Your OFFFEED order is confirmed',
        'Order ' || NEW.order_number || ' is paid and confirmed.',
        jsonb_build_object('orderId', NEW.id, 'url', '/profile'),
        'order:' || NEW.id::text || ':confirmed'
      );
    END IF;
    PERFORM public.create_offfeed_in_app_notification(
      NEW.brand_user_id,
      'new_order',
      'You have a new OFFFEED order',
      'Order ' || NEW.order_number || ' · ' || NEW.product_name || ' × ' || NEW.quantity || ' is paid.',
      jsonb_build_object('orderId', NEW.id, 'url', '/brand/dashboard'),
      'order:' || NEW.id::text || ':brand-new'
    );
  END IF;

  IF TG_OP = 'UPDATE' AND OLD.status IS DISTINCT FROM NEW.status THEN
    customer_type := CASE NEW.status
      WHEN 'shipped' THEN 'order_shipped'
      WHEN 'out_for_delivery' THEN 'order_out_for_delivery'
      WHEN 'delivered' THEN 'order_delivered'
      WHEN 'cancelled' THEN 'order_cancelled'
      ELSE NULL
    END;
    IF customer_type IS NOT NULL AND NEW.customer_user_id IS NOT NULL THEN
      customer_title := CASE customer_type
        WHEN 'order_shipped' THEN 'Your order is on its way'
        WHEN 'order_out_for_delivery' THEN 'Your order is out for delivery'
        WHEN 'order_delivered' THEN 'Your OFFFEED order was delivered'
        ELSE 'Your OFFFEED order was cancelled'
      END;
      customer_body := CASE customer_type
        WHEN 'order_shipped' THEN 'Order ' || NEW.order_number || ' has been dispatched.'
        WHEN 'order_out_for_delivery' THEN 'Order ' || NEW.order_number || ' is out for delivery.'
        WHEN 'order_delivered' THEN 'Order ' || NEW.order_number || ' was delivered.'
        ELSE 'Order ' || NEW.order_number || ' was cancelled. Contact OFFFEED support if you need help.'
      END;
      PERFORM public.create_offfeed_in_app_notification(
        NEW.customer_user_id, customer_type, customer_title, customer_body,
        jsonb_build_object('orderId', NEW.id, 'url', '/profile'),
        'order:' || NEW.id::text || ':' || customer_type
      );
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS brand_orders_offfeed_notifications ON public.brand_orders;
CREATE TRIGGER brand_orders_offfeed_notifications
AFTER INSERT OR UPDATE OF payment_status, status ON public.brand_orders
FOR EACH ROW EXECUTE FUNCTION public.notify_offfeed_order_changes();

CREATE OR REPLACE FUNCTION public.notify_offfeed_return_changes()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  order_number_value text;
  event_type text;
  event_title text;
  event_body text;
  suffix text;
BEGIN
  SELECT order_number INTO order_number_value
  FROM public.brand_orders WHERE id = NEW.order_id;

  IF TG_OP = 'INSERT' THEN
    PERFORM public.create_offfeed_in_app_notification(
      NEW.customer_user_id,
      'return_requested',
      'Your return request was submitted',
      'Your return request for order ' || coalesce(order_number_value, '') || ' is waiting for review.',
      jsonb_build_object('orderId', NEW.order_id, 'returnId', NEW.id, 'url', '/profile'),
      'return:' || NEW.id::text || ':requested:customer'
    );
    PERFORM public.create_offfeed_in_app_notification(
      NEW.brand_user_id,
      'return_request_received',
      'A customer requested a return',
      'A return request was submitted for order ' || coalesce(order_number_value, '') || '.',
      jsonb_build_object('orderId', NEW.order_id, 'returnId', NEW.id, 'url', '/brand/dashboard'),
      'return:' || NEW.id::text || ':requested:brand'
    );
    RETURN NEW;
  END IF;

  IF OLD.status IS DISTINCT FROM NEW.status THEN
    event_type := CASE NEW.status
      WHEN 'approved' THEN 'return_approved'
      WHEN 'rejected' THEN 'return_rejected'
      WHEN 'disputed' THEN 'return_disputed'
      WHEN 'return_shipped' THEN 'return_shipped'
      WHEN 'received_by_brand' THEN 'return_received'
      WHEN 'refund_pending' THEN 'refund_pending'
      WHEN 'refunded' THEN 'refund_processed'
      WHEN 'resolved' THEN 'return_resolved'
      ELSE NULL
    END;
    IF event_type IS NOT NULL THEN
      event_title := CASE event_type
        WHEN 'return_approved' THEN 'Your return was approved'
        WHEN 'return_rejected' THEN 'Your return request was declined'
        WHEN 'return_disputed' THEN 'Your return is under review'
        WHEN 'return_shipped' THEN 'Your return parcel is on its way'
        WHEN 'return_received' THEN 'The brand received your return'
        WHEN 'refund_pending' THEN 'Your refund is being processed'
        WHEN 'refund_processed' THEN 'Your refund was recorded'
        ELSE 'Your return request was resolved'
      END;
      event_body := 'Update for your return on order ' || coalesce(order_number_value, '') || '.';
      suffix := 'status:' || NEW.status;
      PERFORM public.create_offfeed_in_app_notification(
        NEW.customer_user_id, event_type, event_title, event_body,
        jsonb_build_object('orderId', NEW.order_id, 'returnId', NEW.id, 'url', '/profile'),
        'return:' || NEW.id::text || ':' || suffix || ':customer'
      );
    END IF;
  END IF;

  IF NEW.shadowfax_return_booking_status = 'booked'
     AND OLD.shadowfax_return_booking_status IS DISTINCT FROM 'booked' THEN
    PERFORM public.create_offfeed_in_app_notification(
      NEW.customer_user_id,
      'return_pickup_booked',
      'Your return pickup is booked',
      'Shadowfax pickup for your return on order ' || coalesce(order_number_value, '') || ' is booked.',
      jsonb_build_object('orderId', NEW.order_id, 'returnId', NEW.id, 'url', '/profile'),
      'return:' || NEW.id::text || ':pickup-booked:customer'
    );
  END IF;

  IF NEW.refund_status IS DISTINCT FROM OLD.refund_status THEN
    event_type := CASE NEW.refund_status
      WHEN 'pending' THEN 'refund_pending'
      WHEN 'processed' THEN 'refund_processed'
      WHEN 'failed' THEN 'refund_failed'
      ELSE NULL
    END;
    IF event_type IS NOT NULL THEN
      event_title := CASE event_type
        WHEN 'refund_pending' THEN 'Your refund is being processed'
        WHEN 'refund_processed' THEN 'Your refund was processed'
        ELSE 'Your refund needs attention'
      END;
      PERFORM public.create_offfeed_in_app_notification(
        NEW.customer_user_id, event_type, event_title,
        'Refund update for your return on order ' || coalesce(order_number_value, '') || '.',
        jsonb_build_object('orderId', NEW.order_id, 'returnId', NEW.id, 'url', '/profile'),
        'return:' || NEW.id::text || ':refund:' || NEW.refund_status
      );
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS order_returns_offfeed_notifications ON public.order_returns;
CREATE TRIGGER order_returns_offfeed_notifications
AFTER INSERT OR UPDATE OF status, shadowfax_return_booking_status, refund_status ON public.order_returns
FOR EACH ROW EXECUTE FUNCTION public.notify_offfeed_return_changes();

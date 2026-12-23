import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
};

const SHADOWFAX_BASE_URL = "https://dale.staging.shadowfax.in/api/";
const PIN_CODE = /^[1-9][0-9]{5}$/;
const SHADOWFAX_SERVICE_TIER: Record<ForwardService, string> = {
  seller_pickup: "Surface_Mkt",
  seller_delivery: "Surface_RTS",
  customer_delivery: "Surface",
};

type ServiceabilityRow = { code: number; services: string[] };
type ForwardService = "seller_pickup" | "seller_delivery" | "customer_delivery";
type RateQuote = { message?: string; zone?: string | null; shipping_rate?: string | null; gst?: string | null };

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: corsHeaders });
}

function hasConfiguredServiceTier(service: ForwardService, tiers: string[]) {
  const required = SHADOWFAX_SERVICE_TIER[service].toLowerCase();
  return tiers.some((tier) => tier.toLowerCase() === required);
}

async function fetchWithShadowfaxBackoff(url: URL, init: RequestInit) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    let response: Response;
    try {
      response = await fetch(url, { ...init, signal: AbortSignal.timeout(12_000) });
    } catch (error) {
      if (attempt === 2) throw error;
      await new Promise((resolve) => setTimeout(resolve, 1000 * (2 ** attempt)));
      continue;
    }
    if (![429, 500, 503].includes(response.status) || attempt === 2) return response;
    await new Promise((resolve) => setTimeout(resolve, 1000 * (2 ** attempt)));
  }
  throw new Error("Shadowfax request could not be completed.");
}

async function fetchPincodeServices(token: string, service: ForwardService, pincode: string) {
  // Keep the /api/ base path when resolving the endpoint.
  const url = new URL("v1/clients/serviceability/", SHADOWFAX_BASE_URL);
  url.searchParams.set("service", service);
  url.searchParams.set("pincodes", pincode);

  const response = await fetchWithShadowfaxBackoff(url, {
    method: "GET",
    headers: { Authorization: `Token ${token}`, Accept: "application/json" },
    signal: AbortSignal.timeout(12_000),
  });
  const payload = await response.json().catch(() => null) as unknown;
  if (!response.ok) {
    // Never return upstream headers or credentials to the caller.
    throw new Error(`Shadowfax serviceability request failed (${response.status}).`);
  }
  if (!Array.isArray(payload)) throw new Error("Shadowfax returned an unexpected serviceability response.");
  return (payload as ServiceabilityRow[]).find((row) => Number(row.code) === Number(pincode))?.services ?? [];
}

type ShipmentRow = {
  id: string;
  session_id: string;
  brand_application_id: string;
  client_order_id: string;
  order_ids: string[];
  awb_number: string | null;
  booking_status: "booking" | "booked" | "rejected" | "unknown";
  last_event_at: string | null;
};
type ShadowfaxOrderResponse = {
  message?: string;
  data?: { awb_number?: string; status?: string; status_display?: string; promised_delivery_date?: string | null };
  COID?: string;
  AWB?: string;
  errors?: unknown;
};
type WebhookPayload = {
  awb_number?: string;
  order_id?: string;
  event_timestamp?: string;
  current_location?: string;
  comments?: string;
  event?: string;
  status?: string;
  client_id?: string | number;
};

function createAdminClient(url: string, serviceKey: string) {
  return createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
}
function cleanPhone(value: unknown) {
  return typeof value === "string" ? value.replace(/\D/g, "") : "";
}
function safeDate(value: unknown) {
  if (typeof value !== "string") return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString().slice(0, 10) : null;
}

async function bookPaidSession(admin: ReturnType<typeof createAdminClient>, token: string, sessionId: string) {
  const { data: session, error: sessionError } = await admin.from("offfeed_payment_sessions")
    .select("id,status,order_ids,delivery_address,destination_pin_code,items")
    .eq("id", sessionId).maybeSingle();
  if (sessionError || !session || session.status !== "paid" || !Array.isArray(session.order_ids) || !session.order_ids.length) {
    return json({ error: "Only a completed prepaid order can be booked with Shadowfax." }, 409);
  }
  const { data: orders, error: orderError } = await admin.from("brand_orders")
    .select("id,order_number,brand_application_id,brand_user_id,customer_name,customer_phone,delivery_address,destination_pin_code,product_id,product_name,quantity,unit_price,payment_status,tracking_provider,tracking_number")
    .in("id", session.order_ids);
  if (orderError || !orders?.length || orders.some((order) => order.payment_status !== "paid")) {
    return json({ error: "Paid OFFFEED order records could not be verified for shipment booking." }, 409);
  }
  const brandIds = [...new Set(orders.map((order) => order.brand_application_id))];
  const [{ data: profiles, error: profileError }, { data: brands, error: brandError }] = await Promise.all([
    admin.from("brand_shipping_profiles")
      .select("brand_application_id,origin_pin_code,return_pin_code,pickup_contact_name,pickup_phone,pickup_address,return_address,gstin,parcel_weight_grams")
      .in("brand_application_id", brandIds),
    admin.from("brand_applications").select("id,brand_name").in("id", brandIds).eq("status", "approved"),
  ]);
  if (profileError || brandError || !profiles || !brands) {
    return json({ error: "Brand pickup details could not be loaded for shipment booking." }, 500);
  }
  const profileByBrand = new Map(profiles.map((profile) => [profile.brand_application_id, profile]));
  const brandNameById = new Map(brands.map((brand) => [brand.id, brand.brand_name]));
  const address = session.delivery_address && typeof session.delivery_address === "object"
    ? session.delivery_address as Record<string, unknown> : {};
  const customerAddress = [address.line1, address.line2, address.landmark].filter((part) => typeof part === "string" && part.trim()).join(", ");
  const customerPhone = cleanPhone(orders[0].customer_phone);
  const destinationPin = String(session.destination_pin_code ?? "");
  if (!customerAddress || !PIN_CODE.test(destinationPin) || customerPhone.length < 10 || customerPhone.length > 14) {
    return json({ error: "Customer delivery details are incomplete for Shadowfax booking." }, 409);
  }

  const resultRows: Array<{ brandApplicationId: string; status: string; awbNumber?: string; error?: string }> = [];
  const groups = new Map<string, typeof orders>();
  for (const order of orders) groups.set(order.brand_application_id, [...(groups.get(order.brand_application_id) ?? []), order]);

  for (const [brandId, brandOrders] of groups) {
    const profile = profileByBrand.get(brandId);
    const brandName = brandNameById.get(brandId);
    if (!profile || !brandName || !profile.origin_pin_code || !profile.pickup_contact_name || !profile.pickup_phone || !profile.pickup_address) {
      resultRows.push({ brandApplicationId: brandId, status: "rejected", error: "Brand pickup profile is incomplete." });
      continue;
    }
    const returnAddress = (profile.return_address || profile.pickup_address).trim();
    const returnPin = profile.return_pin_code || profile.origin_pin_code;
    if (!returnAddress || !PIN_CODE.test(returnPin)) {
      resultRows.push({ brandApplicationId: brandId, status: "rejected", error: "Brand return address or PIN is incomplete." });
      continue;
    }
    const pickupPhone = cleanPhone(profile.pickup_phone);
    if (pickupPhone.length < 10 || pickupPhone.length > 13) {
      resultRows.push({ brandApplicationId: brandId, status: "rejected", error: "Brand pickup phone must contain 10 to 13 digits." });
      continue;
    }
    const quantity = brandOrders.reduce((sum, order) => sum + Number(order.quantity), 0);
    const weightGrams = Number(profile.parcel_weight_grams ?? 500) * quantity;
    const productValue = Math.round(brandOrders.reduce((sum, order) => sum + Number(order.unit_price) * Number(order.quantity), 0) * 100) / 100;
    if (weightGrams <= 0 || weightGrams > 30_000) {
      resultRows.push({ brandApplicationId: brandId, status: "rejected", error: "Parcel weight exceeds Shadowfax's 30 kg limit." });
      continue;
    }
    if (productValue >= 50_000) {
      resultRows.push({ brandApplicationId: brandId, status: "rejected", error: "An e-way bill and brand GSTIN are required for shipments of ₹50,000 or more." });
      continue;
    }

    const clientOrderId = "OFF-" + sessionId.replace(/-/g, "").slice(0, 20) + "-" + brandId.replace(/-/g, "").slice(0, 12);
    const { data: existing } = await admin.from("offfeed_shadowfax_shipments").select("*")
      .eq("session_id", sessionId).eq("brand_application_id", brandId).maybeSingle();
    if (existing?.booking_status === "booked" && existing.awb_number) {
      resultRows.push({ brandApplicationId: brandId, status: "booked", awbNumber: existing.awb_number });
      continue;
    }
    if (existing) {
      // Never blindly replay an uncertain create-order request: Shadowfax's duplicate window is time-limited.
      resultRows.push({ brandApplicationId: brandId, status: existing.booking_status, error: existing.failure_message ?? "Booking needs reconciliation before retrying." });
      continue;
    }
    const { data: shipment, error: insertError } = await admin.from("offfeed_shadowfax_shipments").insert({
      session_id: sessionId,
      brand_application_id: brandId,
      client_order_id: clientOrderId,
      order_ids: brandOrders.map((order) => order.id),
      booking_status: "booking",
    }).select("*").single();
    if (insertError || !shipment) {
      resultRows.push({ brandApplicationId: brandId, status: "unknown", error: "Shipment request could not be recorded before booking." });
      continue;
    }

    const orderBody = {
      order_details: {
        client_order_id: clientOrderId,
        product_value: productValue,
        payment_mode: "prepaid",
        cod_amount: 0,
        actual_weight: weightGrams / 1000,
        gstin_number: profile.gstin || undefined,
      },
      customer_details: {
        name: String(brandOrders[0].customer_name).slice(0, 100),
        contact: customerPhone,
        address_line_1: customerAddress,
        city: String(address.city ?? "").slice(0, 50),
        state: String(address.state ?? "").slice(0, 40),
        pincode: Number(destinationPin),
      },
      pickup_details: {
        pickup_type: "seller",
        name: String(profile.pickup_contact_name).slice(0, 100),
        contact: pickupPhone,
        address_line_1: String(profile.pickup_address),
        pincode: Number(profile.origin_pin_code),
      },
      return_details: {
        return_type: "seller",
        name: String(profile.pickup_contact_name).slice(0, 100),
        contact: pickupPhone,
        address_line_1: returnAddress,
        pincode: Number(returnPin),
      },
      product_details: brandOrders.map((order) => ({
        sku_name: String(order.product_name),
        sku_id: String(order.product_id ?? order.id),
        price: Number(order.unit_price),
        additional_details: { quantity: Number(order.quantity) },
      })),
    };

    try {
      const response = await fetch(new URL("v3/clients/orders/", SHADOWFAX_BASE_URL), {
        method: "POST",
        headers: { Authorization: "Token " + token, "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(orderBody),
        signal: AbortSignal.timeout(20_000),
      });
      const result = await response.json().catch(() => null) as ShadowfaxOrderResponse | null;
      const awb = result?.message === "Success" ? result.data?.awb_number
        : result?.COID === clientOrderId ? result.AWB : undefined;
      if (!response.ok || !awb) {
        const failureMessage = "Shadowfax rejected this parcel. Review the brand addresses and route serviceability.";
        await admin.from("offfeed_shadowfax_shipments").update({ booking_status: "rejected", failure_message: failureMessage })
          .eq("id", shipment.id);
        resultRows.push({ brandApplicationId: brandId, status: "rejected", error: failureMessage });
        continue;
      }
      const promisedDate = safeDate(result?.data?.promised_delivery_date);
      const updateData = {
        booking_status: "booked",
        awb_number: awb,
        status_code: result?.data?.status ?? "new",
        status_display: result?.data?.status_display ?? "New",
        promised_delivery_date: promisedDate,
        failure_message: null,
      };
      const { error: savedError } = await admin.from("offfeed_shadowfax_shipments").update(updateData).eq("id", shipment.id);
      if (savedError) {
        // The booking has happened upstream. Keep the row as unknown to prevent duplicate booking attempts.
        await admin.from("offfeed_shadowfax_shipments").update({ booking_status: "unknown", failure_message: "Shadowfax created the shipment, but its AWB could not be saved. Reconcile before retrying." }).eq("id", shipment.id);
        resultRows.push({ brandApplicationId: brandId, status: "unknown", error: "Shipment was created but needs reconciliation." });
        continue;
      }
      const orderUpdate: Record<string, unknown> = {
        tracking_provider: "Shadowfax",
        tracking_number: awb,
        estimated_delivery_start: promisedDate,
        estimated_delivery_end: promisedDate,
        updated_at: new Date().toISOString(),
      };
      await admin.from("brand_orders").update({ ...orderUpdate, status: "confirmed" })
        .in("id", brandOrders.map((order) => order.id)).eq("status", "pending");
      resultRows.push({ brandApplicationId: brandId, status: "booked", awbNumber: awb });
    } catch {
      const uncertain = "Shadowfax booking outcome is unknown. Reconcile this request before retrying.";
      await admin.from("offfeed_shadowfax_shipments").update({ booking_status: "unknown", failure_message: uncertain }).eq("id", shipment.id);
      resultRows.push({ brandApplicationId: brandId, status: "unknown", error: uncertain });
    }
  }
  return json({ provider: "shadowfax", environment: "staging", sessionId, shipments: resultRows });
}

async function processTrackingWebhook(admin: ReturnType<typeof createAdminClient>, payload: WebhookPayload) {
  const awb = typeof payload.awb_number === "string" ? payload.awb_number.trim() : "";
  const clientOrderId = typeof payload.order_id === "string" ? payload.order_id.trim() : "";
  const event = typeof payload.event === "string" ? payload.event.trim().toLowerCase() : "";
  const eventAtRaw = typeof payload.event_timestamp === "string" ? payload.event_timestamp : "";
  const eventAt = eventAtRaw && Number.isFinite(new Date(eventAtRaw).getTime()) ? new Date(eventAtRaw).toISOString() : new Date().toISOString();
  if ((!awb && !clientOrderId) || !event) return json({ error: "Shipment reference and status are required." }, 400);
  let query = admin.from("offfeed_shadowfax_shipments").select("*");
  if (awb) query = query.eq("awb_number", awb);
  else query = query.eq("client_order_id", clientOrderId);
  const { data: shipment } = await query.maybeSingle();
  if (!shipment) return await processReturnTracking(admin, payload, awb, clientOrderId, event, eventAt);
  const eventKeySource = [awb, clientOrderId, event, eventAt, payload.current_location ?? "", payload.comments ?? ""].join("|");
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(eventKeySource));
  const eventKey = Array.from(new Uint8Array(digest)).map((byte) => byte.toString(16).padStart(2, "0")).join("");
  const { error: eventError } = await admin.from("offfeed_shadowfax_tracking_events").insert({
    shipment_id: shipment.id,
    event_key: eventKey,
    status_code: event,
    status_display: typeof payload.status === "string" ? payload.status.slice(0, 160) : event,
    event_at: eventAt,
    location: typeof payload.current_location === "string" ? payload.current_location.slice(0, 200) : "",
    remarks: typeof payload.comments === "string" ? payload.comments.slice(0, 500) : "",
  });
  if (eventError?.code === "23505") return json({ ok: true, duplicate: true });
  if (eventError) return json({ error: "Tracking event could not be saved." }, 500);
  if (shipment.last_event_at && new Date(shipment.last_event_at).getTime() > new Date(eventAt).getTime()) {
    return json({ ok: true, ignored: true, stale: true });
  }
  await admin.from("offfeed_shadowfax_shipments").update({
    status_code: event,
    status_display: typeof payload.status === "string" ? payload.status.slice(0, 160) : event,
    current_location: typeof payload.current_location === "string" ? payload.current_location.slice(0, 200) : "",
    last_event_at: eventAt,
  }).eq("id", shipment.id);

  const statusByEvent: Record<string, string> = {
    picked: "shipped",
    recd_at_rev_hub: "shipped",
    recd_at_fwd_hub: "shipped",
    recd_at_fwd_dc: "shipped",
    assigned_for_delivery: "shipped",
    ofd: "out_for_delivery",
    delivered: "delivered",
    cancelled_by_customer: "cancelled",
    rts_d: "returned",
    rto_d: "returned",
  };
  const orderStatus = statusByEvent[event];
  if (orderStatus && Array.isArray(shipment.order_ids) && shipment.order_ids.length) {
    const updates: Record<string, unknown> = { status: orderStatus, updated_at: new Date().toISOString() };
    if (orderStatus === "shipped") updates.dispatched_at = eventAt;
    if (orderStatus === "delivered") updates.delivered_at = eventAt;
    await admin.from("brand_orders").update(updates).in("id", shipment.order_ids);
  }
  return json({ ok: true });
}


type ReverseService = "customer_pickup" | "seller_delivery";
function shadowfaxReverseConfig() {
  const configured = (Deno.env.get("SHADOWFAX_ENVIRONMENT") ?? "").trim().toLowerCase();
  const productionToken = Deno.env.get("SHADOWFAX_PRODUCTION_TOKEN")?.trim() ?? "";
  const stagingToken = Deno.env.get("SHADOWFAX_TEST_TOKEN")?.trim() ?? "";
  const environment = configured === "production" || configured === "staging" ? configured : productionToken ? "production" : "staging";
  return { environment, token: environment === "production" ? productionToken : stagingToken,
    baseUrl: environment === "production" ? "https://dale.shadowfax.in/api/" : SHADOWFAX_BASE_URL };
}
function textAddress(value: unknown) {
  if (!value || typeof value !== "object") return "";
  const a = value as Record<string, unknown>;
  return [a.line1, a.line2, a.landmark].filter((v) => typeof v === "string" && v.trim()).join(", ");
}
async function reverseServiceable(token: string, baseUrl: string, service: ReverseService, pin: string, tier: string) {
  const url = new URL("v1/clients/serviceability/", baseUrl);
  url.searchParams.set("service", service); url.searchParams.set("pincodes", pin);
  const res = await fetchWithShadowfaxBackoff(url, { method: "GET", headers: { Authorization: "Token " + token, Accept: "application/json" } });
  const data = await res.json().catch(() => null) as unknown;
  if (!res.ok || !Array.isArray(data)) throw new Error("Shadowfax return route check failed (HTTP " + res.status + ").");
  const tiers = (data as ServiceabilityRow[]).find((x) => Number(x.code) === Number(pin))?.services ?? [];
  if (!tiers.some((x) => x.toLowerCase() === tier.toLowerCase())) throw new Error(service === "customer_pickup" ? "Shadowfax does not support reverse pickup at the customer PIN." : "Shadowfax does not support return delivery at the brand PIN.");
}
async function bookReturnPickup(admin: ReturnType<typeof createAdminClient>, userId: string, returnId: string, ownerAuthorized = false) {
  const config = shadowfaxReverseConfig();
  if (!config.token) return json({ error: "Shadowfax token is missing for the selected environment." }, 503);
  if (config.environment === "production" && (Deno.env.get("RAZORPAY_MODE") ?? "test").trim().toLowerCase() !== "live") return json({ error: "Production Shadowfax pickups require Razorpay live mode. Use staging to test." }, 409);
  const { data: item } = await admin.from("order_returns").select("*").eq("id", returnId).maybeSingle();
  if (!item || (item.brand_user_id !== userId && !ownerAuthorized)) return json({ error: "Return request was not found for this brand." }, 404);
  if (item.status !== "approved") return json({ error: "Approve the return before booking its pickup." }, 409);
  if (item.shadowfax_return_booking_status === "booked" && item.return_tracking_number) return json({ ok: true, alreadyBooked: true, awbNumber: item.return_tracking_number });
  if (["booking", "unknown"].includes(item.shadowfax_return_booking_status)) return json({ error: "This booking may already have reached Shadowfax. Reconcile it before retrying." }, 409);
  const clientOrderId = item.shadowfax_return_client_order_id || "OFF-RET-" + item.id.replace(/-/g, "").slice(0, 24);
  const { data: claimed, error: claimError } = await admin.from("order_returns").update({
    shadowfax_return_booking_status: "booking", shadowfax_return_client_order_id: clientOrderId, shadowfax_return_failure_message: null,
  }).eq("id", item.id).eq("status", "approved").in("shadowfax_return_booking_status", ["not_requested", "rejected"]).select("id").maybeSingle();
  if (claimError || !claimed) return json({ error: "Another booking is running, or this return cannot be retried yet." }, 409);
  try {
    const { data: order, error: oe } = await admin.from("brand_orders").select("id,brand_user_id,brand_application_id,customer_name,customer_phone,delivery_address,destination_pin_code,product_id,product_name,quantity,unit_price,selected_size,selected_color").eq("id", item.order_id).maybeSingle();
    if (oe || !order || (order.brand_user_id !== userId && !ownerAuthorized)) throw new Error("The original order could not be verified.");
    const { data: profile, error: pe } = await admin.from("brand_shipping_profiles").select("origin_pin_code,return_pin_code,pickup_contact_name,pickup_phone,pickup_address,return_address,parcel_weight_grams").eq("brand_application_id", order.brand_application_id).maybeSingle();
    if (pe || !profile) throw new Error("The brand return address could not be loaded.");
    const customerPin = String(order.destination_pin_code ?? ""), returnPin = String(profile.return_pin_code || profile.origin_pin_code || "");
    const customerAddress = textAddress(order.delivery_address), returnAddress = String(profile.return_address || profile.pickup_address || "").trim();
    const customerPhone = cleanPhone(order.customer_phone), sellerPhone = cleanPhone(profile.pickup_phone);
    const customerCity = String((order.delivery_address as Record<string, unknown> | null)?.city ?? "").trim();
    if (!PIN_CODE.test(customerPin) || !customerAddress || !customerCity || customerPhone.length < 10 || customerPhone.length > 14) throw new Error("Customer pickup address, city, or contact is incomplete.");
    if (!PIN_CODE.test(returnPin) || !returnAddress || !profile.pickup_contact_name || sellerPhone.length < 10 || sellerPhone.length > 13) throw new Error("Brand return address or contact is incomplete.");
    const weight = Number(profile.parcel_weight_grams ?? 500) * Number(order.quantity), value = Number(order.unit_price) * Number(order.quantity);
    if (!Number.isFinite(weight) || weight <= 0 || weight > 30000) throw new Error("Return parcel must weigh 1 gram to 30 kg.");
    if (!Number.isFinite(value) || value <= 0 || value >= 50000) throw new Error("This return needs e-way bill support before Shadowfax can book it.");
    await Promise.all([
      reverseServiceable(config.token, config.baseUrl, "customer_pickup", customerPin, "Surface"),
      reverseServiceable(config.token, config.baseUrl, "seller_delivery", returnPin, "Surface_RTS"),
    ]);
    const address = order.delivery_address && typeof order.delivery_address === "object" ? order.delivery_address as Record<string, unknown> : {};
    const response = await fetch(new URL("v1/clients/pickup/orders/", config.baseUrl), {
      method: "POST", headers: { Authorization: "Token " + config.token, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({
        customer_details: { name: String(order.customer_name).slice(0, 100), contact: customerPhone, address: customerAddress, city: customerCity.slice(0, 50), state: String(address.state ?? "").slice(0, 40), pincode: Number(customerPin) },
        return_details: { return_type: "seller", name: String(profile.pickup_contact_name).slice(0, 100), contact: sellerPhone, address: returnAddress, pincode: Number(returnPin) },
        order_details: { client_order_id: clientOrderId, price: Math.round(value * 100) / 100, total_amount: Math.round(value * 100) / 100, actual_weight: weight / 1000, pickup_type: "surface" },
        sku_details: [{ sku_name: String(order.product_name).slice(0, 160), sku_id: String(order.product_id ?? order.id).slice(0, 100), price: Number(order.unit_price), return_reason: String(item.reason).replaceAll("_", " "), additional_details: { quantity: Number(order.quantity), size: String(order.selected_size ?? ""), color: String(order.selected_color ?? "") } }],
      }),
      signal: AbortSignal.timeout(20000),
    });
    const result = await response.json().catch(() => null) as ShadowfaxOrderResponse | null;
    const awb = result?.message === "Success" ? result.data?.awb_number : undefined;
    if (!response.ok || result?.message === "Failure") {
      const uncertain = response.status >= 500;
      const message = uncertain
        ? "Shadowfax returned a server error while booking. The pickup may exist; reconcile before retrying."
        : "Shadowfax rejected the return pickup (HTTP " + response.status + "). " + (typeof result?.errors === "string" ? result.errors.slice(0, 300) : "Check the return PINs and address.");
      await admin.from("order_returns").update({ shadowfax_return_booking_status: uncertain ? "unknown" : "rejected", shadowfax_return_failure_message: message }).eq("id", item.id).eq("shadowfax_return_booking_status", "booking");
      return json({ error: message }, uncertain ? 502 : 422);
    }
    if (!awb) {
      await admin.from("order_returns").update({ shadowfax_return_booking_status: "unknown", shadowfax_return_failure_message: "Shadowfax may have created this pickup but returned no AWB. Reconcile before retrying." }).eq("id", item.id);
      return json({ error: "Shadowfax may have created this pickup but returned no AWB. Reconcile before retrying." }, 502);
    }
    const { error: saveError } = await admin.from("order_returns").update({
      shadowfax_return_booking_status: "booked", return_tracking_provider: "Shadowfax", return_tracking_number: awb,
      shadowfax_return_status_code: result?.data?.status ?? "new", shadowfax_return_status_display: result?.data?.status_display ?? "New",
      shadowfax_return_failure_message: null, return_tracking_updated_at: new Date().toISOString(),
    }).eq("id", item.id).eq("shadowfax_return_booking_status", "booking");
    if (saveError) {
      await admin.from("order_returns").update({ shadowfax_return_booking_status: "unknown", shadowfax_return_failure_message: "Shadowfax created the pickup, but OFFFEED could not save its AWB. Reconcile before retrying." }).eq("id", item.id);
      return json({ error: "Shadowfax created the pickup, but its tracking number could not be saved. Reconcile before retrying." }, 502);
    }
    return json({ ok: true, environment: config.environment, awbNumber: awb });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Return pickup failed.";
    const knownFailure = /serviceability|PIN|address|contact|weight|value|could not be loaded|incomplete/i.test(message);
    await admin.from("order_returns").update({ shadowfax_return_booking_status: knownFailure ? "rejected" : "unknown", shadowfax_return_failure_message: message.slice(0, 500) }).eq("id", item.id).eq("shadowfax_return_booking_status", "booking");
    return json({ error: message }, knownFailure ? 422 : 502);
  }
}
async function processReturnTracking(admin: ReturnType<typeof createAdminClient>, payload: WebhookPayload, awb: string, clientOrderId: string, event: string, eventAt: string) {
  let query = admin.from("order_returns").select("id,status,return_tracking_updated_at");
  query = awb ? query.eq("return_tracking_number", awb) : query.eq("shadowfax_return_client_order_id", clientOrderId);
  const { data: item } = await query.maybeSingle();
  if (!item) return json({ ok: true, ignored: true });
  if (item.return_tracking_updated_at && new Date(item.return_tracking_updated_at).getTime() > new Date(eventAt).getTime()) return json({ ok: true, ignored: true, stale: true });
  const completed = ["rts_d", "returned_to_client", "returned_to_seller"].includes(event);
  const picked = ["picked", "recd_at_rev_hub", "recd_at_return_dc", "in_transit_for_rts", "rts_ofd"].includes(event);
  const update: Record<string, unknown> = { shadowfax_return_status_code: event, shadowfax_return_status_display: typeof payload.status === "string" ? payload.status.slice(0, 160) : event, return_tracking_location: typeof payload.current_location === "string" ? payload.current_location.slice(0, 200) : "", return_tracking_updated_at: eventAt };
  if (completed) update.status = "received_by_brand"; else if (picked) update.status = "return_shipped";
  await admin.from("order_returns").update(update).eq("id", item.id);
  return json({ ok: true });
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return json({ error: "Method not allowed." }, 405);
  const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
  const supabaseAnonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  if (!supabaseUrl || !supabaseAnonKey || !serviceRoleKey) return json({ error: "Supabase function authentication is not configured." }, 503);
  const length = Number(request.headers.get("content-length") ?? 0);
  if (length > 100_000) return json({ error: "Request is too large." }, 413);
  let input: unknown;
  try { input = await request.json(); } catch { return json({ error: "Send a valid JSON request." }, 400); }
  if (!input || typeof input !== "object") return json({ error: "Invalid request." }, 400);
  const body = input as Record<string, unknown>;
  const action = typeof body.action === "string" ? body.action : "serviceability";
  const internalKey = request.headers.get("x-offfeed-internal") ?? "";
  const isTrustedServerCall = internalKey === serviceRoleKey;
  const admin = createAdminClient(supabaseUrl, serviceRoleKey);

  const webhookSecrets = [
    Deno.env.get("SHADOWFAX_STAGING_WEBHOOK_SECRET"),
    Deno.env.get("SHADOWFAX_PRODUCTION_WEBHOOK_SECRET"),
    Deno.env.get("SHADOWFAX_WEBHOOK_SECRET"),
  ].filter((secret): secret is string => Boolean(secret?.trim()));
  const authorization = (request.headers.get("authorization") ?? "").trim();
  const providedWebhookSecret = authorization.replace(/^(?:Bearer|Token)\s+/i, "").trim();
  const isAuthenticatedWebhook = webhookSecrets.some((secret) => providedWebhookSecret === secret.trim());
  // Shadowfax's standard payload has no OFFFEED-specific action field. Separate
  // staging and production secrets authenticate callbacks without sharing API tokens.
  if (action === "webhook" || isAuthenticatedWebhook) {
    if (!isAuthenticatedWebhook) return json({ error: "Unauthorized webhook." }, 401);
    return await processTrackingWebhook(admin, body as WebhookPayload);
  }
  let authenticatedUserId = "";
  if (action === "book" || action === "quote") {
    if (!isTrustedServerCall) return json({ error: "Unauthorized server request." }, 401);
  } else if (action === "book-return" || action === "serviceability") {
    const jwt = (request.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
    if (!jwt) return json({ error: "Sign in to check courier serviceability." }, 401);
    const supabase = createClient(supabaseUrl, supabaseAnonKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: authData, error: authError } = await supabase.auth.getUser(jwt);
    if (authError || !authData.user) return json({ error: "Your session is invalid. Please sign in again." }, 401);
    if (action === "book-return") {
      authenticatedUserId = authData.user.id;
      const returnId = typeof body.returnId === "string" ? body.returnId : "";
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(returnId)) return json({ error: "A valid return request is required." }, 400);
      const ownerAuthorized = (authData.user.email ?? "").toLowerCase() === "manyagupta018@gmail.com";
      const booking = await bookReturnPickup(admin, authenticatedUserId, returnId, ownerAuthorized);
      return booking;
    }
  } else {
    return json({ error: "Unsupported Shadowfax action." }, 400);
  }

  const shadowfaxToken = Deno.env.get("SHADOWFAX_TEST_TOKEN") ?? "";
  if (!shadowfaxToken) return json({ error: "Shadowfax staging token is not configured on the server." }, 503);

  if (action === "book") {
    const sessionId = typeof body.sessionId === "string" ? body.sessionId : "";
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(sessionId)) {
      return json({ error: "A valid paid checkout session is required." }, 400);
    }
    return await bookPaidSession(admin, shadowfaxToken, sessionId);
  }

  if (action === "quote") {
    const pickupPinCode = typeof body.pickupPinCode === "string" ? body.pickupPinCode.trim() : "";
    const deliveryPinCode = typeof body.deliveryPinCode === "string" ? body.deliveryPinCode.trim() : "";
    const returnPinCode = typeof body.returnPinCode === "string" ? body.returnPinCode.trim() : "";
    const weightGrams = Number(body.weightGrams);
    if (!PIN_CODE.test(pickupPinCode) || !PIN_CODE.test(deliveryPinCode) || !PIN_CODE.test(returnPinCode)) {
      return json({ error: "Enter valid six-digit pickup, delivery and seller return PIN codes." }, 400);
    }
    if (!Number.isFinite(weightGrams) || weightGrams <= 0 || weightGrams > 30_000) {
      return json({ error: "Enter a parcel weight greater than 0 and no more than 30,000 grams." }, 400);
    }
    try {
      const [pickupServices, returnServices, deliveryServices] = await Promise.all([
        fetchPincodeServices(shadowfaxToken, "seller_pickup", pickupPinCode),
        fetchPincodeServices(shadowfaxToken, "seller_delivery", returnPinCode),
        fetchPincodeServices(shadowfaxToken, "customer_delivery", deliveryPinCode),
      ]);
      const serviceability = {
        pickup: { pinCode: pickupPinCode, service: "seller_pickup", availableTiers: pickupServices },
        sellerReturn: { pinCode: returnPinCode, service: "seller_delivery", availableTiers: returnServices },
        delivery: { pinCode: deliveryPinCode, service: "customer_delivery", availableTiers: deliveryServices },
      };
      if (!hasConfiguredServiceTier("seller_pickup", pickupServices) ||
          !hasConfiguredServiceTier("seller_delivery", returnServices) ||
          !hasConfiguredServiceTier("customer_delivery", deliveryServices)) {
        return json({ provider: "shadowfax", environment: "staging", serviceability, quote: null, error: "The route is missing a required Surface service tier." }, 422);
      }
      const rateResponse = await fetchWithShadowfaxBackoff(new URL("v1/clients/rate_calculator/", SHADOWFAX_BASE_URL), {
        method: "POST",
        headers: { Authorization: "Token " + shadowfaxToken, "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ origin_pincode: Number(pickupPinCode), destination_pincode: Number(deliveryPinCode), weight: weightGrams / 1000, service: "forward" }),
        signal: AbortSignal.timeout(12_000),
      });
      const rate = await rateResponse.json().catch(() => null) as RateQuote | null;
      if (!rateResponse.ok) throw new Error("Shadowfax rate request failed (" + rateResponse.status + ").");
      const base = Number(rate?.shipping_rate);
      const gst = Number(rate?.gst);
      if (rate?.message !== "Success" || !Number.isFinite(base) || !Number.isFinite(gst) || base < 0 || gst < 0) {
        return json({ provider: "shadowfax", environment: "staging", serviceability, quote: null, error: "Shadowfax has no rate available for this PIN-code pair and parcel weight." }, 422);
      }
      return json({
        provider: "shadowfax", environment: "staging", serviceability,
        quote: { zone: rate.zone ?? null, baseCharge: base, gst, totalCharge: Math.round((base + gst) * 100) / 100, currency: "INR", weightGrams, estimatedOnly: true },
      });
    } catch (error) {
      return json({ error: error instanceof Error ? error.message : "Shadowfax could not quote this route." }, 502);
    }
  }

  const pickupPinCode = typeof body.pickupPinCode === "string" ? body.pickupPinCode.trim() : "";
  const deliveryPinCode = typeof body.deliveryPinCode === "string" ? body.deliveryPinCode.trim() : "";
  const returnPinCode = typeof body.returnPinCode === "string" ? body.returnPinCode.trim() : "";
  if (!PIN_CODE.test(pickupPinCode) || !PIN_CODE.test(deliveryPinCode) || !PIN_CODE.test(returnPinCode)) {
    return json({ error: "Enter valid six-digit pickup, delivery and seller return PIN codes." }, 400);
  }
  try {
    const [pickupServices, returnServices, deliveryServices] = await Promise.all([
      fetchPincodeServices(shadowfaxToken, "seller_pickup", pickupPinCode),
      fetchPincodeServices(shadowfaxToken, "seller_delivery", returnPinCode),
      fetchPincodeServices(shadowfaxToken, "customer_delivery", deliveryPinCode),
    ]);
    return json({
      provider: "shadowfax",
      environment: "staging",
      pickup: { pinCode: pickupPinCode, service: "seller_pickup", availableTiers: pickupServices },
      sellerReturn: { pinCode: returnPinCode, service: "seller_delivery", availableTiers: returnServices },
      delivery: { pinCode: deliveryPinCode, service: "customer_delivery", availableTiers: deliveryServices },
    });
  } catch (error) {
    return json({ error: error instanceof Error ? error.message : "Shadowfax could not check this route." }, 502);
  }
});

import { supabaseAdmin } from "@/integrations/supabase/client.server";

type ShadowfaxEnvironment = "staging" | "production";

const SHADOWFAX_BASE_URL: Record<ShadowfaxEnvironment, string> = {
  staging: "https://dale.staging.shadowfax.in/api/",
  production: "https://dale.shadowfax.in/api/",
};

function getShadowfaxEnvironment(): ShadowfaxEnvironment {
  const configured = process.env["SHADOWFAX_ENVIRONMENT"]?.trim().toLowerCase();
  if (configured === "staging" || configured === "production") return configured;
  return process.env["SHADOWFAX_PRODUCTION_TOKEN"]?.trim() ? "production" : "staging";
}

function getShadowfaxBaseUrl() {
  return SHADOWFAX_BASE_URL[getShadowfaxEnvironment()];
}
const PIN_CODE = /^[1-9][0-9]{5}$/;

type ForwardService = "seller_pickup" | "seller_delivery" | "customer_delivery";
const SHADOWFAX_SERVICE_TIER: Record<ForwardService, string> = {
  seller_pickup: "Surface_Mkt",
  seller_delivery: "Surface_RTS",
  customer_delivery: "Surface",
};
function hasConfiguredServiceTier(service: ForwardService, tiers: string[]) {
  const required = SHADOWFAX_SERVICE_TIER[service].toLowerCase();
  return tiers.some((tier) => tier.toLowerCase() === required);
}
type ServiceabilityRow = { code: number; services: string[] };
type RateQuote = { message?: string; zone?: string | null; shipping_rate?: string | null; gst?: string | null };
type ShadowfaxQuoteLine = {
  brandApplicationId: string;
  originPinCode: string;
  weightGrams: number;
  baseChargePaise: number;
  gstPaise: number;
  totalChargePaise: number;
  zone: string | null;
};
type BrandOrder = {
  id: string;
  order_number: string;
  brand_application_id: string;
  customer_name: string;
  customer_phone: string;
  product_id: string | null;
  product_name: string;
  quantity: number;
  unit_price: number;
  payment_status: string;
};
type ShippingProfile = {
  brand_application_id: string;
  origin_pin_code: string | null;
  return_pin_code: string | null;
  pickup_contact_name: string | null;
  pickup_phone: string | null;
  pickup_address: string | null;
  return_address: string | null;
  gstin: string | null;
  parcel_weight_grams: number | null;
};
type ShipmentReply = {
  message?: string;
  data?: {
    awb_number?: string;
    status?: string;
    status_display?: string;
    promised_delivery_date?: string | null;
  };
  COID?: string;
  AWB?: string;
};

function getShadowfaxToken() {
  const environment = getShadowfaxEnvironment();
  const token = environment === "production"
    ? process.env["SHADOWFAX_PRODUCTION_TOKEN"]
    : process.env["SHADOWFAX_TEST_TOKEN"];
  if (!token) throw new Error("Shadowfax " + environment + " is not configured on the server.");
  return token;
}

function cleanPhone(value: unknown) {
  return typeof value === "string" ? value.replace(/\D/g, "") : "";
}

function safeDate(value: unknown) {
  if (typeof value !== "string") return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString().slice(0, 10) : null;
}

async function fetchPincodeServices(
  token: string,
  service: ForwardService,
  pincode: string,
  leg: "brand pickup" | "brand return" | "customer delivery",
): Promise<string[]> {
  const url = new URL("v1/clients/serviceability/", getShadowfaxBaseUrl());
  url.searchParams.set("service", service);
  url.searchParams.set("pincodes", pincode);

  for (let attempt = 0; attempt < 3; attempt += 1) {
    let response: Response;
    try {
      response = await fetch(url, {
        method: "GET",
        headers: { Authorization: "Token " + token, Accept: "application/json" },
        signal: AbortSignal.timeout(12_000),
      });
    } catch {
      if (attempt < 2) {
        await new Promise((resolve) => setTimeout(resolve, 1000 * (2 ** attempt)));
        continue;
      }
      throw new Error("Shadowfax staging could not be reached for the " + leg + " check. Please retry shortly.");
    }

    const payload = await response.json().catch(() => null) as unknown;
    if (response.ok) {
      if (!Array.isArray(payload)) throw new Error("Shadowfax staging returned an unexpected serviceability response for the " + leg + " check.");
      return (payload as ServiceabilityRow[]).find((row) => Number(row.code) === Number(pincode))?.services ?? [];
    }

    if ([429, 500, 503].includes(response.status) && attempt < 2) {
      await new Promise((resolve) => setTimeout(resolve, 1000 * (2 ** attempt)));
      continue;
    }
    if (response.status === 503) {
      throw new Error("Shadowfax staging is unavailable for the " + leg + " check (HTTP 503 after 3 attempts). Please try again later.");
    }
    throw new Error("Shadowfax staging " + leg + " check failed (HTTP " + response.status + ").");
  }

  throw new Error("Shadowfax staging could not complete the " + leg + " check.");
}

export async function quoteShadowfaxShipping(
  items: Array<{ productId: string; quantity: number }>,
  deliveryPinCode: string,
): Promise<ShadowfaxQuoteLine[]> {
  const token = getShadowfaxToken();
  if (!PIN_CODE.test(deliveryPinCode)) throw new Error("Enter a valid six-digit delivery PIN code.");

  const productIds = [...new Set(items.map((item) => item.productId))];
  const { data: products, error: productError } = await supabaseAdmin.from("brand_products")
    .select("id, brand_application_id")
    .in("id", productIds)
    .eq("status", "published")
    .eq("brand_approved", true);
  if (productError || !products || products.length !== productIds.length) {
    throw new Error("A product in your bag is no longer available. Refresh your bag and try again.");
  }

  const brandIds = [...new Set(products.map((product) => product.brand_application_id))];
  const { data: profiles, error: profileError } = await supabaseAdmin.from("brand_shipping_profiles")
    .select("brand_application_id, origin_pin_code, return_pin_code, pickup_address, return_address, parcel_weight_grams")
    .in("brand_application_id", brandIds);
  if (profileError || !profiles) throw new Error("Brand shipping details could not be loaded.");

  const profileByBrand = new Map(profiles.map((profile) => [profile.brand_application_id, profile]));
  const brandByProduct = new Map(products.map((product) => [product.id, product.brand_application_id]));
  const quantityByBrand = new Map<string, number>();
  for (const item of items) {
    const brandId = brandByProduct.get(item.productId);
    if (!brandId) throw new Error("A product in your bag is no longer available.");
    quantityByBrand.set(brandId, (quantityByBrand.get(brandId) ?? 0) + item.quantity);
  }

  const lines: ShadowfaxQuoteLine[] = [];
  for (const [brandApplicationId, quantity] of quantityByBrand) {
    const profile = profileByBrand.get(brandApplicationId);
    const originPinCode = String(profile?.origin_pin_code ?? "");
    if (!profile || !PIN_CODE.test(originPinCode)) {
      throw new Error("A brand needs to save a valid dispatch PIN before checkout.");
    }
    if (profile.return_address?.trim() &&
        profile.return_address.trim().toLowerCase() !== (profile.pickup_address ?? "").trim().toLowerCase() &&
        !profile.return_pin_code) {
      throw new Error("A brand's separate return address needs a return PIN code before checkout.");
    }
    const returnPinCode = String(profile.return_pin_code || originPinCode);
    if (!PIN_CODE.test(returnPinCode)) throw new Error("A brand needs to save a valid return PIN before checkout.");
    const weightGrams = Number(profile.parcel_weight_grams ?? 500) * quantity;
    if (!Number.isFinite(weightGrams) || weightGrams <= 0 || weightGrams > 30_000) {
      throw new Error("A brand parcel exceeds Shadowfax's 30 kg quoting limit. Contact OFFFEED support.");
    }

    const [pickupServices, returnServices, deliveryServices] = await Promise.all([
      fetchPincodeServices(token, "seller_pickup", originPinCode, "brand pickup"),
      fetchPincodeServices(token, "seller_delivery", returnPinCode, "brand return"),
      fetchPincodeServices(token, "customer_delivery", deliveryPinCode, "customer delivery"),
    ]);
    if (!hasConfiguredServiceTier("seller_pickup", pickupServices)) throw new Error("Shadowfax staging does not support the Surface marketplace pickup tier at this brand's dispatch PIN.");
    if (!hasConfiguredServiceTier("seller_delivery", returnServices)) throw new Error("Shadowfax staging does not support the Surface return tier at this brand's return PIN.");
    if (!hasConfiguredServiceTier("customer_delivery", deliveryServices)) throw new Error("Shadowfax staging does not support the Surface delivery tier at this customer PIN.");

    let rateResponse: Response | null = null;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        rateResponse = await fetch(new URL("v1/clients/rate_calculator/", getShadowfaxBaseUrl()), {
          method: "POST",
          headers: {
            Authorization: "Token " + token,
            "Content-Type": "application/json",
            Accept: "application/json",
          },
          body: JSON.stringify({
            origin_pincode: Number(originPinCode),
            destination_pincode: Number(deliveryPinCode),
            weight: weightGrams / 1000,
            service: "forward",
          }),
          signal: AbortSignal.timeout(12_000),
        });
      } catch {
        if (attempt < 2) {
          await new Promise((resolve) => setTimeout(resolve, 1000 * (2 ** attempt)));
          continue;
        }
        throw new Error("Shadowfax staging rate lookup could not be reached after 3 attempts.");
      }
      if (![429, 500, 503].includes(rateResponse.status) || attempt === 2) break;
      await new Promise((resolve) => setTimeout(resolve, 1000 * (2 ** attempt)));
    }
    if (!rateResponse) throw new Error("Shadowfax staging rate lookup could not be reached.");
    const rate = await rateResponse.json().catch(() => null) as RateQuote | null;
    if (!rateResponse.ok) {
      const suffix = rateResponse.status === 503 ? " after 3 attempts" : "";
      throw new Error("Shadowfax staging rate lookup failed (HTTP " + rateResponse.status + suffix + ").");
    }
    const base = Number(rate?.shipping_rate);
    const gst = Number(rate?.gst);
    if (rate?.message !== "Success" || !Number.isFinite(base) || !Number.isFinite(gst) || base < 0 || gst < 0) {
      throw new Error("Shadowfax staging has no rate for this PIN-code pair and parcel weight.");
    }
    lines.push({
      brandApplicationId,
      originPinCode,
      weightGrams,
      baseChargePaise: Math.round(base * 100),
      gstPaise: Math.round(gst * 100),
      totalChargePaise: Math.round((base + gst) * 100),
      zone: rate.zone ?? null,
    });
  }
  return lines;
}

export async function bookShadowfaxForPaidSession(sessionId: string) {
  try {
    const environment = getShadowfaxEnvironment();
    if (environment === "production" && process.env["RAZORPAY_MODE"] !== "live") {
      console.error("[shadowfax] Production shipment booking skipped until Razorpay is in live mode.");
      return;
    }
    const token = getShadowfaxToken();
    const { data: session, error: sessionError } = await supabaseAdmin.from("offfeed_payment_sessions")
      .select("id,status,order_ids,delivery_address,destination_pin_code")
      .eq("id", sessionId)
      .maybeSingle();
    if (sessionError || !session || session.status !== "paid" || !Array.isArray(session.order_ids) || !session.order_ids.length) {
      console.error("[shadowfax] Paid order saved, but the paid checkout session could not be verified.");
      return;
    }

    const { data: orderData, error: orderError } = await supabaseAdmin.from("brand_orders")
      .select("id,order_number,brand_application_id,customer_name,customer_phone,destination_pin_code,product_id,product_name,quantity,unit_price,payment_status")
      .in("id", session.order_ids);
    const orders = (orderData ?? []) as BrandOrder[];
    if (orderError || !orders.length || orders.some((order) => order.payment_status !== "paid")) {
      console.error("[shadowfax] Paid order saved, but paid order records could not be verified.");
      return;
    }

    const brandIds = [...new Set(orders.map((order) => order.brand_application_id))];
    const [{ data: profileData, error: profileError }, { data: brandData, error: brandError }] = await Promise.all([
      supabaseAdmin.from("brand_shipping_profiles")
        .select("brand_application_id,origin_pin_code,return_pin_code,pickup_contact_name,pickup_phone,pickup_address,return_address,gstin,parcel_weight_grams")
        .in("brand_application_id", brandIds),
      supabaseAdmin.from("brand_applications")
        .select("id,brand_name")
        .in("id", brandIds)
        .eq("status", "approved"),
    ]);
    const profiles = (profileData ?? []) as ShippingProfile[];
    if (profileError || brandError || !profileData || !brandData) {
      console.error("[shadowfax] Paid order saved, but brand pickup details could not be loaded.");
      return;
    }
    const profileByBrand = new Map(profiles.map((profile) => [profile.brand_application_id, profile]));
    const brandNameById = new Map(brandData.map((brand) => [brand.id, brand.brand_name]));

    const address = session.delivery_address && typeof session.delivery_address === "object"
      ? session.delivery_address as Record<string, unknown>
      : {};
    const customerAddress = [address.line1, address.line2, address.landmark]
      .filter((part) => typeof part === "string" && part.trim())
      .join(", ");
    const customerPhone = cleanPhone(orders[0]?.customer_phone);
    const destinationPin = String(session.destination_pin_code ?? "");
    if (!customerAddress || !PIN_CODE.test(destinationPin) || customerPhone.length < 10 || customerPhone.length > 14) {
      console.error("[shadowfax] Paid order saved, but customer delivery details are incomplete.");
      return;
    }

    const groups = new Map<string, BrandOrder[]>();
    for (const order of orders) groups.set(order.brand_application_id, [...(groups.get(order.brand_application_id) ?? []), order]);

    for (const [brandId, brandOrders] of groups) {
      const profile = profileByBrand.get(brandId);
      const brandName = brandNameById.get(brandId);
      const originPinCode = String(profile?.origin_pin_code ?? "");
      if (!profile || !brandName || !PIN_CODE.test(originPinCode) ||
          !profile.pickup_contact_name || !profile.pickup_phone || !profile.pickup_address) {
        console.error("[shadowfax] Paid order saved; brand pickup profile is incomplete.", brandId);
        continue;
      }
      const returnAddress = (profile.return_address || profile.pickup_address).trim();
      const returnPinCode = String(profile.return_pin_code || originPinCode);
      const pickupPhone = cleanPhone(profile.pickup_phone);
      if (!returnAddress || !PIN_CODE.test(returnPinCode) || pickupPhone.length < 10 || pickupPhone.length > 13) {
        console.error("[shadowfax] Paid order saved; brand return or pickup details are incomplete.", brandId);
        continue;
      }

      const quantity = brandOrders.reduce((sum, order) => sum + Number(order.quantity), 0);
      const weightGrams = Number(profile.parcel_weight_grams ?? 500) * quantity;
      const productValue = Math.round(brandOrders.reduce((sum, order) => sum + Number(order.unit_price) * Number(order.quantity), 0) * 100) / 100;
      if (!Number.isFinite(weightGrams) || weightGrams <= 0 || weightGrams > 30_000 || productValue >= 50_000) {
        console.error("[shadowfax] Paid order saved; parcel weight or value is outside the current booking limits.", brandId);
        continue;
      }

      const clientOrderId = "OFF-" + sessionId.replace(/-/g, "").slice(0, 20) + "-" + brandId.replace(/-/g, "").slice(0, 12);
      const { data: existing, error: existingError } = await supabaseAdmin.from("offfeed_shadowfax_shipments")
        .select("*")
        .eq("session_id", sessionId)
        .eq("brand_application_id", brandId)
        .maybeSingle();
      if (existingError) {
        console.error("[shadowfax] Paid order saved; existing shipment state could not be checked.", brandId);
        continue;
      }
      if (existing?.booking_status === "booked" && existing.awb_number) continue;
      if (existing) {
        console.error("[shadowfax] Paid order saved; shipment needs reconciliation before retry.", brandId);
        continue;
      }

      const { data: shipment, error: insertError } = await supabaseAdmin.from("offfeed_shadowfax_shipments")
        .insert({
          session_id: sessionId,
          brand_application_id: brandId,
          client_order_id: clientOrderId,
          order_ids: brandOrders.map((order) => order.id),
          booking_status: "booking",
        })
        .select("*")
        .single();
      if (insertError || !shipment) {
        console.error("[shadowfax] Paid order saved; shipment request could not be recorded.", brandId);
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
          pincode: Number(originPinCode),
        },
        return_details: {
          return_type: "seller",
          name: String(profile.pickup_contact_name).slice(0, 100),
          contact: pickupPhone,
          address_line_1: returnAddress,
          pincode: Number(returnPinCode),
        },
        product_details: brandOrders.map((order) => ({
          sku_name: String(order.product_name),
          sku_id: String(order.product_id ?? order.id),
          price: Number(order.unit_price),
          additional_details: { quantity: Number(order.quantity) },
        })),
      };

      try {
        const response = await fetch(new URL("v3/clients/orders/", getShadowfaxBaseUrl()), {
          method: "POST",
          headers: {
            Authorization: "Token " + token,
            "Content-Type": "application/json",
            Accept: "application/json",
          },
          body: JSON.stringify(orderBody),
          signal: AbortSignal.timeout(20_000),
        });
        const result = await response.json().catch(() => null) as ShipmentReply | null;
        const awb = result?.message === "Success" ? result.data?.awb_number
          : result?.COID === clientOrderId ? result.AWB : undefined;
        if (!response.ok || !awb) {
          const failureMessage = "Shadowfax rejected this parcel. Review the brand address and route serviceability.";
          await supabaseAdmin.from("offfeed_shadowfax_shipments")
            .update({ booking_status: "rejected", failure_message: failureMessage })
            .eq("id", shipment.id);
          console.error("[shadowfax] Paid order saved; Shadowfax rejected a parcel.", brandId, response.status);
          continue;
        }

        const promisedDate = safeDate(result?.data?.promised_delivery_date);
        const { error: savedError } = await supabaseAdmin.from("offfeed_shadowfax_shipments")
          .update({
            booking_status: "booked",
            awb_number: awb,
            status_code: result?.data?.status ?? "new",
            status_display: result?.data?.status_display ?? "New",
            promised_delivery_date: promisedDate,
            failure_message: null,
          })
          .eq("id", shipment.id);
        if (savedError) {
          await supabaseAdmin.from("offfeed_shadowfax_shipments")
            .update({
              booking_status: "unknown",
              failure_message: "Shadowfax created the shipment, but its AWB could not be saved. Reconcile before retrying.",
            })
            .eq("id", shipment.id);
          console.error("[shadowfax] Shipment was created but could not be saved; manual reconciliation is required.", brandId);
          continue;
        }
        await supabaseAdmin.from("brand_orders")
          .update({
            tracking_provider: "Shadowfax",
            tracking_number: awb,
            estimated_delivery_start: promisedDate,
            estimated_delivery_end: promisedDate,
            updated_at: new Date().toISOString(),
            status: "confirmed",
          })
          .in("id", brandOrders.map((order) => order.id))
          .eq("status", "pending");
      } catch (error) {
        await supabaseAdmin.from("offfeed_shadowfax_shipments")
          .update({
            booking_status: "unknown",
            failure_message: "Shadowfax booking outcome is unknown. Reconcile this request before retrying.",
          })
          .eq("id", shipment.id);
        console.error("[shadowfax] Booking response unavailable; manual reconciliation is required.", brandId, error instanceof Error ? error.message : "unknown error");
      }
    }
  } catch (error) {
    console.error("[shadowfax] Paid order saved, but staging booking could not be started.", error instanceof Error ? error.message : "unknown error");
  }
}

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

const checkoutSchema = z.object({
  customerName: z.string().trim().min(2).max(160),
  customerEmail: z.string().trim().email().max(254),
  customerPhone: z.string().trim().min(7).max(30),
  authAccessToken: z.string().min(1).max(8192).nullable().optional(),
  address: z.object({
    line1: z.string().trim().min(4).max(220),
    line2: z.string().trim().max(220).optional().default(""),
    city: z.string().trim().min(2).max(100),
    state: z.string().trim().min(2).max(100),
    landmark: z.string().trim().max(160).optional().default(""),
  }),
  pinCode: z.string().regex(/^[1-9][0-9]{5}$/),
  items: z.array(z.object({
    productId: z.string().uuid(),
    quantity: z.number().int().min(1).max(10),
    size: z.string().max(40).default(""),
    color: z.string().max(60).default(""),
  })).min(1).max(20),
});

export type OfffeedCheckoutResult = {
  order_id: string;
  order_number: string;
  brand_name: string;
  product_name: string;
  quantity: number;
  line_total: number;
};
type PaymentSessionRow = { session_id: string; amount_paise: number };
type FinalizedOrderRow = OfffeedCheckoutResult & { newly_created: boolean };

async function resolveCustomerUserId(accessToken?: string | null): Promise<string | null> {
  if (!accessToken) return null;
  const url = process.env["SUPABASE_URL"];
  const publishableKey = process.env["SUPABASE_PUBLISHABLE_KEY"];
  if (!url || !publishableKey) throw new Error("Checkout is temporarily unavailable. Please try again later.");
  const response = await fetch(`${url.replace(/\/$/, "")}/auth/v1/user`, {
    headers: { apikey: publishableKey, Authorization: `Bearer ${accessToken}` },
  });
  if (!response.ok) throw new Error("Your sign-in session expired. Please sign in again before checkout.");
  const user = await response.json().catch(() => null) as { id?: unknown } | null;
  if (!user || typeof user.id !== "string") throw new Error("Your sign-in session could not be verified. Please sign in again.");
  return user.id;
}

function getRazorpayConfig() {
  const keyId = process.env["RAZORPAY_KEY_ID"];
  const keySecret = process.env["RAZORPAY_KEY_SECRET"];
  const mode = process.env["RAZORPAY_MODE"];
  if (mode !== "test" || !keyId?.startsWith("rzp_test_") || !keySecret) {
    throw new Error("Razorpay test payments are not configured. Set test-mode credentials in the server environment.");
  }
  return { keyId, keySecret };
}

async function callAdminRpc<T>(name: string, body: Record<string, unknown>): Promise<T> {
  const url = process.env["SUPABASE_URL"];
  const key = process.env["SUPABASE_SERVICE_ROLE_KEY"];
  if (!url || !key) throw new Error("Checkout is temporarily unavailable. Please try again later.");
  const headers = new Headers({ apikey: key, "Content-Type": "application/json" });
  // New Supabase secret keys are opaque and must not be sent as bearer JWTs.
  if (!key.startsWith("sb_")) headers.set("Authorization", `Bearer ${key}`);
  const response = await fetch(`${url.replace(/\/$/, "")}/rest/v1/rpc/${name}`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
  const result = await response.json().catch(() => null) as unknown;
  if (!response.ok) {
    const message = typeof result === "object" && result !== null && "message" in result && typeof result.message === "string"
      ? result.message
      : "Checkout could not be prepared. Please try again.";
    throw new Error(message);
  }
  return result as T;
}

type ShadowfaxQuoteLine = {
  brandApplicationId: string;
  originPinCode: string;
  weightGrams: number;
  baseChargePaise: number;
  gstPaise: number;
  totalChargePaise: number;
  zone: string | null;
};

async function quoteShadowfaxShipping(items: Array<{ productId: string; quantity: number }>, deliveryPinCode: string) {
  const supabaseUrl = process.env["SUPABASE_URL"];
  const supabaseAnonKey = process.env["SUPABASE_ANON_KEY"] ?? process.env["SUPABASE_PUBLISHABLE_KEY"];
  const serviceRoleKey = process.env["SUPABASE_SERVICE_ROLE_KEY"];
  if (!supabaseUrl || !supabaseAnonKey || !serviceRoleKey) {
    throw new Error("OFFFEED shipping quotes are not configured. Please try again later.");
  }
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const productIds = [...new Set(items.map((item) => item.productId))];
  const { data: products, error: productError } = await supabaseAdmin.from("brand_products")
    .select("id, brand_application_id").in("id", productIds).eq("status", "published").eq("brand_approved", true);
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
    if (!profile?.origin_pin_code) throw new Error("A brand needs to complete its shipping profile before checkout.");
    if (profile.return_address?.trim() &&
        profile.return_address.trim().toLowerCase() !== (profile.pickup_address ?? "").trim().toLowerCase() &&
        !profile.return_pin_code) {
      throw new Error("A brand's separate return address needs a return PIN code before this route can be checked.");
    }
    const returnPinCode = profile.return_pin_code ?? profile.origin_pin_code;
    const weightGrams = Number(profile.parcel_weight_grams ?? 500) * quantity;
    if (!Number.isFinite(weightGrams) || weightGrams <= 0 || weightGrams > 30_000) {
      throw new Error("A brand parcel exceeds Shadowfax's 30 kg quoting limit. Contact OFFFEED support for this order.");
    }
    const response = await fetch(`${supabaseUrl.replace(/\/$/, "")}/functions/v1/shadowfax-staging`, {
      method: "POST",
      headers: {
        apikey: supabaseAnonKey,
        "Content-Type": "application/json",
        "x-offfeed-internal": serviceRoleKey,
      },
      body: JSON.stringify({
        action: "quote",
        pickupPinCode: profile.origin_pin_code,
        returnPinCode,
        deliveryPinCode,
        weightGrams,
      }),
      signal: AbortSignal.timeout(25_000),
    });
    const result = await response.json().catch(() => null) as {
      quote?: { zone?: string | null; baseCharge?: number; gst?: number; totalCharge?: number };
      error?: string;
    } | null;
    if (!response.ok || !result?.quote ||
        !Number.isFinite(result.quote.baseCharge) || !Number.isFinite(result.quote.gst) ||
        !Number.isFinite(result.quote.totalCharge)) {
      throw new Error(result?.error ?? "Shadowfax couldn't quote shipping for one of the parcels. Please check the delivery PIN and try again.");
    }
    lines.push({
      brandApplicationId,
      originPinCode: profile.origin_pin_code,
      weightGrams,
      baseChargePaise: Math.round(Number(result.quote.baseCharge) * 100),
      gstPaise: Math.round(Number(result.quote.gst) * 100),
      totalChargePaise: Math.round(Number(result.quote.totalCharge) * 100),
      zone: result.quote.zone ?? null,
    });
  }
  return lines;
}

async function razorpayRequest<T>(path: string, method: "GET" | "POST", payload?: Record<string, unknown>): Promise<T> {
  const { keyId, keySecret } = getRazorpayConfig();
  const authorization = Buffer.from(`${keyId}:${keySecret}`).toString("base64");
  const response = await fetch(`https://api.razorpay.com/v1/${path}`, {
    method,
    headers: {
      Authorization: `Basic ${authorization}`,
      "Content-Type": "application/json",
    },
    ...(payload ? { body: JSON.stringify(payload) } : {}),
  });
  const result = await response.json().catch(() => null) as unknown;
  if (!response.ok) {
    const description = typeof result === "object" && result !== null && "error" in result &&
      typeof result.error === "object" && result.error !== null && "description" in result.error &&
      typeof result.error.description === "string" ? result.error.description : "Payment provider request failed.";
    throw new Error(description);
  }
  return result as T;
}

export const createOfffeedRazorpayOrder = createServerFn({ method: "POST" })
  .inputValidator((input) => checkoutSchema.parse(input))
  .handler(async ({ data }) => {
    const { keyId } = getRazorpayConfig();
    const customerUserId = await resolveCustomerUserId(data.authAccessToken);
    const prepared = await callAdminRpc<PaymentSessionRow[]>("prepare_offfeed_razorpay_session", {
      p_customer_user_id: customerUserId,
      p_customer_name: data.customerName,
      p_customer_email: data.customerEmail,
      p_customer_phone: data.customerPhone,
      p_delivery_address: data.address,
      p_destination_pin_code: data.pinCode,
      p_items: data.items,
    });
    const session = Array.isArray(prepared) ? prepared[0] : undefined;
    if (!session?.session_id || !Number.isInteger(Number(session.amount_paise)) || Number(session.amount_paise) <= 0) {
      throw new Error("The checkout amount could not be confirmed. Please refresh your bag and try again.");
    }

    const quoteLines = await quoteShadowfaxShipping(data.items.map(({ productId, quantity }) => ({ productId, quantity })), data.pinCode);
    const customerShippingPaise = Number(session.amount_paise) < 99900
      ? quoteLines.reduce((sum, line) => sum + line.totalChargePaise, 0)
      : 0;
    const shippingSession = await callAdminRpc<{ amount_paise: number }[]>("apply_offfeed_shipping_quote", {
      p_session_id: session.session_id,
      p_shipping_amount_paise: customerShippingPaise,
      p_shipping_quotes: quoteLines,
    });
    const payablePaise = Number(Array.isArray(shippingSession) ? shippingSession[0]?.amount_paise : NaN);
    if (!Number.isInteger(payablePaise) || payablePaise <= 0) throw new Error("The shipping total could not be confirmed. Please try checkout again.");

    const razorpayOrder = await razorpayRequest<{ id: string; amount: number; currency: string }>("orders", "POST", {
      amount: payablePaise,
      currency: "INR",
      receipt: session.session_id,
      notes: { offfeed_payment_session: session.session_id },
    });
    if (razorpayOrder.amount !== payablePaise || razorpayOrder.currency !== "INR") {
      throw new Error("Razorpay returned an unexpected checkout amount. Please contact OFFFEED support.");
    }

    await callAdminRpc<null>("attach_offfeed_razorpay_order", {
      p_session_id: session.session_id,
      p_razorpay_order_id: razorpayOrder.id,
    });
    return {
      sessionId: session.session_id,
      keyId,
      orderId: razorpayOrder.id,
      amount: razorpayOrder.amount,
      shippingAmountPaise: customerShippingPaise,
      shippingQuotes: quoteLines,
      currency: razorpayOrder.currency,
      customerName: data.customerName,
      customerEmail: data.customerEmail,
      customerPhone: data.customerPhone,
    };
  });

const verifySchema = z.object({
  sessionId: z.string().uuid(),
  orderId: z.string().min(1).max(80),
  paymentId: z.string().min(1).max(80),
  signature: z.string().min(1).max(256),
});

export const verifyOfffeedRazorpayPayment = createServerFn({ method: "POST" })
  .inputValidator((input) => verifySchema.parse(input))
  .handler(async ({ data }) => {
    const { keySecret } = getRazorpayConfig();
    const { createHmac, timingSafeEqual } = await import("node:crypto");
    const expected = createHmac("sha256", keySecret).update(`${data.orderId}|${data.paymentId}`).digest();
    let received: Buffer;
    try {
      received = Buffer.from(data.signature, "hex");
    } catch {
      throw new Error("Payment verification failed. Please contact OFFFEED support before retrying.");
    }
    if (received.length !== expected.length || !timingSafeEqual(received, expected)) {
      throw new Error("Razorpay could not verify this payment. Please contact OFFFEED support before retrying.");
    }

    let payment = await razorpayRequest<{
      id: string; order_id: string; amount: number; currency: string; status: string;
    }>(`payments/${encodeURIComponent(data.paymentId)}`, "GET");
    if (payment.order_id !== data.orderId || payment.currency !== "INR") {
      throw new Error("Payment details do not match this checkout.");
    }
    if (payment.status === "authorized") {
      payment = await razorpayRequest(`payments/${encodeURIComponent(data.paymentId)}/capture`, "POST", { amount: payment.amount });
    }
    if (payment.status !== "captured") {
      throw new Error("Payment has not been captured yet. Please wait a moment and retry verification.");
    }

    // The database session is the source of truth for the amount; the server verifies the provider's
    // captured payment amount against it before creating any brand-visible orders.
    const sessionUrl = process.env["SUPABASE_URL"];
    const serviceKey = process.env["SUPABASE_SERVICE_ROLE_KEY"];
    if (!sessionUrl || !serviceKey) throw new Error("Checkout is temporarily unavailable. Please try again later.");
    const sessionHeaders = new Headers({ apikey: serviceKey });
    if (!serviceKey.startsWith("sb_")) sessionHeaders.set("Authorization", `Bearer ${serviceKey}`);
    const sessionResponse = await fetch(
      `${sessionUrl.replace(/\/$/, "")}/rest/v1/offfeed_payment_sessions?id=eq.${encodeURIComponent(data.sessionId)}&select=amount_paise,razorpay_order_id,status`,
      { headers: sessionHeaders },
    );
    const sessionRows = await sessionResponse.json().catch(() => null) as Array<{ amount_paise: number; razorpay_order_id: string; status: string }> | null;
    const session = sessionRows?.[0];
    if (!sessionResponse.ok || !session || session.razorpay_order_id !== data.orderId || Number(session.amount_paise) !== payment.amount) {
      throw new Error("The captured amount does not match OFFFEED’s checkout. Please contact OFFFEED support.");
    }

    const finalized = await callAdminRpc<FinalizedOrderRow[]>("complete_offfeed_razorpay_session", {
      p_session_id: data.sessionId,
      p_razorpay_order_id: data.orderId,
      p_razorpay_payment_id: data.paymentId,
    });
    if (!Array.isArray(finalized) || finalized.length === 0) {
      throw new Error("Payment was received but the order could not be finalized. Please contact OFFFEED support with your payment ID.");
    }
    await notifyBrands(finalized.filter((order) => order.newly_created).map((order) => order.order_id));
    // The payment and orders are already final. A carrier outage must not turn a captured payment into a client error.
    await bookShadowfaxForPaidSession(data.sessionId);
    return finalized.map(({ newly_created: _newlyCreated, ...order }) => order);
  });

async function bookShadowfaxForPaidSession(sessionId: string) {
  const supabaseUrl = process.env["SUPABASE_URL"];
  const supabaseAnonKey = process.env["SUPABASE_ANON_KEY"] ?? process.env["SUPABASE_PUBLISHABLE_KEY"];
  const serviceRoleKey = process.env["SUPABASE_SERVICE_ROLE_KEY"];
  if (!supabaseUrl || !supabaseAnonKey || !serviceRoleKey) {
    console.error("[shadowfax] Paid order saved; server-to-server booking is not configured.");
    return;
  }
  try {
    const response = await fetch(`${supabaseUrl.replace(/\/$/, "")}/functions/v1/shadowfax-staging`, {
      method: "POST",
      headers: {
        apikey: supabaseAnonKey,
        "Content-Type": "application/json",
        "x-offfeed-internal": serviceRoleKey,
      },
      body: JSON.stringify({ action: "book", sessionId }),
      signal: AbortSignal.timeout(45_000),
    });
    const result = await response.json().catch(() => null) as {
      shipments?: Array<{ status?: string; error?: string; brandApplicationId?: string }>;
      error?: string;
    } | null;
    if (!response.ok || result?.error) {
      console.error("[shadowfax] Paid order saved; shipment booking needs attention.", result?.error ?? response.status);
      return;
    }
    for (const shipment of result?.shipments ?? []) {
      if (shipment.status !== "booked") {
        console.error("[shadowfax] Shipment needs reconciliation.", shipment.brandApplicationId ?? "brand", shipment.error ?? shipment.status);
      }
    }
  } catch (error) {
    console.error("[shadowfax] Paid order saved; shipment booking response was unavailable.", error instanceof Error ? error.message : "unknown error");
  }
}

async function notifyBrands(orderIds: string[]) {
  if (!orderIds.length) return;
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: orders, error: orderError } = await supabaseAdmin
      .from("brand_orders")
      .select("id, brand_application_id, order_number, customer_name, customer_email, product_name, quantity, unit_price, selected_size, selected_color")
      .in("id", orderIds);
    if (orderError) throw orderError;
    const applicationIds = [...new Set((orders ?? []).map((order) => order.brand_application_id))];
    const { data: applications, error: applicationsError } = await supabaseAdmin
      .from("brand_applications")
      .select("id, brand_name, email")
      .in("id", applicationIds);
    if (applicationsError) throw applicationsError;
    const applicationById = new Map((applications ?? []).map((application) => [application.id, application]));
    const { sendOrderNotificationEmails } = await import("./brand-notification.server");
    for (const order of orders ?? []) {
      const application = applicationById.get(order.brand_application_id);
      if (!application) continue;
      try {
        await sendOrderNotificationEmails({
          orderNumber: order.order_number,
          customerName: order.customer_name,
          customerEmail: order.customer_email,
          brandName: application.brand_name,
          brandEmail: application.email,
          productName: order.product_name,
          quantity: order.quantity,
          lineTotal: Number(order.unit_price) * order.quantity,
          selectedSize: order.selected_size,
          selectedColor: order.selected_color,
        });
      } catch (error) {
        console.error("[razorpay] Paid order was saved, but its notification email failed", order.order_number, error);
      }
    }
  } catch (error) {
    // Payment and order are already confirmed; email failure must not undo them.
    console.error("[razorpay] Paid order was saved, but brand notifications could not be loaded", error);
  }
}

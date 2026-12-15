import { createHmac, timingSafeEqual } from "node:crypto";
import { createFileRoute } from "@tanstack/react-router";

const MAX_WEBHOOK_BYTES = 1_000_000;

function jsonResponse(body: Record<string, unknown>, status = 200) {
  return Response.json(body, { status });
}

async function readLimitedBody(request: Request): Promise<Uint8Array> {
  const declaredLength = Number(request.headers.get("content-length") ?? 0);
  if (declaredLength > MAX_WEBHOOK_BYTES) throw Object.assign(new Error("Webhook body too large"), { status: 413 });
  if (!request.body) throw Object.assign(new Error("Missing webhook body"), { status: 400 });

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_WEBHOOK_BYTES) {
      await reader.cancel();
      throw Object.assign(new Error("Webhook body too large"), { status: 413 });
    }
    chunks.push(value);
  }

  const body = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body;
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
    const { sendOrderNotificationEmails } = await import("@/lib/brand-notification.server");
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
        console.error("[razorpay-webhook] Order was saved, but its notification email failed", order.order_number, error);
      }
    }
  } catch (error) {
    console.error("[razorpay-webhook] Order was saved, but brand notifications could not be loaded", error);
  }
}

async function receiveRazorpayWebhook(request: Request): Promise<Response> {
  const webhookSecret = process.env["RAZORPAY_WEBHOOK_SECRET"];
  if (!webhookSecret) return jsonResponse({ error: "Webhook is not configured" }, 503);

  if (!(request.headers.get("content-type") ?? "").toLowerCase().includes("application/json")) {
    return jsonResponse({ error: "Expected a JSON webhook" }, 415);
  }

  let rawBody: Uint8Array;
  try {
    rawBody = await readLimitedBody(request);
  } catch (error) {
    const status = error instanceof Error && "status" in error ? Number((error as Error & { status: number }).status) : 400;
    return jsonResponse({ error: status === 413 ? "Webhook body too large" : "Invalid webhook request" }, status);
  }

  const signature = request.headers.get("x-razorpay-signature") ?? "";
  if (!/^[0-9a-f]{64}$/i.test(signature)) return jsonResponse({ error: "Invalid signature" }, 400);
  const expectedSignature = createHmac("sha256", webhookSecret).update(rawBody).digest();
  const receivedSignature = Buffer.from(signature, "hex");
  if (receivedSignature.length !== expectedSignature.length || !timingSafeEqual(receivedSignature, expectedSignature)) {
    return jsonResponse({ error: "Invalid signature" }, 400);
  }

  let event: any;
  try {
    event = JSON.parse(Buffer.from(rawBody).toString("utf8"));
  } catch {
    return jsonResponse({ error: "Invalid JSON" }, 400);
  }
  if (!event || typeof event.event !== "string") return jsonResponse({ error: "Invalid event" }, 400);
  if (event.event !== "payment.captured") return jsonResponse({ received: true });

  const eventPayment = event.payload?.payment?.entity;
  if (!eventPayment || typeof eventPayment.id !== "string" || typeof eventPayment.order_id !== "string") {
    return jsonResponse({ error: "Missing captured payment details" }, 400);
  }

  const mode = process.env["RAZORPAY_MODE"];
  const liveEnabled = process.env["RAZORPAY_LIVE_PAYMENTS_ENABLED"] === "true";
  const keyId = process.env["RAZORPAY_KEY_ID"];
  const keySecret = process.env["RAZORPAY_KEY_SECRET"];
  const liveConfigured = mode === "live" && liveEnabled && keyId?.startsWith("rzp_live_") && Boolean(keySecret);
  const testConfigured = mode === "test" && keyId?.startsWith("rzp_test_") && Boolean(keySecret);
  if (!liveConfigured && !testConfigured) return jsonResponse({ error: "Payment mode is not configured" }, 503);

  try {
    const authorization = "Basic " + Buffer.from(String(keyId) + ":" + String(keySecret)).toString("base64");
    const paymentResponse = await fetch(
      "https://api.razorpay.com/v1/payments/" + encodeURIComponent(eventPayment.id),
      { headers: { Authorization: authorization }, signal: AbortSignal.timeout(4500) },
    );
    const payment = await paymentResponse.json().catch(() => null) as {
      id?: string; order_id?: string; amount?: number; currency?: string; status?: string;
    } | null;
    if (!paymentResponse.ok || !payment) throw new Error("Could not verify captured payment with Razorpay.");
    if (payment.id !== eventPayment.id || payment.order_id !== eventPayment.order_id || payment.currency !== "INR" || payment.status !== "captured") {
      throw new Error("Captured payment details do not match Razorpay's current record.");
    }

    const supabaseUrl = process.env["SUPABASE_URL"];
    const serviceKey = process.env["SUPABASE_SERVICE_ROLE_KEY"];
    if (!supabaseUrl || !serviceKey) throw new Error("Supabase server settings are not configured.");

    const sessionUrl = new URL(supabaseUrl.replace(/\/$/, "") + "/rest/v1/offfeed_payment_sessions");
    sessionUrl.searchParams.set("razorpay_order_id", "eq." + payment.order_id);
    sessionUrl.searchParams.set("select", "id,amount_paise,razorpay_order_id,status");
    const headers = new Headers({ apikey: serviceKey });
    if (!serviceKey.startsWith("sb_")) headers.set("Authorization", "Bearer " + serviceKey);
    const sessionResponse = await fetch(sessionUrl, { headers, signal: AbortSignal.timeout(4500) });
    const sessionRows = await sessionResponse.json().catch(() => null) as Array<{
      id: string; amount_paise: number; razorpay_order_id: string; status: string;
    }> | null;
    const session = sessionRows?.[0];
    if (!sessionResponse.ok || !session || session.razorpay_order_id !== payment.order_id ||
        Number(session.amount_paise) !== payment.amount) {
      throw new Error("Captured payment could not be matched to the saved OFFFEED checkout.");
    }

    const rpcResponse = await fetch(
      supabaseUrl.replace(/\/$/, "") + "/rest/v1/rpc/complete_offfeed_razorpay_session",
      {
        method: "POST",
        headers: new Headers({ ...Object.fromEntries(headers.entries()), "Content-Type": "application/json" }),
        body: JSON.stringify({
          p_session_id: session.id,
          p_razorpay_order_id: payment.order_id,
          p_razorpay_payment_id: payment.id,
        }),
        signal: AbortSignal.timeout(4500),
      },
    );
    const finalized = await rpcResponse.json().catch(() => null) as Array<{
      order_id: string; newly_created: boolean;
    }> | null;
    if (!rpcResponse.ok || !Array.isArray(finalized) || finalized.length === 0) {
      throw new Error("The captured payment order could not be finalized in OFFFEED.");
    }

    await notifyBrands(finalized.filter((order) => order.newly_created).map((order) => order.order_id));
    return jsonResponse({ received: true });
  } catch (error) {
    console.error("[razorpay-webhook] Reconciliation failed", error instanceof Error ? error.message : "Unknown error");
    return jsonResponse({ error: "Payment reconciliation failed; Razorpay may retry this event" }, 500);
  }
}

export const Route = createFileRoute("/api/razorpay-webhook")({
  server: {
    handlers: {
      POST: async ({ request }) => receiveRazorpayWebhook(request),
    },
  },
});

import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
};

const SHADOWFAX_BASE_URL = "https://dale.staging.shadowfax.in/api/";
const PIN_CODE = /^[1-9][0-9]{5}$/;

type ServiceabilityRow = { code: number; services: string[] };
type ForwardService = "seller_pickup" | "seller_delivery" | "customer_delivery";
type RateQuote = { message?: string; zone?: string | null; shipping_rate?: string | null; gst?: string | null };

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: corsHeaders });
}

async function fetchPincodeServices(token: string, service: ForwardService, pincode: string) {
  // Keep the /api/ base path when resolving the endpoint.
  const url = new URL("v1/clients/serviceability/", SHADOWFAX_BASE_URL);
  url.searchParams.set("service", service);
  url.searchParams.set("pincodes", pincode);

  const response = await fetch(url, {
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

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return json({ error: "Method not allowed." }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const supabaseAnonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const shadowfaxToken = Deno.env.get("SHADOWFAX_TEST_TOKEN");
  if (!supabaseUrl || !supabaseAnonKey) return json({ error: "Supabase function authentication is not configured." }, 503);
  if (!shadowfaxToken) return json({ error: "Shadowfax staging token is not configured on the server." }, 503);

  const internalKey = request.headers.get("x-offfeed-internal") ?? "";
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  const isTrustedServerCall = Boolean(serviceRoleKey && internalKey === serviceRoleKey);
  if (!isTrustedServerCall) {
    const authHeader = request.headers.get("Authorization") ?? "";
    const jwt = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";
    if (!jwt) return json({ error: "Sign in to check courier serviceability." }, 401);

    const supabase = createClient(supabaseUrl, supabaseAnonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: authData, error: authError } = await supabase.auth.getUser(jwt);
    if (authError || !authData.user) return json({ error: "Your session is invalid. Please sign in again." }, 401);
  }

  let input: unknown;
  try {
    input = await request.json();
  } catch {
    return json({ error: "Send a valid JSON request." }, 400);
  }
  if (!input || typeof input !== "object") return json({ error: "Invalid request." }, 400);

  const body = input as Record<string, unknown>;
  const action = body.action === "quote" ? "quote" : "serviceability";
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

    const serviceability = {
      pickup: { pinCode: pickupPinCode, service: "seller_pickup", availableTiers: pickupServices },
      sellerReturn: { pinCode: returnPinCode, service: "seller_delivery", availableTiers: returnServices },
      delivery: { pinCode: deliveryPinCode, service: "customer_delivery", availableTiers: deliveryServices },
    };
    if (action === "serviceability") {
      return json({ provider: "shadowfax", environment: "staging", ...serviceability });
    }

    const weightGrams = Number(body.weightGrams);
    if (!Number.isFinite(weightGrams) || weightGrams <= 0 || weightGrams > 30_000) {
      return json({ error: "Enter a parcel weight greater than 0 and no more than 30,000 grams." }, 400);
    }
    if (!pickupServices.length || !returnServices.length || !deliveryServices.length) {
      return json({
        provider: "shadowfax",
        environment: "staging",
        serviceability,
        quote: null,
        error: "At least one shipment leg is not serviceable for this route.",
      }, 422);
    }

    const rateUrl = new URL("v1/clients/rate_calculator/", SHADOWFAX_BASE_URL);
    const rateResponse = await fetch(rateUrl, {
      method: "POST",
      headers: { Authorization: `Token ${shadowfaxToken}`, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({
        origin_pincode: Number(pickupPinCode),
        destination_pincode: Number(deliveryPinCode),
        weight: weightGrams / 1000,
        service: "forward",
      }),
      signal: AbortSignal.timeout(12_000),
    });
    const rate = await rateResponse.json().catch(() => null) as RateQuote | null;
    if (!rateResponse.ok) throw new Error(`Shadowfax rate request failed (${rateResponse.status}).`);
    const base = Number(rate?.shipping_rate);
    const gst = Number(rate?.gst);
    if (rate?.message !== "Success" || !Number.isFinite(base) || !Number.isFinite(gst) || base < 0 || gst < 0) {
      return json({
        provider: "shadowfax",
        environment: "staging",
        serviceability,
        quote: null,
        error: "Shadowfax has no rate available for this PIN-code pair and parcel weight.",
      }, 422);
    }
    return json({
      provider: "shadowfax",
      environment: "staging",
      serviceability,
      quote: {
        zone: rate.zone ?? null,
        baseCharge: base,
        gst,
        totalCharge: Math.round((base + gst) * 100) / 100,
        currency: "INR",
        weightGrams,
        estimatedOnly: true,
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Shadowfax could not check this route.";
    return json({ error: message }, 502);
  }
});
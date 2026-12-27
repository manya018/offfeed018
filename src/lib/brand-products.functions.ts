import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";

const audienceValues = ["her", "him", "home"] as const;
const sizeChartSchema = z.object({ columns: z.array(z.string().trim().min(1).max(40)).min(1).max(30), rows: z.array(z.object({ label: z.string().trim().min(1).max(80), values: z.array(z.string().trim().max(40)).max(30) })).max(40), unit: z.string().trim().max(20).optional() }).nullable();
const productSchema = z.object({
  name: z.string().trim().min(2).max(160),
  description: z.string().trim().min(10).max(2000),
  category: z.string().trim().min(1).max(80),
  price: z.number().positive().max(100000000),
  productUrl: z.string().url().max(2048).optional().nullable(),
  imagePath: z.string().min(1).max(2048),
  imagePaths: z.array(z.string().min(1).max(2048)).min(1).max(6).optional(),
  sizes: z.array(z.string().trim().min(1).max(40)).max(30),
  sizeChart: sizeChartSchema.optional(),
  arWidthMm: z.number().positive().max(500).nullable().optional(),
  arHeightMm: z.number().positive().max(500).nullable().optional(),
  colors: z.array(z.string().trim().min(1).max(60)).max(30),
  tags: z.array(z.string().trim().min(1).max(40)).max(30),
  audience: z.array(z.enum(audienceValues)).min(1),
}).refine((product) => (product.arWidthMm == null) === (product.arHeightMm == null), {
  message: "Enter both product dimensions or leave both blank.",
  path: ["arHeightMm"],
});


const trustedTrackingHosts = new Set(["delhivery.com", "bluedart.com", "dtdc.in", "dtdc.com", "shiprocket.in", "ecomexpress.in", "xpressbees.com", "shadowfax.in", "indiapost.gov.in"]);
function validateTrackingUrl(value: string) {
  if (!value) return "";
  let url: URL;
  try { url = new URL(value); } catch { throw new Error("Use a supported courier tracking link."); }
  const host = url.hostname.toLowerCase().replace(/\\.$/, "");
  const trusted = [...trustedTrackingHosts].some((domain) => host === domain || host.endsWith("." + domain));
  if (url.protocol !== "https:" || !trusted || url.username || url.password || (url.port && url.port !== "443")) {
    throw new Error("Use an HTTPS tracking link from a supported courier, such as Delhivery, Blue Dart, DTDC, Shiprocket, or India Post.");
  }
  return url.toString();
}
const importedProductsSchema = z.object({
  audience: z.array(z.enum(audienceValues)).min(1),
  products: z.array(z.object({
    name: z.string().trim().min(2).max(160),
    description: z.string().trim().min(10).max(2000),
    category: z.string().trim().min(1).max(80),
    price: z.number().positive().max(100000000),
    productUrl: z.string().url().max(2048),
    imageUrl: z.string().url().max(2048),
    sizes: z.array(z.string().trim().min(1).max(40)).max(30),
    colors: z.array(z.string().trim().min(1).max(60)).max(30),
  })).min(1).max(25),
});
const shopifyFeedSchema = z.object({
  products: z.array(z.object({
    id: z.union([z.string(), z.number()]),
    title: z.string(),
    handle: z.string(),
    body_html: z.string().nullable().optional(),
    images: z.array(z.object({ src: z.string() })).optional(),
    options: z.array(z.object({ name: z.string(), values: z.array(z.string()) })).optional(),
    variants: z.array(z.object({
      price: z.string(),
      available: z.boolean().optional(),
      option1: z.string().nullable().optional(),
      option2: z.string().nullable().optional(),
      option3: z.string().nullable().optional(),
    })).optional(),
  })).max(100),
});

type ShopifyProduct = z.infer<typeof shopifyFeedSchema>["products"][number];

async function getApprovedApplication(context: { supabase: SupabaseClient<Database>; userId: string }) {
  const { data, error } = await context.supabase
    .from("brand_applications")
    .select("id, brand_name, status, audience, commission_rate, website_url")
    .eq("user_id", context.userId)
    .maybeSingle();
  if (error || !data) throw new Error("We couldn't find your brand application.");
  if (data.status !== "approved") throw new Error("Product listing opens after your brand is approved.");
  return data;
}

function normalizedHost(value: string) {
  const url = new URL(value);
  if (url.protocol !== "https:" || url.username || url.password || (url.port && url.port !== "443")) {
    throw new Error("Use your registered HTTPS store address to import products.");
  }
  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  if (!host.includes(".") || host === "localhost" || /^\d+(\.\d+){3}$/.test(host) || host.includes(":")) {
    throw new Error("That store address can't be used for importing.");
  }
  return { host, origin: url.origin };
}

async function readLimitedJson(response: Response) {
  const declaredLength = Number(response.headers.get("content-length") ?? 0);
  if (declaredLength > 5_000_000) throw new Error("The product feed is too large to import safely.");
  if (!response.body) throw new Error("The store returned an empty product feed.");
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > 5_000_000) {
      await reader.cancel();
      throw new Error("The product feed is too large to import safely.");
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return JSON.parse(new TextDecoder().decode(bytes)) as unknown;
}

function cleanDescription(value: string | null | undefined) {
  return (value ?? "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, 2000);
}

function mapShopifyProduct(product: ShopifyProduct, origin: string) {
  const variants = product.variants ?? [];
  const variant = variants.find((item) => item.available !== false && Number.isFinite(Number(item.price)) && Number(item.price) > 0)
    ?? variants.find((item) => Number.isFinite(Number(item.price)) && Number(item.price) > 0);
  const price = Number(variant?.price);
  if (!Number.isFinite(price) || price <= 0) return null;

  const options = product.options ?? [];
  const collectOption = (terms: RegExp) => {
    const optionIndex = options.findIndex((option) => terms.test(option.name));
    if (optionIndex < 0) return [];
    const key = `option${optionIndex + 1}` as "option1" | "option2" | "option3";
    return [...new Set(variants.map((item) => item[key]?.trim()).filter((value): value is string => Boolean(value && value.toLowerCase() !== "default title")))].slice(0, 30);
  };
  const image = product.images?.find((item) => item.src.startsWith("https://") && (() => {
    try {
      const host = new URL(item.src).hostname.toLowerCase();
      return host === "cdn.shopify.com";
    } catch { return false; }
  })())?.src ?? null;

  return {
    externalId: String(product.id),
    name: product.title.trim().slice(0, 160),
    description: cleanDescription(product.body_html) || "Imported from the brand's Shopify catalog. Add a product description before publishing.",
    price,
    productUrl: `${origin}/products/${encodeURIComponent(product.handle)}`,
    imagePath: image,
    sizes: collectOption(/size/i),
    colors: collectOption(/colou?r/i),
    category: "Fashion",
  };
}

export const getBrandWorkspace = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data: application, error } = await context.supabase
      .from("brand_applications")
      .select("id, brand_name, status, audience, audience_categories, commission_rate, website_url, public_handle")
      .eq("user_id", context.userId)
      .maybeSingle();
    if (error || !application) throw new Error("No brand application is connected to this account.");

    let { data: products, error: productError } = application.status === "approved"
      ? await context.supabase.from("brand_products").select("id, product_name, description, category, price, product_url, image_path, image_paths, ar_image_path, ar_model_path, ar_width_mm, ar_height_mm, in_stock, sizes, size_chart, colors, tags, audience, source, status, created_at").eq("user_id", context.userId).order("created_at", { ascending: false })
      : { data: [], error: null };
    let productRows: Array<any> = products ?? [];

    // Keep the brand workspace available when the recent AR columns have not yet
    // reached the connected database. AR editing becomes available after its migration.
    if (productError && application.status === "approved" && /ar_image_path|ar_width_mm|ar_height_mm|in_stock|schema cache/i.test(productError.message ?? "")) {
      const fallback = await context.supabase.from("brand_products")
        .select("id, product_name, description, category, price, product_url, image_path, image_paths, sizes, size_chart, colors, tags, audience, source, status, created_at")
        .eq("user_id", context.userId).order("created_at", { ascending: false });
      if (!fallback.error) {
        productRows = (fallback.data ?? []).map((product) => ({ ...product, ar_image_path: null, ar_model_path: null, ar_width_mm: null, ar_height_mm: null, in_stock: true }));
        productError = null;
      } else {
        productError = fallback.error;
      }
    }
    if (productError) throw new Error("Your product list could not be loaded.");
    const { data: sizeGuides, error: sizeGuideError } = application.status === "approved"
      ? await context.supabase.from("brand_size_guides").select("id, category, size_chart, updated_at").eq("user_id", context.userId).order("category")
      : { data: [], error: null };
    if (sizeGuideError) throw new Error("Your saved size guides could not be loaded.");
    const sizeGuideByCategory = new Map((sizeGuides ?? []).map((guide) => [guide.category, guide.size_chart]));
    const paths = [...new Set(productRows.flatMap((product) => [product.image_path, product.ar_image_path, product.ar_model_path, ...(product.image_paths ?? [])]).filter((path): path is string => Boolean(path && !path.startsWith("https://"))))];
    const { data: signedFiles, error: signedError } = paths.length
      ? await context.supabase.storage.from("brand-product-images").createSignedUrls(paths, 3600)
      : { data: [], error: null };
    if (signedError) throw new Error("Product images couldn't be loaded.");
    const imageUrls = new Map((signedFiles ?? []).map((file) => [file.path, file.signedUrl]));
    const { data: shippingProfile, error: shippingError } = application.status === "approved"
      ? await context.supabase.from("brand_shipping_profiles").select("origin_pin_code, return_pin_code, processing_days_min, processing_days_max, shipping_note, pickup_contact_name, pickup_phone, pickup_address, return_address, gstin, parcel_weight_grams, parcel_length_cm, parcel_width_cm, parcel_height_cm").eq("brand_application_id", application.id).maybeSingle()
      : { data: null, error: null };
    // A pending migration must not prevent the rest of the brand dashboard from loading.
    const safeShippingProfile = shippingError ? null : shippingProfile;
    const { data: orderRows, error: ordersError } = application.status === "approved"
      ? await context.supabase.from("brand_orders")
          .select("id, order_number, customer_name, customer_email, customer_phone, delivery_address, destination_pin_code, product_name, selected_size, selected_color, quantity, unit_price, currency, status, tracking_provider, tracking_number, tracking_url, estimated_delivery_start, estimated_delivery_end, dispatched_at, delivered_at, created_at")
          .eq("brand_application_id", application.id)
          .order("created_at", { ascending: false })
          .limit(100)
      : { data: [], error: null };
    // Keep the workspace usable if the order-tracking migration is still pending.
    const safeOrderRows = ordersError ? [] : orderRows ?? [];
    return {
      application,
      shippingProfile: safeShippingProfile,
      orders: safeOrderRows,
      sizeGuides: sizeGuides ?? [],
      products: productRows.map((product) => ({ ...product, arImageUrl: imageUrls.get(product.ar_image_path ?? "") ?? null, arModelUrl: imageUrls.get(product.ar_model_path ?? "") ?? null, size_chart_override: product.size_chart, size_chart: product.size_chart ?? sizeGuideByCategory.get(product.category) ?? null, imageUrl: product.image_path?.startsWith("https://") ? product.image_path : imageUrls.get(product.image_path ?? "") ?? null, imageUrls: (product.image_paths?.length ? product.image_paths : product.image_path ? [product.image_path] : []).map((path: string) => path.startsWith("https://") ? path : imageUrls.get(path)).filter((url: string | null | undefined): url is string => Boolean(url)) })),
    };
  });

export const saveBrandShippingProfile = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({
    originPinCode: z.string().trim().regex(/^[1-9][0-9]{5}$/, "Enter a valid 6-digit Indian PIN code."),
    returnPinCode: z.string().trim().regex(/^[1-9][0-9]{5}$/, "Enter a valid 6-digit return PIN code."),
    processingDaysMin: z.number().int().min(0).max(30),
    processingDaysMax: z.number().int().min(0).max(45),
    shippingNote: z.string().trim().max(500),
    pickupContactName: z.string().trim().min(2).max(120),
    pickupPhone: z.string().trim().min(7).max(20),
    pickupAddress: z.string().trim().min(8).max(1000),
    returnAddress: z.string().trim().max(1000),
    gstin: z.union([z.literal(""), z.string().regex(/^[0-9A-Z]{15}$/)]),
    parcelWeightGrams: z.number().int().min(1).max(50000),
    parcelLengthCm: z.number().min(1).max(200),
    parcelWidthCm: z.number().min(1).max(200),
    parcelHeightCm: z.number().min(1).max(200),
  }).refine((value) => value.processingDaysMax >= value.processingDaysMin, {
    message: "Maximum processing days must be at least the minimum.",
    path: ["processingDaysMax"],
  }).parse(input))
  .handler(async ({ context, data }) => {
    const application = await getApprovedApplication(context);
    const { data: profile, error } = await context.supabase.from("brand_shipping_profiles").upsert({
      brand_application_id: application.id,
      user_id: context.userId,
      origin_pin_code: data.originPinCode,
      return_pin_code: data.returnPinCode,
      processing_days_min: data.processingDaysMin,
      processing_days_max: data.processingDaysMax,
      shipping_note: data.shippingNote,
      pickup_contact_name: data.pickupContactName,
      pickup_phone: data.pickupPhone,
      pickup_address: data.pickupAddress,
      return_address: data.returnAddress || null,
      gstin: data.gstin || null,
      parcel_weight_grams: data.parcelWeightGrams,
      parcel_length_cm: data.parcelLengthCm,
      parcel_width_cm: data.parcelWidthCm,
      parcel_height_cm: data.parcelHeightCm,
    }, { onConflict: "brand_application_id" })
      .select("origin_pin_code, return_pin_code, processing_days_min, processing_days_max, shipping_note, pickup_contact_name, pickup_phone, pickup_address, return_address, gstin, parcel_weight_grams, parcel_length_cm, parcel_width_cm, parcel_height_cm")
      .single();
    if (error || !profile) throw new Error("Your shipping settings couldn't be saved. Please try again.");
    return profile;
  });

export const updateBrandOrderTracking = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({
    orderId: z.string().uuid(),
    status: z.enum(["pending", "confirmed", "processing", "shipped", "out_for_delivery", "delivered", "cancelled"]),
    trackingProvider: z.string().trim().max(100),
    trackingNumber: z.string().trim().max(160),
    trackingUrl: z.union([z.literal(""), z.string().url().max(2048)]),
    estimatedDeliveryStart: z.union([z.literal(""), z.string().date()]),
    estimatedDeliveryEnd: z.union([z.literal(""), z.string().date()]),
  }).refine((value) => !value.estimatedDeliveryStart || !value.estimatedDeliveryEnd || value.estimatedDeliveryEnd >= value.estimatedDeliveryStart, {
    message: "The delivery end date must be on or after the start date.",
    path: ["estimatedDeliveryEnd"],
  }).parse(input))
  .handler(async ({ context, data }) => {
    const application = await getApprovedApplication(context);
    const { data: previousOrder, error: previousOrderError } = await context.supabase.from("brand_orders")
      .select("customer_name, customer_email, product_name, status, tracking_provider, tracking_number, tracking_url, estimated_delivery_start, estimated_delivery_end")
      .eq("id", data.orderId)
      .eq("brand_application_id", application.id)
      .maybeSingle();
    if (previousOrderError || !previousOrder) throw new Error("This order could not be found.");
    const trackingUrl = validateTrackingUrl(data.trackingUrl);
    const now = new Date().toISOString();
    const updates = {
      status: data.status,
      tracking_provider: data.trackingProvider,
      tracking_number: data.trackingNumber,
      tracking_url: trackingUrl,
      estimated_delivery_start: data.estimatedDeliveryStart || null,
      estimated_delivery_end: data.estimatedDeliveryEnd || null,
      ...(data.status === "shipped" ? { dispatched_at: now } : {}),
      ...(data.status === "delivered" ? { delivered_at: now } : {}),
    };
    // Tracking URLs are customer-facing links. Update them only through this
    // authenticated server function after courier-host validation; direct
    // authenticated REST updates are revoked by the companion migration.
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: order, error } = await supabaseAdmin.from("brand_orders")
      .update(updates)
      .eq("id", data.orderId)
      .eq("brand_application_id", application.id)
      .eq("brand_user_id", context.userId)
      .select("id, order_number, status, tracking_provider, tracking_number, tracking_url, estimated_delivery_start, estimated_delivery_end, dispatched_at, delivered_at")
      .maybeSingle();
    if (error || !order) throw new Error("Order tracking couldn't be updated. Please check that the database migration has been applied.");
    if (previousOrder.status !== order.status || previousOrder.tracking_provider !== order.tracking_provider || previousOrder.tracking_number !== order.tracking_number || previousOrder.tracking_url !== order.tracking_url || previousOrder.estimated_delivery_start !== order.estimated_delivery_start || previousOrder.estimated_delivery_end !== order.estimated_delivery_end) {
      try {
        const { sendOrderStatusEmail } = await import("./brand-notification.server");
        await sendOrderStatusEmail({
          orderNumber: order.order_number,
          customerName: previousOrder.customer_name,
          customerEmail: previousOrder.customer_email,
          productName: previousOrder.product_name,
          status: order.status,
          trackingProvider: order.tracking_provider,
          trackingNumber: order.tracking_number,
          trackingUrl: order.tracking_url,
          estimatedDeliveryStart: order.estimated_delivery_start,
          estimatedDeliveryEnd: order.estimated_delivery_end,
        });
      } catch (notifyError) {
        console.error("[order-status-notification] Status was updated, but the customer email could not be sent", order.order_number, notifyError);
      }
    }
    return order;
  });

export const importShopifyCatalog = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const application = await getApprovedApplication(context);
    if (!application.website_url) throw new Error("Add an approved website to your brand application before importing.");
    // Never accept a fetch destination from the browser. The destination is
    // derived exclusively from the brand website approved and stored by OFFFEED.
    const requested = normalizedHost(application.website_url);

    const collected = new Map<string, NonNullable<ReturnType<typeof mapShopifyProduct>>>();
    for (let page = 1; page <= 10; page += 1) {
      const feedUrl = new URL("/products.json", requested.origin);
      feedUrl.searchParams.set("limit", "100");
      feedUrl.searchParams.set("page", String(page));
      let response: Response;
      try {
        response = await fetch(feedUrl, { headers: { Accept: "application/json" }, redirect: "manual", signal: AbortSignal.timeout(8000) });
      } catch {
        throw new Error("We couldn't reach the store's product feed. Check the website address and try again.");
      }
      if (!response.ok || response.status >= 300) {
        if (page > 1 && response.status === 404) break;
        throw new Error("This store doesn't expose a Shopify product catalog. You can list products manually instead.");
      }
      if (!(response.headers.get("content-type") ?? "").toLowerCase().includes("application/json")) {
        throw new Error("The store's product feed isn't available as Shopify catalog data. Use manual listing instead.");
      }
      let parsed: ReturnType<typeof shopifyFeedSchema.safeParse>;
      try { parsed = shopifyFeedSchema.safeParse(await readLimitedJson(response)); }
      catch { throw new Error("The store's product feed couldn't be read. Use manual listing instead."); }
      if (!parsed.success) throw new Error("The store returned an unsupported product feed. Use manual listing instead.");
      for (const item of parsed.data.products) {
        const normalizedProduct = mapShopifyProduct(item, requested.origin);
        if (normalizedProduct) collected.set(String(item.id), normalizedProduct);
      }
      if (parsed.data.products.length < 100) break;
    }
    const products = [...collected.values()];
    return { products, truncated: products.length >= 1000 };
  });

export const createBrandProduct = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => productSchema.parse(input))
  .handler(async ({ context, data }) => {
    const application = await getApprovedApplication(context);
    if (data.audience.some((audience) => !application.audience.includes(audience))) throw new Error("Choose only the audience saved on your brand application.");
    const imagePaths = data.imagePaths?.length ? data.imagePaths : [data.imagePath];
    if (imagePaths.length > 6) throw new Error("A product can have up to 6 photos.");
    const remoteImage = data.imagePath.startsWith("https://") && data.imagePath.length <= 2048;
    const ownedImage = data.imagePath.startsWith(`${context.userId}/`);
    if (imagePaths.some((path) => !(path.startsWith(`${context.userId}/`) || path.startsWith("https://cdn.shopify.com/") || path.includes(".myshopify.com/") || path.includes(".shopifycdn.net/")))) throw new Error("One of the selected product photos could not be verified.");
    if (!remoteImage && !ownedImage) throw new Error("The selected product image couldn't be verified.");
    if (remoteImage && !data.imagePath.match(/^https:\/\/(cdn\.shopify\.com|[^/]+\.myshopify\.com|[^/]+\.shopifycdn\.net)\//i)) throw new Error("Choose an image from the verified Shopify catalog.");

    const { data: product, error } = await context.supabase.from("brand_products").insert({
      brand_application_id: application.id,
      user_id: context.userId,
      product_name: data.name,
      description: data.description,
      category: data.category,
      price: data.price,
      product_url: data.productUrl ?? null,
      image_path: data.imagePath,
      image_paths: imagePaths,
      sizes: data.sizes,
      size_chart: data.sizeChart ?? null,
      ar_width_mm: data.arWidthMm ?? null,
      ar_height_mm: data.arHeightMm ?? null,
      colors: data.colors,
      tags: data.tags,
      audience: data.audience,
      source: remoteImage ? "shopify" : "manual",
      status: "draft",
    }).select("id, product_name, status").single();
    if (error || !product) {
      console.error("[brand-products] Could not create product draft:", {
        code: error?.code,
        message: error?.message,
        details: error?.details,
        hint: error?.hint,
        userId: context.userId,
        audience: data.audience,
        category: data.category,
      });
      if (error?.code === "23514" && /audience/i.test(error.message ?? "")) {
        throw new Error("Your product audience isn't enabled in the OFFFEED database yet. Apply the latest brand product audience migration, then retry.");
      }
      if (error?.code === "42501") {
        throw new Error("OFFFEED couldn't verify ownership of the uploaded product photo. Please re-upload the photo and retry.");
      }
      if (error?.code === "42703" || /ar_image_path.*(does not exist|schema cache)|column.*ar_image_path/i.test(error?.message ?? "")) {
        throw new Error("The product AR database setup is missing. Apply the latest OFFFEED product AR migration, then retry.");
      }
      const diagnostic = [error?.code, error?.message].filter(Boolean).join(": ");
      throw new Error(diagnostic
        ? `Product draft could not be saved — ${diagnostic}`
        : "Product draft could not be saved. Please retry.");
    }
    return product;
  });

export const saveImportedShopifyProducts = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => importedProductsSchema.parse(input))
  .handler(async ({ context, data }) => {
    const application = await getApprovedApplication(context);
    const registered = normalizedHost(application.website_url);
    if (data.audience.some((audience) => !application.audience.includes(audience))) throw new Error("Choose only the audience saved on your brand application.");
    const productOrigin = new URL(data.products[0]?.productUrl ?? "").origin;
    if (normalizedHost(productOrigin).host !== registered.host) throw new Error("The catalog products don't match your registered store.");

    const { data: currentRows, error: listError } = await context.supabase
      .from("brand_products").select("product_url").eq("user_id", context.userId).eq("source", "shopify");
    if (listError) throw new Error("Your existing catalog couldn't be checked.");
    const existingUrls = new Set((currentRows ?? []).map((row: { product_url: string | null }) => row.product_url));
    const inserted: Array<{ id: string; product_name: string; status: string }> = [];

    for (const product of data.products) {
      const productUrl = new URL(product.productUrl);
      if (productUrl.origin !== registered.origin || existingUrls.has(productUrl.toString())) continue;
      const imageUrl = new URL(product.imageUrl);
      const imageHost = imageUrl.hostname.toLowerCase();
      if (imageUrl.protocol !== "https:" || !(imageHost === "cdn.shopify.com" || imageHost.endsWith(".myshopify.com") || imageHost.endsWith(".shopifycdn.net"))) continue;

      let imageResponse: Response;
      try { imageResponse = await fetch(imageUrl, { redirect: "manual", signal: AbortSignal.timeout(8000) }); }
      catch { continue; }
      const contentType = (imageResponse.headers.get("content-type") ?? "").split(";")[0]?.toLowerCase();
      if (!imageResponse.ok || imageResponse.status >= 300 || !contentType || !["image/jpeg", "image/png", "image/webp"].includes(contentType)) continue;
      const declaredSize = Number(imageResponse.headers.get("content-length") ?? 0);
      if (declaredSize > 20 * 1024 * 1024) continue;
      const imageBytes = new Uint8Array(await imageResponse.arrayBuffer());
      if (!imageBytes.byteLength || imageBytes.byteLength > 20 * 1024 * 1024) continue;

      const extension = contentType === "image/png" ? "png" : contentType === "image/webp" ? "webp" : "jpg";
      const imagePath = `${context.userId}/${crypto.randomUUID()}-catalog.${extension}`;
      const { error: uploadError } = await context.supabase.storage.from("brand-product-images").upload(imagePath, imageBytes, { contentType, upsert: false, cacheControl: "3600" });
      if (uploadError) continue;

      const { data: saved, error } = await context.supabase.from("brand_products").insert({
        brand_application_id: application.id,
        user_id: context.userId,
        product_name: product.name,
        description: product.description,
        category: data.audience.includes("home") ? "Home & Living / Other Home & Living" : product.category,
        price: product.price,
        product_url: productUrl.toString(),
        image_path: imagePath,
        sizes: product.sizes,
        colors: product.colors,
        tags: [],
        audience: data.audience,
        source: "shopify",
        status: "draft",
      }).select("id, product_name, status").single();
      if (error || !saved) {
        await context.supabase.storage.from("brand-product-images").remove([imagePath]);
        continue;
      }
      inserted.push(saved);
      existingUrls.add(productUrl.toString());
    }
    return { imported: inserted.length, products: inserted };
  });


export const saveBrandSizeGuide = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({
    category: z.string().trim().min(1).max(120),
    sizeChart: sizeChartSchema,
  }).parse(input))
  .handler(async ({ context, data }) => {
    const application = await getApprovedApplication(context);
    if (!data.sizeChart) throw new Error("Add a size chart before saving.");
    if (data.sizeChart.rows.some((row) => row.values.length !== data.sizeChart!.columns.length || row.values.some((value) => !value))) {
      throw new Error("Every measurement row must have one value for each size or variant.");
    }
    const { data: guide, error } = await context.supabase.from("brand_size_guides").upsert({
      brand_application_id: application.id,
      user_id: context.userId,
      category: data.category,
      size_chart: data.sizeChart,
      updated_at: new Date().toISOString(),
    }, { onConflict: "brand_application_id,category" }).select("id, category, size_chart, updated_at").single();
    if (error || !guide) throw new Error("This brand size guide couldn't be saved.");
    return guide;
  });

export const updateBrandProductSizeChart = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({
    productId: z.string().uuid(),
    sizeChart: sizeChartSchema,
  }).parse(input))
  .handler(async ({ context, data }) => {
    await getApprovedApplication(context);
    if (data.sizeChart && data.sizeChart.rows.some((row) => row.values.length !== data.sizeChart!.columns.length || row.values.some((value) => !value))) {
      throw new Error("Every measurement row must have one value for each size or variant.");
    }
    const { data: product, error } = await context.supabase.from("brand_products")
      .update({ size_chart: data.sizeChart })
      .eq("id", data.productId)
      .eq("user_id", context.userId)
      .select("id")
      .maybeSingle();
    if (error || !product) throw new Error("This product's size guide couldn't be updated.");
    return product;
  });

export const updateBrandProductStatus = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ id: z.string().uuid(), status: z.enum(["draft", "published"]) }).parse(input))
  .handler(async ({ context, data }) => {
    await getApprovedApplication(context);
    const { data: product, error } = await context.supabase.from("brand_products").update({ status: data.status }).eq("id", data.id).eq("user_id", context.userId).select("id, status").single();
    if (error || !product) throw new Error("That product couldn't be updated.");
    return product;
  });

export const updateBrandProductAvailability = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ productId: z.string().uuid(), inStock: z.boolean() }).parse(input))
  .handler(async ({ context, data }) => {
    await getApprovedApplication(context);
    const { data: product, error } = await context.supabase.from("brand_products")
      .update({ in_stock: data.inStock })
      .eq("id", data.productId)
      .eq("user_id", context.userId)
      .select("id, in_stock")
      .single();
    if (error || !product) throw new Error("Product availability could not be updated. Apply the latest database migration, then try again.");
    return product;
  });

export const updateBrandProductArDimensions = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({
    productId: z.string().uuid(),
    arWidthMm: z.number().positive().max(500),
    arHeightMm: z.number().positive().max(500),
  }).parse(input))
  .handler(async ({ context, data }) => {
    await getApprovedApplication(context);
    const { data: product, error } = await context.supabase.from("brand_products")
      .update({ ar_width_mm: data.arWidthMm, ar_height_mm: data.arHeightMm })
      .eq("id", data.productId)
      .eq("user_id", context.userId)
      .select("id, ar_width_mm, ar_height_mm")
      .maybeSingle();
    if (error || !product) throw new Error("This earring's AR dimensions couldn't be saved.");
    return product;
  });

export const updateBrandProductArImage = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({
    productId: z.string().uuid(),
    arImagePath: z.string().min(1).max(2048),
  }).parse(input))
  .handler(async ({ context, data }) => {
    await getApprovedApplication(context);
    if (!data.arImagePath.startsWith(`${context.userId}/`) || !data.arImagePath.toLowerCase().endsWith(".png")) {
      throw new Error("Upload a transparent PNG from your own brand account.");
    }
    const { data: product, error } = await context.supabase.from("brand_products")
      .update({ ar_image_path: data.arImagePath })
      .eq("id", data.productId)
      .eq("user_id", context.userId)
      .select("id, ar_image_path")
      .maybeSingle();
    if (error || !product) throw new Error("This product's AR image couldn't be saved.");
    return product;
  });

export const removeBrandProductArImage = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ productId: z.string().uuid() }).parse(input))
  .handler(async ({ context, data }) => {
    await getApprovedApplication(context);
    const { data: product, error } = await context.supabase.from("brand_products")
      .select("id, ar_image_path")
      .eq("id", data.productId)
      .eq("user_id", context.userId)
      .maybeSingle();
    if (error || !product) throw new Error("This product's AR image couldn't be found.");

    const { error: updateError } = await context.supabase.from("brand_products")
      .update({ ar_image_path: null })
      .eq("id", data.productId)
      .eq("user_id", context.userId);
    if (updateError) throw new Error("This product's AR image couldn't be removed.");

    if (product.ar_image_path?.startsWith(`${context.userId}/`)) {
      const { error: removeError } = await context.supabase.storage
        .from("brand-product-images")
        .remove([product.ar_image_path]);
      if (removeError) console.warn("The AR cutout was unlinked but its stored file could not be removed:", removeError);
    }
    return { productId: product.id };
  });


export const updateBrandProductArModel = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({
    productId: z.string().uuid(),
    arModelPath: z.string().min(1).max(2048).nullable(),
  }).parse(input))
  .handler(async ({ context, data }) => {
    await getApprovedApplication(context);
    if (data.arModelPath && (
      !data.arModelPath.startsWith(`${context.userId}/`) ||
      !/\.(glb|usdz)$/i.test(data.arModelPath)
    )) {
      throw new Error("Upload a GLB or USDZ model from your own brand account.");
    }
    const { data: product, error } = await (context.supabase.from("brand_products") as any)
      .update({ ar_model_path: data.arModelPath })
      .eq("id", data.productId)
      .eq("user_id", context.userId)
      .select("id, ar_model_path")
      .maybeSingle();
    if (error || !product) throw new Error("This product's 3D AR model couldn't be saved.");
    return product;
  });

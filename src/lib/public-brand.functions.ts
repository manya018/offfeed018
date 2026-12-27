import { createServerFn } from "@tanstack/react-start";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import type { Database } from "@/integrations/supabase/types";

const profileInput = z.object({ brandHandle: z.string().trim().min(1).max(180) });
const shopInput = z.object({
  audience: z.enum(["her", "him", "home"]),
  aesthetic: z.string().trim().min(1).max(80),
  categoryOnly: z.boolean().optional(),
  minPrice: z.number().nonnegative().optional(),
  maxPrice: z.number().positive().optional(),
  requireMatch: z.boolean().optional(),
  resultLimit: z.number().int().min(1).max(60).optional(),
});

type Audience = "her" | "him" | "home";

type ProductSizeChart = { columns: string[]; rows: Array<{ label: string; values: string[] }>; unit?: string };

function normalizeProductSizeChart(value: unknown): ProductSizeChart | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const chart = value as { columns?: unknown; rows?: unknown; unit?: unknown };
  if (!Array.isArray(chart.columns) || !Array.isArray(chart.rows)) return null;
  const columns = chart.columns.filter((item): item is string => typeof item === "string" && item.trim().length > 0);
  const rows = chart.rows.flatMap((item) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) return [];
    const row = item as { label?: unknown; values?: unknown };
    if (typeof row.label !== "string" || !Array.isArray(row.values)) return [];
    const values = row.values.map((cell) => cell == null ? "" : String(cell));
    if (values.length !== columns.length) return [];
    return [{ label: row.label, values }];
  });
  if (!columns.length || !rows.length) return null;
  return {
    columns,
    rows,
    ...(typeof chart.unit === "string" && chart.unit.trim() ? { unit: chart.unit.trim() } : {}),
  };
}

type ProductWithBrand = {
  id: string;
  productName: string;
  description: string;
  category: string;
  price: number;
  salePrice?: number | null;
  saleDiscountLabel?: string | null;
  productUrl: string | null;
  imageUrl: string | null;
  imageUrls: string[];
  arImageUrl: string | null;
  arModelUrl: string | null;
  arWidthMm: number | null;
  arHeightMm: number | null;
  inStock?: boolean;
  sizes: string[];
  sizeChart: ProductSizeChart | null;
  colors: string[];
  tags: string[];
  audience: string[];
  createdAt: string;
  brand: {
    name: string;
    handle: string;
    category: string;
    homeCategories?: string[];
  };
};

function createPublicClient(url: string, key: string) {
  return createClient<Database>(url, key, {
    auth: { storage: undefined, persistSession: false, autoRefreshToken: false },
    global: {
      fetch: (input, init) => {
        const headers = new Headers(init?.headers);
        if (key.startsWith("sb_") && headers.get("Authorization") === `Bearer ${key}`) {
          headers.delete("Authorization");
        }
        headers.set("apikey", key);
        return fetch(input, { ...init, headers });
      },
    },
  });
}

function getImageUrl(path: string | null, signedUrls: Map<string, string>) {
  if (!path) return null;
  if (!path.startsWith("https://")) return signedUrls.get(path) ?? null;
  try {
    const host = new URL(path).hostname.toLowerCase();
    return host === "cdn.shopify.com" || host.endsWith(".myshopify.com") || host.endsWith(".shopifycdn.net")
      ? path
      : null;
  } catch {
    return null;
  }
}

async function attachActiveSalePrices(supabase: ReturnType<typeof createPublicClient>, products: ProductWithBrand[]) {
  if (!products.length) return products;
  const { data, error } = await (supabase as any).from("brand_sale_products")
    .select("product_id, brand_sales!inner(discount_type, discount_value, starts_at, ends_at, status)")
    .in("product_id", products.map((product) => product.id));
  // A missing sales migration should not take down public product discovery.
  if (error) {
    console.warn("[OFFFEED sales] Active promotions could not be loaded:", error.message);
    return products;
  }
  const now = Date.now();
  const saleByProduct = new Map<string, { price: number; label: string }>();
  for (const row of data ?? []) {
    const sale = row.brand_sales;
    if (!sale || sale.status === "cancelled" || new Date(sale.starts_at).getTime() > now || new Date(sale.ends_at).getTime() <= now) continue;
    const product = products.find((item) => item.id === row.product_id);
    if (!product) continue;
    const salePrice = sale.discount_type === "percentage"
      ? Math.round(product.price * (1 - Number(sale.discount_value) / 100) * 100) / 100
      : Math.round((product.price - Number(sale.discount_value)) * 100) / 100;
    if (salePrice <= 0 || salePrice >= product.price) continue;
    saleByProduct.set(product.id, {
      price: salePrice,
      label: sale.discount_type === "percentage" ? `${Number(sale.discount_value)}% off` : `₹${Number(sale.discount_value).toLocaleString("en-IN")} off`,
    });
  }
  return products.map((product) => {
    const sale = saleByProduct.get(product.id);
    return sale ? { ...product, salePrice: sale.price, saleDiscountLabel: sale.label } : product;
  });
}

function relevanceScore(product: ProductWithBrand, aesthetic: string) {
  const tokens = aesthetic.toLowerCase().split(/[^a-z0-9]+/).filter((token) => token.length > 2);
  const searchable = [product.productName, product.category, product.description, product.brand.category, ...product.tags, ...product.colors]
    .join(" ")
    .toLowerCase();
  return tokens.reduce((score, token) => score + (searchable.includes(token) ? 1 : 0), 0);
}

function matchesCategoryFeed(product: ProductWithBrand, aesthetic: string) {
  const category = product.category.toLowerCase();
  if (aesthetic === "jewellery") {
    return /earring|necklace|pendant|chain|ring|bracelet|anklet|jewellery|jewelry|bangle|maang.?tikka|nose.?pin|brooch/.test(category);
  }
  if (aesthetic === "accessories") {
    return /bag|clutch|tote|backpack|belt|sunglass|watch|hat|cap|hair accessory|scarf|wallet/.test(category);
  }
  if (aesthetic === "clothing") {
    return /tops|t-shirt|polo|shirt|blouse|dress|skirt|denim|jean|trouser|pant|short|co.?ord|jumpsuit|jacket|outerwear|knitwear|hoodie|sweatshirt|activewear|lingerie|loungewear|saree|lehenga|kurta|suit|anarkali|sharara|dupatta|indo.?western|sherwani|nehru|bandhgala|dhoti|waistcoat|sneaker|heel|flat|sandal|boot|loafer|footwear|complete look|mixed look/.test(category);
  }
  return false;
}

export const getPublicBrandProfile = createServerFn({ method: "GET" })
  .inputValidator((input) => profileInput.parse(input))
  .handler(async ({ data }) => {
    // This handler runs only on the server. Use the existing service-role client
    // for explicitly filtered public storefront records and private-bucket signing;
    // never return the client or its key to the browser.
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const supabase = supabaseAdmin;

    const { data: brand, error } = await supabase
      .from("brand_applications")
      .select("id, user_id, public_handle, brand_name, category, brand_description, website_url, social_handle, logo_path, cover_path, audience")
      .eq("public_handle", data.brandHandle)
      .eq("status", "approved")
      .maybeSingle();
    if (error) throw new Error("This brand storefront could not be loaded.");
    if (!brand?.public_handle) return null;

    const { data: shippingProfile, error: shippingError } = await supabase
      .from("brand_shipping_profiles")
      .select("origin_pin_code, processing_days_min, processing_days_max, shipping_note")
      .eq("brand_application_id", brand.id)
      .maybeSingle();
    // Keep storefronts available if the shipping migration has not run yet.
    const safeShippingProfile = shippingError ? null : shippingProfile;

    let { data: rows, error: productsError } = await supabase
      .from("brand_products")
      .select("id, product_name, description, category, price, product_url, image_path, image_paths, ar_image_path, ar_model_path, ar_width_mm, ar_height_mm, in_stock, sizes, size_chart, colors, tags, audience, created_at")
      .eq("brand_application_id", brand.id)
      .eq("status", "published")
      .eq("brand_approved", true)
      .order("created_at", { ascending: false })
      .limit(120);
    if (productsError && /ar_model_path|in_stock|schema cache/i.test(productsError.message ?? "")) {
      const fallback = await supabase.from("brand_products")
        .select("id, product_name, description, category, price, product_url, image_path, image_paths, ar_image_path, ar_width_mm, ar_height_mm, sizes, size_chart, colors, tags, audience, created_at")
        .eq("brand_application_id", brand.id).eq("status", "published").eq("brand_approved", true)
        .order("created_at", { ascending: false }).limit(120);
      rows = (fallback.data ?? []).map((row) => ({ ...row, ar_model_path: null })) as typeof rows;
      productsError = fallback.error;
    }
    if (productsError) throw new Error("This brand’s products could not be loaded.");
    // The published product query already selects size_chart. Use that exact
    // row value as the source of truth; avoid a second lookup that can diverge
    // from the product payload during storefront rendering.
    const { data: brandSizeGuides, error: sizeGuideError } = await supabase.from("brand_size_guides").select("category, size_chart").eq("brand_application_id", brand.id);
    if (sizeGuideError) console.warn("[OFFFEED storefront] Optional size guides unavailable:", sizeGuideError.message);
    const sizeGuideByCategory = new Map((sizeGuideError ? [] : brandSizeGuides ?? []).map((guide) => [guide.category, guide.size_chart]));

    const productPaths = [...new Set((rows ?? []).flatMap((row) => [row.image_path, row.ar_image_path, row.ar_model_path, ...(row.image_paths ?? [])]).filter((path): path is string => Boolean(path && !path.startsWith("https://"))))];
    // brand_applications is writable by applicants, so never trust its stored object paths
    // when signing with the service-role client. Only sign files inside this
    // approved brand owner's own folder in the private brand-applications bucket.
    const brandOwnerPrefix = `${brand.user_id}/`;
    const brandPaths = [...new Set([brand.logo_path, brand.cover_path].filter(
      (path): path is string => Boolean(path && path.startsWith(brandOwnerPrefix) && path.length > brandOwnerPrefix.length),
    ))];
    const [productFiles, brandFiles] = await Promise.all([
      productPaths.length ? supabase.storage.from("brand-product-images").createSignedUrls(productPaths, 3600) : Promise.resolve({ data: [], error: null }),
      brandPaths.length ? supabase.storage.from("brand-applications").createSignedUrls(brandPaths, 604800) : Promise.resolve({ data: [], error: null }),
    ]);
    // Product/brand imagery is optional presentation. A storage policy or stale
    // object must never prevent an otherwise public, approved product from loading.
    if (productFiles.error) console.warn("[OFFFEED storefront] Product images unavailable:", productFiles.error.message);
    if (brandFiles.error) console.warn("[OFFFEED storefront] Brand images unavailable:", brandFiles.error.message);
    const productSigned = new Map((productFiles.data ?? []).flatMap((file) => file.path && file.signedUrl ? [[file.path, file.signedUrl] as const] : []));
    const brandSigned = new Map((brandFiles.data ?? []).flatMap((file) => file.path && file.signedUrl ? [[file.path, file.signedUrl] as const] : []));

    return {
      brand: {
        id: brand.id,
        handle: brand.public_handle,
        name: brand.brand_name,
        category: brand.category,
        description: brand.brand_description,
        website: brand.website_url,
        socialHandle: brand.social_handle,
        audience: brand.audience.filter((item): item is Audience => item === "her" || item === "him" || item === "home"),
        logoUrl: brandSigned.get(brand.logo_path) ?? null,
        coverUrl: brandSigned.get(brand.cover_path) ?? null,
        dispatchPinCode: safeShippingProfile?.origin_pin_code ?? null,
        processingDaysMin: safeShippingProfile?.processing_days_min ?? null,
        processingDaysMax: safeShippingProfile?.processing_days_max ?? null,
        shippingNote: safeShippingProfile?.shipping_note ?? null,
      },
      products: await attachActiveSalePrices(supabase as ReturnType<typeof createPublicClient>, (rows ?? []).map((row) => ({
        id: row.id,
        productName: row.product_name,
        description: row.description,
        category: row.category,
        price: Number(row.price),
        productUrl: row.product_url,
        imageUrl: getImageUrl(row.image_path, productSigned),
        imageUrls: (row.image_paths?.length ? row.image_paths : row.image_path ? [row.image_path] : []).map((path) => getImageUrl(path, productSigned)).filter((url): url is string => Boolean(url)),
        arImageUrl: getImageUrl(row.ar_image_path, productSigned),
        arModelUrl: getImageUrl((row as any).ar_model_path ?? null, productSigned),
        arWidthMm: row.ar_width_mm,
        arHeightMm: row.ar_height_mm,
        inStock: row.in_stock !== false,
        sizes: row.sizes,
        sizeChart: normalizeProductSizeChart(row.size_chart) ?? normalizeProductSizeChart(sizeGuideByCategory.get(row.category)),
        colors: row.colors,
        tags: row.tags,
        audience: row.audience,
        createdAt: row.created_at,
        brand: { name: brand.brand_name, handle: brand.public_handle, category: brand.category },
      }))),
    };
  });

export const getShopTheLookProducts = createServerFn({ method: "GET" })
  .inputValidator((input) => shopInput.parse(input))
  .handler(async ({ data }) => {
    // Server-only catalog query with explicit public filters. Discover must not
    // depend on anonymous RLS access to approved, published product rows.
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const supabase = supabaseAdmin;

    let { data: rows, error } = await supabase
      .from("brand_products")
      .select("id, brand_application_id, product_name, description, category, price, product_url, image_path, image_paths, ar_image_path, ar_width_mm, ar_height_mm, in_stock, sizes, colors, tags, audience, created_at, size_chart")
      .eq("status", "published")
      .eq("brand_approved", true)
      .contains("audience", [data.audience])
      .order("created_at", { ascending: false })
      .limit(60);
    // The AR fields are optional. Keep published catalogue items visible while
    // the connected Lovable database is still applying the AR migrations.
    if (error && /ar_image_path|ar_model_path|ar_width_mm|ar_height_mm|in_stock|schema cache/i.test(error.message ?? "")) {
      const fallback = await supabase.from("brand_products")
        .select("id, brand_application_id, product_name, description, category, price, product_url, image_path, image_paths, sizes, colors, tags, audience, created_at, size_chart")
        .eq("status", "published").eq("brand_approved", true).contains("audience", [data.audience])
        .order("created_at", { ascending: false }).limit(60);
      if (!fallback.error) {
        rows = (fallback.data ?? []).map((row) => ({ ...row, ar_image_path: null, ar_model_path: null, ar_width_mm: null, ar_height_mm: null, in_stock: true })) as typeof rows;
        error = null;
      } else {
        error = fallback.error;
      }
    }
    if (error) {
      console.error("[OFFFEED Lens] Published product query failed:", error.code, error.message, error.details);
      throw new Error("OFFFEED could not load published brand products. Please try again shortly.");
    }
    const applicationIds = [...new Set((rows ?? []).map((row) => row.brand_application_id))];
    if (!applicationIds.length) return [] as ProductWithBrand[];

    const { data: brands, error: brandsError } = await supabase
      .from("brand_applications")
      .select("id, public_handle, brand_name, category, audience_categories")
      .in("id", applicationIds)
      .eq("status", "approved");
    if (brandsError) throw new Error("Brand details for this edit could not be loaded.");
    const brandById = new Map((brands ?? []).filter((brand) => brand.public_handle).map((brand) => [brand.id, brand]));
    const { data: sharedGuides, error: sharedGuidesError } = await supabase.from("brand_size_guides").select("brand_application_id, category, size_chart").in("brand_application_id", applicationIds);
    // Size guides are optional enrichment, not a prerequisite for public discovery.
    // Keep the product feed visible when RLS correctly blocks anonymous guide access.
    if (sharedGuidesError) console.warn("[OFFFEED Lens] Optional size guides unavailable:", sharedGuidesError.message);
    const guideByBrandCategory = new Map((sharedGuidesError ? [] : sharedGuides ?? []).map((guide) => [`${guide.brand_application_id}:${guide.category}`, guide.size_chart]));
    const productPaths = [...new Set((rows ?? []).flatMap((row) => [row.image_path, row.ar_image_path, ...(row.image_paths ?? [])]).filter((path): path is string => Boolean(path && !path.startsWith("https://"))))];
    // Product rows are public, but their image bucket is private. Sign images
    // with the server-only service-role client so anonymous storage RLS cannot
    // prevent Discover from rendering an approved product photo.
    const signedUrls = new Map<string, string>();
    if (productPaths.length) {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const { data: signedFiles, error: signedError } = await supabaseAdmin.storage
        .from("brand-product-images")
        .createSignedUrls(productPaths, 3600);
      if (signedError) console.error("[OFFFEED Lens] Admin image signing failed:", signedError.message);
      for (const file of signedFiles ?? []) {
        if (file.path && file.signedUrl && !file.error) signedUrls.set(file.path, file.signedUrl);
        else console.error("[OFFFEED Lens] Admin image signing failed for file:", file.path, file.error ?? "No signed URL returned");
      }
    }

    const products: ProductWithBrand[] = (rows ?? []).flatMap((row) => {
      const brand = brandById.get(row.brand_application_id);
      if (!brand?.public_handle) return [];
      return [{
        id: row.id,
        productName: row.product_name,
        description: row.description,
        category: row.category,
        price: Number(row.price),
        productUrl: row.product_url,
        imageUrl: getImageUrl(row.image_path, signedUrls),
        imageUrls: (row.image_paths?.length ? row.image_paths : row.image_path ? [row.image_path] : []).map((path) => getImageUrl(path, signedUrls)).filter((url): url is string => Boolean(url)),
        arImageUrl: getImageUrl(row.ar_image_path, signedUrls),
        arModelUrl: getImageUrl((row as any).ar_model_path ?? null, signedUrls),
        arWidthMm: row.ar_width_mm,
        arHeightMm: row.ar_height_mm,
        inStock: row.in_stock !== false,
        sizes: row.sizes,
        sizeChart: normalizeProductSizeChart(row.size_chart) ?? normalizeProductSizeChart(guideByBrandCategory.get(`${row.brand_application_id}:${row.category}`)),
        colors: row.colors,
        tags: row.tags,
        audience: row.audience,
        createdAt: row.created_at,
        brand: { name: brand.brand_name, handle: brand.public_handle, category: brand.category, homeCategories: Array.isArray((brand.audience_categories as { home?: unknown } | null)?.home) ? ((brand.audience_categories as { home: unknown[] }).home.filter((item): item is string => typeof item === "string")) : [] },
      }];
    });
    const ranked = products
      .filter((product) => data.minPrice === undefined || product.price >= data.minPrice)
      .filter((product) => data.maxPrice === undefined || product.price <= data.maxPrice)
      .map((product) => ({ product, score: relevanceScore(product, data.aesthetic) }))
      .filter(({ product, score }) => (!data.categoryOnly || data.aesthetic === "home" || score > 0 || matchesCategoryFeed(product, data.aesthetic)) && (!data.requireMatch || score > 0))
      .sort((left, right) => right.score - left.score);
    return attachActiveSalePrices(supabase, ranked
      .slice(0, data.resultLimit ?? (data.categoryOnly ? 60 : 8))
      .map(({ product }) => product));
  });

export type { ProductWithBrand };

export const getActiveSaleProducts = createServerFn({ method: "GET" })
  .inputValidator((input) => z.object({ audience: z.enum(["her", "him", "home"]) }).parse(input))
  .handler(async ({ data }) => {
    const products = await getShopTheLookProducts({ data: {
      audience: data.audience,
      aesthetic: "sale",
      categoryOnly: false,
      resultLimit: 60,
    } });
    return products.filter((product) => product.salePrice != null && product.salePrice > 0 && product.salePrice < product.price);
  });


const wishlistProductsInput = z.object({
  productIds: z.array(z.string().trim().min(1).max(100)).max(100),
});

/** Resolve a customer's liked product IDs into the same safe public product shape used by Discover. */
export const getWishlistProducts = createServerFn({ method: "GET" })
  .inputValidator((input) => wishlistProductsInput.parse(input))
  .handler(async ({ data }) => {
    if (!data.productIds.length) return [] as ProductWithBrand[];
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const supabase = supabaseAdmin;
    let { data: rows, error } = await supabase.from("brand_products")
      .select("id, brand_application_id, product_name, description, category, price, product_url, image_path, image_paths, ar_image_path, ar_width_mm, ar_height_mm, in_stock, sizes, size_chart, colors, tags, audience, created_at")
      .in("id", data.productIds)
      .eq("status", "published")
      .eq("brand_approved", true);
    if (error && /ar_image_path|ar_width_mm|ar_height_mm|in_stock|schema cache/i.test(error.message ?? "")) {
      const fallback = await supabase.from("brand_products")
        .select("id, brand_application_id, product_name, description, category, price, product_url, image_path, image_paths, sizes, size_chart, colors, tags, audience, created_at")
        .in("id", data.productIds).eq("status", "published").eq("brand_approved", true);
      if (fallback.error) throw new Error("Your liked products could not be loaded.");
      rows = (fallback.data ?? []).map((row) => ({ ...row, ar_image_path: null, ar_width_mm: null, ar_height_mm: null, in_stock: true })) as typeof rows;
      error = null;
    }
    if (error) throw new Error("Your liked products could not be loaded.");
    const brandIds = [...new Set((rows ?? []).map((row) => row.brand_application_id))];
    if (!brandIds.length) return [] as ProductWithBrand[];
    const { data: brands, error: brandError } = await supabase.from("brand_applications")
      .select("id, public_handle, brand_name, category").in("id", brandIds).eq("status", "approved");
    if (brandError) throw new Error("Brand details for your liked products could not be loaded.");
    const brandById = new Map((brands ?? []).filter((brand) => brand.public_handle).map((brand) => [brand.id, brand]));
    const paths = [...new Set((rows ?? []).flatMap((row) => [row.image_path, row.ar_image_path, ...(row.image_paths ?? [])]).filter((path): path is string => Boolean(path && !path.startsWith("https://"))))];
    const signed = new Map<string, string>();
    if (paths.length) {
      const { data: files, error: imageError } = await supabase.storage.from("brand-product-images").createSignedUrls(paths, 3600);
      if (imageError) console.warn("[OFFFEED wishlist] Some product images could not be signed:", imageError.message);
      for (const file of files ?? []) if (file.path && file.signedUrl && !file.error) signed.set(file.path, file.signedUrl);
    }
    const products: ProductWithBrand[] = (rows ?? []).flatMap((row) => {
      const brand = brandById.get(row.brand_application_id);
      if (!brand?.public_handle) return [];
      return [{
        id: row.id, productName: row.product_name, description: row.description, category: row.category,
        price: Number(row.price), productUrl: row.product_url,
        imageUrl: getImageUrl(row.image_path, signed),
        imageUrls: (row.image_paths?.length ? row.image_paths : row.image_path ? [row.image_path] : []).map((path) => getImageUrl(path, signed)).filter((url): url is string => Boolean(url)),
        arImageUrl: getImageUrl(row.ar_image_path, signed), arWidthMm: row.ar_width_mm, arHeightMm: row.ar_height_mm,
        inStock: row.in_stock !== false, sizes: row.sizes, sizeChart: normalizeProductSizeChart(row.size_chart),
        colors: row.colors, tags: row.tags, audience: row.audience, createdAt: row.created_at,
        brand: { name: brand.brand_name, handle: brand.public_handle, category: brand.category },
      }];
    });
    const byId = new Map(products.map((product) => [product.id, product]));
    return data.productIds.flatMap((id) => byId.has(id) ? [byId.get(id)!] : []);
  });

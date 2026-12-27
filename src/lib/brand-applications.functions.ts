import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

const applicationSchema = z.object({
  contactName: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(255),
  brandName: z.string().trim().min(2).max(120),
  category: z.enum(["Fashion", "Jewelry", "Beauty", "Accessories", "Home & Living", "Independent designer", "Other"]),
  audience: z.array(z.enum(["her", "him", "home"])).min(1),
  audienceCategories: z.object({ her: z.array(z.enum(["Western Wear", "Indian Wear – GULABO", "Jewellery", "Accessories", "Bags"])).max(5), him: z.array(z.enum(["Western Wear", "Indian Wear – NAWAB", "Accessories", "Footwear"])).max(4), home: z.array(z.enum(["Crockery & Tableware", "Bedding & Furnishings", "Candles & Fragrance", "Home Decor", "Kitchen & Dining", "Storage & Organisation", "Bath & Wellness", "Lighting", "Plants & Planters"])).max(9) }),
  description: z.string().trim().min(20).max(1000),
  website: z.string().trim().max(2048).refine((value) => value === "" || z.string().url().safeParse(value).success, "Enter a valid website address starting with https://"),
  socialHandle: z.string().trim().max(120).optional().nullable(),
  logoPath: z.string().min(1).max(500),
  coverPath: z.string().min(1).max(500),
  proofPath: z.string().max(500).optional().nullable(),
  commissionAgreed: z.literal(true),
});

export const getMyBrandApplication = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data, error } = await context.supabase
      .from("brand_applications")
      .select("id, brand_name, status, created_at")
      .eq("user_id", context.userId)
      .maybeSingle();
    if (error) throw new Error("We couldn't check your application. Please try again.");
    return data;
  });

export const submitBrandApplication = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => applicationSchema.parse(input))
  .handler(async ({ context, data }) => {
    const ownedPaths = [data.logoPath, data.coverPath, data.proofPath].filter(Boolean);
    if (ownedPaths.some((path) => !path?.startsWith(`${context.userId}/`))) {
      throw new Error("One or more uploaded files could not be verified. Please upload them again.");
    }
    const { data: application, error } = await context.supabase
      .rpc("submit_brand_application", {
        p_application: {
          contactName: data.contactName,
          email: data.email,
          brandName: data.brandName,
          category: data.category,
          audience: data.audience,
          audienceCategories: data.audienceCategories,
          description: data.description,
          website: data.website,
          socialHandle: data.socialHandle || null,
          logoPath: data.logoPath,
          coverPath: data.coverPath,
          proofPath: data.proofPath || null,
          commissionAgreed: data.commissionAgreed,
        },
      });
    const applicationRow = Array.isArray(application) ? application[0] : application;
    if (error) {
      console.error("[brand-applications] Application insert failed", {
        code: error.code,
        message: error.message,
        details: error.details,
        hint: error.hint,
        userId: context.userId,
        audience: data.audience,
      });
      if (error.code === "23505") throw new Error("An application has already been submitted for this account.");
      // Keep the real Postgres/PostgREST diagnostic visible during onboarding
      // so a schema, permission, storage, or constraint failure is actionable.
      const diagnostic = [error.code, error.message].filter(Boolean).join(": ");
      throw new Error(diagnostic
        ? `Application submission failed — ${diagnostic}`
        : "Application submission failed. Please try again.");
    }
    if (!applicationRow?.id) {
      console.error("[brand-applications] RPC returned no application row", {
        userId: context.userId,
        audience: data.audience,
        returnedType: Array.isArray(application) ? "array" : typeof application,
      });
      throw new Error("Application submission returned no confirmation. Please contact OFFFEED support before retrying.");
    }
    try {
      const { sendBrandApplicationEmail } = await import("./brand-notification.server");
      await sendBrandApplicationEmail({
        applicationId: applicationRow.id,
        brandName: data.brandName,
        contactName: data.contactName,
        email: data.email,
        category: data.category,
        audience: data.audience,
        audienceCategories: data.audienceCategories,
        description: data.description,
        website: data.website,
        socialHandle: data.socialHandle || null,
        hasProof: Boolean(data.proofPath),
        commissionRate: 0.18,
      });
    } catch (notifyError) {
      console.error("[brand-applications] Notification email failed", notifyError);
    }
    return applicationRow;
  });
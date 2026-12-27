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
    // The applicant is authenticated by requireSupabaseAuth above. Use the
    // server-only admin client for this controlled insert so server-owned
    // agreement fields (commission_rate / commission_agreed_at) are not
    // blocked by authenticated-role column grants. The owner ID is always
    // taken from the verified token, never from client input.
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: application, error } = await supabaseAdmin
      .from("brand_applications")
      .insert({
        user_id: context.userId,
        contact_name: data.contactName,
        email: data.email,
        brand_name: data.brandName,
        category: data.category,
        audience: data.audience,
        audience_categories: data.audienceCategories,
        brand_description: data.description,
        website_url: data.website,
        social_handle: data.socialHandle || null,
        logo_path: data.logoPath,
        cover_path: data.coverPath,
        proof_path: data.proofPath || null,
        commission_rate: 0.18,
        commission_agreed_at: new Date().toISOString(),
        status: "under_review",
      })
      .select("id, brand_name, status, created_at")
      .single();
    if (error) {
      console.error("[brand-applications] Application insert failed", {
        code: error.code,
        message: error.message,
        details: error.details,
        hint: error.hint,
        userId: context.userId,
      });
      if (error.code === "23505") throw new Error("An application has already been submitted for this account.");
      throw new Error("Your application couldn't be submitted. Please try again.");
    }
    try {
      const { sendBrandApplicationEmail } = await import("./brand-notification.server");
      await sendBrandApplicationEmail({
        applicationId: application.id,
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
    return application;
  });
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

type AuthContext = {
  supabase: any;
  userId: string;
  claims: Record<string, unknown>;
};

function accountDefaults(context: AuthContext) {
  const metadata = context.claims.user_metadata && typeof context.claims.user_metadata === "object"
    ? context.claims.user_metadata as Record<string, unknown>
    : {};
  return {
    user_id: context.userId,
    email: typeof context.claims.email === "string" ? context.claims.email : null,
    account_type: metadata.account_type === "brand" ? "brand" : "customer",
  };
}

async function ensurePreferences(context: AuthContext, db: any, values: Record<string, unknown>) {
  const { data: existing, error: lookupError } = await db
    .from("customer_notification_preferences")
    .select("user_id")
    .eq("user_id", context.userId)
    .maybeSingle();
  if (lookupError) throw new Error("Notification preferences could not be loaded.");

  const update = { ...values, updated_at: new Date().toISOString() };
  if (existing) {
    const { error } = await db.from("customer_notification_preferences")
      .update(update).eq("user_id", context.userId);
    if (error) throw new Error("Notification preferences could not be saved.");
  } else {
    const { error } = await db.from("customer_notification_preferences").insert({
      ...accountDefaults(context),
      in_app_enabled: true,
      sale_email_enabled: false,
      push_enabled: false,
      ...update,
    });
    if (error) throw new Error("Notification preferences could not be saved.");
  }
}

export const getCustomerNotifications = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const db = (context as AuthContext).supabase;
    const [{ data: notifications, error }, { data: preferences, error: preferencesError }] = await Promise.all([
      db.from("customer_notifications")
        .select("id,notification_type,title,body,data,read_at,created_at")
        .eq("user_id", context.userId)
        .order("created_at", { ascending: false })
        .limit(50),
      db.from("customer_notification_preferences")
        .select("in_app_enabled,sale_email_enabled,push_enabled")
        .eq("user_id", context.userId)
        .maybeSingle(),
    ]);
    if (error) throw new Error("Your notifications could not be loaded.");
    if (preferencesError) throw new Error("Your notification preferences could not be loaded.");
    return {
      notifications: notifications ?? [],
      preferences: preferences ?? { in_app_enabled: true, sale_email_enabled: false, push_enabled: false },
    };
  });

export const updateCustomerNotificationPreferences = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((v) => z.object({
    inAppEnabled: z.boolean(),
    saleEmailEnabled: z.boolean(),
    pushEnabled: z.boolean(),
  }).parse(v))
  .handler(async ({ context, data }) => {
    await ensurePreferences(context as AuthContext, (context as AuthContext).supabase, {
      in_app_enabled: data.inAppEnabled,
      sale_email_enabled: data.saleEmailEnabled,
      push_enabled: data.pushEnabled,
    });
    return { success: true };
  });

export const markCustomerNotificationRead = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((v) => z.object({ notificationId: z.string().uuid() }).parse(v))
  .handler(async ({ context, data }) => {
    const db = (context as AuthContext).supabase;
    const { error } = await db.from("customer_notifications")
      .update({ read_at: new Date().toISOString() })
      .eq("id", data.notificationId)
      .eq("user_id", context.userId);
    if (error) throw new Error("Notification could not be marked as read.");
    return { success: true };
  });

export const saveCustomerPushSubscription = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((v) => z.object({
    endpoint: z.string().url().max(2048),
    p256dh: z.string().min(20).max(256),
    auth: z.string().min(10).max(256),
    userAgent: z.string().max(500).optional(),
  }).parse(v))
  .handler(async ({ context, data }) => {
    const db = (context as AuthContext).supabase;
    const { data: existing, error: lookupError } = await db.from("customer_push_subscriptions")
      .select("id")
      .eq("endpoint", data.endpoint)
      .eq("user_id", context.userId)
      .maybeSingle();
    if (lookupError) throw new Error("This device could not be checked for push notifications.");

    const values = {
      p256dh: data.p256dh,
      auth: data.auth,
      user_agent: data.userAgent ?? null,
      updated_at: new Date().toISOString(),
    };
    const result = existing
      ? await db.from("customer_push_subscriptions").update(values)
          .eq("id", existing.id).eq("user_id", context.userId)
      : await db.from("customer_push_subscriptions").insert({
          user_id: context.userId,
          endpoint: data.endpoint,
          ...values,
        });
    if (result.error) {
      // A globally unique endpoint may already belong to another account. Do not
      // reveal that account's identity or allow one user to take over its endpoint.
      throw new Error("This device could not be registered for push notifications.");
    }

    await ensurePreferences(context as AuthContext, db, { push_enabled: true });
    return { success: true };
  });

export const removeCustomerPushSubscription = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((v) => z.object({ endpoint: z.string().url().max(2048) }).parse(v))
  .handler(async ({ context, data }) => {
    const db = (context as AuthContext).supabase;
    const { error } = await db.from("customer_push_subscriptions")
      .delete().eq("user_id", context.userId).eq("endpoint", data.endpoint);
    if (error) throw new Error("Push notifications could not be disabled on this device.");

    const { count, error: countError } = await db.from("customer_push_subscriptions")
      .select("id", { count: "exact", head: true })
      .eq("user_id", context.userId);
    if (countError) throw new Error("Remaining push subscriptions could not be checked.");
    const pushEnabled = Boolean(count);
    if (!pushEnabled) await ensurePreferences(context as AuthContext, db, { push_enabled: false });
    return { success: true, pushEnabled };
  });

import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

const OWNER_EMAIL = "manyagupta018@gmail.com";

export const getOwnerSaleNotificationOverview = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const email = typeof context.claims.email === "string" ? context.claims.email.toLowerCase() : "";
    if (email !== OWNER_EMAIL) throw new Error("Forbidden: OFFFEED owner access is required.");

    // Use the authenticated user's Supabase client. The narrowly scoped RPC
    // performs its own owner check and returns only aggregate metrics + 30 jobs.
    // No service-role credential is needed or exposed.
    const db = context.supabase as any;
    const { data, error } = await db.rpc("get_owner_sale_notification_overview");
    if (error) {
      console.error("[sale-notification-admin] Owner metrics RPC failed", error);
      throw new Error("Sale notification operations could not be loaded. Apply the owner notification metrics migration and try again.");
    }

    return data as {
      pending: number;
      failed: number;
      sent: number;
      inAppCustomers: number;
      recent: Array<{
        id: string;
        event_type: string;
        status: string;
        scheduled_for: string;
        sent_at: string | null;
        attempts: number;
        last_error: string | null;
        brand_sales: { name: string } | null;
      }>;
    };
  });

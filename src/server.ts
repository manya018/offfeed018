
import "./lib/error-capture";

import { consumeLastCapturedError } from "./lib/error-capture";
import { renderErrorPage } from "./lib/error-page";

type ServerEntry = {
  fetch: (request: Request, env: unknown, ctx: unknown) => Promise<Response> | Response;
};


type WorkerEnv = {
  SUPABASE_URL?: string;
  SUPABASE_PUBLISHABLE_KEY?: string;
};

let serverEntryPromise: Promise<ServerEntry> | undefined;

async function getServerEntry(): Promise<ServerEntry> {
  if (!serverEntryPromise) {
    serverEntryPromise = import("@tanstack/react-start/server-entry").then(
      (m) => (m.default ?? m) as ServerEntry,
    );
  }
  return serverEntryPromise;
}

function json(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}

/**
 * Private sale-email test endpoint.
 * Resend's recipient is hardcoded inside sendSaleNotificationTestEmail.
 */
async function handleSaleEmailTest(
  request: Request,
  env: WorkerEnv,
): Promise<Response> {
  if (request.method !== "POST") {
    return json({ error: "Method not allowed" }, 405);
  }

  const workerSecret = request.headers.get("x-offfeed-worker-secret");

  if (!workerSecret || !env.SUPABASE_URL || !env.SUPABASE_PUBLISHABLE_KEY) {
    return json({ error: "Unauthorized" }, 401);
  }

  // Validate the notification Worker secret against the existing Supabase Vault secret.
  const authResponse = await fetch(
    `${env.SUPABASE_URL}/rest/v1/rpc/offfeed_assert_worker_secret`,
    {
      method: "POST",
      headers: {
        apikey: env.SUPABASE_PUBLISHABLE_KEY,
        Authorization: `Bearer ${env.SUPABASE_PUBLISHABLE_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        p_worker_secret: workerSecret,
      }),
    },
  );

  if (!authResponse.ok) {
    return json({ error: "Unauthorized" }, 401);
  }

  const contentLength = Number(request.headers.get("content-length") || 0);
  if (contentLength > 8192) {
    return json({ error: "Request too large" }, 413);
  }

  let payload: { subject?: unknown; text?: unknown };

  try {
    payload = await request.json() as { subject?: unknown; text?: unknown };
  } catch {
    return json({ error: "Invalid JSON" }, 400);
  }

  if (
    typeof payload.subject !== "string" ||
    typeof payload.text !== "string" ||
    !payload.subject.trim() ||
    !payload.text.trim() ||
    payload.subject.length > 180 ||
    payload.text.length > 3000
  ) {
    return json({ error: "Invalid email content" }, 400);
  }

  try {
    const { sendSaleNotificationTestEmail } =
      await import("./lib/brand-notification.server");

    await sendSaleNotificationTestEmail(
      payload.subject,
      payload.text,
    );

    return json({ ok: true, recipient: "operations-test-inbox" });
  } catch (error) {
    console.error(
      "[sale-email-test] Delivery failed",
      error instanceof Error ? error.message : "Unknown error",
    );
    return json({ error: "Email delivery failed" }, 502);
  }
}

// h3 swallows in-handler throws into a normal 500 Response with body
// {"unhandled":true,"message":"HTTPError"} — try/catch alone never fires for those.
async function normalizeCatastrophicSsrResponse(response: Response): Promise<Response> {
  if (response.status < 500) return response;
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json")) return response;

  const body = await response.clone().text();
  if (!isH3SwallowedErrorBody(body)) return response;

  console.error(consumeLastCapturedError() ?? new Error(`h3 swallowed SSR error: ${body}`));
  return new Response(renderErrorPage(), {
    status: 500,
    headers: { "content-type": "text/html; charset=utf-8" },
  });
}

function isH3SwallowedErrorBody(body: string): boolean {
  try {
    const payload = JSON.parse(body) as { unhandled?: unknown; message?: unknown };
    return payload.unhandled === true && payload.message === "HTTPError";
  } catch {
    return false;
  }
}

export default {
  async fetch(request: Request, env: unknown, ctx: unknown) {
    try {
      const url = new URL(request.url);

      if (url.pathname === "/internal/sale-email-test") {
        return await handleSaleEmailTest(request, env as WorkerEnv);
      }

      const handler = await getServerEntry();
      const response = await handler.fetch(request, env, ctx);
      return await normalizeCatastrophicSsrResponse(response);
    } catch (error) {
      console.error(error);
      return new Response(renderErrorPage(), {
        status: 500,
        headers: { "content-type": "text/html; charset=utf-8" },
      });
    }
  },
};

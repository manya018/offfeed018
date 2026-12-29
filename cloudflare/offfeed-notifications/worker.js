import * as WebPush from "@portable/web-push";
// OFFFEED push worker
const json = (value, status = 200) =>
  new Response(JSON.stringify(value), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });

async function rpc(env, name, args) {
  const response = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/${name}`, {
    method: "POST",
    headers: {
      apikey: env.SUPABASE_ANON_KEY,
      Authorization: `Bearer ${env.SUPABASE_ANON_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(args),
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`${name} failed (${response.status}): ${text.slice(0, 500)}`);
  return text ? JSON.parse(text) : null;
}


async function processWhatsAppJobs(env) {
  if (env.WHATSAPP_LIVE_SEND_ENABLED !== "true") {
    console.log("OFFFEED WhatsApp dispatcher locked: live sending is disabled.");
    return { locked: true, claimed: 0, sent: 0, failed: 0 };
  }
  if (!env.WHATSAPP_ACCESS_TOKEN || !env.WHATSAPP_PHONE_NUMBER_ID || !env.WHATSAPP_TEMPLATE_NAME || !env.WHATSAPP_TEMPLATE_LANGUAGE) {
    console.log("OFFFEED WhatsApp dispatcher not configured: required Meta settings missing.");
    return { configured: false, claimed: 0, sent: 0, failed: 0 };
  }
  const jobs = await rpc(env, "offfeed_claim_whatsapp_jobs", {
    p_worker_secret: env.OFFFEED_WORKER_SECRET,
    p_limit: 10,
  });
  let sent = 0;
  let failed = 0;
  const graphVersion = env.WHATSAPP_GRAPH_VERSION;
  if (!graphVersion) throw new Error("WHATSAPP_GRAPH_VERSION is required.");
  for (const job of Array.isArray(jobs) ? jobs : []) {
    try {
      const permission = await rpc(env, "offfeed_whatsapp_can_send", {
        p_worker_secret: env.OFFFEED_WORKER_SECRET,
        p_job_id: job.job_id,
      });
      if (!permission) {
        await rpc(env, "offfeed_finish_whatsapp_job", {
          p_worker_secret: env.OFFFEED_WORKER_SECRET,
          p_job_id: job.job_id,
          p_status: "cancelled",
          p_provider_message_id: null,
          p_error: "WhatsApp consent is no longer active.",
        });
        continue;
      }
      const destinationUrl = new URL(job.destination_url || "/notifications", env.SITE_URL || "https://offfeed018.lovable.app").toString();
      const response = await fetch(`https://graph.facebook.com/${graphVersion}/${env.WHATSAPP_PHONE_NUMBER_ID}/messages`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${env.WHATSAPP_ACCESS_TOKEN}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          messaging_product: "whatsapp",
          recipient_type: "individual",
          to: job.phone_number,
          type: "template",
          template: {
            name: env.WHATSAPP_TEMPLATE_NAME,
            language: { code: env.WHATSAPP_TEMPLATE_LANGUAGE },
            components: [{
              type: "body",
              parameters: [
                { type: "text", text: String(job.title || "OFFFEED update").slice(0, 1000) },
                { type: "text", text: String(job.body || "You have a new update.").slice(0, 1000) },
                { type: "text", text: destinationUrl.slice(0, 1000) },
              ],
            }],
          },
        }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(`Meta Graph API rejected message (${response.status}): ${JSON.stringify(payload).slice(0, 600)}`);
      const messageId = payload.messages?.[0]?.id || null;
      await rpc(env, "offfeed_finish_whatsapp_job", {
        p_worker_secret: env.OFFFEED_WORKER_SECRET,
        p_job_id: job.job_id,
        p_status: "sent",
        p_provider_message_id: messageId,
        p_error: null,
      });
      sent += 1;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await rpc(env, "offfeed_finish_whatsapp_job", {
        p_worker_secret: env.OFFFEED_WORKER_SECRET,
        p_job_id: job.job_id,
        p_status: "failed",
        p_provider_message_id: null,
        p_error: message.slice(0, 900),
      });
      failed += 1;
    }
  }
  console.log("OFFFEED WhatsApp batch", JSON.stringify({ claimed: Array.isArray(jobs) ? jobs.length : 0, sent, failed }));
  return { claimed: Array.isArray(jobs) ? jobs.length : 0, sent, failed };
}


async function verifyMetaSignature(request, env, rawBody) {
  if (!env.WHATSAPP_APP_SECRET) return false;
  const supplied = request.headers.get("X-Hub-Signature-256") || "";
  if (!supplied.startsWith("sha256=")) return false;
  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(env.WHATSAPP_APP_SECRET),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"]
  );
  const digest = new Uint8Array(await crypto.subtle.sign("HMAC", key, rawBody));
  const expected = "sha256=" + Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
  if (expected.length !== supplied.length) return false;
  let mismatch = 0;
  for (let i = 0; i < expected.length; i++) mismatch |= expected.charCodeAt(i) ^ supplied.charCodeAt(i);
  return mismatch === 0;
}

async function handleWhatsAppWebhook(request, env) {
  const url = new URL(request.url);
  if (request.method === "GET") {
    const mode = url.searchParams.get("hub.mode");
    const token = url.searchParams.get("hub.verify_token");
    const challenge = url.searchParams.get("hub.challenge");
    if (mode === "subscribe" && token && env.WHATSAPP_WEBHOOK_VERIFY_TOKEN && token === env.WHATSAPP_WEBHOOK_VERIFY_TOKEN && challenge) {
      return new Response(challenge, { status: 200, headers: { "content-type": "text/plain" } });
    }
    return json({ error: "Webhook verification failed" }, 403);
  }
  if (request.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const rawBody = await request.arrayBuffer();
  if (!(await verifyMetaSignature(request, env, rawBody))) return json({ error: "Invalid signature" }, 401);
  let payload;
  try { payload = JSON.parse(new TextDecoder().decode(rawBody)); }
  catch { return json({ error: "Invalid JSON" }, 400); }

  for (const entry of payload.entry || []) {
    for (const change of entry.changes || []) {
      const value = change.value || {};
      for (const status of value.statuses || []) {
        if (!status.id || !["sent", "delivered", "read", "failed"].includes(status.status)) continue;
        await rpc(env, "offfeed_update_whatsapp_delivery", {
          p_worker_secret: env.OFFFEED_WORKER_SECRET,
          p_provider_message_id: status.id,
          p_provider_status: status.status,
          p_error: status.errors?.[0]?.message || null,
        });
      }
      for (const message of value.messages || []) {
        const text = String(message.text?.body || "").trim().toLowerCase();
        if (["stop", "stopall", "unsubscribe", "cancel", "end", "quit"].includes(text) && message.from) {
          await rpc(env, "offfeed_whatsapp_opt_out", {
            p_worker_secret: env.OFFFEED_WORKER_SECRET,
            p_phone_e164: "+" + String(message.from).replace(/[^0-9]/g, ""),
          });
        }
      }
    }
  }
  return json({ ok: true });
}

async function deleteExpiredSubscription(env, endpoint) {
  await rpc(env, "offfeed_remove_push_subscription", {
    p_worker_secret: env.OFFFEED_WORKER_SECRET,
    p_endpoint: endpoint,
  });
}

async function processJobs(env) {
  const jobs = await rpc(env, "offfeed_claim_push_jobs", {
    p_worker_secret: env.OFFFEED_WORKER_SECRET,
    p_limit: 10,
  });

  let sent = 0;
  let failed = 0;
  let expired = 0;

  for (const job of Array.isArray(jobs) ? jobs : []) {
    const subscriptions = Array.isArray(job.subscriptions) ? job.subscriptions : [];
    let delivered = 0;
    const errors = [];

    for (const item of subscriptions) {
      try {
        const result = await WebPush.send({
          subscription: {
            endpoint: item.endpoint,
            keys: { p256dh: item.p256dh, auth: item.auth },
          },
          payload: JSON.stringify({
            title: job.title || "OFFFEED",
            body: job.body || "You have a new update.",
            url: typeof job.data?.url === "string" && job.data.url.startsWith("/") ? job.data.url : "/notifications",
            tag: `offfeed-${job.notification_id}`,
          }),
          vapid: {
            subject: env.VAPID_SUBJECT,
            publicKey: env.VAPID_PUBLIC_KEY,
            privateKey: env.VAPID_PRIVATE_KEY,
          },
          ttl: 3600,
          urgency: "normal",
        });
        if (result.kind === "sent") delivered += 1;
        if (result.kind === "gone") {
          await deleteExpiredSubscription(env, item.endpoint);
          expired += 1;
        }
      } catch (error) {
        errors.push(error instanceof Error ? error.message : String(error));
      }
    }

    const success = delivered > 0;
    try {
      await rpc(env, "offfeed_finish_push_job", {
        p_worker_secret: env.OFFFEED_WORKER_SECRET,
        p_job_id: job.job_id,
        p_success: success,
        p_error: success ? null : (errors.join("; ").slice(0, 900) || (subscriptions.length ? "No push endpoint accepted the notification." : "No push subscriptions for this user.")),
      });
      if (success) sent += 1;
      else failed += 1;
    } catch (error) {
      console.error("Could not finish push job", job.job_id, error);
      failed += 1;
    }
  }

  console.log("OFFFEED push batch", JSON.stringify({ claimed: Array.isArray(jobs) ? jobs.length : 0, sent, failed, expired }));
  return { claimed: Array.isArray(jobs) ? jobs.length : 0, sent, failed, expired };
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/health") {
      return json({ ok: true, worker: "offfeed-notifications" });
    }

    if (url.pathname === "/webhooks/whatsapp") {
      if (!env.OFFFEED_WORKER_SECRET) return json({ error: "Webhook unavailable" }, 503);
      try { return await handleWhatsAppWebhook(request, env); }
      catch (error) {
        console.error("OFFFEED WhatsApp webhook failed", error);
        return json({ error: "Webhook processing failed" }, 500);
      }
    }

    // Protected, non-mutating check: this validates Worker-to-Supabase
    // connectivity and the Vault-backed worker secret without claiming jobs.
    if (request.method === "POST" && url.pathname === "/diagnostics/push-rpc") {
      if (!env.OFFFEED_WORKER_SECRET || !env.SUPABASE_URL || !env.SUPABASE_ANON_KEY) {
        return json({ ok: false, stage: "configuration", error: "required_worker_configuration_missing" }, 503);
      }
      const authorization = request.headers.get("Authorization") || "";
      if (authorization !== `Bearer ${env.OFFFEED_WORKER_SECRET}`) {
        return json({ ok: false, error: "unauthorized" }, 401);
      }

      try {
        const response = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/offfeed_check_worker_connection`, {
          method: "POST",
          headers: {
            apikey: env.SUPABASE_ANON_KEY,
            Authorization: `Bearer ${env.SUPABASE_ANON_KEY}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ p_worker_secret: env.OFFFEED_WORKER_SECRET }),
        });
        if (!response.ok) {
          // Do not return Supabase's response body: it may contain internal details.
          return json({ ok: false, stage: "supabase_rpc", status: response.status, error: "rpc_rejected" }, 502);
        }
        return json({ ok: true, stage: "supabase_rpc", status: response.status, secret_validated: true });
      } catch (_error) {
        return json({ ok: false, stage: "supabase_rpc", error: "supabase_unreachable" }, 502);
      }
    }

if (
  request.method === "POST" &&
  url.pathname === "/diagnostics/sale-email"
) {
  if (
    !env.OFFFEED_WORKER_SECRET ||
    request.headers.get("Authorization") !==
      `Bearer ${env.OFFFEED_WORKER_SECRET}`
  ) {
    return json({ error: "Unauthorized" }, 401);
  }

  try {
    const response = await fetch(
      "https://www.offfeed.co.in/internal/sale-email-test",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-offfeed-worker-secret": env.OFFFEED_WORKER_SECRET,
        },
        body: JSON.stringify({
          subject: "OFFFEED sale notification integration test",
          text: "Your Cloudflare notification Worker successfully reached the OFFFEED Resend email service.",
        }),
      }
    );

    const result = await response.json().catch(() => ({}));

    if (!response.ok) {
      console.error("Sale email test failed", response.status);
      return json({ ok: false, error: "Email test failed" }, 502);
    }

    return json({ ok: true, result });
  } catch (error) {
    console.error("Sale email test request failed", error);
    return json({ ok: false, error: "Email service unreachable" }, 502);
  }
}

return json({ error: "Not found" }, 404);  },

  async scheduled(_controller, env, ctx) {
    ctx.waitUntil(processJobs(env).catch((error) => {
      console.error("OFFFEED push worker failed", error);
      throw error;
    }));
    // The same two-minute cron can also dispatch due sale notifications.
    // Keep the endpoint locked by the Edge Function's test-user/live-send guard.
    if (env.SALE_NOTIFICATION_FUNCTION_URL && env.SALE_NOTIFICATION_CRON_SECRET) {
      ctx.waitUntil(fetch(env.SALE_NOTIFICATION_FUNCTION_URL, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${env.SALE_NOTIFICATION_CRON_SECRET}`,
          "Content-Type": "application/json",
        },
        body: "{}",
      }).then(async (response) => {
        if (!response.ok) console.error("OFFFEED sale notification dispatcher failed", response.status, (await response.text()).slice(0, 500));
      }).catch((error) => console.error("OFFFEED sale dispatcher request failed", error)));
    }
    ctx.waitUntil(processWhatsAppJobs(env).catch((error) => {
      console.error("OFFFEED WhatsApp dispatcher failed", error);
      throw error;
    }));
  },
};

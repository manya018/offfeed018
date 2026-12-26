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

    return json({ error: "Not found" }, 404);
  },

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
  },
};

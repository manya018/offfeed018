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


async function sendSaleEmail(env, to, subject, title, body, destination) {
  const gateway = "https://connector-gateway.lovable.dev/google_mail/gmail/v1";
  const headers = {
    Authorization: "Bearer " + env.LOVABLE_API_KEY,
    "X-Connection-Api-Key": env.GOOGLE_MAIL_API_KEY,
  };
  const profile = await fetch(gateway + "/users/me/profile", { headers });
  if (!profile.ok) throw new Error("Could not verify OFFFEED Gmail sender.");
  const sender = await profile.json();
  if ((sender.emailAddress || "").toLowerCase() !== "offfeeed@gmail.com") {
    throw new Error("Connected Gmail sender is not the approved OFFFEED address.");
  }

  const safe = (value) => String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
  const manageUrl = new URL(env.SITE_URL || "https://offfeed018.lovable.app").origin + "/notifications";
  const textBody = title + "\n\n" + body + "\n\nExplore the sale: " + destination + "\nManage email preferences: " + manageUrl + "\n\nOFFFEED";
  const html = '<div style="font-family:Arial,sans-serif;line-height:1.7;color:#302824"><h2>' + safe(title) + '</h2><p>' + safe(body) + '</p><p><a href="' + safe(destination) + '" style="background:#76534b;color:#fff;padding:12px 18px;text-decoration:none;border-radius:6px">Explore the sale</a></p><p style="font-size:12px;color:#8a7b72">You received this because you opted in to OFFFEED sale emails. <a href="' + safe(manageUrl) + '">Manage notification preferences</a>.</p><p>With care,<br>OFFFEED</p></div>';
  const boundary = "offfeed-sale-boundary";
  const cleanSubject = String(subject).replace(/[\r\n]/g, " ");
  const mime = ["To: " + to, "Subject: " + cleanSubject, "List-Unsubscribe: <" + manageUrl + ">", "MIME-Version: 1.0", 'Content-Type: multipart/alternative; boundary="' + boundary + '"', "", "--" + boundary, 'Content-Type: text/plain; charset="UTF-8"', "", textBody, "", "--" + boundary, 'Content-Type: text/html; charset="UTF-8"', "", html, "", "--" + boundary + "--", ""].join("\r\n");
  const bytes = new TextEncoder().encode(mime);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  const raw = btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
  const sent = await fetch(gateway + "/users/me/messages/send", {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify({ raw }),
  });
  if (!sent.ok) throw new Error("Gmail send failed [" + sent.status + "].");
}

async function processSaleEmailJobs(env) {
  const live = env.SALE_NOTIFICATION_LIVE_SEND_ENABLED === "true";
  const testUserId = env.SALE_NOTIFICATION_TEST_USER_ID || null;
  if (!live && !testUserId) {
    console.log("OFFFEED sale email dispatcher locked: configure a private test user.");
    return { claimed: 0, sent: 0, failed: 0, locked: true };
  }
  if (!env.LOVABLE_API_KEY || !env.GOOGLE_MAIL_API_KEY) {
    console.log("OFFFEED sale email dispatcher not configured: Gmail connector credentials missing.");
    return { claimed: 0, sent: 0, failed: 0, configured: false };
  }

  const jobs = await rpc(env, "offfeed_claim_sale_email_jobs", {
    p_worker_secret: env.OFFFEED_WORKER_SECRET,
    p_limit: 10,
    p_test_user_id: testUserId,
    p_live_send_enabled: live,
  });
  let sent = 0;
  let failed = 0;
  for (const job of Array.isArray(jobs) ? jobs : []) {
    const saleValid = job.sale_status !== "cancelled" && Date.parse(job.sale_ends_at) > Date.now();
    if (!saleValid) {
      await rpc(env, "offfeed_finish_sale_email_job", {
        p_worker_secret: env.OFFFEED_WORKER_SECRET,
        p_job_id: job.job_id,
        p_status: "cancelled",
        p_error: null,
      });
      continue;
    }

    let title, body, subject;
    if (job.event_type === "sale_started") {
      title = (job.sale_name || "A sale") + " is live";
      body = (job.sale_name || "The sale") + " has started. Discover the offer on OFFFEED.";
      subject = title + " on OFFFEED";
    } else if (job.event_type === "sale_reminder") {
      title = "A sale worth revisiting";
      body = (job.sale_name || "This sale") + " is still on. Take another look before it ends.";
      subject = "A reminder: " + (job.sale_name || "sale") + " on OFFFEED";
    } else {
      title = "Last call: " + (job.sale_name || "sale");
      body = (job.sale_name || "The sale") + " is ending soon. Explore it before time runs out.";
      subject = "Ending soon: " + (job.sale_name || "sale") + " on OFFFEED";
    }

    const destination = (env.SITE_URL || "https://offfeed018.lovable.app").replace(/\/$/, "") + "/discover";
    let emailDelivered = 0;
    const errors = [];
    for (const recipient of Array.isArray(job.recipients) ? job.recipients : []) {
      if (!recipient.sale_email_enabled || !recipient.email) continue;
      try {
        await sendSaleEmail(env, recipient.email, subject, title, body, destination);
        emailDelivered += 1;
      } catch (error) {
        errors.push(error instanceof Error ? error.message : String(error));
      }
    }

    const inAppDelivered = Number(job.in_app_count || 0) > 0;
    const status = emailDelivered > 0 || inAppDelivered ? "sent" : "failed";
    await rpc(env, "offfeed_finish_sale_email_job", {
      p_worker_secret: env.OFFFEED_WORKER_SECRET,
      p_job_id: job.job_id,
      p_status: status,
      p_error: errors.length ? errors.join("; ").slice(0, 900) : (status === "failed" ? "No opted-in email or in-app recipients." : null),
    });
    if (status === "sent") sent += 1;
    else failed += 1;
  }
  console.log("OFFFEED sale email batch", JSON.stringify({ claimed: Array.isArray(jobs) ? jobs.length : 0, sent, failed }));
  return { claimed: Array.isArray(jobs) ? jobs.length : 0, sent, failed };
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
    // Sale emails and in-app sale alerts are processed directly by this Worker.
    // No Lovable Edge Function deployment is required.
    ctx.waitUntil(processSaleEmailJobs(env).catch((error) => {
      console.error("OFFFEED sale email dispatcher failed", error);
      throw error;
    }));
  },
};

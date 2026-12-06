import { createClient } from "@supabase/supabase-js";
import { InvalidSubscriptionError, rawPayload, sendPushNotification, WebPushError } from "@mmmike/web-push/send";
import { generateVapidKeys } from "@mmmike/web-push/vapid";
import { createHmac, timingSafeEqual } from "node:crypto";

const adminOrigin = "https://admin.orlandocustomtees.com";
const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const headers = {
  "Access-Control-Allow-Origin": adminOrigin,
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
  "Cache-Control": "no-store",
  Vary: "Origin",
};
const response = (body: object, status = 200) => new Response(JSON.stringify(body), { status, headers });
const configTable = "oct_chat_push_config";
const subscriptions = "oct_chat_push_subscriptions";
const jobsTable = "oct_chat_push_jobs";
const subject = "mailto:info@orlandocustomtees.com";
const encoder = new TextEncoder();
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

type Config = { dispatch_token: string; vapid_public_key: string | null; vapid_private_key: string | null };
type Subscriber = { id: string; endpoint: string; p256dh: string; auth_key: string };
type Job = Omit<Subscriber, "endpoint"> & {
  endpoint: string | null;
  subscription_id: string;
  conversation_id: string;
  kind: "request" | "message";
  attempts: number;
};

function endpointIsAllowed(value: unknown): value is string {
  return typeof value === "string" && value.length <= 1200 &&
    /^https:\/\/fcm\.googleapis\.com\/(?:fcm\/send|wp)\/[A-Za-z0-9_:=-]+$/.test(value);
}

async function getConfig(): Promise<Config> {
  const { data, error } = await db.from(configTable)
    .select("dispatch_token,vapid_public_key,vapid_private_key").eq("singleton", true).single();
  if (error) throw error;
  return data;
}

async function initializeKeys(config: Config): Promise<Config> {
  if (config.vapid_public_key) return config;
  const keys = await generateVapidKeys();
  const { error } = await db.from(configTable)
    .update({ vapid_public_key: keys.publicKey, vapid_private_key: keys.privateKey })
    .eq("singleton", true).is("vapid_private_key", null);
  if (error) throw error;
  return getConfig();
}

async function push(sub: Subscriber, payload: object, config: Config): Promise<boolean> {
  if (!endpointIsAllowed(sub.endpoint)) return false;
  if (!config.vapid_public_key || !config.vapid_private_key) throw new Error("VAPID keys unavailable");
  return sendPushNotification(
    { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth_key } },
    rawPayload(JSON.stringify(payload)),
    { subject, publicKey: config.vapid_public_key, privateKey: config.vapid_private_key },
    { ttl: 300, urgency: "high", timeoutMs: 7000 },
  );
}

async function removeExpiredSubscription(id: string) {
  const { error } = await db.from(subscriptions).delete().eq("id", id);
  if (error) throw error;
}

async function settle(job: Job, finished: boolean, retryInMs = 60000) {
  const now = new Date();
  const update = finished ? { finished_at: now.toISOString() }
    : { available_at: new Date(now.getTime() + retryInMs).toISOString() };
  const { error } = await db.from(jobsTable).update(update).eq("id", job.id).eq("attempts", job.attempts);
  if (error) throw error;
}

async function deliver(job: Job, config: Config) {
  if (!job.endpoint) return settle(job, true);
  const subscriber = { ...job, id: job.subscription_id, endpoint: job.endpoint };
  let accepted;
  try {
    accepted = await push(subscriber, {
      kind: job.kind, conversationId: job.conversation_id, eventId: job.id,
    }, config);
  } catch (error) {
    if (error instanceof InvalidSubscriptionError) return removeExpiredSubscription(subscriber.id);
    const status = error instanceof WebPushError ? error.statusCode : null;
    const permanent = status !== null && status < 500 && status !== 429;
    const delay = error instanceof WebPushError ? Math.max(60000, error.retryAfterMs ?? 0) : 60000;
    console.warn("OCT chat push delivery failed", { status, attempt: job.attempts });
    return settle(job, permanent || job.attempts >= 5, delay);
  }
  if (!accepted) return removeExpiredSubscription(subscriber.id);
  await settle(job, true);
}

async function dispatch(request: Request) {
  const handle = request.headers.get("x-oct-dispatch")
    ?.match(/^(\d{10})\.([0-9a-f-]{36})\.([a-f0-9]{64})$/);
  if (!handle || Math.abs(Date.now() / 1000 - Number(handle[1])) > 120) {
    return response({ error: "unauthorized" }, 401);
  }
  const [, signedAt, nonce, signature] = handle;
  const config = await getConfig();
  const expected = createHmac("sha256", config.dispatch_token).update(signedAt + "." + nonce).digest("hex");
  if (!timingSafeEqual(encoder.encode(signature), encoder.encode(expected))) {
    return response({ error: "unauthorized" }, 401);
  }
  if (!config.vapid_public_key) return response({ ok: true, claimed: 0 });
  const { data, error } = await db.rpc("oct_chat_push_claim");
  if (error) throw error;
  const jobs: Job[] = data ?? [];
  for (let index = 0; index < jobs.length; index += 12) {
    const outcomes = await Promise.allSettled(jobs.slice(index, index + 12).map(job => deliver(job, config)));
    if (outcomes.some(result => result.status === "rejected")) console.warn("OCT chat push settlement pending");
  }
  return response({ ok: true, claimed: jobs.length });
}

async function adminId(request: Request): Promise<string | null> {
  const token = request.headers.get("authorization")?.match(/^Bearer (\S+)$/i)?.[1];
  if (!token) return null;
  const { data, error } = await db.auth.getUser(token);
  if (error || !data.user) return null;
  const profile = await db.from("profiles").select("role").eq("id", data.user.id).maybeSingle();
  if (profile.error) throw profile.error;
  return profile.data?.role === "admin" ? data.user.id : null;
}

async function subscribe(admin: string, data: Record<string, unknown>) {
  const sub = data.subscription as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } } | undefined;
  if (!endpointIsAllowed(sub?.endpoint)) return response({ error: "unsupported_endpoint" }, 400);
  const p256dh = sub?.keys?.p256dh;
  const auth = sub?.keys?.auth;
  if (typeof p256dh !== "string" || !/^B[A-Za-z0-9_-]{86}$/.test(p256dh) ||
      typeof auth !== "string" || !/^[A-Za-z0-9_-]{22}$/.test(auth)) {
    return response({ error: "invalid_subscription" }, 400);
  }
  const fields = { p256dh, auth_key: auth };
  const inserted = await db.from(subscriptions).upsert({
    admin_id: admin, endpoint: sub.endpoint, ...fields,
  }, { onConflict: "endpoint", ignoreDuplicates: true });
  if (inserted.error) throw inserted.error;
  const saved = await db.from(subscriptions).update(fields)
    .eq("endpoint", sub.endpoint).eq("admin_id", admin).select("id").maybeSingle();
  if (saved.error) throw saved.error;
  return saved.data ? response({ ok: true }) : response({ error: "subscription_owned" }, 409);
}

async function testPush(admin: string, endpoint: string, eventId: unknown) {
  if (eventId !== undefined && (typeof eventId !== "string" || !uuid.test(eventId))) {
    return response({ error: "invalid_test" }, 400);
  }
  const cutoff = new Date(Date.now() - 15000).toISOString();
  const { data, error } = await db.from(subscriptions).update({ last_test_at: new Date().toISOString() })
    .eq("endpoint", endpoint).eq("admin_id", admin)
    .or("last_test_at.is.null,last_test_at.lt." + cutoff)
    .select("id,endpoint,p256dh,auth_key").maybeSingle();
  if (error) throw error;
  if (!data) return response({ error: "rate_limited" }, 429);
  const accepted = await push(data, { kind: "test", eventId }, await getConfig());
  if (accepted) return response({ ok: true });
  await removeExpiredSubscription(data.id);
  return response({ error: "subscription_expired" }, 410);
}

Deno.serve(async request => {
  const origin = request.headers.get("origin");
  if (origin && origin !== adminOrigin) return response({ error: "forbidden" }, 403);
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
  if (request.method !== "POST") return response({ error: "method_not_allowed" }, 405);
  try {
    if (Number(request.headers.get("content-length") ?? 0) > 4096) return response({ error: "too_large" }, 413);
    const raw = await request.text();
    if (raw.length > 4096) return response({ error: "too_large" }, 413);
    let body;
    try { body = JSON.parse(raw); } catch { return response({ error: "invalid_json" }, 400); }
    if (!body || typeof body.action !== "string") return response({ error: "invalid_action" }, 400);
    if (body.action === "dispatch") return await dispatch(request);
    if (origin !== adminOrigin) return response({ error: "forbidden" }, 403);
    const admin = await adminId(request);
    if (!admin) return response({ error: "unauthorized" }, 401);
    if (body.action === "key") return response({ publicKey: (await initializeKeys(await getConfig())).vapid_public_key });
    if (body.action === "subscribe") return await subscribe(admin, body);
    if (!endpointIsAllowed(body.endpoint)) return response({ error: "unsupported_endpoint" }, 400);
    if (body.action === "test") return await testPush(admin, body.endpoint, body.eventId);
    if (body.action === "status") {
      const { data, error } = await db.from(subscriptions)
        .select("id").eq("endpoint", body.endpoint).eq("admin_id", admin).maybeSingle();
      if (error) throw error;
      return response({ enabled: !!data });
    }
    if (body.action === "unsubscribe") {
      const { error } = await db.from(subscriptions).delete().eq("endpoint", body.endpoint).eq("admin_id", admin);
      if (error) throw error;
      return response({ ok: true });
    }
    return response({ error: "invalid_action" }, 400);
  } catch (error) {
    console.warn("OCT chat push request failed", error instanceof WebPushError ? error.statusCode : "internal");
    return response({ error: "unavailable" }, 503);
  }
});

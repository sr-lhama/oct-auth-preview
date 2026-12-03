declare const EdgeRuntime: { waitUntil(promise: Promise<unknown>): void };

const assistantId = "assistant-e2d9fb9d-6852-435b-882c-ecc7b9e774a0";
const insightId = "ffb3116a-efda-4f2d-b9eb-c1fc6e16a361";
const events = new Set([
  "conversation_insight_result", "conversation.insights.completed", "call.conversation_insights.generated",
]);
const fields = ("consent_status customer_name company_name customer_email customer_phone email_confirmed " +
  "customer_language business_segment call_purpose product_type garment_brand garment_model requested_quantity " +
  "agreed_quantity garment_colors garment_sizes printing_locations artwork_available artwork_received " +
  "requested_delivery_date rush_order delivery_method reference_price_usd minimum_order_accepted estimate_requested " +
  "mockup_requested existing_order_reference customer_questions customer_objections information_provided " +
  "lead_status call_summary missing_information next_actions").split(" ");
const allowedOrigins = new Set([
  "https://orlandocustomtees.com", "https://www.orlandocustomtees.com",
  "https://admin.orlandocustomtees.com", "https://sr-lhama.github.io",
]);
const maxBodyBytes = 262144;
const maxRetryAgeMs = 23 * 60 * 60 * 1000;

type Call = {
  conversation_id: string;
  consent_status: string;
  report: Record<string, string>;
  notice_attempted_at: string | null;
  notice_accepted_at: string | null;
};

type TelnyxMessage = { role: string; text?: string; sent_at?: string; created_at?: string };

function serviceKey() {
  return Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
}

function callTable() {
  return new URL("/rest/v1/oct_phone_ai_calls", Deno.env.get("SUPABASE_URL"));
}

function apiHeaders(apiKey: string, authorization = "Bearer " + apiKey) {
  return { apikey: apiKey, Authorization: authorization, "Content-Type": "application/json" };
}

function corsHeaders(req: Request): Headers {
  const headers = new Headers({ "Cache-Control": "no-store", Vary: "Origin" });
  const origin = req.headers.get("origin");
  if (origin && allowedOrigins.has(origin)) {
    headers.set("Access-Control-Allow-Origin", origin);
    headers.set("Access-Control-Allow-Methods", "POST, OPTIONS");
    headers.set("Access-Control-Allow-Headers", "authorization, apikey, content-type, x-client-info");
  }
  return headers;
}

async function readCall(id: string, authorization?: string): Promise<Call | null> {
  const url = callTable();
  url.searchParams.set("conversation_id", "eq." + id);
  url.searchParams.set("select", "conversation_id,consent_status,report,notice_attempted_at,notice_accepted_at");
  const apiKey = authorization ? Deno.env.get("SUPABASE_ANON_KEY") ?? "" : serviceKey();
  const response = await fetch(url, {
    headers: apiHeaders(apiKey, authorization),
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) throw new Error("read_call");
  const [row] = await response.json() as Call[];
  return row ?? null;
}

async function setEmailTimestamp(id: string, column: "notice_attempted_at" | "notice_accepted_at") {
  const url = callTable();
  url.searchParams.set("conversation_id", "eq." + id);
  url.searchParams.set("consent_status", "eq.granted");
  url.searchParams.set(column, "is.null");
  const response = await fetch(url, {
    method: "PATCH",
    headers: { ...apiHeaders(serviceKey()), Prefer: "return=minimal" },
    body: JSON.stringify({ [column]: new Date().toISOString() }),
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) throw new Error("email_timestamp");
}

async function notifySales(call: Call) {
  if (call.consent_status !== "granted") return "not_authorized";
  if (call.notice_accepted_at) return "accepted";
  const key = Deno.env.get("RESEND_API_KEY");
  if (!key) return "email_unconfigured";
  if (call.notice_attempted_at && Date.now() - Date.parse(call.notice_attempted_at) >= maxRetryAgeMs) {
    return "retry_expired";
  }

  // The first timestamp bounds retries to Resend's idempotency window.
  if (!call.notice_attempted_at) await setEmailTimestamp(call.conversation_id, "notice_attempted_at");
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(call.conversation_id)));
  const idempotencyKey = Array.from(hash, (byte) => byte.toString(16).padStart(2, "0")).join("");
  const report = call.report;
  const details = [
    ["Cliente", report.customer_name],
    ["Empresa", report.company_name],
    ["Produto", report.product_type],
    ["Quantidade", report.agreed_quantity || report.requested_quantity],
    ["Status", report.lead_status],
    ["Resumo", report.call_summary],
    ["Próximas ações", report.next_actions],
  ].filter(([, value]) => value)
    .map(([label, value]) => label + ": " + value.slice(0, 2000));
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: "Bearer " + key,
      "Content-Type": "application/json",
      "Idempotency-Key": "oct-phone-report/" + idempotencyKey,
    },
    body: JSON.stringify({
      from: "Orlando Custom Tees <info@orlandocustomtees.com>",
      to: ["fabio@orlandocustomtees.com"],
      subject: "Sr. Lhama Phone AI — Novo relatório",
      text: ["Novo relatório de atendimento telefônico.", "", ...details, "",
        "Abra Sr. Lhama · Phone AI no painel administrativo: https://admin.orlandocustomtees.com/"].join("\n"),
    }),
    signal: AbortSignal.timeout(7000),
  });
  if (!response.ok) {
    console.warn("phone_email: provider", response.status);
    return "provider_error";
  }
  await setEmailTimestamp(call.conversation_id, "notice_accepted_at");
  return "accepted";
}

async function transcript(id: string) {
  const key = Deno.env.get("TELNYX_PHONE_API_KEY") || Deno.env.get("TELNYX_API_KEY");
  if (!key) return { status: "telnyx_unconfigured" };
  const base = "https://api.telnyx.com/v2/ai/conversations/" + encodeURIComponent(id);
  const options = { headers: { Authorization: "Bearer " + key }, signal: AbortSignal.timeout(7000) };
  const conversation = await fetch(base, options);
  if (conversation.status === 404) return { status: "not_found" };
  if (!conversation.ok) return { status: "provider_error" };
  const { data } = await conversation.json();
  if (data?.metadata?.assistant_id !== assistantId) return { status: "not_found" };

  const url = new URL(base + "/messages");
  url.searchParams.set("page[size]", "100");
  const messages: TelnyxMessage[] = [];
  let pageCount = 1;
  for (let page = 1; page <= Math.min(pageCount, 10); page += 1) {
    url.searchParams.set("page[number]", String(page));
    const response = await fetch(url, options);
    if (!response.ok) return { status: "provider_error" };
    const result = await response.json();
    if (!Array.isArray(result.data)) return { status: "provider_error" };
    messages.push(...result.data);
    pageCount = Number(result.meta?.total_pages) || 1;
  }

  const lines = messages.filter((message) =>
    (message.role === "user" || message.role === "assistant") && typeof message.text === "string" && message.text.trim())
    .map((message) => ({
      role: message.role,
      text: message.text!.slice(0, 5000),
      at: message.sent_at || message.created_at || null,
    }))
    .sort((a, b) => (a.at ?? "").localeCompare(b.at ?? ""));
  const start = Date.parse(data.created_at);
  const end = Date.parse(data.last_message_at);
  const seconds = Number.isFinite(start) && Number.isFinite(end) && end > start ? Math.round((end - start) / 1000) : null;
  const rate = Number(Deno.env.get("OCT_PHONE_AI_USD_PER_MINUTE") ?? "0.057");
  return {
    status: "ok",
    lines,
    truncated: pageCount > 10,
    seconds,
    aiEstimateUsd: seconds !== null && rate > 0 && Number.isFinite(rate) ? (seconds / 60) * rate : null,
  };
}

function validId(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 200;
}

async function dashboardAction(req: Request, raw: string, headers: Headers): Promise<Response> {
  const reply = (status: number, body: unknown) => Response.json(body, { status, headers });
  const authorization = req.headers.get("authorization");
  if (!authorization?.startsWith("Bearer ")) return reply(401, { error: "authorization" });
  try {
    const { action, conversation_id: id } = JSON.parse(raw);
    if (!validId(id) || !["transcript", "notify_sales"].includes(action)) return reply(400, { error: "request" });

    // The caller's JWT, not the service key, must be able to read this row under RLS.
    const row = await readCall(id, authorization);
    if (!row || row.consent_status !== "granted") return reply(404, { error: "not_found" });
    return reply(200, action === "notify_sales" ? { status: await notifySales(row) } : await transcript(id));
  } catch {
    return reply(503, { error: "unavailable" });
  }
}

async function validSignature(req: Request, raw: string, key: string) {
  const timestamp = req.headers.get("telnyx-timestamp") ?? "";
  const signature = req.headers.get("telnyx-signature-ed25519") ?? "";
  if (!/^\d+$/.test(timestamp) || Math.abs(Date.now() / 1000 - Number(timestamp)) > 300 || !signature) return false;
  try {
    const decode = (value: string) => Uint8Array.from(atob(value), (character) => character.charCodeAt(0));
    const publicKey = await crypto.subtle.importKey("raw", decode(key), { name: "Ed25519" }, false, ["verify"]);
    return await crypto.subtle.verify("Ed25519", publicKey, decode(signature),
      new TextEncoder().encode(timestamp + "|" + raw));
  } catch {
    return false;
  }
}

Deno.serve(async (req) => {
  const cors = corsHeaders(req);
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  const reply = (status: number, body: unknown) => Response.json(body, { status });
  if (req.method !== "POST") return reply(405, { error: "method" });
  if (Number(req.headers.get("content-length")) > maxBodyBytes) return reply(413, { error: "size" });
  const raw = await req.text();
  if (new TextEncoder().encode(raw).length > maxBodyBytes) return reply(413, { error: "size" });

  if (req.headers.has("authorization") && !req.headers.has("telnyx-signature-ed25519")) {
    return dashboardAction(req, raw, cors);
  }

  const key = Deno.env.get("TELNYX_PHONE_PUBLIC_KEY");
  if (!key) return reply(503, { error: "verification_not_configured" });
  if (!await validSignature(req, raw, key)) return reply(401, { error: "signature" });

  try {
    const body = JSON.parse(raw);
    const event = body.data || body;
    const payload = event.payload || event;
    if (!events.has(event.event_type) || (payload.status && payload.status !== "completed") ||
        (payload.metadata?.assistant_id && payload.metadata.assistant_id !== assistantId)) {
      return reply(200, { ignored: true });
    }
    const id = payload.conversation_id || payload.call_session_id;
    if (!validId(id)) return reply(422, { error: "conversation_id" });
    const entries = payload.insights || payload.results || payload.conversation_insights;
    if (!Array.isArray(entries)) return reply(422, { error: "insights" });
    const item = entries.find((entry) => entry?.insight_id === insightId);
    if (!item) return reply(200, { ignored: true });
    const report = typeof item.result === "string" ? JSON.parse(item.result) : item.result;
    if (!report || typeof report !== "object" || Array.isArray(report)) return reply(422, { error: "report" });

    const status = ["granted", "denied", "unclear", "not_obtained"].includes(report.consent_status)
      ? report.consent_status : "unclear";
    const sanitized = status === "granted"
      ? Object.fromEntries(fields.map((field) => [field, typeof report[field] === "string" ? report[field].slice(0, 12000) : ""]))
      : { consent_status: status, lead_status: "manual_review_required" };

    const url = callTable();
    url.searchParams.set("on_conflict", "conversation_id");
    try {
      const response = await fetch(url, {
        method: "POST",
        headers: { ...apiHeaders(serviceKey()), Prefer: "resolution=ignore-duplicates,return=minimal" },
        body: JSON.stringify({ conversation_id: id, consent_status: status, report: sanitized }),
        signal: AbortSignal.timeout(5000),
      });
      if (!response.ok) return reply(503, { error: "storage" });
    } catch {
      return reply(503, { error: "storage" });
    }
    if (status === "granted") {
      EdgeRuntime.waitUntil((async () => {
        const row = await readCall(id);
        if (!row) return;
        const result = await notifySales(row);
        if (result !== "accepted") console.warn("phone_email:", result);
      })().catch(() => console.warn("phone_email: unavailable")));
    }
    return reply(200, { received: true });
  } catch {
    return reply(422, { error: "invalid_payload" });
  }
});

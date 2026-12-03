const businessNumber = "+14077511951";
const bucket = "oct-phone-artwork";
const maxAttachmentBytes = 5 * 1024 * 1024;
const maxWebhookBytes = 65536;
const mediaHosts = new Set(["media.telnyx.com", "api.telnyx.com"]);
const extensions = new Map([
  ["image/jpeg", "jpg"], ["image/png", "png"], ["image/gif", "gif"],
  ["image/webp", "webp"], ["application/pdf", "pdf"],
]);
const phonePattern = /^\+[1-9]\d{6,14}$/;
const idPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

type IncomingMedia = { url?: unknown; content_type?: unknown; size?: unknown };
type Row = { pending_media: boolean };

async function signed(req: Request, body: Uint8Array, key: string) {
  const timestamp = req.headers.get("telnyx-timestamp") ?? "";
  const signature = req.headers.get("telnyx-signature-ed25519") ?? "";
  if (!/^\d+$/.test(timestamp) || !signature || Math.abs(Date.now() / 1000 - Number(timestamp)) > 300) return false;
  try {
    const decode = (value: string) => Uint8Array.from(atob(value), (byte) => byte.charCodeAt(0));
    const prefix = new TextEncoder().encode(timestamp + "|");
    const signedBytes = new Uint8Array(prefix.length + body.length);
    signedBytes.set(prefix);
    signedBytes.set(body, prefix.length);
    const publicKey = await crypto.subtle.importKey("raw", decode(key), { name: "Ed25519" }, false, ["verify"]);
    return await crypto.subtle.verify("Ed25519", publicKey, decode(signature), signedBytes);
  } catch {
    return false;
  }
}

function safeMediaUrl(value: unknown) {
  if (typeof value !== "string" || value.length > 4096) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && mediaHosts.has(url.hostname) &&
        !url.username && !url.password && !url.port ? url : null;
  } catch {
    return null;
  }
}

function validFile(bytes: Uint8Array, extension: string) {
  const starts = (...prefix: number[]) => prefix.every((value, index) => bytes[index] === value);
  const ascii = (offset: number, value: string) =>
    [...value].every((letter, index) => bytes[offset + index] === letter.charCodeAt(0));
  switch (extension) {
    case "jpg": return starts(0xff, 0xd8, 0xff);
    case "png": return starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
    case "gif": return ascii(0, "GIF87a") || ascii(0, "GIF89a");
    case "webp": return ascii(0, "RIFF") && ascii(8, "WEBP");
    case "pdf": return ascii(0, "%PDF-");
    default: return false;
  }
}

async function boundedBytes(response: Response, limit: number) {
  if (!response.body || Number(response.headers.get("content-length")) > limit) return null;
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const next = await reader.read();
    if (next.done) break;
    total += next.value.length;
    if (total > limit) { await reader.cancel(); return null; }
    chunks.push(next.value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes;
}

async function storeAttachment(base: string, headers: Record<string, string>, id: string, item: IncomingMedia, index: number) {
  const type = typeof item?.content_type === "string" ? item.content_type.toLowerCase() : "";
  const extension = extensions.get(type);
  const url = safeMediaUrl(item?.url);
  const entry = { type: extension ? type : "unsupported" };
  if (!extension || !url || (typeof item.size === "number" && item.size > maxAttachmentBytes)) {
    return { ...entry, status: "unsupported" };
  }

  const key = Deno.env.get("TELNYX_PHONE_API_KEY") || Deno.env.get("TELNYX_API_KEY");
  const download = { redirect: "error" as const, signal: AbortSignal.timeout(6000) };
  try {
    let response = await fetch(url, download);
    if (key && (response.status === 401 || response.status === 403)) {
      response = await fetch(url, { ...download, headers: { Authorization: "Bearer " + key } });
    }
    if (!response.ok) return { ...entry, status: "unavailable" };
    const bytes = await boundedBytes(response, maxAttachmentBytes);
    if (!bytes || !validFile(bytes, extension)) return { ...entry, status: "unsupported" };

    const path = id + "/" + String(index + 1) + "." + extension;
    const uploaded = await fetch(base + "/storage/v1/object/" + bucket + "/" + path, {
      method: "POST",
      headers: { ...headers, "Content-Type": type, "x-upsert": "true" },
      body: bytes,
      signal: AbortSignal.timeout(6000),
    });
    if (!uploaded.ok) return { ...entry, status: "unavailable" };
    return { ...entry, status: "saved", path };
  } catch {
    return { ...entry, status: "unavailable" };
  }
}

Deno.serve(async (request) => {
  const reply = (status: number, body: unknown) => Response.json(body, { status });
  if (request.method !== "POST") return reply(405, { error: "method" });
  const key = Deno.env.get("TELNYX_PHONE_PUBLIC_KEY");
  if (!key) return reply(503, { error: "verification_not_configured" });
  if (Number(request.headers.get("content-length")) > maxWebhookBytes) return reply(413, { error: "size" });
  const raw = await boundedBytes(new Response(request.body), maxWebhookBytes);
  if (!raw) return reply(413, { error: "size" });
  if (!await signed(request, raw, key)) return reply(401, { error: "signature" });

  let event;
  try {
    event = JSON.parse(new TextDecoder().decode(raw))?.data;
  } catch {
    return reply(400, { error: "invalid_payload" });
  }

  if (event?.event_type !== "message.received") return reply(200, { ignored: true });
  const payload = event.payload;
  if (!Array.isArray(payload?.to) || !payload.to.some((recipient) => recipient?.phone_number === businessNumber)) {
    return reply(200, { ignored: true });
  }
  const sender = payload.from?.phone_number;
  const id = typeof payload.id === "string" && idPattern.test(payload.id) ? payload.id : event.id;
  if (typeof id !== "string" || !idPattern.test(id) || typeof sender !== "string" || !phonePattern.test(sender)) {
    return reply(422, { error: "invalid_message" });
  }
  const kind = Array.isArray(payload.media) && payload.media.length > 0 || payload.type === "MMS" ? "MMS" : "SMS";
  const media: IncomingMedia[] = Array.isArray(payload.media) ? payload.media.slice(0, 10) : [];
  const received = Date.parse(payload.received_at || event.occurred_at);
  const receivedAt = Number.isFinite(received) ? new Date(received).toISOString() : new Date().toISOString();
  const base = Deno.env.get("SUPABASE_URL");
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!base || !service) return reply(503, { error: "storage_not_configured" });

  const headers = { apikey: service, Authorization: "Bearer " + service };
  const table = base + "/rest/v1/oct_phone_messages";
  try {
    // Commit the message before handling its files. Repeated deliveries use the same ID and file paths.
    const insert = await fetch(table + "?on_conflict=id", {
      method: "POST",
      headers: { ...headers, "Content-Type": "application/json", Prefer: "resolution=ignore-duplicates,return=representation" },
      body: JSON.stringify({
        id, sender, kind, received_at: receivedAt, pending_media: media.length > 0,
        body: typeof payload.text === "string" ? [...payload.text].slice(0, 4096).join("") : "",
      }),
      signal: AbortSignal.timeout(4000),
    });
    if (!insert.ok) return reply(503, { error: "storage" });
    if (!media.length) return reply(200, { received: true });
    if (!(await insert.json()).length) {
      const stored = await fetch(table + "?select=pending_media&id=eq." + id, {
        headers, signal: AbortSignal.timeout(4000),
      });
      if (!stored.ok) return reply(503, { error: "storage" });
      const [row] = await stored.json() as Row[];
      if (!row?.pending_media) return reply(200, { received: true });
    }

    const attachments = await Promise.all(media.map((item, index) => storeAttachment(base, headers, id, item, index)));
    const pending = attachments.some((attachment) => attachment.status === "unavailable");
    const update = await fetch(table + "?id=eq." + id + "&pending_media=eq.true", {
      method: "PATCH",
      headers: { ...headers, "Content-Type": "application/json", Prefer: "return=minimal" },
      body: JSON.stringify({ attachments, pending_media: pending }),
      signal: AbortSignal.timeout(4000),
    });
    if (!update.ok || pending) return reply(503, { error: "attachments_pending" });
    return reply(200, { received: true });
  } catch {
    return reply(503, { error: "storage" });
  }
});

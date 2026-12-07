import { studioDocument } from "./studio-document.ts";
import { studioModule } from "./studio-module.ts";
import { studioModule as studioModuleV3 } from "./studio-module-v3.ts";

const adminOrigin = "https://admin.orlandocustomtees.com";
const supabaseUrl = Deno.env.get("SUPABASE_URL");
const apiKey = Deno.env.get("SUPABASE_ANON_KEY");

Deno.serve(async (request: Request) => {
  const origin = request.headers.get("origin");
  const headers = new Headers({
    "cache-control": "no-store",
    "content-type": "application/json; charset=utf-8",
    "vary": "Origin",
    "x-content-type-options": "nosniff",
  });
  if (origin === adminOrigin) {
    headers.set("access-control-allow-origin", adminOrigin);
    headers.set("access-control-allow-headers", "authorization, apikey, x-client-info, content-type");
    headers.set("access-control-allow-methods", "POST, OPTIONS");
  }
  const respond = (status: number, payload: object) =>
    new Response(JSON.stringify(payload), { status, headers });

  if (origin && origin !== adminOrigin) return respond(403, { error: "Forbidden origin" });
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
  if (request.method !== "POST") {
    headers.set("allow", "POST, OPTIONS");
    return respond(405, { error: "Method not allowed" });
  }

  const authorization = request.headers.get("authorization");
  if (!authorization?.match(/^Bearer [^\s]+$/i)) {
    return respond(401, { error: "Sign in required" });
  }

  try {
    if (!supabaseUrl || !apiKey) throw new Error("Missing project configuration");
    const authHeaders = { authorization, apikey: apiKey };
    const userResponse = await fetch(new URL("/auth/v1/user", supabaseUrl), { headers: authHeaders });
    if ([400, 401, 403].includes(userResponse.status)) {
      return respond(401, { error: "Invalid session" });
    }
    if (!userResponse.ok) throw new Error("Unable to verify user");

    const user = await userResponse.json();
    if (typeof user.id !== "string" || !user.id) return respond(401, { error: "Invalid session" });

    const profileUrl = new URL("/rest/v1/profiles", supabaseUrl);
    profileUrl.searchParams.set("select", "role");
    profileUrl.searchParams.set("id", `eq.${user.id}`);
    const profileResponse = await fetch(profileUrl, { headers: authHeaders });
    if (profileResponse.status === 401) return respond(401, { error: "Invalid session" });
    if (profileResponse.status === 403) return respond(403, { error: "Administrator access required" });
    if (!profileResponse.ok) throw new Error("Unable to verify administrator role");

    const profiles = await profileResponse.json();
    if (profiles[0]?.role !== "admin") return respond(403, { error: "Administrator access required" });

    const options = await request.json().catch(() => null);
    if (options?.format === "module") {
      return respond(200, { module: options.revision === 3 ? studioModuleV3 : studioModule });
    }
    return respond(200, { document: studioDocument });
  } catch {
    return respond(503, { error: "Access verification unavailable" });
  }
});

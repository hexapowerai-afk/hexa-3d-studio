// Shared helpers for HEXA 3D Car Studio edge functions.
import { createClient, SupabaseClient } from "npm:@supabase/supabase-js@2.45.4";

export const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-api-key, x-cron-secret",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};

export function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
}
export const fail = (msg: string, status = 400, extra: Record<string, unknown> = {}) => json({ error: msg, ...extra }, status);

export function admin(): SupabaseClient {
  return createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false },
  });
}

/** Resolves the caller from the Authorization header. Returns null for anonymous callers. */
export async function caller(req: Request, db: SupabaseClient) {
  const h = req.headers.get("Authorization") || "";
  const token = h.replace(/^Bearer\s+/i, "");
  if (!token || token === Deno.env.get("SUPABASE_ANON_KEY")) return null;
  const { data, error } = await db.auth.getUser(token);
  if (error || !data?.user) return null;
  const { data: prof } = await db.from("cs_profiles").select("role").eq("id", data.user.id).maybeSingle();
  return { id: data.user.id, email: data.user.email, role: (prof?.role as string) || "customer" };
}

export function clientIp(req: Request) {
  return (req.headers.get("x-forwarded-for") || "").split(",")[0].trim() || "unknown";
}

/** Simple sliding-window limiter backed by cs_rate. */
export async function rateLimit(db: SupabaseClient, bucket: string, max: number, windowSec: number) {
  const since = new Date(Date.now() - windowSec * 1000).toISOString();
  const { count } = await db.from("cs_rate").select("id", { count: "exact", head: true })
    .eq("bucket", bucket).gte("created_at", since);
  if ((count ?? 0) >= max) return false;
  await db.from("cs_rate").insert({ bucket });
  return true;
}

export async function sha256(s: string) {
  const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
}

export async function hmac(secret: string, body: string) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body));
  return [...new Uint8Array(sig)].map((x) => x.toString(16).padStart(2, "0")).join("");
}

export async function getSetting(db: SupabaseClient, key: string) {
  const { data } = await db.from("cs_settings").select("value").eq("key", key).maybeSingle();
  return (data?.value ?? {}) as Record<string, any>;
}

// ---------- ERP webhooks (outbound, logged, retried by the worker) ----------
export async function emitEvent(db: SupabaseClient, event: string, payload: unknown) {
  const erp = await getSetting(db, "erp");
  if (!erp.enabled || !Array.isArray(erp.webhook_urls) || !erp.webhook_urls.length) return;
  if (Array.isArray(erp.events) && erp.events.length && !erp.events.includes(event)) return;
  for (const url of erp.webhook_urls) {
    const { data: log } = await db.from("cs_integration_logs")
      .insert({ direction: "out", event, url, payload, attempt: 0, next_retry_at: new Date().toISOString() })
      .select().single();
    if (log) await deliver(db, log, erp);
  }
}

export async function deliver(db: SupabaseClient, log: any, erp?: Record<string, any>) {
  erp = erp || await getSetting(db, "erp");
  const body = JSON.stringify({ event: log.event, id: log.id, sent_at: new Date().toISOString(), data: log.payload });
  const headers: Record<string, string> = { "Content-Type": "application/json", "X-Hexa-Event": log.event };
  if (erp.webhook_secret) headers["X-Hexa-Signature"] = "sha256=" + await hmac(erp.webhook_secret, body);
  if (erp.api_token) headers["Authorization"] = "Bearer " + erp.api_token;
  const attempt = (log.attempt || 0) + 1;
  try {
    const r = await fetch(log.url, { method: "POST", headers, body, signal: AbortSignal.timeout(10000) });
    const text = (await r.text()).slice(0, 2000);
    const ok = r.ok;
    await db.from("cs_integration_logs").update({
      status_code: r.status, response: text, attempt, done: ok || attempt >= 6,
      error: ok ? null : `HTTP ${r.status}`,
      next_retry_at: ok ? null : new Date(Date.now() + 60000 * 2 ** attempt).toISOString(),
    }).eq("id", log.id);
  } catch (e) {
    await db.from("cs_integration_logs").update({
      attempt, error: String(e).slice(0, 500), done: attempt >= 6,
      next_retry_at: new Date(Date.now() + 60000 * 2 ** attempt).toISOString(),
    }).eq("id", log.id);
  }
}

// ---------- part catalogue (mirrors web/js/parts.js) ----------
export const WINDOWS = ["glass_windshield", "glass_rear", "glass_fl", "glass_fr", "glass_rl", "glass_rr", "glass_roof"];
export const TINT_LEVELS = [5, 15, 20, 30, 35, 50, 70];

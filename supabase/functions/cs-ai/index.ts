// cs-ai — Image-to-3D pipeline: provider adapters (Meshy, Tripo), job queue, polling, retry, import, ERP retry.
// Provider keys live only in edge-function secrets: MESHY_API_KEY, TRIPO_API_KEY. The worker is driven by pg_cron
// calling { action: "tick" } with the X-Cron-Secret header (secret CS_CRON_SECRET).
import { admin, caller, cors, deliver, fail, getSetting, json } from "./common.ts";

type Img = { id: string; url: string; view: string };
type Submit = { taskId: string };
type Poll = { state: "pending" | "running" | "succeeded" | "failed"; progress: number; glb?: string; thumb?: string; error?: string };
interface Provider {
  name: string;
  key(): string | undefined;
  validate(imgs: Img[]): string | null;
  submit(imgs: Img[], cfg: any): Promise<Submit>;
  poll(taskId: string, cfg: any, multi: boolean): Promise<Poll>;
}

async function call(url: string, key: string, init: RequestInit = {}) {
  const r = await fetch(url, {
    ...init,
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", ...(init.headers || {}) },
    signal: AbortSignal.timeout(30000),
  });
  const text = await r.text();
  let data: any = null;
  try { data = JSON.parse(text); } catch { /* keep text */ }
  if (!r.ok) throw new Error(`${r.status} ${(data && (data.message || data.error?.message || data.error)) || text.slice(0, 300)}`);
  return data;
}

// ---- Meshy: https://docs.meshy.ai — image-to-3d (1 image) and multi-image-to-3d (1–4 images)
const meshy: Provider = {
  name: "meshy",
  key: () => Deno.env.get("MESHY_API_KEY"),
  validate: (imgs) => imgs.length < 1 ? "Meshy needs at least one image" : null,
  async submit(imgs, cfg) {
    const base = "https://api.meshy.ai/openapi/v1";
    const opts = { ai_model: cfg?.ai_model || "latest", should_texture: true, enable_pbr: cfg?.enable_pbr !== false, target_formats: ["glb"] };
    const order = ["front34", "front", "left", "right", "rear34", "rear", "other"];
    const sorted = [...imgs].sort((a, b) => order.indexOf(a.view) - order.indexOf(b.view)).slice(0, 4);
    const d = sorted.length === 1
      ? await call(`${base}/image-to-3d`, meshy.key()!, { method: "POST", body: JSON.stringify({ image_url: sorted[0].url, ...opts }) })
      : await call(`${base}/multi-image-to-3d`, meshy.key()!, { method: "POST", body: JSON.stringify({ image_urls: sorted.map((i) => i.url), ...opts }) });
    if (!d?.result) throw new Error("Meshy returned no task id");
    return { taskId: String(d.result) };
  },
  async poll(taskId, _cfg, multi) {
    const d = await call(`https://api.meshy.ai/openapi/v1/${multi ? "multi-image-to-3d" : "image-to-3d"}/${taskId}`, meshy.key()!);
    const s = d.status;
    return {
      state: s === "SUCCEEDED" ? "succeeded" : s === "FAILED" || s === "CANCELED" ? "failed" : s === "IN_PROGRESS" ? "running" : "pending",
      progress: Number(d.progress) || 0,
      glb: d.model_urls?.glb, thumb: d.thumbnail_url,
      error: d.task_error?.message || (s === "CANCELED" ? "Canceled by provider" : undefined),
    };
  },
};

// ---- Tripo v3: POST /generation/multiview-to-model, GET /tasks/{id}. Needs a front view plus at least one of left/back/right.
const TRIPO_VIEW: Record<string, string> = { front: "front", left: "left", right: "right", rear: "back" };
const tripo: Provider = {
  name: "tripo",
  key: () => Deno.env.get("TRIPO_API_KEY"),
  validate(imgs) {
    const views = new Set(imgs.map((i) => TRIPO_VIEW[i.view]).filter(Boolean));
    if (!views.has("front")) return "Tripo needs an image tagged as Front";
    if (views.size < 2) return "Tripo needs Front plus at least one of Left, Right or Rear";
    return null;
  },
  async submit(imgs, cfg) {
    const base = (cfg?.base_url || "https://openapi.tripo3d.ai/v3").replace(/\/$/, "");
    const seen = new Set<string>(), inputs: any[] = [];
    for (const i of imgs) { const v = TRIPO_VIEW[i.view]; if (v && !seen.has(v)) { seen.add(v); inputs.push({ [v]: i.url }); } }
    const body: any = { inputs, texture: true, pbr: true };
    if (cfg?.model) body.model = cfg.model;
    const d = await call(`${base}/generation/multiview-to-model`, tripo.key()!, { method: "POST", body: JSON.stringify(body) });
    const id = d?.data?.task_id || d?.task_id;
    if (!id) throw new Error("Tripo returned no task id");
    return { taskId: String(id) };
  },
  async poll(taskId, cfg) {
    const base = (cfg?.base_url || "https://openapi.tripo3d.ai/v3").replace(/\/$/, "");
    const d = await call(`${base}/tasks/${taskId}`, tripo.key()!);
    const t = d?.data || d;
    const s = t?.status;
    const out = t?.output || {};
    return {
      state: s === "success" ? "succeeded" : ["failed", "cancelled", "banned", "expired"].includes(s) ? "failed" : s === "running" ? "running" : "pending",
      progress: Number(t?.progress) || 0,
      glb: out.model_url || out.pbr_model || out.model,
      thumb: out.rendered_image_url,
      error: t?.error_message || (["banned", "expired", "cancelled"].includes(s) ? `Provider status: ${s}` : undefined),
    };
  },
};
const PROVIDERS: Record<string, Provider> = { meshy, tripo };

async function jobImages(db: any, job: any): Promise<Img[]> {
  const { data } = await db.from("cs_vehicle_images").select("*").in("id", job.image_ids);
  const out: Img[] = [];
  for (const i of data || []) {
    const { data: s } = await db.storage.from(i.bucket).createSignedUrl(i.path, 3 * 3600);
    if (s?.signedUrl) out.push({ id: i.id, url: s.signedUrl, view: i.view });
  }
  return out;
}

const backoff = (attempt: number) => new Date(Date.now() + 60000 * Math.min(30, 2 ** attempt)).toISOString();

async function submitJob(db: any, job: any) {
  const ai = await getSetting(db, "ai");
  const p = PROVIDERS[job.provider];
  if (!p) return db.from("cs_ai_jobs").update({ status: "failed", last_error: "Unknown provider" }).eq("id", job.id);
  if (!p.key()) return db.from("cs_ai_jobs").update({ status: "awaiting_config", last_error: `${p.name.toUpperCase()}_API_KEY is not configured` }).eq("id", job.id);
  const imgs = await jobImages(db, job);
  const bad = p.validate(imgs);
  if (bad) return db.from("cs_ai_jobs").update({ status: "failed", last_error: bad }).eq("id", job.id);
  const attempts = job.attempts + 1;
  try {
    const r = await p.submit(imgs, ai[p.name] || {});
    await db.from("cs_ai_jobs").update({
      status: "submitted", provider_task_id: r.taskId, attempts, last_error: null, progress: 0,
      options: { ...job.options, multi: imgs.length > 1 }, next_poll_at: new Date(Date.now() + 20000).toISOString(),
    }).eq("id", job.id);
  } catch (e) {
    const failed = attempts >= job.max_attempts;
    await db.from("cs_ai_jobs").update({ status: failed ? "failed" : "queued", attempts, last_error: String(e).slice(0, 500), next_poll_at: backoff(attempts) }).eq("id", job.id);
  }
}

async function pollJob(db: any, job: any) {
  const ai = await getSetting(db, "ai");
  const p = PROVIDERS[job.provider];
  if (!p?.key()) return db.from("cs_ai_jobs").update({ status: "awaiting_config" }).eq("id", job.id);
  try {
    const r = await p.poll(job.provider_task_id, ai[p.name] || {}, !!job.options?.multi);
    if (r.state === "failed") {
      const attempts = job.attempts;
      const retry = attempts < job.max_attempts;
      await db.from("cs_ai_jobs").update({
        status: retry ? "queued" : "failed", last_error: r.error || "Provider reported failure",
        provider_task_id: retry ? null : job.provider_task_id, next_poll_at: backoff(attempts),
      }).eq("id", job.id);
      return;
    }
    if (r.state !== "succeeded") {
      await db.from("cs_ai_jobs").update({ status: "processing", progress: r.progress, next_poll_at: new Date(Date.now() + 30000).toISOString() }).eq("id", job.id);
      return;
    }
    if (!r.glb) throw new Error("Provider finished without a GLB url");
    await db.from("cs_ai_jobs").update({ status: "importing", progress: 100, thumbnail_url: r.thumb || null }).eq("id", job.id);
    // Provider URLs expire quickly (Tripo ~5 min) — download now and keep our own copy.
    const res = await fetch(r.glb, { signal: AbortSignal.timeout(120000) });
    if (!res.ok) throw new Error(`Download failed: HTTP ${res.status}`);
    const buf = new Uint8Array(await res.arrayBuffer());
    if (buf.length < 12 || new TextDecoder().decode(buf.slice(0, 4)) !== "glTF") throw new Error("Downloaded file is not a GLB");
    const path = `models/ai/${job.vehicle_id}/${job.id}.glb`;
    const up = await db.storage.from("cs-public").upload(path, buf, { contentType: "model/gltf-binary", upsert: true });
    if (up.error) throw up.error;
    let thumbPath: string | null = null;
    if (r.thumb) {
      try {
        const t = await fetch(r.thumb, { signal: AbortSignal.timeout(30000) });
        if (t.ok) {
          thumbPath = `previews/ai/${job.vehicle_id}/${job.id}.png`;
          await db.storage.from("cs-public").upload(thumbPath, new Uint8Array(await t.arrayBuffer()), { contentType: t.headers.get("content-type") || "image/png", upsert: true });
        }
      } catch { thumbPath = null; }
    }
    await db.from("cs_ai_jobs").update({ status: "imported", result_path: path }).eq("id", job.id);
    const upd: any = { model_path: path, model_format: "glb", processing_status: "review", part_map: {}, model_meta: { from_job: job.id, bytes: buf.length } };
    if (thumbPath) upd.preview_path = thumbPath;
    await db.from("cs_vehicles").update(upd).eq("id", job.vehicle_id);
  } catch (e) {
    const attempts = job.attempts + 1;
    await db.from("cs_ai_jobs").update({
      status: attempts >= job.max_attempts + 2 ? "failed" : "processing", attempts,
      last_error: String(e).slice(0, 500), next_poll_at: backoff(attempts),
    }).eq("id", job.id);
  }
}

async function tick(db: any) {
  const now = new Date().toISOString();
  const { data: queued } = await db.from("cs_ai_jobs").select("*").eq("status", "queued").lte("next_poll_at", now).limit(5);
  for (const j of queued || []) await submitJob(db, j);
  const { data: running } = await db.from("cs_ai_jobs").select("*").in("status", ["submitted", "processing"]).lte("next_poll_at", now).limit(10);
  for (const j of running || []) await pollJob(db, j);
  // jobs parked for missing keys wake up once a key exists
  const { data: parked } = await db.from("cs_ai_jobs").select("*").eq("status", "awaiting_config").limit(10);
  for (const j of parked || []) if (PROVIDERS[j.provider]?.key()) await db.from("cs_ai_jobs").update({ status: "queued", next_poll_at: now }).eq("id", j.id);
  // ERP webhook retries
  const { data: logs } = await db.from("cs_integration_logs").select("*").eq("direction", "out").eq("done", false).lte("next_retry_at", now).limit(10);
  for (const l of logs || []) await deliver(db, l);
  await db.from("cs_rate").delete().lt("created_at", new Date(Date.now() - 2 * 86400000).toISOString());
  return { submitted: queued?.length || 0, polled: running?.length || 0, webhooks: logs?.length || 0 };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const db = admin();
  let body: any = {};
  try { body = await req.json(); } catch { /* empty */ }

  if (body.action === "tick") {
    const secret = Deno.env.get("CS_CRON_SECRET") || (await getSetting(db, "cron")).secret;
    if (!secret || req.headers.get("x-cron-secret") !== secret) return fail("Forbidden", 403);
    return json(await tick(db));
  }

  const who = await caller(req, db);
  if (!who) return fail("Sign in required", 401);
  const isAdmin = who.role === "admin";

  try {
    switch (body.action) {
      case "providers": {
        const ai = await getSetting(db, "ai");
        return json({
          default: ai.provider || "meshy",
          providers: Object.values(PROVIDERS).map((p) => ({ name: p.name, configured: !!p.key() })),
        });
      }
      case "create_vehicle": { // customers submit their own vehicle for conversion; admins may too
        const brand = String(body.brand || "").trim().slice(0, 60), model = String(body.model || "").trim().slice(0, 60);
        if (!brand || !model) return fail("Brand and model are required");
        const size = ["sedan", "suv", "large"].includes(body.size_class) ? body.size_class : "sedan";
        const { data, error } = await db.from("cs_vehicles").insert({
          brand, model, year: Number(body.year) || null, category: String(body.category || "sedan").slice(0, 30), size_class: size,
          processing_status: "no_model", source: isAdmin ? "admin" : "customer", created_by: who.id, active: false,
        }).select().single();
        if (error) throw error;
        return json(data);
      }
      case "register_images": {
        const { data: v } = await db.from("cs_vehicles").select("id, created_by").eq("id", body.vehicle_id).maybeSingle();
        if (!v || (!isAdmin && v.created_by !== who.id)) return fail("Vehicle not found", 404);
        const views = ["front", "rear", "left", "right", "front34", "rear34", "interior", "other"];
        const rows = (Array.isArray(body.images) ? body.images : []).slice(0, 12).map((i: any) => ({
          vehicle_id: v.id, bucket: "cs-uploads", path: String(i.path || ""), view: views.includes(i.view) ? i.view : "other",
          mime: String(i.mime || "").slice(0, 40), size_bytes: Number(i.size) || null, created_by: who.id,
        })).filter((r: any) => r.path && (isAdmin || r.path.startsWith(who.id + "/")) && /\.(jpe?g|png|webp)$/i.test(r.path));
        if (!rows.length) return fail("No valid images");
        const { data, error } = await db.from("cs_vehicle_images").insert(rows).select();
        if (error) throw error;
        return json(data);
      }
      case "create_job": {
        const { data: v } = await db.from("cs_vehicles").select("*").eq("id", body.vehicle_id).maybeSingle();
        if (!v || (!isAdmin && v.created_by !== who.id)) return fail("Vehicle not found", 404);
        const ai = await getSetting(db, "ai");
        const provider = PROVIDERS[body.provider] ? body.provider : (ai.provider || "meshy");
        const { data: imgs } = await db.from("cs_vehicle_images").select("id, view").eq("vehicle_id", v.id)
          .in("id", Array.isArray(body.image_ids) && body.image_ids.length ? body.image_ids : ["00000000-0000-0000-0000-000000000000"]);
        const ids = (imgs || []).filter((i: any) => i.view !== "interior").map((i: any) => i.id);
        if (!ids.length) return fail("Select at least one exterior image");
        const { data: open } = await db.from("cs_ai_jobs").select("id").eq("vehicle_id", v.id).in("status", ["queued", "submitted", "processing", "importing"]);
        if (open?.length) return fail("A conversion is already running for this vehicle", 409);
        const { data: job, error } = await db.from("cs_ai_jobs").insert({ vehicle_id: v.id, provider, image_ids: ids, requested_by: who.id }).select().single();
        if (error) throw error;
        await db.from("cs_vehicles").update({ processing_status: "processing" }).eq("id", v.id);
        await submitJob(db, job);
        const { data: fresh } = await db.from("cs_ai_jobs").select("*").eq("id", job.id).single();
        return json(fresh);
      }
      case "retry": {
        if (!isAdmin) return fail("Admins only", 403);
        const { data: j } = await db.from("cs_ai_jobs").select("*").eq("id", body.job_id).maybeSingle();
        if (!j) return fail("Job not found", 404);
        await db.from("cs_ai_jobs").update({ status: "queued", attempts: 0, last_error: null, provider_task_id: null, next_poll_at: new Date().toISOString() }).eq("id", j.id);
        await db.from("cs_vehicles").update({ processing_status: "processing" }).eq("id", j.vehicle_id);
        const { data: fresh } = await db.from("cs_ai_jobs").select("*").eq("id", j.id).single();
        await submitJob(db, fresh);
        const { data: after } = await db.from("cs_ai_jobs").select("*").eq("id", j.id).single();
        return json(after);
      }
      case "refresh": { // poll one job now (admin or owner)
        const { data: j } = await db.from("cs_ai_jobs").select("*").eq("id", body.job_id).maybeSingle();
        if (!j || (!isAdmin && j.requested_by !== who.id)) return fail("Job not found", 404);
        if (j.status === "queued" || j.status === "awaiting_config") await submitJob(db, j);
        else if (["submitted", "processing"].includes(j.status)) await pollJob(db, j);
        const { data: after } = await db.from("cs_ai_jobs").select("*").eq("id", j.id).single();
        return json(after);
      }
      case "cancel": {
        if (!isAdmin) return fail("Admins only", 403);
        await db.from("cs_ai_jobs").update({ status: "canceled" }).eq("id", body.job_id);
        return json({ ok: true });
      }
      case "erp_test": {
        if (!isAdmin) return fail("Admins only", 403);
        const erp = await getSetting(db, "erp");
        if (!erp.api_url) return json({ ok: false, message: "ERP API URL is not set" });
        try {
          const r = await fetch(erp.api_url, { headers: erp.api_token ? { Authorization: `Bearer ${erp.api_token}` } : {}, signal: AbortSignal.timeout(8000) });
          return json({ ok: r.ok, status: r.status });
        } catch (e) { return json({ ok: false, message: String(e).slice(0, 200) }); }
      }
      default:
        return fail("Unknown action");
    }
  } catch (e) {
    console.error(e);
    return fail(String((e as any)?.message || e).slice(0, 300), 500);
  }
});

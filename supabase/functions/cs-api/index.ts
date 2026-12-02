// cs-api — REST endpoints for HEXERA ERP (or any external system). Auth: header "X-API-Key: hx_live_..."
// Keys are created in Admin → Integration; only their SHA-256 hash is stored.
import { admin, cors, fail, json, sha256 } from "./common.ts";

const UUID = /^[0-9a-f-]{36}$/i;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const db = admin();
  const url = new URL(req.url);
  const path = url.pathname.replace(/^.*\/cs-api/, "").replace(/\/$/, "") || "/";
  const key = req.headers.get("x-api-key") || "";
  if (!key) return fail("Missing X-API-Key", 401);
  const { data: k } = await db.from("cs_api_keys").select("*").eq("key_hash", await sha256(key)).eq("active", true).maybeSingle();
  if (!k) return fail("Invalid API key", 401);
  const canWrite = (k.scopes || []).includes("write");
  await db.from("cs_api_keys").update({ last_used_at: new Date().toISOString() }).eq("id", k.id);
  const log = (event: string, status: number, payload: unknown = null) =>
    db.from("cs_integration_logs").insert({ direction: "in", event, url: req.method + " " + path, payload, status_code: status, done: true });

  try {
    let m: RegExpMatchArray | null;
    if (req.method === "GET" && path === "/branches") {
      const { data } = await db.from("cs_branches").select("*").order("sort");
      return json({ data });
    }
    if (req.method === "GET" && path === "/services") {
      const { data } = await db.from("cs_services").select("*").order("sort");
      return json({ data });
    }
    if (req.method === "GET" && path === "/prices") {
      const { data } = await db.from("cs_prices").select("*").eq("active", true);
      return json({ data });
    }
    if (req.method === "GET" && path === "/vehicles") {
      const { data } = await db.from("cs_vehicles").select("id,brand,model,year,category,size_class,processing_status,active").order("sort");
      return json({ data });
    }
    if (req.method === "GET" && path === "/quotations") {
      let q = db.from("cs_quotations").select("*").order("created_at", { ascending: false }).limit(Math.min(200, Number(url.searchParams.get("limit")) || 50));
      const since = url.searchParams.get("since");
      if (since) q = q.gte("updated_at", since);
      const status = url.searchParams.get("status");
      if (status) q = q.eq("status", status);
      const { data } = await q;
      return json({ data });
    }
    if (req.method === "GET" && (m = path.match(/^\/quotations\/([\w-]+)$/))) {
      if (!UUID.test(m[1])) return fail("Not found", 404);
      const { data } = await db.from("cs_quotations").select("*, design:cs_designs(*), vehicle:cs_vehicles(id,brand,model,year,size_class)").eq("id", m[1]).maybeSingle();
      return data ? json({ data }) : fail("Not found", 404);
    }
    if (req.method === "POST" && (m = path.match(/^\/quotations\/([\w-]+)$/))) {
      if (!canWrite) return fail("Key has no write scope", 403);
      if (!UUID.test(m[1])) return fail("Not found", 404);
      const b = await req.json();
      const upd: Record<string, unknown> = {};
      if (["new", "contacted", "booked", "closed", "cancelled"].includes(b.status)) upd.status = b.status;
      if (typeof b.erp_ref === "string") upd.erp_ref = b.erp_ref.slice(0, 80);
      if (typeof b.notes === "string") upd.notes = b.notes.slice(0, 2000);
      if (!Object.keys(upd).length) return fail("Nothing to update");
      const { data, error } = await db.from("cs_quotations").update(upd).eq("id", m[1]).select().maybeSingle();
      await log("quotation.update", error ? 400 : 200, { id: m[1], ...upd });
      return data ? json({ data }) : fail("Not found", 404);
    }
    if (req.method === "GET" && (m = path.match(/^\/designs\/([\w-]+)$/))) {
      const q = UUID.test(m[1]) ? db.from("cs_designs").select("*").eq("id", m[1]) : db.from("cs_designs").select("*").eq("short_id", m[1]);
      const { data } = await q.maybeSingle();
      return data ? json({ data }) : fail("Not found", 404);
    }
    if (req.method === "POST" && path === "/branches/sync") {
      if (!canWrite) return fail("Key has no write scope", 403);
      const b = await req.json();
      const rows = (Array.isArray(b.branches) ? b.branches : []).slice(0, 200).map((x: any) => ({
        erp_ref: String(x.erp_ref || x.id || ""), name_ar: String(x.name_ar || x.name || ""), name_en: String(x.name_en || x.name || ""),
        city: x.city ?? null, phone: x.phone ?? null, whatsapp: x.whatsapp ?? null, active: x.active !== false,
      })).filter((x: any) => x.erp_ref && x.name_ar);
      let n = 0;
      for (const r of rows) {
        const { data: ex } = await db.from("cs_branches").select("id").eq("erp_ref", r.erp_ref).maybeSingle();
        if (ex) await db.from("cs_branches").update(r).eq("id", ex.id); else await db.from("cs_branches").insert(r);
        n++;
      }
      await log("branches.sync", 200, { count: n });
      return json({ synced: n });
    }
    if (req.method === "POST" && path === "/prices/sync") {
      if (!canWrite) return fail("Key has no write scope", 403);
      const b = await req.json();
      let n = 0;
      for (const x of (Array.isArray(b.prices) ? b.prices : []).slice(0, 2000)) {
        if (!x.service_key || !["sedan", "suv", "large"].includes(x.size_class) || !(Number(x.price) >= 0)) continue;
        let branch: string | null = null;
        if (x.branch_erp_ref) {
          const { data: br } = await db.from("cs_branches").select("id").eq("erp_ref", x.branch_erp_ref).maybeSingle();
          branch = br?.id ?? null;
        }
        let q = db.from("cs_prices").select("id").eq("service_key", x.service_key).eq("size_class", x.size_class);
        q = x.part_key ? q.eq("part_key", x.part_key) : q.is("part_key", null);
        q = branch ? q.eq("branch_id", branch) : q.is("branch_id", null);
        const { data: ex } = await q.maybeSingle();
        const row = { service_key: x.service_key, size_class: x.size_class, part_key: x.part_key || null, branch_id: branch, price: Number(x.price), active: x.active !== false, updated_at: new Date().toISOString() };
        const r = ex ? await db.from("cs_prices").update(row).eq("id", ex.id) : await db.from("cs_prices").insert(row);
        if (!r.error) n++;
      }
      await log("prices.sync", 200, { count: n });
      return json({ synced: n });
    }
    return fail("Not found", 404);
  } catch (e) {
    console.error(e);
    await log("error", 500, { message: String(e).slice(0, 300) });
    return fail("Server error", 500);
  }
});

// cs-studio — public customer actions: save a design, price preview, request a quotation.
// Prices come only from cs_prices / cs_packages. Anything without a price is returned as "unpriced", never estimated.
import { admin, caller, clientIp, cors, emitEvent, fail, json, rateLimit, TINT_LEVELS, WINDOWS } from "./common.ts";

type Cfg = {
  paint?: { hex?: string; finish?: string; changed?: boolean };
  ppf?: { type?: string; full?: boolean; parts?: string[] };
  tint?: { film_id?: string; windows?: Record<string, number> };
  extras?: { ceramic?: boolean };
  package_id?: string | null;
};

function cleanConfig(c: any): Cfg {
  const out: Cfg = {};
  if (c?.paint) out.paint = {
    hex: /^#[0-9a-f]{6}$/i.test(c.paint.hex) ? c.paint.hex : undefined,
    finish: String(c.paint.finish || "").slice(0, 40) || undefined,
    changed: !!c.paint.changed,
  };
  if (c?.ppf) out.ppf = {
    type: String(c.ppf.type || "clear").slice(0, 40),
    full: !!c.ppf.full,
    parts: Array.isArray(c.ppf.parts) ? [...new Set(c.ppf.parts.map(String))].slice(0, 60).map((s) => s.slice(0, 40)) : [],
  };
  if (c?.tint) {
    const w: Record<string, number> = {};
    for (const k of WINDOWS) {
      const v = Number(c.tint.windows?.[k]);
      if (TINT_LEVELS.includes(v)) w[k] = v;
    }
    out.tint = { film_id: c.tint.film_id ? String(c.tint.film_id).slice(0, 40) : undefined, windows: w };
  }
  if (c?.extras) out.extras = { ceramic: !!c.extras.ceramic };
  if (c?.package_id) out.package_id = String(c.package_id).slice(0, 40);
  return out;
}

async function price(db: any, vehicle: any, cfg: Cfg, branchId: string | null, code?: string) {
  const size = vehicle.size_class;
  const { data: rows } = await db.from("cs_prices").select("*").eq("size_class", size).eq("active", true);
  const { data: services } = await db.from("cs_services").select("*").eq("active", true);
  const svc = Object.fromEntries((services || []).map((s: any) => [s.key, s]));
  const pick = (service: string, part: string | null) => {
    const c = (rows || []).filter((r: any) => r.service_key === service);
    const order = [
      (r: any) => r.part_key === part && r.branch_id === branchId,
      (r: any) => r.part_key === part && r.branch_id === null,
      (r: any) => part && r.part_key === null && r.branch_id === branchId,
      (r: any) => part && r.part_key === null && r.branch_id === null,
    ];
    for (const f of order) { const r = c.find(f); if (r) return r; }
    return null;
  };
  const items: any[] = [], unpriced: any[] = [];
  const add = (service: string, part: string | null, detail: Record<string, unknown> = {}) => {
    const s = svc[service];
    const label = { service, part, name_ar: s?.name_ar || service, name_en: s?.name_en || service, ...detail };
    if (!s) { unpriced.push({ ...label, reason: "service_inactive" }); return; }
    const r = pick(service, part);
    if (r) items.push({ ...label, price: Number(r.price), currency: r.currency });
    else unpriced.push({ ...label, reason: "no_price" });
  };

  let covered = new Set<string>();
  if (cfg.package_id) {
    const { data: pk } = await db.from("cs_packages").select("*").eq("id", cfg.package_id).eq("active", true).maybeSingle();
    if (pk && pk.size_class === size && (!pk.branch_id || pk.branch_id === branchId)) {
      items.push({ service: "package", package_id: pk.id, name_ar: pk.name_ar, name_en: pk.name_en, price: Number(pk.price), currency: "SAR" });
      for (const it of pk.items || []) covered.add(`${it.service_key}:${it.part_key || ""}`);
    }
  }
  const has = (s: string, p: string | null) => covered.has(`${s}:${p || ""}`) || covered.has(`${s}:`);

  if (cfg.paint?.changed && !has("color_full", null)) add("color_full", null, { finish: cfg.paint.finish, hex: cfg.paint.hex });
  if (cfg.ppf?.full) { if (!has("ppf_full", null)) add("ppf_full", null, { ppf: cfg.ppf.type }); }
  else for (const p of cfg.ppf?.parts || []) if (!has("ppf_part", p)) add("ppf_part", p, { ppf: cfg.ppf?.type });
  const win = cfg.tint?.windows || {};
  for (const [w, pct] of Object.entries(win)) if (!has("tint_window", w)) add("tint_window", w, { tint: pct });
  if (cfg.extras?.ceramic && !has("ceramic", null)) add("ceramic", null);

  const subtotal = items.reduce((a, b) => a + b.price, 0);
  let discount = 0, discountCode: string | null = null;
  if (code) {
    const now = new Date().toISOString();
    const { data: d } = await db.from("cs_discounts").select("*").eq("code", code.trim().toUpperCase()).eq("active", true).maybeSingle();
    if (d && (!d.valid_from || d.valid_from <= now) && (!d.valid_to || d.valid_to >= now) && (!d.max_uses || d.used < d.max_uses)) {
      discount = d.kind === "percent" ? Math.round(subtotal * Number(d.value)) / 100 : Math.min(subtotal, Number(d.value));
      discountCode = d.code;
    }
  }
  return { items, unpriced, subtotal, discount, total: Math.max(0, subtotal - discount), currency: "SAR", discount_code: discountCode };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return fail("POST only", 405);
  const db = admin();
  let body: any;
  try { body = await req.json(); } catch { return fail("Invalid JSON"); }
  const who = await caller(req, db);
  const ip = clientIp(req);

  const loadVehicle = async (id: string) => {
    if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
    const { data } = await db.from("cs_vehicles").select("*").eq("id", id).maybeSingle();
    if (!data) return null;
    const visible = (data.active && data.processing_status === "approved") || who?.role === "admin" || who?.role === "staff" || data.created_by === who?.id;
    return visible ? data : null;
  };

  try {
    switch (body.action) {
      case "save_design": {
        if (!(await rateLimit(db, "design:" + ip, 30, 3600))) return fail("Too many requests", 429);
        const v = await loadVehicle(String(body.vehicle_id || ""));
        if (!v) return fail("Vehicle not found", 404);
        const config = cleanConfig(body.config);
        const { data, error } = await db.from("cs_designs").insert({
          vehicle_id: v.id, user_id: who?.id ?? null, name: String(body.name || "").slice(0, 80) || null, config,
        }).select("id, short_id, created_at").single();
        if (error) throw error;
        await emitEvent(db, "design.created", { design_id: data.id, short_id: data.short_id, vehicle: { id: v.id, brand: v.brand, model: v.model }, config });
        return json(data);
      }
      case "price_preview": {
        if (!(await rateLimit(db, "preview:" + ip, 240, 3600))) return fail("Too many requests", 429);
        const v = await loadVehicle(String(body.vehicle_id || ""));
        if (!v) return fail("Vehicle not found", 404);
        return json(await price(db, v, cleanConfig(body.config), body.branch_id || null, body.discount_code));
      }
      case "quote": {
        if (!(await rateLimit(db, "quote:" + ip, 8, 3600))) return fail("Too many requests", 429);
        const c = body.customer || {};
        const name = String(c.name || "").trim().slice(0, 80), phone = String(c.phone || "").replace(/[^\d+]/g, "").slice(0, 20);
        const email = String(c.email || "").trim().slice(0, 120) || null;
        if (name.length < 2 || phone.length < 8) return fail("Name and phone are required");
        let design: any = null;
        if (body.design_id) {
          const id = String(body.design_id).replace(/[^\w-]/g, "");
          const { data } = await db.from("cs_designs").select("*").or(`id.eq.${/^[0-9a-f-]{36}$/i.test(id) ? id : "00000000-0000-0000-0000-000000000000"},short_id.eq.${id}`).maybeSingle();
          design = data;
        }
        const v = await loadVehicle(design?.vehicle_id || String(body.vehicle_id || ""));
        if (!v) return fail("Vehicle not found", 404);
        const cfg = cleanConfig(design?.config || body.config);
        if (!design) {
          const { data } = await db.from("cs_designs").insert({ vehicle_id: v.id, user_id: who?.id ?? null, config: cfg }).select().single();
          design = data;
        }
        let branchId: string | null = body.branch_id || null;
        if (branchId) {
          const { data: b } = await db.from("cs_branches").select("id").eq("id", branchId).eq("active", true).maybeSingle();
          if (!b) branchId = null;
        }
        const p = await price(db, v, cfg, branchId, body.discount_code);
        const { data: q, error } = await db.from("cs_quotations").insert({
          design_id: design.id, vehicle_id: v.id, user_id: who?.id ?? null,
          customer_name: name, phone, email, branch_id: branchId,
          items: p.items, unpriced: p.unpriced, subtotal: p.subtotal, discount: p.discount, total: p.total,
          currency: p.currency, discount_code: p.discount_code, notes: String(body.notes || "").slice(0, 1000) || null,
        }).select().single();
        if (error) throw error;
        if (p.discount_code) {
          const { data: d } = await db.from("cs_discounts").select("used").eq("code", p.discount_code).single();
          await db.from("cs_discounts").update({ used: (d?.used || 0) + 1 }).eq("code", p.discount_code);
        }
        await emitEvent(db, "quotation.created", {
          quotation: q, design: { id: design.id, short_id: design.short_id, config: cfg },
          vehicle: { id: v.id, brand: v.brand, model: v.model, year: v.year, size_class: v.size_class },
        });
        return json({ quotation: q, design_short_id: design.short_id });
      }
      default:
        return fail("Unknown action");
    }
  } catch (e) {
    console.error(e);
    return fail("Server error", 500);
  }
});

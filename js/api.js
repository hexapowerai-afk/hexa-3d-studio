import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/+esm';
import { SUPABASE_URL, SUPABASE_KEY, PUBLIC_BUCKET } from './config.js?v=202612022059';

export const sb = createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: true, autoRefreshToken: true } });

export const state = { user: null, role: 'anon', settings: {}, branches: [] };

export async function loadSession() {
  const { data } = await sb.auth.getSession();
  state.user = data.session?.user || null;
  state.role = 'anon';
  if (state.user) {
    const { data: p } = await sb.rpc('cs_me');
    state.role = p?.role || 'customer';
  }
  return state;
}
export const isAdmin = () => state.role === 'admin';
export const isStaff = () => state.role === 'admin' || state.role === 'staff';

export async function fn(name, body) {
  const { data, error } = await sb.functions.invoke(name, { body });
  if (error) {
    let msg = error.message;
    try { const j = await error.context?.json(); if (j?.error) msg = j.error; } catch { /* keep message */ }
    throw new Error(msg);
  }
  return data;
}

export const publicUrl = (path) => path ? (/^https?:|^assets\//.test(path) ? path : sb.storage.from(PUBLIC_BUCKET).getPublicUrl(path).data.publicUrl) : '';

export async function q(promise) {
  const { data, error } = await promise;
  if (error) throw new Error(error.message);
  return data;
}

export async function loadPublic() {
  const [st, br] = await Promise.all([
    sb.from('cs_settings').select('key,value').eq('is_public', true),
    sb.from('cs_branches').select('*').eq('active', true).order('sort'),
  ]);
  state.settings = Object.fromEntries((st.data || []).map((r) => [r.key, r.value]));
  state.branches = br.data || [];
}

export const whatsappNumber = () => String(state.settings.public?.whatsapp || '').replace(/[^\d]/g, '');
export function waLink(text, number = whatsappNumber()) {
  return number ? `https://wa.me/${number}?text=${encodeURIComponent(text)}` : '';
}

/** Fills part_map from a JSON file shipped with the model (model_meta.part_map_url) when the DB map is empty. */
export async function withPartMap(v) {
  if (v && (!v.part_map || !Object.keys(v.part_map).length) && v.model_meta?.part_map_url) {
    try { const r = await fetch(publicUrl(v.model_meta.part_map_url)); if (r.ok) v.part_map = await r.json(); } catch { /* keep empty */ }
  }
  return v;
}

import { t, nm, esc, getLang, setLang, money } from './i18n.js?v=202612022155';
import { sb, state, loadSession, loadPublic, isAdmin, isStaff, publicUrl, waLink, whatsappNumber, withPartMap } from './api.js?v=202612022155';

const app = document.getElementById('app');
let cleanup = null;
export const ui = {
  toast(msg, err = false) {
    const el = document.getElementById('toast'); el.textContent = msg; el.className = 'on' + (err ? ' err' : '');
    clearTimeout(ui._t); ui._t = setTimeout(() => (el.className = ''), 3200);
  },
  async guard(fnc, okMsg) {
    try { const r = await fnc(); if (okMsg) ui.toast(okMsg); return r; } catch (e) { console.error(e); ui.toast(e.message || t('error'), true); return null; }
  },
};

const ROUTES = [
  [/^\/?$/, home], [/^\/studio(?:\/([\w-]+))?$/, (id) => import('./studio.js?v=202612022155').then((m) => m.studio(app, id))],
  [/^\/d\/([\w-]+)$/, (sid) => import('./studio.js?v=202612022155').then((m) => m.studio(app, null, sid))],
  [/^\/services$/, services], [/^\/offers$/, offers], [/^\/designs$/, designs], [/^\/branches$/, branches], [/^\/contact$/, contact],
  [/^\/ai$/, () => import('./ai.js?v=202612022155').then((m) => m.aiPage(app))],
  [/^\/admin(?:\/(\w+))?(?:\/([\w-]+))?$/, (sec, id) => import('./admin.js?v=202612022155').then((m) => m.adminPage(app, sec || 'vehicles', id))],
];

function nav() {
  const path = location.hash.slice(1) || '/';
  const links = [['/', 'home'], ['/studio', 'studio'], ['/services', 'services'], ['/offers', 'offers'], ['/designs', 'designs'], ['/branches', 'branches'], ['/contact', 'contact'], ['/ai', 'ai']];
  if (isStaff()) links.push(['/admin', 'admin']);
  document.getElementById('nav').innerHTML = links.map(([h, k]) => {
    const on = h === '/' ? path === '/' : path.startsWith(h);
    return `<a href="#${h}" class="${on ? 'on' : ''}">${t(k)}</a>`;
  }).join('');
  document.getElementById('langBtn').textContent = t('lang');
  document.getElementById('authBtn').textContent = state.user ? t('logout') : t('login');
}

async function route() {
  document.getElementById('nav').classList.remove('open');
  if (cleanup) { try { cleanup(); } catch { /* ignore */ } cleanup = null; }
  nav();
  const path = location.hash.slice(1) || '/';
  for (const [re, fn] of ROUTES) {
    const m = path.match(re);
    if (m) {
      app.innerHTML = `<div class="boot">HEXA</div>`;
      try { cleanup = (await fn(...m.slice(1))) || null; } catch (e) { console.error(e); app.innerHTML = `<div class="wrap"><h2>${t('error')}</h2><p class="muted">${esc(e.message)}</p></div>`; }
      window.scrollTo(0, 0);
      return;
    }
  }
  app.innerHTML = `<div class="wrap"><h2>404</h2></div>`;
}

// ---------- pages ----------
async function vehicles() {
  const { data } = await sb.from('cs_vehicles').select('*').eq('active', true).eq('processing_status', 'approved').order('sort');
  return data || [];
}
export function vehicleCards(list) {
  if (!list.length) return `<p class="muted">${t('no_vehicles')}</p>`;
  return `<div class="vgrid">${list.map((v) => `
    <a class="vcard" href="#/studio/${v.id}">
      <div class="ph">${v.preview_path ? `<img src="${esc(publicUrl(v.preview_path))}" alt="" loading="lazy">` : esc(v.brand.slice(0, 1))}</div>
      <div class="tx"><b>${esc(v.brand)} ${esc(v.model)}</b><div class="muted small">${esc(v.year || '')} · ${t(v.size_class)}</div></div>
    </a>`).join('')}</div>`;
}

async function home() {
  const list = await vehicles();
  app.innerHTML = `
    <section class="hero"><div class="stage3d" id="hero3d"></div>
      <div class="copy"><div class="kicker">HEXA POWER · 3D STUDIO</div><h1>${t('hero_t')}</h1><p>${t('hero_s')}</p>
      <div class="row"><a class="btn" href="#/studio${list[0] ? '/' + list[0].id : ''}">${t('start')}</a><a class="ghost" href="#/services">${t('services')}</a></div></div>
    </section>
    <div class="wrap"><h2>${t('pick_vehicle')}</h2>${vehicleCards(list)}</div>${footer()}`;
  const v = await withPartMap(list.find((x) => x.model_path && x.brand !== 'HEXA') || list[0]);
  if (!v?.model_path) return;
  const { Viewer } = await import('./viewer.js?v=202612022155');
  const el = document.getElementById('hero3d'); if (!el) return;
  let viewer;
  try { viewer = new Viewer(el); } catch (e) { console.warn(e); return; }
  viewer.controls.enableZoom = false;
  viewer.load(publicUrl(v.model_path), { partMap: v.part_map, materialMap: v.material_map, meta: v.model_meta })
    .then(() => { viewer.setPaint({ hex: '#b3121f' }); viewer.cinematic(true); })
    .catch((e) => console.warn(e));
  return () => viewer.dispose();
}

async function services() {
  const { data } = await sb.from('cs_services').select('*').eq('active', true).order('sort');
  const cats = { ppf: 'PPF', tint: t('tint'), ceramic: t('ceramic'), color_change: t('paint'), wrap: 'Wrap', other: '' };
  app.innerHTML = `<div class="wrap"><h1>${t('services_t')}</h1><div class="svc">${(data || []).map((s) =>
    `<div class="card"><h3>${esc(nm(s))}</h3><p class="muted small">${esc(cats[s.category] || '')}</p><a class="ghost sm" href="#/studio">${t('start')}</a></div>`).join('')}</div></div>${footer()}`;
}
async function offers() {
  const { data } = await sb.from('cs_packages').select('*').eq('active', true);
  app.innerHTML = `<div class="wrap"><h1>${t('offers')}</h1>${(data || []).length ? `<div class="svc">${data.map((p) =>
    `<div class="card"><h3>${esc(nm(p))}</h3><p class="muted">${t(p.size_class)}</p><p style="font-size:24px;font-weight:700">${money(p.price)}</p><a class="btn sm" href="#/studio">${t('start')}</a></div>`).join('')}</div>` : `<p class="muted">${t('offers_empty')}</p>`}</div>${footer()}`;
}
async function branches() {
  const list = state.branches;
  app.innerHTML = `<div class="wrap"><h1>${t('branches')}</h1>${list.length ? `<div class="svc">${list.map((b) => `
    <div class="card"><h3>${esc(nm(b))}</h3><p class="muted">${esc(b.city || '')}</p>
    ${b.phone ? `<p><a href="tel:${esc(b.phone)}">${esc(b.phone)}</a></p>` : ''}
    <div class="row">${b.whatsapp ? `<a class="ghost sm" href="${esc(waLink('', String(b.whatsapp).replace(/\D/g, '')))}">${t('whatsapp')}</a>` : ''}
    ${b.map_url ? `<a class="ghost sm" href="${esc(b.map_url)}">Map</a>` : ''}</div></div>`).join('')}</div>` : `<p class="muted">—</p>`}</div>${footer()}`;
}
async function contact() {
  const w = whatsappNumber();
  app.innerHTML = `<div class="wrap"><h1>${t('contact_t')}</h1>
    <div class="card" style="max-width:560px"><p>${w ? `<a class="btn" href="${esc(waLink(getLang() === 'ar' ? 'مرحباً هيكسا باور' : 'Hello HEXA POWER'))}">${t('whatsapp')}</a> <span class="muted">+${esc(w)}</span>` : `<span class="muted">WhatsApp: —</span>`}</p>
    <p><a href="#/branches">${t('branches')}</a></p></div></div>${footer()}`;
}
async function designs() {
  let local = [];
  try { local = JSON.parse(localStorage.getItem('hx_designs') || '[]'); } catch { /* ignore */ }
  let rows = [];
  if (state.user) rows = (await sb.from('cs_designs').select('short_id,name,created_at,vehicle:cs_vehicles(brand,model)').eq('user_id', state.user.id).order('created_at', { ascending: false })).data || [];
  const ids = new Set(rows.map((r) => r.short_id));
  const extra = local.filter((d) => !ids.has(d.short_id));
  const all = [...rows.map((r) => ({ short_id: r.short_id, label: `${r.vehicle?.brand || ''} ${r.vehicle?.model || ''}`, at: r.created_at })), ...extra];
  app.innerHTML = `<div class="wrap"><h1>${t('designs')}</h1>${all.length ? `<div class="card scroll"><table><tbody>${all.map((d) => `
    <tr><td><b>${esc(d.label || '')}</b><div class="muted small">#${esc(d.short_id)}</div></td><td class="muted small">${esc(new Date(d.at).toLocaleString())}</td>
    <td class="num"><a class="ghost sm" href="#/d/${esc(d.short_id)}">${t('open')}</a></td></tr>`).join('')}</tbody></table></div>` : `<p class="muted">${t('my_designs_empty')}</p>`}</div>${footer()}`;
}
const footer = () => `<footer class="foot"><span>© HEXA POWER · HEXA 3D CAR STUDIO</span><span>${t('tint_note')}</span></footer>`;

// ---------- auth ----------
function authDialog() {
  const d = document.getElementById('dlg');
  d.innerHTML = `<form method="dialog" id="af" class="sec" style="border:0;padding:0">
    <h2>${t('login')}</h2>
    <label>${t('email_l')}<input type="email" name="email" required autocomplete="email"></label>
    <label>${t('password')}<input type="password" name="password" required minlength="8" autocomplete="current-password"></label>
    <p class="muted small" id="amsg"></p>
    <div class="row"><button class="btn" value="in">${t('signin')}</button><button class="ghost" value="up">${t('signup')}</button><button class="ghost" value="x" formnovalidate>${t('cancel')}</button></div></form>`;
  d.showModal();
  d.querySelector('#af').addEventListener('submit', async (e) => {
    const act = e.submitter?.value; if (act === 'x') return;
    e.preventDefault();
    const f = new FormData(e.target), email = f.get('email'), password = f.get('password');
    const msg = d.querySelector('#amsg');
    const { error, data } = act === 'up' ? await sb.auth.signUp({ email, password }) : await sb.auth.signInWithPassword({ email, password });
    if (error) { msg.textContent = error.message; return; }
    if (act === 'up' && !data.session) { msg.textContent = getLang() === 'ar' ? 'تحقق من بريدك لتأكيد الحساب.' : 'Check your email to confirm the account.'; return; }
    d.close(); await loadSession(); route();
  });
}

document.getElementById('langBtn').onclick = () => { setLang(getLang() === 'ar' ? 'en' : 'ar'); route(); };
document.getElementById('authBtn').onclick = async () => { if (state.user) { await sb.auth.signOut(); await loadSession(); route(); } else authDialog(); };
document.getElementById('menuBtn').onclick = () => document.getElementById('nav').classList.toggle('open');
window.addEventListener('hashchange', route);
sb.auth.onAuthStateChange((ev) => { if (ev === 'SIGNED_OUT') { state.user = null; state.role = 'anon'; nav(); } });
export const requireLogin = () => { if (!state.user) { ui.toast(t('need_login'), true); authDialog(); return false; } return true; };

(async () => {
  await Promise.all([loadSession(), loadPublic()]).catch((e) => console.warn(e));
  route();
})();
export { isAdmin };

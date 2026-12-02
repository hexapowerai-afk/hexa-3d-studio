import { t, nm, esc, getLang, money } from './i18n.js?v=202612022059';
import { sb, state, fn, publicUrl, waLink, withPartMap } from './api.js?v=202612022059';
import { ui, vehicleCards } from './app.js?v=202612022059';
import { PART, WINDOWS, TINT_LEVELS } from './parts.js?v=202612022059';
import { DEMO_MODEL } from './config.js?v=202612022059';

export async function studio(app, vehicleId, shortId) {
  let design = null;
  if (shortId) {
    design = (await sb.from('cs_designs').select('*').eq('short_id', shortId).maybeSingle()).data;
    if (!design) { app.innerHTML = `<div class="wrap"><h2>404</h2></div>`; return; }
    vehicleId = design.vehicle_id;
  }
  if (!vehicleId) {
    const { data } = await sb.from('cs_vehicles').select('*').eq('active', true).eq('processing_status', 'approved').order('sort');
    if (data?.length === 1) { location.hash = '#/studio/' + data[0].id; return; }
    app.innerHTML = `<div class="wrap"><h1>${t('pick_vehicle')}</h1>${vehicleCards(data || [])}</div>`;
    return;
  }
  const v = await withPartMap((await sb.from('cs_vehicles').select('*').eq('id', vehicleId).maybeSingle()).data);
  if (!v) { app.innerHTML = `<div class="wrap"><h2>404</h2><p class="muted">${t('model_missing')}</p></div>`; return; }
  const [finishes, colors, ppfTypes, films, packages] = await Promise.all([
    sb.from('cs_finishes').select('*').eq('active', true).order('sort'), sb.from('cs_colors').select('*').eq('active', true).order('sort'),
    sb.from('cs_ppf_types').select('*').eq('active', true).order('sort'), sb.from('cs_tint_films').select('*').eq('active', true).order('sort'),
    sb.from('cs_packages').select('*').eq('active', true).eq('size_class', v.size_class),
  ]).then((r) => r.map((x) => x.data || []));
  const F = Object.fromEntries(finishes.map((f) => [f.key, f]));

  // ---------- design state ----------
  const c0 = design?.config || {};
  const cfg = {
    paint: { hex: c0.paint?.hex || '#b3121f', finish: c0.paint?.finish || 'gloss', changed: !!c0.paint?.changed, adj: {} },
    ppf: { type: c0.ppf?.type || ppfTypes[0]?.key || 'clear', full: !!c0.ppf?.full, parts: new Set(c0.ppf?.parts || []), color: '#b3121f' },
    tint: { film_id: c0.tint?.film_id || films[0]?.id || null, windows: { ...(c0.tint?.windows || {}) } },
    extras: { ceramic: !!c0.extras?.ceramic }, package_id: c0.package_id || null,
  };
  const out = () => ({
    paint: { hex: cfg.paint.hex, finish: cfg.paint.finish, changed: cfg.paint.changed },
    ppf: { type: cfg.ppf.type, full: cfg.ppf.full, parts: [...cfg.ppf.parts] },
    tint: { film_id: cfg.tint.film_id, windows: cfg.tint.windows }, extras: cfg.extras, package_id: cfg.package_id,
  });
  let tab = 'paint', branch = '', code = '';

  app.innerHTML = `
  <div class="studio">
    <aside class="panel" id="left"></aside>
    <section class="stage" id="stage">
      <div class="stage3d" id="s3d"></div>
      <div class="badge">${esc(v.brand)} ${esc(v.model)} ${esc(v.year || '')}</div>
      <div class="load" id="ld"><div>${t('loading')}<div class="bar"><i id="pb"></i></div></div></div>
      <div class="camrow" id="cams"></div>
    </section>
    <aside class="panel right" id="right"></aside>
  </div>`;
  const left = app.querySelector('#left'), right = app.querySelector('#right'), ld = app.querySelector('#ld');
  if (!v.model_path) { ld.innerHTML = `<p>${t('model_missing')}</p>`; }

  const { createViewer } = await import('./viewer.js?v=202612022059');
  const viewer = createViewer(app.querySelector('#s3d'), {
    onPick: (hit) => {
      if (tab !== 'ppf' || cfg.ppf.full || !hit?.part || PART[hit.part]?.group !== 'body') return;
      togglePart(hit.part);
      ui.toast(nm(PART[hit.part]) + (cfg.ppf.parts.has(hit.part) ? ' ✓' : ' ✕'));
    },
  });
  const applyPaint = () => {
    const f = F[cfg.paint.finish] || {}; const p = { ...(f.params || {}), ...cfg.paint.adj };
    viewer.setPaint({ hex: cfg.paint.hex, metalness: p.metalness ?? 0.5, roughness: p.roughness ?? 0.3, clearcoat: p.clearcoat ?? 1,
      clearcoatRoughness: p.clearcoatRoughness ?? 0.03, iridescence: p.iridescence || 0, iridescenceIOR: p.iridescenceIOR, texture: p.texture || null, envMapIntensity: p.envMapIntensity ?? 1 });
  };
  const applyPPF = (before = false) => {
    const pt = ppfTypes.find((x) => x.key === cfg.ppf.type);
    viewer.setPPF({ enabled: cfg.ppf.full || cfg.ppf.parts.size > 0 || tab === 'ppf', full: cfg.ppf.full, parts: cfg.ppf.parts, type: pt?.kind === 'colored' ? 'colored' : cfg.ppf.type, params: pt?.params || {}, color: cfg.ppf.color, before });
    viewer.select(tab === 'ppf' && !cfg.ppf.full ? [...cfg.ppf.parts] : []);
  };
  const applyTint = () => { const f = films.find((x) => x.id === cfg.tint.film_id); viewer.setTint({ windows: cfg.tint.windows, hex: f?.hex || '#0b0d10', reflectivity: Number(f?.reflectivity ?? 0.2) }); };
  function togglePart(k) { cfg.ppf.parts.has(k) ? cfg.ppf.parts.delete(k) : cfg.ppf.parts.add(k); applyPPF(); renderLeft(); schedulePrice(); }

  if (v.model_path) {
    try {
      await viewer.load(publicUrl(v.model_path === 'demo' ? DEMO_MODEL : v.model_path), {
        partMap: v.part_map, materialMap: v.material_map, meta: v.model_meta,
        onProgress: (k) => { const b = app.querySelector('#pb'); if (b) b.style.width = Math.round(k * 100) + '%'; },
      });
      ld.remove(); applyPaint(); applyPPF(); applyTint();
    } catch (e) { console.error(e); ld.innerHTML = `<p>${t('error')}: ${esc(e.message)}</p>`; }
  }

  // ---------- cameras ----------
  const cams = ['hero', 'front', 'rear', 'left', 'right', 'top', ...(viewer.hasInterior() ? ['interior'] : [])];
  const camEl = app.querySelector('#cams');
  camEl.innerHTML = cams.map((c) => `<button class="ghost sm" data-c="${c}">${c === 'hero' ? '3/4' : t(c)}</button>`).join('') +
    `<button class="ghost sm" data-x="rot">${t('autorotate')}</button><button class="ghost sm" data-x="cine">${t('cinematic')}</button><button class="ghost sm" data-x="fs">⛶</button>`;
  camEl.onclick = (e) => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.c) { viewer.view(b.dataset.c); camEl.querySelectorAll('[data-x=cine]').forEach((x) => x.classList.remove('on')); return; }
    if (b.dataset.x === 'rot') { const on = !viewer.controls.autoRotate; viewer.setAutoRotate(on); b.classList.toggle('on', on); }
    if (b.dataset.x === 'cine') { const on = !viewer.cine; viewer.cinematic(on); b.classList.toggle('on', on); }
    if (b.dataset.x === 'fs') viewer.fullscreen();
  };

  // ---------- left panel ----------
  const hasParts = viewer.hasParts(), wins = viewer.windowsPresent();
  function renderLeft() {
    const tabs = ['paint', 'ppf', 'tint', 'extras'];
    let h = `<div class="tabs">${tabs.map((k) => `<button data-tab="${k}" class="${tab === k ? 'on' : ''}">${t(k)}</button>`).join('')}</div>`;
    if (tab === 'paint') {
      const f = F[cfg.paint.finish]; const p = { ...(f?.params || {}), ...cfg.paint.adj };
      h += `<div class="sec"><h3>${t('finish')}</h3><div class="chips">${finishes.map((x) => `<button data-fin="${x.key}" class="${x.key === cfg.paint.finish ? 'on' : ''}">${esc(nm(x))}</button>`).join('')}</div></div>
      <div class="sec"><div class="sw">${colors.map((c) => `<button data-col="${c.hex}" data-fk="${c.finish_key || ''}" title="${esc(nm(c))}" aria-label="${esc(nm(c))}" class="${c.hex.toLowerCase() === cfg.paint.hex.toLowerCase() ? 'on' : ''}" style="background:${c.hex}"></button>`).join('')}</div>
      <div class="grid2"><label>${t('custom_color')}<input type="color" id="cc" value="${cfg.paint.hex}"></label><label>HEX / RGB<input id="hx" value="${cfg.paint.hex}" placeholder="#b3121f / 179,18,31"></label></div></div>
      <div class="sec">${[['metalness', 'metal', 0, 1], ['roughness', 'rough', 0, 1], ['clearcoat', 'clear', 0, 1], ['envMapIntensity', 'reflect', 0, 3]].map(([k, l, a, b]) =>
        `<label>${t(l)} <input type="range" min="${a}" max="${b}" step="0.01" data-adj="${k}" value="${p[k] ?? (k === 'envMapIntensity' ? 1 : 0)}"></label>`).join('')}
      <label class="row" style="color:var(--ink)"><input type="checkbox" id="chg" ${cfg.paint.changed ? 'checked' : ''}> ${getLang() === 'ar' ? 'أضف تغيير اللون لعرض السعر' : 'Add color change to the quote'}</label>
      <button class="ghost sm" id="cmp">${t('compare')}</button></div>`;
    }
    if (tab === 'ppf') {
      h += `<div class="sec"><div class="chips">${ppfTypes.map((x) => `<button data-ppf="${x.key}" class="${x.key === cfg.ppf.type ? 'on' : ''}">${esc(nm(x))}</button>`).join('')}</div>
      ${ppfTypes.find((x) => x.key === cfg.ppf.type)?.kind === 'colored' ? `<label>${t('custom_color')}<input type="color" id="pc" value="${cfg.ppf.color}"></label>` : ''}
      <div class="chips"><button data-full="1" class="${cfg.ppf.full ? 'on' : ''}">${t('full_ppf')}</button><button data-full="0" class="${!cfg.ppf.full ? 'on' : ''}">${t('partial_ppf')}</button></div>
      <button class="ghost sm" id="cmp">${t('compare')}</button></div>`;
      if (!cfg.ppf.full) h += hasParts ? `<div class="sec"><p class="muted small">${t('tap_parts')}</p><div class="plist">${viewer.bodyParts().map((k) =>
        `<label class="${cfg.ppf.parts.has(k) ? 'on' : ''}"><input type="checkbox" data-part="${k}" ${cfg.ppf.parts.has(k) ? 'checked' : ''}>${esc(nm(PART[k]))}<span class="muted small" style="margin-inline-start:auto">${cfg.ppf.parts.has(k) ? '✓ PPF' : ''}</span></label>`).join('')}</div></div>`
        : `<div class="sec"><p class="muted">${t('no_parts')}</p></div>`;
    }
    if (tab === 'tint') {
      h += `<div class="sec"><label>${t('film')}<select id="film">${films.map((f) => `<option value="${f.id}" ${f.id === cfg.tint.film_id ? 'selected' : ''}>${esc(nm(f))}</option>`).join('')}</select></label>
      <label>${t('all_windows')}<select id="allw"><option value="">—</option><option value="none">${t('none')}</option>${TINT_LEVELS.map((p) => `<option value="${p}">${p}%</option>`).join('')}</select></label></div>`;
      h += wins.length ? `<div class="sec">${WINDOWS.filter((w) => wins.includes(w)).map((w) => `<div class="wl"><span>${esc(nm(PART[w]))}</span><select data-win="${w}"><option value="">${t('none')}</option>${TINT_LEVELS.map((p) => `<option value="${p}" ${cfg.tint.windows[w] === p ? 'selected' : ''}>${p}%</option>`).join('')}</select></div>`).join('')}
      <p class="muted small">${t('tint_note')}</p><button class="ghost sm" data-c="interior2">${t('interior')} / ${t('front')}</button></div>`
        : `<div class="sec"><p class="muted">${t('no_parts')}</p></div>`;
    }
    if (tab === 'extras') {
      h += `<div class="sec"><label class="row" style="color:var(--ink)"><input type="checkbox" id="cer" ${cfg.extras.ceramic ? 'checked' : ''}> ${t('ceramic')}</label></div>`;
      if (packages.length) h += `<div class="sec"><h3>${t('offers')}</h3><div class="plist">${packages.map((p) => `<label class="${cfg.package_id === p.id ? 'on' : ''}"><input type="radio" name="pk" value="${p.id}" ${cfg.package_id === p.id ? 'checked' : ''}>${esc(nm(p))}<b style="margin-inline-start:auto">${money(p.price)}</b></label>`).join('')}
      <label><input type="radio" name="pk" value="" ${!cfg.package_id ? 'checked' : ''}>${t('none')}</label></div></div>`;
    }
    left.innerHTML = h;
  }
  left.addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.tab) { tab = b.dataset.tab; viewer.setPickMode(tab === 'ppf'); applyPPF(); renderLeft(); if (tab === 'tint') viewer.view('hero'); return; }
    if (b.dataset.fin) { cfg.paint.finish = b.dataset.fin; cfg.paint.adj = {}; cfg.paint.changed = true; applyPaint(); renderLeft(); schedulePrice(); }
    if (b.dataset.col) { cfg.paint.hex = b.dataset.col; if (b.dataset.fk) cfg.paint.finish = b.dataset.fk; cfg.paint.adj = {}; cfg.paint.changed = true; applyPaint(); renderLeft(); schedulePrice(); }
    if (b.dataset.ppf) { cfg.ppf.type = b.dataset.ppf; applyPPF(); renderLeft(); schedulePrice(); }
    if (b.dataset.full) { cfg.ppf.full = b.dataset.full === '1'; applyPPF(); renderLeft(); schedulePrice(); }
    if (b.dataset.c === 'interior2') viewer.view(viewer.hasInterior() ? 'interior' : 'front');
  });
  left.addEventListener('pointerdown', (e) => { if (e.target.id === 'cmp') { tab === 'ppf' ? applyPPF(true) : viewer.setPaint({ hex: '#c9c9c9', metalness: 0.4, roughness: 0.35, clearcoat: 1, iridescence: 0, texture: null }); } });
  const endCmp = (e) => { if (e.target.id === 'cmp') { tab === 'ppf' ? applyPPF() : applyPaint(); } };
  left.addEventListener('pointerup', endCmp); left.addEventListener('pointerleave', () => { applyPaint(); applyPPF(); });
  left.addEventListener('input', (e) => {
    const el = e.target;
    if (el.dataset.adj) { cfg.paint.adj[el.dataset.adj] = Number(el.value); applyPaint(); }
    if (el.id === 'cc') { cfg.paint.hex = el.value; cfg.paint.changed = true; app.querySelector('#hx').value = el.value; applyPaint(); }
    if (el.id === 'pc') { cfg.ppf.color = el.value; applyPPF(); }
  });
  left.addEventListener('change', (e) => {
    const el = e.target;
    if (el.id === 'hx') { const h = parseColor(el.value); if (h) { cfg.paint.hex = h; cfg.paint.changed = true; applyPaint(); renderLeft(); } else ui.toast('HEX / RGB?', true); }
    if (el.id === 'chg') cfg.paint.changed = el.checked;
    if (el.dataset.part) togglePart(el.dataset.part);
    if (el.id === 'film') { cfg.tint.film_id = el.value; applyTint(); }
    if (el.id === 'allw') { for (const w of wins) { if (el.value === 'none') delete cfg.tint.windows[w]; else if (el.value) cfg.tint.windows[w] = Number(el.value); } applyTint(); renderLeft(); }
    if (el.dataset.win) { if (el.value) cfg.tint.windows[el.dataset.win] = Number(el.value); else delete cfg.tint.windows[el.dataset.win]; applyTint(); }
    if (el.id === 'cer') cfg.extras.ceramic = el.checked;
    if (el.name === 'pk') { cfg.package_id = el.value || null; renderLeft(); }
    schedulePrice();
  });

  // ---------- right panel: price + quote ----------
  let priceTimer = null, lastPrice = null, savedId = design?.short_id || null;
  function schedulePrice() { clearTimeout(priceTimer); savedId = null; priceTimer = setTimeout(price, 450); }
  async function price() {
    try { lastPrice = await fn('cs-studio', { action: 'price_preview', vehicle_id: v.id, config: out(), branch_id: branch || null, discount_code: code || undefined }); }
    catch (e) { lastPrice = { error: e.message }; }
    renderPrice();
  }
  function renderPrice() {
    const p = lastPrice, el = right.querySelector('#qi'); if (!el) return;
    if (!p) { el.innerHTML = `<span class="muted">${t('loading')}</span>`; return; }
    if (p.error) { el.innerHTML = `<span class="muted">${esc(p.error)}</span>`; return; }
    const line = (i) => `${esc(nm(i))}${i.part ? ' · ' + esc(nm(PART[i.part]) || i.part) : ''}${i.tint ? ` · ${i.tint}%` : ''}`;
    el.innerHTML = (p.items.map((i) => `<div><span>${line(i)}</span><span>${money(i.price)}</span></div>`).join('') || `<span class="muted">—</span>`) +
      (p.unpriced.length ? `<p class="muted small">${t('unpriced')}:</p>` + p.unpriced.map((i) => `<div class="muted small"><span>${line(i)}</span><span>—</span></div>`).join('') : '') +
      (p.discount ? `<div><span>${t('discount')}</span><span>−${money(p.discount)}</span></div>` : '') +
      `<div class="tot"><span>${t('total')}</span><span>${money(p.total)}${p.unpriced.length ? ' +' : ''}</span></div>`;
  }
  right.innerHTML = `
    <div class="sec"><h3>${t('estimate')}</h3><div class="qitems" id="qi"></div>
      <label>${t('branch')}<select id="br"><option value="">${t('any_branch')}</option>${state.branches.map((b) => `<option value="${b.id}">${esc(nm(b))}</option>`).join('')}</select></label>
      <label>${t('code')}<input id="dc" autocomplete="off"></label></div>
    <div class="sec"><div class="row"><button class="ghost" id="sv">${t('save')}</button><button class="ghost" id="sh">${t('share')}</button></div></div>
    <form class="sec" id="qf"><h3>${t('quote')}</h3>
      <label>${t('name')}<input name="name" required minlength="2" autocomplete="name"></label>
      <label>${t('phone')}<input name="phone" required inputmode="tel" autocomplete="tel" placeholder="05xxxxxxxx"></label>
      <label>${t('email')}<input name="email" type="email" autocomplete="email"></label>
      <label>${t('notes')}<textarea name="notes"></textarea></label>
      <button class="btn">${t('send_quote')}</button><div id="qres"></div></form>`;
  right.querySelector('#br').onchange = (e) => { branch = e.target.value; schedulePrice(); };
  right.querySelector('#dc').onchange = (e) => { code = e.target.value.trim(); schedulePrice(); };
  async function save() {
    if (savedId) return savedId;
    const r = await fn('cs-studio', { action: 'save_design', vehicle_id: v.id, config: out() });
    savedId = r.short_id;
    try { const l = JSON.parse(localStorage.getItem('hx_designs') || '[]'); l.unshift({ short_id: r.short_id, label: `${v.brand} ${v.model}`, at: r.created_at }); localStorage.setItem('hx_designs', JSON.stringify(l.slice(0, 50))); } catch { /* ignore */ }
    return savedId;
  }
  const link = (id) => `${location.origin}${location.pathname}#/d/${id}`;
  right.querySelector('#sv').onclick = () => ui.guard(async () => { const id = await save(); history.replaceState(null, '', '#/d/' + id); }, t('saved'));
  right.querySelector('#sh').onclick = () => ui.guard(async () => {
    const id = await save(); const url = link(id);
    try { await navigator.clipboard.writeText(url); ui.toast(t('copied')); } catch { prompt('Link', url); }
  });
  right.querySelector('#qf').onsubmit = (e) => {
    e.preventDefault();
    const f = new FormData(e.target), btn = e.target.querySelector('button'); btn.disabled = true;
    ui.guard(async () => {
      const id = await save();
      const r = await fn('cs-studio', { action: 'quote', design_id: id, branch_id: branch || null, discount_code: code || undefined,
        customer: { name: f.get('name'), phone: f.get('phone'), email: f.get('email') }, notes: f.get('notes') });
      const q = r.quotation;
      const summary = [`HEXA 3D Studio — #${q.number}`, `${v.brand} ${v.model} ${v.year || ''}`,
        ...q.items.map((i) => `• ${nm(i)}${i.part ? ' / ' + (nm(PART[i.part]) || i.part) : ''}${i.tint ? ' ' + i.tint + '%' : ''}: ${i.price} SAR`),
        ...q.unpriced.map((i) => `• ${nm(i)}${i.part ? ' / ' + (nm(PART[i.part]) || i.part) : ''}${i.tint ? ' ' + i.tint + '%' : ''}: ?`),
        `${t('total')}: ${q.total} SAR`, link(r.design_short_id)].join('\n');
      const br = state.branches.find((b) => b.id === branch);
      const wa = waLink(summary, br?.whatsapp ? String(br.whatsapp).replace(/\D/g, '') : undefined);
      e.target.querySelector('#qres').innerHTML = `<p><b>${t('quote_sent')} #${q.number}</b></p>${wa ? `<a class="btn" href="${esc(wa)}" target="_blank" rel="noopener">${t('whatsapp')}</a>` : ''}`;
    }).finally(() => { btn.disabled = false; });
  };

  renderLeft(); price();
  return () => viewer.dispose();
}

function parseColor(s) {
  s = String(s).trim();
  if (/^#?[0-9a-f]{6}$/i.test(s)) return '#' + s.replace('#', '').toLowerCase();
  const m = s.match(/^(?:rgb\()?\s*(\d{1,3})\s*[, ]\s*(\d{1,3})\s*[, ]\s*(\d{1,3})\s*\)?$/i);
  if (m && m.slice(1).every((x) => +x <= 255)) return '#' + m.slice(1).map((x) => (+x).toString(16).padStart(2, '0')).join('');
  return null;
}

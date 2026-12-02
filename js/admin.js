// Admin dashboard: vehicles & models, part assignment, AI conversions, materials, services, pricing,
// customers & quotations, branches, integration (ERP, API keys, webhooks).
import { t, nm, esc, getLang, money } from './i18n.js?v=202612022155';
import { sb, state, fn, publicUrl, isAdmin, isStaff, q, withPartMap } from './api.js?v=202612022155';
import { ui } from './app.js?v=202612022155';
import { PARTS, PART, guessPart, VIEWS } from './parts.js?v=202612022155';
import { MAX_MODEL_MB, PUBLIC_BUCKET } from './config.js?v=202612022155';
import { checkImage, guessView, uploadImages, dropzone, viewLabel, statusTag } from './ai.js?v=202612022155';

const AR = () => getLang() === 'ar';
const L = (ar, en) => (AR() ? ar : en);
const SECTIONS = [
  ['vehicles', L('السيارات والموديلات', 'Vehicles & models')], ['ai', L('تحويل AI', 'AI conversions')], ['materials', L('المواد والألوان', 'Materials')],
  ['services', L('الخدمات', 'Services')], ['pricing', L('التسعير', 'Pricing')], ['quotes', L('العملاء وعروض الأسعار', 'Customers & quotes')],
  ['branches', L('الفروع', 'Branches')], ['integration', L('التكامل و ERP', 'Integration & ERP')], ['users', L('المستخدمون', 'Users')],
];

export async function adminPage(app, sec, id) {
  if (!isStaff()) { app.innerHTML = `<div class="wrap"><h2>${L('للإدارة فقط', 'Admins only')}</h2><p class="muted">${state.user ? L('حسابك ليس له صلاحية إدارة.', 'Your account has no admin role.') : t('need_login')}</p></div>`; return; }
  const allowed = isAdmin() ? SECTIONS : SECTIONS.filter(([k]) => k === 'quotes');
  if (!allowed.find(([k]) => k === sec)) sec = allowed[0][0];
  app.innerHTML = `<div class="wrap adm"><nav>${allowed.map(([k, l]) => `<a href="#/admin/${k}" class="${k === sec ? 'on' : ''}">${l}</a>`).join('')}</nav><section id="pane"></section></div>`;
  const pane = app.querySelector('#pane');
  const fnMap = { vehicles: id ? vehicleEdit : vehicles, ai: aiJobs, materials, services, pricing, quotes, branches, integration, users };
  return fnMap[sec](pane, id);
}

// ---------- generic CRUD ----------
/** fields: [key, label, type, opts] ; type: text|number|bool|select|color|json|textarea */
async function crud(el, { table, title, fields, order = 'sort', key = 'id', filter, defaults = {}, cols }) {
  async function render() {
    let qq = sb.from(table).select('*');
    if (filter) qq = filter(qq);
    if (order) qq = qq.order(order);
    const rows = await q(qq);
    const show = cols || fields.slice(0, 5).map((f) => f[0]);
    el.innerHTML = `<div class="row" style="justify-content:space-between"><h2>${title}</h2><button class="btn sm" data-new>${t('add')}</button></div>
      <div class="card scroll"><table><thead><tr>${show.map((k) => `<th>${esc(fields.find((f) => f[0] === k)?.[1] || k)}</th>`).join('')}<th></th></tr></thead>
      <tbody>${rows.map((r) => `<tr>${show.map((k) => `<td>${cell(r[k], fields.find((f) => f[0] === k))}</td>`).join('')}
      <td class="num"><button class="ghost sm" data-ed="${esc(r[key])}">${t('edit')}</button> <button class="ghost sm" data-del="${esc(r[key])}">${t('delete')}</button></td></tr>`).join('') || `<tr><td class="muted">—</td></tr>`}</tbody></table></div><div id="frm"></div>`;
    el.querySelector('[data-new]').onclick = () => form(null);
    el.querySelectorAll('[data-ed]').forEach((b) => (b.onclick = () => form(rows.find((r) => String(r[key]) === b.dataset.ed))));
    el.querySelectorAll('[data-del]').forEach((b) => (b.onclick = () => { if (confirm(t('delete') + '?')) ui.guard(async () => { await q(sb.from(table).delete().eq(key, b.dataset.del)); render(); }, t('saved_ok')); }));
  }
  function form(row) {
    const r = row || { ...defaults };
    const f = el.querySelector('#frm');
    f.innerHTML = `<form class="card sec" style="margin-top:14px"><h3>${row ? t('edit') : t('add')}</h3><div class="grid2">${fields.map(([k, label, type, opts]) => {
      const v = r[k];
      if (type === 'bool') return `<label class="row" style="color:var(--ink)"><input type="checkbox" name="${k}" ${v ? 'checked' : ''}> ${esc(label)}</label>`;
      if (type === 'select') return `<label>${esc(label)}<select name="${k}">${(typeof opts === 'function' ? opts() : opts).map(([ov, ol]) => `<option value="${esc(ov)}" ${String(v ?? '') === String(ov) ? 'selected' : ''}>${esc(ol)}</option>`).join('')}</select></label>`;
      if (type === 'json') return `<label style="grid-column:1/-1">${esc(label)}<textarea name="${k}" spellcheck="false">${esc(JSON.stringify(v ?? (opts ?? {}), null, 1))}</textarea></label>`;
      if (type === 'textarea') return `<label style="grid-column:1/-1">${esc(label)}<textarea name="${k}">${esc(v ?? '')}</textarea></label>`;
      return `<label>${esc(label)}<input name="${k}" type="${type === 'number' ? 'number' : type === 'color' ? 'color' : type === 'datetime' ? 'datetime-local' : 'text'}" ${type === 'number' ? 'step="any"' : ''} value="${esc(type === 'datetime' && v ? v.slice(0, 16) : v ?? '')}" ${key === k && row && table !== 'cs_vehicles' ? 'readonly' : ''}></label>`;
    }).join('')}</div><div class="row"><button class="btn">${t('save')}</button><button type="button" class="ghost" data-x>${t('cancel')}</button></div></form>`;
    f.querySelector('[data-x]').onclick = () => (f.innerHTML = '');
    f.querySelector('form').onsubmit = (e) => {
      e.preventDefault();
      ui.guard(async () => {
        const fd = new FormData(e.target), obj = {};
        for (const [k, , type] of fields) {
          if (type === 'bool') obj[k] = fd.get(k) === 'on';
          else if (type === 'number') obj[k] = fd.get(k) === '' ? null : Number(fd.get(k));
          else if (type === 'json') obj[k] = JSON.parse(fd.get(k) || '{}');
          else if (type === 'datetime') obj[k] = fd.get(k) ? new Date(fd.get(k)).toISOString() : null;
          else obj[k] = fd.get(k) === '' ? null : fd.get(k);
        }
        if (row) await q(sb.from(table).update(obj).eq(key, row[key])); else await q(sb.from(table).insert(obj));
        f.innerHTML = ''; render();
      }, t('saved_ok'));
    };
    f.scrollIntoView({ behavior: 'smooth' });
  }
  await render();
}
function cell(v, f) {
  if (f?.[2] === 'bool') return v ? '<span class="tag ok">✓</span>' : '<span class="tag">—</span>';
  if (f?.[2] === 'color') return `<span class="tag" style="background:${esc(v)};color:#fff">${esc(v)}</span>`;
  if (f?.[2] === 'json') return `<code class="small">${esc(JSON.stringify(v)).slice(0, 60)}</code>`;
  if (f?.[2] === 'select') { const o = (typeof f[3] === 'function' ? f[3]() : f[3]).find(([k]) => String(k) === String(v ?? '')); return esc(o ? o[1] : v ?? ''); }
  return esc(v ?? '');
}
const SIZES = () => [['sedan', t('sedan')], ['suv', t('suv')], ['large', t('large')]];

// ---------- vehicles ----------
const PSTATUS = { no_model: '', processing: 'warn', review: 'warn', approved: 'ok', rejected: 'bad' };
async function vehicles(el) {
  const rows = await q(sb.from('cs_vehicles').select('*').order('sort'));
  el.innerHTML = `<div class="row" style="justify-content:space-between"><h2>${L('السيارات', 'Vehicles')}</h2><button class="btn sm" id="nv">${t('add')}</button></div>
  <div class="card scroll"><table><thead><tr><th></th><th>${t('model')}</th><th>${t('size')}</th><th>${t('status')}</th><th>${L('منشورة', 'Active')}</th><th>${L('الرخصة', 'License')}</th><th></th></tr></thead><tbody>
  ${rows.map((v) => `<tr><td style="width:72px">${v.preview_path ? `<img src="${esc(publicUrl(v.preview_path))}" style="width:64px;height:40px;object-fit:cover;border-radius:6px" alt="">` : ''}</td>
    <td><b>${esc(v.brand)} ${esc(v.model)}</b> <span class="muted small">${esc(v.year || '')} · ${esc(v.source)}</span></td><td>${t(v.size_class)}</td>
    <td><span class="tag ${PSTATUS[v.processing_status]}">${esc(v.processing_status)}</span></td><td>${v.active ? '<span class="tag ok">✓</span>' : '<span class="tag">—</span>'}</td>
    <td class="small muted">${esc(v.license_info?.license || v.license_info?.notes || '—')}</td>
    <td class="num"><a class="ghost sm" href="#/admin/vehicles/${v.id}">${t('open')}</a></td></tr>`).join('')}</tbody></table></div>`;
  el.querySelector('#nv').onclick = () => ui.guard(async () => {
    const v = await q(sb.from('cs_vehicles').insert({ brand: 'New', model: 'Vehicle', size_class: 'sedan', processing_status: 'no_model', created_by: state.user.id }).select().single());
    location.hash = '#/admin/vehicles/' + v.id;
  });
}

async function vehicleEdit(el, id) {
  let v = await withPartMap(await q(sb.from('cs_vehicles').select('*').eq('id', id).single()));
  const imgs = await q(sb.from('cs_vehicle_images').select('*').eq('vehicle_id', id).order('created_at'));
  const jobs = await q(sb.from('cs_ai_jobs').select('*').eq('vehicle_id', id).order('created_at', { ascending: false }));
  let prov = { providers: [] }; try { prov = await fn('cs-ai', { action: 'providers' }); } catch { /* ignore */ }
  const signed = {};
  for (const i of imgs) { const { data } = await sb.storage.from(i.bucket).createSignedUrl(i.path, 3600); signed[i.id] = data?.signedUrl; }
  const lic = v.license_info || {};
  el.innerHTML = `
  <p><a href="#/admin/vehicles">← ${L('السيارات', 'Vehicles')}</a></p>
  <div class="row" style="justify-content:space-between"><h2>${esc(v.brand)} ${esc(v.model)}</h2><span class="tag ${PSTATUS[v.processing_status]}">${esc(v.processing_status)}</span></div>
  <form class="card sec" id="vf"><div class="grid2">
    <label>${t('brand')}<input name="brand" value="${esc(v.brand)}" required></label><label>${t('model')}<input name="model" value="${esc(v.model)}" required></label>
    <label>${t('year')}<input name="year" type="number" value="${esc(v.year || '')}"></label>
    <label>${L('التصنيف', 'Category')}<input name="category" value="${esc(v.category)}"></label>
    <label>${t('size')}<select name="size_class">${SIZES().map(([k, l]) => `<option value="${k}" ${k === v.size_class ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
    <label>${L('الترتيب', 'Sort')}<input name="sort" type="number" value="${v.sort}"></label>
    <label>${L('اتجاه مقدمة الموديل', 'Model front axis')}<select name="forward">${['+z', '-z', '+x', '-x'].map((a) => `<option ${a === (v.model_meta?.forward || '+z') ? 'selected' : ''}>${a}</option>`).join('')}</select></label>
    <label class="row" style="color:var(--ink)"><input type="checkbox" name="active" ${v.active ? 'checked' : ''}> ${L('منشورة للعملاء (بعد الاعتماد)', 'Public (once approved)')}</label>
  </div>
  <h3>${L('معلومات الترخيص', 'Licensing')}</h3><div class="grid2">
    <label>${L('المصدر', 'Source / store')}<input name="lic_source" value="${esc(lic.source || '')}"></label><label>${L('نوع الرخصة', 'License')}<input name="lic_license" value="${esc(lic.license || '')}"></label>
    <label>${L('رابط', 'URL')}<input name="lic_url" value="${esc(lic.url || '')}"></label><label>${L('تاريخ الشراء', 'Purchased')}<input name="lic_purchased" type="date" value="${esc(lic.purchased_at || '')}"></label>
    <label style="grid-column:1/-1">${t('notes')}<input name="lic_notes" value="${esc(lic.notes || '')}"></label></div>
  <div class="row"><button class="btn">${t('save')}</button><button type="button" class="ghost" id="delv">${t('delete')}</button></div></form>

  <div class="card sec" style="margin-top:16px"><h3>${L('ملف الموديل 3D', '3D model file')}</h3>
    <p class="muted small">GLB / GLTF (${L('مضمّن', 'embedded')}) ≤ ${MAX_MODEL_MB}MB · Draco / KTX2 / Meshopt ✓ · ${L('FBX و OBJ: حوّلها إلى GLB أولاً (راجع دليل تجهيز الموديلات).', 'FBX & OBJ: convert to GLB first (see the asset preparation guide).')}</p>
    <div class="row"><input type="file" id="mf" accept=".glb,.gltf,model/gltf-binary,model/gltf+json"><button class="ghost sm" id="demo">${L('استخدم موديل الاختبار', 'Use HEXA test model')}</button></div>
    <div id="mprog" class="muted small"></div>
  </div>

  <div class="card sec" style="margin-top:16px" id="mapcard"><h3>${L('مراجعة الموديل وتعيين القطع', 'Model review & part assignment')}</h3><div id="mapbody" class="muted">${v.model_path ? t('loading') : t('model_missing')}</div></div>

  <div class="card sec" style="margin-top:16px"><h3>${L('صور السيارة و AI', 'Vehicle photos & AI')}</h3>
    <div class="thumbs" id="ith">${imgs.map((i) => `<figure><img src="${esc(signed[i.id] || '')}" alt=""><figcaption><label class="row small"><input type="checkbox" data-img="${i.id}" ${i.view !== 'interior' ? 'checked' : ''}>${esc(viewLabel(i.view))}</label></figcaption></figure>`).join('')}</div>
    <div id="dz"></div><div class="thumbs" id="pend"></div>
    <div class="row"><select id="pv" style="max-width:240px">${prov.providers.map((p) => `<option value="${p.name}">${p.name === 'meshy' ? 'Meshy AI' : 'Tripo AI'}${p.configured ? '' : ' — ' + t('awaiting')}</option>`).join('')}</select>
      <button class="btn sm" id="upl">${L('ارفع الصور', 'Upload photos')}</button><button class="btn sm" id="gen">${L('ولّد موديل AI من الصور المحددة', 'Generate AI model from selected')}</button></div>
    <p class="muted small">${t('ai_honest')}</p>
    ${jobs.length ? `<table><tbody>${jobs.map((j) => `<tr><td>${esc(j.provider)}</td><td>${statusTag(j.status)}</td><td class="num">${j.progress}%</td><td class="small" style="color:#ff8a98">${esc(j.last_error || '')}</td></tr>`).join('')}</tbody></table>` : ''}
  </div>`;

  el.querySelector('#vf').onsubmit = (e) => {
    e.preventDefault();
    ui.guard(async () => {
      const f = new FormData(e.target);
      const upd = { brand: f.get('brand'), model: f.get('model'), year: Number(f.get('year')) || null, category: f.get('category'), size_class: f.get('size_class'),
        sort: Number(f.get('sort')) || 0, active: f.get('active') === 'on', model_meta: { ...(v.model_meta || {}), forward: f.get('forward') },
        license_info: { source: f.get('lic_source'), license: f.get('lic_license'), url: f.get('lic_url'), purchased_at: f.get('lic_purchased'), notes: f.get('lic_notes') } };
      v = await q(sb.from('cs_vehicles').update(upd).eq('id', id).select().single());
      if (upd.model_meta.forward !== (v.model_meta?.forward)) loadMap();
    }, t('saved_ok'));
  };
  el.querySelector('#delv').onclick = () => { if (confirm(t('delete') + '?')) ui.guard(async () => { await q(sb.from('cs_vehicles').delete().eq('id', id)); location.hash = '#/admin/vehicles'; }); };

  // model upload
  el.querySelector('#mf').onchange = (e) => ui.guard(async () => {
    const file = e.target.files[0]; if (!file) return;
    const ext = file.name.split('.').pop().toLowerCase();
    if (!['glb', 'gltf'].includes(ext)) throw new Error('GLB / GLTF');
    if (file.size > MAX_MODEL_MB * 1048576) throw new Error(`> ${MAX_MODEL_MB}MB`);
    const head = new Uint8Array(await file.slice(0, 4).arrayBuffer());
    if (ext === 'glb' && new TextDecoder().decode(head) !== 'glTF') throw new Error(L('الملف ليس GLB صالح', 'Not a valid GLB file'));
    if (ext === 'gltf') { const j = JSON.parse(await file.text()); if ((j.buffers || []).some((b) => b.uri && !b.uri.startsWith('data:'))) throw new Error(L('ملف GLTF يعتمد على ملفات خارجية؛ ارفعه كـ GLB.', 'This GLTF references external files; upload it as GLB.')); }
    el.querySelector('#mprog').textContent = t('loading');
    const path = `models/${id}/${crypto.randomUUID()}.${ext}`;
    const { error } = await sb.storage.from(PUBLIC_BUCKET).upload(path, file, { contentType: ext === 'glb' ? 'model/gltf-binary' : 'model/gltf+json' });
    if (error) throw new Error(error.message);
    v = await q(sb.from('cs_vehicles').update({ model_path: path, model_format: ext, processing_status: 'review', part_map: {}, source: 'admin' }).eq('id', id).select().single());
    el.querySelector('#mprog').textContent = '✓ ' + file.name;
    loadMap();
  }, t('saved_ok'));
  el.querySelector('#demo').onclick = () => ui.guard(async () => {
    v = await q(sb.from('cs_vehicles').update({ model_path: 'assets/hexa-demo-sedan.glb', model_format: 'glb', processing_status: 'review', part_map: {}, model_meta: { ...(v.model_meta || {}), forward: '+x' },
      license_info: { source: 'HEXA', license: 'Internal test asset', notes: L('موديل اختبار عام، ليس سيارة حقيقية', 'Generic test model, not a real vehicle') } }).eq('id', id).select().single());
    loadMap();
  });

  // photos + AI
  const pending = []; const pend = el.querySelector('#pend');
  const renderPend = () => (pend.innerHTML = pending.map((it, i) => `<figure><img src="${it.url}" alt=""><figcaption><select data-i="${i}">${VIEWS.map((x) => `<option value="${x}" ${x === it.view ? 'selected' : ''}>${viewLabel(x)}</option>`).join('')}</select><span class="small" style="${it.ok ? '' : 'color:#ff8a98'}">${esc(it.msg)}</span></figcaption></figure>`).join(''));
  pend.onchange = (e) => { if (e.target.dataset.i !== undefined) pending[e.target.dataset.i].view = e.target.value; };
  dropzone(el.querySelector('#dz'), async (files) => { for (const f of files.slice(0, 12)) pending.push({ file: f, url: URL.createObjectURL(f), view: guessView(f.name), ...(await checkImage(f)) }); renderPend(); });
  el.querySelector('#upl').onclick = () => ui.guard(async () => {
    const good = pending.filter((p) => p.ok); if (!good.length) throw new Error(t('upload_title'));
    await uploadImages(id, good); adminPage(document.getElementById('app'), 'vehicles', id);
  }, t('saved_ok'));
  el.querySelector('#gen').onclick = () => ui.guard(async () => {
    const ids = [...el.querySelectorAll('[data-img]:checked')].map((c) => c.dataset.img);
    const job = await fn('cs-ai', { action: 'create_job', vehicle_id: id, provider: el.querySelector('#pv').value, image_ids: ids });
    ui.toast(job.status === 'awaiting_config' ? t('awaiting') : job.status, job.status === 'failed');
    adminPage(document.getElementById('app'), 'vehicles', id);
  });

  // part assignment
  let viewer = null;
  async function loadMap() {
    const box = el.querySelector('#mapbody');
    if (!v.model_path) { box.textContent = t('model_missing'); return; }
    box.innerHTML = `<div class="mapgrid"><div><div class="mapstage"><div class="stage3d" id="m3d"></div></div><div id="report" style="margin-top:10px"></div></div><div><div class="row" style="justify-content:space-between;margin-bottom:8px">
      <input id="flt" placeholder="${L('بحث', 'Filter')}" style="max-width:200px"><button class="ghost sm" id="auto">${L('تخمين تلقائي', 'Auto-guess')}</button></div><div id="rows" style="max-height:420px;overflow:auto"></div>
      <h3 style="margin-top:12px">${L('مواد الطلاء (للموديلات غير المقسمة)', 'Paint materials (for unsplit models)')}</h3><div id="mats" class="chips"></div>
      <div class="row" style="margin-top:14px"><button class="btn" id="savemap">${L('حفظ التعيين', 'Save mapping')}</button><button class="ghost" id="snap">${L('حفظ صورة معاينة', 'Save preview image')}</button>
      <button class="btn" id="appr" style="background:var(--ok);border-color:var(--ok)">${t('approve')}</button><button class="ghost" id="rej">${t('reject')}</button></div></div></div>`;
    const { createViewer } = await import('./viewer.js?v=202612022155');
    viewer?.dispose();
    const map = { ...(v.part_map || {}) }; const paintMats = new Set(v.material_map?.paint || []);
    let info;
    viewer = createViewer(box.querySelector('#m3d'), { onPick: (hit) => { const r = box.querySelector(`[data-mesh="${CSS.escape(hit.name)}"]`); if (r) { r.scrollIntoView({ block: 'center' }); r.style.outline = '2px solid var(--red)'; setTimeout(() => (r.style.outline = ''), 1500); } } });
    try { info = await viewer.load(publicUrl(v.model_path), { partMap: map, materialMap: v.material_map, meta: v.model_meta }); }
    catch (e) { box.innerHTML = `<p style="color:#ff8a98">${esc(e.message)}</p>`; return; }
    const names = [...new Set(info.meshes.map((m) => m.name))];
    const mats = [...new Set(info.meshes.map((m) => m.material).filter(Boolean))];
    const report = () => {
      const mapped = names.filter((n) => map[n]).length, body = Object.values(map).filter((p) => PART[p]?.group === 'body').length, glass = Object.values(map).filter((p) => PART[p]?.group === 'glass').length;
      let tex = 0; viewer.root?.traverse((o) => { if (o.isMesh) [].concat(o.material).forEach((m) => { if (m.map) tex++; }); });
      const warn = [];
      if (info.tris > 1500000) warn.push(L('عدد المضلعات كبير للجوال — يُنصح بـ LOD أو تبسيط', 'Very high triangle count for mobile — add LOD / decimate'));
      if (names.length < 3) warn.push(L('الموديل قطعة واحدة تقريباً: الطلاء وPPF لكل قطعة غير متاحين إلا بتحديد مواد الطلاء', 'Model is (almost) a single mesh: per-part PPF unavailable; mark paint materials instead'));
      if (!glass) warn.push(L('لا يوجد زجاج معيّن — التظليل غير متاح', 'No glass assigned — tint unavailable'));
      if (info.size.y > info.size.z) warn.push(L('الارتفاع أكبر من الطول — تحقق من الاتجاه', 'Height exceeds length — check orientation'));
      box.querySelector('#report').innerHTML = `<dl class="kv"><dt>${L('القطع', 'Meshes')}</dt><dd>${names.length} (${mapped} ${L('معيّنة', 'mapped')})</dd>
        <dt>${L('مضلعات', 'Triangles')}</dt><dd>${info.tris.toLocaleString()}</dd><dt>${L('الأبعاد', 'Size')}</dt><dd>${info.size.z.toFixed(2)} × ${info.size.x.toFixed(2)} × ${info.size.y.toFixed(2)} m</dd>
        <dt>${L('أنسجة', 'Textured materials')}</dt><dd>${tex}</dd><dt>${L('هيكل / زجاج', 'Body / glass')}</dt><dd>${body} / ${glass}</dd></dl>
        ${warn.map((w) => `<p class="small" style="color:#f2c879">⚠ ${esc(w)}</p>`).join('')}`;
      return { mapped, tris: info.tris, size: [info.size.z, info.size.x, info.size.y].map((n) => +n.toFixed(3)), textures: tex, meshes: names.length, warnings: warn };
    };
    const opts = `<option value="">—</option>${['body', 'glass', 'other'].map((g) => `<optgroup label="${g}">${PARTS.filter((p) => p.group === g).map((p) => `<option value="${p.key}">${esc(nm(p))}</option>`).join('')}</optgroup>`).join('')}`;
    const rowsEl = box.querySelector('#rows');
    const drawRows = (f = '') => {
      rowsEl.innerHTML = names.filter((n) => n.toLowerCase().includes(f.toLowerCase())).map((n) => {
        const mm = info.meshes.find((m) => m.name === n);
        return `<div class="maprow" data-mesh="${esc(n)}"><span title="${esc(n)}" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(n)}</span><span class="muted small" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(mm?.material || '')}</span>
        <select data-m="${esc(n)}">${opts.replace(`value="${map[n] || ''}"`, `value="${map[n] || ''}" selected`)}</select></div>`;
      }).join('');
    };
    drawRows(); report();
    box.querySelector('#flt').oninput = (e) => drawRows(e.target.value);
    rowsEl.onchange = (e) => { const n = e.target.dataset.m; if (!n) return; if (e.target.value) map[n] = e.target.value; else delete map[n]; refresh(); };
    rowsEl.onmouseover = (e) => { const n = e.target.closest('[data-mesh]')?.dataset.mesh; if (n && viewer) { viewer.setPickMode(true); viewer.hover = map[n] || null; viewer.refreshHighlight(); } };
    const refresh = () => { viewer.parts.clear(); for (const r of viewer.meshes) { r.part = map[r.name] || (paintMats.has(r.matName) ? 'body_other' : null); if (r.part) { if (!viewer.parts.has(r.part)) viewer.parts.set(r.part, []); viewer.parts.get(r.part).push(r); } } viewer.applyAll(); report(); };
    box.querySelector('#auto').onclick = () => { for (const m of info.meshes) if (!map[m.name]) { const g = guessPart(m.name, m.material); if (g) map[m.name] = g; } drawRows(box.querySelector('#flt').value); refresh(); };
    const matsEl = box.querySelector('#mats');
    const drawMats = () => (matsEl.innerHTML = mats.map((m) => `<button type="button" data-mat="${esc(m)}" class="${paintMats.has(m) ? 'on' : ''}">${esc(m)}</button>`).join('') || '<span class="muted small">—</span>');
    drawMats();
    matsEl.onclick = (e) => { const m = e.target.dataset.mat; if (!m) return; paintMats.has(m) ? paintMats.delete(m) : paintMats.add(m); drawMats(); refresh(); };
    const saveMap = async (extra = {}) => {
      const meta = { ...(v.model_meta || {}), validation: report(), validated_at: new Date().toISOString() };
      v = await q(sb.from('cs_vehicles').update({ part_map: map, material_map: { ...(v.material_map || {}), paint: [...paintMats] }, model_meta: meta, ...extra }).eq('id', id).select().single());
    };
    box.querySelector('#savemap').onclick = () => ui.guard(() => saveMap(), t('saved_ok'));
    box.querySelector('#snap').onclick = () => ui.guard(async () => {
      viewer.view('hero', true); await new Promise((r) => setTimeout(r, 150));
      const blob = await (await fetch(viewer.snapshot())).blob();
      const path = `previews/${id}/${Date.now()}.jpg`;
      const { error } = await sb.storage.from(PUBLIC_BUCKET).upload(path, blob, { contentType: 'image/jpeg' });
      if (error) throw new Error(error.message);
      v = await q(sb.from('cs_vehicles').update({ preview_path: path }).eq('id', id).select().single());
    }, t('saved_ok'));
    box.querySelector('#appr').onclick = () => ui.guard(async () => { await saveMap({ processing_status: 'approved' }); adminPage(document.getElementById('app'), 'vehicles', id); }, t('saved_ok'));
    box.querySelector('#rej').onclick = () => ui.guard(async () => { await saveMap({ processing_status: 'rejected', active: false }); adminPage(document.getElementById('app'), 'vehicles', id); }, t('saved_ok'));
  }
  loadMap();
  return () => viewer?.dispose();
}

// ---------- AI jobs ----------
async function aiJobs(el) {
  const ai = (await q(sb.from('cs_settings').select('value').eq('key', 'ai').maybeSingle()))?.value || {};
  let prov = { providers: [] }; try { prov = await fn('cs-ai', { action: 'providers' }); } catch (e) { console.warn(e); }
  const jobs = await q(sb.from('cs_ai_jobs').select('*, vehicle:cs_vehicles(id,brand,model,processing_status)').order('created_at', { ascending: false }).limit(100));
  el.innerHTML = `<h2>${L('تحويل الصور إلى 3D', 'Image-to-3D conversions')}</h2>
  <form class="card sec" id="af"><h3>${L('إعدادات المزوّد', 'Provider settings')}</h3>
    <div class="row">${prov.providers.map((p) => `<span class="tag ${p.configured ? 'ok' : 'warn'}">${p.name}: ${p.configured ? L('المفتاح مضبوط', 'key configured') : t('awaiting')}</span>`).join(' ')}</div>
    <p class="muted small">${L('المفاتيح تُحفظ كأسرار في Supabase Edge Functions باسم MESHY_API_KEY و TRIPO_API_KEY ولا تظهر في المتصفح.', 'Keys are stored as Supabase Edge Function secrets MESHY_API_KEY and TRIPO_API_KEY and never reach the browser.')}</p>
    <div class="grid2"><label>${L('المزوّد الافتراضي', 'Default provider')}<select name="provider">${['meshy', 'tripo'].map((p) => `<option ${p === ai.provider ? 'selected' : ''}>${p}</option>`).join('')}</select></label>
      <label>Meshy ai_model<input name="m_model" value="${esc(ai.meshy?.ai_model || 'latest')}"></label>
      <label class="row" style="color:var(--ink)"><input type="checkbox" name="m_pbr" ${ai.meshy?.enable_pbr !== false ? 'checked' : ''}> Meshy PBR</label>
      <label>Tripo base URL<input name="t_base" value="${esc(ai.tripo?.base_url || 'https://openapi.tripo3d.ai/v3')}"></label>
      <label>Tripo model (${L('اختياري', 'optional')})<input name="t_model" value="${esc(ai.tripo?.model || '')}"></label></div>
    <button class="btn sm">${t('save')}</button></form>
  <div class="card scroll" style="margin-top:16px"><table><thead><tr><th>${t('model')}</th><th>${t('provider')}</th><th>${t('status')}</th><th>${t('progress')}</th><th>${L('محاولات', 'Attempts')}</th><th></th></tr></thead><tbody>
  ${jobs.map((j) => `<tr><td><a href="#/admin/vehicles/${j.vehicle?.id}"><b>${esc(j.vehicle?.brand)} ${esc(j.vehicle?.model)}</b></a><div class="muted small">${esc(new Date(j.created_at).toLocaleString())} · ${j.image_ids.length} ${L('صور', 'images')}</div>${j.last_error ? `<div class="small" style="color:#ff8a98">${esc(j.last_error)}</div>` : ''}</td>
    <td>${esc(j.provider)}<div class="muted small">${esc(j.provider_task_id || '')}</div></td><td>${statusTag(j.status)}</td><td class="num">${j.progress}%</td><td class="num">${j.attempts}/${j.max_attempts}</td>
    <td class="num"><button class="ghost sm" data-a="refresh" data-j="${j.id}">${t('refresh')}</button> <button class="ghost sm" data-a="retry" data-j="${j.id}">${t('retry')}</button> <button class="ghost sm" data-a="cancel" data-j="${j.id}">✕</button></td></tr>`).join('') || '<tr><td class="muted">—</td></tr>'}</tbody></table></div>`;
  el.querySelector('#af').onsubmit = (e) => { e.preventDefault(); const f = new FormData(e.target);
    ui.guard(() => q(sb.from('cs_settings').update({ value: { provider: f.get('provider'), meshy: { ai_model: f.get('m_model'), enable_pbr: f.get('m_pbr') === 'on' }, tripo: { base_url: f.get('t_base'), model: f.get('t_model') } } }).eq('key', 'ai')), t('saved_ok')); };
  el.onclick = (e) => { const b = e.target.closest('[data-a]'); if (b) ui.guard(async () => { await fn('cs-ai', { action: b.dataset.a, job_id: b.dataset.j }); aiJobs(el); }); };
}

// ---------- materials ----------
async function materials(el) {
  el.innerHTML = `<div id="a"></div><div id="b" style="margin-top:26px"></div><div id="c" style="margin-top:26px"></div><div id="d" style="margin-top:26px"></div>`;
  const finOpts = async () => (await q(sb.from('cs_finishes').select('key,name_en'))).map((f) => [f.key, f.name_en]);
  const fo = [['', '—'], ...(await finOpts())];
  const cats = ['glossy', 'matte', 'satin', 'metallic', 'chrome', 'carbon', 'color_shift', 'colored_ppf'].map((c) => [c, c]);
  await crud(el.querySelector('#a'), { table: 'cs_colors', title: L('مكتبة الألوان', 'Color library'), fields: [['name_ar', 'الاسم', 'text'], ['name_en', 'Name', 'text'], ['hex', 'HEX', 'color'], ['finish_key', t('finish'), 'select', fo], ['active', 'Active', 'bool'], ['sort', 'Sort', 'number']], defaults: { active: true, hex: '#b3121f', sort: 0 } });
  await crud(el.querySelector('#b'), { table: 'cs_finishes', key: 'key', title: L('التشطيبات والتغليف', 'Finishes & wraps'), fields: [['key', 'Key', 'text'], ['name_ar', 'الاسم', 'text'], ['name_en', 'Name', 'text'], ['category', 'Category', 'select', cats], ['params', 'Params (metalness, roughness, clearcoat, clearcoatRoughness, iridescence, texture)', 'json', { metalness: 0.5, roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.03 }], ['active', 'Active', 'bool'], ['sort', 'Sort', 'number']], cols: ['key', 'name_ar', 'name_en', 'category', 'active'], defaults: { active: true, sort: 0 } });
  await crud(el.querySelector('#c'), { table: 'cs_ppf_types', key: 'key', title: L('أنواع PPF', 'PPF types'), fields: [['key', 'Key', 'text'], ['name_ar', 'الاسم', 'text'], ['name_en', 'Name', 'text'], ['kind', 'Kind', 'select', [['clear_gloss', 'clear_gloss'], ['matte', 'matte'], ['colored', 'colored']]], ['params', 'Params', 'json', { roughness: 0.06, clearcoat: 1 }], ['active', 'Active', 'bool'], ['sort', 'Sort', 'number']], cols: ['key', 'name_ar', 'name_en', 'kind', 'active'], defaults: { active: true, sort: 0 } });
  await crud(el.querySelector('#d'), { table: 'cs_tint_films', title: L('أفلام التظليل', 'Tint films'), fields: [['name_ar', 'الاسم', 'text'], ['name_en', 'Name', 'text'], ['hex', 'Color', 'color'], ['reflectivity', L('انعكاس 0-1', 'Reflectivity 0-1'), 'number'], ['active', 'Active', 'bool'], ['sort', 'Sort', 'number']], defaults: { active: true, hex: '#0b0d10', reflectivity: 0.2, sort: 0 } });
}

// ---------- services ----------
async function services(el) {
  await crud(el, { table: 'cs_services', key: 'key', title: L('الخدمات', 'Services'), fields: [['key', 'Key', 'text'], ['category', 'Category', 'select', ['ppf', 'tint', 'ceramic', 'color_change', 'wrap', 'other'].map((c) => [c, c])],
    ['name_ar', 'الاسم', 'text'], ['name_en', 'Name', 'text'], ['pricing_mode', L('طريقة التسعير', 'Pricing mode'), 'select', [['per_vehicle', 'per vehicle'], ['per_part', 'per part'], ['per_window', 'per window']]], ['erp_ref', 'ERP ref', 'text'], ['active', 'Active', 'bool'], ['sort', 'Sort', 'number']],
    cols: ['key', 'name_ar', 'name_en', 'category', 'pricing_mode', 'active'], defaults: { active: true, sort: 0, pricing_mode: 'per_vehicle' } });
}

// ---------- pricing ----------
async function pricing(el) {
  const svcs = await q(sb.from('cs_services').select('*').order('sort'));
  const brs = await q(sb.from('cs_branches').select('id,name_ar,name_en').order('sort'));
  const svcOpts = svcs.map((s) => [s.key, `${s.name_en} (${s.pricing_mode})`]);
  const brOpts = () => [['', L('كل الفروع', 'All branches')], ...brs.map((b) => [b.id, nm(b)])];
  const partOpts = [['', L('— كامل / عام —', '— whole / generic —')], ...PARTS.filter((p) => p.group !== 'other').map((p) => [p.key, nm(p)])];
  el.innerHTML = `<p class="muted">${L('الأسعار تُدخل هنا فقط. أي بند بدون سعر يظهر للعميل "بدون سعر معتمد" ولا يُقدَّر تلقائياً. سعر القطعة المحددة يتقدم على السعر العام للقطع، والفرع يتقدم على كل الفروع.', 'Prices are entered here only. Items without a price are shown to customers as "no approved price" and are never estimated. A part-specific price beats the generic per-part price; a branch price beats all-branches.')}</p>
    <div id="a"></div><div id="b" style="margin-top:26px"></div><div id="c" style="margin-top:26px"></div>`;
  await crud(el.querySelector('#a'), { table: 'cs_prices', order: 'service_key', title: L('قائمة الأسعار', 'Price list'),
    fields: [['service_key', L('الخدمة', 'Service'), 'select', svcOpts], ['size_class', t('size'), 'select', SIZES()], ['part_key', L('القطعة / الشباك', 'Part / window'), 'select', partOpts], ['branch_id', t('branch'), 'select', brOpts], ['price', L('السعر (ر.س)', 'Price (SAR)'), 'number'], ['active', 'Active', 'bool']],
    cols: ['service_key', 'size_class', 'part_key', 'branch_id', 'price', 'active'], defaults: { active: true, size_class: 'sedan' } });
  await crud(el.querySelector('#b'), { table: 'cs_packages', order: 'name_en', title: L('الباقات', 'Packages'),
    fields: [['name_ar', 'الاسم', 'text'], ['name_en', 'Name', 'text'], ['size_class', t('size'), 'select', SIZES()], ['price', L('السعر', 'Price'), 'number'], ['branch_id', t('branch'), 'select', brOpts],
      ['items', L('البنود المشمولة [{service_key, part_key}]', 'Included items [{service_key, part_key}]'), 'json', [{ service_key: 'ppf_full' }]], ['active', 'Active', 'bool']],
    cols: ['name_ar', 'name_en', 'size_class', 'price', 'active'], defaults: { active: true, size_class: 'sedan', items: [] } });
  await crud(el.querySelector('#c'), { table: 'cs_discounts', order: 'code', title: L('الخصومات', 'Discounts'),
    fields: [['code', L('الكود (أحرف كبيرة)', 'Code (UPPERCASE)'), 'text'], ['kind', 'Kind', 'select', [['percent', '%'], ['fixed', 'SAR']]], ['value', 'Value', 'number'], ['valid_from', 'From', 'datetime'], ['valid_to', 'To', 'datetime'], ['max_uses', 'Max uses', 'number'], ['active', 'Active', 'bool']],
    cols: ['code', 'kind', 'value', 'active'], defaults: { active: true, kind: 'percent' } });
}

// ---------- quotes / customers ----------
async function quotes(el) {
  const rows = await q(sb.from('cs_quotations').select('*, vehicle:cs_vehicles(brand,model), design:cs_designs(short_id), branch:cs_branches(name_ar,name_en)').order('created_at', { ascending: false }).limit(300));
  const ST = ['new', 'contacted', 'booked', 'closed', 'cancelled'];
  el.innerHTML = `<div class="row" style="justify-content:space-between"><h2>${L('العملاء وعروض الأسعار', 'Customers & quotations')}</h2><button class="ghost sm" id="csv">CSV</button></div>
  <div class="card scroll"><table><thead><tr><th>#</th><th>${t('name')}</th><th>${t('model')}</th><th>${t('branch')}</th><th>${t('total')}</th><th>${t('status')}</th><th></th></tr></thead><tbody>
  ${rows.map((r) => `<tr><td>${r.number}<div class="muted small">${esc(new Date(r.created_at).toLocaleDateString())}</div></td>
    <td><b>${esc(r.customer_name)}</b><div class="small"><a href="tel:${esc(r.phone)}">${esc(r.phone)}</a> ${r.email ? '· ' + esc(r.email) : ''}</div></td>
    <td>${esc(r.vehicle?.brand || '')} ${esc(r.vehicle?.model || '')}</td><td>${esc(nm(r.branch) || '—')}</td>
    <td class="num">${money(r.total)}${r.unpriced?.length ? ` <span class="tag warn">+${r.unpriced.length}</span>` : ''}</td>
    <td><select data-st="${r.id}" style="min-height:34px">${ST.map((s) => `<option ${s === r.status ? 'selected' : ''}>${s}</option>`).join('')}</select></td>
    <td class="num">${r.design?.short_id ? `<a class="ghost sm" href="#/d/${esc(r.design.short_id)}">3D</a>` : ''} <a class="ghost sm" href="https://wa.me/${esc(String(r.phone).replace(/\D/g, '').replace(/^0/, '966'))}" target="_blank" rel="noopener">WA</a></td></tr>`).join('') || '<tr><td class="muted">—</td></tr>'}</tbody></table></div>`;
  el.onchange = (e) => { const id = e.target.dataset.st; if (id) ui.guard(() => q(sb.from('cs_quotations').update({ status: e.target.value }).eq('id', id)), t('saved_ok')); };
  el.querySelector('#csv').onclick = () => {
    const head = ['number', 'created_at', 'customer_name', 'phone', 'email', 'vehicle', 'branch', 'subtotal', 'discount', 'total', 'unpriced_items', 'status'];
    const lines = rows.map((r) => [r.number, r.created_at, r.customer_name, r.phone, r.email || '', `${r.vehicle?.brand || ''} ${r.vehicle?.model || ''}`, nm(r.branch) || '', r.subtotal, r.discount, r.total, r.unpriced?.length || 0, r.status].map((x) => `"${String(x).replace(/"/g, '""')}"`).join(','));
    const url = URL.createObjectURL(new Blob(['﻿' + [head.join(','), ...lines].join('\n')], { type: 'text/csv' }));
    const a = document.createElement('a'); a.href = url; a.download = 'hexa-quotations.csv'; a.click(); setTimeout(() => URL.revokeObjectURL(url), 2000);
  };
}

// ---------- branches ----------
async function branches(el) {
  await crud(el, { table: 'cs_branches', title: L('الفروع', 'Branches'), fields: [['name_ar', 'الاسم', 'text'], ['name_en', 'Name', 'text'], ['city', L('المدينة', 'City'), 'text'], ['phone', t('phone'), 'text'], ['whatsapp', 'WhatsApp (9665…)', 'text'], ['map_url', 'Map URL', 'text'], ['erp_ref', 'ERP ref', 'text'], ['active', 'Active', 'bool'], ['sort', 'Sort', 'number']],
    cols: ['name_ar', 'name_en', 'city', 'whatsapp', 'active'], defaults: { active: true, sort: 0 } });
}

// ---------- integration ----------
async function integration(el) {
  const st = Object.fromEntries((await q(sb.from('cs_settings').select('*').in('key', ['public', 'erp']))).map((r) => [r.key, r.value]));
  const pub = st.public || {}, erp = st.erp || {};
  const keys = await q(sb.from('cs_api_keys').select('*').order('created_at', { ascending: false }));
  const logs = await q(sb.from('cs_integration_logs').select('*').order('created_at', { ascending: false }).limit(40));
  const base = `https://yleyedckqryiptmkmxoe.supabase.co/functions/v1/cs-api`;
  el.innerHTML = `<h2>${L('الإعدادات العامة', 'Public settings')}</h2>
  <form class="card sec" id="pf"><div class="grid2"><label>${L('رقم واتساب الرئيسي (بالصيغة الدولية 9665…)', 'Main WhatsApp number (international, 9665…)')}<input name="whatsapp" value="${esc(pub.whatsapp || '')}" inputmode="tel"></label></div><button class="btn sm">${t('save')}</button></form>
  <h2 style="margin-top:26px">HEXERA ERP</h2>
  <form class="card sec" id="ef"><div class="grid2">
    <label class="row" style="color:var(--ink)"><input type="checkbox" name="enabled" ${erp.enabled ? 'checked' : ''}> ${L('تفعيل الإرسال إلى ERP', 'Send events to ERP')}</label>
    <label>ERP API URL<input name="api_url" value="${esc(erp.api_url || '')}" placeholder="https://"></label>
    <label>${L('رمز API الخاص بـ ERP', 'ERP API token')}<input name="api_token" type="password" value="${esc(erp.api_token || '')}" autocomplete="off"></label>
    <label>${L('سر توقيع Webhook', 'Webhook signing secret')}<input name="webhook_secret" type="password" value="${esc(erp.webhook_secret || '')}" autocomplete="off"></label>
    <label style="grid-column:1/-1">${L('روابط Webhook (سطر لكل رابط)', 'Webhook URLs (one per line)')}<textarea name="webhook_urls">${esc((erp.webhook_urls || []).join('\n'))}</textarea></label>
    <label style="grid-column:1/-1">${L('الأحداث', 'Events')}<input name="events" value="${esc((erp.events || []).join(','))}"></label></div>
    <div class="row"><button class="btn sm">${t('save')}</button><button type="button" class="ghost sm" id="test">${L('اختبار الاتصال', 'Test connection')}</button><span id="tres" class="muted small"></span></div>
    <p class="muted small">${L('الأحداث تُرسل POST JSON مع X-Hexa-Event وتوقيع X-Hexa-Signature (HMAC-SHA256)، وتُعاد المحاولة تلقائياً حتى 6 مرات.', 'Events are POSTed as JSON with X-Hexa-Event and an X-Hexa-Signature (HMAC-SHA256) header, retried automatically up to 6 times.')}</p></form>
  <h2 style="margin-top:26px">${L('مفاتيح API الواردة', 'Inbound API keys')}</h2>
  <div class="card sec"><p class="small muted">Base URL: <code>${base}</code> · Header: <code>X-API-Key</code></p>
    <div class="row"><input id="kn" placeholder="${L('اسم المفتاح', 'Key name')}" style="max-width:240px"><label class="row small" style="color:var(--ink)"><input type="checkbox" id="kw" checked> write</label><button class="btn sm" id="kg">${L('إنشاء مفتاح', 'Generate key')}</button></div>
    <div id="knew"></div>
    <table><tbody>${keys.map((k) => `<tr><td><b>${esc(k.name)}</b> <code>${esc(k.prefix)}…</code></td><td class="small muted">${esc((k.scopes || []).join(', '))}</td><td class="small muted">${k.last_used_at ? esc(new Date(k.last_used_at).toLocaleString()) : '—'}</td><td>${k.active ? '<span class="tag ok">active</span>' : '<span class="tag">off</span>'}</td><td class="num"><button class="ghost sm" data-kt="${k.id}" data-on="${k.active}">${k.active ? L('إيقاف', 'Disable') : L('تفعيل', 'Enable')}</button></td></tr>`).join('')}</tbody></table></div>
  <h2 style="margin-top:26px">${L('سجل التكامل', 'Integration log')}</h2>
  <div class="card scroll"><table><tbody>${logs.map((l) => `<tr><td class="small">${esc(new Date(l.created_at).toLocaleString())}</td><td>${l.direction === 'in' ? '⇠' : '⇢'} ${esc(l.event)}</td><td class="small muted" style="max-width:260px;overflow:hidden;text-overflow:ellipsis">${esc(l.url || '')}</td><td>${l.status_code ? `<span class="tag ${l.status_code < 300 ? 'ok' : 'bad'}">${l.status_code}</span>` : ''} ${l.error ? `<span class="small" style="color:#ff8a98">${esc(l.error)}</span>` : ''}</td><td class="small muted">${l.attempt} ${l.done ? '✓' : '…'}</td></tr>`).join('') || '<tr><td class="muted">—</td></tr>'}</tbody></table></div>`;
  el.querySelector('#pf').onsubmit = (e) => { e.preventDefault(); const f = new FormData(e.target);
    ui.guard(async () => { await q(sb.from('cs_settings').update({ value: { ...pub, whatsapp: String(f.get('whatsapp')).replace(/\D/g, '') } }).eq('key', 'public')); state.settings.public = { ...pub, whatsapp: String(f.get('whatsapp')).replace(/\D/g, '') }; }, t('saved_ok')); };
  el.querySelector('#ef').onsubmit = (e) => { e.preventDefault(); const f = new FormData(e.target);
    const val = { enabled: f.get('enabled') === 'on', api_url: f.get('api_url').trim(), api_token: f.get('api_token'), webhook_secret: f.get('webhook_secret'),
      webhook_urls: String(f.get('webhook_urls')).split('\n').map((s) => s.trim()).filter((s) => /^https:\/\//.test(s)), events: String(f.get('events')).split(',').map((s) => s.trim()).filter(Boolean) };
    ui.guard(() => q(sb.from('cs_settings').update({ value: val }).eq('key', 'erp')), t('saved_ok')); };
  el.querySelector('#test').onclick = () => ui.guard(async () => { const r = await fn('cs-ai', { action: 'erp_test' }); el.querySelector('#tres').textContent = r.ok ? `✓ ${r.status}` : `✕ ${r.status || ''} ${r.message || ''}`; });
  el.querySelector('#kg').onclick = () => ui.guard(async () => {
    const raw = 'hx_live_' + [...crypto.getRandomValues(new Uint8Array(24))].map((b) => b.toString(16).padStart(2, '0')).join('');
    const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw)))].map((b) => b.toString(16).padStart(2, '0')).join('');
    await q(sb.from('cs_api_keys').insert({ name: el.querySelector('#kn').value || 'ERP', prefix: raw.slice(0, 12), key_hash: hash, scopes: el.querySelector('#kw').checked ? ['read', 'write'] : ['read'] }));
    el.querySelector('#knew').innerHTML = `<p class="card small"><b>${L('انسخ المفتاح الآن — لن يظهر مرة ثانية:', 'Copy this key now — it will not be shown again:')}</b><br><code style="user-select:all">${raw}</code></p>`;
  });
  el.onclick = (e) => { const b = e.target.closest('[data-kt]'); if (b) ui.guard(async () => { await q(sb.from('cs_api_keys').update({ active: b.dataset.on !== 'true' }).eq('id', b.dataset.kt)); integration(el); }); };
}

// ---------- users ----------
async function users(el) {
  const rows = await q(sb.from('cs_profiles').select('*').order('created_at'));
  el.innerHTML = `<h2>${L('المستخدمون والصلاحيات', 'Users & roles')}</h2><p class="muted small">${L('يظهر المستخدم هنا بعد أول تسجيل دخول له في الاستوديو.', 'Users appear here after their first sign-in to the studio.')}</p>
  <div class="card scroll"><table><tbody>${rows.map((r) => `<tr><td><code class="small">${esc(r.id)}</code>${r.id === state.user.id ? ' <span class="tag ok">you</span>' : ''}</td><td>${esc(r.full_name || '')}</td>
  <td><select data-u="${r.id}" ${r.id === state.user.id ? 'disabled' : ''}>${['customer', 'staff', 'admin'].map((x) => `<option ${x === r.role ? 'selected' : ''}>${x}</option>`).join('')}</select></td></tr>`).join('')}</tbody></table></div>`;
  el.onchange = (e) => { const id = e.target.dataset.u; if (id) ui.guard(() => q(sb.from('cs_profiles').update({ role: e.target.value }).eq('id', id)), t('saved_ok')); };
}

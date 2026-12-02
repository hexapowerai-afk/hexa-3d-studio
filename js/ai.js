// AI IMAGE TO 3D CAR — upload photos, validate, submit to the configured provider, track status.
import { t, esc, getLang } from './i18n.js?v=202612022155';
import { sb, state, fn, isAdmin } from './api.js?v=202612022155';
import { ui, requireLogin } from './app.js?v=202612022155';
import { VIEWS } from './parts.js?v=202612022155';
import { MAX_IMAGE_MB, UPLOAD_BUCKET } from './config.js?v=202612022155';

const VIEW_LABEL = { front: ['أمامي', 'Front'], rear: ['خلفي', 'Rear'], left: ['جانب يسار', 'Left side'], right: ['جانب يمين', 'Right side'],
  front34: ['أمامي 3/4', 'Front 3/4'], rear34: ['خلفي 3/4', 'Rear 3/4'], interior: ['داخلي', 'Interior'], other: ['أخرى', 'Other'] };
export const viewLabel = (v) => VIEW_LABEL[v]?.[getLang() === 'ar' ? 0 : 1] || v;
const STATUS_TAG = { imported: 'ok', succeeded: 'ok', failed: 'bad', canceled: 'bad', awaiting_config: 'warn' };
export const statusTag = (s) => `<span class="tag ${STATUS_TAG[s] || ''}">${esc(s === 'awaiting_config' ? t('awaiting') : s)}</span>`;

/** Validates one image file: type, size, decodable, minimum resolution. Returns {ok, msg, w, h}. */
export async function checkImage(file) {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type)) return { ok: false, msg: 'JPG / PNG / WEBP' };
  if (file.size > MAX_IMAGE_MB * 1048576) return { ok: false, msg: `> ${MAX_IMAGE_MB}MB` };
  try {
    const bmp = await createImageBitmap(file); const { width: w, height: h } = bmp; bmp.close?.();
    if (Math.min(w, h) < 512) return { ok: false, msg: `${w}×${h} < 512px`, w, h };
    return { ok: true, w, h, msg: Math.min(w, h) < 1024 ? (getLang() === 'ar' ? 'دقة منخفضة' : 'low resolution') : '' };
  } catch { return { ok: false, msg: 'unreadable' }; }
}
export function guessView(name) {
  const n = name.toLowerCase();
  if (/inter|cabin|dash/.test(n)) return 'interior';
  if (/front.?3|3.?4.?front|fq/.test(n)) return 'front34';
  if (/rear.?3|back.?3|3.?4.?rear|rq/.test(n)) return 'rear34';
  if (/front|fr\b/.test(n)) return 'front';
  if (/rear|back/.test(n)) return 'rear';
  if (/left|lh/.test(n)) return 'left';
  if (/right|rh/.test(n)) return 'right';
  return 'other';
}

/** Uploads files to the private bucket and registers them on a vehicle. */
export async function uploadImages(vehicleId, items) {
  const uid = state.user.id, out = [];
  for (const it of items) {
    const ext = it.file.type === 'image/png' ? 'png' : it.file.type === 'image/webp' ? 'webp' : 'jpg';
    const path = `${uid}/${vehicleId}/${crypto.randomUUID()}.${ext}`;
    const { error } = await sb.storage.from(UPLOAD_BUCKET).upload(path, it.file, { contentType: it.file.type, upsert: false });
    if (error) throw new Error(error.message);
    out.push({ path, view: it.view, mime: it.file.type, size: it.file.size });
  }
  return fn('cs-ai', { action: 'register_images', vehicle_id: vehicleId, images: out });
}

export function dropzone(el, onFiles) {
  el.innerHTML = `<div class="drop" tabindex="0"><b>${t('upload_title')}</b><p class="small">${t('upload_hint')}</p>
    <input type="file" accept="image/jpeg,image/png,image/webp" multiple hidden><button type="button" class="ghost sm">${getLang() === 'ar' ? 'اختر صور' : 'Choose photos'}</button></div>`;
  const d = el.querySelector('.drop'), inp = el.querySelector('input');
  el.querySelector('button').onclick = () => inp.click();
  inp.onchange = () => { onFiles([...inp.files]); inp.value = ''; };
  d.ondragover = (e) => { e.preventDefault(); d.classList.add('over'); };
  d.ondragleave = () => d.classList.remove('over');
  d.ondrop = (e) => { e.preventDefault(); d.classList.remove('over'); onFiles([...e.dataTransfer.files]); };
}

export async function aiPage(app) {
  app.innerHTML = `<div class="wrap"><div class="kicker">AI · IMAGE → 3D</div><h1>${t('ai')}</h1><p class="muted" style="max-width:70ch">${t('ai_honest')}</p><div id="body"></div></div>`;
  const body = app.querySelector('#body');
  if (!state.user) { body.innerHTML = `<button class="btn" id="li">${t('login')}</button>`; body.querySelector('#li').onclick = () => requireLogin(); return; }
  let prov = { providers: [], default: 'meshy' };
  try { prov = await fn('cs-ai', { action: 'providers' }); } catch (e) { console.warn(e); }
  const items = [];
  body.innerHTML = `
    <div class="card sec" style="margin-bottom:16px">
      <div class="grid2">
        <label>${t('brand')}<input id="b" required></label><label>${t('model')}<input id="m" required></label>
        <label>${t('year')}<input id="y" inputmode="numeric" maxlength="4"></label>
        <label>${t('size')}<select id="sz"><option value="sedan">${t('sedan')}</option><option value="suv">${t('suv')}</option><option value="large">${t('large')}</option></select></label>
        <label>${t('provider')}<select id="pv">${prov.providers.map((p) => `<option value="${p.name}" ${p.name === prov.default ? 'selected' : ''}>${p.name === 'meshy' ? 'Meshy AI' : 'Tripo AI'}${p.configured ? '' : ' — ' + t('awaiting')}</option>`).join('')}</select></label>
      </div>
      <div id="dz"></div><div class="thumbs" id="th"></div>
      <p class="muted small" id="pvnote"></p>
      <div class="row"><button class="btn" id="go">${t('convert')}</button></div>
    </div>
    <h2>${t('status')}</h2><div id="jobs" class="card scroll"></div>`;
  const th = body.querySelector('#th');
  const renderThumbs = () => {
    th.innerHTML = items.map((it, i) => `<figure><img src="${it.url}" alt=""><figcaption>
      <select data-i="${i}">${VIEWS.map((v) => `<option value="${v}" ${v === it.view ? 'selected' : ''}>${viewLabel(v)}</option>`).join('')}</select>
      <span class="small ${it.ok ? 'muted' : ''}" style="${it.ok ? '' : 'color:#ff8a98'}">${esc(it.w ? it.w + '×' + it.h : '')} ${esc(it.msg)}</span>
      <button class="ghost sm" data-del="${i}">${t('delete')}</button></figcaption></figure>`).join('');
  };
  th.onchange = (e) => { const i = e.target.dataset.i; if (i !== undefined) items[i].view = e.target.value; };
  th.onclick = (e) => { const i = e.target.dataset.del; if (i !== undefined) { URL.revokeObjectURL(items[i].url); items.splice(i, 1); renderThumbs(); } };
  dropzone(body.querySelector('#dz'), async (files) => {
    for (const f of files.slice(0, 12 - items.length)) {
      const c = await checkImage(f);
      items.push({ file: f, url: URL.createObjectURL(f), view: guessView(f.name), ...c });
    }
    renderThumbs();
  });
  const pvnote = body.querySelector('#pvnote');
  const notes = { meshy: getLang() === 'ar' ? 'Meshy: من 1 إلى 4 صور خارجية.' : 'Meshy: 1–4 exterior photos.', tripo: getLang() === 'ar' ? 'Tripo: صورة أمامية + صورة واحدة على الأقل (يسار/يمين/خلف).' : 'Tripo: a Front photo plus at least one of Left / Right / Rear.' };
  const pv = body.querySelector('#pv'); const setNote = () => (pvnote.textContent = notes[pv.value] || ''); pv.onchange = setNote; setNote();

  body.querySelector('#go').onclick = (e) => ui.guard(async () => {
    const brand = body.querySelector('#b').value.trim(), model = body.querySelector('#m').value.trim();
    const good = items.filter((i) => i.ok);
    if (!brand || !model) throw new Error(`${t('brand')} / ${t('model')}`);
    if (!good.length) throw new Error(t('upload_title'));
    e.target.disabled = true;
    try {
      const v = await fn('cs-ai', { action: 'create_vehicle', brand, model, year: body.querySelector('#y').value, size_class: body.querySelector('#sz').value });
      const imgs = await uploadImages(v.id, good);
      const job = await fn('cs-ai', { action: 'create_job', vehicle_id: v.id, provider: pv.value, image_ids: imgs.map((i) => i.id) });
      items.length = 0; renderThumbs(); loadJobs();
      ui.toast(job.status === 'awaiting_config' ? t('awaiting') : 'OK', job.status === 'failed');
    } finally { e.target.disabled = false; }
  });

  const jobsEl = body.querySelector('#jobs');
  async function loadJobs() {
    let q = sb.from('cs_ai_jobs').select('*, vehicle:cs_vehicles(brand,model,processing_status)').order('created_at', { ascending: false }).limit(30);
    if (!isAdmin()) q = q.eq('requested_by', state.user.id);
    const { data } = await q;
    jobsEl.innerHTML = (data || []).length ? `<table><thead><tr><th>${t('model')}</th><th>${t('provider')}</th><th>${t('status')}</th><th>${t('progress')}</th><th></th></tr></thead><tbody>${data.map((j) => `
      <tr><td><b>${esc(j.vehicle?.brand)} ${esc(j.vehicle?.model)}</b><div class="muted small">${esc(new Date(j.created_at).toLocaleString())}</div>${j.last_error ? `<div class="small" style="color:#ff8a98">${esc(j.last_error)}</div>` : ''}</td>
      <td>${esc(j.provider)}</td><td>${statusTag(j.status)}${j.status === 'imported' ? ` <span class="tag warn">${esc(j.vehicle?.processing_status)}</span>` : ''}</td><td class="num">${j.progress}%</td>
      <td class="num"><button class="ghost sm" data-r="${j.id}">${t('refresh')}</button></td></tr>`).join('')}</tbody></table>` : `<p class="muted">—</p>`;
  }
  jobsEl.onclick = (e) => { const id = e.target.dataset.r; if (id) ui.guard(async () => { await fn('cs-ai', { action: 'refresh', job_id: id }); await loadJobs(); }); };
  await loadJobs();
  const timer = setInterval(loadJobs, 15000);
  return () => clearInterval(timer);
}

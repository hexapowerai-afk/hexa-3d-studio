// HEXA 3D viewer: GLB/GLTF (Draco, KTX2, Meshopt), PBR studio lighting, shadows, part-aware paint / PPF / tint,
// picking, camera presets, cinematic orbit and fullscreen.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { RGBELoader } from 'three/addons/loaders/RGBELoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { PART } from './parts.js?v=202612022155';

const MOBILE = matchMedia('(max-width: 820px), (pointer: coarse)').matches;
const FORWARD = { '+z': 0, '-z': Math.PI, '+x': -Math.PI / 2, '-x': Math.PI / 2 };

function carbonTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const x = c.getContext('2d');
  for (let i = 0; i < 8; i++) for (let j = 0; j < 8; j++) {
    const g = x.createLinearGradient(i * 16, j * 16, i * 16 + 16, j * 16 + 16);
    const a = (i + j) % 2 ? ['#2a2b2f', '#0c0c0e'] : ['#0c0c0e', '#26272b'];
    g.addColorStop(0, a[0]); g.addColorStop(1, a[1]); x.fillStyle = g; x.fillRect(i * 16, j * 16, 16, 16);
  }
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(24, 24); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export class Viewer {
  constructor(el, opts = {}) {
    this.el = el; this.onPick = opts.onPick || (() => {}); this.onHover = opts.onHover || (() => {});
    const R = this.renderer = new THREE.WebGLRenderer({ antialias: !MOBILE || devicePixelRatio < 2, powerPreference: 'high-performance', preserveDrawingBuffer: true });
    R.setPixelRatio(Math.min(devicePixelRatio, MOBILE ? 1.5 : 2));
    R.toneMapping = THREE.ACESFilmicToneMapping; R.toneMappingExposure = 1.0; R.outputColorSpace = THREE.SRGBColorSpace;
    R.shadowMap.enabled = true; R.shadowMap.type = THREE.PCFSoftShadowMap;
    el.appendChild(R.domElement);
    const S = this.scene = new THREE.Scene();
    S.background = new THREE.Color('#0c0c0e'); S.fog = new THREE.Fog('#0c0c0e', 18, 40);
    this.pmrem = new THREE.PMREMGenerator(R);
    this.studioEnv = this.pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    S.environment = this.studioEnv;
    this.camera = new THREE.PerspectiveCamera(35, 1, 0.05, 200);
    this.camera.position.set(6, 2, 6);
    const C = this.controls = new OrbitControls(this.camera, R.domElement);
    C.enableDamping = true; C.dampingFactor = 0.07; C.minDistance = 2.5; C.maxDistance = 16; C.maxPolarAngle = Math.PI * 0.495;
    C.autoRotateSpeed = 0.8; C.enablePan = false;
    // lights
    S.add(new THREE.HemisphereLight('#dfe6ff', '#1a1412', 0.35));
    const key = this.key = new THREE.DirectionalLight('#ffffff', 2.0);
    key.position.set(4, 9, 5); key.castShadow = true;
    key.shadow.mapSize.set(MOBILE ? 1024 : 2048, MOBILE ? 1024 : 2048);
    Object.assign(key.shadow.camera, { left: -6, right: 6, top: 6, bottom: -6, near: 1, far: 30 });
    key.shadow.bias = -0.0003; key.shadow.normalBias = 0.02; S.add(key);
    const red = new THREE.PointLight('#e0142a', 18, 14, 2); red.position.set(-5, 1.2, -4); S.add(red);
    const rim = new THREE.DirectionalLight('#ffe2c4', 0.8); rim.position.set(-6, 4, -6); S.add(rim);
    // floor
    const floor = new THREE.Mesh(new THREE.CircleGeometry(40, 64), new THREE.MeshStandardMaterial({ color: '#111113', roughness: 0.55, metalness: 0.25 }));
    floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; S.add(floor);
    const ring = new THREE.Mesh(new THREE.RingGeometry(3.9, 3.94, 128), new THREE.MeshBasicMaterial({ color: '#c8102e', transparent: true, opacity: 0.85 }));
    ring.rotation.x = -Math.PI / 2; ring.position.y = 0.002; S.add(ring); this.ring = ring;
    this.carbon = carbonTexture();
    this.root = new THREE.Group(); S.add(this.root);
    this.parts = new Map();   // partKey -> [mesh]
    this.meshes = [];         // { mesh, name, material, part }
    this.paint = { hex: '#b3121f', metalness: 0.5, roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.03, iridescence: 0, envMapIntensity: 1, texture: null };
    this.ppf = { enabled: false, full: false, parts: new Set(), type: 'clear', params: {}, color: null, before: false };
    this.tint = { windows: {}, hex: '#0b0d10', reflectivity: 0.2 };
    this.selection = new Set(); this.hover = null; this.pickMode = false;
    // picking
    this.ray = new THREE.Raycaster(); this.ptr = new THREE.Vector2(); let down = null;
    R.domElement.addEventListener('pointerdown', (e) => { down = [e.clientX, e.clientY]; });
    R.domElement.addEventListener('pointerup', (e) => {
      if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 6) return;
      const hit = this.pick(e); if (hit) this.onPick(hit);
    });
    R.domElement.addEventListener('pointermove', (e) => {
      if (!this.pickMode || e.pointerType !== 'mouse') return;
      const hit = this.pick(e); if (hit?.part !== this.hover) { this.hover = hit?.part || null; this.refreshHighlight(); this.onHover(hit); }
    });
    this.ro = new ResizeObserver(() => this.resize()); this.ro.observe(el);
    this.clock = new THREE.Clock(); this.tweens = [];
    this.visible = true;
    document.addEventListener('visibilitychange', () => { this.visible = !document.hidden; });
    R.setAnimationLoop(() => this.frame());
    this.resize();
  }

  resize() {
    const w = this.el.clientWidth || 1, h = this.el.clientHeight || 1;
    this.renderer.setSize(w, h, false); this.camera.aspect = w / h;
    this.camera.fov = w < h ? 48 : 35; this.camera.updateProjectionMatrix();
  }

  frame() {
    if (!this.visible) return;
    const dt = Math.min(this.clock.getDelta(), 0.05), now = performance.now();
    this.tweens = this.tweens.filter((tw) => tw(now));
    if (this.cine) this.cineStep(dt);
    this.controls.update();
    if (this.pulse) { const k = 0.18 + 0.12 * Math.sin(now / 260); this.pulse.forEach((m) => m.emissiveIntensity = k); }
    this.renderer.render(this.scene, this.camera);
  }

  async setHDRI(url) {
    if (!url) { this.scene.environment = this.studioEnv; return; }
    const tex = await new RGBELoader().loadAsync(url);
    tex.mapping = THREE.EquirectangularReflectionMapping;
    this.scene.environment = this.pmrem.fromEquirectangular(tex).texture; tex.dispose();
  }

  loaders() {
    if (this._gltf) return this._gltf;
    const g = new GLTFLoader();
    const draco = new DRACOLoader(); draco.setDecoderPath('https://www.gstatic.com/draco/versioned/decoders/1.5.6/');
    const ktx2 = new KTX2Loader().setTranscoderPath('https://cdn.jsdelivr.net/npm/three@0.160.0/examples/jsm/libs/basis/').detectSupport(this.renderer);
    g.setDRACOLoader(draco); g.setKTX2Loader(ktx2); g.setMeshoptDecoder(MeshoptDecoder);
    return (this._gltf = g);
  }

  clear() {
    this.root.traverse((o) => { if (o.isMesh) { o.geometry.dispose(); [].concat(o.material).forEach((m) => m.dispose?.()); } });
    this.root.clear(); this.parts.clear(); this.meshes = []; this.selection.clear(); this.pulse = null;
  }

  /** Loads a model. partMap: { meshName: partKey }, materialMap: { paint: [materialName] }, meta: { forward } */
  async load(url, { partMap = {}, materialMap = {}, meta = {}, onProgress } = {}) {
    this.clear();
    const gltf = await this.loaders().loadAsync(url, (e) => onProgress?.(e.total ? e.loaded / e.total : 0));
    const model = gltf.scene || gltf.scenes[0];
    const holder = new THREE.Group(); holder.add(model);
    holder.rotation.y = FORWARD[meta.forward || '+z'] ?? 0;
    holder.updateMatrixWorld(true);
    let box = new THREE.Box3().setFromObject(holder), size = box.getSize(new THREE.Vector3());
    const len = Math.max(size.x, size.z);
    if (len < 1 || len > 12) { const s = 4.6 / len; holder.scale.setScalar(s); holder.updateMatrixWorld(true); }
    box = new THREE.Box3().setFromObject(holder);
    const c = box.getCenter(new THREE.Vector3());
    holder.position.set(-c.x, -box.min.y, -c.z);
    this.root.add(holder); holder.updateMatrixWorld(true);
    this.box = new THREE.Box3().setFromObject(holder); this.size = this.box.getSize(new THREE.Vector3());
    const paintMats = new Set(materialMap.paint || []);
    // three.js strips characters like ':' '.' '/' from node names, so match on the same cleaned form
    const clean = (n) => String(n).replace(/\s/g, '_').replace(/[\[\]\.:\/]/g, '');
    const cleanMap = Object.fromEntries(Object.entries(partMap).map(([k, v]) => [clean(k), v]));
    holder.traverse((o) => {
      if (!o.isMesh) return;
      o.castShadow = true; o.receiveShadow = true;
      const name = meshName(o), matName = [].concat(o.material)[0]?.name || '';
      let part = partMap[name] || cleanMap[clean(name)] || null;
      if (!part && paintMats.has(matName)) part = 'body_other';
      const rec = { mesh: o, name, matName, part, original: o.material };
      this.meshes.push(rec);
      if (part) { if (!this.parts.has(part)) this.parts.set(part, []); this.parts.get(part).push(rec); }
    });
    const r = Math.max(this.size.x, this.size.z) * 0.62 + 0.6;
    this.ring.geometry.dispose(); this.ring.geometry = new THREE.RingGeometry(r, r + 0.04, 128);
    this.controls.minDistance = Math.max(this.size.x, this.size.z) * 0.55; this.controls.maxDistance = Math.max(this.size.x, this.size.z) * 3.6;
    this.applyAll();
    this.view('hero', true);
    return { meshes: this.meshes.map((m) => ({ name: m.name, material: m.matName, part: m.part })), size: this.size, tris: countTris(holder) };
  }

  hasParts() { return [...this.parts.keys()].some((k) => PART[k]?.group === 'body'); }
  hasInterior() { return this.parts.has('interior'); }
  windowsPresent() { return [...this.parts.keys()].filter((k) => PART[k]?.group === 'glass'); }
  bodyParts() { return [...this.parts.keys()].filter((k) => PART[k]?.group === 'body'); }

  // ---------- materials ----------
  makePaint(part) {
    const p = this.paint, prot = this.ppf.enabled && !this.ppf.before && (this.ppf.full || this.ppf.parts.has(part));
    const m = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(p.hex), metalness: p.metalness, roughness: p.roughness,
      clearcoat: p.clearcoat, clearcoatRoughness: p.clearcoatRoughness, envMapIntensity: p.envMapIntensity,
      iridescence: p.iridescence || 0, iridescenceIOR: p.iridescenceIOR || 1.8, iridescenceThicknessRange: [200, 800],
      map: p.texture === 'carbon' ? this.carbon : null,
    });
    if (p.texture === 'carbon') m.color.set('#ffffff').lerp(new THREE.Color(p.hex), 0.25);
    if (prot) {
      const q = this.ppf.params || {};
      if (q.roughness !== undefined) m.roughness = q.roughness;
      if (q.clearcoat !== undefined) m.clearcoat = q.clearcoat;
      if (q.clearcoatRoughness !== undefined) m.clearcoatRoughness = q.clearcoatRoughness;
      if (this.ppf.type === 'colored' && this.ppf.color) m.color.set(this.ppf.color);
      m.sheen = 0.3; m.sheenColor = new THREE.Color('#ffffff'); m.sheenRoughness = 0.4;
    }
    m.emissive = new THREE.Color('#ff1a35'); m.emissiveIntensity = 0;
    m.userData.part = part;
    return m;
  }
  makeGlass(part) {
    const pct = this.tint.windows[part];
    const tinted = pct !== undefined && pct !== null;
    const opacity = tinted ? THREE.MathUtils.clamp(1 - pct / 100, 0.12, 0.96) * 0.92 + 0.06 : 0.22;
    return new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(tinted ? this.tint.hex : '#9fb2bf'), transparent: true, opacity, depthWrite: false,
      metalness: tinted ? 0.2 + this.tint.reflectivity * 0.6 : 0.1, roughness: 0.04, envMapIntensity: 1.4 + (tinted ? this.tint.reflectivity * 2 : 0),
      clearcoat: 1, clearcoatRoughness: 0.02, side: THREE.DoubleSide,
    });
  }
  applyAll() {
    this.pulse = [];
    for (const rec of this.meshes) {
      const P = PART[rec.part];
      let mat = null;
      if (P?.group === 'body' && P.paint !== false) mat = this.makePaint(rec.part);
      else if (P?.group === 'glass') mat = this.makeGlass(rec.part);
      else if (P?.group === 'body' && P.paint === false && this.ppf.enabled) mat = cloneWithEmissive(rec.original); // headlights: PPF highlight only
      else mat = rec.original;
      const old = rec.mesh.material;
      rec.mesh.material = mat;
      if (old !== rec.original && old !== mat) [].concat(old).forEach((m) => m.dispose?.());
    }
    this.refreshHighlight();
  }
  setPaint(p) { Object.assign(this.paint, p); this.applyAll(); }
  setPPF(p) { Object.assign(this.ppf, p); this.applyAll(); }
  setTint(t) { Object.assign(this.tint, t); this.applyAll(); }
  setPickMode(on) { this.pickMode = on; this.hover = null; this.refreshHighlight(); }
  refreshHighlight() {
    const hot = new Set(this.pickMode ? [...this.selection, this.hover].filter(Boolean) : []);
    this.pulse = [];
    for (const rec of this.meshes) {
      const m = rec.mesh.material;
      if (!m || !('emissiveIntensity' in m) || m === rec.original) continue;
      if (hot.has(rec.part)) { m.emissive?.set(rec.part === this.hover && !this.selection.has(rec.part) ? '#ffffff' : '#ff1a35'); this.pulse.push(m); }
      else if (m.userData.baseE) { m.emissive.copy(m.userData.baseE); m.emissiveIntensity = m.userData.baseEI; }
      else m.emissiveIntensity = 0;
    }
  }
  select(parts) { this.selection = new Set(parts); this.refreshHighlight(); }

  pick(e) {
    const r = this.renderer.domElement.getBoundingClientRect();
    this.ptr.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    this.ray.setFromCamera(this.ptr, this.camera);
    const hits = this.ray.intersectObjects(this.meshes.map((m) => m.mesh), false);
    for (const h of hits) {
      const rec = this.meshes.find((m) => m.mesh === h.object);
      if (rec) return { part: rec.part, name: rec.name, point: h.point };
    }
    return null;
  }

  // ---------- cameras ----------
  view(name, instant = false) {
    if (!this.size) return;
    this.cine = false;
    const L = Math.max(this.size.z, 3), W = Math.max(this.size.x, 1.6), H = Math.max(this.size.y, 1.2);
    const d = Math.max(L, W) * 1.25 + 1.6, cy = H * 0.45;
    const P = {
      hero: [[W * 1.05 + 1.2, H * 0.75, L * 0.75 + 1.2], [0, cy, 0]],
      front: [[0, H * 0.6, d], [0, cy, 0]], rear: [[0, H * 0.6, -d], [0, cy, 0]],
      left: [[d, H * 0.55, 0], [0, cy, 0]], right: [[-d, H * 0.55, 0], [0, cy, 0]],
      top: [[0.001, d * 1.25, 0.01], [0, 0, 0]],
      interior: [[W * 0.18, H * 0.72, L * 0.02], [W * 0.18, H * 0.68, L * 0.6]],
    }[name] || null;
    if (!P) return;
    const interior = name === 'interior';
    this.controls.minDistance = interior ? 0.01 : Math.max(this.size.x, this.size.z) * 0.55;
    this.controls.enableZoom = !interior;
    this.tweenTo(new THREE.Vector3(...P[0]), new THREE.Vector3(...P[1]), instant ? 0 : 900);
  }
  tweenTo(pos, target, ms) {
    const p0 = this.camera.position.clone(), t0 = this.controls.target.clone(), start = performance.now();
    if (!ms) { this.camera.position.copy(pos); this.controls.target.copy(target); return; }
    this.tweens.push((now) => {
      const k = Math.min(1, (now - start) / ms), e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
      this.camera.position.lerpVectors(p0, pos, e); this.controls.target.lerpVectors(t0, target, e);
      return k < 1;
    });
  }
  setAutoRotate(on) { this.controls.autoRotate = on; }
  cinematic(on) {
    this.cine = on; this.cineT = 0;
    this.el.classList.toggle('cine', on);
    if (on) this.controls.autoRotate = false;
  }
  cineStep(dt) {
    if (!this.size) return;
    this.cineT += dt;
    const L = Math.max(this.size.z, 3), H = this.size.y, t = this.cineT * 0.16;
    const r = L * (0.95 + 0.35 * Math.sin(t * 0.7));
    this.camera.position.set(Math.cos(t) * r, H * (0.35 + 0.4 * (0.5 + 0.5 * Math.sin(t * 0.9))), Math.sin(t) * r);
    this.controls.target.set(0, H * 0.42, 0);
    this.camera.fov = 28 + 6 * Math.sin(t * 0.5); this.camera.updateProjectionMatrix();
  }
  fullscreen() {
    const el = this.el.closest('.stage') || this.el;
    if (document.fullscreenElement) document.exitFullscreen?.(); else el.requestFullscreen?.().catch(() => {});
  }
  snapshot() { return this.renderer.domElement.toDataURL('image/jpeg', 0.85); }
  dispose() { this.renderer.setAnimationLoop(null); this.ro.disconnect(); this.clear(); this.renderer.dispose(); this.renderer.domElement.remove(); }
}

function meshName(o) {
  // prefer the mesh's own name, fall back to its parent node name
  let n = o.name;
  if (!n || /^mesh_?\d*$/i.test(n)) n = o.parent?.name || n;
  return n || 'mesh_' + o.id;
}
function countTris(root) {
  let n = 0;
  root.traverse((o) => { if (o.isMesh) { const g = o.geometry; n += (g.index ? g.index.count : g.attributes.position.count) / 3; } });
  return Math.round(n);
}
function cloneWithEmissive(m) {
  const c = [].concat(m)[0].clone();
  if (!('emissive' in c)) return c;
  c.userData.baseE = c.emissive.clone(); c.userData.baseEI = c.emissiveIntensity; return c;
}

/** Same interface without rendering: used when the device has no WebGL, so the configurator and quote still work. */
export class NullViewer {
  constructor(el, err) {
    this.el = el; this.error = err; this.parts = new Map(); this.meshes = []; this.controls = { autoRotate: false, enableZoom: false };
    el.innerHTML = `<div style="position:absolute;inset:0;display:grid;place-items:center;text-align:center;padding:24px;color:#9d9a95">
      <div><b style="color:#f4f2ef">3D</b><p>${document.documentElement.lang === 'ar' ? 'جهازك أو متصفحك لا يدعم العرض ثلاثي الأبعاد (WebGL). تقدر تكمل التخصيص وطلب عرض السعر.' : 'This device or browser has no WebGL 3D support. You can still customise and request a quote.'}</p></div></div>`;
  }
  async load(_url, { partMap = {} } = {}) {
    for (const [name, part] of Object.entries(partMap)) { if (!this.parts.has(part)) this.parts.set(part, []); this.parts.get(part).push({ name, part }); }
    return { meshes: Object.entries(partMap).map(([name, part]) => ({ name, material: '', part })), size: { x: 0, y: 0, z: 0 }, tris: 0 };
  }
  hasParts() { return [...this.parts.keys()].some((k) => PART[k]?.group === 'body'); }
  hasInterior() { return false; }
  windowsPresent() { return [...this.parts.keys()].filter((k) => PART[k]?.group === 'glass'); }
  bodyParts() { return [...this.parts.keys()].filter((k) => PART[k]?.group === 'body'); }
  setPaint() {} setPPF() {} setTint() {} setPickMode() {} select() {} refreshHighlight() {} applyAll() {}
  view() {} setAutoRotate() {} cinematic() {} fullscreen() {} setHDRI() {}
  snapshot() { return ''; } dispose() {}
}
export function createViewer(el, opts) {
  try { return new Viewer(el, opts); } catch (e) { console.warn('WebGL unavailable', e); return new NullViewer(el, e); }
}

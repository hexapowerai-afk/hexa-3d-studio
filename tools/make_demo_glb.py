"""Coordinates: +X forward, +Y up, +Z = vehicle right side.
Builds a clearly-labelled HEXA demo sedan GLB with named, separately selectable parts.

It is a generic test asset for the pipeline (part mapping, paint, PPF, tint), not a model of any real vehicle.
Usage: python3 make_demo_glb.py out.glb
"""
import json, math, struct, sys
import numpy as np

L = 2.34
def curve(P):
    P = np.array(P, float)
    def f(x):
        n = len(P)
        if x <= P[0, 0]: return P[0, 1]
        if x >= P[-1, 0]: return P[-1, 1]
        i = int(np.searchsorted(P[:, 0], x) - 1)
        def m(k):
            if k <= 0: return (P[1, 1] - P[0, 1]) / (P[1, 0] - P[0, 0])
            if k >= n - 1: return (P[-1, 1] - P[-2, 1]) / (P[-1, 0] - P[-2, 0])
            return (P[k + 1, 1] - P[k - 1, 1]) / (P[k + 1, 0] - P[k - 1, 0])
        x0, y0 = P[i]; x1, y1 = P[i + 1]; h = x1 - x0; t = (x - x0) / h
        return (2*t**3-3*t**2+1)*y0 + (t**3-2*t**2+t)*h*m(i) + (-2*t**3+3*t**2)*y1 + (t**3-t**2)*h*m(i+1)
    return f

TOP = curve([[-L,.80],[-2.2,.93],[-1.95,.99],[-1.5,1.0],[-1.0,.975],[-.2,.94],[.6,.91],[1.1,.86],[1.6,.8],[2.0,.73],[2.25,.66],[L,.6]])
BOT = curve([[-L,.36],[-2.2,.24],[-1.9,.2],[1.9,.17],[2.2,.2],[L,.32]])
WID = curve([[-L,.82],[-2.0,.9],[-1.45,.935],[-.6,.915],[.4,.915],[1.35,.93],[1.9,.91],[L,.84]])
ROOF = curve([[-1.40,.90],[-1.1,1.12],[-.75,1.34],[-.45,1.425],[.05,1.43],[.38,1.32],[.98,.86]])
NX = 3.4; P2 = 2 / NX; WR = .345; WHEELS = [1.38, -1.44]; RA = .40
sp = lambda v, p: math.copysign(abs(v) ** p, v)

def grid(nS, nR, closed, fn):
    cols = nR if closed else nR + 1
    V = np.array([fn(i / nS, j / nR) for i in range(nS + 1) for j in range(cols)], float)
    F = []
    for i in range(nS):
        for j in range(nR):
            jn = (j + 1) % nR if closed else j + 1
            a, b, c, d = i*cols+j, (i+1)*cols+j, (i+1)*cols+jn, i*cols+jn
            F += [(a, b, c), (a, c, d)]
    return V, np.array(F)

def body_pt(u, v):
    x = -L * math.cos(math.pi * u); d = L - abs(x); r = .32
    f = math.sqrt(max(0, 1 - ((r - d) / r) ** 2)) if d < r else 1
    top, bot = TOP(x), BOT(x); yc = (top + bot) / 2; a = WID(x) * f; b = (top - bot) / 2 * (.5 + .5 * f)
    th = v * 2 * math.pi; c, s = math.cos(th), math.sin(th)
    z = a * sp(c, P2); y = yc + b * sp(s, P2)
    z *= (1 - .12 * s * s) if s > 0 else (1 + .06 * s)
    for xw in WHEELS:
        rr = math.hypot(x - xw, y - WR)
        if rr < RA and abs(z) > .45: z = math.copysign(.5, z)
        elif rr < RA + .05 and abs(z) > .5 * a: z *= 1.018
    return (x, y, z)

def glass_pt(u, v):
    x = -1.40 + u * 2.38; top, bot = TOP(x), BOT(x); yc = (top + bot) / 2; b = (top - bot) / 2; a = WID(x)
    edge = yc + b * (1 - .84 ** NX) ** (1 / NX); wb = .80 * a; wr = .70 * wb; h = max(0, ROOF(x) - edge)
    ph = 1 - 2 * v; ap = abs(ph); sg = 1 if ph >= 0 else -1
    if ap > .35:
        t = (ap - .35) / .65; z = sg * (wr + (wb - wr) * t); y = edge + h * .88 * (1 - t)
    else:
        t = ap / .35; z = sg * wr * t; y = edge + h * (.88 + .12 * (1 - t * t))
    return (x, y, z)

def body_part(c, n):
    x, y, z = c; side = 'r' if z > 0 else 'l'
    if any(math.hypot(x - xw, y - WR) < RA + .02 and abs(z) <= .52 for xw in WHEELS): return 'wheel_well'
    if y < BOT(x) + .075 and abs(z) > .25: return 'trim_lower'
    if x > 1.95 or (x > 1.55 and y < .62 and abs(z) < .75): return 'front_bumper'
    if x < -1.98 and y < .86: return 'rear_bumper'
    if n[1] > .55 and x > .95: return 'hood'
    if n[1] > .55 and x < -1.35: return 'trunk'
    if x > .80: return 'front_fender_' + side
    if x > -.33: return 'door_f' + side
    if x > -1.30: return 'door_r' + side
    return 'rear_fender_' + side

def glass_part(c):
    x, y, z = c
    if abs(z) < .44 and -.85 < x < .22 and y > 1.25: return 'roof'
    if x > .22: return 'glass_windshield'
    if x < -.85 and abs(z) < .5: return 'glass_rear'
    side = 'r' if z > 0 else 'l'
    if x > -.33: return 'glass_f' + side
    return 'glass_r' + side

def split(V, F, classify):
    parts = {}
    tri = V[F]; cen = tri.mean(1)
    nrm = np.cross(tri[:, 1] - tri[:, 0], tri[:, 2] - tri[:, 0]); ln = np.linalg.norm(nrm, axis=1); ok = ln > 1e-12
    nrm[ok] /= ln[ok, None]
    for k in range(len(F)):
        if not ok[k]: continue
        parts.setdefault(classify(cen[k], nrm[k]), []).append(F[k])
    return parts

def normals(V, F):
    N = np.zeros_like(V); t = V[F]
    fn = np.cross(t[:, 1] - t[:, 0], t[:, 2] - t[:, 0])
    for i in range(3): np.add.at(N, F[:, i], fn)
    l = np.linalg.norm(N, axis=1); l[l == 0] = 1
    return N / l[:, None]

def compact(V, N, faces):
    faces = np.array(faces); used, inv = np.unique(faces, return_inverse=True)
    return V[used], N[used], inv.reshape(-1, 3)

def cylinder(r, w, n=48, cap=True):
    V, F = [], []
    for i in range(n):
        a = 2 * math.pi * i / n
        V += [(r * math.cos(a), r * math.sin(a), -w / 2), (r * math.cos(a), r * math.sin(a), w / 2)]
    for i in range(n):
        j = (i + 1) % n; F += [(2*i, 2*j, 2*j+1), (2*i, 2*j+1, 2*i+1)]
    if cap:
        c0 = len(V); V += [(0, 0, -w / 2), (0, 0, w / 2)]
        for i in range(n):
            j = (i + 1) % n; F += [(c0, 2*j, 2*i), (c0 + 1, 2*i + 1, 2*j + 1)]
    V = np.array(V, float); F = np.array(F)
    return V, F

def torus_tire(R=.345, r=.12, w=.245, n=64, m=16):
    V, F = [], []
    for i in range(n):
        a = 2 * math.pi * i / n
        for j in range(m):
            b = 2 * math.pi * j / m
            rad = R - r + r * math.cos(b) * 1.0
            V.append((rad * math.cos(a), rad * math.sin(a), (w / 2) * math.sin(b)))
    for i in range(n):
        for j in range(m):
            a0 = i * m + j; a1 = ((i + 1) % n) * m + j; b0 = i * m + (j + 1) % m; b1 = ((i + 1) % n) * m + (j + 1) % m
            F += [(a0, a1, b1), (a0, b1, b0)]
    return np.array(V, float), np.array(F)

# ---------- build meshes ----------
meshes = []  # (name, material, V, N, F)
Vb, Fb = grid(240, 144, True, body_pt); Nb = normals(Vb, Fb)
for name, fs in split(Vb, Fb, body_part).items():
    v, n, f = compact(Vb, Nb, fs)
    mat = 'black_trim' if name in ('wheel_well', 'trim_lower') else 'paint'
    meshes.append((name, mat, v, n, f))
Vg, Fg = grid(140, 80, False, glass_pt); Ng = normals(Vg, Fg)
for name, fs in split(Vg, Fg, lambda c, n: glass_part(c)).items():
    v, n, f = compact(Vg, Ng, fs)
    meshes.append((name, 'paint' if name == 'roof' else 'glass', v, n, f))
for xw in WHEELS:
    for sg in (1, -1):
        tag = ('f' if xw > 0 else 'r') + ('r' if sg > 0 else 'l')
        tv, tf = torus_tire(); tv = tv + [xw, WR, .775 * sg]
        meshes.append(('tire_' + tag, 'tire', tv, normals(tv, tf), tf))
        rv, rf = cylinder(.235, .19); rv = rv + [xw, WR, .775 * sg]
        meshes.append(('rim_' + tag, 'rim', rv, normals(rv, rf), rf))
        cv, cf = cylinder(.05, .08, 16); cv = cv * [1.0, 1.7, 1] + [xw + (-.12 if xw > 0 else .12), WR + .1, .7 * sg]
        meshes.append(('caliper_' + tag, 'caliper', cv, normals(cv, cf), cf))
for sg in (1, -1):
    mv, mf = cylinder(.07, .14, 20); mv = mv * [1.3, 1, 1] + [.72, .98, 1.0 * sg]
    meshes.append(('mirror_' + ('r' if sg > 0 else 'l'), 'paint', mv, normals(mv, mf), mf))
    hv, hf = cylinder(.045, .02, 16); hv = hv * [3, 1, 1] + [2.2, .64, .62 * sg]
    meshes.append(('headlight_' + ('r' if sg > 0 else 'l'), 'light', hv, normals(hv, hf), hf))
    lv, lf = cylinder(.04, .02, 16); lv = lv * [1, 1, 5] + [-2.28, .86, .6 * sg]
    meshes.append(('taillight_' + ('r' if sg > 0 else 'l'), 'taillight', lv, normals(lv, lf), lf))

MATS = {
    'paint': {"pbrMetallicRoughness": {"baseColorFactor": [.55, .02, .04, 1], "metallicFactor": .5, "roughnessFactor": .3}},
    'glass': {"pbrMetallicRoughness": {"baseColorFactor": [.02, .03, .035, .55], "metallicFactor": .1, "roughnessFactor": .05}, "alphaMode": "BLEND", "doubleSided": True},
    'black_trim': {"pbrMetallicRoughness": {"baseColorFactor": [.01, .01, .012, 1], "metallicFactor": .2, "roughnessFactor": .5}},
    'tire': {"pbrMetallicRoughness": {"baseColorFactor": [.02, .02, .02, 1], "metallicFactor": 0, "roughnessFactor": .9}},
    'rim': {"pbrMetallicRoughness": {"baseColorFactor": [.08, .08, .09, 1], "metallicFactor": .9, "roughnessFactor": .3}},
    'caliper': {"pbrMetallicRoughness": {"baseColorFactor": [.9, .6, .02, 1], "metallicFactor": .1, "roughnessFactor": .35}},
    'light': {"pbrMetallicRoughness": {"baseColorFactor": [.9, .92, 1, 1], "metallicFactor": .1, "roughnessFactor": .1}, "emissiveFactor": [.9, .92, 1]},
    'taillight': {"pbrMetallicRoughness": {"baseColorFactor": [.6, 0, 0, 1], "metallicFactor": .1, "roughnessFactor": .1}, "emissiveFactor": [.8, 0, 0]},
}
mat_names = list(MATS)
gl = {"asset": {"version": "2.0", "generator": "HEXA demo sedan generator", "extras": {"note": "HEXA demo test model - not a real vehicle"}},
      "scene": 0, "scenes": [{"nodes": []}], "nodes": [], "meshes": [], "materials": [], "accessors": [], "bufferViews": [], "buffers": []}
for k in mat_names: gl["materials"].append({"name": k, **MATS[k]})
blob = bytearray()
def add_view(data, target):
    while len(blob) % 4: blob.append(0)
    off = len(blob); blob.extend(data)
    gl["bufferViews"].append({"buffer": 0, "byteOffset": off, "byteLength": len(data), "target": target})
    return len(gl["bufferViews"]) - 1
for name, mat, V, N, F in meshes:
    V = V.astype(np.float32); N = N.astype(np.float32); F = F.astype(np.uint32)
    pv = add_view(V.tobytes(), 34962); nv = add_view(N.tobytes(), 34962); iv = add_view(F.tobytes(), 34963)
    a0 = len(gl["accessors"])
    gl["accessors"] += [
        {"bufferView": pv, "componentType": 5126, "count": len(V), "type": "VEC3", "min": V.min(0).tolist(), "max": V.max(0).tolist()},
        {"bufferView": nv, "componentType": 5126, "count": len(N), "type": "VEC3"},
        {"bufferView": iv, "componentType": 5125, "count": F.size, "type": "SCALAR"}]
    gl["meshes"].append({"name": name, "primitives": [{"attributes": {"POSITION": a0, "NORMAL": a0 + 1}, "indices": a0 + 2, "material": mat_names.index(mat)}]})
    gl["nodes"].append({"name": name, "mesh": len(gl["meshes"]) - 1})
    gl["scenes"][0]["nodes"].append(len(gl["nodes"]) - 1)
while len(blob) % 4: blob.append(0)
gl["buffers"].append({"byteLength": len(blob)})
js = json.dumps(gl, separators=(",", ":")).encode()
while len(js) % 4: js += b" "
out = struct.pack("<III", 0x46546C67, 2, 12 + 8 + len(js) + 8 + len(blob)) + struct.pack("<II", len(js), 0x4E4F534A) + js + struct.pack("<II", len(blob), 0x004E4942) + bytes(blob)
open(sys.argv[1] if len(sys.argv) > 1 else "demo.glb", "wb").write(out)
print(len(out), "bytes;", len(meshes), "meshes:", sorted({m[0] for m in meshes}))

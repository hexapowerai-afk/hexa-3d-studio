"""Minimal OBJ(+MTL) -> flat GLB: one node per (object/group, material), triangulated, flat normals when missing.
Usage: python3 obj2glb.py in.obj out.glb"""
import json, os, struct, sys, re
import numpy as np

src, dst = sys.argv[1], sys.argv[2]
V, VT, VN = [], [], []
groups = {}  # (obj, mtl) -> list of faces [(v,vt,vn)*3]
mtllib, cur_o, cur_m = None, "part", "default"
for line in open(src, encoding="utf-8", errors="replace"):
    p = line.split()
    if not p: continue
    t = p[0]
    if t == "v": V.append([float(x) for x in p[1:4]])
    elif t == "vt": VT.append([float(x) for x in p[1:3]])
    elif t == "vn": VN.append([float(x) for x in p[1:4]])
    elif t in ("o", "g"): cur_o = " ".join(p[1:]) or cur_o
    elif t == "usemtl": cur_m = " ".join(p[1:])
    elif t == "mtllib": mtllib = " ".join(p[1:])
    elif t == "f":
        idx = []
        for c in p[1:]:
            s = (c.split("/") + ["", ""])[:3]
            f = lambda x, n: (int(x) - 1 if int(x) > 0 else n + int(x)) if x else -1
            idx.append((f(s[0], len(V)), f(s[1], len(VT)), f(s[2], len(VN))))
        g = groups.setdefault((cur_o, cur_m), [])
        for k in range(1, len(idx) - 1): g.append((idx[0], idx[k], idx[k + 1]))
V = np.array(V, float); VT = np.array(VT, float) if VT else None; VN = np.array(VN, float) if VN else None

mtl = {}
if mtllib and os.path.exists(os.path.join(os.path.dirname(src), mtllib)):
    cur = None
    for line in open(os.path.join(os.path.dirname(src), mtllib), encoding="utf-8", errors="replace"):
        p = line.split()
        if not p: continue
        if p[0] == "newmtl": cur = " ".join(p[1:]); mtl[cur] = {}
        elif cur and p[0] in ("Kd", "d", "Tr", "map_Kd"): mtl[cur][p[0]] = p[1:]

gl = {"asset": {"version": "2.0", "generator": "HEXA obj2glb"}, "scene": 0, "scenes": [{"nodes": []}], "nodes": [], "meshes": [], "materials": [], "accessors": [], "bufferViews": [], "buffers": []}
blob = bytearray()
def put(arr, typ, target=34962, mm=False):
    while len(blob) % 4: blob.append(0)
    off = len(blob); blob.extend(arr.tobytes())
    gl["bufferViews"].append({"buffer": 0, "byteOffset": off, "byteLength": arr.nbytes, "target": target})
    a = {"bufferView": len(gl["bufferViews"]) - 1, "componentType": 5126 if arr.dtype == np.float32 else 5125, "count": int(len(arr)), "type": typ}
    if mm: a["min"] = arr.min(0).tolist(); a["max"] = arr.max(0).tolist()
    gl["accessors"].append(a); return len(gl["accessors"]) - 1
mat_ix = {}
def material(name):
    if name in mat_ix: return mat_ix[name]
    m = mtl.get(name, {}); kd = [float(x) for x in m.get("Kd", [0.7, 0.7, 0.7])][:3]
    op = float(m["d"][0]) if "d" in m else (1 - float(m["Tr"][0]) if "Tr" in m else 1.0)
    low = name.lower()
    if any(k in low for k in ("glass", "window", "vidrio", "windshield")) and op > 0.9: op = 0.35
    mm = {"name": name, "pbrMetallicRoughness": {"baseColorFactor": kd + [op], "metallicFactor": 0.0, "roughnessFactor": 0.5}, "doubleSided": True}
    if op < 0.99: mm["alphaMode"] = "BLEND"
    gl["materials"].append(mm); mat_ix[name] = len(gl["materials"]) - 1; return mat_ix[name]
clean = lambda s: re.sub(r"[^\w-]+", "_", s).strip("_")[:60] or "part"
used = {}
for (o, m), faces in groups.items():
    F = np.array(faces)  # (n,3,3)
    P = V[F[:, :, 0]].reshape(-1, 3)
    if VN is not None and (F[:, :, 2] >= 0).all(): N = VN[F[:, :, 2]].reshape(-1, 3)
    else:
        t = V[F[:, :, 0]]; fn = np.cross(t[:, 1] - t[:, 0], t[:, 2] - t[:, 0]); ln = np.linalg.norm(fn, axis=1, keepdims=True); ln[ln == 0] = 1
        N = np.repeat(fn / ln, 3, axis=0)
    attrs = {"POSITION": put(P.astype(np.float32), "VEC3", mm=True), "NORMAL": put(N.astype(np.float32), "VEC3")}
    if VT is not None and (F[:, :, 1] >= 0).all():
        uv = VT[F[:, :, 1]].reshape(-1, 2).copy(); uv[:, 1] = 1 - uv[:, 1]; attrs["TEXCOORD_0"] = put(uv.astype(np.float32), "VEC2")
    pr = {"attributes": attrs, "indices": put(np.arange(len(P), dtype=np.uint32), "SCALAR", 34963), "material": material(m)}
    base = f"{clean(o)}__{clean(m)}"; used[base] = used.get(base, -1) + 1
    name = base if used[base] == 0 else f"{base}_{used[base]}"
    gl["meshes"].append({"name": name, "primitives": [pr]}); gl["nodes"].append({"name": name, "mesh": len(gl["meshes"]) - 1}); gl["scenes"][0]["nodes"].append(len(gl["nodes"]) - 1)
while len(blob) % 4: blob.append(0)
gl["buffers"].append({"byteLength": len(blob)})
js = json.dumps(gl, separators=(",", ":")).encode()
while len(js) % 4: js += b" "
open(dst, "wb").write(struct.pack("<III", 0x46546C67, 2, 28 + len(js) + len(blob)) + struct.pack("<II", len(js), 0x4E4F534A) + js + struct.pack("<II", len(blob), 0x004E4942) + bytes(blob))
print(dst, len(gl["nodes"]), "nodes", len(gl["materials"]), "materials", f"{(28 + len(js) + len(blob)) / 1e6:.1f}MB", "size", (V.max(0) - V.min(0)).round(2).tolist())
print("MATS", list(mat_ix)[:60])

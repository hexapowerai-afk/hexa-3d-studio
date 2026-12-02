"""Splits paint and glass meshes of a (flat, one-primitive-per-node) GLB into approximate semantic parts by region,
and writes the part map used by HEXA 3D Car Studio.

Usage: python3 split_parts.py in.glb out.glb map.json --forward +z --paint mat1,mat2 --glass g1,g2
       [--tail m] [--head m] [--interior m1,m2] [--tire m] [--rim m]
Matching is case-insensitive substring on material names. The split is geometric and approximate (documented).
"""
import argparse, json, struct
import numpy as np

ap = argparse.ArgumentParser()
ap.add_argument("inp"); ap.add_argument("out"); ap.add_argument("mapjson")
ap.add_argument("--forward", default="+z")
for k in ("paint", "glass", "tail", "head", "interior", "tire", "rim", "caliper", "exclude"): ap.add_argument("--" + k, default="")
a = ap.parse_args()
lst = lambda s: [x.strip().lower() for x in s.split(",") if x.strip()]
R = {k: lst(getattr(a, k)) for k in ("paint", "glass", "tail", "head", "interior", "tire", "rim", "caliper", "exclude")}

d = open(a.inp, "rb").read()
jl = struct.unpack_from("<I", d, 12)[0]; j = json.loads(d[20:20 + jl]); B = d[20 + jl + 8:]
def acc(i):
    x = j["accessors"][i]; v = j["bufferViews"][x["bufferView"]]
    dt = {5126: np.float32, 5125: np.uint32, 5123: np.uint16}[x["componentType"]]
    n = {"SCALAR": 1, "VEC2": 2, "VEC3": 3}[x["type"]]
    arr = np.frombuffer(B, dt, x["count"] * n, v.get("byteOffset", 0) + x.get("byteOffset", 0))
    return arr.reshape(-1, n) if n > 1 else arr
mats = [m.get("name", "").lower() for m in j["materials"]]
def role(mi):
    nm = mats[mi] if mi is not None else ""
    for k in ("exclude", "tail", "head", "glass", "interior", "tire", "caliper", "rim", "paint"):
        if any(s in nm for s in R[k]): return k
    return None

# car frame: forward axis -> (u along length, s side sign for "left")
ax = {"+z": (2, 1), "-z": (2, -1), "+x": (0, 1), "-x": (0, -1)}[a.forward]
fa, fs = ax; sa = 0 if fa == 2 else 2
# left = up x forward ; with up=+Y: forward +z -> left +x ; forward +x -> left -z
left_sign = fs if fa == 2 else -fs
allp = []
for n in j["nodes"]:
    if "mesh" in n:
        p = acc(j["meshes"][n["mesh"]]["primitives"][0]["attributes"]["POSITION"]); allp.append([p.min(0), p.max(0)])
lo = np.min([x[0] for x in allp], 0); hi = np.max([x[1] for x in allp], 0); size = hi - lo

def body_part(c, nr):
    u = (c[fa] - lo[fa]) / size[fa]; u = u if fs > 0 else 1 - u          # 0 rear .. 1 front
    h = (c[1] - lo[1]) / size[1]
    side = "l" if (c[sa] - (lo[sa] + hi[sa]) / 2) * left_sign > 0 else "r"
    up = nr[1]; lat = abs(nr[sa])
    if u > 0.86 and h < 0.55 and up < 0.6: return "front_bumper"
    if u < 0.09 and h < 0.6 and up < 0.6: return "rear_bumper"
    if up > 0.45:
        if u > 0.62: return "hood"
        if u < 0.22: return "trunk"
        if h > 0.72: return "roof"
    if lat > 0.35:
        if u > 0.66: return "front_fender_" + side
        if u > 0.47: return "door_f" + side
        if u > 0.27: return "door_r" + side
        return "rear_fender_" + side
    if u < 0.22 and h > 0.45: return "trunk"
    return "body_other"
def glass_part(c, nr):
    u = (c[fa] - lo[fa]) / size[fa]; u = u if fs > 0 else 1 - u
    side = "l" if (c[sa] - (lo[sa] + hi[sa]) / 2) * left_sign > 0 else "r"
    fwd = nr[fa] * fs
    if abs(nr[sa]) < 0.45:
        if fwd > 0.2 or (u > 0.55 and nr[1] > 0.5 and fwd >= 0): return "glass_windshield"
        if fwd < -0.2 or u < 0.45: return "glass_rear"
        return "glass_roof"
    return ("glass_f" if u > 0.5 else "glass_r") + side

new_nodes, new_meshes, acc_out, views, blob = [], [], [], [], bytearray()
def put(arr, typ, target=34962, mm=False):
    while len(blob) % 4: blob.append(0)
    off = len(blob); blob.extend(arr.tobytes())
    views.append({"buffer": 0, "byteOffset": off, "byteLength": arr.nbytes, "target": target})
    x = {"bufferView": len(views) - 1, "componentType": 5126 if arr.dtype == np.float32 else 5125, "count": int(len(arr)), "type": typ}
    if mm: x["min"] = arr.min(0).tolist(); x["max"] = arr.max(0).tolist()
    acc_out.append(x); return len(acc_out) - 1
pmap, counts = {}, {}
def emit(name, node, prim, P, N, T, idx, part):
    used = np.unique(idx); rm = -np.ones(len(P), np.int64); rm[used] = np.arange(len(used))
    attrs = {"POSITION": put(P[used].astype(np.float32), "VEC3", mm=True)}
    if N is not None: attrs["NORMAL"] = put(N[used].astype(np.float32), "VEC3")
    if T is not None: attrs["TEXCOORD_0"] = put(T[used].astype(np.float32), "VEC2")
    pr = {"attributes": attrs, "indices": put(rm[idx].astype(np.uint32).ravel(), "SCALAR", 34963)}
    if "material" in prim: pr["material"] = prim["material"]
    nm = name
    if nm in counts: counts[nm] += 1; nm = f"{nm}_{counts[nm]}"
    else: counts[nm] = 0
    new_meshes.append({"name": nm, "primitives": [pr]})
    nd = {"name": nm, "mesh": len(new_meshes) - 1}
    for k in ("scale", "translation", "rotation"):
        if k in node: nd[k] = node[k]
    new_nodes.append(nd)
    if part: pmap[nm] = part

ROLE_PART = {"tail": "taillights", "interior": "interior", "tire": "tire", "rim": "rim", "caliper": "caliper"}
for n in j["nodes"]:
    if "mesh" not in n: continue
    prim = j["meshes"][n["mesh"]]["primitives"][0]
    P = acc(prim["attributes"]["POSITION"]).astype(np.float64)
    N = acc(prim["attributes"]["NORMAL"]).astype(np.float64) if "NORMAL" in prim["attributes"] else None
    T = acc(prim["attributes"]["TEXCOORD_0"]).astype(np.float64) if "TEXCOORD_0" in prim["attributes"] else None
    idx = acc(prim["indices"]).astype(np.int64).reshape(-1, 3)
    r = role(prim.get("material"))
    if r in ("paint", "glass", "head"):
        tri = P[idx]; c = tri.mean(1)
        fn = np.cross(tri[:, 1] - tri[:, 0], tri[:, 2] - tri[:, 0]); ln = np.linalg.norm(fn, axis=1); ln[ln == 0] = 1; fn /= ln[:, None]
        if r == "head":
            labels = np.array(["headlight_" + ("l" if (ci[sa] - (lo[sa] + hi[sa]) / 2) * left_sign > 0 else "r") for ci in c])
        else:
            f = body_part if r == "paint" else glass_part
            labels = np.array([f(ci, ni) for ci, ni in zip(c, fn)])
        for lab in np.unique(labels):
            emit(f"{n['name']}__{lab}", n, prim, P, N, T, idx[labels == lab], lab)
    else:
        emit(n["name"], n, prim, P, N, T, idx, ROLE_PART.get(r))

# images/textures keep their original buffer views
for im in j.get("images", []):
    v = j["bufferViews"][im["bufferView"]]; raw = B[v.get("byteOffset", 0):v.get("byteOffset", 0) + v["byteLength"]]
    while len(blob) % 4: blob.append(0)
    off = len(blob); blob.extend(raw); views.append({"buffer": 0, "byteOffset": off, "byteLength": len(raw)}); im["bufferView"] = len(views) - 1
while len(blob) % 4: blob.append(0)
j.update(nodes=new_nodes, meshes=new_meshes, accessors=acc_out, bufferViews=views, buffers=[{"byteLength": len(blob)}])
j["scenes"] = [{"nodes": list(range(len(new_nodes)))}]
js = json.dumps(j, separators=(",", ":")).encode()
while len(js) % 4: js += b" "
open(a.out, "wb").write(struct.pack("<III", 0x46546C67, 2, 28 + len(js) + len(blob)) + struct.pack("<II", len(js), 0x4E4F534A) + js + struct.pack("<II", len(blob), 0x004E4942) + bytes(blob))
json.dump(pmap, open(a.mapjson, "w"))
from collections import Counter
print(a.out, f"{(28 + len(js) + len(blob)) / 1e6:.1f}MB", dict(Counter(pmap.values())))

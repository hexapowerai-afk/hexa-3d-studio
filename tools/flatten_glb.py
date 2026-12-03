"""Bakes node transforms of any GLB into a flat GLB: one node per primitive, positions/normals in world space.
Node names become "<node>__<material>" (made unique) so split_parts.py and the part mapper can work on them.
Keeps materials (including extensions), textures and images. Handles interleaved and uint8/16/32 indices.
Usage: python3 flatten_glb.py in.glb out.glb [zup]"""
import json, struct, sys, re
import numpy as np

d = open(sys.argv[1], "rb").read()
jl = struct.unpack_from("<I", d, 12)[0]; j = json.loads(d[20:20 + jl]); B = d[20 + jl + 8:20 + jl + 8 + struct.unpack_from("<I", d, 20 + jl)[0]]
CT = {5126: np.float32, 5125: np.uint32, 5123: np.uint16, 5121: np.uint8, 5122: np.int16, 5120: np.int8}
NC = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4}
def acc(i):
    a = j["accessors"][i]; n = NC[a["type"]]; dt = np.dtype(CT[a["componentType"]]); cnt = a["count"]
    if "bufferView" not in a: return np.zeros((cnt, n) if n > 1 else cnt, dt)
    v = j["bufferViews"][a["bufferView"]]; off = v.get("byteOffset", 0) + a.get("byteOffset", 0)
    stride = v.get("byteStride") or n * dt.itemsize
    raw = np.frombuffer(B, np.uint8, (cnt - 1) * stride + n * dt.itemsize, off)
    rows = np.lib.stride_tricks.as_strided(raw, (cnt, n * dt.itemsize), (stride, 1)).copy()
    out = rows.view(dt).reshape(cnt, n).astype(np.float64 if dt.kind == "f" else np.int64)
    if a.get("normalized") and dt.kind != "f":
        out = out / float(np.iinfo(dt).max)
    return out if n > 1 else out[:, 0]
def local(n):
    if "matrix" in n: return np.array(n["matrix"], float).reshape(4, 4).T
    M = np.eye(4); x, y, z, w = n.get("rotation", [0, 0, 0, 1]); s = n.get("scale", [1, 1, 1])
    R = np.array([[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)], [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)], [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]])
    M[:3, :3] = R @ np.diag(s); M[:3, 3] = n.get("translation", [0, 0, 0]); return M

blob = bytearray(); views, accs, nodes, meshes, used = [], [], [], [], {}
def put(arr, typ, target=34962, mm=False):
    while len(blob) % 4: blob.append(0)
    off = len(blob); blob.extend(arr.tobytes())
    views.append({"buffer": 0, "byteOffset": off, "byteLength": arr.nbytes, **({"target": target} if target else {})})
    x = {"bufferView": len(views) - 1, "componentType": 5126 if arr.dtype == np.float32 else 5125, "count": int(len(arr)), "type": typ}
    if mm: x["min"] = arr.min(0).tolist(); x["max"] = arr.max(0).tolist()
    accs.append(x); return len(accs) - 1
mats = j.get("materials", [])
clean = lambda s: re.sub(r"[^\w-]+", "_", s or "").strip("_")[:60] or "part"
def walk(i, P):
    n = j["nodes"][i]; W = P @ local(n)
    if "mesh" in n:
        m = j["meshes"][n["mesh"]]
        for k, p in enumerate(m["primitives"]):
            if p.get("mode", 4) != 4 or "POSITION" not in p["attributes"]: continue
            if abs(np.linalg.det(W[:3, :3])) < 1e-12: continue   # zero-scaled (hidden) node
            pos = acc(p["attributes"]["POSITION"]); pos = pos @ W[:3, :3].T + W[:3, 3]
            idx = acc(p["indices"]).astype(np.int64) if "indices" in p else np.arange(len(pos))
            idx = idx.reshape(-1, 3)
            if np.linalg.det(W[:3, :3]) < 0: idx = idx[:, [0, 2, 1]]
            cols = {"POSITION": pos}
            if "NORMAL" in p["attributes"]:
                nr = acc(p["attributes"]["NORMAL"]) @ np.linalg.inv(W[:3, :3]).T
                ln = np.linalg.norm(nr, axis=1, keepdims=True); ln[ln == 0] = 1
                cols["NORMAL"] = nr / ln
            for t in ("TEXCOORD_0", "TEXCOORD_1"):
                if t in p["attributes"]: cols[t] = acc(p["attributes"][t])
            # weld identical vertices (converted FBX/OBJ data is often one vertex per corner)
            key = np.concatenate([np.round(cols["POSITION"] * 1e5), *([np.round(cols["NORMAL"] * 1e3)] if "NORMAL" in cols else []),
                                  *[np.round(cols[t] * 1e5) for t in ("TEXCOORD_0", "TEXCOORD_1") if t in cols]], axis=1)
            _, first, inv = np.unique(key, axis=0, return_index=True, return_inverse=True)
            idx = inv.reshape(-1)[idx]
            cols = {k: v[first] for k, v in cols.items()}
            attrs = {"POSITION": put(cols["POSITION"].astype(np.float32), "VEC3", mm=True)}
            if "NORMAL" in cols: attrs["NORMAL"] = put(cols["NORMAL"].astype(np.float32), "VEC3")
            for t in ("TEXCOORD_0", "TEXCOORD_1"):
                if t in cols: attrs[t] = put(cols[t].astype(np.float32), "VEC2")
            pr = {"attributes": attrs, "indices": put(idx.astype(np.uint32).ravel(), "SCALAR", 34963)}
            if "material" in p: pr["material"] = p["material"]
            mname = mats[p["material"]].get("name", "") if "material" in p else ""
            base = f"{clean(n.get('name') or m.get('name'))}__{clean(mname)}"
            used[base] = used.get(base, -1) + 1
            name = base if used[base] == 0 else f"{base}_{used[base]}"
            meshes.append({"name": name, "primitives": [pr]}); nodes.append({"name": name, "mesh": len(meshes) - 1})
    for c in n.get("children", []): walk(c, W)
ROOT = np.eye(4)
if len(sys.argv) > 3 and sys.argv[3] == "zup":  # Z-up source -> glTF Y-up
    ROOT[:3, :3] = np.array([[1, 0, 0], [0, 0, 1], [0, -1, 0]], float)
for r in j["scenes"][j.get("scene", 0)]["nodes"]: walk(r, ROOT)
for im in j.get("images", []):
    if "bufferView" not in im: continue
    v = j["bufferViews"][im["bufferView"]]; raw = B[v.get("byteOffset", 0):v.get("byteOffset", 0) + v["byteLength"]]
    while len(blob) % 4: blob.append(0)
    off = len(blob); blob.extend(raw); views.append({"buffer": 0, "byteOffset": off, "byteLength": len(raw)}); im["bufferView"] = len(views) - 1
while len(blob) % 4: blob.append(0)
for k in ("animations", "skins", "cameras"): j.pop(k, None)
j.update(nodes=nodes, meshes=meshes, accessors=accs, bufferViews=views, buffers=[{"byteLength": len(blob)}], scenes=[{"nodes": list(range(len(nodes)))}], scene=0)
j["extensionsRequired"] = [e for e in j.get("extensionsRequired", []) if e not in ("KHR_draco_mesh_compression", "EXT_meshopt_compression", "KHR_mesh_quantization")]
if not j["extensionsRequired"]: j.pop("extensionsRequired")
js = json.dumps(j, separators=(",", ":")).encode()
while len(js) % 4: js += b" "
open(sys.argv[2], "wb").write(struct.pack("<III", 0x46546C67, 2, 28 + len(js) + len(blob)) + struct.pack("<II", len(js), 0x4E4F534A) + js + struct.pack("<II", len(blob), 0x004E4942) + bytes(blob))
print(sys.argv[2], len(nodes), "nodes", f"{(28 + len(js) + len(blob)) / 1e6:.1f}MB")

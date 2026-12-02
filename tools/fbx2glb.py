"""Minimal binary-FBX (7.x) -> GLB converter for HEXA 3D Car Studio vehicle assets.

Bakes world transforms into vertices, triangulates polygons, keeps normals, first UV set, per-polygon materials,
base-color and normal-map textures (embedded). One glTF node per (model, material) so parts can be mapped by name.
Usage: python3 fbx2glb.py in.fbx out.glb [texture_dir ...]
"""
import json, math, os, struct, sys, zlib
import numpy as np

# ---------------- FBX binary reader ----------------
class Node:
    __slots__ = ("name", "props", "children")
    def __init__(s, name, props, children): s.name, s.props, s.children = name, props, children
    def find(s, name):
        for c in s.children:
            if c.name == name: return c
        return None
    def findall(s, name): return [c for c in s.children if c.name == name]

def read_fbx(path):
    data = open(path, "rb").read()
    if not data.startswith(b"Kaydara FBX Binary"): raise ValueError("not a binary FBX")
    ver = struct.unpack_from("<I", data, 23)[0]
    wide = ver >= 7500
    def prop(o):
        t = chr(data[o]); o += 1
        if t == "Y": return struct.unpack_from("<h", data, o)[0], o + 2
        if t == "C": return bool(data[o]), o + 1
        if t == "I": return struct.unpack_from("<i", data, o)[0], o + 4
        if t == "F": return struct.unpack_from("<f", data, o)[0], o + 4
        if t == "D": return struct.unpack_from("<d", data, o)[0], o + 8
        if t == "L": return struct.unpack_from("<q", data, o)[0], o + 8
        if t in "fdlib":
            n, enc, clen = struct.unpack_from("<III", data, o); o += 12
            raw = data[o:o + clen]; o += clen
            if enc == 1: raw = zlib.decompress(raw)
            dt = {"f": "<f4", "d": "<f8", "l": "<i8", "i": "<i4", "b": "u1"}[t]
            return np.frombuffer(raw, dtype=dt, count=n), o
        if t in "SR":
            n = struct.unpack_from("<I", data, o)[0]; o += 4
            raw = data[o:o + n]; o += n
            return (raw.decode("utf-8", "replace") if t == "S" else raw), o
        raise ValueError("bad prop type %r" % t)
    def node(o):
        if wide: end, nprops, plen = struct.unpack_from("<QQQ", data, o); o += 24
        else: end, nprops, plen = struct.unpack_from("<III", data, o); o += 12
        nlen = data[o]; o += 1
        if end == 0: return None, o
        name = data[o:o + nlen].decode("ascii", "replace"); o += nlen
        props = []
        for _ in range(nprops):
            v, o = prop(o); props.append(v)
        kids = []
        while o < end:
            k, o = node(o)
            if k is None: break
            kids.append(k)
        return Node(name, props, kids), end
    o, top = 27, []
    while o < len(data) - 200:
        n, o2 = node(o)
        if n is None: break
        top.append(n); o = o2
    return Node("root", [], top), ver

def p70(n):
    out = {}
    P = n.find("Properties70")
    if P:
        for p in P.findall("P"): out[p.props[0]] = p.props[4:]
    return out

# ---------------- math ----------------
def euler(rx, ry, rz, order=0):
    x, y, z = map(math.radians, (rx, ry, rz))
    cx, sx, cy, sy, cz, sz = math.cos(x), math.sin(x), math.cos(y), math.sin(y), math.cos(z), math.sin(z)
    X = np.array([[1, 0, 0], [0, cx, -sx], [0, sx, cx]]); Y = np.array([[cy, 0, sy], [0, 1, 0], [-sy, 0, cy]]); Z = np.array([[cz, -sz, 0], [sz, cz, 0], [0, 0, 1]])
    seq = {0: Z @ Y @ X, 1: Y @ Z @ X, 2: Z @ X @ Y, 3: X @ Z @ Y, 4: Y @ X @ Z, 5: X @ Y @ Z}.get(order, Z @ Y @ X)
    M = np.eye(4); M[:3, :3] = seq; return M
def trs(t=(0, 0, 0), r=(0, 0, 0), s=(1, 1, 1), order=0):
    T = np.eye(4); T[:3, 3] = t
    S = np.eye(4); S[0, 0], S[1, 1], S[2, 2] = s
    return T @ euler(*r, order) @ S

# ---------------- conversion ----------------
def convert(src, dst, texdirs):
    root, ver = read_fbx(src)
    objs = root.find("Objects"); conns = root.find("Connections")
    gs = p70(root.find("GlobalSettings")) if root.find("GlobalSettings") else {}
    up = gs.get("UpAxis", [1])[0]; upsign = gs.get("UpAxisSign", [1])[0]
    unit = gs.get("UnitScaleFactor", [1.0])[0] or 1.0
    by_id, kind = {}, {}
    for o in objs.children:
        if not o.props: continue
        by_id[o.props[0]] = o; kind[o.props[0]] = o.name
    parent, children_oo, op = {}, {}, []
    for c in conns.findall("C"):
        ct, a, b = c.props[0], c.props[1], c.props[2]
        if ct == "OO":
            children_oo.setdefault(b, []).append(a)
            if kind.get(a) == "Model": parent[a] = b
        elif ct == "OP": op.append((a, b, c.props[3]))
    clean = lambda s: s.split("\x00")[0] if isinstance(s, str) else str(s)

    local = {}
    def model_local(mid):
        if mid in local: return local[mid]
        n = by_id[mid]; P = p70(n)
        order = int(P.get("RotationOrder", [0])[0])
        pre = P.get("PreRotation", [0, 0, 0]); post = P.get("PostRotation", [0, 0, 0])
        M = trs(P.get("Lcl Translation", [0, 0, 0]), (0, 0, 0), (1, 1, 1))
        M = M @ euler(*pre, 0) @ euler(*P.get("Lcl Rotation", [0, 0, 0]), order) @ np.linalg.inv(euler(*post, 0))
        S = np.eye(4); s = P.get("Lcl Scaling", [1, 1, 1]); S[0, 0], S[1, 1], S[2, 2] = s
        local[mid] = M @ S; return local[mid]
    world = {}
    def model_world(mid):
        if mid in world: return world[mid]
        M = model_local(mid); p = parent.get(mid)
        if p and kind.get(p) == "Model": M = model_world(p) @ M
        world[mid] = M; return M

    # axis fix to glTF Y-up
    A = np.eye(4)
    if up == 2: A = euler(-90 * upsign, 0, 0)
    elif up == 1 and upsign < 0: A = euler(180, 0, 0)
    A = A @ np.diag([unit / 100.0] * 3 + [1])  # cm -> m when unit=1 (centimeters)

    # textures
    tex_file = {}
    for tid, n in by_id.items():
        if kind[tid] != "Texture": continue
        fn = None
        for key in ("RelativeFilename", "FileName"):
            ch = n.find(key)
            if ch and ch.props and ch.props[0]: fn = ch.props[0]; break
        if fn: tex_file[tid] = fn
    index = {}
    for d in texdirs:
        for dp, _, fs in os.walk(d):
            for f in fs:
                index.setdefault(f.lower(), os.path.join(dp, f))
                index.setdefault(os.path.splitext(f)[0].lower(), os.path.join(dp, f))
    def resolve(fn):
        b = fn.replace("\\", "/").split("/")[-1]
        return index.get(b.lower()) or index.get(os.path.splitext(b)[0].lower())
    mat_tex = {}
    for a, b, prop in op:
        if kind.get(a) == "Texture" and kind.get(b) == "Material" and a in tex_file:
            mat_tex.setdefault(b, {})[prop] = resolve(tex_file[a])

    gl = {"asset": {"version": "2.0", "generator": "HEXA fbx2glb"}, "scene": 0, "scenes": [{"nodes": []}], "nodes": [], "meshes": [],
          "materials": [], "accessors": [], "bufferViews": [], "buffers": [], "images": [], "textures": [], "samplers": [{"wrapS": 10497, "wrapT": 10497}]}
    blob = bytearray()
    def view(b, target=None):
        while len(blob) % 4: blob.append(0)
        off = len(blob); blob.extend(b)
        v = {"buffer": 0, "byteOffset": off, "byteLength": len(b)}
        if target: v["target"] = target
        gl["bufferViews"].append(v); return len(gl["bufferViews"]) - 1
    img_ix, tex_ix = {}, {}
    def texture(path):
        if not path or not os.path.exists(path): return None
        if path in tex_ix: return tex_ix[path]
        raw = open(path, "rb").read()
        mime = "image/png" if raw[:4] == b"\x89PNG" else "image/jpeg" if raw[:2] == b"\xff\xd8" else None
        if not mime: return None
        gl["images"].append({"bufferView": view(raw), "mimeType": mime, "name": os.path.basename(path)})
        gl["textures"].append({"source": len(gl["images"]) - 1, "sampler": 0})
        tex_ix[path] = len(gl["textures"]) - 1; return tex_ix[path]
    mat_ix = {}
    def material(mid):
        if mid in mat_ix: return mat_ix[mid]
        n = by_id.get(mid); name = clean(n.props[1]) if n else "default"
        P = p70(n) if n else {}
        col = list(P.get("DiffuseColor", P.get("Diffuse", [0.8, 0.8, 0.8])))[:3]
        op_ = P.get("Opacity", [None])[0]
        if op_ is None:
            tf = P.get("TransparencyFactor", [0])[0]; op_ = 1 - tf if tf and tf < 1 else 1
        low = name.lower()
        glass = any(k in low for k in ("glass", "window", "vidrio", "windshield", "lens"))
        if glass and op_ >= 0.99: op_ = 0.35
        m = {"name": name, "pbrMetallicRoughness": {"baseColorFactor": [*map(float, col), float(op_)], "metallicFactor": 0.0, "roughnessFactor": 0.5}, "doubleSided": True}
        if any(k in low for k in ("paint", "body", "carpaint")): m["pbrMetallicRoughness"].update(metallicFactor=0.4, roughnessFactor=0.25)
        if any(k in low for k in ("chrome", "mirror", "metal")): m["pbrMetallicRoughness"].update(metallicFactor=1.0, roughnessFactor=0.15)
        if op_ < 0.99: m["alphaMode"] = "BLEND"
        t = mat_tex.get(mid, {})
        d = texture(t.get("DiffuseColor") or t.get("Diffuse") or t.get("BaseColor"))
        if d is not None:
            m["pbrMetallicRoughness"]["baseColorTexture"] = {"index": d}
            m["pbrMetallicRoughness"]["baseColorFactor"] = [1, 1, 1, float(op_)]
        nmap = texture(t.get("NormalMap") or t.get("Bump"))
        if nmap is not None: m["normalTexture"] = {"index": nmap}
        gl["materials"].append(m); mat_ix[mid] = len(gl["materials"]) - 1; return mat_ix[mid]

    def layer(g, lname, key, idxkey):
        L = g.find(lname)
        if not L: return None
        mp = clean(L.find("MappingInformationType").props[0]) if L.find("MappingInformationType") else "ByPolygonVertex"
        rf = clean(L.find("ReferenceInformationType").props[0]) if L.find("ReferenceInformationType") else "Direct"
        arr = L.find(key)
        if not arr: return None
        a = np.asarray(arr.props[0], dtype=np.float64)
        ix = L.find(idxkey)
        return mp, rf, a, (np.asarray(ix.props[0], dtype=np.int64) if ix and rf != "Direct" else None)
    def per_pv(lay, ncomp, pvi_cp, poly_of_pv):
        mp, rf, a, ix = lay
        a = a.reshape(-1, ncomp)
        if mp in ("ByPolygonVertex",): k = np.arange(len(pvi_cp))
        elif mp in ("ByVertice", "ByVertex", "ByControlPoint"): k = pvi_cp
        elif mp == "ByPolygon": k = poly_of_pv
        elif mp == "AllSame": k = np.zeros(len(pvi_cp), dtype=np.int64)
        else: return None
        if ix is not None: k = ix[k]
        k = np.clip(k, 0, len(a) - 1)
        return a[k]

    stats = {"nodes": 0, "tris": 0}
    for gid, g in by_id.items():
        if kind[gid] != "Geometry" or not g.find("Vertices") or not g.find("PolygonVertexIndex"): continue
        models = [m for m in children_oo.get(gid, [])]
        # geometry is child of model: connection "OO geom model"
        owners = [b for a, b in [(c.props[1], c.props[2]) for c in conns.findall("C") if c.props[0] == "OO"] if a == gid and kind.get(b) == "Model"]
        if not owners: continue
        V = np.asarray(g.find("Vertices").props[0], dtype=np.float64).reshape(-1, 3)
        pvi = np.asarray(g.find("PolygonVertexIndex").props[0], dtype=np.int64)
        ends = pvi < 0
        cp = np.where(ends, ~pvi, pvi)
        poly_id = np.concatenate([[0], np.cumsum(ends)[:-1]])
        # fan triangulation: triangles of polygon-vertex indices
        starts = np.concatenate([[0], np.where(ends)[0][:-1] + 1])
        stops = np.where(ends)[0] + 1
        tris = []
        for s0, e0 in zip(starts, stops):
            for k in range(s0 + 1, e0 - 1): tris.append((s0, k, k + 1))
        if not tris: continue
        tris = np.array(tris, dtype=np.int64)
        nrm = layer(g, "LayerElementNormal", "Normals", "NormalsIndex")
        N = per_pv(nrm, 3, cp, poly_id) if nrm else None
        uvl = layer(g, "LayerElementUV", "UV", "UVIndex")
        UV = per_pv(uvl, 2, cp, poly_id) if uvl else None
        ml = g.find("LayerElementMaterial")
        if ml and ml.find("Materials"):
            mats_ix = np.asarray(ml.find("Materials").props[0], dtype=np.int64)
            mp = clean(ml.find("MappingInformationType").props[0])
            tri_mat = np.zeros(len(tris), dtype=np.int64) if mp == "AllSame" or len(mats_ix) == 1 else mats_ix[np.clip(poly_id[tris[:, 0]], 0, len(mats_ix) - 1)]
        else: tri_mat = np.zeros(len(tris), dtype=np.int64)
        Pm = p70(g)
        for mid in owners:
            mp_ = p70(by_id[mid])
            G = trs(mp_.get("GeometricTranslation", [0, 0, 0]), mp_.get("GeometricRotation", [0, 0, 0]), mp_.get("GeometricScaling", [1, 1, 1]))
            W = A @ model_world(mid) @ G
            R3 = W[:3, :3]; NM = np.linalg.inv(R3).T
            flip = np.linalg.det(R3) < 0
            mats = [c for c in children_oo.get(mid, []) if kind.get(c) == "Material"]
            mname = clean(by_id[mid].props[1]) or "part"
            for mi in np.unique(tri_mat):
                T = tris[tri_mat == mi]
                if flip: T = T[:, [0, 2, 1]]
                pv = np.unique(T.ravel()); remap = -np.ones(len(cp), dtype=np.int64); remap[pv] = np.arange(len(pv))
                P_ = (V[cp[pv]] @ R3.T) + W[:3, 3]
                prim = {"attributes": {}, "indices": None}
                pos = P_.astype(np.float32)
                prim["attributes"]["POSITION"] = acc(gl, view, pos, "VEC3", True)
                if N is not None:
                    n_ = N[pv] @ NM.T; ln = np.linalg.norm(n_, axis=1, keepdims=True); ln[ln == 0] = 1
                    prim["attributes"]["NORMAL"] = acc(gl, view, (n_ / ln).astype(np.float32), "VEC3")
                if UV is not None:
                    uv = UV[pv].copy(); uv[:, 1] = 1 - uv[:, 1]
                    prim["attributes"]["TEXCOORD_0"] = acc(gl, view, uv.astype(np.float32), "VEC2")
                idx = remap[T].astype(np.uint32).ravel()
                prim["indices"] = acc(gl, view, idx, "SCALAR", target=34963)
                prim["material"] = material(mats[mi] if mi < len(mats) else (mats[0] if mats else None)) if mats else material(None)
                name = mname if len(np.unique(tri_mat)) == 1 else f"{mname}__{gl['materials'][prim['material']]['name']}"
                gl["meshes"].append({"name": name, "primitives": [prim]})
                gl["nodes"].append({"name": name, "mesh": len(gl["meshes"]) - 1})
                gl["scenes"][0]["nodes"].append(len(gl["nodes"]) - 1)
                stats["nodes"] += 1; stats["tris"] += len(T)
    # normalise implausible unit scales (car should be a few metres long)
    allpos = [gl["accessors"][m["primitives"][0]["attributes"]["POSITION"]] for m in gl["meshes"]]
    if allpos:
        lo = np.min([a["min"] for a in allpos], 0); hi = np.max([a["max"] for a in allpos], 0); L = float(np.max(hi - lo))
        k = 100.0 if L < 0.5 else 0.01 if L > 60 else 1.0
        if k != 1.0:
            for n in gl["nodes"]: n["scale"] = [k, k, k]
            stats["rescaled"] = k
    for k in ("images", "textures"):
        if not gl[k]: del gl[k]
    if "textures" not in gl: del gl["samplers"]
    while len(blob) % 4: blob.append(0)
    gl["buffers"].append({"byteLength": len(blob)})
    js = json.dumps(gl, separators=(",", ":")).encode()
    while len(js) % 4: js += b" "
    out = struct.pack("<III", 0x46546C67, 2, 28 + len(js) + len(blob)) + struct.pack("<II", len(js), 0x4E4F534A) + js + struct.pack("<II", len(blob), 0x004E4942) + bytes(blob)
    open(dst, "wb").write(out)
    stats.update(bytes=len(out), fbx_version=ver, up_axis=up, unit=unit, materials=len(gl["materials"]), textures=len(gl.get("textures", [])))
    return stats

def acc(gl, view, arr, typ, minmax=False, target=34962):
    comp = 5126 if arr.dtype == np.float32 else 5125
    a = {"bufferView": view(arr.tobytes(), target), "componentType": comp, "count": int(arr.shape[0] if arr.ndim > 1 else arr.size), "type": typ}
    if minmax: a["min"] = arr.min(0).tolist(); a["max"] = arr.max(0).tolist()
    gl["accessors"].append(a); return len(gl["accessors"]) - 1

if __name__ == "__main__":
    print(json.dumps(convert(sys.argv[1], sys.argv[2], sys.argv[3:] or [os.path.dirname(sys.argv[1])])))

"""Quick software preview of a GLB (flat-shaded, painter's algorithm) to sanity-check conversions.
Usage: python3 glb_preview.py model.glb out.png [yaw_deg]"""
import json, math, struct, sys, io
import numpy as np
from PIL import Image, ImageDraw

def load(path):
    d = open(path, "rb").read()
    jl = struct.unpack_from("<I", d, 12)[0]; j = json.loads(d[20:20 + jl]); bin_ = d[20 + jl + 8:]
    def acc(i):
        a = j["accessors"][i]; v = j["bufferViews"][a["bufferView"]]
        dt = {5126: np.float32, 5125: np.uint32, 5123: np.uint16, 5121: np.uint8}[a["componentType"]]
        n = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4}[a["type"]]
        off = v.get("byteOffset", 0) + a.get("byteOffset", 0); stride = v.get("byteStride")
        if stride and stride != n * np.dtype(dt).itemsize:
            raw = np.frombuffer(bin_, np.uint8, a["count"] * stride, off).reshape(a["count"], stride)
            return raw[:, :n * np.dtype(dt).itemsize].copy().view(dt).reshape(a["count"], n)
        return np.frombuffer(bin_, dt, a["count"] * n, off).reshape(a["count"], n) if n > 1 else np.frombuffer(bin_, dt, a["count"], off)
    def mcol(mi):
        if mi is None: return (180, 180, 180, 255)
        m = j["materials"][mi]; f = m.get("pbrMetallicRoughness", {}).get("baseColorFactor", [0.8, 0.8, 0.8, 1])
        c = [int(255 * min(1, x) ** (1 / 2.2)) for x in f[:3]]
        t = m.get("pbrMetallicRoughness", {}).get("baseColorTexture")
        if t is not None and "images" in j:
            try:
                img = j["images"][j["textures"][t["index"]]["source"]]; v = j["bufferViews"][img["bufferView"]]
                im = Image.open(io.BytesIO(bin_[v.get("byteOffset", 0):v.get("byteOffset", 0) + v["byteLength"]])).convert("RGB").resize((8, 8))
                c = list(np.asarray(im).reshape(-1, 3).mean(0).astype(int))
            except Exception: pass
        return (*c, 120 if m.get("alphaMode") == "BLEND" else 255)
    # node world transforms
    def mat(n):
        if "matrix" in n: return np.array(n["matrix"]).reshape(4, 4).T
        M = np.eye(4); t = n.get("translation", [0, 0, 0]); r = n.get("rotation", [0, 0, 0, 1]); s = n.get("scale", [1, 1, 1])
        x, y, z, w = r
        R = np.array([[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)], [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)], [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]])
        M[:3, :3] = R @ np.diag(s); M[:3, 3] = t; return M
    tris, cols = [], []
    def walk(i, P):
        n = j["nodes"][i]; W = P @ mat(n)
        if "mesh" in n:
            for p in j["meshes"][n["mesh"]]["primitives"]:
                if p.get("mode", 4) != 4: continue
                pos = acc(p["attributes"]["POSITION"]).astype(np.float64)
                pos = pos @ W[:3, :3].T + W[:3, 3]
                idx = acc(p["indices"]).astype(np.int64).reshape(-1, 3) if "indices" in p else np.arange(len(pos)).reshape(-1, 3)
                tris.append(pos[idx]); cols.append(np.repeat([mcol(p.get("material"))], len(idx), 0))
        for c in n.get("children", []): walk(c, W)
    for r in j["scenes"][j.get("scene", 0)]["nodes"]: walk(r, np.eye(4))
    return np.concatenate(tris), np.concatenate(cols), j

def render(path, out, yaw=35):
    T, C, j = load(path)
    lo, hi = T.reshape(-1, 3).min(0), T.reshape(-1, 3).max(0); c = (lo + hi) / 2; T = T - c
    a, e = math.radians(yaw), math.radians(18)
    Ry = np.array([[math.cos(a), 0, math.sin(a)], [0, 1, 0], [-math.sin(a), 0, math.cos(a)]])
    Rx = np.array([[1, 0, 0], [0, math.cos(e), -math.sin(e)], [0, math.sin(e), math.cos(e)]])
    P = T @ (Rx @ Ry).T
    n = np.cross(P[:, 1] - P[:, 0], P[:, 2] - P[:, 0]); ln = np.linalg.norm(n, axis=1); ln[ln == 0] = 1; n /= ln[:, None]
    shade = 0.45 + 0.55 * np.abs(n @ np.array([0.3, 0.6, 0.75]))
    W, H = 900, 560; s = 0.86 * min(W / (np.ptp(P[..., 0]) + 1e-9), H / (np.ptp(P[..., 1]) + 1e-9))
    order = np.argsort(P[..., 2].mean(1))
    img = Image.new("RGB", (W, H), (24, 24, 28)); dr = ImageDraw.Draw(img, "RGBA")
    for k in order:
        pts = [(W / 2 + x * s, H / 2 - y * s) for x, y in P[k, :, :2]]
        r, g, b, al = C[k]; f = shade[k]
        dr.polygon(pts, fill=(int(r * f), int(g * f), int(b * f), int(al)))
    dr.text((10, 10), f"{path.split('/')[-1]}  size {hi - lo}  y-up  yaw {yaw}", fill=(230, 230, 230))
    img.save(out)
    return (hi - lo).round(3).tolist()

if __name__ == "__main__":
    print(render(sys.argv[1], sys.argv[2], float(sys.argv[3]) if len(sys.argv) > 3 else 35))

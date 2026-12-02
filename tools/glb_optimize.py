"""Recompress textures inside a GLB: downscale to max 2048 px, PNG without real alpha -> JPEG q85.
Usage: python3 glb_optimize.py in.glb out.glb"""
import io, json, struct, sys
import numpy as np
from PIL import Image
d = open(sys.argv[1], "rb").read()
jl = struct.unpack_from("<I", d, 12)[0]; j = json.loads(d[20:20 + jl]); b = d[20 + jl + 8:20 + jl + 8 + struct.unpack_from("<I", d, 20 + jl)[0]]
img_views = {im["bufferView"]: im for im in j.get("images", []) if "bufferView" in im}
out = bytearray(); saved = 0
for i, v in enumerate(j["bufferViews"]):
    raw = b[v.get("byteOffset", 0):v.get("byteOffset", 0) + v["byteLength"]]
    if i in img_views and len(raw) > 150000:
        try:
            im = Image.open(io.BytesIO(raw)); im.load()
            if max(im.size) > 2048: im.thumbnail((2048, 2048), Image.LANCZOS)
            alpha = im.mode in ("RGBA", "LA", "P") and np.asarray(im.convert("RGBA"))[..., 3].min() < 250
            buf = io.BytesIO()
            if alpha: im.convert("RGBA").save(buf, "PNG", optimize=True); mime = "image/png"
            else: im.convert("RGB").save(buf, "JPEG", quality=85, optimize=True); mime = "image/jpeg"
            if buf.tell() < len(raw): saved += len(raw) - buf.tell(); raw = buf.getvalue(); img_views[i]["mimeType"] = mime
        except Exception as e: print("skip image", i, e)
    while len(out) % 4: out.append(0)
    v["byteOffset"] = len(out); v["byteLength"] = len(raw); v.pop("buffer", None); v["buffer"] = 0
    out.extend(raw)
while len(out) % 4: out.append(0)
j["buffers"] = [{"byteLength": len(out)}]
js = json.dumps(j, separators=(",", ":")).encode()
while len(js) % 4: js += b" "
open(sys.argv[2], "wb").write(struct.pack("<III", 0x46546C67, 2, 28 + len(js) + len(out)) + struct.pack("<II", len(js), 0x4E4F534A) + js + struct.pack("<II", len(out), 0x004E4942) + bytes(out))
print(f"{sys.argv[2]}: {len(d)/1e6:.1f}MB -> {(28+len(js)+len(out))/1e6:.1f}MB")

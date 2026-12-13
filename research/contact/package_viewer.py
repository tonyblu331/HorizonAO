import base64, json, numpy as np, zlib
from pathlib import Path
from score import load

s = Path("viewer.html").read_text()
keys = "ref vbao default cortao n8ao gtao ssao areaFastSnapThickPlane regional rotated front area areaSnap areaSnapThick areaFastSnapThickLitePlane six defaultThickPlane dense".split()
data = [{}, {}]
for v in (1, 2):
    for k in keys:
        a = (load(v, "ref0") + load(v, "ref1")) * 0.5 if k == "ref" else load(v, k)
        data[v - 1][k] = base64.b64encode(
            zlib.compress(np.rint(a * 65535).astype("<u2").tobytes(), 6)
        ).decode()
s = s.replace("__DATA__", json.dumps(data)).replace(
    "__SCORES__", json.dumps(json.load(open("out/results.json"))["perView"])
)
Path("out/HorizonAO-Contact.html").write_text(s)

from holdscore import ref, load, stats
from playwright.sync_api import sync_playwright
import base64, zlib, json, subprocess, numpy as np
from pathlib import Path

keys = [
    "ref",
    "core",
    "regional",
    "vbao",
    "cortao",
    "n8ao",
    "ssao",
    "coreLite",
    "baseSnapThickPlane",
]
data = np.stack(
    [
        [
            ref[v - 1] if k == "ref" else load(v if k == "regional" else f"{v}-1", k)
            for k in keys
        ]
        for v in range(1, 4)
    ]
)
packed = base64.b64encode(
    zlib.compress(np.rint(np.clip(data, 0, 1) * 255).astype("uint8").tobytes())
).decode()
scores = ["256 spp"] + [f"{stats['radius_1'][k]['rmse']:.4f}" for k in keys[1:]]
page = Path("out/HorizonAO.html").resolve()
page.write_text(
    Path("holdview.html")
    .read_text()
    .replace("PACKED", packed)
    .replace("SCORES", json.dumps(scores))
)
exe = subprocess.check_output(
    [
        "node",
        "--input-type=module",
        "-e",
        "import c from '@sparticuz/chromium';console.log(await c.executablePath())",
    ],
    text=True,
).strip()
with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path=exe)
    p = b.new_page(viewport={"width": 1248, "height": 880})
    p.goto(page.as_uri())
    p.wait_for_selector("canvas")
    assert p.locator("canvas").count() == 9
    p.locator("main").screenshot(path="out/HorizonAO.png")

    def sample():
        return p.evaluate("document.querySelectorAll('canvas')[1].toDataURL()")

    prev = sample()
    for id in ["left", "right", "error"]:
        p.click("#" + id)
        now = sample()
        assert prev != now
        prev = now
    b.close()

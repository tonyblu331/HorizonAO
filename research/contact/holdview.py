from holdscore import ref, load, stats
import sys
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
sweep = "--budget" in sys.argv
stem = "HorizonAO-Sampling" if sweep else "HorizonAO"
labels = [
    "Ray-traced reference",
    "Projected area · 4 × 8",
    "Regional · CPU · 32 rays",
    "HorizonAO · linear",
    "CORTAO · Nilo",
    "n8ao · WebGPU",
    "Spiral SSAO",
    "Projected area · 2 × 4",
    "HorizonAO · matched filter + snap",
]
if sweep:
    labels = [
        "Ray-traced reference",
        "2 × 12 · 48 taps",
        "4 × 8 · 64 taps",
        "2 × 4 · 16 taps",
        "2 × 8 · 32 taps",
        "Adaptive · 51.5 avg.",
        "Regional · fixed",
        "Regional · rotated",
        "Regional · guarded filter",
    ]
    keys = [
        "ref",
        "coreTwelve",
        "core",
        "coreLite",
        "coreDeep",
        "coreAdaptive",
        "regional",
        "rotated",
        "rotatedGuard",
    ]
    stats["radius_1"] = json.loads(Path("out/budget.json").read_text())["results"]
data = np.stack(
    [
        [
            (
                ref[v - 1]
                if k == "ref"
                else load(
                    v if k in ["regional", "rotated", "rotatedGuard"] else f"{v}-1", k
                )
            )
            for k in keys
        ]
        for v in range(1, 4)
    ]
)
packed = base64.b64encode(
    zlib.compress(np.rint(np.clip(data, 0, 1) * 255).astype("uint8").tobytes())
).decode()
scores = ["256 spp"] + [f"{stats['radius_1'][k]['rmse']:.4f}" for k in keys[1:]]
page = Path(f"out/{stem}.html").resolve()
page.write_text(
    Path("holdview.html")
    .read_text()
    .replace("NAMES", json.dumps(labels))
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
    p.locator("main").screenshot(path=f"out/{stem}.png")

    def sample():
        return p.evaluate("document.querySelectorAll('canvas')[1].toDataURL()")

    prev = sample()
    for id in ["left", "right", "error"]:
        p.click("#" + id)
        now = sample()
        assert prev != now
        prev = now
    b.close()

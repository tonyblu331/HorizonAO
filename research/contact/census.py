"""Software WebGPU coverage diagnostics at native size. Never report timing here."""

from playwright.sync_api import sync_playwright, Error
import json, subprocess
from pathlib import Path

exe = subprocess.check_output(
    [
        "node",
        "--input-type=module",
        "-e",
        "import c from '@sparticuz/chromium';console.log(await c.executablePath())",
    ],
    text=True,
).strip()
results = {}
with sync_playwright() as pw:
    for k in ["coreReuse", "coreAdaptive"]:
        b = pw.chromium.launch(
            executable_path=exe,
            args=[
                "--single-process",
                "--no-zygote",
                "--disable-dev-shm-usage",
                "--enable-unsafe-webgpu",
                "--enable-unsafe-swiftshader",
                "--use-angle=swiftshader",
                "--enable-features=Vulkan",
                "--use-vulkan=swiftshader",
            ],
        )
        p = b.new_page()
        errors = []
        p.on("pageerror", lambda e: errors.append(str(e)))
        p.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
        p.goto(Path("out/index.html").resolve().as_uri())
        p.evaluate("()=>window.ready")
        row = p.evaluate("k=>window.capture(k,2,1,true,false,true)", k)
        assert not errors, errors
        hist = row["histogram"]
        assert sum(hist) == 2560 * 1440 and hist[0] < sum(hist)
        if k == "coreAdaptive":
            assert sum(hist[2:]) == 0
        row["mean"] = sum(i * n for i, n in enumerate(hist)) / sum(hist)
        results[k] = row
        print(k, row, flush=True)
        b.close()
Path("out/census.json").write_text(json.dumps(results, indent=2) + "\n")

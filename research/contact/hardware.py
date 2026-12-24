"""Run on a physical GPU via AO_CHROME=/path/to/chrome python hardware.py.

Add --reverse to repeat with the variant order flipped.
"""

import json, os, pathlib, subprocess, sys
from playwright.sync_api import sync_playwright

with sync_playwright() as pw:
    browser = pw.chromium.launch(
        executable_path=os.environ["AO_CHROME"],
        headless=False,
        args=["--enable-unsafe-webgpu"],
    )
    reverse = "--reverse" in sys.argv
    commit = subprocess.check_output(["git", "rev-parse", "HEAD"], text=True).strip()
    results = {"commit": commit}
    variants = (
        "shipped",
        "packed",
        "packedLinear",
        "cortao",
        "n8ao",
        "ssao",
        "coreRes",
        "coreResPlane",
        "coreResSnap",
        "coreResSnapPlane",
        "coreTwelveRes",
        "coreTwelveResPlane",
        "coreTwelveResSnap",
        "coreTwelveResSnapPlane",
        "coreStableRes",
        "coreStableResPlane",
        "coreStableResSnap",
        "coreStableResSnapPlane",
        "coreLite",
        "coreDeep",
        "coreReuse",
        "coreTen",
        "coreTwelve",
        "coreStable",
        "coreAdaptive",
        "coreAdaptiveDeep",
        "core",
        "vbao",
    )
    for k in variants[::-1] if reverse else variants:
        page = browser.new_page()
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.on(
            "console", lambda m: errors.append(m.text) if m.type == "error" else None
        )
        page.goto(pathlib.Path("out/index.html").resolve().as_uri())
        page.evaluate("()=>window.ready")
        results[k] = page.evaluate("k=>window.capture(k,2,1,true,true)", k)
        if errors:
            raise RuntimeError(errors)
        r = results[k]
        print(k, r["name"], r["passes"], r["median"], r["p95"])
        page.close()
    browser.close()
    name = "hardware-reversed" if reverse else "hardware"
    pathlib.Path(f"out/{name}.json").write_text(json.dumps(results, indent=2))

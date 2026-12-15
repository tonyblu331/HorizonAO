"""Run on a physical GPU via AO_CHROME=/path/to/chrome python hardware.py."""

import json, os, pathlib
from playwright.sync_api import sync_playwright

with sync_playwright() as pw:
    browser = pw.chromium.launch(
        executable_path=os.environ["AO_CHROME"],
        headless=False,
        args=["--enable-unsafe-webgpu"],
    )
    results = {}
    for k in (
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
    ):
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
        print(k, results[k]["name"], results[k]["median"], results[k]["p95"])
        page.close()
    browser.close()
    pathlib.Path("out/hardware.json").write_text(json.dumps(results, indent=2))

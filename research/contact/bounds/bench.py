"""Run from research/contact. AO_CHROME names a Chromium executable."""

import sys, os, json, base64
from pathlib import Path
import numpy as np
from playwright.sync_api import sync_playwright

small = os.getenv("AO_SMALL") == "1"
data = np.load("out/small.npz" if small else "out/reference.npz")
valid = data["valid"]
truth = data["ref"][valid]
with sync_playwright() as pw:
    for name in sys.argv[1:]:
        browser = pw.chromium.launch(
            executable_path=os.environ["AO_CHROME"],
            headless=os.getenv("AO_SOFT") == "1",
            args=["--enable-unsafe-webgpu"]
            + (
                [
                    "--single-process",
                    "--disable-gpu-watchdog",
                    "--no-zygote",
                    "--use-angle=swiftshader",
                    "--enable-unsafe-swiftshader",
                ]
                if os.getenv("AO_SOFT") == "1"
                else []
            ),
        )
        try:
            page = browser.new_page()
            page.on("pageerror", lambda e: print(str(e)[:900], flush=True))
            page.on(
                "console",
                lambda m: (
                    print(m.text[:900], flush=True)
                    if m.type in ["error", "log"]
                    else None
                ),
            )
            page.route(
                "http://localhost/**",
                lambda r: r.fulfill(body="<html/>", content_type="text/html"),
            )
            page.goto("http://localhost/")
            page.evaluate("b=>globalThis.small=b", small)
            page.add_script_tag(path="bounds/graph.js")
            page.add_script_tag(path="out/test.js")
            page.evaluate(
                "async ids=>{globalThis.indices=ids;await globalThis.ready}",
                data["index"].tolist(),
            )
            row = page.evaluate("k=>capture(k,2,1,true)", name)
            ao = np.frombuffer(base64.b64decode(row.pop("raw")), "<f2").astype(float)[
                valid
            ]
            assert np.isfinite(ao).all() and ao.std() > 0.001
            row.update(
                browser=browser.version,
                rmse=float(np.sqrt(np.mean((ao - truth) ** 2))),
                bias=float(np.mean(ao - truth)),
                median=float(np.median(row["ms"])),
                noise=float(data["noise"]),
                pixels=len(ao),
            )
            Path("out/" + ("small-" if small else "") + name + ".json").write_text(
                json.dumps(row)
            )
            print(name, row["median"], row["rmse"], row["passes"], flush=True)
        finally:
            browser.close()

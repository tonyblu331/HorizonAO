from playwright.sync_api import sync_playwright
import subprocess, sys, base64, pathlib, numpy as np

exe = subprocess.check_output(
    [
        "node",
        "--input-type=module",
        "-e",
        "import c from '@sparticuz/chromium';console.log(await c.executablePath())",
    ],
    text=True,
).strip()
variants = sys.argv[1:] or [
    "normal",
    "depth",
    "area",
    "areaFace",
    "areaFastSnapThickHalfPlane",
    "areaFastSnapThickLitePlane",
    "areaFastSnapThickLitePolish",
    "areaFastSnapThickPlane",
    "areaFastSnapThickPolish",
    "areaSnap",
    "areaSnapFace",
    "areaSnapFaceThick",
    "areaSnapFaceThickPolish",
    "areaSnapThick",
    "areaSnapThickPolish",
    "basePlane",
    "baseSnapFace",
    "baseThick",
    "cortao",
    "default",
    "defaultThickPlane",
    "defaultThickPolish",
    "dense",
    "gtao",
    "n8ao",
    "polish",
    "signed",
    "six",
    "ssao",
    "uniform",
    "vbao",
]
with sync_playwright() as pw:
    b = pw.chromium.launch(
        executable_path=exe,
        args=[
            "--enable-unsafe-webgpu",
            "--enable-unsafe-swiftshader",
            "--use-angle=swiftshader",
            "--enable-features=Vulkan",
            "--use-vulkan=swiftshader",
        ],
    )
    for k in variants:
        for v in [1, 2]:
            page = b.new_page()
            errors = []
            page.on("pageerror", lambda e: errors.append(str(e)))
            page.on(
                "console",
                lambda m: errors.append(m.text[:800]) if m.type == "error" else None,
            )
            try:
                page.goto(pathlib.Path("out/index.html").resolve().as_uri())
                page.evaluate("()=>window.ready")
                raw = page.evaluate("([k,v])=>window.capture(k,v)", [k, v])
                assert not errors, errors
                data = (
                    np.frombuffer(base64.b64decode(raw), "<f2")
                    .reshape(512, 768, 4)
                    .astype("f")
                )
                x = data[:, :, :3] if k == "normal" else data[:, :, 0]
                assert np.isfinite(x).all() and x.std() > 0
                np.save(f"out/{v}-{k}.npy", x)
                print(k, v, x.min(), x.mean(), x.max(), flush=True)
            except Exception as e:
                raise RuntimeError((k, v, errors[:1])) from e
            finally:
                page.close()
    b.close()

import os

seed = int(os.getenv("SCENE", "0"))
test = seed or os.getenv("HOLDOUT") == "1"
root = f"out/fresh/{seed}/out" if seed else "out/hold/out" if test else "out"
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


def capture(pw, k, v, radius, attempt):
    prefix = f"{v}-{radius}" if test else str(v)
    b = pw.chromium.launch(
        executable_path=exe,
        args=[
            "--enable-unsafe-webgpu",
            *(
                ["--single-process", "--no-zygote", "--disable-dev-shm-usage"]
                if os.getenv("AO_LOW_MEMORY") == "1"
                else []
            ),
            "--enable-unsafe-swiftshader",
            "--use-angle=swiftshader",
            "--enable-features=Vulkan",
            "--use-vulkan=swiftshader",
        ],
    )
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
        raw = page.evaluate("(args)=>window.capture(...args)", [k, v, radius, test])
        assert not errors, errors
        data = (
            np.frombuffer(base64.b64decode(raw), "<f2")
            .reshape(256 if test else 512, 384 if test else 768, 4)
            .astype("f")
        )
        x = data[:, :, :3] if k == "normal" else data[:, :, 0]
        assert np.isfinite(x).all() and x.std() > 0
        if k == "coreReuse":
            saved = data[:, :, 1]
            assert np.isin(saved, np.arange(33)).all()
            np.save(f"{root}/{prefix}-{k}-saved.npy", saved)
        if k.startswith("coreAdaptive"):
            mask = data[:, :, 1]
            assert np.isin(mask, [0, 1]).all() and mask.std() > 0
            np.save(f"{root}/{prefix}-{k}-mask.npy", mask)
        np.save(f"{root}/{prefix}-{k}.npy", x)
        print(k, v, x.min(), x.mean(), x.max(), flush=True)
    except Exception as e:
        if "crashed" in str(e).lower() and not errors and attempt < 3:
            print("Retrying crashed Chromium process", k, v, radius, file=sys.stderr)
            return False
        raise RuntimeError((k, v, errors[:1])) from e
    finally:
        page.close()
        b.close()
    return True


with sync_playwright() as pw:
    for k in variants:
        for v, radius in (
            [(1, 1), (2, 1), (3, 1)]
            if seed
            else [(1, 1), (2, 1), (3, 1), (2, 0.25), (2, 1.5)]
            if test
            else [(1, 1), (2, 1)]
        ):
            for attempt in range(4):
                if capture(pw, k, v, radius, attempt):
                    break

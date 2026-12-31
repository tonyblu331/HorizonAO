import json
import numpy as np
from pathlib import Path
from motion import match

root = Path("out/hold/out")
cams = json.loads((root / "cameras.json").read_text())
w, h = cams[0]["w"], cams[0]["h"]


def load(prefix, k):
    return np.load(root / f"{prefix}-{k}.npy")


def rms(a):
    return float(np.sqrt(np.mean(np.square(a, dtype="d"))))


views = [np.load(root / f"{v}-primary.npz") for v in (1, 2, 3)]
pairs = [match(views[v], views[v + 1], cams[v + 1]) for v in (0, 1)]
configs = ["1-1", "2-1", "3-1", "2-0.25", "2-1.5"]
ref = np.stack([(load(k, "ref0") + load(k, "ref1")) * 0.5 for k in configs])
assert np.isfinite(ref).all()
ids = np.stack(
    [np.load(root / f"{v}-primary.npz")["ids"].reshape(h, w) for v in [1, 2, 3]]
)
thin = ((ids >= 2) & (ids <= 17)) | (ids == 25)
stats = {
    "pairs": sum(len(i) for i, j in pairs),
    "reference_split_half_rms": rms(
        [0.5 * (load(k, "ref0") - load(k, "ref1")) for k in configs[:3]]
    ),
    "radius_1": {},
    "center_by_radius": {},
}
for method in [
    "packed",
    "packedLinear",
    "shipped",
    "shippedLinear",
    "vbao",
    "core",
    "coreTwelve",
    "coreStable",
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
    "regional",
    "rotated",
    "cortao",
    "n8ao",
    "ssao",
    "baseThickPlane",
    "baseSnapThickPlane",
    "areaFastSnapThick",
]:
    regional = method in ["regional", "rotated"]
    frames = np.stack(
        [load(v, method) for v in range(1, 4)]
        if regional
        else [load(k, method) for k in configs]
    )
    assert np.isfinite(frames).all() and frames.shape[1:] == (h, w)
    err = frames - ref[: len(frames)]
    e = err[:3]
    delta = np.concatenate(
        [e[v + 1].ravel()[j] - e[v].ravel()[i] for v, (i, j) in enumerate(pairs)]
    )
    stats["radius_1"][method] = dict(
        rmse=rms(e), bias=float(e.mean()), thin=rms(e[thin]), motion=rms(delta)
    )
    if not regional:
        stats["center_by_radius"][method] = {
            r: rms(err[i]) for i, r in [(3, ".25"), (1, "1"), (4, "1.5")]
        }
    print(method, stats["radius_1"][method], stats["center_by_radius"].get(method))
groups = json.loads((root / "region.json").read_text())
stats["regional"] = dict(
    groups=groups,
    shared_fraction=1 - sum(g["refine"] for g in groups) / (len(groups) * w * h * 2),
)
Path("out/holdout.json").write_text(json.dumps(stats, indent=2) + "\n")

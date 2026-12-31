"""Score every method on the seeded scenes. Run through fresh.sh."""

import json, sys
import numpy as np
from pathlib import Path
from motion import match

METRICS = ("rmse", "thin", "motion")
seeds, methods = sys.argv[1].split(), sys.argv[2].split()


def score(seed):
    root = Path(f"out/fresh/{seed}/out")
    cams = json.loads((root / "cameras.json").read_text())
    views = [dict(np.load(root / f"{v}-primary.npz")) for v in (1, 2, 3)]
    ids = np.stack([v["ids"] for v in views])
    assert (ids >= 0).all(), "background pixels"
    thin = np.isin(ids, json.loads((root / "thin.json").read_text()))
    assert thin.any()
    refs = np.stack(
        [[np.load(root / f"{v}-1-ref{j}.npy").ravel() for v in (1, 2, 3)] for j in (0, 1)]
    ).astype("d")
    pairs = [match(views[v], views[v + 1], cams[v + 1]) for v in (0, 1)]
    out = {}
    for k in methods:
        x = np.stack([np.load(root / f"{v}-1-{k}.npy").ravel() for v in (1, 2, 3)])
        assert np.isfinite(x).all() and x.shape == ids.shape
        e = x - refs.mean(0)
        delta = np.concatenate([e[v + 1][j] - e[v][i] for v, (i, j) in enumerate(pairs)])
        # Mean squares, so scenes can be pooled with equal weight.
        out[k] = dict(
            rmse=np.mean(e**2), thin=np.mean(e[thin] ** 2), motion=np.mean(delta**2)
        )
    noise = np.mean((0.5 * (refs[0] - refs[1])) ** 2)
    return out, noise, float(thin.mean())


scenes, noise, thin = zip(*[score(s) for s in seeds])
result = dict(
    seeds=[int(s) for s in seeds],
    reference_split_half_rms=float(np.sqrt(np.mean(noise))),
    thin_fraction=[round(t, 4) for t in thin],
    methods={},
)
root = lambda k, m: float(np.sqrt(np.mean([s[k][m] for s in scenes])))
for k in methods:
    result["methods"][k] = dict(
        {m: root(k, m) for m in METRICS},
        scenes_better={
            m: int(sum(s[k][m] < s["shipped"][m] for s in scenes)) for m in METRICS
        },
        per_scene={m: [round(float(np.sqrt(s[k][m])), 4) for s in scenes] for m in METRICS},
    )
base = result["methods"]["shipped"]
for k, r in result["methods"].items():
    r["passes"] = bool(all(r[m] < base[m] for m in METRICS))
    print(
        f"{k:20s}",
        *(f"{r[m]:.4f} ({r['scenes_better'][m]}/{len(seeds)})" for m in METRICS),
        "PASS" if r["passes"] else "-",
    )
Path("out/fresh.json").write_text(json.dumps(result, indent=1) + "\n")

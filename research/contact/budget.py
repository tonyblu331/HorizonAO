"""Score the sampling sweep and CPU regional reconstruction on the louver fixture."""

from holdscore import configs, load, ref, pairs, thin, h, w, root, rms
from pathlib import Path
import numpy as np, json


def cross(view, source, guard=False):
    # Mix independent 4x4 bundles only on the same local plane.
    g = np.load(root / f"{view}-primary.npz")
    p = g["p"].reshape(h, w, 3)
    n = g["n"].reshape(h, w, 3)
    acc = 2 * source
    weight = np.full_like(source, 2)
    for axis in [0, 1]:
        for step in [-4, 4]:

            def shift(a):
                return np.roll(a, step, axis=axis)

            gap = np.abs(((shift(p) - p) * n).sum(2))
            ok = (
                (gap < 0.01)
                & ((shift(n) * n).sum(2) > 0.95)
                & (np.linalg.norm(shift(p) - p, axis=2) < 0.2)
            )
            edge = [slice(None)] * 2
            edge[axis] = slice(0, step) if step > 0 else slice(step, None)
            ok[tuple(edge)] = False
            acc += ok * shift(source)
            weight += ok
    return np.where(weight == 6, acc / weight, source) if guard else acc / weight


def metrics(frames):
    err = frames - ref[: len(frames)]
    e = err[:3]
    delta = np.concatenate(
        [e[v + 1].ravel()[j] - e[v].ravel()[i] for v, (i, j) in enumerate(pairs)]
    )
    # RMS of aligned 8x8 block-mean residuals measures coherent error.
    return dict(
        rmse=rms(e),
        thin=rms(e[thin]),
        motion=rms(delta),
        block8=rms(e.reshape(3, h // 8, 8, w // 8, 8).mean((2, 4))),
        per_capture=[rms(x) for x in err],
    )


methods = {
    "coreLite": 16,
    "coreOne": 16,
    "coreSix": 24,
    "coreDeep": 32,
    "coreHalf": 32,
    "coreThree": 36,
    "coreTen": 40,
    "coreTwelve": 48,
    "coreLong": 56,
    "coreStable": 60,
    "core": 64,
    "coreAdaptive": (16, 64),
    "coreAdaptiveDeep": (16, 32),
    "coreReuse": 32,
}
results = {}
for k, budget in methods.items():
    frames = np.stack([load(c, k) for c in configs])
    assert frames.shape == (5, h, w) and np.isfinite(frames).all()
    row = metrics(frames)
    if isinstance(budget, tuple):
        mask = np.stack([load(c, k + "-mask") for c in configs])
        assert np.isin(mask, [0, 1]).all()
        assert np.all(np.ptp(mask.reshape(5, h // 8, 8, w // 8, 8), axis=(2, 4)) == 0)
        row["detail"] = float(mask[:3].mean())
        row["scheduled"] = budget[0] + (budget[1] - budget[0]) * row["detail"] + 5
    else:
        row["scheduled"] = budget
    if k == "coreReuse":
        assert all(
            np.array_equal(a, load(c, "coreDeep")) for a, c in zip(frames, configs)
        )
        saved = np.stack([load(c, k + "-saved") for c in configs])
        row["saved"] = float(saved[:3].mean())
        row["saved_by_capture"] = [float(x.mean()) for x in saved]
    results[k] = row
for method in ["regional", "rotated"]:
    a = np.stack([load(v, method) for v in [1, 2, 3]])
    b = np.stack([cross(v, x) for v, x in enumerate(a, 1)])
    guarded = np.stack([cross(v, x, True) for v, x in enumerate(a, 1)])
    results[method + "Guard"] = metrics(guarded)
    for v, x in enumerate(guarded, 1):
        np.save(root / f"{v}-{method}Guard.npy", x)
    results[method] = metrics(a)
    results[method + "Cross"] = metrics(b)
    for v, x in enumerate(b, 1):
        np.save(root / f"{v}-{method}Cross.npy", x)
for k, row in results.items():
    print(k, *(f"{v:.5f}" for v in row.values() if isinstance(v, (int, float))))

contact = {}
for name in [
    "coreLite",
    "coreDeep",
    "coreTen",
    "coreTwelve",
    "coreStable",
    "coreAdaptive",
    "core",
]:
    errors = []
    for v in [1, 2]:

        def base(k):
            return np.load(f"out/{v}-{k}.npy").reshape(512, 768)

        errors.append(base(name) - (base("ref0") + base("ref1")) * 0.5)
    contact[name] = dict(rmse=rms(errors), views=[rms(a) for a in errors])
    print("Contact", name, contact[name])
Path("out/budget.json").write_text(
    json.dumps(
        dict(
            configs=configs,
            results=results,
            contact=contact,
            census=json.loads(Path("out/census.json").read_text()),
        ),
        indent=2,
    )
    + "\n"
)

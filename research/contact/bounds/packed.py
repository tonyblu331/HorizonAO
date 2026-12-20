"""Evaluate bounded integer runs against continuous, quantized and dense oracles."""

import json
import numpy as np
from study import dispatch, oracle, rmse

rng = np.random.default_rng(408)
n = 8192
base = np.arange(12)[None, :]
a = rng.uniform(0, 29, (n, 12))
g = base + rng.uniform(0.14, 0.16, (n, 1))
# Immediately inside nearest rounding thresholds in all twelve disjoint spans.
worst = base + (0.499 / 1024)
end = base + (5.501 / 1024)
t = np.arange(16)[:, None, None] * 0.18
x = np.linspace(-0.28, 0.28, 512)[None, :, None]
i = base[None, :, :]
dx = (i - 5.5) * 0.08 + 0.045 * np.sin(t + i * 0.7) - x
z = 0.11 + 0.055 * np.cos(i + t)


def u(h):
    return (16 + 16 * dx * np.abs(dx) / (h * h + dx * dx)).reshape(-1, 12)


p, q = u(z), u(z + 0.03 + 0.07 * (i % 3 == 0))
fixtures = {
    "random": (a, a + rng.uniform(0.05, 2.8, a.shape)),
    "gaps": (g, g + 0.20),
    "worst": (worst, end),
    "fence": (np.minimum(p, q), np.maximum(p, q)),
    "full": (np.zeros((1, 12)), np.full((1, 12), 32.0)),
}
rows = {}
for name, (l, r) in fixtures.items():
    data = np.stack([l, r], axis=-1).astype("f")
    lo, hi = data.astype(float).transpose(2, 0, 1)
    total, peak, comp, last = dispatch("packed", data)
    truth = oracle(lo, hi)
    measured = total / 32768
    # Float ties may round in either direction in WGSL, so exercise
    # the exact integer union separately using a representable grid.
    aligned = (np.rint(data * 1024) / 1024).astype("f")
    ref = oracle(*aligned.astype(float).transpose(2, 0, 1))
    assert np.array_equal(dispatch("packed", aligned)[0] / 32768, ref)
    err = abs(measured - truth)
    assert np.all(err <= 12 / 32768 + 1e-12)
    assert np.array_equal(total, dispatch("packed", data[:, ::-1].copy())[0])
    rows[name] = dict(
        n=len(l),
        rmse=rmse(err),
        max_error=float(err.max()),
        peak=int(peak.max()),
        mean_comparisons=float(comp.mean()),
    )
    if name == "fence":
        rows[name]["motion"] = rmse(np.diff((measured - truth).reshape(16, -1), axis=0))
print(json.dumps(rows, indent=2))

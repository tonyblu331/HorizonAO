"""Numerical and regression checks for the contact fixture."""

import numpy as np
import json
from score import load, rms
from trace import cameras, norm

for g in np.linspace(-1.56, 1.56, 141):
    s, c = np.sin(g), np.cos(g)
    t = np.linspace(g - np.pi / 2, g + np.pi / 2, 8193)
    mass = np.abs(np.sin(t)) * np.cos(t - g)
    integral = np.r_[0, np.cumsum((mass[1:] + mass[:-1]) * np.pi / (2 * 8192))]
    total = c + g * s
    np.testing.assert_allclose(integral[-1], total, rtol=1e-6)
    x, y = np.sin(t), np.cos(t)
    projected = (
        0.5 + (0.5 * np.sign(t) * (c * x * x + s * (t - x * y)) - np.pi / 4 * s) / total
    )
    assert np.max(abs(projected - integral / total)) < 2e-7
    assert np.min(np.diff(projected)) >= -1e-12
    u = np.minimum(abs(x), abs(y)) / (np.maximum(abs(x), abs(y)) + 1)
    q = u * u
    t0 = 2 * u * (1 - q * (1 / 3 - q * (1 / 5 - q * (1 / 7 - q / 9))))
    t1 = np.where(abs(x) > abs(y), np.pi / 2 - t0, t0)
    assert np.max(abs(np.where(y < 0, np.pi - t1, t1) - abs(t))) < 1.2e-5
regions = json.load(open("out/region.json"))
assert len(regions) == 4
for r in regions:
    assert r["mismatch"] == 0 and r["refine"] + r["clear"] + r["blocked"] == 786432
for v in [1, 2]:
    assert rms(load(v, "ref0") - load(v, "ref1")) * 0.5 < 0.004
    assert rms(load(v, "six") - load(v, "vbao")) < 0.001
    assert (
        rms(load(v, "areaSnapThickPolish") - load(v, "areaFastSnapThickPolish")) < 0.001
    )
    g = np.load(f"out/{v}-primary.npz")
    r = np.array(cameras[v - 1]["world"]).reshape(4, 4).T
    n = norm(load(v, "normal").reshape(-1, 3) * 2 - 1)
    assert np.mean(np.sum(n * (g["n"] @ r[:3, :3]), axis=1) > 0.999) > 0.999
    z = (g["p"] - r[:3, 3]) @ r[:3, 2]
    assert (
        np.percentile(abs(load(v, "depth") - 50 / 49.9 * (1 + 0.1 / z)), 99) < 0.00025
    )
print("Contact checks passed")

"""R11. Run in a fresh process to reproduce the study fixture sequence."""

import json
import numpy as np
import study as s


def measure(name, a, b):
    spans = np.stack((a, b), axis=-1).astype("f")
    a, b = spans.astype(float).transpose(2, 0, 1)
    truth = s.oracle(a, b)
    fine, continuous, peak, writes = s.dispatch("stream", spans)
    exact = continuous.view("f").astype(float)
    centers = (np.arange(128) + 0.5) / 4
    ref = np.zeros(len(a))
    for k in centers.reshape(4, 32):
        ref += ((a[:, :, None] <= k) & (k < b[:, :, None])).any(1).sum(1)
    assert np.array_equal(fine, ref)
    err = abs(exact - truth)
    assert err.max() < 2e-7
    # Reuse the original code to consume the same RNG and check the dense
    # control on the identical input, including animated phase locking.
    old = original(name, a, b)
    assert abs(old["fine"] - s.rmse(fine / 128 - truth)) < 1e-12
    stats = dict(
        n=len(a),
        fine=old["fine"],
        continuous=s.rmse(err),
        maximum=float(err.max()),
        mean_peak=float(peak.mean()),
        max_peak=int(peak.max()),
        mean_edge_writes=float(writes.mean()),
    )
    if name == "fence":
        stats["motion"] = s.rmse(np.diff((exact - truth).reshape(16, -1), axis=0))
    return stats


original = s.test
s.test = measure
rows = s.unions()
# Advance the same random stream as the original three moving box scenes.
for _ in range(3):
    for shape in [(1024, 1, 3), (1024, 1, 1), (1024, 1, 3)]:
        s.rng.random(shape)
    s.rng.normal(size=(1024, 16, 3))
    s.rng.random((1024, 1, 1))
rows["fence"] = s.fence()
gap = np.arange(12)[None, :] + s.rng.uniform(0.14, 0.16, (4096, 1))
rows["fine_gaps"] = measure("fine_gaps", gap, gap + 0.20)
for name, row in json.load(open("results.json"))["unions"].items():
    assert abs(row["fine"] - rows[name]["fine"]) < 1e-12
print(json.dumps(rows, indent=2))

"""Aggregate raw timestamp spans and score exactly the sampled reference pixels."""

import base64, json, sys
from pathlib import Path
import numpy as np

root = Path("out")
ref = np.load(root / "reference.npz")
valid = ref["valid"]
truth = ref["ref"][valid].astype(float)
rows = {}
values = {}
for path in sorted(root.glob("dawn-*.json")):
    variant = path.stem[5:]
    row = json.loads(path.read_text())
    a = np.frombuffer(base64.b64decode(row.pop("raw")), "<f2").astype(float)[valid]
    assert a.size == truth.size and np.isfinite(a).all() and a.std() > 0.001
    assert row["passes"] >= 2
    values[variant] = a
    row.update(
        median_ms=float(np.median(row["ms"])),
        rmse=float(np.sqrt(np.mean((a - truth) ** 2))),
        bias=float((a - truth).mean()),
    )
    rows[variant] = row
for k, v in values.items():
    other = "coreLite" if "Lite" in k else "coreDeep"
    if other not in values:
        continue
    diff = (v - truth) ** 2 - (values[other] - truth) ** 2
    # Descriptive paired spatial block sampling. Conditional on this scene
    # and these reference rays. Not a confidence interval for other scenes.
    if valid.all():
        tiles = diff.reshape(12, 15, 20, 16).mean((1, 3)).ravel()
        rng = np.random.default_rng(29)
        means = tiles[rng.integers(0, tiles.size, (2000, tiles.size))].mean(1)
        rows[k]["paired_mse_delta_95pct_vs_" + other] = np.quantile(
            means, [0.025, 0.975]
        ).tolist()
print(
    json.dumps(
        dict(
            resolution=[2560, 1440],
            frame="louver 2",
            samples=int(valid.sum()),
            rays=512,
            reference_noise=float(ref["noise"]),
            results=rows,
        ),
        indent=2,
    )
)

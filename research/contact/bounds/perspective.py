"""Animated front-depth fixtures against brute discrete perspective probes."""

import json
import numpy as np
from pathlib import Path
from wgpu.utils.compute import compute_with_buffers

rng = np.random.default_rng(912)
rows = []
y, x = np.indices((128, 128))
for frame in range(8):
    z = np.full((128, 128), 20.0, "f")
    for j in range(9):
        u = x - 15 - 12 * j - 6 * np.sin(j + frame * 0.4) - 0.15 * (y - 64)
        in_box = (abs(u) < 3.7) & (abs(y - 64) < 46)
        z[in_box] = 1.35 + 0.045 * j
    layers = []
    l = np.stack([z, z], axis=2)
    while True:
        layers.append(l.reshape(-1, 2))
        if len(l) == 1:
            break
        a = l.reshape(len(l) // 2, 2, len(l) // 2, 2, 2)
        l = np.stack(
            [a[:, :, :, :, 0].min((1, 3)), a[:, :, :, :, 1].max((1, 3))], axis=2
        )
    n = 1024
    p = np.zeros((n, 8, 3, 4), "f")
    t = np.arange(8)[None, :, None] / 7
    p[:, :, 0, :3] = rng.uniform(
        [-1.1, -1.1, 1.78], [1.1, 1.1, 2.06], (n, 1, 3)
    ) + t * rng.uniform([-0.5, -0.5, -0.75], [0.5, 0.5, -0.2], (n, 1, 3))
    p[:, :, 1, 0] = 0.017
    p[:, :, 2, 1] = 0.017
    p[:, :, 1:, 2] = rng.uniform(-0.004, 0.004, (n, 1, 2))
    lanes = np.arange(16, dtype="f")[None, None, :, None]
    v = (
        p[:, :, 0, None, :3]
        + (lanes % 4) * p[:, :, 1, None, :3]
        + (lanes // 4) * p[:, :, 2, None, :3]
    )
    uv = np.floor(64 + 96 * v[:, :, :, :2] / v[:, :, :, 2:]).astype(int)
    valid = ((uv >= 0) & (uv < 128)).all(-1)
    X, Y = np.moveaxis(np.clip(uv, 0, 127), -1, 0)
    depth = z[Y, X]
    hit = (valid & (depth <= v[:, :, :, 2]) & (depth >= v[:, :, :, 2] - 0.065)).any(1)
    off = ~valid.all(1) & ~hit
    raw = compute_with_buffers(
        {0: p, 1: np.concatenate(layers)},
        {2: n * 16},
        Path("perspective.wgsl").read_text(),
        n=n // 64,
    )
    h, o, k, r = np.frombuffer(raw[2], "u4").reshape(-1, 4).T
    bits = 1 << np.arange(16)
    assert np.array_equal(hit @ bits, h) and np.array_equal(off @ bits, o)
    rows.append([hit.sum(), off.sum(), int((k == 0).sum()), k.sum(), r.sum()])
h, o, c, k, r = map(int, np.sum(rows, axis=0))
print(
    json.dumps(
        dict(
            rays=8 * n * 16,
            hit=h,
            unknown=o,
            no_fallback_packets=c,
            packets=8 * n,
            brute_probes=8 * n * 16 * 8,
            fallback_probe_slots=k * 16,
            hierarchy_reads=r,
            mismatches=0,
        ),
        indent=2,
    )
)

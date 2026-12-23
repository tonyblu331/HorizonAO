"""Compare curved receivers to float64 Moller-Trumbore. No CPU correction."""

import json
import numpy as np
from pathlib import Path
from wgpu.utils.compute import compute_with_buffers
from mesh import scene


def unit(x):
    return x / np.linalg.norm(x, axis=-1, keepdims=True)


def run(curvature):
    frames = 8
    mesh = np.array([scene(t * 0.37) for t in range(frames)])
    faces = np.pad(mesh, ((0, 0), (0, 0), (0, 0), (0, 1))).reshape(-1, 3, 4)
    x, y = (
        np.indices((48, 48))
        .reshape(2, 24, 2, 24, 2)
        .transpose(0, 1, 3, 2, 4)
        .reshape(2, -1, 4)
        / 44
        - 0.54
    )
    z = curvature * (x * x + y * y) * 0.32
    start = np.stack((x, y, z), axis=-1).astype("f")
    normal = unit(
        np.stack(
            (-0.64 * curvature * x, -0.64 * curvature * y, np.ones_like(z)), axis=-1
        )
    )
    tangent = unit(np.cross(normal, [0, 1, 0]))
    bitangent = np.cross(normal, tangent)
    data = []
    ref = []
    for t, tris in enumerate(mesh):
        for j in range(8):
            r = np.sqrt((j + 0.5) / 8)
            a = j * 2.399963
            d = (
                r * (np.cos(a) * tangent + np.sin(a) * bitangent)
                + np.sqrt(1 - r * r) * normal
            ).astype("f")
            buf = np.zeros((len(x), 9, 4), "f")
            buf[:, :8:2, :3] = start
            buf[:, 1:8:2, :3] = d
            buf.view("u4")[:, 8, :2] = [t * len(tris), len(tris)]
            data.append(buf)
            hit = np.zeros_like(x, bool)
            for p, q, s in tris.astype(float):
                e, f = q - p, s - p
                h = np.cross(d, f)
                det = h @ e
                v = start - p
                u = (v * h).sum(-1) / det
                k = np.cross(v, e)
                w = (k * d).sum(-1) / det
                dist = (k @ f) / det
                hit |= (u >= 0) & (w >= 0) & (u + w <= 1) & (dist >= 0) & (dist <= 1)
            ref.append(hit @ np.array([1, 2, 4, 8]))
    ref = np.concatenate(ref)
    out = compute_with_buffers(
        {0: np.concatenate(data), 1: faces},
        {2: len(ref) * 16},
        Path("varying.wgsl").read_text(),
        n=len(ref) // 64,
    )
    hit, tests, blocked, cert = np.frombuffer(out[2], "u4").reshape(-1, 4).T
    errors = int(np.bitwise_count(hit ^ ref).sum())
    assert not errors, (errors, np.flatnonzero(hit != ref)[:8])
    return dict(
        rays=4 * len(ref),
        resolved_without_lane_tests=float(cert.mean()),
        tests_per_group=float(tests.mean()),
        errors=errors,
    )


print(json.dumps({str(k): run(k) for k in (0, 0.45, 1)}, indent=2))

"""Joint occluders on a plane. Independent float64 Moller-Trumbore reference."""

import json
import numpy as np
from pathlib import Path
from wgpu.utils.compute import compute_with_buffers


def scene(t):
    # Layered tilted cards, moving leaves and a folding fan.
    tris = []

    def card(c, x, y):
        a, b, c, d = (
            np.asarray(c) + i * np.array(x) + j * np.array(y)
            for i, j in [(-1, -1), (1, -1), (1, 1), (-1, 1)]
        )
        tris.extend([[a, b, c], [a, c, d]])

    card([-0.2 + 0.13 * np.sin(t), 0.04, 0.27], [0.26, 0, 0.04], [0, 0.38, -0.03])
    for j in range(5):
        card(
            [0.03 + 0.075 * j, 0.22 * np.cos(t + j), 0.16 + 0.04 * j],
            [0.013, 0.005, 0.002],
            [0.045 * np.sin(t + j), 0.23, 0.024],
        )
    for j in range(7):
        ang = j * 2.4 + t * 0.3
        c = np.array(
            [0.3 * np.cos(ang), 0.36 * np.sin(ang), 0.43 + 0.1 * np.cos(t + j)]
        )
        x = np.array([0.09 * np.cos(ang), 0.09 * np.sin(ang), 0.06 * np.cos(j + t)])
        y = np.array([-0.04 * np.sin(ang), 0.04 * np.cos(ang), 0.015])
        tris.extend([[c - x, c + y, c + x], [c - x, c + x, c - y]])
    return np.array(tris, "f")


def reference(o, d, tris):
    o = o.astype(float)
    d = d.astype(float)
    result = np.zeros(o.shape[:-1], bool)
    for a, b, c in tris.astype(float):
        e, f = b - a, c - a
        p = np.cross(d, f)
        det = p @ e
        assert abs(det) > 1e-7
        v = o - a
        u = (v @ p) / det
        q = np.cross(v, e)
        w = (q @ d) / det
        t = (q @ f) / det
        result |= (u >= 0) & (w >= 0) & (u + w <= 1) & (t >= 0) & (t <= 1)
    return result


frames = 12
side = 16
nd = 8
mesh = np.array([scene(i * 0.27) for i in range(frames)])
tri = np.pad(mesh, ((0, 0), (0, 0), (0, 0), (0, 1))).reshape(-1, 3, 4)
n = side**2
tile = np.zeros((frames, nd, n, 4, 4), "f")
xy = np.indices((side, side)).reshape(2, -1).T
step = 1.1 / (side * 4)
tile[:, :, :, 1, 0] = step
tile[:, :, :, 2, 1] = step
tile[:, :, :, 0, 3] = mesh.shape[1]
rays = np.arange(16)
refs = []
for i, ts in enumerate(mesh):
    base = (xy * 4 + 0.5) * step - 0.55 + [0.03 * np.sin(0.27 * i), 0.0]
    tile[i, :, :, 0, :2] = base
    tile[i, :, :, 3, 3] = i * len(ts)
    for j in range(nd):
        angle = j * 2.399963
        r = np.sqrt((j + 0.5) / nd)
        tile[i, j, :, 3, :3] = [
            r * np.cos(angle),
            r * np.sin(angle),
            np.sqrt(1 - r * r),
        ]
        a, x, y, d = tile[i, j, :, :, :3].astype(float).transpose(1, 0, 2)
        starts = (
            a[:, None, :]
            + x[:, None, :] * (rays % 4)[:, None]
            + y[:, None, :] * (rays // 4)[:, None]
        )
        refs.append(reference(starts, d[0], ts))
ref = np.array(refs).reshape(-1, 16)
N = len(ref)
out = compute_with_buffers(
    {0: tile, 1: tri}, {2: N * 16}, Path("packets.wgsl").read_text(), n=(N + 63) // 64
)
mask, unresolved, proof, counts = np.frombuffer(out[2], "u4").reshape(-1, 4).T
bits = 1 << rays
expected = ref @ bits
guard = proof >> 16
proof = proof & 65535
raw_error = int(np.bitwise_count(mask ^ expected).sum())
assert not np.any((mask ^ expected) & ~guard)
# Separate solver for flagged edge cases. Solve the three linear
# equations directly, independent of the cross-product reference.
mask = mask.astype("i8")
for i in np.flatnonzero(guard):
    A, X, Y, D = tile.reshape(-1, 4, 4)[i].astype(float)
    triangles = mesh[i // (nd * n)].astype(float)
    for lane in np.flatnonzero(guard[i] & bits):
        start = A[:3] + (lane % 4) * X[:3] + (lane // 4) * Y[:3]
        mask[i] &= ~bits[lane]
        for a, b, c in triangles:
            M = np.column_stack((b - a, c - a, -D[:3]))
            if abs(np.linalg.det(M)) < 1e-14:
                raise ValueError("coplanar inputs require a separate convention")
            u, v, t = np.linalg.solve(M, start - a)
            if u >= 0 and v >= 0 and u + v <= 1 and 0 <= t <= 1:
                mask[i] |= bits[lane]
                break
fail = mask ^ expected
assert not np.any(fail), np.flatnonzero(fail)[:20]
assert not np.any(proof & ~expected)
assert not np.any(expected & ~(proof | unresolved))
parent = counts >> 16
tests = counts & 65535
motion = np.diff(ref.reshape(frames, -1).astype(int), axis=0)
print(
    json.dumps(
        dict(
            packets=N,
            triangles=len(ts),
            decisions=ref.size,
            changes=int(np.count_nonzero(motion)),
            new_clear=int((motion < 0).sum()),
            parent_resolved=float(np.mean(parent == 0)),
            fully_resolved=float(np.mean(unresolved == 0)),
            joint_full=int(np.sum((parent > 0) & (proof == 65535))),
            certified_lanes=float(1 - np.bitwise_count(unresolved).mean() / 16),
            actual_lane_triangle_tests=int(tests.sum()),
            naive_lane_triangle_tests=ref.size * len(ts),
            fallback_tests_per_packet=float(tests.mean()),
            raw_f32_errors=raw_error,
            guarded_lanes=int(np.bitwise_count(guard).sum()),
            mismatches=0,
        ),
        indent=2,
    )
)

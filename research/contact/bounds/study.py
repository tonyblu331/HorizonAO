"""Run from this directory with NumPy 2 and wgpu 0.33. No network or assets."""

import ctypes as ct
import json
import subprocess
import tempfile
from pathlib import Path

import numpy as np
from wgpu.utils import get_default_device
from wgpu.utils.compute import compute_with_buffers

rng = np.random.default_rng(91237)
bits = np.uint32(1) << np.arange(32, dtype="u4")
device = get_default_device()
report = dict(adapter=dict(device.adapter.info), physical_frame_ms=None)


def dispatch(name, data):
    n = len(data)
    out = compute_with_buffers(
        {0: np.ascontiguousarray(data)},
        {1: 16 * n},
        Path(name + ".wgsl").read_text(),
        n=(n + 63) // 64,
    )
    return np.frombuffer(out[1], "u4").reshape(n, 4).copy().T


def oracle(a, b):
    # Exact continuous union for the supplied float32 endpoints in float64.
    order = a.argsort(1)
    l, r = (np.take_along_axis(v, order, 1) for v in (a, b))
    right = np.maximum.accumulate(r, 1)
    return (
        np.maximum(0, r - np.maximum(l, np.c_[np.zeros(len(a)), right[:, :-1]])).sum(1)
        / 32
    )


def samples(seed):
    x = seed[:, None] ^ (np.arange(32, dtype="u4") * np.uint32(0x9E3779B9))
    for shift, mul in [(16, 0x7FEB352D), (15, 0x846CA68B)]:
        x = (x ^ (x >> shift)) * np.uint32(mul)
    return np.arange(32) + (((x ^ (x >> 16)) >> 8) / 2**24)


def rmse(x):
    return float(np.sqrt(np.mean(x * x)))


def test(name, a, b):
    n = len(a)
    data = np.zeros((n, 26), "f")
    data[:, 0:24:2] = a
    data[:, 1:24:2] = b
    seed = data.view("u4")[:, 24]
    moving = name == "fence"
    size = n // 16 if moving else n
    seed[:] = np.resize(rng.integers(0, 2**32, size, dtype="u4"), n)
    a, b = (data[:, j:24:2].astype(float) for j in [0, 1])
    truth = oracle(a, b)
    mask, low, high, packed = dispatch("intervals", data)
    fine = (packed >> 16) / 128
    packed = packed & 65535
    count = np.bitwise_count(mask)
    x = samples(seed)[:, None, :]
    l, r = a[:, :, None], b[:, :, None]
    direct = ((x >= l) & (x < r)).any(1)
    assert np.array_equal(direct @ bits, mask)
    assert np.array_equal(direct.sum(1), count)
    assert not np.any((low & ~mask) | (mask & ~high))
    lo, hi = (np.bitwise_count(m).astype(float) / 32 for m in [low, high])
    assert np.all((lo <= truth) & (truth <= hi))
    # Repo's rounding rule, eight uniform phases as a surrogate for atlas noise.
    k = np.arange(32)
    w = r - l
    z = np.resize(rng.random((size, 8)), (n, 8))[:, np.arange(12) % 8, None]
    old = (
        (
            ((w >= 1) & (k + 0.5 >= l) & (k + 0.5 <= r))
            | ((w < 1) & (w > 1e-5) & (k == np.floor((l + r) / 2)) & (z < w))
        )
        .any(1)
        .mean(1)
    )
    # Spend at most four sector subdivisions per slice on uncertain boundaries.
    # Control spends the identical count at evenly spaced sectors.
    unknown = ((high ^ low)[:, None] & bits) != 0
    budget = np.minimum(4, unknown.sum(1))
    row, index = np.where(unknown & (unknown.cumsum(1) <= 4))
    rank = np.arange(len(row)) - np.repeat(budget.cumsum() - budget, budget)
    uniform = ((rank + 0.5) * 32 / budget[row]).astype(int)
    # Independent midpoint oracle in four batches to bound memory.
    ref = np.zeros(n)
    for part in range(4):
        centers = (k + 32 * part + 0.5) / 128 * 32
        ref += ((l <= centers) & (centers < r)).any(1).sum(1)
    assert np.array_equal(ref / 128, fine)
    stats = dict(fine=rmse(fine - truth))
    for mode, key in [("uncertain", index), ("uniform", uniform)]:
        sub = key[:, None, None] + np.arange(4) / 4
        left, right = l[row], r[row]
        inside = ((left <= sub) & (right >= sub + 0.25)).any(1).mean(1)
        possible = ((left < sub + 0.25) & (right > sub) & (right > left)).any(1).mean(1)

        def adjust(base, part, parent):
            delta = part - ((parent[row] & bits[key]) != 0)
            return base + np.bincount(row, delta, minlength=n) / 32

        lower, upper = adjust(lo, inside, low), adjust(hi, possible, high)
        assert np.all(
            (lower <= truth) & (truth <= upper) & (lower >= lo) & (upper <= hi)
        )
        if mode == "uncertain":
            assert np.array_equal(packed & 255, lower * 128)
            assert np.array_equal(packed >> 8, upper * 128)
        stats[mode] = dict(
            width=float((upper - lower).mean()), rmse=rmse((upper + lower) / 2 - truth)
        )
    if moving:

        def temporal(x):
            return rmse(np.diff((x - truth).reshape(16, -1), axis=0))

        stats["motion"] = dict(
            baseline=temporal(old),
            fine=temporal(fine),
            hash=temporal(count / 32),
            refined=temporal(((packed & 255) + (packed >> 8)) / 256),
        )
    return dict(
        n=n,
        baseline=rmse(old - truth),
        hash=rmse(count / 32 - truth),
        bias=float((count / 32 - truth).mean()),
        width=float((hi - lo).mean()),
        mean_refinements=float(budget.mean()),
        **stats
    )


def unions():
    n = 4096
    a = rng.uniform(0, 29, (n, 12))
    u = np.tile(a[:, :3], 4)
    g = np.arange(12)[None, :]
    s = g + rng.uniform(0, 0.6, (n, 1))
    q = g + (rng.random((n, 1)) + g * 0.61803398875) % 1
    fixtures = {
        "random": (a, a + rng.uniform(0.05, 2.8, a.shape)),
        "duplicates": (u, u + 0.25),
        "slats": (s, s + 0.25),
        "resonance": (q, q + 0.25),
    }
    # Inclusive endpoints, exact bit boundaries, empty intervals, tiny intervals.
    z = np.zeros((7, 12))
    z[:, 0] = [0, 0, 31, 32, 1, 0.5, 0]
    end = z.copy()
    end[:, 0] = [0, 32, 32, 32, 1.0000002, 1.5, 1e-6]
    fixtures["edges"] = (z, end)
    return {k: test(k, *v) for k, v in fixtures.items()}


def classifier():
    with tempfile.TemporaryDirectory() as tmp:
        lib = tmp + "/ref.so"
        subprocess.run(
            [
                "g++",
                "-std=c++17",
                "-O3",
                "-shared",
                "-fPIC",
                "../regional.cpp",
                "-o",
                lib,
            ],
            check=True,
        )
        fn = ct.CDLL(lib).classify
        fn.restype = None
        return fn


def region(fn, kind):
    n = 1024
    uv = np.indices((4, 4)).reshape(2, 16).T / 1.5 - 1
    grid = np.c_[uv, 0.36 * uv[:, 0] + 0.21 * uv[:, 1]]
    origins = rng.uniform(
        [-0.45, -0.4, -0.08], [0.45, 0.4, 0.08], (n, 1, 3)
    ) + grid * rng.uniform(0.002, 0.08, (n, 1, 1))
    dirs = rng.uniform([-0.3, -0.3, 0.65], [0.3, 0.3, 1], (n, 1, 3))
    dirs = dirs + rng.normal(size=(n, 16, 3)) * rng.uniform(0, 0.09, (n, 1, 1))
    dirs /= np.linalg.norm(dirs, axis=2, keepdims=True)
    if kind == "embedded":
        origins[:, :, 2] += 0.41
    frames = []
    prev = None
    flips = 0
    for frame in range(12):
        t = frame * 0.35
        center = np.array([0.08 * np.sin(t), 0.035 * np.cos(t), 0.41])
        w = 0.55 * np.sin(t)
        s, c = np.sin(w), np.cos(w)
        rot = np.array([[c, 0, s], [0, 1, 0], [-s, 0, c]])
        # Cycle local axes and reverse to exercise all six crossing directions.
        rot = np.roll(rot, frame % 3, axis=1) * (-1 if frame % 2 else 1)
        h = np.roll(
            np.array([0.2, 0.28, 0.005 if kind == "thin" else 0.09], "f"), frame % 3
        )
        o = np.ascontiguousarray(
            (origins + [0.02 * np.cos(t), 0, 0] - center) @ rot, "f"
        )
        d = np.ascontiguousarray(dirs @ rot, "f")
        box = np.r_[-h, h]
        valid = np.ones(1, "B")
        flags = np.empty(n, "b")
        fn(n, o.ctypes, d.ctypes, box.ctypes, valid.ctypes, 1, flags.ctypes)
        # Independent float64 slab intersection for closed-solid overlap.
        l = (-h.astype(float) - o) / d
        r = (h.astype(float) - o) / d
        hit = np.maximum(0, np.minimum(l, r).max(2)) <= np.minimum(
            1, np.maximum(l, r).min(2)
        )
        if prev is not None:
            flips += int((hit != prev).sum())
        prev = hit
        packet = np.zeros((n, 33, 4), "f")
        packet[:, 0:32:2, :3] = o
        packet[:, 1:32:2, :3] = d
        packet[:, 32, :3] = h
        linear, cross, mask, cost = dispatch("region", packet)
        for f in (np.where(flags < 0, 2, flags), linear, cross):
            assert not np.any(((f == 1) & ~hit.all(1)) | ((f == 0) & hit.any(1)))
        assert np.array_equal(mask, hit @ bits[:16])
        assert np.array_equal(cost, (cross == 2) * 16)
        frames.append(
            [
                (flags >= 0).mean(),
                (linear != 2).mean(),
                (cross != 2).mean(),
                (hit.all(1) | ~hit.any(1)).mean(),
                cost.mean(),
            ]
        )
    return dict(
        packets=n * 12,
        changed_rays=flips,
        **dict(
            zip(
                ["current", "linear", "cross", "homogeneous", "fallback_per_packet"],
                np.mean(frames, 0).tolist(),
            )
        )
    )


def fence():
    # 16 frames, vertical slats over a line of stationary upward-facing receivers.
    # One signed slice, unit radius, all segments strictly inside the radius.
    t = np.arange(16)[:, None, None] * 0.18
    x = np.linspace(-0.28, 0.28, 512)[None, :, None]
    i = np.arange(12)[None, None, :]
    dx = (i - 5.5) * 0.08 + 0.045 * np.sin(t + i * 0.7) - x
    z = 0.11 + 0.055 * np.cos(i + t)

    def u(height):
        return (16 + 16 * dx * np.abs(dx) / (height**2 + dx**2)).reshape(-1, 12)

    a, b = u(z), u(z + 0.03 + 0.07 * (i % 3 == 0))
    return test("fence", np.minimum(a, b), np.maximum(a, b))


if __name__ == "__main__":
    report["unions"] = unions()
    fn = classifier()
    report["regional"] = {k: region(fn, k) for k in ["thin", "thick", "embedded"]}
    report["unions"]["fence"] = fence()
    # Phase-locked gaps between adjacent 128-grid midpoints.
    gap = np.arange(12)[None, :] + rng.uniform(0.14, 0.16, (4096, 1))
    report["unions"]["fine_gaps"] = test("fine_gaps", gap, gap + 0.20)
    print(json.dumps(report, indent=2))

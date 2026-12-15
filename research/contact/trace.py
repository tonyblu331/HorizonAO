"""One-bounce finite-radius accessibility in linear space, no lighting or falloff."""

import numpy as np, json, time
from embreex.rtcore_scene import EmbreeScene
from embreex.mesh_construction import TriangleMesh

mesh = np.fromfile("out/mesh.bin", "f").reshape(-1, 3, 7)
cameras = json.load(open("out/cameras.json"))


def acceleration(tris):
    scene = EmbreeScene()
    return scene, TriangleMesh(scene, np.ascontiguousarray(tris, dtype="f"))


def norm(a):
    return a / np.maximum(np.linalg.norm(a, axis=-1, keepdims=True), 1e-15)


def primary(camera, scene):
    w, h = camera["w"], camera["h"]
    m = np.array(camera["world"]).reshape(4, 4).T
    y, x = np.indices((h, w))
    f = 2 * np.tan(np.deg2rad(camera["fov"] / 2)) / h
    directions = np.stack(
        [(x + 0.5 - w / 2) * f, (h / 2 - y - 0.5) * f, -np.ones_like(y)], axis=-1
    )
    d = norm(directions.reshape(-1, 3) @ m[:3, :3].T).astype("f")
    o = np.broadcast_to(m[:3, 3], d.shape).astype("f", order="C")
    hit = scene.run(o, d, output=1)
    i = hit["primID"]
    p = o + hit["tfar"][:, None] * d
    u, v = hit["u"][:, None], hit["v"][:, None]
    normals = mesh[i, :, 3:6]
    n = norm(normals[:, 0] * (1 - u - v) + normals[:, 1] * u + normals[:, 2] * v)
    valid = i >= 0
    p[~valid] = 0
    return p, n, np.where(valid, mesh[i, 0, 6], -1).astype(int), i


def visible(p, n, ids, w, h):
    # Front-layer depth mesh. Keep continuous local triangles only.
    grid = np.arange(w * h).reshape(h, w)
    a = grid[:-1, :-1].ravel()
    idx = np.concatenate(
        [np.stack([a, a + 1, a + w], 1), np.stack([a + 1, a + w + 1, a + w], 1)]
    )
    ok = (ids[idx[:, 0]] >= 0) & (ids[idx] == ids[idx[:, :1]]).all(1)
    tri = p[idx[ok]]
    return tri[(np.linalg.norm(tri - np.roll(tri, 1, axis=1), axis=2) < 0.08).all(1)]


def sample(scene, p, n, ids, spp, seed, radius=1):
    # Two independently scrambled stratified disk sequences.
    rng = np.random.default_rng(seed)
    out = np.ones(len(p), "f")
    active = np.flatnonzero(ids >= 0)
    steps = np.arange(spp, dtype="f")[None, :]
    for start in range(0, len(active), 2048):
        ix = active[start : start + 2048]
        N = n[ix]
        T = norm(
            np.cross(N, np.where(abs(N[:, :1]) < 0.9, [1, 0, 0], [0, 1, 0]))
        ).astype("f")
        B = np.cross(N, T)
        u = (steps + rng.random((len(ix), 1), dtype="f")) / spp
        theta = (
            steps * 0.61803398875 + rng.random((len(ix), 1), dtype="f")
        ) * np.float32(2 * np.pi)
        d = (
            (np.sqrt(u) * np.cos(theta))[..., None] * T[:, None]
            + (np.sqrt(u) * np.sin(theta))[..., None] * B[:, None]
            + np.sqrt(1 - u)[..., None] * N[:, None]
        )
        origins = np.repeat(p[ix] + N * 0.0002, spp, axis=0)
        blocked = (
            scene.run(
                origins,
                d.reshape(-1, 3),
                np.full(len(origins), radius, "f"),
                query="OCCLUDED",
            )
            >= 0
        )
        out[ix] = 1 - blocked.reshape(-1, spp).mean(1)
    return out


if __name__ == "__main__":
    scene, geo = acceleration(mesh[:, :, :3])
    for view, camera in enumerate(cameras, 1):
        start = time.time()
        p, n, ids, prim = primary(camera, scene)
        np.savez(f"out/{view}-primary.npz", p=p, n=n, ids=ids, prim=prim)
        for j in [0, 1]:
            a = sample(scene, p, n, ids, 256, 392 + j)
            np.save(f"out/{view}-ref{j}.npy", a)
            print(view, j, a.mean(), time.time() - start, flush=True)
        front, fg = acceleration(visible(p, n, ids, camera["w"], camera["h"]))
        np.save(f"out/{view}-front.npy", sample(front, p, n, ids, 128, 392))
        print(view, "front", time.time() - start, flush=True)

"""From research/contact after node export.mjs --holdout."""

import sys, os

sys.path.insert(0, ".")
from trace import mesh, cameras, acceleration, sample, norm, np

small = os.getenv("AO_SMALL") == "1"
w, h = (384, 256) if small else (2560, 1440)
cam = cameras[1]
m = np.array(cam["world"]).reshape(4, 4).T
y, x = np.indices((h // 8, w // 8)) * 8
x, y = (
    z + np.random.default_rng(seed).integers(0, 8, z.shape)
    for seed, z in enumerate((x, y))
)
if small:
    y, x = np.indices((h, w))
f = 2 * np.tan(np.deg2rad(cam["fov"] / 2)) / h
d = norm(
    np.stack(
        [(x + 0.5 - w / 2) * f, (h / 2 - y - 0.5) * f, -np.ones_like(x)], -1
    ).reshape(-1, 3)
    @ m[:3, :3].T
).astype("f")
o = np.broadcast_to(m[:3, 3], d.shape).astype("f", order="C")
scene, geo = acceleration(mesh[:, :, :3])
hit = scene.run(o, d, output=1)
i = hit["primID"]
p = o + hit["tfar"][:, None] * d
u, v = hit["u"][:, None], hit["v"][:, None]
a, b, c = mesh[i, :, 3:6].transpose(1, 0, 2)
n = norm(a * (1 - u - v) + b * u + c * v)
s, t = [sample(scene, p, n, i, 256, seed) for seed in (392, 393)]
np.savez(
    "out/small.npz" if small else "out/reference.npz",
    index=(y * w + x).ravel(),
    ref=(s + t) / 2,
    valid=i >= 0,
    noise=np.sqrt(np.mean((s[i >= 0] - t[i >= 0]) ** 2)) / 2,
)
print(len(i), sum(i >= 0), s.mean())

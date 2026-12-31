import os
from trace import mesh, cameras, acceleration, primary, sample, np

scene, geo = acceleration(mesh[:, :, :3])
assert len(cameras) == 3
for v, cam in enumerate(cameras, 1):
    p, n, ids, prim = primary(cam, scene)
    print(v, ids.min(), flush=True)
    np.savez(f"out/{v}-primary.npz", p=p, n=n, ids=ids, prim=prim)
    for radius in ([1, 0.25, 1.5] if v == 2 and "SCENE" not in os.environ else [1]):
        for j in [0, 1]:
            a = sample(scene, p, n, ids, 128, 392 + j, radius)
            np.save(f"out/{v}-{radius}-ref{j}.npy", a.reshape(cam["h"], cam["w"]))

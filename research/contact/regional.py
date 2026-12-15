import ctypes as ct, json
from trace import cameras, mesh, acceleration, norm, np

scene, geo = acceleration(mesh[:, :, :3])
classify = ct.CDLL("./out/region.so").classify
classify.restype = None
boxes = []
w, h = cameras[0]["w"], cameras[0]["h"]
solid = np.array(json.load(open("out/solid.json")), np.uint8)
for k in range(len(solid)):
    tri = mesh[mesh[:, 0, 6] == k, :, :3].reshape(-1, 3)
    boxes.append([tri.min(0), tri.max(0)])
boxes = np.array(boxes, "f")


def tile(x):
    return np.ascontiguousarray(
        x.reshape(h // 4, 4, w // 4, 4, 3).transpose(0, 2, 1, 3, 4).reshape(-1, 16, 3),
        "f",
    )


stats = []
for rotated in (False, True):
    for view in range(1, len(cameras) + 1):
        g = np.load(f"out/{view}-primary.npz")
        assert g["ids"].min() >= 0
        n = tile(g["n"])
        o = tile(g["p"] + 0.0002 * g["n"])
        t = norm(
            np.cross(n, np.where(abs(n[:, :, :1]) < 0.9, [1, 0, 0], [0, 1, 0]))
        ).astype("f")
        b = np.cross(n, t)
        result = np.zeros(n.shape[:2], "f")
        counts = np.zeros(3, int)
        mismatches = 0
        shift = (
            np.random.default_rng(418).random((len(n), 1, 1)) * np.pi * 2
            if rotated
            else 0
        )
        for j in range(32):
            r = np.sqrt((j + 0.5) / 32)
            a = j * np.pi * (3 - np.sqrt(5)) + shift
            d = np.ascontiguousarray(
                t * (r * np.cos(a)) + b * (r * np.sin(a)) + n * np.sqrt(1 - r * r), "f"
            )
            flag = np.empty(len(n), np.int8)
            classify(
                len(n),
                ct.c_void_p(o.ctypes.data),
                ct.c_void_p(d.ctypes.data),
                ct.c_void_p(boxes.ctypes.data),
                ct.c_void_p(solid.ctypes.data),
                len(boxes),
                ct.c_void_p(flag.ctypes.data),
            )
            counts += np.bincount(flag + 1, minlength=3)

            def query(p, v):
                return (
                    scene.run(
                        p.reshape(-1, 3),
                        v.reshape(-1, 3),
                        np.ones(p.size // 3, "f"),
                        query="OCCLUDED",
                    )
                    >= 0
                ).reshape(-1, 16)

            hit = np.repeat((flag == 1)[:, None], 16, axis=1)
            need = flag == -1
            if need.any():
                hit[need] = query(o[need], d[need])
            mismatches += int(np.count_nonzero(query(o, d) != hit))
            result += ~hit
        a = (
            result.reshape(h // 4, w // 4, 4, 4).transpose(0, 2, 1, 3).reshape(h, w)
            / 32
        )
        stats.append(
            dict(
                rotated=rotated,
                view=view,
                refine=int(counts[0]),
                clear=int(counts[1]),
                blocked=int(counts[2]),
                mismatch=mismatches,
            )
        )
        print(stats[-1], flush=True)
        assert mismatches == 0
        name = "rotated" if rotated else "regional"
        np.save(f"out/{view}-{name}.npy", a)
json.dump(stats, open("out/region.json", "w"))

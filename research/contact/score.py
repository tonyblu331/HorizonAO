import numpy as np, json, pathlib
from trace import cameras, norm


def rms(x):
    return float(np.mean(x * x) ** 0.5)


def load(v, name):
    return np.load(f"out/{v}-{name}.npy").ravel()


def score(v):
    a, b = load(v, "ref0"), load(v, "ref1")
    ref = (a + b) * 0.5
    g = np.load(f"out/{v}-primary.npz")
    ids = g["ids"]
    R = np.array(cameras[v - 1]["world"]).reshape(4, 4).T[:3, :3]
    n = norm(load(v, "normal").reshape(-1, 3) * 2 - 1)
    cos = np.sum(n * (g["n"] @ R), axis=1)
    viewz = (g["p"] - np.array(cameras[v - 1]["world"])[12:15]) @ R[:, 2]
    depth = 50 / 49.9 * (1 + 0.1 / viewz)
    print(
        "view",
        v,
        "reference",
        ref.mean(),
        "split SE",
        rms(a - b) / 2,
        "normals dot >.999",
        np.mean(cos > 0.999),
        "depth abs p99",
        np.percentile(abs(depth - load(v, "depth")), 99),
    )
    out = {}
    for f in sorted(pathlib.Path("out").glob(f"{v}-*.npy")):
        k = f.stem[2:]
        if k in ["normal", "depth", "ref0", "ref1"]:
            continue
        x = load(v, k)
        e = x - ref
        masks = {
            "all": ids >= 0,
            "steps": (ids >= 6) & (ids <= 10),
            "knot": ids == 4,
            "sphere": ids == 5,
            "rail": ids > 10,
            "floor": ids == 0,
            "wall": (ids == 1) | (ids == 2),
            "dark": ref < 0.6,
        }
        out[k] = {
            name: {
                "rmse": rms(e[m]),
                "bias": float(e[m].mean()),
                "mae": float(abs(e[m]).mean()),
            }
            for name, m in masks.items()
        }
        print(
            k,
            *(round(out[k][name]["rmse"], 4) for name in masks),
            "bias",
            round(e.mean(), 4),
        )
    return out


if __name__ == "__main__":
    json.dump([score(1), score(2)], open("out/scores.json", "w"), indent=2)

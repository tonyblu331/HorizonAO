"""Pixels of two views that show the same surface point."""

import numpy as np


def match(a, b, cam):
    """Return pixel indices in view a and the matching ones in view b, seen by cam."""
    w, h = cam["w"], cam["h"]
    m = np.array(cam["world"]).reshape(4, 4).T
    x, y, z = ((a["p"] - m[:3, 3]) @ m[:3, :3]).T
    f = -h / (2 * np.tan(np.deg2rad(cam["fov"] / 2)) * z)
    i = np.floor(w / 2 + x * f).astype(int)
    j = np.floor(h / 2 - y * f).astype(int)
    valid = (i >= 0) & (i < w) & (j >= 0) & (j < h) & (z < 0)
    src = np.flatnonzero(valid)
    dst = j[src] * w + i[src]
    ok = (
        (a["ids"][src] == b["ids"][dst])
        & ((a["n"][src] * b["n"][dst]).sum(1) > 0.99)
        & (np.linalg.norm(a["p"][src] - b["p"][dst], axis=1) < 0.02)
    )
    return src[ok], dst[ok]

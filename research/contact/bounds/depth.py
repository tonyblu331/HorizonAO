"""Orthographic discrete screen-space control. Exact for the declared probes only."""

import json
import numpy as np

side = 128
y, x = np.indices((side, side))


# Probe spacing guarantees footprints align to the 4x4 pyramid. Orthographic
# receivers on a plane at z=0. Front depth is largest z. Empty is -infinity.
def blocks(a):
    return a.reshape(side // 4, 4, side // 4, 4).transpose(0, 2, 1, 3)


def sweep():
    rows = []
    prev = None
    for frame in range(16):
        t = 0.28 * frame
        layers = []
        for j in range(6):
            cx = 26 + 14 * j + 8 * np.sin(t + j)
            cy = 58 + 21 * np.cos(t + 0.5 * j)
            u = x - cx + 0.22 * (y - cy) * np.sin(t + j)
            inside = (abs(u) < (3 + j % 3)) & (abs(y - cy) < 32)
            layers.append(
                np.where(inside, 0.12 + 0.06 * j + 0.0008 * (y - cy), -np.inf)
            )
        layers.append(np.where((x - 64) ** 2 + (y - 63) ** 2 < 32**2, 0.245, -np.inf))
        layers = np.array(layers)
        z = layers.max(0)
        lo = blocks(z).min((2, 3))
        hi = blocks(z).max((2, 3))
        covered = []
        for dx, dy in [
            (1, 0),
            (0, 1),
            (-1, 0),
            (0, -1),
            (1, 1),
            (-1, 1),
            (1, -1),
            (-1, -1),
        ]:
            hit = np.zeros_like(z, bool)
            full = hit.copy()
            certain = np.zeros_like(lo, bool)
            possible = certain.copy()
            outside = certain.copy()
            for k in range(1, 9):
                a = k * 0.055
                b = a + 0.064
                X = x + 4 * k * dx
                Y = y + 4 * k * dy
                valid = (X >= 0) & (X < side) & (Y >= 0) & (Y < side)
                X = np.clip(X, 0, side - 1)
                Y = np.clip(Y, 0, side - 1)
                d = layers[:, Y, X]
                hit |= valid & (z[Y, X] >= a) & (z[Y, X] <= b)
                full |= valid & ((d >= a) & (d <= b)).any(0)
                I = Y[::4, ::4] // 4
                J = X[::4, ::4] // 4
                ok = valid[::4, ::4]
                outside |= ~ok
                certain |= ok & (lo[I, J] >= a) & (hi[I, J] <= b)
                possible |= ok & (hi[I, J] >= a) & (lo[I, J] <= b)
            # A known blocker remains a blocker if a later probe exits the screen.
            clear = ~possible & ~outside
            assert not (certain & ~blocks(hit).all((2, 3))).any()
            assert not (clear & blocks(hit).any((2, 3))).any()
            covered.append(hit)
            rows.append(
                [
                    certain.mean(),
                    clear.mean(),
                    (outside & ~certain).mean(),
                    (full & ~hit).mean(),
                    (blocks(full) & clear[:, :, None, None]).mean(),
                ]
            )
        if prev is None:
            disocclusion = 0
        else:
            disocclusion += int((prev & ~np.array(covered)).sum())
        prev = np.array(covered)
    return dict(
        decisions=len(rows) * side**2,
        disoccluded=disocclusion,
        false_front_certificates=0,
        **dict(
            zip(
                [
                    "blocked",
                    "clear",
                    "offscreen_unresolved",
                    "missed_hidden",
                    "front_clear_but_hidden_hit",
                ],
                np.mean(rows, 0).tolist(),
            )
        )
    )


if __name__ == "__main__":
    print(json.dumps(sweep(), indent=2))

"""Apply the ship bar to each projected-area candidate. Run after holdout.sh and hardware.py.

A candidate passes when it beats the shipped default on holdout error, thin
geometry and motion, and its p95 GPU time at 1440p is under 1 ms in every
timing run. Passing is necessary, not sufficient: screenshots and motion
captures still need review before a preset changes.
"""

import json, pathlib

BUDGET_MS = 1.0
CANDIDATES = ("packed", "packedLinear", "core", "coreTwelve", "coreStable", "coreLite") + tuple(
    name + suffix
    for name in ("core", "coreTwelve", "coreStable")
    for suffix in ("Res", "ResPlane", "ResSnap", "ResSnapPlane")
)

scores = json.loads(pathlib.Path("out/holdout.json").read_text())["radius_1"]
timings = [
    json.loads(p.read_text()) for p in sorted(pathlib.Path("out").glob("hardware*.json"))
]
base = scores["shipped"]
for k in CANDIDATES:
    worse = [m for m in ("rmse", "thin", "motion") if scores[k][m] >= base[m]]
    p95 = max((t[k]["p95"] for t in timings), default=None)
    if worse:
        verdict = "REJECT: no better than shipped on " + ", ".join(worse)
    elif p95 is None:
        verdict = "PENDING: quality passes, no GPU timing"
    elif p95 >= BUDGET_MS:
        verdict = f"REJECT: p95 {p95:.2f} ms is over {BUDGET_MS} ms"
    else:
        verdict = f"PASS: p95 {p95:.2f} ms, review captures next"
    # Show the time of quality rejects too, so designs can be compared on cost.
    cost = f"  [p95 {p95:.2f} ms]" if p95 is not None and worse else ""
    print(f"{k:24s} {verdict}{cost}")

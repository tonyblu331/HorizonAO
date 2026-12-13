import numpy as np, json, pathlib
from score import load, score, rms
from scipy.optimize import minimize_scalar

scores = [score(v) for v in (1, 2)]
ref = [(load(v, "ref0") + load(v, "ref1")) * 0.5 for v in (1, 2)]
summary = {}
for k in scores[0].keys() & scores[1].keys():
    x, y = [load(v, k) for v in (1, 2)]
    exponent = minimize_scalar(
        lambda g: rms(x**g - ref[0]), bounds=(0.2, 6), method="bounded"
    ).x
    summary[k] = dict(
        pooled=rms(np.concatenate([x - ref[0], y - ref[1]])),
        camera1=rms(x - ref[0]),
        camera2=rms(y - ref[1]),
        power=float(exponent),
        transfer=rms(y**exponent - ref[1]),
    )
for k, d in sorted(summary.items(), key=lambda r: r[1]["pooled"]):
    print("%-29s" % k, *[round(v, 5) for v in d.values()])
json.dump(
    {
        "summary": summary,
        "perView": scores,
        "regions": json.load(open("out/region.json")),
    },
    open("out/results.json", "w"),
    indent=1,
    sort_keys=True,
)

"""Exercise 16 byte WGSL states and challenge greedy compaction."""

import json
from pathlib import Path
import numpy as np
from wgpu.utils.compute import compute_with_buffers
from study import oracle, rmse

shader = Path("compact.wgsl").read_text() + """
struct Row { spans:array<vec2f,24> }
@group(0) @binding(0) var<storage,read> input:array<Row>;
@group(0) @binding(1) var<storage,read_write> out:array<vec4u>;
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) id:vec3u){
  let i=id.x;
  if(i>=arrayLength(&input)){return;}
  var state=vec4u(0);
  var dense=vec4u(0,0,0,0x80000000u);
  var reverse=state;
  for(var j=0u;j<24u;j++){
    let s=input[i].spans[j];
    let r=input[i].spans[23u-j];
    state=compactStep(state,s.x,s.y);
    reverse=compactStep(reverse,r.x,r.y);
    dense=compactStep(dense,s.x,s.y);
  }
  out[i]=vec4u(bitcast<u32>(compactResolve(state)),state.w>>31u,
    bitcast<u32>(compactResolve(dense)),bitcast<u32>(compactResolve(reverse)));
}
"""


def gap(row):
    # CPU control, one word per run. Charge the exact gap filled at each merge.
    runs = []
    charged = 0
    for a, b in row:
        if a >= b:
            continue
        keep = []
        for x, y in runs:
            if y < a or x > b:
                keep.append((x, y))
            else:
                a, b = min(x, a), max(y, b)
        runs = sorted(keep + [(a, b)])
        if len(runs) > 4:
            size, j = min((runs[k + 1][0] - runs[k][1], k) for k in range(4))
            charged += size
            runs[j : j + 2] = [(runs[j][0], runs[j + 1][1])]
    return sum(b - a for a, b in runs) / 16384, charged / 16384


def check(data):
    n = len(data)
    z = np.zeros((n, 24, 2), "f")
    z[:, : data.shape[1]] = data
    raw = compute_with_buffers({0: z}, {1: 16 * n}, shader, n=(n + 63) // 64)
    v = np.frombuffer(raw[1], "u4").reshape(-1, 4)
    hybrid, dense, rev = (1 - v[:, i].view("f").astype(float) for i in (0, 2, 3))
    spill = v[:, 1].astype(bool)
    q = np.rint(z * 16384).astype(int)
    truth = oracle(*z.astype(float).transpose(2, 0, 1)) * 32
    snapped = oracle(*q.transpose(2, 0, 1)) * 32 / 16384
    # Integer midpoint rank, exactly matching half-open endpoint ties.
    ranks = (q * 127 + 8191) // 16384
    dense_ref = oracle(*ranks.transpose(2, 0, 1)) * 32 / 127
    assert np.max(abs(dense_ref - dense)) < 1e-7
    assert np.max(abs(np.where(spill, dense_ref, snapped) - hybrid)) < 1e-7
    merged, cost = np.array([gap(row.tolist()) for row in q]).T
    assert np.all(merged >= snapped) and np.all(merged - snapped <= cost)
    return dict(
        n=n,
        spill=float(spill.mean()),
        hybrid=rmse(hybrid - truth),
        dense=rmse(dense - truth),
        gap=rmse(merged - truth),
        gap_max=float((merged - truth).max()),
        reversed_different=int((hybrid != rev).sum()),
        maximum_reorder=float(abs(hybrid - rev).max()),
    )


rng = np.random.default_rng(409)
fixtures = {}
for count in (8, 16, 24):
    a = rng.uniform(0, 0.85, (2048, count))
    fixtures[str(count)] = np.stack([a, a + rng.uniform(0.005, 0.15, a.shape)], -1)
slat = np.arange(12)[None, :] / 32 + rng.uniform(0, 0.02, (2048, 1))
fixtures["slats"] = np.stack([slat, slat + 1 / 128], -1)
a = rng.uniform(0, 0.88, (2048, 4))
fixtures["four"] = np.stack([a, a + 0.09], -1)
print(json.dumps({k: check(v) for k, v in fixtures.items()}, indent=2))

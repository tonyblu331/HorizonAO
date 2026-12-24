# How much of AO transport is new?

## Change per frame (`innovation.cpp`)

49,152 fixed points on static surfaces, the same 32 rays each, radius 1, 64
frames of the generated scene below. A ray flips when it goes from blocked to
clear or back.

| Speed | Rays that flip | Points with any flip | Points whose AO moves 2/32 or more | Rays a mover-box test flags | Flagged rays that flipped |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 0.406% | 10.40% | 0.98% | 19.05% | 2.13% |
| 0.25 | 0.106% | 3.17% | 0.09% | 18.88% | 0.56% |
| 0 | 0% | 0% | 0% | 18.35% | 0% |

Almost nothing changes. The simple change detector still asks for about 47 times
more rays than changed, so finding the change is the problem.

Limits: one synthetic scene, points on static geometry only, binary visibility.

## Push updates (`push.cpp`)

Moving triangles cast their old and new shadows along each of the 32 directions
onto nearby static faces, and write only the difference into a per-texel,
per-direction counter. It matched re-tracing on every ray. Single CPU thread,
8 frames, static surfaces only.

| Texel | Texels | Push ms per frame | Re-trace all ms per frame |
| ---: | ---: | ---: | ---: |
| 0.05 | 72,509 | 57 | 43 |
| 0.025 | 287,982 | 66 | 149 |
| 0.0125 | 1,151,778 | 78 | 586 |

Speed 1. Push cost is mostly setup per triangle, face and direction, so it barely
grows with resolution. The counters take 64 bytes per texel. The likely stronger
competitor, redrawing 32 directional depth maps on a GPU, has not been measured.

### Outline casting

The same program also casts each mover's silhouette edges and fills one union
shadow per object. Both versions matched re-tracing on every ray. Times from one
run, speed 1:

| Texel | Triangle push ms | Outline push ms | Re-trace all ms | Writes per changed ray |
| ---: | ---: | ---: | ---: | --- |
| 0.05 | 85 | 25 | 44 | 4.8 to 1.9 |
| 0.025 | 71 | 32 | 147 | 4.7 to 1.8 |
| 0.0125 | 94 | 56 | 622 | 4.7 to 1.9 |

Edges cast per changed ray (400, 100, 26) did not fall below triangle casts.
Welding removes only 23% of edges here, because the blades are loose quads.
Counters drop from 64 to 32 bytes per texel. Timings moved by up to 50% between
runs on this machine, so compare within a run.

### Patch casting (rejected)

Each mover is viewed from each surface patch centre, all 32 directions in one
mask. It gives the same answers as outline casting at the same resolution and is
slower: 1386 against 63 ms at 0.0125, 317 against 33 ms at 0.025. It is ahead
only at 0.1 (16 against 20 ms), where re-tracing (13 ms) beats both. It also
stores 4 bytes per patch per mover.

Coarse patches are not free either. At 0.0125 points that movers reach, taking
the movers' rays from a patch of 0.025, 0.05 or 0.1 gives AO RMS error of 0.041,
0.054 or 0.070.

# Certificate lifetime oracle (G1 passes, G2 kills expiry)

Can visibility certificates with expiry times make ambient occlusion work grow
with what changes, instead of with pixels × rays? This test gives the idea a
perfect oracle. If the oracle cannot win, no real certificate can.

Research only. Nothing here touches the package.

## Rules, written before the first run

- Scene: generated in code (static architecture, swaying blades, a bending tube,
  spinning blocks). It is not a production asset.
- 256 × 192, 64 frames, 32 fixed cosine-weighted rays per pixel, radius 1.
- Work: box tests plus triangle tests, one unit each. BVH build and refit are free.
- Baseline: retest the last blocker triangle. A ray that was clear, from the
  same static receiver point, traverses only the moving BVH. Otherwise traverse both.
- Cell: one ray direction across a 4 × 4 pixel tile (up to 16 rays).
- Oracle: a cell whose rays are all clear or all blocked costs one unit when that
  state starts and nothing while it lasts. A mixed cell pays the baseline cost.
  The oracle never pays more than the baseline for a renewal.
- Control: the same oracle without memory, paying every frame. This is plain
  packet sharing, which is prior work.

| Gate | Kill when |
| --- | --- |
| G1 | baseline work / oracle work < 2 |
| G2 | no-memory work / oracle work < 2 (the expiry times add too little) |

The verdict comes from the moving camera at speed 1. The static camera, speed
0.25 and speed 0 runs are context. A renewal priced at one full ray instead of
one unit is reported as a sensitivity.

Either gate kills the matching claim. Passing means only that a real certificate
is worth trying.

## Result

Run on 2026-12-24 at `096d341`, all five cases at the full 64 frames. The program
checks the baseline against full traversal on every ray and found no mismatch.
Scratch builds ran one case per process, with no other change to the code.

| Run | G1 | G2 | G1 ray-priced | G2 ray-priced | Mixed cells |
| --- | ---: | ---: | ---: | ---: | ---: |
| **Moving camera, speed 1 (verdict)** | **2.66** | **1.00** | 2.65 | 1.11 | 32.1% |
| Moving camera, speed 0.25 | 3.16 | 1.00 | 3.15 | 1.15 | 29.9% |
| Static camera, speed 1 | 1.80 | 1.01 | 1.79 | 1.15 | 29.3% |
| Static camera, speed 0.25 | 1.92 | 1.01 | 1.91 | 1.18 | 29.1% |
| Static camera, speed 0 | 1.98 | 1.01 | 1.97 | 1.19 | 28.8% |

- **G2 fails, so the expiry claim is dead.** Remembering a certificate across
  frames saves almost nothing over sharing it within one frame, even with nothing
  moving.
- **G1 passes, but the gain is plain packet sharing**, which is prior work. With a
  static camera it is under 2, because the baseline's cached blockers already
  save most of the work.
- **Mixed cells set the ceiling.** About 30% of cells hold both blocked and clear
  rays and pay full price, so 4 × 4 sharing gives 2.66 times, not 16.

Limits: one synthetic scene, operation counts rather than time, and a baseline
that knows full geometry. A real certificate also pays for its bounds, which the
oracle gets free.

To repeat it, about three minutes on four threads:

```sh
g++ -O3 -march=native -fopenmp research/oracle/oracle.cpp -o /tmp/oracle && /tmp/oracle
```

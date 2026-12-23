# Certificate lifetime oracle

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

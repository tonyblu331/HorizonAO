# Let the thing that moved write the change

Short note on where this line of work stands. Method and full tables are in
[README.md](README.md). All numbers come from one generated scene on one CPU
thread. Novelty has not been checked.

## Question

Ambient occlusion is recomputed everywhere, every frame. What is the least work
needed to keep it correct?

## What the measurements say

**Little changes.** On 49,152 fixed points with 32 rays each, fast motion flips
0.41% of rays between frames, and 4× slower motion flips 0.11%. A test for
"something moved near this ray" still asks for 19% of them.

**The mover can write the change.** Each moving object casts its old and new
silhouette, per direction, onto nearby surfaces. Only the difference is written.
It matched ray tracing on every ray tested.

| Point spacing | Points | Outline push, ms | Re-trace all, ms |
| ---: | ---: | ---: | ---: |
| 0.05 | 72,509 | 26 | 46 |
| 0.025 | 287,982 | 33 | 155 |
| 0.0125 | 1,151,778 | 62 | 729 |

Push grows slowly with the number of points, because most of its cost is setup
per mover, direction and surface.

## What failed

- **Certificates for groups of rays.** Known ideas, and no time input in the code.
- **One shadow per triangle.** Correct, but 1.5 to 3.4 times slower than outlines.
- **Fewer setups through outlines.** Edges cast per changed ray did not fall.
- **Viewing movers from surface patches.** Up to 22 times slower than outlines.
- **Coarse patches.** A 0.025 patch gets 14% of fine points that movers reach
  wrong by 2/32 or more.

## What is not shown

- Moving or curved surfaces do not receive. Newly visible surfaces are ignored.
- Only blocked or clear is stored: no distance falloff, no partial coverage.
- Counters take 32 bytes per point, plus 4 for the result.
- The baseline traces one ray at a time, with no packets and no GPU.

## The test that decides it

The real competitor is redrawing directional depth maps on a GPU. That is a
known way to compute AO, and it needs no stored counters.

**Change needed first.** Directions are currently fixed per surface frame, so
rotated boxes need their own. Both methods must share one set of world
directions, with each surface using those above it.

**Methods**, on the same scene, points and directions:

1. **Push:** draw old mover geometry with −1 and new with +1 into a counter
   layer per direction, with additive blending. A GPU cannot cheaply write only
   the difference, so this pays for both shadows.
2. **Depth maps:** redraw the movers once per direction, then look up every
   point in every direction.
3. **Hardware ray tracing** against the movers, if the GPU has it.

**Measure** GPU timestamps for the whole AO update at spacing 0.025 and 0.0125,
speed 1 and 0.25, and the share of rays that differ from ray tracing.

**Rule, fixed before running:** continue only if push takes less than half the
time of the faster of methods 2 and 3, at no more than 1% of rays wrong, in all
four cases. Otherwise stop.

Where push could win: it draws the movers twice but never visits a point that
nothing covers. Depth maps draw them once but look up 37 million point and
direction pairs at the finest spacing. It could easily lose.

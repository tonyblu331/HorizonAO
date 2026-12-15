# Contact study

Research fixture on the cosine-bitplanes branch. No runtime defaults change.
The lab keeps CORTAO, N8AO, SSAO, GTAO and HorizonAO together in one
Three.js r187 comparison. It uses separate dependencies from the r184 demo.

## Reproduce

Use a clean Linux x64 checkout with Node 24, Python 3.12 and g++. From
this directory run the following. The legacy peer option isolates the
unofficial N8AO WebGPU port, which declares an older Three.js peer.

```sh
npm install --legacy-peer-deps
git clone https://github.com/nilo-technologies/cortao.js.git nilo
git -C nilo checkout --detach a23c0b0c580201f82627fbb8e5789a1e5a6fe40d
python -m pip install -r requirements.txt
bash rerun.sh
```

Open `out/HorizonAO-Contact.html` in a recent browser for linear grayscale
frames, a wipe and signed error maps. Inspect `out/results.json` for
per-object scores. The checked-in results.json contains the compact results.
Use an empty out directory when changing the variant list. The local
esbuild plugin applies in-memory overrides to the existing estimator.
Review the anchors when changing the production shader. Three.js logged
deprecation warnings on this setup. Rendering uses Chromium SwiftShader.
This study establishes no frame time or performance ranking.

## Reference and controls

The two 768 × 512 cameras and all 21 meshes come from scene.mjs. Embree
traces pixel centers and interpolates vertex normals, then traces two
independently scrambled sets of 256 cosine-weighted directions at radius 1.
The observable is the fraction reaching a unit white environment without
a triangle hit. Binary cutoff, two-sided blockers, 0.0002 normal offset.
This is one-bounce finite-radius accessibility, with no indirect color.
Half the RMS difference between the two estimates is 0.00305 and 0.00313
respectively. That measures sampling variability, excluding systematic bias.
Over 99.97% of raster and traced normals have dot product above 0.999.
Depth agreement at the 99th percentile is within 0.00025 in normalized
device depth after half-precision readback. No background pixels.

The front-layer diagnostic retriangulates visible depth samples. It skips
object boundaries and edges longer than 0.08 world units. Its RMSE includes
holes, discretization and limited visibility. It is neither an error floor
nor a decomposition of the estimator error.

Full-resolution WebGPU, no history, linear half-float readback. Nilo
CORTAO uses 16 samples, depth-derived normals and its spatial filter.
The unofficial n8ao-webgpu port uses its own matching camera pass, 16
samples and two denoise iterations. The demo spiral uses 16 samples,
bias 0.0201 and intensity 1.25. Three GTAO uses 16 samples and scale 1.
Radius is set to one, but kernels have different falloffs, biases and costs.
The previous contact demo used contrast 1 instead of the normal 1.8.
Here default means the 1.8 contrast control with the same full-resolution
4 × 8 shape, not the package's entire default quality preset.

## What changed

In a slice, write t for direction from view and g for projected normal
elevation. Integrate |sin(t)| cos(t-g) over [g−π/2,g+π/2]. The first
factor is the spherical area element. Its omission cannot be repaired
by improving the last mask reduction alone. The antiderivative, continuous
at zero, is

    sign(t) / 2 × [cos(g) sin²(t) + sin(g) (t − sin(t) cos(t))].

The total mass is cos(g) + g sin(g). Scale this by projected normal length
for the slice weight. Map interval endpoints by the normalized integral
and use a single popcount. The fast variant uses a range-reduced polynomial
for endpoint angles and caches the mass once per slice. Validate the
formula against quadrature with validate.py. The polynomial and analytic
polished outputs differ by about 0.00054 RMS per view.

| Variant | Pooled RMSE |
| --- | ---: |
| Previous demo | 0.17208 |
| Six masked counts | 0.17207 |
| Twice the steps | 0.15135 |
| Remove only the view clamp | 0.28184 |
| Signed projected area | 0.14234 |
| Also reconstruct at sampled texel centers | 0.12134 |
| Also raise thickness from 0.201 to 0.30 | 0.09864 |
| Fast area and nine-tap plane-aware filter | 0.09120 |
| Same filter and thickness on original with contrast 1.8 | 0.11066 |
| Fast candidate reduced to 2 × 4 per side | 0.13055 |

Same-texel visits do not imply the same continuous reconstruction position.
Snapping aligns nearest depth with its ray. Thickening is a heuristic and
may over-occlude fine objects. The filter weights by normal agreement and
distance from the receiver plane. Its cost is still unknown. This is a
sequential ablation, with interactions between changes.

Nilo CORTAO scores 0.13929, N8AO 0.18412, GTAO 0.21307 and SSAO 0.23549.
Optimizing one exponent per algorithm on view 1 and applying it to view 2
gives 0.08983 for the candidate, 0.09033 for N8AO and 0.12716 for CORTAO.
Treat the first two as effectively tied. Both views were inspected during
development. The scene does not establish general superiority.

## Regional experiment

The full-geometry CPU path groups 4 × 4 finite segments per direction.
For each axis, bound the spread at both endpoints. Linear interpolation
bounds the whole segment. Missing an expanded box proves a miss. Entering
an eroded solid box from certified exterior origins proves a hit. The
sphere and knot only use outer bounds. Resolve uncertainty with Embree.
All decisions are checked against direct triangle queries.

Across the two fixed-direction views, 77.96% of bundles avoid individual
fallback queries. Zero disagreements in 25,165,824 decisions. The rotated
case also has zero mismatches. This measures agreement at 32 directions,
not equivalence to the 512-ray estimate. Fixed directions visibly band.
The box tests, data preparation and branch divergence can cost more than
the rays saved. The coarse test uses scene geometry absent from screen space.

Next test held-out thin geometry, varying radius, motion and complete
native 1440p GPU timestamps before considering any production change.

## Thin geometry holdout

With the same dependencies and pinned Nilo checkout, run `bash holdout.sh`.
Open `out/HorizonAO.html` for the three captures and absolute error.
Compare `out/holdout.json` to the checked-in [holdout.json](holdout.json).
The new fixture lives under out/hold so it cannot replace the original mesh.
The core experiment is internal and opt-in via benchmark.kernel. The estimator
uses the same projected-area WGSL as the lab, without source substitution for
the area calculation. The plane filter is explicitly applied by the caller.

The 384 × 256 scene has rotated louvers, a post, ramp, ring and balls.
Each camera moves 0.08 units along X and looks at the same point. The
reference averages two scrambled 128-ray cosine sets per pixel using the full
mesh with a hard distance limit. Half the RMS difference between the two
sets is 0.0061 at radius 1. All captures are independent, without history.
The screen-space implementations have different response curves and filters.
Use these scores for raw linear accessibility under these settings only.

| Method | RMSE ↓ | Slats and post ↓ | Reprojected error change ↓ |
| --- | ---: | ---: | ---: |
| Horizon 4 × 8, contrast 1 | .1630 | .2988 | .0466 |
| Same with .30 thickness and filter | .1458 | .2855 | .0213 |
| Same plus snapped UV | .1502 | .2876 | .0194 |
| Projected 4 × 8, snapped, .30, unfiltered | .0925 | .1300 | .0555 |
| Projected 4 × 8, snapped, .30, filtered | .0834 | .1170 | .0231 |
| Projected 2 × 4, snapped, .30, filtered | .1335 | .2158 | .0336 |
| CORTAO Nilo | .1474 | .1892 | .0384 |
| n8ao WebGPU | .1938 | .3870 | .0148 |
| Spiral SSAO | .2389 | .4739 | .0155 |
| CPU regional fixed 32 | .0241 | .0327 | .0159 |

At radius 1 the original linear estimate is too bright on average (+.0714).
Changing interval coordinates, slice mass and reduction together cuts error
44.5% at matched thickness, snapping and filtering. Snapping alone on the
filtered baseline hurts at this radius. Removing the projected filter raises
motion error above the original. Motion here measures RMS change in signed
error across 181,208 nearest-pixel pairs with matching object, normal dot
above .99 and position distance below .02. It includes reference noise and
resampling. A consistently bright result can score well on motion.

Center-view baseline → projected RMSE at radii .25, 1 and 1.5 was
.1095 → .0640, .1629 → .0834 and .1850 → .0870. Horizon thickness scales
with radius and the filter plane tolerance stays at .01 world units.

The CPU regional classifier used shrunk boxes only for unrotated solid
BoxGeometry. Across fixed and rotated directions it shared 66.20% of
decisions with zero mismatches against 18,874,368 individual Embree checks.
Fixed directions still cause visible bands. Counting skipped fallback rays
excludes classifier work and cannot predict GPU time.

## Hardware gate

After `node bundle.mjs`, run `AO_CHROME=/path/to/chrome python hardware.py`
in a graphical session. The harness rejects fallback adapters. It freezes a
2560 × 1440 G-buffer, warms up 20 frames and records 100 GPU timestamp spans
from the first AO render pass through the RGBA16F output pass including
filtering where enabled. Scene generation, CPU time and readback are excluded.
Inspect raw samples, median and p95 in out/hardware.json. Check actual GPU,
driver, timestamp precision and run order before comparing devices. Only
software rejection was exercised here. Sub-1 ms remains unverified.

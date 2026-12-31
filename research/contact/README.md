# Contact study

Research fixture for the AO sampling study. Runtime defaults remain unchanged.
The lab keeps CORTAO, N8AO, SSAO, GTAO and HorizonAO together in one
Three.js r187 comparison. It uses separate dependencies from the r184 demo.

## Reproduce

Use a clean Linux x64 checkout with Node 24, Python 3.12 and g++. From
this directory run the following. The legacy peer option isolates the
unofficial N8AO WebGPU port, which declares an older Three.js peer.

```sh
npm install --legacy-peer-deps
git clone https://github.com/nilo-technologies/cortao.js.git nilo
git -C nilo checkout --detach c770cf3a6232e47335b3dcebdfe430786a79b10c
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
CORTAO 0.6.0 uses 16 samples, depth-derived normals and its own filter, with
`temporal` off. The R15-R21 comparison in `bounds/` used 0.4.0 (a23c0b0).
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

Nilo CORTAO scores 0.08919, N8AO 0.18412, GTAO 0.21307 and SSAO 0.23549.
Optimizing one exponent per algorithm on view 1 and applying it to view 2
gives 0.08983 for the candidate, 0.09033 for N8AO and 0.09716 for CORTAO.
Treat the first two as effectively tied. Without that exponent CORTAO is slightly
ahead of the candidate's 0.09120. Both views were inspected during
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
| CORTAO Nilo 0.6.0 | .1016 | .1948 | .0328 |
| n8ao WebGPU | .1938 | .3870 | .0148 |
| Spiral SSAO | .2389 | .4739 | .0155 |
| CPU regional fixed 32 | .0241 | .0327 | .0159 |

## Ship control: the public defaults

The "Horizon" rows above run 4 × 8 at full resolution, which is not what a user
gets. These rows do: `new VBAONode(depth, normal, camera, { radius })`, 3 × 8 at
half resolution with contrast 1.8. Only radius is matched to the reference.

| Method | RMSE ↓ | Slats and post ↓ | Reprojected error change ↓ |
| --- | ---: | ---: | ---: |
| Shipped default | .1250 | .1586 | .0627 |
| Shipped default, contrast 1 | .1507 | .2169 | .0455 |
| Projected 4 × 8, filtered | .0834 | .1170 | .0231 |
| Projected 2 × 12, filtered | .0712 | .0949 | .0371 |
| Projected 3 × 10, filtered | .0757 | .0894 | .0268 |
| Projected 2 × 4, filtered | .1335 | .2158 | .0336 |

4 × 8, 2 × 12 and 3 × 10 beat the shipped default on all three. 2 × 4 does not.
The candidates run at full resolution, so they shade four times the pixels of the
default before counting taps. Their cost is the open question.

## Half resolution

The same estimator marched at half resolution, then upsampled by the product's
edge-aware resolve (`Res`), optionally followed by the plane filter (`Plane`).
The default takes 48 taps per pixel, as does 2 × 12.

| Method | RMSE ↓ | Slats and post ↓ | Reprojected error change ↓ |
| --- | ---: | ---: | ---: |
| Shipped default | .1250 | .1586 | .0627 |
| 4 × 8 `Res` | .0927 | .1267 | .0526 |
| 4 × 8 `ResPlane` | .0903 | .1254 | .0471 |
| 2 × 12 `ResPlane` | .0836 | .1296 | .0544 |
| 3 × 10 `ResPlane` | .0847 | .1270 | .0500 |

All four beat the shipped default on the three errors. Without the plane filter,
2 × 12 is worse on motion. `ResSnap` variants also move the receiver onto a depth
texel center. That raised thin-geometry error for every shape (4 × 8 `Res`: .1267
to .1791), so it is not worth pursuing as written.

## Packed prototype

`VBAOPackedNode` is an opt-in prototype (ADR-017). It is in this lab so one timing
run covers every candidate.

| Method | RMSE ↓ | Slats and post ↓ | Reprojected error change ↓ |
| --- | ---: | ---: | ---: |
| Shipped default | .1250 | .1586 | .0627 |
| Packed, contrast 1.8 | .0939 | .1535 | .0236 |
| Packed, contrast 1 | .0732 | .1038 | .0200 |
| Projected 4 × 8 `ResPlane` | .0903 | .1254 | .0471 |

These are the scores after the [thin-object fix](#packed-thin-object-fix). Before it,
packed scored .1757 and .1645 on slats and post, and `decide.py` rejected it. Both
contrasts now pass on quality here and wait for hardware timing.

## Fresh scenes

Every design above was compared on the louver scene, so that scene can no longer
show that a design generalizes. `bash fresh.sh` scores them on eight generated
scenes (`fresh.mjs`): solid clutter, shelves, leaning blades and a wire fence, with
three views each and radius 1.

Rule, written before any method was scored on these scenes:

- Seeds 101 to 108. Seeds 1 to 4 were only used to look at the reference image.
- Errors are pooled over scenes with equal weight.
- A candidate holds up when it beats the shipped default on all three errors, the
  same bar as `decide.py`.
- The number of scenes in which it wins is context, not part of the rule.

### Result

Run on 2026-12-31 in SwiftShader. In brackets, the scenes out of eight where the
method beats the shipped default. Per-scene errors are in [fresh.json](fresh.json).

| Method | RMSE ↓ | Thin objects ↓ | Reprojected error change ↓ | Holds up |
| --- | ---: | ---: | ---: | --- |
| Shipped default | .1512 | .1649 | .0652 |  |
| Shipped default, contrast 1 | .1401 (5) | .2117 (0) | .0435 (8) | no |
| Packed, contrast 1.8 | .0763 (8) | .1895 (1) | .0192 (8) | no |
| Packed, contrast 1 | .0786 (8) | .1043 (8) | .0153 (8) | yes |
| 4 × 8 `Res` | .1142 (8) | .1398 (8) | .0271 (8) | yes |
| 4 × 8 `ResPlane` | .1127 (8) | .1347 (8) | .0187 (8) | yes |
| 2 × 12 `Res` | .1136 (8) | .1580 (6) | .0433 (8) | yes |
| 2 × 12 `ResPlane` | .1084 (8) | .1502 (7) | .0258 (8) | yes |
| 3 × 10 `Res` | .1075 (8) | .1453 (8) | .0306 (8) | yes |
| 3 × 10 `ResPlane` | .1052 (8) | .1394 (8) | .0208 (8) | yes |
| Full resolution 2 × 4 | .1168 (7) | .1707 (2) | .0251 (8) | no |
| Full resolution 4 × 8 | .0835 (8) | .0949 (8) | .0182 (8) | yes |
| Full resolution 2 × 12 | .0727 (8) | .1092 (8) | .0308 (8) | yes |
| Full resolution 3 × 10 | .0745 (8) | .0953 (8) | .0215 (8) | yes |
| CORTAO 0.6.0, full resolution | .0853 (8) | .1591 (6) | .0175 (8) | yes |
| n8ao, full resolution | .1532 (4) | .2842 (0) | .0092 (8) | no |
| Spiral SSAO, full resolution | .1840 (1) | .3548 (0) | .0105 (8) | no |

- Every half-resolution projected-area variant holds up, and so do full-resolution
  4 × 8, 2 × 12 and 3 × 10. 2 × 4 fails on thin objects, as on the louvers.
- Packed depends on contrast. At its default of 1.8 it fails on thin objects here. At
  contrast 1 it holds up and is below every half-resolution projected-area variant and
  full-resolution CORTAO on all three. The packed rows were rerun after the
  [thin-object fix](#packed-thin-object-fix), which these scenes helped to choose.
- That ranking was read off after the run. The rule only compares with the default.

The reference is linear accessibility, which favors contrast 1. Contrast 1.8 is a
look, and these scores do not judge it. The scenes are synthetic, 384 × 256 and
radius 1, with thin objects on 0.8% to 1.7% of pixels. Half the RMS difference
between the two reference sets is .0049. These seeds are now seen: draw new ones
with `SEEDS="..." bash fresh.sh` to test a design changed because of this table.
Nothing here is a cost result.

## Packed thin-object fix

Packed missed the default on the louvers because its full-resolution blend tested
only the distance to the pixel's plane. Faces of slats thinner than that tolerance
were averaged together. The trace pass now also stores each normal in 8 bits, and
the blend skips pixels that face another way.

The louver scene and seeds 101 to 108 were used to find this, so they cannot confirm
it. Rule, written before scoring: on seeds 201 to 208, which add slats, packed at
contrast 1 must beat the shipped default on all three errors, and its thin-object
error must be lower than without the normal test. Seeds 290 to 293 were only used to
look at the reference image.

It passes. In brackets, the scenes out of eight where the method beats the default.
Per-scene errors are in [fresh-slats.json](fresh-slats.json).

| Seeds 201 to 208 | RMSE ↓ | Thin objects ↓ | Reprojected error change ↓ |
| --- | ---: | ---: | ---: |
| Shipped default | .1916 | .1924 | .0775 |
| Packed, contrast 1.8 | .0818 (8) | .1803 (5) | .0209 (8) |
| Packed, contrast 1 | .0743 (8) | .1300 (8) | .0173 (8) |
| 4 × 8 `ResPlane` | .1024 (8) | .1627 (8) | .0249 (8) |
| 2 × 12 `ResPlane` | .1046 (8) | .1730 (6) | .0313 (8) |
| 3 × 10 `ResPlane` | .0974 (8) | .1630 (7) | .0270 (8) |
| CORTAO 0.6.0, full resolution | .0812 (8) | .1793 (5) | .0222 (8) |
| Packed, contrast 1, no normal test | .0752 | .1476 (7) | .0169 |

- On the louver scene, thin error at contrast 1 fell from .1645 to .1038.
- Full-precision normals scored the same as 8 bits (.1040 on the louvers).
- Tightening the plane test alone, which costs nothing, reached .1215 there.
- Thickness .30 instead of .20 improved overall error but raised thin error on seeds
  101 to 108, so the shared default stays.
- At contrast 1.8 packed passes here and on the louvers, but fails on thin objects on
  seeds 101 to 108 (.1895 against .1649). Contrast 1 is the safe setting.
- Cost in software at 1280 × 720, three alternating rounds: 1.48 times the shipped
  default, up from 1.33. The timing tables below predate the fix.

## Cheaper packed blend

The packed scores above this section used a 25-tap blend at full resolution. Packed now
blends in a 4 × 4 window at half resolution, then upsamples from four pixels. It was
tuned on Bistro and on seeds 201 to 208. Seeds 301 to 308 rejected a one-slice version,
whose thin-object error rose from .1252 to .1491. Seeds 401 to 408 were first scored
with the final design. Per-scene errors are in [fresh-cheaper.json](fresh-cheaper.json).

| Seeds 401 to 408 | RMSE ↓ | Thin objects ↓ | Reprojected error change ↓ |
| --- | ---: | ---: | ---: |
| Shipped default | .1798 | .2084 | .0671 |
| Packed, contrast 1 | .0791 (8) | .1276 (8) | .0185 (8) |
| Packed, contrast 1, before | .0792 (8) | .1226 (8) | .0166 (8) |
| Packed, contrast 1.8 | .0840 (8) | .1762 (7) | .0224 (8) |
| Packed, contrast 1.8, before | .0829 (8) | .1671 (7) | .0201 (8) |
| CORTAO 0.6.0, full resolution | .0914 (8) | .1974 (6) | .0222 (8) |

- At contrast 1 overall error is unchanged. Thin objects lose 4% and motion 11%.
- Software time in the procedural city at 1280 × 720: 429 ms, was 721. The shipped
  default took 536 and CORTAO 213. This is a CPU renderer, not a GPU result.

## Raw AO, no contrast

Contrast is an exponent applied after AO. It darkens without finding occlusion, so it
does not belong in a score. Packed now defaults to contrast 1 and counts directions the
depth buffer cannot judge as partly blocked. See [limits](../bistro/README.md#limits-of-a-depth-buffer).
The two constants were tuned on Bistro and seeds 201 to 208. Seeds 501 to 508 were first
scored with the final design. Per-scene errors are in [fresh-raw.json](fresh-raw.json).

| Seeds 501 to 508, all without a curve | RMSE ↓ | Thin objects ↓ | Reprojected error change ↓ |
| --- | ---: | ---: | ---: |
| Packed | .0719 | .1001 | .0193 |
| Packed, before | .0755 | .1074 | .0194 |
| CORTAO 0.6.0, full resolution | .0905 | .1790 | .0232 |
| `VBAONode`, contrast 1 | .1492 | .2264 | .0481 |
| N8AO, intensity 1 | .1595 | .2704 | .0121 |

Packed improved overall on 5 of 8 scenes and on thin objects on 7 of 8.

## Deciding

After `holdout.sh`, run on a physical GPU:

```sh
node bundle.mjs
AO_CHROME=/path/to/chrome python hardware.py
AO_CHROME=/path/to/chrome python hardware.py --reverse
python decide.py
```

`decide.py` passes a candidate when it beats the shipped default on the three
errors and its p95 frame GPU time (AO, filter or resolve, output) at 2560 × 1440
is under 1 ms in both runs.

### Software timing, not a gate result

SwiftShader on four CPU threads, 2560 × 1440, 2026-12-24. Cost relative to the
shipped default in the same round. The default's median over all rounds was 4.2
seconds per frame. These numbers cannot pass or fail the 1 ms limit. Every row has
five rounds, and the samples are in [software.json](software.json).

| Half resolution | Median ratio | Range |
| --- | ---: | ---: |
| 2 × 12 `Res` | .93 | .81–1.24 |
| 2 × 12 `ResSnap` | 1.08 | .83–1.11 |
| Packed | 1.13 | 1.06–1.30 |
| Packed, contrast 1 | 1.14 | 1.03–1.35 |
| 4 × 8 `Res` | 1.19 | 1.12–1.23 |
| 2 × 12 `ResPlane` | 1.21 | .98–1.48 |
| 4 × 8 `ResSnap` | 1.24 | 1.11–1.35 |
| 3 × 10 `ResSnap` | 1.25 | .87–2.04 |
| 3 × 10 `Res` | 1.26 | 1.10–1.65 |
| 2 × 12 `ResSnapPlane` | 1.27 | 1.08–1.56 |
| 3 × 10 `ResPlane` | 1.41 | 1.37–1.85 |
| 3 × 10 `ResSnapPlane` | 1.45 | 1.30–1.59 |
| 4 × 8 `ResSnapPlane` | 1.47 | 1.32–1.68 |
| 4 × 8 `ResPlane` | 1.51 | 1.35–1.54 |

| Full resolution | Median ratio | Range |
| --- | ---: | ---: |
| 2 × 4 `coreLite` | 1.60 | 1.22–1.97 |
| Adaptive 1 × 8 or 2 × 8 `coreAdaptiveDeep` | 1.62 | 1.42–1.85 |
| Adaptive 2 × 4 or 4 × 8 `coreAdaptive` | 2.18 | 1.93–2.48 |
| 2 × 8 `coreDeep` | 2.24 | 1.91–3.49 |
| 2 × 8 with depth reuse `coreReuse` | 2.39 | 2.08–2.49 |
| 2 × 10 `coreTen` | 2.56 | 2.05–2.69 |
| 2 × 12 `coreTwelve` | 2.87 | 2.44–3.14 |
| Original 4 × 8 `vbao` | 3.33 | 2.88–4.06 |
| 3 × 10 `coreStable` | 3.67 | 3.22–4.00 |
| 4 × 8 `core` | 3.76 | 3.72–4.57 |

| Other AO, full resolution | Median ratio | Range |
| --- | ---: | ---: |
| Spiral SSAO | .34 | .33–.37 |
| n8ao | 1.07 | 1.06–1.46 |
| CORTAO 0.6.0 | 1.26 | 1.11–1.52 |

By median, full resolution costs more than half resolution, and 2 × 8 or larger
costs more than twice the default. SSAO is the only method cheaper than the default
in every round. The order within the half-resolution table is not settled, and
neither is whether 2 × 12 `Res` is cheaper than the default: single readings of the
default ranged from 3.2 to 5.3 seconds.

Round one ran in the order of `hardware.py`, round two in reverse and the other three
shuffled. Each reading is the median of three samples after one warm-up. The default
was read three times per round, and the ratios use the median. `hardware.py` rejects
software adapters, so this used a scratch copy of the lab that accepts one, takes
fewer samples, and primes the G-buffer offscreen because SwiftShader crashed on the
canvas.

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

CORTAO, n8ao and SSAO are timed on the same frozen depth, with the full-resolution
settings of the holdout table. Every method has a fixed pass count, and the run stops
on any other. The spans include CORTAO's depth packing, filter and upsample, and
n8ao's denoise, accumulation, two target clears and composite. SSAO has no filter
and runs inside the output pass. CORTAO ships at half resolution with temporal
accumulation, which is not timed or scored here.

Earlier versions of this file scored CORTAO at .1511 on the holdout and 0.13929 on
the contact scene. Both were wrong. The lab captured its first frame before three
had switched the camera to WebGPU depth, and only CORTAO reads the camera that early.

## Sampling budget sweep

Run `bash budget.sh` after installing the pinned lab dependencies above.
For a RAM-constrained local runner, `AO_LOW_MEMORY=1` uses single-process
Chromium for the bundled fixtures. See [budget.json](budget.json) for
per-capture scores, work counts, and native resolution diagnostic histograms.
Open `out/HorizonAO-Sampling.html` to inspect cameras and errors. All changes
are lab-only. The adaptive path requires ordinary perspective depth and a
fixed camera projection for graph construction.

| Slices × steps per side | Scheduled taps | Contact RMSE | Louver RMSE | Louver motion ↓ |
| --- | ---: | ---: | ---: | ---: |
| 2 × 4 | 16 | .13055 | .13354 | .03356 |
| 2 × 8 | 32 | .09309 | .08737 | .03560 |
| 2 × 10 | 40 | .08654 | .07666 | .03621 |
| 2 × 12 | 48 | .08229 | .07117 | .03711 |
| 3 × 10 | 60 | .08353 | .07571 | .02684 |
| 4 × 8 | 64 | .09120 | .08340 | .02311 |
| Adaptive 2 × 4 or 4 × 8 | 51.54 avg | .09418 | .08736 | .02591 |

The two original 768 × 512 views use 512 visibility rays per pixel.
The three 384 × 256 louver views use 256. The sweep reused both scenes
for selection. These are exploratory measurements. The 2 × 14 run had
the lowest louver RMSE (.07007) but higher motion error (.03811) than
2 × 12. Only the louver fixture was scored for that variant.

Scheduled taps count both sides plus five classification probes when
adaptive. They exclude common center and filter reads, noise, early exits
and hardware cache effects. The table uses radius-one louver averages.
The adaptive rule measures depth curvature in two axes at each 8 × 8
tile center, using an offset clamped to 4–48 pixels. Each fragment evaluates
the same tile rule. At 1440p on the center louver view the high tier covered
27.84% versus 63.63% across the smaller views. The native budget was 34.37
taps. Different framing and pixel offsets preclude extrapolating image quality.

The 2 × 8 reuse experiment starts each side with center depth and retains the
last snapped UV and depth, preserving independent interval jitter. All five
louver outputs matched the original 2 × 8 values exactly. Saved reads averaged
3.47 of 32 at low resolution and 0.96 of 32 on the native view. Branching
and register cost could outweigh this. The hardware runner now starts with
2 × 4 and includes both adaptive schedules. Native histograms came from
SwiftShader. Hardware timing remains open.

The CPU reconstruction combines four neighbors a tile away with a
double-weight center. The guarded variant requires all four to pass
plane, distance and normal tests. On rotated bundles it reduced RMS
error from .02550 to .02064, kept thin error at .03119 and reduced RMS
of 8 × 8 block-mean errors from .00783 to .00682. This last measure
captures coherent residuals but cannot isolate banding. Unguarded
averaging achieved .01918 at the expense of thin error (.03673).
Filtering uses full-geometry hit positions and normals after tracing,
so it preserves the original sharing rate and adds reconstruction cost.

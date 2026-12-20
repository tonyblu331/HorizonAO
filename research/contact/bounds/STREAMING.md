# Streaming visibility and moving mesh tests

Follow-up to the bounded visibility study in this folder. Run each command
in a fresh process from this directory with the parent study dependencies.
The JSON files record software results. No production defaults changed.

| Command | Output | Question |
|---|---|---|
| `python sweep.py` | stream.json | Can we remove replay and measure continuous coverage? |
| `python packed.py` | packed.json | How much precision can one word per component guarantee? |
| `python mesh.py` | mesh.json | Can multiple triangles certify a packet together? |
| `python depth.py` | depth.json | When does a front-layer certificate fail for full geometry? |

The WGSL tests produced identical JSON with llvmpipe OpenGL and SwiftShader
Vulkan through wgpu-native. Depth is a NumPy control. Timing gate remains open.

## R11 · Separate angular precision from sample count

The sweep uses the previous 28,679 sets, with the same seed sequence. Both
reducers run together for validation. Each span is consumed once.

* Streaming 32 to 128 uses one coarse fully covered word and four transposed
  quarter-sector words. Only partial endpoints update the latter. All counts
  matched dense 128 midpoint sampling. This removes replay but uses five
  words, one more than dense. It preserves every aliasing failure as well.
* Continuous union keeps a disjoint list of up to twelve float pairs. Merge
  overlaps, remove by swapping in the last entry, then sum final lengths.
  An earlier skipped disjoint component cannot begin overlapping when the
  new span absorbs a different disjoint component. Maximum absolute error
  was 5.97e-8 or less against sorted float64 union of float32 inputs.
  Dynamic indexing may spill private arrays.

## R12 · Packed endpoints and a tight bound

Round normalized endpoints to nearest grid point on Q = 32768 cells. Each
endpoint is in [0,32768] and a disjoint component fits in one u32. The shader
adds and subtracts integer lengths when merging. No 32768-bit mask exists.

For one interval its symmetric difference with its rounded version has
measure at most the sum of its endpoint displacements, at most 1/Q.
The symmetric difference of unions is contained in the union of individual
symmetric differences. Therefore the absolute difference of union measures
is at most n/Q for n spans. This is a deterministic bound for the given
projected intervals. It does not cover geometry, sampling or reconstruction.
The 12-span bound is 0.000366211. A near-threshold comb reached 0.000365494.
Reversing input order preserved counts. Grid-aligned controls matched the
continuous oracle exactly.

| Moving fence error | Dense 128 | Packed runs | Float runs |
|---|---:|---:|---:|
| Coverage RMSE | .007662 | .00002965 | 1.52e-8 |
| Adjacent signed error change RMS | .010644 | .00004176 | 2.12e-8 |

The gap comb defeats the midpoint grid (.075 RMSE). A fresh comb of the
same type gave .000148 packed RMSE. Packed needs 48 bytes logical capacity
versus 96 float and 16 dense. The fence needed 35.79 comparisons on average,
disjoint gaps 66. Twelve intervals is the experiment limit. A production
slice marching 12 steps on each side can generate 24 spans, doubling capacity
and raising worst-case comparisons to 276. Test this cost before integration.

## R13 · Joint certificates on a moving mesh

For parallel finite segments from an affine 4×4 receiver grid, triangle
barycentrics and ray parameter are affine functions of receiver coordinates.
Bound the three barycentrics and both segment limits using center and extent.
Descend into four 2×2 children on mixed triangles. OR covered child bits
across triangles and directly evaluate remaining mixed child-triangle pairs.

Twelve frames, eight directions, 64×64 planar receivers and 26 two-sided
triangles per frame. Moving leaves are opaque cards. 14,558 visibility
changes include 7,169 newly clear rays. Parent classification resolved
72.14% of packets. Child classification resolved 77.60% and certified 89.27%
of individual lanes. Only 19 packets proved fully blocked jointly without a
parent blocker. This fixture gives limited support for multi-blocker reuse.
The shader performed 66,924 explicit lane-triangle tests plus packet work
against up to 638,976 triangle candidates. Testing every lane against every
triangle is a naive reference count, not a competitive traversal benchmark.

Float32 alone missed one decision. The shader flags near-edge lanes and the
host solves their linear systems in float64 independently of the float64
Moller-Trumbore reference. 21 of 393,216 lanes took that path. Zero residual
errors. The tolerance is empirical. There is no general numerical proof,
GPU-only robustness claim or support for degenerate/coplanar conventions.
Varying directions within a patch would invalidate these affine bounds.

## R14 · Conservative front-depth control

Six moving slats and a disk over a plane. Test eight directions with eight
aligned probes per receiver. A 4×4 min/max tile fully inside the depth window
proves a hit. Disjoint ranges at every in-bounds probe prove a miss only if
the ray stays on screen. Invalid samples are empty. 2,097,152 decisions,
49,338 newly visible, no incorrect certificates against discrete front depth.
17.48% proved blocked, 25.99% proved clear and 34.16% remained unresolved
because of screen exits without a certified hit. The front layer missed
2.75% of all decisions compared with all layers. Even the certified clear
subset included hidden blockers affecting 0.237% of all decisions.
These results apply to aligned orthographic probes, not general perspective
marching or continuous geometry.

## Decision

Keep packed runs as a precision control. Profile isolated reducers with
real interval counts, register spills and early exits. Compare against the
current estimator, CORTAO and n8ao on a physical GPU at matched quality,
including preparation, fallback and filtering through 2560×1440 output.
No physical adapter was available here. No speed ranking or sub-1 ms result.

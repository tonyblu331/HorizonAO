# Bounded visibility study

Research only, based on f04ff07. Run here with Python 3.12, g++, NumPy 2.3.5
and wgpu 0.33.0 installed. Run `python study.py > local.json` with assertions
enabled. The study builds ../regional.cpp in a temporary directory and
dispatches both WGSL modules. No npm or runtime changes.

## R01–R03 · Continuous union

Each invocation receives twelve half-open intervals in [0,32] and a seed.
The oracle sorts the float32 endpoints and sums uncovered lengths in float64.
Baseline models the current midpoint and thin-interval rule with eight reused
uniform noise values. It does not reproduce the atlas texture or the renderer.
Hash fixes a sample per sector per slice, shared by all intervals. The number
of samples before x is floor(x) plus a single fractional comparison. XOR of
prefix masks gives a contiguous interval. OR is invariant under duplicates.
An ideal uniform phase gives unbiased area conditional on fixed intervals.
A finite hash and correlated input data do not guarantee this in a renderer.

Fine uses 4 × 32 bits for 128 regular midpoint samples. The fixtures include
random spans, repeated thin spans, two periodic combs, boundaries, an animated
one-slice fence and a comb aligned between the fine samples. Near-zero error
for quarter-sector slats reflects alignment. The fine grid misses every
0.20-sector span in fine_gaps. Keep this as a negative control.

## R06–R07 · What uncertainty buys

A lower mask ORs sectors entirely contained in any one interval. The upper
mask ORs every touched sector. Their popcounts divided by 32 enclose the
continuous union. Joint coverage by adjacent intervals may leave the lower
mask loose. The shader replays all 12 intervals for each of up to four
unresolved sectors in ascending order, subdividing each into quarters.
The CPU control spends exactly the same subdivision count at evenly spaced
sectors. Each bound and each sample mask is checked independently on CPU.
Equal counts do not establish equal time. These bounds cover supplied spans
only. They cannot justify skipping depth taps before observing the spans.

| Coverage RMSE | Baseline | Hash | Uncertain midpoint | Uniform midpoint | Fine |
|---|---:|---:|---:|---:|---:|
| Random | .03485 | .04430 | .03071 | .03426 | .00843 |
| Duplicates | .04935 | .02364 | .00429 | .03087 | .00073 |
| Slats | .06093 | .04596 | .06250 | .08594 | <.00001 |
| Resonance | .05832 | .04637 | .06578 | .08702 | <.00001 |
| Fence | .03136 | .04046 | .02366 | .02995 | .00766 |
| Fine gaps | .05620 | .04319 | .08125 | .10469 | .07500 |

The fence uses 512 stationary receivers, 12 moving vertical segments and
16 frames. For a front-facing normal, normalized signed projected area is
0.5 + 0.5 x |x| / (x² + z²). Seeds are fixed per receiver. RMS consecutive
signed error change was .03605 baseline, .04230 hash, .02898 uncertain and
.01064 fine. These are slice errors, without depth acquisition or filtering.

## R04–R05, R08–R09 · Moving boxes

For each axis interpolate minima and maxima of the start and end points.
Convexity encloses every segment. Clip the parameter interval against six
linear conditions to prove separation or common containment. For exterior
starts also test all three central planes. When all segments cross one
plane, the earliest and latest envelope crossings bound all individual
crossing times. Transverse extrema over that range occur at the endpoints.
Containment there proves every segment intersects the solid, even if they
do so at different times. Unresolved packets run 16 individual tests in WGSL.

The CPU transforms rays to the moving box frame. Each invocation processes
one packet against one solid, including fallback. For each fixture 1,024
packets move relative to the blocker over 12 frames. Compare with the actual
C++ classifier and independent float64 finite segment slabs. All 589,824
individual decisions agreed. No false certificates observed.

| Certified packets | C++ | Linear | Plus crossing | Homogeneous ceiling |
|---|---:|---:|---:|---:|
| Thin | 41.29% | 52.23% | 65.11% | 70.41% |
| Thick | 44.96% | 63.79% | 63.82% | 68.42% |
| Embedded fixture | 31.92% | 51.42% | 51.42% | 72.87% |

Embedded means closed-solid overlap, including a segment starting inside.
Surface-only triangle visibility has different semantics. The fixed 1e-5
guard is for these unit-scale inputs. This is no floating-point proof at
arbitrary scales. Mesh traversal, partial transparency, combined occluders,
camera disocclusion in rasterized frames and dynamic scene indexing remain open.

## R10 · Hardware gate open

The diagnostic kernels emit several controls together and consume prebuilt
buffers. They cannot measure end-to-end AO. No physical adapter was available.
Before promotion isolate the variants, integrate acquisition, include transforms,
candidate lookup and fallback, and time through filtered output at 2560 × 1440
on physical hardware using the parent lab protocol. Match quality and include
CORTAO, n8ao and SSAO. No default change or sub-1 ms claim.

The recorded llvmpipe OpenGL results matched a second run on SwiftShader
Vulkan exactly after excluding adapter metadata. Both adapters were CPU devices.

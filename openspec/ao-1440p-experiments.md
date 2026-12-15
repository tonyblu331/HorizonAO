# HorizonAO at 2560 × 1440

The release target is strictly below 1 ms total AO GPU time. These isolated
experiments use the full-resolution quality preset (4 slices, 8 samples per
side). No shipping shader changed. No hardware frame time is available.

## Resolve

Three runs of an isolated compute dispatch on Chromium's fallback adapter
(SwiftShader). Each entry is the median of nine WebGPU timestamp intervals,
in milliseconds, after two warmups per variant. Starting order rotates.
Four synthetic masks per pixel are reduced with equal weight. Readback,
compilation and setup are outside the intervals.

| Algorithm | Run 1 | Run 2 | Run 3 | Max error vs double |
|---|---:|---:|---:|---:|
| Loop | 425.52 | 327.99 | 382.22 | 1.19e-7 |
| Unrolled constants | 64.28 | 52.95 | 59.43 | 1.19e-7 |
| Six counts | 46.30 | 35.29 | 43.62 | 3.72e-4 |

Errors round up over the first 65,536 four-mask averages. Six counts saved
26.6–33.3% relative to exact unrolling on this backend. Treat the exact
version as the control for hardware tests. The compiler may already fold
the loop on other adapters. No inference about physical GPU speed follows.
The [per-mask bound](cosine-planes.md) precedes confidence and contrast.

## Depth replay

The quality path can issue 235,929,600 neighbor requests before early exits.
For an interior 64×64 phase-zero atlas tile, count source depth requests,
including the center. The screen projection here is isotropic, with fixed
radius, nearest sampling, no saturation and aligned pixel centers.

| Radius in pixels | Direct | Last texel per side | 8×8 centers staged | Unique per lane |
|---:|---:|---:|---:|---:|
| 8 | 266240 | 171680 | 96907 | 156180 |
| 24 | 266240 | 222730 | 168549 | 214206 |
| 64 | 266240 | 240246 | 206725 | 237382 |
| 128 | 266240 | 249866 | 224429 | 247950 |

Unique per lane assumes a perfect private cache. Staging can beat it through
cross-lane sharing. None of these counts measure physical memory traffic.

The replay reads synthetic r32float depth at precomputed integer offsets.
It skips off-screen requests and compares weighted depth sums for the first
65,536 receivers. It omits geometry reconstruction and mask generation.
Never collapse visits just because texels match. Continuous UVs, stochastic
thresholds and confidence counters still matter.

At radius 24 the first x² step is shorter than 24/64 pixels. Reusing the
center unconditionally for this step cuts eight of 65 reads per receiver.
The replay also saves the first offset load. For real projection require
both projected components times the worst step fraction to stay strictly
inside the receiver texel with a precision margin. Fall back for shifted
origins, filtered sampling or uncertain footprints. The two sides also
share jitter. A phase cache could take 68 source-level noise calls down
to 32, but preserve side order because saturation affects confidence.

In the three-way replay, nine timed iterations per path gave medians of
1348 ms direct, 1816 ms last texel and 2989 ms staged. All sampled sums
matched. Last-texel reuse cut 16.3% of interior requests and staging cut
36.7%, yet both lost on this backend. Reject automatic staging. The
[raw measurements](ao-1440p-results.json) retain this three-way run,
including resolve run 2 and the regional fixture counts. The current
harness adds a fourth path for first-step reuse and rotates four timed
iterations per path after two warmups.

### Four-way replay verification

The [follow-up run](ao-1440p-replay.json) verified identical sums for all
65,536 sampled receivers across all four paths. Chromium used SwiftShader
with timestamp queries. A fresh browser process ran the depth test after
the single-process browser closed between cases.

| Depth path | Median ms on software WebGPU |
| --- | ---: |
| Direct | 1821.22 |
| Previous texel | 2174.12 |
| Shared centers | 3646.46 |
| Reuse known first step | 1718.49 |

The first-step median fell 5.6% in this four-iteration run. Intervals
overlap and the shortcut relies on the synthetic radius-24 footprint.
Keep it experimental. The same verification measured 105.88 ms for
exact unrolling and 62.90 ms for six counts in the separate mask test.
The three earlier runs above retain their original timing range. None
of these isolated software timings establish total AO cost on hardware.

## Regional visibility

A separate CPU oracle uses finite unit segments, shared directions at 32
equal-area projected disk samples, planar 8×8 receivers, and explicit sphere
proxies. Four synthetic arrangements cover contact, thin, distant and mixed
occluders at three patch sizes. This experiment makes no equivalence claim
between sphere proxies and the production depth representation.

For a sphere of radius R let r be the residual from the closest point on
the center segment to the sphere center. Define D = r·r and
S = h(|r.x| + |r.y|) for patch half-width h. Projection onto r bounds all
translated segments because the center segment maximizes that projection
at the closest point. A shared clear decision is safe when D − S > 0 and
(D − S)² > R²D. At that same parameter every translated point is inside
the sphere if D + 2S + 2h² < R². Both tests avoid square roots. With bounded
segment drift, expand R for rejection and shrink it for common blockage.
Refine ambiguous cases. The numerical guard is for unit-scale doubles.

| Strategy | Uniform directions out of 384 | Certificate checks + individual tests |
|---|---:|---:|
| Independent, early exit | — | 140097 |
| Enclosing ball | 188 | 34448 |
| Square support | 213 | 25372 |
| Split ambiguous squares to 4×4 | 213 at root | 3990 + 8607 |
| Split ambiguous squares to 2×2 | 213 at root | 6246 + 2519 |

All conservative paths matched all 24,576 lane decisions. Reusing the center
alone missed 3,000 decisions. The largest contact patch cost 2,080 checks
without splitting versus 2,048 direct tests. Splitting to 2×2 cost 472
checks and 408 tests there. Aggregated over all scenes 2×2 beats 4×4 only
if a certificate costs less than 2.70 individual tests, ignoring scheduling.
Moving the drift allowance from zero to 0.1 reduced decisive single-sphere
checks from 849 to 644 of 864 at h = 0.01.

Next measure a fixed 4×4 subdivision against 2×2 on hardware, including
proxy generation, divergent work, memory and reconstruction. Varying
normals and per-pixel directions require a proven drift bound or fallback.
The aggregate check counts alone cannot predict a speedup.

## Reproduce

```sh
pnpm exec vitest run packages/horizon-ao/reference/__tests__/vbaoAcquisition.test.ts --silent=false --reporter=verbose
(cd apps/demo && AO_BENCH=1 pnpm exec playwright test ao-benchmark --workers=1)
```

Inspect the fallback and timestamps fields. If timestamp queries are
unavailable the harness reports submission-to-completion wall time.
Only promote after full-pass timestamps and pinned camera captures,
including the existing 720p and 1080p gates and native 1440p.

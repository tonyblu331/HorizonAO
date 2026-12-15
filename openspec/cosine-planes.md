# Cosine resolve experiment

Research only, based on 8062767. Keep the current runtime until a matched
timing and quality comparison passes. Sampling, sectorization, thickness
and reconstruction are unchanged.

For a 32-bit occluded mask M, approximate the normalized cosine weights by
overlapping subsets. Each plane contributes an integer times popcount(M & plane).
The total is 4096 for a full mask. Integer arithmetic and the final binary
scale are exact in this range. There is no per-sector loop or table read.

| Masked counts | Worst absolute slice error | Error × 255 |
| ---: | ---: | ---: |
| 5 | 0.003471 | 0.885 |
| 6 | 0.001244 | 0.317 |
| 7 | 0.001028 | 0.262 |

Errors in the middle column round up. Six is the cheapest tested candidate
below the exploratory 0.5/255 cutoff. This does not guarantee identical
quantized pixels. Downstream contrast can amplify differences.

## Fitting and verification

Scale the first 16 ideal cosine weights to sum to 2048. Sample positive
integer coefficients, enumerate their subset sums, assign each target its
nearest sum and retain mirrored fits with half-total 2048. Rank by absolute
residual sum. The committed masks are fixed feasible solutions. The search
does not establish global optimality.

Let d[k] be the ideal normalized weight minus its fitted value. Accessibility
error is the sum of d[k] over selected sectors. Selecting every positive
term attains the maximum, and selecting every negative term attains the
minimum. Normalization makes their magnitudes equal in real arithmetic.
The tests check both witnesses against the double-precision formula.

Run from the root with dependencies installed.

```sh
pnpm --filter @horizonao/core test
(cd apps/demo && E2E_WEBGPU_PARITY=1 pnpm exec playwright test cosine-planes)
```

Software WebGPU readback in headless Chromium matched the fitted integer
reference on 65,536 masks per candidate. This exercises isolated compute WGSL.
It measures neither the production fragment shader nor hardware throughput.

## Next decision

Compare the original loop, an unrolled exact constant-weight control and
six counts in both raw and receiver-confidence paths. Inspect emitted code
for compiler folding. Use the same input masks and pinned cameras at 720p,
1080p and 1440p. Record raw deltas, thin edges, per-pass and complete AO
GPU timestamps after warmup, including reconstruction. Drop the approximation
if the exact control is as fast. If resolve has negligible frame impact,
prioritize sample acquisition profiling. The full target remains below 1 ms.

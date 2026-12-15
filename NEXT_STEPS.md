# HorizonAO research handoff

The [comparison lab](research/contact/README.md) contains opt-in experiments.
Keep the current public estimator and presets while hardware timing and motion
quality remain open. See [findings](EVIDENCE.md#projected-area-and-regional-visibility).

## Next measurement

1. On a physical GPU with WebGPU timestamp queries, follow the lab setup,
   run `node bundle.mjs` in `research/contact`, then run
   `AO_CHROME=/path/to/chrome python hardware.py`. Save `out/hardware.json`
   with GPU, driver, browser, power settings and commit. Repeat with reversed
   variant order. Inspect the first 2 × 4 run and compare 2 × 8, 2 × 12,
   3 × 10 and 4 × 8. Include AO through filtered output at 2560 × 1440.
2. Extend the timing runner to CORTAO, n8ao and spiral SSAO before ranking
   them. Freeze identical inputs, account for required packing, reconstruction,
   filtering and upsampling, and validate pass counts separately per algorithm.
   Report native and reduced resolution separately with matched quality.
3. Capture the pinned 720p and 1080p scenes and native 1440p motion sequences.
   Test 2 × 12 on disocclusions and thin objects. Compare 3 × 10 when motion
   error dominates. Require total GPU AO below 1 ms at 1440p and review
   screenshots and frame-time distributions before changing any preset.

## Separate research

Compare six counts with the exact unrolled control in the full cosine path.
Keep regional visibility separate until a GPU implementation includes bound
construction, classification, fallback and reconstruction. Recheck against
individual rays under camera and object motion. Defer last-depth caching
unless timestamps justify its extra branches.

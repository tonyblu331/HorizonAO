# HorizonAO research handoff

The [comparison lab](research/contact/README.md) contains opt-in experiments.
Keep the current public estimator and presets while hardware timing and motion
quality remain open. See [findings](EVIDENCE.md#projected-area-and-regional-visibility).

## Next measurement

1. No candidate or preset ships without this. On a physical GPU with WebGPU timestamp queries, follow
   [Deciding](research/contact/README.md#deciding). Quality already passes for
   full-resolution 4 × 8, 2 × 12 and 3 × 10 and for several half-resolution
   variants against the shipped default; timing decides. Start with `coreRes`
   (same pass count as the default) and `coreTwelveResPlane` (same tap count).
   Keep `out/hardware*.json` with GPU, driver, browser and power settings.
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

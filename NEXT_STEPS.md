# HorizonAO research handoff

The [comparison lab](research/contact/README.md) contains opt-in experiments.
Keep the current public estimator and presets while hardware timing and motion
quality remain open. See [findings](EVIDENCE.md#projected-area-and-regional-visibility).

## Next, in order

1. **Time the existing candidates.** No candidate or preset ships without this.
   On a physical GPU with WebGPU timestamp queries, follow
   [Deciding](research/contact/README.md#deciding). Quality already passes for
   full-resolution 4 × 8, 2 × 12 and 3 × 10 and for several half-resolution
   variants against the shipped default; timing decides. Start with `coreRes`
   (same pass count as the default) and `coreTwelveResPlane` (same tap count).
   Keep `out/hardware*.json` with GPU, driver, browser and power settings.
   Still open: a [software run](research/contact/README.md#software-timing-not-a-gate-result)
   gives relative cost only.
2. **Run push against redrawn depth maps** on the same GPU, with
   `node research/oracle/gpu/serve.mjs`. The pass rule is fixed in its
   [README](research/oracle/gpu/README.md). Stop the push line on FAIL. Keep the
   printed table either way. Still open: in software, push missed the error limit
   at spacing 0.025.
3. **Compare against other AO at matched quality.** The timing runner covers
   CORTAO, n8ao and spiral SSAO at full resolution. Report native and reduced
   resolution separately. Quality on scenes that no candidate was chosen on is
   [done](research/contact/README.md#fresh-scenes): all half-resolution
   projected-area variants and packed at contrast 1 beat the shipped default.
   Matched-quality cost still needs step 1.
4. **Capture motion.** Use the pinned 720p and 1080p scenes and native 1440p
   motion sequences. Test 2 × 12 on disocclusions and thin objects. Compare
   3 × 10 when motion error dominates. Require total GPU AO below 1 ms at 1440p
   and review screenshots and frame-time distributions before changing any preset.
5. **Inspect generated shaders, registers and bandwidth** only for candidates
   that survive steps 1 to 4.

## Stopped: regional visibility certificates

Do not start new certificate batches (error bounds, adaptive regions, 128-bit
encoding, GPU refinement; proposed as R22 to R25). What is already measured:

- A [perfect certificate](research/oracle/README.md#result) over 4 × 4 tiles cuts
  counted work 2.66 times against cached-blocker tracing with a moving camera, not
  16, because 32% of cells mix blocked and clear rays. With a static camera it is
  under 2. Expiry times add almost nothing.
- The [16-byte state](research/contact/bounds/R15-R21.md) lowered RMSE by 0.18%
  and took 2.07 times as long in software.
- The [screen-space probe](research/contact/bounds/perspective.json) needed about
  1.4 times fewer reads and probes than brute force, before building the depth
  pyramid. 3.7% of packets avoided all fallback.

These are synthetic scenes and operation counts, not GPU times. Reopen only with
an idea that shrinks the share of mixed cells or makes them cheaper.

## Separate research

Compare six counts with the exact unrolled control in the full cosine path.
Defer last-depth caching unless timestamps justify its extra branches.

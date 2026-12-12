# HorizonAO research handoff

Branch `research/cosine-bitplanes`. No PR or merge. Production unchanged.

Added full-resolution 1440p isolated WGSL benchmarks, quality depth traces,
square visibility bounds and adaptive CPU subdivision. See
[results](openspec/ao-1440p-experiments.md) and [data](openspec/ao-1440p-results.json).

398 core tests passed. Core and focused benchmark typechecks and changed
TypeScript lint passed. Software WebGPU passed resolve, three-way depth
and integer parity checks. The expanded four-way replay experienced browser
closures. Treat first-step timing as unverified. Full demo checks remain
unresolved. No physical GPU was available.

Next run AO_BENCH=1 on a physical adapter, verify the four-way replay,
then compare exact unrolling with six counts in complete AO including
reconstruction at native 1440p. Require pinned captures and below 1 ms
before promotion. Regional fixtures only establish sphere-model parity.

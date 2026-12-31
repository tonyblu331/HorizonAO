# Handoff to local work

State of `main` at `803bd10` (#38), plus the fresh-scene scores. Everything needed to continue is in the
repository; nothing depends on the cloud session.

## Start

```sh
git checkout main && git pull
pnpm install   # pnpm 10.33.2
pnpm typecheck && pnpm lint && pnpm test   # 410 tests passed on 2026-12-31
```

Project rules are in [AGENTS.md](../AGENTS.md).

## Next: the runs that need a real GPU

**1. Push against depth maps.** Decides whether the transport line continues.

```sh
node research/oracle/gpu/serve.mjs
```

Open the address in Chrome or Edge, press Run, keep the tab in front. The rule
is in [oracle/gpu/README.md](oracle/gpu/README.md). On PASS, keep going with
push. On FAIL, record the output and stop. Keep the printed table either way.

A software-GPU run gives no verdict. Push was over the 1% error limit at spacing
0.025 and under it at 0.0125 (table in the same README).

**2. Cost of the AO candidates.** Relative software costs are in the contact README; hardware timing is open. Open `/packed.html` in the demo (`pnpm dev`)
to time the default against packed. For every candidate, follow "Deciding" in
[contact/README.md](contact/README.md). The lab has its own dependencies, and
its setup is under "Reproduce" (Node 24, Python 3.12, g++).

## Where things stand

- **Shipped default:** unchanged. `VBAOPackedNode` is exported, opt-in (ADR-017).
  It beats the default on its own eight scenes and, since the thin-object fix, on
  the contact holdout.
- **Fresh scenes:** scored on eight generated scenes that no candidate was chosen on
  ([result](contact/README.md#fresh-scenes)). The half-resolution candidates hold up.
  Packed holds up at contrast 1 and fails on thin objects at its default 1.8.
- **Packed thin objects:** fixed at contrast 1 by storing normals for the blend, and
  confirmed on unseen scenes with slats
  ([result](contact/README.md#packed-thin-object-fix)). It costs about 12% more
  software frame time, so time it on hardware against the `Res` candidates.
- **Against CORTAO:** earlier CORTAO scores were wrong (#36). Its holdout RMSE is
  .1016, not .1511: ahead of the shipped default (.1250), level with packed at
  contrast 1.8 (.0939).
- **Release:** verdict is `incomplete`
  ([ADR-015](../openspec/adr/ADR-015-release-gap-closure-verdict.md)). Missing
  hardware timing, reference observations and thresholds, pinned captures and a
  clean-checkout reproduction. The package is `0.0.0`.
- **Transport study:** [oracle/NOTE.md](oracle/NOTE.md) is the summary. It was
  written before the GPU page existed. One synthetic scene, static receivers,
  binary visibility. Novelty of push is unchecked.
- **Certificates:** closed. The box test is prior work, and the oracle run killed
  the expiry claim: remembering a certificate across frames saves almost nothing
  ([oracle/README.md](oracle/README.md)).

## Loose ends on GitHub

- `codex/vbao-half-res-product-defaults` is unmerged work in progress and also
  holds traces and caches. Review before deleting.
- Older `claude/*`, `codex/*`, `research/*` and `slice/*` branches remain. Check
  each is merged or unwanted before deleting.

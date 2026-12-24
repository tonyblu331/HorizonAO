# Handoff to local work

State of `main` at `096d341` (#33). Everything needed to continue is in the
repository; nothing depends on the cloud session.

## Start

```sh
git checkout main && git pull
pnpm install   # pnpm 10.33.2
pnpm typecheck && pnpm lint && pnpm test   # 410 tests at handoff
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

On a software GPU, push error was 1.8% of blocked rays at spacing 0.025, over
the 1% limit, and 0.9% at 0.0125. Coarse vertex snapping is the likely cause,
and real hardware has not been measured. After the culling moved to the GPU,
only spacing 0.025 was rerun.

**2. Cost of the AO candidates.** Open `/packed.html` in the demo (`pnpm dev`)
to time the default against packed. For every candidate, follow "Deciding" in
[contact/README.md](contact/README.md). The lab has its own dependencies, and
its setup is under "Reproduce" (Node 24, Python 3.12, g++).

## Where things stand

- **Shipped default:** unchanged. `VBAOPackedNode` is exported, opt-in (ADR-017).
  It beats the default on its own eight scenes and loses on thin geometry in the
  contact holdout.
- **Release:** verdict is `incomplete`
  ([ADR-015](../openspec/adr/ADR-015-release-gap-closure-verdict.md)). Missing
  hardware timing, reference observations and thresholds, pinned captures and a
  clean-checkout reproduction. The package is `0.0.0`.
- **Transport study:** [oracle/NOTE.md](oracle/NOTE.md) is the summary. It was
  written before the GPU page existed. One synthetic scene, static receivers,
  binary visibility. Novelty of push is unchecked.
- **Certificates:** the box test is prior work, and the implemented certificate
  has no time input. Treat it as a dead end unless a new idea changes that.

## Loose ends on GitHub

- `codex/vbao-half-res-product-defaults` is unmerged work in progress and also
  holds traces and caches. Review before deleting.
- Older `claude/*`, `codex/*`, `research/*` and `slice/*` branches remain. Check
  each is merged or unwanted before deleting.

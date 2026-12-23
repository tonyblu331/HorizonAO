# @horizonao/core

Visibility bitmask ambient occlusion (arXiv:2301.11376) for the Three.js
`WebGPURenderer`, written in TSL.

```ts
import { vbao } from '@horizonao/core'

const ao = vbao(depthNode, normalNode, camera, { radius: 1 }).getTextureNode()
```

`normalNode` is required. The defaults are 3 slices of 8 samples per side at
half resolution, with a joint bilateral upsample.

`VBAOPackedNode` is an opt-in prototype for perspective cameras. It may change or
be removed. See `openspec/adr/ADR-017-packed-half-res-prototype.md`.

The package is not published to npm and is not release-ready. See
`openspec/adr/ADR-015-release-gap-closure-verdict.md`.

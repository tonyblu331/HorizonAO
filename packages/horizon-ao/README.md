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

If one full-screen shader uses the AO, `inline: true` halves its memory. There is then no
AO texture, so use the node itself:

```ts
const ao = vbaoPacked(depthNode, normalNode, camera, { radius: 1, inline: true })
pipeline.outputNode = vec4(color.rgb.mul(ao), 1)
```

By default everything inside `radius` counts in full. `fade: 1` makes things count less the
further away they are, down to nothing at `radius`. Values between mix the two.

`fast: true` traces every other pixel with fewer samples, except around thin things such as
rails. It costs a few percent of accuracy and flickers a little more on its own, so pair it with
`velocity` if you can:

```ts
const ao = vbaoPacked(depthNode, normalNode, camera, {
  radius: 1,
  fast: true,
  velocity: scenePass.getTextureNode('velocity'),
})
```

The package is not published to npm and is not release-ready. See
`openspec/adr/ADR-015-release-gap-closure-verdict.md`.

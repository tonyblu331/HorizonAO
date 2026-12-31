import { measure } from './timing'
import { experiment } from './candidates'
import { planeFilter } from '../../packages/horizon-ao/src/vbaoProjectedArea'
import { holdout } from './holdout.mjs'
import { fresh } from './fresh.mjs'
import * as T from 'three/webgpu'
import { pass, texture, mrt, normalView, vec4, output } from 'three/tsl'
import { ao } from 'three/addons/tsl/display/GTAONode.js'
import { N8AONode, createN8AOScenePass } from 'n8ao-webgpu'
import { CortaoNode } from './nilo/src/webgpu/CortaoNode'
import { VBAONode } from '../../packages/horizon-ao/src/VBAONode'
import { VBAOPackedNode } from '../../packages/horizon-ao/src/VBAOPackedNode'
import { createSsaoScalar } from '../../apps/demo/src/scenes/aoPipelines'
import { fixture, w as width, h as height } from './scene.mjs'

// Slices, radial steps per side. Adaptive entries give upper limits.
const shapes = {
  core: [4, 8],
  coreLite: [2, 4],
  coreOne: [1, 8],
  coreSix: [2, 6],
  coreHalf: [4, 4],
  coreThree: [3, 6],
  coreDeep: [2, 8],
  coreTen: [2, 10],
  coreTwelve: [2, 12],
  coreLong: [2, 14],
  coreStable: [3, 10],
  coreReuse: [2, 8],
  coreAdaptive: [4, 8],
  coreAdaptiveDeep: [2, 8],
}
// "Res" variants march at half resolution and go through the product's
// edge-aware upsample. "Plane" adds the full-resolution plane filter on top.
for (const name of ['core', 'coreTwelve', 'coreStable'])
  for (const suffix of ['Res', 'ResPlane', 'ResSnap', 'ResSnapPlane'])
    shapes[name + suffix] = shapes[name]
// Render passes per timed frame, output included. Timing stops on any other count.
// n8ao clears its two accumulation targets every frame. SSAO runs in the output pass.
const passes = { shipped: 3, packed: 4, packedLinear: 4, vbao: 2, cortao: 6, n8ao: 8, ssao: 1 }
for (const name in shapes) passes[name] = name.includes('Res') ? 3 : 2
const renderer = new T.WebGPURenderer({ antialias: false })
globalThis.ready = renderer.init().then(() => {
  if (!renderer.backend.isWebGPUBackend) throw Error('WebGPU required')
})
globalThis.capture = async (
  variant,
  view,
  radius = 1,
  // true for the holdout scene, or the seed of a fresh one.
  test: boolean | number = false,
  timing = false,
  census = false,
) => {
  const [w, h] = timing || census ? [2560, 1440] : test ? [384, 256] : [width, height]
  renderer.setSize(w, h)
  globalThis.variant = variant
  globalThis.diagnostics = !timing
  const { scene, cam } =
    typeof test === 'number' ? fresh(test, view, w, h) : test ? holdout(view, w, h) : fixture(view)
  // Three switches a camera to WebGPU depth when it first draws the scene. CORTAO reads
  // the projection before that, so its first frame would be wrong.
  cam.coordinateSystem = renderer.coordinateSystem
  cam.updateProjectionMatrix()
  const p = pass(scene, cam)
  p.setMRT(mrt({ output, normal: normalView }))
  let depth = p.getTextureNode('depth'),
    normal = p.getTextureNode('normal')
  if (timing) {
    if (!Object.hasOwn(passes, variant)) throw Error('Unsupported timing variant')
    const prime = new T.RenderPipeline(renderer, vec4(normal.rgb, 1))
    prime.render()
    depth = texture(p.getTexture('depth'))
    normal = texture(p.getTexture('normal'))
  }
  let x, node
  if (variant === 'normal') x = normal.rgb.mul(0.5).add(0.5)
  else if (variant === 'depth') x = depth.r
  else if (variant === 'cortao') {
    node = new CortaoNode(depth, () => cam)
    node.sampleCount = 16
    node.radius.value = radius
    node.resolutionScale = 1
    node.temporal = false
  } else if (variant.startsWith('shipped')) {
    // The public defaults as a user gets them. Only radius is matched to the
    // reference. shippedLinear drops the 1.8 contrast to compare raw accessibility.
    node = new VBAONode(depth, normal, cam, {
      radius,
      ...(variant === 'shippedLinear' ? { advanced: { contrast: 1 } } : {}),
    })
  } else if (variant.startsWith('packed')) {
    // Prototype from the packed-half-res-ao branch. packedLinear drops the 1.8 contrast.
    node = new VBAOPackedNode(depth, normal, cam, {
      radius,
      ...(variant === 'packedLinear' ? { advanced: { contrast: 1 } } : {}),
    })
  } else if (variant === 'gtao') {
    node = ao(depth, normal, cam)
    node.radius.value = radius
    node.samples.value = 16
    node.scale.value = 1
    node.thickness.value = 0.201
    node.useTemporalFiltering = false
    node.resolutionScale = 1
  } else if (variant === 'ssao')
    x = createSsaoScalar({
      depthNode: depth,
      normalNode: normal,
      camera: cam,
      radius,
      bias: 0.0201,
      intensity: 1.25,
      sampleCount: 16,
    })
  else if (variant === 'n8ao') {
    // Timing reads the frozen G-buffer. Without a scene pass the port does not draw
    // the scene again. It rebuilds normals from depth and ignores the ones given.
    const n = timing ? p : createN8AOScenePass(scene, cam)
    const input = (name) => (timing ? texture(n.getTexture(name)) : n.getTextureNode(name))
    node = new N8AONode({
      scene,
      camera: cam,
      scenePassNode: timing ? null : n,
      beautyNode: input('output'),
      beautyTexture: n.getTexture('output'),
      depthNode: input('depth'),
      depthTexture: n.getTexture('depth'),
      normalNode: input('normal'),
      normalTexture: n.getTexture('normal'),
    })
    Object.assign(node.configuration, {
      aoSamples: 16,
      aoRadius: radius,
      distanceFalloff: 1,
      screenSpaceRadius: false,
      intensity: 1,
      denoiseIterations: 2,
      denoiseRadius: 4,
      gammaCorrection: false,
      halfRes: false,
      accumulate: false,
      autoRenderBeauty: true,
    })
    node.setDisplayMode('AO')
  } else {
    const [slices, samples] = shapes[variant] ?? [
      variant.includes('Lite') ? 2 : 4,
      variant === 'dense' ? 16 : variant.includes('Lite') || variant.includes('Half') ? 4 : 8,
    ]
    node = new VBAONode(depth, normal, cam, {
      radius,
      benchmark: { kernel: experiment(variant) },
      softness: variant === 'polish' || variant.includes('Polish') ? 1 : 0,
      advanced: {
        thickness: radius * (variant.includes('Thick') || variant.startsWith('core') ? 0.3 : 0.201),
        contrast: variant.startsWith('default') ? 1.8 : 1,
        slices,
        samples,
        resolutionScale: variant.includes('Res') ? 0.5 : 1,
      },
    })
  }
  if (node) x = node.getTextureNode().r
  if (variant.includes('Plane') || (variant.startsWith('core') && !variant.includes('Res')))
    x = planeFilter(node.getTextureNode(), depth, normal, cam, w, h)
  const pipe = new T.RenderPipeline(
    renderer,
    variant === 'normal'
      ? vec4(x, 1)
      : vec4(
          x,
          !timing && (variant.startsWith('coreAdaptive') || variant === 'coreReuse')
            ? node.getTextureNode().g
            : x,
          x,
          1,
        ),
  )
  pipe.outputColorTransform = false
  const rt = new T.RenderTarget(w, h, { type: T.HalfFloatType, depthBuffer: false })
  renderer.setRenderTarget(rt)
  if (timing)
    return measure(
      renderer.backend.device,
      () => {
        // AO nodes render once per frame id, and three only advances it on animation
        // frames. Advance it here, or draws faster than the display skip the AO.
        renderer._nodes.nodeFrame.update()
        pipe.render()
      },
      passes[variant],
    )
  pipe.render()
  renderer.setRenderTarget(null)
  const data = await renderer.readRenderTargetPixelsAsync(rt, 0, 0, w, h)
  if (census) {
    // Read the instrumented raw green channel alongside filtered accessibility.
    const half = new Uint16Array(data.buffer, data.byteOffset, data.byteLength / 2)
    const histogram = Array(33).fill(0)
    for (let i = 1; i < half.length; i += 4) {
      const value = T.DataUtils.fromHalfFloat(half[i])
      if (!Number.isInteger(value) || value < 0 || value > 32) throw Error('Invalid diagnostic')
      histogram[value]++
    }
    return { w, h, histogram }
  }
  const raw = new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
  let result = ''
  for (let i = 0; i < raw.length; i += 8192)
    result += String.fromCharCode(...raw.subarray(i, i + 8192))
  return btoa(result)
}

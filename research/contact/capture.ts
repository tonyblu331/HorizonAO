import { measure } from './timing'
import { experiment } from './candidates'
import { planeFilter } from '../../packages/horizon-ao/src/vbaoProjectedArea'
import { holdout } from './holdout.mjs'
import * as T from 'three/webgpu'
import { pass, texture, mrt, normalView, vec4, output } from 'three/tsl'
import { ao } from 'three/addons/tsl/display/GTAONode.js'
import { N8AONode, createN8AOScenePass } from 'n8ao-webgpu'
import { CortaoNode } from './nilo/src/webgpu/CortaoNode'
import { VBAONode } from '../../packages/horizon-ao/src/VBAONode'
import { createSsaoScalar } from '../../apps/demo/src/scenes/aoPipelines'
import { fixture, w as width, h as height } from './scene.mjs'

const renderer = new T.WebGPURenderer({ antialias: false })
globalThis.ready = renderer.init().then(() => {
  if (!renderer.backend.isWebGPUBackend) throw Error('WebGPU required')
})
globalThis.capture = async (variant, view, radius = 1, test = false, timing = false) => {
  const [w, h] = timing ? [2560, 1440] : test ? [384, 256] : [width, height]
  renderer.setSize(w, h)
  globalThis.variant = variant
  const { scene, cam } = test ? holdout(view, w, h) : fixture(view)
  const p = pass(scene, cam)
  p.setMRT(mrt({ output, normal: normalView }))
  let depth = p.getTextureNode('depth'),
    normal = p.getTextureNode('normal')
  if (timing) {
    if (!['core', 'coreLite', 'vbao'].includes(variant)) throw Error('Unsupported timing variant')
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
    node.temporalBlend.value = 1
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
    const n = createN8AOScenePass(scene, cam)
    node = new N8AONode({
      scene,
      camera: cam,
      scenePassNode: n,
      beautyNode: n.getTextureNode('output'),
      beautyTexture: n.getTexture('output'),
      depthNode: n.getTextureNode('depth'),
      depthTexture: n.getTexture('depth'),
      normalNode: n.getTextureNode('normal'),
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
    node = new VBAONode(depth, normal, cam, {
      radius,
      benchmark: { kernel: experiment(variant) },
      softness: variant === 'polish' || variant.includes('Polish') ? 1 : 0,
      advanced: {
        thickness: radius * (variant.includes('Thick') || variant.startsWith('core') ? 0.3 : 0.201),
        contrast: variant.startsWith('default') ? 1.8 : 1,
        slices: variant.includes('Lite') ? 2 : 4,
        samples:
          variant === 'dense' ? 16 : variant.includes('Lite') || variant.includes('Half') ? 4 : 8,
        resolutionScale: 1,
      },
    })
  }
  if (node) x = node.getTextureNode().r
  if (variant.includes('Plane') || variant.startsWith('core'))
    x = planeFilter(node.getTextureNode(), depth, normal, cam, w, h)
  const pipe = new T.RenderPipeline(renderer, variant === 'normal' ? vec4(x, 1) : vec4(x, x, x, 1))
  pipe.outputColorTransform = false
  const rt = new T.RenderTarget(w, h, { type: T.HalfFloatType, depthBuffer: false })
  renderer.setRenderTarget(rt)
  if (timing) return measure(renderer.backend.device, () => pipe.render())
  pipe.render()
  renderer.setRenderTarget(null)
  const data = await renderer.readRenderTargetPixelsAsync(rt, 0, 0, w, h)
  const raw = new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
  let result = ''
  for (let i = 0; i < raw.length; i += 8192)
    result += String.fromCharCode(...raw.subarray(i, i + 8192))
  return btoa(result)
}

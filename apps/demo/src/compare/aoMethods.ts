import {
  RGFormat,
  RenderPipeline,
  type Node,
  type PerspectiveCamera,
  type Scene,
  type WebGPURenderer,
} from 'three/webgpu'
import {
  float,
  mrt,
  normalView,
  output,
  pass,
  rtt,
  screenUV,
  uniform,
  vec3,
  vec4,
  velocity,
} from 'three/tsl'
import { ao as gtao } from 'three/addons/tsl/display/GTAONode.js'
import { denoise } from 'three/addons/tsl/display/DenoiseNode.js'
import { CortaoNode } from 'cortao.js'
import { N8AONode } from 'n8ao-webgpu'
import { GuardBandPassNode, VBAONode, VBAOPackedNode } from '@horizonao/core'
import { createSsaoScalar } from '../scenes/aoPipelines'

/**
 * Meters. Every method gets the same one, and none gets a contrast curve or extra
 * intensity: those darken the picture without finding occlusion. The other settings are
 * each method's own.
 */
export const AO_RADIUS = 1.25

export const AO_METHODS = {
  off: { label: 'No AO', detail: 'The scene alone' },
  horizon: { label: 'HorizonAO', detail: 'Default samples, half resolution' },
  packed: { label: 'HorizonAO Packed', detail: 'Prototype, half resolution' },
  packedFast: {
    label: 'Packed, fast',
    detail: 'Packed, tracing every other pixel with fewer samples',
  },
  packedFastHistory: {
    label: 'Packed, fast, with history',
    detail: 'The fast one, reusing previous frames. Needs a velocity texture',
  },
  packedFade: {
    label: 'Packed, fading',
    detail: 'Packed, counting things less the further away they are',
  },
  packedWide: {
    label: 'Packed, wide frame',
    detail: 'Packed, with the scene drawn 5% past each screen edge',
  },
  packedInline: {
    label: 'Packed, no AO texture',
    detail: 'Packed, with its last step inside the final shader. Half the memory',
  },
  packedHistory: {
    label: 'Packed, with history',
    detail: 'Packed, reusing previous frames. Needs a velocity texture',
  },
  cortao: { label: 'CORTAO', detail: 'cortao.js 0.6.0 defaults, half resolution, no history' },
  n8ao: { label: 'N8AO', detail: 'WebGPU port, 16 samples, full resolution' },
  gtao: { label: 'GTAO', detail: 'three.js node and its denoiser, full resolution' },
  ssao: { label: 'SSAO', detail: 'Spiral, 16 samples, no filter, full resolution' },
} as const
export type AoMethod = keyof typeof AO_METHODS
export const AO_METHOD_KEYS = Object.keys(AO_METHODS) as AoMethod[]

type Scalar = Node<'float'>

export interface AoComparison {
  readonly render: (left: AoMethod, right: AoMethod, aoOnly: boolean) => void
  /** Divider position, 0 to 1. */
  readonly setSplit: (value: number) => void
  /** Milliseconds each method adds to a frame, median over rounds. */
  readonly time: (progress: (done: number, total: number) => void) => Promise<Map<AoMethod, number>>
  readonly dispose: () => void
}

export function createAoComparison(
  renderer: WebGPURenderer,
  scene: Scene,
  camera: PerspectiveCamera,
): AoComparison {
  const scenePass = pass(scene, camera, { samples: 0 })
  scenePass.setMRT(mrt({ output, normal: normalView }))
  const color = scenePass.getTextureNode('output')
  const depth = scenePass.getTextureNode('depth')
  const normal = scenePass.getTextureNode('normal')
  // Same scene with a margin. Only drawn for the method that uses it, in place of scenePass.
  const widePass = new GuardBandPassNode(scene, camera, 0.05, { samples: 0 })
  widePass.setMRT(mrt({ output, normal: normalView }))
  // Same scene with velocity, so the other methods do not pay for it.
  const movingPass = pass(scene, camera, { samples: 0 })
  movingPass.setMRT(mrt({ output, normal: normalView, velocity }))
  // Velocity has two channels. Four would take twice the memory.
  movingPass.getTexture('velocity').format = RGFormat
  const owned: { dispose: () => void }[] = [scenePass, widePass, movingPass]
  const own = <T extends { dispose: () => void }>(node: T) => {
    owned.push(node)
    return node
  }

  const guide = (method: AoMethod, name: 'output' | 'depth') => {
    if (method === 'packedWide') return widePass.getScreenNode(name)
    const moving = method === 'packedHistory' || method === 'packedFastHistory'
    return (moving ? movingPass : scenePass).getTextureNode(name)
  }

  const withHistory = (fast: boolean) =>
    own(
      new VBAOPackedNode(
        movingPass.getTextureNode('depth'),
        movingPass.getTextureNode('normal'),
        camera,
        { radius: AO_RADIUS, velocity: movingPass.getTextureNode('velocity'), fast },
      ),
    ).getTextureNode().r

  const build: Record<AoMethod, () => Scalar> = {
    off: () => float(1),
    horizon: () =>
      own(
        new VBAONode(depth, normal, camera, { radius: AO_RADIUS, advanced: { contrast: 1 } }),
      ).getTextureNode().r,
    packed: () =>
      own(new VBAOPackedNode(depth, normal, camera, { radius: AO_RADIUS })).getTextureNode().r,
    packedFast: () =>
      own(
        new VBAOPackedNode(depth, normal, camera, { radius: AO_RADIUS, fast: true }),
      ).getTextureNode().r,
    packedFastHistory: () => withHistory(true),
    packedFade: () =>
      own(
        new VBAOPackedNode(depth, normal, camera, { radius: AO_RADIUS, fade: 1 }),
      ).getTextureNode().r,
    packedWide: () =>
      own(
        new VBAOPackedNode(
          widePass.getTextureNode('depth'),
          widePass.getTextureNode('normal'),
          widePass.camera,
          { radius: AO_RADIUS, guardBand: widePass.guardBand },
        ),
      ).getTextureNode().r,
    packedInline: () =>
      own(
        new VBAOPackedNode(depth, normal, camera, { radius: AO_RADIUS, inline: true }),
      ) as unknown as Scalar,
    packedHistory: () => withHistory(false),
    cortao: () => {
      const node = own(new CortaoNode(depth, () => camera))
      node.radius.value = AO_RADIUS
      // Its history is off, as for every method but the ones named so.
      node.temporal = false
      return node.getTextureNode().r
    },
    n8ao: () => {
      const node = own(
        new N8AONode({
          scene,
          camera,
          scenePassNode: null,
          beautyNode: color,
          beautyTexture: scenePass.getTexture('output'),
          depthNode: depth,
          depthTexture: scenePass.getTexture('depth'),
          normalNode: normal,
          normalTexture: scenePass.getTexture('normal'),
        } as never),
      )
      Object.assign(node.configuration, {
        aoSamples: 16,
        aoRadius: AO_RADIUS,
        // An exponent on AO. Its default is 5.
        intensity: 1,
        distanceFalloff: 1,
        screenSpaceRadius: false,
        denoiseIterations: 2,
        denoiseRadius: 4,
        gammaCorrection: false,
        // Its half-resolution shader failed WebGPU validation on three 0.184.
        halfRes: false,
        accumulate: false,
        autoRenderBeauty: true,
      })
      node.setDisplayMode('AO')
      return (node.getTextureNode() as unknown as { r: Scalar }).r
    },
    gtao: () => {
      const node = own(gtao(depth, normal, camera))
      node.radius.value = AO_RADIUS
      node.useTemporalFiltering = false
      const clean = denoise(node.getTextureNode() as never, depth, normal, camera)
      return (own(rtt(clean as never) as never) as unknown as { r: Scalar }).r
    },
    ssao: () => {
      const value = createSsaoScalar({
        depthNode: depth as never,
        normalNode: normal as never,
        camera,
        radius: AO_RADIUS,
        bias: 0.02,
        intensity: 1,
        sampleCount: 16,
      })
      return (own(rtt(vec4(value as never, 0, 0, 1) as never) as never) as unknown as { r: Scalar })
        .r
    },
  }
  const built = new Map<AoMethod, Scalar>()
  const accessibility = (method: AoMethod): Scalar => {
    const found =
      built.get(method) ??
      (guide(method, 'depth').r.lessThan(1).select(build[method](), 1) as unknown as Scalar)
    built.set(method, found)
    return found
  }

  // One pipeline per picture asked for, so only the methods on screen run.
  const split = uniform(0.5)
  const pipelines = new Map<string, RenderPipeline>()
  const pipeline = (key: string, node: () => Node) => {
    const found = pipelines.get(key) ?? own(new RenderPipeline(renderer, node()))
    pipelines.set(key, found)
    return found
  }
  const picture = (method: AoMethod, aoOnly: boolean) => {
    const ao = accessibility(method)
    return aoOnly ? vec3(ao) : guide(method, 'output').rgb.mul(ao)
  }

  const render: AoComparison['render'] = (left, right, aoOnly) => {
    pipeline(
      `${left} ${right} ${aoOnly}`,
      () =>
        vec4(
          left === right
            ? picture(left, aoOnly)
            : (screenUV.x
                .lessThan(split)
                .select(picture(left, aoOnly), picture(right, aoOnly)) as never),
          1,
        ) as unknown as Node,
    ).render()
  }

  const { device } = renderer.backend as unknown as { device: GPUDevice }
  const { nodeFrame } = (renderer as unknown as { _nodes: { nodeFrame: { update: () => void } } })
    ._nodes
  const batch = async (method: AoMethod, count: number) => {
    const from = performance.now()
    for (let i = 0; i < count; i += 1) {
      // Passes run once per frame number, and three only advances it between display frames.
      nodeFrame.update()
      render(method, method, false)
    }
    await device.queue.onSubmittedWorkDone()
    return (performance.now() - from) / count
  }

  return {
    render,
    setSplit: (value) => {
      split.value = value
    },
    time: async (progress) => {
      const ROUNDS = 9
      const added = new Map(AO_METHOD_KEYS.map((m) => [m, [] as number[]]))
      for (const method of AO_METHOD_KEYS) await batch(method, 3)
      const count = Math.min(120, Math.max(1, Math.round(60 / (await batch('horizon', 5)))))
      for (let round = 0; round < ROUNDS; round += 1) {
        progress(round, ROUNDS)
        // Turn the order around each round, so drift does not favor one method.
        const order = round % 2 ? [...AO_METHOD_KEYS].reverse() : AO_METHOD_KEYS
        const times = new Map<AoMethod, number>()
        for (const method of order) times.set(method, await batch(method, count))
        for (const [method, ms] of times) added.get(method)?.push(ms - (times.get('off') ?? 0))
      }
      return new Map(
        [...added].map(([m, values]) => [m, values.sort((a, b) => a - b)[ROUNDS >> 1] ?? 0]),
      )
    },
    dispose: () => owned.forEach((node) => node.dispose()),
  }
}

import {
  BoxGeometry,
  DirectionalLight,
  Group,
  HemisphereLight,
  Mesh,
  MeshStandardNodeMaterial,
  PerspectiveCamera,
  RenderPipeline,
  Scene,
  SphereGeometry,
  WebGPURenderer,
} from 'three/webgpu'
import { mrt, normalView, output, pass, screenUV, uniform, vec4 } from 'three/tsl'
import {
  VBAONode,
  VBAOPackedNode,
  estimateVbaoDefaultBytes,
  estimateVbaoPackedBytes,
} from '@horizonao/core'

type PassNode = { updateBefore: (frame: { renderer: WebGPURenderer }) => unknown }
type Timing = { default: number; packed: number; spread: { default: number; packed: number } }

const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
const stage = byId<HTMLElement>('stage')
const status = byId<HTMLElement>('status')
const run = byId<HTMLButtonElement>('run')
const copy = byId<HTMLButtonElement>('copy')
const size = byId<HTMLSelectElement>('size')
const split = byId<HTMLInputElement>('split')

function buildScene(): Scene {
  const scene = new Scene()
  const clay = new MeshStandardNodeMaterial({ color: 0xd9d4cd, roughness: 0.95 })
  const box = (x: number, y: number, z: number, w: number, h: number, d: number, turn = 0) => {
    const mesh = new Mesh(new BoxGeometry(w, h, d), clay)
    mesh.position.set(x, y, z)
    mesh.rotation.y = turn
    return mesh
  }
  const parts = new Group()
  parts.add(box(0, -0.05, 0, 9, 0.1, 9), box(0, 2, -3, 9, 4, 0.1), box(-3.4, 2, 0, 0.1, 4, 9))
  for (let i = 0; i < 5; i += 1) parts.add(box(-1.5, 0.1 + i * 0.2, -0.5 - i * 0.3, 1.6, 0.2, 0.3))
  for (let i = 0; i < 9; i += 1) parts.add(box(0.2 + i * 0.22, 0.5, 0.7, 0.03, 1, 0.03))
  parts.add(box(1.08, 1.01, 0.7, 1.9, 0.04, 0.06))
  parts.add(box(1.7, 0.6, -1.4, 1, 1.2, 1, 0.5), box(-2.6, 0.9, -2.1, 0.8, 1.8, 0.8, 0.2), box(0.3, 0.35, -1.7, 0.9, 0.7, 0.9, -0.3))
  for (const [x, r, z] of [[-0.3, 0.42, 0.5], [2.4, 0.55, 0.1], [-2.2, 0.35, 1.1]] as const) {
    const ball = new Mesh(new SphereGeometry(r, 48, 32), clay)
    ball.position.set(x, r, z)
    parts.add(ball)
  }
  const sun = new DirectionalLight(0xffffff, 1.6)
  sun.position.set(3, 5, 4)
  scene.add(parts, sun, new HemisphereLight(0xffffff, 0xb8b0a8, 2.2))
  return scene
}

const median = (values: number[]) =>
  [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] as number
const mb = (bytes: number) => bytes / 1e6

function drawBars(width: number, height: number, timing?: Timing): void {
  const rows: Array<[string, number, number, string]> = [
    ['Memory', mb(estimateVbaoDefaultBytes(width, height)), mb(estimateVbaoPackedBytes(width, height)), 'MB'],
  ]
  if (timing) rows.unshift(['GPU time per frame', timing.default, timing.packed, 'ms'])
  byId('bars').innerHTML = rows
    .map(([name, a, b, unit]) => {
      const top = Math.max(a, b)
      const line = (label: string, value: number, kind: string) =>
        `<dd class="${kind}"><span>${label}</span><u style="width:${(value / top) * 100}%"></u><span>${value.toFixed(2)} ${unit}</span></dd>`
      return `<dt>${name}</dt>${line('Default', a, '')}${line('Packed', b, 'new')}`
    })
    .join('')
}

async function start(): Promise<void> {
  if (!('gpu' in navigator)) {
    status.textContent = 'This browser has no WebGPU. Try current Chrome, Edge or Safari.'
    return
  }
  const renderer = new WebGPURenderer({ antialias: false })
  await renderer.init()
  const backend = renderer.backend as unknown as { isWebGPUBackend?: boolean; device: GPUDevice }
  if (backend.isWebGPUBackend !== true) {
    status.textContent = 'WebGPU did not start on this device, so there is nothing to time.'
    return
  }
  renderer.setPixelRatio(1)
  stage.prepend(renderer.domElement)

  const scene = buildScene()
  const camera = new PerspectiveCamera(42, 16 / 9, 0.1, 60)
  camera.position.set(3.1, 2.2, 5)
  camera.lookAt(0, 0.6, -0.7)

  const scenePass = pass(scene, camera)
  scenePass.setMRT(mrt({ output, normal: normalView }))
  const depth = scenePass.getTextureNode('depth')
  const normal = scenePass.getTextureNode('normal')
  const base = new VBAONode(depth as never, normal as never, camera, {
    advanced: { contrast: 1 },
  })
  const packed = new VBAOPackedNode(depth as never, normal as never, camera)
  const baseAo = base.getTextureNode()
  const packedAo = packed.getTextureNode()
  const edge = uniform(0.5)
  const ao = screenUV.x.lessThan(edge).select(baseAo.r, packedAo.r)
  const view = new RenderPipeline(renderer, vec4(scenePass.getTextureNode('output').rgb.mul(ao), 1))

  const frame = { renderer }
  // Same passes a real frame runs, without the scene or the final composite.
  const resolve = (base as unknown as { resolveNode: PassNode }).resolveNode
  const runDefault = () => {
    ;(base as unknown as PassNode).updateBefore(frame)
    resolve.updateBefore(frame)
  }
  const runPacked = () => {
    ;(packed as unknown as PassNode).updateBefore(frame)
  }
  const draw = () => {
    const [w, h] = size.value.split('x').map(Number) as [number, number]
    renderer.setSize(w, h, false)
    view.render()
    return [w, h] as const
  }

  const batch = async (work: () => void, count: number) => {
    const from = performance.now()
    for (let i = 0; i < count; i += 1) work()
    await backend.device.queue.onSubmittedWorkDone()
    return (performance.now() - from) / count
  }
  const measure = async (): Promise<Timing> => {
    await batch(runDefault, 5)
    await batch(runPacked, 5)
    const slow = Math.max(await batch(runDefault, 10), await batch(runPacked, 10))
    const count = Math.min(200, Math.max(1, Math.round(180 / slow)))
    const a: number[] = []
    const b: number[] = []
    for (let round = 0; round < 14; round += 1) {
      status.textContent = `Timing, round ${round + 1} of 14`
      if (round % 2 === 0) {
        a.push(await batch(runDefault, count))
        b.push(await batch(runPacked, count))
      } else {
        b.push(await batch(runPacked, count))
        a.push(await batch(runDefault, count))
      }
    }
    const spread = (values: number[]) => Math.max(...values) - Math.min(...values)
    return { default: median(a), packed: median(b), spread: { default: spread(a), packed: spread(b) } }
  }

  let [width, height] = draw()
  drawBars(width, height)
  status.textContent = 'Ready. Close other tabs first for a steadier number.'
  run.disabled = false

  split.addEventListener('input', () => {
    edge.value = Number(split.value) / 100
    byId('bar').style.left = `${split.value}%`
    view.render()
  })
  stage.addEventListener('pointermove', (event) => {
    if (event.pointerType === 'mouse' && event.buttons === 0) return
    const box = stage.getBoundingClientRect()
    split.value = String(Math.max(0, Math.min(100, ((event.clientX - box.left) / box.width) * 100)))
    split.dispatchEvent(new Event('input'))
  })
  size.addEventListener('change', () => {
    ;[width, height] = draw()
    drawBars(width, height)
    copy.hidden = true
    status.textContent = 'Ready.'
  })

  let summary = ''
  run.addEventListener('click', async () => {
    run.disabled = size.disabled = true
    try {
      draw()
      const timing = await measure()
      draw()
      drawBars(width, height, timing)
      const change = (timing.packed / timing.default - 1) * 100
      status.textContent = `Packed is ${Math.abs(change).toFixed(0)}% ${change < 0 ? 'faster' : 'slower'} here.`
      const info = (await navigator.gpu.requestAdapter())?.info
      summary = [
        `Packed AO timing, ${width}x${height}`,
        `GPU: ${[info?.vendor, info?.architecture, info?.description].filter(Boolean).join(' ') || 'not reported'}`,
        `Default ${timing.default.toFixed(3)} ms (spread ${timing.spread.default.toFixed(3)})`,
        `Packed ${timing.packed.toFixed(3)} ms (spread ${timing.spread.packed.toFixed(3)})`,
      ].join('\n')
      copy.hidden = false
      copy.textContent = 'Copy result'
    } catch (error) {
      status.textContent = `The test stopped: ${error instanceof Error ? error.message : String(error)}`
    }
    run.disabled = size.disabled = false
  })
  copy.addEventListener('click', () => {
    navigator.clipboard.writeText(summary).then(
      () => { copy.textContent = 'Copied' },
      () => { status.textContent = summary },
    )
  })
}

start().catch((error: unknown) => {
  status.textContent = `WebGPU did not start: ${error instanceof Error ? error.message : String(error)}`
})

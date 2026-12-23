// Feeds stored depth and normals to the real nodes and reads the AO back.
import { texture, vec4 } from 'three/tsl'
import {
  DataTexture,
  FloatType,
  NearestFilter,
  PerspectiveCamera,
  RGBAFormat,
  RedFormat,
  RenderPipeline,
  RenderTarget,
  WebGPUCoordinateSystem,
  WebGPURenderer,
} from 'three/webgpu'

import { VBAONode } from '../../packages/horizon-ao/src/VBAONode'
import { VBAOPackedNode } from '../../packages/horizon-ao/src/VBAOPackedNode'
import { projectedAreaKernel } from '../../packages/horizon-ao/src/vbaoProjectedArea'

const NEAR = 0.1
const FAR = 100
const kernels = { snap: { snap: projectedAreaKernel.snap }, area: projectedAreaKernel }

function createNode(mode, depth, normal, camera, options) {
  if (mode === 'packed') return new VBAOPackedNode(depth, normal, camera, options)
  const kernel = kernels[mode]
  return new VBAONode(depth, normal, camera, kernel ? { ...options, benchmark: { kernel } } : options)
}

function nearestTexture(data, width, height, format) {
  const result = new DataTexture(data, width, height, format, FloatType)
  result.minFilter = result.magFilter = NearestFilter
  return result
}

const toBase64 = (data) =>
  new Promise((done) => {
    const reader = new FileReader()
    reader.onload = () => done(reader.result.split(',')[1])
    reader.readAsDataURL(new Blob([data]))
  })

window.run = async (url, mode, options) => {
  const file = await (await fetch(url)).arrayBuffer()
  const [width, height, frames] = new Int32Array(file, 0, 3)
  const focal = new Float32Array(file, 16, 1)[0]
  const count = width * height

  const renderer = new WebGPURenderer({ antialias: false })
  renderer.setPixelRatio(1)
  renderer.setSize(width, height)
  await renderer.init()
  const errs = []
  renderer.backend.device.onuncapturederror = (event) => errs.push(event.error.message)

  const camera = new PerspectiveCamera((2 * Math.atan(height / 2 / focal) * 180) / Math.PI, width / height, NEAR, FAR)
  camera.coordinateSystem = WebGPUCoordinateSystem
  camera.updateProjectionMatrix()

  const depth = new Float32Array(count)
  const normal = new Float32Array(count * 4)
  const depthMap = nearestTexture(depth, width, height, RedFormat)
  const normalMap = nearestTexture(normal, width, height, RGBAFormat)
  const ao = createNode(mode, texture(depthMap), texture(normalMap), camera, options).getTextureNode()
  const pipeline = new RenderPipeline(renderer, vec4(ao.r, ao.r, ao.r, 1))
  pipeline.outputColorTransform = false
  const target = new RenderTarget(width, height, { type: FloatType, format: RGBAFormat, depthBuffer: false })

  const result = new Float32Array(count * frames)
  let offset = 20
  for (let frame = 0; frame < frames; frame += 1) {
    offset += 48
    const distance = new Float32Array(file, offset, count)
    offset += count * 4
    const surface = new Float32Array(file, offset, count * 7)
    offset += count * 28
    for (let i = 0; i < count; i += 1) {
      const d = distance[i]
      depth[i] = d > 1e8 ? 1 : (FAR * (d - NEAR)) / (d * (FAR - NEAR))
      normal.set([surface[i * 7], surface[i * 7 + 1], surface[i * 7 + 2], 1], i * 4)
    }
    depthMap.needsUpdate = normalMap.needsUpdate = true
    for (let repeat = 0; repeat < 2; repeat += 1) {
      renderer.setRenderTarget(target)
      pipeline.render()
    }
    const pixels = await renderer.readRenderTargetPixelsAsync(target, 0, 0, width, height)
    const stride = pixels.length / height
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) result[frame * count + y * width + x] = pixels[y * stride + x * 4]
    }
  }
  renderer.dispose()
  return { errs: errs.slice(0, 3), b64: await toBase64(result) }
}

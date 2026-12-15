import { expect, test } from '@playwright/test'
import {
  cosinePlanes,
  cosinePlaneWgsl,
} from '../../../packages/horizon-ao/reference/vbaoCosinePlanes'
import { countOneBits } from '../../../packages/horizon-ao/reference/vbaoRuntimeFaithfulReference'

// The pinned DOM types expose WebGPU methods but omit these global flags.
declare const GPUBufferUsage: Record<'STORAGE' | 'COPY_SRC' | 'COPY_DST' | 'MAP_READ', number>
declare const GPUMapMode: { READ: number }

test('cosine plane WGSL matches integer reference exactly', async ({ page }) => {
  test.skip(process.env.E2E_WEBGPU_PARITY !== '1', 'Set E2E_WEBGPU_PARITY=1 for shader readback')
  await page.route('**/plane-test', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<html></html>' }),
  )
  await page.goto('/plane-test')
  const counts = [5, 6, 7] as const
  const code = `${counts.map(cosinePlaneWgsl).join('\n')}
    @group(0) @binding(0) var<storage, read_write> result: array<f32>;
    @compute @workgroup_size(64)
    fn main(@builtin(global_invocation_id) id: vec3u) {
      let mask = id.x * 0x9e3779b1u;
      ${counts.map((n, i) => `result[id.x * 3u + ${i}u] = resolvePlanes${n}(mask);`).join('\n')}
    }`
  const samples = 65536
  const values = await page.evaluate(
    async ({ code, samples }) => {
      const adapter = await navigator.gpu.requestAdapter()
      if (!adapter) throw new Error('WebGPU adapter unavailable')
      const device = await adapter.requestDevice()
      try {
        const pipeline = await device.createComputePipelineAsync({
          layout: 'auto',
          compute: { module: device.createShaderModule({ code }), entryPoint: 'main' },
        })
        const size = samples * 3 * 4
        const output = device.createBuffer({
          size,
          usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC,
        })
        const read = device.createBuffer({
          size,
          usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
        })
        const encoder = device.createCommandEncoder()
        const pass = encoder.beginComputePass()
        pass.setPipeline(pipeline)
        pass.setBindGroup(
          0,
          device.createBindGroup({
            layout: pipeline.getBindGroupLayout(0),
            entries: [{ binding: 0, resource: { buffer: output } }],
          }),
        )
        pass.dispatchWorkgroups(samples / 64)
        pass.end()
        encoder.copyBufferToBuffer(output, 0, read, 0, size)
        device.queue.submit([encoder.finish()])
        await read.mapAsync(GPUMapMode.READ)
        return Array.from(new Float32Array(read.getMappedRange()))
      } finally {
        device.destroy()
      }
    },
    { code, samples },
  )
  expect(values).toHaveLength(samples * counts.length)
  let index = 0
  for (let i = 0; i < samples; i++) {
    const mask = Math.imul(i, 0x9e3779b1)
    for (const n of counts) {
      let total = 0
      for (const [weight, bits] of cosinePlanes[n]) total += weight * countOneBits(mask & bits)
      if (values[index++] !== 1 - total / 4096)
        throw new Error(`Mismatch at mask ${mask}, ${n} planes`)
    }
  }
})

import { traceOffsets } from '../../../packages/horizon-ao/reference/vbaoDepthTrace'
import { expect, test, type Page } from '@playwright/test'
import { cosinePlaneWgsl } from '../../../packages/horizon-ao/reference/vbaoCosinePlanes'
import {
  COSINE_WEIGHTS,
  COSINE_WEIGHT_TOTAL,
  applyResolve,
} from '../../../packages/horizon-ao/reference/vbaoKernelAblation'

declare const GPUBufferUsage: Record<
  'STORAGE' | 'COPY_SRC' | 'COPY_DST' | 'MAP_READ' | 'QUERY_RESOLVE',
  number
>
declare const GPUTextureUsage: { TEXTURE_BINDING: number; COPY_DST: number }
declare const GPUMapMode: { READ: number }

// Keep the same order of summation and normalize only once in both controls.
const controls = [
  `fn resolve(mask:u32)->f32 {
    var sum=0.0f;
    for(var k=0u;k<32u;k++){
      let s=(f32(k)+0.5)/16.0-1.0;
      sum+=select(0.0,sqrt(max(1.0-s*s,0.0)),(mask & (1u<<k))!=0u);
    }
    return 1.0-sum/${COSINE_WEIGHT_TOTAL};
  }`,
  `fn resolve(mask:u32)->f32 {
    var sum=0.0f;
    ${COSINE_WEIGHTS.map((w, k) => `sum+=select(0.0,${w},(mask & ${2 ** k}u)!=0u);`).join('\n')}
    return 1.0-sum/${COSINE_WEIGHT_TOTAL};
  }`,
  cosinePlaneWgsl(6).replace('resolvePlanes6', 'resolve'),
]

function median(ms: number[]) {
  const sorted = [...ms].sort((a, b) => a - b)
  return (sorted[Math.floor((ms.length - 1) / 2)]! + sorted[Math.floor(ms.length / 2)]!) / 2
}

// At 24px the first step lies strictly within 24/64 pixels of the center.
// Statically remove its depth fetch while keeping its contribution.
function depthKernel(policy: 'direct' | 'previous' | 'shared' | 'prefix') {
  return `
    @group(0) @binding(1) var depth:texture_2d<f32>;
    @group(0) @binding(2) var<storage,read> offsets:array<i32>;
    var<workgroup> tile:array<f32,64>;
    @compute @workgroup_size(8,8)
    fn main(@builtin(global_invocation_id) id:vec3u,@builtin(local_invocation_index) lane:u32){
      let p=vec2i(id.xy);
      let center=textureLoad(depth,p,0).x;
      ${policy === 'shared' ? 'tile[lane]=center;workgroupBarrier();' : ''}
      let base=((id.y%64u)*64u+id.x%64u)*64u;
      var sum=center;
      for(var side=0u;side<8u;side++){
        var last=p;
        var cached=center;
        ${policy === 'prefix' ? 'sum+=center;' : ''}
        for(var j=${policy === 'prefix' ? 1 : 0}u;j<8u;j++){
          let v=offsets[base+side*8u+j];
          let q=p+vec2i((v<<16u)>>16u,v>>16u);
          if(any(q<vec2i(0))||any(q>=vec2i(2560,1440))){continue;}
          ${
            policy === 'direct' || policy === 'prefix'
              ? 'cached=textureLoad(depth,q,0).x;'
              : policy === 'previous'
                ? 'if(any(q!=last)){cached=textureLoad(depth,q,0).x;last=q;}'
                : 'if(all((q/8)==(p/8))){cached=tile[(q.y%8)*8+q.x%8];}else{cached=textureLoad(depth,q,0).x;}'
          }
          sum+=cached*f32(j+1u);
        }
      }
      dst[id.y*2560u+id.x]=sum;
    }`
}

test.skip(process.env.AO_BENCH !== '1', 'Opt-in research benchmark')
async function run(page: Page, controls: string[], offsets: string | null = null) {
  test.setTimeout(480000)
  await page.route('**/resolve-test', (r) =>
    r.fulfill({ body: '<html></html>', contentType: 'text/html' }),
  )
  await page.goto('/resolve-test')
  return page.evaluate(
    async ({ functions, offsets }) => {
      const adapter = await navigator.gpu.requestAdapter()
      if (!adapter) throw new Error('No WebGPU adapter')
      const timestamps = adapter.features.has('timestamp-query')
      const device = await adapter.requestDevice({
        requiredFeatures: timestamps ? ['timestamp-query'] : [],
      })
      try {
        const size = 2560 * 1440 * 4
        const output = device.createBuffer({
          size,
          usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC,
        })
        const read = device.createBuffer({
          size: 65536 * 4,
          usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
        })
        const querySet = timestamps
          ? device.createQuerySet({ type: 'timestamp', count: 2 })
          : undefined
        const query = querySet
          ? device.createBuffer({
              size: 16,
              usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC,
            })
          : undefined
        const time = device.createBuffer({
          size: 16,
          usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
        })
        const entries: GPUBindGroupEntry[] = [{ binding: 0, resource: { buffer: output } }]
        if (offsets) {
          const tex = device.createTexture({
            size: [2560, 1440],
            format: 'r32float',
            usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
          })
          const data = Float32Array.from(
            { length: size / 4 },
            (_, i) => (Math.imul(i, 2654435761) >>> 0) / 4294967296,
          )
          device.queue.writeTexture({ texture: tex }, data, { bytesPerRow: 2560 * 4 }, [2560, 1440])
          const trace = device.createBuffer({
            size: 64 * 64 * 64 * 4,
            usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
          })
          device.queue.writeBuffer(
            trace,
            0,
            Uint8Array.from(atob(offsets), (c) => c.charCodeAt(0)),
          )
          entries.push(
            { binding: 1, resource: tex.createView() },
            { binding: 2, resource: { buffer: trace } },
          )
        }
        const jobs = await Promise.all(
          functions.map(async (fn) => {
            const code = offsets
              ? `@group(0) @binding(0) var<storage,read_write> dst:array<f32>;
          ${fn}`
              : `${fn}
          @group(0) @binding(0) var<storage,read_write> dst:array<f32>;
          @compute @workgroup_size(64)
          fn main(@builtin(global_invocation_id) id:vec3u){
            let m=id.x*0x9e3779b1u;
            var sum=0.0f;
            for(var i=0u;i<4u;i++){sum+=resolve(m+i*0x85ebca6bu);}
            dst[id.x]=sum*0.25;
          }`
            const pipeline = await device.createComputePipelineAsync({
              layout: 'auto',
              compute: { module: device.createShaderModule({ code }), entryPoint: 'main' },
            })
            const binding = device.createBindGroup({
              layout: pipeline.getBindGroupLayout(0),
              entries,
            })
            return { pipeline, binding, ms: [] as number[], values: [] as number[] }
          }),
        )
        for (let r = -2; r < (offsets ? 4 : 9); r++)
          for (let j = 0; j < jobs.length; j++) {
            const job = jobs[(j + r + jobs.length) % jobs.length]!
            const encoder = device.createCommandEncoder()
            const pass = encoder.beginComputePass(
              querySet
                ? {
                    timestampWrites: {
                      querySet,
                      beginningOfPassWriteIndex: 0,
                      endOfPassWriteIndex: 1,
                    },
                  }
                : {},
            )
            pass.setPipeline(job.pipeline)
            pass.setBindGroup(0, job.binding)
            if (offsets) pass.dispatchWorkgroups(320, 180)
            else pass.dispatchWorkgroups(size / 256)
            pass.end()
            if (querySet && query) {
              encoder.resolveQuerySet(querySet, 0, 2, query, 0)
              encoder.copyBufferToBuffer(query, 0, time, 0, 16)
            }
            if (r === -1) encoder.copyBufferToBuffer(output, 0, read, 0, read.size)
            const cmd = encoder.finish()
            const start = performance.now()
            device.queue.submit([cmd])
            await device.queue.onSubmittedWorkDone()
            let elapsed = performance.now() - start
            if (querySet) {
              await time.mapAsync(GPUMapMode.READ)
              const t = new BigUint64Array(time.getMappedRange())
              elapsed = Number(t[1]! - t[0]!) / 1e6
              time.unmap()
            }
            if (r >= 0) job.ms.push(elapsed)
            if (r === -1) {
              await read.mapAsync(GPUMapMode.READ)
              job.values = Array.from(new Float32Array(read.getMappedRange()))
              read.unmap()
            }
          }
        return {
          timestamps,
          adapter: adapter.info.description,
          fallback: adapter.info.isFallbackAdapter,
          runs: jobs.map(({ ms, values }) => ({ ms, values })),
        }
      } finally {
        device.destroy()
      }
    },
    { functions: controls, offsets },
  )
}

test('1440p isolated cosine reduction on identical synthetic masks', async ({ page }) => {
  const { runs, ...meta } = await run(page, controls)
  console.log(meta)
  const truth = Array.from({ length: 65536 }, (_, x) => {
    let sum = 0
    for (let i = 0; i < 4; i++)
      sum += applyResolve(Math.imul(x, 0x9e3779b1) + Math.imul(i, 0x85ebca6b), 'cosineWeighted')
    return sum / 4
  })
  for (const [index, { ms, values }] of runs.entries()) {
    const errors = truth.map((v, i) => Math.abs(values[i]! - v))
    const max = Math.max(...errors)
    const rms = Math.sqrt(errors.reduce((s, e) => s + e * e, 0) / errors.length)
    console.log(JSON.stringify({ index, ms, median: median(ms), max, rms }))
    expect(max).toBeLessThan(index === 2 ? 0.001245 : 1e-6)
    expect(ms.every((v) => v > 0)).toBe(true)
  }
})

test('1440p nearest depth replay on phase-zero quality offsets', async ({ page }) => {
  const offsets = traceOffsets(24)
  expect(offsets.every((v, i) => i % 8 !== 0 || v === 0)).toBe(true)
  const { runs, ...meta } = await run(
    page,
    [depthKernel('direct'), depthKernel('previous'), depthKernel('shared'), depthKernel('prefix')],
    Buffer.from(offsets.buffer).toString('base64'),
  )
  console.log(meta)
  expect(runs[0]!.values.some((v) => v > 0)).toBe(true)
  for (const [index, { ms, values }] of runs.entries()) {
    console.log(JSON.stringify({ index, ms, median: median(ms) }))
    expect(ms.every((v) => v > 0)).toBe(true)
    expect(values.every((v, i) => v === runs[0]!.values[i])).toBe(true)
  }
})

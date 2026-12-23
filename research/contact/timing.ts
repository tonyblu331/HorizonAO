// Dedicated benchmark page only. Stamp every render pass of one frame: AO, any
// resolve or filter passes, and output. Reject ambiguous adapters, compute work
// and a changing pass graph instead of silently timing part of a frame.
const MAX_PASSES = 16
export async function measure(device, draw) {
  const info = device.adapterInfo
  const name = [info?.vendor, info?.architecture, info?.device, info?.description].join(' ').trim()
  if (
    !name ||
    info.isFallbackAdapter !== false ||
    /swiftshader|software|llvmpipe|lavapipe|warp|basic render/i.test(name)
  )
    throw Error('Physical adapter required: ' + name)
  if (!device.features.has('timestamp-query')) throw Error('timestamp-query required')
  for (let i = 0; i < 20; i++) draw()
  await device.queue.onSubmittedWorkDone()
  const querySet = device.createQuerySet({ type: 'timestamp', count: 2 * MAX_PASSES })
  const resolve = device.createBuffer({
    size: 16 * MAX_PASSES,
    usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC,
  })
  const read = device.createBuffer({
    size: 16 * MAX_PASSES,
    usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
  })
  const proto = GPUCommandEncoder.prototype
  const begin = proto.beginRenderPass
  const computePass = proto.beginComputePass
  const ms = []
  let passes = 0
  try {
    proto.beginComputePass = () => {
      throw Error('Untimed compute pass')
    }
    for (let i = 0; i < 100; i++) {
      let count = 0
      proto.beginRenderPass = function (desc) {
        if (desc.timestampWrites || count >= MAX_PASSES) throw Error('Unexpected pass graph')
        const index = 2 * count++
        return begin.call(this, {
          ...desc,
          timestampWrites: {
            querySet,
            beginningOfPassWriteIndex: index,
            endOfPassWriteIndex: index + 1,
          },
        })
      }
      try {
        draw()
      } finally {
        proto.beginRenderPass = begin
      }
      if (count < 2 || (passes && count !== passes)) throw Error('Unstable pass graph: ' + count)
      passes = count
      const encoder = device.createCommandEncoder()
      encoder.resolveQuerySet(querySet, 0, 2 * count, resolve, 0)
      encoder.copyBufferToBuffer(resolve, 0, read, 0, 16 * count)
      device.queue.submit([encoder.finish()])
      await read.mapAsync(GPUMapMode.READ)
      const stamps = Array.from(new BigUint64Array(read.getMappedRange(), 0, 2 * count))
      read.unmap()
      // Passes can open in one order and execute in another: three opens the
      // output pass before the AO passes it depends on. Take the outer span.
      if (stamps.some((v, i) => i % 2 && v < stamps[i - 1]))
        throw Error('Invalid timestamp span')
      let first = stamps[0],
        last = stamps[1]
      for (const v of stamps) {
        if (v < first) first = v
        if (v > last) last = v
      }
      if (last <= first) throw Error('Invalid timestamp span')
      ms.push(Number(last - first) / 1e6)
    }
  } finally {
    proto.beginComputePass = computePass
    querySet.destroy()
    resolve.destroy()
    read.destroy()
  }
  const sorted = [...ms].sort((a, b) => a - b)
  return {
    name,
    ua: navigator.userAgent,
    width: 2560,
    height: 1440,
    passes,
    median: (sorted[49] + sorted[50]) / 2,
    p95: sorted[94],
    ms,
  }
}

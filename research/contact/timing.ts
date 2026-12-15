// Dedicated benchmark page only. Stamp the actual AO and filter/output render passes.
// Reject ambiguous adapters and pass graphs instead of silently timing a fallback.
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
  const querySet = device.createQuerySet({ type: 'timestamp', count: 4 })
  const resolve = device.createBuffer({
    size: 32,
    usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC,
  })
  const read = device.createBuffer({
    size: 32,
    usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
  })
  const proto = GPUCommandEncoder.prototype
  const begin = proto.beginRenderPass
  const ms = []
  try {
    for (let i = 0; i < 100; i++) {
      let count = 0
      proto.beginRenderPass = function (desc) {
        if (desc.timestampWrites || count >= 2) throw Error('Unexpected pass graph')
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
      if (count !== 2) throw Error('Expected AO + output')
      const encoder = device.createCommandEncoder()
      encoder.resolveQuerySet(querySet, 0, 4, resolve, 0)
      encoder.copyBufferToBuffer(resolve, 0, read, 0, 32)
      device.queue.submit([encoder.finish()])
      await read.mapAsync(GPUMapMode.READ)
      const stamps = Array.from(new BigUint64Array(read.getMappedRange()))
      read.unmap()
      if (stamps[3] <= stamps[0] || stamps.some((v, i) => i && v < stamps[i - 1]))
        throw Error('Invalid timestamp span')
      ms.push(Number(stamps[3] - stamps[0]) / 1e6)
    }
  } finally {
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
    median: (sorted[49] + sorted[50]) / 2,
    p95: sorted[94],
    ms,
  }
}

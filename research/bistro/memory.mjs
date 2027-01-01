// GPU memory each AO method adds on /compare, counted from the textures and buffers it creates.
// Start the demo's dev server, then: node memory.mjs [1920x1080,1280x720] [methods]
// CHROME points at a Chrome binary. URL defaults to http://127.0.0.1:5173.
import { writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'

const { chromium } = createRequire(new URL('../../apps/demo/package.json', import.meta.url))(
  '@playwright/test',
)
const sizes = (process.argv[2] ?? '1920x1080,1280x720').split(',')
const methods = (
  process.argv[3] ??
  'off,horizon,packed,packedInline,packedWide,packedHistory,cortao,cortaoHistory,n8ao,gtao,ssao'
).split(',')
const base = process.env.URL ?? 'http://127.0.0.1:5173'

/** Wraps the device before the page's own code runs. */
function watch() {
  const FORMAT_BYTES = [
    [/^(r8|stencil8)/, 1],
    [/^(r16|rg8|depth16)/, 2],
    [/^rgba32/, 16],
    [/^(rgba16|rg32)/, 8],
    [/^depth32float-stencil8/, 8],
    [/^(rgba8|bgra8|rgb10|rg11|rgb9|rg16|r32|depth24|depth32)/, 4],
    [/^(bc1|bc4|etc2-rgb8|eac-r11)/, 0.5],
    [/^(bc|astc-4x4|etc2|eac)/, 1],
  ]
  const held = new Map()
  const totals = { made: 0, bindGroups: 0 }
  const textureBytes = (d) => {
    const found = FORMAT_BYTES.find(([name]) => name.test(d.format))
    if (!found) throw new Error(`unknown format ${d.format}`)
    const [w, h = 1, layers = 1] = Array.isArray(d.size)
      ? d.size
      : [d.size.width, d.size.height, d.size.depthOrArrayLayers]
    let bytes = 0
    for (let m = 0; m < (d.mipLevelCount ?? 1); m += 1)
      bytes += Math.max(1, w >> m) * Math.max(1, h >> m) * layers * found[1]
    return { bytes: bytes * (d.sampleCount ?? 1), size: `${w}x${h}` }
  }
  const keep = (object, entry) => {
    totals.made += 1
    held.set(totals.made, entry)
    const id = totals.made
    const destroy = object.destroy.bind(object)
    object.destroy = () => {
      held.delete(id)
      destroy()
    }
    return object
  }
  const request = GPUAdapter.prototype.requestDevice
  GPUAdapter.prototype.requestDevice = async function (...args) {
    const device = await request.apply(this, args)
    const { createTexture, createBuffer, createBindGroup } = device
    device.createTexture = (d) =>
      keep(createTexture.call(device, d), {
        kind: 'texture',
        label: d.label,
        format: d.format,
        ...textureBytes(d),
      })
    device.createBuffer = (d) =>
      keep(createBuffer.call(device, d), { kind: 'buffer', label: d.label, bytes: d.size })
    device.createBindGroup = (d) => {
      totals.bindGroups += 1
      return createBindGroup.call(device, d)
    }
    return device
  }
  window.gpuMemory = () => ({ ...totals, held: [...held.values()] })
}

const browser = await chromium.launch({
  executablePath: process.env.CHROME,
  args: [
    '--no-sandbox',
    '--enable-unsafe-webgpu',
    '--enable-unsafe-swiftshader',
    '--use-angle=swiftshader',
    '--enable-features=Vulkan',
    '--use-vulkan=swiftshader',
  ],
})
const sum = (list, kind) => list.filter((x) => x.kind === kind).reduce((a, x) => a + x.bytes, 0)

async function measure(method, size) {
  const [width, height] = size.split('x').map(Number)
  const page = await browser.newPage({ viewport: { width, height } })
  page.on('pageerror', (e) => console.error(method, String(e).slice(0, 300)))
  await page.addInitScript(watch)
  const history = method === 'cortaoHistory'
  if (history)
    await page.route('**/compare/aoMethods.ts*', async (route) => {
      const reply = await route.fetch()
      const text = await reply.text()
      if (!text.includes('node.temporal = false')) throw new Error('CORTAO switch not found')
      await route.fulfill({
        response: reply,
        body: text.replace('node.temporal = false', 'node.temporal = true'),
      })
    })
  const name = history ? 'cortao' : method
  await page.goto(`${base}/compare?scene=city&left=${name}&right=${name}`)
  await page.waitForSelector('[data-ready=true]', { timeout: 120_000 })
  await page.waitForTimeout(4000)
  const first = (await page.evaluate('gpuMemory()')).held
  // A resize must hand everything back.
  await page.setViewportSize({ width: width - 320, height: height - 180 })
  await page.waitForTimeout(3000)
  await page.setViewportSize({ width, height })
  await page.waitForTimeout(4000)
  const second = (await page.evaluate('gpuMemory()')).held
  await page.close()
  return { first, second }
}

const MB = (bytes) => Math.round(bytes / 1e4) / 100
const key = (x) => `${x.format} ${x.size}`
const results = {}
for (const size of sizes) {
  results[size] = {}
  const jobs = [...methods]
  const raw = {}
  await Promise.all(
    [0, 1].map(async () => {
      for (let m = jobs.shift(); m; m = jobs.shift()) raw[m] = await measure(m, size)
    }),
  )
  for (const method of methods) {
    const { first, second } = raw[method]
    // What this method holds that the plain scene does not, texture by texture.
    const left = raw.off.first.filter((x) => x.kind === 'texture').map(key)
    const added = {}
    for (const x of first.filter((y) => y.kind === 'texture')) {
      const at = left.indexOf(key(x))
      if (at >= 0) left.splice(at, 1)
      else added[key(x)] = (added[key(x)] ?? 0) + 1
    }
    const row = {
      texturesMB: MB(sum(first, 'texture') - sum(raw.off.first, 'texture')),
      buffersKB: Math.round((sum(first, 'buffer') - sum(raw.off.first, 'buffer')) / 1e3),
      afterResizeMB: MB(sum(second, 'texture') - sum(first, 'texture')),
      added,
      notNeeded: left,
    }
    results[size][method] = row
    console.log(size, method.padEnd(14), JSON.stringify(row))
  }
  console.log(size, 'scene alone', MB(sum(raw.off.first, 'texture')), 'MB textures')
}
await browser.close()
if (process.env.OUT) writeFileSync(process.env.OUT, `${JSON.stringify(results, null, 1)}\n`)

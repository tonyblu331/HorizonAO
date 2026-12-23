// Scores the real shaders against ray-traced AO.
//   node research/packed-ao/run.mjs [default|snap|area|packed] [seed ...]
// Needs g++, bun and a Chromium with WebGPU. Set CHROME to its path if Playwright has none.
import { execFileSync } from 'node:child_process'
import { createReadStream, existsSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const demo = join(here, '../../apps/demo')
const { chromium } = createRequire(join(demo, 'package.json'))('@playwright/test')
const work = join(here, '.work')
mkdirSync(work, { recursive: true })
const [mode = 'packed', ...given] = process.argv.slice(2)
const seeds = given.length ? given : ['1375639', '2374688', '8326379', '1925719', '2605195', '5260092', '1191892', '8375237']

const flags = ['-O3', '-march=native', '-w', `-I${here}`]
execFileSync('g++', [...flags, '-fopenmp', join(here, 'scene.cpp'), '-o', join(work, 'scene')])
execFileSync('g++', [...flags, join(here, 'score.cpp'), '-o', join(work, 'score')])
const modules = join(here, 'node_modules')
if (!existsSync(modules)) symlinkSync(join(here, '../../packages/horizon-ao/node_modules'), modules, 'junction')
execFileSync('bun', ['build', join(here, 'readback.mjs'), '--outfile', join(work, 'bundle.js'), '--target', 'browser'])
for (const seed of seeds) {
  const file = join(work, `${seed}.bin`)
  if (!existsSync(file)) execFileSync(join(work, 'scene'), [seed, file])
}

const server = http.createServer((request, response) => {
  if (request.url === '/') {
    response.setHeader('content-type', 'text/html')
    return response.end('<script type=module src=/bundle.js></script>')
  }
  response.setHeader('content-type', request.url.endsWith('js') ? 'text/javascript' : 'application/octet-stream')
  createReadStream(join(work, request.url)).on('error', () => response.end()).pipe(response)
}).listen(0)
const software = ['--use-webgpu-adapter=swiftshader', '--enable-features=Vulkan', '--use-vulkan=swiftshader']
const browser = await chromium.launch({
  executablePath: process.env.CHROME,
  args: ['--no-sandbox', '--enable-unsafe-webgpu', ...(process.env.REAL_GPU ? [] : software)],
})
const page = await browser.newPage()
page.on('console', (message) => message.type() === 'error' && console.error(message.text()))
await page.goto(`http://localhost:${server.address().port}/`)
await page.waitForFunction(() => window.run)
for (const seed of seeds) {
  const result = await page.evaluate(
    ([url, kind]) => window.run(url, kind, { radius: 1, advanced: { contrast: 1 } }),
    [`/${seed}.bin`, mode],
  )
  if (result.errs.length) throw new Error(result.errs.join('\n'))
  writeFileSync(join(work, `${mode}.${seed}`), Buffer.from(result.b64, 'base64'))
}
await browser.close()
server.close()
const row = execFileSync(join(work, 'score'), [join(work, mode), ...seeds.map((seed) => join(work, `${seed}.bin`))])
const { rmse, thin, edge, motion } = JSON.parse(row)
console.log(mode, { rmse, thin, edge, motion })

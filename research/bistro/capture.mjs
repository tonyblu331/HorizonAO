// Needs the demo on http://127.0.0.1:5199. Saves each method's AO for each Bistro view.
import { createRequire } from 'node:module'
const { chromium } = createRequire(new URL('../../apps/demo/package.json', import.meta.url))('@playwright/test')
const dir = 'out', views = ['Street', 'Terrace', 'Dining room']; const M = ['cortao', 'horizon', 'packed', 'packedWide', 'gtao', 'n8ao', 'ssao']
const b = await chromium.launch({ executablePath: process.env.CHROMIUM ?? '/opt/pw-browsers/chromium', args: ['--no-sandbox','--enable-unsafe-webgpu','--enable-unsafe-swiftshader','--use-angle=swiftshader','--enable-features=Vulkan','--use-vulkan=swiftshader'] })
const t0 = Date.now()
await Promise.all(views.map(async (v) => { const p = await b.newPage({ viewport: { width: 640, height: 360 } })
  p.on('pageerror', e => console.log('PAGEERR', String(e).slice(0, 300)))
  await p.addInitScript(() => { const r = window.requestAnimationFrame.bind(window); window.budget = 1e9; window.requestAnimationFrame = (f) => r((t) => { if (window.budget-- > 0) f(t); else { window.budget = 0; window.parked = f } }); window.go = (n) => { window.budget = n; const f = window.parked; window.parked = null; if (f) window.requestAnimationFrame(f) } })
  await p.goto(`http://127.0.0.1:5199/compare?ao=1&left=cortao&right=cortao`); await p.waitForSelector('[data-ready=true]', { timeout: 60000 })
  await p.addStyleTag({ content: '.ao-panel,.topbar,.divider{opacity:0!important}' })
  await p.evaluate((v) => [...document.querySelectorAll('.ao-panel button')].find((e) => e.textContent === v).click(), v)
  for (const m of M) { await p.evaluate((m) => { for (const s of [...document.querySelectorAll('.ao-panel select')].slice(1)) { Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, m); s.dispatchEvent(new Event('change', { bubbles: true })) } }, m)
    await p.waitForTimeout(300); await p.evaluate(() => window.go(3)); await p.waitForFunction(() => window.parked, null, { timeout: 60000, polling: 100 }); await p.waitForTimeout(200)
    await p.screenshot({ path: `${dir}/${v[0]}-${m}.png` }); console.log(v, m, ((Date.now() - t0) / 1000).toFixed(0)) } }))
await b.close()

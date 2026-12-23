// Run from research/contact. Reuse pinned comparison graph with lab-only transforms.
import fs from 'node:fs'
import path from 'node:path'
const source = fs.readFileSync('bundle.mjs','utf8')
const patch = (s,a,b) => {
  if(s.split(a).length!==2) throw Error('Unexpected anchor '+a)
  return s.replace(a,b)
}
const plugin = `
  b.onResolve({filter:/^n8ao-webgpu$/},()=>({path:path.resolve('node_modules/n8ao-webgpu/dist/index.js')}))
  b.onLoad({filter:/capture\\.ts$/},a=>{
    let s=fs.readFileSync(a.path,'utf8')
    s=replace(s,'const shapes = {','const shapes = { corePacked:[2,8], coreDense:[2,8], corePackedLite:[2,4],')
    s=replace(s,'timing || census ?', '!globalThis.small ?')
    s=replace(s,'  pipe.render()\\n  renderer.setRenderTarget(null)', '  return globalThis.measureGraph(renderer.backend.device,()=>{renderer._nodes.nodeFrame.update();pipe.render()},()=>renderer.readRenderTargetPixelsAsync(rt,0,0,w,h))\\n  renderer.setRenderTarget(null)')
    return {loader:'ts',contents:s}
  })
`
let program=patch(source,'setup(b) {','setup(b) {'+plugin)
if(fs.existsSync('bounds/patch.mjs')){
  program=patch(program,"code = replace(\n            code,\n            'return vec4(vbaoAo", "code = integrate(code)\n          code = replace(\n            code,\n            'return vec4(vbaoAo")
  program="import { integrate } from '../bounds/patch.mjs'\n"+program
}
fs.mkdirSync('out',{recursive:true})
fs.writeFileSync('out/build.mjs',program)
await import('../out/build.mjs')

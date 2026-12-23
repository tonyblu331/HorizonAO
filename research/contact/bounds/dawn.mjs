// Offscreen benchmark. RenderPipeline writes exclusively to a real WebGPU target.
import {create,globals} from 'webgpu'
import fs from 'node:fs'
Object.assign(globalThis,globals)
const gpu=create(['enable-dawn-features=allow_unsafe_apis','backend=vulkan'])
Object.defineProperty(navigator,'gpu',{value:gpu})
globalThis.window=globalThis
globalThis.self=globalThis
const canvas={width:1,height:1,style:{},setAttribute(){},addEventListener(){},removeEventListener(){},
  getContext(k){if(k!=='webgpu')throw Error(k);return {canvas,configure(){},unconfigure(){},getCurrentTexture(){throw Error('screen output')}}}}
globalThis.document={createElementNS:()=>canvas,createElement:()=>canvas}
globalThis.requestAnimationFrame=()=>0
globalThis.cancelAnimationFrame=()=>{}
globalThis.indices=JSON.parse(fs.readFileSync('out/indices.json','utf8'))
globalThis.small=process.env.AO_SMALL==='1'
await import('./graph.js')
await import('../out/test.js')
await globalThis.ready
const result=await capture(process.argv[2],2,1,true)
console.log(result.adapter,result.passes,result.ms)
fs.writeFileSync('out/dawn-'+process.argv[2]+'.json',JSON.stringify(result))
process.exit(0)

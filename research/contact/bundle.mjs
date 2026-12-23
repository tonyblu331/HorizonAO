import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { build } from 'esbuild'
const require = createRequire(import.meta.url)
const core = '../../packages/horizon-ao/src/'
function replace(src, from, to) {
  if (src.split(from).length !== 2) throw Error('Stale experiment anchor ' + from)
  return src.replace(from, to)
}
// In-memory overrides keep production code untouched. Use one Three.js
// instance even when the main workspace has installed a different version.
await build({
  entryPoints: ['capture.ts'],
  bundle: true,
  outfile: 'out/test.js',
  plugins: [
    {
      name: 'contact-lab',
      setup(b) {
        b.onResolve({ filter: /^three(\/.*)?$/ }, (a) => ({
          path:
            a.path === 'three'
              ? require.resolve('three/webgpu').replace('three.webgpu.js', 'three.module.js')
              : require.resolve(a.path),
        }))
        b.onLoad({ filter: /VBAONode\.ts$/ }, (a) => {
          let code = fs.readFileSync(a.path, 'utf8')
          code = replace(
            code,
            'const validSampleMask = (sampleValid as any)',
            `const faceValid=globalThis.variant.includes('Face')?sampleValid.and(dot(sampleDelta,N).greaterThan(float(0.0002))):sampleValid
 const validSampleMask = (faceValid as any)`,
          )
          code = replace(
            code,
            'const depth = sampleDepth(uvNode)',
            `
            const reuse=globalThis.variant==='coreReuse'
            const saved=reuse?float(0).toVar('saved'):null
            const plan = schedule(globalThis.variant,uvNode,this.sourceResolution,sampleDepth,this.camera,this.radius,int(this.rawLoopShape.slices),int(this.rawLoopShape.samples))
            const sliceLoopEnd=plan.slices, sampleLoopEnd=plan.steps
            const sliceCount=float(plan.slices), sampleCount=float(plan.steps)
            const depth = sampleDepth(uvNode)`,
          )
          code = replace(
            code,
            'const sideSign =',
            `
            const lastUv = reuse ? this.kernel.snap(uvNode,this.sourceResolution).toVar('lastUv') : null
            const lastDepth = reuse ? depth.add(0).toVar('lastDepth') : null
            const sideSign =`,
          )
          code = replace(
            code,
            "const sD = sampleDepth(sampleSafeUv).toVar('vbaoSampleDepth')",
            `
            if(reuse){
              If(sampleSafeUv.x.equal(lastUv.x).and(sampleSafeUv.y.equal(lastUv.y)),()=>{
                saved.addAssign(1)
              }).Else(()=>{
                lastDepth.assign(sampleDepth(sampleSafeUv))
                lastUv.assign(sampleSafeUv)
              })
            }
            const sD=reuse?lastDepth:sampleDepth(sampleSafeUv).toVar('vbaoSampleDepth')`,
          )
          code = replace(
            code,
            'return vec4(vbaoAo, vbaoConfidence,',
            'return vec4(vbaoAo, !globalThis.diagnostics ? vbaoConfidence : reuse ? saved : plan.detail ? plan.detail.select(float(1),float(0)) : vbaoConfidence,',
          )
          // A half-resolution pixel center sits between full-resolution depth
          // texels. ResSnap moves the receiver to one texel center, here and in
          // the upsample below.
          code = replace(
            code,
            'const uvNode = uv()',
            `const uvNode = globalThis.variant.includes('ResSnap')
              ? uv().sub(vec2(0.5).div(this.sourceResolution))
              : uv()`,
          )
          return {
            loader: 'ts',
            contents: "import {schedule} from '" + path.resolve('schedule.ts') + "'\n" + code,
          }
        })
        b.onLoad({ filter: /VBAOResolveNode\.ts$/ }, (a) => {
          let code = fs.readFileSync(a.path, 'utf8')
          code = replace(
            code,
            "const tapAo = rawAo.sample(tapUv).r",
            `const tapAo = rawAo.sample(tapUv).r
              const guideUv = globalThis.variant.includes('ResSnap')
                ? tapUv.sub(vec2(0.25).div(rawSize))
                : tapUv`,
          )
          code = replace(code, 'sampleDepth(tapUv)', 'sampleDepth(guideUv)')
          code = replace(code, 'sampleNormal(tapUv)', 'sampleNormal(guideUv)')
          code = replace(
            code,
            'const tapPosition = getViewPosition(\n                tapUv,',
            'const tapPosition = getViewPosition(\n                guideUv,',
          )
          return { loader: 'ts', contents: code }
        })
        b.onLoad({ filter: /vbaoKernelPrimitives\.ts$/ }, (a) => ({
          loader: 'ts',
          contents: replace(
            fs.readFileSync(a.path, 'utf8'),
            'const y = max(dot(D, Vbasis), float(1e-5))',
            "const y = globalThis.variant==='signed'?dot(D,Vbasis):max(dot(D, Vbasis), float(1e-5))",
          ),
        }))
        b.onLoad({ filter: /aoPipelines\.ts$/ }, (a) => ({
          loader: 'ts',
          contents: replace(
            fs.readFileSync(a.path, 'utf8'),
            'function createSsaoScalar(',
            'export function createSsaoScalar(',
          ),
        }))
        b.onResolve({ filter: /^@horizonao\/core$/ }, () => ({
          path: path.resolve(core + 'VBAONode.ts'),
        }))
      },
    },
  ],
})
fs.writeFileSync('out/index.html', '<script src="./test.js"></script>')

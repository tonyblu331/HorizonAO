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
            'const uvNode = uv()',
            `const uvNode = uv()
 const variant=globalThis.variant
 const reduce=variant==='six'?six:variant==='uniform'||variant.startsWith('area')?uniformResolve:cosineWeightedResolveFn
 `,
          )
          code = replace(
            code,
            '(cosineWeightedResolveFn as any)(occludedMask)',
            '(reduce as any)(occludedMask)',
          )
          code = code.replaceAll('(vbaoCosineMeasureNoAtan as any)(', '(measure as any)(')
          code = replace(
            code,
            'const occludedMask = uint(0)',
            `const sliceMass=variant.startsWith('area')?cosGamma.add(sinGamma.mul(atan(sinGamma,cosGamma))).toVar('sliceMass'):float(1)
 const measure=variant.includes('Fast')? ((D,V,S,sg,cg)=>fastArea(D,V,S,sg,cg,sliceMass)) : variant.startsWith('area')?area:vbaoCosineMeasureNoAtan
 const weight=variant.startsWith('area')?NprojLen.mul(sliceMass):NprojLen
 const occludedMask = uint(0)`,
          )
          code = replace(code, 'sliceAccessibility.mul(NprojLen)', 'sliceAccessibility.mul(weight)')
          code = replace(code, 'weightSum.addAssign(NprojLen)', 'weightSum.addAssign(weight)')
          code = replace(
            code,
            'const sD = sampleDepth(sampleSafeUv)',
            `const snapped=variant.includes('Snap')?floor(sampleSafeUv.mul(this.sourceResolution)).add(0.5).div(this.sourceResolution):sampleSafeUv
 const sD = sampleDepth(snapped)`,
          )
          code = replace(
            code,
            'sampleSafeUv,\n                      sD,',
            'snapped,\n                      sD,',
          )
          code = replace(
            code,
            'const validSampleMask = (sampleValid as any)',
            `const faceValid=variant.includes('Face')?sampleValid.and(dot(sampleDelta,N).greaterThan(float(0.0002))):sampleValid
 const validSampleMask = (faceValid as any)`,
          )
          return {
            loader: 'ts',
            contents:
              "import {atan,floor} from 'three/tsl';import {fastArea,area,six,uniformResolve} from '" +
              path.resolve('candidates.ts') +
              "'\n" +
              code,
          }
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

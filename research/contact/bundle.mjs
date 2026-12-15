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

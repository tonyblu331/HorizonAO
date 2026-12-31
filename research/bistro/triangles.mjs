// Writes the demo's exact world-space triangles for reference.py
import fs from 'node:fs'
import { NodeIO } from '@gltf-transform/core'
import * as F from '@gltf-transform/functions'
import * as X from '@gltf-transform/extensions'
import { MeshoptDecoder } from 'meshoptimizer'
await MeshoptDecoder.ready
const d = await new NodeIO().registerExtensions(X.ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder }).read('../../apps/demo/public/bistro/bistro.glb')
await d.transform(F.dequantize())
const out = []; let masked = []
const mul = (m, x, y, z) => [m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]]
const trs = (t, q, s) => { const [x, y, z, w] = q; return [(1 - 2 * (y * y + z * z)) * s[0], 2 * (x * y + z * w) * s[0], 2 * (x * z - y * w) * s[0], 0, 2 * (x * y - z * w) * s[1], (1 - 2 * (x * x + z * z)) * s[1], 2 * (y * z + x * w) * s[1], 0, 2 * (x * z + y * w) * s[2], 2 * (y * z - x * w) * s[2], (1 - 2 * (x * x + y * y)) * s[2], 0, ...t, 1] }
for (const n of d.getRoot().listNodes()) { const m = n.getMesh(); if (!m) continue; const W = n.getWorldMatrix(), g = n.getExtension('EXT_mesh_gpu_instancing'); const ms = []
  if (g) { const T = g.getAttribute('TRANSLATION'), R = g.getAttribute('ROTATION'), Z = g.getAttribute('SCALE'), c = (T ?? R ?? Z).getCount(); for (let i = 0; i < c; i++) ms.push(trs(T?.getElement(i, []) ?? [0, 0, 0], R?.getElement(i, []) ?? [0, 0, 0, 1], Z?.getElement(i, []) ?? [1, 1, 1])) } else ms.push([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1])
  for (const p of m.listPrimitives()) { const P = p.getAttribute('POSITION'), I = p.getIndices(), mk = p.getMaterial()?.getAlphaMode() === 'MASK' ? 1 : 0, e = []
    for (const q of ms) { const v = new Float32Array(I.getCount() * 3); for (let k = 0; k < I.getCount(); k++) { P.getElement(I.getScalar(k), e); v.set(mul(W, ...mul(q, ...e)), k * 3) } out.push(Buffer.from(v.buffer)); masked.push(Buffer.alloc(I.getCount() / 3, mk)) } } }
fs.writeFileSync('out/tris.f32', Buffer.concat(out)); fs.writeFileSync('out/mask.u8', Buffer.concat(masked)); console.log(masked.reduce((a, b) => a + b.length, 0), 'tris')

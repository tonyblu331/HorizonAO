// node pack.mjs out/bistro.gltf ../../apps/demo/public/bistro/bistro.glb 0.5 0.002 : simplifies, instances and compresses
import fs from 'node:fs'
import { NodeIO } from '@gltf-transform/core'
import * as F from '@gltf-transform/functions'
import * as X from '@gltf-transform/extensions'
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer'
await Promise.all([MeshoptEncoder.ready, MeshoptDecoder.ready, MeshoptSimplifier.ready])
const io = new NodeIO().registerExtensions(X.ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder })
const t0 = Date.now(), log = (s) => console.log(((Date.now() - t0) / 1000).toFixed(1), s)
const [src, dst, ratio, error] = process.argv.slice(2)
const doc = await io.read(src); log('read')
const count = () => { let u = 0, i = 0; for (const m of doc.getRoot().listMeshes()) for (const p of m.listPrimitives()) u += p.getIndices().getCount() / 3; for (const n of doc.getRoot().listNodes()) if (n.getMesh()) { const c = n.getExtension('EXT_mesh_gpu_instancing')?.listAttributes?.()[0]?.getCount?.() ?? 1; for (const p of n.getMesh().listPrimitives()) i += c * p.getIndices().getCount() / 3 } return `${u | 0} unique ${i | 0} drawn, ${doc.getRoot().listNodes().filter((n) => n.getMesh()).length} mesh nodes, ${doc.getRoot().listMaterials().length} materials` }
log(count())
await doc.transform(F.dedup(), F.weld(), F.simplify({ simplifier: MeshoptSimplifier, ratio: +ratio, error: +error, lockBorder: false })); log('simplified ' + count())
await doc.transform(F.flatten(), F.instance({ min: 3 }), F.prune()); log('instanced ' + count())
await doc.transform(F.reorder({ encoder: MeshoptEncoder }), F.quantize({ quantizePosition: 14, quantizeNormal: 8, quantizeTexcoord: 12 }))
doc.createExtension(X.EXTMeshoptCompression).setRequired(true).setEncoderOptions({ method: X.EXTMeshoptCompression.EncoderMethod.FILTER })
const glb = await io.writeBinary(doc); fs.writeFileSync(dst, glb); log(`${(glb.length / 1e6).toFixed(1)} MB`)

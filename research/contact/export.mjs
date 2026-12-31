import fs from 'node:fs'
import * as base from './scene.mjs'
import { holdout } from './holdout.mjs'
import { fresh } from './fresh.mjs'
const at = process.argv.indexOf('--fresh')
const seed = at < 0 ? 0 : Number(process.argv[at + 1])
const test = seed > 0 || process.argv.includes('--holdout')
const { w, h, fixture } = test
  ? {
      w: 384,
      h: 256,
      fixture: (v) => (seed ? fresh(seed, v, 384, 256) : holdout(v, 384, 256)),
    }
  : base
const { scene } = fixture(1)
const data = []
for (const [id, obj] of scene.children.entries()) {
  const geo = obj.geometry.toNonIndexed().applyMatrix4(obj.matrixWorld)
  const { position, normal } = geo.attributes
  for (let i = 0; i < position.count; i++)
    data.push(
      position.getX(i),
      position.getY(i),
      position.getZ(i),
      normal.getX(i),
      normal.getY(i),
      normal.getZ(i),
      id,
    )
}
fs.mkdirSync('out', { recursive: true })
fs.writeFileSync(
  'out/solid.json',
  JSON.stringify(
    scene.children.map((m) => m.geometry.type === 'BoxGeometry' && m.quaternion.w === 1),
  ),
)
fs.writeFileSync(
  'out/thin.json',
  JSON.stringify(scene.children.flatMap((m, id) => (m.userData.thin ? [id] : []))),
)
fs.writeFileSync('out/mesh.bin', Buffer.from(new Float32Array(data).buffer))
fs.writeFileSync(
  'out/cameras.json',
  JSON.stringify(
    (test ? [1, 2, 3] : [1, 2]).map((v) => {
      const { cam } = fixture(v)
      return { w, h, fov: cam.fov, world: cam.matrixWorld.elements }
    }),
  ),
)

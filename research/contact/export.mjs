import fs from 'node:fs'
import { fixture, w, h } from './scene.mjs'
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
fs.writeFileSync('out/mesh.bin', Buffer.from(new Float32Array(data).buffer))
fs.writeFileSync(
  'out/cameras.json',
  JSON.stringify(
    [1, 2].map((v) => {
      const { cam } = fixture(v)
      return { w, h, fov: cam.fov, world: cam.matrixWorld.elements }
    }),
  ),
)

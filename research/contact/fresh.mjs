import * as T from 'three/webgpu'

// Seeded scenes for scoring only. No candidate was tuned or chosen on them.
export function fresh(seed, view, w, h) {
  let state = (seed * 2654435761) >>> 0
  const random = (a, b) => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return a + (b - a) * (((t ^ (t >>> 14)) >>> 0) / 4294967296)
  }
  const count = (a, b) => Math.floor(random(a, b + 1))
  const scene = new T.Scene()
  const mat = new T.MeshBasicMaterial({ color: 0xffffff })
  function mesh(geometry, x, y, z, thin = false) {
    const m = new T.Mesh(geometry, mat)
    m.position.set(x, y, z)
    m.userData.thin = thin
    scene.add(m)
    return m
  }
  const box = (x, y, z, a, b, c, thin) => mesh(new T.BoxGeometry(a, b, c), x, y, z, thin)

  box(0, -0.06, 0, 40, 0.12, 40)
  box(0, 5, -2.2, 40, 10, 0.12)
  if (random(0, 1) < 0.5) box(-3.2, 5, 0, 0.12, 10, 40)

  // Solid clutter: boxes, columns, balls.
  for (let i = count(6, 10); i > 0; i--) {
    const x = random(-2.6, 2.6)
    const z = random(-1.7, 1)
    const s = random(0.12, 0.45)
    const kind = count(0, 2)
    if (kind === 0) {
      const y = random(0.15, 1.1)
      box(x, y / 2, z, s * 2, y, s * random(1, 2)).rotation.y = random(0, Math.PI)
    } else if (kind === 1) {
      const y = random(0.5, 2)
      mesh(new T.CylinderGeometry(s * 0.6, s * 0.7, y, 32), x, y / 2, z)
    } else mesh(new T.SphereGeometry(s, 40, 24), x, s * random(0.8, 1), z)
  }

  // Shelves with a gap behind them.
  const shelfX = random(-1.8, 1.8)
  for (let i = count(2, 4); i > 0; i--)
    box(shelfX, i * 0.42, -1.85, random(0.9, 1.8), 0.05, random(0.25, 0.5))

  // Blades leaning out of the floor.
  const bladeX = random(-2, 2)
  const bladeZ = random(-1, 0.9)
  for (let i = count(14, 24); i > 0; i--) {
    const y = random(0.3, 0.9)
    const blade = box(
      bladeX + random(-0.5, 0.5),
      y * 0.48,
      bladeZ + random(-0.4, 0.4),
      random(0.015, 0.05),
      y,
      0.008,
      true,
    )
    blade.rotation.set(random(-0.35, 0.35), random(0, Math.PI), random(-0.35, 0.35))
  }

  // Wire fence: posts and rails.
  const fenceX = random(-1.6, 1.2)
  const fenceZ = random(-1.4, 0.8)
  const posts = count(4, 8)
  const gap = random(0.14, 0.3)
  for (let i = 0; i < posts; i++)
    mesh(new T.CylinderGeometry(0.014, 0.014, 1, 12), fenceX + i * gap, 0.5, fenceZ, true)
  for (const y of [0.35, 0.65, 0.95])
    box(fenceX + ((posts - 1) * gap) / 2, y, fenceZ, (posts - 1) * gap, 0.018, 0.018, true)

  // Louvers: flat slats close to the wall. Seeds below 200 were scored without them.
  if (seed >= 200) {
    const width = random(0.01, 0.06)
    const deep = random(0.08, 0.2)
    const step = random(0.12, 0.2)
    const turn = random(-0.7, 0.7)
    const upright = random(0, 1) < 0.5
    const x = random(-1.8, 0.4)
    const z = random(-1.7, -1.2)
    for (let i = count(8, 13); i > 0; i--) {
      const slat = upright
        ? box(x + i * step, 0.9, z, width, 1.8, deep, true)
        : box(x + 0.7, 0.2 + i * step, z, 1.4, width, deep, true)
      if (upright) slat.rotation.y = turn
      else slat.rotation.x = turn
    }
  }

  const cam = new T.PerspectiveCamera(random(38, 55), w / h, 0.1, 50)
  const target = [random(-0.4, 0.4), random(0.4, 0.8), -0.4]
  const start = [random(-1.8, 1.8), random(1, 2.4), random(4, 5)]
  const angle = random(0, Math.PI * 2)
  // Adjacent views step 0.08 units sideways or up and look at the same point.
  cam.position.set(
    start[0] + Math.cos(angle) * 0.08 * (view - 2),
    start[1] + Math.sin(angle) * 0.08 * (view - 2),
    start[2],
  )
  cam.lookAt(...target)
  scene.updateMatrixWorld(true)
  cam.updateMatrixWorld(true)
  return { scene, cam }
}

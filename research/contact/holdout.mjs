import * as T from 'three/webgpu'

// Fixed holdout. Louver widths span 0.012 to 0.06 scene units.
// Adjacent views translate the camera without changing the geometry.
export function holdout(view, w, h) {
  const scene = new T.Scene(),
    cam = new T.PerspectiveCamera(45, w / h, 0.1, 50)
  cam.position.set(2.2 + (view - 2) * 0.08, 1.85, 4.5)
  cam.lookAt(0, 0.95, 0)
  const mat = new T.MeshBasicMaterial({ color: 0xffffff })
  function mesh(geometry, x, y, z) {
    const m = new T.Mesh(geometry, mat)
    m.position.set(x, y, z)
    scene.add(m)
    return m
  }
  function box(x, y, z, a, b, c) {
    return mesh(new T.BoxGeometry(a, b, c), x, y, z)
  }
  box(0, -0.06, 0, 32, 0.12, 32)
  box(0, 3, -1.2, 32, 6, 0.12)
  for (let i = 0; i < 16; i++) {
    const l = box(-2.5 + i * 0.166, 1.1, -0.62, 0.012 * (1 + (i % 5)), 2.2, 0.18)
    l.rotation.y = ((i % 4) - 1.5) * 0.33
  }
  box(-1.25, 2.22, -0.62, 2.7, 0.04, 0.2)
  box(1.1, 0.42, -0.12, 1.64, 0.08, 1.28).rotation.z = 0.26
  mesh(new T.TorusGeometry(0.54, 0.06, 12, 64), 1.18, 1.15, -0.14).rotation.y = 0.55
  for (let i = 0; i < 4; i++) {
    mesh(new T.SphereGeometry(0.17, 32, 20), -0.95 + i * 0.48, 0.17 + i * 0.038, 0.86)
  }
  box(0, 0.7, 1.5, 0.025, 1.4, 0.025)
  scene.updateMatrixWorld(true)
  cam.updateMatrixWorld(true)
  return { scene, cam }
}

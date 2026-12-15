import * as T from 'three/webgpu'
export const w = 768,
  h = 512
export function fixture(view) {
  const scene = new T.Scene(),
    cam = new T.PerspectiveCamera(40, w / h, 0.1, 50)
  cam.position.set(view === 1 ? 3.4 : -2.2, 3.1, 6)
  cam.lookAt(0, 0.92, 0)
  const mat = new T.MeshBasicMaterial({ color: 0xffffff })
  function object(geo, x, y, z) {
    let a = new T.Mesh(geo, mat)
    a.position.set(x, y, z)
    scene.add(a)
    return a
  }
  function box(x, y, z, a, b, c) {
    return object(new T.BoxGeometry(a, b, c), x, y, z)
  }
  box(0, -0.1, 0, 18, 0.2, 14)
  box(0, 2, -2, 18, 5, 0.15)
  box(-3, 2, 0, 0.15, 5, 12)
  box(-1.45, 0.38, -0.4, 1.55, 0.76, 1.55)
  object(new T.TorusKnotGeometry(0.56, 0.18, 160, 32), -1.45, 1.64, -0.4)
  object(new T.SphereGeometry(0.58, 64, 48), -0.12, 0.58, 1.02)
  for (let j = 0; j < 5; j++) box(1.22, 0.11 * (j + 1), 1.24 - j * 0.44, 1.5, 0.22 * (j + 1), 0.44)
  for (let j = 0; j < 9; j++) box(0.15 + j * 0.26, 1, -1.57, 0.07, 2, 0.25)
  box(1.19, 2.05, -1.57, 2.23, 0.1, 0.25)

  scene.updateMatrixWorld(true)
  cam.updateMatrixWorld(true)
  return { scene, cam }
}

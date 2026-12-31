import {
  Color,
  DirectionalLight,
  HemisphereLight,
  Mesh,
  PlaneGeometry,
  Scene,
  type Material,
} from 'three/webgpu'
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import {
  CityGenerator,
  createBuildingMaterial,
  createRoadMaterial,
} from 'three/addons/generators/CityGenerator.js'

type Vec3 = readonly [x: number, y: number, z: number]
export interface Viewpoint {
  readonly name: string
  readonly from: Vec3
  readonly to: Vec3
}

interface CompareSceneSource {
  readonly label: string
  readonly credit: { readonly text: string; readonly url: string }
  /** Fly speed in meters per second. */
  readonly speed: number
  readonly views: readonly [Viewpoint, ...Viewpoint[]]
  readonly load: (signal: AbortSignal) => Promise<Scene>
}

/** Overcast light. AO dims skylight, so strong sun would make every method look wrong. */
function overcast(): Scene {
  const scene = new Scene()
  scene.background = new Color('#b9c6d0')
  scene.add(new HemisphereLight('#e6eef5', '#8f8578', 2.6))
  const sun = new DirectionalLight('#fff3e0', 0.7)
  sun.position.set(-4, 9, 5)
  scene.add(sun)
  return scene
}

function freeze(scene: Scene) {
  scene.updateMatrixWorld(true)
  scene.traverse((child) => {
    child.matrixAutoUpdate = false
    child.matrixWorldAutoUpdate = false
  })
}

async function loadBistro(signal: AbortSignal): Promise<Scene> {
  const response = await fetch(`${import.meta.env.BASE_URL}bistro/bistro.glb`, { signal })
  if (!response.ok) throw new Error(`Bistro did not load (${response.status}).`)
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder)
  const { scene: model } = await loader.parseAsync(await response.arrayBuffer(), '')
  const scene = overcast()
  scene.add(model)
  freeze(scene)
  return scene
}

async function buildCity(): Promise<Scene> {
  const scene = overcast()
  const city = new CityGenerator({ seed: 94 })
  const { cityW, cityD, street } = city.layout
  const road = new Mesh(
    new PlaneGeometry(cityW + 2 * street, cityD + 2 * street).rotateX(-Math.PI / 2),
    createRoadMaterial(city.layout),
  )
  scene.add(road, city.build({ building: createBuildingMaterial(city.layout, city.seedNode) }))
  freeze(scene)
  return scene
}

export const COMPARE_SCENES = {
  bistro: {
    label: 'Bistro',
    credit: {
      text: 'Amazon Lumberyard Bistro, via NVIDIA and zeux',
      url: 'https://github.com/zeux/niagara_bistro',
    },
    speed: 6,
    views: [
      { name: 'Street', from: [-26.43, 3.16, 11.17], to: [-16.85, 2.84, 14.03] },
      { name: 'Terrace', from: [-14, 1.7, 10], to: [-20, 1.4, 0] },
      { name: 'Dining room', from: [-8, 1.7, 6], to: [-20, 1.2, 2] },
    ],
    load: loadBistro,
  },
  city: {
    label: 'City',
    credit: {
      text: 'City generator by mrdoob, three.js',
      url: 'https://threejs.org/examples/webgpu_generator_city.html',
    },
    speed: 14,
    views: [
      { name: 'Towers', from: [-35, 55, -100], to: [35, 45, 0] },
      { name: 'Sidewalk', from: [-8, 1.8, -34], to: [-13, 1.5, 10] },
    ],
    load: buildCity,
  },
} as const satisfies Record<string, CompareSceneSource>
export type CompareSceneKey = keyof typeof COMPARE_SCENES
export const COMPARE_SCENE_KEYS = Object.keys(COMPARE_SCENES) as CompareSceneKey[]

export function disposeScene(scene: Scene) {
  scene.traverse((child) => {
    if (!(child instanceof Mesh)) return
    child.geometry.dispose()
    for (const material of [child.material].flat() as Material[]) {
      for (const value of Object.values(material)) {
        if (value && typeof value === 'object' && 'isTexture' in value) value.dispose()
      }
      material.dispose()
    }
  })
}

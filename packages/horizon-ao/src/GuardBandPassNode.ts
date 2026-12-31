import {
  PassNode,
  PerspectiveCamera,
  Vector2,
  type Camera,
  type Scene,
  type TextureNode,
} from 'three/webgpu'
import { screenUV, uniform } from 'three/tsl'

/** Packed tiles cover 8 pixels. Whole tiles keep its sample pattern still when the margin changes. */
const MARGIN_STEP = 8

/** Extra pixels on each side of a frame. `share` is a fraction of the frame's width and height. */
export function guardBandMargin(size: number, share: number): number {
  if (!(share > 0)) return 0
  return Math.max(1, Math.round((size * share) / MARGIN_STEP)) * MARGIN_STEP
}

/**
 * Renders the scene in a frame wider than the screen, so screen-space effects can see
 * what stands just outside the picture. The picture keeps its pixels: the camera's view
 * is extended, not zoomed.
 *
 * Give `getTextureNode('depth')`, the normals and `camera` to the effect, together with
 * `guardBand`. Show the color with `getScreenNode()`, which cuts the margin off.
 */
export class GuardBandPassNode extends PassNode {
  static get type(): string {
    return 'GuardBandPassNode'
  }

  /** Share of the width and height added on each side. */
  readonly guardBand: number
  /** Your own camera. `camera` is the wider copy the scene is drawn with. */
  readonly screenCamera: PerspectiveCamera

  private readonly cropScale = uniform(new Vector2(1, 1))
  private readonly cropOffset = uniform(new Vector2(0, 0))

  constructor(
    scene: Scene,
    camera: Camera,
    guardBand = 0.05,
    options: ConstructorParameters<typeof PassNode>[3] = {},
  ) {
    if ((camera as PerspectiveCamera).isPerspectiveCamera !== true) {
      throw new Error('GuardBandPassNode: needs a perspective camera.')
    }
    super(PassNode.COLOR, scene, new PerspectiveCamera(), options)
    this.screenCamera = camera as PerspectiveCamera
    this.guardBand = Math.min(0.5, Math.max(0, Number.isFinite(guardBand) ? guardBand : 0))
  }

  /** Takes the screen's size. The render target gets the margin on top. */
  override setSize(width: number, height: number): void {
    const x = guardBandMargin(width, this.guardBand)
    const y = guardBandMargin(height, this.guardBand)
    super.setSize(width + 2 * x, height + 2 * y)
    this.cropScale.value.set(width / (width + 2 * x), height / (height + 2 * y))
    this.cropOffset.value.set(x / (width + 2 * x), y / (height + 2 * y))
    this.syncCamera(width, height, x, y)
  }

  /** One of the pass's textures at the screen's own size. */
  getScreenNode(name = 'output'): TextureNode {
    const at = screenUV.mul(this.cropScale).add(this.cropOffset)
    return this.getTextureNode(name).sample(at)
  }

  private syncCamera(width: number, height: number, x: number, y: number): void {
    const from = this.screenCamera
    const wide = this.camera as PerspectiveCamera
    from.updateWorldMatrix(true, false)
    wide.copy(from, false)
    from.matrixWorld.decompose(wide.position, wide.quaternion, wide.scale)
    // A camera may already show part of a larger picture. Extend that part.
    const view = from.view?.enabled
      ? from.view
      : { fullWidth: width, fullHeight: height, offsetX: 0, offsetY: 0, width, height }
    const stepX = view.width / width
    const stepY = view.height / height
    wide.setViewOffset(
      view.fullWidth,
      view.fullHeight,
      view.offsetX - x * stepX,
      view.offsetY - y * stepY,
      view.width + 2 * x * stepX,
      view.height + 2 * y * stepY,
    )
    // setViewOffset replaces the aspect with the size's own.
    wide.aspect = from.aspect
    wide.updateProjectionMatrix()
    wide.updateMatrixWorld(true)
  }
}

/** Creates a scene pass with a margin around the screen. */
export function guardBandPass(
  scene: Scene,
  camera: Camera,
  guardBand?: number,
  options?: ConstructorParameters<typeof PassNode>[3],
): GuardBandPassNode {
  return new GuardBandPassNode(scene, camera, guardBand, options)
}

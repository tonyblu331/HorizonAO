import {
  NearestFilter,
  NoColorSpace,
  NodeMaterial,
  NodeUpdateType,
  QuadMesh,
  RGBAIntegerFormat,
  RedFormat,
  RenderTarget,
  RendererUtils,
  TempNode,
  UnsignedByteType,
  UnsignedIntType,
  Vector2,
  Vector4,
  type Camera,
  type NodeFrame,
  type PerspectiveCamera,
  type TextureNode,
} from 'three/webgpu'
import {
  Fn,
  If,
  Loop,
  bitAnd,
  dot,
  float,
  floor,
  getViewPosition,
  int,
  ivec2,
  logarithmicDepthToViewZ,
  max,
  min,
  outputStruct,
  passTexture,
  property,
  reference,
  screenCoordinate,
  shiftRight,
  texture,
  uint,
  uniform,
  uvec4,
  vec2,
  vec4,
  viewZToPerspectiveDepth,
} from 'three/tsl'

import {
  VBAO_CONTACT_THICKNESS_RADIUS_RATIO,
  VBAO_DEFAULTS,
  clampVbaoNodeOptions,
  type VBAONodeOptions,
} from './vbaoConstants'
import {
  VBAO_TILE_SPAN,
  vbaoPackedBlendFn,
  vbaoPackedTraceFn,
  vbaoPackedUpsampleFn,
  vbaoPackedViewFn,
  vbaoTileDepthDecodeFn,
  vbaoTileDepthEncodeFn,
  vbaoTileNormalDecodeFn,
  vbaoTileNormalEncodeFn,
} from './vbaoPackedKernel'
import { guardBandMargin } from './GuardBandPassNode'
import { type Node, type SampleableNode } from './vbaoUtils'

const quadMesh = new QuadMesh(new NodeMaterial())
const drawingSize = new Vector2()

/** Options of `VBAOPackedNode`. */
export interface VBAOPackedNodeOptions extends VBAONodeOptions {
  /**
   * Set when depth and normals come from a `GuardBandPassNode`: its `guardBand`. The AO
   * texture still has the screen's size. Default 0, inputs of the screen's size.
   */
  readonly guardBand?: number
}

/** Bytes held by the packed path at one output size. The final AO texture is included. */
export function estimateVbaoPackedBytes(width: number, height: number, guardBand = 0): number {
  const tiles =
    Math.ceil((width + 2 * guardBandMargin(width, guardBand)) / VBAO_TILE_SPAN) *
    Math.ceil((height + 2 * guardBandMargin(height, guardBand)) / VBAO_TILE_SPAN)
  return tiles * 16 * 4 + width * height
}

/** Bytes held by the default half-res path: RG16F raw plus the R16F full-res resolve. */
export function estimateVbaoDefaultBytes(width: number, height: number): number {
  return Math.round(width / 2) * Math.round(height / 2) * 4 + width * height * 2
}

function createTileTarget(...names: string[]): RenderTarget {
  const target = new RenderTarget(1, 1, {
    depthBuffer: false,
    format: RGBAIntegerFormat,
    type: UnsignedIntType,
    magFilter: NearestFilter,
    minFilter: NearestFilter,
    generateMipmaps: false,
    count: names.length,
  })
  target.textures.forEach((tile, i) => {
    tile.name = names[i] as string
    tile.colorSpace = NoColorSpace
    // three r184 binds integer textures as `texture_2d<u32>` only when this flag is set.
    ;(tile as unknown as { isDataTexture: boolean }).isDataTexture = true
  })
  return target
}

/** `VBAONode` defaults to contrast 1.8. This node applies a curve only when asked to. */
function withRawContrast(options: VBAONodeOptions): VBAONodeOptions {
  const { contrast, scale } = options as { contrast?: number; scale?: number }
  return {
    ...options,
    advanced: {
      ...options.advanced,
      contrast: options.advanced?.contrast ?? contrast ?? scale ?? 1,
    },
  }
}

/**
 * Experimental half-res VBAO that stores 16 pixels per texel.
 *
 * Same visibility bitmask as the default path, with 40 samples per half-res pixel
 * instead of 48. Contrast defaults to 1, so what comes out is AO with no curve on top.
 *
 * 1. pack: 16 half-res depths go into one RGBA32Uint texel
 * 2. trace: 2 slices x 10 steps, rotated over a 4x4 block, 16 AO bytes per texel,
 *    and 16 normals of 8 bits in a second one. Directions the depth buffer cannot
 *    judge count as partly blocked
 * 3. blend: a depth and normal aware mix that brings the rotations together
 * 4. resolve: four taps to full resolution
 *
 * It holds less memory than the default path and keeps no history. It has no
 * receiver confidence, so softness, polish and temporal stay on `VBAONode`.
 * Perspective cameras only.
 */
export class VBAOPackedNode extends TempNode<'float'> {
  static get type(): string {
    return 'VBAOPackedNode'
  }

  readonly depthNode: SampleableNode
  readonly normalNode: SampleableNode
  readonly camera: PerspectiveCamera
  readonly guardBand: number

  readonly radius = uniform(VBAO_DEFAULTS.radius)
  readonly thickness = uniform(VBAO_DEFAULTS.thickness)
  readonly strength = uniform(VBAO_DEFAULTS.strength)
  readonly contrast = uniform(1)

  updateBeforeType = NodeUpdateType.FRAME

  private readonly fullSize = uniform(new Vector2(1, 1))
  /** Pixels of margin on each side of the inputs. */
  private readonly margin = uniform(new Vector2(0, 0))
  private readonly projection = uniform(new Vector4(1, 1, 0, 0))
  private readonly projectionInverse
  private readonly cameraNear
  private readonly cameraFar

  private readonly depthTiles = createTileTarget('VBAO.Packed.Depth')
  private readonly aoTiles = createTileTarget('VBAO.Packed.Trace', 'VBAO.Packed.Normal')
  private readonly blendTiles = createTileTarget('VBAO.Packed.Blend')
  private readonly blendMaterial = new NodeMaterial()
  private readonly output = new RenderTarget(1, 1, {
    depthBuffer: false,
    format: RedFormat,
    type: UnsignedByteType,
  })
  private readonly packMaterial = new NodeMaterial()
  private readonly traceMaterial = new NodeMaterial()
  private readonly resolveMaterial = new NodeMaterial()
  private readonly outputTextureNode: TextureNode
  private rendererState: ReturnType<typeof RendererUtils.resetRendererState> | undefined

  constructor(
    depthNode: Node,
    normalNode: Node,
    camera: Camera,
    options: VBAOPackedNodeOptions = {},
  ) {
    super('float')
    if ((camera as PerspectiveCamera).isPerspectiveCamera !== true) {
      throw new Error('VBAOPackedNode: needs a perspective camera. Use VBAONode for other cameras.')
    }
    this.depthNode = depthNode as SampleableNode
    this.normalNode = normalNode as SampleableNode
    this.camera = camera as PerspectiveCamera
    this.guardBand = options.guardBand ?? 0

    const settings = clampVbaoNodeOptions(withRawContrast(options))
    this.radius.value = settings.radius
    this.thickness.value = settings.thickness
    this.strength.value = settings.strength
    this.contrast.value = settings.contrast

    this.projectionInverse = uniform(camera.projectionMatrixInverse)
    this.cameraNear = reference('near', 'float', camera)
    this.cameraFar = reference('far', 'float', camera)

    this.output.texture.name = 'VBAO.Packed.Resolve'
    this.output.texture.colorSpace = NoColorSpace
    this.packMaterial.name = 'VBAOPackedDepth'
    this.traceMaterial.name = 'VBAOPackedTrace'
    this.blendMaterial.name = 'VBAOPackedBlend'
    this.resolveMaterial.name = 'VBAOPackedResolve'
    this.outputTextureNode = passTexture(
      this as never,
      this.output.texture,
    ) as unknown as TextureNode
  }

  getTextureNode(): TextureNode {
    return this.outputTextureNode
  }

  setSize(width: number, height: number): void {
    const fullWidth = Math.max(1, Math.round(width))
    const fullHeight = Math.max(1, Math.round(height))
    const marginX = guardBandMargin(fullWidth, this.guardBand)
    const marginY = guardBandMargin(fullHeight, this.guardBand)
    const tilesX = Math.ceil((fullWidth + 2 * marginX) / VBAO_TILE_SPAN)
    const tilesY = Math.ceil((fullHeight + 2 * marginY) / VBAO_TILE_SPAN)
    this.fullSize.value.set(fullWidth + 2 * marginX, fullHeight + 2 * marginY)
    this.margin.value.set(marginX, marginY)
    this.depthTiles.setSize(tilesX, tilesY)
    this.aoTiles.setSize(tilesX, tilesY)
    this.blendTiles.setSize(tilesX, tilesY)
    this.output.setSize(fullWidth, fullHeight)
    // The margin only lends its depth. One ring of its tiles feeds the blend at the edges.
    for (const target of [this.aoTiles, this.blendTiles]) {
      target.scissorTest = marginX > 0
      if (!target.scissorTest) continue
      const x = marginX / VBAO_TILE_SPAN - 1
      const y = marginY / VBAO_TILE_SPAN - 1
      target.scissor.set(x, y, tilesX - 2 * x, tilesY - 2 * y)
    }
  }

  updateBefore(frame: NodeFrame): boolean | undefined {
    const renderer = frame.renderer
    if (renderer === null || renderer === undefined) return undefined
    this.rendererState = RendererUtils.resetRendererState(renderer, this.rendererState as never)

    const size = renderer.getDrawingBufferSize(drawingSize)
    this.setSize(size.width, size.height)
    const m = this.camera.projectionMatrix.elements
    this.projection.value.set(m[0] as number, m[5] as number, m[8] as number, m[9] as number)

    const passes = [
      [this.packMaterial, this.depthTiles, 'VBAO.Packed.Depth'],
      [this.traceMaterial, this.aoTiles, 'VBAO.Packed.Trace'],
      [this.blendMaterial, this.blendTiles, 'VBAO.Packed.Blend'],
      [this.resolveMaterial, this.output, 'VBAO.Packed.Resolve'],
    ] as const
    for (const [material, target, name] of passes) {
      quadMesh.material = material
      quadMesh.name = name
      renderer.setRenderTarget(target)
      quadMesh.render(renderer)
    }

    RendererUtils.restoreRendererState(renderer, this.rendererState)
    return true
  }

  setup(builder: any): TextureNode {
    const fullSize = this.fullSize as any
    const tilesDepth = texture(this.depthTiles.texture) as any
    const tilesAo = texture(this.aoTiles.textures[0]) as any
    const tilesNormal = texture(this.aoTiles.textures[1]) as any

    const tilesBlend = texture(this.blendTiles.texture) as any
    const sampleDepth = (uvCoord: any) => {
      const d = (this.depthNode as any).sample(uvCoord).r
      if (builder.renderer.logarithmicDepthBuffer === true) {
        const vz = logarithmicDepthToViewZ(d, this.cameraNear, this.cameraFar)
        return viewZToPerspectiveDepth(vz, this.cameraNear, this.cameraFar)
      }
      return d
    }
    const viewPosition = (uvCoord: any, depth: any) =>
      getViewPosition(uvCoord, depth, this.projectionInverse as any)
    const pixelUv = (pixel: any) => pixel.add(vec2(0.5)).div(fullSize)
    // Half-res pixel to full-res pixel. The checkered offset visits every row and column.
    const fullPixel = (half: any) =>
      min(half.mul(2).add(vec2(half.y.mod(2), half.x.mod(2))), fullSize.sub(vec2(1)))
    const blockPixel = (i: any) =>
      floor(screenCoordinate.xy)
        .mul(4)
        .add(vec2(float(bitAnd(i, int(3))), float(shiftRight(i, uint(2)))))

    const storeByte = (tile: any, i: any, byte: any) =>
      tile
        .element(shiftRight(i, uint(2)))
        .addAssign(byte.shiftLeft(uint(bitAnd(i, int(3))).mul(uint(8))))
    const storeUnit = (tile: any, i: any, value: any) =>
      storeByte(tile, i, uint(floor(value.clamp(0, 1).mul(255).add(0.5))))

    this.packMaterial.fragmentNode = (outputStruct as any)(
      (Fn as any)(() => {
        const z0 = vec4(0).toVar('vbaoPackZ0')
        const z1 = vec4(0).toVar('vbaoPackZ1')
        const z2 = vec4(0).toVar('vbaoPackZ2')
        const z3 = vec4(0).toVar('vbaoPackZ3')
        const rows = [z0, z1, z2, z3]
        for (let i = 0; i < 16; i += 1) {
          const p = pixelUv(
            fullPixel(
              floor(screenCoordinate.xy)
                .mul(4)
                .add(vec2(i & 3, i >> 2)),
            ),
          )
          const depth = sampleDepth(p)
          const row = rows[i >> 2] as any
          const lane = ['x', 'y', 'z', 'w'][i & 3] as string
          // Zero marks the sky.
          row[lane].assign(
            depth.greaterThanEqual(float(1)).select(float(0), viewPosition(p, depth).z.negate()),
          )
        }
        return (vbaoTileDepthEncodeFn as any)({ z0, z1, z2, z3 })
      })(),
    )

    const packedNormal = property('uvec4', 'vbaoPackedNormal') as any
    this.traceMaterial.fragmentNode = (outputStruct as any)(
      (Fn as any)(() => {
        const packed = uvec4(0).toVar('vbaoPackedAo') as any
        packedNormal.assign(uvec4(0))
        const baseThickness = min(
          this.thickness,
          this.radius.mul(float(VBAO_CONTACT_THICKNESS_RADIUS_RATIO)),
        ).toVar('vbaoPackedThickness')
        ;(Loop as any)(
          { start: int(0), end: int(16), type: 'int', condition: '<' },
          ({ i }: any) => {
            const half = blockPixel(i).toVar('vbaoTraceHalf')
            const pixel = fullPixel(half).toVar('vbaoTracePixel')
            const p = pixelUv(pixel).toVar('vbaoTraceUv')
            const depth = sampleDepth(p).toVar('vbaoTraceDepth')
            const access = float(1).toVar('vbaoTraceAccess')
            If(depth.lessThan(float(1)), () => {
              const N = (this.normalNode as any).sample(p).rgb.normalize().toVar('vbaoTraceNormal')
              storeByte(packedNormal, i, (vbaoTileNormalEncodeFn as any)({ n: N }))
              const raw = (vbaoPackedTraceFn as any)({
                tiles: tilesDepth,
                halfPixel: half,
                pixel,
                P: viewPosition(p, depth),
                N,
                fullSize,
                proj: this.projection,
                radius: this.radius,
                thickness: baseThickness,
              })
              access.assign(
                float(1).sub(float(1).sub(raw.clamp(0, 1).pow(this.contrast)).mul(this.strength)),
              )
            })
            storeUnit(packed, i, access)
          },
        )
        return packed
      })(),
      packedNormal,
    )

    this.blendMaterial.fragmentNode = (outputStruct as any)(
      (Fn as any)(() => {
        const packed = uvec4(0).toVar('vbaoPackedBlended') as any
        const cell = ivec2(floor(screenCoordinate.xy) as any)
        const depths = tilesDepth.load(cell).toVar('vbaoBlendDepths')
        const normals = tilesNormal.load(cell).toVar('vbaoBlendNormals')
        ;(Loop as any)(
          { start: int(0), end: int(16), type: 'int', condition: '<' },
          ({ i }: any) => {
            const half = blockPixel(i).toVar('vbaoBlendHalf')
            const z = (vbaoTileDepthDecodeFn as any)({ tile: depths, i: uint(i) }).toVar(
              'vbaoBlendZ',
            )
            const access = float(1).toVar('vbaoBlendAccess')
            If(z.greaterThan(float(0)), () => {
              access.assign(
                (vbaoPackedBlendFn as any)({
                  depthTiles: tilesDepth,
                  aoTiles: tilesAo,
                  normalTiles: tilesNormal,
                  halfPixel: half,
                  P: (vbaoPackedViewFn as any)({
                    pixel: fullPixel(half),
                    depth: z,
                    fullSize,
                    proj: this.projection,
                  }),
                  N: (vbaoTileNormalDecodeFn as any)({ tile: normals, i: uint(i) }),
                  code: bitAnd(
                    shiftRight(
                      normals.element(shiftRight(i, uint(2))),
                      uint(bitAnd(i, int(3))).mul(uint(8)),
                    ),
                    uint(255),
                  ),
                  fullSize,
                  proj: this.projection,
                }),
              )
            })
            storeUnit(packed, i, access)
          },
        )
        return packed
      })(),
    )

    this.resolveMaterial.fragmentNode = (Fn as any)(() => {
      const pixel = floor(screenCoordinate.xy).add(this.margin).toVar('vbaoPackedPixel')
      const p = pixelUv(pixel).toVar('vbaoPackedUv')
      const depth = sampleDepth(p).toVar('vbaoPackedCenterDepth')
      const normal = (this.normalNode as any).sample(p).rgb.toVar('vbaoPackedCenterNormal')
      const result = float(1).toVar('vbaoPackedResult')
      If(depth.lessThan(float(1)), () => {
        result.assign(
          (vbaoPackedUpsampleFn as any)({
            depthTiles: tilesDepth,
            aoTiles: tilesBlend,
            normalTiles: tilesNormal,
            pixel,
            P: viewPosition(p, depth),
            N: normal.div(max(dot(normal, normal).sqrt(), float(1e-6))),
            fullSize,
            proj: this.projection,
          }),
        )
      })
      return vec4(result, 0, 0, 1)
    })()

    for (const material of this.materials()) {
      material.needsUpdate = true
    }
    return this.outputTextureNode
  }

  private materials(): NodeMaterial[] {
    return [this.packMaterial, this.traceMaterial, this.blendMaterial, this.resolveMaterial]
  }

  dispose(): void {
    this.depthTiles.dispose()
    this.aoTiles.dispose()
    this.blendTiles.dispose()
    this.output.dispose()
    for (const material of this.materials()) material.dispose()
    super.dispose()
  }
}

/** Creates an experimental packed half-res VBAO node. */
export function vbaoPacked(
  depthNode: Node,
  normalNode: Node,
  camera: Camera,
  options?: VBAOPackedNodeOptions,
): VBAOPackedNode {
  return new VBAOPackedNode(depthNode, normalNode, camera, options)
}

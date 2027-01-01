import {
  Matrix4,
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
  type Texture,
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
  screenUV,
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
  vbaoPackedBlendFns,
  vbaoPackedHistoryFn,
  vbaoPackedMergeFn,
  vbaoPackedTraceFn,
  vbaoPackedUpsampleFn,
  vbaoPackedUpsampleHistoryFn,
  vbaoPackedViewFn,
  vbaoTileDepthDecodeFn,
  vbaoTileDepthEncodeFn,
  vbaoTileNormalDecodeFn,
  vbaoTileNormalEncodeFn,
  vbaoTileThinFn,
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
  /**
   * Your scene pass's `velocity` texture. Setting it reuses AO from previous frames, which
   * makes it steadier. Default none, each frame on its own.
   */
  readonly velocity?: Node
  /**
   * Makes no full-size AO texture, which is half of the memory. The node then works AO out
   * in the shader that uses it, so use the node itself: `color.mul(ao)`. That shader must
   * cover the whole screen. Each shader that uses it repeats the last step, so keep the
   * texture if you blur AO or read it in several passes. Default false.
   */
  readonly inline?: boolean
  /**
   * How AO fades with distance: something at distance d blocks 1 - fade * d / radius of the
   * light. 0 counts everything inside the radius in full, 1 fades to nothing at the radius.
   * Default 0. `fade` can change later only if it starts above 0.
   */
  readonly fade?: number
  /**
   * Traces half as many pixels, with fewer samples, and blends over a wider window, except in
   * tiles that show something thin. It takes about 20% less time on a software renderer, less
   * where much is thin. It costs a few percent of accuracy and flickers more, which `velocity`
   * takes out again. Default false.
   */
  readonly fast?: boolean
}

/** Bytes held by the packed path at one output size, with the final AO texture unless inline. */
export function estimateVbaoPackedBytes(
  width: number,
  height: number,
  guardBand = 0,
  history = false,
  inline = false,
): number {
  const tiles =
    Math.ceil((width + 2 * guardBandMargin(width, guardBand)) / VBAO_TILE_SPAN) *
    Math.ceil((height + 2 * guardBandMargin(height, guardBand)) / VBAO_TILE_SPAN)
  return tiles * 16 * (history ? 8 : 4) + (inline ? 0 : width * height)
}

/**
 * Bytes held by the default half-res path: RG16F raw plus the R16F full-res resolve. Its
 * 512x512 blue noise, 1.05 MB at any size, is not counted.
 */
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
 *    judge count as partly blocked. `fast` traces every other pixel, 2 slices x 8 steps
 *    or, with `velocity`, 1 x 12, except in tiles that show something thin
 * 3. blend: a depth and normal aware mix that brings the rotations together
 * 4. resolve: four taps to full resolution, in a texture or, with `inline`, in your shader
 *
 * It holds less memory than the default path. With `velocity`, the blend also merges the
 * previous frames, at the cost of twice the tiles. It has no receiver confidence, so
 * softness and polish stay on `VBAONode`.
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
  readonly velocityNode: SampleableNode | null
  readonly inline: boolean
  readonly fast: boolean

  readonly radius = uniform(VBAO_DEFAULTS.radius)
  readonly thickness = uniform(VBAO_DEFAULTS.thickness)
  readonly strength = uniform(VBAO_DEFAULTS.strength)
  readonly contrast = uniform(1)
  readonly fade = uniform(0)

  updateBeforeType = NodeUpdateType.FRAME

  private readonly fades: boolean
  private readonly fullSize = uniform(new Vector2(1, 1))
  /** Pixels of margin on each side of the inputs. */
  private readonly margin = uniform(new Vector2(0, 0))
  private readonly projection = uniform(new Vector4(1, 1, 0, 0))
  private readonly projectionInverse
  private readonly cameraNear
  private readonly cameraFar

  private depthTiles = createTileTarget('VBAO.Packed.Depth')
  private readonly aoTiles = createTileTarget('VBAO.Packed.Trace', 'VBAO.Packed.Normal')
  private readonly blendTiles = createTileTarget('VBAO.Packed.Blend')
  /** Only sized when history is on. The first of each pair is this frame's. */
  private history = [0, 1].map((i) =>
    createTileTarget(`VBAO.Packed.HistoryLow${i}`, `VBAO.Packed.HistoryHigh${i}`),
  ) as [RenderTarget, RenderTarget]
  private previousDepthTiles = createTileTarget('VBAO.Packed.PreviousDepth')
  private readonly tiles = {
    depth: texture(this.depthTiles.texture),
    previousDepth: texture(this.previousDepthTiles.texture),
    low: texture(this.history[0].textures[0] as Texture),
    high: texture(this.history[0].textures[1] as Texture),
    previousLow: texture(this.history[1].textures[0] as Texture),
    previousHigh: texture(this.history[1].textures[1] as Texture),
  }
  private readonly toPrevious = uniform(new Matrix4())
  private readonly previousView = new Matrix4()
  private readonly previousProjection = uniform(new Vector4(1, 1, 0, 0))
  private readonly historyReady = uniform(0)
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
    this.velocityNode = (options.velocity as SampleableNode | undefined) ?? null

    this.inline = options.inline ?? false
    this.fast = options.fast ?? false

    const settings = clampVbaoNodeOptions(withRawContrast(options))
    this.radius.value = settings.radius
    this.thickness.value = settings.thickness
    this.strength.value = settings.strength
    this.contrast.value = settings.contrast
    this.fade.value = Math.min(1, Math.max(0, options.fade ?? 0))
    this.fades = this.fade.value > 0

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
    if (this.inline) {
      throw new Error('VBAOPackedNode: inline makes no AO texture. Use the node itself.')
    }
    return this.outputTextureNode
  }

  /** Forgets previous frames. Call it when the scene changes at once, as on a level load. */
  resetHistory(): void {
    this.historyReady.value = 0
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
    if (this.velocityNode === null) {
      this.blendTiles.setSize(tilesX, tilesY)
    } else {
      if (this.history[0].width !== tilesX || this.history[0].height !== tilesY) this.resetHistory()
      this.previousDepthTiles.setSize(tilesX, tilesY)
      for (const target of this.history) target.setSize(tilesX, tilesY)
    }
    if (!this.inline) this.output.setSize(fullWidth, fullHeight)
    // The margin only lends its depth. One ring of its tiles feeds the blend at the edges.
    for (const target of [this.aoTiles, this.blendTiles, ...this.history]) {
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
    if (this.velocityNode !== null) this.startHistoryFrame()

    const passes = [
      [this.packMaterial, this.depthTiles, 'VBAO.Packed.Depth'],
      [this.traceMaterial, this.aoTiles, 'VBAO.Packed.Trace'],
      [
        this.blendMaterial,
        this.velocityNode === null ? this.blendTiles : this.history[0],
        'VBAO.Packed.Blend',
      ],
      [this.resolveMaterial, this.output, 'VBAO.Packed.Resolve'],
    ] as const
    for (const [material, target, name] of passes) {
      if (this.inline && target === this.output) continue
      quadMesh.material = material
      quadMesh.name = name
      renderer.setRenderTarget(target)
      quadMesh.render(renderer)
      // Reading depth is what draws the scene pass, and that may move its camera.
      if (material === this.packMaterial) this.readCamera()
    }

    if (this.velocityNode !== null) {
      this.previousView.copy(this.camera.matrixWorldInverse)
      this.historyReady.value = 1
    }
    RendererUtils.restoreRendererState(renderer, this.rendererState)
    return true
  }

  /** Turns this frame's targets into the previous ones. */
  private startHistoryFrame(): void {
    const { tiles } = this
    ;[this.depthTiles, this.previousDepthTiles] = [this.previousDepthTiles, this.depthTiles]
    this.history.reverse()
    tiles.depth.value = this.depthTiles.texture
    tiles.previousDepth.value = this.previousDepthTiles.texture
    tiles.low.value = this.history[0].textures[0] as Texture
    tiles.high.value = this.history[0].textures[1] as Texture
    tiles.previousLow.value = this.history[1].textures[0] as Texture
    tiles.previousHigh.value = this.history[1].textures[1] as Texture
  }

  private readCamera(): void {
    const m = this.camera.projectionMatrix.elements
    this.previousProjection.value.copy(this.projection.value)
    this.projection.value.set(m[0] as number, m[5] as number, m[8] as number, m[9] as number)
    this.toPrevious.value.multiplyMatrices(this.previousView, this.camera.matrixWorld)
  }

  setup(builder: any): Node {
    const fullSize = this.fullSize as any
    const tiles = this.tiles as any
    const tilesDepth = tiles.depth
    const tilesAo = texture(this.aoTiles.textures[0]) as any
    const tilesNormal = texture(this.aoTiles.textures[1]) as any

    const tilesBlend = texture(this.blendTiles.texture) as any
    // Level 0 may be read inside a branch of the app's shader. A plain sample may not.
    const read = (node: any, at: any) =>
      node.isTextureNode === true ? node.sample(at).level(0) : node.sample(at)
    const sampleDepth = (uvCoord: any, level0 = false) => {
      const d = (level0 ? read(this.depthNode, uvCoord) : (this.depthNode as any).sample(uvCoord)).r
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

    const steady = this.velocityNode === null
    const traceFn = vbaoPackedTraceFn(this.fades, this.fast, steady) as any
    const packedNormal = property('uvec4', 'vbaoPackedNormal') as any
    this.traceMaterial.fragmentNode = (outputStruct as any)(
      (Fn as any)(() => {
        const packed = uvec4(0).toVar('vbaoPackedAo') as any
        packedNormal.assign(uvec4(0))
        const baseThickness = min(
          this.thickness,
          this.radius.mul(float(VBAO_CONTACT_THICKNESS_RADIUS_RATIO)),
        ).toVar('vbaoPackedThickness')
        const thin = this.fast
          ? (vbaoTileThinFn as any)({
              tile: tilesDepth.load(ivec2(floor(screenCoordinate.xy) as any)),
            }).toVar('vbaoTraceThin')
          : null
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
              const trace = () => {
                const raw = traceFn({
                  tiles: tilesDepth,
                  halfPixel: half,
                  pixel,
                  P: viewPosition(p, depth),
                  N,
                  fullSize,
                  proj: this.projection,
                  radius: this.radius,
                  thickness: baseThickness,
                  ...(this.fades ? { fade: this.fade } : {}),
                  ...(thin === null ? {} : { thin }),
                })
                access.assign(
                  float(1).sub(float(1).sub(raw.clamp(0, 1).pow(this.contrast)).mul(this.strength)),
                )
              }
              if (thin === null) trace()
              else {
                // The rest are not traced. The blend skips them and fills them in.
                If(thin.or(half.x.add(half.y).mod(2).lessThan(0.5)), trace).Else(() => {
                  access.assign(float(-1))
                })
              }
            })
            // With `fast`, 0 is kept for pixels that were not traced.
            storeUnit(
              packed,
              i,
              this.fast
                ? access.lessThan(float(0)).select(float(0), access.max(float(1 / 255)))
                : access,
            )
          },
        )
        return packed
      })(),
      packedNormal,
    )

    const velocity = this.velocityNode as any
    const packedHigh = property('uvec4', 'vbaoPackedHistoryHigh') as any
    // Last frame's (AO, count) for a surface point, found through the app's own velocity.
    const historyAt = (half: any, pixel: any, P: any, N: any) => {
      const speed = velocity.sample(pixelUv(pixel)).xy
      const moved = speed.mul(vec2(0.5, -0.5)).mul(fullSize)
      const toPrevious = this.toPrevious as any
      const Q = toPrevious.mul(vec4(P, 1)).xyz.toVar('vbaoBlendBefore')
      // What the camera alone would give. Without the projection's offset, so TAA jitter cancels.
      const now = P.xy.div(P.z.negate()).mul((this.projection as any).xy)
      const jitter = (this.projection as any).zw
        .sub((this.previousProjection as any).zw)
        .mul(vec2(0.5, -0.5))
        .mul(fullSize)
      const before = Q.xy.div(Q.z.negate()).mul((this.previousProjection as any).xy)
      return (vbaoPackedHistoryFn as any)({
        depthTiles: tiles.previousDepth,
        low: tiles.previousLow,
        high: tiles.previousHigh,
        at: half.sub(moved.mul(0.5)),
        shift: moved.add(jitter).length(),
        own: now.sub(before).sub(speed).mul(fullSize).mul(0.5).length(),
        P: (vbaoPackedViewFn as any)({
          pixel: pixel.sub(moved),
          depth: Q.z.negate(),
          fullSize,
          proj: this.previousProjection,
        }),
        N: toPrevious.mul(vec4(N, 0)).xyz,
        fullSize,
        proj: this.previousProjection,
      }).mul(this.historyReady)
    }

    const { gather, blend: blendFn } = vbaoPackedBlendFns(velocity !== null, this.fast) as any
    const blend = (Fn as any)(() => {
      const packed = uvec4(0).toVar('vbaoPackedBlended') as any
      if (velocity !== null) packedHigh.assign(uvec4(0))
      const cell = ivec2(floor(screenCoordinate.xy) as any)
      const depths = gather({
        depthTiles: tilesDepth,
        aoTiles: tilesAo,
        normalTiles: tilesNormal,
        cell,
        fullSize,
      }).toVar('vbaoBlendDepths')
      const normals = tilesNormal.load(cell).toVar('vbaoBlendNormals')
      const thin = this.fast
        ? (vbaoTileThinFn as any)({ tile: depths }).toVar('vbaoBlendThin')
        : null
      ;(Loop as any)({ start: int(0), end: int(16), type: 'int', condition: '<' }, ({ i }: any) => {
        const half = blockPixel(i).toVar('vbaoBlendHalf')
        const z = (vbaoTileDepthDecodeFn as any)({ tile: depths, i: uint(i) }).toVar('vbaoBlendZ')
        // AO, and with history the count of frames in it.
        const access = vec2(1, 0).toVar('vbaoBlendAccess') as any
        If(z.greaterThan(float(0)), () => {
          const pixel = fullPixel(half).toVar('vbaoBlendPixel')
          const P = (vbaoPackedViewFn as any)({ pixel, depth: z, fullSize, proj: this.projection })
          const N = (vbaoTileNormalDecodeFn as any)({ tile: normals, i: uint(i) })
          const inputs = {
            place: uint(i),
            halfPixel: half,
            P: P.toVar('vbaoBlendP'),
            N: N.toVar('vbaoBlendN'),
            code: bitAnd(
              shiftRight(
                normals.element(shiftRight(i, uint(2))),
                uint(bitAnd(i, int(3))).mul(uint(8)),
              ),
              uint(255),
            ),
            ...(thin === null ? {} : { thin }),
            fullSize,
            proj: this.projection,
          }
          if (velocity === null) access.x.assign(blendFn(inputs))
          else {
            access.assign(
              (vbaoPackedMergeFn as any)({
                now: blendFn(inputs),
                old: historyAt(half, pixel, inputs.P, inputs.N),
              }),
            )
          }
        })
        if (velocity === null) storeUnit(packed, i, access.x)
        else {
          const word = uint(floor(access.x.clamp(0, 1).mul(4095).add(0.5)))
            .add(uint(access.y).shiftLeft(uint(12)))
            .shiftLeft(uint(bitAnd(i, int(1))).mul(uint(16)))
          const slot = shiftRight(bitAnd(i, int(7)) as any, uint(1)) as any
          If(i.lessThan(int(8)), () => {
            packed.element(slot).addAssign(word)
          }).Else(() => {
            packedHigh.element(slot).addAssign(word)
          })
        }
      })
      return packed
    })()
    this.blendMaterial.fragmentNode =
      velocity === null ? (outputStruct as any)(blend) : (outputStruct as any)(blend, packedHigh)

    const resolve = (Fn as any)(() => {
      const at = this.inline
        ? screenUV.mul((fullSize as any).sub((this.margin as any).mul(2)))
        : screenCoordinate.xy
      const pixel = floor(at as any)
        .add(this.margin)
        .toVar('vbaoPackedPixel')
      const p = pixelUv(pixel).toVar('vbaoPackedUv')
      const depth = sampleDepth(p, this.inline).toVar('vbaoPackedCenterDepth')
      const normal = (
        this.inline ? read(this.normalNode, p) : (this.normalNode as any).sample(p)
      ).rgb.toVar('vbaoPackedCenterNormal')
      const result = float(1).toVar('vbaoPackedResult')
      If(depth.lessThan(float(1)), () => {
        result.assign(
          ((velocity === null ? vbaoPackedUpsampleFn : vbaoPackedUpsampleHistoryFn) as any)({
            depthTiles: tilesDepth,
            ...(velocity === null
              ? { aoTiles: tilesBlend }
              : { aoTiles: tiles.low, highTiles: tiles.high }),
            normalTiles: tilesNormal,
            pixel,
            P: viewPosition(p, depth),
            N: normal.div(max(dot(normal, normal).sqrt(), float(1e-6))),
            fullSize,
            proj: this.projection,
          }),
        )
      })
      return result
    })()
    if (!this.inline) this.resolveMaterial.fragmentNode = vec4(resolve, 0, 0, 1)

    for (const material of this.materials()) {
      material.needsUpdate = true
    }
    return this.inline ? resolve : (this.outputTextureNode as unknown as Node)
  }

  private materials(): NodeMaterial[] {
    return [this.packMaterial, this.traceMaterial, this.blendMaterial, this.resolveMaterial]
  }

  dispose(): void {
    this.depthTiles.dispose()
    this.aoTiles.dispose()
    this.blendTiles.dispose()
    this.previousDepthTiles.dispose()
    for (const target of this.history) target.dispose()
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

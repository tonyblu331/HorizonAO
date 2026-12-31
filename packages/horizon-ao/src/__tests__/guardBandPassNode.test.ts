import {
  Group,
  OrthographicCamera,
  PerspectiveCamera,
  type RenderTarget,
  Scene,
  Vector2,
  Vector3,
} from 'three/webgpu'
import { float } from 'three/tsl'
import { describe, expect, it } from 'vitest'

import { GuardBandPassNode, VBAOPackedNode, estimateVbaoPackedBytes } from '../index'
import { guardBandMargin } from '../GuardBandPassNode'

const inputs = [float(1) as never, float(1) as never] as const
const W = 1280
const H = 720

/** Pixel a world point lands on, from the top left. */
function pixelOf(point: Vector3, camera: PerspectiveCamera, width: number, height: number) {
  const ndc = point.clone().project(camera)
  return new Vector2((ndc.x * 0.5 + 0.5) * width, (0.5 - ndc.y * 0.5) * height)
}

describe('guardBandMargin', () => {
  it('is whole tiles, and nothing when off', () => {
    expect(guardBandMargin(1920, 0)).toBe(0)
    expect(guardBandMargin(1920, 0.05)).toBe(96)
    expect(guardBandMargin(1080, 0.05)).toBe(56)
    expect(guardBandMargin(100, 0.001)).toBe(8)
  })
})

describe('GuardBandPassNode', () => {
  const cases: [string, (camera: PerspectiveCamera) => void][] = [
    ['a plain camera', () => {}],
    [
      'zoom and an aspect that is not the size',
      (c) => Object.assign(c, { zoom: 1.7, aspect: 1.5 }),
    ],
    [
      'a camera that shows part of a larger picture',
      (c) => c.setViewOffset(3000, 1700, 200, 90, 1500, 850),
    ],
    [
      'a camera inside a moved group',
      (c) => {
        const group = new Group()
        group.position.set(3, -1, 2)
        group.rotation.set(0.2, 0.4, 0)
        group.add(c)
      },
    ],
  ]
  it.each(cases)('keeps every screen pixel in place: %s', (_, change) => {
    const camera = new PerspectiveCamera(50, W / H, 0.1, 100)
    camera.position.set(1, 2, 5)
    camera.rotation.set(-0.2, 0.3, 0)
    change(camera)
    camera.updateProjectionMatrix()
    camera.updateWorldMatrix(true, false)
    const pass = new GuardBandPassNode(new Scene(), camera, 0.05)
    pass.setSize(W, H)
    const { width, height } = pass.renderTarget
    expect([width, height]).toEqual([W + 128, H + 80])
    for (const at of [
      new Vector3(0, 0, -4),
      new Vector3(1, -0.7, -6),
      new Vector3(-0.5, 0.4, -2),
    ]) {
      const point = at.applyMatrix4(camera.matrixWorld)
      const screen = pixelOf(point, camera, W, H)
      const wide = pixelOf(point, pass.camera as PerspectiveCamera, width, height)
      expect(wide.x - screen.x).toBeCloseTo(64, 3)
      expect(wide.y - screen.y).toBeCloseTo(40, 3)
    }
    pass.dispose()
  })

  it('refuses cameras it cannot widen', () => {
    expect(() => new GuardBandPassNode(new Scene(), new OrthographicCamera())).toThrow(
      /perspective/,
    )
  })
})

describe('VBAOPackedNode with a guard band', () => {
  const targets = (guardBand?: number) => {
    const node = new VBAOPackedNode(...inputs, new PerspectiveCamera(), guardBand === undefined ? {} : { guardBand })
    node.setSize(W, H)
    return node as unknown as Record<string, RenderTarget>
  }

  it('reads the margin but outputs the screen size', () => {
    const { depthTiles, output } = targets(0.05)
    expect([depthTiles?.width, depthTiles?.height]).toEqual([(W + 128) / 8, (H + 80) / 8])
    expect([output?.width, output?.height]).toEqual([W, H])
  })

  it('traces the screen and one ring of tiles', () => {
    const { aoTiles, blendTiles } = targets(0.05)
    for (const target of [aoTiles, blendTiles]) {
      expect(target?.scissorTest).toBe(true)
      expect(target?.scissor.toArray()).toEqual([7, 4, W / 8 + 2, H / 8 + 2])
    }
  })

  it('changes nothing when off', () => {
    const { aoTiles, depthTiles } = targets()
    expect(aoTiles?.scissorTest).toBe(false)
    expect(depthTiles?.width).toBe(W / 8)
    expect(estimateVbaoPackedBytes(W, H, 0)).toBe(estimateVbaoPackedBytes(W, H))
  })

  it('counts the margin in its memory', () => {
    const { depthTiles } = targets(0.05)
    const tiles = (depthTiles?.width ?? 0) * (depthTiles?.height ?? 0)
    expect(estimateVbaoPackedBytes(W, H, 0.05)).toBe(tiles * 64 + W * H)
  })
})

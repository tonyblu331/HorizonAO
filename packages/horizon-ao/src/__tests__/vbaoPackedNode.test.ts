import { OrthographicCamera, PerspectiveCamera } from 'three/webgpu'
import { float } from 'three/tsl'
import { describe, expect, it } from 'vitest'

import { VBAONode } from '../VBAONode'
import { VBAOPackedNode, estimateVbaoDefaultBytes, estimateVbaoPackedBytes } from '../VBAOPackedNode'
import nodeSource from '../VBAOPackedNode.ts?raw'

const inputs = [float(1) as never, float(1) as never] as const

describe('VBAOPackedNode', () => {
  it.each([
    [1280, 720],
    [1920, 1080],
    [2560, 1440],
    [1179, 2556],
  ])('holds less memory than the default path at %ix%i', (width, height) => {
    expect(estimateVbaoPackedBytes(width, height)).toBeLessThan(
      estimateVbaoDefaultBytes(width, height),
    )
  })

  it('matches the render targets it really allocates', () => {
    const node = new VBAOPackedNode(...inputs, new PerspectiveCamera())
    node.setSize(1920, 1080)
    const { depthTiles, aoTiles, output } = node as unknown as Record<
      string,
      { width: number; height: number }
    >
    const bytes = [
      [depthTiles, 16],
      [aoTiles, 16],
      [output, 2],
    ].reduce((sum, [target, size]) => {
      const { width, height } = target as { width: number; height: number }
      return sum + width * height * (size as number)
    }, 0)
    expect(bytes).toBe(estimateVbaoPackedBytes(1920, 1080))
    expect(nodeSource.match(/new RenderTarget\(/g)).toHaveLength(2)
    node.dispose()
  })

  it('shares defaults and clamps with VBAONode', () => {
    const camera = new PerspectiveCamera()
    const packed = new VBAOPackedNode(...inputs, camera, { radius: 99 })
    const standard = new VBAONode(...inputs, camera, { radius: 99 })
    for (const key of ['radius', 'thickness', 'strength', 'contrast'] as const) {
      expect(packed[key].value).toBe(standard[key].value)
    }
  })

  it('refuses cameras it cannot rebuild positions for', () => {
    expect(() => new VBAOPackedNode(...inputs, new OrthographicCamera())).toThrow(/perspective/)
  })
})

describe('4x4 rotation blend', () => {
  // The resolve weighs each half-res pixel by a flat-topped tent of half width 2.5.
  // Pixels four apart share a rotation, so their weights must add up to the same total.
  const weigh = (offset: number, halfWidth: number) =>
    [0, 1, 2, 3].map((turn) => {
      let sum = 0
      for (let i = -8; i <= 8; i += 1) {
        if (((i % 4) + 4) % 4 !== turn) continue
        sum += Math.max(0, Math.min(1, halfWidth - Math.abs(i - offset)))
      }
      return sum
    })

  it.each([-0.25, 0.25, 0.1, 0.5])('gives every rotation the same say at offset %f', (offset) => {
    for (const sum of weigh(offset, 2.5)) expect(sum).toBeCloseTo(1, 12)
  })

  it('would not at half width 2', () => {
    const sums = weigh(0.25, 2)
    expect(Math.max(...sums) - Math.min(...sums)).toBeGreaterThan(0.1)
  })
})

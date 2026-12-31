import { OrthographicCamera, PerspectiveCamera, type RenderTarget } from 'three/webgpu'
import { float } from 'three/tsl'
import { describe, expect, it } from 'vitest'

import {
  VBAONode,
  VBAOPackedNode,
  estimateVbaoDefaultBytes,
  estimateVbaoPackedBytes,
} from '../index'
import nodeSource from '../VBAOPackedNode.ts?raw'
import kernelSource from '../vbaoPackedKernel.ts?raw'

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
    const { depthTiles, aoTiles, blendTiles, output } = node as unknown as Record<
      string,
      RenderTarget
    >
    const bytes = [
      [depthTiles, 16],
      [aoTiles, 16],
      [blendTiles, 16],
      [output, 1],
    ].reduce((sum, [target, size]) => {
      const { width, height, textures } = target as RenderTarget
      return sum + width * height * textures.length * (size as number)
    }, 0)
    expect(bytes).toBe(estimateVbaoPackedBytes(1920, 1080))
    expect(nodeSource.match(/new RenderTarget\(/g)).toHaveLength(2)
    node.dispose()
  })

  it('shares defaults and clamps with VBAONode', () => {
    const camera = new PerspectiveCamera()
    const packed = new VBAOPackedNode(...inputs, camera, { radius: 99 })
    const standard = new VBAONode(...inputs, camera, { radius: 99 })
    for (const key of ['radius', 'thickness', 'strength'] as const) {
      expect(packed[key].value).toBe(standard[key].value)
    }
  })

  it('applies no contrast curve unless asked', () => {
    const camera = new PerspectiveCamera()
    const contrast = (options?: object) =>
      new VBAOPackedNode(...inputs, camera, options).contrast.value
    expect(contrast()).toBe(1)
    expect(contrast({ advanced: { thickness: 0.2 } })).toBe(1)
    expect(contrast({ advanced: { contrast: 1.8 } })).toBe(1.8)
    expect(contrast({ contrast: 1.5 })).toBe(1.5)
  })

  it('refuses cameras it cannot rebuild positions for', () => {
    expect(() => new VBAOPackedNode(...inputs, new OrthographicCamera())).toThrow(/perspective/)
  })
})

describe('rotation blend', () => {
  // Rotations repeat every four half-res pixels. Any window that does not give each one the
  // same total weight favors some directions.
  it('gives every rotation the same weight', () => {
    const blend = kernelSource.slice(kernelSource.indexOf('fn vbaoPackedBlend('))
    const before = Number(blend.match(/let first = middle - (\d+);/)?.[1])
    const after = Number(blend.match(/min\(min\(corner \+ 3, middle \+ (\d+)\)/)?.[1])
    const [, border, rim] =
      blend.match(/select\(1\.0, ([\d.]+), abs\(x - middle\.x\) == (\d+)\)/) ?? []
    expect(blend).toContain(`select(1.0, ${border}, abs(y - middle.y) == ${rim})`)
    expect([before, after]).toEqual([2, 2])
    for (const middle of [0, 1, 6, 11]) {
      const weight = [0, 0, 0, 0]
      for (let i = middle - before; i <= middle + after; i += 1) {
        const share = Math.abs(i - middle) === Number(rim) ? Number(border) : 1
        weight[((i % 4) + 4) % 4] = (weight[((i % 4) + 4) % 4] ?? 0) + share
      }
      expect(weight).toEqual([1, 1, 1, 1])
    }
  })
})

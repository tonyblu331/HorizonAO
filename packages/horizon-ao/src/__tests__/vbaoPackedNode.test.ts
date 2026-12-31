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

describe('4x4 rotation blend', () => {
  // Rotations repeat every four half-res pixels, so the window must be exactly four wide.
  // Any other width gives some directions more say than others.
  it('reads every rotation once', () => {
    const blend = kernelSource.slice(kernelSource.indexOf('fn vbaoPackedBlend('))
    const last = Number(blend.match(/min\(min\(corner \+ 3, first \+ (\d+)\)/)?.[1])
    for (const first of [-1, 0, 6, 11]) {
      const seen = new Set<number>()
      for (let i = first; i <= first + last; i += 1) seen.add(((i % 4) + 4) % 4)
      expect(last + 1).toBe(4)
      expect(seen.size).toBe(4)
    }
  })
})

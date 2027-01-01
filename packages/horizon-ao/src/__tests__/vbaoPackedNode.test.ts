import {
  type Matrix4,
  OrthographicCamera,
  PerspectiveCamera,
  type RenderTarget,
  type Vector2,
} from 'three/webgpu'
import { float } from 'three/tsl'
import { describe, expect, it } from 'vitest'

import {
  VBAONode,
  VBAOPackedNode,
  estimateVbaoDefaultBytes,
  estimateVbaoPackedBytes,
} from '../index'
import nodeSource from '../VBAOPackedNode.ts?raw'
import { vbaoPackedBlendSource, vbaoPackedTraceSource } from '../vbaoPackedKernel'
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

describe('fade', () => {
  const make = (fade?: number) =>
    new VBAOPackedNode(...inputs, new PerspectiveCamera(), fade === undefined ? {} : { fade })

  it('is off by default and stays between 0 and 1', () => {
    expect([undefined, 0, 0.5, 1, 7, -1].map((f) => make(f).fade.value)).toEqual([
      0, 0, 0.5, 1, 1, 0,
    ])
  })

  it('weighs only sectors no nearer sample has covered', () => {
    expect(kernelSource).toContain('countOneBits(mask & ~before)) * (1.0 - fade *')
  })
})

describe('inline', () => {
  const make = (inline: boolean) =>
    new VBAOPackedNode(...inputs, new PerspectiveCamera(), inline ? { inline } : {})

  it('makes no full-size texture and has half the memory', () => {
    const node = make(true)
    node.setSize(1920, 1080)
    const { output, blendTiles } = node as unknown as Record<string, RenderTarget>
    expect(output?.width).toBe(1)
    expect(blendTiles?.width).toBe(240)
    expect(estimateVbaoPackedBytes(1920, 1080, 0, false, true)).toBe(240 * 135 * 16 * 4)
  })

  it('skips the last draw', () => {
    const draws = [false, true].map((inline) => {
      let count = 0
      const renderer = new Proxy({} as Record<string | symbol, unknown>, {
        get: (held, key) => {
          if (key === 'render') return () => void (count += 1)
          if (key === 'getDrawingBufferSize') return (size: Vector2) => size.set(64, 64)
          return key in held ? held[key] : () => null
        },
      })
      make(inline).updateBefore({ renderer } as never)
      return count
    })
    expect(draws).toEqual([4, 3])
  })

  it('says so when asked for the texture', () => {
    expect(() => make(true).getTextureNode()).toThrow(/inline makes no AO texture/)
    expect(make(false).getTextureNode()).toBeDefined()
  })
})

describe('history', () => {
  const sizes = { width: 1920, height: 1080 }
  const make = (velocity?: never) => {
    const node = new VBAOPackedNode(
      float(1) as never,
      float(1) as never,
      new PerspectiveCamera(),
      velocity === undefined ? {} : { velocity },
    )
    node.setSize(sizes.width, sizes.height)
    return node as unknown as {
      history: RenderTarget[]
      blendTiles: RenderTarget
      depthTiles: RenderTarget
      previousDepthTiles: RenderTarget
      historyReady: { value: number }
      startHistoryFrame: () => void
      resetHistory: () => void
      setSize: (width: number, height: number) => void
      dispose: () => void
    }
  }

  it('is off without a velocity texture and then holds nothing', () => {
    const node = make()
    expect(node.history.map((t) => t.width)).toEqual([1, 1])
    expect(node.previousDepthTiles.width).toBe(1)
    expect(node.blendTiles.width).toBe(240)
  })

  it('takes no more memory than the default path', () => {
    const node = make(float(0) as never)
    expect(node.blendTiles.width).toBe(1)
    expect(node.history.map((t) => t.textures.length)).toEqual([2, 2])
    const bytes = estimateVbaoPackedBytes(sizes.width, sizes.height, 0, true)
    expect(bytes).toBe(240 * 135 * 16 * 8 + sizes.width * sizes.height)
    expect(bytes).toBeLessThanOrEqual(estimateVbaoDefaultBytes(sizes.width, sizes.height))
  })

  it('swaps its targets each frame', () => {
    const node = make(float(0) as never)
    const [a, b] = node.history
    const { depthTiles, previousDepthTiles } = node
    node.startHistoryFrame()
    expect(node.history).toEqual([b, a])
    expect(node.depthTiles).toBe(previousDepthTiles)
    expect(node.previousDepthTiles).toBe(depthTiles)
  })

  it('forgets on a new size and on request, but not otherwise', () => {
    const node = make(float(0) as never)
    node.historyReady.value = 1
    node.setSize(sizes.width, sizes.height)
    expect(node.historyReady.value).toBe(1)
    node.setSize(1280, 720)
    expect(node.historyReady.value).toBe(0)
    node.historyReady.value = 1
    node.resetHistory()
    expect(node.historyReady.value).toBe(0)
  })

  it('reads the camera after the scene pass has moved it', () => {
    const camera = new PerspectiveCamera()
    const velocity = float(0) as never
    const node = new VBAOPackedNode(float(1) as never, float(1) as never, camera, { velocity })
    const { toPrevious } = node as unknown as { toPrevious: { value: Matrix4 } }
    let draws = 0
    // Stands in for a renderer whose scene pass runs during the first draw of a frame.
    const renderer = new Proxy({} as Record<string | symbol, unknown>, {
      get: (held, key) => {
        if (key === 'render') {
          return () => {
            if (draws++ % 4 !== 0) return
            camera.position.x += 1
            camera.updateMatrixWorld()
          }
        }
        if (key === 'getDrawingBufferSize') return (size: Vector2) => size.set(64, 64)
        return key in held ? held[key] : () => null
      },
    })
    const frame = { renderer } as never
    node.updateBefore(frame)
    node.updateBefore(frame)
    expect(draws).toBe(8)
    expect(toPrevious.value.elements[12]).toBeCloseTo(1)
  })

  it('keeps little history where a change in AO is real', () => {
    const merge = kernelSource.slice(kernelSource.indexOf('fn vbaoPackedHistory('))
    expect(merge).toContain('shift < 0.05 || own > ${HISTORY_STILL[0]}')
    expect(Number(kernelSource.match(/const HISTORY_BRIEF = (\d+)/)?.[1])).toBe(1)
    // Both sides leave the projection's offset out, so TAA jitter is not taken for motion.
    expect(nodeSource).toContain('mul((this.projection as any).xy)')
    expect(nodeSource).toContain('mul((this.previousProjection as any).xy)')
  })

  it('gives each frame count four bits beside twelve bits of AO', () => {
    const frames = Number(kernelSource.match(/const HISTORY_FRAMES = (\d+)/)?.[1])
    expect(frames).toBeGreaterThan(1)
    expect(frames).toBeLessThanOrEqual(15)
  })
})

describe('rotation blend', () => {
  // Rotations repeat every four half-res pixels. Any window that does not give each one the
  // same total weight favors some directions.
  it.each([
    ['default', false, 2, 16],
    ['fast', true, 4, 8],
    ['fast, thin tile', true, 2, 16],
  ] as const)('gives every traced rotation the same weight, %s', (_, fast, reach, kinds) => {
    const code = vbaoPackedBlendSource(false, fast)
    expect(code).toContain(`let reach = ${fast ? 'select(4, 2, thin)' : 2};`)
    expect(code).toContain('let size = u32(2 * reach + 1);')
    expect(code).toContain('let rim = u32(2 * reach - 1);')
    const size = 2 * reach + 1
    const rim = 2 * reach - 1
    const [, border] = code.match(/select\(1\.0, ([\d.]+), \(y & rim\) == 0u\)/) ?? []
    expect(code).toContain(`select(1.0, ${border}, (x & rim) == 0u)`)
    const share = (i: number) => ((i & rim) === 0 ? Number(border) : 1)
    const sparse = kinds === 8
    for (const [midX, midY] of [
      [0, 0],
      [1, 0],
      [6, 3],
      [11, 9],
    ] as const) {
      const weight = new Map<string, number>()
      const firstX = midX - reach
      const firstY = midY - reach
      for (let y = 0; y < size; y += 1) {
        for (let x = sparse ? (y + firstX + firstY) & 1 : 0; x < size; x += sparse ? 2 : 1) {
          const key = `${(firstX + x) & 3},${(firstY + y) & 3}`
          weight.set(key, (weight.get(key) ?? 0) + share(x) * share(y))
        }
      }
      expect([...weight.values()]).toEqual(Array(kinds).fill(sparse ? 4 : 1))
    }
  })
})

describe('fast', () => {
  const make = (fast?: boolean) =>
    new VBAOPackedNode(...inputs, new PerspectiveCamera(), fast === undefined ? {} : { fast })

  it('is off by default', () => {
    expect([make().fast, make(true).fast]).toEqual([false, true])
  })

  it('takes no more memory', () => {
    const widths = [false, true].map((fast) => {
      const node = make(fast)
      node.setSize(1920, 1080)
      const { aoTiles, blendTiles } = node as unknown as Record<string, RenderTarget>
      return [aoTiles?.width, blendTiles?.width]
    })
    expect(widths[1]).toEqual(widths[0])
  })

  it('only looks for thin tiles when on', () => {
    expect(vbaoPackedBlendSource(false, false)).not.toContain('thin')
    expect(vbaoPackedBlendSource(false, true)).toContain('if (thin && ao == 0.0) { continue; }')
  })

  it('spends more directions only where no history steadies it', () => {
    const steady = vbaoPackedTraceSource(false, true, true)
    const history = vbaoPackedTraceSource(false, true, false)
    expect(steady).toContain('let slices = 2;')
    expect(steady).toContain('let steps = select(8, 10, thin);')
    expect(history).toContain('let slices = select(1, 2, thin);')
    expect(history).toContain('let steps = select(12, 10, thin);')
    expect(steady).toContain('thickness * select(1.5, 1.0, thin)')
    expect(history).not.toContain('thickness * select(')
    expect(vbaoPackedTraceSource(false, false, true)).toBe(
      vbaoPackedTraceSource(false, false, false),
    )
    expect(nodeSource).toContain('const steady = this.velocityNode === null')
  })

  it('traces the half of the 4x4 pattern whose rotations are 0 to 7', () => {
    const [low, high] = (kernelSource.match(/let order = vec2<u32>\((\w+)u, (\w+)u\)/) ?? [])
      .slice(1)
      .map(Number) as [number, number]
    const even: number[] = []
    for (let i = 0; i < 16; i += 1) {
      const turn = ((i < 8 ? low : high) >>> (4 * (i & 7))) & 15
      if (((i & 3) + (i >> 2)) % 2 === 0) even.push(turn)
    }
    expect(even.sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4, 5, 6, 7])
  })
})

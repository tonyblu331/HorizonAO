import { it, expect } from 'vitest'
import { readBudget, traceOffsets } from '../vbaoDepthTrace'
import { hits, solvePatch, regionalPlan, certify, type Sphere } from '../vbaoRegionalVisibility'
import type { Vec3 } from '../vec3Math'

it('accounts for center depth, repeated texels and cross-lane staging', () => {
  for (const radius of [0, 8, 24, 64, 128]) {
    const stats = readBudget(traceOffsets(radius))
    console.log({ radius, ...stats })
    expect(stats.direct).toBe(65 * 4096)
    expect(stats.previous).toBeGreaterThanOrEqual(stats.unique)
    expect(stats.previous).toBeLessThanOrEqual(stats.direct - stats.center)
    expect(stats.shared).toBeLessThanOrEqual(stats.direct - stats.center)
    if (!radius) expect([stats.shared, stats.previous, stats.unique]).toEqual([4096, 4096, 4096])
  }
  expect(() => traceOffsets(-1)).toThrow()
  expect(() => readBudget(new Int32Array(1))).toThrow()
})

it('refines tangencies and respects the finite segment', () => {
  for (const mode of ['ball', 'square'] as const) {
    const s: Sphere = { center: [0, 0, 1.25], radius: 0.25 }
    expect(certify(0, [0, 0, 1], s, mode)).toBe('refine')
    expect(certify(0.1, [0, 0, 0.5], s, mode)).toBe('clear')
    expect(certify(0.1, [0, 0, 2], s, mode)).toBe('blocked')
    expect(certify(0.1, [0, 0, 0], s, mode)).toBe('clear')
  }
})

// Equal-area projected disk. One unresolved direction carries 1/32 of
// this discrete estimator, independent of continuous AO quadrature error.
const directions = Array.from({ length: 32 }, (_, i): Vec3 => {
  const r = Math.sqrt((i + 0.5) / 32),
    a = i * Math.PI * (3 - Math.sqrt(5))
  return [r * Math.cos(a), r * Math.sin(a), Math.sqrt(1 - r * r)]
})
const scenes: Record<string, Sphere[]> = {
  contact: [{ center: [0.055, 0.005, 0.06], radius: 0.05 }],
  thin: Array.from({ length: 9 }, (_, i) => ({
    center: [0.08, (i - 4) * 0.04, 0.16],
    radius: 0.021,
  })),
  distant: [{ center: [0.1, 0.2, 0.75], radius: 0.28 }],
  mixed: Array.from({ length: 16 }, (_, i) => ({
    center: [Math.cos(i) * 0.26, Math.sin(i) * 0.26, 0.05 + i * 0.04],
    radius: 0.09,
  })),
}
for (const h of [0.01, 0.04, 0.12]) {
  it(`checks both bounds against 8x8 independent receivers at extent ${h}`, () => {
    const receivers = Array.from(
      { length: 64 },
      (_, i): Vec3 => [h * ((2 * (i % 8)) / 7 - 1), h * ((2 * Math.floor(i / 8)) / 7 - 1), 0],
    )
    for (const [scene, spheres] of Object.entries(scenes)) {
      let naive = 0,
        wrong = 0
      const split = { 2: [0, 0] as [number, number], 4: [0, 0] as [number, number] }
      const totals = { ball: { shared: 0, work: 0 }, square: { shared: 0, work: 0 } }
      for (const end of directions) {
        const center = spheres.some((s) => hits([0, 0, 0], end, s))
        const truth = receivers.map((p) =>
          spheres.some((s) => {
            naive++
            return hits(p, end, s)
          }),
        )
        wrong += truth.filter((hit) => hit !== center).length
        for (const leaf of [2, 4] as const) {
          const child = solvePatch(h, end, spheres, leaf)
          expect(child.decisions).toEqual(truth)
          split[leaf][0] += child.checks
          split[leaf][1] += child.tests
        }
        for (const mode of ['ball', 'square'] as const) {
          const plan = regionalPlan(h, end, spheres, mode)
          const t = totals[mode]
          t.work += plan.checks
          if (plan.state !== 'refine') t.shared++
          const predicted = receivers.map(
            (p) =>
              plan.state === 'blocked' ||
              plan.pending.some((s) => {
                t.work++
                return hits(p, end, s)
              }),
          )
          expect(predicted).toEqual(truth)
        }
      }
      expect(totals.square.shared).toBeGreaterThanOrEqual(totals.ball.shared)
      console.log(JSON.stringify({ h, scene, naive, wrong, ...totals, split }))
    }
  })
}

it('keeps certificates valid under bounded origin and endpoint perturbations', () => {
  const coverage: number[] = []
  for (const drift of [0, 0.005, 0.02, 0.1]) {
    let certified = 0
    for (const end of directions)
      for (const s of Object.values(scenes).flat()) {
        const verdict = certify(0.01, end, s, 'square', drift)
        if (verdict === 'refine') continue
        certified++
        for (const sign of [-1, 1])
          for (const x of [-0.01, 0, 0.01])
            for (const y of [-0.01, 0, 0.01]) {
              const p: Vec3 = [x, y, sign * drift * 0.5]
              const ray: Vec3 = [end[0] - sign * drift * 0.5, end[1], end[2]]
              if (hits(p, ray, s) !== (verdict === 'blocked'))
                throw new Error('Unsound drift bound')
            }
      }
    coverage.push(certified)
  }
  console.log({ coverage })
  expect(coverage[0]).toBeGreaterThan(coverage[3]!)
  expect([...coverage].sort((a, b) => b - a)).toEqual(coverage)
})

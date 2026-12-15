import { expect, it } from 'vitest'
import { cosinePlanes, cosinePlaneWgsl } from '../vbaoCosinePlanes'
import { applyResolve, COSINE_WEIGHTS, COSINE_WEIGHT_TOTAL } from '../vbaoKernelAblation'
import { countOneBits } from '../vbaoRuntimeFaithfulReference'

for (const count of [5, 6, 7] as const) {
  const resolve = (mask: number) => {
    let sum = 0
    for (const [weight, bits] of cosinePlanes[count]) sum += weight * countOneBits(mask & bits)
    return 1 - sum / 4096
  }

  it(`preserves symmetry, normalization and monotonicity with ${count} planes`, () => {
    expect(cosinePlaneWgsl(count).match(/countOneBits/g)).toHaveLength(count)
    expect(resolve(0)).toBe(1)
    expect(resolve(0xffff)).toBe(0.5)
    expect(resolve(0xffffffff)).toBe(0)
    for (let k = 0; k < 16; k++) {
      expect(resolve(1 << k)).toBe(resolve(1 << (31 - k)))
      if (k) expect(resolve(1 << k)).toBeLessThanOrEqual(resolve(1 << (k - 1)))
    }
  })

  it(`bounds every possible mask with ${count} planes`, () => {
    // A sum of independent signed errors is maximized by selecting all
    // positive terms. Its minimum selects the complementary subset.
    let witness = 0
    let bound = 0
    for (const [k, weight] of COSINE_WEIGHTS.entries()) {
      const delta = weight / COSINE_WEIGHT_TOTAL - (1 - resolve(1 << k))
      if (delta > 0) {
        witness |= 1 << k
        bound += delta
      }
    }
    const error = (mask: number) => resolve(mask) - applyResolve(mask, 'cosineWeighted')
    expect(error(witness)).toBeCloseTo(bound, 13)
    expect(error(~witness)).toBeCloseTo(-bound, 13)
    expect(bound).toBeCloseTo({ 5: 0.003470524, 6: 0.001243341, 7: 0.001027771 }[count], 9)
    if (count >= 6) expect(bound).toBeLessThan(0.5 / 255)

    for (let i = 0; i <= 0xffff; i++) {
      if (Math.abs(error(i)) > bound + 1e-14 || Math.abs(error(i << 16)) > bound + 1e-14)
        throw new Error(`half-mask mismatch at ${i}`)
    }
  })
}

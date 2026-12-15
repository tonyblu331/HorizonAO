import { sampleVbaoPhaseChannels, VBAO_PHASE_STRIDE } from '../src/vbaoSampling'
import { VBAO_QUALITY_TIERS } from '../src/vbaoConstants'

// Phase zero, square pixels, fixed projected radius. Reproduce the UNORM
// atlas, not the separate decorrelated step helper. Offsets are signed i16s.
export function traceOffsets(radius: number) {
  if (!Number.isFinite(radius) || radius < 0 || radius > 32767)
    throw new RangeError('Invalid projected radius')
  const { slices, samples } = VBAO_QUALITY_TIERS.quality
  const offsets = new Int32Array(64 * 64 * slices * 2 * samples)
  const unorm = (v: number) => Math.min(254, Math.floor(v * 255)) / 255
  for (let pixel = 0; pixel < 4096; pixel++) {
    const at = (i: number, j: number) =>
      sampleVbaoPhaseChannels({
        pixel: [pixel % 64, pixel >> 6],
        phaseIndex: i * VBAO_PHASE_STRIDE + j,
      })
    for (let i = 0; i < slices; i++) {
      const angle = (Math.PI * (i + unorm(at(i, 0).rotation))) / slices
      for (let j = 0; j < samples; j++) {
        const r = radius * ((j + unorm(at(i, j).radialJitter)) / samples) ** 2
        for (const side of [0, 1]) {
          const d = side ? -r : r
          const x = Math.floor(0.5 + d * Math.cos(angle))
          const y = Math.floor(0.5 + d * Math.sin(angle))
          offsets[((pixel * slices + i) * 2 + side) * samples + j] = (x & 65535) | (y << 16)
        }
      }
    }
  }
  return offsets
}

// Interior 8x8 groups. Charge one center read per lane in every path.
// Cached depths must still be reconstructed at each original continuous UV.
export function readBudget(offsets: Int32Array) {
  const { slices, samples } = VBAO_QUALITY_TIERS.quality
  const stride = slices * 2 * samples
  if (offsets.length !== 4096 * stride) throw new RangeError('Expected one quality atlas tile')
  let direct = 0,
    previous = 0,
    shared = 0,
    unique = 0,
    center = 0
  for (let p = 0; p < 4096; p++) {
    const seen = new Set([0])
    let last = 0
    for (let j = 0; j < stride; j++) {
      const v = offsets[p * stride + j]!
      if (j % samples === 0) last = 0
      if (v !== last) previous++
      if (v === 0) center++
      last = v
      const x = (p & 7) + ((v << 16) >> 16),
        y = ((p >> 6) & 7) + (v >> 16)
      if (x < 0 || x >= 8 || y < 0 || y >= 8) shared++
      seen.add(v)
    }
    direct += stride + 1
    previous++
    shared++
    unique += seen.size
  }
  return { direct, previous, shared, unique, center }
}

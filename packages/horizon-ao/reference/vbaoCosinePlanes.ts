// Research only. Each sector receives the sum of the coefficients of the
// planes covering it. Unlike binary digits, the coefficients are fitted.
export const cosinePlanes = {
  5: [
    [25, 0x7c93c93e],
    [33, 0x1b73ced8],
    [43, 0xd71ff8eb],
    [55, 0x0efc3f70],
    [62, 0x21eff784],
  ],
  6: [
    [10, 0x14abd528],
    [18, 0x4c5ffa32],
    [39, 0xa3dbdbc5],
    [44, 0x1eeff778],
    [48, 0x337c3ecc],
    [51, 0x4db7edb2],
  ],
  7: [
    [12, 0x2b700ed4],
    [15, 0x7e6c367e],
    [18, 0x5967e69a],
    [20, 0x20042004],
    [36, 0x42dbdb42],
    [40, 0xa5bffda5],
    [68, 0x1ffffff8],
  ],
} as const

export function cosinePlaneWgsl(count: keyof typeof cosinePlanes): string {
  const terms = cosinePlanes[count].map(
    ([weight, bits]) => `${weight}u * countOneBits(mask & 0x${bits.toString(16)}u)`,
  )
  return `fn resolvePlanes${count}(mask: u32) -> f32 {
  let covered = ${terms.join(' +\n    ')};
  return 1.0 - f32(covered) * (1.0 / 4096.0);
}`
}

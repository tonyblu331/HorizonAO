import { abs, float, floor, int, max, vec2 } from 'three/tsl'

// All receivers in an 8x8 tile probe the same center and four offsets.
// Device depth is affine across a projected plane. A second difference
// rejects constant slopes. Five probes per pixel even when cache hits.
export function schedule(variant, uv, size, sampleDepth, camera, radius, slices, steps) {
  if (!variant.startsWith('coreAdaptive')) return { slices, steps, detail: null }
  const center = floor(uv.mul(size).div(8)).mul(8).add(4.5).div(size)
  const d = sampleDepth(center).toVar()
  const near = float(camera.near),
    far = float(camera.far)
  const inverseRange = near.reciprocal().sub(far.reciprocal())
  const z = near.reciprocal().sub(d.mul(inverseRange)).reciprocal()
  const offset = radius
    .mul(camera.projectionMatrix.elements[5] * 0.22)
    .mul(size.y)
    .div(z)
    .round()
    .clamp(4, 48)
  const residual = (axis) => {
    const v = axis.mul(offset).div(size)
    return abs(
      sampleDepth(center.add(v))
        .add(sampleDepth(center.sub(v)))
        .sub(d.mul(2)),
    )
  }
  const detail = max(residual(vec2(1, 0)), residual(vec2(0, 1)))
    .mul(inverseRange)
    .mul(z)
    .mul(z)
    .greaterThan(radius.mul(0.055))
    .toVar()
  const deep = variant === 'coreAdaptiveDeep'
  return {
    slices: detail.select(int(deep ? 2 : 4), int(deep ? 1 : 2)),
    steps: deep ? int(8) : detail.select(int(8), int(4)),
    detail,
  }
}

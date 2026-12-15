import { dot3, sub3, scale3, type Vec3 } from './vec3Math'

// Local tangent frame. The receiver patch is [-h,h]^2 at z=0. Each
// direction is a shared segment from the origin to 'end' (includes range).
export interface Sphere {
  center: Vec3
  radius: number
}
export type Bound = 'ball' | 'square'

function residual(center: Vec3, end: Vec3) {
  const length2 = dot3(end, end)
  const t = length2 === 0 ? 0 : Math.min(1, Math.max(0, dot3(center, end) / length2))
  return sub3(center, scale3(end, t))
}

export function hits(p: Vec3, end: Vec3, s: Sphere) {
  const r = residual(sub3(s.center, p), end)
  return dot3(r, r) <= s.radius * s.radius
}

// Unit-scale research fixtures. Guard near tangencies by refining.
// drift bounds the maximum deviation of ANY point of a lane segment
// from its nominal translate. Origin error + endpoint-vector error suffices.
export function certify(h: number, end: Vec3, s: Sphere, mode: Bound, drift = 0) {
  if (!(h >= 0 && s.radius >= 0 && drift >= 0)) throw new RangeError('Negative extent')
  const r = residual(s.center, end)
  const d2 = dot3(r, r)
  const outer = s.radius + drift,
    inner = s.radius - drift
  const eps = 1e-12
  if (mode === 'ball') {
    const d = Math.sqrt(d2)
    const reach = Math.SQRT2 * h
    if (d > outer + reach + eps) return 'clear'
    if (d + reach < inner - eps) return 'blocked'
  } else {
    // Project the translated segment onto r. The closest center point
    // maximizes this projection even if clamped to an endpoint.
    const support = h * (Math.abs(r[0]) + Math.abs(r[1]))
    const gap = d2 - support - eps
    if (gap > 0 && gap * gap > outer * outer * d2) return 'clear'
    // A single segment parameter lies in the sphere for every receiver.
    if (inner > 0 && d2 + 2 * support + 2 * h * h < inner * inner - eps) return 'blocked'
  }
  return 'refine'
}

// Only unresolved proxies need per-receiver tests. Any common blocker wins.
export function regionalPlan(h: number, end: Vec3, spheres: readonly Sphere[], mode: Bound) {
  const pending: Sphere[] = []
  let checks = 0
  for (const s of spheres) {
    checks++
    const state = certify(h, end, s, mode)
    if (state === 'blocked') return { state, checks, pending: [] }
    if (state === 'refine') pending.push(s)
  }
  return { state: pending.length ? 'refine' : 'clear', checks, pending } as const
}

// Evaluate one direction on 8x8 receivers. Descend only on ambiguous
// groups, passing just the undecided proxies into child coordinates.
export function solvePatch(h: number, end: Vec3, spheres: readonly Sphere[], leaf: 2 | 4 | 8) {
  const decisions = Array.from({ length: 64 }, () => false)
  let checks = 0,
    tests = 0
  const step = (2 * h) / 7
  function visit(x: number, y: number, n: number, local: readonly Sphere[]) {
    const plan = regionalPlan((step * (n - 1)) / 2, end, local, 'square')
    checks += plan.checks
    if (plan.state === 'refine' && n > leaf) {
      for (const dx of [0, n / 2])
        for (const dy of [0, n / 2]) {
          const shift: Vec3 = [step * (dx - n / 4), step * (dy - n / 4), 0]
          visit(
            x + dx,
            y + dy,
            n / 2,
            plan.pending.map((s) => ({ center: sub3(s.center, shift), radius: s.radius })),
          )
        }
      return
    }
    for (let j = 0; j < n; j++)
      for (let i = 0; i < n; i++) {
        const p: Vec3 = [step * (i - (n - 1) / 2), step * (j - (n - 1) / 2), 0]
        decisions[(y + j) * 8 + x + i] =
          plan.state === 'blocked' ||
          plan.pending.some((s) => {
            tests++
            return hits(p, end, s)
          })
      }
  }
  visit(0, 0, 8, spheres)
  return { decisions, checks, tests }
}

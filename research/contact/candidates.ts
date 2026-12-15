import { wgslFn } from 'three/tsl'
import { cosinePlaneWgsl } from '../../packages/horizon-ao/reference/vbaoCosinePlanes'
export const six = wgslFn(cosinePlaneWgsl(6))
export const area =
  wgslFn(`fn projectedArea(D:vec3<f32>, V:vec3<f32>, S:vec3<f32>, sg:f32,cg:f32)->f32 {
  let g=atan2(sg,cg);
  let t=clamp(atan2(dot(D,S),dot(D,V)),g-1.57079632679,g+1.57079632679);
  let a=sin(t);
  let mass=0.5*sign(t)*(cg*a*a+sg*(t-a*cos(t)));
  let total=max(cg+g*sg,0.00001);
  return clamp((mass+0.5*(total-1.57079632679*sg))/total,0.0,1.0);
}`)

import {
  projectedAreaKernel,
  uniformResolve,
} from '../../packages/horizon-ao/src/vbaoProjectedArea'
export function experiment(variant) {
  if (variant.startsWith('core')) return projectedAreaKernel
  const kernel = {}
  if (variant.startsWith('area')) {
    kernel.resolve = uniformResolve
    kernel.slice = (sg, cg, len) => {
      const slice = projectedAreaKernel.slice(sg, cg, len)
      return variant.includes('Fast') ? slice : { ...slice, measure: area }
    }
  }
  if (variant.includes('Snap')) kernel.snap = projectedAreaKernel.snap
  if (variant === 'six') kernel.resolve = six
  if (variant === 'uniform') kernel.resolve = uniformResolve
  return kernel
}

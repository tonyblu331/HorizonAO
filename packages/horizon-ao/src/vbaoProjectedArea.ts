import type { Camera, TextureNode, Node } from 'three/webgpu'
import type { VbaoBenchmarkKernel } from './VBAONode'
import { wgslFn, atan, floor } from 'three/tsl'
export const uniformResolve = wgslFn(
  'fn uniformResolve(mask:u32)->f32 { return 1.0-f32(countOneBits(mask))/32.0; }',
)
// In the slice D = cos(t)V + sin(t)S. Normal elevation g is measured
// from V. The visible arc is [g-pi/2,g+pi/2]. Its solid angle density
// is |sin(t)| cos(t-g), with total mass cos(g)+g sin(g).
// Shift the slice terms out of each sample. Range-reduce atan via
// atan(z)=2 atan(z/(1+sqrt(1+z*z))), then use its degree-9 series.
export const fastArea =
  wgslFn(`fn fastArea(D:vec3<f32>, V:vec3<f32>, S:vec3<f32>, sg:f32,cg:f32,total:f32)->f32 {
 let x=dot(D,S);
 let y=dot(D,V);
 let mag=max(x*x+y*y,1e-15);
 let hi=max(abs(x),abs(y));
 let u=min(abs(x),abs(y))/max(hi+sqrt(mag),1e-8);
 let q=u*u;
 let t0=2.0*u*(1.0-q*(1.0/3.0-q*(1.0/5.0-q*(1.0/7.0-q/9.0))));
 let t1=select(t0,1.57079632679-t0,abs(x)>abs(y));
 let t=select(t1,3.14159265359-t1,y<0.0);
 let m=0.5*(sign(x)*x*(cg*x-sg*y)/mag+sg*t);
 let integral=0.5+(m-0.785398163397*sg)/total;
 return select(clamp(integral,0.0,1.0),select(0.0,1.0,x>=0.0),cg*y+sg*x<0.0);
}`)

import { Fn, uv, vec2, uniform, getViewPosition, dot, abs, float } from 'three/tsl'
// Eight symmetric neighbors plus center. Suppress other faces and parallel
// surfaces across a discontinuity by testing point-to-plane distance.
export function planeFilter(
  ao: TextureNode,
  depth: TextureNode,
  normal: TextureNode,
  camera: Camera,
  w: number,
  h: number,
) {
  const inverse = uniform(camera.projectionMatrixInverse)
  return Fn(() => {
    const origin = uv()
    const position = (p: Node<'vec2'>) => getViewPosition(p, depth.sample(p).r, inverse)
    const P = position(origin).toVar(),
      N = normal.sample(origin).rgb.normalize().toVar()
    const sum = ao.sample(origin).r.toVar(),
      mass = float(1).toVar()
    for (const [i, j] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
      [2, 2],
      [-2, 2],
      [2, -2],
      [-2, -2],
    ] as const) {
      const p = origin.add(vec2(i / w, j / h))
      const gap = abs(dot(position(p).sub(P), N))
      const agree = dot(N, normal.sample(p).rgb.normalize())
        .sub(0.85)
        .mul(1 / 0.15)
        .clamp(0, 1)
      const weight = agree.mul(float(1).sub(gap.mul(100)).clamp(0, 1))
      sum.addAssign(ao.sample(p).r.mul(weight))
      mass.addAssign(weight)
    }
    return sum.div(mass)
  })()
}

// Research only. Use with the raw full-resolution non-temporal estimator.
// The filter assumes world units and an unchanging output size.
export const projectedAreaKernel: VbaoBenchmarkKernel = {
  snap: (p, size) => floor(p.mul(size)).add(0.5).div(size),
  slice(sg, cg, length) {
    const total = cg.add(sg.mul(atan(sg, cg))).toVar('sliceMass')
    return {
      measure: (d, v, s) => fastArea(d, v, s, sg, cg, total),
      weight: length.mul(total),
    }
  },
  resolve: uniformResolve,
}

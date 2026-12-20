import fs from 'node:fs'
const [span,step,resolve]=fs.readFileSync('bounds/compact.wgsl','utf8').split(/\n\n/)
export function integrate(s){
  const sub=(a,b)=>{
    if(s.split(a).length!==2) throw Error('Bad anchor '+a)
    s=s.replace(a,b)
  }
  sub("const occludedMask = uint(0).toVar('occludedMask')",`
    const compact=globalThis.variant.startsWith('corePacked')
    const dense=globalThis.variant==='coreDense'
    const wide=compact||dense
    const occludedMask = (wide?uvec4(0,0,0,dense?2147483648:0):uint(0)).toVar('occludedMask')`)
  sub("If(occludedMask.notEqual(bitNot(uint(0))),", "If(wide?occludedMask.w.notEqual(uint(4294967295)).or(occludedMask.x.notEqual(uint(4294967295))).or(occludedMask.y.notEqual(uint(4294967295))).or(occludedMask.z.notEqual(uint(4294967295))):occludedMask.notEqual(bitNot(uint(0))),")
  sub("occludedMask.assign(bitOr(occludedMask, validSampleMask))",`
    if(wide){
      const lo=faceValid.select(u0,float(0))
      const hi=faceValid.select(u1,float(0))
      if(dense) occludedMask.assign(bitOr(occludedMask,denseStep(lo,hi)))
      else occludedMask.assign(packStep(occludedMask,lo,hi))
    } else occludedMask.assign(bitOr(occludedMask, validSampleMask))`)
  sub("(resolve as any)(occludedMask).toVar", "(wide?packResolve(occludedMask):(resolve as any)(occludedMask)).toVar")
  return `import {uvec4,wgslFn as nativeFn} from 'three/tsl'
  const span=nativeFn(\`${span.slice(span.indexOf('fn denseSpan'))}\`)
  const packStep=nativeFn(\`${step}\`,[span])
  const packResolve=nativeFn(\`${resolve}\`)
  const denseStep=nativeFn('fn denseStep(a:f32,b:f32)->vec4<u32>{return denseSpan(u32(round(clamp(a,0.0,1.0)*16384.0)),u32(round(clamp(b,0.0,1.0)*16384.0)));}',[span])
  `+s
}

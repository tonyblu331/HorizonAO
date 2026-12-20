// Four independent 32-bit lanes. Bit 127 tags a spill to a 127-cell grid.
// All endpoints are rounded once on a 1/16384 grid, including after spill.
fn denseSpan(a:u32,b:u32)->vec4<u32>{
  let offsets=vec4u(0,32,64,96);
  let l=(a*127u+8191u)>>14u;
  let h=(b*127u+8191u)>>14u;
  let x=min(vec4u(l)-min(vec4u(l),offsets),vec4u(32));
  let y=min(vec4u(h)-min(vec4u(h),offsets),vec4u(32));
  let left=select((vec4u(1)<<(x&vec4u(31)))-vec4u(1),vec4u(0xffffffffu),x==vec4u(32));
  let right=select((vec4u(1)<<(y&vec4u(31)))-vec4u(1),vec4u(0xffffffffu),y==vec4u(32));
  return left^right;
}

fn compactStep(state:vec4<u32>,low:f32,high:f32)->vec4<u32>{
  let a=u32(round(clamp(low,0.0,1.0)*16384.0));
  let b=u32(round(clamp(high,0.0,1.0)*16384.0));
  if(a>=b){return state;}
  if((state.w&0x80000000u)!=0u){return state|denseSpan(a,b);}
  let l=state>>vec4u(16);
  let h=state&vec4u(65535);
  let merge=(l<=vec4u(b))&(h>=vec4u(a))&(state!=vec4u(0));
  let starts=select(vec4u(a),min(l,vec4u(a)),merge);
  let ends=select(vec4u(b),max(h,vec4u(b)),merge);
  let lo=min(min(starts.x,starts.y),min(starts.z,starts.w));
  let hi=max(max(ends.x,ends.y),max(ends.z,ends.w));
  var next=select(state,vec4u(0),merge);
  let empty=next==vec4u(0);
  if(any(empty)){
    let slot=firstTrailingBit(dot(select(vec4u(0),vec4u(1,2,4,8),empty),vec4u(1)));
    next[slot]=(lo<<16u)|hi;
    return next;
  }
  return vec4u(0,0,0,0x80000000u)|denseSpan(a,b)|denseSpan(l.x,h.x)|
    denseSpan(l.y,h.y)|denseSpan(l.z,h.z)|denseSpan(l.w,h.w);
}

fn compactResolve(state:vec4<u32>)->f32{
  let dense=(state.w&0x80000000u)!=0u;
  let ranges=(state&vec4u(65535))-(state>>vec4u(16));
  let n=dot(select(ranges,countOneBits(state),dense),vec4u(1));
  return 1.0-select(f32(n)/16384.0,f32(n-1u)/127.0,dense);
}

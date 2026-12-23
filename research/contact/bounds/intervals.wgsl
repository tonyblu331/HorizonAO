// Half-open intervals in sector units [0,32]. One invocation per slice.
struct Slice { spans: array<vec2f,12>, seed: u32, }
@group(0) @binding(0) var<storage,read> input: array<Slice>;
@group(0) @binding(1) var<storage,read_write> result: array<vec4u>;

fn phase(seed:u32,k:u32)->f32 {
  var x=seed ^ (k*0x9e3779b9u);
  x=(x^(x>>16u))*0x7feb352du;
  x=(x^(x>>15u))*0x846ca68bu;
  x=x^(x>>16u);
  return f32(x>>8u)*(1.0/16777216.0);
}
fn prefix(k:u32)->u32 {
  return select((1u<<(k&31u))-1u,0xffffffffu,k>=32u);
}
// Count ordered stratum samples strictly before x. Compare fractional
// parts directly to avoid rounding a sample up into the next sector.
fn rankBefore(x:f32,seed:u32)->u32 {
  let k=u32(x);
  return k+select(0u,1u,phase(seed,k)<fract(x));
}
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) id:vec3u){
  let i=id.x;
  if(i>=arrayLength(&input)){return;}
  let seed=input[i].seed;
  var sampled=0u;
  var fine=vec4u(0);
  var definite=0u;
  var possible=0u;
  for(var j=0u;j<12u;j++){
    let s=input[i].spans[j];
    if(s.x>=s.y){continue;}
    sampled |= prefix(rankBefore(s.y,seed)) ^ prefix(rankBefore(s.x,seed));
    fine |= prefix128(s.y) ^ prefix128(s.x);
    possible |= prefix(u32(ceil(s.y))) ^ prefix(u32(s.x));
    definite |= prefix(u32(s.y)) & ~prefix(u32(ceil(s.x)));
  }
  let bounds=refine(i,definite,possible);
  let pop=countOneBits(fine);
  let total=pop.x+pop.y+pop.z+pop.w;
  result[i]=vec4u(sampled,definite,possible,bounds.x | (bounds.y<<8u) | (total<<16u));
}

// Diagnostic replay. Refine at most four unresolved sectors into quarters.
// Result is the conservative lower/upper count out of 128.
fn refine(i:u32,definite:u32,possible:u32)->vec2u {
  var unknown=possible & ~definite;
  var lower=countOneBits(definite)*4u;
  var upper=countOneBits(possible)*4u;
  for(var r=0u;r<4u && unknown!=0u;r++){
    let k=f32(countTrailingZeros(unknown));
    unknown &= unknown-1u;
    var inside=0u;
    var maybe=0u;
    for(var j=0u;j<12u;j++){
      let s=input[i].spans[j];
      let x=clamp((s-vec2f(k))*4.0,vec2f(0),vec2f(4));
      if(x.x>=x.y){continue;}
      inside |= prefix(u32(x.y)) & ~prefix(u32(ceil(x.x)));
      maybe |= prefix(u32(ceil(x.y))) ^ prefix(u32(x.x));
    }
    lower+=countOneBits(inside);
    upper-=4u-countOneBits(maybe);
  }
  return vec2u(lower,upper);
}

// Four contiguous words, with one midpoint sample per fine sector.
fn prefix128(x:f32)->vec4u {
  let n=clamp(ceil(x*4.0-0.5)-vec4f(0,32,64,96),vec4f(0),vec4f(32));
  return vec4u(prefix(u32(n.x)),prefix(u32(n.y)),prefix(u32(n.z)),prefix(u32(n.w)));
}

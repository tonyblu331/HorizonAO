// 32768 cells, endpoints inclusive in [0,32768]. Power-of-two scaling
// preserves f32 endpoint spacing. Each disjoint run uses one u32.
struct Slice { spans:array<vec2f,12> }
@group(0) @binding(0) var<storage,read> data:array<Slice>;
@group(0) @binding(1) var<storage,read_write> out:array<vec4u>;

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) id:vec3u) {
  let i=id.x;
  if(i>=arrayLength(&data)){return;}
  var runs:array<u32,12>;
  var n=0u;
  var peak=0u;
  var comparisons=0u;
  var total=0u;
  for(var j=0u;j<12u;j++){
    let pair=vec2u(round(data[i].spans[j]*1024.0));
    var lo=pair.x;
    var hi=pair.y;
    if(lo>=hi){continue;}
    var k=0u;
    loop {
      if(k>=n){break;}
      comparisons++;
      let a=runs[k]>>16u;
      let b=runs[k]&65535u;
      if(b<lo || a>hi){k++;continue;}
      lo=min(lo,a);
      hi=max(hi,b);
      total-=b-a;
      n--;
      runs[k]=runs[n];
    }
    runs[n]=(lo<<16u)|hi;
    total+=hi-lo;
    n++;
    peak=max(peak,n);
    if(total==32768u){break;}
  }
  out[i]=vec4u(total,peak,comparisons,n);
}

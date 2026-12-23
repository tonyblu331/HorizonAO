// Diagnostic side-by-side reducers. Inputs are twelve half-open spans
// in [0,32]. Each span is fetched once. No history or extra passes.
struct Slice { spans: array<vec2f,12> }
@group(0) @binding(0) var<storage,read> slices:array<Slice>;
@group(0) @binding(1) var<storage,read_write> result:array<vec4u>;

fn prefix(n:u32)->u32 {
  return select((1u<<(n&31u))-1u,0xffffffffu,n>=32u);
}
fn partial(k:u32,range:vec2u)->vec4u {
  let samples=4u*k+vec4u(0,1,2,3);
  return select(vec4u(0),vec4u(1u<<(k&31u)),
                (samples>=vec4u(range.x)) & (samples<vec4u(range.y)));
}

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) id:vec3u){
  let i=id.x;
  if(i>=arrayLength(&slices)){return;}
  var complete=0u;
  var edges=vec4u(0);
  var updates=0u;
  var pieces:array<vec2f,12>;
  var n=0u;
  var peak=0u;
  for(var j=0u;j<12u;j++){
    var s=slices[i].spans[j];
    if(s.x>=s.y){continue;}
    // Interior coarse bits dominate prior and future boundary writes.
    let r=vec2u(ceil(4.0*s-0.5));
    if(r.x<r.y){
      complete |= prefix(r.y/4u) & ~prefix((r.x+3u)/4u);
      let a=r.x/4u;
      let b=(r.y-1u)/4u;
      if((complete&(1u<<a))==0u){
        edges |= partial(a,r);
        updates++;
      }
      if(a!=b && (complete&(1u<<b))==0u){
        edges |= partial(b,r);
        updates++;
      }
    }
    // Independent continuous union. Merge every intersected component.
    // The list is disjoint, so expanding s cannot reach a skipped piece.
    var k=0u;
    loop {
      if(k>=n){break;}
      let p=pieces[k];
      if(p.y<s.x || p.x>s.y){k++;continue;}
      s=vec2f(min(p.x,s.x),max(p.y,s.y));
      n--;
      pieces[k]=pieces[n];
    }
    pieces[n]=s;
    n++;
    peak=max(n,peak);
  }
  var mass=0.0;
  for(var j=0u;j<n;j++){mass+=pieces[j].y-pieces[j].x;}
  let counts=countOneBits(edges|vec4u(complete));
  result[i]=vec4u(counts.x+counts.y+counts.z+counts.w,
                  bitcast<u32>(mass/32.0),peak,updates);
}

// 128x128 linear camera-depth min/max pyramid, levels packed consecutively.
// Each packet supplies an affine 4x4 grid of probe positions at eight steps.
// No depth interpolation. Positive view z and screen center (64,64).
struct Probe { base:vec4f,dx:vec4f,dy:vec4f }
struct Packet { probes:array<Probe,8> }
@group(0) @binding(0) var<storage,read> packets:array<Packet>;
@group(0) @binding(1) var<storage,read> pyramid:array<vec2f>;
@group(0) @binding(2) var<storage,read_write> result:array<vec4u>;
fn project(p:vec3f)->vec2f {return 64.0+96.0*p.xy/p.z;}
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) id:vec3u){
  let i=id.x;
  if(i>=arrayLength(&packets)){return;}
  var hit=0u;
  var off=0u;
  var tested=0u;
  var reads=0u;
  for(var j=0u;j<8u;j++){
    let p=packets[i].probes[j];
    var lo=vec3f(1e10);
    var hi=-lo;
    for(var k=0u;k<4u;k++){
      let v=p.base.xyz+3.0*(f32(k&1u)*p.dx.xyz+f32(k>>1u)*p.dy.xyz);
      let q=vec3f(project(v),v.z);
      lo=min(lo,q);hi=max(hi,q);
    }
    lo-=vec3f(0.0002,0.0002,0.000002);
    hi+=vec3f(0.0002,0.0002,0.000002);
    if(all(lo>vec3f(0))&&all(hi.xy<vec2f(128))){
      let a=vec2u(lo.xy);
      let b=vec2u(hi.xy);
      let span=max(b.x-a.x,b.y-a.y);
      let level=select(0u,firstLeadingBit(max(span,1u)-1u)+1u,span>1u);
      let size=128u>>level;
      let first=(16384u-size*size)*4u/3u;
      let uv=a>>vec2u(level);
      let end=b>>vec2u(level);
      var mn=1e8;
      var mx=-1e8;
      for(var y=uv.y;y<=end.y;y++){
        for(var x=uv.x;x<=end.x;x++){
          let r=pyramid[first+y*size+x];
          mn=min(mn,r.x);mx=max(mx,r.y);reads++;
        }
      }
      if(mn>hi.z||mx<lo.z-0.065){continue;}
      if(mx<=lo.z && mn>=hi.z-0.065){hit=65535u;break;}
    }
    tested++;
    for(var s=0u;s<16u;s++){
      let v=p.base.xyz+f32(s%4u)*p.dx.xyz+f32(s/4u)*p.dy.xyz;
      let xy=project(v);
      if(v.z<=0 || any(xy<vec2f(0)) || any(xy>=vec2f(128))){off|=1u<<s;continue;}
      let z=pyramid[u32(xy.y)*128u+u32(xy.x)].x;
      if(z<=v.z && z>=v.z-0.065){hit|=1u<<s;}
    }
    if(hit==65535u){break;}
  }
  result[i]=vec4u(hit,off&~hit,tested,reads);
}

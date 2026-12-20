// A child has four arbitrary origin/direction pairs. The edge functional
// F=(a-o) dot ((b-a) cross d) is bilinear. Bound its variation with
// independent position and direction radii plus their cross term.
struct Group { rays:array<vec4f,8>, first:u32, length:u32, pad:vec2u }
struct Face { a:vec4f,b:vec4f,c:vec4f }
@group(0) @binding(0) var<storage,read> groups:array<Group>;
@group(0) @binding(1) var<storage,read> faces:array<Face>;
@group(0) @binding(2) var<storage,read_write> results:array<vec4u>;

fn edge(a:vec3f,b:vec3f,d:vec3f,ro:vec3f,rd:vec3f)->vec2f {
  let e=b-a;
  let k=cross(e,d);
  let err=dot(ro,abs(k))+dot(rd,abs(cross(a,e)))+
    dot(ro,abs(e.yzx)*rd.zxy+abs(e.zxy)*rd.yzx)+1e-7;
  let m=dot(a,k);
  return vec2f(m-err,m+err);
}

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) id:vec3u){
  let i=id.x;
  if(i>=arrayLength(&groups)){return;}
  var ol=vec3f(1e10);
  var oh=-ol;
  var dl=ol;
  var dh=oh;
  for(var k=0u;k<4u;k++){
    let o=groups[i].rays[2u*k].xyz;
    let d=groups[i].rays[2u*k+1u].xyz;
    ol=min(ol,o);oh=max(oh,o);dl=min(dl,d);dh=max(dh,d);
  }
  let origin=(ol+oh)*0.5;
  let dir=(dl+dh)*0.5;
  let ro=(oh-ol)*0.5;
  let rd=(dh-dl)*0.5;
  var hit=0u;
  var tests=0u;
  var cert=0u;
  for(var j=0u;j<groups[i].length;j++){
    let tri=faces[groups[i].first+j];
    let a=tri.a.xyz-origin;
    let b=tri.b.xyz-origin;
    let c=tri.c.xyz-origin;
    let x=edge(a,b,dir,ro,rd);
    let y=edge(b,c,dir,ro,rd);
    let z=edge(c,a,dir,ro,rd);
    let lo=vec3f(x.x,y.x,z.x);
    let hi=vec3f(x.y,y.y,z.y);
    if(any(lo>vec3f(0)) && any(hi<vec3f(0))){continue;}
    let plane=cross(b-a,c-a);
    let t=dot(plane,a);
    let u=dot(plane,a-dir);
    let et=dot(abs(plane),ro)+1e-7;
    let eu=dot(abs(plane),ro+rd)+1e-7;
    if((t>et && u>eu)||(t< -et && u< -eu)){continue;}
    if((all(lo>vec3f(0))||all(hi<vec3f(0)))&&
       ((t>et && u< -eu)||(t< -et && u>eu))){
      hit=15u;cert=1u;break;
    }
    for(var k=0u;k<4u;k++){
      if((hit&(1u<<k))!=0u){continue;}
      tests++;
      let o=groups[i].rays[2u*k].xyz;
      let d=groups[i].rays[2u*k+1u].xyz;
      let p=tri.a.xyz-o;
      let q=tri.b.xyz-o;
      let r=tri.c.xyz-o;
      let e=vec3f(dot(cross(p,q),d),dot(cross(q,r),d),dot(cross(r,p),d));
      if((all(e>=vec3f(0))||all(e<=vec3f(0))) && dot(plane,d)!=0 &&
         dot(plane,p)*dot(plane,p-d)<=0){hit|=1u<<k;}
    }
  }
  results[i]=vec4u(hit,tests,cert,select(0u,1u,tests==0u));
}

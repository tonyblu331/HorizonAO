// A packet is a 4x4 affine grid of origins with one finite direction.
// Triangle intersection coordinates (u,v,1-u-v,t,1-t) are affine in origin.
// Test extrema on the parent then descend only for mixed triangle footprints.
struct Tile { origin:vec4f, dx:vec4f, dy:vec4f, dir:vec4f, }
struct Tri { a:vec4f,b:vec4f,c:vec4f, }
@group(0) @binding(0) var<storage,read> tiles:array<Tile>;
@group(0) @binding(1) var<storage,read> mesh:array<Tri>;
@group(0) @binding(2) var<storage,read_write> out:array<vec4u>;

fn coords(v:vec3f,p:vec3f,q:vec3f,r:vec3f)->vec3f {
  return vec3f(dot(v,p),dot(v,q),dot(v,r));
}
fn classify(m:vec3f,e:vec3f,w:f32)->u32 {
  let lo=m-e;
  let hi=m+e;
  let eps=0.00002;
  if(any(hi<vec3f(-eps)) || lo.z>1+eps || m.x+m.y-w>1+eps){return 0u;}
  if(all(lo>vec3f(eps)) && hi.z<1-eps && m.x+m.y+w<1-eps){return 1u;}
  return 2u;
}
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) id:vec3u){
  let i=id.x;
  if(i>=arrayLength(&tiles)){return;}
  let tile=tiles[i];
  let start=u32(tile.dir.w);
  let stop=start+u32(tile.origin.w);
  var proof=0u;
  var pending=0u;
  var exact=0u;
  var parent=0u;
  var touched=0u;
  var tests=0u;
  var guard=0u;
  for(var j=start;j<stop;j++){
    let tri=mesh[j];
    let a=tri.b.xyz-tri.a.xyz;
    let b=tri.c.xyz-tri.a.xyz;
    let d=-tile.dir.xyz;
    let det=dot(a,cross(b,d));
    // Send poorly conditioned packets to a separate precision path.
    if(abs(det)<1e-7){
      guard=65535u; pending=65535u; touched++; continue;
    }
    let p=cross(b,d)/det;
    let q=cross(d,a)/det;
    let r=cross(a,b)/det;
    let o=coords(tile.origin.xyz-tri.a.xyz,p,q,r);
    let x=coords(tile.dx.xyz,p,q,r);
    let y=coords(tile.dy.xyz,p,q,r);
    let e=abs(x)+abs(y);
    let w=abs(x.x+x.y)+abs(y.x+y.y);
    let outer=classify(o+1.5*(x+y),1.5*e,1.5*w);
    if(outer==0u){continue;}
    if(outer==1u){parent=1u;proof=65535u;break;}
    touched++;
    for(var k=0u;k<4u;k++){
      let u=(k&1u)*2u;
      let v=(k>>1u)*2u;
      let sh=u+4u*v;
      let bits=0x33u<<sh;
      if((proof&bits)==bits){continue;}
      let base=o+f32(u)*x+f32(v)*y;
      let state=classify(base+0.5*(x+y),0.5*e,0.5*w);
      if(state==0u){continue;}
      if(state==1u){proof|=bits;continue;}
      pending|=bits;
      for(var s=0u;s<4u;s++){
        let z=base+f32(s&1u)*x+f32(s>>1u)*y;
        tests++;
        let margin=min(min(z.x,z.y),min(1-z.x-z.y,min(z.z,1-z.z)));
        if(abs(margin)<0.00002){guard |= 1u<<(sh+(s&1u)+4u*(s>>1u));}
        if(all(z>=vec3f(0)) && z.x+z.y<=1 && z.z<=1){
          exact |= 1u<<(sh+(s&1u)+4u*(s>>1u));
        }
      }
    }
  }
  // Re-evaluate guarded lanes with independent edge determinants in
  // triangle-local coordinates. No host readback in the decision path.
  var check=guard & ~proof;
  exact &= ~check;
  while(check!=0u){
    let lane=firstTrailingBit(check);
    check&=check-1u;
    let delta=tile.dx.xyz*f32(lane%4u)+tile.dy.xyz*f32(lane/4u);
    for(var j=start;j<stop;j++){
      let tri=mesh[j];
      let a=(tri.a.xyz-tile.origin.xyz)-delta;
      let b=(tri.b.xyz-tile.origin.xyz)-delta;
      let c=(tri.c.xyz-tile.origin.xyz)-delta;
      let d=tile.dir.xyz;
      let edges=vec3f(dot(cross(a,b),d),dot(cross(b,c),d),dot(cross(c,a),d));
      let plane=cross(b-a,c-a);
      let near=dot(plane,a);
      let far=dot(plane,a-d);
      if((all(edges>=vec3f(0))||all(edges<=vec3f(0))) &&
         dot(plane,d)!=0 && near*far<=0){
        exact|=1u<<lane;
        break;
      }
    }
  }
  let unresolved=pending & ~proof;
  let parentUnknown=select(0u,16u,parent==0u && touched>0u);
  out[i]=vec4u(proof|exact,unresolved,proof|((guard & ~proof)<<16u),tests|(parentUnknown<<16u));
}

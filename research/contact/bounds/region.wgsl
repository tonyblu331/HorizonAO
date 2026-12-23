// One invocation per packet. Inputs are finite segments in blocker-local space.
// Flags 0 clear, 1 blocked, 2 unresolved. Closed solids, exterior starts only.
struct Packet { rays:array<vec4f,32>, halfSize:vec4f, }
@group(0) @binding(0) var<storage,read> packets:array<Packet>;
@group(0) @binding(1) var<storage,read_write> out:array<vec4u>;

fn clip(ab:vec2f, start:f32, end:f32)->vec2f {
  if(start>=0 && end>=0){return ab;}
  if(start<0 && end<0){return vec2f(1,-1);}
  let t=start/(start-end);
  if(start<0){return vec2f(max(ab.x,t),ab.y);}
  return vec2f(ab.x,min(ab.y,t));
}
fn overlap(lo:vec3f,hi:vec3f,le:vec3f,he:vec3f,h:vec3f)->bool {
  var t=vec2f(0,1);
  for(var k=0u;k<3u;k++){
    t=clip(t,hi[k]+h[k],he[k]+h[k]);
    t=clip(t,h[k]-lo[k],h[k]-le[k]);
  }
  return t.x<=t.y;
}
fn crossing(a:vec3f,b:vec3f,c:vec3f,d:vec3f,h:vec3f,k:u32)->bool {
  // Check the plane through the center. Flip either direction locally.
  let sign=select(-1.0,1.0,b[k]<0);
  let first=max(a[k]*sign,b[k]*sign);
  let last=min(c[k]*sign,d[k]*sign);
  if(first>=0 || last<=0){return false;}
  let near=min(a[k]*sign,b[k]*sign);
  let far=max(c[k]*sign,d[k]*sign);
  let t0=-first/(far-first);
  let t1=-near/(last-near);
  let low=min(mix(a,c,t0),mix(a,c,t1));
  let high=max(mix(b,d,t0),mix(b,d,t1));
  for(var j=0u;j<3u;j++){
    if(j!=k && (low[j]< -h[j] || high[j]>h[j])){return false;}
  }
  return true;
}
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) id:vec3u){
  let i=id.x;
  if(i>=arrayLength(&packets)){return;}
  let h=packets[i].halfSize.xyz;
  var a=vec3f(1e20);
  var b=-a;
  var c=a;
  var d=b;
  for(var j=0u;j<16u;j++){
    let p=packets[i].rays[j*2u].xyz;
    let e=p+packets[i].rays[j*2u+1u].xyz;
    a=min(a,p); b=max(b,p); c=min(c,e); d=max(d,e);
  }
  let eps=vec3f(0.00001);
  a-=eps; b+=eps; c-=eps; d+=eps;
  let exterior=any(b< -h)||any(a>h);
  var flag=2u;
  if(!overlap(a,b,c,d,h)){flag=0u;}
  else if(exterior && overlap(b,a,d,c,h)){flag=1u;}
  let linear=flag;
  if(flag==2u && exterior){
    for(var k=0u;k<3u;k++){
      if(crossing(a,b,c,d,h,k)){flag=1u;break;}
    }
  }
  var mask=select(0u,65535u,flag==1u);
  if(flag==2u){
    for(var j=0u;j<16u;j++){
      let p=packets[i].rays[j*2u].xyz;
      let e=p+packets[i].rays[j*2u+1u].xyz;
      if(overlap(p,p,e,e,h)){mask|=1u<<j;}
    }
  }
  out[i]=vec4u(linear,flag,mask,select(0u,16u,flag==2u));
}

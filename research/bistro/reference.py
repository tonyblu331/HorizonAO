"""Ray-traces true AO for the demo's Bistro views: 256 cosine rays, 1.25 m, 640x360."""
import numpy as np,time
from embreex import rtcore_scene as rs
from embreex.mesh_construction import TriangleMesh
t0=time.time();T=np.fromfile('out/tris.f32',np.float32).reshape(-1,3,3);K=np.fromfile('out/mask.u8',np.uint8)
sc=rs.EmbreeScene();TriangleMesh(sc,T)
W,H,R,N=640,360,1.25,256
rng=np.random.default_rng(1)
V={'Street':((-26.43,3.16,11.17),(-16.85,2.84,14.03)),'Terrace':((-14,1.7,10),(-20,1.4,0)),'Dining room':((-8,1.7,6),(-20,1.2,2))}
for name,(e,t) in V.items():
    e,t=np.array(e),np.array(t);z=e-t;z/=np.linalg.norm(z);x=np.cross([0,1,0],z);x/=np.linalg.norm(x);y=np.cross(z,x)
    h=np.tan(np.radians(25));u,v=np.meshgrid((np.arange(W)+.5)/W*2-1,1-(np.arange(H)+.5)/H*2)
    D=(u[...,None]*h*W/H*x+v[...,None]*h*y-z).reshape(-1,3);D/=np.linalg.norm(D,axis=1,keepdims=True)
    O=np.broadcast_to(e+0.0,D.shape).astype(np.float32);q=sc.run(O+(.1*D).astype(np.float32),D.astype(np.float32),query='INTERSECT',output=1)
    id=q['primID'];ok=id>=0;n=np.cross(T[id,1]-T[id,0],T[id,2]-T[id,0]);n/=np.linalg.norm(n,axis=1,keepdims=True)+1e-20
    n*=-np.sign((n*D).sum(1,keepdims=True));P=O+.1*D+D*q['tfar'][:,None]+n*.002
    a=np.where(abs(n[:,:1])>.9,[[0,1,0]],[[1,0,0]]);b=np.cross(n,a);b/=np.linalg.norm(b,axis=1,keepdims=True)+1e-20;c=np.cross(n,b)
    occ=np.zeros(W*H)
    j1,j2=rng.random(W*H),rng.random(W*H)
    for k in range(N):
        r1=(k+.5)/N;p=2*np.pi*((k*.6180339887+j2)%1);r1=(r1+j1)%1;s=np.sqrt(r1)[:,None]
        d=b*s*np.cos(p)[:,None]+c*s*np.sin(p)[:,None]+n*np.sqrt(1-r1)[:,None]
        occ+=sc.run(P.astype(np.float32),d.astype(np.float32),np.full(W*H,R,np.float32),query='OCCLUDED')!=-1
    np.savez(f'out/ref_{name[0]}.npz',ao=(1-occ/N).reshape(H,W),ok=(ok&(K[id]==0)).reshape(H,W));print(name,round(time.time()-t0,1),(1-occ/N)[ok].mean(),flush=True)

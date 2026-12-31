"""What a perfect tracer could reach with only a depth buffer: python limits.py S|T|D

Traces the same rays through the scene and through ideal depth buffers. guard is a frame
25% wider, two and three are extra depth layers at least 5 cm apart. Also prints how often a
ray is really blocked, by how far behind the buffer it passes. Run after reference.py."""
import numpy as np,sys
from embreex import rtcore_scene as rs
from embreex.mesh_construction import TriangleMesh
v=sys.argv[1];T=np.fromfile('out/tris.f32',np.float32).reshape(-1,3,3);K=np.fromfile('out/mask.u8',np.uint8)
sc=rs.EmbreeScene();TriangleMesh(sc,T);W,H,R,N,M=640,360,1.25,64,48
rng=np.random.default_rng(3)
e,t={'S':((-26.43,3.16,11.17),(-16.85,2.84,14.03)),'T':((-14,1.7,10),(-20,1.4,0)),'D':((-8,1.7,6),(-20,1.2,2))}[v]
e,t=np.array(e),np.array(t);z=e-t;z/=np.linalg.norm(z);x=np.cross([0,1,0],z);x/=np.linalg.norm(x);y=np.cross(z,x);h=np.tan(np.radians(25))
uu,vv=np.meshgrid((np.arange(W)+.5)/W*2-1,1-(np.arange(H)+.5)/H*2)
D=(uu[...,None]*h*W/H*x+vv[...,None]*h*y-z).reshape(-1,3);L=np.linalg.norm(D,axis=1,keepdims=True);D/=L
q=sc.run(np.broadcast_to(e,D.shape).astype(np.float32)+(.1*D).astype(np.float32),D.astype(np.float32),query='INTERSECT',output=1)
id=q['primID'];ok=(id>=0);n=np.cross(T[id,1]-T[id,0],T[id,2]-T[id,0]);n/=np.linalg.norm(n,axis=1,keepdims=True)+1e-20;n*=-np.sign((n*D).sum(1,keepdims=True))
P=e+D*(q['tfar'][:,None]+.1)+n*.002;Z=np.where(ok,(q['tfar']+.1)/L[:,0],1e9)   # linear view depth
ref=np.load(f'out/ref_{v}.npz');good=ref['ok'].ravel()&ok
s=np.flatnonzero(good);s=s[rng.permutation(len(s))[:7000]];P,n=P[s],n[s];m=len(s)
a=np.where(abs(n[:,:1])>.9,[[0,1,0]],[[1,0,0]]);b=np.cross(n,a);b/=np.linalg.norm(b,axis=1,keepdims=True);c=np.cross(n,b)

G=1.25;GW,GH=int(W*G),int(H*G)
uu,vv=np.meshgrid(((np.arange(GW)+.5)/GW*2-1)*G,(1-(np.arange(GH)+.5)/GH*2)*G)
D=(uu[...,None]*h*W/H*x+vv[...,None]*h*y-z).reshape(-1,3);L=np.linalg.norm(D,axis=1,keepdims=True);D/=L
lay=[];nr=np.full(GW*GH,.1);
for l in range(4):
    q=sc.run((e+D*nr[:,None]).astype(np.float32),D.astype(np.float32),query='INTERSECT',output=1);o=(q['primID']>=0)&(nr<1e8)
    t_=np.where(o,nr+q['tfar'],1e9);lay.append(np.where(o,t_/L[:,0],1e9))
    nr=np.where(o,t_+.05,1e9)
truth=np.zeros(m);f=((np.arange(M)+.5)/M)**1.5;j1,j2=rng.random(m),rng.random(m)
names=['one','one+guard','two','two+guard','three+guard'];acc={k:np.zeros(m) for k in names};th=.2
B=[0,.2,.35,.6,1,2,4,1e8];nb=len(B)
bins=[];hits=[]
for k in range(N):
    r1=((k+.5)/N+j1)%1;p=2*np.pi*((k*.6180339887+j2)%1);r=np.sqrt(r1)[:,None]
    d=b*r*np.cos(p)[:,None]+c*r*np.sin(p)[:,None]+n*np.sqrt(1-r1)[:,None]
    hit=sc.run(P.astype(np.float32),d.astype(np.float32),np.full(m,R,np.float32),query='OCCLUDED')!=-1;truth+=hit
    X=P[:,None]+d[:,None]*(R*f)[None,:,None]-e;zz=-(X@z);sx=X@x/np.maximum(zz,1e-6)/(h*W/H);sy=X@y/np.maximum(zz,1e-6)/h
    big=(zz>.05)&(abs(sx)<G)&(abs(sy)<G);small=big&(abs(sx)<1)&(abs(sy)<1)
    idx=np.clip(((1-sy/G)/2*GH).astype(int),0,GH-1)*GW+np.clip(((sx/G+1)/2*GW).astype(int),0,GW-1);eps=.004*zz
    gs=[zz-l[idx] for l in lay];inb=[(g>eps)&(g<th+eps) for g in gs]
    acc['one']+=(inb[0]&small).any(1);acc['one+guard']+=(inb[0]&big).any(1);acc['two']+=((inb[0]|inb[1])&small).any(1);acc['two+guard']+=((inb[0]|inb[1])&big).any(1);acc['three+guard']+=((inb[0]|inb[1]|inb[2])&big).any(1)
    g=np.where(small&(gs[0]>eps),gs[0]-eps,1e9).min(1);bn=np.digitize(g,B[1:]);bn=np.where(g>1e8,nb-1,bn);leave=(~small).any(1)&(bn==nb-1);bn=np.where(leave,nb,bn);bins.append(bn);hits.append(hit)
T_=1-truth/N
bins,hits=np.array(bins),np.array(hits)
print(v,'P(blocked | how far behind the buffer) ',' '.join(f'{"<%g"%B[j+1] if j<nb-1 else "clear" if j==nb-1 else "leaves"}:{hits[bins==j].mean():.2f}({(bins==j).mean():.2f})' for j in range(nb+1) if (bins==j).any()))
for k in names:
    A=1-acc[k]/N;print('  %-12s rmse %.3f bias %+.3f'%(k,np.sqrt(((A-T_)**2).mean()),(A-T_).mean()))

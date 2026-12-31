"""Scores the captures against reference.py. Lower is better, bias above 0 is too bright."""
import json
import numpy as np;from PIL import Image
from scipy.ndimage import uniform_filter as uf
M=['cortao','horizon','packed','gtao','n8ao','ssao'];print(f"{'':12}"+''.join(f'{m:>9}' for m in M))
out={}
for v,name in dict(S='Street',T='Terrace',D='Dining room').items():
    z=np.load(f'out/ref_{v}.npz');r,ok=z['ao'],z['ok']
    nb=uf(r,5);flat=ok&(np.sqrt(np.maximum(uf(r*r,5)-nb*nb,0))<.02)&(uf(ok*1.,5)>.99)
    E,G,B=[],[],[]
    for m in M:
        a=np.asarray(Image.open(f'out/{v}-{m}.png').convert('RGB'))[...,0]/255.;a=np.where(a<=.04045,a/12.92,((a+.055)/1.055)**2.4)
        e=a-r;E.append(np.sqrt((e[ok]**2).mean()));B.append(e[ok].mean());hp=a-uf(a,5);G.append(np.sqrt((hp[flat]**2).mean()))
    for n,x in(('rmse',E),('bias',B),('grain',G)):print(f'{v} {n:10}'+''.join(f'{q:9.4f}' for q in x))
    out[name]={m:dict(rmse=round(float(e),4),bias=round(float(b),4),grain=round(float(g),4)) for m,e,b,g in zip(M,E,B,G)}
json.dump(out,open('results.json','w'),indent=2)

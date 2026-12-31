"""Reads the niagara_bistro clone in nb/ and writes out/bistro.gltf with 512 px color textures."""
import json,os,shutil
from concurrent.futures import ThreadPoolExecutor
import struct,texture2ddecoder as td
from PIL import Image
g=json.load(open('nb/bistro.gltf'));T,I=g['textures'],g['images']
src=lambda t:I[T[t]['extensions']['MSFT_texture_dds']['source']]['uri']
SIZE=512
os.makedirs('out',exist_ok=True)
for b in('bistro.bin','bistro-anim.bin'):shutil.copy('nb/'+b,'out')
names=[];ids={}
def img(t):
    u=src(t)
    if u not in ids: ids[u]=len(names);names.append(u)
    return ids[u]
mats=[]
for m in g['materials']:
    e=m.get('extensions',{});p=e.get('KHR_materials_pbrSpecularGlossiness',{})
    o={'name':m['name'],'pbrMetallicRoughness':{'metallicFactor':0,'roughnessFactor':0.8}};q=o['pbrMetallicRoughness']
    if 'diffuseFactor' in p:q['baseColorFactor']=p['diffuseFactor']
    if 'diffuseTexture' in p:q['baseColorTexture']={'index':img(p['diffuseTexture']['index'])}
    for k in('alphaMode','alphaCutoff','doubleSided'):
        if k in m:o[k]=m[k]
    if 'KHR_materials_transmission' in e and 'diffuseTexture' not in p:
        q.update(baseColorFactor=[.05,.065,.08,1],roughnessFactor=.2)
    elif 'diffuseTexture' not in p and 'metal' in m['name']:
        q['baseColorFactor']=[.04,.04,.04,1] if 'black' in m['name'] else [.22,.21,.2,1]
    mats.append(o)
ex=ThreadPoolExecutor(4)
def conv(k):
    d=open('nb/'+names[k],'rb').read()
    h,w=struct.unpack_from('<II',d,12);mips=struct.unpack_from('<I',d,28)[0];fcc=d[84:88];off=128;fmt=fcc
    if fcc==b'DX10':fmt=struct.unpack_from('<I',d,128)[0];off=148
    bs=8 if fmt in(71,72,80,b'DXT1',b'ATI1') else 16
    while max(w,h)>SIZE and mips>1:
        off+=max(1,(w+3)//4)*max(1,(h+3)//4)*bs;w=max(1,w//2);h=max(1,h//2);mips-=1
    W,H=(w+3)//4*4,(h+3)//4*4;raw=d[off:off+(W//4)*(H//4)*bs]
    f={98:td.decode_bc7,99:td.decode_bc7,71:td.decode_bc1,72:td.decode_bc1,b'DXT1':td.decode_bc1,b'DXT5':td.decode_bc3,77:td.decode_bc3,78:td.decode_bc3}[fmt]
    im=Image.frombytes('RGBA',(W,H),f(raw,W,H),'raw','BGRA').crop((0,0,w,h));im.thumbnail((SIZE,SIZE))
    if im.getextrema()[3][0]>250: im=im.convert('RGB')
    im.save(f'out/{k}.webp',quality=78);return fmt
import collections
print(collections.Counter(ex.map(conv,range(len(names)))))
for n in g['nodes']:n.pop('camera',None);n.pop('extensions',None);n.pop('extras',None)
for m in g['meshes']:
    for p in m['primitives']:
        p['attributes']={k:v for k,v in p['attributes'].items() if k in('POSITION','NORMAL','TEXCOORD_0')};p.pop('extensions',None)
o={'asset':{'version':'2.0'},'extensionsUsed':['EXT_texture_webp'],'scene':0,'scenes':g['scenes'],'nodes':g['nodes'],'meshes':g['meshes'],'accessors':g['accessors'],'bufferViews':g['bufferViews'],'buffers':g['buffers'],'materials':mats,
 'images':[{'uri':f'{k}.webp','name':os.path.basename(names[k])[:-4]} for k in range(len(names))],'textures':[{'extensions':{'EXT_texture_webp':{'source':k}}} for k in range(len(names))]}
json.dump(o,open('out/bistro.gltf','w'))

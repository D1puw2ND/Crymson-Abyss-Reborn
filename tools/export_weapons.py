import sys, json
sys.path.insert(0,'tools')
from weapon_assets import *

def pack(o,pal):
    h,w=o.shape
    chars='abcdefghijklmnopqrstuvwxyz'
    rows=[''.join('.' if o[y,x]<0 else chars[o[y,x]] for x in range(w)) for y in range(h)]
    palette={chars[i]:'#%02x%02x%02x'%tuple(int(v) for v in pal[i]) for i in range(len(pal))}
    return rows,palette

def centroid(o,pal,pred):
    ys,xs=[],[]
    for y in range(o.shape[0]):
        for x in range(o.shape[1]):
            if o[y,x]>=0 and pred(pal[o[y,x]]): ys.append(y); xs.append(x)
    return (float(np.mean(xs)),float(np.mean(ys))) if xs else (o.shape[1]/2,o.shape[0]/2)

art={}
# sword
rgb,fg=load_fg('weapon-sword.png'); r,f=crop_bbox(rgb,fg)
o,p,d=pool(r,f,15,12); o=add_outline(o,p,d)
rows,pal=pack(o,p); piv=centroid(o,p,lambda c:c[0]>225 and c[1]>170 and c[2]<150)
art['sword']=dict(rows=rows,palette=pal,pivot=[round(piv[0],1),round(piv[1],1)])
# dual blade (single curved blade, right-hand orientation)
rgb,fg=load_fg('weapon-dual.png')
keep=dual_half(rgb,fg); keep2=ndi.binary_dilation(keep,iterations=4)&fg
h,w=fg.shape; X=np.arange(w)[None,:].repeat(h,0); R,G,B=rgb[...,0],rgb[...,1],rgb[...,2]; brown=(R>G)&(R>B+25)
keep2&=~((~brown)&(X>w*0.49+6)); r,f=crop_bbox(rgb,fg,keep2); r=r[:,::-1]; f=f[:,::-1]
o,p,d=pool(r,f,17,8); o=add_outline(o,p,d)
rows,pal=pack(o,p); piv=(o.shape[1]*6/24.0,o.shape[0]*21/28.0)   # handle grip (proportional to the first fit)
art['dual']=dict(rows=rows,palette=pal,pivot=[round(piv[0],1),round(piv[1],1)])
# dual icon (the full crossed pair, for UI)
r,f=crop_bbox(rgb,fg); o,p,d=pool(r,f,30,8); o=add_outline(o,p,d)
rows,pal=pack(o,p); art['dualIcon']=dict(rows=rows,palette=pal,pivot=[o.shape[1]/2,o.shape[0]/2])
# axe
rgb,fg=load_fg('weapon-axe.png'); r,f=crop_bbox(rgb,fg)
o,p,d=pool(r,f,15,14); o=add_outline(o,p,d)
rows,pal=pack(o,p); art['axe']=dict(rows=rows,palette=pal,pivot=[o.shape[1]/2-0.5,round(o.shape[0]*0.71,1)])
for k,v in art.items(): print(k,len(v['rows'][0]),'x',len(v['rows']),'pivot',v['pivot'],'colors',len(v['palette']))
js='// Pixel weapon art derived from the reference images (sword / twin blades / butcher axe).\n// Orientation: blade tip points UP-RIGHT, hilt at bottom-left (facing right). The renderer mirrors for facing left.\nexport const WEAPON_ART = '+json.dumps(art,indent=1)+';\n'
open('src/abyss/weapon-art.js','w').write(js)

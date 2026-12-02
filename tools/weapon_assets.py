import numpy as np, json, sys
from PIL import Image
from scipy import ndimage as ndi

UP='refs/'
def load_fg(fn):
    im=Image.open(UP+fn).convert('RGBA'); a=np.array(im).astype(int)
    alpha=a[...,3]; rgb=a[...,:3]
    fg = (alpha>128) if alpha.min()<200 else ~(rgb.min(axis=2)>232)
    lab,n=ndi.label(fg)
    if n>1:
        sizes=ndi.sum(fg,lab,range(1,n+1)); keep=[i+1 for i,s in enumerate(sizes) if s>max(40,sizes.max()*0.01)]
        fg=np.isin(lab,keep)
    return rgb,fg

def crop_bbox(rgb,fg,mask=None):
    f=fg if mask is None else (fg&mask)
    ys,xs=np.nonzero(f)
    x0,y0,x1,y1=xs.min(),ys.min(),xs.max()+1,ys.max()+1
    return rgb[y0:y1,x0:x1],f[y0:y1,x0:x1]

def pool(rgb,fg,out_w,ncol=12,cover=0.38,dark_frac=0.30):
    """quantise at full-res, then pick per-cell colour by (dark-outline bias) mode pooling => crisp pixel art"""
    h,w=fg.shape
    out_h=max(1,int(round(out_w*h/w)))
    pix=rgb[fg].astype(np.uint8)
    q=Image.fromarray(pix.reshape(-1,1,3)).quantize(colors=ncol,method=Image.Quantize.MEDIANCUT,dither=Image.Dither.NONE)
    pal=np.array(q.getpalette()[:ncol*3]).reshape(-1,3)
    full=-np.ones((h,w),int); full[fg]=np.array(q).reshape(-1)
    lum=pal@np.array([0.3,0.59,0.11]); dark=int(np.argmin(lum))
    out=-np.ones((out_h,out_w),int)
    ys=np.linspace(0,h,out_h+1).astype(int); xs=np.linspace(0,w,out_w+1).astype(int)
    for j in range(out_h):
        for i in range(out_w):
            cell=full[ys[j]:ys[j+1],xs[i]:xs[i+1]]
            if cell.size==0: continue
            opaque=cell[cell>=0]
            if len(opaque)/cell.size<cover: continue
            cnt=np.bincount(opaque,minlength=len(pal))
            if cnt[dark]/len(opaque)>=dark_frac: out[j,i]=dark
            else:
                cnt[dark]=0; out[j,i]=int(np.argmax(cnt))
    return out,pal,dark

def add_outline(out,pal,dark):
    h,w=out.shape
    pad=np.full((h+2,w+2),-1,int); pad[1:-1,1:-1]=out
    op=pad>=0
    grow=ndi.binary_dilation(op,structure=ndi.generate_binary_structure(2,1))&~op
    pad[grow]=dark
    return pad

def render(out,pal,scale=8,bg=(30,30,48)):
    h,w=out.shape; im=np.zeros((h,w,3),np.uint8); im[:]=bg
    for y in range(h):
        for x in range(w):
            if out[y,x]>=0: im[y,x]=pal[out[y,x]]
    return Image.fromarray(np.kron(im,np.ones((scale,scale,1),np.uint8)))

def dual_half(rgb,fg):
    """left blade + its handle strand (upper-left -> lower-right), mirrored to give a right-hand weapon (hilt bottom-left, tip top-right)"""
    h,w=fg.shape
    R,G,B=rgb[...,0],rgb[...,1],rgb[...,2]
    brown=(R>G)&(R>B+25)&fg           # wood + gold pommel
    metal=fg&~brown
    X,Y=np.meshgrid(np.arange(w),np.arange(h))
    cx,cy=w*0.49,h*0.62
    left_metal=metal&(X<cx+4)
    # handle strands: strand1 passes upper-left->lower-right; strand2 upper-right->lower-left
    d1=np.abs((Y-cy)-(X-cx)*1.15); d2=np.abs((Y-cy)+(X-cx)*1.15)
    strand1=brown&(d1<=d2)
    keep=left_metal|strand1
    return keep

if __name__=='__main__':
    for name,fn,w,nc in [('sword','1796245904275_image.png',20,12),('axe','1796245960720_image.png',19,14)]:
        rgb,fg=load_fg(fn); r,f=crop_bbox(rgb,fg)
        o,p,d=pool(r,f,w,nc); o=add_outline(o,p,d)
        print(name,o.shape); render(o,p,12).save(f'/home/claude/wp_{name}.png')
    rgb,fg=load_fg('1796245927160_image.png')
    keep=dual_half(rgb,fg)
    r,f=crop_bbox(rgb,fg,keep)
    f=f[:,::-1]; r=r[:,::-1]       # mirror -> right-hand weapon
    o,p,d=pool(r,f,22,8); o=add_outline(o,p,d); print('dual',o.shape); render(o,p,12).save('/home/claude/wp_dual.png')

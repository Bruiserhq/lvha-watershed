# Building outlines: Marin County's outlines, plus OpenStreetMap ones where the county has none, checked against the lidar survey.
# Usage: python buildings.py <work folder>. Writes bldg/{lv,orris}_b.json in UTM metres. Needs survey.py to have run.
import sys,json,os,glob
import numpy as np
from PIL import Image,ImageDraw
from pyproj import Transformer
S=sys.argv[1]+'/';T=Transformer.from_crs(4326,26910,always_xy=True).transform
_c={}
def sq(n,x,y):
    k=(n,x,y)
    if k not in _c:
        p=f'{S}bldg/r/{n}_{x}_{y}.tif';_c[k]=np.array(Image.open(p)).astype(np.float32)*.3048 if os.path.exists(p) else None
    return _c[k]
def look(n,x,y):
    # bilinear is overkill at 0.5 m; nearest pixel
    x=np.asarray(x);y=np.asarray(y);o=np.full(x.shape,np.nan);N=y>=4208400;ax=np.where(N,534200,539500);ay=np.where(N,4208400,4206800);bx=((x-ax)//500*500+ax).astype(int);by=((y-ay)//500*500+ay).astype(int)   # squares start where survey.py starts them
    for a,b in set(zip(bx.ravel().tolist(),by.ravel().tolist())):
        g=sq(n,a,b)
        if g is None:continue
        m=(bx==a)&(by==b);o[m]=g[np.clip(((b+500-y[m])*2).astype(int),0,999),np.clip(((x[m]-a)*2).astype(int),0,999)]
    return o
area=lambda p:abs(np.sum(p[:,0]*np.roll(p[:,1],-1)-p[:,1]*np.roll(p[:,0],-1)))/2
def cells(p,s=.5):
    x0,y0=np.floor(p.min(0));w,h=(np.ceil((p.max(0)-(x0,y0))/s)+1).astype(int);im=Image.new('1',(w,h));ImageDraw.Draw(im).polygon([((a-x0)/s,(b-y0)/s) for a,b in p],fill=1)
    r,c=np.nonzero(np.array(im));return x0+(c+.5)*s,y0+(r+.5)*s
def height(p):
    x,y=cells(p);return look('DSM',x,y)-look('DEM',x,y)
if __name__=='__main__':
    osm={'lv':[S+f'v2/o{n}.json' for n in(1,2,3)],'orris':[S+'orris/osm.json']}
    for k in('lv','orris'):
        C=[]
        for f in json.load(open(S+f'bldg/{k}.json')):
            for r in f['geometry']['rings']:
                p=np.array(r)[:-1]
                if len(p)>2 and area(p)>=15 and np.sum(p[:,0]*np.roll(p[:,1],-1)-np.roll(p[:,0],-1)*p[:,1])<0:C.append(p)   # clockwise rings are outlines, the rest are holes
        O=[];seen=set()
        for fn in osm[k]:
            for e in json.load(open(fn))['elements']:
                if e['id'] in seen or 'geometry' not in e or (k=='orris' and 'building' not in e.get('tags',{})):continue
                seen.add(e['id']);p=np.array([T(q['lon'],q['lat']) for q in e['geometry']]);p=p[:-1] if (p[0]==p[-1]).all() else p
                if len(p)>2 and area(p)>=15:O.append(p)
        x0,y0=np.floor(min(p.min(0).min() for p in C)),0
        A=np.vstack(C);x0,y0=np.floor(A.min(0))-20;W,H=(np.ceil(A.max(0)-(x0,y0))+40).astype(int)
        im=Image.new('1',(int(W),int(H)));d=ImageDraw.Draw(im)
        for p in C:d.polygon([tuple(q) for q in (p-(x0,y0))],fill=1)
        M=np.array(im)
        def cover(p):
            x,y=cells(p,1.);i,j=(y-y0).astype(int),(x-x0).astype(int);o=(i>=0)&(j>=0)&(i<H)&(j<W);return M[i[o],j[o]].sum()/max(1,len(x))
        cc=np.array([p.mean(0) for p in C]);ca=np.array([area(p) for p in C]);off=[]
        for p in O:
            if area(p)<90:continue
            q=(p.max(0)+p.min(0))/2;b=np.hypot(*(cc-q).T).argmin();z=C[b];w=(z.max(0)+z.min(0))/2
            if np.hypot(*(w-q))<8 and .85<area(p)/ca[b]<1.18:off.append(w-q)
        sh=np.median(off,0);print(k,'county',len(C),'osm',len(O),'osm offset m',sh.round(2),'from',len(off))
        add=[p+sh for p in O];add=[p for p in add if cover(p)<.25]
        gone=0;keep=[]
        for p in C:
            h=height(p);h=h[np.isfinite(h)]
            if len(h) and np.percentile(h,70)<1.5:gone+=1;continue
            keep.append(p)
        print(' added from osm',len(add),'| county outlines with no roof in the survey, dropped',gone)
        json.dump([[[round(float(a),2),round(float(b),2)] for a,b in p] for p in keep+add],open(S+f'bldg/{k}_b.json','w'));print(' total',len(keep)+len(add))

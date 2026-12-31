# Downloads USGS National Map aerial photos as the tiles the map loads when people zoom in.
# Usage: python photos.py <cache folder> <public folder> <homes|all>. Needs Pillow. Safe to stop and rerun: finished tiles are kept.
# The USGS service is slow and often overloaded, so this asks for one small tile at a time and waits longer after each failure.
import sys,os,io,re,json,time,urllib.request
from PIL import Image
CACHE,PUB,WHAT=sys.argv[1:4]
OX,OY=537100,4209500            # map origin, UTM zone 10N (EPSG:26910)
CELL,N,PX,B=6,48,1024,3         # terrain cell in metres, cells per tile, pixels per tile, tiles per older 3x3 block
T=CELL*N                        # one tile is 288 m, so about 0.28 m a pixel (USGS source is 0.3 m)
U='https://imagery.nationalmap.gov/arcgis/rest/services/USGSNAIPPlus/ImageServer/exportImage?bbox=%f,%f,%f,%f&bboxSR=26910&imageSR=26910&size=%d,%d&format=jpg&compressionQuality=92&interpolation=RSP_BilinearInterpolation&f=image'
def flat(im):return im.convert('L').resize((8,8)).getextrema()==(0,0)
jobs=[]
for k,f in(('lv','data.js'),('orris','orris.js')):
    s=open(f'{PUB}/{f}').read();m=re.search(r'"w":\s*(\d+),\s*"h":\s*(\d+),\s*"x0":\s*(-?[\d.]+),\s*"z0":\s*(-?[\d.]+),\s*"home"',s)
    W,H,x0,z0=int(m[1]),int(m[2]),float(m[3]),float(m[4]);nx,ny=-(-(W-1)//N),-(-(H-1)//N)
    X,Y=x0+CELL/2,z0+CELL/2     # terrain vertices sit at cell centres, so tiles start half a cell in
    i=s.index('"addr":')+7;A,_=json.JSONDecoder().raw_decode(s[i:].lstrip())
    n={}
    for a in A:
        t=(int((a[1]-X)//T),int((a[2]-Y)//T));n[t]=n.get(t,0)+1
    for ty in range(ny):
        for tx in range(nx):
            if WHAT=='all' or (tx,ty) in n:jobs.append((-n.get((tx,ty),0),k,tx,ty,OX+X+tx*T,OY-Y-ty*T))
jobs.sort()
def save(im,k,tx,ty):
    os.makedirs(f'{PUB}/photo/{k}',exist_ok=True);im.convert('RGB').save(f'{PUB}/photo/{k}/{tx}_{ty}.webp',quality=74,method=5)
def index():
    d={k:sorted(p[:-5] for p in(os.listdir(f'{PUB}/photo/{k}') if os.path.isdir(f'{PUB}/photo/{k}') else []) if p.endswith('.webp')) for k in('lv','orris')}
    open(f'{PUB}/photo/tiles.json','w').write(json.dumps(d,separators=(',',':')))
bad=0;print(len(jobs),'tiles wanted',flush=True)
while jobs:
    left=[]
    for j in jobs:
        _,k,tx,ty,x,y=j
        if os.path.exists(f'{PUB}/photo/{k}/{tx}_{ty}.webp'):continue
        p=f'{CACHE}/{k}_{tx//B}_{ty//B}.jpg'
        if os.path.exists(p):
            h,v=tx%B*PX,ty%B*PX;save(Image.open(p).crop((h,v,h+PX,v+PX)),k,tx,ty);continue
        try:
            q=urllib.request.Request(U%(x,y-T,x+T,y,PX,PX),headers={'User-Agent':'generic-client'});t=time.time()
            im=Image.open(io.BytesIO(urllib.request.urlopen(q,timeout=120).read()));im.load()
            if im.size!=(PX,PX) or flat(im):raise ValueError('bad image')
            save(im,k,tx,ty);bad=0;print('got',k,tx,ty,round(time.time()-t),'s',flush=True)
        except Exception as e:
            bad+=1;left.append(j);print('later',k,tx,ty,str(e)[:60],flush=True);time.sleep(min(60,5*bad))
    jobs=left;index();print(len(jobs),'left',flush=True)

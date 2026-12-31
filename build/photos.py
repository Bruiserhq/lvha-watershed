# Downloads USGS National Map aerial photos and cuts them into tiles the map loads as people zoom in.
# Usage: python photos.py <cache folder> <public folder>. Needs Pillow. Safe to rerun: finished blocks are kept.
import sys,os,io,re,time,base64,urllib.request
from concurrent.futures import ThreadPoolExecutor
from PIL import Image
CACHE,PUB=sys.argv[1:3];os.makedirs(CACHE,exist_ok=True)
OX,OY=537100,4209500            # map origin, UTM zone 10N (EPSG:26910)
CELL,N,PX,B=6,48,1024,3         # terrain cell in metres, cells per tile, pixels per tile, tiles per download block
T=CELL*N                        # one tile is 288 m, so about 0.28 m a pixel (USGS source is 0.3 m)
U='https://imagery.nationalmap.gov/arcgis/rest/services/USGSNAIPPlus/ImageServer/exportImage?bbox=%f,%f,%f,%f&bboxSR=26910&imageSR=26910&size=%d,%d&format=jpg&compressionQuality=92&interpolation=RSP_BilinearInterpolation&f=image'
AREAS={'lv':'data.js','orris':'orris.js'}
def area(f):
    s=open(f'{PUB}/{f}').read();m=re.search(r'"w":\s*(\d+),\s*"h":\s*(\d+),\s*"x0":\s*(-?[\d.]+),\s*"z0":\s*(-?[\d.]+),\s*"home"',s)
    return s,int(m[1]),int(m[2]),float(m[3]),float(m[4])
def get(job):
    k,bx,by,x,y=job;p=f'{CACHE}/{k}_{bx}_{by}.jpg'
    if os.path.exists(p):return p
    for n in range(8):
        try:
            q=urllib.request.Request(U%(x,y-B*T,x+B*T,y,B*PX,B*PX),headers={'User-Agent':'generic-client'})
            b=urllib.request.urlopen(q,timeout=90).read();im=Image.open(io.BytesIO(b));im.load()
            if im.size!=(B*PX,B*PX) or im.convert('L').resize((8,8)).getextrema()==(0,0):raise ValueError('bad image')
            open(p+'.part','wb').write(b);os.replace(p+'.part',p);print('got',k,bx,by,len(b),flush=True);return p
        except Exception as e:print('retry',k,bx,by,str(e)[:80],flush=True);time.sleep(3+4*n)
    raise SystemExit(f'gave up on {k} {bx} {by}')
for k,f in AREAS.items():
    s,W,H,x0,z0=area(f);nx,ny=-(-(W-1)//N),-(-(H-1)//N)
    X,Y=OX+x0+CELL/2,OY-z0-CELL/2   # terrain vertices sit at cell centres, so tiles start half a cell in
    jobs=[(k,i,j,X+i*B*T,Y-j*B*T) for j in range(-(-ny//B)) for i in range(-(-nx//B))]
    with ThreadPoolExecutor(3) as ex:P=list(ex.map(get,jobs))
    os.makedirs(f'{PUB}/photo/{k}',exist_ok=True)
    ew,eh=W*CELL,H*CELL;bw=4096 if ew>eh*1.5 else 2048;bh=2048;base=Image.new('RGB',(bw,bh))
    for (_,i,j,x,y),p in zip(jobs,P):
        im=Image.open(p).convert('RGB')
        a,c=(x-OX-x0)/ew*bw,(OY-z0-y)/eh*bh;a2,c2=a+B*T/ew*bw,c+B*T/eh*bh
        r=[0 if i==0 else round(a),0 if j==0 else round(c),round(a2),round(c2)]
        base.paste(im.resize((r[2]-r[0],r[3]-r[1]),Image.LANCZOS),(r[0],r[1]))
        for v in range(B):
            for h in range(B):
                tx,ty=i*B+h,j*B+v
                if tx<nx and ty<ny:im.crop((h*PX,v*PX,(h+1)*PX,(v+1)*PX)).save(f'{PUB}/photo/{k}/{tx}_{ty}.webp',quality=74,method=5)
    b=io.BytesIO();base.save(b,'JPEG',quality=80)
    # the last "sat" in the file is this area's own photo; the first belongs to the surrounding hills
    i=s.rindex('"sat":');q=s.index('"data:image',i);e=s.index('"',q+1)
    open(f'{PUB}/{f}','w').write(s[:q]+'"data:image/jpeg;base64,'+base64.b64encode(b.getvalue()).decode()+s[e:]);print('done',k,nx,ny,flush=True)

"""Extend only the Lucas Valley relief. Run from repo root with a cache directory argument.
Requires Pillow, numpy, scipy, pyproj and curl. Elevation: Mapzen Terrarium.
Imagery: USGS National Map. Named features: OpenStreetMap contributors (ODbL).
"""
import base64, heapq, json, pathlib, subprocess, sys
import numpy as np
from PIL import Image
from pyproj import Transformer
from scipy.ndimage import map_coordinates

cache=pathlib.Path(sys.argv[1])
cache.mkdir(exist_ok=True,parents=True)
public=pathlib.Path('public')
core=json.loads((public/'data.js').read_text()[11:].rstrip(';\n'))
pad=288  # six 48-cell photo tiles to both west and north
rows,cols=core['h']+pad,core['w']+pad
left,top=core['x0']-6*pad,core['z0']-6*pad
assert (cols,rows,left,top)==(1358,821,-4627,-3830)
origin=(537100,4209500)

def fetch(url,path,*args):
    if not path.exists():
        tmp=path.with_suffix('.part')
        subprocess.run(['curl','-fsSL','--max-time','40','--retry','2',*args,url,'-o',str(tmp)],check=True)
        tmp.replace(path)
    return path

def mosaic(kind):
    zoom=15
    step=6 if kind=='dem' else 3
    x,z=np.meshgrid(origin[0]+left+(np.arange(cols*6//step)+.5)*step,
                    origin[1]-top-(np.arange(rows*6//step)+.5)*step)
    a,b=Transformer.from_crs(26910,3857,always_xy=True).transform(x,z)
    u=(.5+a/40075016.686)*2**zoom
    v=(.5-b/40075016.686)*2**zoom
    i,j=int(u.min()),int(v.min())
    images=Image.new('RGB',((int(u.max())+1-i)*256,(int(v.max())+1-j)*256))
    for r in range(j,int(v.max())+1):
        for c in range(i,int(u.max())+1):
            url=(f'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{zoom}/{c}/{r}.png' if kind=='dem' else
                 f'https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/{zoom}/{r}/{c}')
            img=Image.open(fetch(url,cache/f'{kind}-{zoom}-{c}-{r}'))
            assert img.size==(256,256)
            images.paste(img,((c-i)*256,(r-j)*256))
    data=np.array(images)
    coords=[(v-j)*256-.5,(u-i)*256-.5]
    if kind=='dem':
        raw=data[:,:,0].astype(float)*256+data[:,:,1]+data[:,:,2]/256-32768
        return map_coordinates(raw,coords,order=1)
    return Image.fromarray(np.stack([map_coordinates(data[:,:,k],coords,order=1) for k in range(3)],axis=2))

# Keep the original surface intact. Blend the first 5 new cells at the join.
def heights():
    h=mosaic('dem')
    old=np.frombuffer(base64.b64decode(core['H']),'<u2').reshape(core['h'],core['w'])
    assert h.min()>-20 and h.max()<700
    h=np.clip(h*50,0,65535)
    delta=old.astype(float)-h[pad:,pad:]
    for i in range(1,6):
        h[pad:,pad-i]+=delta[:,0]*(1-i/6)
        h[pad-i,pad:]+=delta[0,:]*(1-i/6)
    h[pad:,pad:]=old
    return np.maximum(h,0).round().astype('<u2')

# Surface-only rain can cross the old edge without changing any home calculations.
def routes(h):
    steps=(-cols,cols,-1,1,-cols-1,-cols+1,cols-1,cols+1)
    level=h.ravel().tolist()
    seen=bytearray(len(level))
    directions=bytearray([8])*len(level)
    heap=[]
    for i in range(rows):
        for j in (range(cols) if i in (0,rows-1) else (0,cols-1)):
            k=i*cols+j
            seen[k]=1
            heapq.heappush(heap,(level[k],k))
    order=[]
    while heap:
        z,k=heapq.heappop(heap)
        order.append(k)
        for d,step in enumerate(steps):
            j=k+step
            if j<0 or j>=len(level) or seen[j]:continue
            seen[j]=1
            directions[j]=(d^1) if d<4 else 11-d
            level[j]=max(z,level[j])
            heapq.heappush(heap,(level[j],j))
    count=[1]*len(level)
    for k in reversed(order):
        if directions[k]==8:continue
        best=0
        for d,step in enumerate(steps):
            slope=(level[k]-level[k+step])*(1 if d<4 else .70710678)
            if slope>best:best,directions[k]=slope,d
        count[k+steps[directions[k]]]+=count[k]
    assert sum(count[k] for k in range(len(level)) if directions[k]==8)==len(level)
    d=np.frombuffer(directions,np.uint8)
    return d[::2]|(d[1::2]<<4),count,steps,d

def features():
    query='data=[out:json][timeout:30];(way(891794867);way(1083068639););out geom;'
    path=fetch('https://overpass-api.de/api/interpreter',cache/'west-osm.json','-A','WatershedMap/1.0 (https://github.com/Bruiserhq/lvha-watershed)','--data-urlencode',query,'--compressed')
    to=Transformer.from_crs(4326,26910,always_xy=True)
    result={}
    for e in json.loads(path.read_text())['elements']:
        if e['id'] not in (891794867,1083068639):continue
        x,y=to.transform(*zip(*[(v['lon'],v['lat']) for v in e['geometry']]))
        result[e['id']]=np.column_stack((np.array(x)-origin[0],origin[1]-np.array(y)))
    return result[891794867].mean(axis=0).round().astype(int).tolist(),result[1083068639]

def encode(a):return base64.b64encode(a.tobytes()).decode()

h=heights()
packed,count,steps,d=routes(h)
rock,creek=features()
creek=creek[:next(i for i,(x,z) in enumerate(creek) if x>=-2862)]
print('Big Rock',rock,'upper Miller Creek',creek[0],creek[-1])
# Delineate major tributaries only in the added terrain. The named channel follows OSM.
from scipy.spatial import cKDTree
tree=cKDTree(creek)
def coord(k):return [left+6*(k%cols)+3,top+6*(k//cols)+3]
channel={k for k,q in enumerate(count) if q>=1050 and d[k]<8 and (k%cols<pad or k//cols<pad)}
channel={k for k in channel if tree.query(coord(k))[0]>28}
up={}
for k in channel:
    j=k+steps[d[k]]
    up[j]=up.get(j,0)+1
lines=[dict(m=1,p=creek.round(1).ravel().tolist(),a=30)]
for k in sorted(channel):
    if up.get(k)==1:continue
    p=coord(k)
    j=k
    while j in channel:
        j+=steps[d[j]]
        p.extend(coord(j))
        if up.get(j)!=1:break
    if len(p)>=6:lines.append(dict(m=0,a=round(count[k]*36/4046.86,1),p=p))
extra=np.concatenate((h[:pad].ravel(),h[pad:,:pad].ravel()))
obj=dict(pad=pad,rock=rock,H=encode(extra),D=encode(packed),lines=lines)
(public/'headwaters.js').write_text('window.HEADWATERS='+json.dumps(obj,separators=(',',':'))+';\n')
mosaic('photo').save(public/'headwaters.webp',quality=86)

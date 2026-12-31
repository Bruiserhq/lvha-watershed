"""Build a local, north-up relief map using a WGS84 center and metric radius."""
import argparse, base64, heapq, json, math, struct, subprocess, tempfile
from datetime import datetime, timezone
from pathlib import Path
from PIL import Image
from pyproj import Transformer

ROOT = Path(__file__).resolve().parents[1]
SOURCE = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/'
CREDIT = 'https://github.com/tilezen/joerd/blob/master/docs/attribution.md'


def route(h, n):
    """Priority flood with an outward parent for flats and filled depressions."""
    parent = [-2]*len(h)
    filled = h.copy()
    heap = []
    for k, v in enumerate(h):
        if k%n in (0,n-1) or k//n in (0,n-1):
            parent[k] = -1
            heapq.heappush(heap,(v,k))
    order = []
    while heap:
        level,k = heapq.heappop(heap)
        order.append(k)
        for delta in (-n-1,-n,-n+1,-1,1,n-1,n,n+1):
            j = k+delta
            if not 0<=j<len(h) or abs(j%n-k%n)>1 or parent[j]!=-2:
                continue
            parent[j] = k
            filled[j] = max(level,h[j])
            heapq.heappush(heap,(filled[j],j))
    # Prefer the steepest lower neighbor. Equal-height links only go to earlier cells.
    area = [1]*len(h)
    for k in reversed(order):
        if parent[k]<0:
            continue
        best = 0
        for delta in (-n-1,-n,-n+1,-1,1,n-1,n,n+1):
            j = k+delta
            slope = (filled[k]-filled[j])/(1 if abs(delta) in (1,n) else math.sqrt(2))
            if slope>best:
                best,parent[k] = slope,j
        area[parent[k]] += area[k]
    if sum(a for a,j in zip(area,parent) if j<0)!=len(h):
        raise ValueError('Unresolved drainage cycle')
    return parent,area,filled


def build(lat,lon,radius,name,out,cache,unit="km"):
    if not (-85<lat<85 and -180<=lon<=180 and 100<=radius<=50000):
        raise ValueError('Use latitude within ±85°, longitude within ±180°, radius 100 m to 50 km')
    if out.exists() and any(out.iterdir()):
        raise ValueError('Choose an empty output directory')
    # Centered azimuthal equidistant projection preserves distance and bearing from center.
    proj = f'+proj=aeqd +lat_0={lat} +lon_0={lon} +datum=WGS84 +units=m'
    inverse = Transformer.from_crs(proj,'EPSG:4326',always_xy=True)
    span = 2.6*radius
    equator = 40075016.686*math.cos(math.radians(lat))/256
    zoom = min(15,math.ceil(math.log2(equator*260/span)))
    pixel = equator/2**zoom
    half = min(180,max(12,round(span/(2*pixel))))
    n = half*2+1
    step = span/(2*half)
    size = 256*2**zoom
    tiles = {}
    cache.mkdir(parents=True,exist_ok=True)
    def sample(px,py):
        px %= size
        tx,ty = px//256,py//256
        key = f'{zoom}/{tx}/{ty}.png'
        if key not in tiles:
            path = cache/key.replace('/','-')
            if not path.exists():
                with tempfile.NamedTemporaryFile(dir=cache,delete=False) as tmp:
                    try:
                        subprocess.run(['curl','-fsS','--retry','2','--max-time','40',SOURCE+key,'-o',tmp.name],check=True)
                        with Image.open(tmp.name) as im:
                            if im.size!=(256,256): raise ValueError(key)
                            im.verify()
                        Path(tmp.name).replace(path)
                    finally:
                        Path(tmp.name).unlink(missing_ok=True)
            with Image.open(path) as im: tiles[key]=im.convert('RGBA')
        r,g,b,a=tiles[key].getpixel((px%256,py%256))
        if not a or (r==0 and g==0): raise ValueError('Missing elevation in '+key)
        return r*256+g+b/256-32768
    h=[]
    for row in range(n):
        for col in range(n):
            x,y=inverse.transform((col-half)*step,(half-row)*step)
            if abs(y)>85.05112: raise ValueError('Extent exceeds tile coverage')
            u=(x+180)/360*size-.5
            v=(1-math.asinh(math.tan(math.radians(y)))/math.pi)*size/2-.5
            i,j=math.floor(u),math.floor(v)
            a,b=u-i,v-j
            h.append((1-b)*((1-a)*sample(i,j)+a*sample(i+1,j))+b*((1-a)*sample(i,j+1)+a*sample(i+1,j+1)))
    visible = [v for k,v in enumerate(h) if math.hypot(k%n-half,k//n-half)*step <= radius]
    if max(visible)-min(visible)<1: raise ValueError('Insufficient relief for useful terrain routing')
    parent,area,filled=route(h,n)
    meta=dict(name=name,latitude=lat,longitude=lon,radius_m=radius,display_unit=unit,grid_m=step,n=n,
              projection=proj,tile_spacing_m=pixel,extent_m=span,
              source='Mapzen Terrain Tiles',attribution=CREDIT,tiles=[SOURCE+k for k in sorted(tiles)],
              built_utc=datetime.now(timezone.utc).isoformat(),max_fill_m=max(f-z for f,z in zip(filled,h)),
              limitations='Terrain only. Flow is clipped at the circle. Upstream coverage is incomplete. No storm drains, homes, or flood predictions.')
    def pack(fmt,values):
        return base64.b64encode(struct.pack('<'+str(len(values))+fmt,*values)).decode()
    data=dict(meta,height=pack('f',h),next=pack('i',parent),area=pack('I',area))
    html=(ROOT/'assets/relief.html').read_text().replace('__MAP_DATA__',json.dumps(data).replace('<',r'\u003c'))
    out.mkdir(parents=True,exist_ok=True)
    (out/'sources.json').write_text(json.dumps(meta,indent=2))
    (out/'index.html').write_text(html)
    print(out/'index.html', n, 'cells across,',round(step,1),'m spacing,',len(tiles),'tiles')


if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('--center',nargs=2,type=float,required=True,metavar=('LAT','LON'))
    p.add_argument('--radius',type=float,default=1.5)
    p.add_argument('--unit',choices=['km','mi','m'],default='km')
    p.add_argument('--name',default='Local watershed')
    p.add_argument('--out',type=Path,required=True)
    p.add_argument('--cache',type=Path,default=Path.home()/'.cache/watershed-map')
    args=p.parse_args()
    build(*args.center,args.radius*{'km':1000,'mi':1609.344,'m':1}[args.unit],args.name,args.out,args.cache,args.unit)

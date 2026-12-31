# Downloads Marin County's lidar surface (roofs and trees) and bare ground models, as 500 m squares at 0.5 m a pixel.
# Usage: python survey.py <cache folder>. Finished squares are kept, so it is safe to rerun.
import sys,os,io,urllib.request,urllib.parse
from concurrent.futures import ThreadPoolExecutor
from PIL import Image
C=sys.argv[1]
AREA=dict(lv=(534200,4208400,540700,4211900),orris=(539500,4206800,540500,4207800))
def job(a):
    n,x,y=a;p=f'{C}/{n}_{x}_{y}.tif'
    if os.path.exists(p):return 'kept'
    q=dict(bbox=f'{x},{y},{x+500},{y+500}',bboxSR=26910,imageSR=26910,size='1000,1000',format='tiff',pixelType='F32',interpolation='RSP_BilinearInterpolation',f='image')
    for t in range(4):
        try:
            b=urllib.request.urlopen(urllib.request.Request(f'https://gis.marinpublic.com/arcgis/rest/services/LIDAR/{n}_Harn/ImageServer/exportImage?'+urllib.parse.urlencode(q),headers={'User-Agent':'generic-client'}),timeout=40).read()
            assert Image.open(io.BytesIO(b)).size==(1000,1000);open(p,'wb').write(b);return 'got'
        except Exception as e:err=str(e)[:80]
    return f'failed {a} {err}'
J=[(n,x,y) for a in AREA.values() for x in range(a[0],a[2],500) for y in range(a[1],a[3],500) for n in('DSM','DEM')]
with ThreadPoolExecutor(3) as ex:R=list(ex.map(job,J))
print(len(J),{r:R.count(r) for r in set(R)})

# Orris Terrace area: the hill above, the street, and Gallinas Creek below. Same method and file layout as build3.py.
import numpy as np,json,sys,base64,re,io
from scipy import ndimage as ni
from PIL import Image,ImageDraw
from pyproj import Transformer
S,OUT=sys.argv[1:3];sys.path.insert(0,S+'/code');A0=sys.argv;src=open(S+'/code/flow3.py').read();i=src.index('@njit');j=src.index('pipes=[p for f');from numba import njit
exec(src[i:j].replace('cache=True',''))
import expose
D=S+'/orris/';T=Transformer.from_crs(4326,26910,always_xy=True).transform;OX,OY=537100,4209500
J=lambda n:json.load(open(D+n))
z1=np.load(D+'z1.npy');X0,Y1=539204,4208302;c=3;H,W=z1.shape[0]//3,z1.shape[1]//3;ac=9/4046.86
paths=lambda n:[[tuple(q[:2]) for q in p] for f in J(n)['features'] for p in f['geometry'].get('paths',[])]
import collections;print(collections.Counter(f['attributes'].get('CH_Type') for f in J('C_Channels.json')['features']))
P1=paths('C_Pipes.json');CH=[(f['attributes'].get('CH_Type') or '',[tuple(q[:2]) for q in p]) for f in J('C_Channels.json')['features'] for p in f['geometry'].get('paths',[])]
O=J('osm.json')['elements'];crk=[[T(q['lon'],q['lat']) for q in e['geometry']] for e in O if e['tags'].get('name')=='Gallinas Creek North Fork']
def mask(L,cell,w,shape):
  m=Image.new('1',shape[::-1]);d=ImageDraw.Draw(m)
  for p in L:d.line([((a-X0)/cell,(Y1-b)/cell) for a,b in p],fill=1,width=w)
  return np.array(m)
pm1=mask(P1,1,1,z1.shape);cm1=mask([p for _,p in CH],1,2,z1.shape);km1=mask(crk,1,3,z1.shape)
b=np.minimum(np.minimum(z1-2.*cm1,z1-3.*pm1),z1-4.*km1);f1,R1,a1=flow(b,1.)
z=z1[:H*3,:W*3].reshape(H,3,W,3).mean((1,3));r,q=np.where(a1>=300);lo=np.full((H,W),np.inf);np.minimum.at(lo,(np.minimum(r//3,H-1),np.minimum(q//3,W-1)),f1[r,q]);zb=np.where(np.isfinite(lo),lo-8,z)
f,R,acc=flow(zb,3.);pm=mask(P1,3,1,(H,W));mil=mask(crk,3,6,(H,W));ml=mask(crk,3,1,(H,W))
gy,gx=np.gradient(ni.gaussian_filter(z,1),3);sl=100*np.hypot(gx,gy)
o=np.argsort(-f.ravel(),kind='stable');st=((sl>30)*ac).ravel()
for k in o:
  if R[k]>=0:st[R[k]]+=st[k]
st=st.reshape(H,W);pmd=ni.binary_dilation(pm);dit=mask([p for _,p in CH],3,2,(H,W))
hz=((st>=2)&(acc>4000)|dit&(acc>=2000))&~mil&~pmd;dR=ni.distance_transform_edt(~hz)*3;dM=ni.distance_transform_edt(~ml)*3
# crop: ridge above to creek below
cx0,cy1,w,h=(539600-X0)//3,(Y1-4207762)//3,252,320;xs,ys=X0+cx0*3,Y1-cy1*3;C=lambda a:a[cy1:cy1+h,cx0:cx0+w]
hu=np.round(C(z).reshape(h//2,2,w//2,2).mean((1,3)).clip(0)*50).astype('<u2');b64=lambda a:base64.b64encode(a).decode()
N=[(-1,0),(1,0),(0,-1),(0,1),(-1,-1),(-1,1),(1,-1),(1,1)];idx=np.arange(H*W);dr=R//W-idx//W;dc=R%W-idx%W;code=np.full(H*W,8,np.uint8)
for n,(u,v) in enumerate(N):code[(R>=0)&(dr==u)&(dc==v)]=n
code=C(code.reshape(H,W)).ravel();pk=(code[::2]|(code[1::2]<<4)).astype(np.uint8)
inb=lambda a,b,m=6:xs+m<a<xs+w*3-m and ys-h*3+m<b<ys-m
rel=lambda p:[round(float(v),1) for a,b in p for v in(a-OX,OY-b)]
def clip(p):
  # keep the runs of a line that lie inside the area
  o=[];cur=[]
  for (a,b),(e,g) in zip(p,p[1:]):
    n=max(1,int(np.hypot(e-a,g-b)/6))
    for t in range(n):
      q=(a+(e-a)*t/n,b+(g-b)*t/n)
      if inb(*q):cur.append(q)
      else:
        if len(cur)>1:o.append(cur)
        cur=[]
  if cur and inb(*p[-1]):cur.append(p[-1])
  if len(cur)>1:o.append(cur)
  return o
AA=acc.ravel();ch=(AA>=2500)&(R>=0)&~(pmd&~mil).ravel();ups=np.zeros(H*W,int);k=np.where(ch)[0];np.add.at(ups,R[k],1);L=[]
for i in k[ups[k]!=1]:
  p=[i];j=R[i]
  while j>=0 and ch[j]:
    p.append(j)
    if ups[j]!=1:break
    j=R[j]
  p=np.array(p);p=p[(p%W>cx0+1)&(p%W<cx0+w-2)&(p//W>cy1+1)&(p//W<cy1+h-2)]
  if len(p)<4 or np.abs(np.diff(p%W)).max()>1:continue
  s=st.ravel()[p]>=2;cut=[0]+[int(v) for v in np.where(np.diff(s.astype(int)))[0]+1]+[len(p)-1]
  for u,v in zip(cut,cut[1:]):
    Q=p[u:v+1]
    if len(Q)<2:continue
    q=np.r_[Q[:-1:3],Q[-1]];x=X0+(q%W+.5)*3-OX;y=OY-(Y1-(q//W+.5)*3);x,y=x.astype(float),y.astype(float)
    if len(q)>4:x[1:-1]=(x[:-2]+2*x[1:-1]+x[2:])/4;y[1:-1]=(y[:-2]+2*y[1:-1]+y[2:])/4
    m=len(Q)//2;L.append(dict(a=round(AA[Q[m]]*1/4046.86,1),s=round(float(st.ravel()[Q[m]]),1),m=int(mil.ravel()[Q].mean()>.5),p=[round(float(v),1) for t in zip(x,y) for v in t]))
AD=[(int(a['attributes']['Number']),a['geometry']['x'],a['geometry']['y']) for a in J('addr.json')['features']]
def inside(p,x,y):
  r=False;j=len(p)-1
  for i in range(len(p)):
    if (p[i,1]>y)!=(p[j,1]>y) and x<(p[j,0]-p[i,0])*(y-p[i,1])/(p[j,1]-p[i,1])+p[i,0]:r=not r
    j=i
  return r
B0=[np.array([T(q['lon'],q['lat']) for q in e['geometry']])[:-1] for e in O if 'building' in e['tags']];B0=[p for p in B0 if len(p)>2 and all(inb(*q) for q in p)];B=[];adr=[]
for n,x,y in sorted(AD):
  hit=[p for p in B0 if inside(p,x,y)] or sorted([p for p in B0 if np.hypot(*(p.mean(0)-(x,y)))<14],key=lambda p:np.hypot(*(p.mean(0)-(x,y))))[:1];bi=-1
  m=np.zeros((H,W),bool)
  if hit:
    B.append(hit[0]);bi=len(B)-1;im=Image.new('1',(W,H));ImageDraw.Draw(im).polygon([((a-X0)/3,(Y1-b)/3) for a,b in hit[0]],fill=1,outline=1);m=np.array(im);x,y=hit[0].mean(0)
  else:m[int((Y1-y)/3),int((x-X0)/3)]=1
  adr.append([f'{n} Orris Ter',round(x-OX,1),round(OY-y,1),bi,round(float(dR[m].min())*3.28084),round(float(dM[m].min())*3.28084),round(float(z[m].mean())*3.28084),9999,0,0])
kk=np.where((AA>=2500)&(st.ravel()>=.7)&~pmd.ravel()&~mil.ravel()&(R>=0))[0];kk=kk[pmd.ravel()[R[kk]]];IN=[]
for k in sorted(kk.tolist(),key=lambda k:-AA[k]):
  x,y=X0+(k%W+.5)*3,Y1-(k//W+.5)*3
  if inb(x,y) and all(np.hypot(x-q[0]-OX,OY-q[1]-y)>25 for q in IN):IN.append([round(x-OX,1),round(OY-y,1),round(AA[k]/4046.86,1),round(float(st.ravel()[k]),1)])
lab={}
for e in O:
  t=e['tags']
  if t.get('highway') and t.get('name') and t['highway'] not in('footway','path','service'):
    q=[T(p['lon'],p['lat']) for p in e['geometry']];q=[k for k in q if inb(*k,25)]
    if len(q)>1 and len(q)>lab.get(t['name'],(0,))[0]:lab[t['name']]=(len(q),round(q[len(q)//2][0]-OX),round(OY-q[len(q)//2][1]))
main=json.loads(open(S+'/../scratchpad/site7/data.js').read()[11:-1])
o0=[a for a in adr];mx,mz=np.mean([a[1] for a in o0]),np.mean([a[2] for a in o0])
M=dict(area='Orris Terrace',creek='Gallinas Creek',cx=main['cx'],pipes=[rel(q) for p in P1 for q in clip(p)],inlets=IN,dit=[['City record',rel(q)] for t,p in CH for q in clip(p) if np.mean([dM[int((Y1-b)/3),int((a-X0)/3)]<14 for a,b in q])<.5],w=w//2,h=h//2,x0=xs-OX,z0=-(ys-OY),home=[round(mx),round(mz)],src='City of San Rafael',H=b64(hu.tobytes()),D=b64(pk.tobytes()),ch=L,b=[rel(p) for p in B],labs=[[re.sub(r' Drive$',' Dr',re.sub(r' Road$',' Rd',re.sub(r' Lane$',' Ln',re.sub(r' Parkway$',' Pkwy',n)))),v[1],v[2]] for n,v in lab.items()],places=[['Gallinas Creek',540080-OX,OY-4206905]],addr=adr,sat='data:image/jpeg;base64,'+b64(open(D+'satc.jpg','rb').read()))
FZ=J('fema.json')['features'];XY={n:(x,y) for n,x,y in AD}
for a,r in zip(adr,expose.all_(M)):
  x,y=XY[int(a[0].split()[0])];zn=[f['attributes']['ZONE_SUBTY'] for f in FZ if sum(inside(np.array(g),x,y) for g in f['geometry']['rings'])%2];a+=[r[0],int(any('0.2' in v for v in zn))]
s='window.MAP='+json.dumps(M,separators=(',',':'),default=float)+';';open(OUT,'w').write(s);print('MB',len(s)/1e6,'bld',len(B),'inlets',IN,'pipes',len(M['pipes']),'dit',len(M['dit']),'ch',len(L),lab.keys())
print('addr, ft to ditch, ft to creek, elev, hillside acres if drains fail');[print(a[0],a[4],a[5],a[6],a[10],a[3]>=0) for a in adr]

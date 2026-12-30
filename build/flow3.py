import numpy as np,json,sys,time
from numba import njit
from PIL import Image,ImageDraw
from scipy import ndimage as ni
sys.path.insert(0,sys.argv[1]+'/code')
from ditches import DITCH,CREEK
S=sys.argv[1];D=S+'/ditch/';t0=time.time()
@njit(cache=True)
def flow(z,cell):
  H,W=z.shape;n=H*W;f=z.copy().ravel();rec=np.full(n,-1,np.int32);done=np.zeros(n,np.uint8);order=np.empty(n,np.int32);m=0
  hk=np.empty(n+5,np.float64);hv=np.empty(n+5,np.int32);sz=0
  DR=(-1,1,0,0,-1,-1,1,1);DC=(0,0,-1,1,-1,1,-1,1)
  def_push=0
  for i in range(H):
    for j in range(W):
      if i==0 or j==0 or i==H-1 or j==W-1:
        k=i*W+j;done[k]=1;c=sz;sz+=1
        while c>0:
          p=(c-1)>>1
          if hk[p]<=f[k]:break
          hk[c]=hk[p];hv[c]=hv[p];c=p
        hk[c]=f[k];hv[c]=k
  while sz>0:
    k=hv[0];sz-=1;lk=hk[sz];lv=hv[sz];c=0
    while True:
      q=2*c+1
      if q>=sz:break
      if q+1<sz and hk[q+1]<hk[q]:q+=1
      if hk[q]>=lk:break
      hk[c]=hk[q];hv[c]=hv[q];c=q
    hk[c]=lk;hv[c]=lv;order[m]=k;m+=1;i=k//W;j=k%W
    for d in range(8):
      a=i+DR[d];b=j+DC[d]
      if a<0 or b<0 or a>=H or b>=W:continue
      u=a*W+b
      if done[u]:continue
      done[u]=1;f[u]=max(f[u],f[k]+1e-5);rec[u]=k;c=sz;sz+=1
      while c>0:
        p=(c-1)>>1
        if hk[p]<=f[u]:break
        hk[c]=hk[p];hv[c]=hv[p];c=p
      hk[c]=f[u];hv[c]=u
  R=rec.copy()
  for i in range(1,H-1):
    for j in range(1,W-1):
      k=i*W+j;best=0.
      for d in range(8):
        u=(i+DR[d])*W+j+DC[d];s=(f[k]-f[u])/(cell*(1.41421356 if d>3 else 1.))
        if s>best:best=s;R[k]=u
  acc=np.ones(n)
  # filled surface strictly ordered, so reverse pop order is a valid upstream-first order
  for q in range(m-1,-1,-1):
    k=order[q]
    if R[k]>=0:acc[R[k]]+=acc[k]
  return f.reshape(H,W),R,(acc*cell*cell).reshape(H,W)
pipes=[p for f in json.load(open(D+'C_Pipes.json'))['features'] for p in f['geometry'].get('paths',[])]
def mask(shape,x0,y1,c,w=1,pipes=pipes):
  m=Image.new('1',shape[::-1]);d=ImageDraw.Draw(m)
  for p in pipes:d.line([((a-x0)/c,(y1-b)/c) for a,b in p],fill=1,width=w)
  return np.array(m)
X0,Y1,W1,H1=535200,4211700,4200,2800
z1=np.zeros((H1,W1))
for x in(535200,536600,538000):
  for y in(4208900,4209600,4210300,4211000):z1[Y1-y-700:Y1-y,x-X0:x-X0+1400]=np.array(Image.open(f'{D}e_{x}_{y}.tif'))
assert z1.min()>-5
g=np.load(S+'/data/v2_flow.npz');z3=g['z'].astype(float);x0,y1=534201,4212100;H,W=z3.shape;sl=g['sl'];acc3=g['acc']
pm1=mask(z1.shape,X0,Y1,1.);pm3=mask(z3.shape,x0,y1,3.)
out={}
dm=mask(z1.shape,X0,Y1,1.,2,[p for _,p in DITCH])
cl=[]
for (xa,ya),(xb,yb) in zip(CREEK,CREEK[1:]):
  n=int(max(abs(xb-xa),abs(yb-ya))*2)+1;cl+=[(xa+(xb-xa)*t/n,ya+(yb-ya)*t/n) for t in range(n)]
crk=np.full(z1.shape,np.inf);lv=np.inf
for n,(x,y) in enumerate(cl):
  r,c=int(Y1-y),int(x-X0);lv=min(lv,z1[r-1:r+2,c-1:c+2].min()-4)-.002
  crk[r:r+2,c:c+2]=np.minimum(crk[r:r+2,c:c+2],lv)
for nm,pm in(('A',True),('B',False)):
  b=np.minimum(z1-2.*dm,z1-3.*pm1) if pm else z1-1.*dm
  b=np.minimum(b,crk);f,R,a=flow(b,1.);print(nm,'1m flow',round(time.time()-t0,1),flush=True)
  if nm=='A':np.savez_compressed(D+'f1A.npz',acc=a.astype(np.float32),R=R)
  chn=a>=300
  r,c=np.where(chn);R3=((y1-(Y1-r-.5))/3).astype(int);C3=((X0+c+.5-x0)/3).astype(int)
  lo=np.full((H,W),np.inf);np.minimum.at(lo,(R3,C3),f[r,c])
  inr=np.zeros((H,W),bool);inr[int((y1-Y1)/3)+1:int((y1-Y1+H1)/3)-1,int((X0-x0)/3)+1:int((X0-x0+W1)/3)-1]=1
  zb=z3.copy();q=np.isfinite(lo)&inr;zb[q]=lo[q]-8
  o=~inr&(acc3>=4000);zb[o]-=8
  if pm:
    o=~inr&pm3;zb[o]=np.minimum(zb[o],z3[o]-8)
  f3,Rr,a3=flow(zb,3.);out['f'+nm],out['R'+nm],out['acc'+nm]=f3,Rr,a3;print(nm,'3m',round(time.time()-t0,1),flush=True)
np.savez_compressed(S+'/data/v3_flow.npz',z=z3,sl=sl,pm=pm3,**out)
# trace: hillside above the ditch between Mt Foraker and Mt Shasta, both variants
for nm in'AB':
  R=out['R'+nm]
  for x,y in((537120,4209640),(537160,4209660),(537074,4209498)):
    k=int((y1-y)/3)*W+int((x-x0)/3);p=[]
    while k>=0 and len(p)<900:p.append((round(x0+(k%W)*3),round(y1-(k//W)*3)));k=R[k]
    print(nm,(x,y),p[::12][:14],'acc at house' ,round(out['acc'+nm][int((y1-4209498)/3),int((537074-x0)/3)]/4046.86,2))

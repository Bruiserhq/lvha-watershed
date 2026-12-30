# Overwhelmed case: no ditches, pipes, curbs or gutters. Water leaves each cell toward every lower neighbor,
# in proportion to slope, on the 6 m ground surface the map page already carries.
import numpy as np,json,sys,base64
from numba import njit
from scipy import ndimage as ni
from PIL import Image,ImageDraw
@njit(cache=True)
def fill(z):
  H,W=z.shape;n=H*W;f=z.copy().ravel();done=np.zeros(n,np.uint8);order=np.empty(n,np.int32);m=0;hk=np.empty(n+5);hv=np.empty(n+5,np.int32);sz=0
  DR=(-1,1,0,0,-1,-1,1,1);DC=(0,0,-1,1,-1,1,-1,1)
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
      done[u]=1;f[u]=max(f[u],f[k]+1e-3);c=sz;sz+=1
      while c>0:
        p=(c-1)>>1
        if hk[p]<=f[u]:break
        hk[c]=hk[p];hv[c]=hv[p];c=p
      hk[c]=f[u];hv[c]=u
  return f,order
@njit(cache=True)
def spread(f,order,H,W,src,ex):
  A=src.copy();DR=(-1,1,0,0,-1,-1,1,1);DC=(0,0,-1,1,-1,1,-1,1);w=np.zeros(8)
  for q in range(H*W-1,-1,-1):
    k=order[q];i=k//W;j=k%W
    if i==0 or j==0 or i==H-1 or j==W-1:continue
    t=0.
    for d in range(8):
      s=(f[k]-f[(i+DR[d])*W+j+DC[d]])/(1.41421356 if d>3 else 1.);w[d]=s**ex*(.354 if d>3 else .5) if s>0 else 0.;t+=w[d]
    if t<=0:continue
    for d in range(8):
      if w[d]>0:A[(i+DR[d])*W+j+DC[d]]+=A[k]*w[d]/t
  return A
def run(M,ex=1.1):
  W,H=M['w'],M['h'];z=np.frombuffer(base64.b64decode(M['H']),'<u2').reshape(H,W).astype(float)/50;f,o=fill(z)
  gy,gx=np.gradient(ni.gaussian_filter(z,1),6);hill=(np.hypot(gx,gy)>.30);ac=36/4046.86
  return z,f,o,spread(f,o,H,W,(hill*ac).ravel(),ex).reshape(H,W),spread(f,o,H,W,np.full(H*W,ac),ex).reshape(H,W)
def foot(M,a,pad=1):
  W,H=M['w'],M['h'];m=Image.new('1',(W,H));d=ImageDraw.Draw(m);p=lambda x,y:((x-M['x0'])/6,(y-M['z0'])/6)
  if a[3]>=0:b=M['b'][a[3]];d.polygon([p(b[i],b[i+1]) for i in range(0,len(b),2)],fill=1,outline=1)
  else:d.point(p(a[1],a[2]),fill=1)
  return np.array(m)
if __name__=='__main__':
  S=sys.argv[1];M=json.loads(open(S+'/site7/data.js').read()[11:-1])
  import re
  for ex in(1.1,2.,4.):
    z,f,o,A,T=run(M,ex);R={}
    for a in M['addr']:
      if not(a[8] or 'Mt ' in a[0]):continue
      j,i=int((a[1]-M['x0'])/6),int((a[2]-M['z0'])/6)
      if a[3]>=0:
        b=np.array(M['b'][a[3]]);j0,j1=int((b[::2].min()-M['x0'])/6),int((b[::2].max()-M['x0'])/6);i0,i1=int((b[1::2].min()-M['z0'])/6),int((b[1::2].max()-M['z0'])/6)
      else:j0=j1=j;i0=i1=i
      R[a[0]]=(round(float(A[i0:i1+1,j0:j1+1].max()),2),round(float(T[i0:i1+1,j0:j1+1].max()),2),a[4],a[7])
    v=np.array([r[0] for r in R.values()]);print('\nEX',ex,'homes',len(v),'pct',np.percentile(v,[10,25,50,75,90,97]).round(2),{t:int((v>=t).sum()) for t in(.25,.5,1,2,5,10)})
    for s in('Mt Palomar Ct','Mt Tenaya Ct','Mt Tenaya Dr','Mt Darwin Ct','Mt Foraker Dr','Oak Mountain Ct','Mt Shasta Dr'):print(s,sorted([(int(k.split()[0]),)+r[:2] for k,r in R.items() if k.endswith(s)]))

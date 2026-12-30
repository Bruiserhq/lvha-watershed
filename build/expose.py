# Per home: hillside acres whose runoff would come within 30 ft if ditches and pipes fail. Same steps as the page.
import numpy as np,json,sys,base64
from numba import njit
from scipy import ndimage as ni
from spread import fill
@njit(cache=True)
def back(f,order,pos,H,W,tg,out,ex):
  # share of each cell's water that reaches the target cells
  DR=(-1,1,0,0,-1,-1,1,1);DC=(0,0,-1,1,-1,1,-1,1);out[:]=0;q0=H*W
  for k in tg:
    out[k]=1.
    if pos[k]<q0:q0=pos[k]
  for q in range(q0,H*W):
    k=order[q];i=k//W;j=k%W
    if out[k]==1. or i==0 or j==0 or i==H-1 or j==W-1:continue
    t=0.;s=0.
    for d in range(8):
      u=(i+DR[d])*W+j+DC[d];g=(f[k]-f[u])/(1.41421356 if d>3 else 1.)
      if g>0:
        w=g**ex*(.354 if d>3 else .5);t+=w;s+=w*out[u]
    if t>0:out[k]=min(s/t,.999999)
def setup(M):
  W,H=M['w'],M['h'];z=np.frombuffer(base64.b64decode(M['H']),'<u2').reshape(H,W).astype(float)/50;f,o=fill(z);pos=np.empty(H*W,np.int64);pos[o]=np.arange(H*W)
  gy,gx=np.gradient(z,6);return W,H,z,f,o,pos,(np.hypot(gx,gy)>.30).ravel()
def cells(M,a,z,R=9.2,drop=1.):
  # cell centers within R meters of the building box corners or walls, not more than drop below the home
  W,H=M['w'],M['h'];X=lambda c:M['x0']+(c+.5)*6;Z=lambda r:M['z0']+(r+.5)*6
  P=np.array(M['b'][a[3]]).reshape(-1,2) if a[3]>=0 else np.array([[a[1]-6,a[2]-6],[a[1]+6,a[2]-6],[a[1]+6,a[2]+6],[a[1]-6,a[2]+6]]);Q=np.roll(P,-1,0)
  g=z[int((a[2]-M['z0'])/6),int((a[1]-M['x0'])/6)];r=[]
  for i in range(max(0,int((P[:,1].min()-R-M['z0'])/6)),min(H-1,int((P[:,1].max()+R-M['z0'])/6))+1):
    for j in range(max(0,int((P[:,0].min()-R-M['x0'])/6)),min(W-1,int((P[:,0].max()+R-M['x0'])/6))+1):
      p=np.array([X(j),Z(i)]);e=Q-P;t=np.clip(((p-P)*e).sum(1)/np.maximum(1e-9,(e*e).sum(1)),0,1);d=np.hypot(*(p-P-e*t[:,None]).T).min()
      c=(P[:,1]>p[1])!=(Q[:,1]>p[1]);ins=(c&(p[0]<(Q[:,0]-P[:,0])*(p[1]-P[:,1])/np.where(e[:,1]==0,1e-9,e[:,1])+P[:,0])).sum()%2
      if (d<=R or ins) and z[i,j]>=g-drop:r.append(i*W+j)
  return np.array(r or [int((a[2]-M['z0'])/6)*W+int((a[1]-M['x0'])/6)],np.int64)
def all_(M,ex=1.1):
  W,H,z,f,o,pos,hill=setup(M);out=np.zeros(H*W);ac=36/4046.86;R=[]
  for a in M['addr']:
    back(f,o,pos,H,W,cells(M,a,z),out,ex);R.append((round(float(out[hill].sum()*ac),1),round(float(out.sum()*ac),1)))
  return R
if __name__=='__main__':
  S=sys.argv[1];M=json.loads(open(S+'/site7/data.js').read()[11:-1]);R=all_(M);json.dump(R,open(S+'/data/expose.json','w'))
  D={a[0]:r+(a[4],a[7],a[8]) for a,r in zip(M['addr'],R)};lv=[r[0] for a,r in zip(M['addr'],R) if a[8]];v=[r[0] for r in R]
  for n,q in(('LVHA streets',lv),('whole valley',v)):print(n,len(q),np.percentile(q,[25,50,75,90]).round(1),{t:sum(x>=t for x in q) for t in(1,2,5,10,20,40)})
  for s in('Mt Palomar Ct','Mt Tenaya Ct','Mt Tenaya Dr','Mt Darwin Ct','Mt Foraker Dr','Oak Mountain Ct','Mt Burney Ct','Rubicon Ct','Mt Rainier Dr','Bridgegate Dr'):print(s,sorted([(int(k.split()[0]),r[0]) for k,r in D.items() if k.endswith(s)]))
  print('Idylberry south 2006',sorted([(int(a[0].split()[0]),r[0]) for a,r in zip(M['addr'],R) if 'Idylberry' in a[0] and 330<a[1]<850]))

import numpy as np,heapq,sys,tifffile,time
from scipy import ndimage as ni
S=sys.argv[1];n=sys.argv[2];t=time.time()
z=np.hstack([tifffile.imread(f'{S}/v2/dem{i}.tif') for i in(0,1)]).astype(float)
cell=3.0
if n=='house': z=z.reshape(500,2,500,2).mean((1,3));cell=2.0
print(n,z.shape,'nodata',(z<-100).sum(),'range',z.min(),z.max())
H,W=z.shape;f=z.copy();rec=np.full(H*W,-1);done=np.zeros((H,W),bool);q=[];order=[]
for i in range(H):
  for j in ((0,W-1) if 0<i<H-1 else range(W)): heapq.heappush(q,(f[i,j],i,j));done[i,j]=1
N=[(-1,0),(1,0),(0,-1),(0,1),(-1,-1),(-1,1),(1,-1),(1,1)]
while q:
  e,i,j=heapq.heappop(q);order.append(i*W+j)
  for a,b in N:
    r,c=i+a,j+b
    if 0<=r<H and 0<=c<W and not done[r,c]:
      done[r,c]=1;f[r,c]=max(f[r,c],e+1e-5);rec[r*W+c]=i*W+j;heapq.heappush(q,(f[r,c],r,c))
# steepest descent on filled surface
P=np.pad(f,1,constant_values=np.inf);best=np.zeros((H,W));R=rec.copy()
idx=np.arange(H*W).reshape(H,W)
for a,b in N:
  s=(f-P[1+a:H+1+a,1+b:W+1+b])/(cell*(2**.5 if a and b else 1));m=s>best
  best[m]=s[m];R[m.ravel()]=(idx+a*W+b)[m]
edge=np.zeros((H,W),bool);edge[[0,-1]]=1;edge[:,[0,-1]]=1;R[edge.ravel()]=-1
acc=np.ones(H*W);o=np.argsort(-f.ravel(),kind='stable')
Rl=R.tolist();al=acc.tolist()
for k in o.tolist():
  if Rl[k]>=0: al[Rl[k]]+=al[k]
acc=np.array(al).reshape(H,W)*cell*cell
gy,gx=np.gradient(ni.gaussian_filter(z,2/cell*1.5),cell);sl=np.degrees(np.arctan(np.hypot(gx,gy)))
np.savez_compressed(f'{S}/data/{n}_flow.npz',z=z,f=f,R=R,acc=acc,sl=sl,cell=cell);print(n,'done',round(time.time()-t,1))

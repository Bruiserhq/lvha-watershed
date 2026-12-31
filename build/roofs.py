# Real roof shapes from the lidar survey: ridges, low gables and open atriums, one small file per area.
# Usage: python roofs.py <work folder> <public folder>. Needs survey.py and the final data.js / orris.js building lists.
# Each roof is a grid turned to line up with the house, about 0.9 m a cell. Trees over a roof are cut out and filled from the roof beside them.
import sys,json,struct
import numpy as np
from PIL import Image,ImageDraw
from scipy import ndimage as ni
from buildings import look
S,PUB=sys.argv[1:3];OX,OY=537100,4209500
def roof(P):
    # P: outline in UTM metres
    e=np.roll(P,-1,0)-P;L=np.hypot(*e.T);t=np.angle((L*np.exp(4j*np.arctan2(e[:,1],e[:,0]))).sum())/4
    u=np.array([np.cos(t),np.sin(t)]);v=np.array([-u[1],u[0]]);q=np.c_[P@u,P@v];a=q.min(0);w=q.max(0)-a
    n=np.clip(np.round(w/.9).astype(int),2,250);c=w/n;K=6
    im=Image.new('1',(int(n[0])*K,int(n[1])*K));ImageDraw.Draw(im).polygon([tuple(k) for k in (q-a)/c*K],fill=1)
    m=np.array(im).reshape(n[1],K,n[0],K).mean((1,3))>.5
    if m.sum()<4:return None
    o=np.array([-.33,0,.33]);U=a[0]+(np.arange(n[0])[:,None]+.5+o).ravel()*c[0];V=a[1]+(np.arange(n[1])[:,None]+.5+o).ravel()*c[1]
    gu,gv=np.meshgrid(U,V);x=gu*u[0]+gv*v[0];y=gu*u[1]+gv*v[1];r=lambda z:z.reshape(n[1],3,n[0],3).transpose(0,2,1,3).reshape(n[1],n[0],9)
    s=r(look('DSM',x,y));g=np.nanmedian(r(look('DEM',x,y)),2)
    if not np.isfinite(g[m]).all() or not np.isfinite(s[m]).all():return None
    base=float(np.median(g[m]));h=np.median(s,2)-base;hg=h-(g-base);rough=np.percentile(s,85,axis=2)-np.percentile(s,15,axis=2)
    ok=m&(rough<.35)&(hg>1.9)
    if ok.sum()<max(5,.12*m.sum()):h=np.full(h.shape,3.2);keep=m;good=False       # hidden by trees, or built after the survey
    else:
        H=np.sort(h[ok]);lo=np.percentile(H,40);top=min(np.percentile(H,97),lo+7)+.5
        tree=m&((h>top)|((rough>.8)&(h>lo+1.2)));low=m&(hg<1.4)&~tree
        lb,k=ni.label(low);sz=ni.sum(low,lb,range(1,k+1)) if k else [];hole=np.isin(lb,[i+1 for i,z in enumerate(sz) if z>=4])
        if hole.sum()>.45*m.sum():hole[:]=False
        keep=m&~hole;val=keep&~tree&(hg>=1.4)
        if val.sum()<4:return None
        i=ni.distance_transform_edt(~val,return_distances=False,return_indices=True);h=h[tuple(i)];h=ni.median_filter(h,3);good=True
    h=np.clip(h,.5,25)
    kf=np.pad(keep,1).astype(float);hf=np.pad(h,1)*kf;W=lambda z:z[:-1,:-1]+z[1:,:-1]+z[:-1,1:]+z[1:,1:]
    vh=W(hf)/np.maximum(W(kf),1e-9)                               # corner heights, (rows+1, cols+1)
    def runs(k,vh):
        out=[]
        for j in range(k.shape[0]):
            i=0
            while i<k.shape[1]:
                if not k[j,i]:i+=1;continue
                e=i+1
                while e<k.shape[1] and k[j,e]:
                    f=np.arange(i,e+2)
                    if max(np.abs(vh[z,i:e+2]-np.interp(f,[i,e+1],[vh[z,i],vh[z,e+1]])).max() for z in(j,j+1))>.13:break
                    e+=1
                out.append((j,i,e-i,vh[j,i],vh[j,e],vh[j+1,e],vh[j+1,i]));i=e
        return out
    A=runs(keep,vh);B=runs(keep.T,vh.T);ax=int(len(B)<len(A));R=B if ax else A
    org=a[0]*u+a[1]*v
    return dict(o=org,t=t,c=c,n=n,base=base,ax=ax,R=R,good=good,hole=int((m&~keep).sum()),area=float(m.sum()*c[0]*c[1]))
if __name__=='__main__':
    for f,out in(('data.js','roofs.bin'),('orris.js','roofs-orris.bin')):
        s=open(f'{PUB}/{f}').read();key=lambda k:json.JSONDecoder().raw_decode(s[s.rindex('"%s":'%k)+len(k)+3:].lstrip())[0]
        B=key('b');b=[struct.pack('<I',len(B))];st=[0,0,0,0]
        for p in B:
            p=np.array(p).reshape(-1,2);r=roof(np.c_[p[:,0]+OX,OY-p[:,1]])
            if r is None:b.append(struct.pack('<H',0));st[0]+=1;continue
            st[1]+=1;st[2]+=not r['good'];st[3]+=r['hole']>=6
            b.append(struct.pack('<HBBffffff',len(r['R']),int(r['ax']),0,r['o'][0]-OX,OY-r['o'][1],r['t'],r['c'][0],r['c'][1],r['base']))
            for j,i,l,*h in r['R']:b.append(bytes([j,i,l]+[int(round(z*10)) for z in h]))
        d=b''.join(b);open(f'{PUB}/{out}','wb').write(d);print(out,len(d),'bytes | roofs',st[1],'| plain boxes',st[0]+st[2],'| with an atrium or cut-out',st[3])

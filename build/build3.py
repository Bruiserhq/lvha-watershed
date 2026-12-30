import numpy as np,json,sys,base64,io,re
from scipy import ndimage as ni
from scipy.spatial import cKDTree
from pyproj import Transformer
from PIL import Image,ImageDraw
S,O=sys.argv[1:3];V=S+'/v2/';T=Transformer.from_crs(4326,26910,always_xy=True).transform
g=np.load(S+'/data/v3_flow.npz');z,f,R,acc,sl,pm,fB,RB,accB=[g[k] for k in('z','fA','RA','accA','sl','pm','fB','RB','accB')];sys.path.insert(0,S+'/code');from ditches import DITCH,RUBICON
c=3.;x0,y1=534201,4212100;H,W=z.shape;r0,nr=166,1066;OX,OY=537100,4209500;ac=c*c/4046.86;print('dem',z.shape)
X=lambda q:x0+(q+.5)*c-OX
Zz=lambda r:-(y1-(r+.5)*c-OY)
b64=lambda a:base64.b64encode(a).decode()
px=lambda a,b:((a-x0)/c,(y1-b)/c)
W4=json.load(open(V+'o4.json'))['elements'];mline=Image.new('1',(W,H));mw=Image.new('1',(W,H))
for e in W4:
  if e.get('tags',{}).get('waterway') and e['tags'].get('name')=='Miller Creek':
    q=[px(*T(p['lon'],p['lat'])) for p in e['geometry']];ImageDraw.Draw(mline).line(q,fill=1);ImageDraw.Draw(mw).line(q,fill=1,width=14)
mil=np.array(mw);dM=ni.distance_transform_edt(~np.array(mline))*c
def steep(f,R):
  o=np.argsort(-f.ravel(),kind='stable').tolist();Rl=R.tolist();st=((sl>30)*ac).ravel().tolist()
  for k in o:
    if Rl[k]>=0:st[Rl[k]]+=st[k]
  return o,Rl,np.array(st).reshape(H,W)
_,_,stB=steep(fB,RB);o,Rl,st=steep(f,R);pmd=ni.binary_dilation(pm,iterations=1)
ws=mil.ravel().tolist()
for k in reversed(o):
  if Rl[k]>=0 and ws[Rl[k]]:ws[k]=True
ws=np.array(ws).reshape(H,W)
_i=Image.new('1',(W,H));[ImageDraw.Draw(_i).line([px(*q) for q in p],fill=1,width=2) for _,p in DITCH];ditm=np.array(_i)
hz=((st>=2)&(acc>4000)|ditm&(acc>=4000))&~mil&~pmd;dR=ni.distance_transform_edt(~hz)*c;rub=np.zeros((H,W),bool);rub[int((y1-RUBICON[3])/c):int((y1-RUBICON[2])/c),int((RUBICON[0]-x0)/c):int((RUBICON[1]-x0)/c)]=1;rub&=hz;dRn=ni.distance_transform_edt(~(hz&~rub))*c;zc=z[tuple(ni.distance_transform_edt(~rub,return_distances=False,return_indices=True))]
hzB=(stB>=2)&(accB>4000)&~mil;dB=ni.distance_transform_edt(~hzB)*c
h6=z[r0:r0+nr].reshape(nr//2,2,W//2,2).mean((1,3));hu=np.round(h6*50).astype('<u2')
N=[(-1,0),(1,0),(0,-1),(0,1),(-1,-1),(-1,1),(1,-1),(1,1)];idx=np.arange(H*W);dr=R//W-idx//W;dc=R%W-idx%W;code=np.full(H*W,8,np.uint8)
for i,(a,b) in enumerate(N):code[(R>=0)&(dr==a)&(dc==b)]=i
code=code.reshape(H,W)[r0:r0+nr].ravel();pk=(code[::2]|(code[1::2]<<4)).astype(np.uint8)
A=acc.ravel();ch=(A>=4000)&(R>=0)&~pmd.ravel();ups=np.zeros(H*W,int);k=np.where(ch)[0];np.add.at(ups,R[k],1);L=[]
for i in k[ups[k]!=1]:
  P=[i];j=R[i]
  while j>=0 and ch[j]:
    P.append(j)
    if ups[j]!=1:break
    j=R[j]
  P=np.array(P)
  if len(P)<4 or not((P//W>=r0)&(P//W<r0+nr)).all():continue
  # split where the 2 steep-acre threshold is crossed so line color matches the distance test
  s=(st.ravel()[P]>=2);cut=[0]+[int(v) for v in np.where(np.diff(s.astype(int)))[0]+1]+[len(P)-1]
  for u,v in zip(cut,cut[1:]):
    Q=P[u:v+1]
    if len(Q)<2:continue
    q=Q[::3] if (len(Q)-1)%3==0 else np.r_[Q[::3],Q[-1]];xx,yy=X(q%W).astype(float),Zz(q//W).astype(float)
    if len(q)>4:xx[1:-1]=(xx[:-2]+2*xx[1:-1]+xx[2:])/4;yy[1:-1]=(yy[:-2]+2*yy[1:-1]+yy[2:])/4
    m=len(Q)//2;L.append(dict(a=round(A[Q[m]]/4046.86,1),s=round(float(st.ravel()[Q[m]]),1),m=int(mil.ravel()[Q].mean()>.5),p=[round(float(v),1) for t in zip(xx,yy) for v in t]))
inb=lambda a,b,m=15:x0+m<a<x0+W*c-m and y1-(r0+nr)*c+m<b<y1-r0*c-m
seen=set();B=[]
for n in(1,2,3):
  for e in json.load(open(f'{V}o{n}.json'))['elements']:
    if e['id'] in seen or 'geometry' not in e:continue
    seen.add(e['id']);p=[T(q['lon'],q['lat']) for q in e['geometry']];p=p[:-1] if p[0]==p[-1] else p
    if len(p)>2 and all(inb(*q) for q in p):B.append(np.array(p))
cen=np.array([p.mean(0) for p in B]);kt=cKDTree(cen)
def inside(p,x,y):
  r=False;j=len(p)-1
  for i in range(len(p)):
    if (p[i,1]>y)!=(p[j,1]>y) and x<(p[j,0]-p[i,0])*(y-p[i,1])/(p[j,1]-p[i,1])+p[i,0]:r=not r
    j=i
  return r
rec={}
for n in(0,2000,4000,6000):
  for q in json.load(open(f'{V}a{n}.json'))['features']:
    a=q['attributes'];x,y=q['geometry']['x'],q['geometry']['y']
    if not inb(x,y,30) or not a['Number'] or not a['Street']:continue
    if not(ws[int((y1-y)/c),int((x-x0)/c)] or y>4208900):continue
    w=lambda t:' '.join(s.capitalize() for s in (t or '').split());nm=re.sub(r'\s+',' ',f"{a['Number']} {w(a['PreDir'])} {w(a['Street'])} {w(a['Suffix'])}").strip()
    rec.setdefault(nm,[]).append((x,y))
adr=[]
for nm,P in rec.items():
  x,y=np.mean(P,0) if np.ptp(np.array(P),0).max()<40 else P[0];bi=-1;dd,ii=kt.query([x,y],8)
  for d,i in zip(dd,ii):
    if inside(B[i],x,y):bi=int(i);break
  if bi<0 and dd[0]<14:bi=int(ii[0])
  if bi>=0:
    im=Image.new('1',(W,H)) if False else None;q=B[bi];cx,cy=px(*q.mean(0));Xo,Yo=int(cx)-20,int(cy)-20;Xo=max(0,min(W-41,Xo));Yo=max(0,min(H-41,Yo));t=Image.new('1',(41,41));ImageDraw.Draw(t).polygon([(u-Xo,v-Yo) for u,v in(px(*k) for k in q)],fill=1,outline=1);m=np.array(t);w=(slice(Yo,Yo+41),slice(Xo,Xo+41));r=dR[w][m].min();rb=dB[w][m].min();mm=dM[w][m].min();x,y=q.mean(0)
  else:ay,ax=int((y1-y)/c),int((x-x0)/c);r=dR[ay,ax];rb=dB[ay,ax];mm=dM[int((y1-y)/c),int((x-x0)/c)]
  ay,ax=int((y1-y)/c),int((x-x0)/c);far=dRn[w][m].min() if bi>=0 else dRn[ay,ax];hi=(z[ay,ax]-zc[ay,ax])*3.28084;up=round(float(hi)) if r<=76.3 and far>r and hi>=10 and 'Oak Mountain' in nm else 0
  s=nm.split(' ',1)[1];lv=1 if re.match(r'(Mt|Mount) ',s) or s.startswith('Idylberry') else 0
  adr.append([nm,round(x-OX,1),round(OY-y,1),bi,round(float(r)*3.28084),round(float(mm)*3.28084),round(z[int((y1-y)/c),int((x-x0)/c)]*3.28084),round(float(rb)*3.28084),lv,up])
lab={}
for e in W4:
  t=e.get('tags',{})
  if t.get('highway') in('residential','tertiary','secondary','unclassified','primary') and t.get('name'):
    q=[T(p['lon'],p['lat']) for p in e['geometry']];q=[k for k in q if inb(*k,40)]
    if len(q)<2:continue
    l=sum(np.hypot(q[i+1][0]-q[i][0],q[i+1][1]-q[i][1]) for i in range(len(q)-1));m=q[len(q)//2]
    if l>lab.get(t['name'],(0,))[0] and (ws[int((y1-m[1])/c),int((m[0]-x0)/c)] or m[1]>4208900):lab[t['name']]=(l,round(m[0]-OX),round(OY-m[1]))
sh=lambda n:re.sub(r'^Mount ','Mt ',n).replace(' Drive',' Dr').replace(' Court',' Ct').replace(' Road',' Rd').replace(' Lane',' Ln').replace(' Avenue',' Ave').replace(' Circle',' Cir')
labs=[[sh(n),v[1],v[2]] for n,v in lab.items() if v[0]>45]
labs.append(['Rubicon Creek',-515,-200])
P=lambda t,e,n:[t,e-OX,OY-n];places=[P('Big Rock Ridge',536920,4211090),P('2006 slide',537515,4209407),P('2019 slide',537754,4209260),P('Lucas Valley',537000,4209330),P('Marinwood',539500,4209150),P('Miller Creek',538350,4208720)]
sat=Image.new('RGB',(4096,2048));[sat.paste(Image.open(f'{V}sat{i}.jpg').convert('RGB'),(2048*i,0)) for i in(0,1)];bio=io.BytesIO();sat.save(bio,'JPEG',quality=80)
rnd=lambda p:[round(float(v),1) for a,b in p for v in(a-OX,OY-b)]
PP=[rnd(p) for e in json.load(open(S+'/ditch/C_Pipes.json'))['features'] for p in e['geometry'].get('paths',[]) if all(inb(*q) for q in p)]
kk=np.where((A>=4000)&(st.ravel()>=1)&~pmd.ravel()&~mil.ravel()&(R>=0))[0];kk=kk[pmd.ravel()[R[kk]]];IN=[]
for k in sorted(kk.tolist(),key=lambda k:-A[k]):
  x,y=x0+(k%W+.5)*c,y1-(k//W+.5)*c
  if inb(x,y) and st.ravel()[k]<250 and all(np.hypot(x-q[0]-OX,OY-q[1]-y)>25 for q in IN):IN.append([round(x-OX,1),round(OY-y,1),round(A[k]/4046.86,1),round(float(st.ravel()[k]),1)])
print('inlets',len(IN),IN[:20])
cz=np.array(Image.open(S+'/ctx/dem.tif')).astype(float);cs=Image.new('RGB',(2048,2172),(120,125,105))
import os
def tile(n,x,y,w,h):
  try:cs.paste(Image.open(f'{S}/ctx/{n}.jpg').convert('RGB').resize((w,h)),(x,y))
  except Exception as e:print('no imagery tile',n)
tile('s0',0,0,1024,1086);tile('s1n',1024,0,1024,1086);tile('s2',0,1086,1024,1086);tile('s3',1024,1086,1024,1086)
for n,x,y in(('a',1024,0),('b',1536,0),('c',1024,543),('d',1536,543)):tile('s1'+n,x,y,512,543)
cb=io.BytesIO();cs.save(cb,'JPEG',quality=74)
data=dict(cx=dict(w=550,h=583,c=30,x0=528000-OX,z0=-(4218500-OY),H=b64(np.round(np.clip(cz,0,None)*10).astype('<u2').tobytes()),sat='data:image/jpeg;base64,'+b64(cb.getvalue())),pipes=PP,inlets=IN,dit=[[n,rnd(p)] for n,p in DITCH],w=W//2,h=nr//2,x0=x0-OX,z0=-(y1-r0*c-OY),home=[500,0],src='Marin County',H=b64(hu.tobytes()),D=b64(pk.tobytes()),ch=L,b=[[round(float(v),1) for a,b in p for v in(a-OX,OY-b)] for p in B],labs=labs,places=places,addr=adr,sat='data:image/jpeg;base64,'+b64(bio.getvalue()))
js='window.MAP='+json.dumps(data,separators=(',',':'),default=float)+';';open(O+'/data.js','w').write(js);print('MB',len(js)/1e6,'addr',len(adr),'bld',len(B),'no bldg',sum(a[3]<0 for a in adr))
lv=[a for a in adr if a[8]];print('LVHA-street addresses',len(lv),'<=60ft',sum(a[4]<=60 for a in lv),'<=250',sum(60<a[4]<=250 for a in lv))
for n in('18 Mt Foraker','15 Mt Foraker Ct','9 Mt Tenaya Ct','Mt Dana','Mt Palomar','12 Mt Darwin'):
  print(n,[(a[0],a[4],a[5],a[3]>=0) for a in adr if n.lower() in a[0].lower()][:12])
print('beside',sum(a[4]<=60 for a in lv),'overflow only',sum(a[4]>60 and a[7]<=60 for a in lv),'near',sum(60<a[4]<=250 for a in lv))
print([(a[0],a[4],a[7],a[5]) for a in adr if a[0].endswith('Mt Foraker Dr')])

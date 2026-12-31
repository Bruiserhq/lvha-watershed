# Hillside acres for every home, split across 4 processes
import json,sys
from multiprocessing import Pool
S=sys.argv[1];sys.path.insert(0,S+'/code')
def job(k):
    import expose
    M=json.loads(open(S+'/site_new/data.js').read()[11:].rstrip().rstrip(';'));M['addr']=M['addr'][k::4];return [r[0] for r in expose.all_(M)]
if __name__=='__main__':
    M=json.loads(open(S+'/site_new/data.js').read()[11:].rstrip().rstrip(';'))
    with Pool(4) as p:R=p.map(job,range(4))
    for k in range(4):
        for a,v in zip(M['addr'][k::4],R[k]):a[10:]=[v]
    json.dump(M['addr'],open(S+'/bldg/addr_new.json','w'));N=[a for a in M['addr'] if a[3]<0]
    print('addresses',len(M['addr']),'buildings',len(M['b']),'no building',len(N),'on LVHA streets',sum(a[8] for a in N))

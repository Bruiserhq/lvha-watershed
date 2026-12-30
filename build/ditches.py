# Ditches reported by the neighborhood, traced on 1 m lidar relief. UTM 10N.
k1=lambda P:[(536990+a/7,4209640-b/7) for a,b in P]
k2=lambda P:[(536500+a*.52,4210050-b*.52) for a,b in P]
DITCH=[
 ('Mt Foraker / Mt Shasta',k1([(1040,520),(890,720),(795,800),(765,900),(735,1020),(710,1110),(690,1190),(655,1250),(625,1300),(605,1390),(545,1450),(530,1550),(490,1650),(478,1705)])),
 ('Open space, Idylberry to Mt Whitney Ct',k2([(215,225),(300,235),(345,250),(400,262),(440,278),(525,268),(560,290),(590,340),(620,385),(680,425),(712,470),(714,560),(712,655)])),
 ('Open space, El Capitan',k2([(714,585),(780,600),(860,615),(930,635),(1000,655),(995,690)])),
 ('Open space, Mt Foraker Ct to Mt Lyell',k2([(985,745),(1010,765),(1080,800),(1150,835),(1185,880),(1205,905),(1222,917)])),
 ('Open space, Mt Shasta',k2([(1235,908),(1290,883),(1400,888),(1470,913),(1537,905)])),
 ('Open space, Pikes Peak to Mt Tenaya',k2([(1645,1112),(1700,1095),(1800,1080),(1890,1108),(1940,1115)])),
]

# Rubicon Creek runs between Mt Burney Ct and Oak Mountain Ct. Confirmed on foot 2026-12-30, and it matches
# the 1 m terrain, USGS stream maps and county pipe records, so the terrain routes it with no hand-drawn line.
# UTM box around it, used for homes on the bluff above: x0,x1,y0,y1
RUBICON=(536555,536626,4209575,4209800)

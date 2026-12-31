// Runs off the UI thread. Priority flood, then steepest descent with flood parents on flats.
function route(h,n){
 const next=new Int32Array(h.length).fill(-2),area=new Uint32Array(h.length).fill(1);
 const level=h.slice(),heap=[],order=[],offsets=[-n-1,-n,-n+1,-1,1,n-1,n,n+1];
 const less=(a,b)=>level[a]<level[b]||level[a]===level[b]&&a<b;
 function push(k){
  let i=heap.length;
  while(i){
   const p=(i-1)>>1;
   if(!less(k,heap[p]))break;
   heap[i]=heap[p];i=p;
  }
  heap[i]=k;
 }
 function pop(){
  const k=heap[0],last=heap.pop();
  if(heap.length){
   let i=0;
   while(2*i+1<heap.length){
    let j=2*i+1;
    if(j+1<heap.length&&less(heap[j+1],heap[j]))j++;
    if(!less(heap[j],last))break;
    heap[i]=heap[j];i=j;
   }
   heap[i]=last;
  }
  return k;
 }
 for(let k=0;k<h.length;k++)if(k<n||k>=h.length-n||k%n===0||k%n===n-1){next[k]=-1;push(k)}
 while(heap.length){
  const k=pop();order.push(k);
  for(const d of offsets){
   const j=k+d;
   if(next[j]!==-2||Math.abs(j%n-k%n)>1)continue;
   next[j]=k;level[j]=Math.max(level[k],h[j]);push(j);
  }
 }
 for(const k of order.reverse()){
  if(next[k]<0)continue;
  let best=0;
  for(const d of offsets){
   const grade=(level[k]-level[k+d])/(Math.abs(d)===1||Math.abs(d)===n?1:Math.SQRT2);
   if(grade>best){best=grade;next[k]=k+d}
  }
  area[next[k]]+=area[k];
 }
 return {next,area};
}

async function build({lat,lon,miles,name}){
 if(![lat,lon,miles].every(Number.isFinite)||Math.abs(lat)>84||Math.abs(lon)>180||miles<.1||miles>30)throw Error('Check the center and radius.');
 const radius=miles*1609.344,span=radius*2.6,rad=Math.PI/180;
 // Local east and north distances on the WGS84 ellipsoid.
 const cos=Math.cos(lat*rad),w=Math.sqrt(1-.00669438*Math.sin(lat*rad)**2);
 const east=6378137*cos/w,north=6335439.327/w**3;
 const zoom=Math.min(15,Math.ceil(Math.log2(2*Math.PI*east*260/span/256)));
 const size=256*2**zoom,pixel=2*Math.PI*east/size;
 const mid=Math.min(180,Math.max(12,Math.round(span/(2*pixel)))),n=2*mid+1,grid=span/(n-1);
 const xs=[],ys=[],tiles=new Map(),urls=[];
 for(let i=0;i<n;i++){
  const x=(lon+180+(i-mid)*grid/east/rad)/360*size-.5;
  const y=(1-Math.asinh(Math.tan(lat*rad+(mid-i)*grid/north))/Math.PI)*size/2-.5;
  xs.push(x);ys.push(y);
 }
 const key=(x,y)=>Math.floor(((x%size+size)%size)/256)+'/'+Math.floor(y/256);
 for(const x of xs)for(const y of ys)for(const i of [0,1])for(const j of [0,1])tiles.set(key(Math.floor(x)+i,Math.floor(y)+j),null);
 let completed=0;
 await Promise.all([...tiles.keys()].map(async tile=>{
  const url='https://s3.amazonaws.com/elevation-tiles-prod/terrarium/'+zoom+'/'+tile+'.png';
  urls.push(url);
  const res=await fetch(url,{signal:AbortSignal.timeout(25000)});
  if(!res.ok)throw Error('Elevation tile unavailable. Try another center or retry.');
  const img=await createImageBitmap(await res.blob(),{colorSpaceConversion:'none'});
  const ctx=new OffscreenCanvas(256,256).getContext('2d');
  ctx.drawImage(img,0,0);img.close();
  tiles.set(tile,ctx.getImageData(0,0,256,256).data);
  postMessage({progress:'Reading terrain · '+(++completed)+' of '+tiles.size});
 }));
 function sample(x,y){
  const a=tiles.get(key(x,y)),i=4*((y&255)*256+(x&255));
  if(!a[i+3]||!a[i]&&!a[i+1])throw Error('Missing elevation. Try a smaller radius.');
  return a[i]*256+a[i+1]+a[i+2]/256-32768;
 }
 let low=Infinity,high=-Infinity;
 const h=new Float32Array(n*n);
 for(let row=0;row<n;row++)for(let col=0;col<n;col++){
  const x=xs[col],y=ys[row],i=Math.floor(x),j=Math.floor(y),a=x-i,b=y-j;
  const v=(1-b)*((1-a)*sample(i,j)+a*sample(i+1,j))+b*((1-a)*sample(i,j+1)+a*sample(i+1,j+1));
  h[row*n+col]=v;
  if(Math.hypot(row-mid,col-mid)*grid<=radius){low=Math.min(low,v);high=Math.max(high,v)}
 }
 if(high-low<1)throw Error('Too little elevation change. Widen the circle or move inland.');
 postMessage({progress:'Tracing drainage…'});
 const {next,area}=route(h,n);
 const encode=a=>{
  const bytes=new Uint8Array(a.buffer);let s='';
  for(let i=0;i<bytes.length;i+=8192)s+=String.fromCharCode(...bytes.subarray(i,i+8192));
  return btoa(s);
 };
 const meta={latitude:lat,longitude:lon,radius_m:radius,display_unit:'mi',name,n,grid_m:grid,tiles:urls,
  built_utc:new Date().toISOString(),projection:'Local WGS84 tangent approximation',
  limitations:'Terrain only. Paths stop at the circle. No pipes, buildings or flood forecasts. The radius is approximate.'};
 return {...meta,height:encode(h),next:encode(next),area:encode(area)};
}
self.onmessage=async e=>{
 try{postMessage({map:await build(e.data)})}
 catch(error){postMessage({error:error.message})}
};

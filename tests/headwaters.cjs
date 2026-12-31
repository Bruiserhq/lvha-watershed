const assert=require('node:assert/strict');
const fs=require('node:fs');
global.window={};
require('../public/data.js');
require('../public/headwaters.js');
const html=fs.readFileSync('public/index.html','utf8');
function slice(start,end){
 const a=html.indexOf(start),b=html.indexOf(end,a);
 assert(a>=0&&b>a);
 return html.slice(a,b);
}
// Run the same neighborhood calculation with and without north/west padding.
function grid(extra){
 const M={...window.MAP,ch:[],labs:[],places:[]};
 return new Function('window','M','bin',
  slice('const west=window.HEADWATERS','const ht=')+
  slice('const ST=[[-1,0]','const yard=')+
  slice('function surfaceNext','function drawRunoff')+
  'return {W,H,Hh,code,failed,surfaceNext,pad,M}')(extra?window:{},M,s=>Uint8Array.from(Buffer.from(s,'base64')));
}
const a=grid(false),b=grid(true);
assert.equal(b.pad%48,0);
const core=a.failed(),expanded=b.failed();
assert.equal(core.order.length,expanded.order.length);
const dest=(k,scale)=>((k/(scale*a.W)|0)+scale*b.pad)*scale*b.W+scale*b.pad+k%(scale*a.W);
for(let k=0;k<a.W*a.H;k++){
 const j=dest(k,1);
 assert.equal(a.Hh[k],b.Hh[j]);
 assert.equal(core.f[k],expanded.f[j]);
 assert.equal(core.pos[k],expanded.pos[j]);
}
for(let k=0;k<4*a.W*a.H;k++)assert.equal(a.code(k),b.code(dest(k,2)));
for(const [x,z] of [window.HEADWATERS.rock,window.HEADWATERS.lines[0].p.slice(0,2)]){
 let k=Math.floor((z-b.M.z0)/6)*b.W+Math.floor((x-b.M.x0)/6);
 const visited=new Set();
 while(k!==-1){
  assert.ok(k>=0&&k<b.W*b.H&&!visited.has(k));
  visited.add(k);
  const downstream=b.surfaceNext(k);
  if(downstream===-1)assert.equal(k%b.W,b.W-1);
  k=downstream;
 }
 assert.ok(visited.size>1000);
}
console.log('Core heights, drainage directions, flood fill, ordering and both headwater paths passed.');

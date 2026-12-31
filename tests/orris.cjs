const fs=require('fs');global.window={};require(process.cwd()+'/public/orris.js');
const s=fs.readFileSync('public/index.html','utf8'),section=(a,b)=>s.slice(s.indexOf(a),s.indexOf(b,s.indexOf(a)));
const M=window.MAP;
const model=new Function('M','bin','window',section('const west=window','const ht=')+'const sel=new Uint8Array(W3*H3),st={};'+section('let FX=null','const HX=')+'return {yard,upslope,failed,steepCell,Hh,sel,W,H}')(M,s=>Uint8Array.from(Buffer.from(s,'base64')),window);
const assert=require('node:assert/strict');
require('../public/orris-zones.js');
const {W,H,Hh,sel,steepCell}=model;
assert.equal(window.ORRIS_ZONES['251 Orris Ter'],'minimal');
assert.equal(window.ORRIS_ZONES['245 Orris Ter'],'split');
for(const [t,x,z,b,,,,,,,x10] of M.addr){
 assert.ok(window.ORRIS_ZONES[t]);
 model.upslope({x,z,b,x10});
 const o=model.failed().o;
 let weighted=0;
 for(let i=0;i<H;i++)for(let j=0;j<W;j++){
  const k=i*W+j;
  if(o[k]>0&&steepCell(k)){
   assert.ok(i>0&&i<H-1&&j>0&&j<W-1);
   weighted+=Math.min(1,o[k]);
  }
  const offset=i*4*W+2*j;
  const value=sel[offset];
  if(x10===0){
   assert.equal(value,0,t);
   continue;
  }
  if(!value)continue;
  assert.equal(sel[offset+2*W+1],value,t);
  if(steepCell(k))assert.ok(value>=108&&value<=255,`${t} steep=${value}`);
  else assert.ok(value>=18&&value<=90,`${t} gentle=${value}`);
 }
 if(x10>0){
  for(const k of model.yard({x,z,b})){
   const offset=(k/W|0)*4*W+2*(k%W);
   assert.ok(sel[offset]>0,`${t} yard cell disconnected`);
  }
 }
 assert.equal(Math.round(weighted*36/4046.86*10)/10,x10,t);
}
console.log('Orris Terrace steep acreage, two-shade bands, and yard connectivity match all 28 buildings.');

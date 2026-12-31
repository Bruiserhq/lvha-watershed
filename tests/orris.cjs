const fs=require('fs');global.window={};require(process.cwd()+'/public/orris.js');
const s=fs.readFileSync('public/index.html','utf8'),section=(a,b)=>s.slice(s.indexOf(a),s.indexOf(b,s.indexOf(a)));
const M=window.MAP;
const model=new Function('M','bin','window',section('const west=window','const ht=')+'const sel=new Uint8Array(W3*H3),st={};'+section('let FX=null','const HX=')+'return {yard,upslope,failed,Hh,sel,W,H}')(M,s=>Uint8Array.from(Buffer.from(s,'base64')),window);
const assert=require('node:assert/strict');
require('../public/orris-zones.js');
const {W,H,Hh,sel}=model;
assert.equal(window.ORRIS_ZONES['251 Orris Ter'],'minimal');
assert.equal(window.ORRIS_ZONES['245 Orris Ter'],'split');
for(const [t,x,z,b,,,,,,,x10] of M.addr){
 assert.ok(window.ORRIS_ZONES[t]);
 model.upslope({x,z,b,x10});
 let weighted=0;
 for(let i=0;i<H;i++)for(let j=0;j<W;j++){
  const offset=i*4*W+2*j;
  const value=sel[offset];
  if(!value)continue;
  const k=i*W+j;
  assert.ok(i>0&&i<H-1&&j>0&&j<W-1);
  assert.ok(Math.hypot(Hh[k+1]-Hh[k-1],Hh[k+W]-Hh[k-W])/600>.30);
  assert.equal(sel[offset+2*W+1],value);
  weighted+=value/255;
 }
 assert.equal(Math.round(weighted*36/4046.86*10)/10,x10,t);
}
console.log('Orris Terrace overlay matches the reported steep acres at all 28 buildings.');

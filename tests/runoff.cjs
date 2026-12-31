const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const rainField=vm.runInNewContext(fs.readFileSync(require.resolve('../public/runoff.js'),'utf8')+';rainField');
const tap=rainField(12,12,0,0);
tap.point(16.5,16.5);
assert.equal(tap.cells.size,1);
for(const coarse of [true,false]){
 const w=coarse?6:12;
 const route=tap.route(coarse,k=>k>=w?k-w:-1);
 assert.equal(route.size,coarse?3:6);
 for(const n of route.values()){assert.equal(n.q,1);assert.equal(n.drain,n.dist)}
}
const field=rainField(12,12,0,0);
field.stamp(16.5,16.5,12,1);
const center=5*12+5;
assert.equal(field.cells.get(center),1);
assert.equal(field.cells.get(center-1),field.cells.get(center+1));
assert(field.cells.get(center+1)>field.cells.get(center+2));
assert(!field.cells.has(center+4));
field.stamp(16.5,16.5,12,1);
assert.equal(field.cells.get(center),2);
field.stamp(2,2,9,1);
const total=[...field.cells.values()].reduce((a,b)=>a+b,0);
for(const coarse of [true,false]){
 const w=coarse?6:12;
 // Two outlets, divided at the midpoint of the grid.
 const nodes=field.route(coarse,k=>k>=w?k-w:k===0||k===w-1?-1:k<w/2?k-1:k+1);
 const left=nodes.get(0).q,right=nodes.get(w-1).q;
 assert(left>right&&right>0);
 assert(Math.abs(left+right-total)<1e-9);
 let heads=0,innerDown=0;
 for(const n of nodes.values()){
  if(n.dist===0)heads++;
  if(n.drain>0)innerDown++;
 }
 assert(heads>0&&innerDown>0);
 const leftOut=nodes.get(0);
 assert(leftOut.drain>leftOut.dist);
}
console.log('Falloff, repeated painting, edge clipping and conservation across both grids passed.');

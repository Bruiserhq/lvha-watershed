const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const places=require('../public/places.json');
const states=new Set(places.filter(p=>/, [A-Z]{2}$/.test(p[0])).map(p=>p[0].slice(-2)));
assert.equal(states.size,51);
for(const name of ['Honolulu, HI','Fairbanks, AK','La Cañada Flintridge, CA','94903','02139']){
 assert.ok(places.some(p=>p[0]===name),name);
}
assert.equal(fs.readFileSync('public/relief.txt','utf8'),fs.readFileSync('skill/watershed-map/assets/relief.html','utf8'));
const context={self:{}};
vm.runInNewContext(fs.readFileSync('public/terrain.js','utf8'),context);
const n=17;
for(const input of [Array(n*n).fill(2),Array.from({length:n*n},(_,i)=>i%n),Array.from({length:n*n},(_,i)=>i===144?0:5)]){
 const {next,area}=context.route(Float32Array.from(input),n);
 const count=Array(n*n).fill(0);
 for(let i=0;i<n*n;i++){
  const seen=new Set();
  for(let k=i;k!==-1;k=next[k]){
   assert.ok(!seen.has(k)&&k>=0&&k<n*n);
   seen.add(k);count[k]++;
   if(next[k]<0)assert.ok(k<n||k>=n*n-n||k%n===0||k%n===n-1);
  }
 }
 assert.deepEqual([...area],count);
}
console.log('Place index, shared viewer, drainage paths and accumulation passed.');

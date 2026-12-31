// Comments people pin to the map. One Durable Object keeps them. Each one passes a few plain rules and
// Llama Guard on Workers AI before it shows. Anything flagged, or sent when the check can't run, waits
// for the owner. Emails are required but never verified, and only the owner's browser (ADMIN secret) gets them.
const J=(j,s=200)=>new Response(JSON.stringify(j),{status:s,headers:{'content-type':'application/json','cache-control':'no-store','x-robots-tag':'noindex'}});
const KINDS=['note','closer','farther','missing','threat','high','low'],BARE=['closer','farther','high','low'];
const AI_PER_DAY=150; // about 30 neurons each, so well inside the 10,000 free a day
const line=(v,n)=>String(v??'').replace(/[\u0000-\u0009\u000b-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g,' ').trim().slice(0,n);
const num=(v,m)=>typeof v=='number'&&Number.isFinite(v)&&Math.abs(v)<m;
// links, emails and phone numbers are held: they are either spam or someone's private details
const risky=t=>/https?:|www\.|\b[a-z0-9-]+\.(com|net|org|io|co|ru|info|biz|xyz|shop|top)\b/i.test(t)||/[^\s@]+@[^\s@]+/.test(t)||/(\+?\d[\s().-]*){10,}/.test(t)||/(.)\1{9,}/.test(t);
const rude=t=>/\b(f+u+c+k\w*|sh[i1]t\w*|bullshit|assholes?|bitch\w*|cunts?|dickheads?|bastards?|motherf\w*)\b/i.test(t);
export class Comments{
 constructor(ctx,env){this.s=ctx.storage;this.env=env;this.hits=[];this.reqHits=[]}
 async list(own){return[...(await this.s.list({prefix:'c:'})).values()].filter(c=>own||c.state=='ok').sort((a,b)=>a.at<b.at?-1:1).map(({key,email,why,...c})=>own?{...c,email,why}:c)}
 async check(t){
  if(!t)return'';if(risky(t))return'link or contact details';if(rude(t))return'language';
  const k='ai:'+new Date().toISOString().slice(0,10),n=await this.s.get(k)||0;if(n>=AI_PER_DAY)return'daily check limit reached';
  await this.s.put(k,n+1);
  try{const r=await this.env.AI.run('@cf/meta/llama-guard-3-8b',{messages:[{role:'user',content:t}],max_tokens:32,temperature:0});
   const o=typeof r?.response=='string'?r.response.trim().toLowerCase():JSON.stringify(r?.response??'');
   if(/^safe\b/.test(o)||r?.response?.safe===true)return'';return'flagged: '+o.replace(/\s+/g,' ').slice(0,60)}
  catch(e){console.log('check failed',String(e).slice(0,200));return'check unavailable'}}
 async fetch(q){
  const own=!!this.env.ADMIN&&q.headers.get('x-admin')===this.env.ADMIN;
  const path=new URL(q.url).pathname;
  if(path=='/api/requests'){
   if(q.method=='GET'){if(!own)return J({error:'owner only'},403);return J([...(await this.s.list({prefix:'r:'})).values()].sort((a,b)=>a.at<b.at?1:-1))}
   if(!['POST','DELETE'].includes(q.method))return J({error:'method not allowed'},405);
   if(!/^application\/json/.test(q.headers.get('content-type')||''))return J({error:'bad request'},400);
   const b=await q.text();if(b.length>4e3)return J({error:'too large'},413);
   let j;try{j=JSON.parse(b)}catch{return J({error:'bad json'},400)}if(!j||typeof j!='object')return J({error:'bad request'},400);
   if(q.method=='DELETE'){if(!own)return J({error:'owner only'},403);if(typeof j.id!='string')return J({error:'bad request'},400);await this.s.delete('r:'+j.id);return J({ok:true})}
   const area=line(j.area,160),email=line(j.email,200),notes=line(j.notes,1000);
   const radiusMiles=j.radiusMiles;
   if(!Number.isFinite(radiusMiles)||radiusMiles<0.1||radiusMiles>30)return J({error:'radius'},400);
   if(area.length<2)return J({error:'area'},400);
   if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))return J({error:'email'},400);
   const now=Date.now(),ip=q.headers.get('cf-connecting-ip')||'';this.reqHits=this.reqHits.filter(h=>now-h[0]<36e5);
   if(this.reqHits.length>=60||this.reqHits.filter(h=>h[1]==ip).length>=5||(await this.s.list({prefix:'r:'})).size>=1000)return J({error:'full'},429);
   this.reqHits.push([now,ip]);const id=crypto.randomUUID();
   await this.s.put('r:'+id,{id,at:new Date().toISOString(),area,radiusMiles,email,notes});
   return J({ok:true,id},201)}
  if(q.method=='GET')return J(await this.list(own));
  if(!['POST','PATCH','DELETE'].includes(q.method))return J({error:'method not allowed'},405);
  if(!/^application\/json/.test(q.headers.get('content-type')||''))return J({error:'bad request'},400);
  const b=await q.text();if(b.length>8e3)return J({error:'too large'},413);
  let j;try{j=JSON.parse(b)}catch{return J({error:'bad json'},400)}if(!j||typeof j!='object')return J({error:'bad request'},400);
  if(q.method!='POST'){
   if(typeof j.id!='string')return J({error:'bad request'},400);const c=await this.s.get('c:'+j.id);
   if(q.method=='PATCH'){if(!own)return J({error:'not yours'},403);if(c)await this.s.put('c:'+j.id,{...c,state:'ok'})}
   else{if(c&&!own&&!(typeof j.key=='string'&&j.key===c.key))return J({error:'not yours'},403);await this.s.delete('c:'+j.id)}
   return J({list:await this.list(own)})}
  const text=line(j.text,1000),name=line(j.name,60),home=line(j.home,80),email=line(j.email,200),kind=KINDS.includes(j.kind)?j.kind:'note';
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))return J({error:'email'},400);
  if(!text&&!BARE.includes(kind))return J({error:'text'},400);
  if(!num(j.x,5000)||!num(j.y,2000)||!num(j.z,5000))return J({error:'bad place'},400);
  const now=Date.now(),ip=q.headers.get('cf-connecting-ip')||'';this.hits=this.hits.filter(h=>now-h[0]<36e5);
  if(this.hits.length>=100||this.hits.filter(h=>h[1]==ip).length>=15||(await this.s.list({prefix:'c:'})).size>=1000)return J({error:'full'},429);
  this.hits.push([now,ip]);const why=await this.check([name,home,text].filter(Boolean).join('\n')),r=v=>Math.round(v*10)/10;
  const c={id:crypto.randomUUID(),key:crypto.randomUUID(),at:new Date().toISOString(),state:why?'held':'ok',why,kind,text,name,home,email,x:r(j.x),y:r(j.y),z:r(j.z)};
  await this.s.put('c:'+c.id,c);return J({list:await this.list(own),id:c.id,key:c.key,held:!!why})}}

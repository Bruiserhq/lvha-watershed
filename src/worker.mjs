// Serves the map and its feeds. A Durable Object refreshes the feeds every 5 minutes and keeps the home station's history.
import{live,stations,history,plot}from'./feeds.mjs';
export{Marks}from'./marks.mjs';
export{Comments}from'./comments.mjs';
const out=(b,type,s=200)=>new Response(b,{status:s,headers:{'content-type':type,'cache-control':s==200?'public, max-age=60':'no-store','x-robots-tag':'noindex'}});
const J=(b,s)=>out(typeof b=='string'?b:JSON.stringify(b),'application/json',s);
const IDS=/^(NBRC1|PG123|PG493|PG995|PG020|PG087|398PG|PG034|NVCC1|CMDC1|FXSC1|OR1680[123]|WU852)$/,KEEP=400*864e5,key=t=>'w:'+String(t).padStart(15,'0');
export class Feeds{
 constructor(ctx){this.ctx=ctx;this.s=ctx.storage;this.busy={}}
 past(id){return this.once('h:'+id,async()=>{const b=JSON.stringify({id,at:Date.now(),...await history(id,()=>this.log(Date.now()-120*864e5))});await this.s.put('hist:'+id,{at:Date.now(),b});return b})}
 once(k,f){return this.busy[k]??=f().finally(()=>{delete this.busy[k]})}
 log(since){return this.s.list({prefix:'w:',start:key(since)}).then(m=>[...m.values()])}
 pull(k){return this.once(k,async()=>{const old=await this.s.get('snap:'+k);let j;
  if(k=='live')j=await live();else{const last=[...(await this.s.list({prefix:'w:',reverse:true,limit:1})).values()][0];const{pws,...r}=await stations(last);j=r;const now=Date.now();for(const v of Object.values(j.st))v.got=now;for(const[id,v]of Object.entries(old?.st||{}))if(!j.st[id]&&now-(v.got||0)<108e5)j.st[id]=v;if(pws&&pws.t!=last?.t)await this.s.put(key(pws.t),pws);
   for(const[id,v]of Object.entries(old?.st||{}))if(!j.st[id]&&j.errors.length&&v.ts&&Date.now()-v.ts<2*36e5)j.st[id]=v}
  await this.s.put('snap:'+k,j);return j})}
 async fetch(q){const u=new URL(q.url),p=u.pathname;
  if(p=='/tick'){const r=await Promise.allSettled([this.pull('live'),this.pull('stations')]);const L=['NVCC1','CMDC1','NBRC1','WU852','PG123','PG493','PG995','PG020','PG087','398PG','PG034','FXSC1','OR16801','OR16802','OR16803'];r.push(...await Promise.allSettled([this.past(L[Math.floor(Date.now()/3e5)%L.length])]));if(new Date().getUTCMinutes()<5){const old=await this.s.list({prefix:'w:',end:key(Date.now()-KEEP),limit:120});if(old.size)await this.s.delete([...old.keys()])}return J(r.map(x=>x.status))}
  if(p=='/api/history'){const id=u.searchParams.get('id')||'';if(!IDS.test(id))return J({error:'unknown station'},404);const h=id=='WU852'?null:await this.s.get('hist:'+id),age=h?Date.now()-h.at:1/0;if(age<9e5)return J(h.b);if(age<9e6){this.ctx.waitUntil(this.past(id).catch(()=>{}));return J(h.b)}
   try{return J(await this.past(id))}catch(e){return h?J(h.b):J({error:'Feed unavailable'},502)}}
  const k=p=='/api/live'?'live':'stations',c=await this.s.get('snap:'+k);if(c&&Date.now()-c.at<12*6e4)return J(c);try{return J(await this.pull(k))}catch(e){return c?J(c):J({error:'Feed unavailable'},502)}}}
const mem={};
export default{
 async fetch(q,env){const u=new URL(q.url),m=/^\/plots\/(precip|ppVWCus|ppVWCds)\.png$/.exec(u.pathname);
  if(u.pathname=='/api/comments'||u.pathname=='/api/requests')return env.COMMENTS.get(env.COMMENTS.idFromName('lvha')).fetch(q);
  if(u.pathname=='/api/ditches')return env.MARKS.get(env.MARKS.idFromName('lvha')).fetch(q);
  if(!m&&!/^\/api\/(live|stations|history)$/.test(u.pathname))return env.ASSETS.fetch(q);
  if(q.method!='GET')return out('Method not allowed','text/plain',405);
  if(!m)return env.FEEDS.get(env.FEEDS.idFromName('lvha')).fetch(q);
  const c=mem[m[1]];if(c&&Date.now()-c.at<3e5)return out(c.b,'image/png');try{const b=await plot(m[1]);mem[m[1]]={at:Date.now(),b};return out(b,'image/png')}catch(e){return c?out(c.b,'image/png'):out('Feed unavailable','text/plain',502)}},
 async scheduled(e,env,ctx){ctx.waitUntil(env.FEEDS.get(env.FEEDS.idFromName('lvha')).fetch('https://feeds/tick'))}};

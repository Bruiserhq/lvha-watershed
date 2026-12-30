// Ditches marked by neighbors. One Durable Object keeps the list. Anyone may add; only the person
// who added a mark (by its key) or the map owner (ADMIN secret) may delete it.
const J=(j,s=200)=>new Response(JSON.stringify(j),{status:s,headers:{'content-type':'application/json','cache-control':'no-store','x-robots-tag':'noindex'}});
const good=j=>j&&Array.isArray(j.p)&&j.p.length>=4&&j.p.length<=600&&j.p.length%2==0&&j.p.every(v=>typeof v=='number'&&Number.isFinite(v)&&Math.abs(v)<5000);
export class Marks{
 constructor(ctx,env){this.s=ctx.storage;this.env=env;this.recent=[]}
 async list(){return[...(await this.s.list({prefix:'d:'})).values()].sort((a,b)=>a.at<b.at?-1:1).map(({key,...d})=>d)}
 async fetch(q){
  if(q.method=='GET')return J(await this.list());
  if(!['POST','DELETE'].includes(q.method))return J({error:'method not allowed'},405);
  if(!/^application\/json/.test(q.headers.get('content-type')||''))return J({error:'bad request'},400);
  const b=await q.text();if(b.length>2e4)return J({error:'too large'},413);
  let j;try{j=JSON.parse(b)}catch{return J({error:'bad json'},400)}
  if(q.method=='DELETE'){
   if(!j||typeof j.id!='string')return J({error:'bad request'},400);
   const d=await this.s.get('d:'+j.id),own=!!this.env.ADMIN&&q.headers.get('x-admin')===this.env.ADMIN;
   if(d&&!own&&!(typeof j.key=='string'&&j.key===d.key))return J({error:'not yours'},403);
   await this.s.delete('d:'+j.id);return J({list:await this.list()})}
  if(!good(j))return J({error:'bad ditch'},400);
  const now=Date.now();this.recent=this.recent.filter(t=>now-t<36e5);
  if(this.recent.length>=120||(await this.s.list({prefix:'d:'})).size>=500)return J({error:'full'},429);
  this.recent.push(now);const d={id:crypto.randomUUID(),key:crypto.randomUUID(),name:String(j.name||'').slice(0,120),at:new Date().toISOString(),p:j.p.map(v=>Math.round(v*10)/10)};
  await this.s.put('d:'+d.id,d);return J({list:await this.list(),id:d.id,key:d.key})}}

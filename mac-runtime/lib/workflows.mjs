// Durable local equivalent of Workflow steps. Sleeping parents release their
// execution slot; cached steps let them replay without repeating HTTP reads.
export class Suspend extends Error {constructor(until){super('Suspended');this.until=until;}}
export function duration(value){if(typeof value==='number'&&value>=0)return value;const m=String(value).match(/^(\d+(?:\.\d+)?)\s*(milliseconds?|seconds?|minutes?|hours?|days?)$/);if(!m)throw Error('Unsupported duration');return Number(m[1])*({millisecond:1,second:1000,minute:60000,hour:3600000,day:86400000}[m[2].replace(/s$/,'')]);}
export class Steps {
 constructor(store,id,{now=()=>Date.now(),pause=ms=>new Promise(r=>setTimeout(r,ms))}={}){this.s=store;this.id=id;this.now=now;this.pause=pause;}
 row(name){return this.s.db.prepare('SELECT * FROM steps WHERE job=? AND name=?').get(this.id,name);}
 async do(name,config,fn){
  if(typeof config==='function'){fn=config;config={};}config||={};
  for(;;){
   const row=this.row(name);if(row?.state==='complete')return this.s.decode(row.value);
   if(row?.state==='uncertain')throw Error('Ambiguous prior publication requires review');
   if(row?.wake>this.now())await this.pause(row.wake-this.now());
   if(row?.state==='started'&&name==='send-result'){this.s.db.prepare("UPDATE steps SET state='uncertain' WHERE job=? AND name=?").run(this.id,name);throw Error('Prior publication outcome is unknown; not retrying');}
   const tries=(row?.tries||0)+1;
   this.s.db.prepare('INSERT OR REPLACE INTO steps VALUES(?,?,?,?,?,?)').run(this.id,name,'started',null,null,tries);
   try{const result=await fn();this.s.db.prepare("UPDATE steps SET state='complete',value=?,wake=NULL WHERE job=? AND name=?").run(this.s.encode(result),this.id,name);return result;}
   catch(e){const max=config.retries?.limit??2;
    if(name==='send-result'||tries>max){this.s.db.prepare("UPDATE steps SET state='uncertain' WHERE job=? AND name=?").run(this.id,name);throw e;}
    const until=this.now()+duration(config.retries?.delay||'5 seconds');this.s.db.prepare("UPDATE steps SET state='retry',wake=? WHERE job=? AND name=?").run(until,this.id,name);await this.pause(Math.max(0,until-this.now()));
   }
  }
 }
 async sleep(name,delay){return this.sleepUntil(name,new Date(this.now()+duration(delay)));}
 async sleepUntil(name,date){const row=this.row(name);if(row?.state==='complete')return;const wake=row?.wake??Number(new Date(date));if(!Number.isFinite(wake))throw Error('Invalid wake time');
  if(wake>this.now()){this.s.db.prepare('INSERT OR REPLACE INTO steps VALUES(?,?,?,?,?,?)').run(this.id,name,'sleep',null,wake,0);await this.pause(wake-this.now());}
  this.s.db.prepare('INSERT OR REPLACE INTO steps VALUES(?,?,?,?,?,?)').run(this.id,name,'complete',this.s.encode(null),null,0);
 }
}
export class Workflows {
 constructor(store,{run,concurrency=12,onError=()=>{}}={}){this.s=store;this.run=run;this.concurrency=concurrency;this.onError=onError;this.active=new Set();this.executing=new Set();this.timer=null;store.db.prepare("UPDATE jobs SET state='queued' WHERE state IN ('running','sleeping')").run();}
 async create({id,params}){if(!/^[\w.-]{1,200}$/.test(id))throw Error('Invalid workflow ID');const at=Date.now();this.s.db.prepare('INSERT INTO jobs VALUES(?,?,?,?,?,?,?,?)').run(id,'queued',this.s.encode(params),null,at,at,at,params?.kind||'scan');this.pump();return {id};}
 async createBatch({instances}){const created=[],errors=[];for(const [index,job]of instances.entries()){try{created.push(await this.create(job));}catch{const duplicate=!!this.s.db.prepare('SELECT id FROM jobs WHERE id=?').get(job.id);errors.push({id:job.id,index,code:duplicate?10405:10000});}}return {created,errors};}
 async get(id){const s=this.s;if(!s.db.prepare('SELECT id FROM jobs WHERE id=?').get(id))throw Error('Unknown job');return {id,async status(){const r=s.db.prepare('SELECT state,result FROM jobs WHERE id=?').get(id);return {status:r.state,output:s.decode(r.result)};}};}
 start(){if(!this.timer){this.timer=setInterval(()=>this.pump(),250);this.timer.unref();}this.pump();}
 stop(){clearInterval(this.timer);this.timer=null;}
 pump(){if(!this.timer||!this.run||this.active.size>=this.concurrency)return;const rows=this.s.db.prepare("SELECT * FROM jobs WHERE state='queued' AND due<=? ORDER BY CASE kind WHEN 'scan' THEN 1 ELSE 0 END,created LIMIT ?").all(Date.now(),this.concurrency-this.active.size);
  for(const row of rows){if(this.executing.has(row.id))continue;const claimed=this.s.db.prepare("UPDATE jobs SET state='running',updated=? WHERE id=? AND state='queued'").run(Date.now(),row.id);if(!claimed.changes)continue;this.active.add(row.id);this.executing.add(row.id);this.execute(row).finally(()=>{this.active.delete(row.id);this.executing.delete(row.id);this.pump();});}
 }
 async pause(id,ms){
  // Release a parent's slot while it waits for child scans or a future result.
  this.active.delete(id);this.s.db.prepare("UPDATE jobs SET state='sleeping',due=? WHERE id=?").run(Date.now()+ms,id);this.pump();
  await new Promise(resolve=>setTimeout(resolve,Math.min(ms,2147483647)));
  while(this.active.size>=this.concurrency)await new Promise(resolve=>setTimeout(resolve,25));
  this.active.add(id);this.s.db.prepare("UPDATE jobs SET state='running' WHERE id=?").run(id);
 }
 async execute(row){try{const output=await this.run({instanceId:row.id,payload:this.s.decode(row.params)},new Steps(this.s,row.id,{pause:ms=>this.pause(row.id,ms)}));this.s.db.prepare("UPDATE jobs SET state='complete',result=?,updated=? WHERE id=?").run(this.s.encode(output),Date.now(),row.id);}
  catch(e){if(e instanceof Suspend)this.s.db.prepare("UPDATE jobs SET state='queued',due=?,updated=? WHERE id=?").run(e.until,Date.now(),row.id);else{this.s.db.prepare("UPDATE jobs SET state='errored',result=?,updated=? WHERE id=?").run(this.s.encode({error:'Workflow failed; inspect redacted local log'}),Date.now(),row.id);this.onError(row.id,e);}}
 }
}

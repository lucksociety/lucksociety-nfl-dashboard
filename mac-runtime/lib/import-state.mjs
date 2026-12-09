// One-time migration input only. Runtime scans never call Cloudflare APIs.
export const PAPER_PREFIXES=['signals/v1/','ledger/v1/','scorecard/v1/','settlements/v1/','closes/v1/','alerted/v1/'];
export function validateSnapshot(rows){
 if(!Array.isArray(rows)||rows.length>100000)throw Error('Invalid state snapshot');const seen=new Set();
 return rows.filter(r=>PAPER_PREFIXES.some(p=>r.key?.startsWith(p))).map(row=>{
  if(seen.has(row.key)||typeof row.value!=='string'||Buffer.byteLength(row.value)>2*1024*1024)throw Error('Invalid or duplicate snapshot entry');seen.add(row.key);JSON.parse(row.value);
  if(row.expiration!==undefined&&(!Number.isFinite(row.expiration)||row.expiration<0))throw Error('Invalid expiration');return row;
 });
}
export async function importPaperState(poly,rows,{now=Date.now()}={}){
 const input=validateSnapshot(rows),seed=[],possible=[],observations=new Map();
 for(const row of input){
  const value=JSON.parse(row.value);
  if(row.key.startsWith('ledger/v1/')&&Array.isArray(value))for(const e of value){if(e.wallet&&e.asset&&e.runId&&Number.isFinite(e.at))seed.push(e);if(e.asset&&e.conditionId&&Number.isFinite(e.game))observations.set(e.asset+'|'+e.game,e);}
  if(row.key.startsWith('signals/v1/')&&!row.key.endsWith('/publication')&&value.stage==='paper')for(const entry of value.entries||[]){
   const p=entry.position;if(!p?.wallet||!p.asset||!value.runId||!Number.isFinite(value.preparedAt))throw Error('Malformed paper journal');
   // A missing Discord receipt can mean an ambiguous send; reserve its slot too.
   possible.push({runId:value.runId,wallet:p.wallet,asset:p.asset,at:value.preparedAt});if(p.conditionId&&Number.isFinite(p.game))observations.set(p.asset+'|'+p.game,{...p,at:value.preparedAt});
  }
 }
 const s=poly.store;
 s.transaction(()=>{const put=s.db.prepare('INSERT OR REPLACE INTO kv VALUES(?,?,?,?)');for(const r of input)put.run('polysharp',r.key,s.encode(r.value),r.expiration?r.expiration*1000:null);});
 const gate=poly.env.CARDS.get(poly.env.CARDS.idFromName('publication-v1'));
 const publishedDays=new Map();
 for(const e of seed){const day=new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York'}).format(new Date(e.at));if(!publishedDays.has(day))publishedDays.set(day,[]);publishedDays.get(day).push(e);}
 for(const entries of publishedDays.values()){
  const response=await gate.fetch('https://cards.internal/reserve',{method:'POST',body:JSON.stringify({runId:'migration',at:entries[0].at,source:'migration',cards:[],seed:entries})});if(!response.ok)throw Error('Historical publication import failed');
 }
 const groups=new Map();for(const e of possible.filter(e=>e.at>=now-14*86400000)){const k=e.runId+'|'+e.at;if(!groups.has(k))groups.set(k,[]);groups.get(k).push(e);}
 for(const entries of groups.values()){
  const response=await gate.fetch('https://cards.internal/reserve',{method:'POST',body:JSON.stringify({runId:entries[0].runId,at:entries[0].at,source:'migration',cards:entries.map(e=>({wallet:e.wallet,asset:e.asset}))})});if(!response.ok)throw Error('Ambiguous publication reservation import failed');
 }
 let queued=0;
 for(const e of observations.values()){
  if(e.game<now-30*86400000)continue;
  for(const job of [{id:'settle-v1-'+e.conditionId.slice(2),params:{kind:'settlement',conditionId:e.conditionId,game:e.game}},{id:'migration-close-'+e.asset+'-'+e.game,params:{kind:'close',asset:e.asset,game:e.game}}]){
   try{await poly.env.SCANS.create(job);queued++;}catch{const known=await poly.env.SCANS.get(job.id).catch(()=>null);if(!known)throw Error('Could not restore a historical observation job');}
  }
 }
 return {imported:input.length,publishedRows:seed.length,ambiguousReservations:possible.length,observationJobsQueued:queued};
}

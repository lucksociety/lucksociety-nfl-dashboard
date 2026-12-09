// Explicit one-time, read-only export. Never invoked by a scan or schedule.
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomBytes} from 'node:crypto';
import {keychain} from '../lib/secrets.mjs';
import {Store} from '../lib/sqlite.mjs';
import {loadPolysharp} from '../lib/load-polysharp.mjs';
import {PAPER_PREFIXES,importPaperState} from '../lib/import-state.mjs';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..'),home=path.resolve(process.env.LS_RUNTIME_HOME||path.join(root,'.state'));
const configPath=path.join(home,'config.json'),config=JSON.parse(await fs.readFile(configPath,'utf8'));
const account='e00392fc51f4378b29ccadec823e0c49',namespace='6107f4085f604d5d988858e1b750a13e';
if(config.polyStateImported||config.schedulesEnabled)throw Error('State already active. Stop the service and review the migration before importing again.');
const token=await keychain('get','migration:cloudflare-api');if(!token)throw Error('Run configure-secret.py migration first. Do not pass the credential in argv.');
async function read(route,{raw=false}={}){
 const response=await fetch('https://api.cloudflare.com/client/v4/accounts/'+account+route,{headers:{Authorization:'Bearer '+token},redirect:'error',signal:AbortSignal.timeout(30000)});
 if(!response.ok)throw Error('Migration read failed (HTTP '+response.status+').');
 if(raw)return response.text();const body=await response.json();if(body.success!==true)throw Error('Migration read was not successful');return body;
}
for(const worker of ['oracle-fc-discord','nba-oracle-discord','polysharp']){const body=await read('/workers/scripts/'+worker+'/schedules');if(body.result.schedules.length)throw Error('Old Cloudflare timers must be disabled before the final state import.');}
let cursor='',keys=[];
do{const body=await read('/storage/kv/namespaces/'+namespace+'/keys?limit=1000'+(cursor?'&cursor='+encodeURIComponent(cursor):''));keys.push(...body.result);cursor=body.result_info?.cursor||'';if(keys.length>100000)throw Error('Snapshot exceeds migration limit');}while(cursor);
const selected=keys.filter(k=>PAPER_PREFIXES.some(p=>k.name.startsWith(p))),rows=[];
if(!selected.length)throw Error('No historical paper state found; refusing to activate an empty migration.');
for(const entry of selected){
 const space=await fs.statfs(home);if(space.bavail*space.bsize<512*1024*1024)throw Error('Insufficient free space for the state import');
 rows.push({key:entry.name,value:await read('/storage/kv/namespaces/'+namespace+'/values/'+encodeURIComponent(entry.name),{raw:true}),...(entry.expiration?{expiration:entry.expiration}:{})});
 await new Promise(r=>setTimeout(r,275));
}
let encryption=await keychain('get','storage-key');if(!encryption){encryption=randomBytes(32).toString('hex');await keychain('set','storage-key',encryption);}
const store=new Store(path.join(home,'polysharp.sqlite'),Buffer.from(encryption,'hex'));
try{
 const poly=await loadPolysharp(config.sources['polymarket-sharp-scanner'],store,{home});poly.store=store;
 const result=await importPaperState(poly,rows);await fs.writeFile(path.join(home,'polysharp-import.json'),JSON.stringify({...result,at:new Date().toISOString(),account,namespace},null,2),{mode:0o600});
 config.polyStateImported=true;config.cloudflareTimersDisabled=true;
 const tmp=configPath+'.migration-tmp';await fs.writeFile(tmp,JSON.stringify(config,null,2)+'\n',{mode:0o600});await fs.rename(tmp,configPath);
 console.log(JSON.stringify(result));console.log('Restart the Mac service to load the imported state. Old Cloudflare resources have not been deleted.');
}finally{store.close();}

import {registerHooks} from 'node:module';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {sqlStorage} from './sqlite.mjs';
import {Workflows} from './workflows.mjs';
let registered=false;
export async function loadPolysharp(root,store,{home,webhook='',onError=()=>{}}={}){
 if(!registered){const shim=new URL('./cloudflare-shim.mjs',import.meta.url).href;registerHooks({resolve(specifier,context,next){if(specifier==='cloudflare:workers')return {url:shim,shortCircuit:true};return next(specifier,context);}});registered=true;}
 const module=await import(pathToFileURL(resolve(root,'cloudflare/worker.mjs')));
 const objects=new Map();
 const CARDS={idFromName:name=>name,get(id){if(!objects.has(id)){const storage=sqlStorage(resolve(home,'cards-'+createHash('sha256').update(id).digest('hex').slice(0,16)+'.sqlite'));objects.set(id,new module.CardGate({storage}));}const object=objects.get(id);return{fetch:(input,init)=>object.fetch(new Request(input,init))};}};
 const env={DISCORD_APPLICATION_ID:'1566896795152416808',ALLOWED_GUILD_IDS:'780172495268610059',HISTORY_MAX_PAGES:'30',CACHE:store.kv('polysharp'),CARDS,DASHBOARD_WEBHOOK_URL:webhook};
 const scans=new Workflows(store,{concurrency:16,onError,run:(event,step)=>new module.PolysharpWorkflow({},env).run(event,step)});env.SCANS=scans;
 return {worker:module.default,env,scans,async options(data){return (await import(pathToFileURL(resolve(root,'cloudflare/scanner.mjs')))).validateOptions(data);}};
}

import {dashboard} from './lib/dashboards.mjs';
import {pathToFileURL} from 'node:url';
import {guardFetch} from './lib/no-cloudflare.mjs';
import {nbaProvider} from './lib/providers.mjs';
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomBytes,timingSafeEqual} from 'node:crypto';
import {spawn} from 'node:child_process';
import {APPS,byKey,resolveDate} from './lib/catalog.mjs';
import {keychain,redact} from './lib/secrets.mjs';
import {ModelRunner} from './lib/runner.mjs';
import {Gateways} from './lib/gateway.mjs';
import {Store} from './lib/sqlite.mjs';
import {loadPolysharp} from './lib/load-polysharp.mjs';
import {installSchedules} from './lib/schedules.mjs';
globalThis.fetch=guardFetch(globalThis.fetch);
const root=path.dirname(fileURLToPath(import.meta.url));
const home=path.resolve(process.env.LS_RUNTIME_HOME||path.join(root,'.state'));
const port=Number(process.env.LS_RUNTIME_PORT||8788);if(!Number.isInteger(port)||port<1024||port>65535)throw Error('Invalid local port');
await fs.mkdir(home,{recursive:true,mode:0o700});
const configPath=path.join(home,'config.json'),config=JSON.parse(await fs.readFile(configPath,'utf8'));
let saving=Promise.resolve();
const saveConfig=()=>saving=saving.catch(()=>{}).then(async()=>{const tmp=configPath+'.tmp';await fs.writeFile(tmp,JSON.stringify(config,null,2)+'\n',{mode:0o600});await fs.rename(tmp,configPath);});
const log=message=>console.log(JSON.stringify({at:new Date().toISOString(),message:redact(message)}));
const runner=new ModelRunner(config,{home,saveConfig,keychain});await runner.initialize();
let polyPromise;
async function ensurePoly(){if(!polyPromise)polyPromise=(async()=>{
 let key=await keychain('get','storage-key');if(!key){key=randomBytes(32).toString('hex');await keychain('set','storage-key',key);}
 const store=new Store(path.join(home,'polysharp.sqlite'),Buffer.from(key,'hex'));
 const webhook=await keychain('get','polysharp:webhook')||'';
 const poly=await loadPolysharp(config.sources['polymarket-sharp-scanner'],store,{home,webhook,onError:(id,error)=>log('PolySharp '+id+': '+redact(error.message,[webhook]))});
 poly.store=store;poly.scans.start();return poly;
 })().catch(e=>{polyPromise=null;throw e;});return polyPromise;}
let vaultStatus={ready:false,checking:true};
async function verifyVault(){try{let key=await keychain('get','storage-key');if(!key){key=randomBytes(32).toString('hex');await keychain('set','storage-key',key);}vaultStatus={ready:!!key,checking:false};}catch{vaultStatus={ready:false,checking:false};}}
const gateways=new Gateways({config,saveConfig,vault:keychain,runner,ensurePoly,log});
const csrf=randomBytes(32).toString('hex');const hosts=new Set(['127.0.0.1:'+port,'localhost:'+port]);
function secure(req){if(!hosts.has(req.headers.host))return false;const origin=req.headers.origin;if(!origin||!['http://127.0.0.1:'+port,'http://localhost:'+port].includes(origin))return false;const supplied=String(req.headers['x-setup-token']||'');const a=Buffer.from(supplied),b=Buffer.from(csrf);return a.length===b.length&&timingSafeEqual(a,b);}
function json(res,value,status=200){res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Cross-Origin-Resource-Policy':'same-origin'});res.end(JSON.stringify(value));}
async function body(req){let bytes=0,b='';for await(const part of req){bytes+=part.length;if(bytes>16384)throw Error('Request too large');b+=part;}return JSON.parse(b||'{}');}
const server=http.createServer(async(req,res)=>{
 try{
  if(!hosts.has(req.headers.host))return json(res,{error:'Local host required'},403);
  const url=new URL(req.url,'http://127.0.0.1:'+port);
  if(req.method==='GET'&&url.pathname==='/'){
   const html=(await fs.readFile(path.join(root,'setup.html'),'utf8')).replace('__CSRF__',csrf);res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','X-Frame-Options':'DENY','X-Content-Type-Options':'nosniff'});return res.end(html);
  }
  if(req.method==='GET'&&['/health','/api/status'].includes(url.pathname)){
   const apps=gateways.status(),missing=apps.filter(a=>!a.active||!a.connected||!a.inGuild).map(a=>a.key+' not active');if(config.validatedBuild!==1)missing.push('local validation pending');if(!config.cloudflareTimersDisabled)missing.push('Cloudflare timers not verified disabled');if(!vaultStatus.ready)missing.push('start the installed service to enable Keychain access');if(!config.polyStateImported)missing.push('PolySharp history import pending');if(!config.schedulesEnabled)missing.push('local schedules not enabled');
   return json(res,{ok:true,pid:process.pid,keychainReady:vaultStatus.ready,keychainChecking:vaultStatus.checking,date:new Date().toISOString(),ready:missing.length===0,host:'this Mac',cloudflareRequired:false,githubActionsRequired:false,apps,missing,jobs:runner.status()});
  }
  if(req.method==='GET'&&url.pathname.startsWith('/dashboard/')){
   if(/^\/dashboard\/[a-z]+$/.test(url.pathname)){res.writeHead(302,{Location:url.pathname+'/'});return res.end();}
   const response=await dashboard(url,config,port);if(!response)return json(res,{error:'Unknown dashboard'},404);res.writeHead(response.status,Object.fromEntries(response.headers));return res.end(Buffer.from(await response.arrayBuffer()));
  }
  if(req.method==='OPTIONS'&&url.pathname.startsWith('/providers/')){
   const origin=req.headers.origin;if(!['https://lucksociety.github.io','http://127.0.0.1:'+port,'http://localhost:'+port].includes(origin))return json(res,{error:'Origin rejected'},403);
   res.writeHead(204,{'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Methods':'GET, OPTIONS','Access-Control-Allow-Private-Network':'true','Vary':'Origin'});return res.end();
  }
  if(req.method==='GET'&&url.pathname==='/providers/tennis/api/bets'){
   const source=config.sources['tennis-oracle'];await import(pathToFileURL(path.join(source,'docs/engine.js')));const markets=await import(pathToFileURL(path.join(source,'docs/markets.js')));globalThis.TOMarkets||=markets.default;
   const worker=(await import(pathToFileURL(path.join(source,'worker/src/index.js')))).default;
   const request=new Request('http://127.0.0.1:'+port+'/api/bets'+url.search);
   const response=await worker.fetch(request,{DASHBOARD_URL:'http://127.0.0.1:'+port+'/dashboard/tennis/',ENGINE_FALLBACK:'off',RUN_MODE:'snapshot'},{waitUntil:p=>p.catch(()=>{})});
   res.writeHead(response.status,Object.fromEntries(response.headers));return res.end(Buffer.from(await response.arrayBuffer()));
  }
  if(req.method==='GET'&&url.pathname.startsWith('/providers/nba/')){
   const response=await nbaProvider(url);const headers=Object.fromEntries(response.headers);
   const origin=req.headers.origin;if(['https://lucksociety.github.io','http://127.0.0.1:'+port,'http://localhost:'+port].includes(origin)){headers['Access-Control-Allow-Origin']=origin;headers['Vary']='Origin';}
   res.writeHead(response.status,headers);return res.end(Buffer.from(await response.arrayBuffer()));
  }
  if(url.pathname.startsWith('/polysharp/')){
   const p=url.pathname.slice('/polysharp'.length),origin=req.headers.origin;
   if(req.method==='OPTIONS'){if(origin!=='https://lucksociety.github.io')return json(res,{error:'Origin rejected'},403);res.writeHead(204,{'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Methods':'POST, GET, OPTIONS','Access-Control-Allow-Headers':'Content-Type','Access-Control-Allow-Private-Network':'true','Vary':'Origin'});return res.end();}
   if(!['/health','/scorecard','/scan'].includes(p))return json(res,{error:'Unknown route'},404);
   if(p==='/scan'&&!config.polyStateImported)return json(res,{error:'Historical publication limits must be imported first'},503);
   const poly=await ensurePoly(),data=req.method==='POST'?JSON.stringify(await body(req)):undefined;
   const headers=new Headers(req.headers);if(['http://127.0.0.1:'+port,'http://localhost:'+port].includes(origin))headers.set('Origin','https://lucksociety.github.io');const request=new Request('http://127.0.0.1:'+port+p,{method:req.method,headers,body:data});
   const response=await poly.worker.fetch(request,poly.env,{waitUntil:p=>p.catch(e=>log(e.message))});res.writeHead(response.status,Object.fromEntries(response.headers));return res.end(Buffer.from(await response.arrayBuffer()));
  }
  if(req.method!=='POST'||!secure(req))return json(res,{error:'Local setup authorization required'},403);
  const data=await body(req);
  if(['/api/credentials','/api/feed-key','/api/webhook','/api/activate'].includes(url.pathname)&&!vaultStatus.ready)throw Error('Keychain access is blocked in the preview. Run Install on this Mac.command from your normal Terminal first.');
  if(url.pathname==='/api/credentials')return json(res,await gateways.saveToken(data.key,data.token,data.channel));
  if(url.pathname==='/api/activate'){if(config.validatedBuild!==1)throw Error('Local migration validation is still running. Credentials can be saved now; activation will unlock after the tests pass.');return json(res,await gateways.activate(data.key));}
  if(url.pathname==='/api/feed-key'){
   if(typeof data.key!=='string'||!/^[-A-Za-z0-9._]{16,256}$/.test(data.key))throw Error('Enter a valid LoL schedule-feed API key.');
   await keychain('set','extra:lol:LOLESPORTS_API_KEY',data.key);config.extras||={};config.extras.lol||={};config.extras.lol.LOLESPORTS_API_KEY='extra:lol:LOLESPORTS_API_KEY';await saveConfig();return json(res,{stored:true});
  }
  if(url.pathname==='/api/webhook'){
   if(!/^https:\/\/(?:discord\.com|discordapp\.com)\/api\/webhooks\/\d+\/[\w-]+$/.test(data.webhook||''))throw Error('Enter a valid Discord channel webhook.');
   await keychain('set','polysharp:webhook',data.webhook);if(polyPromise)(await polyPromise).env.DASHBOARD_WEBHOOK_URL=data.webhook;return json(res,{stored:true});
  }
  if(url.pathname==='/api/schedules'){
   if(gateways.status().some(a=>!a.active||!a.connected||!a.inGuild)||!config.polyStateImported||!config.cloudflareTimersDisabled)throw Error('Activate all apps, import PolySharp history, and disable the old Cloudflare timers first.');
   config.schedulesEnabled=true;await saveConfig();return json(res,{enabled:true});
  }
  if(url.pathname==='/api/run'){
   const app=byKey(data.key);if(!app||data.dryRun!==true)throw Error('This endpoint only permits local dry runs.');
   const {job}=await runner.submit(data.key,resolveDate(data.date),{dryRun:true});return json(res,{job:job.id},202);
  }
  return json(res,{error:'Unknown route'},404);
 }catch(error){json(res,{error:redact(error.message)},400);}
});
server.requestTimeout=20000;
server.listen(port,'127.0.0.1',()=>log('Local setup available at http://127.0.0.1:'+port));
await verifyVault();if(vaultStatus.ready)await gateways.start();
const cleanup=setInterval(()=>{if(polyPromise)polyPromise.then(p=>p.store.maintenance()).catch(()=>{});},15*60000);cleanup.unref();
const schedules=installSchedules({config,saveConfig,runner,gateways,keychain,ensurePoly,home,log});
const awake=spawn('/usr/bin/caffeinate',['-i','-s','-w',String(process.pid)],{stdio:'ignore'});awake.on('error',()=>log('Keep-awake helper unavailable'));
function stop(){for(const cron of schedules)cron.stop();gateways.stop();awake.kill();server.close();process.exit(0);}
process.on('SIGTERM',stop);process.on('SIGINT',stop);

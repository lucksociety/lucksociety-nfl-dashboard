import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import fs from 'node:fs/promises';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {phases,byKey,validDate,todayET} from './catalog.mjs';
import {redact} from './secrets.mjs';
const runtime=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
export function processRun(bin,args,{cwd,env,log,timeout=10*60000,signal}={}){
 return new Promise((resolve,reject)=>{
  const child=spawn(process.execPath,[path.join(runtime,'scripts/guard-exec.mjs'),bin,...args],{cwd,env,stdio:['pipe','pipe','pipe'],detached:true});
  let finished=false,timedOut=false;const secretValues=[...Object.entries(env||{}).filter(([k])=>/TOKEN|KEY|SECRET|WEBHOOK/i.test(k)).map(([,v])=>v)];
  // Keep partial lines in memory so tokens split across pipe chunks are redacted.
  for(const stream of [child.stdout,child.stderr]){let pending='';stream.on('data',bytes=>{pending+=bytes.toString();let n;while((n=pending.indexOf('\n'))>=0){log?.(redact(pending.slice(0,n+1),secretValues));pending=pending.slice(n+1);}if(pending.length>65536){log?.('[oversized log line omitted]\n');pending='';}});stream.on('end',()=>{if(pending)log?.(redact(pending,secretValues));});}
  const kill=()=>{timedOut=true;try{process.kill(-child.pid,'SIGTERM');}catch{}setTimeout(()=>{if(!finished)try{process.kill(-child.pid,'SIGKILL');}catch{}},3000).unref();};
  const timer=setTimeout(kill,timeout);signal?.addEventListener('abort',kill,{once:true});
  child.on('error',error=>{clearTimeout(timer);reject(Error('Could not start '+path.basename(bin)+': '+error.code));});
  child.on('close',code=>{finished=true;clearTimeout(timer);signal?.removeEventListener('abort',kill);code===0?resolve():reject(Error(timedOut?'Local model exceeded its execution deadline':path.basename(bin)+' exited '+code));});
 });
}
export class ModelRunner {
 constructor(config,{saveConfig,keychain,home,concurrency=2}={}){this.config=config;this.vault=keychain;this.home=home;this.active=new Map();this.waiting=[];this.jobs=new Map();this.concurrency=concurrency;this.saveConfig=saveConfig;}
 async initialize(){await fs.mkdir(path.join(this.home,'jobs'),{recursive:true,mode:0o700});
  // Old requests cannot be resumed with stale inputs or expired interaction tokens.
  const files=await fs.readdir(path.join(this.home,'jobs'));for(const name of files.filter(n=>n.endsWith('.json'))){try{const j=JSON.parse(await fs.readFile(path.join(this.home,'jobs',name)));if(['queued','running'].includes(j.status)){j.status='interrupted';j.error='Mac runtime restarted. Run the command again for fresh inputs.';await this.persist(j);}this.jobs.set(j.id,j);}catch{}}
 }
 status(){return [...this.jobs.values()].sort((a,b)=>b.createdAt.localeCompare(a.createdAt)).slice(0,100);}
 async persist(job){const p=path.join(this.home,'jobs',job.id+'.json'),tmp=p+'.tmp';await fs.writeFile(tmp,JSON.stringify(job),{mode:0o600});await fs.rename(tmp,p);}
 async submit(key,date,context={}){
  const profile=byKey(key);if(!profile||key==='polysharp'||!validDate(date))throw Error('Invalid local model job');
  if(!this.config.sources?.[profile.repo])throw Error('Model source is not configured');
  const id=randomUUID(),job={id,key,date,repo:profile.repo,dryRun:!!context.dryRun,status:'queued',createdAt:new Date().toISOString(),phase:null};this.jobs.set(id,job);await this.persist(job);
  const promise=new Promise((resolve,reject)=>{context.scheduled||context.dryRun?this.waiting.push({job,context,resolve,reject}):this.waiting.unshift({job,context,resolve,reject});});promise.catch(()=>{});this.pump();return {job,promise};
 }
 async maintenance(repo,commands){
  if(!this.config.sources[repo]||!Array.isArray(commands)||!commands.length)throw Error('Invalid maintenance job');
  const job={id:randomUUID(),key:'maintenance',repo,date:todayET(),maintenance:commands,status:'queued',createdAt:new Date().toISOString(),phase:null};this.jobs.set(job.id,job);await this.persist(job);
  const promise=new Promise((resolve,reject)=>this.waiting.push({job,context:{dryRun:true},resolve,reject}));promise.catch(()=>{});this.pump();return promise;
 }
 pump(){
  while(this.active.size<this.concurrency){const i=this.waiting.findIndex(item=>!this.active.has(item.job.repo));if(i<0)return;const item=this.waiting.splice(i,1)[0];this.active.set(item.job.repo,item.job.id);this.execute(item).then(item.resolve,item.reject).finally(()=>{this.active.delete(item.job.repo);this.pump();});}
 }
 async archiveOutputs(job,source,secrets){
  const recordDir=path.join(this.home,'records',job.id);await fs.mkdir(recordDir,{recursive:true,mode:0o700});
  const files=['out/discord.json','out/delivery.json','out/model.json','out/recommendations.json','out/predictions.json','out/bets.json',...(['cfb','cbb','ufc'].includes(job.key)?['frozen.json','report.json','delivery.json','messages.json'].map(f=>`out/${job.key}/${f}`):[]),...(job.key==='nhl'?[`data/predictions/${job.date}.json`]:job.key==='soccer'?[`data/dates/${job.date}.json`,`data/edge/${job.date}.json`]:[])];
  for(const name of files){try{const file=path.join(source,name),stat=await fs.stat(file);if(stat.mtimeMs<Date.parse(job.startedAt))continue;const body=await fs.readFile(file,'utf8');await fs.writeFile(path.join(recordDir,name.replaceAll('/','_')),redact(body,secrets),{mode:0o600});}catch(error){if(error.code!=='ENOENT')throw error;}}
 }
 async execute({job,context}){
  const profile=byKey(job.key)||{appId:'',repo:job.repo},source=this.config.sources[profile.repo],python=this.config.python;
  const privateEnv={};for(const [name,key]of Object.entries(this.config.extras?.[job.key]||{})){const v=await this.vault('get',key);if(v)privateEnv[name]=v;}
  if(context.botToken)privateEnv.DISCORD_BOT_TOKEN=context.botToken;
  const env={...process.env,...privateEnv,PATH:path.dirname(python)+':'+process.env.PATH,PYTHONPATH:source,PYTHONUNBUFFERED:'1',TZ:'America/New_York',MPLCONFIGDIR:path.join(this.home,'cache','matplotlib'),XDG_CACHE_HOME:path.join(this.home,'cache'),
   PROXY_LABEL:'via local Mac provider',LINEUP_PROXY:`http://127.0.0.1:${process.env.LS_RUNTIME_PORT||8788}/providers/nba/lineups`,ESPN_PROXY:`http://127.0.0.1:${process.env.LS_RUNTIME_PORT||8788}/providers/nba/espn`,
   DATE:job.date,SLATE_DATE:job.date,LIVE_REFRESH:'1',NFL_DATA_URL:'',NFL_REFRESH_REQUIRED:'1',GITHUB_RUN_ID:'local-'+job.id,
   DISCORD_APPLICATION_ID:profile.appId,DISCORD_APP_ID:profile.appId,DISCORD_GUILD_ID:'780172495268610059',ALLOWED_GUILD_ID:'780172495268610059',
   DISCORD_CHANNEL_ID:context.channelId||this.config.channels?.[job.key]||profile.channel,
   INTERACTION_TOKEN:context.token||(context.scheduled?'local-schedule':''),DISCORD_INTERACTION_TOKEN:context.token||(context.scheduled&&job.key!=='lol'?'local-schedule':''),
   INTERACTION_STARTED_AT:String(context.requestedAt||Date.now()),DISCORD_REQUESTED_AT:String(Math.floor((context.requestedAt||Date.now())/1000)),
   ONLY_BETS:context.onlyBets?'1':'',DELIVERY_RENDER_SCRIPT:job.key==='soccer'?'scripts/discord-report.mjs':'',
   GUILD_OK:context.token||context.scheduled?'1':'',LS_SCHEDULED:context.scheduled?'1':'0',NODE_OPTIONS:'--import='+JSON.stringify(path.join(runtime,'lib/discord-route.mjs')),
  };
  // Hosting credentials must never leak into model child processes.
  for(const k of ['GITHUB_TOKEN','GH_TOKEN','RELAY_KEY','DISCORD_WEBHOOK_URL','CLOUDFLARE_API_TOKEN','CLOUDFLARE_ACCOUNT_ID'])delete env[k];
  const started=Date.now();const logfile=path.join(this.home,'jobs',job.id+'.log');let bytes=0;
  const log=s=>{if(bytes>1024*1024)return;bytes+=Buffer.byteLength(s);fs.appendFile(logfile,s,{mode:0o600}).catch(()=>{});};
  try{
   if(context.requestedAt&&Date.now()-context.requestedAt>60000)throw Error('The Mac was busy for over a minute. Rerun for fresh inputs.');
   await fs.access(source);await fs.access(python);const space=await fs.statfs(this.home);if(space.bavail*space.bsize<512*1024*1024)throw Error('Less than 512 MB free disk space. Free space before running models.');job.status='running';job.startedAt=new Date().toISOString();await this.persist(job);
   await fs.mkdir(path.join(source,'out'),{recursive:true});
   // Never allow a failed comparison to reuse a previous run's price file.
   const stale=['out/discord.json','out/delivery-error.json',...(job.key==='nba'?['out/bets.json']:job.key==='soccer'?[`data/edge/${job.date}.json`]:job.key==='tennis'?[`docs/data/polymarket-${job.date}.json`]:[])];
   const archive=path.join(this.home,'jobs',job.id+'-previous');
   for(const [i,name]of stale.entries()){try{await fs.mkdir(archive,{recursive:true,mode:0o700});await fs.rename(path.join(source,name),path.join(archive,i+'-'+path.basename(name)));}catch(e){if(e.code!=='ENOENT')throw e;}}
   if(job.key==='lol'){
    const seed=path.join(source,'.cache/golgg/games');try{await fs.access(seed);}catch{await fs.mkdir(path.join(source,'.cache'),{recursive:true});await processRun('/usr/bin/tar',['-k','-xzf','data/golgg_seed.tgz','-C','.cache'],{cwd:source,env,log});}
   }
   for(const phase of job.maintenance||phases(job.key,job.date,{dry:!!context.dryRun})){
    job.phase=phase.args.join(' ');await this.persist(job);log('\n'+job.phase+'\n');
    const remaining=(job.maintenance?60:job.key==='lol'?45:12)*60000-(Date.now()-started);if(remaining<=0)throw Error('Model deadline exceeded');
    const phaseEnv={...env};if(phase.deliver&&context.dryRun){phaseEnv.DRY_RUN='1';delete phaseEnv.INTERACTION_TOKEN;delete phaseEnv.DISCORD_INTERACTION_TOKEN;delete phaseEnv.DISCORD_BOT_TOKEN;}
    try{await processRun(phase.bin==='python'?python:process.execPath,phase.args,{cwd:source,env:phaseEnv,log,timeout:remaining});}
    catch(error){if(!phase.optional)throw error;env.PRICE_STEP_OUTCOME='failure';log('Optional price stage unavailable; publication safety guards retained.\n');}
   }
   if(job.key==='soccer')await processRun(python,['scripts/build_site.py'],{cwd:source,env,log,timeout:120000});
   if(job.key==='cbb')await processRun(python,[path.join(runtime,'scripts/export-dashboard.py')],{cwd:source,env,log,timeout:120000});
   try{const capture=path.join(source,'learning/inbox.jsonl');await fs.access(capture);const dest=path.join(source,'learning/captures');await fs.mkdir(dest,{recursive:true});const rows=(await fs.readFile(capture,'utf8')).split('\n').filter(Boolean).filter(line=>Date.parse(JSON.parse(line).frozen_at)>=Date.parse(job.startedAt)-1000);if(rows.length)await fs.writeFile(path.join(dest,'mac-'+job.id+'.jsonl'),rows.join('\n')+'\n',{mode:0o600});}catch(error){if(error.code!=='ENOENT')throw error;}
   job.status='complete';job.completedAt=new Date().toISOString();await this.persist(job);return job;
  }catch(error){job.status='failed';job.completedAt=new Date().toISOString();job.error=redact(error.message,Object.values(privateEnv));await this.persist(job);throw error;}finally{if(job.startedAt)try{await this.archiveOutputs(job,source,Object.values(privateEnv));}catch{job.recordError='Output archive failed; original source files remain available.';await this.persist(job);}}
 }
}

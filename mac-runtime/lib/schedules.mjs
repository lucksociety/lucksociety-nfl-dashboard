import {Cron} from 'croner';
import fs from 'node:fs/promises';
import path from 'node:path';
import {APPS,todayET} from './catalog.mjs';
export function installSchedules({config,saveConfig,runner,gateways,keychain,ensurePoly,log}) {
 const jobs=[];const cron=(pattern,task,timezone='America/New_York')=>{jobs.push(new Cron(pattern,{timezone,protect:true},()=>task().catch(e=>log('Scheduled task: '+e.message))));};
 const active=key=>config.schedulesEnabled&&config.active[key]&&gateways.status().find(a=>a.key===key)?.connected&&gateways.status().find(a=>a.key===key)?.inGuild;
 async function run(key,{post=false}={}){
  if(!active(key))return;const date=todayET(),profile=APPS.find(a=>a.key===key);
  if(runner.waiting.some(x=>x.job.key===key)||[...runner.jobs.values()].some(j=>j.key===key&&['running','queued'].includes(j.status)))return;
  const channel=config.channels[key]||profile.channel;
  if(post&&!channel)throw Error('Scheduled '+key+' channel is not configured');
  const botToken=post?await keychain('get','bot:'+key):undefined;
  const {promise}=await runner.submit(key,date,{dryRun:!post,scheduled:post,channelId:channel,botToken});await promise;
 }
 // Data refreshes and simulations stay on the Mac; these do not post messages.
 cron('30 7 * * *',async()=>{for(const key of ['nba','nhl','nfl','cfb','cbb','tennis','lol'])run(key).catch(e=>log(e.message));});
 cron('17 */4 * * *',()=>run('tennis'));
 cron('0 12,19 * * *',()=>run('lol'),'UTC');
 cron('0 10-23 * * *',()=>run('nhl'));
 cron('30 17-23 * * *',()=>run('nhl'));
 cron('0 9 * * *',async()=>{
  if(!active('soccer'))return;config.scheduleMarks||={};const key='soccer:'+todayET();if(config.scheduleMarks[key])return;
  config.scheduleMarks[key]=Date.now();await saveConfig();await run('soccer',{post:true});
 });
 cron('*/5 * * * *',async()=>{
  if(!active('nba'))return;const date=todayET();config.scheduleMarks||={};if(config.scheduleMarks['nba:'+date])return;
  const response=await fetch('https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard?dates='+date.replaceAll('-',''),{signal:AbortSignal.timeout(10000)});if(!response.ok)throw Error('NBA schedule unavailable');
  const data=await response.json();const starts=(data.events||[]).filter(e=>e.status?.type?.state==='pre').map(e=>Date.parse(e.date)).filter(Number.isFinite);if(!starts.length)return;
  const delta=Math.min(...starts)-Date.now();if(delta>30*60000||delta<15*60000)return;
  config.scheduleMarks['nba:'+date]=Date.now();await saveConfig();await run('nba',{post:true});
 });
 for(const pattern of ['*/15 * * * *','23 13 * * *'])cron(pattern,async()=>{
  if(!active('polysharp')||!config.polyStateImported)return;
  const poly=await ensurePoly();await poly.worker.scheduled({cron:pattern,scheduledTime:Date.now()},poly.env,{waitUntil:p=>p.catch(e=>log(e.message))});
 },'UTC');
 // Daily grading uses only locally preserved forecasts/results, never Actions artifacts.
 cron('43 10 * * *',async()=>{
  if(!config.schedulesEnabled)return;
  for(const repo of [...new Set(APPS.filter(a=>active(a.key)&&a.key!=='polysharp').map(a=>a.repo))]){
   const commands=[];for(const script of ['model_learning.py','bet_learning.py','exact_score_learning.py']){
    try{await fs.access(path.join(config.sources[repo],'scripts',script));commands.push({bin:'python',args:['scripts/'+script]});}catch{}
   }
   if(commands.length)runner.maintenance(repo,commands).catch(e=>log(e.message));
  }
 });
 return jobs;
}

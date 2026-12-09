import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {randomBytes} from 'node:crypto';
import {APPS,validDate,resolveDate,dateChoices,phases} from '../lib/catalog.mjs';
import {Store} from '../lib/sqlite.mjs';
import {Steps,Workflows} from '../lib/workflows.mjs';
import {redact} from '../lib/secrets.mjs';
import {ModelRunner,processRun} from '../lib/runner.mjs';
import {loadPolysharp} from '../lib/load-polysharp.mjs';
const temporary=()=>fs.mkdtemp(path.join(os.tmpdir(),'ls-runtime-test-'));
const wait=ms=>new Promise(r=>setTimeout(r,ms));
async function until(fn,ms=5000){const end=Date.now()+ms;while(!await fn()){if(Date.now()>end)throw Error('Timed out');await wait(10);}}

test('all apps and commands are mapped; calendar validation rejects injection',()=>{
 assert.equal(APPS.length,10);assert.equal(new Set(APPS.map(a=>a.appId)).size,10);assert(APPS.some(a=>a.commands.includes('predictions')));
 assert(!validDate('2026-02-29'));assert(validDate('2028-02-29'));
 assert.equal(resolveDate('tomorrow',new Date('2026-12-09T02:00Z')),'2026-12-09');assert.equal(resolveDate('',new Date('2026-12-09T02:00Z')),'2026-12-08');assert(dateChoices('').length<=25);
 for(const app of APPS.filter(a=>a.key!=='polysharp')){const p=phases(app.key,'2026-12-08',{dry:true});assert(p.length);assert(p.every(x=>['python','node'].includes(x.bin)));assert.throws(()=>phases(app.key,'2026-12-08; echo bad'));assert(!JSON.stringify(p).includes('wrangler'));assert(!JSON.stringify(p).includes('workflow_dispatch'));}
});

test('KV is encrypted and survives restart with pagination, expiry and deletion',async()=>{
 const dir=await temporary(),file=path.join(dir,'state.sqlite'),key=randomBytes(32);let s=new Store(file,key),kv=s.kv('t');
 await kv.put('p/a',JSON.stringify({private:'fake-token'}));await kv.put('p/b','second');await kv.put('other','third');
 assert.deepEqual(await kv.get('p/a','json'),{private:'fake-token'});const page=await kv.list({prefix:'p/',limit:1});assert(!page.list_complete);assert.equal((await kv.list({prefix:'p/',cursor:page.cursor})).keys[0].name,'p/b');
 await kv.put('expired','no',{expiration:1});assert.equal(await kv.get('expired'),null);assert(!String(await fs.readFile(file)).includes('fake-token'));
 s.close();s=new Store(file,key);kv=s.kv('t');assert.equal(await kv.get('p/b'),'second');await kv.delete('p/b');assert.equal(await kv.get('p/b'),null);s.close();await fs.rm(dir,{recursive:true});
});

test('step checkpoints retain undefined, bound retries and reject ambiguous publication replay',async()=>{
 const dir=await temporary(),s=new Store(path.join(dir,'state.sqlite'),randomBytes(32));let now=100,calls=0;const step=new Steps(s,'job',{now:()=>now,pause:async ms=>{now+=ms;}});
 assert.equal(await step.do('value',()=>{calls++;return undefined;}),undefined);await step.do('value',()=>{throw Error('repeat');});assert.equal(calls,1);
 let tries=0;assert.equal(await step.do('retry',{retries:{limit:1,delay:'1 second'}},()=>{if(++tries===1)throw Error('temporary');return 5;}),5);assert.equal(tries,2);
 await step.sleep('sleep','2 seconds');const after=now;await step.sleep('sleep','2 seconds');assert.equal(now,after);
 s.db.prepare('INSERT INTO steps VALUES(?,?,?,?,?,?)').run('job','send-result','started',null,null,1);await assert.rejects(step.do('send-result',()=>{throw Error('unsafe replay');}),/unknown/);s.close();await fs.rm(dir,{recursive:true});
});

test('a sleeping parent releases its slot so child scans cannot deadlock',async()=>{
 const dir=await temporary(),s=new Store(path.join(dir,'state.sqlite'),randomBytes(32));let engine;
 engine=new Workflows(s,{concurrency:1,run:async(e,step)=>{if(e.payload.kind==='child'){await s.kv('t').put('done','yes');return {ok:true};}await step.do('child',()=>engine.create({id:'child',params:{kind:'child'}}));for(let i=0;i<20;i++){if(await step.do('read-'+i,()=>s.kv('t').get('done')))return {parent:true};await step.sleep('wait-'+i,10);}throw Error('Child starved');}});
 engine.start();await engine.create({id:'parent',params:{kind:'scan'}});await until(async()=>(await(await engine.get('parent')).status()).status==='complete');assert.deepEqual((await(await engine.get('parent')).status()).output,{parent:true});await assert.rejects(engine.create({id:'parent',params:{}}));engine.stop();await until(()=>engine.executing.size===0);s.close();await fs.rm(dir,{recursive:true});
});

test('jobs serialize each repository while unrelated models run concurrently',async()=>{
 const dir=await temporary(),runner=new ModelRunner({sources:{'lucksociety-nfl-dashboard':dir,'nba-oracle':dir},python:process.execPath},{home:dir,keychain:async()=>null,concurrency:2});await runner.initialize();let football=0,peakFootball=0,all=0,peak=0;
 runner.execute=async({job})=>{all++;peak=Math.max(peak,all);if(job.repo==='lucksociety-nfl-dashboard'){football++;peakFootball=Math.max(peakFootball,football);}await wait(30);if(job.repo==='lucksociety-nfl-dashboard')football--;all--;job.status='complete';};
 const a=await runner.submit('nfl','2026-12-08'),b=await runner.submit('cbb','2026-12-08'),c=await runner.submit('nba','2026-12-08');await Promise.all([a.promise,b.promise,c.promise]);assert.equal(peakFootball,1);assert.equal(peak,2);await fs.rm(dir,{recursive:true});
});

test('subprocess logs redact credentials even when split across chunks',async()=>{
 let text='';await processRun(process.execPath,['-e',"process.stdout.write(process.env.TEST_TOKEN.slice(0,4));setTimeout(()=>process.stdout.write(process.env.TEST_TOKEN.slice(4)+'\\n'),10)"],{cwd:os.tmpdir(),env:{PATH:process.env.PATH,TEST_TOKEN:'fake-local-credential'},log:s=>text+=s,timeout:3000});assert(!text.includes('fake-local-credential'));assert(text.includes('[redacted]'));assert(!redact('https://discord.com/api/webhooks/12345/not-real').includes('not-real'));
});

test('original PolySharp health, local card quotas and mocked public data transport work',async()=>{
 const root=process.env.POLYSHARP_SOURCE||path.resolve(new URL('../../../polymarket-sharp-scanner',import.meta.url).pathname),dir=await temporary(),s=new Store(path.join(dir,'state.sqlite'),randomBytes(32));const poly=await loadPolysharp(root,s,{home:dir});
 const response=await poly.worker.fetch(new Request('http://local/health'),poly.env,{});assert.equal(response.status,200);assert.equal((await response.json()).ready,true);
 const gate=poly.env.CARDS.get(poly.env.CARDS.idFromName('test-quota')),wallet='0x'+'1'.repeat(40),at=Date.now();
 for(let i=0;i<3;i++){const r=await gate.fetch('https://cards.internal/reserve',{method:'POST',body:JSON.stringify({runId:'r'+i,at,source:'dashboard',cards:[{wallet,asset:'asset-'+i}]})});assert.equal((await r.json()).accepted.length,i<2?1:0);}
 const net=globalThis.fetch;globalThis.fetch=async url=>{assert.equal(new URL(url).hostname,'data-api.polymarket.com');return Response.json({data:[]});};
 try{poly.scans.start();await poly.scans.create({id:'transport-test',params:{kind:'transport-check',source:'verification',wallet}});await until(async()=>['complete','errored'].includes((await(await poly.scans.get('transport-test')).status()).status));const result=await(await poly.scans.get('transport-test')).status();assert.equal(result.status,'complete');assert.deepEqual(result.output,{ok:true,rows:0});}finally{globalThis.fetch=net;poly.scans.stop();await until(()=>poly.scans.executing.size===0);s.close();}await fs.rm(dir,{recursive:true});
});

test('failed runs retain newly delivered parts and exclude stale prior outputs',async()=>{
 const dir=await temporary(),source=path.join(dir,'source');await fs.mkdir(path.join(source,'out'),{recursive:true});
 await fs.writeFile(path.join(source,'out/model.json'),'{"stale":true}');await fs.utimes(path.join(source,'out/model.json'),new Date(0),new Date(0));
 const runner=new ModelRunner({sources:{'lucksociety-nfl-dashboard':source},python:process.execPath},{home:path.join(dir,'runtime'),keychain:async()=>null});await runner.initialize();
 await assert.rejects(runner.maintenance('lucksociety-nfl-dashboard',[{bin:'node',args:['-e',"require('fs').writeFileSync('out/delivery.json',JSON.stringify({messages:[{delivered:true}]}));process.exit(1)"]}]));
 const job=[...runner.jobs.values()][0],record=path.join(dir,'runtime/records',job.id);
 assert.deepEqual(JSON.parse(await fs.readFile(path.join(record,'out_delivery.json'))),{messages:[{delivered:true}]});await assert.rejects(fs.access(path.join(record,'out_model.json')));
 await fs.rm(dir,{recursive:true});
});

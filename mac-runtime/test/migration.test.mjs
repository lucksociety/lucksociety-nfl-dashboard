import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {randomBytes} from 'node:crypto';
import {Store} from '../lib/sqlite.mjs';
import {loadPolysharp} from '../lib/load-polysharp.mjs';
import {validateSnapshot,importPaperState} from '../lib/import-state.mjs';
import {guardFetch} from '../lib/no-cloudflare.mjs';
import {nbaProvider} from '../lib/providers.mjs';
import {rewriteNativeLinks} from '../lib/dashboards.mjs';

test('snapshot validation rejects malformed, duplicate or oversized paper state',()=>{
 assert.throws(()=>validateSnapshot([{key:'signals/v1/a',value:'{'}]));assert.throws(()=>validateSnapshot([{key:'ledger/v1/a',value:'[]'},{key:'ledger/v1/a',value:'[]'}]));
 assert.deepEqual(validateSnapshot([{key:'temporary-cache',value:'unneeded'}]),[]);
});
test('state import preserves successful publications and ambiguous quota reservations separately',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'ls-import-')),s=new Store(path.join(dir,'state.sqlite'),randomBytes(32));
 const root=process.env.POLYSHARP_SOURCE||path.resolve(new URL('../../../polymarket-sharp-scanner',import.meta.url).pathname);
 const poly=await loadPolysharp(root,s,{home:dir});poly.store=s;const now=Date.now(),wallet='0x'+'2'.repeat(40);
 const posted={runId:'posted',wallet,asset:'1',at:now,game:now-40*86400000};
 const journal={version:1,stage:'paper',runId:'uncertain',preparedAt:now,entries:[{position:{wallet,asset:'2'}}]};
 const result=await importPaperState(poly,[{key:'ledger/v1/current',value:JSON.stringify([posted])},{key:'signals/v1/today/run',value:JSON.stringify(journal)}],{now});
 assert.equal(result.imported,2);assert.deepEqual(await poly.env.CACHE.get('signals/v1/today/run','json'),journal);
 const gate=poly.env.CARDS.get(poly.env.CARDS.idFromName('publication-v1'));
 const entries=await (await gate.fetch('https://cards.internal/entries',{method:'POST',body:JSON.stringify({since:now-1000})})).json();assert.equal(entries.entries.length,1);assert.equal(entries.entries[0].asset,'1');
 const third=await(await gate.fetch('https://cards.internal/reserve',{method:'POST',body:JSON.stringify({at:now,runId:'third',source:'dashboard',cards:[{wallet,asset:'3'}]})})).json();assert.deepEqual(third.accepted,[]);
 assert.equal(poly.scans.executing.size,0);s.close();await fs.rm(dir,{recursive:true});
});
test('production fetch rejects Cloudflare service endpoints and permits official providers',async()=>{
 let called=0;const net=guardFetch(async()=>{called++;return new Response('ok');});
 for(const host of ['a.workers.dev','a.pages.dev','api.cloudflare.com'])await assert.rejects(net('https://'+host),/disabled/);
 await net('https://site.api.espn.com/');assert.equal(called,1);
 const rewritten=rewriteNativeLinks('https://nba-oracle-discord.dreiss324.workers.dev/espn https://polysharp.dreiss324.workers.dev/scan',8788);assert(!rewritten.includes('workers.dev'));assert(rewritten.includes('127.0.0.1:8788'));
});
test('NBA local providers strip market fields and cannot become arbitrary URL proxies',async()=>{
 let target;
 const net=async url=>{target=String(url);return Response.json({odds:[1],events:[{predictor:{p:1},name:'fixture'}]});};
 const response=await nbaProvider(new URL('http://local/providers/nba/espn/scoreboard?dates=20261209&url=https://evil.example'),{net});
 assert.equal(new URL(target).hostname,'site.api.espn.com');const body=await response.json();assert(!body.odds);assert(!body.events[0].predictor);assert.equal(body.events[0].name,'fixture');
 assert.equal((await nbaProvider(new URL('http://local/providers/nba/anything'),{net})).status,404);
});

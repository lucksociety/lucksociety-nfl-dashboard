import test from 'node:test';
import assert from 'node:assert/strict';
import {Gateways} from '../lib/gateway.mjs';
import {GUILD} from '../lib/catalog.mjs';
function harness(){
 const saved=[];const gateway=new Gateways({config:{sources:{'nhl-score-predictor':'/unused'},credentials:{},channels:{},active:{},previousEndpoints:{}},saveConfig:async()=>{},vault:async(action,key,value)=>{if(action==='get')return 'fake-bot-token-long-enough-for-testing';saved.push(key);},runner:{},ensurePoly:async()=>{},log:()=>{}});
 return {gateway,saved};
}
test('a token for another app cannot be stored under an existing app',async()=>{
 const net=globalThis.fetch;globalThis.fetch=async()=>Response.json({id:'wrong'});
 try{const {gateway,saved}=harness();await assert.rejects(gateway.saveToken('nhl','fake-bot-token-long-enough-for-testing'),/different/);assert.deepEqual(saved,[]);}finally{globalThis.fetch=net;}
});
test('activation requires a ready gateway in the correct guild before changing transport',async()=>{
 const {gateway}=harness();await assert.rejects(gateway.activate('nhl'),/connected/);
 gateway.clients.set('nhl',{isReady:()=>true,guilds:{cache:new Map()}});await assert.rejects(gateway.activate('nhl'),/connected/);
});
test('transport switches only the matching app and verifies the endpoint was cleared',async()=>{
 const net=globalThis.fetch,calls=[];let endpoint='https://old.example/interactions';
 globalThis.fetch=async(url,options)=>{calls.push({path:new URL(url).pathname,method:options.method});if(options.method==='PATCH'){assert.equal(JSON.parse(options.body).interactions_endpoint_url,'');endpoint='';}return Response.json({id:'1564789482514030672',interactions_endpoint_url:endpoint});};
 try{const {gateway}=harness();gateway.clients.set('nhl',{isReady:()=>true,guilds:{cache:new Map([[GUILD,{}]])}});await gateway.activate('nhl');assert.equal(gateway.config.active.nhl,true);assert.equal(gateway.config.previousEndpoints.nhl,'https://old.example/interactions');assert.equal(calls.filter(c=>c.method==='PATCH').length,1);assert(gateway.status().find(a=>a.key==='nhl').inGuild);}finally{globalThis.fetch=net;}
});

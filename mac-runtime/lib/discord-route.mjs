import {guardFetch} from './no-cloudflare.mjs';
globalThis.fetch=guardFetch(globalThis.fetch);
// Native scheduled jobs reuse the existing guarded delivery scripts. Only the
// synthetic local token is translated into a channel send; real interactions
// retain their normal Discord response and all existing re-render checks.
if(process.env.LS_SCHEDULED==='1') {
 const net=globalThis.fetch;let first=null;
 globalThis.fetch=async(input,init={})=>{
  const url=new URL(typeof input==='string'||input instanceof URL?input:input.url);
  const match=url.pathname.match(/^\/api\/v10\/webhooks\/(\d+)\/local-schedule(?:\/messages\/@original)?$/);
  if(url.hostname!=='discord.com'||!match)return net(input,init);
  if(match[1]!==process.env.DISCORD_APPLICATION_ID||!/^\d{17,22}$/.test(process.env.DISCORD_CHANNEL_ID||'')||!process.env.DISCORD_BOT_TOKEN)throw Error('Scheduled delivery route is not configured');
  const method=String(init.method||'GET').toUpperCase();
  const body=init.body;let target=`https://discord.com/api/v10/channels/${process.env.DISCORD_CHANNEL_ID}/messages`,verb='POST';
  if(method==='GET'){if(!first)return Response.json({code:10008},{status:404});target+='/'+first;verb='GET';}
  else if(method==='PATCH'&&first){target+='/'+first;verb='PATCH';}
  else if(!['POST','PATCH'].includes(method))throw Error('Unsupported scheduled delivery method');
  const response=await net(target,{...init,method:verb,headers:{'Content-Type':'application/json',Authorization:'Bot '+process.env.DISCORD_BOT_TOKEN},body:verb==='GET'?undefined:body});
  if(response.ok&&!first){const data=await response.clone().json();first=data.id;}return response;
 };
}

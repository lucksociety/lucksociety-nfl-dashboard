import {Client,Events,GatewayIntentBits,MessageFlags} from 'discord.js';
import {APPS,GUILD,byKey,resolveDate,dateChoices} from './catalog.mjs';
import {redact} from './secrets.mjs';
const api='https://discord.com/api/v10';
export async function discordApi(token,path,{method='GET',body}={}) {
 const response=await fetch(api+path,{method,headers:{Authorization:'Bot '+token,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(15000)});
 if(!response.ok)throw Error('Discord request failed (HTTP '+response.status+').');
 return response.status===204?null:response.json();
}
export class Gateways {
 constructor({config,saveConfig,vault,runner,ensurePoly,log=()=>{}}){Object.assign(this,{config,saveConfig,vault,runner,ensurePoly,log});this.clients=new Map();this.states=new Map();}
 status(){return APPS.map(app=>({key:app.key,appId:app.appId,commands:app.commands,channel:this.config.channels?.[app.key]||app.channel||'',credentialSaved:!!this.config.credentials?.[app.key],active:!!this.config.active?.[app.key],...this.states.get(app.key),connected:this.clients.get(app.key)?.isReady()||false,inGuild:this.clients.get(app.key)?.isReady()?this.clients.get(app.key).guilds.cache.has(GUILD):undefined}));}
 async saveToken(key,token,channel=''){
  const app=byKey(key);if(!app||typeof token!=='string'||token.length<30||token.length>300)throw Error('Select a valid app and bot token.');
  const metadata=await discordApi(token,'/applications/@me');if(metadata.id!==app.appId)throw Error('That token belongs to a different Discord app.');
  if(channel){if(!/^\d{17,22}$/.test(channel))throw Error('Invalid channel ID');const c=await discordApi(token,'/channels/'+channel);if(c.guild_id!==GUILD)throw Error('The channel must belong to Luck Society.');}
  await this.vault('set','bot:'+key,token);this.config.credentials[key]=true;if(channel)this.config.channels[key]=channel;await this.saveConfig();await this.connect(key,token);return this.status().find(x=>x.key===key);
 }
 async connect(key,provided){
  const app=byKey(key),token=provided||await this.vault('get','bot:'+key);if(!token)return;
  this.clients.get(key)?.destroy();const client=new Client({intents:[GatewayIntentBits.Guilds]});this.clients.set(key,client);this.states.set(key,{connected:false});
  client.on(Events.Error,error=>this.log(redact(error.message,[token])));
  client.on(Events.ShardDisconnect,()=>this.states.set(key,{connected:false,error:'Gateway disconnected; reconnecting.'}));
  client.on(Events.ClientReady,()=>{this.states.set(key,{connected:true,inGuild:client.guilds.cache.has(GUILD)});});
  client.on(Events.InteractionCreate,it=>this.interaction(key,it,token).catch(error=>this.log(redact(error.message,[token,it.token]))));
  await client.login(token);return client;
 }
 async activate(key){
  const app=byKey(key),client=this.clients.get(key);if(!app||!client?.isReady()||!client.guilds.cache.has(GUILD))throw Error('The app must be connected and installed in Luck Society first.');
  if(key==='lol'&&!this.config.extras?.lol?.LOLESPORTS_API_KEY)throw Error('Configure the LoL schedule-feed key before activating this app.');
  if(key==='polysharp'&&!this.config.polyStateImported)throw Error('Import and verify PolySharp state before switching this app.');
  const source=this.config.sources[app.repo];if(!source)throw Error('Local model source is missing.');
  const token=await this.vault('get','bot:'+key),before=await discordApi(token,'/applications/@me');
  if(before.id!==app.appId)throw Error('Stored credential belongs to another app; no endpoint was changed.');
  this.config.previousEndpoints[key]=before.interactions_endpoint_url||null;await this.saveConfig();
  // The gateway is already connected before Discord switches transport.
  await discordApi(token,'/applications/@me',{method:'PATCH',body:{interactions_endpoint_url:''}});
  const after=await discordApi(token,'/applications/@me');if(after.interactions_endpoint_url)throw Error('Discord still reports an HTTP interaction endpoint.');
  this.config.active[key]=true;await this.saveConfig();return {active:true};
 }
 async interaction(key,it,token){
  const app=byKey(key);
  if(it.guildId!==GUILD){if(it.isAutocomplete())return it.respond([]);return it.reply({content:'Use this command in Luck Society.',flags:MessageFlags.Ephemeral});}
  const channel=this.config.channels[key]||app.channel;
  if(channel&&it.channelId!==channel){if(it.isAutocomplete())return it.respond([]);return it.reply({content:`Use this command in <#${channel}>.`,flags:MessageFlags.Ephemeral});}
  if(!this.config.active[key]){if(it.isAutocomplete())return it.respond([]);return it.reply({content:'The Mac runner is being configured.',flags:MessageFlags.Ephemeral});}
  if(!app.commands.includes(it.commandName))return;
  if(it.isAutocomplete()){const f=it.options.getFocused(true);return it.respond(f.name==='day'?[{name:'Today',value:'today'},{name:'Tomorrow',value:'tomorrow'}]:dateChoices(f.value));}
  if(!it.isChatInputCommand())return;
  let date;try{const raw=it.options.data.find(o=>['date','day'].includes(o.name))?.value;date=resolveDate(raw);}catch(e){return it.reply({content:e.message,flags:MessageFlags.Ephemeral});}
  await it.deferReply();const requestedAt=Date.now();
  try{
   if(key==='polysharp'){
    const poly=await this.ensurePoly();if(!this.config.polyStateImported)throw Error('PolySharp historical quota migration must be completed before live cards.');
    const options=it.commandName==='predictions'?{ranking:'predictions'}:await poly.options(it.options.data);
    await poly.env.SCANS.create({id:`mac-${it.commandName}-${GUILD}-${Math.floor(Date.now()/60000)}`,params:{applicationId:app.appId,token:it.token,interactionId:it.id,guildId:GUILD,channelId:it.channelId,receivedAt:requestedAt,options}});return;
   }
   const {job,promise}=await this.runner.submit(key,date,{token:it.token,botToken:token,channelId:it.channelId,requestedAt,onlyBets:it.options.data.some(o=>o.name==='only_bets'&&o.value===true)});
   await it.editReply({content:`Running a fresh ${key.toUpperCase()} model locally for ${date}…`});
   promise.catch(async error=>{try{await it.editReply({content:`The fresh model run failed (${redact(error.message,[token,it.token])}). Check any messages already delivered before retrying. Local job: ${job.id}`});}catch{this.log('Could not update failed interaction '+job.id);}});
  }catch(e){await it.editReply({content:redact(e.message,[token,it.token])});}
 }
 async start(){await Promise.allSettled(APPS.filter(a=>this.config.credentials[a.key]).map(a=>this.connect(a.key)));}
 stop(){for(const client of this.clients.values())client.destroy();}
}

import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const helper=fileURLToPath(new URL('../scripts/keychain-helper',import.meta.url));
export function keychain(action,key,value) {
 return new Promise((resolve,reject)=>{
  const child=spawn(helper,[action,key],{stdio:['pipe','pipe','pipe']});let out='',err='';
  child.stdout.on('data',x=>out+=x);child.stderr.on('data',x=>err+=x);
  child.on('error',()=>reject(Error('Keychain helper unavailable; run setup.')));
  child.on('close',code=>code===0?resolve(out):code===44&&action==='get'?resolve(null):reject(Error('macOS blocked Keychain '+action+' ('+(err.match(/Keychain status (-?\d+)/)?.[1]||code)+'). Run the installed service from your normal Terminal.')));
  child.stdin.end(value??'');
 });
}
export function redact(text,values=[]) {
 let s=String(text);for(const value of values.filter(x=>typeof x==='string'&&x.length>4))s=s.split(value).join('[redacted]');
 return s.replace(/https:\/\/(?:discord\.com|discordapp\.com)\/api\/(?:v\d+\/)?webhooks\/\d+\/[^\s"'<>]+/g,'[Discord webhook redacted]')
 .replace(/(?:Bot |Bearer )[A-Za-z0-9._-]{15,}/g,'[authorization redacted]');
}

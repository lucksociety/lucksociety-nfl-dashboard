import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const home=path.resolve(process.env.LS_RUNTIME_HOME||path.join(root,'.state'));
const directory=path.join(os.homedir(),'Library/LaunchAgents'),target=path.join(directory,'com.lucksociety.models.plist');
const escape=s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const plist=`<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>com.lucksociety.models</string>
<key>ProgramArguments</key><array><string>${escape(process.execPath)}</string><string>${escape(path.join(root,'server.mjs'))}</string></array>
<key>WorkingDirectory</key><string>${escape(root)}</string>
<key>EnvironmentVariables</key><dict><key>LS_RUNTIME_PORT</key><string>8788</string><key>LS_RUNTIME_HOME</key><string>${escape(home)}</string><key>PATH</key><string>${escape(path.dirname(process.execPath))}:/usr/bin:/bin:/usr/sbin:/sbin</string></dict>
<key>RunAtLoad</key><true/><key>KeepAlive</key><true/><key>ThrottleInterval</key><integer>15</integer>
<key>StandardOutPath</key><string>${escape(path.join(home,'service.log'))}</string>
<key>StandardErrorPath</key><string>${escape(path.join(home,'service-error.log'))}</string>
</dict></plist>`;
if(process.argv.includes('--stop-preview')){
 const managed=spawnSync('/bin/launchctl',['print','gui/'+process.getuid()+'/com.lucksociety.models'],{encoding:'utf8'});
 if(managed.status===0){console.log('An installed service will be restarted after validation.');process.exit(0);}
 const listed=spawnSync('/usr/sbin/lsof',['-t','-iTCP:8788','-sTCP:LISTEN'],{encoding:'utf8'});
 for(const value of [...new Set((listed.stdout||'').trim().split(/\s+/).filter(Boolean))]){
  const pid=Number(value);if(!Number.isInteger(pid)||pid<=1)throw Error('Invalid listener PID');
  const cmd=spawnSync('/bin/ps',['-p',value,'-o','command='],{encoding:'utf8'}).stdout||'';
  const cwd=spawnSync('/usr/sbin/lsof',['-a','-p',value,'-d','cwd','-Fn'],{encoding:'utf8'}).stdout||'';
  const folder=cwd.split('\n').find(x=>x.startsWith('n'))?.slice(1);
  const canonical=folder?await fs.realpath(folder):'';
  const parts=cmd.trim().split(/\s+/),allowedArg=canonical===root?['server.mjs',path.join(root,'server.mjs')]:canonical===path.dirname(root)?['mac-runtime/server.mjs',path.join(root,'server.mjs')]:[];
  if(parts.length!==2||!['node',process.execPath].includes(parts[0])||!allowedArg.includes(parts[1]))throw Error('Port 8788 belongs to another process. Nothing was stopped.');
  console.log('Stopping the identified local setup preview.');process.kill(pid,'SIGTERM');
 }
 process.exit(0);
}
await fs.mkdir(home,{recursive:true,mode:0o700});await fs.writeFile(path.join(home,'com.lucksociety.models.plist'),plist,{mode:0o600});
if(process.argv.includes('--prepare-only')){console.log(path.join(home,'com.lucksociety.models.plist'));process.exit(0);}
await fs.mkdir(directory,{recursive:true});
try{
 const previous=await fs.readFile(target,'utf8');
 if(!previous.includes(escape(path.join(root,'server.mjs'))))throw Error('A different startup configuration exists; review it before replacing it.');
}catch(e){if(e.code!=='ENOENT')throw e;}
await fs.writeFile(target,plist,{mode:0o600});
const domain='gui/'+process.getuid();
const already=spawnSync('/bin/launchctl',['print',domain+'/com.lucksociety.models'],{encoding:'utf8'});
if(already.status===0){const restart=spawnSync('/bin/launchctl',['kickstart','-k',domain+'/com.lucksociety.models'],{encoding:'utf8'});if(restart.status!==0)throw Error('The startup service could not be restarted.');console.log('Mac startup service restarted.');process.exit(0);}
const result=spawnSync('/bin/launchctl',['bootstrap',domain,target],{encoding:'utf8'});
if(result.status!==0)throw Error('LaunchAgent was written but launchctl could not load it ('+result.status+').');
console.log('Installed '+target);

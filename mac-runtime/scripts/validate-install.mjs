import fs from 'node:fs/promises';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..'),home=path.resolve(process.env.LS_RUNTIME_HOME||path.join(root,'.state'));
for(const args of [['--test',...(await fs.readdir(path.join(root,'test'))).filter(n=>n.endsWith('.test.mjs')).map(n=>path.join(root,'test',n))],[path.join(root,'scripts/doctor.mjs')]]){
 const result=spawnSync(process.execPath,args,{cwd:root,stdio:'inherit'});if(result.status!==0)throw Error('Local validation failed. App activation remains locked.');
}
const configPath=path.join(home,'config.json'),config=JSON.parse(await fs.readFile(configPath,'utf8'));
config.validatedBuild=1;const tmp=configPath+'.validation';await fs.writeFile(tmp,JSON.stringify(config,null,2)+'\n',{mode:0o600});await fs.rename(tmp,configPath);
await fs.writeFile(path.join(home,'validation.json'),JSON.stringify({at:new Date().toISOString(),version:1,packageSha256:createHash('sha256').update(await fs.readFile(path.join(root,'package-lock.json'))).digest('hex'),passed:true}),{mode:0o600});
console.log('Local validation passed. Credential-dependent activation checks remain required.');

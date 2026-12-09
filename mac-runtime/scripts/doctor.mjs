import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {APPS} from '../lib/catalog.mjs';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..'),home=path.resolve(process.env.LS_RUNTIME_HOME||path.join(root,'.state'));
const config=JSON.parse(await fs.readFile(path.join(home,'config.json'),'utf8')),checks=[];
const py=spawnSync(config.python,['-c','import numpy,pandas,scipy,sklearn,duckdb,requests; print("ready")'],{encoding:'utf8'});checks.push({check:'Python dependencies',ok:py.status===0});
for(const repo of new Set(APPS.map(a=>a.repo))){try{await fs.access(config.sources[repo]);checks.push({check:repo+' source',ok:true});}catch{checks.push({check:repo+' source',ok:false});}}
const space=await fs.statfs(home);checks.push({check:'at least 512 MB free',ok:space.bavail*space.bsize>=512*1024*1024,freeMB:Math.round(space.bavail*space.bsize/1048576)});console.log(JSON.stringify({ok:checks.every(c=>c.ok),checks},null,2));if(checks.some(c=>!c.ok))process.exitCode=1;

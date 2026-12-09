import fs from 'node:fs/promises';
import path from 'node:path';
const roots={nba:['nba-oracle',''],nhl:['nhl-score-predictor',''],soccer:['oracle-fc','site'],tennis:['tennis-oracle','docs'],lol:['lol-scanner','docs'],nfl:['lucksociety-nfl-dashboard',''],cbb:['lucksociety-nfl-dashboard','cbb'],polysharp:['polymarket-sharp-scanner','']};
const types={'.html':'text/html; charset=utf-8','.js':'text/javascript','.mjs':'text/javascript','.json':'application/json','.css':'text/css','.svg':'image/svg+xml','.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.webp':'image/webp','.ico':'image/x-icon','.woff2':'font/woff2'};
export function rewriteNativeLinks(text,port){return text.replaceAll('https://nba-oracle-discord.dreiss324.workers.dev/espn',`http://127.0.0.1:${port}/providers/nba/espn`).replaceAll('https://nba-oracle-discord.dreiss324.workers.dev/nba/lineups',`http://127.0.0.1:${port}/providers/nba/lineups`).replaceAll('https://polysharp.dreiss324.workers.dev',`http://127.0.0.1:${port}/polysharp`).replaceAll('https://tennis-oracle.dreiss324.workers.dev',`http://127.0.0.1:${port}/providers/tennis`).replaceAll('Cloudflare proxy','local Mac provider');}
export async function dashboard(url,config,port){
 const m=url.pathname.match(/^\/dashboard\/([a-z]+)(?:\/(.*))?$/);if(!m||!roots[m[1]])return null;
 const [repo,suffix]=roots[m[1]],base=path.resolve(config.sources[repo],suffix);let relative=decodeURIComponent(m[2]||'index.html');
 if(!relative||relative.endsWith('/'))relative+='index.html';
 if(relative.split('/').some(p=>p.startsWith('.')||['node_modules','mac-runtime','scripts','tests','test','learning','model'].includes(p)))return new Response('Not found',{status:404});
 const type=types[path.extname(relative)];if(!type)return new Response('Not found',{status:404});
 try{
  const file=await fs.realpath(path.resolve(base,relative)),realbase=await fs.realpath(base);
  if(!file.startsWith(realbase+path.sep))return new Response('Not found',{status:404});
  let body=await fs.readFile(file);if(/\.(?:js|mjs|html)$/.test(relative))body=Buffer.from(rewriteNativeLinks(body.toString('utf8'),port));
  return new Response(body,{headers:{'Content-Type':type,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
 }catch(error){if(['ENOENT','ENOTDIR'].includes(error.code))return new Response('Not found',{status:404});throw error;}
}

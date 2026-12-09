// Public routing only. Credentials are stored separately in macOS Keychain.
export const GUILD = '780172495268610059';
const football='lucksociety-nfl-dashboard';
export const APPS = [
 {key:'soccer',appId:'1565128574128754708',repo:'oracle-fc',channel:'1337811266541977631',commands:['soccer']},
 {key:'nba',appId:'1564803252552335420',repo:'nba-oracle',channel:'1337821807478177927',commands:['nba']},
 {key:'nhl',appId:'1564789482514030672',repo:'nhl-score-predictor',channel:'',commands:['nhl']},
 {key:'nfl',appId:'1564884302297043014',repo:football,channel:'',commands:['nfl']},
 {key:'cfb',appId:'1570135389107134474',repo:football,channel:'1299433503238393916',commands:['cfb']},
 {key:'cbb',appId:'1570148814914977932',repo:football,channel:'1299433532401254410',commands:['cbb']},
 {key:'ufc',appId:'1570817128544731237',repo:football,channel:'1365746308522184876',commands:['ufc']},
 {key:'tennis',appId:'1564848519913930784',repo:'tennis-oracle',channel:'',commands:['tennis']},
 {key:'lol',appId:'1564914230837248060',repo:'lol-scanner',channel:'',commands:['lol']},
 {key:'polysharp',appId:'1566896795152416808',repo:'polymarket-sharp-scanner',channel:'',commands:['polysharp','predictions']},
];
export function todayET(now=new Date()) {return new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York'}).format(now);}
export function validDate(value) {if(!/^\d{4}-\d{2}-\d{2}$/.test(value||''))return false;const d=new Date(value+'T12:00:00Z');return Number.isFinite(+d)&&d.toISOString().slice(0,10)===value;}
export function resolveDate(value,now=new Date()) {
 if(!value||value==='today')return todayET(now);
 if(value==='tomorrow') {const d=new Date(todayET(now)+'T12:00:00Z');d.setUTCDate(d.getUTCDate()+1);return d.toISOString().slice(0,10);}
 if(!validDate(value))throw Error('Use a valid date in YYYY-MM-DD format.');return value;
}
export function dateChoices(query='',now=new Date()) {
 const base=new Date(todayET(now)+'T12:00:00Z'),rows=[];
 for(let i=-1;i<=14;i++){const d=new Date(+base+i*86400000),value=d.toISOString().slice(0,10);if(value.includes(String(query)))rows.push({name:value+(i===0?' (today)':i===1?' (tomorrow)':''),value});}return rows;
}
export const byKey=key=>APPS.find(x=>x.key===key);
export function phases(key,date,{dry=false}={}) {
 if(!validDate(date))throw Error('Invalid date');
 const py=(...args)=>({bin:'python',args}),node=(...args)=>({bin:'node',args});
 const learn=py('scripts/model_learning.py','--capture-only');
 const send={deliver:true};
 switch(key){
 case'nba':return [node('scripts/build-data.mjs'),node('scripts/predict.mjs',date,'300000'),{...node('scripts/compare.mjs'),optional:true},{...node('scripts/discord-post.mjs'),...send},learn];
 case'nhl':return [py('scripts/update_data.py','--date',date),node('scripts/predict.js',date),{...node('scripts/discord_post.js',`data/predictions/${date}.json`,...(dry?['--dry-run']:[])),...send},learn,py('scripts/exact_score_learning.py')];
 case'nfl':return [py('scripts/update_data.py','--manifest','out/refresh.json'),node('scripts/discord-nfl-report.cjs'),...(!dry?[{...node('scripts/discord-relay.mjs','post'),...send}]:[]),learn];
 case'cfb':case'cbb':case'ufc':return [py('-m',`${key}.run`,'forecast','--date',date),py('-m',`${key}.run`,'scan'),...(dry?[{...py('-m',`${key}.run`,'render'),...send}]:[{...node(`${key}/deliver.mjs`),...send}]),...(key==='ufc'&&!dry?[py('-m','ufc.run','learn')]:[])];
 case'soccer':return [py('-m','oraclefc.cli','ingest'),py('-m','oraclefc.cli','ingest-context'),py('-m','oraclefc.cli','run','--date',date,'--days','1','--refresh','--allow-frozen-fallback'),{...py('-m','oraclefc.cli','edge','--date',date,'--days','1'),optional:true},node('scripts/discord-report.mjs'),...(!dry?[{...node('scripts/discord-relay.mjs','post'),...send}]:[]),learn];
 case'tennis':return [py('-m','tennis_oracle.cli','update-data','--days','5'),py('-m','tennis_oracle.cli','schedule','--date',date,'--days','1','--no-export','--refresh'),py('-m','tennis_oracle.cli','verify','--date',date,'--days','1'),{...py('-m','tennis_oracle.cli','markets','--date',date,'--days','1'),optional:true},node('scripts/discord-report.mjs'),...(!dry?[{...node('scripts/discord-relay.mjs','post'),...send}]:[]),learn];
 case'lol':return [py('-m','scanner','--date',date,'--stage','forecast','--model','v2','--refresh'),{...py('-m','scanner','--date',date,'--stage','edge','--model','v2'),optional:true},py('-m','scanner','--date',date,'--stage','dashboard','--model','v2'),{...py('-m','scanner.discord_report','--date',date,...(dry?['--dry-run']:[])),...send},learn];
 default:throw Error('Unknown model');
 }
}

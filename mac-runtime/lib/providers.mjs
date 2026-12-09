// Read-only native NBA providers. No market fields enter prediction inputs.
const ESPN='https://site.api.espn.com/apis/site/v2/sports/basketball/nba';
const market=/odds|predictor|probabilit|winprob|spread|moneyline|overunder|consensus|pickcenter|powerindex|^fpi$|matchupquality|gameprojection|sportsbook|^lines?$/i;
export function stripMarketFields(value,depth=0){if(!value||typeof value!=='object'||depth>14)return value;if(Array.isArray(value)){value.forEach(v=>stripMarketFields(v,depth+1));return value;}for(const key of Object.keys(value)){if(market.test(key))delete value[key];else stripMarketFields(value[key],depth+1);}return value;}
export async function nbaProvider(url,{net=fetch}={}){
 const relative=url.pathname.replace(/^\/providers\/nba\//,'');let upstream,headers={'Cache-Control':'no-cache','User-Agent':'LuckSociety-Mac/1.0'};
 if(relative==='espn/scoreboard'){
  const dates=url.searchParams.get('dates');if(dates&&!/^\d{8}$/.test(dates))return Response.json({error:'Invalid date'},{status:400});
  upstream=ESPN+'/scoreboard'+(dates?'?dates='+dates:'');
 }else if(relative==='espn/injuries')upstream=ESPN+'/injuries';
 else if(/^lineups\/\d{8}$/.test(relative)){
  upstream='https://stats.nba.com/js/data/leaders/00_daily_lineups_'+relative.split('/')[1]+'.json';
  headers={...headers,'User-Agent':'Mozilla/5.0',Referer:'https://www.nba.com/',Accept:'application/json'};
 }else return Response.json({error:'Unknown basketball provider'},{status:404});
 const target=new URL(upstream);target.searchParams.set('_refresh',String(Date.now()));
 try{const response=await net(target,{headers,cache:'no-store',redirect:'error',signal:AbortSignal.timeout(12000)});if(!response.ok)return Response.json({error:'Official source unavailable'},{status:response.status===404?404:502});return Response.json(stripMarketFields(await response.json()),{headers:{'Cache-Control':'no-store','X-Market-Fields':'stripped'}});}
 catch{return Response.json({error:'Official source unavailable'},{status:502});}
}

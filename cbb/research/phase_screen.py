"""Compare calendar-error pools without tuning to November 30's result.
Earlier cached chronological residuals stop Nov19. 2025 selection, 2026
confirmation, 2027 diagnostic. Prior studies inspected these years.
"""
import argparse,json,hashlib,datetime as dt
from pathlib import Path
import numpy as np
from cbb.sources import instant,ET
from cbb.research_errors import crps,weights

def stage(date,mode):
 d=instant(date)
 if mode!='utc':d=d.astimezone(ET)
 opening=d.month==11 or (d.month==12 and d.day<=({'dec15':15,'dec31':31}.get(mode,0)))
 return 'opening'if opening else'established'

def main():
 ap=argparse.ArgumentParser();ap.add_argument('--input',required=True);ap.add_argument('--output',required=True);args=ap.parse_args()
 path=Path(args.input);rows=json.loads(path.read_text());modes=['utc','et','dec15','dec31'];out={'input_sha256':hashlib.sha256(path.read_bytes()).hexdigest(),'last_input':max(r['date']for r in rows),'metrics':['log_loss','brier','margin_crps','total_crps'],'periods':{}}
 allvals={}
 for season in [2025,2026,2027]:
  vals={m:[]for m in modes};dates=[];cache={}
  for row in rows:
   if row['season']!=season:continue
   mu=np.array(row['mu']);actual=np.array(row['actual']);y=actual[0]>actual[1];results={}
   for mode in modes:
    phase=stage(row['date'],mode);key=(mode,row['cutoff'],phase)
    if key not in cache:
     past=[r for r in rows if instant(r['date'])+dt.timedelta(hours=4)<instant(row['cutoff']) and stage(r['date'],mode)==phase]
     if len(past)<200:cache[key]=None
     else:
      context=np.array([r['mu']for r in past]);errors=np.array([np.array(r['actual'])-r['mu']for r in past]);mar=errors[:,0]-errors[:,1];total=errors.sum(axis=1)
      cache[key]=(context,mar,total,np.argsort(mar),np.argsort(total))
    if cache[key]is None:continue
    context,mar,total,om,ot=cache[key];w=weights(mu,context,20,None);margin=mu[0]-mu[1]
    p=np.clip(w[mar+margin>0].sum()+.5*w[mar+margin==0].sum(),.005,.995)
    results[mode]=[-np.log(p if y else 1-p),(p-y)**2,crps(mar,w,actual[0]-actual[1]-margin,om),crps(total,w,actual.sum()-mu.sum(),ot)]
   if len(results)!=len(modes):continue
   dates.append(row['date'][:10])
   for mode in modes:vals[mode].append(results[mode])
  allvals[season]={m:np.array(v)for m,v in vals.items()};base=allvals[season]['utc'];report={}
  for mode in modes:
   a=allvals[season][mode];d=a-base
   groups=np.array([d[np.array(dates)==day].mean(axis=0)for day in sorted(set(dates))])
   report[mode]={'n':len(a),'metrics':a.mean(axis=0).tolist(),'delta_vs_utc':d.mean(axis=0).tolist(),'day_se':(groups.std(axis=0,ddof=1)/len(groups)**.5).tolist()}
  out['periods'][str(season)]=report;print(season,report,flush=True)
 selected=min(modes[1:],key=lambda m:allvals[2025][m][:,0].mean());out['selected_et_protocol']=selected
 out['note']='Timezone correction is input semantics; extending the early phase requires independent confirmation. No Nov30 outcomes, prices or betting ROI used.'
 Path(args.output).write_text(json.dumps(out,indent=2)+'\n')
if __name__=='__main__':main()

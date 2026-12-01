"""Fresh forecast -> immutable freeze -> execution scan -> guarded publication."""
import argparse
import datetime as dt
import json
from pathlib import Path
import numpy as np
from . import availability as av
from .model import VERSION,SIMS,Ratings,walk_forward,residuals_before,residual_context_before,forecast,digest,phase
from .sources import UTC,ET,ESPN,get_json,instant,daily_schedule,polymarket_inventory,history as refresh_history
ROOT=Path(__file__).resolve().parent
OUT=Path('out/cbb')


def write(path,data):
    path.parent.mkdir(parents=True,exist_ok=True)
    path.write_text(json.dumps(data,indent=2,allow_nan=False)+'\n')


def history(now):
    return refresh_history(now,ROOT/'data')


def validation_snapshot():
    """Read historical diagnostics only; daily learning owns costly replays.

    This cache never supplies ratings, residuals, availability, simulations or
    prices to a live prediction. A missing/older report leaves diagnostics empty.
    """
    path=ROOT/'data/daily-report.json'
    source={'path':'cbb/data/daily-report.json','status':'unavailable','matches_forecast_version':False}
    try:
        report=json.loads(path.read_text())
        if not isinstance(report,dict):return {},source
        source.update(version=report.get('version')if isinstance(report.get('version'),str)else None,
                      generated_at=report.get('generated_at')if isinstance(report.get('generated_at'),str)else None)
        valid=report.get('version')==VERSION and isinstance(report.get('chronological_holdouts'),dict)
        if valid:
            # json.loads accepts NaN by default; optional diagnostics must never
            # make the strict live forecast serializer fail later.
            json.dumps(report['chronological_holdouts'],allow_nan=False)
        source.update(status='daily_historical_snapshot'if valid else'awaiting_matching_daily_diagnostics',matches_forecast_version=valid)
        return report['chronological_holdouts']if valid else{},source
    except (OSError,ValueError,TypeError):return {},source


def make_forecasts(date,now=None):
    from .markets import join_fixture
    now=now or dt.datetime.now(UTC);dt.date.fromisoformat(date)
    schedule=daily_schedule(date);inventory=polymarket_inventory(date)
    if not inventory:
        snapshot={'version':VERSION,'requested_date':date,'frozen_at':now.isoformat(),'inputs':[],'forecasts':[]}
        result={'version':VERSION,'date':date,'frozen_at':now.isoformat(),'sha256':digest(snapshot),'snapshot':snapshot,'rows':[],'validation':{}}
        write(OUT/'frozen.json',result);np.savez_compressed(OUT/'simulations.npz');return result
    games=history(now)
    try:
        from .rotation import build_context
        rotations=build_context(games,ROOT/'data',now);rotation_error=None
    except Exception as e:
        rotations=None;rotation_error=type(e).__name__
    try:reports=av.load_reports();report_error=None
    except Exception as e:reports={};report_error=type(e).__name__
    params=json.loads((ROOT/'data/validation.json').read_text())['parameters']
    fit=Ratings(games,now,**params)
    residual_rows=walk_forward(games,**params,first_season=2024)
    error_pools={p:residuals_before(residual_rows,now,p)for p in ['opening','established']};rows=[];inputs=[]
    context_pools={p:residual_context_before(residual_rows,now,p)for p in ['opening','established']}
    quality=json.loads((ROOT/'data/quality.json').read_text())
    for event in inventory:
        g=join_fixture(event,schedule)
        if not g:
            rows.append({'market':event,'state':'unmodeled','reason':'No unique official team/kickoff match'});continue
        g=dict(g,market_id=event['id'],market_slug=event['slug'],market_title=event['title'])
        if instant(g['date'])<=now:
            rows.append({'game':g,'state':'started','reason':'Already started; no new pregame prediction or bet'});continue
        report=av.match_report(reports,g,now)
        if report_error:report={'state':'unknown','reason':'Official availability fetch failed: '+report_error}
        if report['state']=='verified':
            try:report=av.assess_report(report,av.recent_participants(g,games))
            except Exception as e:report={'state':'unknown','reason':'Recent participation verification failed: '+type(e).__name__}
        if (report['state']=='unknown' and report['reason'].startswith('No supported official')
                and g.get('conference_game')is False and min(fit.counts[g[s]]for s in ['home','away'])>=3):
            from cfb.roster_continuity import check
            try:report=check(g,games,ESPN,get_json,now,basketball=True)
            except (ValueError,KeyError,TypeError)as e:report={'state':'unknown','reason':'Roster continuity not verified: '+str(e)}
            # A roster or box-score page that cannot be fetched (e.g. HTTP 404) leaves this one game unverified.
            # It must not abort the forecasts for every other game on the date.
            except OSError as e:report={'state':'unknown','reason':'Roster continuity not verified: source unavailable ('+type(e).__name__+')'}
        inputs.append({'game':g,'availability':report})
        rows.append({'game':g,'availability':report,'state':'pending_forecast'})
    frozen_at=dt.datetime.now(UTC).isoformat();used=set(fit.used_ids)
    snapshot={'version':VERSION,'requested_date':date,'frozen_at':frozen_at,'parameters':params,
              'training_hash':digest([g for g in games if g['id'] in used]),'training_games':len(used),
              'rotation_context':rotations.digest.hexdigest()if rotations else None,'rotation_error':rotation_error,
              'error_model':'matchup-margin-v1','residual_count':{p:len(e)for p,e in error_pools.items()},
              'residual_hash':digest({p:{'errors':e.tolist(),'contexts':context_pools[p].tolist()}for p,e in error_pools.items()}),'inputs':inputs,'source_quality':quality}
    h=digest(snapshot);arrays={}
    for row in rows:
        if row['state']!='pending_forecast':continue
        try:
            stage=phase(row['game']['date'])
            role_error=rotation_error
            try:role=rotations.matchup(row['game'],row['availability'])if rotations else None
            except(ValueError,KeyError,TypeError)as exc:role=None;role_error=str(exc)
            pred,draws=forecast(row['game'],fit,error_pools[stage],h,contexts=context_pools[stage],rotation=role)
            pred['rotation_status']='adjusted'if role else'baseline_fallback'
            if role_error:pred['rotation_reason']=role_error
            row.update(prediction=pred,state='forecast');arrays[pred['id']]=draws
            blockers=[]
            if quality.get('current_archive_missing'):blockers.append('Current-season archive has not been published; preseason-only baseline')
            if min(pred['current_games'].values())<3:blockers.append('Provisional preseason prior: fewer than three current-season games for a team')
            if any(row['game'][s] in [q['home'],q['away']]for q in quality['recent_boxscore_gaps']for s in ['home','away']):blockers.append('A recent final lacks possession statistics')
            if row['availability']['state']not in ['verified','roster_checked']:blockers.append(row['availability']['reason'])
            row['bet_blockers']=blockers
        except ValueError as e:row.update(state='unmodeled',reason=str(e))
    snapshot['forecasts']=[r['prediction'] for r in rows if r['state']=='forecast']
    snapshot['frozen_at']=frozen_at=dt.datetime.now(UTC).isoformat();h=digest(snapshot)
    diagnostics,diagnostic_source=validation_snapshot()
    result={'version':VERSION,'date':date,'frozen_at':frozen_at,'sha256':h,'snapshot':snapshot,'rows':rows,
            'validation_scope':'Daily historical baseline diagnostics at the stated source timestamp; not recomputed by this live request. Role correction evaluated separately.',
            'validation':diagnostics,'validation_source':diagnostic_source}
    write(OUT/'frozen.json',result)
    np.savez_compressed(OUT/'simulations.npz',**arrays)
    return result


def scan_forecasts(now=None):
    from .markets import scan
    now=now or dt.datetime.now(UTC);report=json.loads((OUT/'frozen.json').read_text())
    from cfb.freeze_integrity import verify
    verify(report)
    if now-instant(report['frozen_at'])>dt.timedelta(minutes=8):raise ValueError('Forecast expired; rerun fresh model')
    samples=np.load(OUT/'simulations.npz')
    for row in report['rows']:
        row['bets']=[]
        if row['state']!='forecast':continue
        if instant(row['game']['date'])<=now:row['bet_blockers'].append('Game has started')
        if instant(row['game']['date'])<=now:
            row['assessment']={'status':'STARTED','priced':False};continue
        try:
            bets,checked=scan(dict(row['game'],selection_reserve=row.get('availability',{}).get('selection_reserve',.04)),row['prediction'],samples[row['game']['id']],dt.datetime.now(UTC))
            blocked=bool(row['bet_blockers'])
            row.update(bets=[] if blocked else bets,contracts_checked=checked,assessment={'status':'INPUT_BLOCKED'if blocked else'BET'if bets else'NO_QUALIFYING_EDGE','priced':True,'contracts_checked':checked,'price_passes':len(bets)})
            if not bets:row['bet_blockers'].append('No contract passes probability, score, fees and uncertainty checks')
        except Exception as e:
            row['assessment']={'status':'PRICE_UNAVAILABLE','priced':False,'error_type':type(e).__name__}
            row['bet_blockers'].append('Price scan unavailable: '+type(e).__name__)
    report['scanned_at']=dt.datetime.now(UTC).isoformat();write(OUT/'report.json',report)
    return report


def messages(report,now=None):
    from .markets import wins
    now=now or dt.datetime.now(UTC);shown=[];delivered=[]
    for row in report['rows']:
        g=row.get('game')
        if not g:
            shown.append(f"**{row['market']['title']}**\nPrediction unavailable: {row['reason']}");continue
        title=f"**{g['away_name']} @ {g['home_name']} · {instant(g['date']).astimezone(ET).strftime('%I:%M %p ET')}**"
        if row['state']!='forecast':shown.append(title+'\n'+row['reason']);continue
        pred=row['prediction'];hs,aws=pred['score'];p=pred['home_win']
        content=title+f"\nProjected score: {aws}–{hs} (away–home)\nWin: away {(1-p)*100:.1f}% · home {p*100:.1f}%"
        content+=f"\nEstimated tempo: {pred['pace']:.1f} possessions/40 min"
        if pred.get('rotation'):content+='\nRotation roles modeled from prior minutes; 200 projected regulation minutes per team. Health remains subject to the availability report.'
        elif pred.get('rotation_status')=='baseline_fallback':content+='\nRotation estimate unavailable; using the baseline team forecast.'
        bets=[b for b in row.get('bets',[]) if not row.get('bet_blockers') and b['probability']>.5
              and b['ev_per_share']>0 and b['conservative_ev']>.02 and wins(b,np.array([pred['score']]))[0]
              and dt.timedelta(0)<=now-instant(b['quoted_at'])<=dt.timedelta(minutes=3)
              and now<instant(g['date']) and dt.timedelta(0)<=now-instant(report['frozen_at'])<=dt.timedelta(minutes=8)]
        if bets:
            for b in bets:
                content+=f"\n💰 {b['label']} @ ${b['price']:.2f} · model {b['probability']*100:.1f}% · after-fee EV +${b['ev_per_share']:.3f}/share\n[Polymarket](https://polymarket.com/event/{g['market_slug']}) · ${b['depth_dollars']:.0f} at quoted ask"
                delivered.append(dict(b,game_id=g['id'],kickoff=g['date'],forecast_hash=report['sha256']))
        else:content+=('\n⏸ BETTING BLOCKED — 'if row.get('assessment',{}).get('status')=='INPUT_BLOCKED'else'\n🚫 NO BET — ')+('; '.join(row.get('bet_blockers',[])) or 'Quote/forecast expired or game started; rerun /cbb')
        if row.get('availability',{}).get('state')=='verified':content+='\nAvailability: verified game-day report'
        if row.get('availability',{}).get('state')=='roster_checked':content+='\nAvailability: roster checked; health/lineup unconfirmed (extra EV reserve)'
        shown.append(content)
    n=sum(r['state']=='forecast'for r in report['rows'])
    assessed=sum(r.get('assessment',{}).get('priced',False)for r in report['rows'])
    blocked=sum(r.get('assessment',{}).get('status')=='INPUT_BLOCKED'for r in report['rows'])
    header=f"🏀 **COLLEGE BASKETBALL {report['version']} — {report['date']}**\nMen’s Polymarket slate: {len(report['rows'])} games · {n} forecasts · {len(delivered)} qualifying bets · {assessed} price-assessed · {blocked} input-blocked\n{SIMS:,} fresh sims/game · frozen {report['frozen_at']} · `{report['sha256'][:12]}` before prices."
    parts=[];current=header
    for block in shown or ['No men’s college-basketball games found on Polymarket for this ET date.']:
        if len(current)+len(block)+2>1900:parts.append({'content':current,'allowed_mentions':{'parse':[]}});current=block
        else:current+='\n\n'+block
    if current:parts.append({'content':current,'allowed_mentions':{'parse':[]}})
    return parts,delivered


if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('phase',choices=['forecast','scan','render']);p.add_argument('--date',default=dt.datetime.now(ET).date().isoformat());args=p.parse_args()
    if args.phase=='forecast':r=make_forecasts(args.date)
    elif args.phase=='scan':r=scan_forecasts()
    else:
        r=json.loads((OUT/'report.json').read_text());msgs,bets=messages(r);write(OUT/'messages.json',msgs);write(OUT/'eligible-bets.json',bets)
    print(json.dumps({'phase':args.phase,'date':r['date'],'games':len(r['rows']),'forecasts':sum(x['state']=='forecast'for x in r['rows'])}))

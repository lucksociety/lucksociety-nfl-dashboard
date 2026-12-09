"""Export the current CBB freeze without refitting or changing its predictions."""
import json,sys
from pathlib import Path
import numpy as np
sys.path.insert(0,str(Path.cwd()))
from cbb.site import game_record,merge_started,index,DATA
p=Path('out/cbb/frozen.json')
result=json.loads(p.read_text());date=result['date'];arrays=np.load('out/cbb/simulations.npz')
file=DATA/(date+'.json');previous=json.loads(file.read_text())if file.exists()else None
games=merge_started([game_record(r,arrays)for r in result['rows']],previous)
games.sort(key=lambda r:(r['game'].get('date')or'9',r['game'].get('home_name')or''))
page={'date':date,'version':result['version'],'frozen_at':result['frozen_at'],'sha256':result['sha256'],'training_games':result['snapshot'].get('training_games'),'games':games}
DATA.mkdir(parents=True,exist_ok=True);file.write_text(json.dumps(page,separators=(',',':'),allow_nan=False)+'\n');index(date)
print('Exported current frozen CBB forecasts to the local dashboard')

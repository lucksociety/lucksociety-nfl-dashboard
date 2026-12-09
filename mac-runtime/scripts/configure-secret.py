"""Interactive local entry. Never accept a credential as a command-line argument."""
import getpass,json,subprocess,sys
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]
choices={'lol':('extra:lol:LOLESPORTS_API_KEY','LoL schedule-feed API key'),'migration':('migration:cloudflare-api','Cloudflare migration API token (KV read and Workers Scripts read)')}
if len(sys.argv)!=2 or sys.argv[1]not in choices:raise SystemExit('Choose lol or migration; never put a token in the command.')
key,label=choices[sys.argv[1]]
value=getpass.getpass(label+': ').strip()
if not value or len(value)>1000:raise SystemExit('Invalid credential')
saved=subprocess.run([str(ROOT/'scripts/keychain-helper'),'set',key],input=value.encode(),capture_output=True)
if saved.returncode:raise SystemExit('Could not save credential in Keychain')
if sys.argv[1]=='lol':
 file=ROOT/'.state/config.json';config=json.loads(file.read_text());config.setdefault('extras',{}).setdefault('lol',{})['LOLESPORTS_API_KEY']=key
 file.write_text(json.dumps(config,indent=2)+'\n');file.chmod(0o600)
print('Saved in Keychain. Restart the local service to load updated credentials.')

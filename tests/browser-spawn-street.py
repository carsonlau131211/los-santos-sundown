#!/usr/bin/env python3
"""Look back from Michael's original street, then drive south with a real W press."""
import argparse,importlib.util,json,hashlib,math,time
from pathlib import Path
from playwright.sync_api import sync_playwright
root=Path(__file__).resolve().parents[1];ap=argparse.ArgumentParser();ap.add_argument('--url',required=True);ap.add_argument('--out',type=Path,required=True);ap.add_argument('--check-poi',action='store_true');a=ap.parse_args();a.out.mkdir(exist_ok=True,parents=True)
s=importlib.util.spec_from_file_location('roadqa',root/'tests/browser-road-clipping.py');qa=importlib.util.module_from_spec(s);s.loader.exec_module(qa)
seed=json.loads((root/'tests/evidence/1.3.1/seed.json').read_text());save=qa.stage(seed,{'pos':[2.5,.18,24],'yaw':math.pi,'pitch':.035});out={'url':a.url,'samples':[],'errors':[]}
with sync_playwright() as pw:
 b=pw.chromium.launch(executable_path='/usr/bin/chromium',headless=True,args=['--no-sandbox','--disable-dev-shm-usage','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']);ctx=b.new_context(viewport={'width':800,'height':500});ctx.add_init_script(qa.OBSERVER);p=ctx.new_page();p.set_default_timeout(95000);p.on('pageerror',lambda e:out['errors'].append(str(e)));p.on('console',lambda m:out['errors'].append(m.text) if m.type=='error' else None)
 response=p.goto(a.url,wait_until='load');out['sha256']=hashlib.sha256(response.body()).hexdigest();p.evaluate('(s)=>{localStorage.setItem("ls-sundown:settings",JSON.stringify({rendererVersion:2,quality:"low",muted:true}));sessionStorage.setItem("ls-road-clipping:next-save",JSON.stringify(s));}',save);p.reload(wait_until='load');p.locator('#launch').click();p.wait_for_function('()=>window.lsDiagnostics?.().simTime>2',timeout=120000);p.wait_for_function('()=>{let s=lsDiagnostics().streaming;return s.loaded===s.target&&!s.pending&&!s.detailPending&&!s.building}',timeout=120000);out['start']=qa.diag(p)['position'];p.screenshot(path=str(a.out/'spawn-start.png'));p.keyboard.down('w')
 try:
  deadline=time.monotonic()+90
  while time.monotonic()<deadline:
   d=qa.diag(p);pos=d['position'];out['samples'].append([pos['x'],pos['y'],pos['z'],d['surface']]);
   if pos['z']>=110:break
   p.wait_for_timeout(120)
 finally:p.keyboard.up('w')
 out['end']=qa.diag(p)['position'];out['keys']=p.evaluate('window.__roadQA.trustedKeys');p.screenshot(path=str(a.out/'spawn-drive.png'))
 if a.check_poi:
  p.keyboard.press('m');t=p.locator('button[data-poi="spawn-flyover-ramp"]');t.click();out['selected']=p.locator('[data-map-selected]').inner_text();out['nav']=p.locator('[data-map-distance]').inner_text();assert out['selected']=='出生區高架匝道' and 'GPS' in out['nav'],out
 b.close()
assert not out['errors'] and out['end']['z']>=110 and abs(out['end']['x']-2.5)<2 and all(abs(y-.18)<.1 for x,y,z,s in out['samples']) and len(out['keys'])>=2 and all(e['isTrusted'] for e in out['keys']),out
(a.out/'street.json').write_text(json.dumps(out,ensure_ascii=False,indent=2)+'\n');print('spawn-street-ok',out['start'],out['end'],out.get('selected',''),out['sha256'])

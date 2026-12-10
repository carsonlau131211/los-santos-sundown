#!/usr/bin/env python3
"""Drive north from the original city into the Vinewood connector, using normal save/restore and real W input."""
import argparse, importlib.util, json, math, time, hashlib
from pathlib import Path
from playwright.sync_api import sync_playwright
p=argparse.ArgumentParser(description=__doc__);p.add_argument('--url',required=True);p.add_argument('--seed',type=Path,required=True);p.add_argument('--out',type=Path,required=True);args=p.parse_args();args.out.mkdir(parents=True,exist_ok=True)
spec=importlib.util.spec_from_file_location('roadqa',Path(__file__).with_name('browser-road-clipping.py'));qa=importlib.util.module_from_spec(spec);spec.loader.exec_module(qa)
case={'pos':[2.7,.18,-218],'yaw':0,'pitch':.035};s=qa.stage(json.loads(args.seed.read_text()),case)
results={'start':case,'url':args.url,'samples':[],'errors':[],'events':[]}
with sync_playwright() as pw:
 b=pw.chromium.launch(executable_path='/usr/bin/chromium',headless=True,args=['--no-sandbox','--use-angle=swiftshader','--use-gl=angle','--enable-unsafe-swiftshader']);ctx=b.new_context(viewport={'width':850,'height':520});ctx.add_init_script('''(()=>{let q=sessionStorage.getItem('qa-start');if(q){localStorage.setItem('ls-sundown:v1',q);sessionStorage.removeItem('qa-start')}window.__w=[];for(let e of ['keydown','keyup'])addEventListener(e,x=>{if(x.code==='KeyW')window.__w.push([e,x.isTrusted])},true)})();''');page=ctx.new_page();page.set_default_timeout(120000);page.on('pageerror',lambda e:results['errors'].append(str(e)));page.on('console',lambda m:results['errors'].append(m.text) if m.type=='error' else None)
 response=page.goto(args.url,wait_until='load');results['sha256']=hashlib.sha256(response.body()).hexdigest();page.evaluate("s=>{localStorage.setItem('ls-sundown:settings',JSON.stringify({rendererVersion:2,quality:'low',muted:true}));sessionStorage.setItem('qa-start',JSON.stringify(s))}",s);page.reload(wait_until='load');page.locator('#launch').click();page.wait_for_function('()=>window.lsExpedition?.().frames>=12',timeout=90000);page.wait_for_function('()=>{let d=lsDiagnostics().streaming;return d.loaded===d.target&&!d.pending&&!d.detailPending&&!d.building}',timeout=90000)
 print('出發',qa.diag(page)['position'],flush=True);page.screenshot(path=str(args.out/'exit-start.png'));page.keyboard.down('w');captured=False
 try:
  deadline=time.monotonic()+150
  while time.monotonic()<deadline:
   d=qa.diag(page);pos=d['position'];results['samples'].append([round(pos['x'],2),round(pos['y'],2),round(pos['z'],2),round(d['surface'],2),d['hp'],d['motion']['vehicle']]);
   if not captured and pos['z']<=-280:
    page.screenshot(path=str(args.out/'exit-hills.png'));captured=True
   if pos['z']<-408:break
   page.wait_for_timeout(250)
 finally:page.keyboard.up('w')
 page.screenshot(path=str(args.out/'exit-end.png'));results['events']=page.evaluate('window.__w');b.close()
ss=results['samples'];results['distanceZ']=ss[0][2]-ss[-1][2];results['passed']=bool(results['distanceZ']>185 and not results['errors'] and results['events']==[['keydown',True],['keyup',True]] and all(abs(y-floor)<.4 and abs(x-2.7)<3 and hp>0 and v=='v0' for x,y,z,floor,hp,v in ss));(args.out/'exit.json').write_text(json.dumps(results,indent=2)+'\n');print(results['passed'],results['distanceZ'],ss[-1],results['errors']);raise SystemExit(not results['passed'])

#!/usr/bin/env python3
"""Finite Chromium/ANGLE SwiftShader QA; save/reload staging only, no product setters.
Example: python3 tests/browser-road-clipping.py --phase baseline
Then after CANDIDATE_READY: --phase candidate
--cases JSON accepts a list or {cases:[{name,pos:[x,y,z],yaw,pitch,driveMeters,
expectedSurface,baselineExpectedSurface,visualMatch,multilevel,affected}]}.
--case NAME,X,Y,Z,YAW adds/replaces a case. Evidence and provenance live under
/tmp/ls131/evidence by default. The WebGL observer passes every call unchanged.
"""
import argparse, copy, hashlib, json, math, time, traceback, urllib.request
from pathlib import Path
from playwright.sync_api import sync_playwright

SAVE='ls-sundown:v1'; QUEUE='ls-road-clipping:next-save'
OBSERVER=r"""(()=>{
 const q=sessionStorage.getItem('ls-road-clipping:next-save');
 if(q){localStorage.setItem('ls-sundown:v1',q);sessionStorage.removeItem('ls-road-clipping:next-save');}
 window.__roadQA={viewMatrix:null,projectionMatrix:null,cameraPosition:null,modelViews:[],trustedKeys:[]};
 for(const type of ['keydown','keyup'])addEventListener(type,e=>{if(e.key.toLowerCase()==='w')window.__roadQA.trustedKeys.push({type,key:e.key,isTrusted:e.isTrusted,time:performance.now()});},true);
 for(const C of [window.WebGLRenderingContext,window.WebGL2RenderingContext])if(C){
  const p=C.prototype,names=new WeakMap(),get=p.getUniformLocation,m4=p.uniformMatrix4fv,u3=p.uniform3f,v3=p.uniform3fv;
  p.getUniformLocation=function(program,name){const loc=get.call(this,program,name);if(loc)names.set(loc,name);return loc;};
  p.uniformMatrix4fv=function(loc,transpose,value,...rest){const n=names.get(loc);if(n==='viewMatrix'||n==='projectionMatrix')window.__roadQA[n]=Array.from(value);if(n==='modelViewMatrix'){window.__roadQA.modelViews.push(Array.from(value));if(window.__roadQA.modelViews.length>600)window.__roadQA.modelViews.shift();}return m4.call(this,loc,transpose,value,...rest);};
  p.uniform3f=function(loc,x,y,z){if(names.get(loc)==='cameraPosition')window.__roadQA.cameraPosition=[x,y,z];return u3.call(this,loc,x,y,z);};
  p.uniform3fv=function(loc,value,...rest){if(names.get(loc)==='cameraPosition')window.__roadQA.cameraPosition=Array.from(value);return v3.call(this,loc,value,...rest);};
 }
})();"""

def digest(v): return hashlib.sha256(json.dumps(v,sort_keys=True,separators=(',',':')).encode()).hexdigest()
def xyz(p): return [p['x'],p['y'],p['z']]
def diag(p): return p.evaluate('()=>window.lsDiagnostics()')
def vehicle(d): return next((v for v in d['motion']['vehicles'] if v['id']==d['motion']['vehicle']),None)
def floor(d):
 pos=d['position'];y=d['surface']
 for b in d.get('solids',[]):
  if all(k in b for k in ['minX','maxX','minZ','maxZ','maxY']) and b['minX']-1.25<pos['x']<b['maxX']+1.25 and b['minZ']-1.25<pos['z']<b['maxZ']+1.25 and b['maxY']<=pos['y']+.1:y=max(y,b['maxY'])
 return y

def camera(p):
 o=p.evaluate('()=>window.__roadQA');m=o['viewMatrix'];views=o.pop('modelViews',[])
 if not m:
  actor=xyz(diag(p)['position']);groups={}
  for v in views:
   t=v[12:15];pos=[-sum(v[i*4+j]*t[j] for j in range(3)) for i in range(3)]
   rigid=all(abs(sum(v[i*4+j]**2 for j in range(3))-1)<1e-4 for i in range(3))
   if rigid and math.dist(pos,actor)<50:
    key=tuple(round(x,4) for x in v);groups.setdefault(key,{'count':0,'matrix':v});groups[key]['count']+=1
  if groups:
   winner=max(groups.values(),key=lambda x:x['count']);m=winner['matrix'];o['identityWorldModelViewObservations']=winner['count'];o['cameraMeasurement']='Inverse of repeatedly observed rigid modelViewMatrix for identity-world terrain/merged meshes; filtered to actual actor vicinity. No scene writes.'
 if m:
  # Invert rigid view matrix: -R^T t; matrices arrive column-major.
  t=m[12:15];pos=[-sum(m[i*4+j]*t[j] for j in range(3)) for i in range(3)]
  forward=[-m[2],-m[6],-m[10]]
  o.update(position=pos,forward=forward,heading=math.atan2(forward[0],forward[2]))
 else:o['position']=o['cameraPosition']
 return o

def compact(d):
 v=vehicle(d)
 return {k:d.get(k) for k in ['position','ground','surface','hp','frames','simTime','streaming','graphics','quality','events']}|{'floor':floor(d),'vehicle':v,'yaw':d['motion']['yaw'],'pitch':d['motion']['pitch'],'hero':d['hero']}

def stage(base,c):
 s=copy.deepcopy(base);m=s['motion'];pos=c['pos'];yaw=c['yaw'];pitch=c.get('pitch',.035);active=s['hero'];vid=c.get('vehicle','v0')
 s['stats'][active].update(hp=100,cool=0);s['skill']=0;s['waypoint']=None
 m.update(pos=pos,yaw=yaw,pitch=pitch,vehicle=vid,speed=0)
 for i,h in enumerate(m.get('heroes',[])):
  h['vehicle']=None
  if i==active:h.update(pos=pos,yaw=yaw,pitch=pitch,vehicle=vid,vel=[0,0,0],parachute=False,falling=0)
 for v in m['vehicles']:
  if v['id']==vid:v.update(pos=pos,yaw=yaw,rotation=[0,yaw,0],vel=[0,0,0],speed=0,ai=False,hull=100,burn=0,wreck=False,crashLock=0,yawRate=0)
 return s

def default_cases(work):
 sites=json.loads((work/'mesh-sites.json').read_text())['sites'];cases=[]
 for route in ['hills-arterial','chiliad-ascent']:
  r=next(r for r in sites if r['route']==route and r['side']==0)
  cases.append({'name':route,'pos':[r['x'],r['y']+.18,r['z']],'yaw':math.atan2(-r['tangent']['x'],-r['tangent']['z']),'driveMeters':25,'affected':True,'visualMatch':True,'expectedSurface':r['y']+.18,'source':r})
 cases += [
  {'name':'cove-flyover','pos':[65,12.775,204.7],'yaw':-math.pi/2,'driveMeters':70,'expectedSurface':12.775,'baselineExpectedSurface':.18,'visualMatch':False,'multilevel':True,'note':'Baseline support regression intentionally makes its stationary camera lower; not a matched visual clipping pair.'},
  {'name':'lower-street-control','pos':[54,.18,198],'yaw':math.pi,'driveMeters':10,'expectedSurface':.18,'visualMatch':True,'multilevel':True}]
 return cases

def main():
 ap=argparse.ArgumentParser(description=__doc__);ap.add_argument('--phase',choices=['baseline','candidate','both'],default='both');ap.add_argument('--baseline-url',default='http://127.0.0.1:8186/index.html?telemetry=1');ap.add_argument('--candidate-url',default='http://127.0.0.1:8187/index.html?telemetry=1');ap.add_argument('--work',type=Path,default=Path('/tmp/ls131'));ap.add_argument('--cases',type=Path);ap.add_argument('--case',action='append',default=[]);ap.add_argument('--width',type=int,default=800);ap.add_argument('--height',type=int,default=500);ap.add_argument('--wait-ready',type=int,default=600);ap.add_argument('--settle-timeout',type=int,default=150);ap.add_argument('--drive-timeout',type=int,default=100);args=ap.parse_args()
 out=args.work/'evidence';out.mkdir(parents=True,exist_ok=True);reportpath=out/'road-qa-report.json';seedpath=out/'road-qa-seed.json';casespath=out/'road-qa-cases.json'
 report=json.loads(reportpath.read_text()) if args.phase=='candidate' and reportpath.exists() else {'status':'running','checks':{},'failures':[],'runs':{},'method':'Installed Chromium /usr/bin/chromium; ANGLE SwiftShader; actual trusted W keyboard; original localStorage schema via reload only; read-only diagnostics and pass-through WebGL uniform observation. No clocks/random/product setters modified.','viewport':{'width':args.width,'height':args.height}}
 def persist():reportpath.write_text(json.dumps(report,indent=2)+'\n')
 def check(n,ok,detail=None):
  report['checks'][n]={'passed':bool(ok),'detail':detail}
  if not ok and n not in report['failures']:report['failures'].append(n)
  persist()
 def launch(p):
  p.locator('#launch').click();p.wait_for_function('()=>window.lsExpedition?.().frames>=2',timeout=60000);p.locator('#home').wait_for(state='hidden',timeout=60000)
 def screenshot(p,name):
  path=out/(name+'.png');p.screenshot(path=str(path),timeout=30000);return str(path)
 def settle(p,c):
  start=time.monotonic();last=None;stable=0
  while time.monotonic()-start<args.settle_timeout:
   d=diag(p);st=d['streaming'];v=vehicle(d);pos=xyz(d['position'])
   ready=st and st['loaded']>=st['target'] and st['pending']==0 and st['detailPending']==0 and not st['building'] and st['detailed']>0 and st['lod']['meshes']>0
   stationary=v and math.hypot(v['vel'][0],v['vel'][2])<.01
   stable=stable+1 if ready and stationary and last and math.dist(pos,last)<1e-5 else 0
   if stable>=5 and d['simTime']>=2:return d
   last=pos;p.wait_for_timeout(300)
  raise RuntimeError('Stationary/terrain/detail/LOD settle deadline: '+json.dumps(compact(diag(p))))
 try:
  if args.cases:
   cases=json.loads(args.cases.read_text());cases=cases.get('cases',cases) if isinstance(cases,dict) else cases
  elif args.phase=='candidate' and casespath.exists():cases=json.loads(casespath.read_text())
  else:cases=default_cases(args.work)
  for spec in args.case:
   n,x,y,z,yaw=spec.split(',');cases=[c for c in cases if c['name']!=n]+[{'name':n,'pos':[float(x),float(y),float(z)],'yaw':float(yaw),'driveMeters':20,'visualMatch':True}]
  casespath.write_text(json.dumps(cases,indent=2)+'\n');report['cases']=cases
  for f in ['mesh-sites.json','physics-sites.json']:
   path=args.work/f
   if path.exists():report.setdefault('siteInputs',{})[f]={'path':str(path),'sha256':hashlib.sha256(path.read_bytes()).hexdigest()}
  with sync_playwright() as pw:
   browser=pw.chromium.launch(executable_path='/usr/bin/chromium',headless=True,args=['--no-sandbox','--disable-dev-shm-usage','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader'])
   phases=['baseline','candidate'] if args.phase=='both' else [args.phase]
   for phase in phases:
    if phase=='candidate':
     deadline=time.monotonic()+args.wait_ready
     while not (args.work/'CANDIDATE_READY').exists() and time.monotonic()<deadline:print('QA baseline complete; waiting for CANDIDATE_READY',flush=True);time.sleep(10)
     if not (args.work/'CANDIDATE_READY').exists():raise RuntimeError('Candidate readiness deadline; baseline evidence preserved')
     report['candidateReady']=(args.work/'CANDIDATE_READY').read_text()
    url=args.baseline_url if phase=='baseline' else args.candidate_url
    run={'url':url,'cases':{},'pageErrors':[],'consoleErrors':[],'documents':[]};report['runs'][phase]=run;persist()
    context=browser.new_context(viewport=report['viewport'],device_scale_factor=1);context.add_init_script(OBSERVER);p=context.new_page();p.set_default_timeout(60000)
    p.on('pageerror',lambda e,r=run:r['pageErrors'].append(str(e)));p.on('console',lambda e,r=run:r['consoleErrors'].append(e.text) if e.type=='error' else None)
    def response(r):
     if r.request.resource_type=='document' and r.status==200:
      b=r.body();run['documents'].append({'url':r.url,'sha256':hashlib.sha256(b).hexdigest(),'bytes':len(b)})
    p.on('response',response);p.goto(url,wait_until='load')
    p.evaluate('()=>{localStorage.clear();sessionStorage.clear();localStorage.setItem("ls-sundown:settings",JSON.stringify({rendererVersion:2,quality:"low",muted:true}))}');p.reload(wait_until='load')
    if phase=='baseline':
     launch(p);p.keyboard.press('Escape');p.locator('#setBtn').wait_for(state='visible');seed=p.evaluate('(k)=>JSON.parse(localStorage.getItem(k))',SAVE)
     seedpath.write_text(json.dumps(seed,indent=2)+'\n');report['seed']={'path':str(seedpath),'sha256':digest(seed),'provenance':'Fresh v1.3.0 baseline launch followed by trusted Escape normal save; identical original save object copied for all stage/reloads.'}
    else:seed=json.loads(seedpath.read_text());check('identical original save seed',digest(seed)==report['seed']['sha256'])
    for c in cases:
     name=c['name'];print('QA',phase,name,'save/reload',flush=True);s=stage(seed,c)
     p.evaluate('([k,q,s])=>{const j=JSON.stringify(s);localStorage.setItem(k,j);sessionStorage.setItem(q,j)}',[SAVE,QUEUE,s]);p.reload(wait_until='load');launch(p)
     initial=diag(p);entry={'stage':c,'stagedSaveSHA256':digest(s),'initial':compact(initial)};run['cases'][name]=entry;persist()
     d=settle(p,c);entry['stationary']=compact(d);entry['camera']=camera(p);entry['stationaryImage']=screenshot(p,'road-qa-'+phase+'-'+name+'-stationary')
     run['renderer']=p.evaluate('()=>{const c=document.querySelector("#game canvas"),g=c.getContext("webgl2")||c.getContext("webgl"),e=g.getExtension("WEBGL_debug_renderer_info");return {renderer:e?g.getParameter(e.UNMASKED_RENDERER_WEBGL):g.getParameter(g.RENDERER),contextLost:g.isContextLost()}}')
     check(phase+' '+name+' exact staged XZ/yaw',math.hypot(d['position']['x']-c['pos'][0],d['position']['z']-c['pos'][2])<.02 and abs(math.atan2(math.sin(d['motion']['yaw']-c['yaw']),math.cos(d['motion']['yaw']-c['yaw'])))<1e-5,{'actual':d['position'],'yaw':d['motion']['yaw'],'requested':c})
     expected=c.get('baselineExpectedSurface',c.get('expectedSurface')) if phase=='baseline' else c.get('expectedSurface')
     if expected is not None:check(phase+' '+name+' stationary surface',abs(d['surface']-expected)<.6,{'surface':d['surface'],'floor':floor(d),'expected':expected})
     if phase=='candidate' and name in report['runs'].get('baseline',{}).get('cases',{}):
      old=report['runs']['baseline']['cases'][name];check(name+' identical staged save',old['stagedSaveSHA256']==entry['stagedSaveSHA256'])
      if c.get('visualMatch',True):
       oc=old['camera'];nc=entry['camera'];match=oc.get('position') and nc.get('position') and math.dist(oc['position'],nc['position'])<.025 and math.dist(oc.get('forward',[]),nc.get('forward',[]))<.0005
       check(name+' matched stationary camera',match,{'baseline':oc,'candidate':nc});check(name+' matched detailed loaded terrain',all(old['stationary']['streaming'].get(k)==d['streaming'].get(k) for k in ['center','loaded','detailed','target','keys']),{'baseline':old['stationary']['streaming'],'candidate':d['streaming']})
     origin=xyz(d['position']);startsim=d['simTime'];startframe=d['frames'];samples=[];start=time.monotonic();target=c.get('driveMeters',25)
     p.keyboard.down('w')
     try:
      while time.monotonic()-start<args.drive_timeout:
       d=diag(p);samples.append(compact(d)|{'wallSeconds':time.monotonic()-start})
       if math.dist(origin,xyz(d['position']))>=target or d['simTime']-startsim>=18:break
       p.wait_for_timeout(180)
     finally:p.keyboard.up('w')
     last=diag(p);entry['drive']={'key':'W','samples':samples,'start':origin,'end':xyz(last['position']),'displacement':math.dist(origin,xyz(last['position'])),'simSeconds':last['simTime']-startsim,'frames':last['frames']-startframe,'trustedKeyEvents':camera(p)['trustedKeys']};entry['driveImage']=screenshot(p,'road-qa-'+phase+'-'+name+'-drive-end');entry['after']=compact(last)
     check(phase+' '+name+' sufficient trusted W movement',entry['drive']['displacement']>=target*.9 and all(e['isTrusted'] for e in entry['drive']['trustedKeyEvents']) and len(entry['drive']['trustedKeyEvents'])>=2,entry['drive']|{'samples':'see full samples'})
     check(phase+' '+name+' no respawn/floor hole',all(v['vehicle'] and v['vehicle']['id']=='v0' and v['hp']>0 and abs(v['position']['y']-v['floor'])<.8 for v in samples) and all(math.dist(xyz(a['position']),xyz(b['position']))<100 for a,b in zip(samples,samples[1:])),{'minY':min(v['position']['y'] for v in samples),'maxFloorGap':max(abs(v['position']['y']-v['floor']) for v in samples),'hp':last['hp']})
     if name=='cove-flyover':check(phase+' flyover expected support across W',all(abs(v['surface']-expected)<.6 for v in samples),{'expected':expected,'surfaces':[v['surface'] for v in samples]})
     persist();print('QA completed',phase,name,entry['drive']['displacement'],'m',flush=True)
    check(phase+' immutable document',len({d['sha256'] for d in run['documents']})==1,run['documents']);check(phase+' no page errors',not run['pageErrors'],run['pageErrors']);check(phase+' no console errors',not run['consoleErrors'],run['consoleErrors']);check(phase+' SwiftShader active','SwiftShader' in run['renderer']['renderer'],run['renderer']);context.close()
   browser.close()
  report['status']='failed' if report['failures'] else ('baseline-complete' if args.phase=='baseline' else 'passed')
 except Exception as e:report['status']='failed';report['exception']=traceback.format_exc();report['failures'].append(str(e));print(report['exception'],flush=True)
 report['finishedAt']=time.time();persist();print(json.dumps({'status':report['status'],'failures':report['failures'],'report':str(reportpath)}),flush=True)
 return int(bool(report['failures']))
if __name__=='__main__':raise SystemExit(main())

#!/usr/bin/env python3
"""Real installed Chromium, genuine v1 save staging only, trusted W/A/D, read-only telemetry."""
import copy, hashlib, importlib.util, json, math, os, time, traceback
from pathlib import Path
from playwright.sync_api import sync_playwright
ROOT=Path(__file__).resolve().parents[1]
WORK=Path(os.environ.get('COVE_TEST_WORK','/tmp/ls133')); OUT=WORK/'evidence'; OUT.mkdir(parents=True,exist_ok=True)
URL=os.environ.get('COVE_TEST_URL','http://127.0.0.1:8193/index.html?telemetry=1')
spec=importlib.util.spec_from_file_location('sea',ROOT/'tests/browser-sea-ramp.py'); sea=importlib.util.module_from_spec(spec); spec.loader.exec_module(sea)
R={'status':'waiting','success':False,'url':URL,'method':'One installed /usr/bin/chromium; genuine tests/evidence/1.3.1/seed.json normal saved car staged on ground road before actual ramp, then trusted keyboard W/A/D only. Separate saved ground street approach for underpass. No runtime world writes, clock changes or teleports.','checks':{},'failures':[],'screenshots':{},'documents':[],'consoleErrors':[],'pageErrors':[],'runs':{}}
def persist(): (OUT/'final.json').write_text(json.dumps(R,indent=2)+'\n')
def check(n,ok,detail=None):
 R['checks'][n]={'passed':bool(ok),'detail':detail}
 if not ok and n not in R['failures']: R['failures'].append(n)
 persist()
def vec(v):
 if isinstance(v,list): return v[:3]
 if isinstance(v,dict):
  if 'pos' in v:return vec(v['pos'])
  if all(k in v for k in ['x','y','z']):return [v['x'],v['y'],v['z']]
 return None
def readvec(route,names):
 for n in names:
  p=vec(route.get(n))
  if p:return p
 return None
def position(d):return [d['position'][k] for k in ['x','y','z']]
def diag(p):return p.evaluate('()=>{const d=lsDiagnostics(),m=d.motion,v=m.vehicles.find(v=>v.id===m.vehicle);return {position:d.position,surface:d.surface,ground:d.ground,hp:d.hp,frames:d.frames,simTime:d.simTime,streaming:d.streaming,options:d.options,events:d.events,vehicle:v,activeVehicle:m.vehicle,yaw:m.yaw}}')
def shot(p,name):
 path=OUT/(name+'.png');p.screenshot(path=str(path),timeout=60000);R['screenshots'][name]=str(path);persist()
def load(p,seed,pos,yaw,name):
 staged=sea.stage(seed,pos,yaw);path=OUT/(name+'-staged-save.json');path.write_text(json.dumps(staged,indent=2)+'\n')
 p.evaluate('s=>{localStorage.setItem("ls-sundown:settings",JSON.stringify({rendererVersion:2,quality:"low",muted:true,touch:false}));sessionStorage.setItem("sea-ramp-start",JSON.stringify(s))}',staged)
 p.reload(wait_until='load');p.locator('#launch').click();p.wait_for_function('()=>window.lsExpedition?.().frames>=12')
 p.wait_for_function('()=>{const s=lsExpedition().streaming;return s&&s.loaded===s.target&&!s.pending&&!s.detailPending&&!s.building}')
 d=diag(p);R['runs'][name]={'initial':d,'stagedSave':str(path),'stagedSHA256':hashlib.sha256(path.read_bytes()).hexdigest(),'samples':[]};persist()
 check(name+' normal car on ground',d['activeVehicle']=='v0' and math.dist(position(d),pos)<.6 and abs(d['position']['y']-.18)<.6,d)
 return d
def finish_run(p,name,initial):
 obs=p.evaluate('()=>window.__seaQA');samples=[s for s in obs['samples'] if s['simTime']>=initial['simTime']];path=OUT/(name+'-frames.json');path.write_text(json.dumps(samples,indent=2)+'\n');run=R['runs'][name];run.update(final=diag(p),frameSamplesPath=str(path),sampleCount=len(samples),trustedKeys=obs['keys'])
 gaps=[s['position']['y']-s['surface'] for s in samples];jumps=[math.dist(position(a),position(b)) for a,b in zip(samples,samples[1:])];vertical=[abs(b['position']['y']-a['position']['y']) for a,b in zip(samples,samples[1:])]
 vals={'minY':min(s['position']['y'] for s in samples),'maxY':max(s['position']['y'] for s in samples),'minSupportGap':min(gaps),'maxSupportGap':max(gaps),'maxFrameDisplacement':max(jumps,default=0),'maxFrameVerticalStep':max(vertical,default=0),'minHull':min(s['vehicle']['hull'] for s in run['samples']) if run['samples'] else None,'finalHull':run['final']['vehicle']['hull']};run['numbers']=vals
 check(name+' continuous supported motion',min(gaps)>-.6 and max(gaps)<.8 and max(jumps,default=0)<4 and max(vertical,default=0)<.7,vals)
 check(name+' healthy hull no teleport or vehicle loss',all(s['activeVehicle']=='v0' and s['hp']>0 and not s['vehicle']['wreck'] and s['vehicle']['hull']>=99 for s in run['samples']),vals)
 check(name+' trusted keys',bool(obs['keys']) and all(k['isTrusted'] for k in obs['keys']) and any(k['code']=='KeyW' and k['type']=='keydown' for k in obs['keys']) and any(k['code']=='KeyW' and k['type']=='keyup' for k in obs['keys']),obs['keys'])
 check(name+' no context loss',obs['contextLost']==0);persist();return run

def main():
 p=None
 try:
  persist();deadline=time.monotonic()+900
  while not all((WORK/f).exists() for f in ['route.json','CANDIDATE_READY']):
   if time.monotonic()>deadline:raise RuntimeError('Candidate/route deadline')
   print('Waiting for frozen downtown candidate route',flush=True);time.sleep(5)
  route=json.loads((WORK/'route.json').read_text());R['route']=route;R['candidateReady']=(WORK/'CANDIDATE_READY').read_text();R['candidateSHA']=route.get('candidateSHA',route.get('sha256',R['candidateReady'].strip().split()[-1]))
  seedpath=ROOT/'tests/evidence/1.3.1/seed.json';seed=json.loads(seedpath.read_text());R['seed']={'path':str(seedpath),'sha256':hashlib.sha256(seedpath.read_bytes()).hexdigest()}
  start=readvec(route,['start','groundStart','approachStart','publicGroundLeadIn']);toe=readvec(route,['toe','rampToe','entry']);crest=readvec(route,['crest','deckJoin','join','rampEnd']);end=readvec(route,['end','deckEnd','target'])
  if not all([start,toe,crest]):raise RuntimeError('Need explicit start/toe/crest in route.json; refusing guessed shortened route')
  turn=route['deckTurn'];turnstart=vec(turn['start']);turnend=vec(turn['end']);end=vec(turn['continue']);radius=turn['radius']
  pts=[]
  for i in range(56):
   t=i/55;u=t*t*(3-2*t);pts.append([toe[0],toe[1]+(crest[1]-toe[1])*u,toe[2]+(crest[2]-toe[2])*t])
  pts.append(turnstart)
  for i in range(1,17):
   a=i/16*math.pi/2;pts.append([turnstart[0]+radius*(1-math.cos(a)),12.775,turnstart[2]+radius*math.sin(a)])
  follow=[start]+pts+[end];R['followWaypoints']=follow
  yaw=route.get('yaw',math.atan2(-(toe[0]-start[0]),-(toe[2]-start[2])))
  check('true small downtown bridge route',route['bridge']['id']=='original-cove-flyover' and abs(crest[1]-12.775)<.01 and crest[2]==178 and end[0]==95 and end[2]==198,{'crest':crest,'bridge':route['bridge'],'end':end})
  check('ground lead in before whole ramp',abs(start[1]-.18)<.4 and math.dist(start,toe)>=3,{'start':start,'toe':toe})
  with sync_playwright() as pw:
   browser=pw.chromium.launch(executable_path='/usr/bin/chromium',headless=True,args=['--no-sandbox','--disable-dev-shm-usage','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader'])
   context=browser.new_context(viewport={'width':640,'height':400},device_scale_factor=1);context.add_init_script(sea.OBSERVER);p=context.new_page();p.set_default_timeout(120000)
   p.on('pageerror',lambda e:R['pageErrors'].append(str(e)));p.on('console',lambda e:R['consoleErrors'].append(e.text) if e.type=='error' else None)
   def response(r):
    if r.request.resource_type=='document' and r.status==200:R['documents'].append({'url':r.url,'sha256':hashlib.sha256(r.body()).hexdigest()})
   p.on('response',response);p.goto(URL,wait_until='load');initial=load(p,seed,start,yaw,'ramp');shot(p,'ground-before-ramp');held={'w'};p.keyboard.down('w');beg=time.monotonic();mid=False;seg=0;toeimage=False;crestimage=False
   try:
    while time.monotonic()-beg<300:
     d=diag(p);R['runs']['ramp']['samples'].append(d);pos=position(d)
     if not toeimage and pos[2]>=68:shot(p,'ramp-toe');toeimage=True
     if not mid and 4<pos[1]<9:shot(p,'mid-slope');mid=True
     if not crestimage and pos[2]>=178:shot(p,'crest-landing');crestimage=True
     if math.hypot(pos[0]-end[0],pos[2]-end[2])<2.5:break
     best=None
     for j in range(max(0,seg-2),min(len(follow)-1,seg+12)):
      a,b=follow[j:j+2];dx,dz=b[0]-a[0],b[2]-a[2];l2=dx*dx+dz*dz
      if l2<.01:continue
      t=max(0,min(1,((pos[0]-a[0])*dx+(pos[2]-a[2])*dz)/l2));q=[a[0]+t*dx,a[2]+t*dz];gap=math.hypot(pos[0]-q[0],pos[2]-q[1])
      if best is None or gap<best[0]:best=(gap,j,q)
     gap,seg,target=best;remaining=4.5 if pos[2]>175 and pos[0]<67 else 8
     for j in range(seg,len(follow)-1):
      b=[follow[j+1][0],follow[j+1][2]];dist=math.dist(target,b)
      if dist>=remaining:target=[target[k]+remaining*(b[k]-target[k])/dist for k in [0,1]];break
      remaining-=dist;target=b
     desired=math.atan2(-(target[0]-pos[0]),-(target[1]-pos[2]));err=math.atan2(math.sin(desired-d['vehicle']['yaw']),math.cos(desired-d['vehicle']['yaw']));requested={'w'}
     if abs(err)>.04:requested.add('a' if err>0 else 'd')
     cap=5 if pos[2]>160 and pos[0]<67 else 9
     if abs(d['vehicle']['speed'])>cap:requested.discard('w')
     for k in held-requested:p.keyboard.up(k)
     for k in requested-held:p.keyboard.down(k)
     held=requested
     if len(R['runs']['ramp']['samples'])%15==0:print('Ramp',pos,'gap',gap,'yaw error',err,flush=True);persist()
     if gap>7 or d['hp']<=0:raise RuntimeError('Unsafe corridor/health: '+str(pos))
     p.wait_for_timeout(110)
   finally:
    for k in held:p.keyboard.up(k)
   shot(p,'bridge-old-deck');run=finish_run(p,'ramp',initial);final=position(run['final']);decktravel=final[0]-route['landing']['maxX'];check('whole ramp plus true old deck 25-40m',abs(final[1]-12.775)<.6 and 25<=decktravel<=40 and abs(final[2]-198)<1.5 and math.hypot(final[0]-end[0],final[2]-end[2])<3,{'final':final,'oldDeckMetersEastOfLandingX66':decktravel});check('all ramp parts and landing crossed',toeimage and mid and crestimage and all(any(abs(s['position']['z']-z)<3 for s in run['samples']) for z in range(68,179,10)))
   under=[54,.18,187];initial=load(p,seed,under,math.pi,'underpass');shot(p,'underpass-before');p.keyboard.down('w');beg=time.monotonic();center=False
   try:
    while time.monotonic()-beg<120:
     d=diag(p);R['runs']['underpass']['samples'].append(d)
     if not center and d['position']['z']>=200:shot(p,'underpass-beneath-bridge');center=True
     if d['position']['z']>=219:break
     if abs(d['position']['y']-.18)>.8:raise RuntimeError('Underpass popped up')
     p.wait_for_timeout(100)
   finally:p.keyboard.up('w')
   shot(p,'underpass-after');run=finish_run(p,'underpass',initial);check('ground street crosses upper footprint without pop up',run['final']['position']['z']>=219 and all(abs(s['position']['y']-.18)<.6 and abs(s['position']['x']-54)<1 for s in run['samples']),run['numbers'])
   check('immutable frozen document',len({v['sha256'] for v in R['documents']})==1,R['documents']);check('no browser errors',not R['consoleErrors'] and not R['pageErrors'],{'console':R['consoleErrors'],'page':R['pageErrors']});browser.close()
  R['status']='failed' if R['failures'] else 'passed';R['success']=not R['failures']
 except Exception:
  R['status']='failed';R['exception']=traceback.format_exc();R['failures'].append(R['exception'].splitlines()[-1]);print(R['exception'],flush=True)
  if p:
   try:shot(p,'failure')
   except Exception:pass
 R['finishedAt']=time.time();persist();print(json.dumps({'status':R['status'],'failures':R['failures'],'report':str(OUT/'final.json')}),flush=True);return int(not R['success'])
if __name__=='__main__':raise SystemExit(main())

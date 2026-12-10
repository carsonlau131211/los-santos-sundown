#!/usr/bin/env python3
"""Actual Chromium BUILD 1.2 save provenance and BUILD 1.3 bridge/outer driving.
Only opens the baseline file and exact candidate URL. No build, product edits,
privileged game setters, synthetic key events, clock or random overrides.
Save fixture staging occurs only on reload through the original storage schema.
"""
import argparse, copy, hashlib, json, math, subprocess, time, traceback
import os
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT=Path(__file__).resolve().parents[1]
WORK=Path(os.getenv('LS_QA_WORK','/tmp/ls13'))
OUT=WORK/'evidence/bridge.json'
FIX=ROOT/'tests/fixtures/stable-1.2-save.json'
URL=os.getenv('GAME_URL','http://127.0.0.1:8183/index.html?telemetry=1')
SAVE='ls-sundown:v1'
QUEUE='ls-bridge50:next-save'
INIT="""(()=>{const s=sessionStorage.getItem('ls-bridge50:next-save');if(s){localStorage.setItem('ls-sundown:v1',s);sessionStorage.removeItem('ls-bridge50:next-save')}})();"""
REPORT={'status':'running','method':'Actual Chromium trusted keyboard/mouse input; original v1 localStorage save staging at reload only; read-only diagnostics; software WebGL disclosed','failures':[],'checks':{},'screenshots':[],'startedAt':time.time()}

def persist():
    OUT.parent.mkdir(parents=True,exist_ok=True)
    OUT.write_text(json.dumps(REPORT,indent=2)+'\n')

def check(name,ok,detail=None):
    REPORT['checks'][name]={'passed':bool(ok),'detail':detail}
    if not ok: REPORT['failures'].append(name)
    persist()

def diag(p): return p.evaluate('()=>window.lsDiagnostics()')
def xyz(p): return [p['x'],p['y'],p['z']]
def vehicle(d): return next((v for v in d['motion']['vehicles'] if v['id']==d['motion']['vehicle']),None)
def shot(p,name):
    path=WORK/'evidence'/('bridge-'+name+'.png')
    try:
        p.screenshot(path=str(path),timeout=8000)
        REPORT['screenshots'].append(str(path))
    except Exception as exc: REPORT.setdefault('screenshotWarnings',[]).append(str(exc))

def start(p):
    p.locator('#launch').click()
    p.wait_for_function('()=>window.lsExpedition?.().frames>=2',timeout=60000)
    p.locator('#home').wait_for(state='hidden',timeout=60000)
    return diag(p)

def pause(p):
    p.keyboard.press('Escape');p.locator('#setBtn').wait_for(state='visible')
    return p.evaluate('(k)=>JSON.parse(localStorage.getItem(k))',SAVE)

def brake(p):
    begin=time.monotonic();p.keyboard.down('Space')
    try:
        while time.monotonic()-begin<30:
            v=vehicle(diag(p))
            if v and math.hypot(v['vel'][0],v['vel'][2])<.05:break
            p.wait_for_timeout(150)
    finally:p.keyboard.up('Space')

def load(p,value):
    p.evaluate('([k,q,v])=>{const s=JSON.stringify(v);localStorage.setItem(k,s);sessionStorage.setItem(q,s)}',[SAVE,QUEUE,value])
    p.reload(wait_until='load');return start(p)

def staged(base,pos,yaw):
    s=copy.deepcopy(base);active=s['hero'];s['skill']=0
    s['stats'][active].update(hp=100,cool=0)
    m=s['motion'];m.update(pos=pos,yaw=yaw,pitch=.035,vehicle='v0',speed=0)
    for i,h in enumerate(m.get('heroes',[])):
        h['vehicle']=None
        if i==active: h.update(pos=pos,yaw=yaw,pitch=.035,vehicle='v0',vel=[0,0,0],parachute=False,falling=0)
    for v in m['vehicles']:
        if v['id']=='v0': v.update(pos=pos,yaw=yaw,rotation=[0,yaw,0],vel=[0,0,0],speed=0,ai=False,hull=100,burn=0,wreck=False,crashLock=0,yawRate=0)
    s['waypoint']=None
    return s

def compact(d):
    d=copy.deepcopy(d)
    for k in ['solids','events']:
        if isinstance(d.get(k),list):d[k]={'count':len(d[k]),'sample':d[k][:3]}
    for k in ['action','street','traffic']:
        if isinstance(d.get(k),dict):
            d[k]={n:({'count':len(v),'sample':v[:3]} if isinstance(v,list) else v) for n,v in d[k].items()}
    return d

def sample(d,t):
    return {k:d.get(k) for k in ['position','ground','surface','grid','gridCell','water','isWater','frames','simTime','streaming','population','transit','navigation']}|{'wallSeconds':t,'vehicle':vehicle(d),'actorCount':len(d['action'].get('people',[])),'nearRoadPeople':[a for a in d['action'].get('people',[]) if math.hypot(a['x']-d['position']['x'],a['z']-d['position']['z'])<200][:12]}

def drive(p,label,target=210):
    before=diag(p);origin=xyz(before['position']);samples=[];beg=time.monotonic();sim=before['simTime']
    p.keyboard.down('w')
    try:
        while time.monotonic()-beg<130:
            d=diag(p);samples.append(sample(d,time.monotonic()-beg))
            if math.dist(origin,xyz(d['position']))>=target or d['simTime']-sim>35:break
            p.wait_for_timeout(170)
    finally:p.keyboard.up('w')
    coords=[xyz(s['position']) for s in samples];last=samples[-1];vs=[s['vehicle'] for s in samples]
    cells=sorted({(max(0,min(49,math.floor((x+25000)/1000))),max(0,min(49,math.floor((z+25000)/1000)))) for x,y,z in coords})
    streams=list(dict.fromkeys(json.dumps(s['streaming'].get('center')) for s in samples if s['streaming']))
    jumps=[abs(b[1]-a[1]) for a,b in zip(coords,coords[1:])]
    summary={'distance':math.dist(coords[0],coords[-1]),'simSeconds':last['simTime']-samples[0]['simTime'],'cells':cells,'streamCenters':streams,'hullStart':vs[0]['hull'] if vs[0] else None,'hullEnd':vs[-1]['hull'] if vs[-1] else None,'minimumY':min(c[1] for c in coords),'maximumYStep':max(jumps,default=0),'actorCounts':[min(s['actorCount'] for s in samples),max(s['actorCount'] for s in samples)],'maxVehicles':max(len(diag(p)['motion']['vehicles']),len(before['motion']['vehicles']))}
    REPORT[label]={'keysHeldContinuously':['w'],'samples':samples,'summary':summary,'after':compact(diag(p))};persist();shot(p,label+'-end')
    check(label+' continuous movement',summary['distance']>=target*.9,summary)
    check(label+' grid boundary',len(cells)>=2,{'cells':cells,'streamCenters':streams})
    check(label+' physical stream transition',len(streams)>=2,streams)
    check(label+' retained sport',all(v and v['id']=='v0' and v['type']=='sport' for v in vs))
    check(label+' intact hull',all(v and v['hull']>=99 for v in vs),summary['hullEnd'])
    check(label+' bounded actors',summary['actorCounts'][1]<=100 and summary['maxVehicles']<=100,summary)
    return samples

def baseline(p):
    path=WORK/'baseline/index.html';p.goto(path.as_uri()+'?telemetry=1',wait_until='load')
    check('baseline authentic BUILD 1.2', 'BUILD 1.2' in p.content())
    p.evaluate('()=>{localStorage.clear();sessionStorage.clear();localStorage.setItem("ls-sundown:settings",JSON.stringify({rendererVersion:2,quality:"low",muted:true}))}')
    p.reload();start(p)
    p.keyboard.press('Tab');p.wait_for_timeout(1400);p.keyboard.press('Tab');p.wait_for_timeout(1400)
    p.keyboard.press('m');p.locator('#bigmap').wait_for(state='visible');p.locator('[data-map-fit]').click()
    box=p.locator('#bigmap').bounding_box();p.mouse.click(box['x']+box['width']*.57,box['y']+box['height']*.45)
    p.locator('[data-map-close]').click();p.keyboard.press('r')
    s=pause(p);FIX.write_text(json.dumps(s,separators=(',',':'),ensure_ascii=False)+'\n')
    REPORT['baseline']={'url':p.url,'htmlSHA256':hashlib.sha256(path.read_bytes()).hexdigest(),'fixtureSHA256':hashlib.sha256(FIX.read_bytes()).hexdigest(),'save':s,'diagnostics':compact(diag(p)),'provenance':'Fresh baseline game; actual launch, Tab twice, M map fit, arbitrary click, close, R, Escape autosave. JSON copied unchanged from localStorage.'}
    shot(p,'baseline-save');persist();return s

def candidate(p,s):
    p.goto(URL,wait_until='load');check('candidate BUILD 1.3', 'BUILD 1.3' in p.content())
    REPORT['candidateURL']=p.url
    p.evaluate('()=>{localStorage.clear();sessionStorage.clear();localStorage.setItem("ls-sundown:settings",JSON.stringify({rendererVersion:2,quality:"low",muted:true}))}')
    d=load(p,s);REPORT['migrationInitial']=compact(d)
    REPORT['renderer']=p.evaluate('''()=>{const c=document.querySelector('#game canvas'),g=c.getContext('webgl2')||c.getContext('webgl'),e=g.getExtension('WEBGL_debug_renderer_info');return {renderer:e?g.getParameter(e.UNMASKED_RENDERER_WEBGL):g.getParameter(g.RENDERER),vendor:e?g.getParameter(e.UNMASKED_VENDOR_WEBGL):g.getParameter(g.VENDOR),version:g.getParameter(g.VERSION),contextLost:g.isContextLost()}}''')
    current=pause(p)
    check('authentic v1.2 migration three wallets',[x['cash'] for x in s['stats']]==[x['cash'] for x in current['stats']],{'old':[x['cash'] for x in s['stats']],'new':[x['cash'] for x in current['stats']]})
    for field in ['hero','waypoint']:check('authentic v1.2 migration '+field,s[field]==current[field],{'old':s[field],'new':current[field]})
    for field in ['mission','paid','hacks','guardLeft','hackTotal']:check('authentic v1.2 migration heist '+field,s['action'].get(field)==current['action'].get(field))
    old={v['id']:v for v in s['motion']['vehicles']};new={v['id']:v for v in current['motion']['vehicles']}
    check('authentic v1.2 old vehicle IDs preserved',set(old)<=set(new),{'oldIds':list(old),'currentCount':len(new)})
    mismatch=[{'id':i,'field':f,'old':v.get(f),'new':new.get(i,{}).get(f)} for i,v in old.items() for f in ['type','paint','nitro','hull','wreck'] if v.get(f)!=new.get(i,{}).get(f)]
    check('authentic v1.2 old vehicle state preserved',not mismatch,mismatch)
    check('authentic v1.2 persistent nonstreamed vehicle state preserved',not [x for x in mismatch if not old[x['id']].get('streamed')],{'persistentIds':[i for i,v in old.items() if not v.get('streamed')],'ephemeralStreamedMismatches':[x for x in mismatch if old[x['id']].get('streamed')]})
    REPORT['migrationPersistedSave']=current;shot(p,'migration')
    # Test the deck seam on the inside lane, rather than tailgating the ambient lane center.
    # Traffic, collisions, stars and damage remain enabled throughout this physical drive.
    d=load(p,staged(s,[-11080,65.18,10501.3],-math.pi/2));REPORT['bridgeStart']=compact(d);shot(p,'supported-start')
    check('bridge initial supported deck',abs(d['position']['y']-65)<.7 and abs(d['surface']-65)<.7,{'position':d['position'],'surface':d['surface'],'ground':d['ground']})
    check('bridge terrain below deck',d['ground']<40,d['ground'])
    p.keyboard.press('m');p.locator('#bigmap').wait_for(state='visible');p.locator('[data-map-fit]').click()
    REPORT['mapFit']=diag(p)['navigation'];REPORT['poiSelectors']=p.locator('[data-poi]').evaluate_all('(els)=>els.map(e=>e.dataset.poi)')
    check('map fit 50km bounds',REPORT['mapFit']['bounds']=={'minX':-25000,'maxX':25000,'minZ':-25000,'maxZ':25000},REPORT['mapFit'])
    shot(p,'map-fit')
    box=p.locator('#bigmap').bounding_box();p.mouse.click(box['x']+box['width']*.52,box['y']+box['height']*.52);REPORT['arbitraryGPS']=diag(p)['navigation']
    check('arbitrary map GPS selected',REPORT['arbitraryGPS']['selected'] is not None,REPORT['arbitraryGPS'])
    p.locator('[data-poi="sea-bridge-east"]').click();REPORT['bridgeEndpointGPS']=diag(p)['navigation']
    check('bridge endpoint selected',REPORT['bridgeEndpointGPS']['selected']['id']=='sea-bridge-east',REPORT['bridgeEndpointGPS'])
    shot(p,'endpoint-gps');p.locator('[data-map-close]').click();p.wait_for_timeout(600)
    nd=diag(p)['navigation'];check('GPS mesh on bridge deck',nd['meshVertexCount']>0 and abs(nd['closestElevation']-65)<1,nd)
    samples=drive(p,'bridge',210)
    check('bridge no holes or elevation snap',all(abs(x['position']['y']-65)<.7 and abs(x['surface']-65)<.7 for x in samples),REPORT['bridge']['summary'])
    check('bridge water or seabed below',all(x['ground']<40 for x in samples),[min(x['ground'] for x in samples),max(x['ground'] for x in samples)])
    check('bridge near road life',max(len(x['nearRoadPeople']) for x in samples)>0 and max((x['transit'] or {}).get('localTraffic',0) for x in samples)>0,{'nearPeople':max(len(x['nearRoadPeople']) for x in samples),'transit':samples[-1]['transit']})
    check('GPS progress follows movement',samples[-1]['navigation']['remaining']<samples[0]['navigation']['remaining']-100,{'start':samples[0]['navigation'],'end':samples[-1]['navigation']})
    brake(p);saved=pause(p);before=diag(p);p.reload(wait_until='load');after=start(p)
    REPORT['ordinaryReload']={'persistedPosition':saved['motion']['pos'],'before':before['position'],'after':after['position'],'persistedWaypoint':saved['waypoint'],'afterNavigation':after['navigation']}
    check('ordinary save reload actual x beyond old boundary',abs(after['position']['x']-saved['motion']['pos'][0])<3 and after['position']['x']<-7500,REPORT['ordinaryReload'])
    shot(p,'ordinary-reload')
    # Read atlas outside browser to locate a real straight outer road boundary.
    code="import {ROADS,groundAt} from './src/atlas.js'; console.log(JSON.stringify(ROADS.filter(r=>Math.max(Math.abs(r.ax),Math.abs(r.bx),Math.abs(r.az),Math.abs(r.bz))>20500)));"
    roads=json.loads(subprocess.check_output(['node','--input-type=module','-e',code],cwd=ROOT,text=True))
    options=[]
    # Atlas subdivides straight interstates into ~125m physical segments.
    # Choose a known continuous straight run, not a single-segment length gate.
    outer=next((r for r in roads if r['route']=='east-south-interstate' and r['ax']==r['bx']==22000 and r['az']<=7920<=r['bz']),None)
    if outer:
        t=(7920-outer['az'])/(outer['bz']-outer['az']);pos=[21994,outer['ay']+(outer['by']-outer['ay'])*t+.18,7920]
        REPORT['outerRoadSelection']={'road':outer,'position':pos,'boundary':8000,'axis':'z','continuousStraightRoute':'east-south-interstate'}
        load(p,staged(s,pos,math.pi));shot(p,'outer-start');drive(p,'outer',210)
        brake(p);saved=pause(p);p.reload();d=start(p);REPORT['outerReload']={'persisted':saved['motion']['pos'],'actual':d['position']}
        check('outer >20km persisted driving',max(abs(d['position']['x']),abs(d['position']['z']))>20000 and math.dist(saved['motion']['pos'],xyz(d['position']))<3,REPORT['outerReload']);shot(p,'outer-reload')
        return
    for r in roads:
        dx,dz=r['bx']-r['ax'],r['bz']-r['az'];length=math.hypot(dx,dz)
        if length<300:continue
        for axis,a,b,delta in [('x',r['ax'],r['bx'],dx),('z',r['az'],r['bz'],dz)]:
            if abs(delta)<1:continue
            for boundary in range(-24000,25000,1000):
                t=(boundary-a)/delta
                if 100/length<t<1-250/length:
                    x=r['ax']+dx*t;z=r['az']+dz*t
                    if max(abs(x),abs(z))>20500:options.append((r,t,length,dx/length,dz/length,boundary,axis))
    if options:
        r,t,length,dx,dz,boundary,axis=options[0];t-=80/length
        pos=[r['ax']+(r['bx']-r['ax'])*t-dz*6,r['ay']+(r['by']-r['ay'])*t+.18,r['az']+(r['bz']-r['az'])*t+dx*6]
        REPORT['outerRoadSelection']={'road':r,'position':pos,'boundary':boundary,'axis':axis}
        load(p,staged(s,pos,math.atan2(-dx,-dz)));shot(p,'outer-start');drive(p,'outer',210)
        saved=pause(p);p.reload();d=start(p);REPORT['outerReload']={'persisted':saved['motion']['pos'],'actual':d['position']}
        check('outer >20km persisted driving',max(abs(d['position']['x']),abs(d['position']['z']))>20000 and math.dist(saved['motion']['pos'],xyz(d['position']))<3,REPORT['outerReload']);shot(p,'outer-reload')
    else:check('outer actual road boundary found',False)

def main():
    ap=argparse.ArgumentParser();ap.add_argument('--prepare-only',action='store_true');ap.add_argument('--reuse-fixture',action='store_true');ap.add_argument('--wait-ready',type=int,default=480);args=ap.parse_args()
    persist()
    try:
        with sync_playwright() as pw:
            browser=pw.chromium.launch(executable_path='/usr/bin/chromium',headless=True,args=['--no-sandbox','--disable-dev-shm-usage','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader'])
            ctx=browser.new_context(viewport={'width':720,'height':440},device_scale_factor=1);ctx.add_init_script(INIT);p=ctx.new_page();p.set_default_timeout(25000)
            REPORT['pageErrors']=[];REPORT['consoleErrors']=[];p.on('pageerror',lambda e:REPORT['pageErrors'].append(str(e)));p.on('console',lambda e:REPORT['consoleErrors'].append(e.text) if e.type=='error' else None)
            REPORT['testedDocuments']=[]
            def document(r):
                if r.request.resource_type=='document' and r.status==200:
                    body=r.body();REPORT['testedDocuments'].append({'url':r.url,'sha256':hashlib.sha256(body).hexdigest(),'bytes':len(body)})
            p.on('response',document)
            if args.reuse_fixture:
                s=json.loads(FIX.read_text());provenance=WORK/'evidence/bridge-first.json'
                REPORT['baseline']=json.loads(provenance.read_text())['baseline'] if provenance.exists() else {'fixture':str(FIX),'fixtureSHA256':hashlib.sha256(FIX.read_bytes()).hexdigest(),'save':s,'provenance':'Unmodified authentic BUILD 1.2 fixture generated in earlier baseline Chromium run; use --prepare-only to regenerate provenance.'}
            else:s=baseline(p)
            print('Authentic BUILD 1.2 fixture prepared:',FIX,flush=True)
            if not args.prepare_only:
                end=time.monotonic()+args.wait_ready
                while not (WORK/'CANDIDATE_READY').exists() and time.monotonic()<end:
                    print('Waiting for CANDIDATE_READY; no candidate browser navigation yet',flush=True);time.sleep(10)
                if not (WORK/'CANDIDATE_READY').exists():raise RuntimeError('Bounded candidate readiness wait expired')
                REPORT['readiness']= (WORK/'CANDIDATE_READY').read_text();candidate(p,s)
            check('no game page errors',not REPORT['pageErrors'],REPORT['pageErrors']);check('no browser console errors',not REPORT['consoleErrors'],REPORT['consoleErrors'])
            browser.close()
    except Exception as exc:
        REPORT['failures'].append(str(exc));REPORT['exception']=traceback.format_exc();print(REPORT['exception'],flush=True)
    REPORT['status']='failed' if REPORT['failures'] else ('prepared' if args.prepare_only else 'passed');REPORT['finishedAt']=time.time();persist()
    print(json.dumps({'status':REPORT['status'],'failures':REPORT['failures'],'report':str(OUT)}),flush=True)
    return bool(REPORT['failures'])
if __name__=='__main__':raise SystemExit(main())

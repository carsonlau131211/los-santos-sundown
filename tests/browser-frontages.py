#!/usr/bin/env python3
"""Roadside frontage QA using genuine Chromium, normal save/reload and trusted W.
Run: python3 tests/browser-frontages.py --phase both --wait-ready 300
Inputs: /tmp/ls134/{cityviews,outerviews}.json (list or {cases/views:[...]}).
Only this test and evidence files are written. No runtime setters, clock changes,
builds, network assets, or server startup. --phase candidate resumes baseline.
"""
import argparse, hashlib, importlib.util, json, math, os, shutil, time, traceback
from pathlib import Path
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('roadqa', ROOT/'tests/browser-road-clipping.py')
qa = importlib.util.module_from_spec(spec)
spec.loader.exec_module(qa)

# Shadow passes also upload modelViewMatrix. Record perspective world draws only.
OBSERVER = qa.OBSERVER.replace("if(n==='modelViewMatrix'){", "if(n==='modelViewMatrix' && window.__roadQA.projectionMatrix?.[11]===-1){")

def measure_camera(p):
    o=p.evaluate('()=>window.__roadQA');views=o.pop('modelViews',[]);actor=qa.xyz(qa.diag(p)['position']);groups={}
    for m in views:
        t=m[12:15];pos=[-sum(m[i*4+j]*t[j] for j in range(3)) for i in range(3)]
        rigid=all(abs(sum(m[i*4+j]**2 for j in range(3))-1)<1e-4 for i in range(3))
        if rigid and math.dist(pos,actor)<12:
            key=tuple(round(x,4) for x in m);groups.setdefault(key,{'count':0,'matrix':m});groups[key]['count']+=1
    if not groups: raise RuntimeError('No perspective identity-world camera measurement near actor; do not certify camera match')
    winner=max(groups.values(),key=lambda g:g['count']);m=winner['matrix'];t=m[12:15]
    o.update(position=[-sum(m[i*4+j]*t[j] for j in range(3)) for i in range(3)],forward=[-m[2],-m[6],-m[10]],
             identityWorldModelViewObservations=winner['count'],cameraMeasurement='Perspective-only rigid modelViewMatrix consensus within 12m of actor, excludes shadow-camera passes; read-only inverse')
    return o

def sha(path): return hashlib.sha256(Path(path).read_bytes()).hexdigest()
def dump(path, value): path.write_text(json.dumps(value, indent=2, ensure_ascii=False)+'\n')
def normalize(path, district):
    raw = json.loads(path.read_text())
    if isinstance(raw, dict): raw = raw.get('cases', raw.get('views', raw.get('poses', [])))
    result = []
    for i, c in enumerate(raw):
        c = dict(c)
        pos = c.get('pos', c.get('position'))
        if pos is None and all(k in c for k in ('x','y','z')): pos = [c[k] for k in ('x','y','z')]
        if isinstance(pos, dict): pos = [pos[k] for k in ('x','y','z')]
        yaw = c.get('yaw', c.get('heading'))
        if pos is None or yaw is None: raise ValueError(f'{path}: pose needs pos [x,y,z] and yaw radians: {c}')
        c.update(name=c.get('name', c.get('id', f'{district}-{i}')), pos=list(map(float,pos)), yaw=float(yaw), district=c.get('district',district), vehicle='v0')
        c.setdefault('pitch', .035)
        c.setdefault('driveMeters', 0)
        result.append(c)
    return result

def summary(d):
    v = qa.vehicle(d)
    return {'position':d['position'], 'surface':d['surface'], 'ground':d['ground'], 'hp':d['hp'],
            'frames':d['frames'], 'simTime':d['simTime'], 'vehicle':None if not v else
            {k:v.get(k) for k in ('id','type','pos','yaw','vel','hull','burn','wreck','crashLock','speed')},
            'yaw':d['motion']['yaw'], 'pitch':d['motion']['pitch'], 'zone':d.get('zone'), 'region':d.get('region')}

def boxes(d):
    out=[]
    for s in d.get('solids',[]):
        if 'minX' in s: out.append(s)
        elif all(k in s for k in ('x','z','w','d','h')):
            out.append({'minX':s['x']-s['w']/2,'maxX':s['x']+s['w']/2,
                        'minZ':s['z']-s['d']/2,'maxZ':s['z']+s['d']/2,
                        'minY':s.get('y',0),'maxY':s.get('y',0)+s['h']})
    return out

def penetrations(pos, bs):
    # Conservative center/0.85m radius horizontal check; roof support excluded.
    x,y,z=pos
    return [i for i,b in enumerate(bs) if b['minY'] < y+1.0 and b['maxY'] > y+.3 and
            b['minX']-.85 < x < b['maxX']+.85 and b['minZ']-.85 < z < b['maxZ']+.85]

def main():
    ap=argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--phase',choices=['baseline','candidate','both'],default='both')
    ap.add_argument('--baseline-url',default='http://127.0.0.1:8204/before.html?telemetry=1')
    ap.add_argument('--candidate-url',default='http://127.0.0.1:8204/game.html?telemetry=1')
    ap.add_argument('--work',type=Path,default=Path('/tmp/ls134'))
    ap.add_argument('--cases',type=Path)
    ap.add_argument('--wait-ready',type=int,default=300)
    ap.add_argument('--wait-poses',type=int,default=60)
    ap.add_argument('--settle-timeout',type=int,default=95)
    ap.add_argument('--drive-timeout',type=int,default=100)
    ap.add_argument('--chromium',default=os.environ.get('CHROMIUM_EXECUTABLE'))
    ap.add_argument('--width',type=int,default=1000);ap.add_argument('--height',type=int,default=625)
    a=ap.parse_args();out=a.work/'evidence';out.mkdir(parents=True,exist_ok=True)
    rp=out/'frontages-report.json';cp=out/'frontages-cases.json';sp=out/'frontages-seed.json'
    report=json.loads(rp.read_text()) if a.phase=='candidate' and rp.exists() else {
        'status':'running','checks':{},'runs':{},'failures':[],
        'method':'Genuine Playwright Chromium, ANGLE SwiftShader; original ordinary sports-car save schema staged offline via browser-road-clipping.stage then normal reload/Launch. Trusted keyboard W only during drive. Read-only diagnostics and pass-through WebGL camera observation; no runtime teleport, timers, clock, random, or scene modifications. External network requests blocked.',
        'penetrationScope':'Telemetry-exposed architectural solids, center plus 0.85m clearance and interpolated segment checks; streamed solids not exposed by diagnostics cannot be geometrically certified. Hull/HP/support monitored for all observed samples.',
        'viewport':{'width':a.width,'height':a.height}}
    report['harness']={'path':str(Path(__file__).resolve()),'sha256':sha(__file__), 'stagingHelperSHA256':sha(ROOT/'tests/browser-road-clipping.py')}
    def persist(): dump(rp,report)
    def check(name, ok, detail=None):
        report['checks'][name]={'passed':bool(ok),'detail':detail}
        if not ok and name not in report['failures']: report['failures'].append(name)
        persist()
    def launch(p):
        p.locator('#launch').click();p.wait_for_function('()=>window.lsDiagnostics?.().frames>=2',timeout=60000)
        p.locator('#home').wait_for(state='hidden')
    def settle(p):
        deadline=time.monotonic()+a.settle_timeout;last=None;stable=0
        while time.monotonic()<deadline:
            d=qa.diag(p);st=d['streaming'];v=qa.vehicle(d);pos=qa.xyz(d['position'])
            ready=st and st['loaded']>=st['target'] and not st['pending'] and not st['detailPending'] and not st['building'] and st['detailed']>0
            steady=v and math.hypot(v['vel'][0],v['vel'][2])<.01
            stable=stable+1 if ready and steady and last and math.dist(last,pos)<1e-5 else 0
            if stable>=4 and d['simTime']>=2:return d
            last=pos;p.wait_for_timeout(250)
        raise RuntimeError('Settle deadline: '+json.dumps(summary(qa.diag(p))))
    def shot(p,stem):
        path=out/(stem+'.png');p.screenshot(path=str(path),timeout=30000)
        return {'path':str(path),'sha256':sha(path)}
    try:
        if a.phase=='candidate' and report.get('cameraObserverVersion')!=2:
            raise RuntimeError('Baseline used legacy shadow-contaminated camera observer; rerun --phase both --wait-ready 0 after candidate readiness')
        report['cameraObserverVersion']=2
        if a.cases: cases=normalize(a.cases,'city')
        elif a.phase=='candidate' and cp.exists(): cases=json.loads(cp.read_text())
        else:
            deadline=time.monotonic()+min(a.wait_poses,300)
            while not all((a.work/f).exists() for f in ['cityviews.json','outerviews.json']) and time.monotonic()<deadline:
                print('Waiting for cityviews.json / outerviews.json (bounded)',flush=True);time.sleep(5)
            cases=[]
            for filename,district in [('cityviews.json','city'),('outerviews.json','outer')]:
                path=a.work/filename
                if path.exists():
                    cases.extend(normalize(path,district));report.setdefault('poseInputs',{})[filename]={'path':str(path),'sha256':sha(path)}
            if not cases: raise RuntimeError('Pose input deadline; publish road poses per qa-protocol.json then rerun')
        if len({c['name'] for c in cases}) != len(cases): raise ValueError('Duplicate pose names')
        if not any(c.get('driveMeters',0)>=50 for c in cases):
            cases.append({'name':'city-forward-road-drive','pos':[2.5,.18,24], 'yaw':math.pi,'pitch':.035,
                          'district':'city','vehicle':'v0','driveMeters':60,
                          'note':'Ordinary original spawn street lane, W south past bakery and toward new southern frontage. Side-facing showcase poses are not used as drive headings.'})
        if not a.cases and a.phase != 'candidate':
            cities=[c for c in cases if c['district']=='city' and not c.get('driveMeters',0)]
            outers=[c for c in cases if c['district']!='city' and not c.get('driveMeters',0)]
            drives=[c for c in cases if c.get('driveMeters',0)>=50]
            city=next((c for c in cities if c['name']=='first-block-new-shop'), cities[0] if cities else None)
            outer=next((c for c in outers if c.get('region')=='beach'), outers[0] if outers else None)
            cases=[c for c in [city,outer,drives[0] if drives else None] if c]
        dump(cp,cases);report['cases']=cases;persist()
        check('city scene supplied',any(c['district']=='city' for c in cases))
        check('outer road scene supplied',any(c['district']!='city' for c in cases))
        check('50m controlled drive supplied',any(c.get('driveMeters',0)>=50 for c in cases))
        executable=a.chromium or shutil.which('chromium') or shutil.which('chromium-browser')
        with sync_playwright() as pw:
            kwargs={'headless':True,'args':['--no-sandbox','--disable-dev-shm-usage','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']}
            if executable:kwargs['executable_path']=executable
            browser=pw.chromium.launch(**kwargs);report['browser']={'version':browser.version,'executable':executable or 'Playwright bundled Chromium'}
            phases=['baseline','candidate'] if a.phase=='both' else [a.phase]
            for phase in phases:
                if phase=='candidate':
                    deadline=time.monotonic()+min(a.wait_ready,300)
                    while not (a.work/'CANDIDATE_READY').exists() and time.monotonic()<deadline:
                        print('Baseline preserved; waiting for CANDIDATE_READY (bounded)',flush=True);time.sleep(10)
                    if not (a.work/'CANDIDATE_READY').exists():
                        report['status']='baseline-complete-awaiting-candidate';persist();browser.close();return 2
                url=a.baseline_url if phase=='baseline' else a.candidate_url
                if urlparse(url).hostname not in ('127.0.0.1','localhost','::1'):raise ValueError('Only local standalone URLs allowed')
                run={'url':url,'cases':{},'documents':[],'pageErrors':[],'consoleErrors':[],'blockedRequests':[]};report['runs'][phase]=run
                ctx=browser.new_context(viewport=report['viewport'],device_scale_factor=1)
                def route(r):
                    u=urlparse(r.request.url)
                    if u.scheme in ('data','blob','about') or u.hostname in ('localhost','127.0.0.1','::1'):r.continue_()
                    else:run['blockedRequests'].append(r.request.url);r.abort()
                ctx.route('**/*',route);ctx.add_init_script(OBSERVER)
                p=ctx.new_page();p.set_default_timeout(60000)
                p.on('pageerror',lambda e,r=run:r['pageErrors'].append(str(e)))
                p.on('console',lambda e,r=run:r['consoleErrors'].append(e.text) if e.type=='error' else None)
                def response(r,run=run):
                    if r.request.resource_type=='document':
                        run['documents'].append({'url':r.url,'status':r.status,'sha256':hashlib.sha256(r.body()).hexdigest()})
                p.on('response',response)
                for attempt in range(3):
                    try:p.goto(url,wait_until='load',timeout=45000);break
                    except Exception:
                        if attempt==2:raise
                        time.sleep(2)
                p.evaluate('()=>{localStorage.clear();sessionStorage.clear();localStorage.setItem("ls-sundown:settings",JSON.stringify({rendererVersion:2,quality:"low",muted:true}))}')
                p.reload(wait_until='load')
                if phase=='baseline':
                    launch(p);p.keyboard.press('Escape');p.locator('#setBtn').wait_for(state='visible')
                    seed=p.evaluate('(k)=>JSON.parse(localStorage.getItem(k))',qa.SAVE)
                    if not seed:raise RuntimeError('Normal launch/Escape did not save')
                    dump(sp,seed);report['seed']={'path':str(sp),'sha256':qa.digest(seed),'provenance':'Baseline fresh normal launch followed by trusted Escape normal save'}
                else:
                    seed=json.loads(sp.read_text());check('identical original save seed',qa.digest(seed)==report['seed']['sha256'])
                for c in cases:
                    name=c['name'];stem='frontages-'+phase+'-'+''.join(x if x.isalnum() or x in '-_' else '-' for x in name)
                    print('QA',phase,name,'save/reload',flush=True)
                    s=qa.stage(seed,c)
                    p.evaluate('([k,q,s])=>{let j=JSON.stringify(s);localStorage.setItem(k,j);sessionStorage.setItem(q,j)}',[qa.SAVE,qa.QUEUE,s])
                    p.reload(wait_until='load');launch(p);d=settle(p);bs=boxes(d)
                    entry={'pose':c,'stagedSaveSHA256':qa.digest(s),'stationary':summary(d),'streaming':d['streaming'],'camera':measure_camera(p),'stationaryImage':shot(p,stem+'-road'),'telemetrySolidCount':len(bs)}
                    run['cases'][name]=entry
                    check(phase+' '+name+' staged road pose',math.dist(qa.xyz(d['position'])[::2],c['pos'][::2])<.03 and abs(math.atan2(math.sin(d['motion']['yaw']-c['yaw']),math.cos(d['motion']['yaw']-c['yaw'])))<1e-5)
                    check(phase+' '+name+' supported healthy road',d['hp']==100 and qa.vehicle(d)['hull']==100 and abs(d['position']['y']-d['surface'])<.4 and not penetrations(qa.xyz(d['position']),bs),summary(d))
                    if phase=='candidate' and name in report['runs'].get('baseline',{}).get('cases',{}):
                        old=report['runs']['baseline']['cases'][name];oc=old['camera'];nc=entry['camera']
                        match=oc.get('position') and nc.get('position') and math.dist(oc['position'],nc['position'])<.03 and math.dist(oc['forward'],nc['forward'])<.0005
                        check(name+' same camera before/after',match,{'positionDelta':math.dist(oc['position'],nc['position']) if oc.get('position') and nc.get('position') else None})
                        check(name+' identical staged save',old['stagedSaveSHA256']==entry['stagedSaveSHA256'])
                    # Candidate drive only: snapshots remain identical starting poses.
                    target=c.get('driveMeters',0) if phase=='candidate' else 0
                    if target:
                        origin=qa.xyz(d['position']);samples=[summary(d)];start=time.monotonic();hits=[]
                        p.keyboard.down('w')
                        try:
                            while time.monotonic()-start<a.drive_timeout:
                                p.wait_for_timeout(120);d=qa.diag(p);cur=summary(d);samples.append(cur)
                                prev=qa.xyz(samples[-2]['position']);now=qa.xyz(cur['position']);bs=boxes(d)
                                steps=max(1,math.ceil(math.dist(prev,now)/.4))
                                for j in range(steps+1):
                                    pt=[prev[k]+(now[k]-prev[k])*j/steps for k in range(3)]
                                    if penetrations(pt,bs):hits.append({'sample':len(samples)-1,'position':pt})
                                if math.dist(origin,now)>=target:break
                        finally:p.keyboard.up('w')
                        final=qa.diag(p);dist=math.dist(origin,qa.xyz(final['position']))
                        keys=p.evaluate('()=>window.__roadQA.trustedKeys')
                        entry['drive']={'requestedMeters':target,'displacementMeters':dist,'wallSeconds':time.monotonic()-start,'key':'W','trustedKeyEvents':keys,'samples':samples,'penetrations':hits,'end':summary(final),'image':shot(p,stem+'-drive-end')}
                        check(phase+' '+name+' trusted 50m+ W drive',dist>=target and dist>=50 and len(keys)>=2 and all(k['isTrusted'] for k in keys),{'meters':dist,'keys':keys})
                        healthy=all(t['vehicle'] and t['vehicle']['id']=='v0' and t['vehicle']['type']=='sport' and t['hp']==100 and t['vehicle']['hull']==100 and not t['vehicle']['burn'] and not t['vehicle']['wreck'] and abs(t['position']['y']-t['surface'])<.4 for t in samples)
                        continuous=all(math.dist(qa.xyz(x['position']),qa.xyz(y['position']))<20 for x,y in zip(samples,samples[1:]))
                        check(phase+' '+name+' drive supported no damage penetration or discontinuity',healthy and continuous and not hits,{'minHP':min(t['hp'] for t in samples),'minHull':min(t['vehicle']['hull'] for t in samples),'maxSupportGap':max(abs(t['position']['y']-t['surface']) for t in samples),'penetrationCount':len(hits),'sampleCount':len(samples)})
                    persist()
                run['renderer']=p.evaluate('()=>{let c=document.querySelector("#game canvas"),g=c.getContext("webgl2")||c.getContext("webgl"),e=g.getExtension("WEBGL_debug_renderer_info");return {renderer:e?g.getParameter(e.UNMASKED_RENDERER_WEBGL):g.getParameter(g.RENDERER),contextLost:g.isContextLost()}}')
                check(phase+' immutable document',len({d['sha256'] for d in run['documents']})==1 and all(d['status']==200 for d in run['documents']),run['documents'])
                check(phase+' no errors or external dependencies',not run['pageErrors'] and not run['consoleErrors'] and not run['blockedRequests'],{k:run[k] for k in ['pageErrors','consoleErrors','blockedRequests']})
                check(phase+' healthy WebGL',not run['renderer']['contextLost'],run['renderer']);ctx.close()
            browser.close()
        report['status']='failed' if report['failures'] else 'baseline-complete' if a.phase=='baseline' else 'passed'
    except Exception:
        report['status']='failed';report['exception']=traceback.format_exc();print(report['exception'],flush=True)
    report['finishedAtUnix']=time.time();persist()
    print(json.dumps({'status':report['status'],'failures':report['failures'],'report':str(rp)}),flush=True)
    return 0 if report['status'] in ('passed','baseline-complete') else 1

if __name__=='__main__': raise SystemExit(main())

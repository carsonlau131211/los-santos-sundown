#!/usr/bin/env python3
"""Real Chromium physical highway/flight tests of BUILD 1.3.

Run ONLY after the integrator confirms the candidate is ready:
  python3 tests/browser-highway.py --candidate-ready
No product writes, imports in the browser, writable debug hooks, clock changes,
teleportation during a run, RNG replacement, or synthetic keyboard events.
Fixtures use the existing v1 localStorage save and the browser-impacts.py
sessionStorage queue AFTER pagehide autosave. All subsequent motion is real W,
Space, and F through Playwright and the production simulation.
--inspect-atlas imports src/atlas.js in Node only, without opening Chromium.
Full legacy and expedition snapshots, actual GL renderer, HTML hashes and
physical samples are kept in the JSON report. Software rendering is reported,
not described as RTX evidence. No full ring lap is claimed.
"""
import argparse
import copy
import hashlib
import json
import math
from pathlib import Path
import subprocess
import time
import traceback
import urllib.request
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
SAVE = 'ls-sundown:v1'
QUEUE = 'ls-highway-test:next-save'
INIT = """(() => { const key='ls-highway-test:next-save';
const queued=sessionStorage.getItem(key); if(queued) {
localStorage.setItem('ls-sundown:v1',queued); sessionStorage.removeItem(key); } })();"""


def require(ok, why):
    if not ok:
        raise AssertionError(why)


def xyz(v):
    if isinstance(v, (list, tuple)):
        return list(v[:3])
    return [v['x'], v.get('y', 0), v['z']]


def atlas():
    code = "import * as a from './src/atlas.js'; console.log(JSON.stringify(a));"
    return json.loads(subprocess.check_output(['node', '--input-type=module', '-e', code], cwd=ROOT, text=True))


def walk(value, path=''):
    if isinstance(value, dict):
        yield path, value
        for k, v in value.items():
            yield from walk(v, path+'.'+k)
    elif isinstance(value, list):
        yield path, value
        for i, v in enumerate(value):
            yield from walk(v, path+f'[{i}]')


def point(v):
    if isinstance(v, dict) and 'x' in v and 'z' in v:
        return xyz(v)
    if isinstance(v, list) and len(v) == 3 and all(isinstance(n, (int, float)) for n in v):
        return v
    return None


def find_segments(a, chunk):
    found = []
    roads = a.get('ROADS', [])
    # Ring chords are short by design. Start on the east ring and drive a
    # continuous straight keyboard tangent through the next actual chunk.
    ring = next((r for r in roads if r.get('route') == 'ring' and r.get('kind') == 'highway'), None)
    if ring:
        p = [ring['ax'], ring['ay'], ring['az']]
        q = [ring['bx'], ring['by'], ring['bz']]
        found.append({'path': 'ROADS.ring', 'index': 0, 'a': p, 'b': q,
                      'length': math.dist(p,q), 'elevated': True, 'grade': 0,
                      'physicalRunLength': 280, 'sourceSegments': [ring]})
        return found
    for path, v in walk(a):
        if not isinstance(v, list) or not any(k in path.lower() for k in ('road', 'freeway', 'highway', 'ring', 'ramp', 'bridge')):
            continue
        pts = [point(p) for p in v]
        if len(pts) < 2 or not all(p is not None for p in pts):
            continue
        for i, (p, q) in enumerate(zip(pts, pts[1:])):
            length = math.hypot(q[0]-p[0], q[2]-p[2])
            if length < chunk*1.1:
                continue
            found.append({'path': path, 'index': i, 'a': p, 'b': q, 'length': length,
                          'elevated': min(p[1], q[1]) > 2, 'grade': abs(q[1]-p[1])/length})
    return sorted(found, key=lambda s: (s['elevated'], -s['grade'], s['length']), reverse=True)


def fixture(base, pos, yaw, vehicle=None, vehicle_pos=None):
    value = copy.deepcopy(base)
    value.update(version=1, hero=0, skill=0)
    value['stats'][0].update(hp=100, cool=0)
    m = value['motion']
    # True legacy motion form: only top-level active player/vehicle fields.
    m.pop('heroes', None)
    m.update(version=1, pos=pos, yaw=yaw, pitch=.035, hero=0,
             vehicle=vehicle, speed=0)
    for v in m['vehicles']:
        # Preserve the population and types; stop other saved AI traffic rather
        # than removing, injecting, or parking cars on an unverified terrain.
        v.update(ai=False, vel=[0, 0, 0], speed=0)
        if v['id'] == vehicle or (vehicle is None and vehicle_pos and v['id'] == vehicle_pos[0]):
            vp = pos if vehicle else vehicle_pos[1]
            v.update(pos=vp, yaw=yaw, rotation=[0, yaw, 0], hull=100, burn=0,
                     wreck=False, crashLock=0, yawRate=0)
    return value


class Run:
    def __init__(self, browser, args, report):
        self.args, self.report = args, report
        self.context = browser.new_context(viewport={'width': 640, 'height': 360}, device_scale_factor=1)
        self.context.add_init_script(INIT)
        self.page = self.context.new_page()
        self.page.set_default_timeout(25000)
        report.update(pageErrors=[], consoleErrors=[], networkErrors=[], testedDocuments=[], snapshots={})
        self.page.on('pageerror', lambda e: report['pageErrors'].append(str(e)))
        self.page.on('console', lambda m: report['consoleErrors'].append(m.text) if m.type == 'error' else None)
        self.page.on('requestfailed', lambda r: report['networkErrors'].append({'url': r.url, 'failure': r.failure}))
        self.page.on('response', self.response)

    def response(self, r):
        if r.status >= 400:
            self.report['networkErrors'].append({'url': r.url, 'status': r.status})
        if r.request.resource_type == 'document' and r.status == 200:
            body = r.body()
            self.report['testedDocuments'].append({'url': r.url, 'sha256': hashlib.sha256(body).hexdigest(), 'bytes': len(body)})

    def diag(self):
        return self.page.evaluate('() => ({legacy:window.lsDiagnostics(), expedition:window.lsExpedition()})')

    def start(self):
        self.page.locator('#launch').click()
        self.page.wait_for_function('() => typeof window.lsDiagnostics === "function" && typeof window.lsExpedition === "function" && window.lsExpedition().frames > 0')
        self.page.locator('#home').wait_for(state='hidden')
        return self.diag()

    def home(self):
        self.page.goto(self.args.url, wait_until='load')
        require('BUILD 1.3' in self.page.content(), 'Actual built document does not contain BUILD 1.3')
        self.page.evaluate('() => {localStorage.clear(); sessionStorage.clear(); localStorage.setItem("ls-sundown:settings",JSON.stringify({quality:"low",muted:true}));}')
        self.page.reload(wait_until='load')
        d = self.start()
        self.report['renderer'] = self.page.evaluate('''() => { const c=document.querySelector('#game canvas'), gl=c.getContext('webgl2')||c.getContext('webgl'); const e=gl.getExtension('WEBGL_debug_renderer_info'); return {unmaskedRenderer:e?gl.getParameter(e.UNMASKED_RENDERER_WEBGL):null, unmaskedVendor:e?gl.getParameter(e.UNMASKED_VENDOR_WEBGL):null,renderer:gl.getParameter(gl.RENDERER),vendor:gl.getParameter(gl.VENDOR),version:gl.getParameter(gl.VERSION),contextLost:gl.isContextLost()}; }''')
        require(self.report['renderer']['unmaskedRenderer'], 'Actual unmasked renderer unavailable')
        return d

    def saved(self):
        self.page.keyboard.press('Escape')
        self.page.locator('#setBtn').wait_for(state='visible')
        saved = self.page.evaluate('(k) => JSON.parse(localStorage.getItem(k))', SAVE)
        require(saved['version'] == 1, 'Save is not original v1 format')
        return saved

    def load(self, value):
        self.page.evaluate('([k,q,v]) => {const s=JSON.stringify(v); localStorage.setItem(k,s); sessionStorage.setItem(q,s);}', [SAVE, QUEUE, value])
        self.page.reload(wait_until='load')
        return self.start()

    def snapshot(self, label, d=None):
        d = d or self.diag()
        legacy = copy.deepcopy(d['legacy'])
        # Full motion state includes every vehicle type and all parachutes;
        # huge repetitive solid/people/node arrays are intentionally compacted.
        for key in ('solids', 'street', 'action', 'traffic'):
            v = legacy.get(key)
            if isinstance(v, list):
                legacy[key] = {'count': len(v), 'sample': v[:3]}
            elif isinstance(v, dict):
                legacy[key] = {k: ({'count': len(x), 'sample': x[:2]} if isinstance(x,list) else x) for k,x in v.items()}
        self.report['snapshots'][label] = {'legacy': legacy, 'expedition': d['expedition']}
        path = Path(self.args.images)/('highway-'+label+'.png')
        if self.args.screenshots:
            try:
                self.page.screenshot(path=str(path),timeout=5000)
                self.report.setdefault('images', []).append(str(path))
            except Exception as exc:
                self.report.setdefault('screenshotWarnings',[]).append({'label':label,'message':str(exc)})
        return d

    def held(self, label, keys, seconds, stop=None):
        samples = []
        observed_events={}
        start = time.monotonic()
        sim_start=self.diag()['expedition']['simTime']
        for k in keys:
            self.page.keyboard.down(k)
        try:
            while True:
                wall = time.monotonic()-start
                d = self.diag()
                e, l = d['expedition'], d['legacy']
                for event in l.get('events',[]):
                    observed_events[event.get('seq',len(observed_events))]=event
                e.pop('landmarks',None)  # Full layout remains in snapshots.
                samples.append({'wallSeconds': wall, 'expedition': e,
                                'vehicle': next((v for v in l['motion']['vehicles'] if v['id']==l['motion'].get('vehicle')), None),
                                'heroes': l['motion'].get('heroes'), 'eventSeqs': [x.get('seq') for x in l.get('events',[])]})
                if stop and stop(d, samples):
                    break
                if e['simTime']-sim_start >= seconds or wall>=max(120,seconds*15):
                    break
                self.page.wait_for_timeout(150)
        finally:
            for k in keys:
                self.page.keyboard.up(k)
        self.report[label] = {'keysHeldContinuously': keys, 'samples': samples,
                              'wallSeconds': time.monotonic()-start,
                              'simSeconds':samples[-1]['expedition']['simTime']-sim_start,
                              'observedEvents':list(observed_events.values())}
        print(label,self.report[label]['simSeconds'],'simulation seconds',flush=True)
        self.snapshot(label+'-end')
        return samples


def drive(run, base, a, chunk):
    candidates = find_segments(a, chunk)
    require(candidates, 'No importable long highway segment found; inspect atlas contract')
    seg = candidates[0]
    require(seg['elevated'], 'Longest candidate is not elevated')
    p, q = seg['a'], seg['b']
    length = seg['length']
    dx, dz = (q[0]-p[0])/length, (q[2]-p[2])/length
    offset = min(45, length*.08)
    pos = [p[0]+dx*offset, p[1]+(q[1]-p[1])*offset/length+.18, p[2]+dz*offset]
    # Correct travel-side lane, well clear of the opposing centerline stream.
    pos[0] -= dz*7
    pos[2] += dx*7
    yaw = math.atan2(-dx, -dz)
    run.report['selectedHighway'] = seg
    d = run.load(fixture(base, pos, yaw, 'v0'))
    run.snapshot('legacy-v0-highway-start', d)
    start = xyz(d['expedition']['position'])
    def completed(d, samples):
        current = xyz(d['expedition']['position'])
        return math.dist(start, current) > seg.get('physicalRunLength', min(length-offset-60, chunk*2.2))
    # Hold W continuously while physically applying the ordinary handbrake.
    # This bounds the road test below 35m/s without modifying vehicle state.
    samples = run.held('drive', ['w','Space'], run.args.drive_seconds, completed)
    coords = [xyz(s['expedition']['position']) for s in samples]
    cells = {(math.floor(p[0]/chunk), math.floor(p[2]/chunk)) for p in coords}
    sim0, sim1 = samples[0]['expedition']['simTime'], samples[-1]['expedition']['simTime']
    run.report['drive']['summary'] = {'chunkSize': chunk, 'geometricChunkCells': sorted(cells),
        'distance': math.dist(coords[0], coords[-1]), 'simSeconds': sim1-sim0,
        'frameDelta': samples[-1]['expedition']['frames']-samples[0]['expedition']['frames'],
        'hullStart': samples[0]['vehicle']['hull'] if samples[0]['vehicle'] else None,
        'hullEnd': samples[-1]['vehicle']['hull'] if samples[-1]['vehicle'] else None,
        'minimumY': min(p[1] for p in coords)}
    ring_errors=[]
    for ok,why in [(len(cells)>=2,'W drive did not cross a chunk boundary'),
        (math.dist(coords[0],coords[-1])>min(chunk*.6,seg['physicalRunLength']*.9),'Insufficient physical freeway displacement'),
        (all(s['vehicle'] and s['vehicle']['id']=='v0' for s in samples),'Legacy v0 occupancy lost'),
        (min(p[1] for p in coords)>2,'Car left elevated highway'),
        (bool(samples[-1]['vehicle']) and samples[-1]['vehicle']['hull']>=95,'Highway drive damaged the vehicle')]:
        if not ok: ring_errors.append(why)
    run.report['drive']['assertionFailures']=ring_errors
    # The express flyover is a genuine 1km straight deck through several
    # streamed chunks; the local road remains 20m below at their crossing.
    for label, pos, yaw, seconds, target in [
        ('straight-flyover', [1500,38,-1220], math.pi, 40, 740),
        ('lower-grade-crossing', [1200,18,-794], -math.pi/2, 22, 470),  # eastbound lane, not central bridge pier
        ('interchange-ramp', [1800,18,-800], math.atan2(-200,-500), 28, 430)]:
        run.load(fixture(base,pos,yaw,'v0'))
        run.snapshot(label+'-start')
        samples=run.held(label,['w'],seconds,lambda d,s: math.dist(pos,xyz(d['expedition']['position']))>target)
        e=[s['expedition'] for s in samples]
        summary={'distance':math.dist(xyz(e[0]['position']),xyz(e[-1]['position'])),
                 'startY':xyz(e[0]['position'])[1],'endY':xyz(e[-1]['position'])[1],
                 'hullEnd':samples[-1]['vehicle']['hull'],
                 'minTerrainClearance':min(xyz(x['position'])[1]-x['ground'] for x in e),
                 'streamCenters':list(dict.fromkeys(str(x['streaming']['center']) for x in e))}
        run.report[label]['summary']=summary
        if summary['distance']<=target*.9: ring_errors.append(label+' failed sustained physical movement')
        if summary['hullEnd']<95: ring_errors.append(label+' collision damaged hull')
        if label=='straight-flyover':
            if abs(summary['endY']-38)>=1: ring_errors.append('Flyover snapped to lower terrain')
            if len(summary['streamCenters'])<2: ring_errors.append('Flyover did not cross an actual streamed chunk')
        if label=='lower-grade-crossing':
            if abs(summary['endY']-18)>=1: ring_errors.append('Lower road snapped onto overpass')
        if label=='interchange-ramp':
            if summary['endY']<=30: ring_errors.append('Ramp failed physical uphill grade')
    require(not ring_errors,'; '.join(ring_errors))


def flight(run, base):
    air = next((v for kind in ('airliner','stunt','jet') for v in base['motion']['vehicles'] if v['type']==kind), None)
    require(air is not None, 'No actual aircraft in full save population')
    # Hero is staged beside the actual parked aircraft. F is the only boarding.
    vp = list(air['pos'])
    pos = [vp[0]+3.6, vp[1], vp[2]]
    d = run.load(fixture(base, pos, air['yaw']))
    run.snapshot('airfield-on-foot', d)
    run.page.keyboard.press('f')
    run.page.wait_for_function('(id)=>window.lsDiagnostics().motion.vehicle===id', arg=air['id'])
    run.snapshot('airfield-boarded')
    samples = run.held('flight', ['w', 'Space'], run.args.flight_seconds)
    coords = [xyz(s['expedition']['position']) for s in samples]
    run.report['flight']['summary'] = {'aircraft': air['id'], 'type': air['type'],
        'distance': math.dist(coords[0], coords[-1]), 'altitudeGain': coords[-1][1]-coords[0][1]}
    require(math.dist(coords[0], coords[-1]) > 100, 'No sustained remote flight')
    require(coords[-1][1]-coords[0][1] > 30, 'Aircraft did not climb physically')
    run.page.keyboard.press('f')
    samples = run.held('flight-exit-parachute', ['w', 'Space'], 8)
    require(any(any(h.get('parachute') for h in s.get('heroes') or []) for s in samples), 'Physical airborne F exit did not deploy a parachute')


def summit(run,base,a):
    s=next(p for p in a['POIS'] if p['id']=='summit')
    # Saved start is supported on the real summit platform, not suspended.
    # The separate RC3 report preserves the blocked southern staircase.
    code=f"import {{groundAt}} from './src/atlas.js'; console.log(groundAt({s['x']},{s['z']+107}));"
    y=float(subprocess.check_output(['node','--input-type=module','-e',code],cwd=ROOT,text=True))
    run.load(fixture(base,[s['x'],1200,s['z']-30],0))
    run.snapshot('summit-grounded-approach')
    run.held('summit-walk-to-ledge',['w','Shift'],35,
             lambda d,samples:xyz(d['expedition']['position'])[2]<s['z']-83)
    before=run.diag()
    run.snapshot('summit-ledge-before-jump',before)
    require(xyz(before['expedition']['position'])[2]<s['z']-78,'Summit approach failed to reach actual ledge')
    samples=run.held('summit-jump',['Space','w','Shift'],7)
    coords=[xyz(x['expedition']['position']) for x in samples]
    run.report['summit-jump']['summary']={'jumpRise':max(p[1] for p in coords)-xyz(before['expedition']['position'])[1],
        'distance':math.dist(coords[0],coords[-1]),
        'parachuteObserved':any(any(h.get('parachute') for h in x.get('heroes') or []) for x in samples)}
    ledge_chute=run.report['summit-jump']['summary']['parachuteObserved']
    # The relocated cable-house terrace uses its actual walkable deck height.
    # Stage a grounded save on that supported deck, jump off through keyboard.
    deck=before['expedition']['landmarks']['terrace']
    terrace=[deck['x'],deck['y'],deck['z']]
    run.load(fixture(base,terrace,0))
    d=run.snapshot('summit-terrace-supported-start')
    require(abs(xyz(d['expedition']['position'])[1]-d['expedition']['surface'])<.5,'Terrace fixture not supported on actual surface')
    samples=run.held('summit-terrace-jump',['w','Space'],8)
    terrace_chute=any(any(h.get('parachute') for h in x.get('heroes') or []) for x in samples)
    run.report['summit-terrace-jump']['parachuteObserved']=terrace_chute
    require(terrace_chute,'Physical summit terrace jump did not deploy parachute')
    require(ledge_chute,'Summit marked jump ledge stalled near z=-5038.25; no parachute observed')


def lower_lane(run,base):
    pos=[1200,18,-794]
    run.load(fixture(base,pos,-math.pi/2,'v0'))
    run.snapshot('lower-road-lane-start')
    samples=run.held('lower-road-lane',['w'],25,
                     lambda d,s:xyz(d['expedition']['position'])[0]>1670)
    end=samples[-1]['expedition']
    run.report['lower-road-lane']['summary']={'position':end['position'],
        'hull':samples[-1]['vehicle']['hull'] if samples[-1]['vehicle'] else None,
        'ground':end['ground'],'surface':end['surface']}
    require(xyz(end['position'])[0]>1600,'Proper-lane lower-road drive blocked under flyover')
    require(abs(xyz(end['position'])[1]-18)<1,'Proper-lane lower road snapped to upper flyover')
    require(samples[-1]['vehicle'] and samples[-1]['vehicle']['hull']>=95,'Proper-lane lower-road hull damage')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--candidate-ready', action='store_true')
    parser.add_argument('--inspect-atlas', action='store_true')
    parser.add_argument('--url', default='http://localhost:8174/index.html?telemetry=1')
    parser.add_argument('--output', default='/tmp/ls12/evidence/highway.json')
    parser.add_argument('--images', default='/tmp/ls12/evidence/highway-drive')
    parser.add_argument('--screenshots',action='store_true',help='Best-effort only; screenshot failures never fail physics')
    parser.add_argument('--chunk-size', type=float, default=1000)
    parser.add_argument('--drive-seconds', type=float, default=55)
    parser.add_argument('--flight-seconds', type=float, default=25)
    parser.add_argument('--case', choices=['all','drive','flight','summit','lower-lane'], default='all')
    args = parser.parse_args()
    if args.inspect_atlas:
        print(json.dumps(atlas(), indent=2)); return 0
    require(args.candidate_ready, 'Browser run refused: pass --candidate-ready only after parent confirmation')
    html = urllib.request.urlopen(args.url).read()
    require(b'BUILD 1.3' in html, 'Browser run refused: served build is not BUILD 1.3')
    a = atlas()
    report = {'method': 'Real Chromium keyboard + original v1 save/reload; read-only diagnostics; no runtime relocation or altered clock',
              'status': 'running', 'failures': [], 'atlas': {k:({'count':len(v),'sample':v[:3]} if k=='ROADS' else v) for k,v in a.items()},
              'buildingHash': hashlib.sha256(html).hexdigest(), 'startedAt': time.time()}
    old = {str(p.relative_to(ROOT)): hashlib.sha256(p.read_bytes()).hexdigest()
           for p in (ROOT/'tests').glob('*') if p.suffix in ('.py','.mjs') and p.name != Path(__file__).name}
    Path(args.images).mkdir(parents=True, exist_ok=True)
    Path(args.output).parent.mkdir(parents=True, exist_ok=True)
    try:
        with sync_playwright() as pw:
            browser = pw.chromium.launch(executable_path='/usr/bin/chromium', headless=True,
                args=['--no-sandbox','--disable-dev-shm-usage','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader'])
            run = Run(browser, args, report)
            initial = run.home()
            run.snapshot('initial-all-vehicle-types', initial)
            report['vehicleTypes'] = sorted({v['type'] for v in initial['legacy']['motion']['vehicles']})
            base = run.saved()
            report['legacySaveFixtureSourceVersion'] = base['version']
            for name, fn in [('drive', lambda: drive(run, base, a, args.chunk_size)), ('flight', lambda: flight(run, base)), ('summit',lambda:summit(run,base,a)),('lower-lane',lambda:lower_lane(run,base))]:
                if args.case != name and (args.case!='all' or name=='lower-lane'):
                    continue
                try:
                    fn()
                    report.setdefault('caseResults', {})[name] = 'passed'
                except Exception as exc:
                    report['failures'].append({'case': name, 'message': str(exc), 'traceback': traceback.format_exc()})
                    report.setdefault('caseResults', {})[name] = 'failed'
                    try: run.snapshot(name+'-failure')
                    except Exception: pass
                Path(args.output).write_text(json.dumps(report, indent=2)+'\n')
            require(not report['pageErrors'], 'Game page errors')
            require(not report['consoleErrors'], 'Game console errors')
            browser.close()
    except Exception as exc:
        report['failures'].append({'case': 'infrastructure', 'message': str(exc), 'traceback': traceback.format_exc()})
    report['oldTestsUnmodified'] = {name: hashlib.sha256((ROOT/name).read_bytes()).hexdigest()==sha for name, sha in old.items()}
    report['oldTestHashes'] = old
    report['status'] = 'failed' if report['failures'] else 'passed'
    report['finishedAt'] = time.time()
    Path(args.output).write_text(json.dumps(report, indent=2)+'\n')
    print(json.dumps({'status': report['status'], 'failures': [f['message'] for f in report['failures']], 'output': args.output}))
    return int(bool(report['failures']))

if __name__ == '__main__':
    raise SystemExit(main())

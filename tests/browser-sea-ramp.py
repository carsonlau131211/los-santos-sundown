#!/usr/bin/env python3
"""Drive the complete mainland sea-bridge ramp using a normal v1 save and trusted W.
Waits for /tmp/ls132/CANDIDATE_READY and route.json. No runtime game writes,
teleports, clock overrides, synthetic keyboard events, or shortened route.
Optional --start X Y Z --toe X Y Z override route parsing, never route length.
"""
import argparse
import copy
import hashlib
import json
import math
import time
import traceback
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
SAVE = 'ls-sundown:v1'
OBSERVER = r"""(()=>{
 const q=sessionStorage.getItem('sea-ramp-start');
 if(q){localStorage.setItem('ls-sundown:v1',q);sessionStorage.removeItem('sea-ramp-start');}
 window.__seaQA={keys:[],samples:[],contextLost:0};
 for(const type of ['keydown','keyup'])addEventListener(type,e=>{
  if(['KeyW','KeyA','KeyD'].includes(e.code))__seaQA.keys.push({type,code:e.code,isTrusted:e.isTrusted,wallMs:performance.now()});
 },true);
 addEventListener('webglcontextlost',()=>__seaQA.contextLost++,true);
 function observe(){
  if(window.lsExpedition){const d=lsExpedition();if(d.frames!==__seaQA.lastFrame&&d.frames>0){
   __seaQA.lastFrame=d.frames;
   __seaQA.samples.push({frame:d.frames,simTime:d.simTime,wallMs:performance.now(),position:d.position,surface:d.surface,ground:d.ground,hp:d.hp});
  }}
  requestAnimationFrame(observe);
 }
 requestAnimationFrame(observe);
})();"""

def digest(data):
    return hashlib.sha256(data).hexdigest()

def vector(value):
    if isinstance(value, list) and len(value) == 3:
        return [float(v) for v in value]
    if isinstance(value, dict) and all(k in value for k in ('x', 'y', 'z')):
        return [float(value[k]) for k in ('x', 'y', 'z')]
    return None

def find_vector(route, names):
    for name in names:
        if name in route:
            result = vector(route[name])
            if result:
                return result
    return None

def stage(seed, pos, yaw):
    s = copy.deepcopy(seed)
    active = s['hero']
    s['stats'][active].update(hp=100, cool=0)
    s.update(skill=0, waypoint=None)
    m = s['motion']
    m.update(pos=pos, yaw=yaw, pitch=.035, vehicle='v0', speed=0)
    for i, h in enumerate(m.get('heroes', [])):
        h['vehicle'] = None
        if i == active:
            h.update(pos=pos, yaw=yaw, pitch=.035, vehicle='v0', vel=[0, 0, 0], parachute=False, falling=0)
    v = next(v for v in m['vehicles'] if v['id'] == 'v0')
    v.update(pos=pos, yaw=yaw, rotation=[0, yaw, 0], vel=[0, 0, 0], speed=0,
             ai=False, hull=100, burn=0, wreck=False, crashLock=0, yawRate=0)
    return s

def compact(d):
    m = d['motion']
    v = next((v for v in m['vehicles'] if v['id'] == m['vehicle']), None)
    return {k: d.get(k) for k in ('position', 'surface', 'ground', 'hp', 'frames', 'simTime', 'options', 'streaming', 'perf', 'events')} | {'vehicle': v, 'activeVehicle': m['vehicle'], 'yaw': m['yaw']}

def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--url', default='http://127.0.0.1:8192/index.html?telemetry=1')
    ap.add_argument('--work', type=Path, default=Path('/tmp/ls132'))
    ap.add_argument('--seed', type=Path, default=ROOT/'tests/evidence/1.3.1/seed.json')
    ap.add_argument('--start', type=float, nargs=3)
    ap.add_argument('--toe', type=float, nargs=3)
    ap.add_argument('--lane-z', type=float, default=10494)
    ap.add_argument('--wait-ready', type=float, default=900)
    ap.add_argument('--drive-timeout', type=float, default=720)
    ap.add_argument('--width', type=int, default=480)
    ap.add_argument('--height', type=int, default=300)
    args = ap.parse_args()
    out = args.work/'evidence'
    out.mkdir(parents=True, exist_ok=True)
    report_path = out/'sea-ramp-report.json'
    report = {'status': 'waiting', 'method': 'Normal genuine v1 seed staged on public ground BEFORE toe, save/reload setup only; then continuous trusted Playwright W in installed Chromium ANGLE SwiftShader; unchanged production simulation clock; per-rendered-frame read-only telemetry. No game setters or teleports after launch.', 'url': args.url, 'viewport': [args.width, args.height], 'checks': {}, 'failures': [], 'consoleErrors': [], 'pageErrors': [], 'documents': [], 'screenshots': {}, 'motionSamples': []}
    def persist():
        report_path.write_text(json.dumps(report, indent=2)+'\n')
    def check(name, ok, detail=None):
        report['checks'][name] = {'passed': bool(ok), 'detail': detail}
        if not ok and name not in report['failures']:
            report['failures'].append(name)
        persist()
    def screenshot(page, name):
        path = out/('sea-ramp-'+name+'.png')
        page.screenshot(path=str(path), timeout=60000)
        report['screenshots'][name] = str(path)
        persist()
    page = None
    try:
        persist()
        deadline = time.monotonic()+args.wait_ready
        while not all((args.work/f).exists() for f in ('CANDIDATE_READY', 'route.json')):
            if time.monotonic() > deadline:
                raise RuntimeError('Readiness deadline: need CANDIDATE_READY and route.json')
            print('Waiting for frozen candidate and atlas route', flush=True)
            time.sleep(5)
        route = json.loads((args.work/'route.json').read_text())
        report['route'] = route
        report['candidateReady'] = (args.work/'CANDIDATE_READY').read_text()
        toe = args.toe or find_vector(route, ('toe', 'rampToe', 'mainlandToe', 'groundToe', 'entry'))
        start = args.start or find_vector(route, ('start', 'startPos', 'spawn', 'groundStart', 'approachStart', 'publicGroundLeadIn'))
        if toe is None:
            raise RuntimeError('route.json needs explicit toe [x,y,z] (or --toe); refusing guessed mid-ramp start')
        if start is None:
            start = [toe[0]+20, toe[1]+.18, args.lane_z]
        diagonal = bool(route.get('mainLine'))
        if args.start is None and diagonal:
            # Ground highway lane 20m before the mouth, not the ramp/bridge.
            start = [toe[0]-8, toe[1], toe[2]-20]
        elif args.start is None:
            start[2] = args.lane_z
        lane = args.lane_z
        check('start is at least 12m before actual toe', math.hypot(start[0]-toe[0], start[2]-toe[2]) >= 12 and (start[2] < toe[2] if diagonal else start[0] > toe[0]), {'start': start, 'toe': toe})
        check('lane avoids bridge center median and outer edge', 3 <= abs(lane-10500) <= 9, lane)
        if report['failures']:
            raise RuntimeError('Invalid test staging')
        yaw = route.get('publicGroundLeadIn', {}).get('yaw', math.pi/2) if diagonal else math.pi/2
        if diagonal and args.start is None:
            yaw = math.atan2(5.528552, -24.000769)
        staged = stage(json.loads(args.seed.read_text()), start, yaw)
        centerline = []
        if diagonal:
            a, b = route['mainLine']
            for i in range(65):
                t = i/64
                centerline.append([a['x']+(b['x']-a['x'])*t, a['z']+(b['z']-a['z'])*t])
            c = route['crest']
            c1 = [b['x']-120, b['z']+120*(b['z']-a['z'])/(a['x']-b['x'])]
            c2 = [c['x']+160, c['z']]
            for i in range(1, 41):
                t = i/40
                u = 1-t
                centerline.append([u**3*b['x']+3*u*u*t*c1[0]+3*u*t*t*c2[0]+t**3*c['x'], u**3*b['z']+3*u*u*t*c1[1]+3*u*t*t*c2[1]+t**3*c['z']])
            if route.get('points'):
                centerline = [[p['x'], p['z']] for p in route['points']]
            centerline.extend([[-4800, 10500], [-4920, 10500]])
            # Remove duplicate endpoint before computing lane normals.
            centerline = [p for i, p in enumerate(centerline) if i == 0 or p != centerline[i-1]]
            follow = [[start[0], start[2]]]
            for i, p in enumerate(centerline):
                q = centerline[min(i+1, len(centerline)-1)] if i+1 < len(centerline) else [p[0]-1, p[1]]
                dx, dz = q[0]-p[0], q[1]-p[1]
                length = math.hypot(dx, dz)
                offset = lane-10500
                follow.append([p[0]+offset*dz/length, p[1]-offset*dx/length])
        else:
            follow = [[start[0], start[2]], [-4920, lane]]
        report['followWaypoints'] = follow
        staged_path = out/'sea-ramp-staged-save.json'
        staged_path.write_text(json.dumps(staged, indent=2)+'\n')
        report['seed'] = {'path': str(args.seed), 'sha256': digest(args.seed.read_bytes()), 'stagedPath': str(staged_path), 'stagedSha256': digest(staged_path.read_bytes())}
        report['status'] = 'running'
        with sync_playwright() as pw:
            browser = pw.chromium.launch(executable_path='/usr/bin/chromium', headless=True, args=['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'])
            context = browser.new_context(viewport={'width': args.width, 'height': args.height}, device_scale_factor=1)
            context.add_init_script(OBSERVER)
            page = context.new_page()
            page.set_default_timeout(120000)
            page.on('pageerror', lambda e: report['pageErrors'].append(str(e)))
            page.on('console', lambda e: report['consoleErrors'].append(e.text) if e.type == 'error' else None)
            def response(r):
                if r.request.resource_type == 'document' and r.status == 200:
                    data = r.body()
                    report['documents'].append({'url': r.url, 'sha256': digest(data), 'bytes': len(data)})
            page.on('response', response)
            page.goto(args.url, wait_until='load')
            page.evaluate('s=>{localStorage.setItem("ls-sundown:settings",JSON.stringify({rendererVersion:2,quality:"low",muted:true,touch:false}));sessionStorage.setItem("sea-ramp-start",JSON.stringify(s))}', staged)
            page.reload(wait_until='load')
            page.locator('#launch').click()
            page.wait_for_function('()=>window.lsExpedition?.().frames>=12')
            page.wait_for_function('()=>{const s=lsExpedition().streaming;return s&&s.loaded===s.target&&!s.pending&&!s.detailPending&&!s.building}')
            diag = lambda: page.evaluate('()=>{let d=lsDiagnostics(),m=d.motion,v=m.vehicles.find(v=>v.id===m.vehicle),r={};for(let k of ["position","surface","ground","hp","frames","simTime","options","streaming","perf","events"])r[k]=d[k];return {...r,vehicle:v,activeVehicle:m.vehicle,yaw:m.yaw}}')
            initial = diag()
            report['initial'] = initial
            report['renderer'] = page.evaluate('()=>{let g=document.querySelector("#game canvas").getContext("webgl2"),e=g.getExtension("WEBGL_debug_renderer_info");return {renderer:e?g.getParameter(e.UNMASKED_RENDERER_WEBGL):g.getParameter(g.RENDERER),contextLost:g.isContextLost(),buffer:[g.drawingBufferWidth,g.drawingBufferHeight]}}')
            check('SwiftShader active and radius 1', 'SwiftShader' in report['renderer']['renderer'] and initial['options']['radius'] == 1, report['renderer'])
            check('normal car loaded on exact ground approach', initial['activeVehicle'] == 'v0' and math.hypot(initial['position']['x']-start[0], initial['position']['z']-start[2]) < .1 and abs(initial['position']['y']-start[1]) < .7 and abs(initial['position']['y']-initial['surface']) < .6 and initial['position']['y'] < 64, initial['position'])
            screenshot(page, 'ground-before-toe')
            drive_start = time.monotonic()
            print('Starting full W route', initial['position'], 'toe', toe, 'target x <= -4855', flush=True)
            captured_toe = captured_slope = False
            held = {'w'}
            segment = 0
            page.keyboard.down('w')
            try:
                while time.monotonic()-drive_start < args.drive_timeout:
                    d = diag()
                    report['motionSamples'].append(d | {'wallSeconds': time.monotonic()-drive_start})
                    p = d['position']
                    if not captured_toe and math.hypot(p['x']-toe[0], p['z']-toe[2]) < 22:
                        screenshot(page, 'toe')
                        captured_toe = True
                    if not captured_slope and p['x'] < toe[0]-150 and toe[1]+2 < p['y'] < 62:
                        screenshot(page, 'slope')
                        captured_slope = True
                    if len(report['motionSamples']) % 10 == 0:
                        print('W progress', round(time.monotonic()-drive_start, 1), p, 'sim', round(d['simTime'], 2), flush=True)
                        obs = page.evaluate('()=>window.__seaQA')
                        (out/'sea-ramp-frame-samples.json').write_text(json.dumps(obs['samples'], indent=2)+'\n')
                        report['trustedKeys'] = obs['keys']
                        report['contextLostEvents'] = obs['contextLost']
                        persist()
                    if d['activeVehicle'] != 'v0' or d['hp'] <= 0 or p['x'] > start[0]+20 or (p['x'] < -4660 and abs(p['z']-lane) > 3):
                        raise RuntimeError('Car lost, respawn, or unsafe lane departure: '+json.dumps(p))
                    if p['x'] <= -4855 and abs(p['y']-65.18) < .8:
                        break
                    if diagonal:
                        # Project onto the nearby route, then pure-pursuit a point 16m ahead.
                        best = None
                        for j in range(max(0, segment-2), min(len(follow)-1, segment+10)):
                            a, b = follow[j], follow[j+1]
                            dx, dz = b[0]-a[0], b[1]-a[1]
                            t = max(0, min(1, ((p['x']-a[0])*dx+(p['z']-a[1])*dz)/(dx*dx+dz*dz)))
                            q = [a[0]+t*dx, a[1]+t*dz]
                            dist = math.hypot(p['x']-q[0], p['z']-q[1])
                            if best is None or dist < best[0]:
                                best = (dist, j, q)
                        route_gap, segment, target = best
                        if route_gap > 12:
                            raise RuntimeError('Left public ramp corridor: '+str(route_gap))
                        remaining = 26.0
                        for j in range(segment, len(follow)-1):
                            b = follow[j+1]
                            distance = math.hypot(b[0]-target[0], b[1]-target[1])
                            if distance >= remaining:
                                target = [target[0]+remaining*(b[0]-target[0])/distance, target[1]+remaining*(b[1]-target[1])/distance]
                                break
                            remaining -= distance
                            target = b
                        desired = math.atan2(-(target[0]-p['x']), -(target[1]-p['z']))
                        actual_yaw = d['vehicle']['yaw']
                        error = math.atan2(math.sin(desired-actual_yaw), math.cos(desired-actual_yaw))
                        requested = {'w'}
                        if error > .04:
                            requested.add('a')
                        elif error < -.04:
                            requested.add('d')
                        speed = abs(d['vehicle']['speed'])
                        cap = 16 if p['z'] < toe[2]+60 or p['x'] < -4280 and p['x'] > -4660 else 24
                        if speed > cap:
                            requested.discard('w')
                        for key in held-requested:
                            page.keyboard.up(key)
                        for key in requested-held:
                            page.keyboard.down(key)
                        held = requested
                        steering_keys = held & {'a', 'd'}
                        if steering_keys:
                            # Observe the existing clock, never set or accelerate it.
                            now_sim = page.evaluate('()=>lsExpedition().simTime')
                            pulse = min(.08, max(.02, abs(error)*.45))
                            page.wait_for_function('(t)=>lsExpedition().simTime>=t', arg=now_sim+pulse, polling='raf')
                            for key in steering_keys:
                                page.keyboard.up(key)
                            held -= steering_keys
                    page.wait_for_timeout(150)
            finally:
                for key in held:
                    page.keyboard.up(key)
            final = diag()
            report['final'] = final
            report['wallDriveSeconds'] = time.monotonic()-drive_start
            report['simDriveSeconds'] = final['simTime']-initial['simTime']
            screenshot(page, 'deck-end')
            observations = page.evaluate('()=>window.__seaQA')
            samples = observations['samples']
            samples_path = out/'sea-ramp-frame-samples.json'
            samples_path.write_text(json.dumps(samples, indent=2)+'\n')
            report['frameSamplesPath'] = str(samples_path)
            report['sampleCount'] = len(samples)
            report['trustedKeys'] = observations['keys']
            report['contextLostEvents'] = observations['contextLost']
            drive_samples = [s for s in samples if s['simTime'] >= initial['simTime']]
            gaps = [s['position']['y']-s['surface'] for s in drive_samples]
            check('actual full route crossed east joint by >=45m on y65 deck', final['position']['x'] <= -4845 and abs(final['position']['y']-65.18) < .8, final['position'])
            check('toe and ascending slope screenshots captured', captured_toe and captured_slope)
            check('all rendered samples supported; no floor clipping', bool(gaps) and min(gaps) >= -.6 and max(gaps) <= .8, {'minY': min(s['position']['y'] for s in drive_samples), 'maxY': max(s['position']['y'] for s in drive_samples), 'minSupportGap': min(gaps), 'maxSupportGap': max(gaps)})
            jumps = [math.dist(list(a['position'].values()), list(b['position'].values())) for a, b in zip(drive_samples, drive_samples[1:])]
            check('no respawn/discontinuous motion or vehicle loss', all(s['hp'] > 0 for s in drive_samples) and max(jumps, default=0) < 25 and all(s['activeVehicle'] == 'v0' and s['vehicle'] and not s['vehicle']['wreck'] for s in report['motionSamples']), {'maxFrameDisplacement': max(jumps, default=0)})
            deck_samples = [s for s in drive_samples if s['position']['x'] <= -4660]
            check('safe inner wheel lane on crest and deck', bool(deck_samples) and all(abs(s['position']['z']-lane) < 3 and 3 <= abs(s['position']['z']-10500) <= 9 for s in deck_samples))
            check('all W and steering inputs trusted', bool(observations['keys']) and all(e['isTrusted'] for e in observations['keys']) and any(e['code'] == 'KeyW' and e['type'] == 'keydown' for e in observations['keys']) and any(e['code'] == 'KeyW' and e['type'] == 'keyup' for e in observations['keys']), {'eventCount': len(observations['keys'])})
            check('no WebGL context loss', observations['contextLost'] == 0 and page.evaluate('()=>!document.querySelector("#game canvas").getContext("webgl2").isContextLost()'))
            check('no console or page errors', not report['consoleErrors'] and not report['pageErrors'], {'console': report['consoleErrors'], 'page': report['pageErrors']})
            check('frozen candidate unchanged across setup reload', len({d['sha256'] for d in report['documents']}) == 1, report['documents'])
            browser.close()
        report['status'] = 'failed' if report['failures'] else 'passed'
    except Exception:
        report['status'] = 'failed'
        report['exception'] = traceback.format_exc()
        report['failures'].append(report['exception'].splitlines()[-1])
        if page:
            try:
                observations = page.evaluate('()=>window.__seaQA')
                (out/'sea-ramp-frame-samples.json').write_text(json.dumps(observations.get('samples', []), indent=2)+'\n')
                report['trustedKeys'] = observations.get('keys')
                screenshot(page, 'failure')
            except Exception:
                pass
        print(report['exception'], flush=True)
    report['finishedAt'] = time.time()
    persist()
    print(json.dumps({'status': report['status'], 'failures': report['failures'], 'report': str(report_path)}), flush=True)
    return int(report['status'] != 'passed')

if __name__ == '__main__':
    raise SystemExit(main())

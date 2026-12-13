#!/usr/bin/env python3
"""Finite, sequential urban-road QA against already-frozen local HTML.

Usage (the caller supplies/serves game.html and CANDIDATE_READY first):
  python3 tests/browser-urban-roads.py --cases /tmp/ls139/cases.json --phase both
  python3 tests/browser-urban-roads.py --cases '[{"name":"road","pos":[1,0.18,24],"yaw":0,"vehicle":"v0","drive":true}]'

--url defaults to http://127.0.0.1:8211/game.html?telemetry=1;
--before-url defaults to http://127.0.0.1:8211/before.html?telemetry=1;
--out defaults to /tmp/ls139/evidence; --phase is before|after|both.
--cases is an inline JSON list, a JSON filename, or {"cases":[...]}.
Each case: name, pos:[x,y,z], yaw, optional pitch, vehicle:v0|v2|null,
expectedSurface, waypoint:{x,y,z}, gpsNear:[x,z], gpsTolerance (default 25),
chase:true, pursuitCars:[ordinary saved police-car records], drive:true,
driveMeters:60. --drive opts the first eligible ground v0 case into a 60m drive.
Ground cases get third-person pictures in both builds and a trusted-V first-
person picture AFTER only. BEFORE 1.3.8 has no first person. v2 is a stationary,
ordinary saved HELI hover/bird picture, NOT a flight/takeoff acceptance test.

Only this harness's collectors and ordinary localStorage on unlaunched HOME
are written. No writable product hooks, runtime staging, RNG/clock/timer/scene
changes, server startup, build, commits, or external requests. The WebGL and
radar observers forward the original calls unchanged. An independent native
rAF observer reads public diagnostics once per observed product frame; no
product timer/rAF is replaced. Every wait is bounded by 120 wall seconds;
trusted W is additionally bounded by 18 actual simulation seconds.
"""
import argparse
import copy
import hashlib
import ipaddress
import json
import math
import re
import sys
import time
import traceback
import urllib.request
from pathlib import Path
from urllib.parse import parse_qs, urlparse

ROOT = Path(__file__).resolve().parents[1]
SAVE = 'ls-sundown:v1'
PREF = 'ls-sundown:settings'
FIXTURE = ROOT / 'tests/fixtures/stable-1.1-save.json'
DEADLINE = 120
POLL_MS = 100
# The collector's properties are not game properties. All wrapped GL/canvas
# calls invoke the originals with exactly the original receiver/arguments.
OBSERVER = r"""(() => {
  const q = window.__urbanRoadQA = {keys:[], viewMatrix:null,
    projectionMatrix:null, cameraPosition:null, modelViews:[], frames:[],
    frameOverflow:false, observerErrors:[], radarRoutes:[]};
  for (const type of ['keydown','keyup']) addEventListener(type, e => {
    if (['KeyW','KeyV','Escape','KeyM'].includes(e.code))
      q.keys.push({type,code:e.code,key:e.key,isTrusted:e.isTrusted,
        repeat:e.repeat,time:performance.now()});
  }, true);
  for (const C of [window.WebGLRenderingContext,window.WebGL2RenderingContext]) {
    if (!C) continue;
    const p=C.prototype,names=new WeakMap(),get=p.getUniformLocation,
      m4=p.uniformMatrix4fv,u3=p.uniform3f,v3=p.uniform3fv;
    p.getUniformLocation=function(...a) {
      const loc=get.apply(this,a); if(loc) names.set(loc,a[1]); return loc;
    };
    p.uniformMatrix4fv=function(...a) {
      const name=names.get(a[0]);
      if(name==='viewMatrix'||name==='projectionMatrix') q[name]=Array.from(a[2]);
      if(name==='modelViewMatrix') {
        q.modelViews.push(Array.from(a[2]));
        if(q.modelViews.length>600) q.modelViews.shift();
      }
      return m4.apply(this,a);
    };
    p.uniform3f=function(...a) {
      if(names.get(a[0])==='cameraPosition') q.cameraPosition=a.slice(1,4);
      return u3.apply(this,a);
    };
    p.uniform3fv=function(...a) {
      if(names.get(a[0])==='cameraPosition') q.cameraPosition=Array.from(a[1]);
      return v3.apply(this,a);
    };
  }
  // navigation.info() in 1.3.8 exposes a point COUNT, not coordinates.
  // Observe the genuine purple radar route, not invented atlas/straight lines.
  // drawRoute's unclipped interior endpoints are real route vertices; endpoints
  // on the clipping boundary are excluded. Invert drawRadar's published XZ/yaw
  // projection. Coordinates are visual evidence, not raw navigation internals.
  const C=window.CanvasRenderingContext2D;
  if(C) {
    const p=C.prototype,paths=new WeakMap();
    for(const name of ['beginPath','moveTo','lineTo']) {
      const original=p[name];
      p[name]=function(...a) {
        if(this.canvas?.id==='radar') {
          if(name==='beginPath') paths.set(this,[]);
          else (paths.get(this)||[]).push({op:name,x:a[0],y:a[1]});
        }
        return original.apply(this,a);
      };
    }
    const original=p.stroke;
    p.stroke=function(...a) {
      if(this.canvas?.id==='radar'&&this.strokeStyle==='#d690ff') {
        try {
          const e=window.lsExpedition?.(),d=window.lsDiagnostics?.();
          const path=paths.get(this)||[],w=this.canvas.width,h=this.canvas.height;
          if(e&&d?.motion&&path.length) {
            const scale=Math.min(w,h)/210,yaw=d.motion.yaw,
              co=Math.cos(yaw),si=Math.sin(yaw);
            const points=path.filter(v=>v.x>8.01&&v.x<w-8.01&&v.y>8.01&&v.y<h-8.01)
              .map(v=>{const x=(v.x-w/2)/scale,z=(v.y-h/2)/scale;
                return {x:e.position.x+co*x+si*z,z:e.position.z-si*x+co*z,
                  pixel:{x:v.x,y:v.y},op:v.op};});
            q.radarRoutes.push({frames:e.frames,simTime:e.simTime,
              player:e.position,yaw,width:w,height:h,points});
            if(q.radarRoutes.length>20) q.radarRoutes.shift();
          }
        } catch(e) {if(q.observerErrors.length<20)q.observerErrors.push(String(e));}
      }
      return original.apply(this,a);
    };
  }
  let previous=-1;
  function observeFrame() {
    try {
      const d=window.lsDiagnostics?.();
      if(d?.frames>0&&d.frames!==previous) {
        previous=d.frames;
        const a=d.action||{},cars=Array.isArray(a.cars)?a.cars:[],
          cops=(a.people||[]).filter(p=>p.kind==='cop');
        if(q.frames.length<20000) q.frames.push({frames:d.frames,simTime:d.simTime,
          position:d.position,hp:d.hp,activeVehicle:d.motion?.vehicle,
          surface:d.surface,carCount:cars.length,officerCount:cops.length,
          actionContract:Array.isArray(a.cars)&&Array.isArray(a.people),
          stars:a.stars,cars:cars.map(c=>({...c}))});
        else q.frameOverflow=true;
      }
    } catch(e) {if(q.observerErrors.length<20)q.observerErrors.push(String(e));}
    requestAnimationFrame(observeFrame);
  }
  requestAnimationFrame(observeFrame);
})();"""
READ = r"""() => ({diagnostics:window.lsDiagnostics(),
  expedition:window.lsExpedition(),hud:{telemetry:document.querySelector('#telemetry')?.textContent,
  stars:document.querySelector('#stars')?.textContent,goal:document.querySelector('#goal')?.textContent},
  camera:window.__urbanRoadQA?{viewMatrix:window.__urbanRoadQA.viewMatrix,
    projectionMatrix:window.__urbanRoadQA.projectionMatrix,
    cameraPosition:window.__urbanRoadQA.cameraPosition,
    modelViews:window.__urbanRoadQA.modelViews}:null,
  radarRoutes:window.__urbanRoadQA?.radarRoutes||[]})"""
POLICE_FIELDS = {'id','x','y','z','target','roadblock','fib','yaw','vel','hull','hp',
                 'burn','burnBlame','wreck','crashLock','yawRate','spin','age','wreckAge'}


def sha(data):
    return hashlib.sha256(data).hexdigest()


def digest(value):
    return sha(json.dumps(value, sort_keys=True, separators=(',', ':'), allow_nan=False).encode())


def dump(path, value):
    path.write_text(json.dumps(value, indent=2, ensure_ascii=False, allow_nan=False) + '\n')


def number(v):
    return isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v)


def xyz(v):
    return [v[k] for k in ('x', 'y', 'z')] if isinstance(v, dict) else list(v)


def distance_xz(a, b):
    a, b = xyz(a), xyz(b)
    return math.hypot(a[0] - b[0], a[2] - b[2])


def active_vehicle(d):
    if 'vehicle' in d and (isinstance(d['vehicle'], dict) or d['vehicle'] is None):
        return d['vehicle']
    m = d.get('motion') or {}
    return next((v for v in m.get('vehicles', []) if v['id'] == m.get('vehicle')), None)


def support(d):
    y = d['surface']
    p = d['position']
    for solid in d.get('solids', []):
        if all(k in solid for k in ('minX','maxX','minZ','maxZ','maxY')):
            if (solid['minX'] - 1.25 < p['x'] < solid['maxX'] + 1.25
                    and solid['minZ'] - 1.25 < p['z'] < solid['maxZ'] + 1.25
                    and solid['maxY'] <= p['y'] + .1):
                y = max(y, solid['maxY'])
    return y


def compact(d):
    v = active_vehicle(d)
    return {k:d.get(k) for k in ('build','position','ground','surface','hp','frames',
                                'simTime','streaming','perf','graphics','quality','events')} | {
        'floor': support(d), 'surfaceGap': abs(d['position']['y'] - d['surface']),
        'supportGap': abs(d['position']['y'] - support(d)), 'vehicle': v,
        'motion': {k:d.get('motion', {}).get(k) for k in ('hero','vehicle','yaw','pitch','speed','cameraView')},
        'navigation': d.get('navigation'), 'action': d.get('action')}


def camera(value):
    o = copy.deepcopy(value.get('camera') or {})
    views = o.pop('modelViews', [])
    matrix = o.get('viewMatrix')
    if not matrix:
        groups = {}
        actor = xyz(value['diagnostics']['position'])
        for m in views:
            if len(m) != 16:
                continue
            t = m[12:15]
            p = [-sum(m[i*4+j]*t[j] for j in range(3)) for i in range(3)]
            rigid = all(abs(sum(m[i*4+j]**2 for j in range(3))-1) < 1e-4 for i in range(3))
            if rigid and math.dist(p, actor) < 50:
                key = tuple(round(x, 4) for x in m)
                groups.setdefault(key, {'count':0, 'matrix':m})['count'] += 1
        if groups:
            best = max(groups.values(), key=lambda g:g['count'])
            matrix = best['matrix']
            o['identityWorldModelViewObservations'] = best['count']
    if matrix:
        t = matrix[12:15]
        forward = [-matrix[2], -matrix[6], -matrix[10]]
        o.update(position=[-sum(matrix[i*4+j]*t[j] for j in range(3)) for i in range(3)],
                 forward=forward, heading=math.atan2(forward[0], forward[2]))
    else:
        o['position'] = o.get('cameraPosition')
    o['method'] = 'Pass-through uniforms; rigid identity-world modelView inference if viewMatrix absent; never a scene read/write.'
    return o


def differences(a, b, path=''):
    if isinstance(a, dict) and isinstance(b, dict):
        return [p for k in sorted(set(a)|set(b)) for p in
                ([path+'/'+k] if k not in a or k not in b else differences(a[k], b[k], path+'/'+k))]
    if isinstance(a, list) and isinstance(b, list) and len(a) == len(b):
        return [p for i, (x, y) in enumerate(zip(a, b)) for p in differences(x, y, path+'/'+str(i))]
    return [] if a == b else [path]


def stage(seed, c):
    """Edit ONLY a copy of the normal save, before any launch of this context."""
    s = copy.deepcopy(seed)
    h = s['hero']
    m = s['motion']
    pos, yaw, pitch, vid = list(c['pos']), c['yaw'], c['pitch'], c['vehicle']
    s['stats'][h].update(hp=100, cool=0)
    s['skill'] = 0
    s['waypoint'] = copy.deepcopy(c.get('waypoint'))
    m.update(hero=h, pos=pos, yaw=yaw, pitch=pitch, vehicle=vid, speed=0, cameraView='third')
    for i, hero in enumerate(m['heroes']):
        if i == h:
            hero.update(pos=pos, yaw=yaw, pitch=pitch, vehicle=vid,
                        vel=[0,0,0], parachute=False, falling=0)
        elif vid is not None and hero.get('vehicle') == vid:
            hero['vehicle'] = None
    if vid is not None:
        v = next(v for v in m['vehicles'] if v['id'] == vid)
        assert v['type'] == {'v0':'sport','v2':'heli'}[vid]
        v.update(pos=pos, yaw=yaw, rotation=[0,yaw,0], vel=[0,0,0], speed=0,
                 ai=False, hull=100, burn=0, burnBlame=False, wreck=False,
                 wreckAge=0, crashLock=0, yawRate=0, protected=True)
    stars = 3 if c.get('chase') else 0
    a = s['action']
    a.update(mission='done', paid=True, stars=stars, heat=13 if stars else 0,
             hidden=0, seen=False, policeCars=copy.deepcopy(c.get('pursuitCars', [])),
             wanted=[], escapePeak=stars, escapeCount=0, lastEscapeReward=0)
    # Clear ordinary crime-ledger fields only; never alter action.clock, guards,
    # hacks, pickups, wallets, ammo, paints/nitro, or any other vehicle record.
    if 'shopRobberies' in a:
        a['shopRobberies'] = {}
    changed = differences(seed, s)
    permitted = {'/skill','/waypoint'}
    permitted |= {f'/stats/{h}/{k}' for k in ('hp','cool')}
    permitted |= {'/motion/'+k for k in ('hero','pos','yaw','pitch','vehicle','speed','cameraView')}
    permitted |= {'/action/'+k for k in ('mission','paid','stars','heat','hidden','seen',
                  'policeCars','wanted','escapePeak','escapeCount','lastEscapeReward','shopRobberies')}
    permitted |= {f'/motion/heroes/{h}/{k}' for k in ('pos','yaw','pitch','vehicle','vel','parachute','falling')}
    permitted |= {f'/motion/heroes/{i}/vehicle' for i in range(len(m['heroes']))}
    if vid is not None:
        index = next(i for i, v in enumerate(m['vehicles']) if v['id'] == vid)
        permitted |= {f'/motion/vehicles/{index}/{k}' for k in ('pos','yaw','rotation','vel','speed',
                      'ai','hull','burn','burnBlame','wreck','wreckAge','crashLock','yawRate','protected')}
    assert all(any(p == root or p.startswith(root+'/') for root in permitted) for p in changed), changed
    assert len(m['vehicles']) == len(seed['motion']['vehicles'])
    return s


def load_cases(raw):
    text = raw if raw.lstrip().startswith(('[','{')) else Path(raw).expanduser().read_text()
    data = json.loads(text)
    cases = data.get('cases') if isinstance(data, dict) else data
    if not isinstance(cases, list) or not 1 <= len(cases) <= 24:
        raise ValueError('--cases must contain 1..24 cases (finite sequential suite)')
    result, names = [], set()
    for original in cases:
        c = copy.deepcopy(original)
        if not isinstance(c, dict):
            raise ValueError('case must be an object')
        name = c.get('name')
        if not isinstance(name, str) or not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9_-]{0,79}', name) or name in names:
            raise ValueError('case names must be unique safe ASCII filenames')
        names.add(name)
        p = c.get('pos')
        if not isinstance(p, list) or len(p) != 3 or not all(number(v) for v in p):
            raise ValueError(name+': pos must be three finite numbers')
        if abs(p[0]) > 24999 or abs(p[2]) > 24999 or not -1000 <= p[1] <= 3900:
            raise ValueError(name+': position outside ordinary world bounds')
        if not number(c.get('yaw')):
            raise ValueError(name+': finite yaw required')
        c.setdefault('vehicle', 'v0')
        if c['vehicle'] not in ('v0','v2',None):
            raise ValueError(name+': vehicle must be v0, v2 or null')
        c['view'] = 'bird' if c['vehicle'] == 'v2' else 'ground'
        c.setdefault('pitch', .8 if c['view'] == 'bird' else .035)
        if not number(c['pitch']) or not -.85 <= c['pitch'] <= .9:
            raise ValueError(name+': pitch outside normal saved look range')
        if 'expectedSurface' in c and not number(c['expectedSurface']):
            raise ValueError(name+': expectedSurface must be finite')
        for flag in ('chase','drive'):
            if flag in c and not isinstance(c[flag], bool):
                raise ValueError(name+': '+flag+' must be boolean')
        c['drive'] = c.get('drive', 'driveMeters' in c)
        c.setdefault('driveMeters', 60)
        if not number(c['driveMeters']) or c['driveMeters'] != 60:
            raise ValueError(name+': this acceptance drive requires driveMeters=60')
        if c['drive'] and c['vehicle'] != 'v0':
            raise ValueError(name+': real driving acceptance is v0 only; v2 is no-input hover')
        if c.get('chase') and c['vehicle'] == 'v2':
            raise ValueError(name+': chase must be on foot or v0')
        if 'waypoint' in c:
            w = c['waypoint']
            if not isinstance(w, dict) or not all(number(w.get(k)) for k in ('x','y','z')):
                raise ValueError(name+': waypoint must be {x,y,z}, all finite')
            if abs(w['x']) > 24999 or abs(w['z']) > 24999:
                raise ValueError(name+': waypoint outside world')
        c.setdefault('gpsNear', [p[0],p[2]])
        if not isinstance(c['gpsNear'], list) or len(c['gpsNear']) != 2 or not all(number(v) for v in c['gpsNear']):
            raise ValueError(name+': gpsNear must be finite [x,z]')
        c.setdefault('gpsTolerance', 25)
        if not number(c['gpsTolerance']) or not 0 < c['gpsTolerance'] <= 100:
            raise ValueError(name+': gpsTolerance must be in (0,100]')
        cars = c.get('pursuitCars', [])
        if not isinstance(cars, list) or len(cars) > 2 or (cars and not c.get('chase')):
            raise ValueError(name+': pursuitCars is at most two ordinary records in a chase case')
        ids = set()
        for car in cars:
            if not isinstance(car, dict) or set(car)-POLICE_FIELDS:
                raise ValueError(name+': pursuitCars contains unsupported save fields')
            ident = car.get('id')
            if not isinstance(ident, str) or not re.fullmatch(r'pursuit-\d+', ident) or ident in ids:
                raise ValueError(name+': pursuitCars needs unique original-schema pursuit-N IDs')
            ids.add(ident)
            if not all(number(car.get(k)) for k in ('x','y','z','yaw')) or distance_xz(car,p) <= 35:
                raise ValueError(name+': saved pursuit cars must start more than 35m away')
            if car.get('wreck') or car.get('hull',100) <= 0 or car.get('hp',180) <= 0:
                raise ValueError(name+': chase may not use wreck/budget-blocking fixtures')
            for field in ('vel','target'):
                if field in car and (not isinstance(car[field], list) or len(car[field]) != 3
                                     or not all(number(v) for v in car[field])):
                    raise ValueError(name+': saved '+field+' must be a finite vector')
        result.append(c)
    return sorted(result, key=lambda c: c['view'] != 'bird')


def local_url(url):
    p = urlparse(url)
    try:
        loopback = p.hostname == 'localhost' or ipaddress.ip_address(p.hostname).is_loopback
    except ValueError:
        loopback = False
    if p.scheme not in ('http','https') or not loopback or p.username or p.password:
        raise ValueError('Only local loopback HTTP(S) game URLs are allowed')
    if parse_qs(p.query).get('telemetry') != ['1']:
        raise ValueError('Game URLs require exactly telemetry=1')
    return p


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        raise RuntimeError('Frozen document may not redirect: '+newurl)


class Suite:
    def __init__(self, args, cases):
        self.args, self.cases = args, cases
        self.path = args.out / 'urban-roads-report.json'
        self.page = None
        self.phase = self.name = None
        self.entry = None
        self.report = {'status':'running','checks':{},'failures':[],'runs':{},
            'cases':cases,'viewport':{'width':1280,'height':800},
            'harness':{'path':str(Path(__file__).resolve()),'sha256':sha(Path(__file__).read_bytes())},
            'method':{'staging':'Normal HOME localStorage, exact reload readback, trusted Launch; never a queue or post-pagehide write',
                'input':'Playwright trusted keyboard/mouse (Chromium CDP transport)',
                'observation':'Only lsDiagnostics/lsExpedition, DOM/localStorage and pass-through GL/radar collectors',
                'limits':{'caseStreamWallSeconds':120,'segmentWallSeconds':120,'driveSimSeconds':18,'driveMeters':60},
                'freeze':'Read existing CANDIDATE_READY and game.html before launching Chromium; hash all received HTML bodies',
                'beforeFirstPerson':'Explicitly nonexistent in 1.3.8; before uses third only',
                'bird':'Same saved high-altitude HELI position, third view, zero flight input; not flight acceptance'},
            'knownLimits':[
                'SwiftShader perf.calls/triangles are measurements, not hardware FPS claims.',
                'SimTime is observed, never set. Pair deltas identify captures that are not simulation-time matched.',
                'Per-frame caps cover every diagnostics frame observed by an independent native rAF callback; frame gaps/overflow are failures, not silently sampled claims.',
                'If navigation.info has no coordinates, genuine unclipped purple radar route endpoints provide visual-coordinate evidence; raw route-node internals remain unavailable.',
                'Stationary police arriving within 12m are successful approach, not a stuck-car failure; the normal stop distance is about 7m.',
                'Three-star state is an ordinary saved chase fixture, not proof that a fresh crime was committed.',
                'No browser, server, build, source mutation, clock/RNG change or flight fixture is performed by authoring/static validation.']}
        if args.phase=='after' and self.path.is_file():
            old = json.loads(self.path.read_text())
            if old.get('runs',{}).get('before',{}).get('cases'):
                if old.get('cases')!=cases:
                    raise ValueError('Separate after run must use identical normalized cases/drive flags as saved before report')
                if old.get('harness',{}).get('sha256')!=self.report['harness']['sha256']:
                    raise ValueError('Harness changed since before run; use a new --out and run both')
                self.report['runs']['before'] = old['runs']['before']
                self.report['checks'] = {k:v for k,v in old.get('checks',{}).items() if k.startswith('before:')}
                self.report['failures'] = [k for k in old.get('failures',[]) if k.startswith('before:')]
                for key in ('seed','freshBaselineSeed'):
                    if key not in old:
                        raise ValueError('Saved before report lacks ordinary baseline seed provenance')
                    self.report[key] = old[key]
                self.report['reusedBeforeEvidence'] = {'path':str(self.path),'sha256':sha(self.path.read_bytes())}
        self.persist()

    def persist(self):
        dump(self.path, self.report)

    def check(self, label, ok, detail=None, critical=False):
        key = ':'.join(v for v in (self.phase,self.name,label) if v)
        self.report['checks'][key] = {'passed':bool(ok),'detail':detail}
        if not ok and key not in self.report['failures']:
            self.report['failures'].append(key)
        self.persist()
        if critical and not ok:
            raise AssertionError(key+': '+json.dumps(detail, ensure_ascii=False))

    def preflight(self):
        if not self.args.ready.is_file() or not self.args.candidate_file.is_file():
            raise RuntimeError('Parent must supply frozen game.html and CANDIDATE_READY first; harness reads only: '
                               +str(self.args.candidate_file)+' / '+str(self.args.ready))
        ready = self.args.ready.read_bytes()
        candidate = self.args.candidate_file.read_bytes()
        if not ready.strip() or not candidate.strip():
            raise RuntimeError('Readiness marker and candidate HTML must not be empty')
        self.report['freeze'] = {'readyPath':str(self.args.ready),'readySHA256':sha(ready),
            'readyText':ready.decode(errors='replace'),'candidatePath':str(self.args.candidate_file),
            'candidateSHA256':sha(candidate),'documents':{}}
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())
        for phase, url in (('before',self.args.before_url),('after',self.args.url)):
            with opener.open(url, timeout=DEADLINE) as response:
                body = response.read()
                if response.status != 200 or b'<html' not in body.lower():
                    raise RuntimeError(phase+': frozen game document missing/non-HTML')
            record = {'url':url,'sha256':sha(body),'bytes':len(body)}
            self.report['freeze']['documents'][phase] = record
            if phase == 'after' and sha(body) != sha(candidate):
                raise RuntimeError('Served candidate body differs from frozen local game.html')
            if phase == 'before':
                file = self.args.candidate_file.with_name('before.html')
                if file.is_file():
                    record['localPath'] = str(file)
                    if sha(file.read_bytes()) != sha(body):
                        raise RuntimeError('Served before body differs from frozen local before.html')
        self.persist()

    def context(self, browser, phase, name):
        self.phase, self.name = phase, name
        run = self.report['runs'].setdefault(phase, {'url':self.args.before_url if phase=='before' else self.args.url,
            'cases':{},'documents':[],'requests':[],'blockedRequests':[],'httpErrors':[],
            'requestFailures':[],'console':[],'pageErrors':[]})
        ctx = browser.new_context(viewport=self.report['viewport'], device_scale_factor=1,
                                  service_workers='block')
        ctx.add_init_script(OBSERVER)
        target = urlparse(run['url'])
        def route(r):
            p = urlparse(r.request.url)
            if p.scheme in ('data','blob') or (p.scheme,p.netloc)==(target.scheme,target.netloc):
                r.continue_()
            else:
                run['blockedRequests'].append({'case':name,'url':r.request.url})
                r.abort()
        ctx.route('**/*', route)
        page = self.page = ctx.new_page()
        page.set_default_timeout(DEADLINE*1000)
        page.on('console', lambda m:run['console'].append({'case':name,'type':m.type,'text':m.text}))
        page.on('pageerror', lambda e:run['pageErrors'].append({'case':name,'error':str(e)}))
        page.on('request', lambda r:run['requests'].append({'case':name,'url':r.url,'method':r.method,'type':r.resource_type}))
        page.on('requestfailed', lambda r:run['requestFailures'].append({'case':name,'url':r.url,'failure':r.failure}))
        def response(r):
            if r.status >= 400:
                run['httpErrors'].append({'case':name,'url':r.url,'status':r.status})
            if r.request.resource_type == 'document':
                record = {'case':name,'url':r.url,'status':r.status}
                try:
                    body = r.body()
                    path = self.args.out / ('http-document-'+sha(body)+'.html')
                    if not path.exists():
                        path.write_bytes(body)
                    record.update(sha256=sha(body), bytes=len(body), path=str(path))
                except Exception as exc:
                    record['bodyReadError'] = str(exc)
                run['documents'].append(record)
        page.on('response', response)
        try:
            page.goto(run['url'], wait_until='load', timeout=DEADLINE*1000)
            self.home()
        except Exception:
            ctx.close()
            raise
        return ctx

    def home(self):
        self.page.locator('#home').wait_for(state='visible')
        self.check('ordinary unlaunched HOME', self.page.locator('#launch').is_visible()
            and not self.page.locator('body').evaluate('(e)=>e.classList.contains("playing")'), critical=True)

    def launch(self):
        self.page.locator('#launch').click()
        self.page.wait_for_function('()=>typeof window.lsDiagnostics==="function" && typeof window.lsExpedition==="function" && window.lsExpedition().frames>=2', timeout=DEADLINE*1000)
        self.page.locator('#home').wait_for(state='hidden')

    def read(self):
        value = self.page.evaluate(READ)
        if self.entry is not None:
            self.entry['samples'].append(compact(value['diagnostics']))
        return value

    def wait(self, label, predicate, timeout=DEADLINE):
        start = time.monotonic()
        while time.monotonic()-start < min(DEADLINE,timeout):
            value = self.read()
            if predicate(value):
                if self.entry is not None:
                    self.entry.setdefault('waits', []).append({'label':label,
                        'wallSeconds':time.monotonic()-start,'endSimTime':value['diagnostics']['simTime']})
                return value
            self.page.wait_for_timeout(POLL_MS)
        raise TimeoutError(label+': 120s bounded deadline; last diagnostics='+json.dumps(compact(value['diagnostics'])))

    def fresh_seed(self, browser):
        self.entry = None
        if 'reusedBeforeEvidence' in self.report:
            self.phase, self.name = 'before', 'reused-seed'
            record = self.report['seed']
            seed = json.loads(Path(record['path']).read_text())
            self.check('reused identical ordinary before seed',digest(seed)==record['sha256'],critical=True)
            fresh = self.report['freshBaselineSeed']
            self.check('original fresh Launch Escape provenance unchanged',
                digest(json.loads(Path(fresh['path']).read_text()))==fresh['sha256'],critical=True)
            if self.args.seed:
                self.check('explicit seed matches reused original',
                    digest(json.loads(self.args.seed.read_text()))==record['sha256'],critical=True)
            return seed
        ctx = self.context(browser,'before','fresh-seed')
        try:
            # Fresh isolated context has no gameplay save. Preferences alone are
            # normal HOME settings; no localStorage.clear() or runtime save writes.
            self.check('fresh baseline has no save', self.page.evaluate('(k)=>localStorage.getItem(k)',SAVE) is None, critical=True)
            self.page.evaluate('(k)=>localStorage.setItem(k,JSON.stringify({rendererVersion:2,quality:"low",muted:true,touch:false}))',PREF)
            self.page.reload(wait_until='load',timeout=DEADLINE*1000)
            self.home()
            self.launch()
            self.page.keyboard.press('Escape')
            self.page.locator('#setBtn').wait_for(state='visible')
            fresh = self.page.evaluate('(k)=>JSON.parse(localStorage.getItem(k))',SAVE)
            self.check('fresh Launch Escape ordinary version1 save', isinstance(fresh,dict) and fresh.get('version')==1, critical=True)
            path = self.args.out / 'urban-roads-fresh-baseline-seed.json'
            dump(path,fresh)
            self.report['freshBaselineSeed'] = {'path':str(path),'sha256':digest(fresh),
                'provenance':'Fresh isolated before HOME, normal Launch, trusted Escape production save',
                'diagnostics':compact(self.read()['diagnostics'])}
            seed = json.loads(self.args.seed.read_text()) if self.args.seed else fresh
            if not isinstance(seed,dict) or seed.get('version')!=1 or len(seed.get('motion',{}).get('vehicles',[]))<17:
                raise ValueError('Seed must be a complete ordinary v1 save, not an air-only fixture')
            seedpath = self.args.out / 'urban-roads-seed.json'
            dump(seedpath,seed)
            self.report['seed'] = {'path':str(seedpath),'sha256':digest(seed),
                'provenance':('Explicit complete normal save fixture: '+str(self.args.seed)) if self.args.seed else 'Copied fresh ordinary baseline save',
                'fixtureFileSHA256':sha(self.args.seed.read_bytes()) if self.args.seed else None}
            keys = self.page.evaluate('()=>window.__urbanRoadQA.keys')
            self.check('fresh Escape trusted', any(k['code']=='Escape' and k['isTrusted'] for k in keys), critical=True)
            return seed
        finally:
            ctx.close()
            self.page = None
            self.persist()

    def streaming_ready(self, value):
        s = value['diagnostics'].get('streaming')
        return bool(s and number(s.get('target')) and s['target']>0
                    and s.get('loaded',0)>=s['target'] and s.get('pending')==0
                    and s.get('detailPending')==0 and s.get('building') is None
                    and s.get('detailed',0)>=1)

    def capture(self, label, match=None):
        if match is not None:
            current = self.read()['diagnostics']['simTime']
            if current < match:
                self.wait('natural simulation match '+label,
                          lambda v:v['diagnostics']['simTime']>=match)
        before = self.read()
        path = self.args.out / f'{self.phase}-{self.name}-{label}.png'
        self.page.screenshot(path=str(path),full_page=True,timeout=DEADLINE*1000)
        after = self.read()
        d = before['diagnostics']
        record = {'path':str(path),'sha256':sha(path.read_bytes()),'pixels':'Unaltered full Chromium page, viewport 1280x800',
            'diagnostics':compact(d),'expedition':before['expedition'],'hud':before['hud'],
            'camera':camera(before),'captureSimulationBracket':[d['simTime'],after['diagnostics']['simTime']],
            'metrics':{'calls':d.get('perf',{}).get('calls'),'triangles':d.get('perf',{}).get('triangles'),
                'sharedFixtureGeometries':(d.get('streaming') or {}).get('sharedFixtureGeometries'),
                'urban':(d.get('streaming') or {}).get('urban')},
            'targetBeforeSimTime':match,'simTimeDelta':d['simTime']-match if match is not None else None,
            'simulationTimeMatched':abs(d['simTime']-match)<=.25 if match is not None else None}
        self.entry['screenshots'][label] = record
        self.persist()
        return before

    def health(self, c, values, label, no_damage=False):
        self.check(label+' healthy HP', bool(values) and all(number(d.get('hp')) and d['hp']>0 for d in values),
                   {'hp':[d.get('hp') for d in values]})
        if c['vehicle'] is not None:
            vehicles = [active_vehicle(d) for d in values]
            self.check(label+' active healthy vehicle', all(v and v['id']==c['vehicle']
                and number(v.get('hull')) and v['hull']>0 and not v.get('wreck') and not v.get('burn') for v in vehicles))
        if c['view']=='ground':
            self.check(label+' surface gap below .4m', all(abs(d['position']['y']-d['surface'])<.4 for d in values),
                       {'surfaceGaps':[abs(d['position']['y']-d['surface']) for d in values]})
        if no_damage:
            self.check(label+' no HP/hull damage', all(d['hp']==100 and active_vehicle(d)
                and active_vehicle(d)['hull']==100 and not active_vehicle(d).get('burn') for d in values))

    def gps(self, c, value):
        if 'waypoint' not in c:
            self.entry['gps'] = {'status':'not-requested','reason':'No ordinary saved waypoint supplied'}
            return
        d = value['diagnostics']
        info = value['expedition'].get('navigation') or d.get('navigation') or {}
        count = info.get('routePointCount',info.get('routePoints',0))
        if isinstance(count,list):
            count = len(count)
        self.check('GPS navigation.info nonempty connected route', number(count) and count>0,
                   {'navigationInfo':info})
        raw = next((info[k] for k in ('routeNodes','points','route','routePoints')
                    if isinstance(info.get(k),list) and info[k] and isinstance(info[k][0],dict)),None)
        routes = value.get('radarRoutes', [])
        points = raw or [p for r in routes if abs(r['simTime']-d['simTime'])<=1 for p in r['points']]
        near = c['gpsNear']
        distances = [math.hypot(p['x']-near[0],p['z']-near[1]) for p in points if number(p.get('x')) and number(p.get('z'))]
        evidence = {'waypoint':c['waypoint'],'navigationInfo':info,'gpsNear':near,'toleranceMeters':c['gpsTolerance'],
            'coordinateSource':'public navigation.info nodes' if raw else 'pass-through genuine purple radar route, unclipped interior endpoints, inverse published projection',
            'rawRouteNodesExposed':bool(raw),'routeCoordinateEvidence':points,'radarObservations':routes,
            'nearestEvidenceMeters':min(distances) if distances else None,
            'scope':'No fabricated line, atlas import, writable navigation hook or runtime waypoint change'}
        self.entry['gps'] = evidence
        self.check('GPS route vertex near requested new road XZ', bool(distances) and min(distances)<=c['gpsTolerance'],evidence)
        self.page.keyboard.press('m')
        self.page.locator('[data-navigation]').wait_for(state='visible')
        self.entry['gps']['ui'] = self.page.locator('[data-navigation]').inner_text()
        self.capture('gps-map')
        self.page.keyboard.press('m')
        self.page.locator('#modal').wait_for(state='hidden')

    def drive(self, c):
        start = self.read()['diagnostics']
        origin, sim, wall = xyz(start['position']), start['simTime'], time.monotonic()
        index = len(self.entry['samples'])
        # Keep the release before the observation horizon, rather than treating
        # a late poll at simTime>18 as permission to continue holding W.
        remaining = 17.8
        self.page.keyboard.down('w')
        try:
            while time.monotonic()-wall < DEADLINE-1:
                d = self.read()['diagnostics']
                elapsed = d['simTime']-sim
                if distance_xz(d['position'],origin)>=60 or elapsed>=remaining:
                    break
                if d['hp']<=0 or d['motion']['vehicle']!='v0':
                    break
                self.page.wait_for_timeout(min(50,max(1,int((remaining-elapsed)*1000))))
        finally:
            self.page.keyboard.up('w')
        end = self.read()['diagnostics']
        values = self.entry['samples'][index:]
        keys = self.page.evaluate('()=>window.__urbanRoadQA.keys').copy()
        w = [k for k in keys if k['code']=='KeyW']
        record = {'requestedMeters':60,'displacementMeters':distance_xz(end['position'],origin),
            'start':origin,'end':xyz(end['position']),'startSimTime':sim,'endSimTime':end['simTime'],
            'simulationSeconds':end['simTime']-sim,'wallSeconds':time.monotonic()-wall,
            'trustedKeyEvents':w,'sampleCount':len(values),'claim':'Actual trusted W; no reset, re-stage, damage repair or synthetic flight input'}
        self.entry['drive'] = record
        self.check('real trusted W 60m drive', record['displacementMeters']>=60 and len(w)>=2 and all(k['isTrusted'] for k in w),record)
        self.check('W bounded 18sim/120wall seconds', record['simulationSeconds']<=18 and record['wallSeconds']<=120,record)
        self.health(c,values,'drive',no_damage=True)
        reset_events = [e for v in values for e in v.get('events',[])
                        if re.search('down|respawn|reset',e.get('type',''),re.I)]
        self.check('drive no reset or respawn', bool(values) and all(v['motion']['vehicle']=='v0' for v in values)
            and not reset_events and all(distance_xz(a['position'],b['position'])<20 for a,b in zip(values,values[1:])),
            {'samples':len(values),'events':reset_events})
        self.capture('drive-end')

    def chase(self, c):
        start = self.read()['diagnostics']['simTime']
        self.wait('at least five actual chase simulation seconds',
                  lambda v:v['diagnostics']['simTime']>=start+5)
        observed = self.page.evaluate('()=>window.__urbanRoadQA.frames')
        first, last = {}, {}
        for frame in observed:
            for car in frame['cars']:
                first.setdefault(car['id'],(car,frame))
                last[car['id']] = (car,frame)
        movements = []
        for ident,(car,frame) in first.items():
            ending,ef = last[ident]
            initial_distance = distance_xz(car,frame['position'])
            ending_distance = distance_xz(ending,ef['position'])
            displacement = distance_xz(car,ending)
            at_end = any(v['id']==ident for v in observed[-1]['cars']) if observed else False
            movements.append({'id':ident,'route':car.get('route'),'initial':car,'ending':ending,
                'firstObservedSimTime':frame['simTime'],'lastObservedSimTime':ef['simTime'],
                'observedSimulationSeconds':ef['simTime']-frame['simTime'],
                'initialDistanceMeters':initial_distance,'endingDistanceMeters':ending_distance,
                'endingDisplacementMeters':displacement,'sameIdAtEnd':at_end,
                'arrivedNormally':ending_distance<12,
                'passed':initial_distance>35 and at_end and ef['simTime']-frame['simTime']>=5
                    and (displacement>5 or ending_distance<12)})
        record = {'startObservationSimTime':start,'endObservationSimTime':observed[-1]['simTime'] if observed else None,
            'cars':movements,'staging':'Three stars via ordinary save, mission done/paid; crime ledger cleared, clock unchanged',
            'stationaryPlayerRule':'Normal 7m stop is not a stuck car; >35m initial distance plus >5m ending displacement OR <12m arrival',
            'spawnEvents':[e for v in self.entry['samples'] for e in v.get('events',[]) if e.get('type')=='policeSpawn']}
        self.entry['chase'] = record
        self.check('same-ID new-road police genuinely approach for 5sim seconds',
                   bool(movements) and all(m['passed'] for m in movements),record)
        self.capture('chase-end')

    def finish_observer(self, c):
        o = self.page.evaluate('()=>({keys:window.__urbanRoadQA.keys,frames:window.__urbanRoadQA.frames,frameOverflow:window.__urbanRoadQA.frameOverflow,observerErrors:window.__urbanRoadQA.observerErrors})')
        path = self.args.out / f'{self.phase}-{self.name}-frames.json'
        dump(path,o)
        self.entry['frameObserver'] = {'path':str(path),'sha256':sha(path.read_bytes()),
            'frameCount':len(o['frames']),'overflow':o['frameOverflow'],'trustedKeys':o['keys'],
            'observerErrors':o['observerErrors']}
        self.check('observer no errors or overflow', not o['observerErrors'] and not o['frameOverflow'],o['observerErrors'])
        self.check('all keyboard events trusted', bool(o['keys']) and all(k['isTrusted'] for k in o['keys']),o['keys'])
        if c.get('chase'):
            f = o['frames']
            gaps = [[a['frames'],b['frames']] for a,b in zip(f,f[1:]) if b['frames']!=a['frames']+1]
            self.check('every observed frame cars<=2 officers<=2', bool(f) and all(v['actionContract']
                and v['carCount']<=2 and v['officerCount']<=2 for v in f),
                {'frames':len(f),'maxCars':max((v['carCount'] for v in f),default=0),
                 'maxOfficers':max((v['officerCount'] for v in f),default=0)})
            self.check('per-frame chase observation no gaps', not gaps and not o['frameOverflow'],{'gaps':gaps})

    def case(self, browser, phase, c, seed):
        self.entry = None
        ctx = self.context(browser,phase,c['name'])
        staged = stage(seed,c)
        self.entry = {'stage':c,'stagedSaveSHA256':digest(staged),
            'saveMutationPaths':differences(seed,staged),'samples':[],'screenshots':{}}
        self.report['runs'][phase]['cases'][c['name']] = self.entry
        sp = self.args.out / f'{phase}-{c["name"]}-staged-save.json'
        dump(sp,staged)
        self.entry['stagedSavePath'] = str(sp)
        try:
            # This context has never launched. Product pagehide save is a no-op;
            # no queue, init-script storage write, runtime reset or return-home overwrite.
            self.home()
            self.page.evaluate('([key,pref,s])=>{localStorage.setItem(key,JSON.stringify(s));localStorage.setItem(pref,JSON.stringify({rendererVersion:2,quality:"low",muted:true,touch:false}))}',[SAVE,PREF,staged])
            self.page.reload(wait_until='load',timeout=DEADLINE*1000)
            self.home()
            readback = self.page.evaluate('(k)=>JSON.parse(localStorage.getItem(k))',SAVE)
            self.check('exact ordinary saved body survived reload',readback==staged,critical=True)
            self.launch()
            initial = self.read()
            self.entry['initial'] = compact(initial['diagnostics'])
            self.check('active staged vehicle',initial['diagnostics']['motion']['vehicle']==c['vehicle'],critical=True)
            deadline = time.monotonic()
            value = self.wait('real stream loaded target, pending/detailPending zero, building null, detailed>=1',self.streaming_ready)
            d = value['diagnostics']
            self.entry['streamReady'] = compact(d)
            self.entry['streamReadyWallSeconds'] = time.monotonic()-deadline
            self.health(c,[d],'stationary')
            self.check('staged XZ/yaw retained',distance_xz(d['position'],c['pos'])<.4
                and abs(math.atan2(math.sin(d['motion']['yaw']-c['yaw']),math.cos(d['motion']['yaw']-c['yaw'])))<.02,
                {'requested':c,'actual':d['position'],'yaw':d['motion']['yaw']})
            if 'expectedSurface' in c:
                self.check('expected surface within .4m',abs(d['surface']-c['expectedSurface'])<.4,
                           {'surface':d['surface'],'expected':c['expectedSurface']})
            mode = d['motion'].get('cameraView')
            self.check('initial third camera (before has no first-person feature)',
                       mode=='third' if phase=='after' else mode in (None,'third'),mode)
            old = self.report['runs'].get('before',{}).get('cases',{}).get(c['name']) if phase=='after' else None
            label = c['view']+'-third'
            target = old.get('screenshots',{}).get(label,{}).get('diagnostics',{}).get('simTime') if old else None
            value = self.capture(label,target if target is not None else self.args.capture_sim)
            if target is not None:
                self.entry['captureTimeComparison'] = {
                    'simulationTimeMatched': self.entry['screenshots'][label]['simulationTimeMatched'],
                    'beforeSimTime': target,
                    'afterCaptureBracket': self.entry['screenshots'][label]['captureSimulationBracket']}
                self.check('paired stationary camera XZ yaw pitch',
                    distance_xz(value['diagnostics']['position'],old['screenshots'][label]['diagnostics']['position'])<.4
                    and abs(value['diagnostics']['motion']['yaw']-old['screenshots'][label]['diagnostics']['motion']['yaw'])<.02
                    and abs(value['diagnostics']['motion']['pitch']-old['screenshots'][label]['diagnostics']['motion']['pitch'])<.02,
                    {'beforeSimTime':target,'afterCaptureBracket':self.entry['screenshots'][label]['captureSimulationBracket'],
                     'delta':self.entry['screenshots'][label]['simTimeDelta'],
                     'method':'Stationary pose pair. Natural wait only; actual time differences reported, never clock-written.'})
            if c['view']=='bird':
                cam = camera(value)
                self.check('saved HELI bird camera looks down at roads',cam.get('position') is not None
                    and cam['position'][1]>value['diagnostics']['surface']+30
                    and cam.get('forward',[0,0,0])[1]<-.2,cam)
                self.entry['flightAcceptance'] = {'claimed':False,'reason':'Only ordinary saved high-altitude HELI hover, no flight input'}
            elif phase=='after':
                self.page.keyboard.press('v')
                first = self.wait('trusted V changes actual cameraView to first',
                                  lambda v:v['diagnostics']['motion'].get('cameraView')=='first')
                self.capture('ground-first')
                keys = self.page.evaluate('()=>window.__urbanRoadQA.keys')
                self.check('every after ground has first-person trusted-V picture',
                           first['diagnostics']['motion'].get('cameraView')=='first'
                           and any(k['code']=='KeyV' and k['isTrusted'] for k in keys))
            else:
                self.entry['firstPerson'] = {'available':False,'build':'before 1.3.8',
                                            'reason':'Feature nonexistent; no first-person baseline claimed'}
            self.gps(c,self.read())
            if c['drive']:
                self.drive(c)
            if c.get('chase'):
                self.chase(c)
            # A real trusted pause writes the final normal save; no state repair.
            self.page.keyboard.press('Escape')
            self.page.locator('#setBtn').wait_for(state='visible')
            final = self.read()
            saved = self.page.evaluate('(k)=>JSON.parse(localStorage.getItem(k))',SAVE)
            fp = self.args.out / f'{phase}-{c["name"]}-final-save.json'
            dump(fp,saved)
            self.entry['final'] = compact(final['diagnostics'])
            self.entry['finalSavedSnapshot'] = {'path':str(fp),'sha256':digest(saved)}
            self.check('all original vehicle IDs retained',set(v['id'] for v in seed['motion']['vehicles'])
                       <=set(v['id'] for v in saved['motion']['vehicles']))
            self.check('no bank mission payout replay',saved['action']['mission']=='done' and saved['action']['paid'] is True
                       and [s['cash'] for s in saved['stats']]==[s['cash'] for s in staged['stats']])
            if old:
                self.check('identical before/after staged save',old['stagedSaveSHA256']==self.entry['stagedSaveSHA256'])
                pair = {'stagedSaveIdentical':old['stagedSaveSHA256']==self.entry['stagedSaveSHA256'],
                    'before':old.get('screenshots',{}).get(label),'after':self.entry['screenshots'].get(label),
                    'comparison':'Third-view matched save pair only; after-first is additional, not a nonexistent before-first match'}
                self.report.setdefault('pairs',{})[c['name']] = pair
        except Exception:
            self.entry['exception'] = traceback.format_exc()
            self.check('case completed',False,self.entry['exception'])
            try:
                self.capture('failure')
            except Exception as exc:
                self.entry['artifactError'] = str(exc)
        finally:
            try:
                self.finish_observer(c)
            except Exception as exc:
                self.check('observer evidence recorded',False,str(exc))
            ctx.close()
            self.page = None
            self.entry = None
            self.persist()

    def frozen_checks(self):
        self.name = None
        for phase,run in self.report['runs'].items():
            self.phase = phase
            expected = self.report['freeze']['documents'][phase]['sha256']
            self.check('all document body hashes frozen',bool(run['documents']) and all(r.get('sha256')==expected
                       and r['status']==200 for r in run['documents']),run['documents'])
            self.check('no external request attempted',not run['blockedRequests'],run['blockedRequests'])
            self.check('no pageerror',not run['pageErrors'],run['pageErrors'])
            errors = [m for m in run['console'] if m['type']=='error']
            self.check('no console error',not errors,errors)
            self.check('no HTTP or request failures',not run['httpErrors'] and not run['requestFailures'],
                       {'http':run['httpErrors'],'requests':run['requestFailures']})
        freeze = self.report['freeze']
        self.phase = None
        self.check('local frozen game and marker unchanged',sha(self.args.candidate_file.read_bytes())==freeze['candidateSHA256']
                   and sha(self.args.ready.read_bytes())==freeze['readySHA256'])


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__,formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--url',default='http://127.0.0.1:8211/game.html?telemetry=1')
    parser.add_argument('--before-url',default='http://127.0.0.1:8211/before.html?telemetry=1')
    parser.add_argument('--out',type=Path,default=Path('/tmp/ls139/evidence'))
    parser.add_argument('--cases',required=True,help='Inline JSON or filename: list / {cases:[...]}')
    parser.add_argument('--phase',choices=('before','after','both'),default='both')
    parser.add_argument('--seed',type=Path,help='Optional complete ordinary v1 fixture, e.g. tests/fixtures/stable-1.1-save.json; fresh baseline seed is still captured first')
    parser.add_argument('--drive',action='store_true',help='Opt first eligible v0 ground case into actual trusted W 60m drive')
    parser.add_argument('--capture-sim',type=float,default=5,help='Natural earliest third-view capture simTime; never sets simulation time (default 5)')
    parser.add_argument('--ready',type=Path,default=Path('/tmp/ls139/CANDIDATE_READY'))
    parser.add_argument('--candidate-file',type=Path,default=Path('/tmp/ls139/freeze/game.html'))
    args = parser.parse_args(argv)
    try:
        local_url(args.url)
        local_url(args.before_url)
        if not number(args.capture_sim) or not 0 <= args.capture_sim <= 18:
            raise ValueError('--capture-sim must be finite within 0..18')
        args.out = args.out.expanduser().resolve()
        if args.out == ROOT or ROOT in args.out.parents:
            raise ValueError('--out must be outside source project; no evidence/pycache source writes')
        args.ready = args.ready.expanduser().resolve()
        args.candidate_file = args.candidate_file.expanduser().resolve()
        if args.seed:
            args.seed = args.seed.expanduser().resolve()
        cases = load_cases(args.cases)
        if args.drive:
            first = next((c for c in cases if c['vehicle']=='v0'),None)
            if first is None:
                raise ValueError('--drive needs an eligible v0 ground case')
            first['drive'] = True
    except (ValueError,OSError,TypeError,KeyError) as exc:
        parser.error(str(exc))
    args.out.mkdir(parents=True,exist_ok=True)
    try:
        suite = Suite(args,cases)
    except (ValueError,OSError,KeyError,TypeError) as exc:
        parser.error(str(exc))
    dump(args.out/'urban-roads-cases.json',cases)
    try:
        suite.preflight()  # Read-only and before Chromium; never create readiness.
        from playwright.sync_api import sync_playwright
        with sync_playwright() as pw:
            browser = pw.chromium.launch(executable_path='/usr/bin/chromium',headless=True,args=[
                '--no-sandbox','--disable-dev-shm-usage','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader'])
            suite.report['browser'] = {'version':browser.version,'executable':'/usr/bin/chromium','mode':'single finite sequential headless Chromium'}
            try:
                seed = suite.fresh_seed(browser)
                phases = ('before','after') if args.phase=='both' else (args.phase,)
                for phase in phases:
                    for c in cases:
                        print('Urban roads QA:',phase,c['name'],c['view'],'ordinary save/reload',flush=True)
                        suite.case(browser,phase,c,seed)
                suite.frozen_checks()
            finally:
                browser.close()
        suite.report['status'] = 'failed' if suite.report['failures'] else 'passed'
    except Exception:
        suite.report['status'] = 'failed'
        suite.report['exception'] = traceback.format_exc()
        suite.report['failures'].append('suite exception')
        print(suite.report['exception'],file=sys.stderr,flush=True)
    suite.report['finishedAt'] = time.time()
    suite.persist()
    print(json.dumps({'status':suite.report['status'],'failures':suite.report['failures'],
                      'report':str(suite.path)},ensure_ascii=False),flush=True)
    return int(bool(suite.report['failures']))


if __name__ == '__main__':
    raise SystemExit(main())

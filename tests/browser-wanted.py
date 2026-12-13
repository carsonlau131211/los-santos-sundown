#!/usr/bin/env python3
"""Frozen-candidate wanted QA; ordinary v1 save/reload and trusted keys only.

Run AFTER the parent freezes and serves the candidate (this script does neither):
  python3 tests/browser-wanted.py --url http://127.0.0.1:8207/game.html?telemetry=1 --out /tmp/ls137-wanted

One /usr/bin/chromium headless browser, ANGLE SwiftShader, sequential contexts.
The only game-state writes are ordinary localStorage saves on the initial HOME
screen, followed by normal reload/Launch. Gameplay uses trusted W/F/Escape.
lsDiagnostics(), DOM and existing localStorage saves are read-only observations.
No runtime teleport, clock/RNG changes, scene writes, game hooks, LLM, server or
build. One pure Node atlas import before browser startup checks road geometry.

street/ring are five-simulation-second driving/chase checks, NOT full laps.
escape-clear is an intentionally unseen TIMER/cleanup/persistence test: two
saved wrecks occupy the two-car budget, remote saved cops retire naturally, and
three stars have no helicopter. It is NOT evidence of escaping while driving.
The event contract has no timestamps: escape timing is bracketed by successive
read-only simulation samples, never presented as a precise event timestamp.
All evidence goes to --out, which must be outside the source project.
"""
import argparse
import copy
import hashlib
import json
import math
import subprocess
import sys
import time
import traceback
from pathlib import Path
from urllib.parse import parse_qs, urlparse

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
EXPECTED_BUILD = json.loads((ROOT / 'package.json').read_text())['version']
FIXTURE = ROOT / 'tests/fixtures/stable-1.1-save.json'
SAVE = 'ls-sundown:v1'
PREF = 'ls-sundown:settings'
STREET = [2.5, .18, 24]
# Drive a real outer lane, rather than intentionally meeting police head-on on the center line.
RING = [5706, 40, -200]
CHROMIUM = '/usr/bin/chromium'
SHORT_WAIT = 120
ESCAPE_WAIT = 180
POLL_MS = 200
KEY_OBSERVER = r"""(() => {
  window.__wantedQA = {keys: []};
  for (const type of ['keydown', 'keyup']) addEventListener(type, e => {
    if (['KeyW','KeyF','Escape'].includes(e.code))
      window.__wantedQA.keys.push({type,code:e.code,key:e.key,
        isTrusted:e.isTrusted,repeat:e.repeat,time:performance.now()});
  }, true);
})();"""
READ = r"""(key) => ({diagnostics: window.lsDiagnostics(),
  save: JSON.parse(localStorage.getItem(key)),
  localStorageKeys: Object.keys(localStorage).sort(),
  hud: {money:document.querySelector('#money')?.textContent,
    stars:document.querySelector('#stars')?.textContent,
    goal:document.querySelector('#goal')?.textContent,
    hints:document.querySelector('#hints')?.textContent,
    telemetry:document.querySelector('#telemetry')?.textContent,
    toast:document.querySelector('#toast')?.textContent},
  observedAt:new Date().toISOString()})"""
# Pure atlas only, not main/action/motion, no browser imports and no mutations.
ATLAS_QUERY = r"""
import {ROADS,surfaceAt,isWater} from './src/atlas.js';
const project=(x,z,r)=>{const dx=r.bx-r.ax,dz=r.bz-r.az;
  const t=Math.max(0,Math.min(1,((x-r.ax)*dx+(z-r.az)*dz)/(dx*dx+dz*dz)));
  return Math.hypot(x-r.ax-t*dx,z-r.az-t*dz);};
const roads=ROADS.filter(r=>project(2.5,24,r)<300||project(5700,-200,r)<400)
  .map(r=>Object.fromEntries(['id','route','kind','width','ax','ay','az','bx','by','bz'].map(k=>[k,r[k]])));
const points=[[5000,-5000],[5010,-5000]].map(([x,z])=>({x,z,y:surfaceAt(x,z),water:isWater(x,z)}));
console.log(JSON.stringify({roads,remoteOfficers:points,
  street:{surface:surfaceAt(2.5,24,.18),water:isWater(2.5,24)},
  ring:{surface:surfaceAt(5706,-200,40),water:isWater(5706,-200)}}));
"""


def sha(value):
    return hashlib.sha256(value).hexdigest()


def dump(path, value):
    path.write_text(json.dumps(value, indent=2, ensure_ascii=False, allow_nan=False) + '\n')


def xyz(value):
    return [value[k] for k in ('x', 'y', 'z')] if isinstance(value, dict) else list(value)


def finite_vec(value):
    try:
        p = xyz(value)
        return len(p) == 3 and all(isinstance(v, (int, float)) and not isinstance(v, bool)
                                   and math.isfinite(v) for v in p)
    except (KeyError, TypeError):
        return False


def wallets(save):
    return [s['cash'] for s in save['stats']]


def cops(d):
    return [p for p in d['action']['people'] if p.get('kind') == 'cop']


def stage(seed, pos, stars, drive):
    """Only edits a copy of a normal save BEFORE starting a case."""
    s = copy.deepcopy(seed)
    s['hero'] = 0
    s['skill'] = 0  # Ordinary inactive-skill baseline; never activate bullet time.
    m = s['motion']
    vid = 'v0' if drive else None
    m.update(hero=0, pos=list(pos), yaw=math.pi, pitch=.035, vehicle=vid, speed=0)
    m['heroes'][0].update(pos=list(pos), yaw=math.pi, pitch=.035, vehicle=vid,
                          vel=[0, 0, 0], parachute=False, falling=0)
    if drive:
        v = next(v for v in m['vehicles'] if v['id'] == vid)
        assert v['type'] == 'sport'
        v.update(pos=list(pos), yaw=math.pi, rotation=[0, math.pi, 0],
                 vel=[0, 0, 0], speed=0, ai=False, owner=0, protected=True)
    s['action'].update(mission='done', paid=True, stars=stars,
                       heat=[0, 1, 6, 13, 24, 38][stars], hidden=0, seen=False,
                       policeCars=[], wanted=[], escapePeak=stars,
                       escapeCount=0, lastEscapeReward=0)
    # Original clock, all three wallets, bank hacks/guards, ammo, paint/nitro,
    # waypoint and all seventeen original vehicle records remain otherwise intact.
    assert len(m['vehicles']) == 17
    return s


def wreck(ident, z):
    return {'id': ident, 'x': 0, 'y': .18, 'z': z, 'yaw': 0,
            'fib': False, 'roadblock': False, 'vel': [0, 0, 0],
            'hull': 0, 'hp': 0, 'burn': 0, 'burnBlame': False, 'wreck': True,
            'crashLock': 0, 'yawRate': 0, 'spin': 0, 'age': 0, 'wreckAge': 0}


def road_projection(point, road):
    x, y, z = xyz(point)
    dx, dz = road['bx'] - road['ax'], road['bz'] - road['az']
    length2 = dx * dx + dz * dz
    t = max(0, min(1, ((x - road['ax']) * dx + (z - road['az']) * dz) / length2))
    distance = math.hypot(x - road['ax'] - t * dx, z - road['az'] - t * dz)
    road_y = road['ay'] + t * (road['by'] - road['ay'])
    return {'distance': distance, 'heightError': abs(y - road_y), 't': t,
            'route': road.get('route'), 'kind': road.get('kind'),
            'width': road.get('width'), 'road': road}


class Suite:
    def __init__(self, args):
        self.args = args
        self.path = args.out / 'wanted-report.json'
        self.page = None
        self.current = None
        self.case = None
        self.cursor = 0
        self.event_seq = 0
        self.last_sim = None
        self.atlas = None
        self.report = {
            'status': 'running', 'url': args.url, 'checks': {}, 'failures': [], 'cases': {},
            'documents': [], 'requests': [], 'requestFailures': [], 'httpErrors': [],
            'pageErrors': [], 'consoleErrors': [], 'blockedRequests': [], 'trustedKeys': [],
            'harness': {'path': str(Path(__file__).resolve()),
                        'sha256': sha(Path(__file__).read_bytes())},
            'fixture': {'path': str(FIXTURE), 'sha256': sha(FIXTURE.read_bytes())},
            'viewport': {'width': 800, 'height': 500},
            'method': {'browser': 'One headless /usr/bin/chromium; ANGLE SwiftShader; sequential cases',
                       'staging': 'Normal v1 localStorage write on initial home screen only, then reload/Launch',
                       'gameplay': 'Trusted Playwright W/F/Escape only; no runtime state writes',
                       'observation': 'Read-only lsDiagnostics(), DOM and existing localStorage; event-only key listener',
                       'simulation': 'Wait for actual simTime; never change time, RNG, scene or game hooks',
                       'timing': '120s per short segment; 180s for the genuine 15-simulation-second unseen timer',
                       'scope': 'No server/build, LLM, full-ring-lap or hardware/FPS performance claims'},
            'knownLimits': [
                'Cap assertions cover every recorded sample, not unobserved intervals between samples.',
                'Action state is authoritative only in an ordinary saved snapshot (Launch/autosave/Escape); no action.state() hook is used.',
                'wantedEscape events have no timestamp; the report gives first-observation simulation brackets.',
                'escape-clear stages wrecks and unseen remote officers: it tests the real timer/cleanup, not driving escape or fresh crime.',
                'Fresh collision crime is intentionally not forced; browser-impacts.py covers impact physics. Incidental wantedImpact events are retained.',
                'Helicopter mechanics are not asserted when the public diagnostics contract has no heli field. Five-star street gameplay remains a smoke case, not proof of air AI correctness.',
                'Saved owner is inferred from matching active hero/global vehicle IDs plus protected/non-AI flags; motion diagnostics do not expose runtime owner directly.',
                'Atlas geometry is imported once from source and hashed; it is corroborative only. Actual served HTML body hashes identify the frozen candidate.',
            ]}
        self.persist()

    def persist(self):
        dump(self.path, self.report)

    def check(self, name, ok, detail=None, critical=False):
        name = (self.current + ': ' if self.current else '') + name
        self.report['checks'][name] = {'passed': bool(ok), 'detail': detail}
        if not ok and name not in self.report['failures']:
            self.report['failures'].append(name)
        self.persist()
        if critical and not ok:
            raise AssertionError(name + ': ' + json.dumps(detail, ensure_ascii=False))

    def keys(self):
        if self.page is None or self.page.is_closed():
            return
        keys = self.page.evaluate('()=>window.__wantedQA?.keys ?? []')
        self.report['trustedKeys'].extend({'case': self.current, **e} for e in keys[self.cursor:])
        self.cursor = len(keys)

    def observe(self, phase):
        value = self.page.evaluate(READ, SAVE)
        d = value['diagnostics']
        if not isinstance(d, dict) or not isinstance(d.get('action', {}).get('cars'), list):
            raise AssertionError('Missing public diagnostics action.cars contract')
        if not isinstance(d['action'].get('people'), list):
            raise AssertionError('Missing public diagnostics action.people contract')
        cars = d['action']['cars']
        new_events = [e for e in d.get('events', []) if e['seq'] > self.event_seq]
        for event in new_events:
            self.case['eventObservations'].append({**event, 'phase': phase,
                'firstObservedSimTime': d['simTime'],
                'simulationBracket': [self.last_sim, d['simTime']],
                'bracketMeaning': 'Observed between polls, not an event timestamp'})
        if d.get('events'):
            self.event_seq = max(self.event_seq, max(e['seq'] for e in d['events']))
        sample = {'phase': phase, 'simTime': d['simTime'], 'frames': d['frames'],
                  'position': d['position'], 'hp': d['hp'], 'stars': d['action'].get('stars'),
                  'hidden': d['action'].get('hidden'), 'seen': d['action'].get('seen'),
                  'escapeCount': d['action'].get('escapeCount'),
                  'escapePeak': d['action'].get('escapePeak'),
                  'lastEscapeReward': d['action'].get('lastEscapeReward'),
                  'policeCarLimit': d['action'].get('policeCarLimit'),
                  'carCount': len(cars), 'copCount': len(cops(d)), 'cars': cars,
                  'activeVehicle': d['motion']['vehicle'], 'speed': d['motion'].get('speed')}
        self.case['samples'].append(sample)
        self.last_sim = d['simTime']
        if len(cars) > 2 or len(cops(d)) > 2:
            self.check('two-car/two-officer budget at every sampled instant', False, sample, critical=True)
        if not finite_vec(d['position']) or any(not finite_vec(c) for c in cars):
            self.check('finite actor/car positions', False, sample, critical=True)
        return value

    def snapshot(self, label, value=None):
        value = value or self.observe(label)
        self.keys()
        path = self.args.out / f'{self.current}-{label}.json'
        dump(path, value)
        self.case['snapshots'][label] = {'path': str(path), 'sha256': sha(path.read_bytes()),
                                       'full': value,
                                       'saveFreshness': 'Current only if game just saved normally; otherwise last autosave'}
        self.persist()
        return value

    def screenshot(self, filename):
        path = self.args.out / filename
        self.page.screenshot(path=str(path), full_page=True, timeout=30000)
        self.case['screenshots'].append({'path': str(path), 'sha256': sha(path.read_bytes()),
                                       'capture': 'Actual unaltered Chromium page pixels'})
        self.persist()

    def response(self, response):
        if response.status >= 400:
            self.report['httpErrors'].append({'case': self.current, 'url': response.url, 'status': response.status})
        if response.request.resource_type != 'document':
            return
        record = {'case': self.current, 'url': response.url, 'status': response.status}
        try:
            body = response.body()
            digest = sha(body)
            path = self.args.out / f'http-document-{digest}.html'
            if not path.exists():
                path.write_bytes(body)
            record.update(sha256=digest, bytes=len(body), path=str(path), headers=response.headers)
        except Exception as exc:
            record['bodyReadError'] = str(exc)
        self.report['documents'].append(record)

    def begin(self, browser, name, seed):
        self.current = name
        self.cursor = self.event_seq = 0
        self.last_sim = None
        self.case = {'samples': [], 'eventObservations': [], 'snapshots': {}, 'screenshots': []}
        self.report['cases'][name] = self.case
        seed_path = self.args.out / f'{name}-seed.json'
        dump(seed_path, seed)
        self.case['seed'] = {'path': str(seed_path), 'sha256': sha(seed_path.read_bytes()), 'full': seed}
        context = browser.new_context(viewport=self.report['viewport'], device_scale_factor=1)
        context.add_init_script(KEY_OBSERVER)
        target = urlparse(self.args.url)

        def route(r):
            parsed = urlparse(r.request.url)
            if parsed.scheme in ('data', 'blob', 'about') or (parsed.scheme, parsed.netloc) == (target.scheme, target.netloc):
                r.continue_()
            else:
                self.report['blockedRequests'].append({'case': name, 'url': r.request.url})
                r.abort()

        context.route('**/*', route)
        p = self.page = context.new_page()
        p.set_default_timeout(30000)
        p.on('pageerror', lambda e: self.report['pageErrors'].append({'case': name, 'error': str(e)}))
        p.on('console', lambda m: self.report['consoleErrors'].append({'case': name, 'error': m.text}) if m.type == 'error' else None)
        p.on('request', lambda r: self.report['requests'].append({'case': name, 'url': r.url, 'method': r.method, 'resourceType': r.resource_type}))
        p.on('requestfailed', lambda r: self.report['requestFailures'].append({'case': name, 'url': r.url, 'failure': r.failure}))
        p.on('response', self.response)
        try:
            p.goto(self.args.url, wait_until='load', timeout=SHORT_WAIT * 1000)
            p.locator('#home').wait_for(state='visible')
            # This is the only staging write. No queue or post-pagehide init write.
            self.check('staging only on home before any game launch', p.locator('#launch').is_visible()
                       and not p.locator('body').evaluate('(el)=>el.classList.contains("playing")'), critical=True)
            p.evaluate('''([key,pref,save])=>{
              localStorage.clear();
              localStorage.setItem(key,JSON.stringify(save));
              localStorage.setItem(pref,JSON.stringify({rendererVersion:2,quality:'low',muted:true,touch:false}));
            }''', [SAVE, PREF, seed])
            p.reload(wait_until='load', timeout=SHORT_WAIT * 1000)
            self.cursor = 0
            home_save = p.evaluate('(key)=>JSON.parse(localStorage.getItem(key))', SAVE)
            self.check('normal reload reads exact staged v1 save', home_save == seed, critical=True)
            self.launch()
            initial = self.snapshot('launch')
            self.check('candidate build ' + EXPECTED_BUILD, initial['diagnostics'].get('build') == EXPECTED_BUILD, initial['diagnostics'].get('build'))
            public_action = initial['diagnostics']['action']
            self.check('public wanted diagnostics contract', public_action.get('policeCarLimit') == 2
                       and all(k in public_action for k in ('hidden', 'seen', 'escapePeak', 'escapeCount', 'lastEscapeReward')),
                       {k: public_action.get(k) for k in ('hidden', 'seen', 'escapePeak', 'escapeCount', 'lastEscapeReward', 'policeCarLimit')}, critical=True)
            self.check('initial expected ordinary position', math.dist(xyz(initial['diagnostics']['position']), seed['motion']['pos']) < .7,
                       initial['diagnostics']['position'], critical=True)
            return context, initial
        except Exception:
            context.close()
            raise

    def launch(self):
        self.page.locator('#launch').click()
        self.page.wait_for_function('()=>typeof window.lsDiagnostics==="function" && window.lsDiagnostics().frames>=1',
                                    timeout=SHORT_WAIT * 1000)
        self.page.locator('#home').wait_for(state='hidden')

    def wait(self, phase, predicate, timeout=SHORT_WAIT):
        start = time.monotonic()
        while time.monotonic() - start < timeout:
            value = self.observe(phase)
            if predicate(value):
                self.case.setdefault('waits', []).append({'phase': phase, 'wallSeconds': time.monotonic() - start,
                                                        'timeoutSeconds': timeout, 'endSimTime': value['diagnostics']['simTime']})
                self.persist()
                return value
            self.page.wait_for_timeout(POLL_MS)
        self.snapshot(phase + '-timeout', value)
        raise AssertionError(f'{phase}: bounded wait exceeded {timeout}s; last simTime={value["diagnostics"]["simTime"]}')

    def pause(self, label, verify=False):
        self.page.keyboard.press('Escape')
        self.page.locator('#setBtn').wait_for(state='visible')
        value = self.snapshot(label)
        if verify:
            self.page.wait_for_timeout(1100)
            after = self.snapshot(label + '-still-paused')
            self.check('real pause freezes simulation and saved action clock',
                       value['diagnostics']['simTime'] == after['diagnostics']['simTime']
                       and value['save']['action']['clock'] == after['save']['action']['clock']
                       and value['save']['action'] == after['save']['action']
                       and wallets(value['save']) == wallets(after['save']),
                       {'beforeSimTime': value['diagnostics']['simTime'], 'afterSimTime': after['diagnostics']['simTime'],
                        'beforeActionClock': value['save']['action']['clock'], 'afterActionClock': after['save']['action']['clock']}, critical=True)
        return value

    def resume(self):
        self.page.keyboard.press('Escape')
        self.page.locator('#modal').wait_for(state='hidden')

    def preservation(self, seed, value, expected_cash):
        save = value['save']
        self.check('ordinary version1 and same key', save.get('version') == 1 and SAVE in value['localStorageKeys'])
        self.check('all three wallets exact', wallets(save) == expected_cash, {'expected': expected_cash, 'actual': wallets(save)})
        for field in ('hero', 'weapon', 'ammo', 'waypoint'):
            self.check('preserved ' + field, save.get(field) == seed.get(field), {'expected': seed.get(field), 'actual': save.get(field)})
        fields = ('mission', 'paid', 'hacks', 'guards', 'guardLeft')
        self.check('no replay or mutation of bank payout state', all(seed['action'].get(k) == save['action'].get(k) for k in fields),
                   {k: save['action'].get(k) for k in fields})
        old = {v['id']: v for v in seed['motion']['vehicles']}
        new = {v['id']: v for v in save['motion']['vehicles']}
        self.check('all seventeen original vehicle IDs retained', len(old) == 17 and set(old) <= set(new),
                   {'originalCount': len(old), 'currentCount': len(new), 'missing': sorted(set(old) - set(new))})
        changes = [{'id': vid, 'field': k, 'before': v[k], 'after': new.get(vid, {}).get(k)}
                   for vid, v in old.items() for k in ('type', 'paint', 'nitro')
                   if k in v and v[k] != new.get(vid, {}).get(k)]
        self.check('original vehicle styles/paint/nitro retained', not changes, changes)
        # AI traffic and chase contact may legitimately change position/hull.

    def spawn_geometry(self, value, ring):
        events = [e for e in self.case['eventObservations'] if e['type'] == 'policeSpawn']
        results = []
        for event in events:
            data = event['data']
            candidates = [road_projection(data, r) for r in self.atlas['roads'] if r.get('route') == data.get('route')]
            on_road = [p for p in candidates if p['distance'] <= p['width'] / 2 - 1.0 and p['heightError'] < .25]
            best = min(candidates, key=lambda p: p['distance'] + p['heightError'] * 2) if candidates else None
            distance = math.dist([data['x'], data['z']], [RING[0], RING[2]] if ring else [STREET[0], STREET[2]])
            valid = bool(on_road) and 34 <= distance <= 97 and isinstance(data.get('yaw'), (int, float)) and math.isfinite(data['yaw'])
            if ring:
                valid = valid and data.get('route') == 'ring' and abs(data['y'] - 40) < .25
            results.append({'id': data.get('id'), 'event': event, 'initialAnchorDistance': distance, 'bestRoadProjection': best, 'passed': valid})
        self.case['spawnRoadEvidence'] = results
        ids = {c['id'] for c in value['diagnostics']['action']['cars']}
        self.check('two genuine policeSpawn events cover both current IDs on real roads',
                   len(ids) == 2 and ids <= {r['id'] for r in results if r['passed']}, results, critical=True)

    def chase(self, browser, seed, ring=False):
        name = 'ring-chase' if ring else 'street-chase'
        staged = stage(seed, RING if ring else STREET, 3 if ring else 5, True)
        context, initial = self.begin(browser, name, staged)
        try:
            acquired = self.wait('spawn-wait', lambda v: v['diagnostics']['simTime'] > 3
                                 and len(v['diagnostics']['action']['cars']) == 2)
            self.snapshot('two-pursuers', acquired)
            self.spawn_geometry(acquired, ring)
            start = acquired['diagnostics']
            start_cars = {c['id']: c for c in start['action']['cars']}
            self.check('FIB shares the two-car budget', any(c.get('type') == 'fib' for c in start_cars.values())
                       and len(start_cars) == 2, list(start_cars.values()), critical=True)
            self.check('active owned sports car', start['hero'] == 0 and start['motion']['hero'] == 0
                       and start['motion']['vehicle'] == 'v0' and start['motion']['heroes'][0]['vehicle'] == 'v0', critical=True)
            if 'heli' in start['action']:
                self.check('public helicopter flag matches stars', bool(start['action']['heli']) == (not ring), start['action']['heli'])
            else:
                self.case['helicopterEvidence'] = 'No public heli field: five-star visual smoke only; no mechanical helicopter assertion.'
            index = len(self.case['samples'])
            self.page.keyboard.down('w')
            try:
                driven = self.wait('trusted-W-drive', lambda v: v['diagnostics']['simTime'] >= start['simTime'] + 5)
            finally:
                self.page.keyboard.up('w')
                self.keys()
            end = driven['diagnostics']
            drive_samples = self.case['samples'][index:]
            movements = []
            for ident, car in start_cars.items():
                positions = [c for s in drive_samples for c in s['cars'] if c['id'] == ident]
                maximum = max((math.dist(xyz(car), xyz(p)) for p in positions), default=0)
                movements.append({'id': ident, 'type': car.get('type'), 'samples': len(positions),
                                  'maxDisplacementMeters': maximum, 'sameIdAtEnd': any(c['id'] == ident for c in end['action']['cars'])})
            self.case['drive'] = {'startSimTime': start['simTime'], 'endSimTime': end['simTime'],
                                  'simulationSeconds': end['simTime'] - start['simTime'],
                                  'sampleCount': len(drive_samples), 'movements': movements,
                                  'playerDisplacementMeters': math.dist(xyz(start['position']), xyz(end['position'])),
                                  'claim': 'Short real W drive and moving same-ID pursuers; not a complete ring lap'}
            self.check('real W held for at least five simulation seconds', end['simTime'] - start['simTime'] >= 5 and len(drive_samples) >= 2, self.case['drive'])
            self.check('player genuinely drove more than three meters', self.case['drive']['playerDisplacementMeters'] > 3
                       and end['motion']['vehicle'] == 'v0', self.case['drive'], critical=True)
            self.check('each original pursuit ID moved more than three meters and survives',
                       len(movements) == 2 and all(m['maxDisplacementMeters'] > 3 and m['sameIdAtEnd'] for m in movements), movements)
            self.snapshot('driven', driven)
            self.screenshot('ring-chase.png' if ring else 'actualstreet-chase.png')
            saved = self.pause('driven-saved', verify=True)
            action = saved['save']['action']
            self.check('saved action also obeys two-car/two-officer limit', len(action['policeCars']) <= 2 and len(action['wanted']) <= 2, action)
            active = next(v for v in saved['save']['motion']['vehicles'] if v['id'] == 'v0')
            self.check('saved matching hero/global ownership and protection', saved['save']['motion']['vehicle'] == 'v0'
                       and saved['save']['motion']['heroes'][0]['vehicle'] == 'v0'
                       and active.get('protected') is True and active.get('ai') is False, active)
            self.preservation(staged, saved, wallets(staged))
            self.resume()
            self.page.keyboard.press('f')
            exited = self.wait('trusted-F-exit', lambda v: v['diagnostics']['motion']['vehicle'] is None)
            self.check('trusted F actually exited sports car', exited['diagnostics']['motion']['vehicle'] is None)
            final = self.pause('final')
            self.case['finalDiagnostics'] = final['diagnostics']
            self.case['finalSavedActionState'] = final['save']['action']
        except Exception:
            self.failure_artifacts()
            raise
        finally:
            self.finish_case(context)

    def escape(self, browser, seed):
        staged = stage(seed, STREET, 3, False)
        staged['action']['policeCars'] = [wreck('pursuit-91', 70), wreck('pursuit-92', -70)]
        remote = self.atlas['remoteOfficers']
        assert all(not p['water'] and finite_vec(p) for p in remote), 'Remote officer atlas positions must be dry and finite'
        staged['action']['wanted'] = [{**{k: p[k] for k in ('x', 'y', 'z')}, 'hp': 90, 'fib': False} for p in remote]
        context, initial = self.begin(browser, 'escape-clear', staged)
        try:
            self.case['claim'] = 'Genuine unseen timer, wreck cleanup, generic reward and persistence ONLY; not a driving escape.'
            self.check('zero hidden timer staged; no shortcut', staged['action']['hidden'] == 0 and staged['action']['seen'] is False)
            # Launch itself saves normally. Far cops may already have retired by
            # the first frame; do not pretend they must still be observable.
            self.check('both staged wrecks restored and still block new spawning',
                       {c['id'] for c in initial['diagnostics']['action']['cars']} == {'pursuit-91', 'pursuit-92'}
                       and all(c['wreck'] for c in initial['diagnostics']['action']['cars']), initial['diagnostics']['action']['cars'], critical=True)
            early = self.wait('unseen-before-clear', lambda v: v['diagnostics']['simTime'] >= 1)
            self.check('three stars still active before timer', early['diagnostics']['action']['stars'] == 3, early['diagnostics']['action']['stars'])
            paused = self.pause('timer-paused', verify=True)
            self.check('ordinary saved hidden timer naturally advances from zero', 0 < paused['save']['action']['hidden'] < 3
                       and paused['save']['action']['seen'] is False, paused['save']['action'], critical=True)
            self.check('far saved officers retired, not teleported into sight', not paused['save']['action']['wanted'], paused['save']['action']['wanted'])
            self.resume()
            timer_wall_start = time.monotonic()
            before_clear = self.wait('hidden-14-before-clear', lambda v: v['diagnostics']['action']['hidden'] >= 14
                                     or v['diagnostics']['action']['stars'] == 0, timeout=ESCAPE_WAIT)
            self.snapshot('hidden-14-before-clear', before_clear)
            d14 = before_clear['diagnostics']['action']
            self.check('14.x actual hidden seconds still three stars with no reward',
                       14 <= d14['hidden'] < 15 and d14['stars'] == 3 and d14['seen'] is False
                       and d14['escapeCount'] == 0 and d14['lastEscapeReward'] == 0
                       and wallets(before_clear['save']) == wallets(staged)
                       and len(d14['cars']) == 2 and all(c['wreck'] for c in d14['cars'])
                       and not any(e['type'] == 'wantedEscape' for e in before_clear['diagnostics']['events']),
                       {'action': d14, 'wallets': wallets(before_clear['save']), 'simTime': before_clear['diagnostics']['simTime']}, critical=True)
            remaining = max(1, ESCAPE_WAIT - (time.monotonic() - timer_wall_start))
            cleared = self.wait('genuine-unseen-15s', lambda v: any(e['type'] == 'wantedEscape' for e in v['diagnostics']['events']), timeout=remaining)
            self.snapshot('escape-event-observed', cleared)
            self.screenshot('escape-clear.png')
            actual = self.pause('cleared-saved', verify=True)
            action = actual['save']['action']
            evidence = [e for e in self.case['eventObservations'] if e['type'] == 'wantedEscape']
            self.check('one wantedEscape with peak3 reward1500 count1', len(evidence) == 1 and evidence[0]['data'] == {'peakStars': 3, 'reward': 1500, 'count': 1}, evidence, critical=True)
            bracket = evidence[0]['simulationBracket']
            self.check('escape timer observed at approximately fifteen genuine simulation seconds',
                       bracket[0] is not None and bracket[0] <= 15.1 and 14.95 <= bracket[1] <= 15.8
                       and bracket[1] - bracket[0] <= 1.25, {'simulationBracket': bracket, 'expectedSeconds': 15, 'notExactEventTimestamp': True})
            self.check('no fresh pursuers spawned during successful concealment', not any(e['type'] == 'policeSpawn' for e in self.case['eventObservations']))
            self.check('no incidental impact crime in unseen timer case', not any(e['type'] == 'wantedImpact' for e in self.case['eventObservations']))
            self.check('all recorded pre-clear samples genuinely unseen', all(s['seen'] is False for s in self.case['samples'] if s['stars'] == 3),
                       {'preClearSamples': sum(s['stars'] == 3 for s in self.case['samples'])})
            self.check('all wanted flags and pursuit bodies cleared', action['stars'] == 0 and action['heat'] == 0
                       and action['hidden'] == 0 and action['seen'] is False and not action['wanted'] and not action['policeCars']
                       and not actual['diagnostics']['action']['cars'] and not cops(actual['diagnostics']), action, critical=True)
            self.check('generic escape ledger exactly once', action.get('escapeCount') == 1 and action.get('lastEscapeReward') == 1500 and action.get('escapePeak') == 0, action)
            expected = wallets(staged)
            expected[staged['hero']] += 1500
            self.preservation(staged, actual, expected)
            # Normal production home button saves; reload only the completed save.
            # No second staging write, queue, seed replacement or debug callback.
            self.page.locator('#homeBtn').click()
            self.page.locator('#home').wait_for(state='visible')
            home = self.page.evaluate('(key)=>JSON.parse(localStorage.getItem(key))', SAVE)
            self.check('ordinary return-home retains reward once', wallets(home) == expected and home['action']['escapeCount'] == 1)
            self.keys()
            self.page.reload(wait_until='load', timeout=SHORT_WAIT * 1000)
            self.cursor = self.event_seq = 0
            self.last_sim = None
            self.launch()
            reload_start = self.snapshot('completed-reloaded')
            start_sim = reload_start['diagnostics']['simTime']
            self.wait('completed-reload-observe', lambda v: v['diagnostics']['simTime'] >= start_sim + 3)
            final = self.pause('final', verify=True)
            self.preservation(staged, final, expected)
            final_action = final['save']['action']
            self.check('reload no wanted/reward/bank replay', final_action['stars'] == 0 and not final_action['wanted']
                       and not final_action['policeCars'] and final_action['escapeCount'] == 1
                       and final_action['lastEscapeReward'] == 1500
                       and not any(e['type'] == 'wantedEscape' for e in final['diagnostics']['events']), final_action, critical=True)
            self.case['finalDiagnostics'] = final['diagnostics']
            self.case['finalSavedActionState'] = final_action
        except Exception:
            self.failure_artifacts()
            raise
        finally:
            self.finish_case(context)

    def failure_artifacts(self):
        for operation in (lambda: self.snapshot('failure'), lambda: self.screenshot(self.current + '-failure.png')):
            try:
                operation()
            except Exception as exc:
                self.case.setdefault('artifactErrors', []).append(str(exc))

    def finish_case(self, context):
        try:
            self.keys()
        except Exception as exc:
            self.case.setdefault('artifactErrors', []).append(str(exc))
        samples = self.case['samples']
        self.case['sampleCounts'] = {'total': len(samples), 'drive': sum(s['phase'] == 'trusted-W-drive' for s in samples),
                                     'maxActionCars': max((s['carCount'] for s in samples), default=0),
                                     'maxOfficers': max((s['copCount'] for s in samples), default=0)}
        self.check('two-car/two-officer budget in all recorded samples', bool(samples)
                   and all(s['carCount'] <= 2 and s['copCount'] <= 2 for s in samples), self.case['sampleCounts'])
        context.close()
        self.page = None
        self.persist()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--url', required=True)
    parser.add_argument('--out', required=True, type=Path)
    args = parser.parse_args()
    parsed = urlparse(args.url)
    if parsed.scheme not in ('http', 'https') or not parsed.netloc:
        parser.error('--url must be the already-served frozen candidate HTTP(S) URL')
    if parse_qs(parsed.query).get('telemetry') != ['1']:
        parser.error('--url must include exactly telemetry=1 for read-only diagnostics')
    args.out = args.out.expanduser().resolve()
    if args.out == ROOT or ROOT in args.out.parents:
        parser.error('--out must be outside /home/ubuntu/ls-game; no source-project evidence writes')
    args.out.mkdir(parents=True, exist_ok=True)
    suite = Suite(args)
    try:
        seed = json.loads(FIXTURE.read_text())
        assert seed['version'] == 1 and len(seed['motion']['vehicles']) == 17
        print('Wanted QA: pure atlas geometry read; no server/build startup.', flush=True)
        result = subprocess.run(['node', '--input-type=module', '-e', ATLAS_QUERY], cwd=ROOT,
                                text=True, capture_output=True, timeout=30, check=True)
        suite.atlas = json.loads(result.stdout)
        atlas_path = args.out / 'wanted-atlas-geometry.json'
        dump(atlas_path, suite.atlas)
        suite.report['atlas'] = {'path': str(atlas_path), 'sha256': sha(atlas_path.read_bytes()),
                                 'sourcePath': str(ROOT / 'src/atlas.js'), 'sourceSHA256': sha((ROOT / 'src/atlas.js').read_bytes()),
                                 'mode': 'One pure Node import before browser startup; no live browser imports',
                                 'stderr': result.stderr}
        with sync_playwright() as pw:
            browser = pw.chromium.launch(executable_path=CHROMIUM, headless=True, args=[
                '--no-sandbox', '--disable-dev-shm-usage', '--use-gl=angle',
                '--use-angle=swiftshader', '--enable-unsafe-swiftshader'])
            suite.report['browser'] = {'version': browser.version, 'executable': CHROMIUM,
                                       'requestedRenderer': 'ANGLE SwiftShader', 'browserLaunchCount': 1,
                                       'noHardwarePerformanceClaim': True}
            try:
                for name, run in [('street-chase', lambda: suite.chase(browser, seed)),
                                  ('ring-chase', lambda: suite.chase(browser, seed, ring=True)),
                                  ('escape-clear', lambda: suite.escape(browser, seed))]:
                    print('Wanted QA:', name, flush=True)
                    try:
                        run()
                    except Exception as exc:
                        suite.report['failures'].append(name + ' execution: ' + str(exc))
                        suite.report['cases'].setdefault(name, {})['exception'] = traceback.format_exc()
                        suite.persist()
            finally:
                browser.close()
        suite.current = None
        docs = suite.report['documents']
        hashes = {d.get('sha256') for d in docs}
        suite.check('immutable actual served HTML body across all loads/reloads', bool(docs) and len(hashes) == 1
                    and None not in hashes and all(d['status'] == 200 for d in docs),
                    {'bodySHA256': sorted(str(h) for h in hashes), 'documentLoads': len(docs)})
        for key, label in [('pageErrors', 'no browser page errors'), ('consoleErrors', 'no browser console errors'),
                           ('requestFailures', 'no failed requests'), ('httpErrors', 'no HTTP errors'),
                           ('blockedRequests', 'no external assets required')]:
            suite.check(label, not suite.report[key], suite.report[key])
        keys = suite.report['trustedKeys']
        suite.check('only genuine trusted W/F/Escape observations', bool(keys) and all(k['isTrusted'] for k in keys)
                    and {'KeyW', 'KeyF', 'Escape'} <= {k['code'] for k in keys},
                    {'eventCount': len(keys), 'codes': sorted({k['code'] for k in keys}), 'untrusted': [k for k in keys if not k['isTrusted']]})
        for name in ('street-chase', 'ring-chase'):
            ks = [k for k in keys if k['case'] == name]
            suite.check(name + ' recorded trusted down/up W and F', all(any(k['type'] == typ and k['code'] == code
                        and k['isTrusted'] for k in ks) for typ in ('keydown', 'keyup') for code in ('KeyW', 'KeyF')), ks)
        for name in ('street-chase', 'ring-chase', 'escape-clear'):
            suite.check(name + ' completed full final diagnostics/save evidence', 'finalDiagnostics' in suite.report['cases'].get(name, {})
                        and 'finalSavedActionState' in suite.report['cases'].get(name, {}))
        required_shots = {'street-chase': 'actualstreet-chase.png', 'ring-chase': 'ring-chase.png', 'escape-clear': 'escape-clear.png'}
        suite.check('three actual required screenshots from this run exist', all((args.out / f).is_file()
                    and any(Path(s['path']).name == f for s in suite.report['cases'].get(name, {}).get('screenshots', []))
                    for name, f in required_shots.items()), required_shots)
    except Exception:
        suite.report['failures'].append('harness execution')
        suite.report['exception'] = traceback.format_exc()
    suite.report['status'] = 'passed' if not suite.report['failures'] else 'failed'
    suite.persist()
    print(suite.report['status'].upper(), suite.path, flush=True)
    if suite.report['failures']:
        print('\n'.join(suite.report['failures']), file=sys.stderr)
    return 0 if suite.report['status'] == 'passed' else 1


if __name__ == '__main__':
    raise SystemExit(main())

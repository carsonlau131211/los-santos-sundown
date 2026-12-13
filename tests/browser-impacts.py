#!/usr/bin/env python3
"""Built-game impact and live-quality regression tests (no production writes).

README
======
Build/integrate the game first. In another terminal, from the repository root:
    python3 -m http.server 8174 --bind 127.0.0.1
Install Python Playwright only if needed (no npm dependency):
    python3 -m pip install playwright
    python3 -m playwright install chromium
Run:
    python3 tests/browser-impacts.py
    python3 tests/browser-impacts.py --screenshots /tmp/ls-impact-evidence \
        --output /tmp/ls-impact-evidence/report.json
Optional: --case graphics|controls|fixture|person|vehicle, --headed,
--executable /path/to/chromium, --url http://localhost:8174/index.html.
Exit 0 means every selected case passed; otherwise exit 1. JSON includes failures,
console/page/network errors, actual unmasked GL renderer, fixtures and diagnostics.
No server is started, build performed, or product file written by this test.

Method/limits
-------------
Each case uses a fresh browser context, 640x360 viewport and device scale 1.
Math.random is an LCG installed BEFORE game initialization, not a game-state cheat.
Physics cases explicitly select low quality through preferences. Graphics starts
with empty preferences and requires ultra by default, then exercises all four
live settings through the real UI. Only original v1 localStorage saves are edited:
we relocate the player/starter car and park existing traffic using motion.state's
normal fields, then RELOAD. No writable diagnostics, module imports, damage calls,
synthetic collision events, DOM keyboard dispatch or altered simulation clocks.
All impacts come from Playwright keyboard.down('w') and the normal game loop.
NPCs are selected from actual seeded diagnostics, never injected or moved. Bounded
retries accommodate their real wandering. A stationary taxi roadblock is an
existing AI taxi saved as non-AI, exercising genuine unoccupied-car inertia.
Ignition/explosion events are recorded if observed, not artificially triggered or
claimed as separate coverage. Software GL is allowed but reported honestly; use
--executable/--headed on a GPU host for hardware evidence. This test needs the
opt-in window.lsDiagnostics contract on the ACTUAL built index.html, not src.
Runtime is bounded per wait/case; cases run sequentially to limit GPU resources.
"""
import argparse
import copy
import hashlib
import json
import math
import os
from pathlib import Path
import sys
import time
import traceback
from urllib.parse import urlsplit, urlunsplit, parse_qsl, urlencode

from playwright.sync_api import sync_playwright

SAVE = 'ls-sundown:v1'
PREF = 'ls-sundown:settings'
# Optional software-renderer startup allowance; defaults retain prior behavior.
FRAME_TIMEOUT = int(os.environ.get('PLAYWRIGHT_FRAME_TIMEOUT_MS', '25000'))
SEED = 0x51A7
RNG = """(() => { let seed = %d; Math.random = () =>
    ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
    // Apply queued original-format storage AFTER old page's pagehide autosave,
    // BEFORE new page's production modules read it. No runtime objects touched.
    const key='ls-impact-test:next-save', queued=sessionStorage.getItem(key);
    if(queued) { localStorage.setItem('ls-sundown:v1',queued); sessionStorage.removeItem(key); }
})();"""
DIAG = '() => window.lsDiagnostics()'


def require(condition, message):
    if not condition:
        raise AssertionError(message)


def xyz(value):
    """Accept read-only telemetry vectors, never mutate their source."""
    if isinstance(value, (list, tuple)) and len(value) >= 3:
        return [float(n) for n in value[:3]]
    if isinstance(value, dict):
        if value.get('nodes'):
            points = [xyz(n.get('p', n) if isinstance(n, dict) else n) for n in value['nodes']]
            return [sum(p[i] for p in points)/len(points) for i in range(3)]
        for key in ('position', 'pos', 'vel', 'velocity'):
            if key in value:
                return xyz(value[key])
        if all(k in value for k in ('x', 'z')):
            return [float(value['x']), float(value.get('y', 0)), float(value['z'])]
    raise AssertionError(f'Unrecognized telemetry vector: {value!r}')


def distance(a, b):
    return math.dist(xyz(a), xyz(b))


def speed(v):
    return math.sqrt(sum(n*n for n in xyz(v)))


def car(d, ident='v0'):
    return next(v for v in d['motion']['vehicles'] if v['id'] == ident)


def event_data(event):
    return event.get('data', {})


def events(d, kind, after=0):
    return [e for e in d['events'] if e['type'] == kind and e['seq'] > after]


def last_seq(d):
    return max((e['seq'] for e in d['events']), default=0)


def open_point(x, z, solids, radius=1.6):
    if x < -178 or abs(x) > 345 or abs(z) > 345:
        return False
    return not any(s.get('y', 0) < 2 and s.get('y', 0)+s.get('h', 10) > .2
                   and abs(x-s['x']) < s['w']/2+radius
                   and abs(z-s['z']) < s['d']/2+radius for s in solids)


def corridor(start, end, solids):
    a, b = xyz(start), xyz(end)
    return all(open_point(a[0]+(b[0]-a[0])*i/24,
                          a[2]+(b[2]-a[2])*i/24, solids) for i in range(25))


class Case:
    def __init__(self, browser, args, name, report):
        self.args, self.name, self.report = args, name, report
        self.context = browser.new_context(viewport={'width': 640, 'height': 360},
                                           device_scale_factor=1)
        self.context.add_init_script(RNG % SEED)
        self.page = self.context.new_page()
        self.page.set_default_timeout(60000)
        report.update(consoleErrors=[], pageErrors=[], networkErrors=[], snapshots={})
        self.page.on('console', lambda m: report['consoleErrors'].append(m.text)
                     if m.type == 'error' else None)
        self.page.on('pageerror', lambda e: report['pageErrors'].append(str(e)))
        self.page.on('requestfailed', lambda r: report['networkErrors'].append(
            {'url': r.url, 'failure': r.failure}))
        self.page.on('response', self.record_document)
        self.page.on('response', lambda r: report['networkErrors'].append(
            {'url': r.url, 'status': r.status}) if r.status >= 400 else None)

    def record_document(self, response):
        if response.request.resource_type == 'document' and response.status == 200:
            self.report.setdefault('testedDocuments', []).append({
                'url': response.url, 'sha256': hashlib.sha256(response.body()).hexdigest(),
                'bytes': len(response.body()), 'time': time.time()})

    def diag(self):
        d = self.page.evaluate(DIAG)
        require(isinstance(d, dict), 'Diagnostics must return a pure object')
        for key in ('quality', 'graphics', 'events', 'street', 'action', 'motion',
                    'solids', 'hero', 'hp', 'position', 'frames'):
            require(key in d, f'Missing diagnostics contract key: {key}')
        return d

    def home(self, low=True):
        self.page.goto(self.args.url, wait_until='load')
        self.page.evaluate('([save,pref,low]) => {localStorage.removeItem(save); '
                           'localStorage.removeItem(pref); if(low) '
                           'localStorage.setItem(pref,JSON.stringify({quality:"low",muted:true}));}',
                           [SAVE, PREF, low])
        self.page.reload(wait_until='load')

    def start(self):
        self.page.locator('#launch').click()
        self.page.wait_for_function('() => typeof window.lsDiagnostics === "function" '
                                    '&& window.lsDiagnostics()?.frames > 0', timeout=FRAME_TIMEOUT)
        self.page.locator('#home').wait_for(state='hidden')
        self.report['renderer'] = self.page.evaluate("""() => {
            const c=document.querySelector('#game canvas');
            const gl=c && (c.getContext('webgl2') || c.getContext('webgl'));
            if(!gl) return null;
            const ext=gl.getExtension('WEBGL_debug_renderer_info');
            return {unmaskedRenderer:ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : null,
                unmaskedVendor:ext ? gl.getParameter(ext.UNMASKED_VENDOR_WEBGL) : null,
                renderer:gl.getParameter(gl.RENDERER), vendor:gl.getParameter(gl.VENDOR),
                version:gl.getParameter(gl.VERSION), contextLost:gl.isContextLost()};
        }""")
        require(self.report['renderer'] and not self.report['renderer']['contextLost'],
                'Actual game WebGL context missing/lost')
        require(self.report['renderer']['unmaskedRenderer'],
                'WEBGL_debug_renderer_info unavailable; cannot record real unmasked renderer')
        return self.diag()

    def frames(self, n=5):
        initial = self.diag()['frames']
        self.page.wait_for_function('(n) => window.lsDiagnostics().frames >= n',
                                    arg=initial+n, timeout=FRAME_TIMEOUT)
        return self.diag()

    def snapshot(self, label, d=None):
        self.report['snapshots'][label] = d or self.diag()
        if self.args.screenshots:
            path = Path(self.args.screenshots)/f'{self.name}-{label}.png'
            self.page.screenshot(path=str(path))

    def pause(self):
        self.page.keyboard.press('Escape')
        self.page.locator('#setBtn').wait_for(state='visible')

    def saved(self):
        self.pause()  # The real Escape handler saves the current original-format state.
        value = self.page.evaluate('(k) => JSON.parse(localStorage.getItem(k))', SAVE)
        require(value and value['version'] == 1, 'Expected original v1 save')
        return value

    def reload_save(self, value):
        # pagehide invokes the normal save(), so queue the fixture for next init.
        self.page.evaluate('([k,v]) => {const s=JSON.stringify(v); localStorage.setItem(k,s); '
                           'sessionStorage.setItem("ls-impact-test:next-save",s);}', [SAVE, value])
        self.page.reload(wait_until='load')
        return self.start()

    def drive_until(self, predicate, seconds=10):
        sim_start = self.diag()['simTime']
        end = time.monotonic()+max(60,seconds*14)
        self.page.keyboard.down('w')
        try:
            while time.monotonic() < end:
                d = self.diag()
                if predicate(d):
                    return d
                if d['simTime']-sim_start>=seconds: break
                self.page.wait_for_timeout(80)
        finally:
            self.page.keyboard.up('w')
        raise AssertionError(f'No expected real W-driven impact within {seconds} simulation seconds')

    def finish(self):
        require(not self.report['pageErrors'], f'Page errors: {self.report["pageErrors"]}')
        require(not self.report['consoleErrors'], f'Console errors: {self.report["consoleErrors"]}')
        require(not self.report['networkErrors'], f'Network errors: {self.report["networkErrors"]}')

    def close(self):
        self.context.close()


def fixture_save(base, solids, position, yaw=0, velocity=0, roadblock=None):
    """Transparent saved-game arrangement, not runtime state manipulation."""
    saved = copy.deepcopy(base)
    saved['hero'], saved['skill'] = 0, 0
    saved['stats'][0]['hp'] = 100
    saved['stats'][0]['cool'] = 0
    m = saved['motion']
    parking = [[x, .18, z] for x in (330, 315, 300, -165)
               for z in range(-320, 341, 20) if open_point(x, z, solids, 3)]
    require(len(parking) >= len(m['vehicles']), 'Not enough open off-route parking spaces')
    for v, point in zip(m['vehicles'], parking):
        if v['type'] not in ('boat', 'heli', 'jet'):
            v.update(pos=point, vel=[0, 0, 0], speed=0, ai=False)
    starter = next(v for v in m['vehicles'] if v['id'] == 'v0')
    starter.update(pos=list(position), yaw=yaw,
                   vel=[-math.sin(yaw)*velocity, 0, -math.cos(yaw)*velocity],
                   speed=velocity, ai=False, rotation=[0, yaw, 0])
    if roadblock:
        target_id, point = roadblock
        target = next(v for v in m['vehicles'] if v['id'] == target_id)
        target.update(pos=list(point), yaw=yaw+math.pi, vel=[0, 0, 0],
                      speed=0, ai=False, rotation=[0, yaw+math.pi, 0])
    m.update(pos=list(position), yaw=yaw, hero=0, vehicle='v0', speed=velocity)
    if m.get('heroes'):
        for h in m['heroes']:
            h['vehicle'] = None
            h['vel'] = [0, 0, 0]
        m['heroes'][0].update(pos=list(position), yaw=yaw, vehicle='v0', vel=[0, 0, 0])
    return saved


def graphics(c):
    c.home(low=False)
    c.page.locator('#settings').click()
    for quality in ('low', 'medium', 'high', 'ultra'):
        c.page.locator(f'button[data-quality="{quality}"]').wait_for(state='visible')
    c.page.locator('#close').click()
    d = c.start()
    require(d['quality'] == 'ultra', 'Fresh preferences must default to ultra')
    c.snapshot('default-ultra', c.frames(5))
    modes = {}
    for quality in ('low', 'medium', 'high', 'ultra'):
        c.page.locator('#pause').click()
        c.page.locator('#setBtn').click()
        c.page.locator(f'button[data-quality="{quality}"]').click()
        require(c.diag()['quality'] == quality, f'Live quality did not switch to {quality}')
        c.page.locator('#close').click()
        c.page.locator('#modal').wait_for(state='hidden')
        post = c.frames(5)
        require(post['quality'] == quality, 'Quality changed back after rendering')
        require(isinstance(post['graphics'], dict) and post['graphics'], 'Missing live graphics info')
        # Keep full graphics metadata: implementation-specific keys are not guessed.
        info = post['graphics']
        for key in ('activeQuality', 'quality'):
            if key in info:
                require(info[key] == quality, f'Graphics {key} is stale after switch')
        if 'dynamicShadows' in info:
            require(info['dynamicShadows'] == (quality != 'low'), 'Shadow configuration is not live')
        if 'drawingBuffer' in info:
            require(info['drawingBuffer']['width'] > 0 and info['drawingBuffer']['height'] > 0,
                    'Post-switch render target has zero area')
        modes[quality] = post['graphics']
        c.snapshot(quality, post)
    require(modes['low'] != modes['ultra'], 'Low and ultra report identical graphics configuration')
    c.report['graphicsModes'] = modes


def controls(c):
    c.home()
    d = c.start()
    require(d['motion']['vehicle'] is None, 'New game should start on foot')
    c.page.keyboard.press('f')
    c.page.wait_for_function('() => window.lsDiagnostics().motion.vehicle === "v0"')
    before = c.diag()
    c.page.keyboard.down('w')
    try:
        c.page.wait_for_function('(p) => {const d=window.lsDiagnostics(); '
            'return Math.hypot(d.position.x-p[0],d.position.z-p[2])>1 || '
            'Math.hypot(d.motion.pos[0]-p[0],d.motion.pos[2]-p[2])>1;}',
            arg=xyz(before['position']))
    finally:
        c.page.keyboard.up('w')
    require(distance(c.diag()['position'], before['position']) > 1, 'W did not physically drive car')
    c.pause()
    paused = c.diag()
    c.page.keyboard.down('w')
    c.page.wait_for_timeout(350)
    c.page.keyboard.up('w')
    require(distance(c.diag()['position'], paused['position']) < .01, 'Paused game moved')
    c.page.keyboard.press('Escape')
    c.page.locator('#modal').wait_for(state='hidden')
    c.frames(3)
    c.page.keyboard.press('f')
    c.page.wait_for_function('() => window.lsDiagnostics().motion.vehicle === null')
    require(distance(c.diag()['position'], car(c.diag())['pos']) > 1, 'F exit did not move hero beside car')
    c.page.keyboard.press('e')
    ability_save = c.page.evaluate('(k) => JSON.parse(localStorage.getItem(k))', SAVE)
    require(ability_save['skill'] > 0 and ability_save['stats'][0]['cool'] > 0,
            'Normal E key did not activate hero ability and cooldown')
    c.snapshot('normal-controls')


def fixture(c):
    c.home()
    d = c.start()
    base = c.saved()
    start = [7.3, .18, 28]
    require(corridor(start, [7.3, .18, 10], d['solids']), 'Lamp approach is blocked by a solid')
    d = c.reload_save(fixture_save(base, d['solids'], start))
    lamp = min((f for f in d['street']['fixtures'] if f['kind'] in ('lamp', 'streetlight')),
               key=lambda f: math.hypot(f['x']-7.3, f['z']-10))
    require(math.hypot(lamp['x']-7.3, lamp['z']-10) < .2, 'Expected lamp fixture missing')
    require(not lamp['detached'], 'Lamp already detached before driving')
    require(distance(car(d)['pos'], start) < .5 and d['motion']['vehicle'] == 'v0',
            'Saved lamp approach was not restored faithfully')
    c.snapshot('before', d)
    seq = last_seq(d)
    hit = c.drive_until(lambda s: any(event_data(e).get('id') == lamp['id']
                                     for e in events(s, 'fixtureBreak', seq)))
    e = next(e for e in events(hit, 'fixtureBreak', seq) if event_data(e).get('id') == lamp['id'])
    require(event_data(e).get('speed', 0) > 0, 'Lamp break lacks genuine positive impact speed')
    require(distance(hit['position'], start) > 3, 'Car did not physically traverse lamp approach')
    after = c.frames(8)
    broken = next(f for f in after['street']['fixtures'] if f['id'] == lamp['id'])
    require(broken['detached'], 'Event emitted but lamp remained attached')
    require(distance(broken['position'], lamp['position']) > .15,
            'Broken lamp did not physically displace')
    c.snapshot('after', after)
    c.report['impact'] = e


def person(c):
    c.home()
    initial = c.start()
    base = c.saved()
    # New-game launch and continue are different startup flows (restore creates
    # model/material objects and consumes RNG). Calibrate using an existing save
    # with the SAME hero/session and parked-traffic fixture as every trial.
    c.reload_save(fixture_save(base, initial['solids'], [3, .18, 24]))
    c.pause()
    observed = c.diag()
    c.report['calibration'] = {'flow': 'existing-v1-save reload',
                               'hero': observed['hero'], 'people': observed['action']['people']}
    solids = observed['solids']
    # Prefer road-strip NPCs over beach pedestrians, but never manufacture an NPC.
    candidates = []
    for npc in observed['action']['people']:
        if npc['kind'] != 'npc':
            continue
        target = xyz(npc)
        if target[0] < -120:
            continue
        for yaw in (0, math.pi/2, math.pi, -math.pi/2):
            start = [target[0]+math.sin(yaw)*6, .18, target[2]+math.cos(yaw)*6]
            beyond = [target[0]-math.sin(yaw)*3, .18, target[2]-math.cos(yaw)*3]
            if corridor(start, beyond, solids):
                candidates.append((npc, start, yaw))
                break
    require(candidates, 'No reachable actual seeded NPC with a clear 6m approach')
    failures = []
    for attempt, (npc, start, yaw) in enumerate(candidates[:4], 1):
        d = c.reload_save(fixture_save(base, solids, start, yaw, 0))
        c.pause()
        d = c.diag()
        actual = next((p for p in d['action']['people'] if p['id'] == npc['id']), None)
        if not actual or distance(actual, npc) > 2:
            failures.append(f'Attempt {attempt}: seeded NPC not reproduced within 2m')
            continue
        c.snapshot(f'before-{attempt}', d)
        seq = last_seq(d)
        c.page.keyboard.press('Escape')
        c.page.locator('#modal').wait_for(state='hidden')
        try:
            hit = c.drive_until(lambda s: any(event_data(e).get('id') == npc['id']
                for e in events(s, 'personImpact', seq)), seconds=9)
        except AssertionError as exc:
            failures.append(f'Attempt {attempt}: {exc}')
            continue
        e = next(e for e in events(hit, 'personImpact', seq)
                 if event_data(e).get('id') == npc['id'])
        data = event_data(e)
        require(data.get('speed', 0) > 0 and 50 <= data.get('amount', 0) <= 250,
                'NPC impact lacks real speed or dropped cash amount')
        require(data.get('source') == 'vehicle', 'NPC hit was not car contact')
        require(distance(hit['position'], start) > 1, 'Car did not physically approach NPC')
        old_ids = {str(r.get('id', r.get('personId'))) for r in d['action']['ragdolls']}
        new = [r for r in hit['action']['ragdolls']
               if str(r.get('id', r.get('personId'))) not in old_ids]
        require(new, 'NPC impact event produced no new visible ragdoll')
        rag = next((r for r in new if r.get('id') == data['id']), None)
        require(rag, 'Impact produced no ragdoll linked to the civilian ID')
        after = c.frames(8)
        later = [r for r in after['action']['ragdolls']
                 if r.get('id', r.get('personId')) == rag.get('id', rag.get('personId'))]
        require(later, 'Ragdoll disappeared before physical observation')
        require(distance(later[0], actual) > .15, 'NPC ragdoll did not displace from impact location')
        require(distance(later[0], rag) > .02, 'Ragdoll has no observable post-impact motion')
        cash = [item for item in after['action']['cash']
                if item['id'] == data['id'] and item['amount'] == data['amount']]
        collected = [event for event in events(after, 'cashPickup', seq)
                     if event_data(event).get('id') == data['id']
                     and event_data(event).get('amount') == data['amount']]
        require(cash or collected, 'No matching 50–250 dollar cash item or confirmed pickup')
        if cash:
            require(math.hypot(cash[0]['x']-later[0]['x'], cash[0]['z']-later[0]['z']) < .15,
                    'Cash is not following its matching ragdoll in the ground plane')
        # The token is rendered only once the ragdoll has landed. Confirm a visible
        # pickup or a real collection before taking the screenshot / pausing to save.
        c.page.wait_for_function("""([id,amount]) => {const d=window.lsDiagnostics();
            return d.action.cash.some(c=>c.id===id && c.amount===amount && c.available)
                || d.events.some(e=>e.type==='cashPickup' && e.data.id===id && e.data.amount===amount);
        }""", arg=[data['id'],data['amount']], timeout=35000)
        landed=c.diag()
        c.report['landedCash']=[it for it in landed['action']['cash'] if it['id']==data['id'] and it['available']]
        c.report['landedCollection']=[ev for ev in events(landed,'cashPickup',seq) if event_data(ev).get('id')==data['id']]
        require(c.report['landedCash'] or c.report['landedCollection'], 'Cash did not become collectible')
        c.snapshot('after', landed)
        post_save = c.saved()
        immediate_stars = hit['action']['stars']
        severity = min(5,1+int((data['speed']-12)//12)) if data['speed'] >= 12 else 1
        require(severity <= immediate_stars <= 5, 'Player impact must immediately produce the bounded 1–5 wanted severity')
        require(0 <= post_save['action']['stars'] <= 5, 'Saved wanted state must remain bounded after landing')
        if post_save['action']['stars'] == 0:
            require(events(landed,'wantedEscape',seq), 'Zero stars after landing must have a genuine 15s escape event')
        c.report.update(impact=e, target=npc, retries=failures, cashEvidence=cash,
                        collectedEvidence=collected, wantedStars=immediate_stars, savedWantedStars=post_save['action']['stars'],
                        movement=distance(hit['position'], start))
        return
    raise AssertionError('Bounded NPC retries exhausted: ' + '; '.join(failures))


def vehicle(c):
    c.home()
    initial = c.start()
    base = c.saved()
    taxis = [v for v in initial['motion']['vehicles'] if v['type'] == 'taxi' and v['ai']]
    require(taxis, 'No actual traffic taxi available for saved stationary roadblock')
    ident = taxis[0]['id']
    start, target = [3, .18, 36], [3, .18, 24]
    require(corridor(start, [3, .18, 18], initial['solids']), 'Roadblock approach obstructed')
    d = c.reload_save(fixture_save(base, initial['solids'], start, roadblock=(ident, target)))
    require(distance(car(d)['pos'], start) < .5, 'Starter save relocated by world collision')
    require(distance(car(d, ident)['pos'], target) < .5, 'Taxi roadblock save not restored')
    require(speed(car(d, ident)['vel']) < .05, 'Taxi must start physically stationary')
    c.snapshot('before', d)
    seq = last_seq(d)
    def contact(s):
        for e in events(s, 'vehicleContact', seq):
            data = event_data(e)
            ids = data.get('ids', [data.get('a', data.get('idA')), data.get('b', data.get('idB'))])
            if 'v0' in ids and ident in ids:
                return True
        return False
    hit = c.drive_until(contact)
    e = next(e for e in events(hit, 'vehicleContact', seq)
             if contact({'events': [e]}))
    data = event_data(e)
    relative = data.get('relativeSpeed', data.get('speed', data.get('relative')))
    require(isinstance(relative, (int, float)) and relative > 0,
            'Vehicle contact must record positive real relative speed')
    require(speed(data['normal']) > .5, 'Vehicle contact missing physical normal')
    require(distance(data['beforeA'], data['afterA']) > .01
            or distance(data['beforeB'], data['afterB']) > .01,
            'Vehicle contact did not change either physical velocity')
    require(distance(hit['position'], start) > 2, 'Car did not drive into taxi')
    require(speed(car(hit, ident)['vel']) > .1, 'Stationary taxi did not receive real velocity')
    after = c.frames(8)
    require(distance(car(after, ident)['pos'], target) > .15,
            'Unoccupied taxi did not physically displace after contact')
    c.report['impact'] = e
    c.snapshot('after', after)


CASES = {'graphics': graphics, 'controls': controls, 'fixture': fixture,
         'person': person, 'vehicle': vehicle}


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--url', default='http://localhost:8174/index.html?telemetry=1')
    parser.add_argument('--case', choices=CASES, action='append', dest='cases')
    parser.add_argument('--screenshots', default=os.environ.get('SCREENSHOT'))
    parser.add_argument('--output', default=os.environ.get('OUTPUT_JSON'))
    parser.add_argument('--headed', action='store_true')
    parser.add_argument('--executable')
    args = parser.parse_args()
    url = urlsplit(args.url)
    query = dict(parse_qsl(url.query)); query['telemetry'] = '1'
    args.url = urlunsplit((url.scheme, url.netloc, url.path, urlencode(query), url.fragment))
    if args.screenshots:
        Path(args.screenshots).mkdir(parents=True, exist_ok=True)
    report = {'url': args.url, 'seed': SEED, 'cases': {}, 'started': time.time(),
              'method': 'actual built HTML; original v1 saves + reload; real keyboard; cloned diagnostics'}
    failed = False
    with sync_playwright() as p:
        options = {'headless': not args.headed,
                   'args': ['--enable-webgl', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage']}
        if args.executable:
            options['executable_path'] = args.executable
        browser = p.chromium.launch(**options)
        try:
            for name in args.cases or CASES:
                print(f'RUN {name}', flush=True)
                result = report['cases'][name] = {}
                c = Case(browser, args, name, result)
                started = time.monotonic()
                try:
                    CASES[name](c)
                    c.finish()
                    result['status'] = 'passed'
                    print(f'PASS {name}', flush=True)
                except Exception as exc:
                    failed = True
                    result.update(status='failed', error=str(exc), traceback=traceback.format_exc())
                    try:
                        c.snapshot('failure')
                    except Exception as evidence_error:
                        result['evidenceError'] = str(evidence_error)
                    print(f'FAIL {name}: {exc}', flush=True)
                finally:
                    result['seconds'] = round(time.monotonic()-started, 3)
                    c.close()
        finally:
            browser.close()
    report['finished'] = time.time()
    report['status'] = 'failed' if failed else 'passed'
    if args.output:
        path = Path(args.output)
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(report, indent=2, ensure_ascii=False)+'\n')
        print(f'Report: {path}', flush=True)
    else:
        print(json.dumps(report, indent=2, ensure_ascii=False))
    return int(failed)


if __name__ == '__main__':
    sys.exit(main())

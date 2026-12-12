#!/usr/bin/env python3
"""Shop-interior QA: real Chromium, trusted keys, ordinary save/reload only.

Run ONLY after the candidate is frozen and CANDIDATE_READY is published:
  python3 tests/browser-shop-interiors.py --url http://127.0.0.1:8205/game.html?telemetry=1 --work /tmp/ls135

Never starts a server/build or changes source, scene, clocks, randomness, or
runtime coordinates. Initial on-foot entrance poses are staged by editing a
copy of the ordinary v1.1 fixture in localStorage while still on the home screen.
Outputs are confined to WORK/evidence. Default readiness wait is zero; an
explicit --wait-ready is bounded to 300 seconds, before browser startup.
"""
import argparse
import copy
import hashlib
import json
import math
import os
import shutil
import sys
import time
import traceback
from pathlib import Path
from urllib.parse import urlparse

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
FIXTURE = ROOT / 'tests/fixtures/stable-1.1-save.json'
SAVE = 'ls-sundown:v1'
SITES = {
    'lark-bakery': {'exterior': [-8.2, .18, 39], 'origin': [-16, 400, 39]},
    'cove-mart': {'exterior': [-59.5, .18, 20.5], 'origin': [-76, 400, 28]},
}
KEY_OBSERVER = r"""(() => {
  window.__shopInteriorQA = {keys: []};
  for (const type of ['keydown','keyup']) addEventListener(type, e => {
    if (['KeyF','KeyW','KeyS','Escape'].includes(e.code))
      window.__shopInteriorQA.keys.push({type,code:e.code,key:e.key,
        isTrusted:e.isTrusted,repeat:e.repeat,time:performance.now()});
  }, true);
})();"""


def sha_bytes(value):
    return hashlib.sha256(value).hexdigest()


def dump(path, value):
    path.write_text(json.dumps(value, indent=2, ensure_ascii=False) + '\n')


def xyz(value):
    return [value[k] for k in ('x', 'y', 'z')] if isinstance(value, dict) else value


def finite_vec(value):
    return isinstance(value, list) and len(value) == 3 and all(
        isinstance(v, (float, int)) and not isinstance(v, bool) and math.isfinite(v) for v in value)


def local_position(snapshot, site):
    return [a - b for a, b in zip(xyz(snapshot['diagnostics']['position']), site['origin'])]


def wallets(snapshot):
    return [s['cash'] for s in snapshot['save']['stats']]


def ledger(snapshot, site_id):
    return snapshot['save'].get('action', {}).get('shopRobberies', {}).get(site_id)


def stage_at_entrance(seed, site_id):
    staged = copy.deepcopy(seed)
    pos = list(SITES[site_id]['exterior'])
    active = staged['hero']
    staged['motion'].update(pos=pos, yaw=0, pitch=0, vehicle=None, speed=0)
    staged['motion']['heroes'][active].update(
        pos=pos, yaw=0, pitch=0, vehicle=None, vel=[0, 0, 0], parachute=False, falling=0)
    return staged


class Suite:
    def __init__(self, args):
        self.args = args
        self.out = args.work / 'evidence'
        self.out.mkdir(parents=True, exist_ok=True)
        self.path = self.out / 'shop-interiors-report.json'
        self.report = {
            'status': 'running', 'url': args.url, 'checks': {}, 'failures': [], 'cases': {},
            'documents': [], 'requests': [], 'requestFailures': [], 'httpErrors': [],
            'pageErrors': [], 'consoleErrors': [], 'blockedRequests': [], 'trustedKeys': [],
            'harness': {'path': str(Path(__file__).resolve()),
                        'sha256': sha_bytes(Path(__file__).read_bytes())},
            'fixture': {'path': str(FIXTURE), 'sha256': sha_bytes(FIXTURE.read_bytes())},
            'viewport': {'width': 1000, 'height': 625},
            'method': ('Chromium headless, ANGLE SwiftShader; normal launch, trusted F/W/S/Escape; '
                       'ordinary localStorage v1 save staging on the home screen and normal reload. '
                       'Read-only lsDiagnostics() and actual localStorage save snapshots; '
                       'event-only observer. No runtime teleport, clock/random/scene modifications, '
                       'hardware-FPS claims, source changes, builds, or server startup.'),
            'timingScope': ('Robbery/cooldown checks use actual simulation timestamps from saves; '
                            'the harness never advances or substitutes the simulation clock.'),
        }
        self.current = None
        self.page = None
        self.cursor = 0
        self.persist()

    def persist(self):
        dump(self.path, self.report)

    def check(self, name, ok, detail=None, critical=False):
        self.report['checks'][name] = {'passed': bool(ok), 'detail': detail}
        if not ok and name not in self.report['failures']:
            self.report['failures'].append(name)
        self.persist()
        if critical and not ok:
            raise AssertionError(name + ': ' + json.dumps(detail, ensure_ascii=False))

    def keys(self):
        events = self.page.evaluate('()=>window.__shopInteriorQA?.keys ?? []')
        for event in events[self.cursor:]:
            self.report['trustedKeys'].append({'case': self.current, **event})
        self.cursor = len(events)

    def snapshot(self, label):
        data = self.page.evaluate('''(key)=>({
          diagnostics:window.lsDiagnostics(),
          save:JSON.parse(localStorage.getItem(key)),
          localStorageKeys:Object.keys(localStorage).sort(),
          hud:{money:document.querySelector('#money')?.textContent,
            stars:document.querySelector('#stars')?.textContent,
            hints:document.querySelector('#hints')?.textContent,
            goal:document.querySelector('#goal')?.textContent,
            toast:document.querySelector('#toast')?.textContent},
          observedAt:new Date().toISOString()
        })''', SAVE)
        self.keys()
        name = f'shop-{self.current}-{label}.json'
        dump(self.out / name, data)
        self.report['cases'][self.current].setdefault('snapshots', {})[label] = {
            'path': str(self.out / name), 'sha256': sha_bytes((self.out / name).read_bytes()),
            'position': data['diagnostics']['position'], 'shops': data['diagnostics'].get('shops'),
            'motion': data['save'].get('motion'), 'action': data['save'].get('action'),
            'wallets': wallets(data), 'hud': data['hud'],
        }
        self.persist()
        return data

    def screenshot(self, label):
        path = self.out / f'shop-{self.current}-{label}.png'
        self.page.screenshot(path=str(path), full_page=True, timeout=30000)
        self.report['cases'][self.current].setdefault('screenshots', {})[label] = {
            'path': str(path), 'sha256': sha_bytes(path.read_bytes()), 'fullPage': True,
            'capture': 'Actual Chromium page, unaltered pixels; normal gameplay keys only.'}
        self.persist()

    def response(self, response):
        if response.status >= 400:
            self.report['httpErrors'].append({'case': self.current, 'url': response.url, 'status': response.status})
        if response.request.resource_type != 'document':
            return
        try:
            body = response.body()
            digest = sha_bytes(body)
            path = self.out / f'shop-http-document-{digest}.html'
            if not path.exists():
                path.write_bytes(body)
            self.report['documents'].append({'case': self.current, 'url': response.url,
                'status': response.status, 'sha256': digest, 'bytes': len(body),
                'path': str(path), 'headers': response.headers})
        except Exception as exc:
            self.report['documents'].append({'case': self.current, 'url': response.url,
                'status': response.status, 'bodyReadError': str(exc)})

    def new_case(self, browser, name, seed):
        self.current = name
        self.cursor = 0
        self.report['cases'][name] = {'seed': str(self.out / f'shop-{name}-seed.json')}
        dump(self.out / f'shop-{name}-seed.json', seed)
        context = browser.new_context(viewport=self.report['viewport'], device_scale_factor=1)
        context.add_init_script(KEY_OBSERVER)

        def route(r):
            parsed = urlparse(r.request.url)
            if parsed.scheme in ('data', 'blob', 'about') or parsed.hostname in ('127.0.0.1', 'localhost', '::1'):
                r.continue_()
            else:
                self.report['blockedRequests'].append({'case': name, 'url': r.request.url})
                r.abort()

        context.route('**/*', route)
        p = self.page = context.new_page()
        p.set_default_timeout(60000)
        p.on('pageerror', lambda error: self.report['pageErrors'].append({'case': name, 'error': str(error)}))
        p.on('console', lambda message: self.report['consoleErrors'].append(
            {'case': name, 'error': message.text}) if message.type == 'error' else None)
        p.on('request', lambda request: self.report['requests'].append(
            {'case': name, 'url': request.url, 'method': request.method, 'resourceType': request.resource_type}))
        p.on('requestfailed', lambda request: self.report['requestFailures'].append(
            {'case': name, 'url': request.url, 'failure': request.failure}))
        p.on('response', self.response)
        p.goto(self.args.url, wait_until='load', timeout=60000)
        # Still on home: no started game can overwrite the seed via pagehide.
        p.evaluate('''([key,save])=>{
          localStorage.clear();sessionStorage.clear();
          localStorage.setItem(key,JSON.stringify(save));
          localStorage.setItem('ls-sundown:settings',JSON.stringify({rendererVersion:2,quality:'low',muted:true}));
        }''', [SAVE, seed])
        p.reload(wait_until='load', timeout=60000)
        self.cursor = 0
        self.launch()
        return context

    def launch(self):
        self.page.locator('#launch').click()
        self.page.wait_for_function('()=>window.lsDiagnostics?.().frames>=2', timeout=90000)
        self.page.locator('#home').wait_for(state='hidden')

    def press(self, key):
        self.page.keyboard.press(key)

    def saved_pause(self, label):
        self.press('Escape')
        self.page.locator('#setBtn').wait_for(state='visible')
        return self.snapshot(label)

    def resume(self):
        self.page.locator('#resumeBtn').click()
        self.page.locator('#modal').wait_for(state='hidden')

    def walk_to(self, site_id, key, target_z, timeout=35):
        site = SITES[site_id]
        begin = time.monotonic()
        start = self.page.evaluate('()=>window.lsDiagnostics()')
        samples = []
        self.page.keyboard.down(key)
        try:
            while time.monotonic() - begin < timeout:
                d = self.page.evaluate('()=>window.lsDiagnostics()')
                local = [a - b for a, b in zip(xyz(d['position']), site['origin'])]
                samples.append({'position': xyz(d['position']), 'local': local, 'simTime': d['simTime']})
                if (key == 'w' and local[2] <= target_z) or (key == 's' and local[2] >= target_z):
                    break
                self.page.wait_for_timeout(80)
            else:
                raise AssertionError(f'{key} did not reach local z={target_z}: {samples[-4:]}')
        finally:
            self.page.keyboard.up(key)
        self.report['cases'][self.current].setdefault('walks', []).append({
            'key': key, 'targetLocalZ': target_z, 'start': start['position'], 'samples': samples})
        self.keys()
        self.persist()

    def preservation(self, seed, actual, prefix, expected_wallets=None):
        saved = actual['save']
        self.check(prefix + ' version1 and same storage key',
                   saved['version'] == seed['version'] == 1 and SAVE in actual['localStorageKeys'])
        self.check(prefix + ' all three wallets', wallets(actual) == (expected_wallets or [x['cash'] for x in seed['stats']]), wallets(actual))
        for field in ('hero', 'weapon', 'ammo', 'waypoint'):
            self.check(prefix + ' ' + field, saved[field] == seed[field], {'before': seed[field], 'after': saved[field]})
        for field in ('radio', 'hero', 'vehicle'):
            self.check(prefix + ' motion ' + field, saved['motion'][field] == seed['motion'][field])
        self.check(prefix + ' hero vehicle ownership',
                   [h['vehicle'] for h in saved['motion']['heroes']] == [h['vehicle'] for h in seed['motion']['heroes']])
        old = {v['id']: v for v in seed['motion']['vehicles']}
        new = {v['id']: v for v in saved['motion']['vehicles']}
        self.check(prefix + ' all original vehicle ids', set(old) <= set(new))
        discrepancies = []
        for vid, before in old.items():
            # Live AI traffic can collide while a player explores or exits a room.
            # Customization is invariant for every car; hull/wreck are invariant
            # for parked/owned cars, not the independently running AI fleet.
            owned = vid in [h['vehicle'] for h in seed['motion']['heroes']]
            fields = ('type', 'paint', 'nitro', 'protected')
            if not before.get('ai') or owned:
                fields += ('hull', 'wreck')
            else:
                hull = new.get(vid, {}).get('hull')
                if not isinstance(hull, (int, float)) or not math.isfinite(hull) or not 0 <= hull <= 100:
                    discrepancies.append({'id': vid, 'field': 'AI hull bounds', 'after': hull})
            for field in fields:
                if field in before and (vid not in new or before[field] != new[vid].get(field)):
                    discrepancies.append({'id': vid, 'field': field, 'before': before[field], 'after': new.get(vid, {}).get(field)})
        self.check(prefix + ' car paint nitro hull protection', not discrepancies, discrepancies)
        self.bank_same(seed['action'], saved['action'], prefix + ' bank state')

    def bank_same(self, before, after, prefix):
        # Action.pickups is ambient ragdoll cash with ticking life/position,
        # not bank progress. The bank payout is governed by mission/hacks/paid.
        fields = ('mission', 'hacks', 'paid', 'guardLeft', 'guards')
        differences = {key: {'before': before.get(key), 'after': after.get(key)}
                       for key in fields if before.get(key) != after.get(key)}
        self.check(prefix, not differences, differences)

    def assert_inside_save(self, actual, site_id, label):
        site = SITES[site_id]
        save = actual['save']
        optional = save.get('shopInteriors', {})
        loc = optional.get('location') or {}
        self.check(label + ' optional indoor location', optional.get('version') == 1 and
                   loc.get('id') == site_id and loc.get('hero') == save['hero'] and finite_vec(loc.get('pos')) and
                   all(isinstance(loc.get(k), (int, float)) and math.isfinite(loc[k]) for k in ('yaw', 'pitch')), optional)
        for field, pos in [('motion', save['motion']['pos']),
                           ('active hero', save['motion']['heroes'][save['hero']]['pos'])]:
            self.check(label + ' safe exterior ' + field,
                       finite_vec(pos) and math.dist(pos, site['exterior']) <= 2 and pos[1] < 5, pos)

    def run_shop(self, browser, seed, site_id, high_stars=False):
        name = site_id + ('-five-stars' if high_stars else '')
        staged = stage_at_entrance(seed, site_id)
        if high_stars:
            staged['action'].update(stars=5, heat=38, hidden=0, seen=False)
        context = self.new_case(browser, name, staged)
        try:
            before = self.snapshot('before')
            shops = before['diagnostics'].get('shops', {})
            self.check(name + ' diagnostics contract', isinstance(shops.get('sites'), list) and
                       shops.get('active') is None and finite_vec(shops.get('position')), shops, critical=True)
            actual_sites = {s['id']: s for s in shops['sites']}
            self.check(name + ' two shop ids', set(actual_sites) == set(SITES), list(actual_sites))
            for sid, expected in SITES.items():
                site = actual_sites.get(sid, {})
                self.check(name + ' site contract ' + sid, all(k in site for k in
                    ('id', 'name', 'exterior', 'origin', 'entry', 'exit', 'register')) and
                    finite_vec(xyz(site.get('exterior', []))) and finite_vec(xyz(site.get('origin', []))) and
                    math.dist(xyz(site['exterior']), expected['exterior']) < .02 and
                    math.dist(xyz(site['origin']), expected['origin']) < .02, site)
            self.check(name + ' staged on foot entrance', before['diagnostics']['motion']['vehicle'] is None and
                       math.dist(xyz(before['diagnostics']['position']), SITES[site_id]['exterior']) < .25,
                       before['diagnostics']['position'], critical=True)
            initial_wallets = wallets(before)
            self.screenshot('before')
            self.press('f')
            self.page.wait_for_function('(id)=>window.lsDiagnostics().shops.active===id', arg=site_id, timeout=15000)
            indoor = self.snapshot('indoor')
            self.check(name + ' entered local [0,0,3]', math.dist(local_position(indoor, SITES[site_id]), [0, 0, 3]) < .55,
                       local_position(indoor, SITES[site_id]))
            self.check(name + ' entry wallet unchanged', wallets(indoor) == initial_wallets)
            self.assert_inside_save(indoor, site_id, name + ' entry save')
            self.screenshot('indoor')
            self.walk_to(site_id, 'w', -1.1)
            register = self.snapshot('register-before')
            pos = local_position(register, SITES[site_id])
            self.check(name + ' walked customer side', -.9 <= pos[0] <= .9 and -1.9 <= pos[2] <= -.85 and
                       math.dist(pos, [0, 0, -2.6]) <= 1.9, pos, critical=True)
            self.screenshot('register-before')
            # One genuine F, then read real localStorage immediately (not Escape-triggered persistence).
            self.press('f')
            robbed = self.snapshot('register-robbed')
            gain = wallets(robbed)[staged['hero']] - initial_wallets[staged['hero']]
            self.check(name + ' immediate integer payout 2000..5000', isinstance(gain, int) and 2000 <= gain <= 5000, gain, critical=True)
            expected_wallets = initial_wallets[:]
            expected_wallets[staged['hero']] += gain
            self.check(name + ' only active wallet credited', wallets(robbed) == expected_wallets, wallets(robbed))
            wanted = robbed['save']['action']['stars']
            self.check(name + ' wanted at least two without reset', wanted == 5 if high_stars else wanted >= 2, wanted)
            paid_ledger = ledger(robbed, site_id)
            self.check(name + ' per-id cooldown ledger', isinstance(paid_ledger, dict) and
                       paid_ledger.get('amount') == gain and paid_ledger.get('count') == 1 and
                       isinstance(paid_ledger.get('readyAt'), (int, float)) and
                       math.isfinite(paid_ledger['readyAt']) and paid_ledger['readyAt'] > robbed['save']['action']['clock'], paid_ledger)
            self.bank_same(register['save']['action'], robbed['save']['action'], name + ' robbery does not mutate bank')
            self.screenshot('register-robbed')
            for _ in range(2):
                self.press('f')
            repeat = self.snapshot('repeat-f')
            self.check(name + ' immediate repeat no duplicate gain', wallets(repeat) == expected_wallets and
                       ledger(repeat, site_id) == paid_ledger, {'wallets': wallets(repeat), 'ledger': ledger(repeat, site_id)})
            if high_stars:
                paused = self.saved_pause('escape-save')
                self.check(name + ' five stars persisted', paused['save']['action']['stars'] == 5, paused['save']['action']['stars'])
                return
            # Probe a real solid counter: W may not walk behind the register.
            d0 = self.page.evaluate('()=>window.lsDiagnostics()')
            self.page.keyboard.down('w')
            try:
                self.page.wait_for_function('(t)=>window.lsDiagnostics().simTime>=t', arg=d0['simTime'] + .8, timeout=15000)
            finally:
                self.page.keyboard.up('w')
            blocked = self.snapshot('counter-block')
            lp = local_position(blocked, SITES[site_id])
            self.check(name + ' counter blocks walking through register', -1.95 <= lp[2] <= -.8 and abs(lp[0]) < .9, lp)
            paused = self.saved_pause('escape-save')
            self.assert_inside_save(paused, site_id, name + ' Escape save')
            self.preservation(staged, paused, name + ' preserved inside', expected_wallets)
            self.keys()
            self.page.reload(wait_until='load', timeout=60000)
            self.cursor = 0
            self.launch()
            reloaded = self.snapshot('indoor-reloaded')
            self.check(name + ' reload same indoor id', reloaded['diagnostics'].get('shops', {}).get('active') == site_id,
                       reloaded['diagnostics'].get('shops'), critical=True)
            old_local = paused['save']['shopInteriors']['location']['pos']
            self.check(name + ' reload same local position', math.dist(local_position(reloaded, SITES[site_id]), old_local) < .35,
                       {'savedLocal': old_local, 'actualLocal': local_position(reloaded, SITES[site_id])})
            self.check(name + ' reload wallet ledger retained', wallets(reloaded) == expected_wallets and
                       ledger(reloaded, site_id) == paid_ledger, {'wallets': wallets(reloaded), 'ledger': ledger(reloaded, site_id)})
            self.screenshot('indoor-reloaded')
            for _ in range(3):
                self.press('f')
            retry = self.snapshot('reloaded-repeat-f')
            self.check(name + ' reload repeat still no gain', wallets(retry) == expected_wallets and
                       ledger(retry, site_id) == paid_ledger, {'wallets': wallets(retry), 'ledger': ledger(retry, site_id)})
            self.walk_to(site_id, 's', 3.2)
            exit_ready = self.snapshot('exit-ready')
            self.check(name + ' walked to exit', math.dist(local_position(exit_ready, SITES[site_id]), [0, 0, 3.8]) <= 1.5,
                       local_position(exit_ready, SITES[site_id]))
            self.press('f')
            self.page.wait_for_function('()=>window.lsDiagnostics().shops.active===null', timeout=15000)
            exited = self.snapshot('exit')
            self.check(name + ' returned safe exterior', math.dist(xyz(exited['diagnostics']['position']), SITES[site_id]['exterior']) <= 2,
                       exited['diagnostics']['position'])
            self.check(name + ' exit no wallet ledger change', wallets(exited) == expected_wallets and ledger(exited, site_id) == paid_ledger)
            self.screenshot('exit')
            final = self.saved_pause('exit-saved')
            self.check(name + ' no stale optional location outside', not final['save'].get('shopInteriors', {}).get('location'),
                       final['save'].get('shopInteriors'))
            self.preservation(staged, final, name + ' preserved after exit', expected_wallets)
        finally:
            self.keys()
            context.close()

    def run_ordinary(self, browser, seed, enriched=False):
        staged = copy.deepcopy(seed)
        name = 'ordinary-v11-custom-owners' if enriched else 'ordinary-v11-unmodified'
        if enriched:
            for hero, vid, paint, hull in [(0, 'v0', '#4972a6', 87), (1, 'v4', '#28918a', 91)]:
                staged['motion']['heroes'][hero]['vehicle'] = vid
                vehicle = next(v for v in staged['motion']['vehicles'] if v['id'] == vid)
                vehicle.update(paint=paint, hull=hull, nitro=True, protected=True, vel=[0, 0, 0], speed=0)
        self.check(name + ' original seed has no shop fields', 'shopInteriors' not in staged and
                   'shopRobberies' not in staged['action'])
        context = self.new_case(browser, name, staged)
        try:
            actual = self.saved_pause('saved')
            self.preservation(staged, actual, name)
            self.check(name + ' remains exterior', actual['diagnostics'].get('shops', {}).get('active') is None)
            self.screenshot('saved')
        finally:
            self.keys()
            context.close()

    def run_malformed(self, browser, seed):
        name = 'malformed-optional-location'
        staged = stage_at_entrance(seed, 'cove-mart')
        # Known id but invalid vector and mismatched hero: must not leak a remote-room position.
        staged['shopInteriors'] = {'version': 1, 'location': {
            'id': 'cove-mart', 'hero': 99, 'pos': [0, 'bad', -999999], 'yaw': 'bad', 'pitch': None}}
        context = self.new_case(browser, name, staged)
        try:
            actual = self.saved_pause('saved')
            self.check(name + ' ignored safely', actual['diagnostics'].get('shops', {}).get('active') is None and
                       math.dist(xyz(actual['diagnostics']['position']), SITES['cove-mart']['exterior']) < .3,
                       {'shops': actual['diagnostics'].get('shops'), 'position': actual['diagnostics']['position']})
            self.check(name + ' discarded malformed location', not actual['save'].get('shopInteriors', {}).get('location'),
                       actual['save'].get('shopInteriors'))
            self.preservation(staged, actual, name)
            self.screenshot('safe-exterior')
        finally:
            self.keys()
            context.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--url', default='http://127.0.0.1:8205/game.html?telemetry=1')
    parser.add_argument('--work', type=Path, default=Path('/tmp/ls135'))
    parser.add_argument('--wait-ready', type=int, default=0)
    parser.add_argument('--chromium', default=os.environ.get('CHROMIUM', os.environ.get('CHROMIUM_EXECUTABLE')))
    parser.add_argument('--skip-extra', action='store_true', help='Skip custom owners, five-star and malformed-location cases.')
    args = parser.parse_args()
    if urlparse(args.url).hostname not in ('127.0.0.1', 'localhost', '::1'):
        parser.error('Only local frozen candidate URLs are permitted.')
    if not 0 <= args.wait_ready <= 300:
        parser.error('--wait-ready must be between 0 and 300 seconds.')
    ready = args.work / 'CANDIDATE_READY'
    deadline = time.monotonic() + args.wait_ready
    while not ready.exists() and time.monotonic() < deadline:
        print('Awaiting published CANDIDATE_READY; browser has not started.', flush=True)
        time.sleep(min(2, max(0, deadline - time.monotonic())))
    if not ready.exists():
        print(f'NOT RUN: missing {ready}; publish READY, then invoke this test.', file=sys.stderr)
        return 2
    suite = Suite(args)
    suite.report['readiness'] = {'path': str(ready), 'sha256': sha_bytes(ready.read_bytes()), 'content': ready.read_text(errors='replace')}
    seed = json.loads(FIXTURE.read_text())
    assert seed['version'] == 1 and len(seed['motion']['vehicles']) == 17
    executable = args.chromium or shutil.which('chromium') or shutil.which('chromium-browser')
    try:
        with sync_playwright() as playwright:
            options = {'headless': True, 'args': ['--no-sandbox', '--disable-dev-shm-usage',
                '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']}
            if executable:
                options['executable_path'] = executable
            browser = playwright.chromium.launch(**options)
            suite.report['browser'] = {'version': browser.version, 'executable': executable or 'Playwright bundled Chromium'}
            try:
                cases = [('ordinary-v11', lambda: suite.run_ordinary(browser, seed)),
                         ('lark-bakery', lambda: suite.run_shop(browser, seed, 'lark-bakery')),
                         ('cove-mart', lambda: suite.run_shop(browser, seed, 'cove-mart'))]
                if not args.skip_extra:
                    cases += [('custom-owners', lambda: suite.run_ordinary(browser, seed, enriched=True)),
                              ('five-stars', lambda: suite.run_shop(browser, seed, 'lark-bakery', high_stars=True)),
                              ('malformed-location', lambda: suite.run_malformed(browser, seed))]
                for name, run in cases:
                    print('Shop QA:', name, flush=True)
                    try:
                        run()
                    except Exception as exc:
                        suite.report['failures'].append(name + ' execution: ' + str(exc))
                        suite.report['cases'].setdefault(suite.current or name, {})['exception'] = traceback.format_exc()
                        suite.persist()
            finally:
                browser.close()
        documents = suite.report['documents']
        hashes = {d.get('sha256') for d in documents}
        suite.check('immutable HTTP document across every load/reload', bool(documents) and len(hashes) == 1 and
                    None not in hashes and all(d['status'] == 200 for d in documents), {'hashes': sorted(str(h) for h in hashes), 'loads': len(documents)})
        suite.check('no browser page errors', not suite.report['pageErrors'], suite.report['pageErrors'])
        suite.check('no browser console errors', not suite.report['consoleErrors'], suite.report['consoleErrors'])
        suite.check('no failed requests', not suite.report['requestFailures'], suite.report['requestFailures'])
        suite.check('no HTTP error responses', not suite.report['httpErrors'], suite.report['httpErrors'])
        suite.check('no external requests needed', not suite.report['blockedRequests'], suite.report['blockedRequests'])
        keys = suite.report['trustedKeys']
        suite.check('actual trusted F W S Escape events', bool(keys) and all(k['isTrusted'] for k in keys) and
                    {'KeyF', 'KeyW', 'KeyS', 'Escape'} <= {k['code'] for k in keys},
                    {'eventCount': len(keys), 'codes': sorted({k['code'] for k in keys}), 'untrusted': [k for k in keys if not k['isTrusted']]})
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

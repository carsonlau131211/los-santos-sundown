#!/usr/bin/env python3
"""Exercise the built v1.3 release through UI only; diagnostics are read-only.

Run: python3 tests/browser-state50.py --wait-seconds 900
Never builds, changes production files, seeds storage, or invokes mutating APIs.
"""
import argparse
import fcntl
import hashlib
import json
import math
import os
from pathlib import Path
import time
import traceback
import urllib.request
from playwright.sync_api import sync_playwright

URL = os.getenv('GAME_URL','http://127.0.0.1:8183/index.html?telemetry=1')
WORK = Path(os.getenv('LS_QA_WORK','/tmp/ls13'))
MARKER = WORK/'CANDIDATE_READY'
OUT = WORK/'evidence'
SELECTORS = ['#chunkRadius', '[data-quality=low]', '[data-quality=medium]',
             '[data-quality=high]', '[data-quality=ultra]', '#shadowQuality',
             '#bloomEnabled', '#bloomStrength', '#aaMode', '#pixelRatio',
             '#reflectionsEnabled', '#waterEnabled', '#perfEnabled']
RESULT = {'url': URL, 'status': 'running', 'checks': [], 'snapshots': {},
          'screenshots': [], 'errors': [], 'renderer': 'Chromium ANGLE SwiftShader'}

GL_OBSERVER = """(() => {
  const evidence=window.__state50GL={allocations4096:0,shaderCount:0,smaaShaderCount:0,draws:0};
  for(const type of [window.WebGLRenderingContext,window.WebGL2RenderingContext]) {
    if(!type)continue;
    for(const method of ['texImage2D','texStorage2D','shaderSource','drawElements','drawArrays']) {
      const original=type.prototype[method];if(!original)continue;
      type.prototype[method]=function(...args) {
        if(method==='texImage2D'&&args[3]===4096&&args[4]===4096)evidence.allocations4096++;
        if(method==='texStorage2D'&&args[3]===4096&&args[4]===4096)evidence.allocations4096++;
        if(method==='shaderSource') {evidence.shaderCount++;if(/SMAA|smaa/.test(args[1]))evidence.smaaShaderCount++;}
        if(method==='drawElements'||method==='drawArrays')evidence.draws++;
        return original.apply(this,args);
      };
    }
  }
})();"""


def save_result():
    OUT.mkdir(parents=True, exist_ok=True)
    summary = dict(RESULT)
    summary['checks'] = [{k:v for k,v in c.items() if k!='detail' or not c['pass']} for c in RESULT['checks']]
    summary['checkCount'] = len(RESULT['checks'])
    summary['snapshots'] = {}
    for name,d in RESULT['snapshots'].items():
        s,g = d.get('streaming') or {},d.get('graphics') or {}
        summary['snapshots'][name] = {
            'build':d['build'],'frames':d['frames'],'simTime':d['simTime'],
            'streaming':{k:s[k] for k in ('radius','loadedCount','pending','center','builds','evictions') if k in s},
            'options':d.get('options'),
            'graphics':{k:g[k] for k in ('quality','shadowResolution','dynamicShadows','bloom','bloomStrength','aa','fxaa','smaa','aaAfterOutput','renderPath','reflections','water','waterRefraction','drawingBuffer','pixelRatio','composerResolution','fallback') if k in g}}
    (OUT / 'settings.json').write_text(json.dumps(summary, ensure_ascii=False, indent=2) + '\n')


def check(name, truth, detail=None):
    item = {'name': name, 'pass': bool(truth)}
    if detail is not None:
        item['detail'] = detail
    RESULT['checks'].append(item)
    print(('PASS ' if truth else 'FAIL ') + name, flush=True)
    if not truth:
        raise AssertionError(f'{name}: {detail}')


def diag(page):
    return page.evaluate('() => {const e=lsExpedition(),d=lsDiagnostics();return {build:e.build,frames:e.frames,simTime:e.simTime,streaming:e.streaming,graphics:d.graphics,options:d.options,quality:d.quality,position:e.position}}')


def screenshot(page, name):
    path = OUT / name
    page.screenshot(path=str(path), full_page=False, timeout=45000)
    RESULT['screenshots'].append(str(path))


def controls(page):
    return page.locator('#dialogbody').evaluate("el=>Object.fromEntries([...el.querySelectorAll('input,select')].map(x=>[x.id,x.type==='checkbox'?x.checked:x.value]))")


def drag(page, selector, target):
    """Drag the actual native range thumb; no value assignment/event dispatch."""
    loc = page.locator(selector)
    loc.scroll_into_view_if_needed()
    data = loc.evaluate("el=>({min:Number(el.min),max:Number(el.max),value:Number(el.value),thumb:parseFloat(getComputedStyle(el,'::-webkit-slider-thumb').width)||20})")
    box = loc.bounding_box()
    assert box and box['width'] > 30, (selector, box)
    inset = min(12, max(7, data['thumb'] / 2))
    start = box['x'] + inset + (box['width'] - inset * 2) * (data['value'] - data['min']) / (data['max'] - data['min'])
    end = box['x'] + inset + (box['width'] - inset * 2) * (target - data['min']) / (data['max'] - data['min'])
    y = box['y'] + box['height'] / 2
    page.mouse.move(start, y)
    page.mouse.down()
    try:
        page.mouse.move(end, y, steps=12)
    finally:
        page.mouse.up()
    page.wait_for_function('([s,v])=>Math.abs(Number(document.querySelector(s).value)-v)<0.051', arg=[selector, target], timeout=12000)


def choose(page, selector, value):
    loc = page.locator(selector)
    options = loc.locator('option').evaluate_all('els=>els.map(x=>({value:x.value,text:x.textContent}))')
    match = next((x for x in options if x['value'].lower() == str(value).lower()), None)
    if match is None:
        match = next((x for x in options if str(value).lower() in x['text'].lower()), None)
    assert match, (selector, value, options)
    loc.select_option(match['value'])
    return match['value']


def close_settings(page):
    page.locator('#close').click()
    page.locator('#modal').wait_for(state='hidden')


def open_gear(page):
    page.locator('#gameSettings').click()
    page.locator('#chunkRadius').wait_for(state='visible')


def frames(page, count=2):
    old = diag(page)['frames']
    page.wait_for_function('(n)=>lsExpedition().frames>=n', arg=old+count, timeout=90000, polling=300)


def radius_state(page, radius, name):
    count = (2 * radius + 1) ** 2
    page.wait_for_function('(n)=>lsExpedition().streaming?.loadedCount===n', arg=count, timeout=60000, polling=250)
    d = diag(page)
    s = d['streaming']
    check(name + ' loaded square', s['loadedCount'] == count and len(s['keys']) == count, {'radius': radius, 'loaded': s['loadedCount'], 'center': s['center']})
    center = s['center']
    vals = list(center.values())
    check(name + ' real interior grid center', vals == [25, 25], center)
    parsed = [tuple(int(v) for v in key.replace(':', ',').split(',')) for key in s['keys']]
    check(name + ' actual key coverage', set(parsed) == {(x,z) for x in range(25-radius,26+radius) for z in range(25-radius,26+radius)}, s['keys'])
    text = page.locator('#dialogbody').inner_text()
    page.wait_for_function('(n)=>document.querySelector("#settingsLoaded").textContent===String(n)', arg=count, timeout=12000)
    check(name + ' displayed radius/count', page.locator('#chunkRadiusValue').inner_text().startswith(str(radius)) and page.locator('#settingsLoaded').inner_text()==str(count))
    check(name + ' displayed real grid', page.locator('#settingsGrid').inner_text() == '25 / 25')
    RESULT['snapshots'][name] = d
    return d


def graphics_state(page, name):
    d = diag(page)
    g = d['graphics']
    check(name + ' genuine graphics diagnostics', isinstance(g, dict) and g.get('webgl2') is True, g)
    canvas = page.locator('#game canvas').evaluate('c=>({width:c.width,height:c.height})')
    db = g['drawingBuffer']
    check(name + ' actual canvas/drawing buffer agree', canvas == db, {'canvas': canvas, 'drawingBuffer': db})
    if g.get('composerResolution'):
        check(name + ' actual composer resolution agrees', g['composerResolution'] == db, g['composerResolution'])
    RESULT['snapshots'][name] = d
    return g


def desktop(browser):
    ctx = browser.new_context(viewport={'width': 840, 'height': 620}, device_scale_factor=1)
    ctx.add_init_script(GL_OBSERVER)
    page = ctx.new_page()
    page.set_default_timeout(25000)
    page.on('pageerror', lambda err: RESULT['errors'].append(str(err)))
    page.on('console', lambda msg: RESULT['errors'].append(msg.text) if msg.type == 'error' else None)
    try:
        page.goto(URL, wait_until='domcontentloaded', timeout=60000)
        page.wait_for_function('typeof window.lsDiagnostics==="function"', timeout=30000)
        check('candidate is v1.3, never launch v1.2', str(diag(page)['build']).startswith('1.3'), diag(page)['build'])
        page.locator('#settings').click()
        for selector in SELECTORS:
            check('home settings selector ' + selector, page.locator(selector).count() == 1)
        page.locator('[data-quality=low]').click()
        drag(page, '#chunkRadius', 1)
        home_values = controls(page)
        check('low preset selected on home', page.locator('[data-quality=low]').get_attribute('aria-pressed') == 'true')
        close_settings(page)
        page.locator('#launch').click(timeout=90000)
        page.wait_for_function('lsExpedition().frames>=2', timeout=150000, polling=500)
        check('HUD settings gear available', page.locator('#gameSettings').is_visible())
        open_gear(page)
        low = radius_state(page, 1, 'paused-radius1')
        before = low['simTime']
        drag(page, '#chunkRadius', 5)
        radius_state(page, 5, 'paused-radius5')
        screenshot(page, 'settings-radius5.png')
        drag(page, '#chunkRadius', 1)
        low = radius_state(page, 1, 'paused-radius1-return')
        check('simulation remains paused throughout dragging', low['simTime'] == before, {'before': before, 'after': low['simTime']})
        close_settings(page)
        frames(page)
        check('live resumed radius remains9', diag(page)['streaming']['loadedCount'] == 9)
        page.keyboard.press('Escape')
        page.locator('#setBtn').click()
        check('Escape pause settings available', page.locator('#chunkRadius').is_visible())
        # Exercise all actual preset buttons, and render each selected pipeline.
        for preset in ('low', 'medium', 'high', 'ultra'):
            if preset == 'ultra':
                page.set_viewport_size({'width': 480, 'height': 360})
            page.locator('[data-quality=' + preset + ']').click()
            check(preset + ' UI selected', page.locator('[data-quality=' + preset + ']').get_attribute('aria-pressed') == 'true')
            close_settings(page)
            frames(page)
            g = graphics_state(page, 'preset-' + preset)
            check(preset + ' actual preset applied', g.get('quality') == preset, g.get('quality'))
            open_gear(page)
        # Small drawing buffer makes the genuinely allocated4096 shadow affordable.
        close_settings(page)
        page.set_viewport_size({'width': 480, 'height': 360})
        open_gear(page)
        choose(page, '#shadowQuality', '4096')
        choose(page, '#aaMode', 'smaa')
        page.locator('#bloomEnabled').set_checked(True)
        drag(page, '#bloomStrength', 0.55)
        choose(page, '#pixelRatio', 1)
        page.locator('#reflectionsEnabled').set_checked(False)
        page.locator('#waterEnabled').set_checked(False)
        page.locator('#perfEnabled').set_checked(True)
        expected = controls(page)
        close_settings(page)
        frames(page, 3)
        g = graphics_state(page, 'custom-smaa4096')
        check('4096 dynamic shadow selected', g.get('shadowResolution') == 4096 and g.get('dynamicShadows') is True, g)
        check('SMAA real pipeline selected', g.get('smaa') is True and g.get('fxaa') is False, g)
        check('bloom strength applied to actual pass', g.get('bloom') is True and abs(g.get('bloomStrength', 0)-0.55)<0.06, g)
        check('explicit pixel ratio applied to canvas', abs(g['pixelRatio']-1)<0.01 and g['drawingBuffer']=={'width':480,'height':360}, g)
        check('reflections actually disabled', g.get('reflections') in ('none', False), g.get('reflections'))
        check('water effects actually disabled', g.get('water') is False and g.get('pbrTextures',{}).get('water')==0 and g.get('waterRefraction')=='off', g)
        gl = page.evaluate('window.__state50GL')
        check('4096 shadow texture really allocated by WebGL', gl['allocations4096'] > 0, gl)
        check('SMAA shader actually compiled and draws submitted', gl['smaaShaderCount'] >= 3 and gl['draws'] > 0, gl)
        check('actual OutputPass precedes SMAA', g.get('aaAfterOutput') is True and 'OutputPass → SMAA' in g.get('renderPath',''), g.get('renderPath'))
        check('performance monitor visible with real grid', page.locator('#perfMonitor').is_visible() and '25, 25' in page.locator('#perfMonitor').inner_text())
        RESULT['webglEvidence']=gl
        screenshot(page, 'settings-smaa4096.png')
        # Persist through game -> home, then a real reload; no storage mutation.
        page.keyboard.press('Escape')
        page.locator('#homeBtn').click()
        page.locator('#settings').click()
        check('custom preferences survive return home', controls(page) == expected, {'expected':expected,'actual':controls(page)})
        close_settings(page)
        page.reload(wait_until='domcontentloaded', timeout=60000)
        page.locator('#settings').click()
        check('custom preferences survive real reload', controls(page) == expected, {'expected':expected,'actual':controls(page)})
        RESULT['persistedPreferences'] = expected
        close_settings(page)
        page.locator('#launch').click(timeout=90000)
        page.wait_for_function('lsExpedition().frames>=2', timeout=150000, polling=500)
        g = graphics_state(page, 'reloaded-custom')
        check('reloaded actual SMAA4096 preferences', g.get('smaa') is True and g.get('shadowResolution') == 4096 and g['pixelRatio'] == 1, g)
        open_gear(page)
        page.locator('[data-quality=low]').click()
        close_settings(page)
        frames(page)
        g = graphics_state(page, 'low-after-custom')
        check('low actually removes shadows bloom and AA', not g.get('dynamicShadows') and not g.get('bloom') and not g.get('fxaa') and not g.get('smaa'), g)
    finally:
        ctx.close()


def mobile(browser):
    ctx = browser.new_context(viewport={'width':390,'height':844}, device_scale_factor=2, is_mobile=True, has_touch=True)
    page = ctx.new_page()
    page.set_default_timeout(30000)
    page.on('pageerror', lambda err: RESULT['errors'].append(str(err)))
    try:
        page.goto(URL, wait_until='domcontentloaded', timeout=60000)
        page.locator('#settings').click()
        for selector in SELECTORS:
            check('mobile selector ' + selector, page.locator(selector).count() == 1)
        page.locator('[data-quality=low]').click()
        drag(page, '#chunkRadius', 1)
        screenshot(page, 'settings-mobile.png')
        check('mobile no horizontal document overflow', page.evaluate('document.documentElement.scrollWidth<=innerWidth+1'))
        close_settings(page)
        page.locator('#launch').click(timeout=90000)
        page.wait_for_function('lsExpedition().frames>=2', timeout=150000, polling=500)
        open_gear(page)
        radius_state(page, 1, 'mobile-radius1')
        drag(page, '#chunkRadius', 5)
        radius_state(page, 5, 'mobile-radius5')
        drag(page, '#chunkRadius', 1)
        radius_state(page, 1, 'mobile-radius1-return')
        close_settings(page)
        frames(page)
        graphics_state(page, 'mobile-low')
    finally:
        ctx.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--wait-seconds', type=int, default=900)
    args = parser.parse_args()
    OUT.mkdir(parents=True, exist_ok=True)
    start = time.monotonic()
    try:
        print(f'Code ready; waiting at most {args.wait_seconds}s for {MARKER}; no browser launch until candidate is ready.', flush=True)
        deadline = time.monotonic()+args.wait_seconds
        while not MARKER.exists():
            if time.monotonic() >= deadline:
                RESULT['status'] = 'blocked'
                RESULT['failure'] = 'Candidate readiness marker did not arrive; browser was not launched.'
                save_result()
                return 2
            time.sleep(5)
        body = urllib.request.urlopen(URL, timeout=15).read()
        RESULT['sha256'] = hashlib.sha256(body).hexdigest()
        RESULT['candidateMarker'] = MARKER.read_text().strip()
        # Additional pre-browser release guard rejects stale1.2 without running it.
        check('served built release contains v1.3', b'BUILD 1.3' in body and b'chunkRadius' in body)
        lock = open(WORK/'browser.lock', 'a+')
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            RESULT['status']='blocked'
            RESULT['failure']='Another release browser test owns browser.lock; did not launch a second browser.'
            save_result()
            return 2
        with sync_playwright() as pw:
            browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM','/usr/bin/chromium'), args=['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader','--disable-dev-shm-usage'])
            try:
                desktop(browser)
                mobile(browser)
                check('no JS or shader errors', not RESULT['errors'], RESULT['errors'])
                RESULT['status']='passed'
            finally:
                browser.close()
        lock.close()
        return 0
    except Exception as error:
        RESULT['status']='failed'
        RESULT['failure']=str(error)
        RESULT['traceback']=traceback.format_exc()
        print(RESULT['traceback'], flush=True)
        return 1
    finally:
        RESULT['elapsedSeconds']=round(time.monotonic()-start,2)
        save_result()
        print(f"{RESULT['status']}: {OUT / 'settings.json'}", flush=True)


if __name__ == '__main__':
    raise SystemExit(main())

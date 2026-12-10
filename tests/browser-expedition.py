#!/usr/bin/env python3
"""Real UI-only 50 km expedition; never teleports or mutates game diagnostics.
Run: python3 tests/browser-expedition.py
Only initial quality/mute preferences are seeded. Fresh-context region visits use taxi UI.
"""
import json, math, os, time, traceback, urllib.request, hashlib
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(os.getenv('EVIDENCE_DIR', '/tmp/ls12/evidence'))
TOUR = ROOT / 'tour'
URL = os.getenv('GAME_URL', 'http://localhost:8177/index.html?telemetry=1')
ROOT.mkdir(parents=True, exist_ok=True)
TOUR.mkdir(parents=True, exist_ok=True)
report = {'url': URL, 'method': 'Actual Chromium keyboard/pointer UI, fresh save, only low/mute preferences seeded',
          'tests': [], 'visits': [], 'screenshots': [], 'errors': [], 'warnings': [], 'metrics': []}

def save_report():
    (ROOT / 'expedition.json').write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n')

def check(name, ok, evidence=None):
    report['tests'].append({'name': name, 'pass': bool(ok), 'evidence': evidence})
    print(('PASS ' if ok else 'FAIL ') + name, flush=True)
    save_report()

def wait_for_build():
    deadline = time.monotonic() + float(os.getenv('BUILD_WAIT_SECONDS', '1200'))
    while time.monotonic() < deadline:
        try:
            raw = urllib.request.urlopen(URL, timeout=10).read()
            text = raw.decode()
            if 'BUILD 1.3' in text and 'lsExpedition' in text:
                report['buildSHA256']=hashlib.sha256(raw).hexdigest()
                print('BUILD 1.3 '+report['buildSHA256'][:12]+' and expedition export present; opening browser', flush=True)
                return
        except Exception as e:
            print('Build wait:', str(e)[:120], flush=True)
        print('Waiting for BUILD 1.3; old build is not launched', flush=True)
        time.sleep(10)
    raise RuntimeError('BUILD 1.3 with expedition diagnostics not ready before deadline')

PERF_INIT = """(() => {
 const sample={raf:[],longTasks:[]}; window.__expeditionPerf=sample;
 let previous=0; function tick(t){if(previous){sample.raf.push(t-previous);if(sample.raf.length>2400)sample.raf.shift()}previous=t;requestAnimationFrame(tick)} requestAnimationFrame(tick);
 try{new PerformanceObserver(list=>{for(const e of list.getEntries()){sample.longTasks.push({start:e.startTime,duration:e.duration});if(sample.longTasks.length>500)sample.longTasks.shift()}}).observe({entryTypes:['longtask']})}catch{}
})()"""

def snapshot(pg):
    return pg.evaluate('() => {const d=window.lsExpedition ? lsExpedition() : lsDiagnostics();delete d.landmarks;delete d.landmarkDiagnostics;return d}')

def next_frames(pg, count=8, timeout=90000):
    start = snapshot(pg).get('frames', 0)
    pg.wait_for_function('(start)=>lsExpedition().frames>=start+%d' % count, arg=start, timeout=timeout, polling=500)
    return snapshot(pg)

def screenshot(pg, name):
    path = TOUR / (name + '.png')
    pg.screenshot(path=str(path), full_page=True, timeout=90000)
    report['screenshots'].append(str(path))
    save_report()

def distance(a, b):
    return math.hypot(a['x']-b['x'], a['z']-b['z'])

def metric(pg, cdp, label, seconds=4):
    before = {m['name']: m['value'] for m in cdp.send('Performance.getMetrics')['metrics']}
    start = snapshot(pg)['frames']
    pg.evaluate('window.__expeditionPerf.raf=[];window.__expeditionPerf.longTasks=[]')
    pg.wait_for_timeout(seconds*1000)
    after = {m['name']: m['value'] for m in cdp.send('Performance.getMetrics')['metrics']}
    perf = pg.evaluate('window.__expeditionPerf')
    values=sorted(perf['raf'])
    result={'label':label,'wallSeconds':seconds,'gameFrames':snapshot(pg)['frames']-start,
            'rAFsamples':len(values),'rAFmedianMs':values[len(values)//2] if values else None,
            'rAFp95Ms':values[min(len(values)-1,int(len(values)*.95))] if values else None,
            'longTasks':perf['longTasks'], 'browserCpuSeconds':{key:after.get(key,0)-before.get(key,0) for key in ['TaskDuration','ScriptDuration','LayoutDuration','RecalcStyleDuration']}}
    report['metrics'].append(result); save_report();return result

def main():
    wait_for_build()
    with sync_playwright() as p:
        browser=p.chromium.launch(executable_path=os.getenv('CHROMIUM','/usr/bin/chromium'), args=['--no-sandbox','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader'])
        context=browser.new_context(viewport={'width':800,'height':450}, device_scale_factor=1)
        pg=context.new_page();pg.set_default_timeout(60000);pg.add_init_script(PERF_INIT)
        pg.on('pageerror',lambda e:report['errors'].append(str(e)))
        pg.on('console',lambda m:report['errors'].append(m.text) if m.type=='error' else None)
        cdp=context.new_cdp_session(pg);cdp.send('Performance.enable')
        try:
            pg.goto(URL,wait_until='load');check('BUILD 1.3 label', 'BUILD 1.3' in pg.locator('body').inner_text())
            pg.evaluate("localStorage.setItem('ls-sundown:settings',JSON.stringify({quality:'low',muted:true,rendererVersion:2}))")
            pg.reload();pg.locator('#launch').click()
            pg.wait_for_function('window.lsExpedition && lsExpedition().worldSize===50000 && lsExpedition().frames>=3',timeout=180000)
            report['initial']=snapshot(pg);check('Actual 50000m diagnostics',report['initial']['worldSize']==50000)
            report['renderer']=pg.evaluate("""() => {const c=document.querySelector('#game canvas'),gl=c.getContext('webgl2'),ext=gl.getExtension('WEBGL_debug_renderer_info');return {browser:navigator.userAgent,unmaskedRenderer:ext?gl.getParameter(ext.UNMASKED_RENDERER_WEBGL):null,unmaskedVendor:ext?gl.getParameter(ext.UNMASKED_VENDOR_WEBGL):null,renderer:gl.getParameter(gl.RENDERER),version:gl.getParameter(gl.VERSION),drawingBuffer:[gl.drawingBufferWidth,gl.drawingBufferHeight],hardwareClaim:'Measured browser WebGL implementation only; no physical RTX or frame-rate guarantee'}}""")
            next_frames(pg);screenshot(pg,'00-street-low');metric(pg,cdp,'low-start')
            run_expedition(pg,cdp)
            check('No browser JavaScript/console errors',not report['errors'],report['errors'])
        except Exception as e:
            report['fatal']={'message':str(e),'traceback':traceback.format_exc()}
            try:report['failureState']=snapshot(pg)
            except Exception:pass
            print(traceback.format_exc(),flush=True)
            try:screenshot(pg,'failure')
            except Exception:pass
        finally:
            report['completedAt']=time.strftime('%Y-%m-%dT%H:%M:%SZ',time.gmtime())
            report['passed']=not report.get('fatal') and all(t['pass'] for t in report['tests'])
            save_report();browser.close()
    return 0 if report.get('passed') else 1

def open_map(pg):
    pg.keyboard.press('m');pg.locator('#bigmap').wait_for(state='visible')

def close_map(pg):
    pg.locator('[data-map-close]').click();pg.locator('#modal').wait_for(state='hidden')

def walk(pg,key='w',frames=12):
    before=snapshot(pg);pg.keyboard.down(key)
    try:after=next_frames(pg,frames)
    finally:pg.keyboard.up(key)
    next_frames(pg,3)
    return before,snapshot(pg)

def run_expedition(pg,cdp):
    open_map(pg)
    report['selectors']={'map':'#bigmap','poi':'[data-poi="ID"]','taxi':'[data-map-taxi]',
                         'close':'[data-map-close]','fit':'[data-map-fit]','recenter':'[data-map-recenter]'}
    check('All six destination UI buttons',all(pg.locator('[data-poi="'+x+'"]').count()==1 for x in ['bank','observatory','pier','lsia','base','summit']))
    screenshot(pg,'01-map-overview')
    initial=snapshot(pg)['navigation'];box=pg.locator('#bigmap').bounding_box()
    x=box['x']+box['width']*.46;y=box['y']+box['height']*.48
    pg.mouse.move(x,y);pg.mouse.wheel(0,-100);pg.wait_for_timeout(150)
    zoomed=snapshot(pg)['navigation']
    check('Real wheel zoom changes map scale',zoomed['zoom']>initial['zoom'],{'before':initial['zoom'],'after':zoomed['zoom']})
    selected=zoomed['selected'];pg.mouse.move(x,y);pg.mouse.down();pg.mouse.move(x+55,y+30,steps=8);pg.mouse.up();pg.wait_for_timeout(150)
    dragged=snapshot(pg)['navigation']
    check('Drag does not create waypoint',dragged['selected']==selected,{'before':selected,'after':dragged['selected']})
    if 'center' in dragged:
        check('Real drag pans center',dragged['center']!=zoomed.get('center'),{'before':zoomed.get('center'),'after':dragged['center']})
    screenshot(pg,'02-map-wheel-drag')
    pg.locator('[data-map-recenter]').click()
    # Zoom in through user controls, then click canvas rather than any POI.
    for _ in range(9):pg.locator('[data-map-zoom="in"]').click()
    box=pg.locator('#bigmap').bounding_box()
    pg.mouse.click(box['x']+box['width']*.5+24,box['y']+box['height']*.5-72)
    clicked=snapshot(pg)['navigation'];report['arbitraryClick']=clicked
    check('Arbitrary real canvas click creates road graph route',clicked['selected'] is not None and clicked['selected'].get('id') is None and clicked['routePoints']>=2 and clicked['graph']['connected'],clicked)
    close_map(pg);next_frames(pg,6)
    routed=snapshot(pg)['navigation']
    check('GPS surface mesh persists after map closes',routed['meshVertexCount']>0 and routed['routePoints']>=2,routed)
    screenshot(pg,'03-arbitrary-gps-street')
    before,after=walk(pg,'w',18)
    check('Real WASD street movement',distance(before['position'],after['position'])>.3,{'before':before['position'],'after':after['position']})
    report['routeProgress']={'before':before['navigation'],'after':after['navigation']}
    if 'progress' in after['navigation']:
        check('GPS route progress updates after real movement',after['navigation']['progress']!=before['navigation'].get('progress'),report['routeProgress'])
    elif 'remaining' in after['navigation']:
        check('GPS route remaining distance updates',after['navigation']['remaining']!=before['navigation'].get('remaining'),report['routeProgress'])
    else:
        open_map(pg);report['routeProgress']['remainingUI']=pg.locator('[data-map-distance]').inner_text();close_map(pg)
        report['warnings'].append('Navigation telemetry lacks along-route progress; actual movement and refreshed UI distance recorded.')
    screenshot(pg,'04-gps-after-walk')
    expected={'observatory':('hills',-1650,-2450),'pier':('beach',-5210,1200),
              'lsia':('airport',-2450,4300),'base':('desert',4300,3300),'summit':('chiliad',2400,-4950)}
    for i,(poi,(zone,px,pz)) in enumerate(expected.items(),start=1):
        open_map(pg);pg.locator('[data-poi="'+poi+'"]').click()
        nav=snapshot(pg)['navigation'];check(poi+' POI selects destination',nav['selected'].get('id')==poi,nav)
        if poi in ['observatory','summit']:screenshot(pg,'map-'+poi)
        old=snapshot(pg);pg.locator('[data-map-taxi]').click();pg.locator('#modal').wait_for(state='hidden',timeout=30000)
        arrived=next_frames(pg,8)
        visit={'poi':poi,'method':'map POI button + taxi button (not storage teleport)','snapshot':arrived}
        report['visits'].append(visit)
        check(poi+' actual UI arrival and region',arrived['zone']==zone and math.hypot(arrived['position']['x']-px,arrived['position']['z']-pz)<65,{'zone':arrived['zone'],'position':arrived['position']})
        pop=arrived.get('population') or {};transit=arrived.get('transit') or {};stream=arrived.get('streaming') or {}
        check(poi+' usable local people',pop.get('nearCount',pop.get('near',0))>=35,pop)
        check(poi+' usable local vehicles',transit.get('localTraffic',0)>=4,transit)
        check(poi+' chunks respect cap',0<stream.get('loaded',0)<=stream.get('max',0),stream)
        if poi=='summit':check('Summit terrain and player both at 1200m',abs(arrived.get('ground',0)-1200)<.1 and abs(arrived['position']['y']-1200)<.5,{'ground':arrived.get('ground'),'position':arrived['position'],'surface':arrived.get('surface')})
        screenshot(pg,f'{i+4:02d}-'+poi+'-street-low')
        b,a=walk(pg,'d',9)
        check(poi+' real local WASD',distance(b['position'],a['position'])>.2,{'before':b['position'],'after':a['position']})
        if poi=='summit':metric(pg,cdp,'low-summit')
    check('Initial downtown plus five UI taxi regions covers all six zones',len({report['initial']['zone']}|{v['snapshot']['zone'] for v in report['visits']})==6,[report['initial']['zone']]+[v['snapshot']['zone'] for v in report['visits']])
    ending=snapshot(pg);check('Stream chunks evicted during remote tour',ending['streaming']['evictions']>0,ending['streaming'])
    # Tab switches are real keys; original hero stays at the far summit.
    original=snapshot(pg);heroes=[original]
    for _ in range(3):
        pg.wait_for_timeout(1400);pg.keyboard.press('Tab');heroes.append(next_frames(pg,5))
    report['tabLoop']=[{'hero':h['hero'],'position':h['position'],'hp':h['hp'],'streaming':h['streaming']} for h in heroes]
    check('Tab loops through all three heroes',len({h['hero'] for h in heroes})==3 and heroes[-1]['hero']==original['hero'],report['tabLoop'])
    check('Far hero position and HP preserved by Tab loop',distance(original['position'],heroes[-1]['position'])<1 and abs(original['hp']-heroes[-1]['hp'])<.01,report['tabLoop'])
    # Standard Escape saves, ordinary reload continues actual UI-created far save.
    pg.keyboard.press('Escape');pg.locator('#resumeBtn').wait_for(state='visible')
    saved=pg.evaluate("JSON.parse(localStorage.getItem('ls-sundown:v1'))")
    report['farSave']={'hero':saved['hero'],'heroes':saved['motion'].get('heroes'),'version':saved['version']}
    report['reloadSHA256']=hashlib.sha256(urllib.request.urlopen(URL,timeout=10).read()).hexdigest()
    pg.reload();check('Far save selected hero retained on home',pg.locator('.card.selected').get_attribute('data-hero')==str(original['hero']))
    pg.locator('#launch').click();pg.wait_for_function('window.lsExpedition && lsExpedition().worldSize===50000 && lsExpedition().frames>=4',timeout=180000)
    reloaded=next_frames(pg,6);report['farReload']=reloaded
    check('Far save reload preserves summit position hero HP',reloaded['zone']=='chiliad' and distance(original['position'],reloaded['position'])<2 and reloaded['hero']==original['hero'] and abs(original['hp']-reloaded['hp'])<.01,reloaded)
    screenshot(pg,'12-summit-reloaded-low')
    for quality in ['high','ultra','low']:
        pg.keyboard.press('Escape');pg.locator('#setBtn').click();pg.locator('[data-quality="'+quality+'"]').click();pg.locator('#close').click()
        next_frames(pg,5,timeout=180000)
        d=pg.evaluate('lsDiagnostics()');check(quality+' independently applied through UI',d['quality']==quality,{'quality':d['quality'],'graphics':d['graphics']})
        screenshot(pg,'13-summit-'+quality);metric(pg,cdp,quality+'-summit',3)
    # Bank last: its H proximity begins the heist and deliberately restricts taxi.
    open_map(pg);pg.locator('[data-poi="bank"]').click();nav=snapshot(pg)['navigation']
    check('bank POI selects destination',nav['selected'].get('id')=='bank',nav)
    pg.locator('[data-map-taxi]').click();pg.locator('#modal').wait_for(state='hidden',timeout=30000)
    bank=next_frames(pg,6);report['visits'].append({'poi':'bank','method':'map POI + taxi LAST, after remote save checks','snapshot':bank})
    check('bank actual UI arrival and downtown region',bank['zone']=='downtown' and distance(bank['position'],{'x':9,'z':-22})<65,bank['position'])
    check('bank usable local people',bank['population']['nearCount']>=35,bank['population'])
    check('bank usable local vehicles',bank['transit']['localTraffic']>=4,bank['transit'])
    screenshot(pg,'14-bank-last-street-low')
    report['final']=snapshot(pg)


if __name__=='__main__':
    raise SystemExit(main())

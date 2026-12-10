"""Open index.html via file:// in an offline Chromium context, never from a server."""
import argparse, hashlib, json, math, os, statistics
from pathlib import Path
from playwright.sync_api import sync_playwright

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--html', type=Path, default=Path(__file__).resolve().parents[1]/'index.html')
parser.add_argument('--output', type=Path)
parser.add_argument('--poi', help='Select this actual map button and verify its GPS route offline')
args = parser.parse_args()
with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM', '/usr/bin/chromium'), args=['--use-angle=swiftshader','--enable-unsafe-swiftshader','--disable-dev-shm-usage'])
    ctx = browser.new_context(offline=True, viewport={'width':640, 'height':360}, device_scale_factor=1)
    page = ctx.new_page(); errors=[]; remote=[]
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.on('console', lambda m: errors.append(m.text) if m.type=='error' else None)
    page.on('request', lambda r: remote.append(r.url) if r.url.startswith(('https://','http://')) else None)
    page.goto(args.html.resolve().as_uri()+'?telemetry=1')
    page.locator('#settings').click(); page.locator('[data-quality=low]').click(); page.locator('#close').click(); page.locator('#launch').click(timeout=90000)
    page.wait_for_function('window.lsExpedition?.().frames>=6', timeout=90000)
    intervals = page.evaluate('''async()=>{const a=[];let prev; for (let i=0;i<31;i++){let t=await new Promise(requestAnimationFrame);if(prev!==undefined)a.push(t-prev);prev=t;}return a;}''')
    page.keyboard.press('m'); page.locator('#bigmap').wait_for()
    assert page.locator('[data-poi=summit]').is_visible()
    if args.poi:
        button=page.locator(f'button[data-poi="{args.poi}"]');button.click()
        assert button.get_attribute('aria-pressed')=='true'
        page.wait_for_function('id=>{const n=lsExpedition().navigation;return n.selected?.id===id && n.routePoints>=2 && n.meshVertices>0}',arg=args.poi,timeout=30000)
    page.keyboard.press('m'); page.locator('#modal').wait_for(state='hidden')
    s=page.evaluate('lsExpedition()'); assert s['worldSize']==50000 and s['chunkSize']==1000 and s['gridCount']==50 and s['zoneCount']==6 and not errors and not remote,(errors,remote)
    result={'sha256':hashlib.sha256(args.html.read_bytes()).hexdigest(),'worldSize':s['worldSize'],'districts':s['zoneCount'],'mapOpened':True,'errors':errors,'networkRequests':remote,'renderer':'Chromium ANGLE SwiftShader (software)','quality':'low','resolution':[640,360],'situation':'stationary at initial downtown spawn; 30 consecutive animation-frame intervals, no HTTP access','intervalsMs':[round(n,2) for n in intervals],'medianMs':round(statistics.median(intervals),2),'p95Ms':round(sorted(intervals)[math.ceil(.95*len(intervals))-1],2),'populationNear':s['population']['near']}
    if args.poi: result['gps']={k:s['navigation'][k] for k in ('selected','routeLength','routePoints','meshVertices')}
    browser.close()
    if args.output:
        args.output.parent.mkdir(parents=True,exist_ok=True);args.output.write_text(json.dumps(result,ensure_ascii=False,indent=2)+'\n')
    print(json.dumps(result,ensure_ascii=False))

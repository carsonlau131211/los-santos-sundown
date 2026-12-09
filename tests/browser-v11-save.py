"""Read a browser-generated v1.1 save in the current release, without patching it."""
import json
import os
from pathlib import Path
from playwright.sync_api import sync_playwright

s = json.loads((Path(__file__).parent/'fixtures'/'stable-1.1-save.json').read_text())
assert s['version'] == 1 and len(s['motion']['vehicles']) == 17
with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM','/usr/bin/chromium'),
        args=['--use-angle=swiftshader','--enable-unsafe-swiftshader','--disable-dev-shm-usage'])
    p = browser.new_page(viewport={'width':700,'height':420})
    errors = []
    p.on('pageerror',lambda e: errors.append(str(e)))
    p.on('console',lambda e: errors.append(e.text) if e.type == 'error' else None)
    p.goto(os.getenv('GAME_URL','http://localhost:8174/index.html?telemetry=1'))
    p.evaluate("s=>{localStorage.setItem('ls-sundown:v1', JSON.stringify(s));localStorage.setItem('ls-sundown:settings',JSON.stringify({rendererVersion:2,quality:'low',muted:true}));}",s)
    p.reload(); p.locator('#launch').click()
    p.wait_for_function('window.lsExpedition?.().frames >= 2',timeout=60000)
    p.keyboard.press('Escape'); p.locator('#setBtn').wait_for()
    current = p.evaluate("JSON.parse(localStorage.getItem('ls-sundown:v1'))")
    assert s['hero'] == current['hero'] == p.evaluate('window.lsExpedition().hero')
    assert current['waypoint'] == s['waypoint']
    assert [v['cash'] for v in current['stats']] == [v['cash'] for v in s['stats']]
    assert current['action']['mission'] == s['action']['mission']
    for field in ['radio','hero','vehicle']:
        assert current['motion'][field] == s['motion'][field], field
    old = {v['id']:v for v in s['motion']['vehicles']}
    new = {v['id']:v for v in current['motion']['vehicles']}
    assert set(old) <= set(new)
    for k, a in old.items():
        for field in ['paint','nitro','hull','wreck','type']:
            assert a.get(field) == new[k].get(field), (k,field)
    assert not errors, errors
    print('PASS real v1.1 → current: hero, 3 wallets, mission, waypoint, radio, occupied vehicle and all 17 original car/air/boat records.')
    browser.close()

"""Launch after building and serving the game; see README for Chromium prerequisites."""
import argparse
import importlib.util
import json
from pathlib import Path
from playwright.sync_api import sync_playwright

spec = importlib.util.spec_from_file_location('impact_cases', Path(__file__).with_name('browser-impacts.py'))
suite = importlib.util.module_from_spec(spec)
spec.loader.exec_module(suite)
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--url', default='http://localhost:8174/index.html?telemetry=1')
parser.add_argument('--executable', default='/usr/bin/chromium')
parser.add_argument('--screenshots')
args = parser.parse_args()
if args.screenshots:
    Path(args.screenshots).mkdir(parents=True, exist_ok=True)

with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=args.executable, headless=True, args=[
        '--enable-webgl', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'])
    report = {}
    c = suite.Case(browser, args, 'fire-escape', report)
    try:
        c.home()
        first = c.start()
        base = c.saved()
        taxi = next(v['id'] for v in first['motion']['vehicles'] if v['type'] == 'taxi' and v['ai'])
        # Existing player car and taxi are staged in opposite directions through an ordinary save.
        save = suite.fixture_save(base, first['solids'], [3, .18, 90], velocity=0,
                                  roadblock=(taxi, [3, .18, 24]))
        d=c.reload_save(save)
        print('Heading to taxi:', suite.car(d)['pos'],suite.car(d,taxi)['pos'], flush=True)
        try:
            collision = c.drive_until(lambda s: any(e['data']['id'] == 'v0' for e in suite.events(s, 'ignition')), 40)
        except AssertionError:
            fail=c.diag(); print('No ignition:', suite.car(fail)['pos'],suite.car(fail,taxi)['pos'],fail['events'][-12:],flush=True); raise
        a = suite.car(collision)
        assert 0 < a['hull'] and 0 < a['burn'] <= 6 and not a['wreck'], a
        c.page.wait_for_function("document.getElementById('hints').textContent.includes('跳車')", timeout=10000)
        c.snapshot('fire-warning', collision)
        c.page.keyboard.press('f')
        c.page.wait_for_function('window.lsDiagnostics().motion.vehicle === null')
        # Run away from the lane, perpendicular to the two moving cars, normally.
        c.page.keyboard.down('Shift'); c.page.keyboard.down('d')
        try:
            c.page.wait_for_function("window.lsDiagnostics().events.some(e => e.type==='explosion' && e.data.id==='v0')", timeout=80000)
        finally:
            c.page.keyboard.up('d'); c.page.keyboard.up('Shift')
        end = c.diag(); wreck = suite.car(end)
        assert wreck['wreck'] and wreck['hull'] == 0 and end['motion']['vehicle'] is None
        assert end['hp'] > 0 and suite.distance(end['position'], wreck['pos']) > 9
        assert '$50,000' in c.page.locator('#money').inner_text(), 'Player was hospitalized despite escaping'
        c.snapshot('escaped', end); c.finish()
        print('PASS F escape: high-speed contact, engine warning and live hull, physical exit, explosion while player survived.')
        print(json.dumps({'build': report.get('testedDocuments', [])[-1]['sha256'], 'hullAtWarning': a['hull'],
                          'fuseAtWarning': a['burn'], 'escapedHP': end['hp'], 'distanceFromWreck': suite.distance(end['position'], wreck['pos'])}))
    finally:
        c.close(); browser.close()

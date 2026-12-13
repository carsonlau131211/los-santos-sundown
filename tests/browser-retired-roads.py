#!/usr/bin/env python3
"""Finite before/after road-removal QA; save/reload only, real UI, no scene writes.
Run after build: python3 tests/browser-retired-roads.py --work /tmp/ls136
Uses immutable before.html/game.html on an already-running local HTTP server.
"""
import argparse, copy, hashlib, importlib.util, json, math, time, traceback
from pathlib import Path
from playwright.sync_api import sync_playwright
ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('frontages', ROOT/'tests/browser-frontages.py')
front = importlib.util.module_from_spec(spec); spec.loader.exec_module(front)
qa = front.qa
OBSERVER = front.OBSERVER + r"""(() => {
 const q=window.__roadQA;q.instancedViews=[];
 const p=WebGL2RenderingContext.prototype,names=new WeakMap(),get=p.getUniformLocation,m4=p.uniformMatrix4fv;
 p.getUniformLocation=function(program,name){const loc=get.call(this,program,name);if(loc)names.set(loc,name);return loc;};
 p.uniformMatrix4fv=function(loc,transpose,value,...rest){if(names.get(loc)==='modelViewMatrix')q.lastModelView=Array.from(value);return m4.call(this,loc,transpose,value,...rest);};
 for(const [name,idx] of [['drawElementsInstanced',4],['drawArraysInstanced',3]]){
  const original=p[name];p[name]=function(...args){const count=args[idx];
   if(count>=50&&q.projectionMatrix?.[11]===-1&&q.lastModelView){q.instancedViews.push({matrix:q.lastModelView.slice(),instances:count});if(q.instancedViews.length>240)q.instancedViews.shift();}
   return original.apply(this,args);
  };
 }
})();"""
def measure_camera(p):
    observation=p.evaluate('()=>window.__roadQA');groups={};diagnostics=qa.diag(p);actor=qa.xyz(diagnostics['position'])
    yaw=diagnostics['motion']['yaw'];pitch=diagnostics['motion']['pitch']
    direction=[-math.sin(yaw)*math.cos(pitch),-math.sin(pitch),-math.cos(yaw)*math.cos(pitch)]
    # This fixed on-foot street fixture is nonoccluded. Identify the identity-world
    # inverse near the production chase-camera target, not the much denser hero
    # illustration meshes. Measurements remain actual uploaded GL matrices;
    # absence/movement outside this neighborhood fails, never substitutes a value.
    expected=[actor[0]-direction[0]*4.3+math.cos(yaw)*.55,
              actor[1]+1.38-direction[1]*4.3+.12,
              actor[2]-direction[2]*4.3-math.sin(yaw)*.55]
    for draw in observation['instancedViews']:
        m=draw['matrix'];t=m[12:15]
        position=[-sum(m[i*4+j]*t[j] for j in range(3)) for i in range(3)]
        rigid=all(abs(sum(m[i*4+j]**2 for j in range(3))-1)<1e-4 for i in range(3))
        if not rigid or math.dist(position,expected)>=.25:continue
        key=tuple(round(x,4) for x in m)
        group=groups.setdefault(key,{'matrix':m,'weight':0,'draws':0,'position':position})
        group['weight']+=draw['instances'];group['draws']+=1
    if not groups:raise RuntimeError('No large static perspective instanced-world camera observation')
    winner=max(groups.values(),key=lambda g:g['weight']);m=winner['matrix']
    return {'position':winner['position'],'forward':[-m[2],-m[6],-m[10]],
            'matrix':m,'observedDraws':winner['draws'],'instanceWeight':winner['weight'],
            'nonoccludedCameraIdentificationTarget':expected,
            'measurement':'Pass-through perspective instanced draw observation, >=50 instances per draw; rigid inverse and instance-weighted consensus within 0.25m of the known nonoccluded chase-camera target. No generated/replaced camera values; before/after tolerance remains 0.03m'}
ap = argparse.ArgumentParser(description=__doc__)
ap.add_argument('--work', type=Path, default=Path('/tmp/ls136'))
ap.add_argument('--base-url', default='http://127.0.0.1:8206/')
a = ap.parse_args(); out = a.work/'evidence'; out.mkdir(parents=True, exist_ok=True)
report = {'status':'running', 'checks':{}, 'runs':{}, 'failures':[],
          'method':'Installed Chromium, ANGLE SwiftShader; identical ordinary v1 save staged only on the home screen, normal reload/Launch. Trusted buttons/keyboard or touch input. Read-only diagnostics, map pixels and pass-through perspective WebGL observation. No runtime teleport, scene/source/clock/random changes.',
          'harnessSHA256':hashlib.sha256(Path(__file__).read_bytes()).hexdigest()}
def persist(): (out/'retired-roads-browser.json').write_text(json.dumps(report, ensure_ascii=False, indent=2)+'\n')
def check(name, ok, detail=None):
    report['checks'][name] = {'passed':bool(ok), 'detail':detail}
    if not ok: report['failures'].append(name)
    persist()
def shot(p, name):
    path = out/(name+'.png'); p.screenshot(path=str(path), timeout=60000)
    return {'path':str(path), 'sha256':hashlib.sha256(path.read_bytes()).hexdigest()}
def nav(p): return p.evaluate('()=>lsExpedition().navigation')
def scale(p, box): return nav(p)['zoom']*min(box['width'], box['height'])*.9/50000
seed = json.loads((ROOT/'tests/evidence/1.3.1/seed.json').read_text())
seed['hero']=0; seed['motion']['hero']=0
pose = {'pos':[2.5,.18,10], 'yaw':0, 'pitch':.035, 'vehicle':None}
staged = qa.stage(seed, pose)
report['stagedSaveSHA256']=qa.digest(staged)
try:
    with sync_playwright() as pw:
        b = pw.chromium.launch(executable_path='/usr/bin/chromium', headless=True,
            args=['--no-sandbox','--disable-dev-shm-usage','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader'])
        for device, viewport, touch in [('desktop', {'width':1000,'height':625},False), ('portrait-touch', {'width':412,'height':850},True)]:
            report['runs'][device]={}
            for phase, file in [('before','before.html'),('after','game.html')]:
                print(device,phase,'normal save/reload',flush=True)
                r = {'errors':[], 'externalRequests':[], 'viewport':viewport}; report['runs'][device][phase]=r
                ctx=b.new_context(viewport=viewport,device_scale_factor=1,has_touch=touch,is_mobile=touch)
                ctx.add_init_script(OBSERVER)
                ctx.route('**/*',lambda route: route.continue_() if route.request.url.startswith(('http://127.0.0.1:8206/','data:','blob:','about:')) else (r['externalRequests'].append(route.request.url),route.abort())[-1])
                p=ctx.new_page(); p.set_default_timeout(120000)
                p.on('pageerror',lambda e,r=r:r['errors'].append(str(e)))
                p.on('console',lambda e,r=r:r['errors'].append(e.text) if e.type=='error' else None)
                response=p.goto(a.base_url+file+'?telemetry=1',wait_until='load')
                r['documentSHA256']=hashlib.sha256(response.body()).hexdigest()
                p.evaluate('(s)=>{localStorage.clear();sessionStorage.clear();localStorage.setItem("ls-sundown:settings",JSON.stringify({rendererVersion:2,quality:"low",muted:true,touch:s.touch}));sessionStorage.setItem("ls-road-clipping:next-save",JSON.stringify(s.save));}',{'touch':touch,'save':staged})
                p.reload(wait_until='load')
                if touch:p.locator('#launch').tap()
                else:p.locator('#launch').click()
                p.wait_for_function('()=>lsExpedition?.().simTime>=2 && lsExpedition().streaming.loaded===lsExpedition().streaming.target && !lsExpedition().streaming.pending && !lsExpedition().streaming.detailPending && !lsExpedition().streaming.building')
                d=qa.diag(p);r['city']={k:d[k] for k in ['position','ground','surface','hp','hero']}
                r['build']=p.evaluate('lsExpedition().build');r['camera']=measure_camera(p)
                r['streetImage']=shot(p,device+'-'+phase+'-street')
                check(device+' '+phase+' original city supported',d['hero']==0 and d['hp']==100 and math.dist(qa.xyz(d['position']),pose['pos'])<.05,r['city'])
                if touch:p.locator('#mapopen').tap()
                else:p.keyboard.press('m')
                p.locator('#bigmap').wait_for()
                act=lambda selector: p.locator(selector).tap() if touch else p.locator(selector).click()
                act('[data-map-recenter]');box=p.locator('#bigmap').bounding_box()
                for _ in range(18):
                    if box['width']/scale(p,box)<=5000:break
                    act('[data-map-zoom="in"]')
                current=nav(p)['center'];s=scale(p,box)
                x=box['x']+box['width']/2;y=box['y']+box['height']/2
                tx=x-(1300-current['x'])*s;ty=y-(-950-current['z'])*s
                if touch:
                    cdp=ctx.new_cdp_session(p)
                    cdp.send('Input.dispatchTouchEvent',{'type':'touchStart','touchPoints':[{'x':x,'y':y,'id':1}]})
                    for i in range(1,13):cdp.send('Input.dispatchTouchEvent',{'type':'touchMove','touchPoints':[{'x':x+(tx-x)*i/12,'y':y+(ty-y)*i/12,'id':1}]})
                    cdp.send('Input.dispatchTouchEvent',{'type':'touchEnd','touchPoints':[]});cdp.detach()
                else:
                    p.mouse.move(x,y);p.mouse.down();p.mouse.move(tx,ty,steps=12);p.mouse.up()
                p.wait_for_timeout(400);r['mapView']=nav(p)
                check(device+' '+phase+' map centered on circled region',math.hypot(r['mapView']['center']['x']-1300,r['mapView']['center']['z']+950)<1,r['mapView']['center'])
                r['mapImage']=shot(p,device+'-'+phase+'-map')
                v=r['mapView'];s=scale(p,box)
                r['formerRoadPixels']=p.evaluate('args=>{const c=document.querySelector("#bigmap"),g=c.getContext("2d"),b=c.getBoundingClientRect();return args.points.map(q=>{const x=b.width/2+(q[0]-args.center.x)*args.scale,z=b.height/2+(q[1]-args.center.z)*args.scale;const pixel=Array.from(g.getImageData(Math.round(x*c.width/b.width),Math.round(z*c.height/b.height),1,1).data);return {world:q,pixel};});}',{'center':v['center'],'scale':s,'points':[[600,-480],[1000,-800],[1500,-800],[1500,-1100],[2000,-1800]]})
                act('button[data-poi="desert-store"]');r['desertGPS']=nav(p)
                check(device+' '+phase+' desert remains reachable',r['desertGPS']['graph']['connected'] and r['desertGPS']['routePoints']>10,r['desertGPS']['routeLength'])
                act('button[data-poi="spawn-flyover-ramp"]');r['coveGPS']=nav(p)
                check(device+' '+phase+' original COVE ramp GPS retained',r['coveGPS']['graph']['connected'] and r['coveGPS']['selected']['id']=='spawn-flyover-ramp' and 'GPS' in p.locator('[data-map-distance]').inner_text())
                r['renderer']=p.evaluate('()=>{const c=document.querySelector("#game canvas"),g=c.getContext("webgl2"),e=g.getExtension("WEBGL_debug_renderer_info");return {renderer:e?g.getParameter(e.UNMASKED_RENDERER_WEBGL):g.getParameter(g.RENDERER),contextLost:g.isContextLost()};}')
                check(device+' '+phase+' healthy offline-contained renderer',not r['errors'] and not r['externalRequests'] and not r['renderer']['contextLost'],r['errors'])
                persist();ctx.close()
            old,new=report['runs'][device]['before'],report['runs'][device]['after']
            check(device+' identical camera before/after',math.dist(old['camera']['position'],new['camera']['position'])<.03 and math.dist(old['camera']['forward'],new['camera']['forward'])<.0005,{'positionDelta':math.dist(old['camera']['position'],new['camera']['position']),'forwardDelta':math.dist(old['camera']['forward'],new['camera']['forward'])})
            check(device+' identical map framing',old['mapView']['zoom']==new['mapView']['zoom'] and math.hypot(old['mapView']['center']['x']-new['mapView']['center']['x'],old['mapView']['center']['z']-new['mapView']['center']['z'])<.01)
            check(device+' 58 retired segments absent from live browser map',old['mapView']['graph']['segments']==3587 and new['mapView']['graph']['segments']==3529)
            check(device+' former diagonal pixels changed',old['formerRoadPixels'][0]['pixel']!=new['formerRoadPixels'][0]['pixel'],{'before':old['formerRoadPixels'][0],'after':new['formerRoadPixels'][0]})
        b.close()
    report['status']='failed' if report['failures'] else 'passed'
except Exception:
    report['status']='failed';report['exception']=traceback.format_exc();print(report['exception'],flush=True)
persist();print(json.dumps({'status':report['status'],'failures':report['failures'],'report':str(out/'retired-roads-browser.json')},ensure_ascii=False),flush=True)
raise SystemExit(0 if report['status']=='passed' else 1)

#!/usr/bin/env python3
"""Frozen HTML touch QA. Trusted Chromium/CDP input; ordinary HOME saves only.
No runtime player/clock mutations. Input diagnostics are read-only. Lost capture
is explicitly a fault-injection test, not claimed as a natural hardware event.
Run after build/freeze/serve: python3 tests/browser-touch.py --url URL --out DIR
Chromium SwiftShader is software rendering, not an actual iPad/Safari test.
"""
import argparse, copy, hashlib, json, math, time, traceback
from pathlib import Path
from playwright.sync_api import sync_playwright
ROOT=Path(__file__).resolve().parents[1]
STICK='#stick'; BOOST='[data-hold="ShiftLeft"]'; FIRE='[data-hold="fire"]'; BOARD='[data-act="interact"]'
OBS="""() => {window.__touchQA=[];for(const type of ['pointerdown','pointermove','pointerup','pointercancel','gotpointercapture','lostpointercapture'])document.addEventListener(type,e=>{__touchQA.push({type,id:e.pointerId,trusted:e.isTrusted,pointerType:e.pointerType,target:e.target.id||e.target.dataset?.hold||e.target.dataset?.act||e.target.tagName,x:e.clientX,y:e.clientY});},true)}"""

def dump(p,x):p.write_text(json.dumps(x,ensure_ascii=False,indent=2)+'\n')
class QA:
 def __init__(self,browser,args,name,size,report):
  self.r=report;self.args=args;self.name=name;self.n=10
  self.ctx=browser.new_context(viewport={'width':size[0],'height':size[1]},is_mobile=True,has_touch=True,device_scale_factor=1)
  self.p=self.ctx.new_page();self.p.set_default_timeout(120000);self.cdp=self.ctx.new_cdp_session(self.p)
  self.r.update(checks=[],errors=[],snapshots={})
  self.p.on('pageerror',lambda e:self.r['errors'].append(str(e)))
  self.p.on('console',lambda m:self.r['errors'].append(m.text) if m.type=='error' else None)
  res=self.p.goto(args.url,wait_until='load');body=res.body()
  self.r['html']={'sha256':hashlib.sha256(body).hexdigest(),'bytes':len(body),'url':args.url}
  seed=json.loads((ROOT/'tests/fixtures/stable-1.1-save.json').read_text());seed['hero']=0;seed['skill']=0;seed['worldRelease']='1.3.7';seed['waypoint']=None
  seed['motion'].update(hero=0,vehicle=None,pos=[0,.18,24],yaw=math.pi,pitch=.035,speed=0)
  seed['motion']['heroes'][0].update(pos=[0,.18,24],yaw=math.pi,pitch=.035,vehicle=None,vel=[0,0,0],falling=0,parachute=False)
  seed['motion']['vehicles'][0].update(nitro=True,speed=0,vel=[0,0,0])
  seed['action'].update(mission='done',paid=True,stars=0,heat=0,policeCars=[],wanted=[])
  self.p.evaluate('s=>{localStorage.setItem("ls-sundown:v1",JSON.stringify(s));localStorage.setItem("ls-sundown:settings",JSON.stringify({quality:"low",muted:true,touch:true}));}',seed)
  self.p.reload(wait_until='load');self.p.evaluate(OBS)
  self.p.locator('#launch').tap();self.p.wait_for_function('()=>window.lsDiagnostics()?.frames>0')
  self.check(self.d()['build']=='1.3.9','candidate version')
  self.r['chromium']=self.cdp.send('Browser.getVersion')['product']
  self.r['viewport']=size
 def check(self,ok,msg):
  self.r['checks'].append({'name':msg,'pass':bool(ok)})
  if not ok:raise AssertionError(msg)
 def d(self):return self.p.evaluate('()=>window.lsDiagnostics()')
 def snap(self,name):
  d=self.d();self.r['snapshots'][name]={'input':d['input'],'position':d['position'],'vehicle':d['motion']['vehicle'],'yaw':d['motion']['yaw'],'pitch':d['motion']['pitch'],'speed':d['motion']['speed'],'ammo':self.p.locator('#weaponlabel').inner_text(),'simTime':d['simTime']};return d
 def pt(self,sel,x=.5,y=.5):
  b=self.p.locator(sel).bounding_box();self.n+=1
  return {'id':self.n,'x':b['x']+b['width']*x,'y':b['y']+b['height']*y,'radiusX':2,'radiusY':2,'force':1}
 def send(self,kind,pts,wait=80):
  self.cdp.send('Input.dispatchTouchEvent',{'type':kind,'touchPoints':pts});self.p.wait_for_timeout(wait)
 def start(self,*pts):self.send('touchStart',list(pts))
 def end(self,*pts):self.send('touchEnd',list(pts))
 def cancel(self):self.send('touchCancel',[])
 def waitsim(self,seconds):
  start=self.d()['simTime'];self.p.wait_for_function('(t)=>window.lsDiagnostics().simTime>=t',arg=start+seconds,timeout=120000)
 def geometry(self):
  records=self.p.evaluate('''sels=>sels.map(sel=>{const el=document.querySelector(sel),r=el.getBoundingClientRect(),s=getComputedStyle(el,'::before');return {sel,x:r.x,y:r.y,w:r.width,h:r.height,hitW:parseFloat(s.width),hitH:parseFloat(s.height)};})''',[STICK,BOOST,FIRE,BOARD])
  for r in records:
   self.check(abs(r['hitW']/r['w']-1.2)<.001 and abs(r['hitH']/r['h']-1.2)<.001,r['sel']+' heat width/height 120%')
   self.check(r['w'] in (75,88) if r['sel']==STICK else r['w']==45,r['sel']+' unchanged visual width')
   cx=r['x']+r['w']/2;cy=r['y']+r['h']/2
   for label,x,y in [('left',cx-r['hitW']/2+.4,cy),('right',cx+r['hitW']/2-.4,cy),('top',cx,cy-r['hitH']/2+.4),('bottom',cx,cy+r['hitH']/2-.4)]:
    self.check(self.p.evaluate('([sel,x,y])=>!!document.elementFromPoint(x,y)?.closest(sel)',[r['sel'],x,y]),r['sel']+' outer '+label+' targets correct control')
   self.check(r['x']-(r['hitW']-r['w'])/2>=0 and r['y']-(r['hitH']-r['h'])/2>=0 and r['x']+r['w']+(r['hitW']-r['w'])/2<=self.r['viewport'][0] and r['y']+r['h']+(r['hitH']-r['h'])/2<=self.r['viewport'][1],r['sel']+' full hot zone on screen')
  self.r['geometry']=records
  self.check(self.p.evaluate('''()=>{const targets=[...document.querySelectorAll('.touchset button')].map(el=>{const r=el.getBoundingClientRect(),s=getComputedStyle(el,'::before'),on=s.content!=='none',w=on?parseFloat(s.width):r.width,h=on?parseFloat(s.height):r.height;return {x:r.x+r.width/2,y:r.y+r.height/2,w,h};});return targets.every((a,i)=>targets.every((b,j)=>i===j||Math.abs(a.x-b.x)>=(a.w+b.w)/2-.05||Math.abs(a.y-b.y)>=(a.h+b.h)/2-.05));}'''),'all button hit rectangles do not overlap')
  self.check(self.p.evaluate('''()=>{const a=document.querySelector('[data-act="switch"]').getBoundingClientRect(),b=document.querySelector('[data-act="radio"]').getBoundingClientRect();return !!document.elementFromPoint((a.right+b.left)/2,(a.top+a.bottom)/2)?.closest('#game');}'''),'empty button gap remains camera-look surface')
  a=self.pt(BOOST,1.08,.5);self.start(a);self.check('ShiftLeft' in self.d()['input']['keys'],'trusted press outside boost visual activates expanded heat');self.end(a)
  a=self.pt(FIRE,1.08,.5);self.start(a);self.check(self.d()['input']['firing'],'trusted press outside fire visual activates expanded heat');self.end(a)
  a=self.pt(STICK,-.08,.5);self.start(a);self.check(self.d()['input']['joyId'] is not None,'trusted press outside joystick visual activates expanded heat');self.cancel()
 def multi(self):
  # Board while first finger steers and second holds acceleration: nonprimary act.
  j=self.pt(STICK,.7,.1);b=self.pt(BOOST);board=self.pt(BOARD,1.08,.5)
  self.start(j,b,board);d=self.snap('board-down')
  self.check(d['motion']['vehicle']=='v0','nonprimary board acts on pointerdown')
  self.check(d['input']['stick']['z']>.5 and 'ShiftLeft' in d['input']['keys'],'steering and acceleration remain held while boarding')
  self.end(board);self.check(self.d()['motion']['vehicle']=='v0','board up/click does not exit vehicle again')
  f=self.pt(FIRE);look=self.pt('#game',.56,.35);self.start(f,look);self.waitsim(.45);before=self.snap('four-fingers')
  self.check(len(before['input']['captures'])==4,'four independent pointer owners')
  self.check(before['input']['firing'] and 'ShiftLeft' in before['input']['keys'],'acceleration and attack simultaneously held')
  pos=before['position'];ammo=int(self.p.locator('#weaponlabel').inner_text().split('/')[-1].strip());yaw=before['motion']['pitch']
  j['x']+=3;look['x']+=25;look['y']+=12;self.send('touchMove',[j,look]);self.waitsim(.65);after=self.snap('four-fingers-moving')
  self.check(math.dist(list(pos.values()),list(after['position'].values()))>.1,'real vehicle moves under simultaneous steering and acceleration')
  self.check(abs(after['motion']['pitch']-yaw)>.005,'real camera look works alongside three controls')
  self.check(int(self.p.locator('#weaponlabel').inner_text().split('/')[-1].strip())<ammo,'actual ammunition consumed while driving and looking')
  self.p.screenshot(path=str(self.args.out/(self.name+'-multi.png')))
  n=len(self.p.evaluate('__touchQA'));self.end(look);tail=self.p.evaluate('__touchQA')[n:]
  ups=[x for x in tail if x['type']=='pointerup'];self.check(len(ups)==1,'CDP partial release emits exactly one pointerup')
  d=self.snap('look-released');self.check(d['input']['lookId'] is None and len(d['input']['captures'])==3 and d['input']['firing'] and 'ShiftLeft' in d['input']['keys'] and d['input']['joyId'] is not None,'look release preserves other three owners')
  self.p.mouse.click(200,150,button='right');self.check(self.d()['input']['firing'],'unrelated real mouse right release cannot stop touch fire')
  self.end(b);d=self.d();self.check('ShiftLeft' not in d['input']['keys'] and d['input']['firing'] and d['input']['joyId'] is not None,'boost release preserves steering and fire')
  self.end(f);d=self.d();self.check(not d['input']['firing'] and d['input']['joyId'] is not None,'fire release preserves steering')
  self.cancel();self.check(self.d()['input']=={'keys':[],'stick':{'x':0,'z':0},'joyId':None,'lookId':None,'firing':False,'captures':[]},'cancel clears all remaining input')
 def ownership(self):
  a=self.pt(BOOST,.35,.5);b=self.pt(BOOST,.65,.5);self.start(a,b);self.end(a);self.check('ShiftLeft' in self.d()['input']['keys'],'one of two same-key fingers released; other remains');self.end(b)
  self.p.keyboard.down('Shift');a=self.pt(BOOST);self.start(a);self.end(a);self.check('ShiftLeft' in self.d()['input']['keys'],'keyboard Shift survives touch release');self.p.keyboard.up('Shift')
  a=self.pt(BOOST);self.start(a);self.p.keyboard.down('Shift');self.p.keyboard.up('Shift');self.check('ShiftLeft' in self.d()['input']['keys'],'touch boost survives keyboard keyup');self.end(a)
  a=self.pt(FIRE,.3,.5);b=self.pt(FIRE,.7,.5);self.start(a,b);self.end(a);self.check(self.d()['input']['firing'],'one of two fire fingers released; other remains');self.end(b);self.check(not self.d()['input']['firing'],'last fire release stops shooting')
  a=self.pt(STICK,.7,.15);self.start(a);original=self.d()['input'];b=self.pt(STICK,.2,.8);self.start(b);self.check(self.d()['input']['joyId']==original['joyId'] and self.d()['input']['stick']==original['stick'],'second joystick finger cannot steal first owner');self.end(b);self.check(self.d()['input']['joyId']==original['joyId'],'ignored joystick release does not reset owner');self.cancel()
  a=self.pt('#game',.55,.3);self.start(a);original=self.d()['input']['lookId'];b=self.pt('#game',.65,.3);self.start(b);self.check(self.d()['input']['lookId']==original,'second look finger cannot steal owner');self.end(b);self.check(self.d()['input']['lookId']==original,'ignored look release does not reset owner');self.cancel()
  # Explicit capture fault injection; subsequent trusted move flushes loss event.
  a=self.pt(BOOST);self.start(a);a['x']+=12;self.send('touchMove',[a]);ids=self.d()['input']['captures'];self.check(self.p.evaluate('(id)=>document.querySelector(\'[data-hold="ShiftLeft"]\').hasPointerCapture(id)',ids[0]),'fault injection: actual capture active before loss');self.p.evaluate('(id)=>document.querySelector(\'[data-hold="ShiftLeft"]\').releasePointerCapture(id)',ids[0]);a['x']+=12;self.send('touchMove',[a]);self.check('ShiftLeft' not in self.d()['input']['keys'],'fault injection: native lostpointercapture releases held key');self.cancel()
  a=self.pt(STICK,.7,.1);b=self.pt(BOOST);self.start(a,b);self.send('touchMove',[a,b]);ids=self.d()['input']['captures'];self.p.keyboard.press('Escape');d=self.d()['input'];self.check(not d['keys'] and not d['captures'] and d['joyId'] is None and not d['firing'],'real pause clears all controller state');self.check(self.p.evaluate('ids=>ids.every(id=>![...document.querySelectorAll("#stick,[data-hold],#game")].some(el=>el.hasPointerCapture(id)))',ids),'pause releases actual DOM pointer captures');self.cancel();self.p.locator('#resumeBtn').tap()
 def viewport_map(self):
  self.check(self.p.evaluate('()=>getComputedStyle(document.documentElement).touchAction==="none"&&getComputedStyle(document.body).touchAction==="none"'),'html/body touch-action none')
  self.check('maximum-scale=1' in self.p.locator('meta[name=viewport]').get_attribute('content'),'viewport maximum scale')
  self.check(self.p.evaluate('()=>getComputedStyle(document.body).userSelect==="none"'),'text selection disabled')
  scale=self.p.evaluate('visualViewport.scale')
  a=self.pt('#game',.48,.4);self.start(a);self.end(a);self.start(a);self.end(a)
  a=self.pt('#game',.5,.4);self.start(a);self.p.wait_for_timeout(900);self.end(a)
  a=self.pt('#game',.4,.4);b=self.pt('#game',.6,.4);self.start(a,b);a['x']-=30;b['x']+=30;self.send('touchMove',[a,b]);self.end()
  self.check(abs(self.p.evaluate('visualViewport.scale')-scale)<.001,'double tap, long press and page pinch do not zoom')
  self.check(self.p.evaluate('getSelection().toString()')=='','long press creates no text selection')
  self.p.locator('#mapopen').tap();self.p.locator('#bigmap').wait_for(state='visible');self.p.screenshot(path=str(self.args.out/(self.name+'-map.png')))
  info=lambda:self.p.evaluate('()=>{const n=window.lsDiagnostics().navigation;return {scale:n.zoom,x:n.center.x,z:n.center.z}}')
  view=info();a=self.pt('#bigmap',.4,.55);b=self.pt('#bigmap',.6,.55);self.start(a,b);a['x']-=20;b['x']+=20;self.send('touchMove',[a,b]);self.end();changed=info()
  self.r['mapViews']=[view,changed];self.check(changed['scale']>view['scale'],'trusted two-finger map pinch still zooms application map')
  view=info();a=self.pt('#bigmap',.45,.55);self.start(a);a['x']+=35;self.send('touchMove',[a]);self.end(a);changed=info();self.check(abs(changed['x']-view['x'])>.01,'trusted single-finger map drag still pans')
  self.check(abs(self.p.evaluate('visualViewport.scale')-scale)<.001,'map pinch does not zoom webpage');self.p.locator('#close').tap()
  self.p.locator('#gameSettings').tap();self.p.locator('.settings-panel').wait_for(state='visible');self.p.locator('.dialog').evaluate('e=>e.scrollTop=0')
  before=self.p.locator('.dialog').evaluate('e=>e.scrollTop');a=self.pt('.dialog',.99,.8);self.start(a);a['y']-=100;self.send('touchMove',[a]);self.end(a);after=self.p.locator('.dialog').evaluate('e=>e.scrollTop');self.check(after>before,'settings remain vertically touch-scrollable under root lock')
  self.p.locator('.dialog').evaluate('e=>e.scrollTop=0');self.check(self.p.evaluate('()=>getComputedStyle(document.querySelector(".settings-panel")).userSelect==="none"'),'settings text also nonselectable')
  self.p.locator('#chunkRadius').scroll_into_view_if_needed();a=self.pt('#chunkRadius',.08,.5);self.start(a);a['x']+=self.p.locator('#chunkRadius').bounding_box()['width']*.22;self.send('touchMove',[a]);self.end(a);self.check(self.d()['options']['radius']>1,'native touch range still changes chunk radius');self.p.locator('#chunkRadius').focus();self.p.keyboard.press('Home')
  self.p.locator('#close').tap()
 def finish(self):
  self.r['events']=self.p.evaluate('__touchQA');touch=[e for e in self.r['events'] if e['pointerType']=='touch'];self.check(bool(touch) and all(e['trusted'] for e in touch),'all recorded touch pointer/capture events are trusted')
  self.check(not self.r['errors'],'no JavaScript or console errors');self.r['passed']=True;self.ctx.close()

def main():
 ap=argparse.ArgumentParser();ap.add_argument('--url',default='http://127.0.0.1:8210/game.html?telemetry=1');ap.add_argument('--out',type=Path,default=Path('/tmp/ls138/evidence'));args=ap.parse_args();args.out.mkdir(parents=True,exist_ok=True)
 result={'method':'Chromium SwiftShader / trusted CDP / ordinary HOME fixture / read-only diagnostics','cases':{}}
 with sync_playwright() as pw:
  b=pw.chromium.launch(executable_path='/usr/bin/chromium',headless=True,args=['--no-sandbox','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--disable-features=SyntheticPointerActions'])
  for name,size in [('phone',(844,390)),('tablet',(1024,768)),('portrait',(390,844))]:
   r={};result['cases'][name]=r;qa=None
   try:
    qa=QA(b,args,name,size,r);qa.geometry();qa.multi();qa.ownership();qa.viewport_map();qa.finish();print(name,'PASS',len(r['checks']),flush=True)
   except Exception as e:
    r['passed']=False;r['failure']=str(e);r['traceback']=traceback.format_exc();print(name,'FAIL',str(e),flush=True)
    if qa:
     try:qa.p.screenshot(path=str(args.out/(name+'-failure.png')))
     except Exception:pass
     qa.ctx.close()
    break
  b.close()
 result['passed']=len(result['cases'])==3 and all(r.get('passed') for r in result['cases'].values());result['checks']=sum(len(r.get('checks',[])) for r in result['cases'].values());dump(args.out/'touch-report.json',result)
 raise SystemExit(0 if result['passed'] else 1)
if __name__=='__main__':main()

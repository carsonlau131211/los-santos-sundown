import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { makeNavigation, projectMap, unprojectMap, zoomMap, closestOnRoute, resampleRoute, footApproach } from '../src/navigation.js';
import { POIS, ROADS, nearestRoad, routeBetween, groundAt } from '../src/atlas.js';

const near=(a,b,e=1e-7)=>assert.ok(Math.abs(a-b)<e,`${a} != ${b}`);
const fixture=(goal={x:3650,z:-1800})=>{
  const scene=new THREE.Scene(),messages=[];let player={x:0,y:.18,z:24,yaw:0},waypoint=goal,changes=0;
  const nav=makeNavigation(scene,{solids:[]},{getPlayer:()=>player,getWaypoint:()=>waypoint,setWaypoint:p=>{waypoint=p;changes++;},taxi:()=>false,notify:s=>messages.push(s),close:()=>{}});
  return {nav,scene,messages,get waypoint(){return waypoint;},get changes(){return changes;},setPlayer:p=>{player=p;}};
};

test('map projection is reversible across negative coordinates and zoom levels',()=>{
  for(const scale of [.01,.1,1,9]){const v={x:-2800,z:4300,scale,base:.01},p={x:3650,z:-1800},q=unprojectMap(projectMap(p,v,800,400),v,800,400);near(q.x,p.x);near(q.z,p.z);}
});

test('wheel/pinch zoom preserves the world point under its anchor and bounds zoom',()=>{
  const v={x:90,z:-80,base:.06,scale:.12},p={x:72,z:190},before=unprojectMap(p,v,600,450),next=zoomMap(v,1.7,p,600,450),after=unprojectMap(p,next,600,450);near(before.x,after.x);near(before.z,after.z);near(zoomMap(v,1e8,p,600,450).scale,v.base*18);near(zoomMap(v,1e-8,p,600,450).scale,v.base*.55);
});

test('closest route segment is elevation-aware at an overpass',()=>{
  const points=[{x:0,z:0,y:0},{x:20,z:0,y:0},{x:20,z:20,y:20},{x:0,z:20,y:20},{x:0,z:0,y:20},{x:20,z:0,y:20}];
  const high=closestOnRoute({x:10,z:0,y:20},points),low=closestOnRoute({x:10,z:0,y:0},points);near(high.y,20);near(low.y,0);assert.equal(high.index,4);assert.equal(low.index,0);
});

test('resampling preserves ramp elevation and limits segment length',()=>{
  const q=resampleRoute([{x:0,z:0,y:0},{x:90,z:120,y:30}],3);assert.deepEqual(q.at(-1),{x:90,z:120,y:30});assert.ok(q.length>50);for(let i=1;i<q.length;i++)assert.ok(Math.hypot(q[i].x-q[i-1].x,q[i].z-q[i-1].z,q[i].y-q[i-1].y)<=3.0001);
});

test('pedestrian approach goes around solids; an enclosed target is not fabricated',()=>{
  const a={x:0,z:24,y:.18},b={x:24,z:24,y:.18},solid={x:12,z:24,w:8,d:12,h:20};const path=footApproach(a,b,[solid]);assert.ok(path.length>2);assert.deepEqual(path.at(-1),b);
  for(let i=1;i<path.length;i++){const u=path[i-1],v=path[i];for(let t=0;t<=1;t+=.025){const x=u.x+(v.x-u.x)*t,z=u.z+(v.z-u.z)*t;assert.ok(!(Math.abs(x-solid.x)<solid.w/2&&Math.abs(z-solid.z)<solid.d/2));}}
  assert.deepEqual(footApproach(a,{x:12,z:24,y:.18},[solid]),[]);assert.deepEqual(footApproach(a,{x:24,z:24,y:40},[]),[]);
});

test('graph route follows sampled atlas road heights across bridge and interchange',()=>{
  for(const [a,b] of [[{x:0,z:24,y:.18},{x:-4750,z:1000,y:2.18}],[{x:-3500,z:9250,y:groundAt(-3500,9250)},{x:-4800,z:10500,y:65}]]){
    const path=routeBetween(a,b);assert.ok(path.length>2);for(const q of resampleRoute(path,5)){const r=nearestRoad(q.x,q.z,q.y);assert.ok(r.distance<.05);assert.ok(Math.abs(r.y-q.y)<.05);}
  }
});

test('all landmark route requests return graph data or honest disconnected status',()=>{
  for(const poi of POIS){const f=fixture(poi);f.nav.update(.1);const info=f.nav.info();assert.equal(f.changes,0,'route creation must preserve saved waypoint');if(info.graph.connected){assert.ok(info.routePoints>=2);assert.ok(info.routeLength>=0);}else assert.match(info.status,/未連通|沒有/);f.nav.dispose();assert.equal(f.scene.children.length,0);}
});

test('saved legacy waypoint survives routing and vertical mismatch; actual arrival clears once',()=>{
  const f=fixture({x:9,z:-22});f.nav.update(.1);assert.equal(f.changes,0);f.setPlayer({x:9,z:-22,y:40,yaw:0});for(let i=0;i<10;i++)f.nav.update(.2);assert.ok(f.waypoint);assert.equal(f.changes,0);f.setPlayer({x:9,z:-22,y:.18,yaw:0});for(let i=0;i<5;i++)f.nav.update(.2);assert.equal(f.waypoint,null);assert.equal(f.changes,1);assert.equal(f.messages.filter(s=>s.includes('抵達')).length,1);assert.equal(f.nav.info().meshVertices,0);f.nav.dispose();
});

test('real emissive ribbon is nearby, finite, bounded and disposed on teardown',()=>{
  const f=fixture();f.nav.update(.1);assert.ok(f.nav.info().meshVertices>0);assert.ok(f.nav.info().meshVertices<=2400);const group=f.scene.children[0];assert.equal(group.children.length,1);const mesh=group.children[0];assert.ok(mesh.isMesh);assert.ok(mesh.material.emissiveIntensity>1);const positions=mesh.geometry.attributes.position;for(let i=0;i<positions.count;i++){assert.ok(Number.isFinite(positions.getY(i)));assert.ok(Math.hypot(positions.getX(i),positions.getZ(i)-24)<110);}
  let disposed=false;mesh.geometry.addEventListener('dispose',()=>disposed=true);f.nav.dispose();assert.ok(disposed);assert.equal(f.scene.children.length,0);
});

test('off-course reroute refreshes geometry without leaking meshes',()=>{
  const f=fixture();f.nav.update(.1);f.setPlayer({x:216,z:162,y:.18,yaw:0});for(let i=0;i<25;i++)f.nav.update(.2);assert.ok(f.nav.info().graph.reroutes>=1);assert.ok(f.scene.children[0].children.length<=1);assert.equal(f.changes,0);f.nav.dispose();
});

test('legacy radar keeps feed colors, cash/cops/guards and mission target',()=>{
  const colors=[],texts=[],ctx=new Proxy({fillText:t=>texts.push(t),strokeText:()=>{}},{get(o,k){if(k in o)return o[k];return ()=>{};},set(o,k,v){o[k]=v;if(k==='fillStyle'||k==='strokeStyle')colors.push(v);return true;}});
  const c={width:176,height:176,clientWidth:176,getContext:()=>ctx},f=fixture(null);
  f.nav.drawRadar(c,{x:0,z:24,yaw:.5,points:[{x:3,z:20,kind:'cop'},{x:5,z:20,kind:'guard'},{x:6,z:20,kind:'cash'},{x:7,z:20,kind:'vehicle'}],target:{x:9,z:-22},waypoint:{x:54,z:71}});
  for(const color of ['#8abfff','#fa8a7e','#eac875','#d2ded9','#ffb07d','#d690ff'])assert.ok(colors.includes(color),color);
  assert.equal(f.nav.info().radarFeedCount,4);assert.ok(texts.includes('N'));f.nav.dispose();
});

// Optional: NAV_BROWSER=1 node --test tests/expedition-nav.mjs
// Uses the installed Python Playwright/Chromium, and an entirely in-memory bundle.
test('Chromium UI: desktop/mobile zoom, POI, arbitrary point and authorized taxi', {skip:process.env.NAV_BROWSER!=='1'}, async()=>{
  const {build}=await import('esbuild'),{spawnSync}=await import('node:child_process');
  const contents=`import {makeNavigation} from './src/navigation.js';import * as THREE from 'three';let wp=null;const player={x:0,y:.18,z:24,yaw:0};window.nav=makeNavigation(new THREE.Scene(),{solids:[]},{getPlayer:()=>player,getWaypoint:()=>wp,setWaypoint:p=>{wp=p},getMapData:()=>({points:[{x:3,z:22,kind:'cop'}],target:{x:9,z:-22}}),taxi:()=>window.allowTaxi,notify:s=>{window.lastNotify=s},close:()=>{window.navClosed=true}});window.wp=()=>wp;window.allowTaxi=false;nav.open(document.querySelector('#dialogbody'));`;
  const result=await build({stdin:{contents,resolveDir:process.cwd(),sourcefile:'nav-harness.js'},bundle:true,format:'iife',write:false});
  const python=String.raw`
import sys,json
from playwright.sync_api import sync_playwright
bundle=sys.stdin.read()
with sync_playwright() as p:
 b=p.chromium.launch(executable_path='/usr/bin/chromium',args=['--no-sandbox'])
 for width,height in [(1100,800),(393,852),(800,450),(600,390)]:
  page=b.new_page(viewport={'width':width,'height':height});errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
  page.set_content('<style>body{margin:0;background:#081b22;font-family:sans-serif;display:grid;place-items:center;min-height:100vh}.dialog{position:relative;width:min(450px,96vw);max-height:92dvh;overflow:auto;padding:27px 28px;border:1px solid #4b5a5c}.mapdlg{width:min(630px,94vw)}#bigmap{max-height:57dvh;max-width:100%;width:auto;aspect-ratio:1}.close{position:absolute;right:13px;top:13px}</style><section class="dialog mapdlg"><small id="dialogcap">SAN ANDREAS / 50km</small><h2 id="dialogtitle">洛聖都全境地圖</h2><button id="close" class="close">×</button><div id="dialogbody"></div></section>')
  page.add_script_tag(content=bundle);page.wait_for_timeout(150)
  assert page.locator('[data-zone]').count()==6,'districts'
  assert page.locator('[data-poi]').count()>=11,'pois'
  canvas=page.locator('#bigmap');rect=canvas.bounding_box();assert rect['height']>=130 and rect['width']>150,('rect',rect)
  footer=page.locator('.nav-bottom').bounding_box();assert footer['y']+footer['height']<=height,('footer clipped',footer,height)
  assert page.locator('#dialogtitle').is_hidden(),'duplicate title'
  assert page.evaluate('nav.info().bounds')=={'minX':-25000,'maxX':25000,'minZ':-25000,'maxZ':25000},'50km world bounds'
  old=page.evaluate('nav.info().zoom');page.locator('[data-map-zoom=in]').click();page.wait_for_timeout(50);assert page.evaluate('nav.info().zoom')>old,'zoom button'
  page.locator('[data-poi=observatory]').click();assert page.evaluate('wp().x')==-1650,'observatory'
  page.locator('[data-map-taxi]').click();assert not page.evaluate('!!window.navClosed'),'blocked taxi closed';assert '無法' in page.locator('[data-map-status]').inner_text(),'taxi status'
  page.locator('[data-map-clear]').click();assert page.evaluate('wp()') is None,'clear'
  # Two-touch pinch must zoom without selecting a new waypoint on release.
  page.locator('[data-map-fit]').click();before=page.evaluate('nav.info().zoom')
  canvas.evaluate("""c=>{const r=c.getBoundingClientRect();const send=(type,id,x,y)=>c.dispatchEvent(new PointerEvent(type,{pointerId:id,pointerType:'touch',button:0,clientX:r.left+x,clientY:r.top+y,bubbles:true}));c.setPointerCapture=()=>{};send('pointerdown',11,80,80);send('pointerdown',12,160,80);send('pointermove',12,240,80);send('pointerup',12,240,80);send('pointerup',11,80,80)}""")
  assert page.evaluate('nav.info().zoom')>before,'pinch zoom'
  assert page.evaluate('wp()') is None,'pinch must not select'
  page.locator('[data-map-fit]').click();canvas.click(position={'x':rect['width']*.65,'y':rect['height']*.55});assert page.evaluate('wp()') is not None,'arbitrary point'
  before=page.evaluate('nav.info().zoom');canvas.hover(position={'x':rect['width']*.5,'y':rect['height']*.5});page.mouse.wheel(0,-80);page.wait_for_timeout(100);assert page.evaluate('nav.info().zoom')>before,'wheel zoom'
  page.locator('[data-poi=bank]').click();page.evaluate('window.allowTaxi=true');page.locator('[data-map-taxi]').click();assert page.evaluate('window.navClosed'),'taxi success';assert not errors,errors
  assert not page.evaluate('document.documentElement.scrollWidth>innerWidth'),'horizontal overflow'
  print('PASS navigation UI',width,height,'canvas',rect['width'],rect['height'],flush=True)
  page.close()
 b.close()
`;
  const run=spawnSync('python3',['-c',python],{input:result.outputFiles[0].text,encoding:'utf8',timeout:60000});
  assert.equal(run.status,0,run.stdout+'\n'+run.stderr);
});

test('streaming querySolids is used for foot approach and local ribbon clipping',()=>{
  const queried=[],scene=new THREE.Scene(),goal={x:9,z:-22};
  const nav=makeNavigation(scene,{solids:[],querySolids(x,z,r){queried.push({x,z,r});return [{x:9,z:-22,w:10,d:10,y:0,h:30}];}}, {getPlayer:()=>({x:0,y:.18,z:24,yaw:0}),getWaypoint:()=>goal,setWaypoint:()=>assert.fail('must not clear'),taxi:()=>false,close:()=>{}});
  nav.update(.1);assert.ok(queried.some(q=>q.x===9&&q.z===-22));assert.ok(nav.info().graph.connected);assert.equal(nav.info().graph.approachConnected,false);assert.match(nav.info().status,/步行/);nav.dispose();
});

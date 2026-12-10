import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { makeNavigation, mapGridCell, mapScaleMetres, drawWorldGrid, drawMapWater, clipMapSegment, resampleRoute } from '../src/navigation.js';
import * as atlas from '../src/atlas.js';

function drawing(){
  const texts=[],rects=[],lines=[],ctx=new Proxy({fillText:(t,x,z)=>texts.push({text:String(t),x,z}),fillRect:(x,z,w,h)=>rects.push({x,z,w,h,color:ctx.fillStyle}),strokeRect:(x,z,w,h)=>rects.push({x,z,w,h,stroke:ctx.strokeStyle}),moveTo:(x,z)=>lines.push({x,z}),lineTo:(x,z)=>lines.push({x,z})},{get(o,k){return k in o?o[k]:()=>{};},set(o,k,v){o[k]=v;return true;}});
  return {ctx,texts,rects,lines};
}

test('50x50 cells use real zero-based coordinates, including all four exact corners',()=>{
  for(const [p,c] of [[{x:-25000,z:-25000},{x:0,z:0}],[{x:25000,z:-25000},{x:49,z:0}],[{x:-25000,z:25000},{x:0,z:49}],[{x:25000,z:25000},{x:49,z:49}],[{x:0,z:0},{x:25,z:25}],[{x:-24000,z:-24000},{x:1,z:1}]])assert.deepEqual(mapGridCell(p,50000),c);
  assert.equal(mapGridCell({x:25001,z:0},50000),null);assert.equal(mapGridCell(null,50000),null);
});

test('overview labels are bounded axis indices, not 2500 text labels; zoom increases scale detail',()=>{
  const d=drawing(),v={x:0,z:0,scale:.009};const result=drawWorldGrid(d.ctx,v,600,500,{player:{x:0,z:0},selected:{x:23000,z:-19000},cursor:{x:-20500,z:10500}},50000);
  assert.equal(result.count,50);assert.equal(result.cellMetres,1000);assert.deepEqual(result.selected,{x:48,z:6});assert.deepEqual(result.cursor,{x:4,z:35});
  assert.ok(d.texts.length<40);assert.ok(d.texts.some(t=>t.text==='0'));assert.ok(d.texts.some(t=>t.text==='49'));
  assert.ok(d.texts.every(t=>/^\d+$/.test(t.text)&&+t.text>=0&&+t.text<=49));
  const zoom=drawing(),detail=drawWorldGrid(zoom.ctx,{x:500,z:500,scale:.1},600,500,{player:{x:0,z:0},selected:{x:1500,z:500},cursor:{x:-500,z:500}},50000);
  assert.equal(detail.stride,1);assert.ok(result.stride>detail.stride);assert.ok(zoom.texts.some(t=>t.text==='目前 [25,25]'));assert.ok(zoom.texts.some(t=>t.text==='目的地 [26,25]'));assert.ok(zoom.texts.some(t=>t.text==='游標 [24,25]'));
});

test('current grid highlight stays visible at all world corners after zoom/pan',()=>{
  for(const p of [{x:-25000,z:-25000},{x:25000,z:-25000},{x:-25000,z:25000},{x:25000,z:25000}]){
    const d=drawing(),out=drawWorldGrid(d.ctx,{...p,scale:.15},300,240,{player:p},50000);
    const border=d.rects.find(r=>r.stroke==='#f4f6ea');assert.ok(border);assert.ok(border.x>=0&&border.z>=0&&border.x+border.w<=300&&border.z+border.h<=240);assert.ok(d.texts.some(t=>t.text===`目前 [${out.current.x},${out.current.z}]`));
  }
});

test('scale bars adapt to a 50km fit and still show metre-scale detail when zoomed',()=>{
  for(const scale of [.009,.02,.1,1,5])assert.ok(mapScaleMetres(scale)*scale>=50);
  assert.equal(mapScaleMetres(.009),10000);assert.equal(mapScaleMetres(5),10);
});

test('water sampling supports two shores, island land, and non-divisible canvas widths',()=>{
  const d=drawing(),w=107,h=83;let samples=0;
  drawMapWater(d.ctx,{x:0,z:0,scale:1},w,h,(x,z)=>{samples++;return Math.abs(x)>15||Math.abs(z)>20;},10);
  const water=d.rects.filter(r=>r.color==='#0c444c');assert.ok(water.some(r=>r.x===0));assert.ok(water.some(r=>r.x>50));assert.ok(water.some(r=>r.x+r.w>=w));assert.ok(samples<=Math.ceil(w/10)*Math.ceil(h/10));
  assert.ok(!water.some(r=>r.x<=53&&r.x+r.w>53&&r.z<=41&&r.z+r.h>41),'island center must not be flooded');
});

test('route clipping preserves sea bridge elevation and drops remote minimap geometry',()=>{
  const a={x:-16800,z:10500,y:65},b={x:-4800,z:10500,y:65},box={minX:-10900,maxX:-10700,minZ:10400,maxZ:10600};
  assert.deepEqual(clipMapSegment(a,b,box),[{x:-10900,z:10500,y:65},{x:-10700,z:10500,y:65}]);
  assert.equal(clipMapSegment({x:23000,z:-19000},{x:22000,z:-18000},box),null);
});

test('expanded atlas key POIs and remote GPS routes remain connected, sparse, and bounded', {skip:atlas.WORLD_SIZE!==50000},()=>{
  assert.equal(atlas.ZONES.length,6);
  for(const id of ['fib','sea-bridge-west','sea-bridge-east','island-lighthouse','desert-canyon','south-airfield']){
    const goal=atlas.POIS.find(p=>p.id===id);assert.ok(goal,id);const scene=new THREE.Scene();let changes=0;
    const nav=makeNavigation(scene,{solids:[]},{getPlayer:()=>({x:0,z:24,y:.18,yaw:0}),getWaypoint:()=>goal,setWaypoint:()=>changes++,taxi:()=>false});
    const begin=performance.now();nav.update(.1);const info=nav.info();assert.ok(performance.now()-begin<1500,id+' excessive routing time');assert.ok(info.graph.connected,id);assert.equal(changes,0);assert.ok(info.routePoints<10000);assert.ok(info.meshVertices>0&&info.meshVertices<=2400);assert.equal(info.worldSize,50000);assert.deepEqual(info.bounds,{minX:-25000,maxX:25000,minZ:-25000,maxZ:25000});nav.dispose();
  }
});

test('new 12km sea crossing uses deck all the way; nearby ribbon and radar never drop to seabed', {skip:atlas.WORLD_SIZE!==50000},()=>{
  const endpoints=atlas.SEA_BRIDGE_ENDPOINTS;assert.ok(endpoints.west&&endpoints.east);
  const [a,b]=[endpoints.west,endpoints.east].map(p=>({...p,y:65})),path=atlas.routeBetween(a,b);assert.ok(path.length>2);
  const samples=resampleRoute(path,100);for(const p of samples){assert.ok(Math.abs(p.z-10500)<.01);assert.ok(Math.abs(p.y-65)<.01);}
  const scene=new THREE.Scene(),player={x:-10800,z:10500,y:65,yaw:0};
  const nav=makeNavigation(scene,{solids:[]},{getPlayer:()=>player,getWaypoint:()=>b,setWaypoint:()=>assert.fail('deck arrival must not clear remote endpoint'),taxi:()=>false});nav.update(.1);
  assert.equal(nav.info().closestElevation,65);assert.ok(nav.info().meshVertices>0);assert.ok(nav.info().meshVertices<=2400);
  const pos=scene.children[0].children[0].geometry.attributes.position;for(let i=0;i<pos.count;i++){assert.ok(Math.abs(pos.getY(i)-65.22)<.001);assert.ok(Math.hypot(pos.getX(i)-player.x,pos.getZ(i)-player.z)<107);}
  const d=drawing();nav.drawRadar({width:176,height:176,clientWidth:176,getContext:()=>d.ctx},player);const purpleRoute=d.lines.filter(p=>Number.isFinite(p.x));assert.ok(purpleRoute.length<1000);nav.dispose();
});

// In-memory test harness only; never writes a production build.
test('Chromium 50km map: remote POIs, actual highway/sea-deck clicks, axes and cursor cells', {skip:process.env.NAV_BROWSER!=='1'||atlas.WORLD_SIZE!==50000},async()=>{
  const {build}=await import('esbuild'),{spawnSync}=await import('node:child_process');
  const contents=`import {makeNavigation,projectMap} from './src/navigation.js';import * as atlas from './src/atlas.js';import * as THREE from 'three';let wp=null;const player={x:0,z:24,y:.18,yaw:0};const scene=new THREE.Scene();window.atlas=atlas;window.nav=makeNavigation(scene,{solids:[]},{getPlayer:()=>player,getWaypoint:()=>wp,setWaypoint:p=>wp=p,taxi:()=>false});window.wp=()=>wp;window.mapPoint=p=>{const c=document.querySelector('#bigmap'),r=c.getBoundingClientRect(),i=nav.info();return projectMap(p,{...i.center,scale:Math.min(r.width,r.height)/50000*.9*i.zoom},r.width,r.height)};window.meshYs=()=>Array.from(scene.children[0]?.children[0]?.geometry.attributes.position.array||[]).filter((v,i)=>i%3===1);window.setPlayer=p=>{Object.assign(player,p);nav.update(.25);};window.labels=[];const original=CanvasRenderingContext2D.prototype.fillText;CanvasRenderingContext2D.prototype.fillText=function(t,...a){window.labels.push(String(t));return original.call(this,t,...a)};nav.open(document.querySelector('#body'));`;
  const bundle=await build({stdin:{contents,resolveDir:process.cwd(),sourcefile:'nav50-harness.js'},bundle:true,format:'iife',write:false});
  const python=String.raw`
import sys,json
from playwright.sync_api import sync_playwright
with sync_playwright() as p:
 browser=p.chromium.launch(executable_path='/usr/bin/chromium',args=['--no-sandbox'])
 page=browser.new_page(viewport={'width':1100,'height':850});errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
 page.set_content('<style>body{margin:0;background:#081b22;font-family:sans-serif}#body{width:1000px;margin:20px auto}</style><div id="body"></div>')
 page.add_script_tag(content=sys.stdin.read());page.wait_for_timeout(100)
 assert page.evaluate('nav.info().grid.count')==50
 assert page.evaluate("labels.includes('0')&&labels.includes('49')"),'real axis indices'
 assert '目前 [25,25]' in page.locator('[data-map-grid]').inner_text()
 assert page.locator('[data-poi=fib] b').inner_text()=='F'
 page.locator('[data-poi=fib]').click();assert page.evaluate('nav.info().graph.connected')
 page.locator('[data-poi=desert-canyon]').click();assert page.evaluate('wp().x')==23000;assert page.evaluate('nav.info().graph.connected');assert page.evaluate('nav.info().meshVertices')>0
 assert '目的地 [48,6]' in page.locator('[data-map-grid]').inner_text()
 page.locator('[data-map-clear]').click();page.locator('[data-map-fit]').click();page.wait_for_timeout(50)
 canvas=page.locator('#bigmap')
 # Exact midspan click, far from endpoint POI icons, must snap to deck instead of seabed.
 q=page.evaluate('mapPoint({x:-10800,z:10500})');canvas.click(position={'x':q['x'],'y':q['z']})
 assert abs(page.evaluate('wp().y')-65)<.001,('deck click',page.evaluate('wp()'))
 assert page.evaluate('nav.info().graph.connected')
 page.evaluate('setPlayer({x:-11000,z:10500,y:65})');assert page.evaluate('nav.info().closestElevation')==65
 assert page.evaluate('meshYs().length>0&&meshYs().every(y=>Math.abs(y-65.22)<.001)')
 # An arbitrary long interstate segment (not its POI endpoint) is selectable from overview.
 page.locator('[data-map-clear]').click();page.locator('[data-map-fit]').click();page.wait_for_timeout(30)
 road=page.evaluate("atlas.ROADS.find(r=>Math.max(Math.abs(r.ax),Math.abs(r.az))>17000 && /highway/.test(r.kind) && atlas.POIS.every(p=>Math.hypot(p.x-(r.ax+r.bx)/2,p.z-(r.az+r.bz)/2)>2500))")
 assert road,'new highway segment'
 world={'x':(road['ax']+road['bx'])/2,'z':(road['az']+road['bz'])/2};q=page.evaluate('mapPoint',world);canvas.click(position={'x':q['x'],'y':q['z']})
 assert page.evaluate('nav.info().graph.connected');assert page.evaluate('wp()') is not None
 # Cursor readout must track a true corner cell without selecting it.
 q=page.evaluate('mapPoint({x:-24500,z:-24500})');canvas.hover(position={'x':q['x'],'y':q['z']});page.wait_for_timeout(50)
 assert page.evaluate('nav.info().grid.cursor')=={'x':0,'z':0}
 assert '游標 [0,0]' in page.locator('[data-map-grid]').inner_text()
 assert not errors,errors
 print('PASS 50km remote destination / FIB / sea-deck click / highway click / cursor grid',flush=True)
 browser.close()
`;
  const run=spawnSync('python3',['-c',python],{input:bundle.outputFiles[0].text,encoding:'utf8',timeout:60000});assert.equal(run.status,0,run.stdout+'\n'+run.stderr);
});

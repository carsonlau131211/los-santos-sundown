import assert from 'node:assert/strict';
import * as THREE from 'three';
import { makeAction } from '../src/action.js';
import { makeWorld } from '../src/world.js';
import { makePerson } from '../src/models.js';
import { makeMotion } from '../src/motion.js';

const centres = [[0,0],[-1650,-2450],[-4750,1000],[-2800,4300],[3650,-1800],[2400,-4950]];
const originalRandom = Math.random;
let seed = 0x718a;
Math.random = () => ((seed = (Math.imul(seed,1664525)+1013904223)>>>0)/2**32);
const terrain = (x,z) => 70 + x*.009 + z*.006;
let queryCount = 0;
const boxes = centres.slice(1).map(([x,z])=>({x:x+35,z:z+20,w:25,d:28,y:terrain(x,z),h:55}));
const roadsIn = (x0,z0,x1,z1) => centres.flatMap(([x,z],i)=>[
  {id:`${i}-east`,ax:x-300,az:z,ay:terrain(x-300,z),bx:x+300,bz:z,by:terrain(x+300,z),width:12,kind:'street'},
  {id:`${i}-north`,ax:x,az:z-300,ay:terrain(x,z-300),bx:x,bz:z+300,by:terrain(x,z+300),width:12,kind:'street'},
]).filter(r=>Math.max(r.ax,r.bx)>=x0 && Math.min(r.ax,r.bx)<=x1 && Math.max(r.az,r.bz)>=z0 && Math.min(r.az,r.bz)<=z1);
const world = {bounds:7600,solids:[],roadsIn,groundAt:terrain,surfaceAt:terrain,
  querySolids:(x,z,r)=>{queryCount++;return boxes.filter(b=>Math.abs(b.x-x)<b.w/2+r && Math.abs(b.z-z)<b.d/2+r);},
  onWater:(x,z)=>x < -4870 && z>700 && z<1300};
const scene = new THREE.Scene(), impacts = [], credits = [];
const g = {pos:new THREE.Vector3(0,terrain(0,24),24),hp:100,weapon:1,ammo:[0,100,100,100,100,100],
  aim:()=>new THREE.Vector3(0,0,-1),event:(type,data)=>impacts.push({type,...data}),addCash:amount=>credits.push(amount)};
// A legacy flat mock may advertise large bounds/roads but has no terrain contract.
// The first 35 seeded positions/IDs must match it exactly, before supplementation.
for(let style=3;style<=20;style++) makePerson(style); // Warm shared geometry UUIDs equally.
const legacyScene = new THREE.Scene();
const initialSeed = seed;
const legacy = makeAction(legacyScene,{...world,groundAt:undefined,surfaceAt:undefined},g);
const original = legacy.diagnostics().people.map(p=>[p.id,p.x,p.z]);
legacy.populateAt(350,330);legacy.populateAt(3650,-1800);
assert.deepEqual(legacy.diagnostics().people.map(p=>[p.id,p.x,p.z]),original,'flat legacy mock never streams or supplements');
assert.equal(original.length,35,'legacy startup keeps its original 35 civilians');
seed = initialSeed;
const action = makeAction(scene,world,g);
const advance = seconds => {for(let left=seconds;left>1e-8;left-=1/60) action.update(1/60,Math.min(left,1/60));};
const civilians = ()=>action.diagnostics().people.filter(p=>p.kind==='npc');
function checkPopulation(x,z) {
  const info = action.populationInfo(x,z), people = civilians();
  const core = Math.abs(x)<=360 && Math.abs(z)<=360;
  assert.ok(info.count>=35 && info.count<=(core?77:42),`bounded active count ${info.count}`);
  assert.ok(info.near>=35,`near population ${info.near} at ${x},${z}`);
  assert.equal(info.near,people.filter(p=>Math.hypot(p.x-x,p.z-z)<=200).length,'density reports actual physical people');
  assert.equal(info.nearCount,info.near);
  assert.equal(new Set(people.map(p=>p.id)).size,people.length,'unique living IDs');
  assert.equal(new Set(scene.children.filter(p=>p.name.startsWith('person-'))).size,people.length+action.diagnostics().ragdolls.length+action.diagnostics().people.filter(p=>p.kind!=='npc').length,'no orphan or cloned person roots');
  for(const p of people) {
    assert.ok([p.x,p.y,p.z].every(Number.isFinite));
    assert.equal(world.onWater(p.x,p.z),false);
    assert.ok(Math.abs(p.y-terrain(p.x,p.z))<1e-6,'individual surface grounding');
    assert.ok(!world.querySolids(p.x,p.z,.55).some(b=>Math.abs(p.x-b.x)<b.w/2+.55 && Math.abs(p.z-b.z)<b.d/2+.55),'outside streamed solids');
  }
}
try {
  const originalsNow = ()=>civilians().filter(p=>p.id<=35).map(p=>[p.id,p.x,p.z]);
  assert.deepEqual(originalsNow(),original,'supplementation leaves all seeded positions and IDs intact');
  checkPopulation(0,24); // Downtown is dense before a tour or update.
  action.populateAt(12,24);
  checkPopulation(12,24);
  assert.deepEqual(originalsNow(),original,'core startup originals are not repopulated');
  action.populateAt(350,330);
  checkPopulation(350,330);
  assert.deepEqual(originalsNow(),original,'original square corners also preserve every seeded person');
  for(let i=0;i<12;i++) {
    const [x,z]=i%2?[350,330]:[-350,-330];action.populateAt(x,z);checkPopulation(x,z);
    assert.deepEqual(originalsNow(),original,'repeated core relocations only reuse supplements');
  }
  for(const [x,z] of [...centres.slice(1),centres[0],centres[5],centres[1]]) {
    g.pos.set(x,terrain(x,z),z);
    action.populateAt(x,z); // Hard jumps are dense even before the first frame.
    checkPopulation(x,z);
    const before = new Map(civilians().map(p=>[p.id,p]));
    advance(.5);
    assert.ok(civilians().some(p=>Math.hypot(p.x-before.get(p.id)?.x,p.z-before.get(p.id)?.z)>.1),'actual walking models move');
    checkPopulation(x,z);
  }
  // Flying fast through wilderness continuously triggers density updates, not a menu.
  for(let i=0;i<18;i++) {
    g.pos.set(1000+i*75,terrain(1000+i*75,-1200)+250,-1200);
    action.update(1/60,1/60);
    checkPopulation(g.pos.x,g.pos.z);
  }
  g.pos.set(3650,terrain(3650,-1800),-1800);action.populateAt(g.pos.x,g.pos.z);
  const victim = civilians().find(p=>Math.hypot(p.x-g.pos.x,p.z-g.pos.z)<150);
  const nearBefore = civilians().filter(p=>p.id!==victim.id && Math.hypot(p.x-g.pos.x,p.z-g.pos.z)<100).map(p=>p.id);
  const car = {pos:new THREE.Vector3(victim.x,victim.y,victim.z+8),yaw:0,vel:new THREE.Vector3(0,0,100),width:2.2,length:4.6};
  assert.ok(action.vehicleSweep(car,new THREE.Vector3(victim.x,victim.y,victim.z-8),.16,true)>0);
  const impact = impacts.find(e=>e.type==='personImpact' && e.id===victim.id);
  assert.ok(impact && impact.amount>=50 && impact.amount<=250);
  action.populateAt(g.pos.x+20,g.pos.z);
  assert.ok(action.diagnostics().ragdolls.some(b=>b.id===victim.id),'repopulation retains physical impacts');
  assert.ok(action.diagnostics().cash.some(c=>c.id===victim.id),'repopulation retains the linked cash');
  assert.ok(nearBefore.every(id=>action.diagnostics().people.some(p=>p.id===id) || action.diagnostics().ragdolls.some(p=>p.id===id)),'nearby people are not replaced');
  g.pos.set(5000,terrain(5000,2500)+200,2500);advance(19);
  const body = action.diagnostics().ragdolls.find(b=>b.id===victim.id);
  assert.ok(body.sleeping);
  assert.ok(body.joints.every(p=>p.y>=terrain(p.x,p.z)+.09),'every joint rests above its own terrain surface');
  assert.ok(body.joints.some(p=>p.y<terrain(p.x,p.z)+.4),'body reaches elevated terrain, not world zero');
  const pickup = action.diagnostics().cash.find(c=>c.id===victim.id);
  assert.ok(pickup.available && Math.abs(pickup.y-terrain(pickup.x,pickup.z)-.6)<.14);
  g.pos.set(pickup.x,terrain(pickup.x,pickup.z),pickup.z);advance(.02);
  assert.equal(credits.filter(n=>n===impact.amount).length,1);
  assert.equal(impacts.filter(e=>e.type==='cashPickup' && e.id===victim.id).length,1);
  assert.ok(action.state().stars>=1,'wanted survives expedition travel');
  action.restore({mission:'ready',stars:3,wanted:[{x:g.pos.x+20,z:g.pos.z,hp:90}]});
  const copBefore=action.diagnostics().people.find(p=>p.kind==='cop');advance(.4);
  const cop=action.diagnostics().people.find(p=>p.id===copBefore.id);
  assert.ok(cop && Math.hypot(cop.x-g.pos.x,cop.z-g.pos.z)<20,'three-star police chase');
  assert.ok(Math.abs(cop.y-terrain(cop.x,cop.z))<1e-6,'police follow terrain');
  assert.ok(queryCount>0,'streamed collision API was used');
  console.log('PASS expedition population: 35 protected originals + bounded supplements, dense startup/core/regions, legacy compatibility, flight, impacts/cash and police');

  // Optional integration runs once the concurrently developed atlas module lands.
  let atlas;
  try {atlas = await import('../src/atlas.js');} catch(error) {if(error.code!=='ERR_MODULE_NOT_FOUND') throw error;}
  if(atlas?.roadsIn) {
    for(const [x,z] of centres) {
      const roads=atlas.roadsIn(x-600,z-600,x+600,z+600);
      assert.ok(Array.isArray(roads) && roads.length>0,'atlas has local roads');
      assert.ok(roads.every(r=>[r.ax,r.az,r.bx,r.bz,r.width].every(Number.isFinite)));
    }
    const realScene = new THREE.Scene(), realG = {pos:new THREE.Vector3(),hp:100,aim:()=>new THREE.Vector3(0,0,-1)};
    const realWorld = makeWorld(realScene);
    realG.pos.set(0,realWorld.groundAt(0,24),24);
    const real = makeAction(realScene,realWorld,realG);
    assert.ok(real.populationInfo().near>=35,'genuine world downtown is dense before its first update/tour');
    const realOriginal = real.diagnostics().people.filter(p=>p.id<=35).map(p=>[p.id,p.x,p.z]);
    assert.equal(realOriginal.length,35);
    for(const [x,z] of [[0,0],[350,330],[0,24]]) {
      realWorld.ensureAt(x,z);real.populateAt(x,z);
      assert.ok(real.populationInfo(x,z).near>=35 && real.populationInfo(x,z).count<=77,'genuine core density with bounded supplements');
      assert.deepEqual(real.diagnostics().people.filter(p=>p.id<=35).map(p=>[p.id,p.x,p.z]),realOriginal,'genuine core originals never relocated/deleted');
    }
    for(const [x,z] of [...centres.slice(1),centres[0],[3500,-4500],[2600,-5300],[-5100,1200]]) {
      realG.pos.set(x,atlas.groundAt(x,z)+250,z);
      realWorld.ensureAt(x,z);
      real.populateAt(x,z);
      const limit=Math.abs(x)<=360&&Math.abs(z)<=360?77:42;
      assert.ok(real.populationInfo().near>=35 && real.populationInfo().count<=limit,'genuine world density through mountain and coastal flights');
      const walkers = real.diagnostics().people;
      assert.ok(walkers.every(p=>!atlas.isWater(p.x,p.z) ||
        (p.y>atlas.WATER_LEVEL+.5 && p.y>realWorld.groundAt(p.x,p.z)+.3 &&
         Math.abs(realWorld.surfaceAt(p.x,p.z,p.y)-p.y)<1e-6 &&
         [[.65,0],[-.65,0],[0,.65],[0,-.65]].every(([dx,dz])=>
           realWorld.surfaceAt(p.x+dx,p.z+dz,p.y)>atlas.WATER_LEVEL+.5 &&
           Math.abs(realWorld.surfaceAt(p.x+dx,p.z+dz,p.y)-p.y)<1.1))),
        'real atlas open sea remains clear; water-mask walkers require full dry deck support');
      assert.ok(walkers.every(p=>Math.abs(realWorld.surfaceAt(p.x,p.z,p.y)-p.y)<1e-6),'real world per-person surfaces');
      assert.ok(walkers.every(p=>!realWorld.querySolids(p.x,p.z,.55).some(b=>p.y+1.8>(b.minY??b.y??0)&&p.y<(b.maxY??((b.y??0)+(b.h??30)))&&Math.abs(p.x-b.x)<b.w/2+.55&&Math.abs(p.z-b.z)<b.d/2+.55)),'genuine world walkers outside streamed solids');
      if(centres.slice(1).some(c=>c[0]===x && c[1]===z)) {
        const local = atlas.roadsIn(x-220,z-220,x+220,z+220);
        const edges = walkers.filter(p=>local.some(r=>{
          const dx=r.bx-r.ax,dz=r.bz-r.az,len=dx*dx+dz*dz;
          const t=THREE.MathUtils.clamp(((p.x-r.ax)*dx+(p.z-r.az)*dz)/len,0,1);
          const distance=Math.hypot(p.x-r.ax-dx*t,p.z-r.az-dz*t);
          return Math.abs(distance-r.width/2-1.35)<.5;
        }));
        assert.ok(edges.length>=25,`actual road-edge walkers ${edges.length} at ${x},${z}`);
      }
    }
    for(const id of ['island-lighthouse','island-north','island-south','north-vista','redwood-overlook','desert-canyon','eastern-ridge','eastern-city','south-airfield','southern-harbor','sea-bridge-west','sea-bridge-east']) {
      const poi=atlas.POIS.find(p=>p.id===id);assert.ok(poi,`exact atlas population destination ${id}`);
      realG.pos.set(poi.x,atlas.surfaceAt(poi.x,poi.z,Infinity),poi.z);
      realWorld.ensureAt(poi.x,poi.z);real.populateAt(poi.x,poi.z);
      const info=real.populationInfo(),before=new Map(real.diagnostics().people.map(p=>[p.id,p]));
      assert.ok(info.near>=35&&info.count<=42,`bounded 35+ real walkers at ${id}: ${info.near}/${info.count}`);
      for(let i=0;i<30;i++)real.update(1/60,1/60);
      const walkers=real.diagnostics().people.filter(p=>p.kind==='npc');
      assert.ok(walkers.filter(p=>Math.hypot(p.x-before.get(p.id)?.x,p.z-before.get(p.id)?.z)>.1).length>=20,`20+ genuinely walking outer actors at ${id}`);
      assert.ok(walkers.every(p=>Math.abs(realWorld.surfaceAt(p.x,p.z,p.y)-p.y)<1e-6),`individual dry support at ${id}`);
      assert.ok(walkers.every(p=>!atlas.isWater(p.x,p.z)||p.y>atlas.WATER_LEVEL+.5),`no seafloor people at ${id}`);
    }
    realG.pos.set(-10800,65,10500);realWorld.ensureAt(-10800,10500);real.populateAt(-10800,10500);
    assert.ok(atlas.isWater(-10800,10500),'real bridge midpoint stands above an ocean water mask');
    assert.ok(real.populationInfo().near>=35&&real.populationInfo().count<=42,'bridge shoulder supports bounded walking population');
    assert.ok(real.diagnostics().people.every(p=>Math.abs(p.y-65)<1e-6&&Math.abs(p.z-10500)<16),'bridge walkers use actual 32m deck, not ocean sidewalks');
    // The same far x/z range contains unsupported sea, which remains empty.
    for(const [x,z] of [[-24000,23000],[-10800,12000],[-24000,-23000]]) {
      realG.pos.set(x,atlas.WATER_LEVEL,z);realWorld.ensureAt(x,z);real.populateAt(x,z);
      assert.ok(atlas.isWater(x,z));assert.equal(real.populationInfo().near,0,'far open ocean does not spawn humans');
    }
    real.restore({mission:'ready',stars:3,policeCars:[{id:'pursuit-81',x:-10800,y:65,z:10500,fib:true,hull:71,vel:[0,0,0]}],wanted:[{x:-10790,y:65,z:10500,hp:110,fib:true}]});
    assert.equal(real.diagnostics().cars.find(c=>c.id==='pursuit-81')?.y,65,'saved FIB car restores on bridge deck');
    assert.ok(real.diagnostics().people.some(p=>p.kind==='cop'&&p.y===65),'saved FIB squad restores above ocean');
    real.restore({mission:'ready',stars:3,policeCars:[{id:'pursuit-82',x:23000,y:atlas.surfaceAt(23000,-1800),z:-1800,fib:true,hull:71}],wanted:[{x:23010,z:-1800,hp:110,fib:true}]});
    assert.ok(real.diagnostics().cars.some(c=>c.id==='pursuit-82'&&c.x>20000),'far >20km pursuit survives restore');
    realWorld.dispose();
    // Use the real motion taxi API and the same ensure/populate sequence as
    // main.js taxiTrip, at the actual POI rather than the beach zone centroid.
    const taxiScene = new THREE.Scene(), taxiWorld = makeWorld(taxiScene);
    const taxiG = {pos:new THREE.Vector3(),hero:0,hp:100,skill:0,vehicle:null,
      aim:()=>new THREE.Vector3(0,0,-1),ammo:[0,100,100,100,100,100],event(){},addCash(){}};
    const taxiMotion = makeMotion(taxiScene,new THREE.PerspectiveCamera(),taxiWorld,taxiG);
    const taxiAction = makeAction(taxiScene,taxiWorld,taxiG);
    const pier = atlas.POIS.find(p=>p.id==='pier');
    assert.deepEqual([pier.x,pier.z],[-5210,1200]);
    assert.ok(taxiMotion.taxiTo({...pier,y:4.18}),'genuine taxi accepts pier POI');
    taxiWorld.ensureAt(taxiG.pos.x,taxiG.pos.z);
    taxiAction.populateAt(taxiG.pos.x,taxiG.pos.z);
    assert.deepEqual(taxiG.pos.toArray(),[-5210,4.18,1200],'exact real taxi arrival on pier');
    const deckWalkers = ()=>taxiAction.diagnostics().people.filter(p=>p.kind==='npc');
    const supported = p=>Math.abs(p.y-4.18)<1e-6 &&
      Math.abs(taxiWorld.surfaceAt(p.x,p.z,p.y)-p.y)<1e-6;
    let deck = deckWalkers();
    assert.ok(deck.length>=35 && deck.length<=42,'35+ genuine deck walkers after taxi');
    assert.ok(deck.every(p=>supported(p) && Math.hypot(p.x-pier.x,p.z-pier.z)<=200),'all nearby walkers on actual pier, not overhead ring or low marina');
    assert.ok(Math.max(...deck.map(p=>p.x))-Math.min(...deck.map(p=>p.x))>=70,'population physically spread along long deck');
    assert.ok(deck.every(p=>Math.hypot(p.x-pier.x,p.z-pier.z)>=24),'boarding landing stays clear');
    assert.ok(deck.every((p,i)=>deck.slice(i+1).every(q=>Math.hypot(p.x-q.x,p.z-q.z)>=3-1e-6)),'three-metre spawn separation, not stacked');
    const deckBefore = new Map(deck.map(p=>[p.id,p]));
    for(let i=0;i<120;i++)taxiAction.update(1/60,1/60);
    deck=deckWalkers();
    assert.ok(deck.every(supported),'walking updates keep deck height');
    assert.ok(deck.filter(p=>Math.hypot(p.x-deckBefore.get(p.id).x,p.z-deckBefore.get(p.id).z)>.1).length>=30,'genuine walking population moves');
    const deckVictim=deck.find(p=>p.x<-5120);
    assert.ok(deckVictim);
    assert.ok(taxiAction.blastAt(new THREE.Vector3(deckVictim.x,deckVictim.y+1,deckVictim.z),.8,45,true)>0,'physical deck impact');
    for(let i=0;i<1140;i++)taxiAction.update(1/60,1/60);
    const deckBody=taxiAction.diagnostics().ragdolls.find(b=>b.id===deckVictim.id);
    assert.ok(deckBody?.sleeping && deckBody.joints.every(p=>p.y>=4.18+.09),'ragdoll joints rest on dry deck, not seafloor');
    const deckCash=taxiAction.diagnostics().cash.find(c=>c.id===deckVictim.id);
    assert.ok(deckCash?.available && Math.abs(deckCash.y-4.78)<.14,'cash follows supported deck body');
    taxiG.pos.set(-6000,atlas.WATER_LEVEL,1200);taxiWorld.ensureAt(-6000,1200);taxiAction.populateAt(-6000,1200);
    assert.equal(taxiAction.populationInfo().near,0,'unsupported open sea never receives walkers');
    console.log('PASS exact real pier taxi: dense supported spread, walking, clear berth, deck ragdoll/cash, no open-sea spawning');
    console.log('PASS optional real atlas density, road-edge people, coast and mountain terrain');
  } else console.log('SKIP optional atlas integration: module not yet available');
} finally {Math.random=originalRandom;}

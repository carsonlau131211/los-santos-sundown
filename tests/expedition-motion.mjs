import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import {makeMotion} from '../src/motion.js';
import {makeVehicle} from '../src/models.js';
import {makeTrafficPhysics} from '../src/traffic-physics.js';
import {makeWorld} from '../src/world.js';
import {ROADS, POIS, groundAt, surfaceAt, isWater, RING_SPEED, HALF_BOUND, SUMMIT_HEIGHT} from '../src/atlas.js';
import {COVE,coveSurfaceAt} from '../src/cove-ramp.js';

function harness(extra={}) {
  const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(64,1,.12,5000);
  let loads=0,queries=0;
  const world={bounds:HALF_BOUND,solids:[],groundAt,surfaceAt,onWater:isWater,
    ensureAt(){loads++;},querySolids(){queries++;return [];},...extra};
  const g={pos:new THREE.Vector3(),hero:0,hp:87,skill:4,money:1943,ammo:[3,4,5],vehicle:null,damage(){},notify(){},sfx(){}};
  const motion=makeMotion(scene,camera,world,g);
  const physics=makeTrafficPhysics(scene,world,g,motion,{collisionCars:()=>[],vehicleSweep(){}});
  function ticks(n,input={},collisions=false) { for(let i=0;i<n;i++) { if(collisions)physics.before(); motion.update(.05,.05,i*.05,input); if(collisions)physics.step(.05,.05); } }
  function board(type,position) {
    const state=motion.state(),v=state.vehicles.find(v=>v.type===type);
    assert.ok(v,`fleet contains ${type}`);
    if(position)v.pos=position;
    v.ai=false;v.vel=[0,0,0];v.speed=0;state.heroes[0].vehicle=v.id;state.heroes[0].pos=v.pos.slice();
    motion.restore(JSON.parse(JSON.stringify(state)));return g.vehicle;
  }
  return {scene,camera,world,g,motion,physics,ticks,board,get loads(){return loads;},get queries(){return queries;}};
}

test('Legacy mocks retain original IDs, three heroes and v1 defaults without the expedition fleet',()=>{
  const h=harness({bounds:360,groundAt:undefined,surfaceAt:undefined,onWater:()=>false});
  const state=h.motion.state();assert.equal(state.vehicles.length,17);
  assert.deepEqual(state.vehicles.slice(0,5).map(v=>v.id),['v0','v1','v2','v3','v4']);
  assert.equal(state.heroes.length,3);assert.equal(h.motion.transitInfo().expedition,false);
  const old={pos:[12,.18,24],yaw:.3,vehicle:0,radio:2,vehicles:[{id:'v0',type:'sport',pos:[3,.18,24],paint:'#117799',nitro:true}]};
  assert.ok(h.motion.restore(old));assert.equal(h.g.vehicle.id,'v0');assert.equal(h.g.vehicle.hull,100);assert.equal(h.g.vehicle.burn,0);
  assert.equal(h.motion.radio,2);assert.equal(h.g.vehicle.nitro,true);
});

test('Distinct fictional jet, prop and tank use automotive PBR and full-size collision metadata',()=>{
  const models=['airliner','stunt','tank'].map(type=>makeVehicle(type));
  assert.ok(models[0].userData.length>25 && models[0].userData.width>20);
  assert.ok(models[1].userData.width>8 && models[1].userData.length<10);
  assert.ok(models[2].userData.width>3 && models[2].userData.collisionHeight>2);
  for(const model of models) {
    assert.ok(model.children.some(c=>c.material?.isMeshPhysicalMaterial));
    assert.ok(model.children.every(c=>c.geometry?.getAttribute('uv')));
    model.userData.paint('#336688');model.userData.animate(2,40);
  }
  assert.notEqual(models[1].children.at(-1).rotation.z,0,'working prop animation');
});

test('Far JSON saves retain every vehicle, ownership, paint, velocity and burning state',()=>{
  const h=harness(),state=h.motion.state();
  const heli=state.vehicles.find(v=>v.type==='heli');
  Object.assign(heli,{pos:[6900,1450,6700],vel:[-50,7,22],speed:55,paint:'#7755bb',nitro:true,hull:35,burn:3.5,burnBlame:true});
  state.heroes[0].vehicle=heli.id;state.heroes[0].pos=heli.pos.slice();
  state.heroes[1].pos=[6200,81,6100];state.heroes[2].pos=[-5210,4.18,1200];
  const loads=h.loads;assert.ok(h.motion.restore(JSON.parse(JSON.stringify(state))));assert.ok(h.loads-loads<=2,'restore loads only active focus, not background fleet');
  assert.deepEqual(h.g.pos.toArray(),heli.pos);assert.equal(h.g.vehicle.burn,3.5);assert.equal(h.g.vehicle.hull,35);
  assert.deepEqual(h.g.vehicle.vel.toArray(),heli.vel);assert.equal(h.g.vehicle.paint,'#7755bb');
  assert.equal(h.motion.state().vehicles.length,state.vehicles.length);
  assert.equal(h.motion.state().heroes[1].pos[0],6200);assert.ok(h.motion.state().heroes[2].pos[0]<-5000);
  const roundtrip=JSON.parse(JSON.stringify(h.motion.state()));
  h.motion.restore(roundtrip);assert.deepEqual(h.g.pos.toArray(),heli.pos);
  assert.equal(h.motion.taxiTo({x:3650,z:-1800}),false,'cannot evade airborne burning vehicle');
});

test('Taxi safely reaches loaded terrain and over-water piers without touching hero stats or burning cars',()=>{
  const blocked={x:3650,z:-1800,w:6,d:6,y:48.18,h:8};
  const h=harness({querySolids(x,z,r){return Math.hypot(x-blocked.x,z-blocked.z)<r+8?[blocked]:[];},
    street:{blocksPoint(x,y,z){return Math.abs(x-3656)<.8 && Math.abs(z+1800)<.8;}}});
  const original=JSON.stringify({hp:h.g.hp,skill:h.g.skill,money:h.g.money,ammo:h.g.ammo});
  const car=h.motion.collisionCars()[0];car.burn=4;car.hull=43;car.protected=true;
  const carPos=car.pos.toArray();
  assert.ok(h.motion.taxiTo({x:3650,z:-1800}));
  assert.ok(Math.hypot(h.g.pos.x-3650,h.g.pos.z+1800)>3);
  assert.ok(Math.abs(h.g.pos.y-surfaceAt(h.g.pos.x,h.g.pos.z,h.g.pos.y))<.1);
  assert.equal(car.burn,4);assert.equal(car.hull,43);assert.deepEqual(car.pos.toArray(),carPos);
  assert.equal(JSON.stringify({hp:h.g.hp,skill:h.g.skill,money:h.g.money,ammo:h.g.ammo}),original);
  assert.ok(h.motion.taxiTo({x:-5210,z:1200}));assert.ok(isWater(h.g.pos.x,h.g.pos.z));assert.ok(h.g.pos.y>4);
  h.ticks(20);assert.ok(h.g.pos.y>4,'walking stays on pier rather than swimming');
  const arrived=h.g.pos.clone();assert.equal(h.motion.taxiTo({x:HALF_BOUND+100,z:0}),false);assert.ok(h.g.pos.equals(arrived));
  assert.ok(h.loads>0,'destination scenery is synchronously ensured');
});

test('Marked pier arrival can board a docked boat with F and return to the supported deck',()=>{
  const h=harness();assert.ok(h.motion.taxiTo({x:-5210,z:1200}));
  assert.equal(h.motion.nearVehicle()?.type,'boat');assert.ok(h.motion.interact());
  assert.equal(h.g.vehicle.type,'boat');assert.ok(h.motion.interact());assert.ok(h.g.pos.y>4);
  h.ticks(20);assert.ok(h.g.pos.y>4);
  const boat=h.motion.collisionCars().find(v=>v.station&&v.type==='boat');
  boat.pos.x-=40;assert.equal(h.motion.nearVehicle(),null,'forgiving range is restricted to actual docking area');
});

test('Underpasses and overpasses retain separate elevations through motion plus OBB CCD solver',()=>{
  const h=harness({surfaceAt:(x,z,y)=>coveSurfaceAt(x,z,y,surfaceAt(x,z,y))});
  assert.ok(h.motion.taxiTo({x:0,y:.18,z:202}));h.ticks(30,{},true);assert.ok(Math.abs(h.g.pos.y-.18)<.2);
  const v=h.board('sport',[0,COVE.deckY,202]);h.ticks(30,{},true);assert.ok(Math.abs(v.pos.y-COVE.deckY)<.2);
  h.motion.interact();assert.ok(h.g.pos.y>COVE.deckY-.5);
  const under=h.board('sport',[0,.18,202]);h.ticks(30,{},true);assert.ok(Math.abs(under.pos.y-.18)<.2);
});

test('Summit walking, jumping and automatic parachute use mountain height, not the legacy street floor',()=>{
  const h=harness();assert.ok(h.motion.taxiTo({x:2400,z:-4950}));assert.ok(h.g.pos.y>=SUMMIT_HEIGHT);
  h.ticks(1,{jumpPressed:true});assert.ok(h.g.pos.y>SUMMIT_HEIGHT+.15,'jump starts at true summit');
  h.ticks(35);assert.ok(h.g.pos.y>=SUMMIT_HEIGHT-.1);assert.equal(h.motion.state().heroes[0].parachute,true,'summit launch provides a playable parachute jump');
  const state=h.motion.state();state.heroes[0].pos=[2400,SUMMIT_HEIGHT+50,-4950];state.heroes[0].vehicle=null;state.heroes[0].vel=[0,-10,0];
  h.motion.restore(state);h.ticks(20,{z:1});assert.equal(h.motion.state().heroes[0].parachute,true);
  assert.ok(h.g.pos.y>SUMMIT_HEIGHT);assert.equal(h.motion.taxiTo({x:0,z:24}),false,'cannot transit during parachute flight');
});

test('Passenger jet taxis, takes off only above speed threshold, and supports 1400m+ saved flight',()=>{
  const h=harness(),plane=h.board('airliner');const start=plane.pos.clone();
  h.ticks(10,{up:true},true);assert.ok(plane.pos.y<start.y+1,'space alone is not a vertical teleport');
  h.ticks(65,{z:1,up:true},true);assert.ok(plane.pos.y>start.y+25);assert.ok(plane.speed>70);assert.ok(plane.pos.z<start.z-150);
  const state=h.motion.state(),saved=state.vehicles.find(v=>v.id===plane.id);
  saved.pos=[-2800,1450,-1000];saved.vel=[0,0,-140];saved.speed=140;state.heroes[0].vehicle=plane.id;state.heroes[0].pos=saved.pos.slice();
  h.motion.restore(state);h.ticks(15,{z:1,up:true});assert.ok(h.g.pos.y>1450 && h.g.pos.y<1800);
  assert.ok(h.camera.position.distanceTo(h.g.pos)>25,'camera remains outside long fuselage');
  assert.ok(h.motion.interact());h.ticks(45);assert.equal(h.motion.state().heroes[0].parachute,true);
});

test('Highway has useful ring-lap target, and graph traffic streams densely after regional transitions',()=>{
  const h=harness();
  for(const destination of [{x:3650,z:-1800},{x:-1650,z:-2450},{x:-4750,z:1000},{x:-2450,z:4300}]) {
    assert.ok(h.motion.taxiTo(destination));assert.ok(h.motion.transitInfo().localTraffic>=10);
    const local=h.motion.collisionCars().filter(v=>v.ai&&v.streamed&&Math.hypot(v.pos.x-h.g.pos.x,v.pos.z-h.g.pos.z)<600);
    const before=local.map(v=>v.pos.clone());h.ticks(15);
    assert.ok(local.filter((v,i)=>v.pos.distanceTo(before[i])>1).length>=10,'10+ actually moving road cars');
    for(const v of local)assert.ok(v.roadId && ROADS.some(r=>r.id===v.roadId));
  }
  const r=ROADS.find(r=>r.kind==='highway' && Math.hypot(r.bx-r.ax,r.bz-r.az)>70);
  const dx=r.bx-r.ax,dz=r.bz-r.az,len=Math.hypot(dx,dz),car=h.board('sport',[(r.ax+r.bx)/2-dz/len*3,40,(r.az+r.bz)/2+dx/len*3]);
  car.yaw=Math.atan2(-dx,-dz);car.mesh.rotation.y=car.yaw;
  const state=h.motion.state();state.vehicles.find(v=>v.id===car.id).yaw=car.yaw;h.motion.restore(state);
  h.ticks(50,{z:1});assert.ok(h.motion.speed>50,'expressway accelerates beyond old city cap');
  assert.ok(RING_SPEED>=80 && RING_SPEED<=100);assert.equal(h.motion.transitInfo().bounds,HALF_BOUND);
});

test('Stealing streamed cars never recycles owned or burning state on distant revisits',()=>{
  const h=harness();h.motion.taxiTo({x:3650,z:-1800});
  const v=h.motion.collisionCars().find(v=>v.ai&&v.streamed&&Math.hypot(v.pos.x-3650,v.pos.z+1800)<600);
  const state=h.motion.state();state.heroes[0].pos=v.pos.toArray();state.heroes[0].vehicle=null;h.motion.restore(state);
  assert.ok(h.motion.interact());assert.equal(h.g.vehicle.id,v.id);assert.ok(v.protected);
  assert.ok(h.motion.interact());v.burn=3;v.hull=29;const pos=v.pos.clone();
  assert.ok(h.motion.taxiTo({x:-1650,z:-2450}));assert.ok(h.motion.taxiTo({x:-4750,z:1000}));
  assert.ok(v.pos.equals(pos));assert.equal(v.burn,3);assert.equal(v.hull,29);assert.equal(v.ai,false);
  h.motion.respawn();assert.equal(v.burn,3,'respawn cannot repair a remote owned burning car');
});

test('Exact UI observatory and summit POIs stream safe, unseen, moving and stealable real-world lane traffic',()=>{
  console.log('CHECKPOINT BEFORE real-world scenic integration: browser evidence had observatory=0, summit=0');
  const scene=new THREE.Scene(),world=makeWorld(scene);
  const camera=new THREE.PerspectiveCamera(64,16/9,.24,24000);
  const g={pos:new THREE.Vector3(),hero:0,hp:100,damage(){},notify(){},sfx(){}};
  const motion=makeMotion(scene,camera,world,g);
  const physics=makeTrafficPhysics(scene,world,g,motion,{collisionCars:()=>[],vehicleSweep(){}});
  const ticks=n=>{for(let i=0;i<n;i++){physics.before();motion.update(.05,.05,i*.05,{});physics.step(.05,.05);}};
  const local=()=>motion.collisionCars().filter(v=>v.ai&&v.streamed&&!v.wreck&&Math.hypot(v.pos.x-g.pos.x,v.pos.z-g.pos.z)<600);
  const frustum=()=>new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
  const safe=v=>{
    const r=ROADS.find(r=>r.id===v.roadId);assert.ok(r&&!['platform','runway','rail'].includes(r.kind));
    const dx=r.bx-r.ax,dz=r.bz-r.az,len=Math.hypot(dx,dz);
    const lane=((v.pos.x-r.ax)*-dz+(v.pos.z-r.az)*dx)/len;
    assert.ok(Math.abs(lane)<=r.width/2-1,`${v.id} stays within actual pavement`);
    assert.ok(Math.abs(world.surfaceAt(v.pos.x,v.pos.z,v.pos.y)-v.pos.y)<.2,'supported real road surface');
    assert.ok(!world.querySolids(v.pos.x,v.pos.z,1.3).some(b=>v.pos.y+1.65>(b.y??0)+.025&&v.pos.y<(b.y??0)+b.h-.025&&Math.abs(v.pos.x-b.x)<b.w/2+1.3&&Math.abs(v.pos.z-b.z)<b.d/2+1.3),'outside real buildings/platform colliders');
    if(r.route==='chiliad-ascent')assert.ok(Math.hypot(v.pos.x-2400,v.pos.z+4950)>120,'never drives onto jump platform/stairs');
  };
  try {
    let protectedCar=null,protectedPos=null;
    // Same actual POI sequence as the browser, not generic empty-world mocks.
    for(const destination of [{x:-1650,z:-2450},{x:-5210,z:1200},{x:-2450,z:4300},{x:4300,z:3300},{x:2400,z:-4950}]) {
      const beforeIds=new Set(local().map(v=>v.id));
      assert.ok(motion.taxiTo(destination));
      if(![-1650,2400].includes(destination.x)){ticks(5);continue;}
      const cars=local();assert.ok(cars.length>=4,`4+ actual nearby cars at ${destination.x},${destination.z}`);
      assert.ok(new Set(cars.map(v=>v.roadId)).size>=3,'distributed across real road segments');
      assert.deepEqual([...new Set(cars.map(v=>v.roadDirection))].sort(),[-1,1],'both actual travel lanes represented');
      const arrivalView=frustum();
      for(const v of cars){safe(v);if(!beforeIds.has(v.id))assert.ok(!arrivalView.intersectsSphere(new THREE.Sphere(v.pos.clone().add(new THREE.Vector3(0,1,0)),5)),'new cars spawn outside arrival view');}
      const starts=cars.map(v=>v.pos.clone());ticks(20);
      assert.ok(cars.filter((v,i)=>v.pos.distanceTo(starts[i])>2&&v.vel.length()>1).length>=4,'4+ actual drivable moving NPC cars with real OBB solver');
      for(const v of local())safe(v);
      if(protectedCar){assert.ok(protectedCar.pos.equals(protectedPos));assert.ok(protectedCar.burn>0&&protectedCar.burn<=3,'burning state is not reset');assert.ok(protectedCar.hull<=29,'owned damage is not repaired');}
      const chosen=local().find(v=>v.vel.length()>1),state=motion.state();
      state.heroes[0].pos=chosen.pos.toArray();state.heroes[0].vehicle=null;state.heroes[0].vel=[0,0,0];
      assert.ok(motion.restore(state));assert.equal(motion.nearVehicle()?.id,chosen.id);
      assert.ok(motion.interact(),'F can steal a moving scenic NPC');assert.equal(g.vehicle,chosen);assert.ok(chosen.protected);
      assert.ok(motion.interact(),'F can exit safely on the actual lane');
      if(!protectedCar){protectedCar=chosen;protectedCar.burn=3;protectedCar.hull=29;protectedCar.vel.set(0,0,0);protectedCar.speed=0;protectedPos=chosen.pos.clone();}
      console.log(`CHECKPOINT AFTER real-world ${destination.x===-1650?'observatory':'summit'}: ${cars.length} lane cars, 4+ moving, safe F steal/exit`);
    }
  } finally {world.dispose();}
});

test('Camera clips against live queried landmarks, and CCD query cost is per frame rather than substep',()=>{
  const wall={x:3000,z:-2000+2.5,w:20,d:1,y:0,h:120};let queries=0;
  const h=harness({groundAt:()=>20,surfaceAt:()=>20,onWater:()=>false,querySolids(x,z,r){queries++;return Math.hypot(x-wall.x,z-wall.z)<r+12?[wall]:[];}});
  const state=h.motion.state();state.heroes[0].pos=[3000,20,-2000];state.heroes[0].vehicle=null;h.motion.restore(state);h.ticks(2);
  assert.ok(h.camera.position.z<wall.z-.5,'third person camera stays on player side of wall');
  const list=h.motion.collisionCars();for(const v of list){v.ai=false;v.vel.set(0,0,0);}
  const fast=list[0];fast.pos.set(3100,20,-2000);fast.vel.set(0,0,120);
  queries=0;h.physics.before();fast.pos.addScaledVector(fast.vel,.1);h.physics.step(.1,.1);
  assert.ok(h.physics.diagnostics().samples>10);
  assert.ok(queries<list.length*5+20,`dynamic solid lookup is bounded (${queries} queries, ${list.length} vehicles)`);
});

// These are exact v1.3 atlas endpoints, not scaled legacy district stand-ins.
const outerIds=['island-lighthouse','island-north','island-south','north-vista','redwood-overlook','desert-canyon','eastern-ridge','eastern-city','south-airfield','southern-harbor','sea-bridge-west','sea-bridge-east'];

test('All three heroes and full vehicle XYZ/home/flight states round-trip beyond the obsolete 20km vector limit',()=>{
  const h=harness(),saved=h.motion.state();
  const plane=saved.vehicles.find(v=>v.type==='airliner'),heli=saved.vehicles.find(v=>v.type==='heli'),car=saved.vehicles.find(v=>v.type==='sport');
  const carY=surfaceAt(23000,-1800,Infinity);
  for(const [v,pos,vel] of [[plane,[-24000,1450,22000],[15,4,-120]],[heli,[24000,1500,-24000],[-20,0,35]],[car,[23000,carY,-1800],[0,0,0]]]) {
    Object.assign(v,{pos,home:pos.slice(),vel,ai:false,protected:true,paint:'#3478ab',hull:63,nitro:true});
  }
  for(const [i,v] of [plane,heli,car].entries()) Object.assign(saved.heroes[i],{vehicle:v.id,pos:v.pos.slice()});
  assert.ok(h.motion.restore(JSON.parse(JSON.stringify(saved)),'1.3.0'));
  const round=h.motion.state();
  for(const v of [plane,heli,car]) {
    const live=round.vehicles.find(o=>o.id===v.id);
    assert.deepEqual(live.pos,v.pos);assert.deepEqual(live.home,v.home);assert.deepEqual(live.vel,v.vel);
    assert.equal(live.paint,v.paint);assert.equal(live.hull,63);assert.equal(live.nitro,true);
  }
  assert.deepEqual(round.heroes.map(v=>v.vehicle),[plane.id,heli.id,car.id]);
  assert.deepEqual(round.heroes.map(v=>v.pos),[plane.pos,heli.pos,car.pos]);
  h.motion.switchTo(1);assert.equal(h.g.vehicle.id,heli.id);assert.deepEqual(h.g.pos.toArray(),heli.pos);
  h.motion.switchTo(2);assert.equal(h.g.vehicle.id,car.id);assert.deepEqual(h.g.pos.toArray(),car.pos);
  assert.equal(h.motion.transitInfo().bounds,25000);
});

test('Actual 1.2 ground summit saves migrate, but airborne, boat, road and tunnel XYZ remain untouched',()=>{
  const h=harness(),saved=h.motion.state();delete saved.terrainVersion;
  Object.assign(saved.heroes[0],{pos:[2400,800,-4950],vehicle:null,vel:[0,0,0],falling:0,parachute:false});
  Object.assign(saved.heroes[1],{pos:[0,.18,202],vehicle:null,vel:[0,0,0],falling:0,parachute:false});
  Object.assign(saved.heroes[2],{pos:[2400,850,-4950],vehicle:null,vel:[0,-10,4],falling:1,parachute:true});
  const car=saved.vehicles.find(v=>v.type==='sport'),plane=saved.vehicles.find(v=>v.type==='airliner'),boat=saved.vehicles.find(v=>v.type==='boat');
  Object.assign(car,{pos:[2400,800,-4950],vel:[0,0,0],ai:false});
  Object.assign(plane,{pos:[2400,900,-4950],vel:[0,-4,-100],speed:100,ai:false});
  Object.assign(boat,{pos:[-21000,-.18,16000],vel:[0,0,0],ai:false});
  const overpass=saved.vehicles.find(v=>v.type==='taxi');Object.assign(overpass,{pos:[0,COVE.deckY,202],vel:[0,0,0],ai:false});
  assert.ok(h.motion.restore(JSON.parse(JSON.stringify(saved)),'1.2.0'));
  const restored=h.motion.state();
  assert.equal(restored.heroes[0].pos[1],1200);
  assert.deepEqual(restored.heroes[1].pos,[0,.18,202]);
  assert.deepEqual(restored.heroes[2].pos,[2400,850,-4950]);
  assert.equal(restored.heroes[2].parachute,true);assert.deepEqual(restored.heroes[2].vel,[0,-10,4]);
  assert.equal(restored.vehicles.find(v=>v.id===car.id).pos[1],1200);
  for(const v of [plane,boat,overpass])assert.deepEqual(restored.vehicles.find(o=>o.id===v.id).pos,v.pos);
  // A new-release save never guesses that an intentionally low airborne XYZ is old ground.
  Object.assign(saved.heroes[0],{pos:[2400,800,-4950],vehicle:null,vel:[0,0,0],falling:0});
  h.motion.restore(saved,'1.3.0');assert.deepEqual(h.g.pos.toArray(),[2400,800,-4950]);
  // v1 had only a top-level hero and an integer vehicle reference.
  h.motion.restore({pos:[2400,800,-4950],vehicle:null,vehicles:[]},'1.2.0');assert.equal(h.g.pos.y,1200);
});

test('Every exact outer land/bridge window loads moving stealable lane traffic and supports F at >20km',()=>{
  const scene=new THREE.Scene(),world=makeWorld(scene),camera=new THREE.PerspectiveCamera(64,16/9,.24,55000);
  const g={pos:new THREE.Vector3(),hero:0,hp:100,notify(){},sfx(){},damage(){}};
  const motion=makeMotion(scene,camera,world,g),physics=makeTrafficPhysics(scene,world,g,motion,{collisionCars:()=>[],vehicleSweep(){}});
  const local=()=>motion.collisionCars().filter(v=>v.streamed&&v.ai&&!v.wreck&&Math.hypot(v.pos.x-g.pos.x,v.pos.z-g.pos.z)<600);
  try {
    for(const id of outerIds) {
      const poi=POIS.find(p=>p.id===id);assert.ok(poi,`atlas exact endpoint ${id}`);
      assert.ok(motion.taxiTo(poi),`taxi reaches ${id}`);
      assert.ok(Math.hypot(g.pos.x-poi.x,g.pos.z-poi.z)<49);
      const cars=local();assert.ok(cars.length>=4,`4+ physical NPC lane cars at ${id}: ${cars.length}`);
      const starts=cars.map(v=>v.pos.clone());
      for(let i=0;i<12;i++){physics.before();motion.update(.05,.05,i*.05,{});physics.step(.05,.05);}
      assert.ok(cars.filter((v,i)=>v.pos.distanceTo(starts[i])>1&&v.vel.length()>1).length>=4,`4+ truly moving cars at ${id}`);
      const target=local().find(v=>v.vel.length()>1),save=motion.state();
      Object.assign(save.heroes[0],{pos:target.pos.toArray(),vehicle:null,vel:[0,0,0],falling:0,parachute:false});
      motion.restore(save,'1.3.0');assert.equal(motion.nearVehicle()?.id,target.id);
      assert.ok(motion.interact(),`F steals outer traffic at ${id}`);assert.equal(g.vehicle,target);
      assert.ok(motion.interact(),`F safely exits at ${id}`);
      assert.ok(motion.transitInfo().streamedTraffic<=64,'bounded reusable traffic pool');
    }
    const save=motion.state(),car=save.vehicles.find(v=>v.type==='sport');
    Object.assign(car,{pos:[-10800,65,10500],vel:[0,0,0],yaw:-Math.PI/2,ai:false,speed:0});
    Object.assign(save.heroes[0],{pos:car.pos.slice(),vehicle:car.id,vel:[0,0,0],falling:0,parachute:false});
    motion.restore(save,'1.3.0');const before=g.pos.x;
    assert.equal(world.onWater(g.pos.x,g.pos.z),true,'midpoint is genuine open water below a bridge');
    for(let i=0;i<100;i++){physics.before();motion.update(.05,.05,i*.05,{z:1});physics.step(.05,.05);}
    assert.ok(g.pos.x>before+100,'drives east over the true water span');
    assert.ok(Math.abs(g.pos.y-65)<.2,'CCD keeps car on 65m bridge rather than seafloor');
  } finally {world.dispose();}
});

test('Active far 1km chunk details provide genuinely destructible physical fixtures, not visual props',()=>{
  const scene=new THREE.Scene(),world=makeWorld(scene),camera=new THREE.PerspectiveCamera();
  try {
    world.ensureAt(-20500,10500);camera.position.set(-20500,150,10500);
    // ensureAt guarantees terrain first; bounded normal frame jobs add detail.
    for(let i=0;i<240;i++)world.update(i/60,-20500,10500,camera,'high');
    const before=world.street.diagnostics();assert.ok(before.streamed.total>0,'far active detail chunks own real fixtures');
    const fixture=before.fixtures.find(f=>Math.hypot(f.x+20500,f.z-10500)<1000&&!f.detached);
    assert.ok(fixture,'physical fixture in active 1km island window');
    const p=new THREE.Vector3(fixture.position.x+.3,fixture.position.y+1,fixture.position.z+.3);
    assert.ok(world.street.blast(p,4,130,{})>0,'stream-owner blast detaches compound fixture');
    const detached=world.street.diagnostics().fixtures.find(f=>f.id===fixture.id);
    assert.equal(detached.detached,true);assert.equal(detached.breakCount,1);
    assert.ok(Math.hypot(detached.velocity.x,detached.velocity.y,detached.velocity.z)>1,'detached object has genuine physical velocity');
  } finally {world.dispose();}
});

test('saved traffic ID with different autogenerated body restores the correct model, paint and hull',()=>{
  const {motion}=harness(); const data=motion.state(), original=data.vehicles.find(v=>v.streamed); assert.ok(original);
  original.type=original.type==='taxi'?'sport':'taxi';original.paint='#345678';original.hull=76;
  assert.equal(motion.restore(data,'1.2.0'),true);const matches=motion.state().vehicles.filter(v=>v.id===original.id);
  assert.equal(matches.length,1);assert.equal(matches[0].type,original.type);assert.equal(matches[0].paint,'#345678');assert.equal(matches[0].hull,76);
});

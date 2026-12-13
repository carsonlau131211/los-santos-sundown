import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import * as A from '../src/atlas.js';
import {makeMotion} from '../src/motion.js';
import {makeWorld} from '../src/world.js';
import {COVE,coveSurfaceAt} from '../src/cove-ramp.js';

const removed=['desert-arterial','east-local','east-flyover','east-interchange'];
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-6,`${a} != ${b}`);
const length=p=>p.slice(1).reduce((n,b,i)=>n+Math.hypot(b.x-p[i].x,b.z-p[i].z,b.y-p[i].y),0);
function harness(){
  const g={pos:new THREE.Vector3(0,.18,24),hero:0,hp:100,vehicle:null,notify(){},sfx(){}};
  const world={bounds:25000,solids:[],groundAt:A.groundAt,surfaceAt:A.surfaceAt,onWater:A.isWater,querySolids:()=>[],ensureAt(){}};
  return {g,m:makeMotion(new THREE.Scene(),new THREE.PerspectiveCamera(),world,g)};
}

test('Circled northeast spur and attached demo roads are absent from every live road query',()=>{
  assert.equal(A.ROADS.length,4282);
  assert.ok(A.ROADS.every(r=>!removed.includes(r.route)));
  assert.ok(A.roadsIn(-100,-2000,3700,100).every(r=>!removed.includes(r.route)));
  for(const [x,z,old] of [[27,-21.6,.66114],[500,-400,9.09],[1500,-800,18],[1500,-800,38],[2000,-300,38]]){
    near(A.surfaceAt(x,z,old),A.groundAt(x,z));
    assert.notEqual(A.retiredRoadHeightAt(x,z,old),null);
  }
  near(A.groundAt(27,-21.6),.18);
  const north=A.nearestRoad(500,-400);assert.equal(north.segment.route,'urban-downtown-north-boulevard');
  near(A.groundAt(500,-400),north.y);
  near(A.groundAt(1500,-800),35.60916598173159);
  near(A.legacyGroundAt(500,-400),9.09);
  near(A.legacyGroundAt(1500,-800),18);
});

test('Desert stays connected via the existing belt without the retired diagonal; city bridge remains',()=>{
  const p=A.routeBetween({x:0,y:.18,z:24},A.ZONES.find(z=>z.id==='desert'));
  assert.ok(p.length>20);assert.ok(length(p)>6000&&length(p)<15000,'new connected streets shorten the old 15–20km detour');
  near(p.at(-1).x,3650);near(p.at(-1).z,-1800);
  assert.ok(A.ROADS.some(r=>r.route==='desert-belt-ramp'));
  assert.ok(A.ROADS.some(r=>r.route==='base-arterial'));
  assert.ok(A.ROADS.some(r=>r.route==='pacific-sea-bridge'));
  near(coveSurfaceAt(0,202,COVE.deckY,.18),COVE.deckY);
  near(coveSurfaceAt(0,202,.18,.18),.18);
});

test('Old grounded actors on removed decks settle at same XZ; ownership and modified car state survive',()=>{
  const {g,m}=harness(),s=m.state();delete s.roadRevision;
  s.heroes[0]={...s.heroes[0],pos:[1500,18,-800],vehicle:null,vel:[0,0,0],falling:0,parachute:false};
  const car=s.vehicles.find(v=>v.id==='v0');
  Object.assign(car,{pos:[1500,38,-800],vel:[0,0,0],speed:0,ai:false,roadId:'east-flyover:1518.1',paint:'#4972a6',hull:87,nitro:true,protected:true});
  s.heroes[1]={...s.heroes[1],pos:car.pos.slice(),vehicle:car.id};
  s.heroes[2]={...s.heroes[2],pos:[1500,38,-800],vehicle:null,vel:[0,-4,1],falling:1,parachute:true};
  assert.ok(m.restore(s,'1.3.5'));const out=m.state(),floor=A.groundAt(1500,-800);
  assert.deepEqual(g.pos.toArray(),[1500,floor,-800]);
  assert.deepEqual(out.heroes[1].pos,[1500,floor,-800]);assert.equal(out.heroes[1].vehicle,car.id);
  const restored=out.vehicles.find(v=>v.id===car.id);
  for(const field of ['paint','hull','nitro','protected'])assert.equal(restored[field],car[field]);
  assert.equal(restored.roadId,null);
  assert.deepEqual(out.heroes[2].pos,[1500,38,-800]);assert.deepEqual(out.heroes[2].vel,[0,-4,1]);assert.equal(out.heroes[2].parachute,true);
  assert.equal(out.roadRevision,1);
});

test('New XYZ saves and old airborne aircraft are not guessed to be removed pavement',()=>{
  const {g,m}=harness(),s=m.state();
  s.heroes[0]={...s.heroes[0],pos:[1500,38,-800],vehicle:null,vel:[0,0,0],falling:0,parachute:false};
  assert.ok(m.restore(s,'1.3.6'));assert.deepEqual(g.pos.toArray(),[1500,38,-800]);
  delete s.roadRevision;const plane=s.vehicles.find(v=>v.type==='heli');
  Object.assign(plane,{pos:[1500,38,-800],vel:[0,0,0],ai:false,paint:'#123456',hull:91});
  s.heroes[0].vehicle=plane.id;
  assert.ok(m.restore(s,'1.3.5'));assert.deepEqual(g.pos.toArray(),[1500,38,-800]);assert.equal(g.vehicle.hull,91);
});

test('Real scene no longer generates the diagonal asphalt; original bank, shops, fixtures and COVE survive',()=>{
  const scene=new THREE.Scene(),w=makeWorld(scene);
  try{
    const ray=new THREE.Raycaster(new THREE.Vector3(27,3,-21.6),new THREE.Vector3(0,-1,0),0,3);
    const roads=[];scene.traverse(o=>{if(o.isMesh&&o.userData.roadSurface)roads.push(o);});
    assert.equal(ray.intersectObjects(roads,false).length,0);
    near(w.surfaceAt(27,-21.6,.18),.18);
    near(w.surfaceAt(0,202,COVE.deckY),COVE.deckY);
    near(w.surfaceAt(0,202,.18),.18);
    assert.equal(w.solids.length,104);
    assert.deepEqual(w.markers.bank,{x:9,z:-22});assert.deepEqual(w.markers.store,{x:-57,z:28});
    w.ensureAt(1500,-800);near(w.surfaceAt(1500,-800,38),w.groundAt(1500,-800));
    assert.ok(w.querySolids(1500,-800,15).every(s=>!removed.includes(s.route)));
  }finally{w.dispose();}
});

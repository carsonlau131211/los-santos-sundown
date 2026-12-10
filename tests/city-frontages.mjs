import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import * as T from 'three';
import {makeWorld} from '../src/world.js';
import {CITY_LOTS} from '../src/city-frontages.js';
import {roadsIn} from '../src/atlas.js';
import {makeMotion} from '../src/motion.js';
import {makeTrafficPhysics} from '../src/traffic-physics.js';

const scene=new T.Scene(),world=makeWorld(scene),core=scene.getObjectByName('PALM COAST / procedural world');
scene.updateMatrixWorld(true);
const d=world.cityFrontageDiagnostics(),ray=new T.Raycaster(),meshes=core.children.filter(o=>o.isMesh);
after(()=>world.dispose());
const near=(a,b,e=.002)=>assert.ok(Math.abs(a-b)<=e,`${a} != ${b}`);

// Exact segment-to-rectangle distance, not an AABB-only atlas-road guess.
function segmentRectGap(s,e) {
  let lo=0,hi=1;
  for(const [a,v,min,max] of [[s.ax,s.dx,e.minX,e.maxX],[s.az,s.dz,e.minZ,e.maxZ]]) {
    if(Math.abs(v)<1e-8){if(a<min||a>max){hi=-1;break;}}
    else {let p=(min-a)/v,q=(max-a)/v;if(p>q)[p,q]=[q,p];lo=Math.max(lo,p);hi=Math.min(hi,q);}
  }
  if(lo<=hi&&hi>=0&&lo<=1)return -s.width/2;
  const pointRect=(x,z)=>Math.hypot(Math.max(e.minX-x,0,x-e.maxX),Math.max(e.minZ-z,0,z-e.maxZ));
  let dist=Math.min(pointRect(s.ax,s.az),pointRect(s.bx,s.bz));
  for(const x of [e.minX,e.maxX])for(const z of [e.minZ,e.maxZ]) {
    const t=Math.max(0,Math.min(1,((x-s.ax)*s.dx+(z-s.az)*s.dz)*s.invLen2));
    dist=Math.min(dist,Math.hypot(x-s.ax-t*s.dx,z-s.az-t*s.dz));
  }
  return dist-s.width/2;
}

test('City additions preserve all 104 original solids byte-for-byte and 337 breakable fixtures',()=>{
  assert.equal(world.solids.length,104);
  assert.equal(createHash('sha256').update(JSON.stringify(world.solids)).digest('hex'),'26dd1e4d4a69dd4e687897fe1a1e05b467499af15eac4022a3bcc67b248ebd23');
  assert.equal(world.street.diagnostics().fixtures.length,337);
  assert.deepEqual(world.markers,{bank:{x:9,z:-22},store:{x:-57,z:28},garage:{x:57,z:71},vault:{x:23,z:-26},bag:{x:29,z:-26}});
});

test('Four real new volumes plus four differentiated original frontages have stable IDs and original readable signs',()=>{
  assert.equal(d.newBuildings,4);assert.equal(d.refronts,4);
  assert.equal(d.solids.length,44);assert.ok(d.partCount>3100&&d.partCount<3500);
  assert.equal(new Set(d.properties.map(p=>p.id)).size,8);
  assert.equal(new Set(d.solids.map(s=>s.id)).size,d.solids.length);
  for(const s of d.solids)assert.equal(s.roadsideBuilding,true);
  for(const label of ['SUNUP DINER','PAPER MOON','LARK','BAKERY','CORAL COURT','SIDE B','RECORDS','JUNIPER','TIDE TAILOR'])assert.ok(d.signs.some(s=>s.label===label),label);
  for(const p of d.properties)assert.ok(d.entrances.some(e=>e.property===p.id),p.id);
  assert.ok(d.solids.some(s=>s.type==='city-balcony'&&s.y>5));
});

test('Every sign uses the street viewer right-vector, never mirrored east/west text',()=>{
  for(const sign of d.signs) {
    const expected=sign.face==='east'?{x:0,z:-1}:sign.face==='west'?{x:0,z:1}:sign.face==='north'?{x:-1,z:0}:{x:1,z:0};
    assert.deepEqual(sign.right,expected,`${sign.property}/${sign.label}`);
  }
});

test('Every new visual envelope clears atlas pavement, including diagonal airport/hills approaches and all projections',()=>{
  for(const p of d.properties) {
    const e=p.envelope;
    for(const r of roadsIn(e.minX-30,e.minZ-30,e.maxX+30,e.maxZ+30)) {
      assert.ok(segmentRectGap(r,e)>=1-.001,`${p.id} projects onto ${r.route}: ${segmentRectGap(r,e)}`);
    }
    assert.ok(e.maxZ<194||e.minZ>210,'latest COVE deck and underpass remain clear');
  }
});

test('New lots are empty in the actual legacy inventory, grounded, and match rendered body footprints',()=>{
  for(const lot of CITY_LOTS) {
    const body=d.solids.find(s=>s.property===lot.id&&s.type==='city-building');
    assert.ok(body);near(body.y,world.groundAt(lot.x,lot.z));
    for(const old of world.solids)assert.ok(Math.abs(old.x-lot.x)>=(old.w+lot.w)/2||Math.abs(old.z-lot.z)>=(old.d+lot.d)/2,`${lot.id} overlaps legacy solid`);
    // Cast across the mid-body at the rear (no facade in the ray).
    ray.set(new T.Vector3(lot.x-lot.w/2-2,1,lot.z),new T.Vector3(1,0,0));
    const h=ray.intersectObjects(meshes,false)[0];assert.ok(h,lot.id);near(h.point.x,lot.x-lot.w/2);
    const found=world.querySolids(lot.x,lot.z).filter(s=>s.property===lot.id&&s.type==='city-building');
    assert.deepEqual(found,[body]);
  }
});

test('Queries deliver all local city colliders without duplication and do not leak them into distant regions',()=>{
  for(const s of d.solids) {
    const q=world.querySolids(s.x,s.z,.2).filter(v=>v.id===s.id);
    assert.equal(q.length,1,s.id);assert.equal(q[0],s);
  }
  for(const [x,z] of [[0,24],[3,24],[54,70],[197,-150],[9,-22],[-57,28],[57,71],[23,-26],[29,-26],[54,108],[54,162],[54,202],[1000,1000]]) {
    assert.ok(!world.querySolids(x,z,.6).some(s=>s.roadsideBuilding),`reserved point ${x},${z}`);
  }
});

test('Actual default Michael sightline sees complete SUNUP and DINER corner lettering in the first block',()=>{
  const camera=new T.PerspectiveCamera(64,16/9,.24,35000);
  camera.position.set(.55,1.9,28.3);
  camera.lookAt(camera.position.clone().add(new T.Vector3(0,-Math.sin(.035),-Math.cos(.035))));
  camera.updateMatrixWorld(true);
  for(const label of ['SUNUP','DINER']) {
    const sign=d.signs.find(s=>s.property==='sunup-diner'&&s.label===label);
    assert.ok(sign);assert.ok(Math.hypot(sign.x,sign.z-24)<54);
    // Whole word, not just its property centre, must be inside the horizontal FOV.
    for(const x of [sign.x-sign.width/2,sign.x+sign.width/2]) {
      const ndc=new T.Vector3(x,sign.y,sign.z).project(camera);
      assert.ok(Math.abs(ndc.x)<1&&Math.abs(ndc.y)<1&&ndc.z<1,`${label} outside spawn view`);
    }
    const target=new T.Vector3(sign.x,sign.y,sign.z),distance=target.distanceTo(camera.position);
    ray.set(camera.position,target.clone().sub(camera.position).normalize());
    const first=ray.intersectObjects(meshes,false)[0];assert.ok(first);
    assert.ok(first.distance>=distance-.15,`${label} occluded at ${first.distance}, target ${distance}`);
  }
});

function harness() {
  const camera=new T.PerspectiveCamera(64,1,.12,5000),g={pos:new T.Vector3(),hero:0,hp:100,notify(){},sfx(){},damage(){}};
  const motion=makeMotion(scene,camera,world,g);
  const physics=makeTrafficPhysics(scene,world,g,{collisionCars:()=>g.vehicle?[g.vehicle]:[],reconcile:()=>motion.reconcile()},{collisionCars:()=>[]});
  function tick(input,time){physics.before();motion.update(.025,.025,time,input);physics.step(.025,.025);}
  return {g,motion,physics,tick};
}

test('Live pedestrian motion cannot walk into new LARK BAKERY volume',()=>{
  const h=harness(),state=h.motion.state(),pos=[-5,.18,39];
  Object.assign(state,{pos,yaw:Math.PI/2,hero:0});
  Object.assign(state.heroes[0],{pos:pos.slice(),yaw:Math.PI/2,vehicle:null,vel:[0,0,0]});
  h.motion.restore(state,'1.3.3');
  for(let i=0;i<170;i++)h.tick({z:1,x:0},i*.025);
  assert.ok(h.g.pos.x<-7,'pedestrian reaches building');assert.ok(h.g.pos.x>-9,'street-facing trim blocks walk-through');
  near(h.g.pos.y,.18,.03);
});

test('Live CCD vehicle collision stops a car at the new north-approach record shop',()=>{
  const h=harness(),state=h.motion.state(),saved=state.vehicles.find(v=>v.type==='sport'),pos=[-6,.18,-183];
  Object.assign(saved,{pos,yaw:Math.PI/2,vel:[0,0,0],speed:0,ai:false,protected:true});
  Object.assign(state,{pos:pos.slice(),yaw:Math.PI/2,hero:0});
  Object.assign(state.heroes[0],{pos:pos.slice(),vehicle:saved.id,vel:[0,0,0],falling:0,parachute:false});
  h.motion.restore(state,'1.3.3');
  let minX=h.g.pos.x;
  for(let i=0;i<240;i++){h.tick({z:.7,x:0},i*.025);minX=Math.min(minX,h.g.pos.x);}
  assert.ok(minX<-12,'car reaches record shop');assert.ok(minX>-16.1,`CCD must stop before body, reached ${minX}`);
  near(h.g.pos.y,.18,.04);
});

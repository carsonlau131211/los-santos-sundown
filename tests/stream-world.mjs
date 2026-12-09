import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { makeWorld } from '../src/world.js';
import { groundAt, ROADS, ZONES } from '../src/atlas.js';
import { STREAM_MAX } from '../src/stream-world.js';

const scene=new THREE.Scene(),world=makeWorld(scene);
const hidden={intersectsSphere:()=>false};

test('stream wrapper preserves the exact 1.1 static city and default fixture inventory',()=>{
  world.ensureAt(0,24);
  const d=world.street.diagnostics();
  assert.equal(world.bounds,7500);assert.equal(world.solids.length,104);
  assert.equal(d.legacyCounts.total,337);assert.equal(d.counts.total,337);
  assert.equal(d.counts.drawCalls,49);assert.equal(d.fixtures.length,337);
  assert.equal(world.region(0,24),'PALM COAST');assert.equal(world.groundAt(0,24),.18);
  assert.equal(world.querySolids(0,24,5).length,0);
});

test('no streamed terrain or distant skyline blankets the original asphalt',()=>{
  world.ensureAt(0,24);scene.updateMatrixWorld(true);
  for(const [x,z]of [[0,24],[54,70],[-54,30],[108,-80]]) {
    const ray=new THREE.Raycaster(new THREE.Vector3(x,4,z),new THREE.Vector3(0,-1,0));
    const hits=ray.intersectObjects(scene.children,true);
    assert.ok(hits.some(h=>h.object.material.name==='asphalt'&&h.object.parent.name==='PALM COAST / procedural world'));
    assert.ok(hits.every(h=>!h.object.name.startsWith('Local /')&&!h.object.name.startsWith('Far LOD /')));
  }
});

test('save/taxi ensureAt synchronously populates a collision-backed remote neighborhood',()=>{
  world.ensureAt(-1650,-2450);
  const info=world.streamInfo();assert.ok(info.loaded>=9&&info.loaded<=STREAM_MAX);
  assert.deepEqual(info.center,{x:Math.floor(-1650/256),z:Math.floor(-2450/256)});
  assert.ok(info.localFixtures>0);assert.ok(world.querySolids(-1800,-2300,250).length>0);
  assert.equal(world.region(-1650,-2450),ZONES.find(z=>z.id==='hills').name);
  const f=world.street.diagnostics().fixtures.find(f=>f.id.startsWith('chunk/'));
  assert.ok(f);assert.ok(world.street.blocksPoint(f.x,groundAt(f.x,f.z)+.1,f.z,.3,1.8));
});

test('full render ring is bounded and idle updates allocate no chunks',()=>{
  for(let i=0;i<12;i++)world.update(i,-1650,-2450);
  let info=world.streamInfo();assert.equal(info.loaded,STREAM_MAX);
  const builds=info.builds;
  for(let i=0;i<20;i++)world.update(i,-1650,-2450);
  info=world.streamInfo();assert.equal(info.builds,builds);assert.equal(info.loaded,25);
  assert.ok(info.lod.tiles>0);assert.ok(info.lod.step<=128);assert.ok(info.sharedFixtureGeometries<=4);
});

test('jump disposes old terrain immediately rather than retaining render geometry',()=>{
  let disposed=0;
  scene.traverse(o=>{if(o.isMesh&&o.userData.streamOwnedGeometry)o.geometry.addEventListener('dispose',()=>disposed++);});
  const before=world.streamInfo();world.ensureAt(3650,-1800);const after=world.streamInfo();
  assert.ok(disposed>0);assert.ok(after.evictions>before.evictions);assert.ok(after.loaded<=25);
  assert.ok(after.keys.every(k=>{const[x,z]=k.split(',').map(Number);return Math.abs(x-after.center.x)<=2&&Math.abs(z-after.center.z)<=2;}));
});

test('remote fixtures break and retain their detached physical pose across a short unload',()=>{
  world.ensureAt(-1650,-2450);
  let f=world.street.diagnostics().fixtures.find(f=>f.id.startsWith('chunk/')&&f.kind==='hydrant');assert.ok(f);
  const id=f.id;world.street.blast(new THREE.Vector3(f.x,groundAt(f.x,f.z)+.6,f.z-1),3,35,{});
  f=world.street.diagnostics().fixtures.find(f=>f.id===id);assert.ok(f.detached);
  world.ensureAt(3650,-1800);world.street.step(10,hidden,new THREE.Vector3(3650,48.18,-1800));
  assert.ok(world.streamInfo().cachedChunks>0);
  world.ensureAt(-1650,-2450);f=world.street.diagnostics().fixtures.find(f=>f.id===id);assert.ok(f.detached);assert.ok(f.age>=10);
});

test('unseen unloaded facilities reset after 30 seconds and are attached on re-entry',()=>{
  const f=world.street.diagnostics().fixtures.find(f=>f.id.startsWith('chunk/')&&f.detached);assert.ok(f);
  world.ensureAt(3650,-1800);world.street.step(31,hidden,new THREE.Vector3(3650,48.18,-1800));
  world.ensureAt(-1650,-2450);assert.equal(world.street.diagnostics().fixtures.find(v=>v.id===f.id).detached,false);
});

test('legacy AI contacts do not pull the streaming focus out of a remote district',()=>{
  world.ensureAt(-4750,1000);const before=world.streamInfo();
  const mesh=new THREE.Group();mesh.userData.width=2;mesh.userData.length=4;
  world.street.contact({mesh,pos:new THREE.Vector3(0,.18,25),yaw:0,speed:1,vel:new THREE.Vector3(0,0,1)},new THREE.Vector3(0,.18,24),1,{});
  assert.deepEqual(world.streamInfo().center,before.center);
});

test('landmark platforms participate in both floor lookup and local solids',()=>{
  world.ensureAt(2400,-4950);
  assert.ok(world.groundAt(2400,-4950)>=799);assert.ok(world.surfaceAt(2400,-4950,801)>=800);
  assert.ok(world.querySolids(2400,-4950,60).some(s=>Number.isFinite(s.y)&&s.y>790));
  const elevated=ROADS.find(r=>r.route==='east-flyover');assert.ok(elevated);
  assert.ok(world.surfaceAt(1500,-800,18)<30);assert.ok(world.surfaceAt(1500,-800,40)>=38);
});

test('low quality releases the outer ring and stationary frames build nothing',()=>{
  world.ensureAt(-1650,-2450);for(let i=0;i<12;i++)world.update(i,-1650,-2450);
  assert.equal(world.streamInfo().loaded,25);world.update(20,-1650,-2450,null,'low');
  assert.equal(world.streamInfo().loaded,9);const builds=world.streamInfo().builds;
  for(let i=0;i<20;i++)world.update(i,-1650,-2450,null,'low');assert.equal(world.streamInfo().builds,builds);
  scene.traverse(o=>{if(o.isInstancedMesh&&o.name.startsWith('breakable/atlas/')){assert.equal(o.frustumCulled,true);assert.ok(o.boundingSphere);}});
});

test('active debris remains queryable through the cell-filtered broad phase',()=>{
  world.ensureAt(-1650,-2450);const f=world.street.diagnostics().fixtures.find(f=>f.id.startsWith('chunk/')&&f.kind==='hydrant');
  world.street.blast(new THREE.Vector3(f.x-1,groundAt(f.x,f.z)+.6,f.z),4,35,{});
  for(let i=0;i<45;i++)world.street.step(1/30,{intersectsSphere:()=>true},new THREE.Vector3(-1650,145,-2450));
  const now=world.street.diagnostics().fixtures.find(v=>v.id===f.id);assert.ok(now.detached);assert.ok(world.streamInfo().activeFixtureChunks>0);
  const p=now.centerOfMass;assert.ok(world.street.blocksPoint(p.x,p.y-.3,p.z,.4,.6));
  world.update(23,-1650,-2450,null,'high');
});

test('touring multiple regions never exceeds budgets and query payload stays local',()=>{
  for(const z of ZONES){world.ensureAt(z.x,z.z);for(let i=0;i<10;i++)world.update(i,z.x,z.z);const s=world.streamInfo();assert.ok(s.loaded<=25);assert.ok(s.localFixtures<=25*96);assert.ok(s.keys.length<=25);}
  world.ensureAt(7499,7499);assert.ok(world.streamInfo().loaded<=25);assert.ok(world.querySolids(0,0,1).length<20);
  world.dispose();
});

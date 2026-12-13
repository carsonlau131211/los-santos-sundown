import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { makeWorld } from '../src/world.js';
import { groundAt, surfaceAt, ROADS, SEA_BRIDGE_ROUTE } from '../src/atlas.js';
import { STREAM_MAX, CHUNK_SIZE } from '../src/stream-world.js';

const scene=new THREE.Scene(),world=makeWorld(scene);
const hidden={intersectsSphere:()=>false};
function settle(x,z,quality='high') {
  for(let i=0;i<800;i++) {
    world.update(0,x,z,null,quality);
    const info=world.streamInfo();
    assert.ok(info.loaded<=STREAM_MAX);
    if(!info.pending&&!info.detailPending&&!info.building)return info;
  }
  assert.fail(`Streaming did not settle: ${JSON.stringify(world.streamInfo())}`);
}
function fixture(kind='hydrant') {
  return world.street.diagnostics().fixtures.find(f=>f.id.startsWith('chunk/')&&f.kind===kind);
}

test('real metre coordinates preserve the original city inventory and collision rectangles',()=>{
  assert.equal(world.bounds,25000);assert.equal(world.solids.length,104);
  const d=world.street.diagnostics();assert.equal(d.legacyCounts.total,337);
  assert.equal(d.legacyCounts.drawCalls,49);assert.equal(d.counts.total,337);
  assert.equal(CHUNK_SIZE,1000);assert.equal(world.groundAt(0,24),.18);
  assert.equal(world.region(0,24),'PALM COAST');
  assert.deepEqual(world.streamInfo().center,{x:25,z:25});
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

test('paused 1 → 5 → 1 changes the actual square and disposes the outer ring',()=>{
  let s=settle(0,24);assert.equal(s.loaded,9);assert.equal(s.radius,1);
  world.setLoadRadius(5);s=world.streamInfo();
  assert.equal(s.radius,5);assert.equal(s.target,121);assert.ok(s.pending>0);
  s=settle(0,24);assert.equal(s.loaded,121);assert.equal(s.max,121);
  assert.equal(s.chunkSize,1000);assert.equal(s.maxGrid,49);
  assert.ok(s.detailed<=9);assert.ok(s.localFixtures<=9*96);
  // Loaded counts correspond to real independent terrain-bearing groups.
  const chunks=[];scene.traverse(o=>{if(/^chunk\/\d+,\d+$/.test(o.name)&&o.visible)chunks.push(o);});
  assert.equal(chunks.length,121);
  assert.ok(chunks.every(c=>c.children.some(o=>o.name==='Local / Terrain')));
  assert.ok(s.terrainVertices<150000,'coarse cells must not contain 121 full district scenes');
  let disposed=0;scene.traverse(o=>{if(o.userData.streamOwnedGeometry)o.geometry.addEventListener('dispose',()=>disposed++);});
  const builds=s.builds;world.setLoadRadius(1);s=world.streamInfo();
  assert.equal(s.loaded,9);assert.equal(s.target,9);assert.ok(disposed>0);
  s=settle(0,24);assert.equal(s.builds,builds);
  world.setLoadRadius(0);assert.equal(world.streamInfo().radius,1);
  world.setLoadRadius(99);assert.equal(world.streamInfo().radius,5);
  world.setLoadRadius(1);
});

test('remote arrivals are immediately collision-backed while details load separately',()=>{
  world.ensureAt(-1650,-2450);const s=world.streamInfo();
  assert.deepEqual(s.center,{x:23,z:22});assert.ok(s.loaded>=1&&s.loaded<=9);
  assert.ok(world.querySolids(-1800,-2300,450).length>0);
  settle(-1650,-2450);const f=fixture('streetlight');assert.ok(f);
  assert.ok(world.street.blocksPoint(f.x,surfaceAt(f.x,f.z)+.1,f.z,.3,1.8));
});

test('stationary paused and low quality frames do not override chosen radius or allocate',()=>{
  world.setLoadRadius(5);let s=settle(-1650,-2450,'low');assert.equal(s.loaded,121);
  const builds=s.builds;for(let i=0;i<30;i++)world.update(0,-1650,-2450,null,'low');
  s=world.streamInfo();assert.equal(s.builds,builds);assert.equal(s.radius,5);
  assert.equal(s.urban.signalDrawsPerDetailedChunk,7);
  assert.ok(s.sharedFixtureGeometries<=4+7,'four existing shared fixture batches plus seven signal materials, not per pole');
  scene.traverse(o=>{if(o.isMesh&&o.name.startsWith('chunk/'))assert.equal(o.frustumCulled,true);});
  world.setLoadRadius(1);
});

test('unloading preserves detached fixture pose and removes phantom attached collisions',()=>{
  settle(-1650,-2450);let f=fixture();assert.ok(f);const id=f.id;
  world.street.blast(new THREE.Vector3(f.x,groundAt(f.x,f.z)+.6,f.z-1),3,35,{});
  f=world.street.diagnostics().fixtures.find(v=>v.id===id);assert.ok(f.detached);
  world.ensureAt(23000,-19000);
  assert.equal(world.street.blocksPoint(f.x,groundAt(f.x,f.z)+.1,f.z,.3,1.8),false);
  world.street.step(10,hidden,new THREE.Vector3(23000,20,-19000));
  assert.ok(world.streamInfo().cachedChunks>0);
  world.ensureAt(-1650,-2450);settle(-1650,-2450);
  f=world.street.diagnostics().fixtures.find(v=>v.id===id);assert.ok(f.detached);assert.ok(f.age>=10);
  world.ensureAt(23000,-19000);world.street.step(31,hidden,new THREE.Vector3(23000,20,-19000));
  world.ensureAt(-1650,-2450);settle(-1650,-2450);
  assert.equal(world.street.diagnostics().fixtures.find(v=>v.id===id).detached,false);
});

test('legacy debris and building collisions persist independently of streaming focus',()=>{
  const legacy=world.street.diagnostics().fixtures.find(f=>!f.id.startsWith('chunk/')&&f.kind==='hydrant');assert.ok(legacy);
  world.street.blast(new THREE.Vector3(legacy.x,.7,legacy.z-1),3,35,{});
  const id=legacy.id,before=world.street.diagnostics().fixtures.find(f=>f.id===id);assert.ok(before.detached);
  const inventory=world.solids.map(s=>({...s}));world.ensureAt(-24999,24999);
  assert.deepEqual(world.solids,inventory);
  const after=world.street.diagnostics().fixtures.find(f=>f.id===id);assert.equal(after.detached,true);
  assert.deepEqual(after.position,before.position);
  const focus=world.streamInfo().center,mesh=new THREE.Group();mesh.userData.width=2;mesh.userData.length=4;
  world.street.contact({mesh,pos:new THREE.Vector3(0,.18,25),yaw:0,speed:1,vel:new THREE.Vector3(0,0,1)},new THREE.Vector3(0,.18,24),1,{});
  assert.deepEqual(world.streamInfo().center,focus);
});

test('far jumps clamp each grid axis, remove stale jobs and respect corner economic counts',()=>{
  world.setLoadRadius(5);world.update(0,-1650,-2450);
  world.ensureAt(25000,25000);let s=settle(25000,25000);
  assert.deepEqual(s.center,{x:49,z:49});assert.equal(s.loaded,36);assert.equal(s.target,36);
  assert.ok(s.keys.every(k=>{const[x,z]=k.split(',').map(Number);return x>=44&&x<=49&&z>=44&&z<=49;}));
  world.setLoadRadius(1);s=settle(25000,25000);assert.equal(s.loaded,4);
  world.ensureAt(-99999,-99999);s=settle(-99999,-99999);assert.deepEqual(s.center,{x:0,z:0});assert.equal(s.loaded,4);
  assert.deepEqual(s.bounds,{minX:-25000,maxX:25000,minZ:-25000,maxZ:25000});
});

test('driving across exact 1km seams keeps road surface and collision cells ready',()=>{
  world.setLoadRadius(1);
  const road=ROADS.find(r=>r.route==='beach-bay-bridge');assert.ok(road);
  for(const x of [-999.5,-1000,-1000.5,-1999.5,-2000,-2000.5]) {
    world.ensureAt(x,1000);const s=world.streamInfo();
    assert.deepEqual(s.center,{x:Math.floor((x+25000)/1000),z:26});
    assert.ok(s.keys.includes(`${s.center.x},${s.center.z}`));
    assert.equal(world.surfaceAt(x,1000,24),24);
    assert.ok(world.querySolids(x,1000,8).every(v=>Math.abs(v.x-x)<=v.w/2+8&&Math.abs(v.z-1000)<=v.d/2+8));
  }
  assert.equal(world.surfaceAt(1500,-800,38),world.groundAt(1500,-800));
});

test('summit platforms still contribute actual supported surfaces and solids',()=>{
  world.ensureAt(2400,-4950);settle(2400,-4950);
  assert.ok(world.groundAt(2400,-4950)>=1199);
  assert.ok(world.surfaceAt(2400,-4950,1201)>=1200);
  assert.ok(world.querySolids(2400,-4950,60).some(s=>s.y>1190));
});

test('12km bridge is visible outside loaded cells and has genuine deck and support collisions',()=>{
  world.ensureAt(23000,-19000);world.update(0,23000,-19000,new THREE.PerspectiveCamera());
  const bridge=scene.getObjectByName('Pacific / 12km suspension sea bridge');assert.ok(bridge);
  assert.equal(bridge.children.length,12);assert.equal(bridge.visible,true);
  assert.equal(world.streamInfo().bridge.route,SEA_BRIDGE_ROUTE);
  for(const x of [-16799,-16000,-12000,-8000,-4801]) {
    assert.ok(Math.abs(world.surfaceAt(x,10500,66)-65)<.1);
    scene.updateMatrixWorld(true);
    const ray=new THREE.Raycaster(new THREE.Vector3(x,70,10500),new THREE.Vector3(0,-1,0));
    assert.ok(ray.intersectObjects(bridge.children,true).some(h=>Math.abs(h.point.y-65)<.01));
  }
  assert.ok(world.querySolids(-16560,10510,5).some(s=>s.h>50));
  assert.equal(world.streamInfo().lod.extent,25000);
});

test('active debris participates in the local physical broad phase',()=>{
  world.ensureAt(-1650,-2450);settle(-1650,-2450);const f=fixture();assert.ok(f);
  world.street.blast(new THREE.Vector3(f.x-1,groundAt(f.x,f.z)+.6,f.z),4,35,{});
  for(let i=0;i<45;i++)world.street.step(1/30,{intersectsSphere:()=>true},new THREE.Vector3(-1650,145,-2450));
  const now=world.street.diagnostics().fixtures.find(v=>v.id===f.id);assert.ok(now.detached);
  const p=now.centerOfMass;assert.ok(world.street.blocksPoint(p.x,p.y-.3,p.z,.4,.6));
  world.dispose();
});

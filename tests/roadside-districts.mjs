import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { ROADS, groundAt, roadsIn, isWater, POIS, SPAWNS } from '../src/atlas.js';
import { makeLandmarks } from '../src/landmarks.js';
import { makeWorld } from '../src/world.js';
import { planRoadsideDistricts, safeRoadsideLot, roadsideParts, roadsidePartWorld, roadRectangleDistance, overlapsRoadside, ROADSIDE_RESERVATIONS, roadsideView } from '../src/roadside-districts.js';

const landmarks=makeLandmarks(new THREE.Scene());
const cells=new Set();
for(const r of ROADS)if(r.kind==='street'||r.kind==='highway'){
  for(const [x,z]of [[r.ax,r.az],[r.bx,r.bz]])cells.add(`${Math.floor(x/1000)*1000},${Math.floor(z/1000)*1000}`);
}
const options=[...cells].map(key=>{const [x0,z0]=key.split(',').map(Number);return {x0,z0,obstacles:landmarks.solids};});
const all=options.flatMap(o=>planRoadsideDistricts(o));

test('connected realistic regional clusters cover all five types, not wilderness grids',()=>{
  assert.ok(all.length>450&&all.length<1600);
  for(const region of ['beach','hills','desert','airport','downtown']){
    const lots=all.filter(b=>b.region===region);assert.ok(lots.length>=12,region);
    assert.ok(new Set(lots.map(b=>b.variant)).size>=2,`${region} variants`);
    assert.ok(lots.every(b=>ROADS.some(r=>r.route===b.route&&(r.kind==='street'||r.kind==='highway'))));
    assert.ok(lots.some(b=>lots.some(a=>a.id!==b.id&&a.route===b.route&&Math.hypot(a.x-b.x,a.z-b.z)<150)),`${region} coherent neighbours`);
  }
  assert.equal(planRoadsideDistricts({x0:12000,z0:-12000}).length,0,'unroaded wilderness');
  assert.equal(planRoadsideDistricts({x0:2000,z0:-5000}).length,0,'mountain / trails');
  assert.equal(planRoadsideDistricts({x0:-3000,z0:4000}).length,0,'airport apron');
  const expandedCity=planRoadsideDistricts({x0:0,z0:0});
  assert.ok(expandedCity.length>0,'new streets populate the outer portion of the same 1km chunk');
  assert.ok(expandedCity.every(b=>b.route.startsWith('urban-')&&!overlapsRoadside(b,ROADSIDE_RESERVATIONS[0],6)),'original city reservation stays empty');
  assert.ok(all.some(b=>Math.abs(b.tx)>.15&&Math.abs(b.tz)>.15),'diagonal frontage coverage');
});

test('capsule-rectangle distance catches diagonal crossings and endpoints, not only centre or corners',()=>{
  const b={x:0,z:0,w:20,d:20};
  assert.equal(roadRectangleDistance({ax:-30,az:-5,bx:30,bz:5},b),0);
  assert.equal(roadRectangleDistance({ax:0,az:0,bx:1,bz:1},b),0);
  assert.equal(roadRectangleDistance({ax:20,az:0,bx:30,bz:0},b),10);
  assert.ok(Math.abs(roadRectangleDistance({ax:20,az:20,bx:30,bz:30},b)-Math.sqrt(200))<1e-8);
});

test('full projection envelopes clear every road tier, protected approach, spawn, shore and landmark',()=>{
  for(const b of all){
    assert.ok(safeRoadsideLot({...b},landmarks.solids),b.id);
    assert.ok(!landmarks.solids.some(s=>overlapsRoadside(b,s,5)),`${b.id} landmark`);
    assert.ok(!ROADSIDE_RESERVATIONS.some(s=>overlapsRoadside(b,s,6)),`${b.id} reservation`);
    for(const r of roadsIn(b.x-b.w/2-60,b.z-b.d/2-60,b.x+b.w/2+60,b.z+b.d/2+60))
      assert.ok(roadRectangleDistance(r,b)>=r.width/2+4-1e-7,`${b.id} ${r.route}`);
    for(const p of [...POIS,...SPAWNS])assert.ok(Math.abs(b.x-p.x)>=b.w/2+175||Math.abs(b.z-p.z)>=b.d/2+175,`${b.id} ${p.id}`);
    for(const p of roadsideParts(b,true)){
      const world=roadsidePartWorld(b,p);
      assert.ok(Math.abs(world.x-b.x)+world.w/2<=b.w/2+1e-7,`${b.id} projected X`);
      assert.ok(Math.abs(world.z-b.z)+world.d/2<=b.d/2+1e-7,`${b.id} projected Z`);
    }
    for(const dx of [-.5,0,.5])for(const dz of [-.5,0,.5]){
      const x=b.x+dx*b.w,z=b.z+dz*b.d;
      assert.equal(isWater(x,z),false);assert.ok(groundAt(x,z)>=b.base-.001);assert.ok(groundAt(x,z)<=b.floor+.001);
    }
    assert.ok(b.slope<=(b.region==='hills'?4:2.5));
  }
});

test('neighbour / chunk order cannot duplicate or overlap districts and LOD does not change collisions',()=>{
  assert.equal(new Set(all.map(b=>b.id)).size,all.length);
  for(let i=0;i<all.length;i++)for(let j=i+1;j<all.length;j++)assert.ok(!overlapsRoadside(all[i],all[j],7),`${all[i].id} / ${all[j].id}`);
  for(const o of options)assert.deepEqual(planRoadsideDistricts(o),planRoadsideDistricts(o));
  for(const o of options.slice(0,15)){
    const large=planRoadsideDistricts({...o,x0:o.x0-100,z0:o.z0-100,size:1200}).filter(b=>b.x>=o.x0&&b.x<o.x0+1000&&b.z>=o.z0&&b.z<o.z0+1000);
    assert.deepEqual(large,planRoadsideDistricts(o),'halo cannot change local ownership');
  }
  for(const b of all){
    assert.deepEqual(roadsideParts(b,false).filter(p=>p.solid),roadsideParts(b,true).filter(p=>p.solid));
    assert.ok(roadsideParts(b,true).length<=32,'bounded lightweight recipe');
    assert.equal(safeRoadsideLot({...b},[{x:b.x,z:b.z,w:1,d:1}]),false,'existing prop / building exclusion');
  }
});

test('actual merged chunk meshes have supported roofs, tagged collisions, clear source roads and stable detail upgrades',()=>{
  const scene=new THREE.Scene(),world=makeWorld(scene);
  const representatives=['beach','hills','desert','airport','downtown'].map(region=>all.find(b=>b.region===region));
  for(const b of representatives){
    const view=roadsideView(b);world.ensureAt(b.x,b.z);
    const before=world.querySolids(b.x,b.z,2).filter(s=>s.id===b.id&&s.roadsideBuilding);
    assert.ok(before.length>=3,`${b.id} immediate proxy collision`);
    assert.ok(world.querySolids(b.rx,b.rz,2).every(s=>!s.roadsideBuilding),'drivable road centre');
    assert.ok(Number.isFinite(view.y)&&Number.isFinite(view.yaw));
    for(let i=0;i<1500;i++){
      world.update(0,b.x,b.z,null,'low');const info=world.streamInfo();
      if(!info.pending&&!info.detailPending&&!info.building)break;
      assert.ok(i<1499,'stream settle');
    }
    const after=world.querySolids(b.x,b.z,2).filter(s=>s.id===b.id&&s.roadsideBuilding);
    assert.deepEqual(after,before,'detail preserves every physical volume');
    scene.updateMatrixWorld(true);
    assert.ok(world.querySolids(b.x,b.z,45).every(s=>s.id===b.id||!overlapsRoadside(b,s)),`${b.id} no legacy / prop / neighbour overlap`);
    const ray=new THREE.Raycaster(new THREE.Vector3(b.x,b.floor+60,b.z),new THREE.Vector3(0,-1,0));
    const hits=ray.intersectObjects(scene.children,true).filter(h=>h.object.name.endsWith('/merged roads and props')&&h.point.y>b.floor+4);
    assert.ok(hits.length,`${b.id} actual roof mesh`);
    const top=Math.max(...after.filter(s=>Math.abs(s.x-b.x)<s.w/2&&Math.abs(s.z-b.z)<s.d/2).map(s=>s.y+s.h));
    assert.ok(Math.abs(hits[0].point.y-top)<.01,'render / structural collision top matches');
    assert.ok(world.streamInfo().roadside.batched);
    const group=hits[0].object.parent;
    assert.equal(group.children.filter(m=>m.name.endsWith('/merged roads and props')).length,1,'one static cell draw');
    assert.ok(world.querySolids(b.x,b.z,1).some(s=>s.roadsideBuilding&&s.y<=b.floor+1e-7&&s.y+s.h>b.floor+4));
  }
  world.setLoadRadius(5);
  const b=representatives[1];
  for(let i=0;i<5000;i++){
    world.update(0,b.x,b.z,null,'low');const info=world.streamInfo();
    assert.ok(info.loaded<=121&&info.detailed<=9);
    if(!info.pending&&!info.detailPending&&!info.building)break;
    assert.ok(i<4999,'121 mobile cells settle incrementally');
  }
  const info=world.streamInfo();assert.equal(info.loaded,121);
  assert.ok(info.roadside.buildings>100&&info.terrainVertices<180000);
  const builds=info.builds;
  for(let i=0;i<20;i++)world.update(0,b.x,b.z,null,'low');
  assert.equal(world.streamInfo().builds,builds,'stationary mobile does not allocate / regenerate');
  world.dispose();landmarks.dispose();
});

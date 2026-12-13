import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { makeWorld } from '../src/world.js';
import { ROADS, groundAt } from '../src/atlas.js';
import { makeRoadRibbons, triangleHeight } from '../src/road-mesh.js';

// Tests use the actual final scene buffers, not groundAt as a road visibility oracle.
const scene=new THREE.Scene(),world=makeWorld(scene),ribbons=makeRoadRibbons(ROADS);
const root=scene.getObjectByName('Atlas / bounded chunk streaming');
const ray=new THREE.Raycaster();
function meshes(predicate){const out=[];root.traverse(o=>{if(o.isMesh&&predicate(o))out.push(o);});return out;}
function hits(x,z,y,objects){scene.updateMatrixWorld(true);ray.set(new THREE.Vector3(x,y+1600,z),new THREE.Vector3(0,-1,0));return ray.intersectObjects(objects,true);}
function settle(x,z){for(let i=0;i<2000;i++){world.update(0,x,z);const info=world.streamInfo();if(!info.pending&&!info.detailPending&&!info.building)return info;}assert.fail('stream jobs did not settle');}
function expected(r,x,z){const candidates=[ribbons.get(r),...ROADS.filter(q=>q!==r&&q.route===r.route&&Math.min(q.ax,q.bx)-q.width<=x&&Math.max(q.ax,q.bx)+q.width>=x&&Math.min(q.az,q.bz)-q.width<=z&&Math.max(q.az,q.bz)+q.width>=z).map(q=>ribbons.get(q))];
 for(const ribbon of candidates)for(const tri of ribbon.triangles){
 const [a,b,c]=tri,den=(b[0]-a[0])*(c[2]-a[2])-(b[2]-a[2])*(c[0]-a[0]),
 u=((x-a[0])*(c[2]-a[2])-(z-a[2])*(c[0]-a[0]))/den,v=((b[0]-a[0])*(z-a[2])-(b[2]-a[2])*(x-a[0]))/den;
 if(u>=-1e-6&&v>=-1e-6&&u+v<=1+1e-6)return triangleHeight(tri,x,z);
 }assert.fail(`sample outside ribbon ${r.id}`);}
const metrics={proxy:{samples:0,missingRoad:0,terrainOverlap:0,farOverlap:0,maxTerrainDelta:-Infinity,maxRoadError:0},detail:{samples:0,missingRoad:0,terrainOverlap:0,farOverlap:0,maxTerrainDelta:-Infinity,maxRoadError:0},mid:{samples:0,missingRoad:0,terrainOverlap:0,farOverlap:0,maxTerrainDelta:-Infinity,maxRoadError:0}};
function verifyRoad(r,phase,ts=[.03,.5,.97],sides=[-.98,-.8,0,.8,.98]){
 const dx=r.bx-r.ax,dz=r.bz-r.az,len=Math.hypot(dx,dz),roads=meshes(o=>o.userData.roadSurface),terrain=meshes(o=>o.name==='Local / Terrain'),far=meshes(o=>o.name==='Far LOD / Terrain');
 for(const t of ts)for(const side of sides){const x=r.ax+dx*t+dz/len*side*r.width/2,z=r.az+dz*t-dx/len*side*r.width/2,y=expected(r,x,z),m=metrics[phase];m.samples++;
  const road=hits(x,z,y,roads).filter(h=>Math.abs(h.point.y-y)<.02).sort((a,b)=>Math.abs(a.point.y-y)-Math.abs(b.point.y-y))[0];
  if(!road)m.missingRoad++;
  assert.ok(road,`${phase}: missing asphalt ${r.id}, ${x},${z}, y${y}`);
  m.maxRoadError=Math.max(m.maxRoadError,Math.abs(road.point.y-y));
  const th=hits(x,z,y,terrain)[0],fh=hits(x,z,y,far)[0];
  if(th){const delta=th.point.y-road.point.y;m.maxTerrainDelta=Math.max(m.maxTerrainDelta,delta);if(delta>-.10)m.terrainOverlap++;assert.ok(delta<=-.10,`${phase}: terrain ${delta} above underside ${r.id} at ${x},${z}`);}
  if(fh)m.farOverlap++;
  assert.equal(fh,undefined,`${phase}: resident far triangles still rendered at ${x},${z}`);
 }
}

test('actual proxy and near-detail terrain triangles clear reproducible road cross-sections',()=>{
 for(const route of ['hills-arterial','chiliad-ascent','base-arterial','east-interstate','north-interstate','redwood-interstate']){
  const all=ROADS.filter(r=>r.route===route),selected=[];
  assert.ok(all.length>0,`required surviving road ${route}`);
  for(let i=0;i<all.length;i+=Math.max(1,Math.floor(all.length/8)))if(Math.hypot((all[i].ax+all[i].bx)/2,(all[i].az+all[i].bz)/2)>800)selected.push(all[i]);
  for(const r of selected){const x=(r.ax+r.bx)/2,z=(r.az+r.bz)/2;
   world.ensureAt(24900,24900);world.ensureAt(x,z);verifyRoad(r,'proxy');
   settle(x,z);verifyRoad(r,'detail');
  }
 }
 console.log('ROAD_MESH_METRICS',JSON.stringify(metrics));
});

test('mid-detail owned road proxies are clear while neighboring chunks upgrade',()=>{
 world.setLoadRadius(5);
 for(const route of ['hills-arterial','chiliad-ascent','north-interstate']){
  const r=ROADS.filter(r=>r.route===route).find(r=>Math.hypot(r.ax,r.az)>1800),x=(r.ax+r.bx)/2,z=(r.az+r.bz)/2;
  const info=settle(x+2200,z);const ix=Math.floor((x+25000)/1000),iz=Math.floor((z+25000)/1000),chunk=root.getObjectByName(`chunk/${ix},${iz}`);
  assert.ok(chunk&&chunk.visible);assert.ok(info.loaded<=121);verifyRoad(r,'mid');
 }
 world.setLoadRadius(1);
 console.log('ROAD_MESH_FINAL_METRICS',JSON.stringify(metrics));
});

test('continuous ribbons own exact tile seams and mitered steep ascent joints',()=>{
 for(const route of ['hills-arterial','chiliad-ascent','north-interstate','outer-cross-country']){
  const rs=ROADS.filter(r=>r.route===route&&Math.hypot((r.ax+r.bx)/2,(r.az+r.bz)/2)>800);
  const chosen=rs.filter(r=>Math.floor((r.ax+25000)/1000)!==Math.floor((r.bx+25000)/1000)||Math.floor((r.az+25000)/1000)!==Math.floor((r.bz+25000)/1000)).slice(0,5);
  chosen.push(rs[Math.floor(rs.length*.4)]);
  for(const r of chosen){world.ensureAt((r.ax+r.bx)/2,(r.az+r.bz)/2);verifyRoad(r,'proxy',[.00001,.2,.8,.99999],[-.9,0,.9]);}
 }
});

test('bridges tunnels and unequal-level crossing retain distinct rendered surfaces',()=>{
 world.ensureAt(-1000,1000);const roads=meshes(o=>o.userData.roadSurface),cross=hits(-1000,1000,24,roads);
 assert.ok(cross.some(h=>Math.abs(h.point.y-24)<.01),'retained bay bridge deck is rendered');
 const terrain=hits(-1000,1000,24,meshes(o=>o.name==='Local / Terrain'))[0];
 assert.ok(terrain&&terrain.point.y<23,'lower terrain stays distinct from the retained bridge');
 world.ensureAt(1500,-800);
 assert.equal(hits(1500,-800,40,meshes(o=>o.userData.roadSurface)).length,0,'retired demo has no remaining asphalt mesh');
 for(const route of ['ring','pier-access']){
  const r=ROADS.find(r=>r.route===route&&r.kind===(route==='ring'?'tunnel':'pier'));
  const x=(r.ax+r.bx)/2,z=(r.az+r.bz)/2,y=(r.ay+r.by)/2;world.ensureAt(x,z);
  assert.ok(hits(x,z,y,meshes(o=>o.userData.roadSurface)).some(h=>Math.abs(h.point.y-y)<.01));
  if(r.kind==='tunnel'){const h=hits(x,z,y,meshes(o=>o.name==='Local / Terrain'))[0];assert.ok(h&&h.point.y>y+3,'mountain above tunnel retained');}
 }
});

test('uncovered core approaches render but spawn street and flat original roads do not duplicate',()=>{
 world.ensureAt(0,-383);
 for(const [x,z,y]of [[0,-383,.18],[0,-320,.18],[0,600,.18+(12-.18)*(600-420)/280]]){
  world.ensureAt(x,z);
  const road=hits(x,z,y,meshes(o=>o.userData.roadSurface)).find(h=>Math.abs(h.point.y-y)<.02);
  assert.ok(road,`actual core approach asphalt at ${x},${z},${y}`);
 }
 for(const [x,z]of [[54,70],[-54,30],[108,-80]])assert.ok(!hits(x,z,.18,meshes(o=>o.userData.roadSurface)).some(h=>Math.abs(h.point.y-.18)<.02),'original core owns its flat road surface');
});

test('resident far ownership restores after eviction and no triangle/vertex budget is disguised',()=>{
 world.ensureAt(6500,-10000);assert.equal(hits(6500,-10000,groundAt(6500,-10000),meshes(o=>o.name==='Far LOD / Terrain')).length,0);
 world.ensureAt(-24000,24000);assert.ok(hits(6500,-10000,groundAt(6500,-10000),meshes(o=>o.name==='Far LOD / Terrain')).length>0);
 const info=world.streamInfo();assert.ok(info.lod.meshes<=800,'far tile partitioning must not multiply draw calls');
 root.traverse(o=>{if(o.name==='Local / Terrain'){assert.ok(o.geometry.index);assert.ok(o.geometry.attributes.position.count<15000);}});
 console.log('ROAD_MESH_ALL_METRICS',JSON.stringify(metrics));
 world.dispose();
});

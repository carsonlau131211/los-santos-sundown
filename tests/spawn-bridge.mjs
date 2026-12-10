import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {makeWorld} from '../src/world.js';
import {POIS,ROADS,routeBetween,groundAt} from '../src/atlas.js';

// The v1.3.2 hidden second road was at y=.585 at spawn and 3.591 at the
// underpass, while actual ground-level vehicles stayed at y=.18.
test('Michael spawn and the entire street behind it share one road layer all the way under the COVE bridge',()=>{
 const scene=new T.Scene(),w=makeWorld(scene);try{
  w.ensureAt(0,24);for(let i=0;i<80;i++)w.pumpStreaming(150,12);scene.updateMatrixWorld(true);
  const asphalt=[];scene.traverse(o=>{if(o.isMesh&&(o.userData.roadSurface||o.material?.name==='asphalt'))asphalt.push(o);});
  const ray=new T.Raycaster(),down=new T.Vector3(0,-1,0);
  for(let z of [24,34,50,68,100,135,160,185,195,202,209,222,270,360,410,419.5])for(const x of [-3,2.5]){
   ray.set(new T.Vector3(x,10,z),down);const visible=ray.intersectObjects(asphalt,false);assert.ok(visible.length,`missing visible street at ${x},${z}`);
   assert.ok(Math.abs(visible[0].point.y-.18)<.08,`extra asphalt intersects spawn street at ${x},${z}: ${visible[0].point.y}`);
   assert.ok(Math.abs(w.surfaceAt(x,z,.18)-.18)<.001,'ground floor does not snap into an upper layer');
  }
  const later=ROADS.filter(r=>r.route==='beach-bay-bridge');assert.ok(later.some(r=>r.ax===0&&r.az===420&&r.ay===.18));assert.ok(later.some(r=>r.bx===0&&r.bz===700&&r.by===12));
  assert.equal(w.surfaceAt(2.5,202,12.775),12.775);assert.equal(w.surfaceAt(2.5,202,.18),.18);
  const sign=scene.getObjectByName('COVE / downtown ramp entrance sign');assert.ok(sign?.geometry?.attributes?.uv&&sign.material.isMeshBasicMaterial,'wayfinding must not be baked into the white proxy batch');
  for(const station of [99.6,116.4])for(let dz=-.3;dz<=.3;dz+=.1)for(let x=48;x<=60;x+=.25){
    const z=station+dz,y=w.surfaceAt(x,z,Infinity);assert.ok(!w.street.blocksPoint(x,y,z,.09,2.2),`signal overlaps the ramp at ${x},${z}`);
  }
 }finally{w.dispose();}
});

test('spawn map button targets the ground entrance by the downtown garage, not the far sea bridge',()=>{
 const toe=POIS.find(p=>p.id==='spawn-flyover-ramp');assert.equal(toe.name,'出生區高架匝道');const start={x:0,y:.18,z:24};
 assert.ok(Math.hypot(toe.x-start.x,toe.z-start.z)<90);assert.equal(toe.y,groundAt(toe.x,toe.z));
 const path=routeBetween(start,toe);assert.ok(path.length>=2);assert.ok(Math.hypot(path.at(-1).x-toe.x,path.at(-1).z-toe.z)<.01);
 assert.ok(path.every(p=>Math.abs(p.y-.18)<.01));
});

import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {makeWorld} from '../src/world.js';

test('core land, old ocean and both sides of the north exit meet without missing near/distant terrain',()=>{
  const scene=new T.Scene(),w=makeWorld(scene),ray=new T.Raycaster(),down=new T.Vector3(0,-1,0);
  function sample(x,z,type){const targets=[];scene.traverse(o=>{if(o.name===type)targets.push(o);});ray.set(new T.Vector3(x,120,z),down);return ray.intersectObjects(targets,false)[0]?.point.y;}
  try {
    for(const [x,z]of [[0,-409],[0,417],[360,0],[-540,12]])w.ensureAt(x,z);
    const check=(x,z,near)=>{w.ensureAt(near?x:19000,near?z:21000);scene.updateMatrixWorld(true);
      const y=sample(x,z,near?'Local / Terrain':'Far LOD / Terrain');assert.ok(Number.isFinite(y),`expected ${near?'near':'distant'} ground at ${x},${z}`);return y;};
    for(const near of [true,false])for(const [x,z]of [[-22,-361],[22,-362],[17,-408],[34,-460],[-21,-539],[34,-541],[22,361],[22,408],[32,539],[360.2,9],[-540.2,12],[-183.8,-473],[-260,-540.2]])check(x,z,near);
    w.ensureAt(0,-407);scene.updateMatrixWorld(true);
    const ash=sample(2.7,-407,'chunk/25,24/road ribbons');assert.ok(Math.abs(ash-.18)<.02);
    assert.ok(sample(2.7,-407,'Local / Terrain')<ash-.1);
    for(const [x,z]of [[45,120],[-150,355],[-254,-511]])assert.equal(sample(x,z,'Local / Terrain'),undefined,'original geometry retains ownership');
    w.ensureAt(54,380);scene.updateMatrixWorld(true);
    for(const [x,z]of [[54,380],[108,419]])assert.ok(sample(x,z,'Local / Terrain')<.09,'below original southern asphalt and sidewalk');
  }finally{w.dispose();}
});

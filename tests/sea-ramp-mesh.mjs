import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {makeWorld} from '../src/world.js';
import {ROADS,SEA_BRIDGE_RAMP as R,SEA_BRIDGE,POIS} from '../src/atlas.js';

test('mainland ground approach, ramp asphalt and sea deck are continuous rendered and supported surfaces',()=>{
 const scene=new T.Scene(),w=makeWorld(scene),ray=new T.Raycaster(),down=new T.Vector3(0,-1,0),segments=ROADS.filter(r=>r.route===R.route);
 const sample=(kind,x,z,y)=>{const out=[];scene.traverse(o=>{if(o.isMesh&&kind(o))out.push(o);});ray.set(new T.Vector3(x,y+70,z),down);return ray.intersectObjects(out,false);};
 try{
  let n=0;
  for(const r of segments){const dx=r.bx-r.ax,dz=r.bz-r.az,len=Math.hypot(dx,dz);for(const t of [.05,.5,.95]){
    const x0=r.ax+dx*t,z0=r.az+dz*t,y=r.ay+r.dy*t;w.ensureAt(x0,z0);scene.updateMatrixWorld(true);
    for(const off of [-6,3,8]){const x=x0+dz/len*off,z=z0-dx/len*off;
     const top=sample(o=>o.userData.roadSurface,x,z,y).find(h=>Math.abs(h.point.y-y)<.12);
     assert.ok(top,`actual ramp top at ${x},${z} (y=${y})`);assert.ok(Math.abs(w.surfaceAt(x,z,y)-top.point.y)<.14);
     const terrain=sample(o=>o.name==='Local / Terrain',x,z,y)[0];assert.ok(!terrain||terrain.point.y<top.point.y-.075,`pavement occluded at ${x},${z}`);n++;
    }
  }}
  assert.ok(n>100);
  const z=SEA_BRIDGE.east.z+3;
  for(const dx of [-.02,-.5,-13,-100,-1000,-6000,-11999]){
   const x=SEA_BRIDGE.east.x+dx,b=w.querySolids(x,z,.01).find(b=>b.type==='sea-bridge-deck');assert.ok(b);assert.ok(Math.abs(b.y+b.h-65)<1e-8);assert.equal(b.h,.9);
   const top=sample(o=>o.name==='Bridge asphalt',x,z,65)[0];assert.ok(top&&Math.abs(top.point.y-b.y-b.h)<.001);assert.ok(Math.abs(w.surfaceAt(x,z,65)-65)<1e-8);
   if(dx < -20)assert.ok(w.surfaceAt(x,z,0)<2,'lower water layer remains below the bridge');
  }
  const p=POIS.find(p=>p.id==='sea-bridge-ramp');assert.equal(p.name,'跨海大橋上橋匝道');assert.equal(p.x,R.entry.x);assert.equal(p.z,R.entry.z);
 }finally{w.dispose();}
});

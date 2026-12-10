import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {makeWorld} from '../src/world.js';
import {roadsIn} from '../src/atlas.js';

const scene=new T.Scene(),world=makeWorld(scene),core=scene.getObjectByName('PALM COAST / procedural world');
scene.updateMatrixWorld(true);
const down=new T.Vector3(0,-1,0),ray=new T.Raycaster();
const named=(...names)=>core.children.filter(o=>names.includes(o.material?.name));
function hit(x,z,meshes,from=150){ray.set(new T.Vector3(x,from,z),down);return ray.intersectObjects(meshes,false)[0];}
after(()=>world.dispose());

test('Cove: upper deck and lower street each match their visible road at the same XZ',()=>{
  const asphalt=named('asphalt');
  for(const x of [-103,54,100,211,312])for(const z of [196.5,202,204.7,208.5]){
    const y=hit(x,z,asphalt).point.y;
    assert.ok(Math.abs(y-12.775)<.001);assert.ok(Math.abs(world.surfaceAt(x,z,y)-y)<.001);
  }
  assert.equal(world.surfaceAt(54,202,0.18),.18);
  assert.ok(Math.abs(world.surfaceAt(54,202,0.18)-hit(54,202,asphalt,3).point.y)<.1);
  for(const z of [194.7,209.3])assert.ok(Math.abs(world.surfaceAt(80,z,12.65)-hit(80,z,named('concrete')).point.y)<.001);
  assert.ok(world.surfaceAt(100,214,12.775)<3);
  assert.ok(world.surfaceAt(100,204.7,Infinity)>=12.775);
});

test('Cove: soffit and rails are solid at deck height without closing the streets below',()=>{
  const soffit=world.querySolids(54,202).find(b=>b.type==='cove-soffit');
  assert.equal(soffit?.y,11.35);assert.equal(soffit.y+soffit.h,12.65);
  for(const z of [194,210])assert.ok(world.querySolids(100,z).some(b=>b.type==='cove-rail'&&b.y>=12.65));
  for(const x of [-108,-54,0,54,108,162,216])for(const b of world.solids){
    if(b.y<3&&Math.abs(b.z-202)<.1&&b.w===3.5)assert.ok(Math.abs(b.x-x)>b.w/2+6,'pier must clear both lanes');
  }
});

test('Street curbs end at all 42 junctions; adjoining pavement retains its raised curb',()=>{
  const surf=named('asphalt','curb');
  for(const x of [-108,-54,0,54,108,162,216])for(const z of [-108,-54,0,54,108,162])for(const side of [-1,1]){
    assert.equal(hit(x,z+side*6.3,surf).object.material.name,'asphalt');
    assert.equal(hit(x+side*6.3,z,surf).object.material.name,'asphalt');
  }
  assert.equal(hit(20,6.3,surf).object.material.name,'curb');
  assert.equal(hit(6.3,20,surf).object.material.name,'curb');
});

test('Old city decorative hills and skyline do not block the real approach roads',()=>{
  const scenery=named('hill','hillLight','far','distant');assert.ok(scenery.length>=4);
  const rs=roadsIn(-540,-540,360,540).filter(r=>!r.route.startsWith('legacy-'));
  for(const s of rs){const n=Math.ceil(Math.hypot(s.dx,s.dz)/8);for(let i=0;i<=n;i++){
    const t=i/n,x=s.ax+s.dx*t,z=s.az+s.dz*t,y=s.ay+s.dy*t;
    if(x< -540||x>360||z< -540||z>540)continue;
    const len=Math.hypot(s.dx,s.dz);for(const side of [-1,0,1]){
      const o=side*(s.width/2-.5),h=hit(x+o*s.dz/len,z-o*s.dx/len,scenery);
      assert.ok(!h||h.point.y<y,`${s.route} covered at ${x}, ${z}`);
    }
  }}
});

import assert from 'node:assert/strict';
import * as THREE from 'three';
import { makeWorld } from '../src/world.js';
import { createStreetPhysics } from '../src/street-physics.js';

const tests=[];
const test=(name,fn)=>tests.push([name,fn]);
const hidden={intersectsSphere:()=>false};
const visible={intersectsSphere:()=>true};
const far=new THREE.Vector3(1000,0,1000);
function fixtureSystem(kind='streetlight',solids=[]) {
  const root=new THREE.Group(),materials={metal:new THREE.MeshStandardMaterial(),white:new THREE.MeshStandardMaterial()};
  const street=createStreetPhysics(root,solids,{geometries:{box:new THREE.BoxGeometry(1,1,1)},materials});
  const part=(x,y,z,w,h,d,material='metal',shadow=true)=>({kind:'box',material,shadow,matrix:new THREE.Matrix4().compose(new THREE.Vector3(x,y,z),new THREE.Quaternion(),new THREE.Vector3(w,h,d))});
  const parts=kind==='hydrant'?[part(0,.6,0,.5,1.2,.5),part(0,.7,0,.9,.25,.3)]:
    [part(0,.2,0,.45,.4,.45),part(0,3.7,0,.14,7,.14),part(.8,7.2,0,1.7,.14,.14),part(1.5,7.15,0,.6,.2,.3),part(1.5,7.01,0,.5,.03,.24,'white',false)];
  street.register('test',kind,0,0,0,parts);street.finalize();
  return {street,root};
}
function vehicle(from,to,speed,yaw=0,width=2.2,length=4.8) {
  const pos=new THREE.Vector3(...to),mesh=new THREE.Group();mesh.userData.width=width;mesh.userData.length=length;
  return {id:'test-car',type:'sport',mesh,pos,yaw,vel:new THREE.Vector3(...to).sub(new THREE.Vector3(...from)).normalize().multiplyScalar(speed),speed};
}
function game() {
  const events=[],sparks=[],sounds=[];
  return {events,sparks,sounds,pos:new THREE.Vector3(),event:(...a)=>events.push(a),impactFX:(...a)=>sparks.push(a),sfx:s=>sounds.push(s)};
}
function simulate(street,seconds,camera=visible,player=far) {for(let i=0;i<Math.ceil(seconds*60);i++) street.step(1/60,camera,player);}

test('Original city retained; 337 typed fixtures, nearby lamps, few draws and no ghost bank collider',()=>{
  const scene=new THREE.Scene(),world=makeWorld(scene),d=world.street.diagnostics();
  assert.equal(d.counts.total,337);assert.deepEqual(d.counts.kinds,{trafficSignal:168,hydrant:84,streetlight:67,streetSign:7,runwayLamp:11});
  assert.equal(d.counts.drawCalls,49);assert.ok(scene.children[0].children.length<120);
  assert.equal(world.solids.length,104);assert.deepEqual(world.roads.xs,[-108,-54,0,54,108,162,216]);
  for(const z of [10,-8]) assert.ok(d.fixtures.some(f=>f.kind==='streetlight'&&f.x===7.3&&f.z===z));
  assert.ok(!world.solids.some(s=>s.x===11.5&&s.z===-14.5));
  assert.ok(world.street.blocksPoint(7.3,.19,10,.3,1.8));
  assert.ok(!world.street.blocksPoint(6, .19,10,.15,1.8),'arm volume must not extend down to pavement');
  const meshes=scene.children[0].children.filter(m=>m.name.startsWith('breakable/'));
  assert.ok(meshes.every(m=>m.isInstancedMesh));
  assert.ok(meshes.some(m=>m.name.includes('sunsetSign/white')),'sign lettering shares moving instance matrices');
  const g=game();world.street.blast(new THREE.Vector3(7.3,.7,10),.65,22,g);
  assert.ok(world.street.diagnostics().fixtures.find(f=>f.x===7.3&&f.z===10).detached);
});

test('Slow vehicle contact separates and damps but does not break skinny pole',()=>{
  const {street}=fixtureSystem(),from=[0,.19,-4],v=vehicle(from,[0,.19,-2],2),g=game();
  assert.equal(street.contact(v,new THREE.Vector3(...from),1,g),true);
  assert.equal(street.diagnostics().counts.breaks,0);assert.equal(g.events.length,0);
  assert.ok(v.pos.z< -2.45);assert.ok(Math.abs(v.speed)<1);assert.ok(Math.abs(v.vel.z)<.1);
  assert.equal(street.blocksPoint(v.pos.x,v.pos.y,v.pos.z,.05,.2),false);
});

test('Fast continuous OBB sweep catches skinny pole even when endpoint is far away; emits exactly once',()=>{
  const {street}=fixtureSystem(),from=[0,.19,-12],v=vehicle(from,[0,.19,12],36),g=game();
  street.contact(v,new THREE.Vector3(...from),2/3,g);
  const d=street.diagnostics();assert.equal(d.counts.breaks,1);assert.equal(g.events.length,1);
  assert.equal(g.events[0][0],'fixtureBreak');assert.equal(g.events[0][1].kind,'streetlight');assert.equal(g.events[0][1].origin.y,0);
  assert.ok(g.events[0][1].velocity.z>10);assert.equal(g.sparks.length,1);assert.equal(g.sounds[0],'metal');
  street.contact(v,new THREE.Vector3(...from),2/3,g);assert.equal(g.events.length,1);
});

test('OBB fender grazing succeeds, rotated miss succeeds, and sweep rejects above/below props',()=>{
  const {street}=fixtureSystem();
  const from=[1.14,.19,-10],v=vehicle(from,[1.14,.19,10],30);
  street.contact(v,new THREE.Vector3(...from),2/3,{});assert.equal(street.diagnostics().counts.breaks,1);
  for(const y of [9,-3]) {
    const {street:s}=fixtureSystem(),a=[0,y,-10],car=vehicle(a,[0,y,10],30);
    assert.equal(s.contact(car,new THREE.Vector3(...a),2/3,{}),false);assert.equal(s.diagnostics().counts.breaks,0);
  }
  const {street:s}=fixtureSystem(),a=[3,.19,-10],car=vehicle(a,[3,.19,10],30,Math.PI/4,.8,1.2);
  assert.equal(s.contact(car,new THREE.Vector3(...a),2/3,{}),false);
});

test('Detached rigid body integrates normalized quaternion, rotates, lands, dissipates and sleeps',()=>{
  const {street}=fixtureSystem(),g=game();street.blast(new THREE.Vector3(0,.5,-1),5,24,g);
  simulate(street,2);
  let f=street.diagnostics().fixtures[0];assert.ok(f.detached);assert.ok(Math.abs(f.quaternion.x)+Math.abs(f.quaternion.z)>.1);
  const q=f.quaternion;assert.ok(Math.abs(Math.hypot(q.x,q.y,q.z,q.w)-1)<1e-6);
  simulate(street,22);f=street.diagnostics().fixtures[0];
  assert.ok(f.sleeping,JSON.stringify(f));assert.ok(Math.hypot(f.velocity.x,f.velocity.y,f.velocity.z)<.01);
  assert.ok(f.centerOfMass.y<2,'fallen lamp must not remain upright or suspended');assert.equal(street.diagnostics().counts.resets,0);
});

test('Blast affects hydrant and repeated radial impulses wake resting debris',()=>{
  const {street}=fixtureSystem('hydrant');assert.equal(street.blast(new THREE.Vector3(0,.5,-1),4,20,{}),1);
  simulate(street,20);assert.ok(street.diagnostics().fixtures[0].sleeping);
  const f=street.diagnostics().fixtures[0];street.blast(new THREE.Vector3(f.centerOfMass.x,f.centerOfMass.y,f.centerOfMass.z-1),4,10,{});
  assert.equal(street.diagnostics().fixtures[0].sleeping,false);assert.equal(street.diagnostics().counts.breaks,1);
});

test('No reset until 30 simulation seconds, both debris AND origin invisible, plus nearby-player veto',()=>{
  const {street}=fixtureSystem('hydrant');street.blast(new THREE.Vector3(0,.5,-1),4,20,{});
  simulate(street,29,hidden);assert.equal(street.diagnostics().counts.resets,0);
  simulate(street,2,visible);assert.equal(street.diagnostics().counts.resets,0);
  // Origin visible but debris hidden: never reset.
  simulate(street,1,{intersectsSphere:s=>s.center.distanceTo(new THREE.Vector3(0,.6,0))<1});assert.equal(street.diagnostics().counts.resets,0);
  simulate(street,1,hidden,new THREE.Vector3(0,0,0));assert.equal(street.diagnostics().counts.resets,0);
  simulate(street,1,null,far);assert.equal(street.diagnostics().counts.resets,0);
  simulate(street,1,hidden,far);const d=street.diagnostics();assert.equal(d.counts.resets,1);assert.equal(d.counts.detached,0);
  assert.deepEqual(d.fixtures[0].position,{x:0,y:0,z:0});assert.ok(d.events.some(e=>e.type==='fixtureReset'&&e.time>=30));
});

test('A real camera uses full-radius frustum tests, not camera distance',()=>{
  const {street}=fixtureSystem('hydrant');street.blast(new THREE.Vector3(0,.5,-1),4,20,{});
  const camera=new THREE.PerspectiveCamera(60,1,.1,100);camera.position.set(0,3,-12);camera.lookAt(0,1,0);camera.updateMatrixWorld();
  simulate(street,32,camera,far);assert.equal(street.diagnostics().counts.resets,0);
  camera.lookAt(0,3,-100);camera.updateMatrixWorld();simulate(street,1,camera,far);assert.equal(street.diagnostics().counts.resets,1);
});

test('Fast-forward dt advances simulation timers without discarding elapsed time',()=>{
  const {street}=fixtureSystem('hydrant');street.blast(new THREE.Vector3(0,.5,-1),4,20,{});
  street.step(29,hidden,far);assert.equal(street.diagnostics().time,29);assert.equal(street.diagnostics().counts.resets,0);
  street.step(2,hidden,far);assert.equal(street.diagnostics().time,31);assert.equal(street.diagnostics().counts.resets,1);
});

test('Fast flying debris cannot tunnel through a building wall',()=>{
  const wall={x:0,z:4,w:30,d:.5,h:20}, {street}=fixtureSystem('hydrant',[wall]);
  street.blast(new THREE.Vector3(0,.5,-.3),5,100,{});
  for(let i=0;i<360;i++) {
    street.step(1/60,visible,far);
    const f=street.diagnostics().fixtures[0];assert.ok(f.centerOfMass.z<4,JSON.stringify(f));
  }
  assert.ok(street.diagnostics().counts.buildingContacts>0);assert.ok(street.diagnostics().fixtures[0].sleeping);
});

let failed=0;
for(const [name,fn] of tests) {try { fn();console.log(`PASS ${name}`); } catch(e) {failed++;console.error(`FAIL ${name}\n${e.stack}`);}}
console.log(`${tests.length-failed}/${tests.length} street physics tests passed`);
if(failed) process.exitCode=1;

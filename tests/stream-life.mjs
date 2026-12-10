import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { roadsIn, isWater, SEA_BRIDGE_HEIGHT } from '../src/atlas.js';
import { planChunkLife, makeStreamLife, LIFE_MAX_INSTANCES, LIFE_NEAR } from '../src/stream-life.js';
import { makeWorld } from '../src/world.js';
const plan=(x0,z0)=>planChunkLife({key:`${x0},${z0}`,ix:(x0+25000)/1000,iz:(z0+25000)/1000,x0,z0,roads:roadsIn(x0,z0,x0+1000,z0+1000)});

test('dry trails, real bridge decks and empty sea; deterministic bounded plans',()=>{
  const dry=plan(10000,5000),sea=plan(-12000,6000),bridge=plan(-12000,10000);
  assert.equal(dry.walkers.length,2);assert.equal(dry.cars.length,0);
  for(const actor of dry.walkers)for(const p of actor.points)assert.equal(isWater(p.x,p.z),false);
  assert.equal(sea.walkers.length+sea.cars.length+sea.lamps.length,0);
  assert.ok(bridge.walkers.length&&bridge.cars.length&&bridge.lamps.length);
  for(const actor of [...bridge.walkers,...bridge.cars])for(const p of actor.points){assert.equal(isWater(p.x,p.z),true);assert.equal(p.y,SEA_BRIDGE_HEIGHT);assert.ok(Math.abs(p.z-10500)<16);}
  assert.deepEqual(bridge,plan(-12000,10000));
  assert.ok([...bridge.walkers,...bridge.cars].every(a=>a.points.every(p=>p.x>=-12000&&p.x<-11000)));
  const closed=planChunkLife({key:'closed',ix:22,iz:29,x0:-3000,z0:4000,size:100,roads:[{id:'r',kind:'runway',ax:-2950,az:4000,ay:8.18,bx:-2950,bz:4100,by:8.18,width:80}]});
  assert.equal(closed.cars.length,0);
});

test('actual animated instance matrices, 8Hz gate, near cull and atomic lamp handoff',()=>{
  const root=new THREE.Group(),life=makeStreamLife(root),p=plan(-12000,10000),far={x:0,z:0};life.add(p);life.update(0,far);
  const before=new THREE.Matrix4(),after=new THREE.Matrix4();life.meshes.cars.getMatrixAt(0,before);
  assert.equal(life.update(.01,far),false);life.update(1,far);life.meshes.cars.getMatrixAt(0,after);
  assert.notDeepEqual(before.elements,after.elements);assert.ok(after.elements.every(Number.isFinite));
  const walkerBefore=new THREE.Matrix4(),walkerAfter=new THREE.Matrix4();life.meshes.walkers.getMatrixAt(0,walkerBefore);life.update(2,far);life.meshes.walkers.getMatrixAt(0,walkerAfter);assert.notDeepEqual(walkerBefore.elements,walkerAfter.elements);
  const tiny={key:'tiny',walkers:[{points:[{x:0,y:1,z:0},{x:10,y:1,z:0}],length:10,speed:1,phase:0}],cars:[],lamps:[{x:5,y:1,z:0}]};
  life.remove(p.key);life.add(tiny);life.update(3,{x:0,z:0});assert.equal(life.info().walkers,0);assert.equal(life.info().lamps,1);
  life.add(tiny,true);life.update(3,{x:0,z:0});assert.equal(life.info().lamps,0);
  life.update(4,{x:-LIFE_NEAR-50,z:0});assert.equal(life.info().walkers,1);
  life.remove('tiny');life.update(4,far);assert.equal(life.info().instances,0);life.dispose();assert.equal(root.children.length,0);assert.equal(life.update(5,far),false);
});

test('three global draws and at most 726 instance matrices across full active rings',()=>{
  const life=makeStreamLife(new THREE.Group()),base=plan(-12000,10000);
  for(let i=0;i<130;i++)life.add({...base,key:String(i)});
  life.update(1,{x:0,z:0});assert.equal(life.info().chunks,121);assert.equal(life.info().instances,LIFE_MAX_INSTANCES);assert.equal(life.info().drawCalls,3);
  for(let i=0;i<121;i++)life.remove(String(i));life.update(1);assert.equal(life.info().instances,0);life.dispose();
});

test('stream radius, eviction, bridge breakable-lamp backend and disposal integration',()=>{
  const scene=new THREE.Scene(),world=makeWorld(scene);
  const settle=(x,z)=>{for(let i=0;i<1000;i++){world.update(i/8,x,z);const s=world.streamInfo();if(!s.pending&&!s.detailPending&&!s.building)return s;}assert.fail('stream not settled');};
  world.setLoadRadius(2);let s=settle(-11500,10500);assert.equal(s.life.chunks,s.loaded);assert.ok(s.life.cars>0);assert.ok(s.life.instances<=LIFE_MAX_INSTANCES);
  const lamps=world.street.diagnostics().fixtures.filter(f=>f.id.startsWith('chunk/')&&f.kind==='streetlight'&&f.x>-13000&&f.x<-10000&&Math.abs(f.z-10500)<16);
  assert.ok(lamps.length>0);const f=lamps[0];assert.ok(world.street.blocksPoint(f.x,65.1,f.z,.4,1.8));
  assert.ok(world.street.blast(new THREE.Vector3(f.x,66,f.z),3,35,{})>0);
  const keys=s.life.keys;world.setLoadRadius(1);s=settle(10500,5500);assert.equal(s.life.chunks,s.loaded);assert.ok(s.life.keys.every(k=>!keys.includes(k)));
  world.dispose();assert.equal(scene.getObjectByName('Atlas / distant chunk life'),undefined);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {makeWorld} from '../src/world.js';
import {makeAction} from '../src/action.js';
import {makeTrafficPhysics} from '../src/traffic-physics.js';
import {nearestRoad} from '../src/atlas.js';

const anchors=[['spawn',2.5,.18,24],['ring-east',5700,40,-200],['ring-south',200,40,5200],['ring-west',-5300,40,-200],['ring-north',200,40,-5600]];
for(const [name,x,y,z] of anchors) test(`Two road-safe pursuers spawn and drive at ${name}`,()=>{
  const scene=new T.Scene(),world=makeWorld(scene),events=[];
  const g={pos:new T.Vector3(x,y,z),hero:0,hp:100,weapon:1,ammo:[0,96,150,150,20,6],skill:0,vehicle:null,
    event:(type,data)=>events.push({type,data}),notify(){},sfx(){},damage(){},addCash(){}};
  world.ensureAt(x,z);
  const action=makeAction(scene,world,g);
  action.restore({mission:'done',paid:true,stars:2,heat:6});
  for(let t=0;t<3.1;t+=.05)action.update(.05,.05);
  const cars=action.collisionCars();assert.equal(cars.length,2,'both cars actually exist, not merely a maximum assertion');
  const spawns=events.filter(e=>e.type==='policeSpawn');assert.equal(spawns.length,2);
  for(const {data:p} of spawns){
    const road=nearestRoad(p.x,p.z,p.y);
    assert.ok(road&&Math.abs(road.y-p.y)<.1);
    assert.ok(road.distance<road.segment.width/2-1.1);
    const dx=road.segment.bx-road.segment.ax,dz=road.segment.bz-road.segment.az;
    const alignment=Math.abs((-Math.sin(p.yaw)*dx-Math.cos(p.yaw)*dz)/Math.hypot(dx,dz));
    assert.ok(alignment>.999,'initial forward -Z agrees with road tangent');
    if(name.startsWith('ring'))assert.equal(p.route,'ring');
  }
  assert.ok(action.state().wanted.length<=2);
  const before=cars.map(c=>({id:c.id,pos:c.pos.clone(),distance:c.pos.distanceTo(g.pos)}));
  for(let t=0;t<.8;t+=.05){action.update(.05,.05);assert.ok(action.collisionCars().length<=2);}
  assert.ok(before.some(p=>{const car=action.collisionCars().find(c=>c.id===p.id);return car&&car.pos.distanceTo(p.pos)>2;}),'a retained car genuinely moves');
  for(const c of action.collisionCars()){
    const r=nearestRoad(c.pos.x,c.pos.z,c.pos.y);assert.ok(r&&Math.abs(r.y-c.pos.y)<.2&&r.distance<r.segment.width/2-1);
  }
  world.dispose();
});

test('Player/ambient owned police cars are not deleted and do not overlap a new pursuit spawn',()=>{
  const scene=new T.Scene(),world=makeWorld(scene);world.ensureAt(0,24);
  const owned={id:'owned-police',type:'police',protected:true,owner:0,pos:new T.Vector3(0,.18,63)};
  const g={pos:new T.Vector3(2.5,.18,24),hero:0,hp:100,weapon:1,ammo:[],vehicle:owned,nearbyCars:()=>[owned],notify(){},sfx(){},addCash(){}};
  const a=makeAction(scene,world,g);a.restore({mission:'done',paid:true,stars:1});
  for(let t=0;t<3.1;t+=.05)a.update(.05,.05);
  assert.equal(a.collisionCars().length,2);
  assert.ok(a.collisionCars().every(c=>c.pos.distanceTo(owned.pos)>8));
  a.resetOnDown();assert.equal(g.vehicle,owned);assert.equal(owned.owner,0);assert.equal(owned.protected,true);world.dispose();
});

test('Ring pursuers brake before a stationary owned player car, without changing impact physics',()=>{
  const scene=new T.Scene(),world=makeWorld(scene),events=[];world.ensureAt(5700,-200);
  const mesh=new T.Group();mesh.position.set(5700,40,-200);
  const owned={id:'stationary-player',type:'sport',mesh,pos:mesh.position,vel:new T.Vector3(),yaw:Math.PI,width:2.2,length:4.725,hull:100,burn:0,wreck:false,crashLock:0,yawRate:0};
  const g={pos:owned.pos,hero:0,hp:100,weapon:1,ammo:[],vehicle:owned,nearbyCars:()=>[owned],deferWantedSettlement:true,notify(){},sfx(){},damage(){},addCash(){},event:(type,data)=>events.push({type,data})};
  const a=makeAction(scene,world,g),physics=makeTrafficPhysics(scene,world,g,{collisionCars:()=>[owned]},a);
  a.restore({mission:'done',paid:true,stars:3,heat:13});
  for(let t=0;t<5.5;t+=1/60){physics.before();a.update(1/60,1/60);physics.step(1/60,1/60);a.finishFrame();}
  assert.equal(a.collisionCars().length,2);assert.equal(owned.hull,100);assert.equal(owned.burn,0);assert.equal(owned.wreck,false);
  assert.ok(a.collisionCars().every(c=>c.pos.distanceTo(owned.pos)>=11.9));
  assert.equal(events.filter(e=>e.type==='vehicleContact'&&(e.data.a===owned.id||e.data.b===owned.id)).length,0);
  assert.ok(a.collisionCars().every(c=>Math.abs(c.speed)<.01),'both cars reached a safe stationary standoff');world.dispose();
});

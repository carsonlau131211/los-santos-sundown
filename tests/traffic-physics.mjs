import assert from 'node:assert/strict';
import * as THREE from 'three';
import {makeTrafficPhysics} from '../src/traffic-physics.js';
import {makeMotion} from '../src/motion.js';
const dt=1/60;
function actor(id,x,z,vx,vz,yaw=0,y=.18){const mesh=new THREE.Group();mesh.userData.width=2.2;mesh.userData.length=4.72;mesh.position.set(x,y,z);return{id,type:'sport',mesh,pos:mesh.position,vel:new THREE.Vector3(vx,0,vz),yaw,crashLock:0,hull:100,burn:0,wreck:false,yawRate:0};}
function harness(list){let sweeps=0,street=0;const events=[],g={pos:new THREE.Vector3(100,.18,100),vehicle:null,hp:100,event:(t,d)=>events.push([t,d]),damage:n=>g.hp-=n};const world={bounds:1000,solids:[],onWater:()=>false,street:{contact:()=>street++,blast:()=>{}}},m={collisionCars:()=>list},a={collisionCars:()=>[],vehicleSweep:()=>sweeps++};const p=makeTrafficPhysics(new THREE.Scene(),world,g,m,a);function tick(){p.before();for(const v of list)v.pos.addScaledVector(v.vel,dt);p.step(dt,dt);}return{p,g,events,tick,get sweeps(){return sweeps},get street(){return street}};}
{
 const a=actor('a',0,3,0,-45),b=actor('b',0,-3,0,45,Math.PI),h=harness([a,b]);h.tick();
 assert(a.burn>5&&b.burn>5,'head-on ignites both with escape fuse');assert(a.vel.z>-40&&b.vel.z<40,'both receive impulses');
 assert.equal(h.street,2*h.p.diagnostics().samples);assert.equal(h.sweeps,h.street);
 const event=h.events.find(e=>e[0]==='vehicleContact')[1];assert(event.relative>80);assert.deepEqual(event.beforeA,{x:0,z:-45});assert.notEqual(event.beforeA.z,event.afterA.z);
 console.log('PASS head-on ignition, mass impulses, event before/after, infrastructure and pedestrian sweep counts');
}
{
 const a=actor('fast',-10,0,1200,0,-Math.PI/2),b=actor('parked',0,0,0,0),h=harness([a,b]);h.tick();assert(h.p.diagnostics().contacts>0);assert(b.vel.length()>0);assert(a.pos.x<b.pos.x+5);console.log('PASS continuous swept collision at 1,200 m/s');
}
{
 const a=actor('air',0,3,0,-45,0,10),b=actor('car',0,-3,0,45,Math.PI),h=harness([a,b]);h.tick();assert.equal(h.p.diagnostics().contacts,0);console.log('PASS vertical bounds reject flying contacts');
}
{
 const a=actor('a',0,0,-4,0),b=actor('b',1.5,0,4,0),h=harness([a,b]);h.tick();assert.equal(a.vel.x,-4);assert.equal(b.vel.x,4);assert.equal(h.p.diagnostics().contacts,0);console.log('PASS separating overlap only depenetrates');
}
{
 const a=actor('a',-.8,3,0,-45),b=actor('b',0,-3,0,35,Math.PI),h=harness([a,b]);h.tick();assert(Math.abs(a.yawRate)+Math.abs(b.yawRate)>.01);console.log('PASS offset impact angular momentum');
}
{
 const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(),world={solids:[],bounds:360,onWater:(x,z)=>x< -184};
 const damages=[],events=[],g={pos:new THREE.Vector3(0,.18,24),hero:0,vehicle:null,skill:0,hp:100,damage:n=>damages.push(n),event:(t,d)=>events.push([t,d])};
 const m=makeMotion(scene,camera,world,g);const s=m.state();s.vehicles.forEach((v,i)=>{v.pos=[100+(i%4)*12,.18,100+Math.floor(i/4)*12];v.ai=false;v.vel=[0,0,0]});
 Object.assign(s.vehicles[0],{pos:[0,.18,3],vel:[0,0,-45],yaw:0,speed:45});Object.assign(s.vehicles[4],{pos:[0,.18,-3],vel:[0,0,45],yaw:Math.PI,speed:45});
 s.heroes[0].vehicle='v0';s.heroes[1].vehicle='v4';m.restore(s);
 const p=makeTrafficPhysics(scene,world,g,m,{collisionCars:()=>[]});function tick(){p.before();m.update(dt,dt,0,{});p.step(dt,dt)}tick();
 assert(g.vehicle.burn>5);assert(m.collisionCars()[4].burn>5);assert(m.interact());g.pos.set(35,.18,0);tick();const postExitDamage=damages.length;
 const saved=m.state();assert(saved.vehicles[0].burn>0);m.restore(JSON.parse(JSON.stringify(saved)));
 for(let i=0;i<400;i++)tick();assert(m.collisionCars()[0].wreck);assert(m.collisionCars()[4].wreck);assert.equal(m.state().heroes[1].vehicle,null);assert.equal(damages.length,postExitDamage,'escaped distant player unharmed by blast');assert.equal(g.vehicle,null);
 assert(!m.nearVehicle()?.wreck);const wreckState=m.state();wreckState.heroes[0].vehicle='v0';wreckState.heroes[1].vehicle='v4';m.restore(wreckState);assert.equal(g.vehicle,null);assert.equal(m.state().heroes[1].vehicle,null);
 console.log('PASS exited burn/save/restore, inactive occupant dismount, safe escaped blast, wreck boarding rejection');
}
{
 const a=actor('a',0,3,0,-45),b=actor('b',0,-3,0,45,Math.PI),h=harness([a,b]);h.g.vehicle=a;h.tick();assert(h.g.hp>0,'collision grants escape window');
 const ignitionHull=a.hull;assert(ignitionHull>0);for(let i=0;i<180;i++){h.p.before();h.p.step(dt,dt)}assert(a.hull>0&&a.hull<ignitionHull&&!a.wreck,'burn visibly drains remaining hull');for(let i=0;i<190;i++){h.p.before();h.p.step(dt,dt)}assert.equal(a.hull,0);assert(h.g.hp< -900,'occupied detonation fatal');assert(a.wreck);console.log('PASS several-second fuse and fatal occupied detonation');
}

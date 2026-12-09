import assert from 'node:assert/strict';
import * as THREE from 'three';
import { makeAction } from '../src/action.js';
import { sweepPersonOBB, rayCapsule } from '../src/ragdoll.js';

const originalRandom = Math.random;
let seed = 0x314159;
Math.random = () => ((seed = (Math.imul(seed,1664525)+1013904223)>>>0)/2**32);
const fixture = (solids = []) => {
  const scene = new THREE.Scene(), events = [], credits = [], blasts = [], injuries = [];
  let direction = new THREE.Vector3(0,0,-1), action;
  const g = { pos:new THREE.Vector3(200,0,200), hp:100, weapon:1, ammo:[0,100,100,100,100,100], hero:0, skill:0, vehicle:null,
    aim:()=>direction, event:(event,data)=>events.push({event,...data}), damage:amount=>injuries.push(amount),
    addCash:amount=>credits.push(amount), radialBlast:(...args)=>blasts.push(args) };
  action = makeAction(scene,{solids,bounds:400,onWater:()=>false},g);
  const advance = seconds => { for (let t=0;t<seconds-1e-8;t+=1/60) action.update(1/60,Math.min(1/60,seconds-t)); };
  return { scene,g,action,events,credits,blasts,injuries,advance,aim:p=>{direction = new THREE.Vector3(p.x-g.pos.x,(p.y??1)-g.pos.y-1.35,p.z-g.pos.z).normalize();} };
};
try {
  assert.notEqual(sweepPersonOBB(new THREE.Vector3(0,0,-20),new THREE.Vector3(0,0,20),0,1,2,new THREE.Vector3(),.3),null);
  assert.equal(sweepPersonOBB(new THREE.Vector3(2,0,-20),new THREE.Vector3(2,0,20),0,1,2,new THREE.Vector3(),.3),null);
  const capsule = {radius:.28,low:.28,high:1.65};
  assert.notEqual(rayCapsule(new THREE.Vector3(0,1,5),new THREE.Vector3(0,0,-1),new THREE.Vector3(),capsule,10),null);
  assert.equal(rayCapsule(new THREE.Vector3(.6,1,5),new THREE.Vector3(0,0,-1),new THREE.Vector3(),capsule,10),null);

  const f = fixture(), victim = f.action.diagnostics().people.find(p=>p.kind==='npc');
  const originalMesh = f.scene.children.find(o=>o.name.startsWith('person-') && Math.abs(o.position.x-victim.x)<1e-8 && Math.abs(o.position.z-victim.z)<1e-8);
  const prev = new THREE.Vector3(victim.x,0,victim.z-12);
  const car = {id:'test-car',pos:new THREE.Vector3(victim.x,0,victim.z+12),yaw:0,vel:new THREE.Vector3(0,0,240),width:2.2,length:4.6};
  assert.ok(f.action.vehicleSweep(car,prev,.1,true)>=1,'continuous sweep catches a person skipped by both endpoints');
  let body = f.action.diagnostics().ragdolls.find(p=>p.id===victim.id);
  assert.ok(body && body.constraints>=25 && body.joints.length===11,'articulated constrained cage');
  assert.ok(f.scene.children.includes(originalMesh),'the original mesh is retained');
  const impact = f.events.find(e=>e.kind==='npc' && e.id===victim.id);
  assert.equal(impact.event,'personImpact');
  assert.ok(impact && impact.amount>=50 && impact.amount<=250 && impact.velocity.z>0 && impact.speed>=200);
  assert.ok(f.action.state().stars>=1 && f.action.state().stars<=2,'first civilian crime stays one or two stars');
  assert.equal(f.action.diagnostics().cash.find(p=>p.id===victim.id).available,false,'airborne cash starts unavailable');
  f.g.pos.set(victim.x,0,victim.z); f.advance(.1);
  assert.equal(f.credits.length,0,'no premature impact-location redemption');
  assert.equal(f.action.diagnostics().cash.find(p=>p.id===victim.id).available,false);
  body = f.action.diagnostics().ragdolls.find(p=>p.id===victim.id);
  assert.ok(body.z>victim.z+1,'physical impulse translates the body');
  const limbBefore = originalMesh.children[1].quaternion.clone();
  f.g.pos.set(300,0,300); f.advance(.9);
  assert.ok(originalMesh.children[1].quaternion.angleTo(limbBefore)>.01,'limbs rotate through actual constraints');
  f.action.blastAt(new THREE.Vector3(victim.x,1,victim.z),5,200,true);
  assert.equal(f.events.filter(e=>e.id===victim.id && 'velocity' in e).length,1,'no second drop or hit after incapacitation');
  f.advance(19);
  body = f.action.diagnostics().ragdolls.find(p=>p.id===victim.id);
  assert.ok(body.sleeping && body.joints.every(p=>p.y>=.09 && [p.x,p.y,p.z].every(Number.isFinite)),'bounded finite resting body');
  assert.ok(body.joints.some(p=>p.y<.3),'body reaches ground');
  const pickup = f.action.diagnostics().cash.find(p=>p.id===victim.id);
  f.g.pos.set(pickup.x,0,pickup.z); f.advance(.02);
  assert.equal(f.credits.filter(n=>n===impact.amount).length,1);
  const collected = f.events.find(e=>e.id===victim.id && !('velocity' in e));
  assert.equal(collected.event,'cashPickup');
  assert.equal(collected.amount,impact.amount);
  f.advance(.02); assert.equal(f.credits.filter(n=>n===impact.amount).length,1);

  const ai = fixture(), npc = ai.action.diagnostics().people[0];
  ai.action.vehicleSweep({pos:new THREE.Vector3(npc.x,0,npc.z+10),yaw:0,vel:new THREE.Vector3(0,0,100)},new THREE.Vector3(npc.x,0,npc.z-10),.2,false);
  assert.equal(ai.action.state().stars,0,'AI collision never charges wanted');
  assert.equal(ai.injuries.length,0,'AI collision never damages player');
  assert.ok(ai.action.diagnostics().ragdolls.some(p=>p.id===npc.id));

  const civilianShot = fixture(), civilian = civilianShot.action.diagnostics().people[0];
  civilianShot.g.pos.set(civilian.x,0,civilian.z+20); civilianShot.aim({x:civilian.x+.9,z:civilian.z});
  civilianShot.action.fire();
  assert.ok(civilianShot.action.diagnostics().people.some(p=>p.id===civilian.id),'a distant near-miss is not converted into a broad cone hit');
  civilianShot.advance(.31);
  const stillStanding = civilianShot.action.diagnostics().people.find(p=>p.id===civilian.id);
  civilianShot.g.pos.set(stillStanding.x,0,stillStanding.z+2); civilianShot.aim(stillStanding); civilianShot.action.fire();
  assert.ok(civilianShot.action.diagnostics().ragdolls.some(p=>p.id===civilian.id),'even a 34-damage pistol hit tumbles a 45-HP civilian');
  assert.equal(civilianShot.action.diagnostics().cash.filter(p=>p.id===civilian.id).length,1);

  const combat = fixture();
  combat.action.restore({mission:'guards',stars:0,guards:[{x:200,z:190,hp:80}]});
  combat.g.pos.set(200,0,193); combat.aim({x:200,z:190});
  assert.equal(combat.action.fire(),true);
  assert.equal(combat.action.state().guards[0].hp,46,'guard combat HP is preserved');
  assert.equal(combat.action.diagnostics().ragdolls.length,0,'nonlethal guard hit only staggers');
  combat.advance(.31); combat.action.fire(); combat.advance(.31); combat.action.fire();
  assert.equal(combat.action.state().mission,'vault');
  assert.equal(combat.action.diagnostics().ragdolls.length,1);
  combat.action.restore({mission:'ready',stars:1,wanted:[{x:200,z:190,hp:90},{x:200,z:185,hp:90}]});
  combat.g.pos.set(200,0,195); combat.aim({x:200,z:185}); combat.action.fire();
  assert.equal(combat.action.state().wanted[0].hp,56,'nearest capsule is hit');
  assert.equal(combat.action.state().wanted[1].hp,90,'farther aligned capsule is not hit');
  assert.ok(combat.action.state().stars>=3,'even a nonlethal officer projectile hit immediately gives three stars');
  combat.action.restore({mission:'ready',stars:1,wanted:[{x:200,z:190,hp:90}]});
  combat.action.vehicleSweep({pos:new THREE.Vector3(200,0,191),yaw:0,vel:new THREE.Vector3(0,0,2)},new THREE.Vector3(200,0,189),1,true);
  assert.ok(combat.action.state().stars>=3,'low-speed officer car contact immediately gives three stars');

  const occluded = fixture([{x:200,z:192,w:4,d:1,h:20}]);
  occluded.action.restore({mission:'ready',stars:1,wanted:[{x:200,z:190,hp:90}]});
  occluded.g.pos.set(200,0,195); occluded.aim({x:200,z:190}); occluded.action.fire();
  assert.equal(occluded.action.state().wanted[0].hp,90,'walls occlude capsules');

  const pursuit = fixture();
  pursuit.action.restore({mission:'ready',stars:3,policeCars:[{id:'pursuit-44',x:200,z:210,roadblock:true,hull:25,crashLock:1,vel:[20,0,0],yawRate:1,burn:5}]});
  const pc = pursuit.action.collisionCars()[0];
  assert.equal(pc.id,'pursuit-44'); assert.equal(pc.type,'police'); assert.equal(pc.mesh,pc.root);
  pursuit.advance(.05);
  assert.ok(pc.pos.x>200.5 && pc.vel.x>18 && pc.crashLock>0,'dynamic roadblock respects solver impulse');
  assert.ok(pc.yaw!==Math.PI/2,'solver angular impulse rotates pursuit body');
  const saved = pursuit.action.state(); pursuit.action.restore(saved);
  const rebuilt = pursuit.action.collisionCars()[0];
  for (const key of ['id','hull','burn','crashLock','yawRate','yaw']) assert.equal(rebuilt[key],saved.policeCars[0][key]);
  rebuilt.wreck = true; rebuilt.hull=0; rebuilt.crashLock=0; rebuilt.vel.set(10,0,0);
  const x = rebuilt.pos.x; pursuit.advance(.05); assert.ok(rebuilt.pos.x>x && rebuilt.vel.x>8,'wreck coasts rather than steering');
  const deadSave=pursuit.action.state(); pursuit.action.restore(deadSave); assert.equal(pursuit.action.collisionCars()[0].wreck,true);

  const rocket = fixture();
  rocket.action.restore({mission:'ready',stars:1,wanted:[{x:200,z:190,hp:90}]});
  rocket.g.weapon=5; rocket.g.pos.set(200,0,195); rocket.aim({x:200,z:190}); rocket.action.fire();
  assert.equal(rocket.blasts.length,1); assert.equal(rocket.blasts[0][3],true); assert.equal(rocket.blasts[0][4],true);
  assert.ok(rocket.action.state().stars>=3);
  assert.equal(rocket.action.diagnostics().cash.length,1,'RPG drops once');
  console.log('PASS: continuous OBB sweeps, original articulated mesh, physical tumble/rest, once-only cash, tight capsules/LOS, guard HP, officer crimes, AI blame, pursuit impulse persistence, RPG skipPeople');
} finally { Math.random=originalRandom; }

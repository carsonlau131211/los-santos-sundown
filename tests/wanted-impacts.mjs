import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {makeAction} from '../src/action.js';
import {makeTrafficPhysics} from '../src/traffic-physics.js';

function actor(id,z,vz){const mesh=new T.Group();mesh.position.set(1000,.18,z);return{id,type:'sport',mesh,pos:mesh.position,vel:new T.Vector3(0,0,vz),yaw:vz>0?Math.PI:0,width:2.2,length:4.72,crashLock:0,hull:100,burn:0,wreck:false,yawRate:0};}
function contact(playerSpeed,otherSpeed,{owned=true,separating=false}={}){
  const scene=new T.Scene(),events=[],world={bounds:25000,groundY:.18,solids:[],surfaceAt:()=>.18,onWater:()=>false};
  const player=actor('player',2.4,separating?playerSpeed:-playerSpeed),other=actor('other',-2.4,separating?-otherSpeed:otherSpeed);
  const g={pos:new T.Vector3(300,.18,300),hero:0,hp:100,weapon:1,ammo:[],vehicle:owned?player:null,damage(){},notify(){},sfx(){},event:(type,data)=>events.push({type,data})};
  const action=makeAction(scene,world,g),motion={collisionCars:()=>[player,other]};
  const physics=makeTrafficPhysics(scene,world,g,motion,action);physics.before();
  for(const car of [player,other])car.pos.addScaledVector(car.vel,1/60);
  physics.step(1/60,1/60);
  return {action,events,physics};
}
for(const [speed,stars] of [[11.9,0],[12,1],[24,2],[36,3],[48,4],[60,5]])test(`Real owned collision at ${speed}m/s gives ${stars} stars with telemetry-independent callback`,()=>{
  const h=contact(speed,0);assert.ok(h.physics.diagnostics().contacts>0);assert.equal(h.action.state().stars,stars);
});
test('AI-only high-speed collisions do not charge the player',()=>assert.equal(contact(60,60,{owned:false}).action.state().stars,0));
test('An AI ramming a stationary occupied player car does not charge the player',()=>assert.equal(contact(0,60).action.state().stars,0));
test('Separating bodies never produce impact crime',()=>{const h=contact(60,60,{separating:true});assert.equal(h.physics.diagnostics().contacts,0);assert.equal(h.action.state().stars,0);});

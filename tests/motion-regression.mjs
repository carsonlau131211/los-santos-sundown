import assert from 'node:assert/strict';
import {Scene,PerspectiveCamera,Vector3} from 'three';
import {makeWorld} from '../src/world.js';
import {makeMotion} from '../src/motion.js';
// The v1 envelope deliberately lacks hull, burn, wreck or any other Impact fields.
const scene=new Scene(), world=makeWorld(scene), cam=new PerspectiveCamera(64,1,.12,1150);
const g={pos:new Vector3(0,.18,24),hero:0,skill:0,vehicle:null,hp:100,damage:()=>{},notify:()=>{},sfx:()=>{}};
const m=makeMotion(scene,cam,world,g), s=m.state(), rows=s.vehicles;
for(const v of rows){for(const key of Object.keys(v))if(!['id','type','pos','yaw','vel','speed','nitro','paint','ai','waypoint','rotation'].includes(key))delete v[key];}
const car=rows[0];car.paint='#28918a';car.nitro=true;s.heroes[0].vehicle=car.id;s.heroes[0].pos=car.pos.slice();s.radio=2;
m.restore(JSON.parse(JSON.stringify(s)));assert.equal(g.vehicle.id,car.id);assert.equal(g.vehicle.nitro,true);assert.equal(g.vehicle.paint,car.paint);assert.equal(m.radio,2);assert.equal(g.vehicle.hull,100);assert.ok(!g.vehicle.wreck);
let t=0;const STEP=1/60;function ticks(n,input={}){for(let i=0;i<n;i++)m.update(STEP,STEP,t+=STEP,{x:0,z:0,up:false,down:false,boost:false,jumpPressed:false,...input})}
ticks(30,{z:1,boost:true});assert.ok(m.speed>4);assert.ok(m.interact());assert.equal(g.vehicle,null);
for(const i of [1,2]){g.hero=i;m.switchTo(i);ticks(135);assert.equal(m.state().hero,i)}
const snapshot=m.state();for(const type of ['boat','heli','jet']){const row=snapshot.vehicles.find(v=>v.type===type);const data=JSON.parse(JSON.stringify(snapshot));data.heroes[2].vehicle=row.id;data.heroes[2].pos=row.pos;g.hero=2;m.restore(data);assert.equal(g.vehicle.type,type);const start=g.pos.clone();ticks(75,{z:1,up:type!=='boat'});assert.ok(type==='boat'?start.distanceTo(g.pos)>2:g.pos.y-start.y>5,`motion restored: ${type}`);assert.ok(m.interact());if(type!=='boat'){ticks(35);assert.ok(Number.isFinite(g.pos.y));}}
console.log('PASS: v1 ground-car defaults, nitro/paint/radio, character switch, boat, helicopter, jet and exit.');

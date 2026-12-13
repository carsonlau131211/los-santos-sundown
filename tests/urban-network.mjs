import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import * as THREE from 'three';
import * as A from '../src/atlas.js';
import {makeAction} from '../src/action.js';
import {makeMotion} from '../src/motion.js';
import {makeLandmarks} from '../src/landmarks.js';
import {roadRectangleDistance} from '../src/roadside-districts.js';
const oldSource=execFileSync('git',['show','v1.3.8:src/atlas.js'],{encoding:'utf8'});
const B=await import(`data:text/javascript;base64,${Buffer.from(oldSource).toString('base64')}`);
const rawEnvelope=roads=>{
  const map=new Map();for(const s of roads){if(s.urban)continue;const id=s.id.replace(/\.\d+$/,'');
    if(!map.has(id))map.set(id,[id,s.ax,s.ay,s.az,s.bx,s.by,s.bz,s.width,s.kind,s.route]);
    else map.get(id).splice(4,3,s.bx,s.by,s.bz);
  }return [...map.values()];
};
test('All historical raw road XYZ, widths, kinds and identities remain exact after new graph cuts',()=>{
  assert.deepEqual(rawEnvelope(A.ROADS),rawEnvelope(B.ROADS));
  assert.equal(A.ROADS.some(r=>['desert-arterial','east-local','east-flyover','east-interchange'].includes(r.route)),false);
  for(let x=-360;x<=360;x+=30)for(let z=-360;z<=360;z+=30)assert.equal(A.groundAt(x,z),.18);
});
test('Every new route has a bidirectional road-graph connection to downtown, with no water or steep station',()=>{
  assert.equal(A.URBAN_NETWORK.length,84);
  const regions=new Set();let length=0,maxGrade=0;
  for(const p of A.URBAN_NETWORK){regions.add(p.route.split('-')[1]);assert.ok([8,14,24].includes(p.width));
    for(const q of [p.points[0],p.points.at(-1)])for(const [from,to] of [[q,{x:0,z:0,y:.18}],[{x:0,z:0,y:.18},q]])assert.ok(A.routeBetween(from,to).length>1,p.route);
    for(const q of p.points)assert.equal(A.isWater(q.x,q.z),false,p.route);
    for(let i=1;i<p.points.length;i++){const a=p.points[i-1],b=p.points[i],l=Math.hypot(b.x-a.x,b.z-a.z);length+=l;maxGrade=Math.max(maxGrade,Math.abs(b.y-a.y)/l);}
  }
  assert.equal(regions.size,6);assert.ok(length>45000&&length<46000);assert.ok(maxGrade<=.13);
});
test('All six destinations and the new east belt mouth are actually connected in the shared GPS graph',()=>{
  for(const target of [[1400,300],[-2190,-2450],[-4250,1700],[-1750,4800],[3110,-1800],[5100,-4950],[5700,-200]]){
    const q=A.nearestRoad(...target),route=A.routeBetween({x:0,z:0,y:.18},q);
    assert.ok(route.length>2,JSON.stringify(target));assert.ok(route.some(v=>Math.hypot(v.x-target[0],v.z-target[1])<30));
  }
  const bridge=A.SEA_BRIDGE_RAMP;assert.deepEqual(bridge,B.SEA_BRIDGE_RAMP);
});
test('New streets do not cut through fixed landmark building volumes or the mountain summit',()=>{
  const scene=new THREE.Scene(),l=makeLandmarks(scene,{surfaceAt:A.surfaceAt,groundAt:A.groundAt});const collisions=[];
  for(const r of A.ROADS.filter(r=>r.urban))for(const b of l.solids){
    if(b.walkway||b.h<2)continue;
    if(roadRectangleDistance(r,b)>=r.width/2+.5)continue;
    const dx=r.bx-r.ax,dz=r.bz-r.az,t=Math.max(0,Math.min(1,((b.x-r.ax)*dx+(b.z-r.az)*dz)/(dx*dx+dz*dz))),y=r.ay+(r.by-r.ay)*t;
    if(y+2>b.y&&y<b.y+b.h)collisions.push({route:r.route,road:{x:r.ax,y:r.ay,z:r.az},box:b});
  }
  l.dispose();assert.deepEqual(collisions,[]);
});
for(const [name,pos] of [['city',[1300,300]],['desert',[3110,-1800]],['hills',[-2190,-2450]],['beach',[-4250,1600]],['airport',[-1600,4550]],['chiliad',[5100,-4950]]])test(`Police use the new ${name} road, keep two-car cap and make real pursuit progress`,()=>{
  const q=A.nearestRoad(...pos),scene=new THREE.Scene(),events=[];
  const g={pos:new THREE.Vector3(q.x,q.y,q.z),hero:0,hp:100,skill:0,vehicle:null,weapon:1,ammo:[0,999],nearbyCars:()=>[],event:(type,data)=>events.push({type,data}),damage(){},sfx(){},notify(){}};
  const world={bounds:25000,solids:[],onWater:A.isWater,groundAt:A.groundAt,surfaceAt:A.surfaceAt,querySolids:()=>[],roadsIn:A.roadsIn};
  const action=makeAction(scene,world,g);action.restore({mission:'done',paid:true,stars:3,heat:13});
  for(let t=0;t<3.1;t+=1/60)action.update(1/60,1/60);const cars=action.collisionCars(),starts=new Map(cars.map(c=>[c.id,c.pos.clone()]));
  assert.equal(cars.length,2);assert.ok(cars.every(c=>c.routeName.startsWith('urban-')),name);
  for(let t=0;t<5;t+=1/60){action.update(1/60,1/60);action.finishFrame();assert.ok(action.collisionCars().length<=2);}
  assert.ok(action.collisionCars().every(c=>starts.has(c.id)&&(c.pos.distanceTo(starts.get(c.id))>5||c.pos.distanceTo(g.pos)<12)));
  assert.ok(action.diagnostics().people.filter(p=>p.kind==='cop').length<=2);
});
test('Old ambient roadId at a newly split segment restores onto the live child without moving its saved position',()=>{
  const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(),g={pos:new THREE.Vector3(0,.18,24),hero:0,hp:100,damage(){},sfx(){},notify(){}};
  const world={bounds:25000,solids:[],groundAt:A.groundAt,surfaceAt:A.surfaceAt,onWater:A.isWater,ensureAt(){},querySolids:()=>[]};
  const m=makeMotion(scene,camera,world,g),state=m.state();
  const old=B.ROADS.find(r=>r.route==='ring'&&r.ax>5600&&r.az>0&&r.az<300),t=.9;
  const oldPos=[old.ax+(old.bx-old.ax)*t,old.ay+(old.by-old.ay)*t,old.az+(old.bz-old.az)*t];
  const v=state.vehicles.find(v=>v.streamed);Object.assign(v,{pos:oldPos,ai:true,roadId:old.id});state.heroes[0].pos=[oldPos[0]+15,oldPos[1],oldPos[2]];state.heroes[0].vehicle=null;state.pos=state.heroes[0].pos.slice();
  m.restore(state,'1.3.8');const result=m.state().vehicles.find(o=>o.id===v.id);assert.equal(result.ai,true);assert.deepEqual(result.pos,oldPos);assert.ok(A.ROADS.some(r=>r.id===result.roadId));
  assert.equal(m.cameraView,'third');m.setCameraView('first');assert.equal(m.state().cameraView,'first');m.restore({...state,cameraView:'third'},'1.3.8');assert.equal(m.cameraView,'third');
});

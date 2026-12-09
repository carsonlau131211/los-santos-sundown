import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import * as atlas from '../src/atlas.js';
import {makeLandmarks} from '../src/landmarks.js';

const setup=()=>{const scene=new THREE.Scene();const landmarks=makeLandmarks(scene,{groundAt:atlas.groundAt,surfaceAt:atlas.surfaceAt,POIS:atlas.POIS,SPAWNS:atlas.SPAWNS});return{scene,landmarks};};
test('Six recognizable districts, batched geometry and fully finite transforms',()=>{
  const {scene,landmarks:l}=setup(),d=l.diagnostics();
  for(const id of ['downtown','hills','beach','airport','desert','chiliad']) assert.ok(d.districts.some(v=>v.id===id));
  assert.ok(d.staticDrawCalls<130,`draws ${d.staticDrawCalls}`);assert.ok(d.instances<5000);
  assert.ok(d.labels.some(p=>p.text==='VINEWOOD'&&p.height>=40));
  scene.traverse(o=>{if(o.isInstancedMesh) for(const n of o.instanceMatrix.array)assert.ok(Number.isFinite(n));});
  for(const s of l.solids){for(const k of ['x','z','w','d','y','h'])assert.ok(Number.isFinite(s[k]));assert.ok(s.w>0&&s.d>0&&s.h>0);}
  assert.ok(d.summit.steps<=128);l.dispose();assert.equal(scene.children.length,0);l.dispose();
});
test('Runways match atlas aircraft lanes and walkable summit is exposed',()=>{
  const {landmarks:l}=setup(),d=l.diagnostics();
  for(const r of atlas.RUNWAYS.slice(0,2))assert.ok(d.sites.some(s=>s.name.startsWith('RUNWAY')&&s.x===r.ax&&s.length===Math.abs(r.bz-r.az)&&s.width===r.width));
  const s=d.summit;assert.ok(s.y>=800&&s.y<802);assert.equal(l.surfaceAt(s.x,s.z,s.y),s.y);
  const jump=d.sites.find(p=>p.jump);assert.equal(l.surfaceAt(jump.x,jump.z,jump.y),jump.y);
  assert.equal(l.surfaceAt(7000,7000,0),null);assert.equal(l.surfaceAt(s.x,s.z,0),null);
  for(const p of atlas.SPAWNS)assert.ok(!l.solids.some(s=>!s.walkway&&Math.abs(s.x-p.x)<s.w/2+5&&Math.abs(s.z-p.z)<s.d/2+5),p.id);
  l.dispose();
});
test('Ferris is animated and district visibility culls distance without allocation',()=>{
  const {scene,landmarks:l}=setup();const before=l.diagnostics(),count=[];scene.traverse(o=>count.push(o));
  l.update(12,-4750,1000);assert.notEqual(l.diagnostics().ferris.angle,before.ferris.angle);
  assert.ok(l.diagnostics().districts.find(d=>d.id==='beach').visible);
  l.update(14,7400,7400);assert.ok(l.diagnostics().districts.every(d=>!d.visible));
  const after=[];scene.traverse(o=>after.push(o));assert.equal(after.length,count.length);l.dispose();
});
test('Static architectural walls leave all atlas roads and the boat berth clear',()=>{
  const {landmarks:l}=setup();
  for(const s of l.solids.filter(s=>!s.walkway))for(const r of atlas.roadsIn(s.x-s.w/2,s.z-s.d/2,s.x+s.w/2,s.z+s.d/2)){
    const dx=r.bx-r.ax,dz=r.bz-r.az,t=Math.max(0,Math.min(1,((s.x-r.ax)*dx+(s.z-r.az)*dz)/(dx*dx+dz*dz)));
    const x=r.ax+dx*t,z=r.az+dz*t;
    const overlap=Math.abs(x-s.x)<s.w/2+r.width/2&&Math.abs(z-s.z)<s.d/2+r.width/2&&r.ay>s.y-.3&&r.ay<s.y+s.h;
    assert.ok(!overlap,`Wall ${s.x},${s.z} intersects ${r.route}`);
  }
  const boat=atlas.SPAWNS.find(p=>p.type==='boat');
  assert.ok(!l.solids.some(s=>s.y<boat.y+1.5&&s.y+s.h>boat.y&&Math.abs(s.x-boat.x)<s.w/2+1.2&&Math.abs(s.z-boat.z)<s.d/2+3));
  const boarding=l.diagnostics().sites.find(p=>p.name==='MARINA BOARDING');
  assert.ok(Math.hypot(boarding.x-boat.x,boarding.z-boat.z)<6);assert.equal(l.surfaceAt(boarding.x,boarding.z,boarding.y),boarding.y);
  l.dispose();
});

// Exercise production collision-backed streaming, not landmark-only surface mocks.
// Saved starts are supported ground/deck positions; all subsequent motion is W/Space.
test('Marked 800m ledge permits physical platform walk and natural parachute; south stairs stay usable',async()=>{
  const {makeWorld}=await import('../src/world.js');
  const {makeMotion}=await import('../src/motion.js');
  const scene=new THREE.Scene(),world=makeWorld(scene),camera=new THREE.PerspectiveCamera(64,1,.12,1150);
  const g={pos:new THREE.Vector3(0,.18,24),hero:0,skill:0,vehicle:null,hp:100,damage:()=>{},notify:()=>{},sfx:()=>{}};
  const motion=makeMotion(scene,camera,world,g);let time=0;
  const stage=position=>{
    const state=motion.state();state.heroes[0]={...state.heroes[0],pos:position,yaw:0,vehicle:null,vel:[0,0,0],parachute:false,falling:0};
    motion.restore(state);
    assert.ok(Math.abs(g.pos.y-world.surfaceAt(g.pos.x,g.pos.z,g.pos.y))<.01,'start must be actually supported');
  };
  const tick=input=>motion.update(1/60,1/60,time+=1/60,{x:0,z:0,boost:false,jumpPressed:false,...input});
  try {
    const summit=world.landmarkDiagnostics().summit;
    assert.equal(summit.y,800,'preserve true summit elevation');
    // Match the published browser fixture exactly, including its >83m stop.
    for(const boost of [true,false]) {
      stage([2400,800,-4980]);
      let steps=0;while(g.pos.z>=-5033&&steps++<1800)tick({z:1,boost});
      assert.ok(g.pos.z<-5033,`original platform walk stalled: ${g.pos.toArray()}`);
      assert.equal(g.pos.y,800,'walk remains on the signed launch deck');
      assert.equal(motion.state().heroes[0].parachute,false);
      let chute=false,firstChute=null;
      for(let i=0;i<420;i++) {
        tick({z:1,boost,jumpPressed:i===0});
        if(motion.state().heroes[0].parachute){chute=true;firstChute??=g.pos.clone();}
      }
      assert.ok(chute,`W + Space must naturally deploy beyond marked ledge: ${g.pos.toArray()}`);
      assert.ok(firstChute.z<-5037.5,'deployment occurs beyond the genuine deck edge');
      assert.ok(firstChute.y-world.groundAt(firstChute.x,firstChute.z)>7);
      assert.ok(g.pos.z<-5060,'forward launch runway is not blocked');
    }
    assert.ok(world.groundAt(2400,-5055)<700,'terrain really falls away below the deck');
    assert.ok(world.surfaceAt(2400,-5055,800)<700,'no invisible roadway refills launch gap');
    const approach=world.landmarkDiagnostics().sites.find(s=>s.jump).approach;
    stage([approach.x,approach.y,approach.z]);
    let steps=0;while(g.pos.z>-4950&&steps++<1800)tick({z:1,boost:true});
    assert.ok(g.pos.z<=-4950,`southern stairs blocked: ${g.pos.toArray()}`);
    assert.equal(g.pos.y,800);
  } finally {world.dispose();}
});

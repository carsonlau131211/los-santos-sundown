import assert from 'node:assert/strict';
import test from 'node:test';
import {execFileSync} from 'node:child_process';
import * as THREE from 'three';
import * as A from '../src/atlas.js';
import {makeMotion} from '../src/motion.js';
import {makeTrafficPhysics} from '../src/traffic-physics.js';

// Independent release oracle: no expectations sampled from the repaired terrain.
const baselineSource=execFileSync('git',['show','v1.3.0:src/atlas.js'],{cwd:new URL('..',import.meta.url),encoding:'utf8'});
const B=await import(`data:text/javascript;base64,${Buffer.from(baselineSource).toString('base64')}`);
const near=(a,b,e=.001)=>assert.ok(Math.abs(a-b)<=e,`${a} differs from ${b} by ${Math.abs(a-b)}`);
const gradeSites=[
  {route:'hills-arterial',x:-1326.2873490146217,z:-2024.0623013350285},
  {route:'hills-belt-ramp',x:-1963.849630656293,z:-2876.1174940369624},
  {route:'redwood-interstate',x:-2614.293699186992,z:-4821.641260162602},
  {route:'north-interstate',x:4508.1562036579335,z:-3514.2733564013843},
  {route:'east-interstate',x:5468.382078986587,z:-1800}
];
function projection(s,x,z){
  const dx=s.bx-s.ax,dz=s.bz-s.az,len=Math.hypot(dx,dz),t=Math.max(0,Math.min(1,((x-s.ax)*dx+(z-s.az)*dz)/(len*len)));
  return {s,t,x:s.ax+dx*t,z:s.az+dz*t,y:s.ay+(s.by-s.ay)*t,distance:Math.hypot(x-s.ax-dx*t,z-s.az-dz*t),dx:dx/len,dz:dz/len};
}
function routeAt(route,x,z){return A.ROADS.filter(s=>s.route===route).map(s=>projection(s,x,z)).sort((a,b)=>a.distance-b.distance)[0];}

test('Every atlas segment supports center, both traffic lanes and narrow pavement edges at its authored tier',()=>{
  let count=0;
  for(const s of A.ROADS){
    const dx=s.bx-s.ax,dz=s.bz-s.az,len=Math.hypot(dx,dz),n=Math.max(2,Math.ceil(len/5));
    for(const lane of [0,3,-3,s.width/2-.3,-s.width/2+.3]){
      for(let i=0;i<=n;i++){
        const t=i/n,x=s.ax+dx*t-dz/len*lane,z=s.az+dz*t+dx/len*lane,y=s.ay+(s.by-s.ay)*t;
        near(A.surfaceAt(x,z,y),y,.001);
        // Exact deck support and driven continuity are separate tests. At a
        // ramp/ground convergence a numeric hint alone cannot infer the route.
        count++;
      }
    }
  }
  assert.ok(count>350000,`broad physical coverage: ${count} samples`);
});

test('Measured unequal-tier cuts persist; all surviving roads except the two repaired approaches match the release',()=>{
  const retired=['desert-arterial','east-local','east-flyover','east-interchange'];
  // New at-grade intersections split old children; compare each original raw
  // centreline envelope, not the incidental .j count. Width/kind/XYZ stay exact.
  const unaffected=rs=>{
    const groups=new Map();
    for(const s of rs.filter(s=>!s.urban&&!retired.includes(s.route)&&s.route!=='sea-bridge-mainland-approach'&&!(s.route==='beach-bay-bridge'&&s.ax===0&&s.bx===0&&Math.max(s.az,s.bz)<=700))){
      const id=s.id.replace(/\.\d+$/,'');if(!groups.has(id))groups.set(id,[id,s.ax,s.az,s.ay,s.bx,s.bz,s.by,s.width,s.kind]);
      else groups.get(id).splice(4,3,s.bx,s.bz,s.by);
    }return [...groups.values()];
  };
  assert.deepEqual(unaffected(A.ROADS),unaffected(B.ROADS));
  for(const site of gradeSites){
    const q=routeAt(site.route,site.x,site.z);
    let previous=null,maxJump=0,baselineJump=0,old=null;
    for(let distance=-2;distance<=2;distance+=.1){
      const x=site.x+q.dx*distance,z=site.z+q.dz*distance,g=A.groundAt(x,z),b=B.groundAt(x,z),road=routeAt(site.route,x,z);
      assert.ok(g<=road.y+.01,`${site.route} lower pavement is not buried by another embankment`);
      if(previous!==null)maxJump=Math.max(maxJump,Math.abs(g-previous));
      if(old!==null)baselineJump=Math.max(baselineJump,Math.abs(b-old));
      previous=g;old=b;
    }
    assert.ok(baselineJump>8,`${site.route} independently reproduces baseline terrain wall (${baselineJump}m)`);
    assert.ok(maxJump<.05,`${site.route} repaired grade increments: ${maxJump}m per .1m`);
  }
});

test('Mountain, trail shoulders, launch cut, old-save sampler and established local street datum remain exact',()=>{
  near(A.groundAt(2400,-4950),1200);near(A.surfaceAt(2400,-5020,1200),1200);
  assert.ok(A.groundAt(2400,-5080)<1100,'intentional launch drop remains');
  for(const s of A.ROADS.filter(s=>s.route==='chiliad-ascent')){
    const dx=s.bx-s.ax,dz=s.bz-s.az,len=Math.hypot(dx,dz);
    for(const t of [0,.5,1])for(const lane of [0,-5.2,5.2,20]){
      const x=s.ax+dx*t-dz/len*lane,z=s.az+dz*t+dx/len*lane;
      near(A.groundAt(x,z),B.groundAt(x,z),0);
    }
  }
  for(let x=2250;x<=2550;x+=10)for(let z=-5350;z<=-4800;z+=10)near(A.groundAt(x,z),B.groundAt(x,z),0);
  for(let x=-7000;x<=7000;x+=173)for(let z=-7000;z<=7000;z+=179)near(A.legacyGroundAt(x,z),B.legacyGroundAt(x,z),0);
  const s=A.ROADS.find(s=>s.route==='desert-street0');near(A.groundAt((s.ax+s.bx)/2,(s.az+s.bz)/2),s.ay);
  near(A.surfaceAt(-1000,1000,24),24);
  const beneath=A.groundAt(-1000,1000);near(A.surfaceAt(-1000,1000,beneath),beneath);
  near(A.surfaceAt(1500,-800,38),A.groundAt(1500,-800));
});

function harness(){
  const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(64,1,.12,5000);
  const world={bounds:A.HALF_BOUND,solids:[],groundAt:A.groundAt,surfaceAt:A.surfaceAt,onWater:A.isWater,ensureAt(){},querySolids(){return [];}};
  const g={pos:new THREE.Vector3(),hero:0,hp:100,notify(){},sfx(){},damage(){}};
  const motion=makeMotion(scene,camera,world,g);
  const physics=makeTrafficPhysics(scene,world,g,{collisionCars:()=>g.vehicle?[g.vehicle]:[],reconcile:()=>motion.reconcile()},{collisionCars:()=>[]});
  function board(route,x,z,sign=1,lane=3,type='sport'){
    const q=routeAt(route,x,z),state=motion.state(),v=state.vehicles.find(v=>v.type===type);
    const yaw=Math.atan2(-q.dx*sign,-q.dz*sign),pos=[q.x-q.dz*lane,q.y,q.z+q.dx*lane];
    Object.assign(v,{pos,yaw,vel:[q.dx*sign*20,0,q.dz*sign*20],speed:20,ai:false,protected:true});
    Object.assign(state.heroes[0],{pos:pos.slice(),vehicle:v.id,vel:[0,0,0],falling:0,parachute:false});
    motion.restore(state,'1.3.0');return g.vehicle;
  }
  const tick=()=>{physics.before();motion.update(.05,.05,0,{z:1});physics.step(.05,.05);};
  return {g,motion,board,tick};
}

test('Actual controlled cars and tank drive both directions over buried-road seams with the real motion and CCD solver',()=>{
  const h=harness();
  for(const site of gradeSites)for(const sign of [-1,1]){
    const q=routeAt(site.route,site.x,site.z),v=h.board(site.route,site.x-q.dx*sign*12,site.z-q.dz*sign*12,sign,3,sign===1?'sport':'tank');
    const start=v.pos.clone();let maxError=0;
    for(let i=0;i<30;i++){h.tick();const road=routeAt(site.route,v.pos.x,v.pos.z);maxError=Math.max(maxError,Math.abs(v.pos.y-road.y));}
    assert.ok(v.pos.distanceTo(start)>20,`${site.route} actual ${v.type} crosses the measured seam`);
    assert.ok(maxError<.3,`${site.route} actual ${v.type} tier error ${maxError}`);
  }
});

test('Actual cars retain road support through every ring tunnel portal and both ocean bridge abutments',()=>{
  const h=harness(),ring=A.ROADS.filter(s=>s.route==='ring');
  const portals=[];
  for(let i=0;i<ring.length;i++){
    const a=ring[i],b=ring[(i+1)%ring.length];
    if((a.kind==='tunnel')!==(b.kind==='tunnel'))portals.push({x:a.bx,z:a.bz});
  }
  assert.ok(portals.length>=2,'real tunnel entry and exit transitions');
  for(const site of portals)for(const sign of [-1,1]){
    const q=routeAt('ring',site.x,site.z),v=h.board('ring',site.x-q.dx*sign*10,site.z-q.dz*sign*10,sign);
    const start=v.pos.clone();for(let i=0;i<25;i++){h.tick();near(v.pos.y,40,.05);}
    assert.ok(v.pos.distanceTo(start)>20,'portal is traversed, not merely sampled');
  }
  for(const x of [-16800,-4800])for(const sign of [-1,1]){
    const v=h.board('pacific-sea-bridge',x-sign*10,10500,sign),start=v.pos.clone();
    // End projection clamps: put the car on the contiguous straight approach.
    v.pos.x=x-sign*10;v.pos.y=65;h.g.pos.copy(v.pos);
    for(let i=0;i<25;i++){h.tick();near(v.pos.y,65,.1);}
    assert.ok(Math.abs(v.pos.x-(x-sign*10))>20,'actual abutment crossing is not water-blocked');
    assert.ok(v.pos.distanceTo(start)>10);
  }
});

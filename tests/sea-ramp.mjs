import assert from 'node:assert/strict';
import test from 'node:test';
import {execFileSync} from 'node:child_process';
import * as THREE from 'three';
import * as A from '../src/atlas.js';
import {makeRoadRibbons,triangleHeight} from '../src/road-mesh.js';
import {makeMotion} from '../src/motion.js';
import {makeTrafficPhysics} from '../src/traffic-physics.js';

const ramp=A.ROADS.filter(r=>r.route==='sea-bridge-mainland-approach');
const near=(a,b,e=1e-6)=>assert.ok(Math.abs(a-b)<=e,`${a} != ${b} (tolerance ${e})`);
const point=(r,t,lane=0)=>{
  const len=Math.hypot(r.dx,r.dz);
  return {x:r.ax+t*r.dx-r.dz/len*lane,y:r.ay+t*r.dy,z:r.az+t*r.dz+r.dx/len*lane};
};
const signature=r=>[r.id,r.route,r.ax,r.az,r.ay,r.bx,r.bz,r.by,r.width,r.kind];

// v1.3.1 is an independent release oracle, not the repaired terrain itself.
const baselineSource=execFileSync('git',['show','v1.3.1:src/atlas.js'],{cwd:new URL('..',import.meta.url),encoding:'utf8'});
const B=await import(`data:text/javascript;base64,${Buffer.from(baselineSource).toString('base64')}`);

test('One direct mainland ramp replaces the old plateau; all unrelated roads and IDs stay exact',()=>{
  const cityLeadIn=r=>r.route==='beach-bay-bridge'&&r.ax===0&&r.bx===0&&Math.min(r.az,r.bz)>=0&&Math.max(r.az,r.bz)<=700;
  const retired=['desert-arterial','east-local','east-flyover','east-interchange'];
  const unchanged=r=>!r.urban&&!retired.includes(r.route)&&!cityLeadIn(r)&&r.route!=='sea-bridge-mainland-approach';
  const raw=roads=>{const map=new Map();for(const r of roads.filter(unchanged)){
    const id=r.id.replace(/\.\d+$/,'');if(!map.has(id))map.set(id,[id,r.route,r.ax,r.az,r.ay,r.bx,r.bz,r.by,r.width,r.kind]);
    else map.get(id).splice(5,3,r.bx,r.bz,r.by);
  }return [...map.values()];};
  assert.deepEqual(raw(A.ROADS),raw(B.ROADS),'original raw XYZ/width/kind/route retained; urban nodes only subdivide segments');
  assert.deepEqual(A.SEA_BRIDGE_ENDPOINTS,B.SEA_BRIDGE_ENDPOINTS);
  near(A.ROADS.filter(r=>r.route===A.SEA_BRIDGE_ROUTE).reduce((sum,r)=>sum+Math.hypot(r.dx,r.dz),0),12000);
  const poi=A.POIS.find(p=>p.id==='sea-bridge-ramp');
  assert.equal(poi.name,'跨海大橋上橋匝道');
  assert.deepEqual([poi.x,poi.z],[-3500,9250]);
  assert.ok(A.SEA_BRIDGE_RAMP.length<2000,'short actual approach, not a second motorway');
  const oldEntry=B.nearestRoad(-3500,10500);
  assert.ok(oldEntry.y>65,'old highway pad was above the bridge');
  near(ramp[0].ay,B.groundAt(-3500,9250));
  assert.ok(ramp[0].ay<45,'entrance uses real low public road');
  for(let i=0;i<ramp.length;i++){
    const r=ramp[i];assert.equal(r.kind,'ramp');assert.equal(r.width,28);
    if(i){near(r.ax,ramp[i-1].bx);near(r.az,ramp[i-1].bz);near(r.ay,ramp[i-1].by);}
  }
  const end=ramp.at(-1);near(end.bx,-4800);near(end.bz,10500);near(end.by,65);
  assert.ok(!A.ROADS.some(r=>r.route.includes('mainland')&&r.route!=='sea-bridge-mainland-approach'),'no branching duplicate approaches');
});

test('The distant sea bridge and its entire mainland approach are identical to published v1.3.2',async()=>{
  const source=execFileSync('git',['show','v1.3.2:src/atlas.js'],{cwd:new URL('..',import.meta.url),encoding:'utf8'});
  const previous=await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
  const sea=r=>[A.SEA_BRIDGE_ROUTE,'sea-bridge-mainland-approach'].includes(r.route);
  assert.deepEqual(A.ROADS.filter(sea).map(signature),previous.ROADS.filter(sea).map(signature));
});

test('Level 100m lead-in, gently eased climb and aligned level deck seam have no grade jumps',()=>{
  let distance=0,previousGrade=0,maxGrade=0;
  for(const r of ramp){
    const len=Math.hypot(r.dx,r.dz),grade=r.dy/len;
    assert.ok(grade>=-1e-9,'monotonic climb');
    assert.ok(grade<.04,'maximum grade below 4%');
    assert.ok(Math.abs(grade-previousGrade)<.004,'no sharp vertical hinge');
    if(distance+len<=100+1e-6)near(r.ay,r.by);
    distance+=len;previousGrade=grade;maxGrade=Math.max(maxGrade,grade);
  }
  near(distance,A.SEA_BRIDGE_RAMP.length);
  assert.ok(maxGrade>.02,'real measurable climb');
  const end=ramp.at(-1);near(end.az,10500);near(end.bz,10500);near(end.ay,65);near(end.by,65);
  console.log(`Ramp ${distance.toFixed(2)}m; maximum grade ${(maxGrade*100).toFixed(3)}%; ground entrance Y${ramp[0].ay.toFixed(3)}`);
});

test('Dense center, both lanes and pavement edges match physical and rendered road heights without terrain penetration',()=>{
  const ribbons=makeRoadRibbons(A.ROADS);
  let count=0;
  for(const r of ramp){
    const n=Math.max(2,Math.ceil(Math.hypot(r.dx,r.dz)/2)),ribbon=ribbons.get(r);
    for(let i=0;i<=n;i++)for(const lane of [0,-3,3,-12,12]){
      const q=point(r,i/n,lane);
      near(A.surfaceAt(q.x,q.z,q.y),q.y,.001);
      assert.ok(A.groundAt(q.x,q.z)<=q.y+.002,`terrain does not bury ramp at ${q.x},${q.z}`);
      // Away from a miter, the asphalt triangle plane and wheels share Y.
      if(i>0&&i<n)for(const tri of ribbon.triangles)near(triangleHeight(tri,q.x,q.z),q.y,.003);
      count++;
    }
  }
  assert.ok(count>4000);
  for(const x of [-4801,-4800,-4799])for(const z of [10497,10500,10503])near(A.surfaceAt(x,z,65),65,.001);
});

test('Actual public-road lead-in, city and island remain connected through the single entrance',()=>{
  const goal={x:-5000,y:65,z:10500};
  for(const from of [{x:-3500,z:9125},{x:0,y:.18,z:0},{x:-3500,z:10500}]){
    const route=A.routeBetween(from,goal);assert.ok(route.length>10);
    assert.ok(route.some(p=>Math.abs(p.x+3500)<.001&&Math.abs(p.z-9250)<.001),'navigation passes actual entrance');
    for(let i=1;i<route.length;i++){
      const a=route[i-1],b=route[i],len=Math.hypot(b.x-a.x,b.z-a.z);
      assert.ok(Math.abs(b.y-a.y)<=len*.14+.01,'no graph height teleport');
    }
  }
  assert.ok(A.routeBetween({x:0,z:0},A.POIS.find(p=>p.id==='island-lighthouse')).length>20);
  near(A.surfaceAt(-1000,1000,24),24);
  near(A.surfaceAt(-1000,1000,A.groundAt(-1000,1000)),A.groundAt(-1000,1000));
  near(A.surfaceAt(1500,-800,18),A.groundAt(1500,-800));near(A.surfaceAt(1500,-800,38),A.groundAt(1500,-800));
  near(A.groundAt(2400,-4950),1200);
});

function driveHarness(){
  const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(64,1,.12,5000);
  const world={bounds:A.HALF_BOUND,solids:[],groundAt:A.groundAt,surfaceAt:A.surfaceAt,onWater:A.isWater,ensureAt(){},querySolids(){return [];}};
  const g={pos:new THREE.Vector3(),hero:0,hp:100,notify(){},sfx(){},damage(){}};
  const motion=makeMotion(scene,camera,world,g);
  const physics=makeTrafficPhysics(scene,world,g,{collisionCars:()=>g.vehicle?[g.vehicle]:[],reconcile:()=>motion.reconcile()},{collisionCars:()=>[]});
  const board=(q,yaw,type='sport')=>{
    const state=motion.state(),car=state.vehicles.find(v=>v.type===type),pos=[q.x,q.y,q.z];
    Object.assign(car,{pos,yaw,vel:[0,0,0],speed:0,ai:false,protected:true});
    Object.assign(state.heroes[0],{pos:pos.slice(),vehicle:car.id,vel:[0,0,0],falling:0,parachute:false});
    motion.restore(state,'1.3.1');return g.vehicle;
  };
  const tick=(input,clock=0)=>{physics.before();motion.update(.05,.05,clock,input);physics.step(.05,.05);};
  return {g,motion,physics,board,tick};
}
const wrap=x=>Math.atan2(Math.sin(x),Math.cos(x));
function projection(a,b,q){
  const dx=b.x-a.x,dz=b.z-a.z,len=Math.hypot(dx,dz),t=Math.max(0,Math.min(1,((q.x-a.x)*dx+(q.z-a.z)*dz)/(len*len)));
  return {t,len,distance:Math.hypot(q.x-a.x-t*dx,q.z-a.z-t*dz),x:a.x+t*dx,z:a.z+t*dz,y:a.y+t*(b.y-a.y)};
}

test('Actual makeMotion + CCD drives from existing ground street, around entry turn, up full ramp and over sea seam without teleport',()=>{
  const h=driveHarness(),start={x:-3500,z:9125,y:B.groundAt(-3500,9125)},finish={x:-5050,y:65,z:10500};
  const path=A.routeBetween(start,finish),car=h.board(start,Math.PI);
  let edge=0,maxError=0,maxSupportError=0,maxLateral=0,climbed=false,finishReached=false;
  for(let i=0;i<2200;i++){
    let q=projection(path[edge],path[edge+1],car.pos);
    while(edge<path.length-2){const next=projection(path[edge+1],path[edge+2],car.pos);if(next.distance>=q.distance)break;edge++;q=next;}
    let remaining=24,index=edge,aim=q;
    const available=(1-q.t)*q.len;
    if(remaining<=available){const t=q.t+remaining/q.len;aim={x:path[edge].x+t*(path[edge+1].x-path[edge].x),z:path[edge].z+t*(path[edge+1].z-path[edge].z)};}
    else{
      remaining-=available;index++;
      while(index<path.length-1){const a=path[index],b=path[index+1],len=Math.hypot(b.x-a.x,b.z-a.z);if(remaining<=len){aim={x:a.x+(b.x-a.x)*remaining/len,z:a.z+(b.z-a.z)*remaining/len};break;}remaining-=len;index++;aim=b;}
    }
    const target=Math.atan2(-(aim.x-car.pos.x),-(aim.z-car.pos.z));
    const steering=Math.max(-1,Math.min(1,wrap(car.yaw-target)*2.5));
    const before=car.pos.clone();h.tick({z:car.speed>22?0:.35,x:steering},i*.05);
    assert.ok(car.pos.distanceTo(before)<3,'no instantaneous seam teleport');
    q=projection(path[edge],path[edge+1],car.pos);
    maxError=Math.max(maxError,Math.abs(car.pos.y-q.y));maxLateral=Math.max(maxLateral,q.distance);
    const supportError=Math.abs(A.surfaceAt(car.pos.x,car.pos.z,car.pos.y)-car.pos.y);
    maxSupportError=Math.max(maxSupportError,supportError);
    assert.ok(supportError<.001,'actual wheels match the supported asphalt tier');
    assert.ok(q.distance<12,'stays within actual pavement');
    assert.ok(Math.abs(car.pos.y-q.y)<.6,'maintains physical road support throughout entry and slope');
    if(car.pos.y>60&&car.pos.x<-4200)climbed=true;
    if(car.pos.x<-5020){finishReached=true;break;}
  }
  assert.ok(finishReached,'car actually completes public ground lead-in and the full ~1.9km approach');
  assert.ok(climbed);near(car.pos.y,65,.05);assert.ok(A.isWater(car.pos.x,car.pos.z));
  console.log(`Actual drive completed: ${car.pos.toArray().map(n=>n.toFixed(3))}; wheel support error ${maxSupportError.toFixed(6)}m; route projection error ${maxError.toFixed(3)}m; lateral ${maxLateral.toFixed(3)}m`);
});

test('Actual car and tank traverse upper physical seam both ways on both lanes',()=>{
  const h=driveHarness();
  for(const direction of [-1,1])for(const lane of [-3,3]){
    const q={x:-4800-direction*20,y:65,z:10500+lane},car=h.board(q,direction===1?-Math.PI/2:Math.PI/2,direction===1?'tank':'sport');
    for(let i=0;i<100;i++){h.tick({z:1},i*.05);near(car.pos.y,65,.1);}
    assert.ok((car.pos.x-q.x)*direction>30,'physically drives across bridge/ramp seam');
  }
});

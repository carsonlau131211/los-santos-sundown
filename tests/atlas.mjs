import test from 'node:test';
import assert from 'node:assert/strict';
import * as A from '../src/atlas.js';
const near=(a,b,epsilon=1e-6)=>assert.ok(Math.abs(a-b)<=epsilon,`${a} ≉ ${b}`);
const dist=(a,b)=>Math.hypot(a.x-b.x,a.z-b.z);
const length=route=>route.slice(1).reduce((s,p,i)=>s+Math.hypot(p.x-route[i].x,p.z-route[i].z,p.y-route[i].y),0);
const nodeKey=(x,y,z)=>`${Math.round(x*1000)},${Math.round(y*1000)},${Math.round(z*1000)}`;

test('six exact district centers and named legacy services',()=>{
  assert.deepEqual(A.ZONES.map(z=>[z.id,z.x,z.z]),[['downtown',0,0],['hills',-1650,-2450],['beach',-4750,1000],['airport',-2800,4300],['desert',3650,-1800],['chiliad',2400,-4950]]);
  for(const z of A.ZONES)assert.equal(A.regionAt(z.x,z.z),z);
  const bank=A.POIS.find(p=>p.id==='bank'),store=A.POIS.find(p=>p.id==='store'),garage=A.POIS.find(p=>p.id==='garage');
  assert.deepEqual([bank.x,bank.z,store.x,store.z,garage.x,garage.z],[9,-22,-57,28,57,71]);
  assert.equal(store.name,'武裝國度槍店');assert.equal(garage.name,'洛聖都改車王');
  assert.equal(A.regionAt(4300,3300).id,'desert');
  assert.equal(A.regionAt(3790,-1660).id,'desert');
});

test('legacy ±360 square is exactly flat with unchanged ocean cutoff',()=>{
  for(let x=-360;x<=360;x+=15)for(let z=-360;z<=360;z+=15){assert.equal(A.groundAt(x,z),.18);assert.equal(A.isWater(x,z),x< -184);}
  assert.equal(A.isWater(-184,0),false);assert.equal(A.isWater(-184.001,0),true);
  for(const z of [-360,0,360])near(A.coastAt(z),-184);
  assert.ok(A.coastAt(1000)<-4900);assert.ok(A.isWater(-5210,1200));assert.equal(A.isWater(-4750,1000),false);
});

test('coastline and inland terrain transitions are continuous',()=>{
  for(const z of [-1000,-360,360,1000])near(A.coastAt(z-.001),A.coastAt(z+.001),.02);
  for(const [x,z] of [[-360,0],[-183,360],[-350,360],[361,0],[0,361],[-1650,-2900],[3650,-2250],[-3650,4400],[-1950,4400]]){
    near(A.groundAt(x-.001,z),A.groundAt(x+.001,z),.2);
    near(A.groundAt(x,z-.001),A.groundAt(x,z+.001),.2);
  }
  const coast=A.coastAt(2100);near(A.groundAt(coast-.001,2100),A.groundAt(coast+.001,2100),.002);
});

test('all roads are finite straight shared segments inside the world',()=>{
  assert.ok(A.ROADS.length>4000&&A.ROADS.length<4500,'84 urban routes stay within the expanded segment budget');
  const ids=new Set();for(const s of A.ROADS){assert.ok(!ids.has(s.id));ids.add(s.id);for(const k of ['ax','az','ay','bx','bz','by','width'])assert.ok(Number.isFinite(s[k]));assert.ok(s.width>0);assert.ok(Math.hypot(s.bx-s.ax,s.bz-s.az)>.00001);for(const k of ['ax','az','bx','bz'])assert.ok(Math.abs(s[k])<=A.HALF_BOUND);}
  const local=A.roadsIn(-400,-400,400,400);assert.ok(local.length>80);for(const s of local)assert.ok(A.ROADS.includes(s));
  assert.deepEqual(A.roadsIn(400,400,-400,-400),local);
  assert.equal(A.roadsIn(7400,7400,7450,7450).length,0);
});

test('entire endpoint graph is one connected accessible component',()=>{
  const graph=new Map();
  for(const s of A.ROADS){const a=nodeKey(s.ax,s.ay,s.az),b=nodeKey(s.bx,s.by,s.bz);if(!graph.has(a))graph.set(a,[]);if(!graph.has(b))graph.set(b,[]);graph.get(a).push(b);graph.get(b).push(a);}
  const seen=new Set(),queue=[graph.keys().next().value];seen.add(queue[0]);
  for(let i=0;i<queue.length;i++)for(const b of graph.get(queue[i]))if(!seen.has(b)){seen.add(b);queue.push(b);}
  assert.equal(seen.size,graph.size,`${graph.size-seen.size} disconnected nodes`);
});

test('roads have workable grades, real tops, and level runway pavement',()=>{
  for(const s of A.ROADS){const grade=Math.abs(s.by-s.ay)/Math.hypot(s.bx-s.ax,s.bz-s.az);assert.ok(grade<=.13,`${s.route} grade ${grade}`);}
  for(const r of A.RUNWAYS)for(let t=0;t<=1;t+=.05){const x=r.ax+(r.bx-r.ax)*t,z=r.az+(r.bz-r.az)*t;near(A.surfaceAt(x,z,r.y),r.y);near(A.groundAt(x,z),r.y);assert.equal(A.isWater(x,z),false);}
});

test('summit is an actual 1200m launch platform with winding accessible ascent',()=>{
  near(A.groundAt(2400,-4950),1200);near(A.surfaceAt(2400,-4950),1200);
  const trail=A.ROADS.filter(s=>s.route==='chiliad-ascent');assert.ok(trail.length>=240);
  const total=trail.reduce((sum,s)=>sum+Math.hypot(s.bx-s.ax,s.bz-s.az),0);assert.ok(total>16000&&total<23000);
  const route=A.routeBetween(A.ZONES[4],A.ZONES[5]);assert.ok(route.length>200);near(route.at(-1).y,1200);assert.ok(length(route)>16000);
});

test('outer belt is a closed 33–38km lap taking 6–8 minutes',()=>{
  assert.ok(A.RING_LENGTH>=33000&&A.RING_LENGTH<=38000);
  assert.ok(A.RING_SPEED>=82&&A.RING_SPEED<=94);
  const time=A.RING_LENGTH/A.RING_SPEED/60;assert.ok(time>=6&&time<=8);
  const ring=A.ROADS.filter(s=>s.route==='ring');near(ring.reduce((n,s)=>n+Math.hypot(s.bx-s.ax,s.bz-s.az),0),A.RING_LENGTH,.01);
  assert.ok(ring.some(s=>s.kind==='tunnel'));assert.ok(ring.some(s=>s.kind==='bridge'));assert.ok(A.ROADS.some(s=>s.kind==='ramp'));
});

test('finite hints respect underpasses; a mere crossing does not connect levels',()=>{
  const beneath=A.groundAt(-1000,1000);
  near(A.surfaceAt(-1000,1000,beneath),beneath);near(A.surfaceAt(-1000,1000,24),24);near(A.surfaceAt(-1000,1000),24);
  near(A.nearestRoad(-1000,1000,24).y,24);
  const route=A.routeBetween({x:0,z:420,y:.18},{x:-1000,z:1000,y:24});assert.ok(route.length>=6);assert.ok(length(route)>900);near(route[0].y,.18);near(route.at(-1).y,24);
  for(let i=1;i<route.length;i++)assert.ok(Math.hypot(route[i].x-route[i-1].x,route[i].z-route[i-1].z)>0,'no vertical teleport');
  const tunnel=A.ROADS.find(s=>s.route==='ring'&&s.kind==='tunnel'),x=(tunnel.ax+tunnel.bx)/2,z=(tunnel.az+tunnel.bz)/2;
  assert.ok(A.groundAt(x,z)>65);near(A.surfaceAt(x,z,40),40);assert.ok(A.surfaceAt(x,z)>40);
});

test('all district pairs and every landmark have routes, access, and valid endpoint heights',()=>{
  for(const a of A.ZONES)for(const b of A.ZONES){const r=A.routeBetween(a,b);assert.ok(r.length>0,`${a.id} to ${b.id}`);assert.ok(dist(r[0],a)<1);assert.ok(dist(r.at(-1),b)<1);}
  for(const p of A.POIS){const r=A.routeBetween(A.ZONES[0],p);assert.ok(r.length,`route ${p.id}`);assert.ok(dist(r.at(-1),p)<25,`access ${p.id}`);for(const q of r)assert.ok(Number.isFinite(q.y));}
});

test('specialist vehicle spawns and boarding stops are coherent',()=>{
  assert.deepEqual(new Set(A.SPAWNS.map(s=>s.type)),new Set(['airliner','stunt','tank','heli','boat']));
  for(const s of A.SPAWNS){const poi=A.POIS.find(p=>p.id===s.id);assert.ok(poi);assert.ok(dist(poi,s)<=8,`boarding distance ${s.id}`);assert.ok(A.routeBetween(A.ZONES[0],poi).length);if(s.type==='boat'){assert.ok(A.isWater(s.x,s.z));near(s.y,A.WATER_LEVEL);}else{assert.equal(A.isWater(s.x,s.z),false);near(A.surfaceAt(s.x,s.z,s.y),s.y,s.type==='heli'?.7:.6);}}
});

test('nearby road shoulders are smoothly graded and atlas results deterministic',()=>{
  const s=A.ROADS.find(s=>s.route==='desert-street0');const x=(s.ax+s.bx)/2,z=(s.az+s.bz)/2;
  near(A.groundAt(x,z),s.ay);near(A.groundAt(x,z+s.width/2),s.ay);
  assert.deepEqual(A.nearestRoad(22,42),A.nearestRoad(22,42));
  assert.deepEqual(A.routeBetween(A.ZONES[1],A.ZONES[4]),A.routeBetween(A.ZONES[1],A.ZONES[4]));
});

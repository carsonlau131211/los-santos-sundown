import test from 'node:test';
import assert from 'node:assert/strict';
import {performance} from 'node:perf_hooks';
import * as A from '../src/atlas.js';
const near=(a,b,e=1e-6)=>assert.ok(Math.abs(a-b)<=e,`${a} != ${b}`);
const distance=(a,b)=>Math.hypot(a.x-b.x,a.z-b.z);
const length=r=>r.slice(1).reduce((n,p,i)=>n+Math.hypot(p.x-r[i].x,p.z-r[i].z,p.y-r[i].y),0);
const segments=id=>A.ROADS.filter(s=>s.route===id);

test('50,000 metre bounds use exactly fifty 1km grid cells, with center cell 25',()=>{
  assert.equal(A.WORLD_SIZE,50000);assert.equal(A.HALF_BOUND,25000);
  assert.equal(A.CHUNK_METRES,1000);assert.equal(A.GRID_COUNT,50);
  assert.deepEqual(A.gridAt(0,0),{x:25,z:25});
  assert.deepEqual(A.gridAt(-25000,-25000),{x:0,z:0});
  assert.deepEqual(A.gridAt(25000,25000),{x:49,z:49});
  assert.deepEqual(A.gridAt(-90000,90000),{x:0,z:49});
  for(let x=0;x<50;x++)for(let z=0;z<50;z++){
    assert.deepEqual(A.gridAt(-25000+x*1000+500,-25000+z*1000+500),{x,z});
  }
  assert.deepEqual(A.gridAt(-.001,-.001),{x:24,z:24});
  assert.deepEqual(A.gridAt(999.999,1000),{x:25,z:26});
});

test('all six original sites, airstrips, boarding coordinates and belt remain unscaled',()=>{
  assert.deepEqual(A.ZONES.map(({x,z})=>[x,z]),[[0,0],[-1650,-2450],[-4750,1000],[-2800,4300],[3650,-1800],[2400,-4950]]);
  assert.deepEqual(A.RUNWAYS.map(({ax,az,bx,bz,y,width})=>[ax,az,bx,bz,y,width]),[
    [-2800,3150,-2800,5650,8.18,80],[-3150,3250,-3150,5450,8.18,65],[4600,2750,4600,3850,22.18,55]
  ]);
  assert.deepEqual(A.SPAWNS.map(({x,y,z})=>[x,y,z]),[
    [-2800,8.7,5050],[-3150,8.7,4650],[4300,22.65,3300],[4420,22.8,3300],[-5216,A.WATER_LEVEL,1204]
  ]);
  for(const s of segments('ring'))for(const [x,z,y] of [[s.ax,s.az,s.ay],[s.bx,s.bz,s.by]]){
    near(y,40);
    // Split segment endpoints lie on chords, within 0.04% of the original ellipse.
    near(((x-200)/5500)**2+((z+200)/5400)**2,1,.0004);
  }
  assert.ok(A.RING_LENGTH>33000&&A.RING_LENGTH<38000);
});

test('legacy shore function is identical throughout the old 15km square',()=>{
  const smooth=v=>{v=Math.max(0,Math.min(1,v));return v*v*(3-2*v);};
  for(let z=-7500;z<=7500;z+=25){
    const t=smooth((Math.abs(z)-360)/640);
    const coast=-184+(-5120+95*Math.sin(z/1100)+55*Math.sin(z/430)+184)*t;
    near(A.coastAt(z),coast);
    assert.equal(A.isWater(coast-1,z),true);assert.equal(A.isWater(coast+1,z),false);
  }
});

test('Pacific sea bridge is one contiguous true 12km elevated water crossing',()=>{
  assert.equal(A.SEA_BRIDGE_LENGTH,12000);assert.equal(A.SEA_BRIDGE_HEIGHT,65);
  assert.equal(A.SEA_BRIDGE_WIDTH,32);assert.equal(A.SEA_BRIDGE_ROUTE,'pacific-sea-bridge');
  const {west,east}=A.SEA_BRIDGE_ENDPOINTS;
  assert.deepEqual(west,{x:-16800,z:10500,y:65});assert.deepEqual(east,{x:-4800,z:10500,y:65});
  near(distance(west,east),12000);
  const bridge=segments(A.SEA_BRIDGE_ROUTE).sort((a,b)=>a.ax-b.ax);
  assert.ok(bridge.length>=60);near(bridge[0].ax,west.x);near(bridge.at(-1).bx,east.x);
  near(bridge.reduce((n,s)=>n+Math.hypot(s.bx-s.ax,s.bz-s.az),0),12000);
  for(let i=0;i<bridge.length;i++){
    const s=bridge[i];assert.equal(s.kind,'bridge');assert.equal(s.width,32);
    near(s.az,10500);near(s.bz,10500);near(s.ay,65);near(s.by,65);
    if(i){near(bridge[i-1].bx,s.ax);near(bridge[i-1].by,s.ay);}
  }
  for(let x=west.x+1;x<east.x;x+=25){
    assert.equal(A.isWater(x,10500),true,`sea span at ${x}`);
    assert.ok(A.groundAt(x,10500)<A.WATER_LEVEL,`seabed not deck at ${x}`);
    near(A.surfaceAt(x,10500,65),65);near(A.surfaceAt(x,10500),65);
  }
  assert.equal(A.isWater(-16801,10500),false);assert.equal(A.isWater(-4799,10500),false);
  const r=A.routeBetween(west,east);near(length(r),12000,.01);
  assert.ok(r.every(p=>Math.abs(p.z-10500)<.001&&p.y===65));
  for(const side of ['west','east']){
    const p=A.POIS.find(p=>p.id===`sea-bridge-${side}`);assert.ok(p);near(distance(p,A.SEA_BRIDGE_ENDPOINTS[side]),0);
  }
});

test('new western island is dry, connected and not a rescaled old beach',()=>{
  assert.equal(A.isWater(-19300,10500),false);
  assert.equal(A.isWater(-19300,14500),false);
  assert.equal(A.isWater(-19300,6500),false);
  assert.equal(A.isWater(-23000,10500),true);
  for(const id of ['island-lighthouse','island-north','island-south']){
    const p=A.POIS.find(p=>p.id===id);assert.ok(p);
    assert.ok(A.groundAt(p.x,p.z)>A.WATER_LEVEL);assert.equal(A.regionAt(p.x,p.z).id,'beach');
    const r=A.routeBetween(A.ZONES[0],p);assert.ok(r.length);assert.ok(length(r)>22000);
    assert.ok(r.some(p=>p.x<-5000&&p.x>-16000&&p.z===10500),'GPS traverses actual sea bridge');
  }
});

test('six districts extend into reachable outlying territories across most mainland',()=>{
  const ids=new Set(A.OUTLYING_SITES.map(p=>A.regionAt(p.x,p.z).id));
  assert.deepEqual(ids,new Set(['downtown','hills','beach','airport','desert','chiliad']));
  for(const p of A.OUTLYING_SITES){
    assert.ok(Math.max(Math.abs(p.x),Math.abs(p.z))>7500);
    assert.equal(A.isWater(p.x,p.z),false,p.id);assert.equal(A.regionAt(p.x,p.z).id,p.region);
    const r=A.routeBetween(A.ZONES[0],p);assert.ok(r.length>20,p.id);
    assert.ok(distance(r.at(-1),p)<1,p.id);assert.ok(length(r)>13000,p.id);
  }
  const extreme=A.OUTLYING_SITES;
  assert.ok(Math.max(...extreme.map(p=>p.x))-Math.min(...extreme.map(p=>p.x))>43000);
  assert.ok(Math.max(...extreme.map(p=>p.z))-Math.min(...extreme.map(p=>p.z))>45000);
});

test('actual new interstates run tens of kilometres, with dense terrain-aware paving',()=>{
  for(const id of ['east-interstate','northeast-interstate','north-interstate','redwood-interstate','east-south-interstate','south-coast-interstate']){
    const ss=segments(id);assert.ok(ss.length>100,id);
    const km=ss.reduce((n,s)=>n+Math.hypot(s.bx-s.ax,s.bz-s.az),0)/1000;
    assert.ok(km>15,`${id} only ${km}km`);
    for(const s of ss){
      const horizontal=Math.hypot(s.bx-s.ax,s.bz-s.az);
      assert.ok(horizontal<=130.001);assert.ok(Math.abs(s.by-s.ay)/horizontal<=.13,id);
      assert.equal(s.kind,'highway');assert.ok(s.width>=28);
      const x=(s.ax+s.bx)/2,z=(s.az+s.bz)/2;
      assert.equal(A.isWater(x,z),false,id);
      // Old district pavement wins where the new exit overlaps its unchanged grid.
      if(Math.max(Math.abs(x),Math.abs(z))>7500)near(A.groundAt(x,z),(s.ay+s.by)/2,.001);
    }
  }
});

test('same summit becomes a genuine 1200m highest terrain, with winding climb and jump drop',()=>{
  const summit=A.POIS.find(p=>p.id==='summit');assert.deepEqual([summit.x,summit.z],[2400,-4950]);
  assert.equal(A.SUMMIT_HEIGHT,1200);near(A.groundAt(2400,-4950),1200);near(A.surfaceAt(2400,-4950),1200);
  const ss=segments('chiliad-ascent');assert.ok(ss.length>=312);
  assert.ok(ss.reduce((n,s)=>n+Math.hypot(s.bx-s.ax,s.bz-s.az),0)>21000);
  for(const s of ss)assert.ok(Math.abs(s.by-s.ay)/Math.hypot(s.bx-s.ax,s.bz-s.az)<.13);
  near(A.surfaceAt(2400,-5036),1200);assert.ok(A.groundAt(2400,-5070)<1100);
  assert.ok(A.groundAt(2400,-4843)>1180,'original stair approach remains near crown');
  for(let x=-24500;x<=24500;x+=500)for(let z=-24500;z<=24500;z+=500){
    assert.ok(A.groundAt(x,z)<=1200.00001,`higher terrain at ${x},${z}`);
  }
});

test('FIB entry is safely beyond the unchanged legacy building core and joins existing streets',()=>{
  const p=A.POIS.find(p=>p.id==='fib');assert.ok(p);assert.deepEqual([p.x,p.z],[540,162]);
  assert.ok(p.x>360);assert.equal(A.isWater(p.x,p.z),false);
  const r=A.routeBetween({x:348,z:162,y:.18},p);near(length(r),192,.001);near(r.at(-1).y,.18);
  assert.ok(segments('fib-access').length>0);near(A.groundAt(p.x,p.z),.18);
});

test('long mainland/island GPS routes remain fast, connected and continuous without teleports',()=>{
  const t=performance.now();let count=0;
  for(const a of A.OUTLYING_SITES)for(const b of A.OUTLYING_SITES){
    const r=A.routeBetween(a,b);assert.ok(r.length,`${a.id} -> ${b.id}`);
    assert.ok(distance(r[0],a)<1);assert.ok(distance(r.at(-1),b)<1);
    for(let i=1;i<r.length;i++){
      const d=distance(r[i-1],r[i]);assert.ok(d<=200.01,'no graph teleport');
      assert.ok(Number.isFinite(r[i].y));assert.ok(Math.abs(r[i].y-r[i-1].y)<=.13*d+.001);
    }
    count++;
  }
  assert.equal(count,100);assert.ok(performance.now()-t<3000,'100 long-route queries under 3 seconds');
});

test('migration-only legacy ground preserves old summit, base fields and grounded saves',()=>{
  near(A.legacyGroundAt(2400,-4950),800);near(A.groundAt(2400,-4950),1200);
  for(let x=-360;x<=360;x+=20)for(let z=-360;z<=360;z+=20)near(A.legacyGroundAt(x,z),.18);
  for(const [x,z,y] of [[-1650,-2450,145.18],[-4750,1000,2.18],[3650,-1800,48.18],[-2800,4400,8.18],[4300,3300,22.18]]){
    near(A.legacyGroundAt(x,z),y);near(A.groundAt(x,z),y);
  }
  // Old north launch escarpment was already cut below its 800m deck.
  assert.ok(A.legacyGroundAt(2400,-5070)<700);
  // The legacy cone remains unchanged even where the new trail winds elsewhere.
  const x=2400,z=-6000,r=1050,t=(2200-r)/2115,oldCone=800*t*t*(3-2*t);
  near(A.legacyGroundAt(x,z),oldCone);
});

test('FIB entrance, forecourt and lobby share the access road level without rewriting legacy heights',()=>{
  for(const [x,z] of [[540,162],[565,162],[565,150],[565,130],[585,110]]){near(A.groundAt(x,z),.18);near(A.surfaceAt(x,z,.18),.18);}
  assert.ok(A.legacyGroundAt(565,130)>5);
});

test('both bridgeheads and mid-span belong to the coastal district, not the airport',()=>{
  for(const x of [-16800,-10800,-4800])assert.equal(A.regionAt(x,10500).id,'beach');
});

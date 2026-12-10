import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { makeWorld } from '../src/world.js';
import { ROADS, roadsIn, groundAt, surfaceAt } from '../src/atlas.js';
import { planGradeSpans, safeSpanFooting, SPAN_DEPTH, roadProjection } from '../src/grade-span.js';

const scene=new THREE.Scene(),world=makeWorld(scene);
const cases=[{x:-1309,z:-2027.3,route:'hills-street3'},{x:-1367.1,z:-2084.6,route:'hills-avenue2'}];
function spanMeshes(){const out=[];scene.traverse(o=>{if(o.userData.gradeSpan)out.push(o);});return out;}
function rays(x,y,z,dir,objects){scene.updateMatrixWorld(true);return new THREE.Raycaster(new THREE.Vector3(x,y,z),new THREE.Vector3(...dir)).intersectObjects(objects,true);}
function settle(x,z){let idle=0;for(let i=0;i<1600;i++){world.update(0,x,z,null,'low');const s=world.streamInfo();idle=!s.pending&&!s.detailPending&&!s.building?idle+1:0;if(idle>=3)return;}assert.fail('stream did not settle');}

test('the two reported floating streets have actual light concrete soffits, not lower asphalt',()=>{
  for(const c of cases){world.ensureAt(c.x,c.z);
    const hits=rays(c.x,130,c.z,[0,1,0],spanMeshes());
    assert.ok(hits.length,`missing constructed upper span ${c.route}`);
    assert.ok(Math.abs(hits[0].point.y-(145.18-SPAN_DEPTH))<.02);
    assert.ok(hits[0].point.y-groundAt(c.x,c.z)>20,'lower ground remains independently below');
    const material=hits[0].object.material;
    assert.ok(material.color.r>.45&&material.color.g>.45&&material.emissiveIntensity>=.3,'underside remains contrasted without direct light');
    const roads=[];scene.traverse(o=>{if(o.userData.roadSurface)roads.push(o);});
    const oldBottom=rays(c.x,130,c.z,[0,1,0],roads).filter(h=>Math.abs(h.point.y-145.03)<.02);
    assert.equal(oldBottom.length,0,'no duplicate paper-thin asphalt bottom above the concrete');
    assert.ok(rays(c.x,148,c.z,[0,-1,0],roads).some(h=>Math.abs(h.point.y-145.18)<.02),'upper asphalt was not moved');
  }
});

test('both fascia sides and parapets are actual geometry with edge-only collisions',()=>{
  for(const c of cases){world.ensureAt(c.x,c.z);const r=roadsIn(c.x-8,c.z-8,c.x+8,c.z+8).find(r=>r.route===c.route);
    const dx=r.bx-r.ax,dz=r.bz-r.az,len=Math.hypot(dx,dz),right=[dz/len,-dx/len],p=roadProjection(r,c.x,c.z);
    const t=((c.x-r.ax)*dx+(c.z-r.az)*dz)/(len*len),x=r.ax+dx*t,z=r.az+dz*t;
    for(const side of [-1,1]){
      const ox=x+right[0]*side*(r.width/2+2),oz=z+right[1]*side*(r.width/2+2);
      assert.ok(rays(ox,p.y-.8,oz,[-right[0]*side,0,-right[1]*side],spanMeshes()).length,'deep side fascia');
      const ex=x+right[0]*side*(r.width/2-.28),ez=z+right[1]*side*(r.width/2-.28);
      assert.ok(rays(ex,p.y+3,ez,[0,-1,0],spanMeshes()).some(h=>h.point.y>p.y+1),'raised parapet');
      assert.ok(world.querySolids(ex,ez,.1).some(s=>s.y>=p.y-.2&&s.y<p.y+1),'visible parapet has collision');
    }
    assert.ok(world.querySolids(x,z,2).every(s=>s.y+s.h<p.y||s.y>p.y+2),'center driving lanes remain open');
    const lower=surfaceAt(c.x,c.z,120);
    assert.ok(p.y-SPAN_DEPTH-lower>20,'lower layer clearance remains usable');
  }
  for(const [x,z]of [[-1370,-2035.72],[-1375.72,-2030]]){
    assert.ok(world.querySolids(x,z,1).every(s=>s.y+s.h<145.18||s.y>147),'same-level crossing lanes are not sealed by another span parapet');
  }
});

test('footings are real ground-anchored geometry only outside lower roads and shoulders',()=>{
  const upper={ax:2000,az:0,ay:40,bx:2200,bz:0,by:40,width:12,kind:'street',route:'upper'};
  const lower={ax:2100,az:-100,ay:5,bx:2100,bz:100,by:5,width:20,kind:'street',route:'lower'};
  assert.equal(safeSpanFooting(upper,2142,0,40,2,[lower],()=>8),null,'footprint overlaps outer shoulder');
  const foot=safeSpanFooting(upper,2145,0,40,2,[lower],()=>8);
  assert.ok(foot);assert.equal(foot.y,7.8);assert.ok(Math.abs(foot.y+foot.h-(40-SPAN_DEPTH))<1e-8);
  assert.equal(safeSpanFooting(upper,100,0,40,2,[],()=>8),null,'no core pedestrian supports');
  assert.equal(safeSpanFooting(upper,2145,0,40,2,[],(x,z)=>z*4),null,'no unsupported steep hillside footings');
  assert.deepEqual(planGradeSpans({...upper,kind:'bridge'},[lower],()=>8),[],'existing bridges retain their own structures');
  assert.deepEqual(planGradeSpans(upper,[],()=>8),[],'no blanket treatment of all elevated roads');
  world.ensureAt(-1309,-2027.3);
  const supports=world.querySolids(-1400,-2100,450).filter(s=>s.gradeSpanSupport);
  assert.ok(supports.length>0,'actual hills have grounded end returns where column sites are unavailable');
  for(const s of supports){
    assert.ok(s.y<=groundAt(s.x,s.z),'support base intersects real ground');
    assert.ok(rays(s.x,s.y+s.h+3,s.z,[0,-1,0],spanMeshes()).some(h=>Math.abs(h.point.y-(s.y+s.h))<.02),'no invisible support collider');
    for(const lower of roadsIn(s.x-48,s.z-48,s.x+48,s.z+48)){
      const p=roadProjection(lower,s.x,s.z);if(lower.route===s.route||p.y>=s.deckY-5)continue;
      assert.ok(p.distance>lower.width/2+32+Math.SQRT2*s.w/2,'support footprint never enters lower road or shoulder');
    }
  }
});

test('span geometry survives Low detail upgrades and stationary frames without rebuilding',()=>{
  settle(-1309,-2027.3);assert.ok(spanMeshes().length>0);const builds=world.streamInfo().builds;
  for(let i=0;i<20;i++)world.update(0,-1309,-2027.3,null,'low');
  assert.equal(world.streamInfo().builds,builds);
  const coreSolids=world.querySolids(0,24,5);assert.equal(coreSolids.length,0);
  const selected=ROADS.filter(r=>r.route==='hills-street3');assert.ok(selected.length);
  world.dispose();
});

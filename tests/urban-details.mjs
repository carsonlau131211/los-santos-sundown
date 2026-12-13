import test from 'node:test';
import assert from 'node:assert/strict';
import { makeUrbanDetails } from '../src/urban-details.js';
import { makeRoadRibbons, subtractPolygon, triangleHeight } from '../src/road-mesh.js';
import { ROADS } from '../src/atlas.js';

const area=p=>{let a=0;for(let i=1;i<p.length-1;i++)a+=Math.abs((p[i][0]-p[0][0])*(p[i+1][2]-p[0][2])-(p[i][2]-p[0][2])*(p[i+1][0]-p[0][0]))/2;return a;};
const sumArea=p=>p.reduce((s,q)=>s+area(q),0);
const near=(a,b,eps=1e-6)=>assert.ok(Math.abs(a-b)<eps,`${a} != ${b}`);
function road(id,a,b,props={}){
  return {id,route:id,ax:a[0],ay:a[1],az:a[2],bx:b[0],by:b[1],bz:b[2],width:14,kind:'street',urban:true,lanes:2,sidewalk:2.6,roadClass:'local',...props};
}
function split(route,a,b,n,props={}){
  const point=t=>a.map((v,i)=>v+(b[i]-v)*t);
  return Array.from({length:n},(_,i)=>road(`${route}:${i}`,point(i/n),point((i+1)/n),{route,...props}));
}
function cross(props={}){
  return [
    road('ew:0',[-100,0,0],[0,0,0],{route:'ew',width:24,lanes:4,roadClass:'boulevard',sidewalk:3,...props}),
    road('ew:1',[0,0,0],[100,0,0],{route:'ew',width:24,lanes:4,roadClass:'boulevard',sidewalk:3,...props}),
    road('ns:0',[0,0,-100],[0,0,0],{route:'ns',...props}),
    road('ns:1',[0,0,0],[0,0,100],{route:'ns',...props})
  ];
}
function footprint(p){
  return [[-1,-1],[1,-1],[1,1],[-1,1]].map(([a,b])=>[
    p.x+a*p.w*p.basis.x[0]/2+b*p.d*p.basis.z[0]/2,
    p.y+a*p.w*p.basis.x[1]/2+b*p.d*p.basis.z[1]/2,
    p.z+a*p.w*p.basis.x[2]/2+b*p.d*p.basis.z[2]/2]);
}
const canonical=parts=>parts.map(p=>JSON.stringify(p)).sort();

test('existing pavement owns same-level overlap; non-urban returns original triangles',()=>{
  const urban=road('urban-x',[-100,0,0],[100,0,0]);
  const old=road('old-z',[0,0,-100],[0,0,100],{urban:undefined,width:12});
  const api=makeUrbanDetails([urban,old]);
  near(sumArea(api.surfacePolygons(urban)),200*14-12*14);
  near(sumArea(api.surfacePolygons(old)),200*12);
  for(const p of api.surfacePolygons(urban))for(const t of makeRoadRibbons([old]).get(old).triangles)
    assert.ok(sumArea([subtractPolygon(p,t).inside])<1e-7);
  const saved=api.surfacePolygons(urban);saved[0][0][0]=9999;
  assert.notEqual(api.surfacePolygons(urban)[0][0][0],9999,'cache is not exposed');
});

test('new roads use stable IDs, not input order, for single pavement ownership',()=>{
  const a=road('urban-a',[0,0,-100],[0,0,100],{width:8});
  const b=road('urban-b',[-100,0,0],[100,0,0],{width:24});
  const first=makeUrbanDetails([a,b]),second=makeUrbanDetails([b,a]);
  assert.deepEqual(first.surfacePolygons(a),second.surfacePolygons(a));
  assert.deepEqual(first.surfacePolygons(b),second.surfacePolygons(b));
  near(sumArea(first.surfacePolygons(a)),1600);
  near(sumArea(first.surfacePolygons(b)),4800-8*24);
  assert.deepEqual(first.plan(-100,-100,200,true),second.plan(-100,-100,200,true));
});

test('different levels and genuinely different slope planes are not clipped',()=>{
  const old=road('old',[0,0,-100],[0,0,100],{urban:false});
  const high=road('urban-high',[-100,10,0],[100,10,0]);
  near(sumArea(makeUrbanDetails([old,high]).surfacePolygons(high)),2800);
  const close=road('urban-close',[-100,.02,0],[100,.02,0]);
  near(sumArea(makeUrbanDetails([old,close]).surfacePolygons(close)),2800);
  const slope=road('urban-slope',[-100,-12,0],[100,12,0]);
  near(sumArea(makeUrbanDetails([old,slope]).surfacePolygons(slope)),2800);
});

test('graded true junctions have one local pavement owner without clipping different tiers or bridges',()=>{
  for(const density of [1,20]){
    const ew=split('a-ew',[-100,-8,0],[100,8,0],2*density,{width:24,lanes:4});
    const ns=split('z-ns',[0,-12,-100],[0,12,100],2*density);
    const rs=[...ew,...ns],api=makeUrbanDetails(rs),ribbons=makeRoadRibbons(rs);
    assert.equal(api.stats.junctions,1);
    near(ew.reduce((n,r)=>n+sumArea(api.surfacePolygons(r)),0),4800);
    near(ns.reduce((n,r)=>n+sumArea(api.surfacePolygons(r)),0),2800-24*14);
    for(const r of ns)for(const poly of api.surfacePolygons(r)){
      for(const q of poly)near(q[1],.12*q[2]);
      for(const owner of ew)for(const tri of ribbons.get(owner).triangles)
        assert.ok(sumArea([subtractPolygon(poly,tri).inside])<1e-6,'graded junction has no projected pavement overlap');
    }
    assert.deepEqual(ns.map(r=>api.surfacePolygons(r)),ns.map(r=>makeUrbanDetails(rs.slice().reverse()).surfacePolygons(r)),
      'graded ownership ignores input order');
    for(const props of [{tier:1},{layer:1},{kind:'bridge'},{urban:false}]){
      const separate=ns.map(r=>({...r,...props})),untouched=makeUrbanDetails([...ew,...separate]);
      near(separate.reduce((n,r)=>n+sumArea(untouched.surfacePolygons(r)),0),2800);
    }
    const high=ns.map(r=>({...r,ay:r.ay+10,by:r.by+10})),overpass=makeUrbanDetails([...ew,...high]);
    assert.equal(overpass.stats.junctions,0);
    near(high.reduce((n,r)=>n+sumArea(overpass.surfacePolygons(r)),0),2800);
  }
});

test('real hills arterial mouth keeps original .18 asphalt beneath the graded north boulevard',()=>{
  const rs=ROADS.filter(r=>['hills-arterial','urban-downtown-north-boulevard'].includes(r.route));
  const api=makeUrbanDetails(rs),x=2.7,z=-407,hits=[];
  assert.ok(rs.some(r=>r.route==='urban-downtown-north-boulevard'&&r.ax===0&&Math.abs(r.ay-.18)<1e-8&&r.az===-400));
  const contains=poly=>{
    const signs=poly.map((p,i)=>{const q=poly[(i+1)%poly.length];return (q[0]-p[0])*(z-p[2])-(q[2]-p[2])*(x-p[0]);});
    return signs.every(v=>v>=-1e-8)||signs.every(v=>v<=1e-8);
  };
  for(const r of rs)for(const poly of api.surfacePolygons(r))if(contains(poly))
    hits.push({route:r.route,y:triangleHeight(poly.slice(0,3),x,z)});
  assert.ok(hits.length>0,'the original asphalt remains present');
  assert.ok(hits.every(hit=>hit.route==='hills-arterial'),'new graded ribbon is clipped at the shared same-level junction');
  near(Math.max(...hits.map(hit=>hit.y)),.18);
  const old=rs.find(r=>r.route==='hills-arterial');
  assert.deepEqual(api.surfacePolygons(old),makeRoadRibbons(rs).get(old).triangles.map(poly=>poly.map(p=>p.slice())),
    'old-road top surface is unchanged');
});

test('a same-route miter joint is not subtracted from itself',()=>{
  const a=road('urban:0',[-40,0,0],[0,0,0],{route:'urban'});
  const b=road('urban:1',[0,0,0],[40,0,20],{route:'urban'});
  const rs=[a,b],api=makeUrbanDetails(rs),ribbons=makeRoadRibbons(rs);
  for(const r of rs)near(sumArea(api.surfacePolygons(r)),sumArea(ribbons.get(r).triangles));
  assert.equal(api.stats.junctions,0);
});

test('raw split density does not multiply geometry or restart cumulative route stations',()=>{
  const one=makeUrbanDetails(split('urban',[-150,2,40],[150,2,40],1,{width:24,lanes:4}));
  const many=makeUrbanDetails(split('urban',[-150,2,40],[150,2,40],1000,{width:24,lanes:4}));
  assert.equal(many.stats.urbanRuns,1);
  assert.equal(many.stats.junctions,0);
  for(const detailed of [true,false])assert.deepEqual(one.plan(-100,-100,200,detailed),many.plan(-100,-100,200,detailed));
});

test('three distinct shared-XYZ arms qualify, but two arms, duplicates and different Y do not',()=>{
  const old=split('old',[-80,0,0],[80,0,0],2,{urban:false});
  const arm=road('urban',[0,0,0],[0,0,80],{roadClass:'boulevard',width:24,lanes:4});
  const api=makeUrbanDetails([...old,arm]);
  assert.equal(api.stats.junctions,1);
  const p=api.plan(-100,-100,200,true);
  assert.ok(p.counts.crosswalks>0 && p.counts.stoplines>0);
  assert.equal(p.fixtures.length,3);
  assert.equal(makeUrbanDetails(old).stats.junctions,0);
  assert.equal(makeUrbanDetails([...old,{...arm,ay:10,by:10}]).stats.junctions,0);
  const duplicated=[...old,...old.map(r=>({...r,id:r.id+'-duplicate',urban:true}))];
  assert.equal(makeUrbanDetails(duplicated).stats.junctions,0,'duplicate collinear arms are not new directions');
});

test('crosswalks persist on very densely split approaches',()=>{
  const rs=[...split('ew',[-100,0,0],[100,0,0],200,{width:24,lanes:4,roadClass:'boulevard'}),
    ...split('ns',[0,0,-100],[0,0,100],200)];
  const api=makeUrbanDetails(rs),p=api.plan(-100,-100,200,true);
  assert.equal(api.stats.junctions,1);
  assert.equal(p.counts.crosswalks,4);
  assert.equal(p.counts.stoplines,4);
  assert.equal(p.fixtures.length,4);
});

test('junction centre is free of paint and walk/curb boxes; sidewalks never cover another ribbon',()=>{
  const rs=cross(),api=makeUrbanDetails(rs),p=api.plan(-100,-100,200,true),ribbons=makeRoadRibbons(rs);
  assert.ok(p.counts.centerline>0 && p.counts.laneDashes>0 && p.counts.arrowParts>0);
  assert.equal(p.counts.crosswalks,4);
  for(const part of p.parts){
    const poly=footprint(part);
    // A square entirely outside the central circle certainly cannot contain its centre.
    assert.ok(!poly.every(q=>Math.hypot(q[0],q[2])<15),'no box entirely in junction centre');
    if(part.material==='concrete'||part.material==='metal')for(const ribbon of ribbons.values())for(const tri of ribbon.triangles)
      assert.ok(sumArea([subtractPolygon(poly,tri).inside])<1e-6,'walk/curb never overlaps pavement');
  }
  for(const part of p.parts.filter(p=>p.material==='yellow'))
    assert.ok(Math.hypot(part.x,part.z)>=15,'yellow centreline clears junction');
});

test('only boulevard 3+ arm junctions receive signals; poles sit half-width + 3.2 out and avoid 20m centre',()=>{
  const local=makeUrbanDetails(cross({roadClass:'local'})).plan(-100,-100,200,true);
  assert.equal(local.fixtures.length,0);
  const p=makeUrbanDetails(cross()).plan(-100,-100,200,true);
  assert.equal(p.fixtures.length,4);
  assert.equal(new Set(p.fixtures.map(f=>f.id)).size,4);
  for(const f of p.fixtures){
    assert.equal(f.kind,'signal');assert.ok(Math.hypot(f.x,f.z)>=20);
    if(Math.abs(Math.sin(f.yaw))>.5)near(Math.abs(f.z),12+3.2);
    else near(Math.abs(f.x),7+3.2);
  }
});

test('low detail contains only walk/curb and sparse yellow, not lane dashes, arrows or fixtures',()=>{
  const api=makeUrbanDetails(cross()),low=api.plan(-100,-100,200,false),high=api.plan(-100,-100,200,true);
  assert.ok(low.counts.centerline>0 && low.counts.sidewalkParts>0);
  assert.ok(low.counts.markings<high.counts.markings);
  assert.ok(low.counts.sidewalkParts<high.counts.sidewalkParts);
  assert.equal(low.fixtures.length,0);
  for(const name of ['laneDashes','arrowParts','crosswalkParts','stoplines'])assert.equal(low.counts[name],0);
  assert.ok(low.parts.every(p=>['yellow','concrete','metal'].includes(p.material)));
});

test('long detailed boxes follow the exact road plane; low-LOD yaw fallback stays below .2m',()=>{
  const g=.129,rs=split('urban',[-100,-100*g,0],[100,100*g,0],40,{width:24,lanes:4}),api=makeUrbanDetails(rs);
  const detailedParts=api.plan(-100,-100,200,true).parts;
  assert.ok(detailedParts.some(p=>p.material==='yellow'&&p.d>12));
  assert.ok(detailedParts.some(p=>p.material==='concrete'&&p.d>12));
  for(const detailed of [true,false])for(const p of api.plan(-100,-100,200,detailed).parts){
    for(const axis of Object.values(p.basis))near(Math.hypot(...axis),1);
    near(p.basis.x.reduce((v,x,i)=>v+x*p.basis.z[i],0),0);
    const offset=p.y-g*p.x;
    assert.ok([.045,.065,.14,.16].some(v=>Math.abs(v-offset)<1e-8));
    for(const q of footprint(p))near(q[1]-g*q[0],offset);
    const yawX=Math.cos(p.yaw),yawZ=Math.sin(p.yaw);
    const extent=Math.abs(yawX*p.w/2)+Math.abs(yawZ*p.d/2);
    if(!detailed)assert.ok(extent*g<=.2,'low-LOD yaw-only box end height error bounded');
  }
});

test('half-open centre ownership makes neighbouring chunk union equal one uncapped plan',()=>{
  const api=makeUrbanDetails(cross()),whole=api.plan(-100,-100,200,true);
  const children=[[-100,-100],[0,-100],[-100,0],[0,0]].map(([x,z])=>api.plan(x,z,100,true));
  assert.deepEqual(canonical(children.flatMap(p=>p.parts)),canonical(whole.parts));
  assert.deepEqual(canonical(children.flatMap(p=>p.fixtures)),canonical(whole.fixtures));
  for(let i=0;i<children.length;i++){
    const [x,z]=[[-100,-100],[0,-100],[-100,0],[0,0]][i];
    for(const p of [...children[i].parts,...children[i].fixtures])assert.ok(p.x>=x&&p.x<x+100&&p.z>=z&&p.z<z+100);
  }
});

test('arrow budget grouping preserves centre ownership when glyph strokes straddle a chunk edge',()=>{
  const api=makeUrbanDetails([road('urban',[0,0,-100],[0,0,100],{width:24,lanes:4})]);
  const whole=api.plan(-97,-100,200,true);
  const children=[[-97,-100],[3,-100],[-97,0],[3,0]].map(([x,z])=>api.plan(x,z,100,true));
  assert.ok(children.some(p=>p.counts.arrowParts%3!==0),'fixture actually splits a glyph at its owned centres');
  assert.deepEqual(canonical(children.flatMap(p=>p.parts)),canonical(whole.parts));
});

test('dense chunk has explicit hard paint/walk and 8 junction / 32 signal budgets',()=>{
  const coords=[-256,-210,-150,-90,-30,30,90,150,210,256],crossings=coords.slice(1,-1),rs=[];
  for(const z of crossings)for(let i=1;i<coords.length;i++)rs.push(road(`ew${z}:${i}`,[coords[i-1],0,z],[coords[i],0,z],
    {route:`ew${z}`,width:24,lanes:4,roadClass:'boulevard',sidewalk:3}));
  for(const x of crossings)for(let i=1;i<coords.length;i++)rs.push(road(`ns${x}:${i}`,[x,0,coords[i-1]],[x,0,coords[i]],
    {route:`ns${x}`,width:24,lanes:4,roadClass:'boulevard',sidewalk:3}));
  const api=makeUrbanDetails(rs),p=api.plan(-256,-256,512,true);
  assert.equal(api.stats.junctions,64);
  assert.ok(p.counts.markings<=800 && p.counts.sidewalkParts<=1200);
  assert.equal(p.counts.signalJunctions,8);
  assert.equal(p.counts.signals,32);
  assert.ok(p.counts.capped.markings>0 && p.counts.capped.sidewalkParts>0 && p.counts.capped.signalJunctions>0);
  assert.equal(p.counts.parts,p.parts.length);
  assert.equal(p.counts.parts,p.counts.markings+p.counts.sidewalkParts);
  assert.equal(p.counts.sidewalkParts,p.counts.sidewalk+p.counts.curb);
  assert.equal(p.counts.markings,p.counts.centerline+p.counts.laneDashes+p.counts.arrowParts+p.counts.crosswalkParts+p.counts.stoplines);
});

test('dense multi-run chunks reserve every paint category and distribute capped selections spatially',()=>{
  const coords=[-256,-210,-150,-90,-30,30,90,150,210,256],crossings=coords.slice(1,-1);
  const props={width:24,lanes:4,roadClass:'boulevard',sidewalk:3};
  const makeGrid=density=>{
    const rs=[];
    for(const z of crossings)for(let i=1;i<coords.length;i++)
      rs.push(...split(`ew${z}`,[coords[i-1],0,z],[coords[i],0,z],density,props)
        .map(r=>({...r,id:`${r.id}@${i}`})));
    for(const x of crossings)for(let i=1;i<coords.length;i++)
      rs.push(...split(`ns${x}`,[x,0,coords[i-1]],[x,0,coords[i]],density,props)
        .map(r=>({...r,id:`${r.id}@${i}`})));
    return rs;
  };
  const api=makeUrbanDetails(makeGrid(1)),p=api.plan(-256,-256,512,true);
  assert.equal(api.stats.urbanRuns,16);
  assert.equal(api.stats.junctions,64);
  assert.ok(p.counts.markings<=800 && p.counts.sidewalkParts<=1200);
  assert.ok(p.counts.capped.markings>0 && p.counts.capped.sidewalkParts>0);
  const selectors={centerline:q=>q.material==='yellow',
    laneDashes:q=>q.material==='white'&&Math.abs(q.w-.13)<1e-8,
    arrowParts:q=>q.material==='white'&&Math.abs(q.w-.17)<1e-8,
    crosswalkParts:q=>q.material==='white'&&Math.abs(q.w-.45)<1e-8,
    stoplines:q=>q.material==='white'&&Math.abs(q.w-11.1)<1e-8,
    sidewalk:q=>q.material==='concrete',curb:q=>q.material==='metal'};
  const runFor=q=>{
    const ew=Math.min(...crossings.map(v=>Math.abs(q.z-v)))<=Math.min(...crossings.map(v=>Math.abs(q.x-v)));
    const value=ew?q.z:q.x;
    const at=crossings.reduce((a,b)=>Math.abs(value-a)<=Math.abs(value-b)?a:b);
    return `${ew?'ew':'ns'}${at}`;
  };
  for(const [name,select] of Object.entries(selectors)){
    const selected=p.parts.filter(select),coverage=new Set(selected.map(runFor));
    assert.equal(p.counts[name],selected.length,`${name} counts only final selected parts`);
    assert.ok(selected.length>0,`${name} survives the dense budget`);
    assert.ok(coverage.size>=8,`${name} covers at least half of the 16 runs, not just the first few`);
    assert.ok([...coverage].some(k=>k==='ew210'||k==='ns210'),`${name} reaches a late-ranked run`);
    for(const direction of ['ew','ns']){
      const values=[...coverage].filter(k=>k.startsWith(direction)).map(k=>Number(k.slice(2)));
      assert.ok(values.some(v=>v<0)&&values.some(v=>v>0),`${name} spans both halves of ${direction} roads`);
    }
  }
  assert.equal(p.counts.arrowParts,p.counts.arrows*3+p.counts.turnArrows,'budget never truncates a straight or turning arrow glyph');
  assert.ok(p.counts.turnArrows>0,'dense budgets retain real-junction turn arrows too');
  assert.equal(p.counts.crosswalkParts,p.counts.crosswalks*24,'budget selects complete valid stripe sets');
  assert.equal(p.counts.parts,p.parts.length);
  assert.equal(p.counts.parts,p.counts.markings+p.counts.sidewalkParts);
  // Every selected junction-treatment corner must remain on its source run;
  // centre-only bounds would miss the outermost stripe and arrow head corners.
  for(const q of p.parts.filter(q=>q.material==='white'||q.material==='yellow')){
    const id=runFor(q),ew=id.startsWith('ew'),fixed=Number(id.slice(2));
    for(const corner of footprint(q)){
      const along=ew?corner[0]:corner[2],lateral=(ew?corner[2]:corner[0])-fixed;
      assert.ok(along>=-256-1e-7 && along<=256+1e-7,'all corners within source-run endpoints');
      assert.ok(Math.abs(lateral)<=12+1e-7,'all corners within source-run width');
      near(corner[1],q.material==='yellow'?.045:.065);
      for(const x of crossings)for(const z of crossings)
        assert.ok(Math.hypot(corner[0]-x,corner[2]-z)>=15-1e-7,'all corners clear every junction');
    }
  }
  const dense=makeUrbanDetails(makeGrid(8));
  assert.equal(dense.stats.urbanRuns,16,'constant-grade raw splits remain merged');
  assert.deepEqual(dense.plan(-256,-256,512,true),p,'capped sampling is stable under raw split density');
  assert.deepEqual(makeUrbanDetails(makeGrid(1).reverse()).plan(-256,-256,512,true),p,'sampling ignores input order');
  assert.deepEqual(api.plan(-256,-256,512,true),p,'repeated planning has no sampling state');
});

test('construction and planning do not mutate roads and validate input',()=>{
  const rs=cross().map(r=>Object.freeze(r)),before=JSON.stringify(rs),api=makeUrbanDetails(rs);
  api.plan(-100,-100,200);for(const r of rs)api.surfacePolygons(r);
  assert.equal(JSON.stringify(rs),before);
  assert.deepEqual(makeUrbanDetails([]).plan(0,0,64).parts,[]);
  assert.throws(()=>makeUrbanDetails(null),TypeError);
  assert.throws(()=>api.plan(0,0,0),RangeError);
  assert.throws(()=>api.plan(NaN,0,64),RangeError);
  const metadata=road('meta',[-20,0,0],[20,0,0],{urban:undefined,metadata:{urban:true,lanes:4}});
  assert.equal(makeUrbanDetails([metadata]).stats.urbanRoads,1);
});

test('same-route coincident or same-direction overlapping roads are not miter exemptions',()=>{
  const old=road('old',[0,0,0],[100,0,0],{route:'shared',urban:false});
  for(const urban of [
    road('urban-copy',[0,0,0],[100,0,0],{route:'shared'}),
    road('urban-extension',[0,0,0],[200,0,0],{route:'shared'})
  ]){
    const api=makeUrbanDetails([urban,old]);
    near(sumArea(api.surfacePolygons(urban)),urban.bx===100?0:1400);
  }
});

test('procedural diagonal arrow heads converge at the forward shaft tip on both sides',()=>{
  const p=makeUrbanDetails([road('urban',[0,0,-100],[0,0,100],{width:24,lanes:4})]).plan(-100,-100,200,true);
  const arrows=p.parts.filter(p=>p.material==='white'&&Math.abs(p.w-.17)<1e-8);
  assert.ok(arrows.length>=6 && arrows.length%3===0);
  for(let i=0;i<arrows.length;i+=3){
    const shaft=arrows[i],tip=[shaft.x+shaft.basis.z[0]*shaft.d/2,shaft.z+shaft.basis.z[2]*shaft.d/2];
    for(const head of arrows.slice(i+1,i+3)){
      const end=[head.x+head.basis.z[0]*head.d/2,head.z+head.basis.z[2]*head.d/2];
      assert.ok(Math.hypot(end[0]-tip[0],end[1]-tip[1])<.06,'heads meet the forward tip');
    }
  }
});

test('real T/X urban approaches retain complete L-turn arrows only toward actual side arms',()=>{
  for(const rs of [cross().slice(0,3),cross()]){
    const p=makeUrbanDetails(rs).plan(-100,-100,200,true);
    assert.ok(p.counts.turnArrows>0);
    assert.equal(p.counts.arrowParts,p.counts.arrows*3+p.counts.turnArrows);
    const arrows=p.parts.filter(q=>q.material==='white'&&Math.abs(q.w-.17)<1e-8);
    let turns=0;
    const end=(q,sign)=>[q.x+sign*q.basis.z[0]*q.d/2,q.z+sign*q.basis.z[2]*q.d/2];
    for(let i=0;i<arrows.length;){
      const shaft=arrows[i];
      if(Math.abs(shaft.d-2.2)>1e-8){i+=3;continue;}
      const transverse=arrows[i+1],heads=arrows.slice(i+2,i+4);
      assert.equal(heads.length,2);turns++;
      assert.ok(Math.hypot(shaft.x,shaft.z)>=20 && Math.hypot(shaft.x,shaft.z)<=45);
      const elbow=end(shaft,1),start=end(transverse,-1),tip=end(transverse,1);
      assert.ok(Math.hypot(elbow[0]-start[0],elbow[1]-start[1])<.06,'L arm joins incoming shaft');
      near(shaft.basis.z[0]*transverse.basis.z[0]+shaft.basis.z[2]*transverse.basis.z[2],0);
      for(const head of heads){const q=end(head,1);assert.ok(Math.hypot(q[0]-tip[0],q[1]-tip[1])<.06,'turn head converges');}
      assert.ok(rs.some(r=>{
        const a=r.ax===0&&r.az===0?[r.bx,r.bz]:r.bx===0&&r.bz===0?[r.ax,r.az]:null;
        return a && (a[0]*transverse.basis.z[0]+a[1]*transverse.basis.z[2])/Math.hypot(...a)>.98;
      }),'turn points toward a real side arm, never a missing T arm');
      for(const q of arrows.slice(i,i+4))for(const corner of footprint(q)){
        assert.ok(Math.hypot(corner[0],corner[2])>=15,'every turn box corner clears the junction');
        assert.ok(Math.abs(corner[2])<12,'turn strokes stay within the four-lane source pavement');
        near(corner[1],.065);
      }
      i+=4;
    }
    assert.equal(turns,p.counts.turnArrows,'turn counts only selected complete glyphs');
  }
  const plain=makeUrbanDetails([road('plain',[0,0,-100],[0,0,100],{width:24,lanes:4})]).plan(-100,-100,200,true);
  assert.equal(plain.counts.turnArrows,0,'no invented turn arm on a continuous road');
});

test('old-only real junctions are indexed for avoidance, but receive no new treatments',()=>{
  const api=makeUrbanDetails(cross({urban:false})),p=api.plan(-100,-100,200,true);
  assert.equal(api.stats.junctions,1);
  assert.equal(api.stats.urbanJunctions,0);
  assert.equal(p.counts.crosswalks,0);
  assert.deepEqual(p.parts,[]);
  assert.deepEqual(p.fixtures,[]);
});

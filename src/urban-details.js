import { makeRoadRibbons, subtractPolygon, triangleHeight } from './road-mesh.js';

// Pure procedural data; no THREE dependency, random state, atlas imports or mutations.
// Pass the COMPLETE road collection, not a chunk's roads: ownership and station
// phase must remain identical when neighbouring chunks are planned independently.
// surfacePolygons(r): arrays of [x,y,z] vertices; existing roads are unchanged.
// plan(x0,z0,size,detailed): box centres own half-open chunks, not their corners.
// Material names reuse the stream palette: yellow, white, concrete (walk), metal (curb).
// Optional basis = {x:[...],y:[...],z:[...]} is an orthonormal, right-handed
// THREE.Matrix4.makeBasis(...) frame. Apply it INSTEAD of yaw, not in addition.
// Box y is its centre; fixture y is the supporting road elevation (pole base).
const EPS = 1e-7, LEVEL = 1e-4, CELL = 64;
const LIMITS = Object.freeze({ markings:800, sidewalkParts:1200, signalJunctions:8, signals:32,
  lowMarkings:180, lowSidewalkParts:400 });
const cmp = (a,b) => a < b ? -1 : a > b ? 1 : 0;
const property = (r,k,fallback) => r[k] ?? r.metadata?.[k] ?? fallback;
const key = (x,y,z) => [x,y,z].map(v=>Number(v.toFixed(5))).join(',');
const pointKey = p => key(p[0],p[1],p[2]);
const pointCompare = (a,b) => a[0]-b[0] || a[2]-b[2] || a[1]-b[1];
const bounds = poly => ({ minX:Math.min(...poly.map(p=>p[0])), maxX:Math.max(...poly.map(p=>p[0])),
  minZ:Math.min(...poly.map(p=>p[2])), maxZ:Math.max(...poly.map(p=>p[2])) });
const overlaps = (a,b) => a.minX <= b.maxX+EPS && a.maxX >= b.minX-EPS &&
  a.minZ <= b.maxZ+EPS && a.maxZ >= b.minZ-EPS;
const copyPolygons = polys => polys.map(poly=>poly.map(p=>p.slice()));
const area = poly => Math.abs(poly.reduce((s,p,i)=>{
  const q=poly[(i+1)%poly.length],a=poly[0];
  return s+(p[0]-a[0])*(q[2]-a[2])-(q[0]-a[0])*(p[2]-a[2]);
},0))/2;
const cross3 = (a,b) => [a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const unit = a => { const l=Math.hypot(...a); return a.map(v=>v/l); };

// Breadth-first interval midpoints give deterministic, spatially spread samples,
// including late-ranked runs when there is not enough budget for every run.
function spread(items){
  const result=[],queue=[[0,items.length]];
  for(let i=0;i<queue.length;i++){
    const [lo,hi]=queue[i];if(lo>=hi)continue;
    const mid=(lo+hi)>>1;result.push(items[mid]);
    queue.push([lo,mid],[mid+1,hi]);
  }
  return result;
}
function balancedGroups(groups){
  const byRun=new Map();
  for(const group of groups){
    if(!byRun.has(group.run))byRun.set(group.run,[]);
    byRun.get(group.run).push(group);
  }
  const rows=spread([...byRun.entries()].sort((a,b)=>a[0].rank-b[0].rank)).map(([run,row])=>
    spread(row.sort((a,b)=>{
      const p=a.parts[0],q=b.parts[0];
      return (p.x-q.x)*run.ux+(p.z-q.z)*run.uz || a.order-b.order;
    })));
  const result=[];
  for(let i=0;rows.some(row=>i<row.length);i++)for(const row of rows)if(row[i])result.push(row[i]);
  return result;
}
function selectGroups(groups,cap,weights){
  const total=groups.reduce((n,g)=>n+g.parts.length,0);
  if(total<=cap)return groups;
  const categories=Object.entries(weights).map(([type,weight])=>({type,weight,
    queue:balancedGroups(groups.filter(g=>g.type===type)),cursor:0})).filter(c=>c.queue.length);
  const weight=categories.reduce((n,c)=>n+c.weight,0),selected=[];
  let used=0;
  for(const c of categories){
    const quota=Math.floor(cap*c.weight/weight);let categoryUsed=0;
    while(c.cursor<c.queue.length){
      const group=c.queue[c.cursor],cost=group.parts.length;
      if(categoryUsed+cost>quota)break;
      c.cursor++;categoryUsed+=cost;used+=cost;selected.push(group);
    }
  }
  // Unused reservations are shared, never wasted on absent or sparse categories.
  let progress=true;
  while(progress && used<cap){
    progress=false;
    for(const c of categories){
      while(c.cursor<c.queue.length && c.queue[c.cursor].parts.length>cap-used)c.cursor++;
      if(c.cursor>=c.queue.length)continue;
      const group=c.queue[c.cursor++];selected.push(group);used+=group.parts.length;progress=true;
    }
  }
  return selected;
}

// AABB grid, used both for road clipping and local plans. Queries are sorted by
// stable rank; Set insertion order and caller road order never decide ownership.
class SpatialIndex {
  constructor(){ this.cells=new Map(); }
  add(item,b){
    for(let x=Math.floor(b.minX/CELL);x<=Math.floor(b.maxX/CELL);x++)
      for(let z=Math.floor(b.minZ/CELL);z<=Math.floor(b.maxZ/CELL);z++){
        const k=`${x},${z}`; if(!this.cells.has(k))this.cells.set(k,[]);
        this.cells.get(k).push(item);
      }
  }
  query(b){
    const found=new Set();
    for(let x=Math.floor(b.minX/CELL);x<=Math.floor(b.maxX/CELL);x++)
      for(let z=Math.floor(b.minZ/CELL);z<=Math.floor(b.maxZ/CELL);z++)
        for(const item of this.cells.get(`${x},${z}`)||[])if(overlaps(b,item.bounds))found.add(item);
    return [...found].sort((a,b)=>a.rank-b.rank);
  }
}
const sharedEnd = (a,b) => a.ak===b.ak || a.ak===b.bk || a.bk===b.ak || a.bk===b.bk;
const continuation = (a,b) => {
  if(a.route!==b.route || !sharedEnd(a,b))return false;
  const common=[a.ak,a.bk].filter(k=>k===b.ak||k===b.bk);
  if(common.length!==1)return false; // coincident copies are not a miter joint
  const sa=common[0]===a.ak?1:-1,sb=common[0]===b.ak?1:-1;
  return sa*sb*(a.ux*b.ux+a.uz*b.uz)<.985;
};
const samePlane = (poly,height,tri,tolerance=LEVEL) => poly.every(p=>
  Math.abs(height(p[0],p[2])-triangleHeight(tri,p[0],p[2]))<=tolerance);
function intersection(poly,tri){
  const inside=subtractPolygon(poly,tri).inside;
  return inside.length>=3 && area(inside)>EPS ? inside : null;
}
function distanceToPolygon(x,z,poly){
  let inside=false, distance=Infinity;
  for(let i=0,j=poly.length-1;i<poly.length;j=i++){
    const a=poly[j],b=poly[i],dx=b[0]-a[0],dz=b[2]-a[2];
    if((a[2]>z)!==(b[2]>z) && x<(b[0]-a[0])*(z-a[2])/(b[2]-a[2])+a[0])inside=!inside;
    const t=Math.max(0,Math.min(1,((x-a[0])*dx+(z-a[2])*dz)/(dx*dx+dz*dz||1)));
    distance=Math.min(distance,Math.hypot(x-a[0]-t*dx,z-a[2]-t*dz));
  }
  return inside ? 0 : distance;
}
function projection(r,x,z){
  const t=Math.max(0,Math.min(1,((x-r.a[0])*r.ux+(z-r.a[2])*r.uz)/r.length));
  return { x:r.a[0]+r.ux*r.length*t, z:r.a[2]+r.uz*r.length*t,
    y:r.a[1]+(r.b[1]-r.a[1])*t, distance:Math.hypot(x-r.a[0]-r.ux*r.length*t,z-r.a[2]-r.uz*r.length*t) };
}

function makeChains(records){
  const routes=new Map(), chains=[], runs=[];
  for(const r of records){if(!routes.has(r.route))routes.set(r.route,[]);routes.get(r.route).push(r);}
  for(const route of [...routes.keys()].sort(cmp)){
    const edges=routes.get(route),nodes=new Map(),used=new Set();
    for(const r of edges)for(const [k,p] of [[r.ak,r.a],[r.bk,r.b]]){
      if(!nodes.has(k))nodes.set(k,{key:k,p,edges:[]});nodes.get(k).edges.push(r);
    }
    // Geometry before ID keeps branch traversal stable under harmless raw splits.
    const incident=(node)=>node.edges.slice().sort((a,b)=>{
      const pa=a.ak===node.key?a.b:a.a,pb=b.ak===node.key?b.b:b.a;
      return Math.atan2(pa[0]-node.p[0],pa[2]-node.p[2])-Math.atan2(pb[0]-node.p[0],pb[2]-node.p[2]) || a.rank-b.rank;
    });
    const sortedNodes=[...nodes.values()].sort((a,b)=>pointCompare(a.p,b.p));
    const walk=(start,first)=>{
      const chain={route,id:`${route}@${start.key}/${chains.length}`,length:0,runs:[]};
      let node=start,edge=first;
      while(edge && !used.has(edge)){
        used.add(edge);
        const forward=edge.ak===node.key,a=forward?edge.a:edge.b,b=forward?edge.b:edge.a;
        const seg={record:edge,s0:chain.length,s1:chain.length+edge.length};
        const ux=(b[0]-a[0])/edge.length,uz=(b[2]-a[2])/edge.length,g=(b[1]-a[1])/edge.length;
        const previous=chain.runs.at(-1);
        if(previous && previous.urban===edge.urban && previous.width===edge.width &&
          previous.lanes===edge.lanes && previous.walk===edge.walk && previous.roadClass===edge.roadClass &&
          Math.abs(previous.ux-ux)<EPS && Math.abs(previous.uz-uz)<EPS && Math.abs(previous.g-g)<EPS){
          previous.s1=seg.s1;previous.b=b;previous.segments.push(seg);
        }else{
          chain.runs.push({chain,a,b,ux,uz,g,gx:g*ux,gz:g*uz,s0:seg.s0,s1:seg.s1,
            urban:edge.urban,width:edge.width,lanes:edge.lanes,walk:edge.walk,roadClass:edge.roadClass,segments:[seg]});
        }
        chain.length=seg.s1;
        node=nodes.get(forward?edge.bk:edge.ak);
        if(node.edges.length!==2)break;
        edge=incident(node).find(e=>!used.has(e));
      }
      chains.push(chain);
      for(const run of chain.runs){
        run.rank=runs.length;
        const pad=run.width/2+run.walk+5;
        run.bounds={minX:Math.min(run.a[0],run.b[0])-pad,maxX:Math.max(run.a[0],run.b[0])+pad,
          minZ:Math.min(run.a[2],run.b[2])-pad,maxZ:Math.max(run.a[2],run.b[2])+pad};
        run.height=(x,z)=>run.a[1]+run.gx*(x-run.a[0])+run.gz*(z-run.a[2]);
        for(const seg of run.segments)seg.record.run=run;
        runs.push(run);
      }
    };
    for(const n of sortedNodes)if(n.edges.length!==2)for(const e of incident(n))if(!used.has(e))walk(n,e);
    // Closed routes have no degree-one endpoint; canonical minimum XYZ is their origin.
    for(const n of sortedNodes)for(const e of incident(n))if(!used.has(e))walk(n,e);
  }
  return {chains,runs};
}
function makeJunctions(records){
  const nodes=new Map();
  for(const r of records)for(const [k,p,sign] of [[r.ak,r.a,1],[r.bk,r.b,-1]]){
    if(!nodes.has(k))nodes.set(k,{key:k,p,ends:[]});
    nodes.get(k).ends.push({record:r,ux:r.ux*sign,uz:r.uz*sign});
  }
  const junctions=[];
  for(const node of [...nodes.values()].sort((a,b)=>pointCompare(a.p,b.p))){
    const arms=[];
    for(const arm of node.ends.sort((a,b)=>a.record.rank-b.record.rank)){
      const duplicate=arms.find(v=>v.ux*arm.ux+v.uz*arm.uz>.985);
      if(duplicate){
        if(arm.record.urban && !duplicate.record.urban)Object.assign(duplicate,arm);
      }else arms.push({...arm});
    }
    // Two opposite arms are a raw split, and two non-opposite arms are a bend.
    if(arms.length<3)continue;
    arms.sort((a,b)=>Math.atan2(a.ux,a.uz)-Math.atan2(b.ux,b.uz));
    const radius=Math.max(...node.ends.map(v=>v.record.width/2))+3;
    const j={...node,arms,radius,urban:node.ends.some(v=>v.record.urban),
      signal:node.ends.some(v=>v.record.urban && v.record.roadClass==='boulevard'),rank:junctions.length};
    j.bounds={minX:j.p[0]-radius-40,maxX:j.p[0]+radius+40,minZ:j.p[2]-radius-40,maxZ:j.p[2]+radius+40};
    junctions.push(j);
  }
  return junctions;
}
// Find a local station interval WITHOUT traversing a complete long route per chunk.
function localRange(run,b,pad){
  let lo=0,hi=run.s1-run.s0;
  for(const [p,u,min,max] of [[run.a[0],run.ux,b.minX-pad,b.maxX+pad],[run.a[2],run.uz,b.minZ-pad,b.maxZ+pad]]){
    if(Math.abs(u)<EPS){if(p<min||p>max)return null;}
    else{let a=(min-p)/u,c=(max-p)/u;if(a>c)[a,c]=[c,a];lo=Math.max(lo,a);hi=Math.min(hi,c);}
  }
  return hi>=lo ? [lo+run.s0,hi+run.s0] : null;
}
function atStation(run,s){
  let lo=0,hi=run.segments.length-1;
  while(lo<hi){const mid=(lo+hi)>>1;if(run.segments[mid].s1<=s)lo=mid+1;else hi=mid;}
  return run.segments[lo].record;
}
function boxFor(run,s,lat,w,h,length,angle,offset,base){
  const t=s-run.s0,rx=run.uz,rz=-run.ux;
  const x=(base?.[0]??run.a[0]+run.ux*t)+rx*lat,z=(base?.[2]??run.a[2]+run.uz*t)+rz*lat;
  const dx=run.ux*Math.cos(angle)+rx*Math.sin(angle),dz=run.uz*Math.cos(angle)+rz*Math.sin(angle);
  const grade=run.gx*dx+run.gz*dz,bz=unit([dx,grade,dz]),by=unit([-run.gx,1,-run.gz]),bx=cross3(by,bz);
  const part={material:'',x,y:run.height(x,z)+offset,z,w,h,d:length*Math.hypot(1,grade),
    yaw:Math.atan2(dx,dz),basis:{x:bx,y:by,z:bz}};
  const poly=[[-1,-1],[1,-1],[1,1],[-1,1]].map(([a,b])=>[
    x+bx[0]*a*w/2+bz[0]*b*part.d/2,run.height(x,z)+bx[1]*a*w/2+bz[1]*b*part.d/2,
    z+bx[2]*a*w/2+bz[2]*b*part.d/2]);
  return {part,poly,bounds:bounds(poly)};
}

export function makeUrbanDetails(roads){
  if(!Array.isArray(roads))throw new TypeError('makeUrbanDetails expects an array of complete road segments');
  const records=[];
  for(const original of roads){
    const a=[original.ax,original.ay,original.az],b=[original.bx,original.by,original.bz],width=property(original,'width',14);
    if(![...a,...b,width].every(Number.isFinite) || width<=0)continue;
    const length=Math.hypot(b[0]-a[0],b[2]-a[2]);if(length<EPS)continue;
    const route=String(original.route??original.id??`${pointKey(a)}:${pointKey(b)}`);
    const urban=property(original,'urban',false)===true && (original.kind??'street')==='street';
    const road={...original,route,width};
    records.push({original,road,route,urban,a,b,ak:pointKey(a),bk:pointKey(b),length,width,
      id:String(original.id??`${route}:${pointKey(a)}:${pointKey(b)}`),ux:(b[0]-a[0])/length,uz:(b[2]-a[2])/length,
      lanes:property(original,'lanes',width>=20?4:2)===4?4:2,walk:Math.max(0,property(original,'sidewalk',2.6)),
      roadClass:property(original,'roadClass',width>=20?'boulevard':'local')});
  }
  records.sort((a,b)=>Number(a.urban)-Number(b.urban)||cmp(a.id,b.id)||cmp(a.ak,b.ak)||cmp(a.bk,b.bk));
  const ribbons=makeRoadRibbons(records.map(r=>r.road)),roadIndex=new SpatialIndex(),byRoad=new Map(),cache=new Map();
  records.forEach((r,rank)=>{r.rank=rank;r.ribbon=ribbons.get(r.road);r.bounds=bounds(r.ribbon.poly);roadIndex.add(r,r.bounds);byRoad.set(r.original,r);});
  const {chains,runs}=makeChains(records),runIndex=new SpatialIndex();
  for(const run of runs)if(run.urban)runIndex.add(run,run.bounds);
  const junctions=makeJunctions(records),junctionIndex=new SpatialIndex();
  for(const j of junctions)junctionIndex.add(j,j.bounds);
  const runJunctions=new Map();
  for(const j of junctions)for(const arm of j.arms){
    const run=arm.record.run;
    if(!runJunctions.has(run))runJunctions.set(run,new Set());
    runJunctions.get(run).add(j);
  }

  function surfacePolygons(road){
    const r=byRoad.get(road);if(!r)return [];
    if(!r.urban)return copyPolygons(r.ribbon.triangles);
    if(cache.has(r))return copyPolygons(cache.get(r));
    const cutters=roadIndex.query(r.bounds).filter(other=>other.rank<r.rank && !continuation(r,other));
    const polygons=[];
    for(const source of r.ribbon.triangles){
      let pieces=[source];const height=(x,z)=>triangleHeight(source,x,z);
      for(const other of cutters){
        // A shared XYZ junction is topological evidence of the same street level,
        // including a new street's graded mouth on an existing street/highway.
        // Restrict this exception to the junction footprint and equal explicit
        // tiers/layers; bridges and tunnels keep the strict same-plane test.
        const localJunctions=r.urban && ['street','highway'].includes(other.road.kind??'street') &&
          ['tier','layer'].every(k=>property(r.road,k,0)===property(other.road,k,0)) ?
          [...(runJunctions.get(r.run)||[])].filter(j=>runJunctions.get(other.run)?.has(j)) : [];
        for(const tri of other.ribbon.triangles){
          const localCuts=localJunctions.map(j=>intersection(tri,[
            [j.p[0]-j.radius,j.p[1],j.p[2]-j.radius],[j.p[0]+j.radius,j.p[1],j.p[2]-j.radius],
            [j.p[0]+j.radius,j.p[1],j.p[2]+j.radius],[j.p[0]-j.radius,j.p[1],j.p[2]+j.radius]
          ])).filter(Boolean);
          const next=[];
          for(const poly of pieces){
            const hit=intersection(poly,tri);
            if(hit && samePlane(hit,height,tri))next.push(...subtractPolygon(poly,tri).outside.filter(p=>area(p)>EPS));
            else if(hit && localCuts.length){
              let residual=[poly];
              for(const cut of localCuts)residual=residual.flatMap(p=>subtractPolygon(p,cut).outside.filter(p=>area(p)>EPS));
              next.push(...residual);
            }else next.push(poly);
          }
          pieces=next;if(!pieces.length)break;
        }
        if(!pieces.length)break;
      }
      polygons.push(...pieces);
    }
    cache.set(r,copyPolygons(polygons));return copyPolygons(polygons);
  }

  function plan(x0,z0,size,detailed=true){
    if(![x0,z0,size].every(Number.isFinite)||size<=0)throw new RangeError('plan requires finite x0,z0 and positive size');
    const rect={minX:x0,minZ:z0,maxX:x0+size,maxZ:z0+size},parts=[],fixtures=[];
    const counts={parts:0,markings:0,sidewalkParts:0,sidewalk:0,curb:0,centerline:0,laneDashes:0,
      arrowParts:0,arrows:0,turnArrows:0,crosswalkParts:0,crosswalks:0,stoplines:0,fixtures:0,signals:0,signalJunctions:0,
      junctions:0,urbanJunctions:0,rejected:0,capped:{markings:0,sidewalkParts:0,signals:0,signalJunctions:0}};
    const maxMark=detailed?LIMITS.markings:LIMITS.lowMarkings,maxWalk=detailed?LIMITS.sidewalkParts:LIMITS.lowSidewalkParts;
    const candidates=[],turnSites=[];let activeGroup=null,order=0;
    function grouped(run,type,fn,turn=false){
      const group={run:run.sourceRun??run,type,parts:[],order:order++,turn,invalid:false};
      activeGroup=group;fn();activeGroup=null;
      // Select all valid owned strokes together. A glyph straddling a chunk edge
      // can have fewer owned strokes here; its neighbours own the remainder.
      if(group.parts.length && !group.invalid){candidates.push(group);return group;}
      if(group.invalid)counts.rejected+=group.parts.length;
      return null;
    }
    const owned=(x,z)=>x>=x0 && x<x0+size && z>=z0 && z<z0+size;
    const nearbyJunctions=junctionIndex.query(rect);
    counts.junctions=nearbyJunctions.filter(j=>owned(j.p[0],j.p[2])).length;
    counts.urbanJunctions=nearbyJunctions.filter(j=>j.urban && owned(j.p[0],j.p[2])).length;
    function central(box,run){
      return junctionIndex.query(box.bounds).some(j=>Math.abs(run.height(j.p[0],j.p[2])-j.p[1])<.3 &&
        distanceToPolygon(j.p[0],j.p[2],box.poly)<j.radius-EPS);
    }
    function pavementBlocked(box,run,record,walk){
      for(const other of roadIndex.query(box.bounds)){
        // Paint on a continuous mitered run is not a crossing. Walk/curb still
        // test its own pavement: an inside-bend miter must never become an obstacle.
        if(!walk && (other===record || other.run===run || other.run===run.sourceRun || continuation(record,other)))continue;
        for(const tri of other.ribbon.triangles){
          const hit=intersection(box.poly,tri);
          if(hit && samePlane(hit,run.height,tri,walk?.3:LEVEL))return true;
        }
      }
      return false;
    }
    function emit(run,s,lat,w,h,d,angle,offset,type,base,record){
      const walk=type==='sidewalk'||type==='curb';
      const box=boxFor(run,s,lat,w,h,d,angle,offset,base);
      const isOwned=owned(box.part.x,box.part.z);
      if(!isOwned && !activeGroup?.turn)return false;
      const reject=()=>{if(isOwned)counts.rejected++;if(activeGroup?.turn)activeGroup.invalid=true;return false;};
      record??=atStation(run,s);
      if(run.sourceRun && box.poly.some(p=>{
        const source=run.sourceRun,dx=p[0]-source.a[0],dz=p[2]-source.a[2];
        const along=dx*source.ux+dz*source.uz,lateral=dx*source.uz-dz*source.ux;
        return along< -EPS || along>source.s1-source.s0+EPS || Math.abs(lateral)>source.width/2+EPS ||
          Math.abs(source.height(p[0],p[2])-run.height(p[0],p[2]))>LEVEL;
      }))return reject();
      if(central(box,run)||pavementBlocked(box,run,record,walk))return reject();
      if(!isOwned)return false;
      box.part.material=type==='centerline'?'yellow':walk?(type==='curb'?'metal':'concrete'):'white';
      if(activeGroup)activeGroup.parts.push(box.part);
      else candidates.push({run:run.sourceRun??run,type,parts:[box.part],order:order++});
      return true;
    }
    // All longitudinal placement has a CHAIN station phase. Collinear raw splits
    // are merged first, so even thousands of splits do not multiply boxes.
    function spans(run,range,step,length,fn){
      const first=Math.max(0,Math.floor((range[0]-length)/step));
      const last=Math.ceil(range[1]/step);
      for(let n=first;n<=last;n++){
        const lo=Math.max(run.s0,n*step),hi=Math.min(run.s1,n*step+length);
        if(hi-lo>.08)fn((lo+hi)/2,hi-lo-.025);
      }
    }

    if(detailed){
      // Treatments are candidates, not an early claim on the entire paint budget.
      // Existing approaches are allowed only at a real urban junction.
      for(const j of nearbyJunctions.filter(j=>j.urban))for(const arm of j.arms){
        const r=arm.record,run={a:j.p,s0:0,s1:1,ux:arm.ux,uz:arm.uz,
          g:(r.b[1]-r.a[1])/r.length*(r.ak===j.key?1:-1),segments:[],sourceRun:r.run};
        run.gx=run.g*run.ux;run.gz=run.g*run.uz;
        run.height=(x,z)=>j.p[1]+run.gx*(x-j.p[0])+run.gz*(z-j.p[2]);
        const distance=j.radius+2.2,origin=[j.p[0]+arm.ux*distance,j.p[1],j.p[2]+arm.uz*distance];
        grouped(run,'crosswalkParts',()=>{
          for(let lateral=-r.width/2+.9;lateral<=r.width/2-.8;lateral+=.95)
            emit(run,0,lateral,.45,.018,2.8,0,.065,'crosswalkParts',origin,r);
        });
        const stop=[j.p[0]+arm.ux*(distance+3),j.p[1],j.p[2]+arm.uz*(distance+3)];
        emit(run,0,-r.width/4,r.width/2-.9,.018,.35,0,.065,'stoplines',stop,r);
        if(r.urban && r.lanes===4){
          const rx=arm.uz,rz=-arm.ux;
          const turns=[-1,1].filter(sign=>j.arms.some(other=>
            Math.abs(other.ux*arm.ux+other.uz*arm.uz)<.7 && sign*(other.ux*rx+other.uz*rz)>.7));
          if(!turns.length)continue;
          const sign=turns[(j.rank+r.run.rank)%turns.length],angle=sign*Math.PI/2;
          const ahead=Math.min(45,j.radius+18),lat=-r.width/8;
          const p=[j.p[0]+arm.ux*ahead+rx*lat,j.p[1],j.p[2]+arm.uz*ahead+rz*lat];
          const elbow=[p[0]-arm.ux*1.1,p[1],p[2]-arm.uz*1.1];
          const tip=[elbow[0]+sign*rx*1.1,p[1],elbow[2]+sign*rz*1.1];
          const glyph=grouped(run,'arrowParts',()=>{
            emit(run,0,0,.17,.018,2.2,Math.PI,.065,'arrowParts',p,r);
            emit(run,0,0,.17,.018,1.1,angle,.065,'arrowParts',
              [elbow[0]+sign*rx*.55,p[1],elbow[2]+sign*rz*.55],r);
            for(const head of [-1,1]){
              const a=angle+head*Math.PI/4,dx=arm.ux*Math.cos(a)+rx*Math.sin(a),dz=arm.uz*Math.cos(a)+rz*Math.sin(a);
              emit(run,0,0,.17,.018,1.1,a,.065,'arrowParts',[tip[0]-dx*.55,p[1],tip[2]-dz*.55],r);
            }
          },true);
          if(glyph)turnSites.push({run:r.run,x:p[0],z:p[2],ux:-arm.ux,uz:-arm.uz});
        }
      }
    }

    for(const run of runIndex.query(rect)){
      const range=localRange(run,rect,run.width/2+run.walk+8);if(!range)continue;
      const paintStep=2.8;
      // Low LOD deliberately retains just sparse double-yellow and walk/curb.
      if(detailed)spans(run,range,12,12,(s,len)=>grouped(run,'centerline',()=>{
        for(const side of [-1,1])emit(run,s,side*.18,.13,.018,len,0,.045,'centerline');
      }));
      else spans(run,range,24,5,(s,len)=>{
        const lo=s-(len+.025)/2,hi=s+(len+.025)/2;
        for(let a=lo;a<hi-EPS;a+=paintStep){const b=Math.min(a+paintStep,hi);
          for(const side of [-1,1])emit(run,(a+b)/2,side*.18,.13,.018,b-a-.025,0,.045,'centerline');}
      });
      if(detailed && run.lanes===4)spans(run,range,12,4,(s,len)=>grouped(run,'laneDashes',()=>{
        for(const side of [-1,1])emit(run,s,side*run.width/4,.13,.018,len,0,.065,'laneDashes');
      }));
      if(detailed)for(let n=Math.max(0,Math.ceil((range[0]-40)/72));n*72+36<=range[1]+5;n++){
        const s=n*72+36;if(s<run.s0+4||s>run.s1-4)continue;
        for(const side of [-1,1]){
          const lat=side*run.width/(run.lanes===4?8:4),angle=side>0?0:Math.PI;
          const x=run.a[0]+run.ux*(s-run.s0)+run.uz*lat,z=run.a[2]+run.uz*(s-run.s0)-run.ux*lat;
          if(turnSites.some(site=>site.run===run && side*(run.ux*site.ux+run.uz*site.uz)>.98 &&
            Math.hypot(x-site.x,z-site.z)<8))continue;
          grouped(run,'arrowParts',()=>{
            emit(run,s,lat,.17,.018,2.4,angle,.065,'arrowParts');
            // Procedural shaft and two diagonal head strokes, no external texture.
            for(const head of [-1,1])emit(run,s+side*.85,lat+head*.38,.17,.018,1.1,angle-side*head*Math.PI/4,.065,'arrowParts');
          });
        }
      }
      // Detailed parts use the exact plane basis, allowing long continuous boxes.
      // Low LOD retains the short yaw-only fallback on grades.
      const walkStep=detailed?12:Math.min(24,.35/Math.max(Math.abs(run.g),.001));
      spans(run,range,walkStep,walkStep,(s,len)=>{
        for(const side of [-1,1]){
          if(run.walk>0)emit(run,s,side*(run.width/2+.24+run.walk/2),run.walk,.18,len,0,.16,'sidewalk');
          emit(run,s,side*(run.width/2+.12),.24,.22,len,0,.14,'curb');
        }
      });
    }

    const walkCandidates=candidates.filter(g=>g.type==='sidewalk'||g.type==='curb');
    const markCandidates=candidates.filter(g=>g.type!=='sidewalk'&&g.type!=='curb');
    const chosen=[...selectGroups(markCandidates,maxMark,
      {centerline:30,laneDashes:20,arrowParts:15,crosswalkParts:30,stoplines:5}),
      ...selectGroups(walkCandidates,maxWalk,{sidewalk:1,curb:1})].sort((a,b)=>a.order-b.order);
    for(const group of chosen){
      parts.push(...group.parts);counts[group.type]+=group.parts.length;
      counts[group.type==='sidewalk'||group.type==='curb'?'sidewalkParts':'markings']+=group.parts.length;
      if(group.type==='arrowParts')counts.arrows++;
      if(group.turn)counts.turnArrows++;
      if(group.type==='crosswalkParts')counts.crosswalks++;
    }
    counts.capped.markings=markCandidates.reduce((n,g)=>n+g.parts.length,0)-counts.markings;
    counts.capped.sidewalkParts=walkCandidates.reduce((n,g)=>n+g.parts.length,0)-counts.sidewalkParts;

    if(detailed){
      let selected=0;
      for(const j of nearbyJunctions.filter(j=>j.signal)){
        const proposed=[];
        for(const arm of j.arms.slice(0,4)){
          const r=arm.record,distance=Math.max(22,j.radius+6),rx=arm.uz,rz=-arm.ux;
          const cx=j.p[0]+arm.ux*distance,cz=j.p[2]+arm.uz*distance;
          const local=roadIndex.query({minX:cx-2,maxX:cx+2,minZ:cz-2,maxZ:cz+2})
            .filter(v=>v.route===r.route).map(v=>({r:v,p:projection(v,cx,cz)}))
            .sort((a,b)=>a.p.distance-b.p.distance||a.r.rank-b.r.rank)[0];
          if(!local || local.p.distance>1 || Math.abs(local.r.ux*arm.ux+local.r.uz*arm.uz)<.98)continue;
          const x=cx+rx*(local.r.width/2+3.2),z=cz+rz*(local.r.width/2+3.2),y=local.p.y;
          if(!owned(x,z))continue;
          if(junctionIndex.query({minX:x-20,maxX:x+20,minZ:z-20,maxZ:z+20}).some(v=>
            Math.hypot(x-v.p[0],z-v.p[2])<20 && Math.abs(y-v.p[1])<3))continue;
          const fake={a:[x,y,z],s0:0,s1:1,ux:arm.ux,uz:arm.uz,g:0,gx:0,gz:0,height:()=>y};
          const footprint=boxFor(fake,0,0,.6,.1,.6,0,0);
          if(pavementBlocked(footprint,fake,local.r,true))continue;
          proposed.push({id:`urban-signal:${j.key}:${Math.atan2(arm.ux,arm.uz).toFixed(5)}`,
            kind:'signal',x,y,z,yaw:Math.atan2(arm.ux,arm.uz)});
        }
        if(!proposed.length)continue;
        if(selected>=LIMITS.signalJunctions){counts.capped.signalJunctions++;counts.capped.signals+=proposed.length;continue;}
        selected++;counts.signalJunctions++;
        for(const f of proposed){if(fixtures.length<LIMITS.signals)fixtures.push(f);else counts.capped.signals++;}
      }
    }
    counts.parts=parts.length;counts.fixtures=fixtures.length;counts.signals=fixtures.length;
    return {parts,fixtures,counts};
  }

  const stats=Object.freeze({roads:records.length,urbanRoads:records.filter(r=>r.urban).length,
    routes:new Set(records.map(r=>r.route)).size,routeChains:chains.length,
    urbanRuns:runs.filter(r=>r.urban).length,junctions:junctions.length,
    urbanJunctions:junctions.filter(j=>j.urban).length,
    signalJunctions:junctions.filter(j=>j.signal).length,cellSize:CELL,
    sameLevelTolerance:LEVEL,ownership:'existing-first, then lexicographic stable id; same-route miter joints exempt',limits:LIMITS});
  const clearAt=(x,z,y,pad=0)=>junctionIndex.query({minX:x-pad-20,maxX:x+pad+20,minZ:z-pad-20,maxZ:z+pad+20}).some(j=>j.urban&&Math.abs(j.p[1]-y)<.5&&Math.hypot(x-j.p[0],z-j.p[2])<j.radius+pad);
  return {surfacePolygons,plan,stats,clearAt};
}

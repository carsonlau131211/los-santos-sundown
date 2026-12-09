/** Deterministic 15 km atlas. Pure world DATA: no Three.js, random state or render objects.
 * Heights are absolute Y-up metres. Only equal-level intersections join the graph.
 * Water is at WATER_LEVEL; groundAt preserves the entire legacy square at .18.
 */
export const WORLD_SIZE = 15000;
export const WATER_LEVEL = -0.18;
export const ZONES = [
  { id:'downtown', name:'洛聖都市中心', en:'Downtown', x:0, z:0 },
  { id:'hills', name:'好麥塢山莊', en:'Vinewood Hills', x:-1650, z:-2450 },
  { id:'beach', name:'威斯普奇海灘', en:'Vespucci Beach', x:-4750, z:1000 },
  { id:'airport', name:'洛聖都國際機場', en:'Los Santos International Airport', x:-2800, z:4300 },
  { id:'desert', name:'布萊恩郡沙漠', en:'Grand Senora Desert', x:3650, z:-1800 },
  { id:'chiliad', name:'乞力耶德山', en:'Mount Chiliad', x:2400, z:-4950 }
];
export const POIS = [
  {id:'bank',name:'太平洋銀行',x:9,z:-22,kind:'bank'},
  {id:'store',name:'武裝國度槍店',x:-57,z:28,kind:'store'},
  {id:'garage',name:'洛聖都改車王',x:57,z:71,kind:'garage'},
  {id:'observatory',name:'格里菲斯天文台',x:-1650,z:-2450,kind:'landmark'},
  {id:'pier',name:'聖莫尼卡碼頭',x:-5210,z:1200,kind:'port'},
  {id:'lsia',name:'洛聖都國際機場',x:-2450,z:4300,kind:'airport'},
  {id:'base',name:'桑庫多軍事基地',x:4300,z:3300,kind:'base'},
  {id:'summit',name:'乞力耶德山頂跳台',x:2400,z:-4950,kind:'summit'},
  {id:'desert-store',name:'沙漠加油站',x:3650,z:-1800,kind:'store'},
  {id:'trailer-town',name:'沙漠拖車小鎮',x:3790,z:-1660,kind:'landmark'},
  {id:'beach-garage',name:'海岸車庫',x:-4650,z:1140,kind:'garage'},
  {id:'lsia-airliner',name:'民航機登機點',x:-2800,z:5050,kind:'boarding'},
  {id:'lsia-stunt',name:'特技飛機登機點',x:-3150,z:4650,kind:'boarding'},
  {id:'base-tank',name:'軍事基地戰車',x:4300,z:3300,kind:'boarding'},
  {id:'base-heli',name:'軍事基地直升機',x:4420,z:3300,kind:'boarding'},
  {id:'pier-boat',name:'碼頭遊艇登船點',x:-5210,z:1200,kind:'boarding'}
];
export const RUNWAYS = [
  {id:'lsia-primary',ax:-2800,az:3150,bx:-2800,bz:5650,y:8.18,width:80},
  {id:'lsia-secondary',ax:-3150,az:3250,bx:-3150,bz:5450,y:8.18,width:65},
  {id:'base-runway',ax:4600,az:2750,bx:4600,bz:3850,y:22.18,width:55}
];
export const SPAWNS = [
  {id:'lsia-airliner',type:'airliner',x:-2800,y:8.7,z:5050,yaw:0},
  {id:'lsia-stunt',type:'stunt',x:-3150,y:8.7,z:4650,yaw:0},
  {id:'base-tank',type:'tank',x:4300,y:22.65,z:3300,yaw:0},
  {id:'base-heli',type:'heli',x:4420,y:22.8,z:3300,yaw:0},
  {id:'pier-boat',type:'boat',x:-5216,y:WATER_LEVEL,z:1204,yaw:Math.PI/2}
];
const clamp=(v,a=0,b=1)=>Math.max(a,Math.min(b,v));
const smooth=v=>{v=clamp(v);return v*v*(3-2*v);};
const lerp=(a,b,t)=>a+(b-a)*t;
const core=(x,z)=>Math.abs(x)<=360&&Math.abs(z)<=360;
/** A fjord-like legacy bay opens continuously onto the western Pacific. */
export function coastAt(z) {
  const w=smooth((Math.abs(z)-360)/640);
  return lerp(-184,-5120+95*Math.sin(z/1100)+55*Math.sin(z/430),w);
}
export function isWater(x,z) {return x<coastAt(z);}
function patch(x,z,cx,cz,h,halfX,halfZ,blend,base) {
  const d=Math.max(Math.abs(x-cx)-halfX,Math.abs(z-cz)-halfZ);
  return lerp(h,base,smooth(d/blend));
}
function naturalGround(x,z) {
  if(core(x,z))return .18;
  const shore=coastAt(z), inland=x-shore;
  const coreBlend=smooth((Math.max(Math.abs(x),Math.abs(z))-360)/250);
  if(inland<0)return lerp(.18,-.4-18*smooth(-inland/550),coreBlend);
  const legacy=smooth((Math.max(Math.abs(x),Math.abs(z))-360)/650);
  const undulation=11+8*Math.sin(x/710)*Math.cos(z/870)+5*Math.sin((x+z)/340);
  const hill=165*Math.exp(-(((x+1650)/1600)**2+((z+2450)/1400)**2));
  const desert=42*Math.exp(-(((x-3650)/2400)**2+((z+1800)/2100)**2));
  let h=.18+legacy*(undulation+hill+desert)*smooth(inland/280);
  // The rounded cone has a flat 85m summit and a broad low-grade foothill.
  const radius=Math.hypot(x-2400,z+4950);
  const mountain=800*smooth((2200-radius)/2115);
  h=Math.max(h,mountain);
  h=patch(x,z,-1650,-2450,145.18,450,450,400,h);
  h=patch(x,z,-4750,1000,2.18,350,430,230,h);
  h=patch(x,z,3650,-1800,48.18,450,450,400,h);
  h=patch(x,z,-2800,4400,8.18,850,1450,300,h);
  h=patch(x,z,4300,3300,22.18,650,650,280,h);
  // Dry sand grades into the seabed continuously at the coastline.
  return lerp(.18,lerp(-.4,h,smooth(inland/35)),coreBlend);
}
export const ROADS=[];
const raw=[];
let serial=0;
const p=(x,z,y=naturalGround(x,z))=>({x,z,y});
function path(id,points,width=14,kind='street',maxStep=130) {
  for(let i=1;i<points.length;i++) {
    const a=points[i-1],b=points[i],n=Math.max(1,Math.ceil(Math.hypot(b.x-a.x,b.z-a.z)/maxStep));
    for(let j=0;j<n;j++)raw.push({id:`${id}:${serial++}`,ax:lerp(a.x,b.x,j/n),az:lerp(a.z,b.z,j/n),ay:lerp(a.y,b.y,j/n),bx:lerp(a.x,b.x,(j+1)/n),bz:lerp(a.z,b.z,(j+1)/n),by:lerp(a.y,b.y,(j+1)/n),width,kind,route:id});
  }
}
// Legacy street coordinates and all original service positions are unchanged.
const xs=[-108,-54,0,54,108,162,216],zs=[-108,-54,0,54,108,162];
for(const x of xs)path(`legacy-x${x}`,[p(x,x>125?-125:-222,.18),p(x,420,.18)],12);
for(const z of zs)path(`legacy-z${z}`,[p(-130,z,.18),p(348,z,.18)],12);
// Connected local streets: 120 blocks over three outlying inhabited districts.
for(const id of ['hills','beach','desert']) {
  const c=ZONES.find(v=>v.id===id),step=id==='beach'?100:140;
  const y=naturalGround(c.x,c.z);
  for(let i=-3;i<=3;i++) {
    path(`${id}-avenue${i}`,[p(c.x+i*step,c.z-3*step,y),p(c.x+i*step,c.z+3*step,y)],12);
    path(`${id}-street${i}`,[p(c.x-3*step,c.z+i*step,y),p(c.x+3*step,c.z+i*step,y)],12);
  }
}
// Regional arterials. Bridges have real deck heights and long gradual ramps.
path('hills-arterial',[p(0,0,.18),p(0,-500,.18),p(-700,-1200,45),p(-1650,-2450,145.18)],20);
path('beach-bay-bridge',[p(0,0,.18),p(0,700,12),p(-500,1000,24),p(-4250,1000,24),p(-4750,1000,2.18)],24,'bridge');
path('airport-arterial',[p(0,0,.18),p(54,420,.18),p(-700,1500,18),p(-1700,2500,15),p(-2450,3500,8.18),p(-2450,4300,8.18),p(-2800,4300,8.18)],22);
path('desert-arterial',[p(0,0,.18),p(1000,-800,18),p(2300,-1800,42),p(3650,-1800,48.18)],22);
path('coast-road',[p(-4750,1000,2.18),p(-4500,2200,6),p(-4000,2900,8.18),p(-2800,4300,8.18)],18);
path('southern-arterial',[p(-2800,4300,8.18),p(-500,4600,20),p(2400,4300,30),p(4300,3300,22.18)],22);
path('base-arterial',[p(3650,-1800,48.18),p(4500,300,36),p(4300,3300,22.18)],20);
// Pier connects directly to the beach grid; water remains water under its deck.
path('pier-access',[p(-4750,1000,2.18),p(-4750,1200,2.18),p(-4900,1200,4.18),p(-5210,1200,4.18)],10,'pier');
for(const r of RUNWAYS)path(r.id,[p(r.ax,r.az,r.y),p(r.bx,r.bz,r.y)],r.width,'runway');
path('lsia-taxiway',[p(-2450,4300,8.18),p(-2800,4300,8.18),p(-3150,4300,8.18)],28,'taxiway');
path('lsia-service',[p(-2450,3500,8.18),p(-3400,3500,8.18),p(-3400,5300,8.18),p(-2450,5300,8.18),p(-2450,4300,8.18)],14);
path('base-access',[p(4300,3300,22.18),p(4420,3300,22.18),p(4600,3300,22.18)],18);
// A ~34.2km outer belt: tunnels retain a separate surface below mountains.
const ring=[];const ringN=192;
for(let i=0;i<=ringN;i++){const t=2*Math.PI*i/ringN;ring.push(p(200+5500*Math.cos(t),-200+5400*Math.sin(t),40));}
export const RING_LENGTH=ring.slice(1).reduce((s,b,i)=>s+Math.hypot(b.x-ring[i].x,b.z-ring[i].z),0);
export const RING_SPEED=86;
for(let i=1;i<ring.length;i++) {
  const a=ring[i-1],b=ring[i],x=(a.x+b.x)/2,z=(a.z+b.z)/2;
  path('ring',[a,b],30,naturalGround(x,z)>65?'tunnel':isWater(x,z)?'bridge':'highway');
}
for(const id of ['hills','beach','airport','desert']) {
  const c=ZONES.find(v=>v.id===id);let q=ring[0],d=Infinity;
  for(const v of ring){const n=Math.hypot(v.x-c.x,v.z-c.z);if(n<d){d=n;q=v;}}
  const start=p(c.x,c.z),points=[start];
  if(d<500) {
    // A near belt cannot be reached with a 30m vertical wall: use a long
    // tangential interchange leg, crossing the belt without joining it.
    const dx=q.x-start.x,dz=q.z-start.z;
    points.push(p((q.x+start.x)/2-dz/d*800,(q.z+start.z)/2+dx/d*800,(start.y+q.y)/2));
  }
  points.push(q);
  path(`${id}-belt-ramp`,points,18,'ramp');
}
// Winding summit ascent: 2.5 turns, 16.75km, maximum grade below 10%.
const ascent=[];
for(let i=0;i<=240;i++) {
  const t=i/240,r=2100*(1-t),angle=t*Math.PI*5;
  ascent.push(p(2400+r*Math.cos(angle),-4950+r*Math.sin(angle)));
}
path('summit-approach',[p(3650,-1800,48.18),p(4500,-3500,45),ascent[0]],16);
path('chiliad-ascent',ascent,11,'trail');
path('summit-platform',[p(2400,-4950,800),p(2400,-5020,800),p(2470,-5020,800),p(2470,-4950,800),p(2400,-4950,800)],34,'platform');
// Explicit two-level crossing: express flyover and local road, connected ONLY
// by a 500m ramp. The crossing itself is deliberately not a graph junction.
path('east-local',[p(1000,-800,18),p(1200,-800,18),p(1800,-800,18)],16);
path('east-flyover',[p(1500,-1300,38),p(1500,-300,38)],22,'bridge');
path('east-interchange',[p(1800,-800,18),p(2000,-300,38),p(1500,-300,38)],16,'ramp');

const CELL=240;
const key=(x,z)=>`${x},${z}`;
function indexSegments(segments,pad=0) {
  const grid=new Map();
  for(const s of segments){const r=s.width/2+pad;
    for(let x=Math.floor((Math.min(s.ax,s.bx)-r)/CELL);x<=Math.floor((Math.max(s.ax,s.bx)+r)/CELL);x++)
      for(let z=Math.floor((Math.min(s.az,s.bz)-r)/CELL);z<=Math.floor((Math.max(s.az,s.bz)+r)/CELL);z++){
        const k=key(x,z);if(!grid.has(k))grid.set(k,[]);grid.get(k).push(s);
      }
  }return grid;
}
// Split at real same-level intersections using a spatial candidate grid, not O(n²).
const rawGrid=indexSegments(raw),cuts=raw.map(()=>[0,1]),rawIndex=new Map(raw.map((s,i)=>[s,i]));
const pairs=new Set();
for(const bucket of rawGrid.values())for(let i=0;i<bucket.length;i++)for(let j=i+1;j<bucket.length;j++) {
  const a=bucket[i],b=bucket[j],ia=rawIndex.get(a),ib=rawIndex.get(b),pk=ia<ib?`${ia}/${ib}`:`${ib}/${ia}`;
  if(pairs.has(pk))continue;pairs.add(pk);
  const ux=a.bx-a.ax,uz=a.bz-a.az,vx=b.bx-b.ax,vz=b.bz-b.az,den=ux*vz-uz*vx;
  if(Math.abs(den)<1e-7)continue;
  const dx=b.ax-a.ax,dz=b.az-a.az,t=(dx*vz-dz*vx)/den,u=(dx*uz-dz*ux)/den;
  if(t < -1e-7||t>1+1e-7||u < -1e-7||u>1+1e-7)continue;
  if(Math.abs(lerp(a.ay,a.by,t)-lerp(b.ay,b.by,u))>.025)continue;
  cuts[ia].push(clamp(t));cuts[ib].push(clamp(u));
}
for(let i=0;i<raw.length;i++) {
  const s=raw[i],ts=[...new Set(cuts[i].map(t=>Math.round(t*1e9)/1e9))].sort((a,b)=>a-b);
  for(let j=1;j<ts.length;j++) {
    const a=ts[j-1],b=ts[j];if(b-a<1e-7)continue;
    ROADS.push({...s,id:`${s.id}.${j}`,ax:lerp(s.ax,s.bx,a),az:lerp(s.az,s.bz,a),ay:lerp(s.ay,s.by,a),bx:lerp(s.ax,s.bx,b),bz:lerp(s.az,s.bz,b),by:lerp(s.ay,s.by,b)});
  }
}
const grid=indexSegments(ROADS,40);
const emptyCell=Object.freeze([]);
// An expanded static index already stores each candidate once per cell. Hot
// ground/wheel queries need neither a Set nor temporary projection objects.
function cellAt(x,z){return grid.get(key(Math.floor(x/CELL),Math.floor(z/CELL)))||emptyCell;}
for(const s of ROADS){s.dx=s.bx-s.ax;s.dz=s.bz-s.az;s.invLen2=1/(s.dx*s.dx+s.dz*s.dz);s.dy=s.by-s.ay;s.halfWidth=s.width*.5;s.fillsGround=!['bridge','pier','tunnel'].includes(s.kind);}
function candidates(x,z,r=0){if(!r)return cellAt(x,z);const out=new Set();for(let i=Math.floor((x-r)/CELL);i<=Math.floor((x+r)/CELL);i++)for(let j=Math.floor((z-r)/CELL);j<=Math.floor((z+r)/CELL);j++)for(const s of grid.get(key(i,j))||[])out.add(s);return out;}
function project(x,z,s) {
  const dx=s.bx-s.ax,dz=s.bz-s.az,t=clamp(((x-s.ax)*dx+(z-s.az)*dz)/(dx*dx+dz*dz));
  const px=lerp(s.ax,s.bx,t),pz=lerp(s.az,s.bz,t);
  return {x:px,y:lerp(s.ay,s.by,t),z:pz,segment:s,t,distance:Math.hypot(x-px,z-pz)};
}
/** Indexed rectangle query returns the same shared objects held in ROADS. */
export function roadsIn(x0,z0,x1,z1) {
  const loX=Math.min(x0,x1),hiX=Math.max(x0,x1),loZ=Math.min(z0,z1),hiZ=Math.max(z0,z1),out=new Set();
  for(let x=Math.floor(loX/CELL);x<=Math.floor(hiX/CELL);x++)for(let z=Math.floor(loZ/CELL);z<=Math.floor(hiZ/CELL);z++)for(const s of grid.get(key(x,z))||[]){
    const r=s.width/2;if(Math.max(s.ax,s.bx)+r>=loX&&Math.min(s.ax,s.bx)-r<=hiX&&Math.max(s.az,s.bz)+r>=loZ&&Math.min(s.az,s.bz)-r<=hiZ)out.add(s);
  }return [...out];
}
/** Natural cut/fill shoulders fade smoothly 32m outside the road pavement.
 * Elevated bridges, piers and tunnels do not fill the land beneath their decks. */
function terrainSample(x,z,cell) {
  if(core(x,z))return .18;
  const h=naturalGround(x,z);if(isWater(x,z))return h;
  let best=0,target=h;
  for(const s of cell){if(!s.fillsGround)continue;
    const t=clamp(((x-s.ax)*s.dx+(z-s.az)*s.dz)*s.invLen2),dx=x-s.ax-t*s.dx,dz=z-s.az-t*s.dz,d2=dx*dx+dz*dz;
    if(d2>(s.halfWidth+32)**2)continue;
    const w=1-smooth((Math.sqrt(d2)-s.halfWidth)/32);
    if(w>best){best=w;target=s.ay+t*s.dy;if(best===1)break;}
  }
  // A north-facing summit escarpment gives the signed 800m launch deck an
  // actual drop, instead of resting on the cone's broad, almost-flat crown.
  // Apply after road shoulders so their cut/fill cannot refill the launch gap.
  // The existing platform remains a supported elevated surface over this cut.
  const launchCut=130*smooth((-z-5020)/45)*smooth((z+5330)/100)*
    (1-smooth((Math.abs(x-2400)-30)/45));
  return lerp(h,target,best)-launchCut;
}
export function groundAt(x,z){return core(x,z) ? .18 : terrainSample(x,z,cellAt(x,z));}
/** Keep a road below an overpass at the player's current elevation. */
export function surfaceAt(x,z,yHint=Infinity){
  const cell=cellAt(x,z), ground=terrainSample(x,z,cell),finite=Number.isFinite(yHint);
  let best=ground,nearest=finite&&ground<=yHint+3?Math.abs(ground-yHint):Infinity;
  for(const s of cell){const t=clamp(((x-s.ax)*s.dx+(z-s.az)*s.dz)*s.invLen2),dx=x-s.ax-t*s.dx,dz=z-s.az-t*s.dz;
    if(dx*dx+dz*dz>(s.halfWidth+.15)**2)continue;
    const y=s.ay+t*s.dy;if(!finite){if(y>best)best=y;}else if(y<=yHint+3&&Math.abs(y-yHint)<nearest){best=y;nearest=Math.abs(y-yHint);}
  }
  return best;
}
export function regionAt(x,z) {
  // The southeastern military reservation belongs to the desert district,
  // rather than the geographically closest airport touring area.
  if(x>=3100&&z>=1000)return ZONES.find(v=>v.id==='desert');
  return ZONES.reduce((a,b)=>Math.hypot(a.x-x,a.z-z)<=Math.hypot(b.x-x,b.z-z)?a:b);
}
export function nearestRoad(x,z,yHint=Infinity) {
  let best=null,score=Infinity;
  // Expand index search; finite height hints include vertical distance in scoring.
  for(let radius=0;radius<=20000;radius=radius?radius*2:CELL) {
    for(const s of candidates(x,z,radius)) {
      const q=project(x,z,s),d=Number.isFinite(yHint)?Math.hypot(q.distance,(q.y-yHint)*2):q.distance;
      if(d<score){score=d;best=q;}
    }
    if(best&&score<Math.max(CELL,radius))break;
  }return best;
}
const nodes=[],adj=[],nodeMap=new Map(),ends=new Map();
const nodeKey=(x,y,z)=>`${Math.round(x*1000)},${Math.round(y*1000)},${Math.round(z*1000)}`;
function node(x,y,z){const k=nodeKey(x,y,z);if(!nodeMap.has(k)){nodeMap.set(k,nodes.length);nodes.push({x,y,z});adj.push([]);}return nodeMap.get(k);}
for(const s of ROADS){const a=node(s.ax,s.ay,s.az),b=node(s.bx,s.by,s.bz),cost=Math.hypot(s.bx-s.ax,s.bz-s.az,s.by-s.ay);adj[a].push({to:b,cost});adj[b].push({to:a,cost});ends.set(s,[a,b,cost]);}
/** Shortest connected, level-aware path from/to nearest road projections.
 * Input points use {x,z,y?}. Returned points carry absolute road heights.
 * No crossing shortcut or teleport to the other overpass level is possible. */
export function routeBetween(a,b) {
  const start=nearestRoad(a.x,a.z,a.y??Infinity),finish=nearestRoad(b.x,b.z,b.y??Infinity);
  if(!start||!finish)return [];
  const [sa,sb,sl]=ends.get(start.segment),[ta,tb,tl]=ends.get(finish.segment);
  const dist=new Float64Array(nodes.length);dist.fill(Infinity);const prev=new Int32Array(nodes.length);prev.fill(-1);
  // Binary min heap keeps long route planning inexpensive.
  const heap=[];
  const push=(id,d)=>{let i=heap.length;heap.push([id,d]);while(i){const p=(i-1)>>1;if(heap[p][1]<=d)break;heap[i]=heap[p];i=p;}heap[i]=[id,d];};
  const pop=()=>{const out=heap[0],v=heap.pop();if(heap.length){let i=0;while(true){let c=i*2+1;if(c>=heap.length)break;if(c+1<heap.length&&heap[c+1][1]<heap[c][1])c++;if(heap[c][1]>=v[1])break;heap[i]=heap[c];i=c;}heap[i]=v;}return out;};
  for(const [n,d] of [[sa,start.t*sl],[sb,(1-start.t)*sl]])if(d<dist[n]){dist[n]=d;push(n,d);}
  while(heap.length){const [n,d]=pop();if(d!==dist[n])continue;for(const e of adj[n]){const nd=d+e.cost;if(nd<dist[e.to]){dist[e.to]=nd;prev[e.to]=n;push(e.to,nd);}}}
  let last=dist[ta]+finish.t*tl<=dist[tb]+(1-finish.t)*tl?ta:tb;
  const bestCost=Math.min(dist[ta]+finish.t*tl,dist[tb]+(1-finish.t)*tl);
  const point=q=>({x:q.x,y:q.y,z:q.z});
  if(start.segment===finish.segment&&Math.abs(start.t-finish.t)*sl<=bestCost)return [point(start),point(finish)];
  if(!Number.isFinite(bestCost))return [];
  const sequence=[];for(let n=last;n!==-1;n=prev[n])sequence.push(nodes[n]);sequence.reverse();
  return [point(start),...sequence.map(point),point(finish)].filter((q,i,all)=>!i||Math.hypot(q.x-all[i-1].x,q.z-all[i-1].z,q.y-all[i-1].y)>1e-5);
}
export const ATLAS_STATS={roadSegments:ROADS.length,graphNodes:nodes.length,localStreetSpacing:140,worldSize:WORLD_SIZE};

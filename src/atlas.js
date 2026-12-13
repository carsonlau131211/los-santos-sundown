/** Deterministic 50 km atlas. Pure world DATA: no Three.js, random state or render objects.
 * Heights are absolute Y-up metres. Only equal-level intersections join the graph.
 * Water is at WATER_LEVEL; groundAt preserves the entire legacy square at .18.
 */
import { planUrbanNetwork } from './urban-network.js';
export const WORLD_SIZE = 50000;
export const HALF_BOUND = WORLD_SIZE / 2;
export const CHUNK_METRES = 1000;
export const GRID_COUNT = WORLD_SIZE / CHUNK_METRES;
export function gridAt(x,z) {
  const cell=v=>Math.max(0,Math.min(GRID_COUNT-1,Math.floor((v+HALF_BOUND)/CHUNK_METRES)));
  return {x:cell(x),z:cell(z)};
}
export const SUMMIT_HEIGHT = 1200;
export const SEA_BRIDGE_LENGTH = 12000;
export const SEA_BRIDGE_HEIGHT = 65;
export const SEA_BRIDGE_WIDTH = 32;
export const SEA_BRIDGE_ROUTE = 'pacific-sea-bridge';
export const SEA_BRIDGE_ENDPOINTS = Object.freeze({
  west:Object.freeze({x:-16800,z:10500,y:SEA_BRIDGE_HEIGHT}),
  east:Object.freeze({x:-4800,z:10500,y:SEA_BRIDGE_HEIGHT})
});
export const SEA_BRIDGE = Object.freeze({route:SEA_BRIDGE_ROUTE,length:SEA_BRIDGE_LENGTH,
  height:SEA_BRIDGE_HEIGHT,width:SEA_BRIDGE_WIDTH,...SEA_BRIDGE_ENDPOINTS});
export const ISLAND = Object.freeze({x:-19300,z:10500,radiusX:2500,radiusZ:5000});
export const OUTLYING_SITES = Object.freeze([
  {id:'island-lighthouse',name:'太平洋島燈塔',x:-20500,z:10500,kind:'landmark',region:'beach'},
  {id:'island-north',name:'海島北岬',x:-19300,z:14500,kind:'landmark',region:'beach'},
  {id:'island-south',name:'海島南灣',x:-19300,z:6500,kind:'port',region:'beach'},
  {id:'north-vista',name:'北境高山觀景臺',x:2400,z:-23000,kind:'landmark',region:'chiliad'},
  {id:'redwood-overlook',name:'紅木森林觀景臺',x:-3500,z:-18000,kind:'landmark',region:'hills'},
  {id:'desert-canyon',name:'東北沙漠峽谷',x:23000,z:-19000,kind:'landmark',region:'desert'},
  {id:'eastern-ridge',name:'東部荒野山脊',x:23000,z:-1800,kind:'landmark',region:'desert'},
  {id:'eastern-city',name:'東都河濱',x:22000,z:7500,kind:'landmark',region:'downtown'},
  {id:'south-airfield',name:'南境航空觀景臺',x:14000,z:23000,kind:'airport',region:'airport'},
  {id:'southern-harbor',name:'南部深水港',x:-3500,z:23000,kind:'port',region:'airport'}
]);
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
  {id:'spawn-flyover-ramp',name:'出生區高架匝道',x:54,z:68,y:.18,kind:'landmark'},
  {id:'downtown-shopfronts',name:'出生區商店街',x:-5.4,z:39,y:.18,kind:'landmark'},
  {id:'downtown-cove-mart',name:'海灣便利店入口',x:-59.5,z:20.5,y:.18,kind:'landmark'},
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
  {id:'pier-boat',name:'碼頭遊艇登船點',x:-5210,z:1200,kind:'boarding'},
  {id:'fib',name:'FIB 聯邦調查局',x:540,z:162,kind:'fib'},
  {id:'sea-bridge-west',name:'跨海大橋海島端',...SEA_BRIDGE_ENDPOINTS.west,kind:'landmark'},
  {id:'sea-bridge-east',name:'跨海大橋大陸端',...SEA_BRIDGE_ENDPOINTS.east,kind:'landmark'},
  {id:'sea-bridge-ramp',name:'跨海大橋上橋匝道',x:-3500,z:9250,kind:'landmark'},
  ...OUTLYING_SITES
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
  const legacy=lerp(-184,-5120+95*Math.sin(z/1100)+55*Math.sin(z/430),w);
  return lerp(legacy,-4800,smooth((Math.abs(z)-7500)/1500));
}
function islandRadius(x,z) {return Math.hypot((x-ISLAND.x)/ISLAND.radiusX,(z-ISLAND.z)/ISLAND.radiusZ);}
export function isWater(x,z) {return x<coastAt(z)&&islandRadius(x,z)>1;}
function patch(x,z,cx,cz,h,halfX,halfZ,blend,base) {
  const d=Math.max(Math.abs(x-cx)-halfX,Math.abs(z-cz)-halfZ);
  return lerp(h,base,smooth(d/blend));
}
function naturalGround(x,z,summitHeight=SUMMIT_HEIGHT) {
  if(core(x,z))return .18;
  const shore=coastAt(z), inland=x-shore;
  const coreBlend=smooth((Math.max(Math.abs(x),Math.abs(z))-360)/250);
  if(inland<0){
    const r=islandRadius(x,z), islandHeight=54+18*Math.sin((x+19300)/1100)*Math.cos((z-10500)/1700);
    // Continuous submerged shelf, shoreline and dry island; never fill the sea span.
    if(r<1.12)return r>1?lerp(-.4,-18.4,smooth((r-1)/.12)):lerp(-.4,islandHeight,smooth((1-r)/.12));
    return lerp(.18,-.4-18*smooth(-inland/550),coreBlend);
  }
  const legacy=smooth((Math.max(Math.abs(x),Math.abs(z))-360)/650);
  const undulation=11+8*Math.sin(x/710)*Math.cos(z/870)+5*Math.sin((x+z)/340);
  const hill=165*Math.exp(-(((x+1650)/1600)**2+((z+2450)/1400)**2));
  const desert=42*Math.exp(-(((x-3650)/2400)**2+((z+1800)/2100)**2));
  let h=.18+legacy*(undulation+hill+desert)*smooth(inland/280);
  // Outlying regional terrain fades in outside the old 15km square.
  const expansion=smooth((Math.max(Math.abs(x),Math.abs(z))-7500)/2500);
  const northRange=310*Math.exp(-(((x-1800)/6500)**2+((z+20000)/4200)**2));
  const easternMesa=130*Math.exp(-(((x-19500)/6500)**2+((z+14000)/6500)**2));
  h+=expansion*(30+20*Math.sin(x/2600)*Math.cos(z/2800)+northRange+easternMesa);
  // Same 85m crown and 2200m foothill: only the summit gains height.
  const radius=Math.hypot(x-2400,z+4950);
  const mountain=summitHeight*smooth((2200-radius)/2115);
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
function path(id,points,width=14,kind='street',maxStep=130,metadata={}) {
  for(let i=1;i<points.length;i++) {
    const a=points[i-1],b=points[i],n=Math.max(1,Math.ceil(Math.hypot(b.x-a.x,b.z-a.z)/maxStep));
    for(let j=0;j<n;j++)raw.push({id:`${id}:${serial++}`,ax:lerp(a.x,b.x,j/n),az:lerp(a.z,b.z,j/n),ay:lerp(a.y,b.y,j/n),bx:lerp(a.x,b.x,(j+1)/n),bz:lerp(a.z,b.z,(j+1)/n),by:lerp(a.y,b.y,(j+1)/n),width,kind,route:id,...metadata});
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
// Michael spawns on legacy-x0, which already runs to z=420. The old sloped
// 24m-wide duplicate ran through the car roof and every crossing on that street.
// Share the original street to its endpoint; rise only beyond the hand-built pavement.
// Keep old downstream road/traffic IDs: the replaced 0..700 alignment used six raw stations.
serial+=3;
path('beach-bay-bridge',[p(0,420,.18),p(0,700,12)],24,'ramp');
path('beach-bay-bridge',[p(0,700,12),p(-500,1000,24),p(-4250,1000,24),p(-4750,1000,2.18)],24,'bridge');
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
  path('ring',[a,b],30,naturalGround(x,z,800)>65?'tunnel':isWater(x,z)?'bridge':'highway');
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
// Winding summit ascent: 3.25 turns, ~21.7km, maximum grade below 13%.
const ascent=[];
for(let i=0;i<=312;i++) {
  const t=i/312,r=2100*(1-t),angle=t*Math.PI*6.5;
  ascent.push(p(2400+r*Math.cos(angle),-4950+r*Math.sin(angle)));
}
path('summit-approach',[p(3650,-1800,48.18),p(4500,-3500,45),ascent[0]],16);
path('chiliad-ascent',ascent,11,'trail');
path('summit-platform',[p(2400,-4950,SUMMIT_HEIGHT),p(2400,-5020,SUMMIT_HEIGHT),p(2470,-5020,SUMMIT_HEIGHT),p(2470,-4950,SUMMIT_HEIGHT),p(2400,-4950,SUMMIT_HEIGHT)],34,'platform');
// Explicit two-level crossing: express flyover and local road, connected ONLY
// by a 500m ramp. The crossing itself is deliberately not a graph junction.
path('east-local',[p(1000,-800,18),p(1200,-800,18),p(1800,-800,18)],16);
path('east-flyover',[p(1500,-1300,38),p(1500,-300,38)],22,'bridge');
path('east-interchange',[p(1800,-800,18),p(2000,-300,38),p(1500,-300,38)],16,'ramp');

const legacyRoadRaw=raw.slice();
// New interstates leave existing district anchors, never scale legacy roads or belt.
// Terrain-aware control stations give long roads drivable cut/fill, not height teleports.
function interstate(id,coords,width=28) {
  const points=[];
  for(let i=0;i<coords.length;i++){
    if(!i){points.push(p(...coords[i]));continue;}
    const a=coords[i-1],b=coords[i],n=Math.ceil(Math.hypot(b[0]-a[0],b[1]-a[1])/250);
    for(let j=1;j<=n;j++)points.push(p(lerp(a[0],b[0],j/n),lerp(a[1],b[1],j/n)));
  }
  path(id,points,width,'highway');
}
path('fib-access',[p(348,162,.18),p(540,162,.18)],14);
interstate('east-interstate',[[3650,-1800],[9000,-1800],[16000,-1800],[23000,-1800]]);
interstate('northeast-interstate',[[23000,-1800],[23000,-10000],[23000,-19000],[11000,-23000],[2400,-23000],[-3500,-18000]]);
interstate('north-interstate',[[4500,-3500],[6500,-7000],[6500,-12000],[6500,-18000],[2400,-23000]]);
interstate('redwood-interstate',[[-1650,-2450],[-3500,-7000],[-3500,-12000],[-3500,-18000]]);
interstate('east-south-interstate',[[4300,3300],[14000,3300],[22000,7500],[22000,16000],[14000,23000],[-3500,23000]]);
interstate('south-coast-interstate',[[-2800,4300],[-3500,7500],[-3500,10500],[-3500,17000],[-3500,23000]]);
interstate('outer-cross-country',[[23000,-1800],[22000,7500]]);
// Both abutments are shore endpoints. Every interior metre is open seawater.
path(SEA_BRIDGE_ROUTE,[p(-16800,10500,SEA_BRIDGE_HEIGHT),p(-4800,10500,SEA_BRIDGE_HEIGHT)],SEA_BRIDGE_WIDTH,'bridge',200);
// ONE mainland approach replaces the old 65m plateau/Y69 highway junction.
// Its real public-road entrance is Y42.34, with 100m of level ground lead-in.
// Most of the approach is straight; one gentle upper bend aligns the final
// 140m level crest with the bridge. Finish the climb BEFORE this level bend:
// sloped miter corners otherwise twist the rendered ribbon above wheel Y.
// Quintic vertical easing avoids slope steps at both ends. Ramp cut/fill is
// shared by terrain, wheel support and navigation.
const mainlandRampLine=[];
const mainStart=p(-3500,9250),mainBend=p(-4350,10200),mainCrest=p(-4660,10500,65);
const mainLength=Math.hypot(mainBend.x-mainStart.x,mainBend.z-mainStart.z);
const mainStations=[0,100];
for(let d=140;d<mainLength;d+=40)mainStations.push(d);
mainStations.push(mainLength);
for(const d of mainStations)mainlandRampLine.push({x:lerp(mainStart.x,mainBend.x,d/mainLength),z:lerp(mainStart.z,mainBend.z,d/mainLength)});
const bendControl1={x:-4470,z:10200+120*950/850},bendControl2={x:-4500,z:10500};
for(let i=1;i<=20;i++){
  const t=i/20,u=1-t;
  mainlandRampLine.push({x:u*u*u*mainBend.x+3*u*u*t*bendControl1.x+3*u*t*t*bendControl2.x+t*t*t*mainCrest.x,
    z:u*u*u*mainBend.z+3*u*u*t*bendControl1.z+3*u*t*t*bendControl2.z+t*t*t*mainCrest.z});
}
let mainlandRampDistance=0;
const mainlandRampStations=mainlandRampLine.map((q,i)=>{
  if(i)mainlandRampDistance+=Math.hypot(q.x-mainlandRampLine[i-1].x,q.z-mainlandRampLine[i-1].z);
  return {...q,d:mainlandRampDistance};
});
export const SEA_BRIDGE_RAMP=Object.freeze({route:'sea-bridge-mainland-approach',width:28,
  entry:Object.freeze({...mainStart}),entryYaw:Math.atan2(mainBend.x-mainStart.x,mainBend.z-mainStart.z)+Math.PI,
  leadIn:100,crest:Object.freeze({...mainCrest}),finish:SEA_BRIDGE_ENDPOINTS.east,
  length:mainlandRampDistance+140});
const mainlandRampPoints=mainlandRampStations.map(q=>{
  const t=clamp((q.d-100)/(mainLength-100)),ease=t*t*t*(10+t*(-15+6*t));
  return p(q.x,q.z,lerp(mainStart.y,SEA_BRIDGE_HEIGHT,ease));
});
mainlandRampPoints.push(p(-4800,10500,65));
const mainlandRampSerial=serial;
path(SEA_BRIDGE_RAMP.route,mainlandRampPoints,SEA_BRIDGE_RAMP.width,'ramp',40);
// The replaced approach occupied eleven raw IDs. Do not renumber island roads
// or unrelated saved traffic simply because this ramp uses finer stations.
serial=mainlandRampSerial+11;
path('sea-bridge-island-approach',[p(-16800,10500,65),p(-18000,10500,65),p(-19300,10500)],28,'ramp');
interstate('island-lighthouse-road',[[-19300,10500],[-20500,10500]],18);
interstate('island-coast-road',[[-19300,6500],[-19300,10500],[-19300,14500]],20);

// Append only after every historical raw route. New same-level junctions are
// split by the same graph pipeline used by GPS, ambient traffic and police.
export const URBAN_NETWORK=planUrbanNetwork({roads:raw.filter(s=>!['desert-arterial','east-local','east-flyover','east-interchange'].includes(s.route)),ground:naturalGround,zones:ZONES,ring,ascent});
for(const r of URBAN_NETWORK)path(r.route,r.points,r.width,r.kind,100,{urban:true,lanes:r.lanes,sidewalk:r.sidewalk,roadClass:r.roadClass});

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
// Retire the northeast diagonal through downtown and its attached demo flyover.
// Keep historical stations above for old-save support and stable downstream IDs;
// NONE enter live road rendering, terrain grading, navigation or traffic indexes.
const retiredRoutes=new Set(['desert-arterial','east-local','east-flyover','east-interchange']);
const retiredRaw=raw.filter(s=>retiredRoutes.has(s.route));
const rawGrid=indexSegments(raw.filter(s=>!retiredRoutes.has(s.route))),cuts=raw.map(()=>[0,1]),rawIndex=new Map(raw.map((s,i)=>[s,i]));
const pairs=new Set();
const gradeSites=new Map();
const gradesGround=s=>!['bridge','pier','tunnel','trail','platform'].includes(s.kind);
for(const bucket of rawGrid.values())for(let i=0;i<bucket.length;i++)for(let j=i+1;j<bucket.length;j++) {
  const a=bucket[i],b=bucket[j],ia=rawIndex.get(a),ib=rawIndex.get(b),pk=ia<ib?`${ia}/${ib}`:`${ib}/${ia}`;
  if(pairs.has(pk))continue;pairs.add(pk);
  const ux=a.bx-a.ax,uz=a.bz-a.az,vx=b.bx-b.ax,vz=b.bz-b.az,den=ux*vz-uz*vx;
  if(Math.abs(den)<1e-7)continue;
  const dx=b.ax-a.ax,dz=b.az-a.az,t=(dx*vz-dz*vx)/den,u=(dx*uz-dz*ux)/den;
  if(t < -1e-7||t>1+1e-7||u < -1e-7||u>1+1e-7)continue;
  const tierGap=Math.abs(lerp(a.ay,a.by,t)-lerp(b.ay,b.by,u));
  if(tierGap>8 && gradesGround(a) && gradesGround(b)){
    const x=lerp(a.ax,a.bx,t),z=lerp(a.az,a.bz,t);
    // Repair only contradictory embankments at real unequal-tier crossings.
    // Preserve the entire mountain/trail and launch escarpment as authored.
    if(!core(x,z) && Math.hypot(x-2400,z+4950)>2300){
      const radius=(a.width+b.width)/2+64,k=`${Math.round(x)},${Math.round(z)}`;
      gradeSites.set(k,{x,z,radius,ax:x,bx:x,az:z,bz:z,width:(radius+32)*2});
    }
  }
  if(tierGap>.025)continue;
  cuts[ia].push(clamp(t));cuts[ib].push(clamp(u));
}
for(let i=0;i<raw.length;i++) {
  const s=raw[i];if(retiredRoutes.has(s.route))continue;
  const ts=[...new Set(cuts[i].map(t=>Math.round(t*1e9)/1e9))].sort((a,b)=>a-b);
  for(let j=1;j<ts.length;j++) {
    const a=ts[j-1],b=ts[j];if(b-a<1e-7)continue;
    ROADS.push({...s,id:`${s.id}.${j}`,ax:lerp(s.ax,s.bx,a),az:lerp(s.az,s.bz,a),ay:lerp(s.ay,s.by,a),bx:lerp(s.ax,s.bx,b),bz:lerp(s.az,s.bz,b),by:lerp(s.ay,s.by,b)});
  }
}
const grid=indexSegments(ROADS,40);
const gradeGrid=indexSegments([...gradeSites.values()]);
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
function terrainSample(x,z,cell,summitHeight=SUMMIT_HEIGHT) {
  if(core(x,z))return .18;
  const h=naturalGround(x,z,summitHeight);if(isWater(x,z))return h;
  if(Math.hypot(x-2400,z+4950)<=2300&&cell.some(s=>s.urban))cell=cell.filter(s=>!s.urban);
  let best=0,target=h;
  for(const s of cell){if(!s.fillsGround)continue;
    const t=clamp(((x-s.ax)*s.dx+(z-s.az)*s.dz)*s.invLen2),dx=x-s.ax-t*s.dx,dz=z-s.az-t*s.dz,d2=dx*dx+dz*dz;
    if(d2>(s.halfWidth+32)**2)continue;
    const w=1-smooth((Math.sqrt(d2)-s.halfWidth)/32);
    if(w>best){best=w;target=s.ay+t*s.dy;if(best===1)break;}
  }
  // At the level ramp mouth, the public highway's rising embankment overlaps
  // the first few ramp metres. Cut only the ACTUAL ramp pavement there, not
  // highway pavement under a distant ramp shoulder. The road tiers themselves
  // stay intact in surfaceAt; old-save terrain must not inherit this new cut.
  if(summitHeight===SUMMIT_HEIGHT && Math.hypot(x-mainStart.x,z-mainStart.z)<80){
    for(const s of cell){if(s.route!==SEA_BRIDGE_RAMP.route)continue;
      const t=clamp(((x-s.ax)*s.dx+(z-s.az)*s.dz)*s.invLen2),dx=x-s.ax-t*s.dx,dz=z-s.az-t*s.dz;
      if(dx*dx+dz*dz>s.halfWidth*s.halfWidth)continue;
      target=Math.min(lerp(h,target,best),s.ay+t*s.dy);best=1;
    }
  }
  let repair=0;
  if(summitHeight===SUMMIT_HEIGHT && Math.hypot(x-2400,z+4950)>2200){
    for(const site of gradeGrid.get(key(Math.floor(x/CELL),Math.floor(z/CELL)))||emptyCell)
      repair=Math.max(repair,1-smooth((Math.hypot(x-site.x,z-site.z)-site.radius)/32));
  }
  if(repair){
    // A winning-segment tie used to switch terrain by 34m on the hills
    // arterial when its shoulder overlapped the elevated district grid.
    // Continuous envelopes are independent of segment/index ordering: fill
    // first, then cut, so an upper road's embankment cannot bury a lower one.
    // Deck selection remains height-aware in surfaceAt; tiers never merge.
    let filled=h;
    for(const s of cell){if(!s.fillsGround)continue;
      const t=clamp(((x-s.ax)*s.dx+(z-s.az)*s.dz)*s.invLen2),dx=x-s.ax-t*s.dx,dz=z-s.az-t*s.dz,d2=dx*dx+dz*dz;
      if(d2>(s.halfWidth+32)**2)continue;
      const w=1-smooth((Math.sqrt(d2)-s.halfWidth)/32);
      filled=Math.max(filled,lerp(h,s.ay+t*s.dy,w));
    }
    let cut=filled;
    for(const s of cell){if(!s.fillsGround)continue;
      const t=clamp(((x-s.ax)*s.dx+(z-s.az)*s.dz)*s.invLen2),dx=x-s.ax-t*s.dx,dz=z-s.az-t*s.dz,d2=dx*dx+dz*dz;
      if(d2>(s.halfWidth+32)**2)continue;
      const w=1-smooth((Math.sqrt(d2)-s.halfWidth)/32);
      cut=Math.min(cut,lerp(filled,s.ay+t*s.dy,w));
    }
    target=lerp(lerp(h,target,best),cut,repair);
    best=1;
  }
  // A north-facing summit escarpment gives the signed 1200m launch deck an
  // actual drop, instead of resting on the cone's broad, almost-flat crown.
  // Apply after road shoulders so their cut/fill cannot refill the launch gap.
  // The existing platform remains a supported elevated surface over this cut.
  const launchCut=130*smooth((-z-5020)/45)*smooth((z+5330)/100)*
    (1-smooth((Math.abs(x-2400)-30)/45));
  const surface=lerp(h,target,best)-launchCut;
  // The civic forecourt and building floor share the access-road datum. The
  // old 800m save sampler must retain its original, unmodified hillside.
  if(summitHeight===SUMMIT_HEIGHT && x>515 && x<605 && z>90 && z<190){
    const shoulder=Math.max(535-x,x-585,110-z,z-170,0);
    return lerp(.18,surface,smooth(shoulder/20));
  }
  return surface;
}
export function groundAt(x,z){return core(x,z) ? .18 : terrainSample(x,z,cellAt(x,z));}
// Retain the actual v1.2 mountain and cut/fill shoulders for ground-point saves.
// This is a migration-only sampler, not an alternate gameplay terrain surface.
const legacySegments=legacyRoadRaw.filter(s=>!['chiliad-ascent','summit-platform'].includes(s.route) && !(s.route==='beach-bay-bridge'&&s.kind==='ramp')); // Former approach was a non-filling bridge in v1.2.
function legacyPath(points,width,kind){
  for(let i=1;i<points.length;i++){
    const a=points[i-1],b=points[i],n=Math.max(1,Math.ceil(Math.hypot(b.x-a.x,b.z-a.z)/130));
    for(let j=0;j<n;j++)legacySegments.push({ax:lerp(a.x,b.x,j/n),az:lerp(a.z,b.z,j/n),ay:lerp(a.y,b.y,j/n),
      bx:lerp(a.x,b.x,(j+1)/n),bz:lerp(a.z,b.z,(j+1)/n),by:lerp(a.y,b.y,(j+1)/n),width,kind});
  }
}
const oldAscent=[];
for(let i=0;i<=240;i++){
  const t=i/240,r=2100*(1-t),angle=t*Math.PI*5,x=2400+r*Math.cos(angle),z=-4950+r*Math.sin(angle);
  oldAscent.push({x,z,y:naturalGround(x,z,800)});
}
legacyPath(oldAscent,11,'trail');
legacyPath([p(2400,-4950,800),p(2400,-5020,800),p(2470,-5020,800),p(2470,-4950,800),p(2400,-4950,800)],34,'platform');
for(const s of legacySegments){s.dx=s.bx-s.ax;s.dz=s.bz-s.az;s.invLen2=1/(s.dx*s.dx+s.dz*s.dz);
  s.dy=s.by-s.ay;s.halfWidth=s.width*.5;s.fillsGround=!['bridge','pier','tunnel'].includes(s.kind);}
const legacyGrid=indexSegments(legacySegments,40);
/** Exact v1.2 ground in its saved +/-7500m bounds. Only migrate saves whose Y
 * matched this surface; airborne saves, bridge decks and XYZ anchors stay fixed. */
export function legacyGroundAt(x,z){
  if(core(x,z))return .18;
  const cell=legacyGrid.get(key(Math.floor(x/CELL),Math.floor(z/CELL)))||emptyCell;
  return terrainSample(x,z,cell,800);
}

// Migration only. A grounded old save on a removed road may settle onto the
// surviving floor at the SAME XZ; this is never a gameplay support surface.
const retiredGrid=indexSegments(retiredRaw,1);
export function retiredRoadHeightAt(x,z,y){
  if(![x,z,y].every(Number.isFinite))return null;
  for(const s of retiredGrid.get(key(Math.floor(x/CELL),Math.floor(z/CELL)))||emptyCell){
    const q=project(x,z,s);
    if(q.distance<=s.width/2+.5 && Math.abs(q.y-y)<=.75)return q.y;
  }
  return null;
}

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
  if(z>=10440 && z<=10560 && x>=-18000 && x<=-3600)return ZONES.find(v=>v.id==='beach');
  if(Math.max(Math.abs(x),Math.abs(z))>7500){
    const id=x<-15000?'beach':z>15000?'airport':z>0?(x>9000?'downtown':'airport'):
      x>10000?'desert':z<-15000&&x>-1000?'chiliad':'hills';
    return ZONES.find(v=>v.id===id);
  }
  if(x>=3100&&z>=1000)return ZONES.find(v=>v.id==='desert');
  return ZONES.reduce((a,b)=>Math.hypot(a.x-x,a.z-z)<=Math.hypot(b.x-x,b.z-z)?a:b);
}
export function nearestRoad(x,z,yHint=Infinity) {
  let best=null,score=Infinity;
  // Expand index search; finite height hints include vertical distance in scoring.
  for(let radius=0;radius<=WORLD_SIZE;radius=radius?radius*2:CELL) {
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
  while(heap.length){const [n,d]=pop();if(d!==dist[n])continue;if(d>Math.min(dist[ta]+finish.t*tl,dist[tb]+(1-finish.t)*tl))break;for(const e of adj[n]){const nd=d+e.cost;if(nd<dist[e.to]){dist[e.to]=nd;prev[e.to]=n;push(e.to,nd);}}}
  let last=dist[ta]+finish.t*tl<=dist[tb]+(1-finish.t)*tl?ta:tb;
  const bestCost=Math.min(dist[ta]+finish.t*tl,dist[tb]+(1-finish.t)*tl);
  const point=q=>({x:q.x,y:q.y,z:q.z});
  if(start.segment===finish.segment&&Math.abs(start.t-finish.t)*sl<=bestCost)return [point(start),point(finish)];
  if(!Number.isFinite(bestCost))return [];
  const sequence=[];for(let n=last;n!==-1;n=prev[n])sequence.push(nodes[n]);sequence.reverse();
  return [point(start),...sequence.map(point),point(finish)].filter((q,i,all)=>!i||Math.hypot(q.x-all[i-1].x,q.z-all[i-1].z,q.y-all[i-1].y)>1e-5);
}
export const ATLAS_STATS={roadSegments:ROADS.length,graphNodes:nodes.length,localStreetSpacing:140,worldSize:WORLD_SIZE,gridCount:GRID_COUNT,seaBridgeLength:SEA_BRIDGE_LENGTH};

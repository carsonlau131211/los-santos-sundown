import { ROADS, POIS, SPAWNS, groundAt, isWater, regionAt, roadsIn } from './atlas.js';

// Pure planning, shared by proxy/detail. All architectural projections fit the
// reserved axis-aligned envelope, which is also the existing physics broad phase.
const hash=(a,b,s=0)=>{let n=Math.imul(a|0,374761393)^Math.imul(b|0,668265263)^Math.imul(s,1274126177);n=Math.imul(n^(n>>>13),1274126177);return ((n^(n>>>16))>>>0)/4294967296;};
const routes=new Map(),stations=new Map();
const CELL=240,STEP=48,MAX_RADIUS=62;
const key=(x,z)=>`${x},${z}`;
const overlap=(a,b,pad=0)=>Math.abs(a.x-b.x)<(a.w+b.w)/2+pad&&Math.abs(a.z-b.z)<(a.d+b.d)/2+pad;
export const overlapsRoadside=overlap;
const protectedRects=[
  {x:-90,z:0,w:1260,d:1440}, // legacy slabs, airport, ridge and original props
  {x:-2630,z:4400,w:1800,d:2900}, // LSIA runways, taxiways, terminal and aprons
  {x:4460,z:3300,w:1300,d:1400}, // military operations
  {x:4350,z:-2250,w:960,d:1260}, // unindexed Sandy airstrip + apron
  {x:-4990,z:1000,w:80,d:1140}, // promenade
  {x:-1650,z:-2660,w:370,d:140}, // VINEWOOD letters/back stays
  {x:2400,z:-4950,w:4650,d:4650} // mountain trail and summit wilderness
];
export const ROADSIDE_RESERVATIONS=protectedRects;

// Exact capsule versus rectangle distance; a diagonal cannot slip between
// corner/centre samples. Includes endpoint disks and *all* road tiers/kinds.
export function roadRectangleDistance(r,b) {
  const x0=b.x-b.w/2,x1=b.x+b.w/2,z0=b.z-b.d/2,z1=b.z+b.d/2;
  const dx=r.bx-r.ax,dz=r.bz-r.az;
  let lo=0,hi=1;
  for(const [p,q]of [[-dx,r.ax-x0],[dx,x1-r.ax],[-dz,r.az-z0],[dz,z1-r.az]]){
    if(Math.abs(p)<1e-10){if(q<0){lo=2;break;}}else{const t=q/p;if(p<0)lo=Math.max(lo,t);else hi=Math.min(hi,t);}
  }
  if(lo<=hi)return 0;
  const pointRect=(x,z)=>Math.hypot(Math.max(x0-x,0,x-x1),Math.max(z0-z,0,z-z1));
  let distance=Math.min(pointRect(r.ax,r.az),pointRect(r.bx,r.bz));
  for(const [x,z]of [[x0,z0],[x1,z0],[x1,z1],[x0,z1]]){
    const t=Math.max(0,Math.min(1,((x-r.ax)*dx+(z-r.az)*dz)/(dx*dx+dz*dz||1)));
    distance=Math.min(distance,Math.hypot(x-r.ax-dx*t,z-r.az-dz*t));
  }
  return distance;
}
for(const r of ROADS){if(!routes.has(r.route))routes.set(r.route,[]);routes.get(r.route).push(r);}
let routeNumber=0;
for(const [route,segments]of routes){
  const rid=routeNumber++;let distance=0,next=STEP/2;
  for(const r of segments){
    const len=Math.hypot(r.bx-r.ax,r.bz-r.az);
    for(;next<distance+len-1e-7;next+=STEP){
      const t=(next-distance)/len;if(t<0)continue;
      const x=r.ax+(r.bx-r.ax)*t,z=r.az+(r.bz-r.az)*t;
      const k=key(Math.floor(x/CELL),Math.floor(z/CELL));if(!stations.has(k))stations.set(k,[]);
      stations.get(k).push({r,rid,route,n:Math.round(next/STEP),x,z,t});
    }
    distance+=len;
  }
}
function candidatesIn(x0,z0,x1,z1){
  const out=[];
  for(let ix=Math.floor((x0-150)/CELL);ix<=Math.floor((x1+150)/CELL);ix++)for(let iz=Math.floor((z0-150)/CELL);iz<=Math.floor((z1+150)/CELL);iz++)
    for(const s of stations.get(key(ix,iz))||[])for(const side of [-1,1]){
      const {r,rid,n,x:rx,z:rz}=s;
      const groundHighway=r.kind==='highway'&&r.route!=='ring';
      if((r.kind!=='street'&&!groundHighway)||/^legacy-|fib-access|base-access/.test(r.route))continue;
      if(groundHighway&&Math.abs(r.ay+(r.by-r.ay)*s.t-groundAt(rx,rz))>1)continue;
      const region=regionAt(rx,rz)?.id;if(!['beach','hills','desert','airport','downtown','chiliad'].includes(region))continue;
      const town=/avenue|street/.test(r.route),u=hash(rid,Math.floor(n/5),71);
      // Five-station neighbourhoods share one density decision. Quiet gaps,
      // rather than independent random boxes: desert services remain sparse.
      if(u>(region==='desert'?.48:town?.94:.72))continue;
      if(groundHighway&&n%18>2)continue;
      if(region==='desert'&&!groundHighway&&n%5>2)continue;
      const variant=Math.floor(hash(rid,n,side+18)*3);
      const w=region==='airport'?28:region==='hills'?23:region==='desert'?25:22;
      const d=region==='airport'?24:region==='hills'?21:region==='desert'?18:17;
      const len=Math.hypot(r.bx-r.ax,r.bz-r.az),tx=(r.bx-r.ax)/len,tz=(r.bz-r.az)/len;
      const nx=tz*side,nz=-tx*side;
      const ew=Math.abs(tx)*(w+2)+Math.abs(nx)*(d+6),ed=Math.abs(tz)*(w+2)+Math.abs(nz)*(d+6);
      const offset=r.width/2+7+Math.abs(nx)*ew/2+Math.abs(nz)*ed/2;
      const x=rx+nx*offset,z=rz+nz*offset;
      const b={id:`frontage/${r.route}/${n}/${side}`,region,variant,route:r.route,n,side,x,z,rx,rz,tx:tx*-side,tz:tz*-side,nx,nz,
        yaw:Math.atan2(tx,tz),width:w,depth:d,w:Math.abs(tx)*(w+2)+Math.abs(nx)*(d+6),d:Math.abs(tz)*(w+2)+Math.abs(nz)*(d+6),rank:hash(rid,n,side+99)};
      if(x>=x0-MAX_RADIUS&&x<=x1+MAX_RADIUS&&z>=z0-MAX_RADIUS&&z<=z1+MAX_RADIUS)out.push(b);
    }
  return out;
}
export function safeRoadsideLot(b,obstacles=[]) {
  if(protectedRects.some(s=>overlap(b,s,6))||obstacles.some(s=>overlap(b,s,5)))return false;
  if(POIS.concat(SPAWNS).some(p=>Math.abs(b.x-p.x)<b.w/2+175&&Math.abs(b.z-p.z)<b.d/2+175))return false;
  const nearby=roadsIn(b.x-b.w/2-60,b.z-b.d/2-60,b.x+b.w/2+60,b.z+b.d/2+60);
  if(nearby.some(r=>roadRectangleDistance(r,b)<r.width/2+4+(/ramp|bridge|tunnel|trail|platform/.test(r.kind)?18:0)))return false;
  const samples=[];
  for(const dx of [-.5,0,.5])for(const dz of [-.5,0,.5]){
    const x=b.x+dx*b.w,z=b.z+dz*b.d;if(isWater(x,z))return false;samples.push(groundAt(x,z));
  }
  const low=Math.min(...samples),high=Math.max(...samples);
  if(high-low>(b.region==='hills'?4:2.5)||high>230||Math.abs(high-(b.sourceY??groundAt(b.rx,b.rz)))>4)return false;
  b.base=low-.18;b.floor=high+.12;b.slope=high-low;
  return true;
}
export function planRoadsideDistricts({x0,z0,size=1000,obstacles=[]}) {
  const all=candidatesIn(x0-100,z0-100,x0+size+100,z0+size+100).filter(b=>safeRoadsideLot(b,obstacles));
  return all.filter(b=>b.x>=x0&&b.x<x0+size&&b.z>=z0&&b.z<z0+size&&!all.some(a=>a!==b&&overlap(a,b,7)&&(a.rank<b.rank||(a.rank===b.rank&&a.id<b.id)))).sort((a,b)=>a.id.localeCompare(b.id));
}

// Recipe boxes use local X = street tangent, local Z = away from pavement.
// No external texture/asset. Windows/awnings/garage bays give readable fronts
// even in proxy LOD; detailed LOD adds only non-colliding trim.
export function roadsideParts(b,detailed=false) {
  const out=[],w=b.width,d=b.depth,v=b.variant;
  const add=(material,x,y,z,w,h,d,solid=false)=>out.push({material,x,y,z,w,h,d,solid});
  const facade=b.region==='beach'?['coral','mint','butter'][v]:b.region==='desert'?'sand':b.region==='airport'?'warehouse':b.region==='hills'?'white':'cream';
  const h=b.region==='beach'?(v===1?10:6):b.region==='hills'?9:b.region==='airport'?11:b.region==='desert'?6:14;
  const foundation=b.floor-b.base;
  add('concrete',0,b.base+foundation/2,0,w,foundation,d,true);
  add(facade,0,b.floor+h/2,0,w,h,d,true);
  add(b.region==='hills'?'red':'roof',0,b.floor+h+.25,0,w+1,.5,d+1,true);
  const front=-d/2;
  if(b.region==='airport'||b.region==='desert'){
    for(const x of [-w*.27,w*.13]){add('metal',x,b.floor+2.4,front-.08,w*.28,4.8,.14);add('glass',x,b.floor+4,front-.18,w*.24,.8,.1);}
    add('white',w*.4,b.floor+1.5,front-.1,2,3,.16);
    add(b.region==='desert'?'red':'yellow',0,b.floor+h-.9,front-.25,w*.88,.9,.32);
    add('metal',0,b.floor+h+.8,2,w*.24,1,d*.28,true);
    // A shallow supported service shelter stays inside the already reserved
    // projection envelope, not a freestanding petrol canopy across the road.
    add(b.region==='desert'?'red':'metal',0,b.floor+4.65,front-1.15,w*.86,.4,2.6,true);
    for(const x of [-w*.36,w*.36])add('concrete',x,b.floor+2.25,front-2.15,.38,4.5,.38,true);
    if(b.region==='airport'){
      // Stepped sawtooth-like clerestory silhouette rather than a flat cube.
      add('warehouse',0,b.floor+h+1.8,d*.08,w*.66,3.1,d*.62,true);
      add('roof',0,b.floor+h+3.55,d*.08,w*.71,.4,d*.67,true);
      add('glass',0,b.floor+h+2.15,-d*.23-.08,w*.59,1.1,.16);
    }
  }else{
    const floors=b.region==='beach'&&v!==1?1:b.region==='hills'?2:3;
    for(let level=0;level<floors;level++)for(const x of [-w*.3,0,w*.3])add('glass',x,b.floor+1.9+level*(h/floors),front-.12,w*.22,1.8,.18);
    add('metal',w*.34,b.floor+1.4,front-.24,1.7,2.8,.2);
    add(b.region==='beach'?['mint','red','coral'][v]:'roof',0,b.floor+3.6,front-1.2,w+.4,.35,2.5,true);
    add('white',0,b.floor+4.3,front-.2,w*.72,.7,.24);
    if(b.region==='hills'){
      add('cream',w*.2,b.floor+h+1.6,d*.18,w*.55,2.7,d*.55,true);
      add('red',w*.2,b.floor+h+3.15,d*.18,w*.6,.4,d*.6,true);
    }
    if(b.region==='beach'&&v===1){
      // Two-storey walk-up motel: projecting gallery, continuous balustrade,
      // and a chunky vertical sign tower distinguish it from the low shops.
      add('white',0,b.floor+5.4,front-1.12,w+.3,.35,2.5,true);
      add('mint',0,b.floor+6.05,front-2.2,w+.3,1,.25,true);
      add('coral',w*.4,b.floor+h+2,front+1.1,2.5,4,2.4,true);
      add('white',w*.4,b.floor+h+2,front-.17,1.7,2.7,.18);
      add('white',0,b.floor+h+.95,d/2-.25,w+.5,1.4,.5,true);
    }else if(b.region==='beach'&&v===2){
      add('coral',0,b.floor+h+1.1,front+.3,w*.7,1.7,.6,true);
      add('white',0,b.floor+h+1.1,front-.04,w*.54,.8,.12);
    }else if(b.region==='downtown'){
      for(const y of [6.2,10.4]){
        add('concrete',0,b.floor+y,front-1.1,w+.3,.28,2.4,true);
        add('cream',0,b.floor+y+.65,front-2.13,w+.3,1,.24,true);
      }
    }
  }
  if(detailed){
    for(const x of [-w/2+.4,w/2-.4])add('white',x,b.floor+h/2,front-.2,.3,h,.26);
    for(let i=0;i<4;i++)add('white',-w*.35+i*w*.23,b.floor+3.45,front-1.3,.22,.16,2.3);
    if(b.region==='airport')for(let i=0;i<5;i++)add('metal',-w*.4+i*w*.2,b.floor+h/2,front-.2,.12,h,.12);
  }
  return out;
}
export function roadsidePartWorld(b,p) {
  // Front is local negative Z; outward normal points away from the road.
  return {x:b.x+b.tx*p.x+b.nx*p.z,z:b.z+b.tz*p.x+b.nz*p.z,y:p.y,
    w:Math.abs(b.tx)*p.w+Math.abs(b.nx)*p.d,d:Math.abs(b.tz)*p.w+Math.abs(b.nz)*p.d,h:p.h};
}
export function roadsideView(b) {
  // Road centre is an accessible starting point, looking diagonally along the
  // road at the shop front. Heading uses game's yaw (0 = toward negative Z).
  const x=b.rx-b.tx*30,z=b.rz-b.tz*30,y=groundAt(x,z);
  return {id:b.id,region:b.region,x,y,z,yaw:Math.atan2(b.x-x,b.z-z)+Math.PI,
    heading:Math.atan2(b.x-x,b.z-z)+Math.PI,target:{x:b.x,y:b.floor+4,z:b.z},road:{x:b.rx,z:b.rz,route:b.route},building:{x:b.x,z:b.z}};
}

import * as THREE from 'three';
import { ZONES, POIS, ROADS, nearestRoad, routeBetween, groundAt, WORLD_SIZE, isWater, roadsIn } from './atlas.js';

const clamp = (v,a,b) => Math.max(a,Math.min(b,v));
const valid = p => p && Number.isFinite(p.x) && Number.isFinite(p.z);
const copy = p => valid(p) ? {x:p.x,z:p.z,...(Number.isFinite(p.y)?{y:p.y}:{})} : null;
const heightAt = (x,z) => { const h=groundAt(x,z); return Number.isFinite(h)?h:Number.isFinite(h?.y)?h.y:0; };
const glyphs = {fib:'F',bank:'H',store:'▣',garage:'G',airport:'✈',airfield:'✈',runway:'✈',heli:'H',helipad:'H',observatory:'◎',boat:'≈',marina:'≈',hospital:'＋',police:'P',beach:'≈',landmark:'◆',park:'♧',port:'≈',base:'✈',summit:'△'};
const poiKind=p=>p.id==='observatory'?'observatory':p.kind;
const legends = {fib:'FIB 聯邦調查局',bank:'銀行',store:'武器店',garage:'改車王',airport:'機場',airfield:'飛行場',observatory:'天文台',heli:'直升機坪',marina:'碼頭',hospital:'醫院',police:'警局',landmark:'地標'};
const C={land:'#192c33',water:'#0c444c',sand:'#797655',road:'#708084',edge:'#293f48',purple:'#d690ff',white:'#f4f6ea',gold:'#eac875'};
const dist=(a,b)=>Math.hypot(a.x-b.x,a.z-b.z,(a.y??0)-(b.y??0));
const waypointKey=p=>valid(p)?`${p.x.toFixed(3)}:${p.z.toFixed(3)}:${Number.isFinite(p.y)?p.y.toFixed(2):'ground'}`:'';
const destinationHeight=p=>{if(Number.isFinite(p.y))return p.y;const r=nearestRoad(p.x,p.z);return r&&r.distance<Math.max(1,(r.segment?.width??10)/2)?r.y:heightAt(p.x,p.z);};
const escapeHTML=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

/** Pure coordinate operations, shared by gesture handling and regression tests. */
export function projectMap(p,view,w,h){return {x:w/2+(p.x-view.x)*view.scale,z:h/2+(p.z-view.z)*view.scale};}
export function unprojectMap(p,view,w,h){return {x:view.x+(p.x-w/2)/view.scale,z:view.z+(p.z-h/2)/view.scale};}
export function zoomMap(view,factor,p,w,h){const before=unprojectMap(p,view,w,h),scale=clamp(view.scale*factor,view.base*.55,view.base*18);return {...view,scale,x:before.x-(p.x-w/2)/scale,z:before.z-(p.z-h/2)/scale};}
/** One-kilometre atlas cells, inclusive at the outer world boundary. Rows grow south. */
export function mapGridCell(p,size=WORLD_SIZE){
  if(!valid(p)||p.x < -size/2||p.x > size/2||p.z < -size/2||p.z > size/2)return null;
  const count=Math.ceil(size/1000);
  return {x:clamp(Math.floor((p.x+size/2)/1000),0,count-1),z:clamp(Math.floor((p.z+size/2)/1000),0,count-1)};
}
export function mapScaleMetres(scale){return [10,20,50,100,200,500,1000,2000,5000,10000,20000,50000,100000].find(n=>n*scale>=50)||100000;}
/** Clip a segment, including its deck elevation; never invent a route chord. */
export function clipMapSegment(a,b,box){
  const dx=b.x-a.x,dz=b.z-a.z;let lo=0,hi=1;
  for(const [d,q] of [[-dx,a.x-box.minX],[dx,box.maxX-a.x],[-dz,a.z-box.minZ],[dz,box.maxZ-a.z]]){
    if(!d){if(q<0)return null;continue;}const t=q/d;if(d<0)lo=Math.max(lo,t);else hi=Math.min(hi,t);if(lo>hi)return null;
  }
  const at=t=>({x:a.x+dx*t,z:a.z+dz*t,...(Number.isFinite(a.y)&&Number.isFinite(b.y)?{y:a.y+(b.y-a.y)*t}:{})});
  return [at(lo),at(hi)];
}
/** View-dependent scale labels: at most ~40 axis labels, never 2,500 cell labels. */
export function drawWorldGrid(g,v,w,h,{player,selected,cursor}={},size=WORLD_SIZE){
  const half=size/2,count=Math.ceil(size/1000),pitch=1000*v.scale;
  const min=unprojectMap({x:0,z:0},v,w,h),max=unprojectMap({x:w,z:h},v,w,h);
  const x0=clamp(Math.floor((min.x+half)/1000),0,count-1),x1=clamp(Math.floor((max.x+half)/1000),0,count-1);
  const z0=clamp(Math.floor((min.z+half)/1000),0,count-1),z1=clamp(Math.floor((max.z+half)/1000),0,count-1);
  g.save();g.lineWidth=1;g.strokeStyle='#9bc5c030';g.beginPath();
  for(let x=x0;x<=x1+1;x++){const q=projectMap({x:x*1000-half,z:0},v,w,h);g.moveTo(q.x,0);g.lineTo(q.x,h);}
  for(let z=z0;z<=z1+1;z++){const q=projectMap({x:0,z:z*1000-half},v,w,h);g.moveTo(0,q.z);g.lineTo(w,q.z);}g.stroke();
  const cells={current:mapGridCell(player,size),selected:mapGridCell(selected,size),cursor:mapGridCell(cursor,size)};
  for(const [kind,color] of [['cursor','#eac875'],['selected',C.purple],['current','#f4f6ea']]){
    const cell=cells[kind];if(!cell)continue;
    const q=projectMap({x:cell.x*1000-half,z:cell.z*1000-half},v,w,h);
    if(q.x+pitch<0||q.x>w||q.z+pitch<0||q.z>h)continue;
    const left=Math.max(1,q.x),top=Math.max(1,q.z),right=Math.min(w-1,q.x+pitch),bottom=Math.min(h-1,q.z+pitch);
    g.fillStyle=color+'18';g.fillRect(left,top,right-left,bottom-top);g.strokeStyle=color;g.lineWidth=kind==='current'?2.5:1.5;g.strokeRect(left,top,right-left,bottom-top);
    if(pitch>=60){g.font='bold 11px sans-serif';g.textAlign='left';g.textBaseline='top';g.fillStyle=color;g.fillText(`${kind==='current'?'目前':kind==='selected'?'目的地':'游標'} [${cell.x},${cell.z}]`,left+5,top+5);}
  }
  const stride=Math.max(1,Math.ceil(44/Math.max(.001,pitch)));
  g.font='bold 10px sans-serif';g.textBaseline='middle';g.textAlign='center';g.fillStyle='#c2ddda';
  for(let x=x0;x<=x1;x++){if(x%stride&&x!==count-1)continue;const q=projectMap({x:(x+.5)*1000-half,z:0},v,w,h);if(q.x<25||q.x>w-12)continue;g.fillStyle='#102229dd';g.fillRect(q.x-13,3,26,16);g.fillStyle='#c2ddda';g.fillText(String(x),q.x,11);}
  for(let z=z0;z<=z1;z++){if(z%stride&&z!==count-1)continue;const q=projectMap({x:0,z:(z+.5)*1000-half},v,w,h);if(q.z<27||q.z>h-15)continue;g.fillStyle='#102229dd';g.fillRect(3,q.z-8,22,16);g.fillStyle='#c2ddda';g.fillText(String(z),14,q.z);}
  g.restore();return {...cells,stride,count,cellMetres:1000};
}
/** Bounded screen-space water sampling handles islands and both sides of a bay. */
export function drawMapWater(g,v,w,h,query=isWater,pixel=10){
  g.fillStyle=C.land;g.fillRect(0,0,w,h);g.fillStyle=C.water;
  for(let z=0;z<h;z+=pixel){let start=-1;for(let x=0;x<=w+pixel;x+=pixel){const water=x<w&&query(v.x+(x+pixel/2-w/2)/v.scale,v.z+(z+pixel/2-h/2)/v.scale);
    if(water&&start<0)start=x;if(!water&&start>=0){g.fillRect(start,z,x-start,Math.min(pixel,h-z));start=-1;}}
  }
}

export function closestOnRoute(p,points){
  let best={distance:Infinity,index:0,t:0,y:0,along:0},along=0;
  for(let i=1;i<points.length;i++){
    const a=points[i-1],b=points[i],dx=b.x-a.x,dz=b.z-a.z,dy=(b.y??0)-(a.y??0),len=Math.hypot(dx,dz,dy);
    const t=clamp(((p.x-a.x)*dx+(p.z-a.z)*dz+((p.y??0)-(a.y??0))*dy)/(len*len||1),0,1);
    const q={x:a.x+dx*t,z:a.z+dz*t,y:(a.y??0)+dy*t},distance=dist(p,q);
    if(distance<best.distance)best={distance,index:i-1,t,y:q.y,along:along+len*t};along+=len;
  }return best;
}
export function resampleRoute(points,step=3){
  const out=[];for(let i=1;i<points.length;i++){const a=points[i-1],b=points[i],n=Math.max(1,Math.ceil(dist(a,b)/step));if(!out.length)out.push({...a});for(let j=1;j<=n;j++){const t=j/n;out.push({x:a.x+(b.x-a.x)*t,z:a.z+(b.z-a.z)*t,y:(a.y??0)+((b.y??0)-(a.y??0))*t});}}
  return out;
}
function blocked(p,solids,padding=.5){return solids.some(s=>valid(s)&&(p.y??0)<(s.y??0)+(s.h??0)+.2&&(p.y??0)>=(s.y??0)-1&&Math.abs(p.x-s.x)<(s.w??0)/2+padding&&Math.abs(p.z-s.z)<(s.d??0)/2+padding);}
function clearLine(a,b,solids){const n=Math.ceil(dist(a,b)/1.5);for(let i=1;i<=n;i++){const t=i/n;if(blocked({x:a.x+(b.x-a.x)*t,z:a.z+(b.z-a.z)*t,y:(a.y??0)+((b.y??0)-(a.y??0))*t},solids))return false;}return true;}
/** Short pedestrian approach uses a bounded local grid, never a line through a building. */
export function footApproach(a,b,solids=[]){
  if(dist(a,b)<.2)return [a];if(Math.abs((a.y??0)-(b.y??0))>4||dist(a,b)>160)return [];
  if(clearLine(a,b,solids))return [a,b];
  const step=2.5,pad=12,minX=Math.min(a.x,b.x)-pad,minZ=Math.min(a.z,b.z)-pad;
  const nx=Math.ceil((Math.abs(a.x-b.x)+pad*2)/step)+1,nz=Math.ceil((Math.abs(a.z-b.z)+pad*2)/step)+1;
  const point=(ix,iz)=>({x:minX+ix*step,z:minZ+iz*step,y:heightAt(minX+ix*step,minZ+iz*step)});
  const ix=clamp(Math.round((a.x-minX)/step),0,nx-1),iz=clamp(Math.round((a.z-minZ)/step),0,nz-1);
  const start={ix,iz,p:a,g:0,f:dist(a,b),parent:null},open=[start],cost=new Map([[`${ix},${iz}`,0]]);let end=null;
  for(let budget=0;open.length&&budget<2200;budget++){
    let k=0;for(let j=1;j<open.length;j++)if(open[j].f<open[k].f)k=j;
    const n=open.splice(k,1)[0];if(dist(n.p,b)<4&&clearLine(n.p,b,solids)){end=n;break;}
    for(const [dx,dz] of [[1,0],[-1,0],[0,1],[0,-1],[1,1],[1,-1],[-1,1],[-1,-1]]){
      const x=n.ix+dx,z=n.iz+dz;if(x<0||z<0||x>=nx||z>=nz)continue;const p=point(x,z),key=`${x},${z}`,g=n.g+dist(n.p,p);
      if(g>=(cost.get(key)??Infinity)||!clearLine(n.p,p,solids))continue;
      cost.set(key,g);open.push({ix:x,iz:z,p,g,f:g+dist(p,b),parent:n});
    }
  }
  if(!end)return [];const path=[b];for(let n=end;n;n=n.parent)path.unshift(n.p);
  const simplified=[path[0]];for(let i=0;i<path.length-1;){let j=path.length-1;while(j>i+1&&!clearLine(path[i],path[j],solids))j--;simplified.push(path[j]);i=j;}return simplified;
}

const CSS=`
.dialog.mapdlg:has(.expedition-nav){width:min(1120px,96vw);max-height:96dvh;overflow:hidden;padding:8px;border-radius:10px;box-sizing:border-box}
.dialog.mapdlg:has(.expedition-nav)>#dialogtitle,.dialog.mapdlg:has(.expedition-nav)>#dialogcap{display:none}
.dialog.mapdlg:has(.expedition-nav)>#close{right:18px;top:17px;z-index:8;width:34px;height:34px;min-height:34px;background:#233b44;border:1px solid #58737c;border-radius:6px}
.dialog.mapdlg:has(.expedition-nav) .nav-top{padding-right:58px}
.dialog.mapdlg:has(.expedition-nav) #dialogbody{min-height:0}
.expedition-nav{--nav-purple:#d690ff;position:relative;isolation:isolate;background:#102229;color:#f4f6ea;font-family:inherit;border:1px solid #527078;border-radius:12px;overflow:hidden;display:grid;grid-template-columns:minmax(0,1fr) 245px;grid-template-rows:auto minmax(260px,1fr) auto;height:min(78dvh,850px);min-height:380px;text-align:left}
.expedition-nav *{box-sizing:border-box}.expedition-nav .nav-top{grid-column:1/-1;display:flex;justify-content:space-between;align-items:center;gap:12px;padding:13px 16px;border-bottom:1px solid #3a535b;background:#172e35}.expedition-nav .nav-brand{font-size:16px;font-weight:800;letter-spacing:.08em}.expedition-nav .nav-brand small{display:block;font-size:9px;color:#aec6c8;letter-spacing:.23em;margin-top:4px}.expedition-nav .nav-chip{font-size:11px;padding:6px 10px;border:1px solid #9277ac;border-radius:30px;color:#efd9ff;background:#44334f;white-space:nowrap}.expedition-nav .nav-map{position:relative;min-width:0;min-height:0;overflow:hidden}.expedition-nav #bigmap{display:block;width:100%;height:100%;max-height:none;max-width:none;aspect-ratio:auto;margin:0;touch-action:none;cursor:crosshair;outline:none}.expedition-nav #bigmap:focus-visible{box-shadow:inset 0 0 0 3px var(--nav-purple)}.expedition-nav .nav-controls{position:absolute;right:12px;top:12px;display:flex;flex-direction:column;gap:7px}.expedition-nav button{font-family:inherit;color:#f4f6ea;background:#233b44;border:1px solid #58737c;border-radius:6px;min-height:44px;padding:9px 12px;cursor:pointer;font-size:12px;line-height:1.3;transition:background .15s}.expedition-nav button:hover{background:#3e5260}.expedition-nav button:focus-visible{outline:3px solid var(--nav-purple);outline-offset:2px}.expedition-nav button:disabled{opacity:.45;cursor:not-allowed}.expedition-nav .nav-controls button{width:44px;padding:0;font-size:19px;box-shadow:0 2px 12px #0006}.expedition-nav .nav-compass{position:absolute;left:14px;top:14px;border-left:2px solid #c5d8d5;padding-left:9px;font-size:12px;font-weight:700;pointer-events:none}.expedition-nav .nav-compass small{display:block;font-size:9px;letter-spacing:.15em;color:#aec6c8;margin-top:5px}.expedition-nav .nav-aside{padding:15px 13px;background:#152b32;border-left:1px solid #3a535b;overflow:auto;overscroll-behavior:contain}.expedition-nav .nav-aside h3{margin:0 0 8px;font-size:12px;letter-spacing:.13em;color:#b5ccca}.expedition-nav .nav-pois{display:grid;gap:6px}.expedition-nav [data-poi]{text-align:left;display:flex;align-items:center;gap:10px;width:100%}.expedition-nav [data-poi] b{color:#b7e7dc;min-width:22px;text-align:center;font-size:17px}.expedition-nav [data-poi][aria-pressed=true]{border-color:var(--nav-purple);background:#463251;color:#f7eaff}.expedition-nav .nav-districts{display:flex;flex-wrap:wrap;gap:5px;margin:14px 0;font-size:10px;color:#b5cece}.expedition-nav .nav-districts span{border-bottom:1px solid #527078;padding:3px 0;margin-right:7px}.expedition-nav .nav-legend{display:flex;flex-wrap:wrap;gap:8px 12px;font-size:10px;color:#bdcdce}.expedition-nav .nav-legend i{font-style:normal;color:#b7e7dc;margin-right:4px}.expedition-nav .nav-legend .nav-route-key{color:var(--nav-purple)}.expedition-nav .nav-bottom{grid-column:1/-1;border-top:1px solid #3a535b;padding:12px 15px;display:flex;align-items:center;gap:12px;background:#172e35}.expedition-nav .nav-summary{flex:1;min-width:0}.expedition-nav .nav-summary strong{font-size:14px;display:block}.expedition-nav .nav-summary small{display:block;color:#bdcdce;font-size:11px;line-height:1.5;margin-top:4px}.expedition-nav .nav-actions{display:flex;gap:7px}.expedition-nav [data-map-taxi]{background:#d690ff;border-color:#e4b4ff;color:#24162f;font-weight:800}.expedition-nav [data-map-taxi]:hover{background:#e8beff}.expedition-nav .nav-instruction{position:absolute;left:12px;bottom:12px;max-width:calc(100% - 100px);font-size:10px;color:#d8e6df;pointer-events:none;background:#102229d9;padding:6px 8px;border-radius:4px}
@media(max-width:650px){.expedition-nav{height:min(80dvh,780px);min-height:400px;grid-template-columns:1fr;grid-template-rows:auto minmax(210px,1fr) auto auto}.expedition-nav .nav-top{padding:10px 12px}.expedition-nav .nav-brand{font-size:13px}.expedition-nav .nav-chip{font-size:10px}.expedition-nav .nav-aside{border-left:0;border-top:1px solid #3a535b;padding:9px 12px;max-height:155px}.expedition-nav .nav-aside h3{font-size:10px;margin-bottom:6px}.expedition-nav .nav-pois{display:flex;overflow-x:auto;padding-bottom:4px;scrollbar-width:thin}.expedition-nav [data-poi]{min-width:135px;width:auto;flex-shrink:0;padding:8px;font-size:11px}.expedition-nav .nav-districts{margin:6px 0}.expedition-nav .nav-legend{gap:5px 10px;font-size:9px}.expedition-nav .nav-bottom{padding:10px;gap:8px;flex-wrap:wrap}.expedition-nav .nav-summary strong{font-size:12px}.expedition-nav .nav-summary small{font-size:10px}.expedition-nav .nav-actions{width:100%}.expedition-nav .nav-actions button{flex:1}.expedition-nav .nav-instruction{font-size:9px}.expedition-nav .nav-compass{font-size:10px}}
@media(max-height:530px) and (min-width:651px){.expedition-nav{height:78dvh;min-height:270px;grid-template-rows:auto minmax(130px,1fr) auto}.expedition-nav .nav-top{padding:7px 12px}.expedition-nav .nav-bottom{padding:7px 12px}.expedition-nav .nav-instruction{display:none}}
@media(max-height:530px){.dialog.mapdlg:has(.expedition-nav){padding:6px}.dialog.mapdlg:has(.expedition-nav)>#close{top:12px;right:14px;width:32px;height:32px;min-height:32px}.expedition-nav{height:calc(96dvh - 20px);min-height:0;grid-template-columns:minmax(0,1fr) 210px;grid-template-rows:auto minmax(90px,1fr) auto}.expedition-nav .nav-top{padding:7px 12px;min-height:47px}.expedition-nav .nav-brand{font-size:12px}.expedition-nav .nav-brand small{font-size:8px}.expedition-nav .nav-aside{grid-column:2;grid-row:2;max-height:none;border-top:0;border-left:1px solid #3a535b;padding:10px;overflow-y:auto}.expedition-nav .nav-pois{display:grid;overflow:visible}.expedition-nav [data-poi]{width:100%;min-width:0}.expedition-nav .nav-bottom{padding:7px 10px;flex-wrap:nowrap}.expedition-nav .nav-actions{width:auto;flex-shrink:0}.expedition-nav .nav-actions button{font-size:10px;padding:7px 9px;flex:initial}.expedition-nav .nav-summary strong{font-size:11px}.expedition-nav .nav-summary small{font-size:9px}.expedition-nav .nav-instruction{display:none}.expedition-nav .nav-controls{gap:5px;right:8px;top:8px}.expedition-nav .nav-controls button{width:36px;min-height:36px;font-size:17px}}

`;

export function makeNavigation(scene,world,{getPlayer,getWaypoint,setWaypoint,taxi,getMapData=()=>({}),notify=()=>{},close:closeModal=()=>{}}){
  const solids=world?.solids??[],group=new THREE.Group();group.name='GPS / nearby emissive road ribbon';scene?.add(group);
  const material=new THREE.MeshStandardMaterial({color:0xc46cff,emissive:0xbe52ff,emissiveIntensity:2.2,roughness:.5,side:THREE.DoubleSide,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-2});
  let root=null,canvas=null,resizeObserver=null,abort=null,frame=0,route=[],selected=null,routeLength=0,meshVertices=0,closest={distance:Infinity,y:0,along:0},status='選擇目的地',routeKey='',reroutes=0,graphOK=false,approachOK=false,lastBuild=null,elapsed=0,checkAt=0,disposed=false,lastRadar=null;
  let rerouteAt=0,cursor=null,terrainCache=null;
  let view={x:0,z:0,scale:1,base:1},width=600,height=500;
  const bounds={minX:-WORLD_SIZE/2,maxX:WORLD_SIZE/2,minZ:-WORLD_SIZE/2,maxZ:WORLD_SIZE/2};
  const localSolids=(x,z,r=150)=>{let nearby=[];try{nearby=world?.querySolids?.(x,z,r)||[];}catch{}return [...new Set([...solids.filter(s=>valid(s)&&Math.abs(s.x-x)<r+(s.w??0)/2&&Math.abs(s.z-z)<r+(s.d??0)/2),...nearby])];};
  function boundView(){view.x=clamp(view.x,bounds.minX,bounds.maxX);view.z=clamp(view.z,bounds.minZ,bounds.maxZ);}
  function removeMeshes(){for(const m of [...group.children]){group.remove(m);m.geometry.dispose();}meshVertices=0;}
  function syncUI(){
    if(!root)return;root.querySelector('[data-map-status]').textContent=status;
    const cellText=p=>{const c=mapGridCell(p);return c?`[${c.x},${c.z}]`:'境外';};
    root.querySelector('[data-map-grid]').textContent=`目前 ${cellText(getPlayer())} · 目的地 ${valid(getWaypoint())?cellText(getWaypoint()):'—'} · 游標 ${cursor?cellText(cursor):'—'} · 格座標 0–${Math.ceil(WORLD_SIZE/1000)-1}`;
    root.querySelector('[data-map-selected]').textContent=selected?.name|| (valid(getWaypoint())?'自訂導航點':'尚未設定目的地');
    root.querySelector('[data-map-distance]').textContent=graphOK?`GPS ${Math.round(Math.max(0,routeLength-closest.along))} m${approachOK?' · 沿紫色路線前進':' · 終點需自行步行接近'}`:'點選地圖或地標；拖曳平移，雙指縮放。';
    root.querySelector('[data-map-taxi]').disabled=!valid(getWaypoint());root.querySelector('[data-map-clear]').disabled=!valid(getWaypoint());
    for(const b of root.querySelectorAll('[data-poi]'))b.setAttribute('aria-pressed',String(b.dataset.poi===selected?.id));
  }
  function buildRoute(){
    const goal=copy(getWaypoint()),player=getPlayer();routeKey=waypointKey(goal);route=[];routeLength=0;closest={distance:Infinity,y:0,along:0,index:0};graphOK=false;approachOK=false;removeMeshes();lastBuild=null;
    if(!goal){selected=null;status='選擇目的地';syncUI();return;}
    if(!selected||Math.hypot(selected.x-goal.x,selected.z-goal.z)>.2)selected=POIS.find(p=>Math.hypot(p.x-goal.x,p.z-goal.z)<.2)||{...goal,name:'自訂導航點'};
    goal.y=destinationHeight(goal);
    const a=nearestRoad(player.x,player.z,player.y),b=nearestRoad(goal.x,goal.z,goal.y);
    if(!a||!b){status='此處沒有可用道路';syncUI();return;}
    let path;try{path=routeBetween({x:a.x,y:a.y,z:a.z},{x:b.x,y:b.y,z:b.z});}catch{path=[];}
    if(!Array.isArray(path)||path.length<2||!path.every(valid)){status='道路未連通 · 無法規劃路線';syncUI();return;}
    // Only graph-provided elevations are used on bridges, ramps and tunnel decks.
    const graph=path.map(p=>({x:p.x,z:p.z,y:Number.isFinite(p.y)?p.y:heightAt(p.x,p.z)}));
    const approach=footApproach(graph[graph.length-1],goal,localSolids(goal.x,goal.z,190));approachOK=approach.length>0;
    route=approachOK?graph.concat(approach.slice(1)):graph;graphOK=true;
    routeLength=route.slice(1).reduce((s,p,i)=>s+dist(p,route[i]),0);closest=closestOnRoute(player,route);
    status=approachOK?'GPS 導航已啟用':'道路導航 · 步行路段未連通';buildRibbon(player);syncUI();
  }
  function buildRibbon(player){
    removeMeshes();lastBuild={...player};if(!route.length||closest.distance>30||Math.abs((player.y??0)-closest.y)>7)return;
    const vertices=[],half=.85,nearbySolids=localSolids(player.x,player.z,120);
    const box={minX:player.x-105,maxX:player.x+105,minZ:player.z-105,maxZ:player.z+105};
    let travelled=0;
    outer: for(let i=Math.max(0,closest.index-2);i<route.length-1;i++){
      const clipped=clipMapSegment(route[i],route[i+1],box);
      if(i>=closest.index){travelled+=dist(route[i],route[i+1]);if(travelled>450&&!clipped)break;}
      if(!clipped)continue;
      const samples=resampleRoute(clipped,3);
      for(let j=1;j<samples.length;j++){
        const a=samples[j-1],b=samples[j];if(Math.hypot(a.x-player.x,a.z-player.z)>105||Math.hypot(b.x-player.x,b.z-player.z)>105)continue;
        if(blocked(a,nearbySolids,.15)||blocked(b,nearbySolids,.15))continue;
        const dx=b.x-a.x,dz=b.z-a.z,n=Math.hypot(dx,dz);if(n<.01)continue;const ox=-dz/n*half,oz=dx/n*half;
        const v1=[a.x+ox,a.y+.22,a.z+oz],v2=[a.x-ox,a.y+.22,a.z-oz],v3=[b.x+ox,b.y+.22,b.z+oz],v4=[b.x-ox,b.y+.22,b.z-oz];vertices.push(...v1,...v2,...v3,...v2,...v4,...v3);
        if(vertices.length>=7200)break outer;
      }
    }
    if(!vertices.length)return;const geometry=new THREE.BufferGeometry();geometry.setAttribute('position',new THREE.Float32BufferAttribute(vertices,3));geometry.computeVertexNormals();geometry.computeBoundingSphere();
    const mesh=new THREE.Mesh(geometry,material);mesh.name='GPS / purple surface ribbon';mesh.renderOrder=2;group.add(mesh);meshVertices=vertices.length/3;
  }
  function select(p,name){if(!valid(p))return;selected={...p,name:name||p.name||'自訂導航點'};setWaypoint(copy(p));buildRoute();schedulePaint();}
  function fit(){const sx=width/(bounds.maxX-bounds.minX),sz=height/(bounds.maxZ-bounds.minZ);view={x:(bounds.minX+bounds.maxX)/2,z:(bounds.minZ+bounds.maxZ)/2,base:Math.min(sx,sz)*.9,scale:Math.min(sx,sz)*.9};schedulePaint();}
  function centerPlayer(){const p=getPlayer();view.x=p.x;view.z=p.z;view.scale=Math.max(view.scale,view.base*4);schedulePaint();}
  function schedulePaint(){boundView();if(!canvas||frame||disposed)return;frame=requestAnimationFrame(()=>{frame=0;paint();});}
  function zoom(f,p={x:width/2,z:height/2}){view=zoomMap(view,f,p,width,height);schedulePaint();}
  function sizeCanvas(){if(!canvas)return;const r=canvas.getBoundingClientRect(),oldBase=view.base;width=Math.max(1,r.width);height=Math.max(1,r.height);const dpr=Math.min(2,globalThis.devicePixelRatio||1);if(canvas.width!==Math.round(width*dpr))canvas.width=Math.round(width*dpr);if(canvas.height!==Math.round(height*dpr))canvas.height=Math.round(height*dpr);view.base=Math.min(width/(bounds.maxX-bounds.minX),height/(bounds.maxZ-bounds.minZ))*.9;if(oldBase&&view.scale)view.scale*=view.base/oldBase;else view.scale=view.base;schedulePaint();}
  function line(g,a,b,stroke,w){g.strokeStyle=stroke;g.lineWidth=w;g.beginPath();g.moveTo(a.x,a.z);g.lineTo(b.x,b.z);g.stroke();}
  function visibleRoads(v,w,h){const a=unprojectMap({x:-30,z:-30},v,w,h),b=unprojectMap({x:w+30,z:h+30},v,w,h);return Math.max(w,h)/v.scale>6000?ROADS:roadsIn(a.x,a.z,b.x,b.z);}
  function drawTerrain(g,v,w,h){
    const p=q=>projectMap(q,v,w,h),key=`${v.x}:${v.z}:${v.scale}:${w}:${h}`;
    // Cache only static water/land. Live grid, road and action overlays stay uncached.
    if(typeof document!=='undefined'){
      if(terrainCache?.key!==key){const layer=document.createElement('canvas');layer.width=Math.ceil(w);layer.height=Math.ceil(h);const ctx=layer.getContext('2d');if(ctx){drawMapWater(ctx,v,w,h);terrainCache={key,layer};}}
      if(terrainCache?.key===key)g.drawImage(terrainCache.layer,0,0,w,h);else drawMapWater(g,v,w,h);
    }else drawMapWater(g,v,w,h);
    if(v.scale>.08)for(const s of localSolids(v.x,v.z,Math.min(3000,Math.max(w,h)/v.scale))){if(!valid(s))continue;const q=p({x:s.x-(s.w??0)/2,z:s.z-(s.d??0)/2});g.fillStyle=(s.h??0)>30?'#30484f':'#253e44';g.fillRect(q.x,q.z,(s.w??0)*v.scale,(s.d??0)*v.scale);}
    const lo=p({x:bounds.minX,z:bounds.minZ}),hi=p({x:bounds.maxX,z:bounds.maxZ});g.strokeStyle='#aec3b780';g.lineWidth=1.5;g.setLineDash([5,5]);g.strokeRect(lo.x,lo.z,hi.x-lo.x,hi.z-lo.z);g.setLineDash([]);
    g.lineCap='round';g.lineJoin='round';
    // Atlas curves consist of short ordered straight segments; no invented cross-district chords.
    for(const r of visibleRoads(v,w,h)){const a=p({x:r.ax,z:r.az}),b=p({x:r.bx,z:r.bz});if(Math.max(a.x,b.x)<-20||Math.min(a.x,b.x)>w+20||Math.max(a.z,b.z)<-20||Math.min(a.z,b.z)>h+20)continue;
      const highway=/highway|bridge|ramp|motorway/.test(r.kind||''),tunnel=/tunnel/.test(r.kind||'');line(g,a,b,C.edge,Math.max(3,(r.width??10)*v.scale+3));if(tunnel)g.setLineDash([5,4]);line(g,a,b,highway?'#a2a69a':C.road,Math.max(1.8,(r.width??10)*v.scale));g.setLineDash([]);
      if(highway&&v.scale>.35)line(g,a,b,'#d9c48b',.7);
    }
  }
  function drawRoute(g,project,unit=1,w=width,h=height){
    if(route.length<2)return;const segments=[],box={minX:-8,maxX:w+8,minZ:-8,maxZ:h+8};
    for(let i=1;i<route.length;i++){const segment=clipMapSegment(project(route[i-1]),project(route[i]),box);if(segment)segments.push(segment);}
    g.lineJoin=g.lineCap='round';for(const [color,lineWidth] of [['#21142d',7*unit],[C.purple,3.6*unit]]){g.strokeStyle=color;g.lineWidth=lineWidth;g.beginPath();for(const [a,b] of segments){g.moveTo(a.x,a.z);g.lineTo(b.x,b.z);}g.stroke();}
  }
  function icon(g,p,kind,r=10,label='',color='#b7e7dc'){g.save();g.translate(p.x,p.z);g.fillStyle='#102229';g.strokeStyle=color;g.lineWidth=1.5;g.beginPath();g.arc(0,0,r,0,Math.PI*2);g.fill();g.stroke();g.fillStyle=color;g.font=`bold ${r+1}px sans-serif`;g.textAlign='center';g.textBaseline='middle';g.fillText(glyphs[kind]||'◆',0,.5);if(label){g.font='600 11px sans-serif';g.lineWidth=4;g.strokeStyle='#102229';g.textAlign='left';g.strokeText(label,r+5,0);g.fillText(label,r+5,0);}g.restore();}
  function playerIcon(g,p,yaw,r=9){g.save();g.translate(p.x,p.z);g.rotate(-yaw);g.fillStyle=C.white;g.strokeStyle='#102229';g.lineWidth=2;g.beginPath();g.moveTo(0,-r*1.5);g.lineTo(r,r);g.lineTo(0,r*.45);g.lineTo(-r,r);g.closePath();g.fill();g.stroke();g.restore();}
  function paint(){if(!canvas||!root)return;const g=canvas.getContext('2d');if(!g)return;g.setTransform(canvas.width/width,0,0,canvas.height/height,0,0);drawTerrain(g,view,width,height);drawWorldGrid(g,view,width,height,{player:getPlayer(),selected:getWaypoint(),cursor});const project=q=>projectMap(q,view,width,height);drawRoute(g,project);
    // District labels are always also present as readable HTML below the canvas.
    for(const zone of ZONES){const p=project(zone);p.z+=26;if(p.x<0||p.x>width||p.z<0||p.z>height)continue;g.font='700 13px sans-serif';g.textAlign='center';g.strokeStyle='#102229';g.lineWidth=4;g.fillStyle='#b9ccc2';g.strokeText(zone.name,p.x,p.z);g.fillText(zone.name,p.x,p.z);if(view.scale>view.base*1.3&&zone.en){g.font='9px sans-serif';g.fillStyle='#9dafaa';g.fillText(zone.en,p.x,p.z+15);}}
    const occupied=[];for(const poi of POIS){const p=project(poi);if(p.x<-12||p.x>width+12||p.z<-12||p.z>height+12)continue;let label='';if(view.scale>view.base*2.5||selected?.id===poi.id){g.font='600 11px sans-serif';const box={x:p.x+14,z:p.z-9,w:g.measureText(poi.name).width+8,h:18};if(box.x+box.w<width-8&&!occupied.some(b=>box.x<b.x+b.w&&box.x+box.w>b.x&&box.z<b.z+b.h&&box.z+box.h>b.z)){label=poi.name;occupied.push(box);}}icon(g,p,poiKind(poi),selected?.id===poi.id?12:9,label,selected?.id===poi.id?C.purple:'#b7e7dc');}
    const feed=getMapData()||{};
    for(const entity of feed.points||[]){if(!valid(entity))continue;const q=project(entity);g.fillStyle=entity.color||(entity.kind==='cop'?'#8abfff':entity.kind==='guard'?'#fa8a7e':entity.kind==='cash'?C.gold:'#d2ded9');g.strokeStyle='#0b1924';g.lineWidth=1.4;g.beginPath();g.arc(q.x,q.z,3,0,Math.PI*2);g.fill();g.stroke();}
    if(valid(feed.target)){const q=project(feed.target);g.strokeStyle='#ffb07d';g.lineWidth=3;g.beginPath();g.arc(q.x,q.z,12,0,Math.PI*2);g.stroke();g.font='600 11px sans-serif';g.fillStyle='#ffb07d';g.textAlign='center';g.fillText('任務目標',q.x,q.z-18);}
    const goal=getWaypoint();if(valid(goal)){const p=project(goal);g.strokeStyle=C.purple;g.lineWidth=2;g.beginPath();g.arc(p.x,p.z,17,0,Math.PI*2);g.stroke();line(g,{x:p.x-22,z:p.z},{x:p.x+22,z:p.z},C.purple,1);line(g,{x:p.x,z:p.z-22},{x:p.x,z:p.z+22},C.purple,1);}
    const player=getPlayer();playerIcon(g,project(player),player.yaw??0);const metres=mapScaleMetres(view.scale),len=metres*view.scale;g.strokeStyle=C.white;g.lineWidth=2;g.beginPath();g.moveTo(width-20-len,height-28);g.lineTo(width-20,height-28);g.stroke();g.fillStyle=C.white;g.font='10px sans-serif';g.textAlign='right';g.fillText(`${metres} m`,width-20,height-35);syncUI();
  }
  function close(){terrainCache=null;cursor=null;abort?.abort();abort=null;resizeObserver?.disconnect();resizeObserver=null;if(frame)cancelAnimationFrame(frame);frame=0;root=null;canvas=null;}
  function open(container){
    if(disposed||!container)return;close();container.innerHTML=`<style>${CSS}</style><div class="expedition-nav" data-navigation><header class="nav-top"><div class="nav-brand">全境探索圖鑑<small>SUNDOWN / EXPEDITION GPS</small></div><span class="nav-chip" data-map-status role="status" aria-live="polite">選擇目的地</span></header><div class="nav-map"><canvas id="bigmap" tabindex="0" role="application" aria-label="全境導航地圖；方向鍵平移，加減鍵縮放，Enter 選取中心位置"></canvas><div class="nav-compass">↑ 北 N · → 東 E<small>X 向東 / Z 向南 · 1格 = 1km</small></div><div class="nav-controls"><button data-map-zoom="in" aria-label="放大地圖" title="放大地圖">＋</button><button data-map-zoom="out" aria-label="縮小地圖" title="縮小地圖">−</button><button data-map-recenter aria-label="定位玩家" title="定位玩家">⌖</button><button data-map-fit aria-label="顯示全境" title="顯示全境">▧</button></div><div class="nav-instruction">點選導航 · 拖曳平移 · 滾輪／雙指縮放<br><span data-map-grid></span></div></div><aside class="nav-aside"><h3>目的地 / 快速選取</h3><div class="nav-pois">${POIS.map(p=>`<button data-poi="${escapeHTML(p.id)}" aria-pressed="false" aria-label="導航至${escapeHTML(p.name)}"><b aria-hidden="true">${glyphs[poiKind(p)]||'◆'}</b><span>${escapeHTML(p.name)}</span></button>`).join('')}</div><div class="nav-districts" aria-label="六大行政區">${ZONES.map(z=>`<span data-zone="${escapeHTML(z.id)}">${escapeHTML(z.name)}</span>`).join('')}</div><div class="nav-legend" aria-label="地圖圖例"><span class="nav-route-key">━ 紫色 GPS 路線</span><span>▲ 玩家</span><span>◎ 導航點</span>${Object.entries(legends).map(([kind,name])=>`<span><i>${glyphs[kind]||'◆'}</i>${name}</span>`).join('')}<span>┄ 隧道</span><span>═ 高架／匝道</span></div></aside><footer class="nav-bottom"><div class="nav-summary"><strong data-map-selected>尚未設定目的地</strong><small data-map-distance></small></div><div class="nav-actions"><button data-map-taxi aria-label="搭計程車前往選定目的地" disabled>計程車前往</button><button id="clearpoint" data-map-clear aria-label="清除導航點" disabled>清除</button><button data-map-close aria-label="關閉導航地圖">返回街頭</button></div></footer></div>`;
    root=container.querySelector('[data-navigation]');canvas=root.querySelector('#bigmap');abort=new AbortController();const on=(el,event,fn,opts={})=>el.addEventListener(event,fn,{...opts,signal:abort.signal});
    on(root,'click',e=>{const b=e.target.closest('button');if(!b)return;if(b.hasAttribute('data-poi')){const p=POIS.find(p=>p.id===b.dataset.poi);if(p){select({...p,y:destinationHeight(p)});view.x=p.x;view.z=p.z;view.scale=Math.max(view.scale,view.base*3);schedulePaint();}}else if(b.dataset.mapZoom)zoom(b.dataset.mapZoom==='in'?1.4:1/1.4);else if(b.hasAttribute('data-map-recenter'))centerPlayer();else if(b.hasAttribute('data-map-fit'))fit();else if(b.hasAttribute('data-map-clear')){setWaypoint(null);buildRoute();schedulePaint();}else if(b.hasAttribute('data-map-close')){close();closeModal();}else if(b.hasAttribute('data-map-taxi')){const p=copy(getWaypoint());if(!p)return;let ok=false;try{ok=taxi?.(p)===true;}catch{ok=false;}if(ok){notify('計程車已送達目的地。');buildRoute();close();closeModal();}else{status='目前無法搭乘計程車';notify('目前無法搭乘計程車，導航點已保留。');syncUI();}}});
    const pointers=new Map();let gesture=null,hadPinch=false;
    const position=e=>{const r=canvas.getBoundingClientRect();return {x:e.clientX-r.left,z:e.clientY-r.top};};
    const pair=()=>{const [a,b]=[...pointers.values()];return {center:{x:(a.x+b.x)/2,z:(a.z+b.z)/2},distance:Math.hypot(a.x-b.x,a.z-b.z)};};
    on(canvas,'pointerdown',e=>{if(e.button!==0&&e.pointerType==='mouse')return;e.preventDefault();canvas.setPointerCapture(e.pointerId);const p=position(e);pointers.set(e.pointerId,p);if(pointers.size===1){hadPinch=false;gesture={start:p,last:p,moved:false};}else{hadPinch=true;gesture=pair();}});
    on(canvas,'pointermove',e=>{const p=position(e);cursor=unprojectMap(p,view,width,height);if(!pointers.has(e.pointerId)){schedulePaint();return;}pointers.set(e.pointerId,p);if(pointers.size>=2){const next=pair();if(gesture?.distance){zoom(next.distance/Math.max(1,gesture.distance),gesture.center);view.x-=(next.center.x-gesture.center.x)/view.scale;view.z-=(next.center.z-gesture.center.z)/view.scale;}gesture=next;}else if(gesture?.last){const dx=p.x-gesture.last.x,dz=p.z-gesture.last.z;view.x-=dx/view.scale;view.z-=dz/view.scale;gesture.moved ||= Math.hypot(p.x-gesture.start.x,p.z-gesture.start.z)>6;gesture.last=p;}schedulePaint();});
    const release=e=>{if(!pointers.has(e.pointerId))return;const p=position(e),tap=e.type==='pointerup'&&pointers.size===1&&!hadPinch&&!gesture?.moved;pointers.delete(e.pointerId);if(tap){const hit=POIS.find(q=>{const a=projectMap(q,view,width,height);return Math.hypot(a.x-p.x,a.z-p.z)<18;});if(hit)select({...hit,y:destinationHeight(hit)});else{const raw=unprojectMap(p,view,width,height),worldPoint={x:clamp(raw.x,bounds.minX,bounds.maxX),z:clamp(raw.z,bounds.minZ,bounds.maxZ)},r=nearestRoad(worldPoint.x,worldPoint.z);if(r&&r.distance<Math.max(5,Math.min(1500,12/view.scale)))select({x:r.x,z:r.z,y:r.y});else select({...worldPoint,y:heightAt(worldPoint.x,worldPoint.z)});}}if(pointers.size===1){const q=[...pointers.values()][0];gesture={start:q,last:q,moved:true};}else gesture=null;};
    on(canvas,'pointerleave',()=>{cursor=null;schedulePaint();});on(canvas,'pointerup',release);on(canvas,'pointercancel',release);on(canvas,'lostpointercapture',release);on(canvas,'wheel',e=>{e.preventDefault();zoom(Math.exp(-clamp(e.deltaY,-100,100)*.003),position(e));},{passive:false});
    on(canvas,'keydown',e=>{if(['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','+','=','-','Enter','Home'].includes(e.key))e.preventDefault();if(e.key==='+'||e.key==='=')zoom(1.4);else if(e.key==='-')zoom(1/1.4);else if(e.key==='Home')centerPlayer();else if(e.key==='Enter'){const p={x:view.x,z:view.z},r=nearestRoad(p.x,p.z);select(r&&r.distance<Math.max(5,Math.min(1500,12/view.scale))?{x:r.x,z:r.z,y:r.y}:{...p,y:heightAt(p.x,p.z)});}else{const d=45/view.scale;if(e.key==='ArrowLeft')view.x-=d;if(e.key==='ArrowRight')view.x+=d;if(e.key==='ArrowUp')view.z-=d;if(e.key==='ArrowDown')view.z+=d;schedulePaint();}});
    sizeCanvas();fit();if(typeof ResizeObserver!=='undefined'){resizeObserver=new ResizeObserver(sizeCanvas);resizeObserver.observe(canvas);}else on(globalThis,'resize',sizeCanvas);buildRoute();paint();schedulePaint();
  }
  function update(dt=0){if(disposed)return;elapsed+=clamp(Number(dt)||0,0,.25);if(waypointKey(getWaypoint())!==routeKey)buildRoute();if(elapsed<checkAt)return;checkAt=elapsed+.3;
    const goal=getWaypoint(),p=getPlayer();if(valid(goal)){
      const gy=destinationHeight(goal);if(Math.hypot(p.x-goal.x,p.z-goal.z)<4&&Math.abs((p.y??0)-gy)<3){setWaypoint(null);buildRoute();notify('已抵達導航點。');}
      else if(route.length){closest=closestOnRoute(p,route);if(closest.distance>22&&elapsed>rerouteAt){reroutes++;rerouteAt=elapsed+2.5;buildRoute();}else if(!lastBuild||Math.hypot(p.x-lastBuild.x,p.z-lastBuild.z)>12||Math.abs((p.y??0)-(lastBuild.y??0))>4)buildRibbon(p);}
    }schedulePaint();
  }
  function drawRadar(c,data={}){
    if(!c)return;lastRadar=data;const g=c.getContext('2d');if(!g)return;const w=c.width,h=c.height,s=Math.min(w,h),unit=Math.max(1,w/(c.clientWidth||w));
    const p=valid(data)?data:getPlayer(),yaw=Number.isFinite(data.yaw)?data.yaw:p.yaw??0,scale=s/210,ox=w/2,oz=h/2,cos=Math.cos(yaw),sin=Math.sin(yaw);
    const project=q=>{const dx=q.x-p.x,dz=q.z-p.z;return {x:ox+(cos*dx-sin*dz)*scale,z:oz+(sin*dx+cos*dz)*scale};};
    g.clearRect(0,0,w,h);g.save();g.beginPath();g.rect((w-s)/2,(h-s)/2,s,s);g.clip();g.fillStyle=C.land;g.fillRect(0,0,w,h);
    g.save();g.translate(ox,oz);g.rotate(yaw);g.scale(scale,scale);g.translate(-p.x,-p.z);
    const waterView={x:p.x,z:p.z,scale:1};g.save();g.translate(p.x-155,p.z-155);drawMapWater(g,waterView,310,310,isWater,8);g.restore();
    for(const solid of localSolids(p.x,p.z,190)){if(Math.hypot(solid.x-p.x,solid.z-p.z)>190)continue;g.fillStyle='#2c4852';g.fillRect(solid.x-solid.w/2,solid.z-solid.d/2,solid.w,solid.d);}g.restore();
    g.lineCap='round';for(const road of roadsIn(p.x-170,p.z-170,p.x+170,p.z+170)){const a=project({x:road.ax,z:road.az}),b=project({x:road.bx,z:road.bz});if(Math.max(a.x,b.x)<-20||Math.min(a.x,b.x)>w+20||Math.max(a.z,b.z)<-20||Math.min(a.z,b.z)>h+20)continue;line(g,a,b,/highway|bridge|ramp/.test(road.kind||'')?'#92aaa5':'#405a63',Math.max(2,(road.width??10)*scale));}drawRoute(g,project,unit*.7,w,h);
    for(const poi of POIS){const q=project(poi);if(q.x<8||q.x>w-8||q.z<8||q.z>h-8)continue;icon(g,q,poiKind(poi),6*unit);}
    // Keep the legacy action feed and exact cop/guard/cash/vehicle semantics.
    for(const entity of data.points||[]){if(!valid(entity))continue;const q=project(entity),r=(entity.kind==='cash'?3:2.7)*unit;g.fillStyle=entity.color||(entity.kind==='cop'?'#8abfff':entity.kind==='guard'?'#fa8a7e':entity.kind==='cash'?C.gold:'#d2ded9');g.strokeStyle='#0b1924';g.lineWidth=1.4*unit;g.beginPath();if(entity.kind==='cash'){g.moveTo(q.x,q.z-r-1);g.lineTo(q.x+r+1,q.z);g.lineTo(q.x,q.z+r+1);g.lineTo(q.x-r-1,q.z);g.closePath();}else g.arc(q.x,q.z,r,0,Math.PI*2);g.fill();g.stroke();}
    for(const [goal,color,isTarget] of [[data.waypoint??getWaypoint(),C.purple,false],[data.target,'#ffb07d',true]]){if(!valid(goal))continue;const raw=project(goal),q={x:clamp(raw.x,(w-s)/2+12*unit,(w+s)/2-12*unit),z:clamp(raw.z,(h-s)/2+12*unit,(h+s)/2-12*unit)},r=(isTarget?8:6)*unit;g.strokeStyle='#0b1924';g.lineWidth=4*unit;g.beginPath();g.arc(q.x,q.z,r,0,Math.PI*2);g.stroke();g.strokeStyle=color;g.lineWidth=2*unit;g.stroke();line(g,{x:q.x-r-3*unit,z:q.z},{x:q.x+r+3*unit,z:q.z},color,2*unit);line(g,{x:q.x,z:q.z-r-3*unit},{x:q.x,z:q.z+r+3*unit},color,2*unit);}
    playerIcon(g,{x:ox,z:oz},0,7*unit);g.font=`bold ${10*unit}px sans-serif`;g.textAlign='center';g.fillStyle=C.gold;g.strokeStyle='#0b1924';g.lineWidth=3*unit;const nx=ox+Math.sin(yaw)*s*.4,nz=oz-Math.cos(yaw)*s*.4;g.strokeText('N',nx,nz);g.fillText('N',nx,nz);g.restore();g.strokeStyle='#6a9597';g.lineWidth=2*unit;g.strokeRect((w-s)/2+unit,(h-s)/2+unit,s-2*unit,s-2*unit);
  }
  return {open,close,update,drawRadar,info:()=>({routeLength:Math.round(routeLength*10)/10,routePoints:route.length,routePointCount:route.length,meshVertexCount:meshVertices,meshVertices,closestElevation:closest.y,offCourseDistance:Number.isFinite(closest.distance)?Math.round(closest.distance):null,zoom:view.scale/view.base,center:{x:view.x,z:view.z},progress:closest.along,remaining:Math.max(0,routeLength-closest.along),worldSize:WORLD_SIZE,grid:{cellMetres:1000,count:Math.ceil(WORLD_SIZE/1000),current:mapGridCell(getPlayer()),selected:mapGridCell(getWaypoint()),cursor:mapGridCell(cursor)},bounds:{...bounds},selected:selected?{id:selected.id??null,name:selected.name,x:selected.x,z:selected.z}:null,status,graph:{connected:graphOK,approachConnected:approachOK,segments:ROADS.length,reroutes},radarFeedCount:lastRadar?.points?.length??0}),dispose(){if(disposed)return;disposed=true;close();removeMeshes();scene?.remove(group);material.dispose();route=[];lastRadar=null;}};
}

import * as THREE from 'three';
import { groundAt, surfaceAt, isWater, regionAt, roadsIn, POIS } from './atlas.js';
import * as atlas from './atlas.js';
import { createStreetPhysics } from './street-physics.js';
import { makeStreamLife, planChunkLife } from './stream-life.js';
import { makeUrbanDetails } from './urban-details.js';
import { makeRoadRibbons, clipToRect, subtractPolygon, triangulate, cutTerrainJob } from './road-mesh.js';
import { planGradeSpans, splitSpanPolygon, safeSpanFooting, SPAN_DEPTH } from './grade-span.js';
import { planRoadsideDistricts, roadsideParts, roadsidePartWorld, overlapsRoadside } from './roadside-districts.js';

export const CHUNK_SIZE = atlas.CHUNK_METRES || 1000;
export const STREAM_MAX = 121;
const GRID_COUNT = atlas.GRID_COUNT || 50;
const HALF_BOUND = atlas.HALF_BOUND || 25000;
const gridAt = v => Math.max(0,Math.min(GRID_COUNT-1,Math.floor((v+HALF_BOUND)/CHUNK_SIZE)));
const origin = i => i*CHUNK_SIZE-HALF_BOUND;
const now = () => globalThis.performance?.now?.() ?? Date.now();
const SOLID_CELL = 128;
// Preserve every original land slab, bay facet, promenade, airport and scenic ridge.
export const inLegacy = (x,z) => x >= -540 && x <= 360 && z >= -540 && z <= 540;
const fixtureLegacy = (x,z) => Math.abs(x) < 720 && Math.abs(z) < 720;
const keyOf = (x,z) => `${x},${z}`;
const clamp = THREE.MathUtils.clamp;
const hash = (x,z,s=0) => {let n=Math.imul(x|0,374761393)^Math.imul(z|0,668265263)^Math.imul(s,1274126177);n=Math.imul(n^(n>>>13),1274126177);return ((n^(n>>>16))>>>0)/4294967296;};
function projection(r,x,z) {
  const dx=r.bx-r.ax,dz=r.bz-r.az,l2=dx*dx+dz*dz;
  const t=clamp(((x-r.ax)*dx+(z-r.az)*dz)/(l2||1),0,1);
  return {t,d:Math.hypot(x-r.ax-dx*t,z-r.az-dz*t),y:r.ay+(r.by-r.ay)*t};
}
function clip(r,x0,z0,x1,z1) {
  const dx=r.bx-r.ax,dz=r.bz-r.az;let lo=0,hi=1;
  for(const [p,q] of [[-dx,r.ax-x0],[dx,x1-r.ax],[-dz,r.az-z0],[dz,z1-r.az]]) {
    if(Math.abs(p)<1e-9) {if(q<0)return null;continue;}
    const t=q/p;if(p<0)lo=Math.max(lo,t);else hi=Math.min(hi,t);
    if(lo>hi)return null;
  }
  return hi-lo>1e-8?[lo,hi]:null;
}
const deckKind = r => /elevated|highway|bridge|ramp|pier/.test(r.kind||'');
const tunnelKind = r => /tunnel/.test(r.kind||'');

// The signed summit walkway crosses roadside fixture stations at both ends.
// Reserve its ground approach and north launch corridor, not just the POI point.
const summitCorridor = (x,z,pad=0) => Math.abs(x-2400)<12+pad && z>-5200-pad && z<-4830+pad;

// Data plans are shared across world instances and prepared at launch, never
// in a driving-frame streaming job. Resident meshes are still strictly bounded.
let urbanModel=null,urbanPrepareMs=0;
const urbanPlans=new Map(),urbanLampCells=new Map();
function prepareUrban(){
  if(urbanModel)return urbanModel;
  const start=now();urbanModel=makeUrbanDetails(atlas.ROADS);const cells=new Set();
  for(const r of atlas.ROADS.filter(r=>r.urban))for(let ix=gridAt(Math.min(r.ax,r.bx)-20);ix<=gridAt(Math.max(r.ax,r.bx)+20);ix++)
    for(let iz=gridAt(Math.min(r.az,r.bz)-20);iz<=gridAt(Math.max(r.az,r.bz)+20);iz++)cells.add(keyOf(ix,iz));
  for(const key of cells){const [ix,iz]=key.split(',').map(Number);for(const detail of [false,true])urbanPlans.set(`${key}/${detail}`,urbanModel.plan(origin(ix),origin(iz),CHUNK_SIZE,detail));}
  for(const route of atlas.URBAN_NETWORK){let distance=0,next=36;
    for(let i=1;i<route.points.length;i++){const a=route.points[i-1],b=route.points[i],dx=b.x-a.x,dz=b.z-a.z,len=Math.hypot(dx,dz);
      for(;next<distance+len;next+=72){const t=(next-distance)/len,side=Math.floor(next/72)%2?1:-1;
        const x=a.x+dx*t+dz/len*side*(route.width/2+route.sidewalk/2+.24),z=a.z+dz*t-dx/len*side*(route.width/2+route.sidewalk/2+.24),y=a.y+(b.y-a.y)*t+.25;
        const key=keyOf(gridAt(x),gridAt(z));if(!urbanLampCells.has(key))urbanLampCells.set(key,[]);urbanLampCells.get(key).push({x,y,z,route:route.route});
      }distance+=len;
    }
  }urbanPrepareMs=now()-start;return urbanModel;
}
export function makeStreamWorld(scene, core) {
  const root=new THREE.Group();root.name='Atlas / bounded chunk streaming';scene.add(root);
  const life=makeStreamLife(root);
  const chunks=new Map(),saved=new Map(),batchCache=new Map(),activeChunks=new Set();
  const geometries={box:new THREE.BoxGeometry(1,1,1),cylinder:new THREE.CylinderGeometry(1,1,1,6),cone:new THREE.ConeGeometry(1,1,7)};
  const materials={};
  for(const [name,color] of Object.entries({asphalt:'#35424a',concrete:'#a0a397',white:'#e7debd',yellow:'#e9b64c',metal:'#344b51',lamp:'#ffd49a',red:'#bc6252',cream:'#d1c3a0',roof:'#526d71',glass:'#416b70',trunk:'#746046',leaf:'#3f7658',pine:'#385f55',sand:'#c9ac79',rock:'#858574',coral:'#e59d8d',mint:'#99c5b2',butter:'#ead6a0',warehouse:'#9baeb4'})) {
    materials[name]=new THREE.MeshStandardMaterial({color,roughness:.84});
  }
  materials.lamp.emissive.set('#ffd49a');materials.lamp.emissiveIntensity=.9;
  for(const axis of ['NS','EW'])for(const [light,color] of [['Red','#ff4436'],['Amber','#ffc64f'],['Green','#62f596']])materials[`signal${light}${axis}`]=new THREE.MeshStandardMaterial({color,emissive:color,emissiveIntensity:.1,roughness:.6});
  let signalPhase=-1;
  function updateSignals(t){const phase=Math.floor((t%24)/2);if(phase===signalPhase)return;signalPhase=phase;
    for(const axis of ['NS','EW'])for(const light of ['Red','Amber','Green']){const n=axis==='NS'?t%24:(t+12)%24,lit=light==='Green'?n<10:light==='Amber'?n>=10&&n<12:n>=12;
      const m=materials[`signal${light}${axis}`];m.emissiveIntensity=lit?1.8:0;m.color.set(lit?(light==='Red'?'#ff4436':light==='Amber'?'#ffc64f':'#62f596'):'#283a38');}
  }
  materials.terrain=new THREE.MeshStandardMaterial({vertexColors:true,roughness:.96,flatShading:true});
  materials.water=new THREE.MeshStandardMaterial({vertexColors:true,roughness:.48,metalness:.12,flatShading:true});
  // A small ambient floor keeps the concrete underside legible even in Low.
  materials.span=new THREE.MeshStandardMaterial({color:'#c6c9bc',roughness:.9,emissive:'#8a9187',emissiveIntensity:.32});
  // Offline, localised road signs share the same layout; their graphics are not hitboxes.
  function rampSign(title,arrow,caption,background){
    let map=null;
    if(typeof document!=='undefined' && document.createElement){
      const canvas=document.createElement('canvas');canvas.width=768;canvas.height=256;
      const ctx=canvas.getContext?.('2d');
      if(ctx){ctx.fillStyle=background;ctx.fillRect(0,0,768,256);ctx.strokeStyle='#dfecdf';ctx.lineWidth=7;ctx.strokeRect(10,10,748,236);
        ctx.fillStyle='#fff';ctx.textAlign='center';ctx.font='bold 69px sans-serif';ctx.fillText(title,384,102);
        ctx.font='bold 43px sans-serif';ctx.fillText(arrow,384,174);ctx.font='bold 23px sans-serif';ctx.fillText(caption,384,216);
        map=new THREE.CanvasTexture(canvas);map.colorSpace=THREE.SRGBColorSpace;}
    }
    return new THREE.MeshBasicMaterial({color:map?'#ffffff':background,map});
  }
  materials.rampGuide=rampSign('跨海大橋','↗  上橋匝道','PACIFIC BRIDGE  /  WEST','#13594e');
  materials.coveGuide=rampSign('出生區高架','↑  上橋匝道','COVE  /  DOWNTOWN','#19527a');
  const dummy=new THREE.Object3D(),q=new THREE.Quaternion(),mat=new THREE.Matrix4();
  const ribbons=makeRoadRibbons(atlas.ROADS),urban=prepareUrban();
  const spanCache=new Map();
  const spansFor=r=>{
    if(!spanCache.has(r))spanCache.set(r,planGradeSpans(r,roadsIn(Math.min(r.ax,r.bx)-64,Math.min(r.az,r.bz)-64,Math.max(r.ax,r.bx)+64,Math.max(r.az,r.bz)+64),groundAt));
    return spanCache.get(r);
  };
  const legacyRect=[[-540,0,-540],[360,0,-540],[360,0,540],[-540,0,540]];
  const roadInCore=r=>!/^legacy-/.test(r.route||'')&&deckKind(r)&&Math.min(r.ay,r.by)>.8;
  const originalPavement=[];
  const pavementRect=(x0,z0,x1,z1)=>originalPavement.push([[x0,0,z0],[x1,0,z0],[x1,0,z1],[x0,0,z1]]);
  for(const x of [-108,-54,0,54,108,162,216])pavementRect(x-10,x>125?-125:-222,x+10,420);
  for(const z of [-108,-54,0,54,108,162])pavementRect(-130,z-10,348,z+10);
  function ownedRoadPolygons(r,poly){
    if(/^legacy-/.test(r.route||''))return subtractPolygon(poly,legacyRect).outside;
    if(roadInCore(r))return poly.length>=3?[poly]:[];
    // Only the original paved grid owns flat core pixels, not the entire bay
    // preservation rectangle. Uncovered approach roads remain actual asphalt.
    let pieces=poly.length>=3?[poly]:[];
    for(const rect of originalPavement)pieces=pieces.flatMap(p=>{
      const split=subtractPolygon(p,rect),inside=split.inside;
      // A rising deck becomes independent above the original road/paint tops.
      const above=[];for(let i=0;i<inside.length;i++){const a=inside[i],b=inside[(i+1)%inside.length];
        if(a[1]>.25)above.push(a);if((a[1]>.25)!==(b[1]>.25)){const t=(.25-a[1])/(b[1]-a[1]);above.push(a.map((v,j)=>v+(b[j]-v)*t));}
      }
      return above.length>=3?[...split.outside,above]:split.outside;
    });return pieces;
  }
  let clock=0,builds=0,evictions=0,center={x:0,z:0},focus={x:0,z:24},lastTime=0,disposed=false,pending=[],lastQuality='high',radius=1,target=[],detailPending=[],lastJobMs=0,maxJobMs=0,currentJob=null;
  let landmarkSolids=()=>[];
  const stats={terrainVertices:0,roadSegments:0,localFixtures:0,ownedGeometries:0};
  // Two-level broad phase: grid chunks first, then only intersecting 128m buckets.
  function querySolids(x,z,r=0) {
    const result=[],seen=new Set();
    for(let ix=gridAt(x-r-32);ix<=gridAt(x+r+32);ix++)for(let iz=gridAt(z-r-32);iz<=gridAt(z+r+32);iz++) {
      const chunk=chunks.get(keyOf(ix,iz));if(!chunk)continue;
      for(let bx=Math.floor((x-r)/SOLID_CELL);bx<=Math.floor((x+r)/SOLID_CELL);bx++)
        for(let bz=Math.floor((z-r)/SOLID_CELL);bz<=Math.floor((z+r)/SOLID_CELL);bz++)
          for(const s of chunk.solidGrid.get(keyOf(bx,bz))||[]) {
            if(seen.has(s))continue;seen.add(s);
            if(Math.abs(s.x-x)<=s.w/2+r&&Math.abs(s.z-z)<=s.d/2+r)result.push(s);
          }
    }
    for(let bx=Math.floor((x-r)/SOLID_CELL);bx<=Math.floor((x+r)/SOLID_CELL);bx++)for(let bz=Math.floor((z-r)/SOLID_CELL);bz<=Math.floor((z+r)/SOLID_CELL);bz++)
      for(const s of bridgeGrid.get(keyOf(bx,bz))||[]){if(seen.has(s))continue;seen.add(s);
        if(Math.abs(s.x-x)<=s.w/2+r&&Math.abs(s.z-z)<=s.d/2+r)result.push(s);}

    for(const s of landmarkSolids()||[]) if(Math.abs(s.x-x)<=s.w/2+r&&Math.abs(s.z-z)<=s.d/2+r) result.push(s);
    return result;
  }
  function colorAt(x,z,y,water=false) {
    if(water) return new THREE.Color().setRGB(.035+.018*hash(x,z),.26+.045*hash(z,x),.29+.035*hash(x,z,3));
    const region=regionAt(x,z),id=region?.id||'';
    let c=new THREE.Color(/desert/.test(id)?'#b4a079':/chiliad|mount/.test(id)?(y>620?'#9b9c91':'#747f69'):/beach/.test(id)?'#d7bf8e':/hills/.test(id)?'#859776':'#a8aa85');
    if(Math.abs(y)<1.2&&!isWater(x,z))c.set('#d8c094');
    return c.multiplyScalar(.91+hash(Math.floor(x/12),Math.floor(z/12))*.16);
  }
  function* terrainJob(group,x0,z0,size,step,far=false,sizeZ=size) {
    const land=[],landC=[],water=[],waterC=[];
    const heights=new Map();
    const localRibbons=far?[]:roadsIn(x0-80,z0-80,x0+size+80,z0+size+80).filter(r=>!['bridge','pier','tunnel'].includes(r.kind)).map(r=>ribbons.get(r)).filter(Boolean);
    const height=(x,z)=>{const key=keyOf(x,z);if(!heights.has(key))heights.set(key,groundAt(x,z)-(far?1.4:0));return heights.get(key);};
    const push=(arr,colors,points,isSea)=>{for(const p of points){arr.push(...p);const c=colorAt(p[0],p[2],p[1],isSea);colors.push(c.r,c.g,c.b);}};
    // The hand-built land slab ends at |z|=360; only its western ocean reaches 540.
    // Split boundary cells exactly rather than deleting a whole 50/125/312.5m tile.
    const nearCore=x0<360&&x0+size>-540&&z0<540&&z0+sizeZ>-540;
    const axis=(lo,hi,breaks)=>{const v=[lo,hi];for(let n=lo+step;n<hi-.01;n+=step)v.push(n);
      if(nearCore)for(const n of breaks)if(n>lo&&n<hi)v.push(n);return [...new Set(v)].sort((a,b)=>a-b);};
    const xs=axis(x0,x0+size,[-540,-184,360]),zs=axis(z0,z0+sizeZ,[-540,-360,360,420,540]);
    for(let ix=0;ix+1<xs.length;ix++)for(let iz=0;iz+1<zs.length;iz++) {
      yield;
      const x=xs[ix],x1=xs[ix+1],z=zs[iz],z1=zs[iz+1];
      const mx=(x+x1)*.5,mz=(z+z1)*.5;
      if((mx>=-184&&mx<=360&&Math.abs(mz)<=360)||(mx>=-540&&mx<=-184&&Math.abs(mz)<=540))continue;
      const at=(px,pz)=>{let y=height(px,pz);
        // Original grid pavement/sidewalk extends sixty metres past the land slab.
        if(mx>=-184&&mx<=360&&mz>360&&mz<420)y=Math.min(y,-.025);
        return [px,y,pz];};
      const a=at(x,z),b=at(x1,z),c=at(x1,z1),d=at(x,z1);
      const cuts=localRibbons.filter(r=>r.minX<=x1&&r.maxX>=x&&r.minZ<=z1&&r.maxZ>=z).flatMap(r=>r.triangles);
      for(const triangle of [[a,c,b],[a,d,c]])yield* cutTerrainJob(triangle,cuts,p=>push(land,landC,p,false));
      if(isWater(x,z)||isWater(x1,z)||isWater(x1,z1)||isWater(x,z1)) {
        const yy=far?-.31:-.22;
        push(water,waterC,[[x,yy,z],[x1,yy,z1],[x1,yy,z],[x,yy,z],[x,yy,z1],[x1,yy,z1]],true);
      }
    }
    let vertices=0;
    for(const [v,c,m,name]of [[land,landC,materials.terrain,'Terrain'],[water,waterC,materials.water,'Pacific coast']]) {
      if(!v.length)continue;
      const unique=[],colors=[],indices=[],seen=new Map();
      for(let i=0;i<v.length;i+=3){const x=Math.fround(v[i]),y=Math.fround(v[i+1]),z=Math.fround(v[i+2]),key=`${x},${y},${z}`;
        if(i%1536===0)yield;
        let index=seen.get(key);if(index===undefined){index=unique.length/3;seen.set(key,index);unique.push(x,y,z);colors.push(c[i],c[i+1],c[i+2]);}indices.push(index);
      }
      const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(unique,3));g.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));g.setIndex(indices);g.computeVertexNormals();g.computeBoundingSphere();
      const mesh=new THREE.Mesh(g,m);mesh.name=`${far?'Far LOD':'Local'} / ${name}`;mesh.receiveShadow=!far;mesh.castShadow=false;mesh.frustumCulled=true;mesh.userData.streamOwnedGeometry=true;group.add(mesh);vertices+=unique.length/3;
    }
    return vertices;
  }
  function terrain(...args){const it=terrainJob(...args);let r;do{r=it.next();}while(!r.done);return r.value;}
  // Fixed coarse terrain tiles cover the whole world from summit/aircraft, not a flat horizon plane.
  const farRoot=new THREE.Group();farRoot.name='Atlas / 50km terrain vista';root.add(farRoot);
  const farByChunk=new Map();
  function setFarResident(key){for(const mesh of farByChunk.get(key)||[]){const index=mesh.geometry.index;let n=0;
    for(const range of mesh.userData.ownership)if(!chunks.has(range.key))for(let i=range.start;i<range.start+range.count;i++)index.array[n++]=mesh.userData.allIndices[i];
    index.needsUpdate=true;mesh.geometry.setDrawRange(0,n);
  }}
  for(let x=-HALF_BOUND;x<HALF_BOUND;x+=2500)for(let z=-HALF_BOUND;z<HALF_BOUND;z+=2500) {
    const g=new THREE.Group();g.name=`vista/${x},${z}`;g.userData.cx=x+1250;g.userData.cz=z+1250;
    const vistaParts=new Map();
    // Exact 1km ownership, including 500m pieces at the 2.5km vista seam.
    // A lowered coarse sample alone cannot avoid mountain triangles crossing roads.
    for(let sx=x;sx<x+2500;){const ex=Math.min(x+2500,origin(gridAt(sx))+CHUNK_SIZE);
      for(let sz=z;sz<z+2500;){const ez=Math.min(z+2500,origin(gridAt(sz))+CHUNK_SIZE),part=new THREE.Group();
        terrain(part,sx,sz,ex-sx,312.5,true,ez-sz);const key=keyOf(gridAt(sx),gridAt(sz));
        if(!farByChunk.has(key))farByChunk.set(key,[]);
        for(const mesh of part.children){if(!vistaParts.has(mesh.name))vistaParts.set(mesh.name,{material:mesh.material,positions:[],colors:[],indices:[],ownership:[]});
          const out=vistaParts.get(mesh.name),offset=out.positions.length/3,start=out.indices.length;
          out.positions.push(...mesh.geometry.attributes.position.array);out.colors.push(...mesh.geometry.attributes.color.array);
          for(const index of mesh.geometry.index.array)out.indices.push(index+offset);
          out.ownership.push({key,start,count:out.indices.length-start});mesh.geometry.dispose();
        }sz=ez;
      }sx=ex;
    }
    for(const [name,part]of vistaParts){const geometry=new THREE.BufferGeometry();geometry.setAttribute('position',new THREE.Float32BufferAttribute(part.positions,3));
      geometry.setAttribute('color',new THREE.Float32BufferAttribute(part.colors,3));geometry.setIndex(part.indices);geometry.computeVertexNormals();geometry.computeBoundingSphere();
      const mesh=new THREE.Mesh(geometry,part.material);mesh.name=name;mesh.userData.ownership=part.ownership;mesh.userData.allIndices=geometry.index.array.slice();g.add(mesh);
      for(const key of new Set(part.ownership.map(r=>r.key)))farByChunk.get(key).push(mesh);
    }farRoot.add(g);
  }
  const farMeshes=farRoot.children.reduce((n,g)=>n+g.children.length,0);
  // The bridge silhouette is permanent, not contingent on the player's
  // streaming square. Split into 1km frustum-cullable shared-mesh sections.
  const bridgeRoute=atlas.SEA_BRIDGE_ROUTE||'pacific-sea-bridge';
  const bridgeRoot=new THREE.Group();bridgeRoot.name='Pacific / 12km suspension sea bridge';root.add(bridgeRoot);
  const bridgeX0=-16800,bridgeX1=-4800,bridgeZ=10500,bridgeY=atlas.SEA_BRIDGE_HEIGHT||65,bridgeWidth=atlas.SEA_BRIDGE_WIDTH||32;
  const bridgeSolids=[];
  for(let x0=bridgeX0;x0<bridgeX1;x0+=1000){
    const group=new THREE.Group();group.name=`Sea bridge / ${x0}`;bridgeRoot.add(group);const batches=new Map();
    const part=(material,x,y,z,w,h,d,rotation=null)=>{dummy.position.set(x,y,z);dummy.quaternion.copy(rotation||new THREE.Quaternion());dummy.scale.set(w,h,d);dummy.updateMatrix();
      if(!batches.has(material))batches.set(material,[]);batches.get(material).push(dummy.matrix.clone());};
    part('asphalt',x0+500,bridgeY-.45,bridgeZ,1000,.9,bridgeWidth);
    // Real 90cm slab, not a tall wall: block underside penetration but preserve the sea below.
    bridgeSolids.push({x:x0+500,z:bridgeZ,w:1000,d:bridgeWidth,y:bridgeY-.9,h:.9,type:'sea-bridge-deck'});
    for(const side of [-1,1]){part('concrete',x0+500,bridgeY+1,bridgeZ+side*(bridgeWidth/2-.3),1000,2,.6);
      bridgeSolids.push({x:x0+500,z:bridgeZ+side*(bridgeWidth/2-.3),w:1000,d:.6,y:bridgeY,h:2});
      part('white',x0+500,bridgeY+.035,bridgeZ+side*(bridgeWidth/2-1.2),1000,.06,.2);}
    for(let x=Math.ceil(x0/240)*240;x<x0+1000;x+=240){
      for(const side of [-1,1]){const z=bridgeZ+side*10,base=groundAt(x,z),h=bridgeY-base-.9;
        part('concrete',x,base+h/2,z,4,h,4);bridgeSolids.push({x,z,w:4,d:4,y:base,h});}
      part('concrete',x,bridgeY-3,bridgeZ,6,4,bridgeWidth-4);
    }
    const cable=(a,b,r=.8)=>{const direction=new THREE.Vector3().subVectors(b,a),rotation=new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0,1,0),direction.clone().normalize());
      const mid=a.clone().add(b).multiplyScalar(.5);part('red',mid.x,mid.y,mid.z,r,direction.length(),r,rotation);};
    for(let x=x0;x<x0+1000;x+=100){const span=Math.floor((x-bridgeX0)/3000),u=(x-bridgeX0-span*3000)/3000,
      u1=u+100/3000,cy=bridgeY+24+136*(2*u-1)**2,cy1=bridgeY+24+136*(2*u1-1)**2;
      for(const side of [-1,1]){const z=bridgeZ+side*(bridgeWidth/2-1);cable(new THREE.Vector3(x,cy,z),new THREE.Vector3(x+100,cy1,z),1.2);
        part('metal',x,(cy+bridgeY)/2,z,.3,cy-bridgeY,.3);}
    }
    for(const x of [bridgeX0,bridgeX0+3000,bridgeX0+6000,bridgeX0+9000,bridgeX1])if(x>=x0&&x<x0+1000||x===bridgeX1&&x0===bridgeX1-1000){
      for(const side of [-1,1]){const z=bridgeZ+side*(bridgeWidth/2-1);part('red',x,bridgeY+80,z,7,160,7);bridgeSolids.push({x,z,w:7,d:7,y:bridgeY,h:160});}
      for(const y of [bridgeY+55,bridgeY+150])part('red',x,y,bridgeZ,7,6,bridgeWidth);
    }
    for(const [material,matrices]of batches){const mesh=new THREE.InstancedMesh(geometries.box,materials[material],matrices.length);
      matrices.forEach((m,i)=>mesh.setMatrixAt(i,m));mesh.computeBoundingSphere();mesh.frustumCulled=true;mesh.castShadow=false;mesh.name=`Bridge ${material}`;group.add(mesh);}
  }
  const bridgeGrid=new Map();
  for(const s of bridgeSolids)for(let bx=Math.floor((s.x-s.w/2)/SOLID_CELL);bx<=Math.floor((s.x+s.w/2)/SOLID_CELL);bx++)
    for(let bz=Math.floor((s.z-s.d/2)/SOLID_CELL);bz<=Math.floor((s.z+s.d/2)/SOLID_CELL);bz++){
      const k=keyOf(bx,bz);if(!bridgeGrid.has(k))bridgeGrid.set(k,[]);bridgeGrid.get(k).push(s);
    }
  const skylines=[];
  // Real resident frontages replace the former disconnected random skyline boxes.
  function parts(kind) {
    const result=[];
    const add=(material,x,y,z,w,h,d,shadow=true)=>{dummy.position.set(x,y,z);dummy.rotation.set(0,0,0);dummy.scale.set(w,h,d);dummy.updateMatrix();result.push({kind:'box',material,shadow,matrix:dummy.matrix.clone()});};
    if(kind==='hydrant'){add('metal',0,.12,0,.5,.24,.5);add('red',0,.64,0,.38,1.04,.38);add('red',0,.72,0,.86,.24,.27);add('metal',0,1.22,0,.19,.15,.19);}
    else {add('metal',0,.22,0,.48,.44,.48);add('metal',0,3.95,0,.16,7.5,.16);add('metal',.8,7.68,0,1.7,.16,.18);add('metal',1.58,7.6,0,.74,.24,.4);add('lamp',1.58,7.46,0,.65,.04,.32,false);}
    return result;
  }
  const signal=[];
  const signalPart=(material,x,y,z,w,h,d,shadow=true)=>{const matrix=new THREE.Matrix4().makeScale(w,h,d);matrix.setPosition(x,y,z);signal.push({kind:'box',material,matrix,shadow});};
  signalPart('metal',0,.18,0,.5,.36,.5);signalPart('metal',0,2.6,0,.22,5.2,.22);signalPart('metal',0,5.65,0,.64,1.85,.64);
  // Four-facing head: ONE shared physical design, seven material instance batches
  // regardless of the number or angle of signal poles. No per-pole draw calls.
  for(const side of [-1,1])for(const [light,y] of [['Red',6.22],['Amber',5.65],['Green',5.08]]){
    signalPart(`signal${light}NS`,0,y,side*.335,.32,.32,.03,false);
    signalPart(`signal${light}EW`,side*.335,y,0,.03,.32,.32,false);
  }
  const designs={streetlight:parts('streetlight'),hydrant:parts('hydrant'),signal};
  function* buildJob(ix,iz,detailed=false) {
    const key=keyOf(ix,iz),x0=origin(ix),z0=origin(iz);
    const group=new THREE.Group();group.name=`chunk/${key}`;root.add(group);
    const solids=[],batches=new Map(),rs=roadsIn(x0-30,z0-30,x0+CHUNK_SIZE+30,z0+CHUNK_SIZE+30);
    const street=createStreetPhysics(group,solids,{geometries,materials,idPrefix:`chunk/${key}`,batchCache,frustumCulled:true,unseenReset:true,
      groundFn:(x,z,y)=>surfaceAt(x,z,y+.3),querySolids:(x,z,r)=>querySolids(x,z,r).concat(core.solids.filter(s=>Math.abs(s.x-x)<s.w/2+r&&Math.abs(s.z-z)<s.d/2+r))});
    group.visible=false;yield {group,street};
    const add=(kind,material,x,y,z,w,h,d,rotation=null)=>{
      dummy.position.set(x,y,z);dummy.quaternion.copy(rotation||new THREE.Quaternion());dummy.scale.set(w,h,d);dummy.updateMatrix();
      const k=`${kind}/${material}`;if(!batches.has(k))batches.set(k,{kind,material,matrices:[]});batches.get(k).matrices.push(dummy.matrix.clone());
    };
    const box=(material,x,y,z,w,h,d,rotation)=>add('box',material,x,y,z,w,h,d,rotation);
    const addSolid=(x,z,w,d,y,h)=>solids.push({x,z,w,d,y,h});
    const entry=atlas.SEA_BRIDGE_RAMP.entry,signX=entry.x-19,signZ=entry.z-36;
    if(gridAt(signX)===ix && gridAt(signZ)===iz){
      const y=groundAt(signX,signZ);
      for(const shift of [-3.6,3.6]){box('metal',signX+shift,y+3,signZ,.24,6,.24);addSolid(signX+shift,signZ,.24,.24,y,6);}
      box('rampGuide',signX,y+6.6,signZ,11,3.67,.23);addSolid(signX,signZ,11,.23,y+4.765,3.67);
    }
    const coveEntrance=atlas.POIS.find(p=>p.id==='spawn-flyover-ramp');
    if(coveEntrance && gridAt(coveEntrance.x+9)===ix && gridAt(coveEntrance.z-6)===iz){
      const x=coveEntrance.x+9,z=coveEntrance.z-6,y=coveEntrance.y;
      box('metal',x,y+2,z,.2,4,.2);addSolid(x,z,.2,.2,y,4);
      // The cell's flat-color proxy geometry has no UVs. Keep the printed face
      // as one shared-geometry draw so the entrance is legible even in Low.
      const panel=new THREE.Mesh(geometries.box,materials.coveGuide);panel.name='COVE / downtown ramp entrance sign';
      panel.position.set(x,y+3.9,z);panel.scale.set(4.8,1.6,.14);group.add(panel);
      addSolid(x,z,4.8,.14,y+3.1,1.6);
    }
    const vertices=yield* terrainJob(group,x0,z0,CHUNK_SIZE,detailed?50:125);
    // Include neighbour-owned envelopes for trees and detachable fixtures too.
    const roadsideHalo=planRoadsideDistricts({x0:x0-100,z0:z0-100,size:CHUNK_SIZE+200,obstacles:[...core.solids,...(landmarkSolids()||[])]});
    const roadside=roadsideHalo.filter(b=>b.x>=x0&&b.x<x0+CHUNK_SIZE&&b.z>=z0&&b.z<z0+CHUNK_SIZE);
    const frontageOccupied=(x,z,w=5,d=w)=>roadsideHalo.some(b=>overlapsRoadside(b,{x,z,w,d},2));
    const realLamps=new Set();
    const roadPositions=[],roadColors=[];
    const roadPush=(points,color)=>{for(const p of points){roadPositions.push(...p);roadColors.push(color.r,color.g,color.b);}};
    const spanPositions=[];
    const spanPush=points=>{for(const p of points)spanPositions.push(...p);};
    const spanBox=(x,y,z,w,h,d,rotation)=>{
      dummy.position.set(x,y,z);dummy.quaternion.copy(rotation||new THREE.Quaternion());dummy.scale.set(w,h,d);dummy.updateMatrix();
      const g=geometries.box,p=g.attributes.position,index=g.index,v=new THREE.Vector3();
      for(let i=0;i<index.count;i++){v.fromBufferAttribute(p,index.getX(i)).applyMatrix4(dummy.matrix);spanPositions.push(v.x,v.y,v.z);}
    };
    let roadSegments=0,fixtureCount=0;
    const urbanPlan=urbanPlans.get(`${key}/${detailed}`)||{parts:[],fixtures:[],counts:{parts:0,markings:0,sidewalkParts:0,signals:0,urbanJunctions:0}};
    for(const part of urbanPlan.parts){yield;
      const b=part.basis,rotation=b?new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(new THREE.Vector3(...b.x),new THREE.Vector3(...b.y),new THREE.Vector3(...b.z))):new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0,1,0),part.yaw);
      // The original shops/sidewalk own their flat core pixels.
      if(originalPavement.some(poly=>part.x>poly[0][0]&&part.x<poly[2][0]&&part.z>poly[0][2]&&part.z<poly[2][2]&&part.y<.5))continue;
      box(part.material,part.x,part.y,part.z,part.w,part.h,part.d,rotation);
    }
    const fixtureClear=(f,radius=1)=>!frontageOccupied(f.x,f.z,radius*2)&&!(landmarkSolids()||[]).concat(core.solids).some(b=>Math.abs(f.x-b.x)<b.w/2+radius&&Math.abs(f.z-b.z)<b.d/2+radius&&(b.y||0)<f.y+6&&(b.y||0)+b.h>f.y+.2);
    if(detailed){
      for(const f of urbanPlan.fixtures){yield;if(!fixtureClear(f))continue;street.register('urban/traffic-signal','trafficSignal',f.x,f.y+.25,f.z,designs.signal);fixtureCount++;}
      for(const f of urbanLampCells.get(key)||[]){yield;if(fixtureCount>=96)break;
        if(urban.clearAt(f.x,f.z,f.y,5)||isWater(f.x,f.z)||!fixtureClear(f)||urbanPlan.fixtures.some(s=>Math.hypot(s.x-f.x,s.z-f.z)<8))continue;
        const road=atlas.nearestRoad(f.x,f.z,f.y);if(road&&spansFor(road.segment).some(([a,b])=>road.t>=a&&road.t<=b))continue;
        street.register('atlas/streetlight','streetlight',f.x,f.y,f.z,designs.streetlight);fixtureCount++;realLamps.add(`${f.x.toFixed(4)},${f.z.toFixed(4)}`);
      }
    }
    for(const r of rs) {
      yield;
      if(r.route===bridgeRoute)continue;
      if(!Number.isFinite(r.ay)||!Number.isFinite(r.by))continue;
      const ribbon=ribbons.get(r);if(!ribbon)continue;
      const thick=deckKind(r)?.65:.15,color=materials[/pier/.test(r.kind||'')?'trunk':'asphalt'].color;
      const spans=spansFor(r);
      let rendered=false;
      for(const triangle of (r.urban?urban.surfacePolygons(r):ribbon.triangles)){const owned=clipToRect(triangle,x0,z0,x0+CHUNK_SIZE,z0+CHUNK_SIZE);
        const polygons=ownedRoadPolygons(r,owned);
        for(const poly of polygons){if(poly.length<3)continue;rendered=true;triangulate(poly,p=>roadPush(p,color));
          for(const piece of splitSpanPolygon(poly,r,spans)){
            const depth=piece.span?SPAN_DEPTH:thick,push=piece.span?spanPush:p=>roadPush(p,color),pp=piece.poly;
            triangulate(pp,p=>push([p[0],p[2],p[1]].map(v=>[v[0],v[1]-depth,v[2]])));
            for(let j=0;j<pp.length;j++){const a=pp[j],b=pp[(j+1)%pp.length],aa=[a[0],a[1]-depth,a[2]],bb=[b[0],b[1]-depth,b[2]];push([a,b,bb,a,bb,aa]);}
          }
        }
      }
      if(rendered)roadSegments++;
      const interval=clip(r,x0,z0,x0+CHUNK_SIZE,z0+CHUNK_SIZE);if(!interval)continue;
      const dx=r.bx-r.ax,dz=r.bz-r.az,dy=r.by-r.ay,len=Math.hypot(dx,dz),width=r.width||12;if(len<.01)continue;
      const direction=new THREE.Vector3(dx,dy,dz).normalize(),right=new THREE.Vector3(dz,0,-dx).normalize(),up=new THREE.Vector3().crossVectors(direction,right).normalize();
      q.setFromRotationMatrix(mat.makeBasis(right,up,direction));
      const openJunction=(x,z,y,pad)=>rs.some(s=>{
        if(s.route===r.route)return false;const p=projection(s,x,z);
        return Math.abs(p.y-y)<2&&p.d<(s.width||12)/2+pad;
      });
      for(const [a,b]of spans){
        const lo=Math.max(a,interval[0]),hi=Math.min(b,interval[1]);if(hi<=lo)continue;
        // Edge-only rails: short collision bounds cannot wall off the center lanes.
        const steps=Math.ceil((hi-lo)*len/2);
        for(let j=0;j<steps;j++){
          const t0=lo+(hi-lo)*j/steps,t1=lo+(hi-lo)*(j+1)/steps,t=(t0+t1)/2;
          const x=r.ax+dx*t,z=r.az+dz*t,y=r.ay+dy*t,L=Math.hypot(dx,dy,dz)*(t1-t0);
          for(const side of [-1,1]){
            const ex=x+right.x*side*(width/2-.28),ez=z+right.z*side*(width/2-.28);
            if(openJunction(ex,ez,y,L/2+.6))continue;
            spanBox(ex,y+.6,ez,.55,1.2,L,q);
            addSolid(ex,ez,Math.abs(right.x)*.55+Math.abs(direction.x)*L,Math.abs(right.z)*.55+Math.abs(direction.z)*L,y,1.2+Math.abs(dy)*(t1-t0));
          }
        }
        const stations=new Set([a,b]);
        for(let n=Math.ceil(a*len/18);n*18/len<b;n++)stations.add(n*18/len);
        for(const t of stations){
          const x=r.ax+dx*t,z=r.az+dz*t,y=r.ay+dy*t;
          for(const side of [-1,1]){
            let px=x+right.x*side*(width/2-1.25),pz=z+right.z*side*(width/2-1.25);
            if(px<x0||px>=x0+CHUNK_SIZE||pz<z0||pz>=z0+CHUNK_SIZE||summitCorridor(px,pz,3))continue;
            const nearby=roadsIn(px-48,pz-48,px+48,pz+48);
            let foot=safeSpanFooting(r,px,pz,y,2,nearby,groundAt,isWater),edgeReturn=false;
            if(!foot&&(t===a||t===b)){
              px=x+right.x*side*(width/2-.28);pz=z+right.z*side*(width/2-.28);
              if(px<x0||px>=x0+CHUNK_SIZE||pz<z0||pz>=z0+CHUNK_SIZE)continue;
              if(openJunction(px,pz,y,.6))continue;
              foot=safeSpanFooting(r,px,pz,y,.55,nearby,groundAt,isWater,true);edgeReturn=true;
            }
            if(!foot)continue;
            spanBox(px,foot.y+foot.h/2,pz,foot.w,foot.h,foot.d);
            solids.push({...foot,gradeSpanSupport:true,edgeReturn,route:r.route,deckY:y});
          }
        }
      }
      if(r.urban)continue; // The cached urban planner exclusively owns new paint/walks/lamps.
      const count=Math.max(1,Math.ceil((interval[1]-interval[0])*len/(detailed?32:160)));
      for(let i=0;i<count;i++) {
        const t0=interval[0]+(interval[1]-interval[0])*i/count,t1=interval[0]+(interval[1]-interval[0])*(i+1)/count,t=(t0+t1)/2;
        const x=r.ax+dx*t,z=r.az+dz*t,y=r.ay+dy*t;
        if(inLegacy(x,z)&&!roadInCore(r))continue;
        const length=Math.hypot(dx,dy,dz)*(t1-t0)+.04;
        if(!urban.clearAt(x,z,y,length/2))for(const side of [-1,1])box('white',x+right.x*side*(width/2-.6),y+.025,z+right.z*side*(width/2-.6),.16,.035,length,q);
        if(tunnelKind(r)) {
          for(const side of [-1,1])box('rock',x+right.x*side*(width/2+.6),y+3,z+right.z*side*(width/2+.6),1,6,length,q);
          box('concrete',x,y+6,z,width+2,.5,length,q);
        } else if(deckKind(r)&&y-groundAt(x,z)>3) {
          for(const side of [-1,1])box('concrete',x+right.x*side*(width/2-.3),y+.55,z+right.z*side*(width/2-.3),.45,1.1,length,q);
        }
      }
      // Global distance stations give deterministic density and IDs across chunk boundaries.
      const start=Math.ceil(interval[0]*len/12),end=Math.floor(interval[1]*len/12);
      for(let n=start;n<=end;n++) {
        const t=n*12/len;if(t<0||t>=1)continue;
        const x=r.ax+dx*t,z=r.az+dz*t,y=r.ay+dy*t;
        if(inLegacy(x,z)&&!roadInCore(r))continue;
        if((detailed||n%3===0)&&!urban.clearAt(x,z,y,3))box('yellow',x,y+.04,z,.18,.035,5,q);
        if(deckKind(r)&&n%7===0&&y-groundAt(x,z)>3&&!tunnelKind(r)) {
          const gy=groundAt(x,z),h=y-gy-.5;box('concrete',x,gy+h/2,z,2.2,h,2.2);addSolid(x,z,2.2,2.2,gy,h);
        }
        if(!detailed||n%3!==0||tunnelKind(r)||/pier|runway/.test(r.kind||''))continue;
        const side=n%6===0?1:-1,fx=x+right.x*side*(width/2+1.7),fz=z+right.z*side*(width/2+1.7);
        // No ground-planted lamp/hydrant props on a suspended roadside slope.
        if(spans.some(([a,b])=>t>=a&&t<=b))continue;
        if(fx<x0||fx>=x0+CHUNK_SIZE||fz<z0||fz>=z0+CHUNK_SIZE||fixtureLegacy(fx,fz)||fixtureCount>=96)continue;
        if(summitCorridor(fx,fz,3)||frontageOccupied(fx,fz)||urban.clearAt(fx,fz,y,6))continue;
        const gy=deckKind(r)?y:surfaceAt(fx,fz,y+1);
        if(isWater(fx,fz)&&!deckKind(r))continue;
        street.register('atlas/streetlight','streetlight',fx,gy,fz,designs.streetlight);fixtureCount++;
        realLamps.add(`${fx.toFixed(4)},${fz.toFixed(4)}`);
        if(n%6===0&&!deckKind(r)&&fixtureCount<96) {
          const hx=fx-right.x*side*.4,hz=fz-right.z*side*.4;
          street.register('atlas/hydrant','hydrant',hx,gy,hz,designs.hydrant);fixtureCount++;
        }
      }
    }
    if(roadPositions.length){const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(roadPositions,3));
      g.setAttribute('color',new THREE.Float32BufferAttribute(roadColors,3));g.computeVertexNormals();g.computeBoundingSphere();
      const mesh=new THREE.Mesh(g,materials.terrain);mesh.name=`chunk/${key}/road ribbons`;mesh.userData.streamOwnedGeometry=true;
      mesh.userData.roadSurface=true;mesh.receiveShadow=detailed;mesh.frustumCulled=true;group.add(mesh);
    }
    if(spanPositions.length){
      const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(spanPositions,3));g.computeVertexNormals();g.computeBoundingSphere();
      const mesh=new THREE.Mesh(g,materials.span);mesh.name=`chunk/${key}/constructed grade spans`;mesh.userData.streamOwnedGeometry=true;mesh.userData.gradeSpan=true;
      mesh.frustumCulled=true;mesh.castShadow=detailed;mesh.receiveShadow=detailed;group.add(mesh);
    }
    // Both LODs share physical shells, foundations, roofs and awnings. Detail
    // adds only trim. One cell buffer batches roads and all district architecture.
    for(const lot of roadside){
      yield;
      const rotation=new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0,1,0),Math.atan2(lot.nx,lot.nz));
      for(const p of roadsideParts(lot,detailed)){
        const part=roadsidePartWorld(lot,p);
        box(p.material,part.x,p.y,part.z,p.w,p.h,p.d,rotation);
        if(p.solid)solids.push({...part,y:p.y-p.h/2,roadsideBuilding:true,type:'roadside-building',id:lot.id,region:lot.region});
      }
    }
    // Retain wilderness vegetation, but reserve its entire canopy, including
    // neighbour-owned frontages. The old random grid buildings are gone.
    const pois=Array.isArray(POIS)?POIS:Object.values(POIS||{});
    for(let gx=Math.floor(x0/160);gx<Math.ceil((x0+CHUNK_SIZE)/160);gx++)for(let gz=Math.floor(z0/160);gz<Math.ceil((z0+CHUNK_SIZE)/160);gz++) {
      yield;
      const x=gx*160+36+hash(gx,gz)*70,z=gz*160+36+hash(gx,gz,1)*70;
      if(x<x0||x>=x0+CHUNK_SIZE||z<z0||z>=z0+CHUNK_SIZE||fixtureLegacy(x,z)||isWater(x,z))continue;
      const id=regionAt(x,z)?.id||'',y=groundAt(x,z),u=hash(gx,gz,2),h=5+hash(gx,gz,6)*11;
      const envelope={x,z,w:h*.6,d:h*.6};
      if(frontageOccupied(x,z,envelope.w)||summitCorridor(x,z,16))continue;
      if((landmarkSolids()||[]).some(s=>overlapsRoadside(s,envelope,6)))continue;
      if(pois.some(p=>Number.isFinite(p.x)&&Math.hypot(x-p.x,z-p.z)<170))continue;
      if(roadsIn(x-h,z-h,x+h,z+h).some(r=>projection(r,x,z).d<(r.width||12)/2+h*.3+4))continue;
      if(u<(/desert/.test(id)?.10:.65)&&y<690){
        add('cylinder','trunk',x,y+h*.35,z,.3,h*.7,.3);
        add('cone',/chiliad|hills/.test(id)?'pine':'leaf',x,y+h*.75,z,h*.27,h*.85,h*.27);addSolid(x,z,.6,.6,y,h*.7);
      }
    }
    const lifePlan=planChunkLife({key,ix,iz,x0,z0,size:CHUNK_SIZE,roads:rs,solids});
    lifePlan.lamps=lifePlan.lamps.filter(lamp=>!frontageOccupied(lamp.x,lamp.z)).filter(lamp=>lamp.y-groundAt(lamp.x,lamp.z)<=1||!rs.some(r=>{
      const spans=spansFor(r);if(!spans.length)return false;
      const dx=r.bx-r.ax,dz=r.bz-r.az,t=((lamp.x-r.ax)*dx+(lamp.z-r.az)*dz)/(dx*dx+dz*dz);
      return projection(r,lamp.x,lamp.z).d<(r.width||12)/2+3&&spans.some(([a,b])=>t>=a&&t<=b);
    }));
    if(detailed)for(const lamp of lifePlan.lamps)if((!rs.some(r=>r.urban)||fixtureCount<96)&&!urban.clearAt(lamp.x,lamp.z,lamp.y,5)&&!urbanPlan.fixtures.some(f=>Math.hypot(f.x-lamp.x,f.z-lamp.z)<8)&&!realLamps.has(`${lamp.x.toFixed(4)},${lamp.z.toFixed(4)}`)){
      street.register('atlas/streetlight','streetlight',lamp.x,lamp.y,lamp.z,designs.streetlight);fixtureCount++;
    }
    yield;street.finalize();
    // Merge all static proxy parts into ONE colored draw per actual cell.
    // Unit shapes/materials stay shared, only the cell's compact vertex buffer
    // is owned. No 121 x district scene, no thousands of fixture draws.
    const positions=[],normals=[],colors=[],v=new THREE.Vector3(),n=new THREE.Vector3(),normalMatrix=new THREE.Matrix3();
    for(const b of batches.values()) {
      const geometry=geometries[b.kind],p=geometry.attributes.position,nn=geometry.attributes.normal,index=geometry.index;
      const color=materials[b.material].color;
      for(const m of b.matrices){yield;normalMatrix.getNormalMatrix(m);
        for(let i=0;i<(index?.count||p.count);i++) {
          const j=index?index.getX(i):i;v.fromBufferAttribute(p,j).applyMatrix4(m);positions.push(v.x,v.y,v.z);
          n.fromBufferAttribute(nn,j).applyMatrix3(normalMatrix).normalize();normals.push(n.x,n.y,n.z);colors.push(color.r,color.g,color.b);
        }
      }
    }
    if(positions.length){const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
      g.setAttribute('normal',new THREE.Float32BufferAttribute(normals,3));g.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));g.computeBoundingSphere();
      const mesh=new THREE.Mesh(g,materials.terrain);mesh.name=`chunk/${key}/merged roads and props`;mesh.userData.streamOwnedGeometry=true;
      mesh.frustumCulled=true;mesh.castShadow=detailed;mesh.receiveShadow=detailed;group.add(mesh);
    }
    const solidGrid=new Map();
    for(const s of solids)for(let bx=Math.floor((s.x-s.w/2)/SOLID_CELL);bx<=Math.floor((s.x+s.w/2)/SOLID_CELL);bx++)
      for(let bz=Math.floor((s.z-s.d/2)/SOLID_CELL);bz<=Math.floor((s.z+s.d/2)/SOLID_CELL);bz++) {
        const k=keyOf(bx,bz);if(!solidGrid.has(k))solidGrid.set(k,[]);solidGrid.get(k).push(s);
      }
    // Atomic publication: queries keep the old proxy until every new render
    // part and fixture is ready. Snapshot only now, not when a job starts.
    if(chunks.has(key))unload(key);
    const snapshot=saved.get(key);if(snapshot&&detailed){street.restoreState(snapshot.state,clock-snapshot.time);saved.delete(key);}
    group.visible=true;
    const chunk={key,ix,iz,group,solids,solidGrid,street,vertices,roadSegments,fixtureCount,detailed,roadside,urbanCounts:urbanPlan.counts};chunks.set(key,chunk);builds++;
    setFarResident(key,true);
    life.add(lifePlan,detailed);
    if(street.hasActive())activeChunks.add(chunk);
    stats.terrainVertices+=vertices;stats.roadSegments+=roadSegments;stats.localFixtures+=fixtureCount;
    return chunk;
  }
  function build(ix,iz,detailed=false){const it=buildJob(ix,iz,detailed);let r;do{r=it.next();}while(!r.done);return r.value;}
  function cancelJob(){
    if(!currentJob)return;
    currentJob.iterator.return();const {group,street}=currentJob;
    street?.dispose();group?.traverse(o=>{if(o.userData.streamOwnedGeometry)o.geometry.dispose();});if(group)root.remove(group);currentJob=null;
  }
  function unload(key) {
    const c=chunks.get(key);if(!c)return;
    life.remove(key);
    const state=c.street.captureState();if(state.length)saved.set(key,{state,time:clock});
    c.street.dispose();
    c.group.traverse(o=>{if(o.isMesh){if(o.userData.streamOwnedGeometry)o.geometry.dispose();if(o.isInstancedMesh)o.dispose();}});
    root.remove(c.group);chunks.delete(key);activeChunks.delete(c);evictions++;
    setFarResident(key,false);
    stats.terrainVertices-=c.vertices;stats.roadSegments-=c.roadSegments;stats.localFixtures-=c.fixtureCount;
  }
  function desired(r=radius) {
    const out=[];for(let dx=-r;dx<=r;dx++)for(let dz=-r;dz<=r;dz++) {
      const ix=center.x+dx,iz=center.z+dz;if(ix<0||iz<0||ix>=GRID_COUNT||iz>=GRID_COUNT)continue;
      out.push({ix,iz,key:keyOf(ix,iz),distance:dx*dx+dz*dz});
    }
    return out.sort((a,b)=>a.distance-b.distance||a.ix-b.ix||a.iz-b.iz);
  }
  function retarget() {
    target=desired();const allowed=new Set(target.map(c=>c.key));
    if(currentJob&&!allowed.has(currentJob.key))cancelJob();
    for(const key of chunks.keys())if(!allowed.has(key))unload(key);
    pending=target.filter(c=>!chunks.has(c.key)&&c.key!==currentJob?.key);
    detailPending=[];
  }
  function setRadius(r) {
    radius=clamp(Math.round(Number(r)||1),1,5);retarget();return radius;
  }
  function ensureAt(x,z) {
    if(disposed)return;
    x=clamp(Number.isFinite(x)?x:0,-HALF_BOUND,HALF_BOUND);z=clamp(Number.isFinite(z)?z:0,-HALF_BOUND,HALF_BOUND);focus={x,z};
    const next={x:gridAt(x),z:gridAt(z)},changed=next.x!==center.x||next.z!==center.z;
    if(changed||!target.length){center=next;retarget();}
    // Only the arrival and seam-adjacent collision cells are synchronous. The
    // visual square is never built in one teleport or settings event.
    for(let ix=gridAt(x-100);ix<=gridAt(x+100);ix++)for(let iz=gridAt(z-100);iz<=gridAt(z+100);iz++) {
      const key=keyOf(ix,iz),c=chunks.get(key);
      if(!c){if(currentJob?.key===key)cancelJob();build(ix,iz,false);}
    }
    pending=pending.filter(c=>!chunks.has(c.key));
  }
  function pumpStreaming(ms=4,maxJobs=2) {
    if(disposed)return 0;
    const start=now();let jobs=0;
    while(jobs<maxJobs&&now()-start<ms&&(currentJob||pending.length||detailPending.length)) {
      if(!currentJob){
        const job=detailPending.length?detailPending.shift():pending.shift();
        const c=chunks.get(job.key);if(c&&(!job.detail&&!job.downgrade||job.detail&&c.detailed||job.downgrade&&!c.detailed))continue;
        currentJob={...job,iterator:buildJob(job.ix,job.iz,!!job.detail)};
      }
      const t=now(),result=currentJob.iterator.next();lastJobMs=now()-t;maxJobMs=Math.max(maxJobMs,lastJobMs);
      if(result.value?.group)Object.assign(currentJob,result.value);
      if(result.done){currentJob=null;jobs++;}
    }
    return jobs;
  }
  function step(dt,camera,player) {
    if(!(dt>0))return;clock+=dt;
    if(player)ensureAt(player.x,player.z);
    let frustum=camera;
    if(camera?.projectionMatrix&&camera?.matrixWorldInverse) {camera.updateMatrixWorld?.();frustum=new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));}
    for(const c of activeChunks) {c.street.step(dt,frustum,player);if(!c.street.hasActive())activeChunks.delete(c);}
    for(const [key,s]of saved)if(clock-s.time+Math.min(...s.state.map(f=>f.unseenTime||0))>=30)saved.delete(key);
    // Hard cap transient snapshots without keeping meshes/geometry alive.
    while(saved.size>256)saved.delete(saved.keys().next().value);
  }
  function fixtureChunks(a,b=a,r=1) {
    const out=new Set();for(const c of activeChunks)if(c.street.activeNear(a,b,r))out.add(c);
    for(let ix=gridAt(Math.min(a.x,b.x)-r-12);ix<=gridAt(Math.max(a.x,b.x)+r+12);ix++)
      for(let iz=gridAt(Math.min(a.z,b.z)-r-12);iz<=gridAt(Math.max(a.z,b.z)+r+12);iz++) {
        const c=chunks.get(keyOf(ix,iz));if(c?.fixtureCount)out.add(c);
      }
    return out;
  }
  function nearCore(a,b=a,r=1) {return Math.min(a.x,b.x)-r<420&&Math.max(a.x,b.x)+r> -570&&Math.min(a.z,b.z)-r<570&&Math.max(a.z,b.z)+r> -570;}
  const wrapper={
    register:(...a)=>core.street.register(...a),finalize:()=>core.street.finalize(),
    contact(v,p,dt,g){if(!v?.pos||!p)return false;const r=Math.hypot(v.mesh?.userData?.width||2.2,v.mesh?.userData?.length||4.8)/2;
      let hit=(nearCore(v.pos,p,r)||core.street.activeNear(v.pos,p,r))?core.street.contact(v,p,dt,g):false;
      for(const c of fixtureChunks(v.pos,p,r)){hit=c.street.contact(v,p,dt,g)||hit;if(c.street.hasActive())activeChunks.add(c);}return hit;},
    blast(p,r,power,g){let n=(nearCore(p,p,r)||core.street.activeNear(p,p,r))?core.street.blast(p,r,power,g):0;
      for(const c of fixtureChunks(p,p,r)){n+=c.street.blast(p,r,power,g);if(c.street.hasActive())activeChunks.add(c);}return n;},
    blocksPoint(x,y,z,r=.35,h=1.8){const p={x,z};if((nearCore(p,p,r)||core.street.activeNear(p,p,r))&&core.street.blocksPoint(x,y,z,r,h))return true;
      for(const c of fixtureChunks(p,p,r))if(c.street.blocksPoint(x,y,z,r,h))return true;return false;},
    step(dt,camera,player){core.street.step(dt,camera,player);step(dt,camera,player);},
    diagnostics(){const d=core.street.diagnostics(),baseCounts={...d.counts,kinds:{...d.counts.kinds}},remote=[];
      for(const c of chunks.values()){if(!c.fixtureCount)continue;const s=c.street.diagnostics();for(const [k,v]of Object.entries(s.counts))if(k!=='kinds')d.counts[k]=(d.counts[k]||0)+v;
        for(const [k,v]of Object.entries(s.counts.kinds))d.counts.kinds[k]=(d.counts.kinds[k]||0)+v;remote.push(...s.fixtures);}
      d.fixtures.push(...remote.slice(0,160));d.legacyCounts=baseCounts;d.streamed={total:remote.length,sampled:Math.min(160,remote.length),cachedChunks:saved.size};return d;},
    metadata:{legacyFixtures:337,chunkSize:CHUNK_SIZE,maxChunks:STREAM_MAX,physical:true}
  };
  function update(t,x,z,camera,quality='high') {
    ensureAt(x,z);
    lastQuality=quality;
    if(currentJob?.detail&&Math.hypot(origin(currentJob.ix)+500-x,origin(currentJob.iz)+500-z)>1800)cancelJob();
    detailPending=target.filter(c=>chunks.has(c.key)&&!chunks.get(c.key).detailed&&
      c.key!==currentJob?.key&&Math.hypot(origin(c.ix)+500-x,origin(c.iz)+500-z)<1150).map(c=>({...c,detail:true}));
    // Do not turn a 121-cell render square into 121 retained detail scenes
    // while driving. Downgrades retain detached physical snapshots only.
    const downgrades=target.filter(c=>chunks.get(c.key)?.detailed&&c.key!==currentJob?.key&&
      Math.hypot(origin(c.ix)+500-x,origin(c.iz)+500-z)>1800).map(c=>({...c,downgrade:true}));
    detailPending=[...downgrades,...detailPending];
    pumpStreaming(quality==='low'?2.5:4,quality==='low'?1:2);
    const altitude=Math.max(groundAt(x,z),camera?.position?.y||0),vista=altitude>300?71000:altitude>80?26000:quality==='low'?6000:14000;
    for(const c of chunks.values())c.group.visible=Math.hypot(origin(c.ix)+500-x,origin(c.iz)+500-z)<Math.max(vista,radius*CHUNK_SIZE+710);
    // Native frustum culling clips terrain meshes. Lowered coarse exterior
    // tiles remain beneath local terrain, never a horizon plane or fake count.
    for(const tile of farRoot.children)tile.visible=Math.hypot(tile.userData.cx-x,tile.userData.cz-z)<vista+1768;
    for(const s of skylines) {const distance=Math.hypot(x-s.x,z-s.z);s.group.visible=distance>1700&&distance<vista;}
    lastTime=Number.isFinite(t)?t:lastTime;updateSignals(lastTime);
    life.update(lastTime,focus);
  }
  function streamInfo() {return {radius,chunkSize:CHUNK_SIZE,gridCount:GRID_COUNT,maxGrid:GRID_COUNT-1,capacity:STREAM_MAX,
    target:target.length,detailPending:detailPending.length,detailed:[...chunks.values()].filter(c=>c.detailed).length,
    bounds:{minX:-HALF_BOUND,maxX:HALF_BOUND,minZ:-HALF_BOUND,maxZ:HALF_BOUND},lastJobMs,maxJobMs,loaded:chunks.size,loadedCount:chunks.size,keys:[...chunks.keys()],max:STREAM_MAX,center:{...center},focus:{...focus},builds,evictions,
    localFixtures:stats.localFixtures,cachedChunks:saved.size,activeFixtureChunks:activeChunks.size,pending:pending.length+(currentJob&&!chunks.has(currentJob.key)?1:0),building:currentJob?{key:currentJob.key,detail:!!currentJob.detail}:null,terrainVertices:stats.terrainVertices,roadSegments:stats.roadSegments,
    urban:{...urban.stats,preparedCells:urbanPlans.size/2,prepareMs:urbanPrepareMs,batched:true,signalDrawsPerDetailedChunk:7,counts:[...chunks.values()].reduce((a,c)=>{for(const k of ['parts','markings','sidewalkParts','centerline','laneDashes','arrows','turnArrows','crosswalks','signals','urbanJunctions'])a[k]=(a[k]||0)+(c.urbanCounts[k]||0);return a;},{})},
    roadside:{buildings:[...chunks.values()].reduce((n,c)=>n+c.roadside.length,0),regions:[...new Set([...chunks.values()].flatMap(c=>c.roadside.map(b=>b.region)))],batched:true},
    life:life.info(),lod:{tiles:farRoot.children.length,meshes:farMeshes,step:312.5,extent:HALF_BOUND},bridge:{route:bridgeRoute,length:12000,sections:bridgeRoot.children.length},sharedFixtureGeometries:batchCache.size};}
  function dispose() {
    if(disposed)return;disposed=true;cancelJob();for(const key of [...chunks.keys()])unload(key);
    life.dispose();materials.rampGuide.map?.dispose();materials.coveGuide.map?.dispose();
    farRoot.traverse(o=>{if(o.isMesh)o.geometry.dispose();});bridgeRoot.traverse(o=>{if(o.isInstancedMesh)o.dispose();});for(const s of skylines)s.group.traverse(o=>{if(o.isInstancedMesh)o.dispose();});
    for(const g of batchCache.values())g.dispose();for(const g of Object.values(geometries))g.dispose();for(const m of Object.values(materials))m.dispose();scene.remove(root);saved.clear();
  }
  update(0,0,24);
  return {street:wrapper,ensureAt,setRadius,pumpStreaming,update,streamInfo,querySolids,dispose,setLandmarkSolids:fn=>{landmarkSolids=fn;},root};
}

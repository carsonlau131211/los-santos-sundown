import * as THREE from 'three';
import { groundAt, surfaceAt, isWater, regionAt, roadsIn, POIS, ZONES } from './atlas.js';
import * as atlas from './atlas.js';
import { createStreetPhysics } from './street-physics.js';
import { makeStreamLife, planChunkLife } from './stream-life.js';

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

export function makeStreamWorld(scene, core) {
  const root=new THREE.Group();root.name='Atlas / bounded chunk streaming';scene.add(root);
  const life=makeStreamLife(root);
  const chunks=new Map(),saved=new Map(),batchCache=new Map(),activeChunks=new Set();
  const geometries={box:new THREE.BoxGeometry(1,1,1),cylinder:new THREE.CylinderGeometry(1,1,1,6),cone:new THREE.ConeGeometry(1,1,7)};
  const materials={};
  for(const [name,color] of Object.entries({asphalt:'#35424a',concrete:'#a0a397',white:'#e7debd',yellow:'#e9b64c',metal:'#344b51',lamp:'#ffd49a',red:'#bc6252',cream:'#d1c3a0',roof:'#526d71',glass:'#416b70',trunk:'#746046',leaf:'#3f7658',pine:'#385f55',sand:'#c9ac79',rock:'#858574'})) {
    materials[name]=new THREE.MeshStandardMaterial({color,roughness:.84});
  }
  materials.lamp.emissive.set('#ffd49a');materials.lamp.emissiveIntensity=.9;
  materials.terrain=new THREE.MeshStandardMaterial({vertexColors:true,roughness:.96,flatShading:true});
  materials.water=new THREE.MeshStandardMaterial({vertexColors:true,roughness:.48,metalness:.12,flatShading:true});
  const dummy=new THREE.Object3D(),q=new THREE.Quaternion(),mat=new THREE.Matrix4();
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
  function* terrainJob(group,x0,z0,size,step,far=false) {
    const land=[],landC=[],water=[],waterC=[];
    const heights=new Map();
    const height=(x,z)=>{const key=keyOf(x,z);if(!heights.has(key))heights.set(key,groundAt(x,z)-(far?1.4:0));return heights.get(key);};
    const push=(arr,colors,points,isSea)=>{for(const p of points){arr.push(...p);const c=colorAt(p[0],p[2],p[1],isSea);colors.push(c.r,c.g,c.b);}};
    for(let x=x0;x<x0+size-.01;x+=step)for(let z=z0;z<z0+size-.01;z+=step) {
      yield;
      const x1=Math.min(x+step,x0+size),z1=Math.min(z+step,z0+size);
      // Whole cells crossing the original slab are omitted, including distant LOD.
      if(x<360&&x1>-540&&z<540&&z1>-540)continue;
      const a=[x,height(x,z),z],b=[x1,height(x1,z),z],c=[x1,height(x1,z1),z1],d=[x,height(x,z1),z1];
      push(land,landC,[a,c,b,a,d,c],false);
      if(isWater(x,z)||isWater(x1,z)||isWater(x1,z1)||isWater(x,z1)) {
        const yy=far?-.31:-.22;
        push(water,waterC,[[x,yy,z],[x1,yy,z1],[x1,yy,z],[x,yy,z],[x,yy,z1],[x1,yy,z1]],true);
      }
    }
    let vertices=0;
    for(const [v,c,m,name]of [[land,landC,materials.terrain,'Terrain'],[water,waterC,materials.water,'Pacific coast']]) {
      if(!v.length)continue;
      const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(v,3));g.setAttribute('color',new THREE.Float32BufferAttribute(c,3));g.computeVertexNormals();g.computeBoundingSphere();
      const mesh=new THREE.Mesh(g,m);mesh.name=`${far?'Far LOD':'Local'} / ${name}`;mesh.receiveShadow=!far;mesh.castShadow=false;mesh.frustumCulled=true;mesh.userData.streamOwnedGeometry=true;group.add(mesh);vertices+=v.length/3;
    }
    return vertices;
  }
  function terrain(...args){const it=terrainJob(...args);let r;do{r=it.next();}while(!r.done);return r.value;}
  // Fixed coarse terrain tiles cover the whole world from summit/aircraft, not a flat horizon plane.
  const farRoot=new THREE.Group();farRoot.name='Atlas / 50km terrain vista';root.add(farRoot);
  for(let x=-HALF_BOUND;x<HALF_BOUND;x+=2500)for(let z=-HALF_BOUND;z<HALF_BOUND;z+=2500) {
    const g=new THREE.Group();g.name=`vista/${x},${z}`;g.userData.cx=x+1250;g.userData.cz=z+1250;terrain(g,x,z,2500,312.5,true);farRoot.add(g);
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
  for(const zone of ZONES) {
    if(/desert|chiliad|mount/.test(zone.id))continue;
    const group=new THREE.Group();group.name=`Distant skyline / ${zone.id}`;root.add(group);
    const mesh=new THREE.InstancedMesh(geometries.box,materials.roof,20);
    for(let i=0;i<20;i++) {
      const x=zone.x+(hash(i,17)-.5)*700,z=zone.z+(hash(i,23)-.5)*500,h=zone.id==='downtown'?20+hash(i,3)*65:9+hash(i,3)*22;
      dummy.position.set(x,groundAt(x,z)+h/2,z);dummy.rotation.set(0,0,0);dummy.scale.set(14+hash(i,4)*20,h,15+hash(i,5)*18);dummy.updateMatrix();mesh.setMatrixAt(i,dummy.matrix);
    }
    mesh.computeBoundingSphere();mesh.frustumCulled=true;mesh.castShadow=false;mesh.receiveShadow=false;group.add(mesh);skylines.push({group,x:zone.x,z:zone.z});
  }
  function parts(kind) {
    const result=[];
    const add=(material,x,y,z,w,h,d,shadow=true)=>{dummy.position.set(x,y,z);dummy.rotation.set(0,0,0);dummy.scale.set(w,h,d);dummy.updateMatrix();result.push({kind:'box',material,shadow,matrix:dummy.matrix.clone()});};
    if(kind==='hydrant'){add('metal',0,.12,0,.5,.24,.5);add('red',0,.64,0,.38,1.04,.38);add('red',0,.72,0,.86,.24,.27);add('metal',0,1.22,0,.19,.15,.19);}
    else {add('metal',0,.22,0,.48,.44,.48);add('metal',0,3.95,0,.16,7.5,.16);add('metal',.8,7.68,0,1.7,.16,.18);add('metal',1.58,7.6,0,.74,.24,.4);add('lamp',1.58,7.46,0,.65,.04,.32,false);}
    return result;
  }
  const designs={streetlight:parts('streetlight'),hydrant:parts('hydrant')};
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
    const vertices=yield* terrainJob(group,x0,z0,CHUNK_SIZE,detailed?50:125);
    const realLamps=new Set();
    let roadSegments=0,fixtureCount=0;
    for(const r of rs) {
      yield;
      if(r.route===bridgeRoute)continue;
      if(!Number.isFinite(r.ay)||!Number.isFinite(r.by))continue;
      const interval=clip(r,x0,z0,x0+CHUNK_SIZE,z0+CHUNK_SIZE);if(!interval)continue;
      const dx=r.bx-r.ax,dz=r.bz-r.az,dy=r.by-r.ay,len=Math.hypot(dx,dz),width=r.width||12;if(len<.01)continue;
      const direction=new THREE.Vector3(dx,dy,dz).normalize(),right=new THREE.Vector3(dz,0,-dx).normalize(),up=new THREE.Vector3().crossVectors(direction,right).normalize();
      q.setFromRotationMatrix(mat.makeBasis(right,up,direction));
      const count=Math.max(1,Math.ceil((interval[1]-interval[0])*len/(detailed?32:160)));
      for(let i=0;i<count;i++) {
        const t0=interval[0]+(interval[1]-interval[0])*i/count,t1=interval[0]+(interval[1]-interval[0])*(i+1)/count,t=(t0+t1)/2;
        const x=r.ax+dx*t,z=r.az+dz*t,y=r.ay+dy*t;
        if(inLegacy(x,z))continue;
        const length=Math.hypot(dx,dy,dz)*(t1-t0)+.04;
        const thick=deckKind(r)?.65:.15;
        box(/pier/.test(r.kind||'')?'trunk':'asphalt',x,y-thick/2,z,width,thick,length,q);roadSegments++;
        for(const side of [-1,1])box('white',x+right.x*side*(width/2-.6),y+.025,z+right.z*side*(width/2-.6),.16,.035,length,q);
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
        if(inLegacy(x,z))continue;
        if(detailed||n%3===0)box('yellow',x,y+.04,z,.18,.035,5,q);
        if(deckKind(r)&&n%7===0&&y-groundAt(x,z)>3&&!tunnelKind(r)) {
          const gy=groundAt(x,z),h=y-gy-.5;box('concrete',x,gy+h/2,z,2.2,h,2.2);addSolid(x,z,2.2,2.2,gy,h);
        }
        if(!detailed||n%3!==0||tunnelKind(r)||/pier|runway/.test(r.kind||''))continue;
        const side=n%6===0?1:-1,fx=x+right.x*side*(width/2+1.7),fz=z+right.z*side*(width/2+1.7);
        if(fx<x0||fx>=x0+CHUNK_SIZE||fz<z0||fz>=z0+CHUNK_SIZE||fixtureLegacy(fx,fz)||fixtureCount>=96)continue;
        if(summitCorridor(fx,fz,3))continue;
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
    // Sparse collision-backed district lots; clear all road corridors and landmark approaches.
    const pois=Array.isArray(POIS)?POIS:Object.values(POIS||{});
    for(let gx=Math.floor(x0/160);gx<Math.ceil((x0+CHUNK_SIZE)/160);gx++)for(let gz=Math.floor(z0/160);gz<Math.ceil((z0+CHUNK_SIZE)/160);gz++) {
      yield;
      const x=gx*160+36+hash(gx,gz)*70,z=gz*160+36+hash(gx,gz,1)*70;
      if(x<x0||x>=x0+CHUNK_SIZE||z<z0||z>=z0+CHUNK_SIZE||fixtureLegacy(x,z)||isWater(x,z))continue;
      if((landmarkSolids()||[]).some(s=>Math.abs(x-s.x)<s.w/2+26&&Math.abs(z-s.z)<s.d/2+26))continue;
      if(summitCorridor(x,z,16))continue;
      const id=regionAt(x,z)?.id||'',y=groundAt(x,z),near=rs.reduce((m,r)=>Math.min(m,projection(r,x,z).d-(r.width||12)/2),Infinity);
      if(near<19||pois.some(p=>Number.isFinite(p.x)&&Math.hypot(x-p.x,z-p.z)<170))continue;
      const u=hash(gx,gz,2),urban=/downtown|city|hills|beach|airport/.test(id);
      if(urban&&near<125&&u<.64&&y<180) {
        const w=12+hash(gx,gz,3)*12,d=12+hash(gx,gz,4)*12,h=/downtown/.test(id)?12+hash(gx,gz,5)*65:6+hash(gx,gz,5)*12;
        const samples=[groundAt(x-w/2,z),groundAt(x+w/2,z),groundAt(x,z-d/2),groundAt(x,z+d/2)];
        if(Math.max(...samples)-Math.min(...samples)>3)continue;
        box('cream',x,y+h/2,z,w,h,d);box('roof',x,y+h+.25,z,w+.8,.5,d+.8);addSolid(x,z,w,d,y,h+.5);
        for(const s of [-1,1])box('glass',x,y+h*.58,z+s*(d/2+.04),w-2,Math.max(1,h*.3),.08);
      } else if(u<(/desert/.test(id)?.10:.65)&&y<690) {
        const h=5+hash(gx,gz,6)*11;add('cylinder','trunk',x,y+h*.35,z,.3,h*.7,.3);
        add('cone',/chiliad|hills/.test(id)?'pine':'leaf',x,y+h*.75,z,h*.27,h*.85,h*.27);addSolid(x,z,.6,.6,y,h*.7);
      }
    }
    const lifePlan=planChunkLife({key,ix,iz,x0,z0,size:CHUNK_SIZE,roads:rs,solids});
    if(detailed)for(const lamp of lifePlan.lamps)if(!realLamps.has(`${lamp.x.toFixed(4)},${lamp.z.toFixed(4)}`)){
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
    const chunk={key,ix,iz,group,solids,solidGrid,street,vertices,roadSegments,fixtureCount,detailed};chunks.set(key,chunk);builds++;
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
    lastTime=Number.isFinite(t)?t:lastTime;
    life.update(lastTime,focus);
  }
  function streamInfo() {return {radius,chunkSize:CHUNK_SIZE,gridCount:GRID_COUNT,maxGrid:GRID_COUNT-1,capacity:STREAM_MAX,
    target:target.length,detailPending:detailPending.length,detailed:[...chunks.values()].filter(c=>c.detailed).length,
    bounds:{minX:-HALF_BOUND,maxX:HALF_BOUND,minZ:-HALF_BOUND,maxZ:HALF_BOUND},lastJobMs,maxJobMs,loaded:chunks.size,loadedCount:chunks.size,keys:[...chunks.keys()],max:STREAM_MAX,center:{...center},focus:{...focus},builds,evictions,
    localFixtures:stats.localFixtures,cachedChunks:saved.size,activeFixtureChunks:activeChunks.size,pending:pending.length+(currentJob&&!chunks.has(currentJob.key)?1:0),building:currentJob?{key:currentJob.key,detail:!!currentJob.detail}:null,terrainVertices:stats.terrainVertices,roadSegments:stats.roadSegments,
    life:life.info(),lod:{tiles:farRoot.children.length,meshes:farMeshes,step:312.5,extent:HALF_BOUND},bridge:{route:bridgeRoute,length:12000,sections:bridgeRoot.children.length},sharedFixtureGeometries:batchCache.size};}
  function dispose() {
    if(disposed)return;disposed=true;cancelJob();for(const key of [...chunks.keys()])unload(key);
    life.dispose();
    farRoot.traverse(o=>{if(o.isMesh)o.geometry.dispose();});bridgeRoot.traverse(o=>{if(o.isInstancedMesh)o.dispose();});for(const s of skylines)s.group.traverse(o=>{if(o.isInstancedMesh)o.dispose();});
    for(const g of batchCache.values())g.dispose();for(const g of Object.values(geometries))g.dispose();for(const m of Object.values(materials))m.dispose();scene.remove(root);saved.clear();
  }
  update(0,0,24);
  return {street:wrapper,ensureAt,setRadius,pumpStreaming,update,streamInfo,querySolids,dispose,setLandmarkSolids:fn=>{landmarkSolids=fn;},root};
}

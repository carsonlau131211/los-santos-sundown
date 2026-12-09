import * as THREE from 'three';
import { groundAt, surfaceAt, isWater, regionAt, roadsIn, POIS, ZONES } from './atlas.js';
import { createStreetPhysics } from './street-physics.js';

export const CHUNK_SIZE = 256;
export const STREAM_MAX = 25;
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
  let clock=0,builds=0,evictions=0,center={x:0,z:0},focus={x:0,z:24},lastTime=0,disposed=false,pending=[],lastQuality='high';
  let landmarkSolids=()=>[];
  const stats={terrainVertices:0,roadSegments:0,localFixtures:0,ownedGeometries:0};
  function querySolids(x,z,r=0) {
    const result=[];
    for(let ix=Math.floor((x-r-32)/CHUNK_SIZE);ix<=Math.floor((x+r+32)/CHUNK_SIZE);ix++)for(let iz=Math.floor((z-r-32)/CHUNK_SIZE);iz<=Math.floor((z+r+32)/CHUNK_SIZE);iz++) {
      const chunk=chunks.get(keyOf(ix,iz));if(!chunk)continue;
      for(const s of chunk.solids)if(Math.abs(s.x-x)<=s.w/2+r&&Math.abs(s.z-z)<=s.d/2+r)result.push(s);
    }
    for(const s of landmarkSolids()||[]) if(Math.abs(s.x-x)<=s.w/2+r&&Math.abs(s.z-z)<=s.d/2+r) result.push(s);
    return result;
  }
  function colorAt(x,z,y,water=false) {
    if(water) return new THREE.Color().setRGB(.035+.018*hash(x,z),.26+.045*hash(z,x),.29+.035*hash(x,z,3));
    const region=regionAt(x,z),id=region?.id||'';
    let c=new THREE.Color(/desert/.test(id)?'#b4a079':/chiliad|mount/.test(id)?(y>620?'#9b9c91':'#747f69'):/beach/.test(id)?'#d7bf8e':/hills/.test(id)?'#859776':'#a8aa85');
    if(Math.abs(groundAt(x,z))<1.2&&!isWater(x,z))c.set('#d8c094');
    return c.multiplyScalar(.91+hash(Math.floor(x/12),Math.floor(z/12))*.16);
  }
  function terrain(group,x0,z0,size,step,far=false) {
    const land=[],landC=[],water=[],waterC=[],rs=far?[]:roadsIn(x0-50,z0-50,x0+size+50,z0+size+50);
    const height=(x,z)=>{
      let y=groundAt(x,z);
      if(!far) for(const r of rs) {if(tunnelKind(r))continue;const p=projection(r,x,z),w=(r.width||12)/2;
        if(r.route==='summit-platform')continue; // The launch escarpment stays below its actual deck.
        // Actual cuts and level shoulders, never a raised asphalt mat over a hill.
        if(p.d<w+8&&!deckKind(r)) {const a=clamp((p.d-w)/8,0,1);y=p.y-.055+(y-p.y+.055)*a;}
      }
      return y-(far?1.4:0);
    };
    const push=(arr,colors,points,isSea)=>{for(const p of points){arr.push(...p);const c=colorAt(p[0],p[2],p[1],isSea);colors.push(c.r,c.g,c.b);}};
    for(let x=x0;x<x0+size-.01;x+=step)for(let z=z0;z<z0+size-.01;z+=step) {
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
  // Fixed coarse terrain tiles cover the whole world from summit/aircraft, not a flat horizon plane.
  const farRoot=new THREE.Group();farRoot.name='Atlas / 15km terrain vista';root.add(farRoot);
  for(let x=-8192;x<8192;x+=1024)for(let z=-8192;z<8192;z+=1024) {
    const g=new THREE.Group();g.name=`vista/${x},${z}`;g.userData.cx=x+512;g.userData.cz=z+512;terrain(g,x,z,1024,128,true);farRoot.add(g);
  }
  const farMeshes=farRoot.children.reduce((n,g)=>n+g.children.length,0);
  const skylines=[];
  for(const zone of ZONES) {
    if(!['downtown','hills','beach','airport'].includes(zone.id))continue;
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
  function build(ix,iz) {
    const key=keyOf(ix,iz),x0=ix*CHUNK_SIZE,z0=iz*CHUNK_SIZE;
    const group=new THREE.Group();group.name=`chunk/${key}`;root.add(group);
    const solids=[],batches=new Map(),rs=roadsIn(x0-30,z0-30,x0+CHUNK_SIZE+30,z0+CHUNK_SIZE+30);
    const street=createStreetPhysics(group,solids,{geometries,materials,idPrefix:`chunk/${key}`,batchCache,frustumCulled:true,unseenReset:true,
      groundFn:(x,z,y)=>surfaceAt(x,z,y+.3),querySolids:(x,z,r)=>querySolids(x,z,r).concat(core.solids.filter(s=>Math.abs(s.x-x)<s.w/2+r&&Math.abs(s.z-z)<s.d/2+r))});
    const add=(kind,material,x,y,z,w,h,d,rotation=null)=>{
      dummy.position.set(x,y,z);dummy.quaternion.copy(rotation||new THREE.Quaternion());dummy.scale.set(w,h,d);dummy.updateMatrix();
      const k=`${kind}/${material}`;if(!batches.has(k))batches.set(k,{kind,material,matrices:[]});batches.get(k).matrices.push(dummy.matrix.clone());
    };
    const box=(material,x,y,z,w,h,d,rotation)=>add('box',material,x,y,z,w,h,d,rotation);
    const addSolid=(x,z,w,d,y,h)=>solids.push({x,z,w,d,y,h});
    const vertices=terrain(group,x0,z0,CHUNK_SIZE,16);
    let roadSegments=0,fixtureCount=0;
    for(const r of rs) {
      if(!Number.isFinite(r.ay)||!Number.isFinite(r.by))continue;
      const interval=clip(r,x0,z0,x0+CHUNK_SIZE,z0+CHUNK_SIZE);if(!interval)continue;
      const dx=r.bx-r.ax,dz=r.bz-r.az,dy=r.by-r.ay,len=Math.hypot(dx,dz),width=r.width||12;if(len<.01)continue;
      const direction=new THREE.Vector3(dx,dy,dz).normalize(),right=new THREE.Vector3(dz,0,-dx).normalize(),up=new THREE.Vector3().crossVectors(direction,right).normalize();
      q.setFromRotationMatrix(mat.makeBasis(right,up,direction));
      const count=Math.max(1,Math.ceil((interval[1]-interval[0])*len/24));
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
        box('yellow',x,y+.04,z,.18,.035,5,q);
        if(deckKind(r)&&n%7===0&&y-groundAt(x,z)>3&&!tunnelKind(r)) {
          const gy=groundAt(x,z),h=y-gy-.5;box('concrete',x,gy+h/2,z,2.2,h,2.2);addSolid(x,z,2.2,2.2,gy,h);
        }
        if(n%3!==0||tunnelKind(r)||/pier|runway/.test(r.kind||''))continue;
        const side=n%6===0?1:-1,fx=x+right.x*side*(width/2+1.7),fz=z+right.z*side*(width/2+1.7);
        if(fx<x0||fx>=x0+CHUNK_SIZE||fz<z0||fz>=z0+CHUNK_SIZE||fixtureLegacy(fx,fz)||fixtureCount>=96)continue;
        if(summitCorridor(fx,fz,3))continue;
        const gy=deckKind(r)?y:surfaceAt(fx,fz,y+1);
        if(isWater(fx,fz)&&!deckKind(r))continue;
        street.register('atlas/streetlight','streetlight',fx,gy,fz,designs.streetlight);fixtureCount++;
        if(n%6===0&&!deckKind(r)&&fixtureCount<96) {
          const hx=fx-right.x*side*.4,hz=fz-right.z*side*.4;
          street.register('atlas/hydrant','hydrant',hx,gy,hz,designs.hydrant);fixtureCount++;
        }
      }
    }
    // Sparse collision-backed district lots; clear all road corridors and landmark approaches.
    const pois=Array.isArray(POIS)?POIS:Object.values(POIS||{});
    for(let gx=Math.floor(x0/48);gx<Math.ceil((x0+CHUNK_SIZE)/48);gx++)for(let gz=Math.floor(z0/48);gz<Math.ceil((z0+CHUNK_SIZE)/48);gz++) {
      const x=gx*48+12+hash(gx,gz)*22,z=gz*48+12+hash(gx,gz,1)*22;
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
    street.finalize();
    const remembered=saved.get(key);if(remembered){street.restoreState(remembered.state,clock-remembered.time);saved.delete(key);}
    for(const [name,b]of batches) {
      const mesh=new THREE.InstancedMesh(geometries[b.kind],materials[b.material],b.matrices.length);mesh.name=`chunk/${key}/${name}`;
      b.matrices.forEach((m,i)=>mesh.setMatrixAt(i,m));mesh.instanceMatrix.needsUpdate=true;mesh.computeBoundingSphere();mesh.frustumCulled=true;mesh.castShadow=!['white','yellow','glass'].includes(b.material);mesh.receiveShadow=true;group.add(mesh);
    }
    const chunk={key,ix,iz,group,solids,street,vertices,roadSegments,fixtureCount};chunks.set(key,chunk);builds++;
    if(street.hasActive())activeChunks.add(chunk);
    stats.terrainVertices+=vertices;stats.roadSegments+=roadSegments;stats.localFixtures+=fixtureCount;
    return chunk;
  }
  function unload(key) {
    const c=chunks.get(key);if(!c)return;
    const state=c.street.captureState();if(state.length)saved.set(key,{state,time:clock});
    c.street.dispose();
    c.group.traverse(o=>{if(o.isMesh){if(o.userData.streamOwnedGeometry)o.geometry.dispose();if(o.isInstancedMesh)o.dispose();}});
    root.remove(c.group);chunks.delete(key);activeChunks.delete(c);evictions++;
    stats.terrainVertices-=c.vertices;stats.roadSegments-=c.roadSegments;stats.localFixtures-=c.fixtureCount;
  }
  function desired(radius) {
    const out=[];for(let dx=-radius;dx<=radius;dx++)for(let dz=-radius;dz<=radius;dz++) {
      const ix=center.x+dx,iz=center.z+dz;if(ix*CHUNK_SIZE>7500||(ix+1)*CHUNK_SIZE< -7500||iz*CHUNK_SIZE>7500||(iz+1)*CHUNK_SIZE< -7500)continue;
      out.push({ix,iz,key:keyOf(ix,iz),distance:dx*dx+dz*dz});
    }
    return out.sort((a,b)=>a.distance-b.distance||a.ix-b.ix||a.iz-b.iz);
  }
  function ensureAt(x,z) {
    if(disposed)return;
    x=clamp(Number.isFinite(x)?x:0,-7500,7500);z=clamp(Number.isFinite(z)?z:0,-7500,7500);focus={x,z};
    const next={x:Math.floor(x/CHUNK_SIZE),z:Math.floor(z/CHUNK_SIZE)};
    if(chunks.size&&next.x===center.x&&next.z===center.z)return;
    center=next;
    const allowed=new Set(desired(2).map(c=>c.key));for(const key of chunks.keys())if(!allowed.has(key))unload(key);
    for(const c of desired(1))if(!chunks.has(c.key))build(c.ix,c.iz);
    pending=desired(lastQuality==='low'?1:2).filter(c=>!chunks.has(c.key));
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
    for(let ix=Math.floor((Math.min(a.x,b.x)-r-12)/CHUNK_SIZE);ix<=Math.floor((Math.max(a.x,b.x)+r+12)/CHUNK_SIZE);ix++)
      for(let iz=Math.floor((Math.min(a.z,b.z)-r-12)/CHUNK_SIZE);iz<=Math.floor((Math.max(a.z,b.z)+r+12)/CHUNK_SIZE);iz++) {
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
    if(quality!==lastQuality) {
      lastQuality=quality;const wanted=desired(quality==='low'?1:2),allowed=new Set(wanted.map(c=>c.key));
      for(const key of chunks.keys())if(!allowed.has(key))unload(key);
      pending=wanted.filter(c=>!chunks.has(c.key));
    }
    let budget=quality==='low'?1:2;
    while(pending.length&&budget-->0){const c=pending.shift();if(!chunks.has(c.key))build(c.ix,c.iz);}
    // Native mesh frustum culling is supplemented by group distance culling for distant fixtures.
    for(const c of chunks.values())c.group.visible=Math.hypot((c.ix+.5)*CHUNK_SIZE-x,(c.iz+.5)*CHUNK_SIZE-z)<1300;
    const altitude=Math.max(groundAt(x,z),camera?.position?.y||0),vista=altitude>300?22000:altitude>80?9000:quality==='low'?2300:3600;
    for(const tile of farRoot.children)tile.visible=Math.hypot(tile.userData.cx-x,tile.userData.cz-z)<vista+724;
    for(const s of skylines) {const distance=Math.hypot(x-s.x,z-s.z);s.group.visible=distance>1700&&distance<vista;}
    lastTime=Number.isFinite(t)?t:lastTime;
  }
  function streamInfo() {return {loaded:chunks.size,loadedCount:chunks.size,keys:[...chunks.keys()],max:STREAM_MAX,center:{...center},focus:{...focus},builds,evictions,
    localFixtures:stats.localFixtures,cachedChunks:saved.size,activeFixtureChunks:activeChunks.size,pending:pending.length,terrainVertices:stats.terrainVertices,roadSegments:stats.roadSegments,
    lod:{tiles:farRoot.children.length,meshes:farMeshes,step:128,extent:8192},sharedFixtureGeometries:batchCache.size};}
  function dispose() {
    if(disposed)return;disposed=true;for(const key of [...chunks.keys()])unload(key);
    farRoot.traverse(o=>{if(o.isMesh)o.geometry.dispose();});for(const s of skylines)s.group.traverse(o=>{if(o.isInstancedMesh)o.dispose();});
    for(const g of batchCache.values())g.dispose();for(const g of Object.values(geometries))g.dispose();for(const m of Object.values(materials))m.dispose();scene.remove(root);saved.clear();
  }
  update(0,0,24);
  return {street:wrapper,ensureAt,update,streamInfo,querySolids,dispose,setLandmarkSolids:fn=>{landmarkSolids=fn;},root};
}

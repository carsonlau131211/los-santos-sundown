import * as THREE from 'three';
import { groundAt, surfaceAt, isWater, RUNWAYS } from './atlas.js';

export const LIFE_MAX_CHUNKS = 121;
export const LIFE_MAX_INSTANCES = LIFE_MAX_CHUNKS * 6;
export const LIFE_NEAR = 225;
const clamp = (v,a,b) => Math.max(a,Math.min(b,v));
const hash = (x,z,s=0) => { let n=Math.imul(x|0,374761393)^Math.imul(z|0,668265263)^Math.imul(s,1274126177);n=Math.imul(n^(n>>>13),1274126177);return ((n^(n>>>16))>>>0)/4294967296; };
const deck = r => /bridge|elevated|ramp|highway|pier/.test(r.kind||'');
const restricted = (x,z) => RUNWAYS.some(r => x>Math.min(r.ax,r.bx)-r.width/2-12 && x<Math.max(r.ax,r.bx)+r.width/2+12 && z>Math.min(r.az,r.bz)-12 && z<Math.max(r.az,r.bz)+12) || (Math.abs(x-2400)<85 && z>-5350 && z<-4830);
const blocked = (x,z,solids,pad=2) => restricted(x,z) || solids.some(s=>Math.abs(x-s.x)<s.w/2+pad && Math.abs(z-s.z)<s.d/2+pad);
function interval(r,x0,z0,size,pad=5) {
  let a=0,b=1;const dx=r.bx-r.ax,dz=r.bz-r.az;
  for(const [p,q] of [[-dx,r.ax-x0-pad],[dx,x0+size-pad-r.ax],[-dz,r.az-z0-pad],[dz,z0+size-pad-r.az]]) {
    if(Math.abs(p)<1e-9){if(q<0)return null;continue;}
    const t=q/p;if(p<0)a=Math.max(a,t);else b=Math.min(b,t);if(a>b)return null;
  }
  return Math.hypot(dx,dz)*(b-a)>18?[a,b]:null;
}
// Called once on atomic chunk publication, never in the animation hot path.
// Road candidates are supplied by the streamer's existing spatial query.
export function planChunkLife({key,ix,iz,x0,z0,size=1000,roads=[],solids=[]}) {
  const walkers=[],cars=[],lamps=[];
  const ordered=roads.filter(r=>! /tunnel|runway|taxiway|platform|closed/.test(r.kind||'')).sort((a,b)=>String(a.id).localeCompare(String(b.id)));
  const samplePath=(r,range,offset,foot) => {
    const dx=r.bx-r.ax,dz=r.bz-r.az,len=Math.hypot(dx,dz),rx=dz/len,rz=-dx/len,points=[];
    for(let j=0;j<=8;j++) {
      const t=range[0]+(range[1]-range[0])*j/8,x=r.ax+dx*t+rx*offset,z=r.az+dz*t+rz*offset,ry=r.ay+(r.by-r.ay)*t;
      if(blocked(x,z,solids,foot?.8:2))return null;
      const onDeck=deck(r)&&Math.abs(offset)<(r.width||12)/2-.6;
      if(isWater(x,z)&&!onDeck)return null;
      const y=onDeck?ry:groundAt(x,z);
      if(!Number.isFinite(y)||(!onDeck&&Math.abs(y-ry)>3))return null;
      if(points.length&&Math.abs(y-points.at(-1).y)>Math.hypot(x-points.at(-1).x,z-points.at(-1).z)*.25)return null;
      points.push({x,y,z});
    }
    return {points,length:len*(range[1]-range[0]),phase:hash(ix,iz,walkers.length+cars.length+9),speed:foot?1.2:8};
  };
  for(const r of ordered) {
    const range=interval(r,x0,z0,size);if(!range)continue;
    const width=r.width||12,offset=deck(r)?width/2-2:width/2+1;
    if(walkers.length<2){const p=samplePath(r,range,offset,true);if(p)walkers.push(p);}
    if(cars.length<2&&!/pier/.test(r.kind||'')) {const p=samplePath(r,range,-Math.min(3,width/4),false);if(p)cars.push(p);}
    // Same 36m global stations and alternating sides used by real fixtures.
    if(lamps.length<2&&!/pier/.test(r.kind||'')) {
      const dx=r.bx-r.ax,dz=r.bz-r.az,len=Math.hypot(dx,dz);
      for(let n=Math.ceil(range[0]*len/36)*3;n*12/len<=range[1]&&lamps.length<2;n+=3) {
        const t=n*12/len;if(t>=1)continue;const side=n%6===0?1:-1,off=side*(r.route==='pacific-sea-bridge'?width/2-1.5:width/2+1.7);
        const x=r.ax+dx*t+dz/len*off,z=r.az+dz*t-dx/len*off,ry=r.ay+(r.by-r.ay)*t;
        if(x<x0||x>=x0+size||z<z0||z>=z0+size||Math.abs(x)<720&&Math.abs(z)<720||blocked(x,z,solids))continue;
        if(isWater(x,z)&&r.route!=='pacific-sea-bridge')continue;
        const y=deck(r)?ry:surfaceAt(x,z,ry+1);
        if(!Number.isFinite(y)||(!deck(r)&&Math.abs(y-ry)>3))continue;
        if(lamps.some(p=>Math.hypot(p.x-x,p.z-z)<20))continue;
        lamps.push({x,y,z,extra:r.route==='pacific-sea-bridge'});
      }
    }
    if(walkers.length===2&&cars.length===2&&lamps.length===2)break;
  }
  // Legitimate roadless ground gets short, slope-checked foot trails only.
  // Scan a bounded deterministic lattice at publication; never invent off-road cars.
  if(!walkers.length)for(let i=0;i<49&&walkers.length<2;i++) {
    const n=(i+Math.floor(hash(ix,iz)*49))%49,x=x0+70+(n%7)*140,z=z0+70+Math.floor(n/7)*140;
    const points=[];let valid=true;
    for(let j=0;j<=8;j++) {
      const px=x+j*3,pz=z+Math.sin(j*Math.PI/8)*3,y=groundAt(px,pz);
      if(isWater(px,pz)||y<0||!Number.isFinite(y)||blocked(px,pz,solids,5)||points.length&&Math.abs(y-points.at(-1).y)>.7){valid=false;break;}
      points.push({x:px,y,z:pz});
    }
    if(valid)walkers.push({points,length:24,phase:hash(ix,iz,i+19),speed:1.1,trail:true});
  }
  // A trail rest-stop lamp has a genuine registered backend in detailed cells.
  if(!lamps.length&&walkers[0]?.trail){const p=walkers[0].points[0];lamps.push({...p,extra:true});}
  return {key,walkers,cars,lamps};
}

function shape(parts) {
  const positions=[],normals=[],box=new THREE.BoxGeometry(1,1,1),m=new THREE.Matrix4(),v=new THREE.Vector3(),normal=new THREE.Vector3(),nm=new THREE.Matrix3();
  for(const [x,y,z,w,h,d] of parts){m.makeScale(w,h,d);m.setPosition(x,y,z);nm.getNormalMatrix(m);
    for(let i=0;i<box.index.count;i++){const j=box.index.getX(i);v.fromBufferAttribute(box.attributes.position,j).applyMatrix4(m);normal.fromBufferAttribute(box.attributes.normal,j).applyMatrix3(nm).normalize();positions.push(v.x,v.y,v.z);normals.push(normal.x,normal.y,normal.z);}}
  box.dispose();const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));g.setAttribute('normal',new THREE.Float32BufferAttribute(normals,3));return g;
}
export function makeStreamLife(root) {
  const chunks=new Map(),group=new THREE.Group();group.name='Atlas / distant chunk life';root.add(group);
  const specs={walkers:[[0,.95,0,.5,1.2,.35],[0,1.7,0,.35,.35,.35],[-.16,.25,0,.16,.5,.18],[.16,.25,0,.16,.5,.18]],cars:[[0,.6,0,2,1,4.3],[0,1.25,-.2,1.7,.5,2.2],[0,1.6,0,.9,.15,.3]],lamps:[[0,3.95,0,.16,7.5,.16],[.8,7.68,0,1.7,.16,.18],[1.58,7.6,0,.74,.24,.4]]};
  const meshes={};for(const [kind,parts] of Object.entries(specs)){
    const material=new THREE.MeshStandardMaterial({color:kind==='walkers'?0xd3ac83:kind==='cars'?0x355e76:0x657875,roughness:.8});
    const mesh=new THREE.InstancedMesh(shape(parts),material,LIFE_MAX_CHUNKS*2);mesh.name=`life/${kind}`;mesh.count=0;mesh.frustumCulled=false;mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);group.add(mesh);meshes[kind]=mesh;
  }
  const dummy=new THREE.Object3D();let disposed=false,dirty=true,last=-Infinity,updates=0,hiddenNear=0,lastUpdateMs=0;
  function add(plan,detailed=false){if(disposed)return;if(!chunks.has(plan.key)&&chunks.size>=LIFE_MAX_CHUNKS)return;chunks.set(plan.key,{plan,detailed});dirty=true;}
  function remove(key){if(chunks.delete(key))dirty=true;}
  function update(time,focus={x:0,z:0}) {
    if(disposed||!Number.isFinite(time)||!dirty&&time>=last&&time-last<.125)return false;
    const start=globalThis.performance?.now?.()||0;last=time;dirty=false;hiddenNear=0;
    const counts={walkers:0,cars:0,lamps:0};
    for(const {plan,detailed} of chunks.values())for(const kind of Object.keys(meshes))for(const actor of plan[kind]) {
      let x,y,z,yaw=0;
      if(kind==='lamps'){if(detailed)continue;({x,y,z}=actor);}
      else {
        // Smooth turnarounds remain on one verified segment; no seam teleport.
        const phase=time*actor.speed/actor.length+actor.phase,cycle=((phase%2)+2)%2,u=cycle<=1?cycle:2-cycle,index=u*(actor.points.length-1),i=Math.min(actor.points.length-2,Math.floor(index)),f=index-i,a=actor.points[i],b=actor.points[i+1];
        x=a.x+(b.x-a.x)*f;y=a.y+(b.y-a.y)*f;z=a.z+(b.z-a.z)*f;yaw=Math.atan2(b.x-a.x,b.z-a.z)+(cycle>1?Math.PI:0);
      }
      const distance=Math.hypot(x-focus.x,z-focus.z);
      // Lamps stay until atomic detailed publication, so their physical handoff
      // cannot leave a hole while the near-detail generator is still pending.
      if(kind!=='lamps'&&distance<=LIFE_NEAR){hiddenNear++;continue;}
      const fade=kind==='lamps'?1:clamp((distance-LIFE_NEAR)/25,0,1);
      dummy.position.set(x,y,z);dummy.rotation.set(0,yaw,kind==='walkers'?Math.sin(time*7+actor.phase*6)*.025:0);dummy.scale.setScalar(fade);dummy.updateMatrix();meshes[kind].setMatrixAt(counts[kind]++,dummy.matrix);
    }
    for(const [kind,mesh] of Object.entries(meshes)){mesh.count=counts[kind];mesh.instanceMatrix.needsUpdate=true;}
    updates++;lastUpdateMs=(globalThis.performance?.now?.()||start)-start;return true;
  }
  function info(){return {chunks:chunks.size,keys:[...chunks.keys()],instances:Object.values(meshes).reduce((n,m)=>n+m.count,0),walkers:meshes.walkers.count,cars:meshes.cars.count,lamps:meshes.lamps.count,maxInstances:LIFE_MAX_INSTANCES,drawCalls:3,updateHz:8,updates,hiddenNear,lastUpdateMs};}
  function dispose(){if(disposed)return;disposed=true;chunks.clear();for(const mesh of Object.values(meshes)){mesh.count=0;mesh.dispose();mesh.geometry.dispose();mesh.material.dispose();}root.remove(group);}
  return {add,remove,update,info,dispose,meshes};
}

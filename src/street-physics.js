import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/** Breakable street fixture API (metres, seconds, Y-up).
 * createStreetPhysics(root, architecturalSolids, { geometries, materials })
 * register(key, kind, x, y, z, parts): captured LOCAL render matrices; same key = same design.
 * finalize(): build merged material designs, then instance every fixture (including moving debris).
 * contact(vehicle, previousPosition, dt, game): swept car compound vs tight fixture compounds.
 * step(dt, camera, playerPosition): fixed substeps, gravity, contact torque, friction and reset.
 * blast(position, radius, power, game): radial impulse; callbacks are optional for Node stubs.
 * blocksPoint(x,y,z,radius=.35,height=1.8): optional on-foot collision query.
 * diagnostics(): independent JSON-safe snapshots, counts, simulation clock and event history.
 * Never adds fixture rectangles to architecturalSolids. No DOM/canvas/WebGL needed in Node.
 */

/** @typedef {'streetlight'|'trafficSignal'|'streetSign'|'hydrant'|'runwayLamp'} FixtureKind */
/** @typedef {{kind:string, material:string, matrix:THREE.Matrix4, shadow:boolean}} FixturePart */
/** @typedef {{center:THREE.Vector3, half:THREE.Vector3, quaternion:THREE.Quaternion}} CompoundBox */
const UP = new THREE.Vector3(0, 1, 0);
const AXES = [new THREE.Vector3(1,0,0), UP, new THREE.Vector3(0,0,1)];
export const STREET_TYPES = Object.freeze({
  streetlight: { mass: 38, breakSpeed: 5.5, restitution: .2, friction: .68 },
  trafficSignal: { mass: 65, breakSpeed: 7, restitution: .17, friction: .72 },
  streetSign: { mass: 23, breakSpeed: 4.8, restitution: .21, friction: .65 },
  hydrant: { mass: 52, breakSpeed: 7.5, restitution: .25, friction: .73 },
  runwayLamp: { mass: 5, breakSpeed: 3.5, restitution: .26, friction: .62 }
});
const pointJSON = p => ({ x:p.x, y:p.y, z:p.z });
const clamp = (x,a,b) => Math.max(a, Math.min(b,x));

function obb(center, half, quaternion) {
  return { center, half, axes: AXES.map(a=>a.clone().applyQuaternion(quaternion)) };
}
function radiusOn(box, a) {
  return Math.abs(a.dot(box.axes[0]))*box.half.x + Math.abs(a.dot(box.axes[1]))*box.half.y + Math.abs(a.dot(box.axes[2]))*box.half.z;
}
/** Exact translating OBB sweep, including all 15 separating axes and vertical separation.
 * Returns a time of impact in [0,1], plus outward normal and penetration at time zero.
 * Cross-axis normalization is required: otherwise skinny pole grazing contacts become unreliable.
 */
function sweepOBB(a,b,delta) {
  const axes=[...a.axes,...b.axes];
  for(const aa of a.axes) for(const bb of b.axes) {
    const c=new THREE.Vector3().crossVectors(aa,bb); if(c.lengthSq()>1e-10) axes.push(c.normalize());
  }
  const difference=a.center.clone().sub(b.center);
  let entry=0,exit=1,normal=null,depth=Infinity,overlap=true;
  for(const axis of axes) {
    const r=radiusOn(a,axis)+radiusOn(b,axis), d=difference.dot(axis), speed=delta.dot(axis);
    const penetration=r-Math.abs(d);
    if(penetration<0) overlap=false;
    if(penetration<depth) { depth=penetration; if(entry===0) normal=axis.clone().multiplyScalar(d<0?-1:1); }
    if(Math.abs(speed)<1e-10) { if(Math.abs(d)>r) return null; continue; }
    let lo=(-r-d)/speed,hi=(r-d)/speed;
    if(lo>hi) [lo,hi]=[hi,lo];
    if(lo>entry) { entry=lo; normal=axis.clone().multiplyScalar(speed>0?-1:1); }
    exit=Math.min(exit,hi); if(entry>exit) return null;
  }
  if(exit<0||entry>1) return null;
  return {time:Math.max(0,entry), normal:normal||new THREE.Vector3(1,0,0), depth:overlap?Math.max(0,depth):0};
}
function corners(box) {
  const result=[];
  for(const x of [-1,1]) for(const y of [-1,1]) for(const z of [-1,1])
    result.push(new THREE.Vector3(x*box.half.x,y*box.half.y,z*box.half.z).applyQuaternion(box.quaternion).add(box.center));
  return result;
}

export function createStreetPhysics(root, solids, resources) {
  const definitions=new Map(),fixtures=[],active=new Set(),grid=new Map(),renderBatches=[];
  const stats={breaks:0,resets:0,contacts:0,solidContacts:0,blasts:0,buildingContacts:0};
  const history=[];
  let clock=0,player=null,finished=false;
  const identity=new THREE.Quaternion(),matrix=new THREE.Matrix4(),scale=new THREE.Vector3(1,1,1);
  const cellSize=16;
  const ground=(x,z,y)=>resources.groundFn ? resources.groundFn(x,z,y) : x< -184?-.28:.19;
  function worldBoxes(f,position=f.position,quaternion=f.quaternion) {
    if(!f.detached&&position===f.position&&quaternion===f.quaternion&&f.attachedBoxes) return f.attachedBoxes;
    return f.def.boxes.map(b=>obb(b.center.clone().applyQuaternion(quaternion).add(position),b.half,b.quaternion.clone().premultiply(quaternion)));
  }
  function addToGrid(f) {
    const r=f.def.radius;
    for(let x=Math.floor((f.origin.x-r)/cellSize);x<=Math.floor((f.origin.x+r)/cellSize);x++)
      for(let z=Math.floor((f.origin.z-r)/cellSize);z<=Math.floor((f.origin.z+r)/cellSize);z++) {
        const key=`${x},${z}`; if(!grid.has(key)) grid.set(key,[]); grid.get(key).push(f);
      }
  }
  function candidates(a,b,r) {
    const result=new Set(active);
    for(let x=Math.floor((Math.min(a.x,b.x)-r)/cellSize);x<=Math.floor((Math.max(a.x,b.x)+r)/cellSize);x++)
      for(let z=Math.floor((Math.min(a.z,b.z)-r)/cellSize);z<=Math.floor((Math.max(a.z,b.z)+r)/cellSize);z++)
        for(const f of grid.get(`${x},${z}`)||[]) if(!f.detached) result.add(f);
    return result;
  }
  function register(key,kind,x,y,z,parts) {
    if(finished) throw new Error('Street fixtures must be registered before finalize().');
    if(!STREET_TYPES[kind]) throw new Error(`Unknown street fixture type: ${kind}`);
    let def=definitions.get(key);
    if(!def) {
      const boxes=[],visualBounds=new THREE.Box3();
      for(const p of parts) {
        const geometry=resources.geometries[p.kind];
        if(!geometry.boundingBox) geometry.computeBoundingBox();
        visualBounds.union(geometry.boundingBox.clone().applyMatrix4(p.matrix));
        // Letters and light lenses are visual details. Their carrier panel/housing is solid.
        if(!p.shadow) continue;
        const center=new THREE.Vector3(),q=new THREE.Quaternion(),s=new THREE.Vector3();
        p.matrix.decompose(center,q,s);
        const extent=geometry.boundingBox.getSize(new THREE.Vector3()).multiply(s).multiplyScalar(.5);
        const offset=geometry.boundingBox.getCenter(new THREE.Vector3()).multiply(s).applyQuaternion(q);
        boxes.push({center:center.add(offset),half:extent,quaternion:q});
      }
      if(!boxes.length) throw new Error(`Fixture ${key} has no collision parts.`);
      let volume=0; const com=new THREE.Vector3();
      for(const b of boxes) { const v=8*b.half.x*b.half.y*b.half.z; volume+=v; com.addScaledVector(b.center,v); }
      com.divideScalar(volume);
      for(const b of boxes) b.center.sub(com);
      const supports=boxes.flatMap(corners),inertia=new THREE.Vector3();
      const mass=STREET_TYPES[kind].mass;
      // Compound box inertia with parallel-axis theorem, in the rigid body's local COM frame.
      for(const b of boxes) {
        const m=mass*8*b.half.x*b.half.y*b.half.z/volume;
        const principal=[m*(b.half.y**2+b.half.z**2)/3,m*(b.half.x**2+b.half.z**2)/3,m*(b.half.x**2+b.half.y**2)/3];
        const axes=AXES.map(a=>a.clone().applyQuaternion(b.quaternion));
        for(let j=0;j<3;j++) { const axis=axes[j]; inertia.x+=principal[j]*axis.x**2; inertia.y+=principal[j]*axis.y**2; inertia.z+=principal[j]*axis.z**2; }
        inertia.x+=m*(b.center.y**2+b.center.z**2); inertia.y+=m*(b.center.x**2+b.center.z**2); inertia.z+=m*(b.center.x**2+b.center.y**2);
      }
      const radius=Math.max(...supports.map(p=>p.length()));
      def={key,kind,...STREET_TYPES[kind],com,boxes,supports,radius,height:visualBounds.max.y-visualBounds.min.y,
        visualBounds,parts,instances:[],invInertia:new THREE.Vector3(1/Math.max(.05,inertia.x),1/Math.max(.05,inertia.y),1/Math.max(.05,inertia.z)),batches:[]};
      definitions.set(key,def);
    }
    const origin=new THREE.Vector3(x,y,z);
    const f={id:resources.idPrefix?`${resources.idPrefix}/${fixtures.length}`:`street-${fixtures.length}`,kind,def,origin,position:origin.clone().add(def.com),quaternion:new THREE.Quaternion(),
      velocity:new THREE.Vector3(),angularVelocity:new THREE.Vector3(),detached:false,sleeping:false,age:0,sleepTime:0,breakCount:0,resetCount:0,index:def.instances.length};
    f.attachedBoxes=worldBoxes(f);
    def.instances.push(f); fixtures.push(f); addToGrid(f); return f.id;
  }
  function sync(f) {
    matrix.compose(f.position,f.quaternion,scale);
    for(const batch of f.def.batches) { batch.setMatrixAt(f.index,matrix); batch.instanceMatrix.needsUpdate=true; }
  }
  function finalize() {
    if(finished) return;
    finished=true;
    for(const def of definitions.values()) {
      const groups=new Map(),shift=new THREE.Matrix4().makeTranslation(-def.com.x,-def.com.y,-def.com.z);
      for(const p of def.parts) {
        const key=`${p.material}/${p.shadow?1:0}`;
        if(!groups.has(key)) groups.set(key,{geometries:[],material:p.material,shadow:p.shadow});
        const geometry=resources.geometries[p.kind].clone().toNonIndexed();
        geometry.applyMatrix4(new THREE.Matrix4().multiplyMatrices(shift,p.matrix));
        // Box/cylinder/sphere layouts all supply position, normals and UVs.
        groups.get(key).geometries.push(geometry);
      }
      for(const group of groups.values()) {
        const cacheKey=`${def.key}/${group.material}/${group.shadow?1:0}`;
        let geometry=resources.batchCache?.get(cacheKey);
        if(!geometry) {
          geometry=mergeGeometries(group.geometries,false);
          resources.batchCache?.set(cacheKey,geometry);
        }
        group.geometries.forEach(g=>g.dispose());
        const mesh=new THREE.InstancedMesh(geometry,resources.materials[group.material],def.instances.length);
        mesh.name=`breakable/${def.key}/${group.material}`;mesh.castShadow=group.shadow;mesh.receiveShadow=true;
        // Moving debris can leave its original instance bounds. No stale culling ghosts.
        mesh.frustumCulled=!!resources.frustumCulled;mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);root.add(mesh);
        def.batches.push(mesh);renderBatches.push(mesh);
      }
      for(const f of def.instances) sync(f);
      if(resources.frustumCulled)for(const mesh of def.batches)mesh.computeBoundingSphere();
    }
  }
  function applyImpulse(f,impulse,point,wake=true) {
    f.velocity.addScaledVector(impulse,1/f.def.mass);
    const torque=new THREE.Vector3().crossVectors(point.clone().sub(f.position),impulse);
    torque.applyQuaternion(f.quaternion.clone().invert()).multiply(f.def.invInertia).applyQuaternion(f.quaternion);
    f.angularVelocity.add(torque);
    if(wake) { f.sleeping=false;f.sleepTime=0; }
  }
  function detach(f,velocity,point,speed,g) {
    if(f.detached) return false;
    f.detached=true;f.age=0;f.breakCount++;active.add(f);stats.breaks++;
    applyImpulse(f,velocity.clone().multiplyScalar(f.def.mass),point);
    // A bent base releases stored torque; no scripted pitch or floating animation.
    const direction=velocity.clone(); direction.y=0;
    if(direction.lengthSq()>1e-8) {
      direction.normalize();f.angularVelocity.add(new THREE.Vector3(direction.z,0,-direction.x).multiplyScalar(.6));
    }
    f.angularVelocity.clampLength(0,8);
    const data={id:f.id,kind:f.kind,speed,origin:pointJSON(f.origin),velocity:pointJSON(f.velocity)};
    history.push({type:'fixtureBreak',time:clock,...data});if(history.length>128) history.shift();
    g?.event?.('fixtureBreak',data);
    g?.impactFX?.('sparks',point.clone(),clamp(speed/18,.25,2),velocity.clone().normalize());
    const listener=g?.pos||player;
    if(listener&&Math.hypot(listener.x-point.x,listener.y-point.y,listener.z-point.z)<45) g?.sfx?.('metal');
    sync(f);return true;
  }
  function carBoxes(v,position) {
    const data=v.mesh?.userData||{},width=data.width||2.2,length=data.length||4.8;
    const q=new THREE.Quaternion().setFromAxisAngle(UP,v.yaw||0);
    let specs;
    if(v.type==='heli'||v.type==='jet') {
      specs=[{center:[0,1,0],half:[Math.min(width*.23,1),.75,length*.5]},
        {center:[0,1.05,0],half:[width*.5,.15,length*.15]}];
    } else {
      const height=data.height||(v.type==='sport'?1.35:1.65);
      // Includes low bumpers and fenders, but not the air beneath a ground vehicle.
      specs=[{center:[0,(height+.24)*.5,0],half:[width*.5,(height-.24)*.5,length*.5]}];
    }
    return specs.map(s=>obb(new THREE.Vector3(...s.center).applyQuaternion(q).add(position),new THREE.Vector3(...s.half),q));
  }
  function contact(v,prevPos,dt,g) {
    if(!v?.pos||!prevPos||!Number.isFinite(dt)||dt<=0) return false;
    const from=new THREE.Vector3(prevPos.x,prevPos.y,prevPos.z),to=new THREE.Vector3(v.pos.x,v.pos.y,v.pos.z);
    const delta=to.clone().sub(from),startBoxes=carBoxes(v,from),bound=Math.hypot(v.mesh?.userData?.width||2.2,v.mesh?.userData?.length||4.8)*.5;
    const velocity=new THREE.Vector3(v.vel?.x||0,v.vel?.y||0,v.vel?.z||0);
    const speed=Math.max(Math.abs(v.speed||0),velocity.length(),delta.length()/dt);
    let collided=false;
    const hits=[];
    for(const f of candidates(from,to,bound)) {
      let best=null;
      for(const b of worldBoxes(f)) for(const car of startBoxes) {
        const hit=sweepOBB(car,b,delta);
        if(hit&&(!best||hit.time<best.time||(hit.time===best.time&&hit.depth<best.depth))) {
          // Contact point on the fixture, at the vehicle's vertical impact band.
          const c=car.center.clone().addScaledVector(delta,hit.time),offset=c.clone().sub(b.center),p=b.center.clone();
          for(let i=0;i<3;i++) p.addScaledVector(b.axes[i],clamp(offset.dot(b.axes[i]),-b.half.getComponent(i),b.half.getComponent(i)));
          best={...hit,point:p};
        }
      }
      if(best) hits.push({f,hit:best});
    }
    hits.sort((a,b)=>a.hit.time-b.hit.time);
    for(const {f,hit} of hits) {
      stats.contacts++;collided=true;
      if(!f.detached && v===g?.vehicle)g?.crimeImpact?.(speed,speed);
      if(!f.detached&&speed>=f.def.breakSpeed) {
        const launch=velocity.lengthSq()>.1?velocity.clone():delta.clone().divideScalar(dt);
        launch.multiplyScalar(.37).clampLength(0,30);launch.y=Math.max(1.1,launch.y+.9);
        detach(f,launch,hit.point,speed,g);
        // Heavy objects cost momentum; never stop an otherwise clear high-speed impact.
        if(v.vel?.multiplyScalar) v.vel.multiplyScalar(f.kind==='hydrant'?.86:.94);
        if(Number.isFinite(v.speed)) v.speed*=f.kind==='hydrant'?.86:.94;
        continue;
      }
      if(f.detached&&speed>=3) {
        const launch=(velocity.lengthSq()>.1?velocity:delta.clone().divideScalar(dt)).clone().multiplyScalar(f.def.mass*.18);
        applyImpulse(f,launch,hit.point);
      }
      stats.solidContacts++;
      const resolved=from.clone().addScaledVector(delta,Math.max(0,hit.time-.0005)).addScaledVector(hit.normal,hit.depth+.025);
      v.pos.x=resolved.x;v.pos.y=resolved.y;v.pos.z=resolved.z;
      if(v.vel) {
        const inward=(v.vel.x||0)*hit.normal.x+(v.vel.y||0)*hit.normal.y+(v.vel.z||0)*hit.normal.z;
        if(inward<0) { v.vel.x-=hit.normal.x*inward;v.vel.y-=hit.normal.y*inward;v.vel.z-=hit.normal.z*inward; }
        v.vel.x*=.45;v.vel.y*=.45;v.vel.z*=.45;
      }
      if(Number.isFinite(v.speed)) v.speed*=.22;
      break; // Farther sweep contacts no longer lie on the resolved vehicle path.
    }
    return collided;
  }
  function inverseInertia(f,v) {
    return v.clone().applyQuaternion(f.quaternion.clone().invert()).multiply(f.def.invInertia).applyQuaternion(f.quaternion);
  }
  function pointImpulse(f,p,n,restitution,friction) {
    const r=p.clone().sub(f.position),pv=new THREE.Vector3().crossVectors(f.angularVelocity,r).add(f.velocity),vn=pv.dot(n);
    if(vn>=0) return;
    const rxn=new THREE.Vector3().crossVectors(r,n);
    const denom=1/f.def.mass+new THREE.Vector3().crossVectors(inverseInertia(f,rxn),r).dot(n);
    const j=-(1+restitution)*vn/Math.max(1e-8,denom),impulse=n.clone().multiplyScalar(j);
    applyImpulse(f,impulse,p,false);
    const tangent=pv.clone().addScaledVector(n,-vn),length=tangent.length();
    if(length>.00001) {
      tangent.divideScalar(length);
      const rxt=new THREE.Vector3().crossVectors(r,tangent);
      const d=1/f.def.mass+new THREE.Vector3().crossVectors(inverseInertia(f,rxt),r).dot(tangent);
      applyImpulse(f,tangent.multiplyScalar(-Math.min(length/Math.max(1e-8,d),friction*j)),p,false);
    }
  }
  function integrate(f,h) {
    if(f.sleeping) return;
    const previous=f.position.clone(),oldQ=f.quaternion.clone();
    f.velocity.y-=9.81*h;
    f.velocity.multiplyScalar(Math.exp(-.08*h));f.angularVelocity.multiplyScalar(Math.exp(-.12*h));
    f.position.addScaledVector(f.velocity,h);
    const omega=f.angularVelocity.length();
    if(omega>1e-8) f.quaternion.premultiply(new THREE.Quaternion().setFromAxisAngle(f.angularVelocity.clone().divideScalar(omega),omega*h)).normalize();
    // Swept compound boxes against architecture. Fixed substeps also constrain rotational motion.
    const before=worldBoxes(f,previous,oldQ),after=worldBoxes(f),translation=f.position.clone().sub(previous);
    let earliest=null;
    for(const s of resources.querySolids?.(f.position.x,f.position.z,f.def.radius+translation.length()) || solids) {
      const minY=s.minY??s.y??0,maxY=s.maxY??(minY+(s.h??20));
      if(Math.abs(s.x-f.position.x)>s.w*.5+f.def.radius+translation.length()||Math.abs(s.z-f.position.z)>s.d*.5+f.def.radius+translation.length()) continue;
      const building=obb(new THREE.Vector3(s.x,(minY+maxY)*.5,s.z),new THREE.Vector3(s.w*.5,(maxY-minY)*.5,s.d*.5),identity);
      for(let i=0;i<before.length;i++) {
        const swept=sweepOBB(before[i],building,translation),overlap=sweepOBB(after[i],building,new THREE.Vector3());
        // A touching face moving out is not a new collision.
        const hit=(swept&&(swept.time>0||translation.dot(swept.normal)<0||swept.depth>.002))?swept:overlap&&overlap.depth>.002?overlap:null;
        if(hit&&(!earliest||hit.time<earliest.time)) earliest={...hit,box:after[i]};
      }
    }
    if(earliest) {
      stats.buildingContacts++;
      f.position.copy(previous).addScaledVector(translation,Math.max(0,earliest.time-.002));
      f.quaternion.copy(oldQ);f.position.addScaledVector(earliest.normal,Math.min(earliest.depth,.3)+.005);
      const r=earliest.box.center.clone().sub(f.position);
      const p=f.position.clone().add(r).addScaledVector(earliest.normal,-radiusOn(earliest.box,earliest.normal));
      pointImpulse(f,p,earliest.normal,.12,.6);
      // Stop normal COM tunnelling even when an off-centre torque impulse dominates.
      const inward=f.velocity.dot(earliest.normal); if(inward<0) f.velocity.addScaledVector(earliest.normal,-inward*1.15);
      f.angularVelocity.multiplyScalar(.8);
    }
    const support=f.def.supports.map(p=>p.clone().applyQuaternion(f.quaternion).add(f.position));
    let penetration=0;
    for(const p of support) penetration=Math.max(penetration,ground(p.x,p.z,p.y)-p.y);
    let supported=!!earliest&&earliest.normal.y>.65;
    if(penetration>-.018) {
      supported=true;
      if(penetration>0) { f.position.y+=penetration;for(const p of support) p.y+=penetration; }
      const points=support.filter(p=>p.y-ground(p.x,p.z,p.y)<.024).sort((a,b)=>a.y-b.y);
      // Multiple support contacts transfer impact into rotation, then dry friction dissipates it.
      for(let iteration=0;iteration<3;iteration++) for(const p of points)
        pointImpulse(f,p,UP,iteration===0&&f.velocity.y< -1?f.def.restitution:0,f.def.friction);
      f.velocity.x*=Math.exp(-1.1*h);f.velocity.z*=Math.exp(-1.1*h);f.angularVelocity.multiplyScalar(Math.exp(-1.3*h));
    }
    if(supported&&f.velocity.lengthSq()<.018&&f.angularVelocity.lengthSq()<.025) f.sleepTime+=h;
    else f.sleepTime=0;
    if(f.sleepTime>.85) { f.sleeping=true;f.velocity.set(0,0,0);f.angularVelocity.set(0,0,0); }
  }
  function reset(f) {
    f.position.copy(f.origin).add(f.def.com);f.quaternion.identity();f.velocity.set(0,0,0);f.angularVelocity.set(0,0,0);
    f.detached=false;f.sleeping=false;f.age=0;f.sleepTime=0;f.resetCount++;stats.resets++;active.delete(f);
    history.push({type:'fixtureReset',time:clock,id:f.id});if(history.length>128) history.shift();sync(f);
  }
  function step(dt,camera,playerPos) {
    if(!Number.isFinite(dt)||dt<=0) return;
    if(playerPos) player=new THREE.Vector3(playerPos.x,playerPos.y,playerPos.z);
    // dt is simulation time, not wall time. Preserve it for timers, even in fast-forward tests.
    // The solver's bounded adaptive substep count below prevents unbounded loops after a pause.
    const elapsed=dt;clock+=elapsed;
    let frustum=null;
    if(camera?.projectionMatrix&&camera?.matrixWorldInverse) {
      camera.updateMatrixWorld?.();
      frustum=new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
    } else if(camera?.intersectsSphere) frustum=camera; // deterministic Node test frustum stub
    for(const f of active) {
      f.age+=elapsed;
      if(!f.sleeping) {
        const motion=f.velocity.length()+f.angularVelocity.length()*f.def.radius;
        const steps=Math.min(720,Math.max(1,Math.ceil(elapsed*120),Math.ceil(motion*elapsed/.12))),h=elapsed/steps;
        for(let i=0;i<steps;i++) integrate(f,h);
      }
      sync(f);
      const originalCenter=f.origin.clone().add(f.def.com),radius=f.def.radius+.6;
      // BOTH full bounds must be hidden. No camera = never reset. A nearby player also vetoes reset.
      const unseen=frustum&&!frustum.intersectsSphere(new THREE.Sphere(f.position,radius))&&!frustum.intersectsSphere(new THREE.Sphere(originalCenter,radius))&&
        (!player||(player.distanceTo(f.position)>radius+25&&player.distanceTo(originalCenter)>radius+25));
      f.unseenTime=unseen?(f.unseenTime||0)+elapsed:0;
      if(unseen&&(resources.unseenReset?f.unseenTime>=30:f.age>=30)) reset(f);
    }
    if(resources.frustumCulled) for(const mesh of renderBatches) { mesh.computeBoundingSphere();mesh.frustumCulled=true; }
  }
  function blast(pos,radius,power,g) {
    if(!pos||radius<=0||power<=0) return 0;
    stats.blasts++;let count=0;
    const p=new THREE.Vector3(pos.x,pos.y,pos.z);
    for(const f of candidates(p,p,radius)) {
      // Distance to the compound, not to the top-heavy fixture's centre of mass.
      let closest=null,distance=Infinity;
      for(const box of worldBoxes(f)) {
        const offset=p.clone().sub(box.center),q=box.center.clone();
        for(let i=0;i<3;i++) q.addScaledVector(box.axes[i],clamp(offset.dot(box.axes[i]),-box.half.getComponent(i),box.half.getComponent(i)));
        const d=q.distanceTo(p);if(d<distance) { distance=d;closest=q; }
      }
      if(distance>radius) continue;
      const strength=power*(1-distance/radius),direction=closest.clone().sub(p);
      if(direction.lengthSq()<.0001) direction.set(.5,1,.25);direction.normalize();direction.y=Math.max(.3,direction.y);
      const velocity=direction.multiplyScalar(Math.min(28,strength));
      if(!f.detached&&strength>=f.def.breakSpeed*.65) { if(detach(f,velocity,closest,strength,g)) count++; }
      else if(f.detached) { applyImpulse(f,velocity.multiplyScalar(f.def.mass),closest);count++; }
    }
    return count;
  }
  function blocksPoint(x,y,z,radius=.35,height=1.8) {
    const p=new THREE.Vector3(x,y+height*.5,z),query=obb(p,new THREE.Vector3(radius,height*.5,radius),identity);
    for(const f of candidates(p,p,radius)) for(const b of worldBoxes(f)) if(sweepOBB(query,b,new THREE.Vector3())) return true;
    return false;
  }
  function diagnostics() {
    const kinds={};for(const f of fixtures) kinds[f.kind]=(kinds[f.kind]||0)+1;
      return {time:clock,counts:{total:fixtures.length,attached:fixtures.length-active.size,detached:active.size,
      moving:[...active].filter(f=>!f.sleeping).length,resting:[...active].filter(f=>f.sleeping).length,drawCalls:renderBatches.length,kinds,...stats},
      fixtures:fixtures.map(f=>({id:f.id,kind:f.kind,x:f.origin.x,z:f.origin.z,height:f.def.height,detached:f.detached,
        position:pointJSON(f.position.clone().add(f.def.com.clone().negate().applyQuaternion(f.quaternion))),centerOfMass:pointJSON(f.position),
        localCenterOfMass:pointJSON(f.def.com),velocity:pointJSON(f.velocity),angularVelocity:pointJSON(f.angularVelocity),
        quaternion:{x:f.quaternion.x,y:f.quaternion.y,z:f.quaternion.z,w:f.quaternion.w},age:f.age,sleeping:f.sleeping,
        radius:f.def.radius,compoundBoxes:f.def.boxes.length,mass:f.def.mass,breakSpeed:f.def.breakSpeed,breakCount:f.breakCount,resetCount:f.resetCount})),events:history.map(e=>({...e}))};
  }
  // Only changed fixtures cross an unload boundary; no render resources are retained.
  function captureState() {
    return [...active].map(f=>({id:f.id,position:f.position.toArray(),quaternion:f.quaternion.toArray(),
      velocity:f.velocity.toArray(),angularVelocity:f.angularVelocity.toArray(),age:f.age,sleeping:f.sleeping,
      sleepTime:f.sleepTime,unseenTime:f.unseenTime||0,breakCount:f.breakCount,resetCount:f.resetCount}));
  }
  function restoreState(states,elapsed=0) {
    const byId=new Map(states.map(s=>[s.id,s]));
    for(const f of fixtures) {
      const s=byId.get(f.id);if(!s) continue;
      if((s.unseenTime||0)+elapsed>=30) continue;
      f.position.fromArray(s.position);f.quaternion.fromArray(s.quaternion).normalize();
      f.velocity.fromArray(s.velocity);f.angularVelocity.fromArray(s.angularVelocity);
      f.detached=true;f.age=s.age+elapsed;f.sleeping=s.sleeping;f.sleepTime=s.sleepTime;
      f.unseenTime=(s.unseenTime||0)+elapsed;f.breakCount=s.breakCount;f.resetCount=s.resetCount;
      active.add(f);sync(f);
    }
  }
  function dispose() {
    for(const mesh of renderBatches) {root.remove(mesh);mesh.dispose();if(!resources.batchCache) mesh.geometry.dispose();}
    renderBatches.length=0;active.clear();grid.clear();definitions.clear();fixtures.length=0;
  }
  function activeNear(a,b=a,r=1) {
    for(const f of active)if(f.position.x+f.def.radius+r>=Math.min(a.x,b.x)&&f.position.x-f.def.radius-r<=Math.max(a.x,b.x)&&
      f.position.z+f.def.radius+r>=Math.min(a.z,b.z)&&f.position.z-f.def.radius-r<=Math.max(a.z,b.z))return true;
    return false;
  }
  return {register,finalize,contact,step,blast,blocksPoint,diagnostics,captureState,restoreState,dispose,hasActive:()=>active.size>0,activeNear};
}

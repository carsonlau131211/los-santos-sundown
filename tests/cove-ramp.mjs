import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {makeWorld} from '../src/world.js';
import {makeMotion} from '../src/motion.js';
import {makeTrafficPhysics} from '../src/traffic-physics.js';
import {COVE_RAMP,COVE_RAMP_POINTS,COVE_SOLIDS,coveRampHeight} from '../src/cove-ramp.js';
const scene=new T.Scene(),world=makeWorld(scene),core=scene.getObjectByName('PALM COAST / procedural world');
scene.updateMatrixWorld(true);
const near=(a,b,e=.001)=>assert.ok(Math.abs(a-b)<=e,`${a} != ${b}`);
const ray=new T.Raycaster(),down=new T.Vector3(0,-1,0);
const asphalt=core.children.filter(o=>o.material?.name==='asphalt');
function hit(x,z,from=50,meshes=asphalt){ray.set(new T.Vector3(x,from,z),down);return ray.intersectObjects(meshes,false)[0];}
after(()=>world.dispose());

test('One ground-accessible ascent, real broad flat crest, original inventory preserved',()=>{
  assert.equal(world.solids.length,104);assert.equal(world.street.diagnostics().fixtures.length,337);
  assert.equal(COVE_RAMP_POINTS.length,56);near(COVE_RAMP_POINTS[0].y,.18);near(COVE_RAMP_POINTS.at(-1).y,12.775);
  let maxGrade=0,last=0;
  for(let i=1;i<COVE_RAMP_POINTS.length;i++){
    const a=COVE_RAMP_POINTS[i-1],b=COVE_RAMP_POINTS[i],grade=(b.y-a.y)/2;
    assert.ok(grade>=0&&grade<.173);assert.ok(Math.abs(grade-last)<.013);last=grade;maxGrade=Math.max(maxGrade,grade);
  }
  assert.ok(last<.007);assert.ok(maxGrade>.15);
  for(const x of [43,48,54,60,65])for(const z of [178,184,190,194,196,202,208])near(coveRampHeight(x,z),12.775);
  assert.ok(!world.solids.some(b=>Math.abs(b.x-54)<b.w/2+6&&b.z+b.d/2>68&&b.z-b.d/2<178));
  console.log(`Single x54 ramp: 110m climb, ${(maxGrade*100).toFixed(2)}% max grade; flat crest 24m wide`);
});

test('Dense ramp surface, both lanes and edges exactly match visible triangle rays',()=>{
  let hint=.18;
  for(let z=60;z<=208;z+=.25){
    const expected=z<68?.18:coveRampHeight(54,z);hint=world.surfaceAt(54,z,hint);near(hint,expected);
    for(const x of [48.1,51,54,57,59.9]){
      const y=hit(x,z).point.y;near(y,expected,z<68?.06:.001);near(world.surfaceAt(x,z,expected),expected);
    }
  }
  for(const z of [177.999,178,178.001,193.999,194,194.001,194.999,195,195.001,196.5,202])for(const x of [51,54,57])near(hit(x,z).point.y,12.775,.001);
  for(const z of [194,210])for(const x of [10,80,211])assert.ok(world.querySolids(x,z).some(b=>b.type==='cove-rail'));
  for(const x of [48,54,60])assert.ok(!world.querySolids(x,194).some(b=>b.type==='cove-rail'));
  for(const b of COVE_SOLIDS.filter(b=>b.type==='cove-rail'))near(b.y+b.h,14);
  const barriers=core.children.filter(o=>o.material?.name==='cream');
  for(const x of [-115,315]){
    const b=world.querySolids(x,202).find(b=>b.type==='cove-end-barrier');assert.ok(b);near(b.y+b.h,14);
    near(hit(x,202,50,barriers).point.y,13.925);
  }
});

test('Cross streets and COVE lower road retain their own floor and visible headroom',()=>{
  for(const z of [108,162,202])for(const x of [51,54,57]){
    near(world.surfaceAt(x,z,.18),.18);near(hit(x,z,1).point.y,.1825,z===202?.06:.001);
    const obstacles=world.querySolids(x,z).filter(b=>Math.abs(x-b.x)<=b.w/2&&Math.abs(z-b.z)<=b.d/2&&b.y>.18);
    const underside=Math.min(...obstacles.map(b=>b.y));assert.ok(underside-.18>3,`low street headroom ${z}: ${underside-.18}`);
  }
  for(const x of [-108,-54,0,54,108,162,216])near(world.surfaceAt(x,202,.18),.18);
  assert.ok(world.querySolids(54,96).some(b=>b.type==='cove-toe-fill'),'shallow underside is grounded, not an inaccessible pocket');
  const soffit=world.querySolids(54,202).find(b=>b.type==='cove-soffit');near(soffit.y,11.35);
  const cap=world.querySolids(54,202).find(b=>b.type==='cove-asphalt-cap');near(cap.y+cap.h,12.775);
});

function harness(){
  const camera=new T.PerspectiveCamera(64,1,.12,5000),g={pos:new T.Vector3(),hero:0,hp:100,notify(){},sfx(){},damage(){}};
  const motion=makeMotion(scene,camera,world,g);
  const physics=makeTrafficPhysics(scene,world,g,{collisionCars:()=>g.vehicle?[g.vehicle]:[],reconcile:()=>motion.reconcile()},{collisionCars:()=>[]});
  function board(x,z,y,yaw){const state=motion.state(),saved=state.vehicles.find(v=>v.type==='sport'),pos=[x,y,z];
    Object.assign(saved,{pos,yaw,vel:[0,0,0],speed:0,ai:false,protected:true});
    Object.assign(state.heroes[0],{pos:pos.slice(),vehicle:saved.id,vel:[0,0,0],falling:0,parachute:false});motion.restore(state,'1.3.2');return g.vehicle;
  }
  function tick(input,time){physics.before();motion.update(.025,.025,time,input);physics.step(.025,.025);}
  return {g,motion,physics,board,tick};
}

test('Actual makeMotion + CCD car attaches from either ground lane and crosses rail gap without height jumps',()=>{
  const h=harness();
  for(const lane of [-3,3]){
    const car=h.board(54+lane,60,.18,Math.PI);let previous=car.pos.clone(),maxJump=0,maxAxle=0,completed=false;
    for(let i=0;i<1500;i++){
      h.tick({z:car.speed>9?0:.18,x:0},i*.025);
      maxJump=Math.max(maxJump,Math.abs(car.pos.y-previous.y));assert.ok(car.pos.distanceTo(previous)<.7,'no teleport');
      near(car.pos.y,world.surfaceAt(car.pos.x,car.pos.z,car.pos.y),.03);
      if(car.pos.z>=68&&car.pos.z<=209)near(car.pos.y,coveRampHeight(car.pos.x,car.pos.z),.03);
      // The actual model's axle locations, not a fabricated center floor, also
      // remain on the same rendered sloped profile (pitch approximates grade).
      if(car.pos.z>72&&car.pos.z<174){
        car.mesh.updateMatrixWorld(true);
        const wheels=car.mesh.children.filter(m=>Math.abs(m.position.y-.35)<1e-6);
        assert.equal(wheels.length,4,'four real separate model tires');
        // Wheel centers are separate model children at Y=.35; contact is radius .35 below.
        const contacts=wheels.map(m=>m.position.clone().add(new T.Vector3(0,-.35,0)));
        for(const contact of contacts){
          const wheel=contact.applyMatrix4(car.mesh.matrixWorld),renderY=hit(wheel.x,wheel.z).point.y;
          maxAxle=Math.max(maxAxle,Math.abs(wheel.y-renderY));
        }
      }
      previous.copy(car.pos);if(car.pos.z>=202){completed=true;break;}
    }
    console.log(`Lane ${lane}: position ${car.pos.toArray()}; max height step ${maxJump.toFixed(4)}m; max actual tire error ${maxAxle.toFixed(4)}m`);
    assert.ok(completed,`ground lane ${lane} reaches deck, ended ${car.pos.toArray()}`);assert.ok(maxJump<.05);near(car.pos.y,12.775);assert.ok(maxAxle<.04,'actual wheels must match the uphill render profile');
  }
});

test('Actual lower-road car crosses beneath entry and COVE in both directions',()=>{
  const h=harness();
  for(const z of [108,162])for(const direction of [-1,1]){
    const car=h.board(54-direction*18,z,.18,direction===1?-Math.PI/2:Math.PI/2);
    for(let i=0;i<350;i++){h.tick({z:car.speed>8?0:.18,x:0},i*.025);near(car.pos.y,.18,.025);if((car.pos.x-54)*direction>15)break;}
    assert.ok((car.pos.x-54)*direction>15,`ground crossing ${z} direction ${direction} ended ${car.pos.toArray()}`);
  }
  for(const direction of [-1,1]){
    const car=h.board(54,202-direction*18,.18,direction===1?Math.PI:0);
    for(let i=0;i<350;i++){h.tick({z:car.speed>8?0:.18,x:0},i*.025);near(car.pos.y,.18,.025);if((car.pos.z-202)*direction>15)break;}
    assert.ok((car.pos.z-202)*direction>15,'real x54 lower avenue stays open beneath the original deck');
  }
});

test('Actual steering makes a broad flat-crest turn onto original deck, not a precision jump',()=>{
  const h=harness(),car=h.board(54,178,12.775,Math.PI);
  const path=[...Array.from({length:13},(_,i)=>({x:54,z:178+i})),...Array.from({length:17},(_,i)=>{const a=Math.PI-i*Math.PI/32;return {x:62+8*Math.cos(a),z:190+8*Math.sin(a)};}),...Array.from({length:34},(_,i)=>({x:62+i,z:198}))];
  let index=0,completed=false,maxLateral=0;
  for(let i=0;i<1800;i++){
    for(let j=index+1;j<path.length;j++)if(Math.hypot(car.pos.x-path[j].x,car.pos.z-path[j].z)<Math.hypot(car.pos.x-path[index].x,car.pos.z-path[index].z))index=j;
    const aim=path[Math.min(path.length-1,index+4)],target=Math.atan2(-(aim.x-car.pos.x),-(aim.z-car.pos.z)),error=Math.atan2(Math.sin(car.yaw-target),Math.cos(car.yaw-target));
    h.tick({z:car.speed>5?0:.14,x:Math.max(-1,Math.min(1,error*2.5))},i*.025);
    near(car.pos.y,12.775,.03);maxLateral=Math.max(maxLateral,Math.hypot(car.pos.x-path[index].x,car.pos.z-path[index].z));
    assert.ok(coveRampHeight(car.pos.x,car.pos.z)!==null||car.pos.z>=195&&car.pos.z<=209,'turn remains over real flat asphalt');
    if(car.pos.x>90){completed=true;break;}
  }
  assert.ok(completed,`flat turn completes, ended ${car.pos.toArray()}`);assert.ok(maxLateral<4);console.log(`Flat crest turn completes; max lateral error ${maxLateral.toFixed(3)}m`);
});

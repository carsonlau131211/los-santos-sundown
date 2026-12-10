import * as THREE from 'three';
import * as atlas from './atlas.js';

/** Additional expedition architecture. Does not modify core streets or spawn vehicles.
 * Floors are opt-in via surfaceAt: world should combine this with atlas surfaces,
 * taking the highest reachable result (a result is a numeric Y, null means no floor).
 * Static boxes use y = bottom, h = height; elevated floors are marked walkway.
 */
export function makeLandmarks(scene, world = {}) {
  const root = new THREE.Group(); root.name = 'Expedition / iconic architecture'; scene.add(root);
  const solids = [], floors = [], districts = [], batches = new Map(), labels = [], sites = [];
  const dummy = new THREE.Object3D(), up = new THREE.Vector3(0, 1, 0);
  const geometries = {
    box: new THREE.BoxGeometry(1, 1, 1),
    cylinder: new THREE.CylinderGeometry(1, 1, 1, 12),
    cone: new THREE.ConeGeometry(1, 1, 8),
    dome: new THREE.SphereGeometry(1, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2),
    ring: new THREE.TorusGeometry(1, .022, 4, 48)
  };
  const materials = {};
  const material = (name, color, extra = {}) => materials[name] = new THREE.MeshStandardMaterial({color, roughness: .78, flatShading: true, ...extra});
  material('ivory', '#f3ead5'); material('white', '#ffffff', {roughness: .48});
  material('stone', '#c6baa2'); material('concrete', '#8d9d9e'); material('glass', '#214b62', {metalness: .5, roughness: .27});
  material('steel', '#425768', {metalness: .7, roughness: .42}); material('copper', '#b7805c', {metalness: .67, roughness: .4});
  material('roof', '#af6652'); material('wood', '#c99860'); material('darkwood', '#725039');
  material('sand', '#e7c58b'); material('asphalt', '#303b43'); material('yellow', '#ffcc52');
  material('teal', '#379b94'); material('coral', '#db806c'); material('olive', '#879077');
  material('pinkGlow', '#f07bc4', {emissive: '#ff359a', emissiveIntensity: 1.8});
  material('cyanGlow', '#92ffee', {emissive: '#49e3e7', emissiveIntensity: 1.5});
  material('warmGlow', '#ffe5ab', {emissive: '#ffbc59', emissiveIntensity: 1.4});
  let current, tier = 'detail', disposed = false;
  const baseY = (x,z) => {
    const s = (world.surfaceAt || atlas.surfaceAt)?.(x,z,Infinity);
    const n = typeof s === 'number' ? s : s?.y ?? s?.height;
    const g = Number.isFinite(n) ? n : (world.groundAt || atlas.groundAt)?.(x,z);
    return Number.isFinite(g) ? g : 0;
  };
  const district = (id,x,z,radius=2000) => {
    const group = new THREE.Group(), detail = new THREE.Group(), skyline = new THREE.Group();
    group.name = `Landmarks / ${id}`; detail.name = 'near architecture'; skyline.name = 'district silhouette';
    group.add(detail,skyline); root.add(group);
    current = {id,x,z,radius,group,detail,skyline,instances:0}; districts.push(current); tier='detail'; return current;
  };
  const add = (kind, mat, x,y,z,w,h,d,rx=0,ry=0,rz=0) => {
    dummy.position.set(x,y,z); dummy.rotation.set(rx,ry,rz); dummy.scale.set(w,h,d); dummy.updateMatrix();
    const key = `${current.id}/${tier}/${kind}/${mat}`;
    if (!batches.has(key)) batches.set(key,{district:current,tier,kind,mat,matrices:[]});
    batches.get(key).matrices.push(dummy.matrix.clone()); current.instances++;
  };
  const box = (mat,x,y,z,w,h,d) => add('box',mat,x,y,z,w,h,d);
  const beam = (mat,a,b,r=.3) => {
    const start = new THREE.Vector3(...a), end = new THREE.Vector3(...b), delta=end.clone().sub(start);
    dummy.position.copy(start.add(end).multiplyScalar(.5)); dummy.quaternion.setFromUnitVectors(up,delta.clone().normalize());
    dummy.scale.set(r,delta.length(),r); dummy.updateMatrix();
    const key = `${current.id}/${tier}/cylinder/${mat}`;
    if(!batches.has(key)) batches.set(key,{district:current,tier,kind:'cylinder',mat,matrices:[]});
    batches.get(key).matrices.push(dummy.matrix.clone()); current.instances++;
  };
  const physical = (mat,x,y,z,w,h,d,walkway=false) => {
    box(mat,x,y+h/2,z,w,h,d); solids.push({x,z,w,d,y,h,...(walkway?{walkway:true}:{})});
    if(walkway) floors.push({x,z,w,d,y:y+h});
  };
  const floor = (mat,x,y,z,w,d,thickness=.25) => physical(mat,x,y-thickness,z,w,thickness,d,true);
  // Stroke font: every letter consists of true volumetric bars, not texture/billboard text.
  const alphabet = {
    A:[[0,0,.5,1],[.5,1,1,0],[.2,.4,.8,.4]], B:[[0,0,0,1],[0,1,.8,1],[.8,1,1,.75],[1,.75,.8,.5],[.8,.5,0,.5],[.8,.5,1,.25],[1,.25,.8,0],[.8,0,0,0]],
    C:[[1,1,0,1],[0,1,0,0],[0,0,1,0]], D:[[0,0,0,1],[0,1,.75,1],[.75,1,1,.75],[1,.75,1,.25],[1,.25,.75,0],[.75,0,0,0]],
    E:[[0,0,0,1],[0,1,1,1],[0,.5,.8,.5],[0,0,1,0]], F:[[0,0,0,1],[0,1,1,1],[0,.5,.8,.5]],
    G:[[1,1,0,1],[0,1,0,0],[0,0,1,0],[1,0,1,.5],[1,.5,.55,.5]], H:[[0,0,0,1],[1,0,1,1],[0,.5,1,.5]],
    I:[[0,1,1,1],[.5,1,.5,0],[0,0,1,0]], J:[[0,1,1,1],[1,1,1,0],[1,0,0,0],[0,0,0,.25]],
    K:[[0,0,0,1],[0,.5,1,1],[0,.5,1,0]], L:[[0,1,0,0],[0,0,1,0]], M:[[0,0,0,1],[0,1,.5,.5],[.5,.5,1,1],[1,1,1,0]],
    N:[[0,0,0,1],[0,1,1,0],[1,0,1,1]], O:[[0,0,0,1],[0,1,1,1],[1,1,1,0],[1,0,0,0]],
    P:[[0,0,0,1],[0,1,1,1],[1,1,1,.5],[1,.5,0,.5]], R:[[0,0,0,1],[0,1,1,1],[1,1,1,.5],[1,.5,0,.5],[.45,.5,1,0]],
    S:[[1,1,0,1],[0,1,0,.5],[0,.5,1,.5],[1,.5,1,0],[1,0,0,0]], T:[[0,1,1,1],[.5,1,.5,0]],
    U:[[0,1,0,0],[0,0,1,0],[1,0,1,1]], V:[[0,1,.5,0],[.5,0,1,1]], W:[[0,1,.2,0],[.2,0,.5,.55],[.5,.55,.8,0],[.8,0,1,1]],
    X:[[0,1,1,0],[1,1,0,0]], Y:[[0,1,.5,.5],[1,1,.5,.5],[.5,.5,.5,0]], Z:[[0,1,1,1],[1,1,0,0],[0,0,1,0]],
    '0':[[0,0,0,1],[0,1,1,1],[1,1,1,0],[1,0,0,0]], '1':[[.5,0,.5,1],[.2,.7,.5,1]], '2':[[0,1,1,1],[1,1,1,.5],[1,.5,0,.5],[0,.5,0,0],[0,0,1,0]],
    '3':[[0,1,1,1],[1,1,1,0],[0,.5,1,.5],[0,0,1,0]], '6':[[1,1,0,1],[0,1,0,0],[0,0,1,0],[1,0,1,.5],[1,.5,0,.5]], '7':[[0,1,1,1],[1,1,.3,0]],
    '8':[[0,0,0,1],[0,1,1,1],[1,1,1,0],[1,0,0,0],[0,.5,1,.5]], '9':[[0,1,1,1],[1,1,1,0],[0,1,0,.5],[0,.5,1,.5]], '-':[[.1,.5,.9,.5]]
  };
  const text = (str,x,y,z,height=3,mat='white',ground=false,depth=.3) => {
    const cw=height*.62, advance=cw*1.35, left=x-(str.length*advance-advance+cw)/2;
    for(let i=0;i<str.length;i++) for(const [ax,ay,bx,by] of alphabet[str[i]]||[]) {
      const dx=(bx-ax)*cw, dy=(by-ay)*height, len=Math.hypot(dx,dy), mx=left+i*advance+(ax+bx)*cw/2, my=y+(ay+by)*height/2;
      if(ground) {
        const reverse=ground==='reverse',gz=z-(ay+by)*height/2;
        add('box',mat,reverse?2*x-mx:mx,y+.025,reverse?2*z-gz:gz,height*.105,.06,len,0,Math.atan2(dx,dy)+(reverse?Math.PI:0),0);
      }
      else add('box',mat,mx,my,z,height*.105,len,depth,0,0,-Math.atan2(dx,dy));
    }
    labels.push({text:str,x,y,z,height,district:current.id});
  };
  const sign = (str,x,y,z,width,height=4,mat='teal') => {
    box(mat,x,y+height*.5,z,width,height,.6); text(str,x,y+height*.2,z+.34,Math.min(height*.57,width/Math.max(1,str.length)*1.05));
  };
  const lamp = (x,z,y=baseY(x,z),height=9) => {
    beam('steel',[x,y,z],[x,y+height,z],.18); box('warmGlow',x,y+height,z,1.7,.35,1.7);
  };
  const site = (name,x,z,y=baseY(x,z),extra={}) => { const s={name,x,z,y,district:current.id,...extra}; sites.push(s); return s; };
  const poi = (keys,fallback) => {
    const source = world.pois || world.POIS || atlas.POIS || {};
    for(const key of keys) {
      const p=Array.isArray(source)?source.find(p=>p.id===key||p.key===key):source[key];
      if(p&&Number.isFinite(p.x)&&Number.isFinite(p.z)) return p;
    }
    return fallback;
  };
  const reserved = () => {
    const values = value => Array.isArray(value)?value:Object.values(value||{});
    return [...values(world.spawns||world.SPAWNS||atlas.SPAWNS), ...values(world.markers),...values(atlas.POIS)].flatMap(p => Array.isArray(p)?p:[p]).filter(p=>Number.isFinite(p?.x)&&Number.isFinite(p?.z));
  };
  const roadClear = (x,z,w,d) => !(atlas.roadsIn?.(x-w/2-18,z-d/2-18,x+w/2+18,z+d/2+18)||[]).some(r=>{
    const dx=r.bx-r.ax,dz=r.bz-r.az,t=THREE.MathUtils.clamp(((x-r.ax)*dx+(z-r.az)*dz)/(dx*dx+dz*dz),0,1);
    return Math.abs(r.ax+dx*t-x)<w/2+r.width/2+3&&Math.abs(r.az+dz*t-z)<d/2+r.width/2+3;
  });
  const safeLot = (x,z,w,d) => {
    if(roadClear(x,z,w,d))return{x,z};
    for(let ring=1;ring<9;ring++)for(const [dx,dz] of [[1,0],[-1,0],[0,1],[0,-1],[1,1],[-1,-1]]) {
      const nx=x+dx*ring*35,nz=z+dz*ring*35;
      if(roadClear(nx,nz,w,d)&&!atlas.isWater(nx,nz)&&!reserved().some(p=>Math.hypot(nx-p.x,nz-p.z)<w/2+16))return{x:nx,z:nz};
    }
    return{x,z};
  };
  // The legacy playable bank grid occupies roughly [-220,360] square. Leave it untouched.
  district('downtown',0,0,2600); tier='skyline';
  const maze=poi(['maze','mazeTower','mazeBank'],{x:620,z:-590}), my=baseY(maze.x,maze.z);
  site('MAZE CROWN',maze.x,maze.z,my,{height:305});
  physical('stone',maze.x,my,maze.z,66,12,66);
  add('cylinder','glass',maze.x,my+136,maze.z,27,250,27);
  solids.push({x:maze.x,z:maze.z,w:54,d:54,y:my+12,h:250});
  for(let y=22;y<264;y+=9) add('cylinder','steel',maze.x,my+y,maze.z,28,.8,28);
  for(let i=0;i<12;i++){const a=i*Math.PI/6;beam('ivory',[maze.x+Math.sin(a)*26,my+12,maze.z+Math.cos(a)*26],[maze.x+Math.sin(a)*26,my+269,maze.z+Math.cos(a)*26],.75);}
  add('cylinder','ivory',maze.x,my+269,maze.z,32,13,32);
  add('cylinder','glass',maze.x,my+281,maze.z,23,11,23);
  for(let i=0;i<8;i++){const a=i*Math.PI/4;add('cone','ivory',maze.x+Math.cos(a)*24,my+294,maze.z+Math.sin(a)*24,4.2,24,4.2);}
  add('cylinder','steel',maze.x,my+292,maze.z,14,12,14); beam('steel',[maze.x,my+296,maze.z],[maze.x,my+318,maze.z],.4);
  text('MAZE',maze.x,my+269,maze.z+33,6,'white');
  for(const [x,z,w,d,h,mat] of [[480,-470,42,40,176,'concrete'],[760,-465,38,48,148,'ivory'],[620,-695,45,37,208,'steel'],[480,-640,33,40,115,'stone'],[810,-770,34,38,186,'glass']]) {
    const y=baseY(x,z); physical(mat,x,y,z,w,h,d); box('steel',x,y+h+4,z,w*.6,8,d*.6);
    for(let fy=12;fy<h;fy+=12) {box('glass',x,y+fy,z+d/2+.08,w*.86,5,.2);box('glass',x+w/2+.08,y+fy,z,.2,5,d*.86);}
    box('cyanGlow',x,y+h+.5,z+d/2,w,1,.4);
  }
  tier='detail';
  // Neon arcade is outside core on a pedestrian frontage; its central alley stays open.
  for(let i=0;i<7;i++){const x=440+i*27,z=-300,y=baseY(x,z);physical(i%2?'coral':'teal',x,y,z,22,9+(i%3)*3,19);sign(['ARCADE','HOTEL','CLUB','CAFE','VINYL','NIGHT','BAR'][i],x,y+6,z+9.85,19,3,i%2?'steel':'teal');box(i%2?'pinkGlow':'cyanGlow',x,y+9,z+10.25,23,.25,.3);lamp(x+12,z+17,y);}
  site('NEON ROW',521,-277); text('DOWNTOWN',maze.x,my+5,maze.z+40,4,'cyanGlow');

  // Atlas FIB POI is the public southwest approach, not a sealed tower centre.
  // Keep the lobby hollow and every upper volume above pedestrian headroom.
  const fibPoi=poi(['fib','fibHQ','fib-hq'],{id:'fib',x:540,z:162});
  const fib={x:fibPoi.x+25,z:fibPoi.z-32}, fy=baseY(fibPoi.x,fibPoi.z)+.06;
  const fibSolid=(mat,x,y,z,w,h,d,walkway=false)=>{
    physical(mat,x,y,z,w,h,d,walkway);solids[solids.length-1].landmark='fib';
  };
  floor('stone',fib.x,fy,fib.z,40,40,.12);
  // Flush pedestrian apron leads directly to the published atlas access link.
  floor('stone',fib.x-12.5,fy,fibPoi.z,37,12,.12);
  floor('stone',fib.x,fy,fib.z+25,18,14,.12);
  fibSolid('steel',fib.x-19,fy,fib.z,2,12,40);
  fibSolid('steel',fib.x+19,fy,fib.z,2,12,40);
  fibSolid('steel',fib.x,fy,fib.z-19,40,12,2);
  for(const side of [-1,1])fibSolid('glass',fib.x+side*14,fy,fib.z+19,12,12,2);
  fibSolid('steel',fib.x,fy+12,fib.z,40,228,40);
  fibSolid('glass',fib.x,fy+240,fib.z,32,26,32);
  // Interior reception leaves the central walking lane and entrance unobstructed.
  fibSolid('stone',fib.x-11,fy,fib.z-9,8,1.2,5);
  box('warmGlow',fib.x,fy+11.5,fib.z,36,.25,36);
  text('FIB HQ',fib.x,fy+5,fib.z-17.8,4,'cyanGlow',false,.5);
  text('FIB',fib.x,fy+9,fib.z+20.5,3,'warmGlow',false,.5);
  site('FIB HQ LOBBY',fibPoi.x,fibPoi.z,fy,{poiId:fibPoi.id||'fib',accessible:true,headroom:12});
  tier='skyline';
  for(let y=20;y<240;y+=10){
    box('glass',fib.x,fy+y,fib.z+20.15,37,4.8,.3);
    box('glass',fib.x+20.15,fy+y,fib.z,.3,4.8,37);
    box('glass',fib.x-20.15,fy+y,fib.z,.3,4.8,37);
  }
  // Four bright vertical fins and the illuminated diamond crown distinguish FIB
  // from Maze's cylindrical crown; lettering is actual emissive stroke geometry.
  for(const side of [-1,1])for(const dz of [-19.5,19.5])
    box('cyanGlow',fib.x+side*19.5,fy+130,fib.z+dz,1,236,1);
  box('steel',fib.x,fy+248,fib.z+16.6,31,19,1);
  text('FIB',fib.x,fy+241,fib.z+17.3,12,'warmGlow',false,.7);
  text('FIB',fib.x,fy+212,fib.z+20.5,13,'cyanGlow',false,.7);
  for(const dz of [-16,16]){
    beam('cyanGlow',[fib.x-16,fy+266,fib.z+dz],[fib.x,fy+284,fib.z+dz],.75);
    beam('cyanGlow',[fib.x,fy+284,fib.z+dz],[fib.x+16,fy+266,fib.z+dz],.75);
  }
  beam('steel',[fib.x,fy+266,fib.z],[fib.x,fy+305,fib.z],.5);
  box('warmGlow',fib.x,fy+306,fib.z,1.5,1.5,1.5);
  site('FIB HEADQUARTERS',fib.x,fib.z,fy,{height:307,entrance:{x:fibPoi.x,z:fibPoi.z,y:fy},poiId:fibPoi.id||'fib'});
  tier='detail';

  // The mainland apron frames the stream world's 12km sea bridge. Its own
  // district remains visible this far from downtown; no duplicate deck/span.
  const seaBridge=atlas.SEA_BRIDGE||{east:{x:-4800,z:10500},west:{x:-16800,z:10500},height:65,length:12000};
  const viewPoi=poi(['sea-bridge-view','bridge-view','bridgeView'],{x:seaBridge.east.x+80,z:seaBridge.east.z-70});
  const viewLot=safeLot(viewPoi.x,viewPoi.z,36,28), viewY=baseY(viewLot.x,viewLot.z)+.08;
  district('sea-bridge-view',viewLot.x,viewLot.z,2800);
  floor('stone',viewLot.x,viewY,viewLot.z,34,24,.12);
  for(const side of [-1,1]){
    beam('steel',[viewLot.x+side*16,viewY,viewLot.z-11],[viewLot.x+side*16,viewY+1.2,viewLot.z-11],.15);
    beam('steel',[viewLot.x+side*16,viewY+1.2,viewLot.z-11],[viewLot.x+side*16,viewY+1.2,viewLot.z+11],.15);
  }
  sign('SEA BRIDGE VIEW',viewLot.x,viewY+1.4,viewLot.z-10,29,3,'steel');
  site('SEA BRIDGE VIEWPOINT',viewLot.x,viewLot.z,viewY,{accessible:true,bridgeTarget:{x:(seaBridge.west.x+seaBridge.east.x)/2,y:seaBridge.height,z:seaBridge.east.z},bridgeLength:seaBridge.length,duplicateDecks:0});

  district('hills',-1650,-2450,2400); tier='skyline';
  const vine=poi(['vinewood','vinewoodSign','sign'],{x:-1650,z:-2660});
  const vy=baseY(vine.x,vine.z)+3;
  text('VINEWOOD',vine.x,vy,vine.z,42,'white',false,3.4);
  // Sign backs follow terrain, the letters themselves share a clean readable baseline.
  for(let i=0;i<8;i++){const x=vine.x+(i-3.5)*35;beam('steel',[x,baseY(x,vine.z-3),vine.z-3],[x,vy+43,vine.z-3],.65);beam('steel',[x,vy+30,vine.z-3],[x,baseY(x,vine.z-21),vine.z-21],.5);}
  site('VINEWOOD',vine.x,vine.z,vy,{height:42});
  const obsPoi=poi(['observatory','galileo'],{x:-1650,z:-2450});
  const obs={x:obsPoi.x+70,z:obsPoi.z-70}, oy=baseY(obs.x,obs.z);
  floor('stone',obs.x,oy+.35,obs.z+25,150,88,.35);
  physical('ivory',obs.x,oy+.35,obs.z-12,91,14,34);
  physical('ivory',obs.x,oy+.35,obs.z-3,34,22,34);
  for(const [dx,r,h] of [[0,19,23],[-49,13,15],[49,13,15]]) {
    if(dx)physical('ivory',obs.x+dx,oy+.35,obs.z-9,25,14,26);
    add('cylinder','ivory',obs.x+dx,oy+h-4,obs.z-9,r,8,r);
    add('dome','copper',obs.x+dx,oy+h,obs.z-9,r,r*.7,r);
    box('steel',obs.x+dx,oy+h+r*.45,obs.z-9,.8,r*.5,r*1.6);
  }
  text('GALILEO',obs.x,oy+11,obs.z+5.3,4,'steel'); site('GALILEO OBSERVATORY',obs.x,obs.z+30,oy+.35);
  tier='detail';
  for(let i=0;i<7;i++){const y=oy+i*.25;floor('stone',obs.x,y,obs.z+72-i*1.4,24,1.4,.25);}
  for(const side of [-1,1]) {beam('steel',[obs.x+side*70,oy+1.8,obs.z-15],[obs.x+side*70,oy+1.8,obs.z+61],.15);for(let z=obs.z-15;z<=obs.z+61;z+=12)beam('steel',[obs.x+side*70,oy+.35,z],[obs.x+side*70,oy+1.8,z],.13);}
  for(let i=0;i<8;i++) {
    const x=-1990+(i%4)*148,z=-2280+Math.floor(i/4)*155,y=baseY(x,z);
    if(reserved().some(p=>Math.hypot(p.x-x,p.z-z)<55))continue;
    physical(i%2?'ivory':'stone',x,y,z,58,12,34); box('roof',x,y+13,z,64,2,40);
    box('glass',x,y+5,z+17.15,48,7,.25);box('ivory',x,y+11,z+23,62,.8,13);
    for(const dx of [-25,25]) physical('ivory',x+dx,y,z+24,1.1,11,1.1);
    floor('stone',x+38,y+.12,z+15,24,38,.12);box('teal',x+38,y+.2,z+15,17,.08,27);
    for(let k=0;k<5;k++) box('ivory',x-20+k*10,y+2,z+31,.35,4,.35);
  }

  district('beach',-4750,1000,2200);
  const pierPoi=poi(['pier','vespucciPier','delPerroPier'],{x:-5210,z:1200});
  const pier={x:-4900,z:pierPoi.z}, py=4.18;
  // Timber pier points west into the ocean; deck and boarding ramp expose real floors.
  floor('wood',pier.x-90,py,pier.z,320,24,.65);
  floor('wood',pier.x-205,py,pier.z,100,76,.65);
  for(let x=pier.x-248;x<pier.x+70;x+=12) {for(const dz of [-11,11]){beam('darkwood',[x,-6,pier.z+dz],[x,py,pier.z+dz],.55);beam('ivory',[x,py+.1,pier.z+dz],[x,py+1.2,pier.z+dz],.08);}box('darkwood',x,py+.025,pier.z, .16,.03,23);}
  for(const dz of [-11,11]) {beam('ivory',[pier.x-250,py+1.2,pier.z+dz],[pier.x+55,py+1.2,pier.z+dz],.12);}
  for(let x=pier.x-245;x<pier.x+60;x+=35)lamp(x,pier.z+10,py,7);
  for(let i=0;i<16;i++){const x=pier.x+72+i*1.4;floor('wood',x,py*(1-i/16),pier.z,1.5,15,.24);}
  // Long golden promenade sits inland of the waterline, with continuous open center.
  floor('sand',-4990,baseY(-4990,1000)+.1,1000,22,1100,.1);
  for(let z=500;z<=1500;z+=65){lamp(-4979,z,baseY(-4979,z),10);box('wood',-5002,baseY(-5002,z)+.65,z,2,.2,5);}
  tier='skyline';
  const wheelX=pier.x-203,wheelZ=pier.z, wheelY=py+34;
  for(const dz of [-7,7])for(const dx of [-15,15])beam('ivory',[wheelX+dx,py,wheelZ+dz],[wheelX,wheelY,wheelZ+dz],.7);
  const wheel = new THREE.Group(); wheel.name='Vespucci / animated emissive ferris wheel'; wheel.position.set(wheelX,wheelY,wheelZ); current.skyline.add(wheel);
  const rim = new THREE.Mesh(geometries.ring,materials.cyanGlow);rim.scale.setScalar(31);wheel.add(rim);
  const spokeGeometry=new THREE.BoxGeometry(.35,31,.35), spokes=new THREE.InstancedMesh(spokeGeometry,materials.ivory,16);
  const bulbGeometry=new THREE.BoxGeometry(.7,.7,.7), bulbs=new THREE.InstancedMesh(bulbGeometry,materials.pinkGlow,64);
  for(let i=0;i<16;i++){const a=i*Math.PI/8;dummy.position.set(Math.sin(a)*15.5,Math.cos(a)*15.5,0);dummy.rotation.set(0,0,-a);dummy.scale.set(1,1,1);dummy.updateMatrix();spokes.setMatrixAt(i,dummy.matrix);}
  for(let i=0;i<64;i++){const a=i*Math.PI/32;dummy.position.set(Math.sin(a)*31,Math.cos(a)*31,0);dummy.rotation.set(0,0,0);dummy.updateMatrix();bulbs.setMatrixAt(i,dummy.matrix);}wheel.add(spokes,bulbs);
  const gondolas=new THREE.InstancedMesh(geometries.box,materials.coral,16);gondolas.instanceMatrix.setUsage(THREE.DynamicDrawUsage);gondolas.frustumCulled=false;current.skyline.add(gondolas);
  const ferrisDistrict=current; site('VESPUCCI WHEEL',wheelX,wheelZ,py,{height:67});
  tier='detail';
  for(let i=0;i<4;i++){const x=pier.x-230+i*24;physical(i%2?'coral':'teal',x,py,pier.z-25,18,5,12);box('yellow',x,py+5.5,pier.z-25,20,1,14);sign(['SNACKS','TICKETS','ARCADE','SURF'][i],x,py+3,pier.z-18.6,16,1.8);}
  const boatSpawn=(atlas.SPAWNS||[]).find(p=>p.type==='boat')||{x:-5290,z:1250};
  const marina=poi(['marina','boatDock'],{x:boatSpawn.x-12,z:boatSpawn.z+30});
  const dockY=1.1;floor('wood',marina.x,dockY,marina.z,15,130,.45);
  for(const z of [marina.z-50,marina.z,marina.z+50])floor('wood',marina.x-24,dockY,z,60,8,.4);
  for(let z=marina.z-60;z<=marina.z+60;z+=20){beam('darkwood',[marina.x+6,-5,z],[marina.x+6,2.2,z],.45);lamp(marina.x+6,z,dockY,4);}
  // Low dock is connected to the atlas pier tip by 16 shallow treads.
  floor('wood',-5210,py,1200,22,16,.4);
  for(let i=0;i<16;i++)floor('wood',-5210-(i+.5)*.625,py+(dockY-py)*(i+1)/16,1210+(i+.5)*1.5,11,1.7,.25);
  floor('wood',(marina.x-5220)/2,dockY,1234,Math.max(12,Math.abs(marina.x+5220)),8,.3);
  sign('VESPUCCI MARINA',marina.x+9,3,marina.z+59,32,3);site('MARINA BOARDING',boatSpawn.x-5.5,boatSpawn.z,dockY,{boarding:true});

  const runway = (x,z,length,width,heading,reverse,mat='asphalt') => {
    const y=baseY(x,z)+.045; floor(mat,x,y,z,width,length,.06);
    for(let dz=-length/2+80;dz<length/2-60;dz+=70)box('white',x,y+.035,z+dz,1.4,.035,30);
    for(const side of [-1,1]) {
      box('white',x+side*(width/2-2),y+.035,z,.7,.035,length-30);
      for(let dz=-length/2+15;dz<length/2;dz+=60)box('warmGlow',x+side*(width/2+1),y+.1,z+dz,1,.2,1);
      for(let i=0;i<6;i++)box('white',x+side*(4+i*3.2),y+.04,z-length/2+34,1.8,.035,35);
      for(let i=0;i<6;i++)box('white',x+side*(4+i*3.2),y+.04,z+length/2-34,1.8,.035,35);
      box('white',x+side*width*.27,y+.04,z-length/2+220,4,.035,38);
      box('white',x+side*width*.27,y+.04,z+length/2-220,4,.035,38);
    }
    text(heading,x,y+.04,z-length/2+120,18,'white',true);text(reverse,x,y+.04,z+length/2-120,18,'white','reverse');
    sites.push({name:`RUNWAY ${heading} / ${reverse}`,district:current.id,x,z,y,length,width,heading});return y;
  };
  const hangar = (x,z,w=100,d=90,h=30,mat='concrete') => {
    ({x,z}=safeLot(x,z,w+4,d+4));
    const y=baseY(x,z);physical(mat,x-w/2,y,z,2,h,d);physical(mat,x+w/2,y,z,2,h,d);physical(mat,x,y,z-d/2,w,h,2);
    box('steel',x,y+h,z,w+3,2,d+3);box('glass',x,y+h-5,z+d/2,w,5,1);
    floor('concrete',x,y+.06,z,w,d,.1);box('yellow',x,y+.09,z+d/2+15,w*.7,.04,.5);
    for(const dx of [-w/2+4,w/2-4])box('yellow',x+dx,y+4,z+d/2,1,8,1);
    sign('AIR SERVICE',x,y+h-4,z+d/2+1,w*.8,4,'steel');
  };
  const tower = (x,z,h=65) => {
    const y=baseY(x,z);physical('ivory',x,y,z,12,h,12);add('cylinder','steel',x,y+h+3,z,15,6,15);add('cylinder','glass',x,y+h+9,z,17,7,17);add('cylinder','ivory',x,y+h+13,z,19,1.5,19);beam('steel',[x,y+h+14,z],[x,y+h+25,z],.3);box('warmGlow',x,y+h+25,z,1,1,1);
  };
  district('airport',-2800,4300,2800);
  const air={x:-2800,z:4300};
  runway(-2800,4400,2500,80,'18','36');runway(-3150,4350,2200,65,'18','36');
  const ay=baseY(air.x+160,air.z);
  floor('concrete',air.x+400,ay+.03,air.z,320,1160,.06);
  floor('asphalt',air.x+150,ay+.07,air.z,26,2100,.06);box('yellow',air.x+150,ay+.13,air.z,.5,.03,2090);
  for(const dz of [-620,-240,160,550]) {
    floor('asphalt',air.x+90,ay+.1,air.z+dz,880,26,.06);box('yellow',air.x+90,ay+.14,air.z+dz,860,.025,.45);
    text('HOLD',air.x+60,ay+.15,air.z+dz-18,3,'yellow',true);
  }
  for(let i=0;i<4;i++){hangar(air.x+560,air.z-900+i*220,120,130,32);text(`BAY ${i+1}`,air.x+420,ay+.15,air.z-860+i*220,6,'yellow',true);}
  tier='skyline';tower(air.x+520,air.z-1100,74);
  physical('ivory',air.x+760,baseY(air.x+760,3900),3900,120,24,520);box('glass',air.x+698,ay+13,3900,1,14,490);
  for(const dz of [-180,-60,60,180]){box('steel',air.x+645,ay+7,3900+dz,100,8,14);physical('ivory',air.x+604,ay,3900+dz,4,6,4);}
  text('LOS SANTOS INTERNATIONAL',air.x+760,ay+27,4163,7,'white');site('LSIA TERMINAL',-2450,4300,ay);

  district('desert',3650,-1800,2300);
  const desert=poi(['desertAirfield','sandyAirfield','airstrip'],{x:4370,z:-2250});
  runway(desert.x+100,desert.z,1100,42,'18','36');
  floor('sand',desert.x-40,baseY(desert.x-40,desert.z)+.04,desert.z,180,660,.06);
  for(const dz of [-200,150])hangar(desert.x-180,desert.z+dz,80,85,21,'olive');
  tier='skyline';tower(desert.x-260,desert.z-320,34);tier='detail';
  const town=poi(['trailer-town'],{x:3790,z:-1660});
  for(let i=0;i<12;i++) {
    const x=town.x-210+(i%4)*140,z=town.z-70+Math.floor(i/4)*140,y=baseY(x,z);
    if(reserved().some(p=>Math.hypot(p.x-x,p.z-z)<32))continue;
    if(!roadClear(x,z,40,32))continue;
    physical(i%3===0?'teal':i%3===1?'ivory':'coral',x,y+.45,z,32,6.3,13);box('ivory',x,y+7,z,34,.7,15);
    for(const dx of [-10,0,10])box('glass',x+dx,y+4.2,z+6.6,5,2,.2);
    floor('wood',x,y+.9,z+11,19,8,.3);beam('steel',[x-8,y+1,z+14],[x-8,y+5.8,z+14],.12);beam('steel',[x+8,y+1,z+14],[x+8,y+5.8,z+14],.12);box('wood',x,y+5.9,z+11,22,.3,9);
    box('steel',x+14,y+8,z-3,1,3,1);add('cylinder','darkwood',x-22,y+1.3,z+2,1.1,2.6,1.1);
  }
  sign('SANDY SHORES',town.x-35,baseY(town.x-35,town.z+25)+3,town.z+25,50,6,'olive');site('SANDY TRAILER TOWN',town.x,town.z);
  tier='skyline';add('cylinder','steel',desert.x-600,baseY(desert.x-600,desert.z-180)+20,desert.z-180,9,5,9);beam('steel',[desert.x-600,baseY(desert.x-600,desert.z-180),desert.z-180],[desert.x-600,baseY(desert.x-600,desert.z-180)+18,desert.z-180],1.1);

  // An independently culled military annex belongs to the desert region, 5km south.
  district('military',4300,3300,1900);current.region='desert';
  runway(4600,3300,1100,55,'18','36');
  floor('concrete',4450,22.24,3300,180,630,.08);
  for(const z of [2980,3500])hangar(4860,z,120,120,28,'olive');
  floor('asphalt',4520,22.26,3300,24,1050,.06);box('yellow',4520,22.31,3300,.4,.03,1040);
  add('cylinder','steel',4420,22.25,3300,20,.08,20);add('cylinder','white',4420,22.31,3300,17,.03,17);add('cylinder','asphalt',4420,22.34,3300,15.7,.035,15.7);
  text('H',4420,22.38,3310,18,'white',true);
  text('ZANCUDO',4300,22.27,3250,9,'yellow',true);site('ZANCUDO BOARDING APRON',4420,3300,22.18,{boarding:true});
  sign('FORT ZANCUDO',4165,27,3270,56,6,'olive');
  tier='skyline';tower(4050,3050,48);
  const radarY=baseY(4050,3350);beam('steel',[4050,radarY,3350],[4050,radarY+29,3350],1);
  add('dome','steel',4050,radarY+30,3350,10,5,10,-Math.PI/3);beam('steel',[4050,radarY+29,3350],[4050,radarY+40,3343],.3);

  district('chiliad',2400,-4950,2700);
  const summit=poi(['summit','chiliadSummit','jump'],{x:2400,z:-4950});
  // The highest mountain and its real launch deck share the atlas 1200m datum.
  const top=Math.max(1200,baseY(summit.x,summit.z));
  floor('concrete',summit.x,top,summit.z,42,46,1.2);
  floor('steel',summit.x,top,summit.z-55,16,65,.7);
  // No rail across the end: the north edge is the deliberate jump ledge.
  for(const side of [-1,1]) {
    beam('yellow',[summit.x+side*7.7,top+1.2,summit.z-87],[summit.x+side*7.7,top+1.2,summit.z-22],.12);
    for(let dz=-86;dz<=-24;dz+=6)beam('steel',[summit.x+side*7.7,top,summit.z+dz],[summit.x+side*7.7,top+1.2,summit.z+dz],.13);
    beam('steel',[summit.x+side*20,top+1.2,summit.z-21],[summit.x+side*20,top+1.2,summit.z+21],.15);
  }
  text('JUMP',summit.x,top+.05,summit.z-29,5,'yellow',true);sign('CHILIAD 1200 M',summit.x+20,top+3,summit.z+12,34,4,'steel');
  const approachZ=summit.z+100, start=Math.max(top-10,baseY(summit.x,approachZ)), rise=Math.max(0,top-start), steps=Math.min(128,Math.max(1,Math.ceil(rise/.08)));
  // Last 78m is an accessible fine staircase, numeric floor lookup follows each tread.
  // Motion's radius reaches slab sides before the centre reaches a new tread;
  // keep each rise below its .1m reachable-box-top tolerance, including entry.
  for(let i=0;i<steps;i++){const depth=78/steps,y=start+rise*(i+1)/steps,z=approachZ-(i+.5)*depth;floor('stone',summit.x,y,z,12,depth+.04,.25);}
  floor('stone',summit.x,start,approachZ+7,22,14,.3);
  tier='skyline';
  for(const dx of [-17,17])for(const dz of [-17,17])beam('steel',[summit.x+dx,baseY(summit.x+dx,summit.z+dz)-2,summit.z+dz],[summit.x+dx,top-.7,summit.z+dz],.65);
  // Preserve the cable-house art, but place it on the natural southeast slope:
  // a roof/mast on the 1200m crown would falsely exceed the highest summit.
  const hutX=summit.x+240,hutZ=summit.z+220,hy=baseY(hutX,hutZ);physical('stone',hutX,hy,hutZ,22,9,22);box('roof',hutX,hy+10,hutZ,26,2,26);
  tier='detail';
  const terraceY=hy+11.05,stairX=hutX-18,stairZ=hutZ+50,stairBase=baseY(stairX,stairZ),viewSteps=Math.max(1,Math.ceil((terraceY-stairBase)/.08));
  floor('stone',hutX-7,terraceY,hutZ,40,26,.25);
  floor('stone',stairX,stairBase,stairZ+2,8,4,.25);
  // Join the south platform edge (+13), not its centre: no overhead slab
  // intersects a climber's head before the last tread reaches platform height.
  for(let i=0;i<viewSteps;i++)floor('stone',stairX,stairBase+(terraceY-stairBase)*(i+1)/viewSteps,stairZ-(i+.5)*37/viewSteps,8,37/viewSteps+.04,.25);
  for(const side of [-1,1])beam('steel',[stairX+side*4,stairBase+1.1,stairZ],[stairX+side*4,terraceY+1.1,hutZ+13],.12);
  site('CHILIAD VIEWING TERRACE',hutX,hutZ,terraceY,{stairs:viewSteps});
  tier='skyline';
  const mastTop=Math.min(hy+33,top-1.5);
  beam('steel',[hutX,hy+12,hutZ],[hutX,mastTop,hutZ],.35);box('warmGlow',hutX,mastTop,hutZ,1,1,1);
  site('CHILIAD JUMP LEDGE',summit.x,summit.z-86,top,{jump:true,approach:{x:summit.x,z:approachZ+7,y:start}});

  // Reject collision volumes near reserved gameplay markers/spawns (floors remain traversable).
  const reservations=reserved();
  for(let i=solids.length-1;i>=0;i--) {
    const b=solids[i];if(b.walkway||b.landmark==='fib')continue;
    if(reservations.some(p=>Math.abs(p.x-b.x)<b.w/2+8&&Math.abs(p.z-b.z)<b.d/2+8))solids.splice(i,1);
  }
  for(const b of batches.values()) {
    const mesh=new THREE.InstancedMesh(geometries[b.kind],materials[b.mat],b.matrices.length);
    mesh.name=`${b.district.id} / ${b.kind} / ${b.mat}`;
    b.matrices.forEach((m,i)=>mesh.setMatrixAt(i,m));mesh.instanceMatrix.needsUpdate=true;mesh.computeBoundingSphere();
    mesh.castShadow=b.tier==='detail'&&b.mat!=='asphalt';mesh.receiveShadow=true;b.district[b.tier].add(mesh);
  }
  const update = (t=0,x=0,z=0) => {
    if(disposed)return;
    const time=Number.isFinite(t)?t:0;
    for(const d of districts) {
      const distance=Math.hypot(x-d.x,z-d.z);
      d.group.visible=distance<d.radius+1800; d.skyline.visible=distance<d.radius+1800;d.detail.visible=distance<d.radius;
    }
    if(ferrisDistrict.group.visible) {
      const angle=time*.085;wheel.rotation.z=angle;
      for(let i=0;i<16;i++){const a=i*Math.PI/8-angle;dummy.position.set(wheelX+Math.sin(a)*31,wheelY+Math.cos(a)*31-1.5,wheelZ);dummy.rotation.set(0,0,0);dummy.scale.set(3.1,3.3,3.2);dummy.updateMatrix();gondolas.setMatrixAt(i,dummy.matrix);}gondolas.instanceMatrix.needsUpdate=true;
    }
  };
  const surfaceAt = (x,z,yHint=Infinity) => {
    let best=null;
    for(const f of floors) if(Math.abs(x-f.x)<=f.w/2&&Math.abs(z-f.z)<=f.d/2&&f.y<=yHint+1.1)best=best===null?f.y:Math.max(best,f.y);
    return best;
  };
  const diagnostics = () => ({
    disposed,districts:districts.map(d=>({id:d.id,region:d.region||d.id,x:d.x,z:d.z,visible:d.group.visible,detailVisible:d.detail.visible,instances:d.instances,drawCalls:d.detail.children.length+d.skyline.children.length})),
    staticDrawCalls:batches.size,animatedDrawCalls:4,instances:[...batches.values()].reduce((n,b)=>n+b.matrices.length,0),
    solids:solids.length,walkwayFloors:floors.length,sites:sites.map(s=>({...s})),labels:labels.map(s=>({...s})),
    ferris:{x:wheelX,y:wheelY,z:wheelZ,radius:31,angle:wheel.rotation.z},summit:{x:summit.x,z:summit.z,y:top,approachY:start,steps},
    fib:{poiId:fibPoi.id||'fib',x:fib.x,z:fib.z,y:fy,height:307,entrance:{x:fibPoi.x,z:fibPoi.z,y:fy},lobby:{x:fib.x,z:fib.z,y:fy,headroom:12},solids:solids.filter(s=>s.landmark==='fib').length,geometricSignage:true,emissive:true},
    terrace:{x:hutX-7,z:hutZ,y:terraceY,mastTop:mastTop+.5,stairs:{x:stairX,z:stairZ+2,y:stairBase,steps:viewSteps}},
    bridgeView:{x:viewLot.x,z:viewLot.z,y:viewY,duplicateDecks:0},
    integration:'Combine numeric surfaceAt(x,z,yHint) with atlas terrain; null means no landmark surface. y on solids is bottom.'
  });
  const dispose = () => {
    if(disposed)return;disposed=true;root.removeFromParent();
    Object.values(geometries).forEach(g=>g.dispose());spokeGeometry.dispose();bulbGeometry.dispose();Object.values(materials).forEach(m=>m.dispose());
    root.traverse(o=>{if(o.isInstancedMesh)o.dispose();});batches.clear();
  };
  update(0,0,0); return {update,diagnostics,solids,surfaceAt,dispose};
}

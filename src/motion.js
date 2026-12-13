import * as THREE from 'three';
import { makePerson, makeVehicle, makeParachute } from './models.js';
import { ROADS, roadsIn, nearestRoad, SPAWNS, POIS, RING_SPEED } from './atlas.js';
import * as atlas from './atlas.js';

// Local -Z is forward. Public positions are stable Vector3 references.
export function makeMotion(scene, camera, world, g) {
  const root = new THREE.Group();
  root.name = 'Players and traffic';
  scene.add(root);
  const clamp = THREE.MathUtils.clamp;
  const finite = (n, fallback = 0) => Number.isFinite(n) ? n : fallback;
  const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
  const damp = (a, b, rate, dt) => THREE.MathUtils.lerp(a, b, 1 - Math.exp(-rate * dt));
  const turn = (a, b, rate, dt) => a + wrap(b - a) * (1 - Math.exp(-rate * dt));
  const notify = text => g.notify?.(text);
  const sound = name => g.sfx?.(name);
  const water = (x, z) => world.onWater ? !!world.onWater(x, z) : x < -184;
  const expedition = world.bounds >= 7000;
  const bound = Number.isFinite(world.bounds) ? clamp(world.bounds, 100, 25000) : 360;
  const ceiling = expedition ? 1800 : 240;
  const isAir = v => ['heli', 'jet', 'airliner', 'stunt'].includes(v.type);
  const surfaceY = (value, fallback) => finite(typeof value === 'number' ? value : value?.y ?? value?.height, fallback);
  const ground = (x, z) => expedition && world.groundAt ? surfaceY(world.groundAt(x, z), .18) : water(x, z) ? -.78 : .18;
  const surface = (x, z, hint) => expedition && world.surfaceAt ? surfaceY(world.surfaceAt(x, z, hint), ground(x, z)) : ground(x, z);
  const loadAt = p => { if (expedition) { if (world.ensureAt) world.ensureAt(p.x,p.z); else world.update?.(clock,p.x,p.z); } };
  const boxFrom = s => ({
    minX: s.x - s.w / 2, maxX: s.x + s.w / 2,
    minZ: s.z - s.d / 2, maxZ: s.z + s.d / 2,
    minY: finite(s.y), maxY: finite(s.y) + finite(s.h)
  });
  const boxes = (world.solids || []).map(boxFrom);
  // Suspended structures are not ground solids in world.js, but still stop aircraft.
  if (world.markers?.bank) boxes.push({ minX: 3.5, maxX: 42.5, minZ: -48.5, maxZ: -17.5, minY: 8.7, maxY: 9.8 });
  if (world.markers?.garage) boxes.push({ minX: 59.5, maxX: 90.5, minZ: 64, maxZ: 94, minY: 7.95, maxY: 8.55 });
  if (!expedition && world.roads) boxes.push({ minX: -115, maxX: 315, minZ: 194, maxZ: 210, minY: 11.35, maxY: 12.8 });
  // Static broadphase stays bounded; streamed landmark boxes are queried live.
  const boxGrid = new Map(), BOX_CELL = 32;
  for (const b of boxes) for (let x = Math.floor(b.minX / BOX_CELL); x <= Math.floor(b.maxX / BOX_CELL); x++)
    for (let z = Math.floor(b.minZ / BOX_CELL); z <= Math.floor(b.maxZ / BOX_CELL); z++) {
      const key = `${x},${z}`; if (!boxGrid.has(key)) boxGrid.set(key, []); boxGrid.get(key).push(b);
    }
  function localBoxes(x, z, r = 2) {
    const result = new Set();
    for (let ix = Math.floor((x-r)/BOX_CELL); ix <= Math.floor((x+r)/BOX_CELL); ix++)
      for (let iz = Math.floor((z-r)/BOX_CELL); iz <= Math.floor((z+r)/BOX_CELL); iz++)
        for (const b of boxGrid.get(`${ix},${iz}`) || []) result.add(b);
    if (expedition && world.querySolids) for (const b of world.querySolids(x,z,r) || []) result.add(boxFrom(b));
    return [...result];
  }
  const homes = [[0, .18, 24], [54, .18, 70], [197, .18, -150]];
  const heroes = homes.map((p, i) => {
    const mesh = makePerson(i); mesh.position.fromArray(p); root.add(mesh);
    const chute = makeParachute(); chute.visible = false; mesh.add(chute);
    return { mesh, chute, pos: new THREE.Vector3(...p), yaw: 0, pitch: .035,
      vel: new THREE.Vector3(), vehicle: null, falling: 0, parachute: false, phase: 0 };
  });
  let active = clamp(Math.floor(finite(g.hero)), 0, 2);
  let yaw = 0, pitch = .035, lookIdle = 0, clock = 0, aiClock = 0;
  let currentSpeed = 0, radioIndex = 0, transition = null, damageCooldown = 0;
  let cameraView = 'third';
  const vehicles = [];
  const vehicleNames = { sport: '跑車', taxi: '計程車', police: '警車', boat: '快艇', heli: '直升機', jet: '噴射機', airliner: '商用客機', stunt: '特技螺旋槳機', tank: '裝甲履帶車' };
  const defaultPaint = { sport: '#d54943', taxi: '#f4c329', police: '#17222e', boat: '#efefe2', heli: '#496c55', jet: '#b3bdc5', airliner: '#ecebe3', stunt: '#e95432', tank: '#687553' };
  const colors = ['#e8563f', '#2da69b', '#6099d1', '#e4d3a0'];
  function addVehicle(type, x, z, heading = 0, ai = false, color) {
    const mesh = makeVehicle(type, color); mesh.position.set(x, type === 'boat' ? expedition ? -.18 : -.32 : surface(x, z, ground(x,z)), z); root.add(mesh);
    const v = { id: `v${vehicles.length}`, type, mesh, pos: mesh.position, yaw: heading,
      vel: new THREE.Vector3(), speed: 0, nitro: false, paint: color || null,
      ai, route: null, waypoint: 0, owner: null, wheelPhase: 0, protected: false, lastOwned: -1000,
      hull: 100, burn: 0, wreck: false, crashLock: 0, yawRate: 0, nitroActive: false,
      home: mesh.position.clone(), homeYaw: heading, homeAI: ai, homePaint: color || defaultPaint[type], wreckAge: 0 };
    mesh.rotation.y = heading; vehicles.push(v); return v;
  }
  addVehicle('sport', 3, 24, 0, false, '#e8563f');
  addVehicle('boat', -198, 33, Math.PI / 2);
  addVehicle('heli', 200, -154);
  addVehicle('jet', 230, -165);
  addVehicle('sport', 57, 76, 0, false, '#2da69b');
  // Lane-offset rectangular circuits: opposite directions use opposite sides.
  for (let i = 0; i < 12; i++) {
    const east = i % 3 === 2 ? 216 : 108;
    const west = i % 3 === 0 ? -108 : 0;
    const north = i < 6 ? -108 : 0, south = i < 6 ? 54 : 162;
    const reverse = i % 2 === 1, lane = reverse ? -3 : 3;
    let route = [new THREE.Vector3(west + lane, .18, north + lane),
      new THREE.Vector3(east - lane, .18, north + lane),
      new THREE.Vector3(east - lane, .18, south - lane),
      new THREE.Vector3(west + lane, .18, south - lane)];
    if (reverse) route = route.reverse();
    const segment = i % 4, from = route[segment], to = route[(segment + 1) % 4];
    const p = from.clone().lerp(to, .16 + Math.floor(i / 4) * .28);
    const heading = Math.atan2(-(to.x - from.x), -(to.z - from.z));
    const type = ['sport', 'taxi', 'sport', 'police'][i % 4];
    const v = addVehicle(type, p.x, p.z, heading, true, type === 'sport' ? colors[i % 4] : undefined);
    v.route = route; v.waypoint = (segment + 1) % 4; v.cruise = 8 + (i % 3) * 1.8;
  }
  const roadList = expedition && Array.isArray(ROADS) ? ROADS : [];
  const roadById = new Map(roadList.map(r => [r.id, r]));
  const summitPOI = POIS.find(p => p.id === 'summit');
  function drivableRoad(r) {
    if (!r || ['runway','rail','platform'].includes(r.kind)) return false;
    // The final ascent enters the pedestrian jump deck and its stairs. Turn
    // traffic around on the trail before that area, never on the launch deck.
    return r.route !== 'chiliad-ascent' || !summitPOI ||
      Math.min(Math.hypot(r.ax-summitPOI.x,r.az-summitPOI.z),Math.hypot(r.bx-summitPOI.x,r.bz-summitPOI.z)) >= 125;
  }
  const endpointKey = (x,z,y) => `${Math.round(x*1000)},${Math.round(z*1000)},${Math.round(finite(y)*1000)}`;
  const junctions = new Map();
  for (const r of roadList) for (const end of [0,1]) {
    const key = endpointKey(end ? r.bx : r.ax, end ? r.bz : r.az, end ? r.by : r.ay);
    if (!junctions.has(key)) junctions.set(key, []); junctions.get(key).push({road:r,end});
  }
  function roadPoint(r, t, sign = 1) {
    const dx=r.bx-r.ax, dz=r.bz-r.az, len=Math.hypot(dx,dz)||1;
    const lane=Math.min(3,finite(r.width,12)*.22)*sign;
    return new THREE.Vector3(r.ax+dx*t-dz/len*lane, finite(r.ay,.18)+(finite(r.by,.18)-finite(r.ay,.18))*t, r.az+dz*t+dx/len*lane);
  }
  function roadNear(p, radius = 500) {
    // Atlas indexes are optional on legacy mocks; the static graph is the fallback.
    const indexed = roadsIn?.(p.x-radius,p.z-radius,p.x+radius,p.z+radius);
    const list = Array.isArray(indexed) && indexed.length ? indexed : roadList;
    return list.filter(r => drivableRoad(r) &&
      Math.min(r.ax,r.bx)-radius <= p.x && Math.max(r.ax,r.bx)+radius >= p.x &&
      Math.min(r.az,r.bz)-radius <= p.z && Math.max(r.az,r.bz)+radius >= p.z);
  }
  function setRoad(v,r,sign,t) {
    v.roadId=r.id; v.roadDirection=sign; v.route=null; v.ai=true;
    v.pos.copy(roadPoint(r,t,sign)); v.yaw=Math.atan2(-(r.bx-r.ax)*sign,-(r.bz-r.az)*sign);
    v.mesh.rotation.set(0,v.yaw,0); v.vel.set(0,0,0); v.speed=0;
    v.cruise=r.kind==='highway' ? Math.min(finite(RING_SPEED,105)*.76,95) : 20;
    v.physicsRevision=(v.physicsRevision||0)+1;
  }
  if (expedition) {
    for (const spawn of Array.isArray(SPAWNS) ? SPAWNS : []) {
      if (!Object.hasOwn(defaultPaint,spawn.type)) continue;
      const v=addVehicle(spawn.type,spawn.x,spawn.z,finite(spawn.yaw)); v.id=`station-${spawn.id}`;
      v.station=true; v.pos.y=finite(spawn.y,v.pos.y);
      if (spawn.type==='tank') { v.yaw=-Math.PI/2; v.homeYaw=v.yaw; v.mesh.rotation.y=v.yaw; }
      v.home.copy(v.pos);
    }
    // Separate painted apron bays supplement, never replace, atlas station IDs.
    const airliner=SPAWNS.find(v=>v.type==='airliner'),stunt=SPAWNS.find(v=>v.type==='stunt');
    for (const [base,dx,dz,color,heading] of [[airliner,190,-200,'#3c759e',Math.PI/2],[stunt,-160,-190,'#efc23e',0]]) {
      if (!base) continue;
      const v=addVehicle(base.type,base.x+dx,base.z+dz,heading,false,color);
      v.id=`station-${base.id}-2`; v.station=true; v.pos.y=finite(base.y,v.pos.y); v.home.copy(v.pos);
    }
  }
  let streamClock=0, streamed=0;
  function streamTraffic(force=false) {
    if (!expedition || !roadList.length || (!force && streamClock>clock)) return;
    streamClock=clock+2;
    const near=roadNear(g.pos,650);
    camera.updateMatrixWorld();
    const frustum=new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
    let local=vehicles.filter(v => v.ai && !v.wreck && Math.hypot(v.pos.x-g.pos.x,v.pos.z-g.pos.z)<600).length;
    const seed=streamed*7;
    // Scan every nearby segment in both directions before repeating offsets;
    // a large district index must not starve its safe lanes after 256 tries.
    for (let i=0;i<near.length*18 && local<16;i++) {
      if (!near.length) break;
      const pass=Math.floor(i/near.length), slot=i%near.length;
      const r=near[(slot+seed)%near.length], sign=(slot+pass)%2 ? -1 : 1;
      const dx=r.bx-r.ax,dz=r.bz-r.az,len2=dx*dx+dz*dz;
      const projection=clamp(((g.pos.x-r.ax)*dx+(g.pos.z-r.az)*dz)/(len2||1),.03,.97);
      const t=clamp(projection+(Math.floor(pass/2)-4)*65/Math.sqrt(len2||1),.02,.98), p=roadPoint(r,t,sign);
      const distance=Math.hypot(p.x-g.pos.x,p.z-g.pos.z);
      if (distance<140 || distance>590 || frustum.intersectsSphere(new THREE.Sphere(p.clone().add(new THREE.Vector3(0,1,0)),5)) || hits(p,1.3,1.8,true) || water(p.x,p.z) && p.y<ground(p.x,p.z)+1 ||
          heroes.some(h=>h.pos.distanceTo(p)<100) || vehicles.some(v=>v.pos.distanceTo(p)<14)) continue;
      let v=vehicles.find(v=>v.streamed && v.ai && !v.protected && !v.burn && !v.wreck && !occupied(v,-1) &&
        heroes.every(h=>h.pos.distanceTo(v.pos)>800) && g.pos.distanceTo(v.pos)>800 &&
        !frustum.intersectsSphere(new THREE.Sphere(v.pos.clone().add(new THREE.Vector3(0,1,0)),5)));
      if (!v) {
        if (vehicles.filter(v=>v.streamed).length>=64) break;
        v=addVehicle(i%4===0?'taxi':'sport',p.x,p.z,0,true,colors[i%colors.length]);
        v.id=`traffic-${streamed++}`; v.streamed=true;
      }
      setRoad(v,r,sign,t); local++;
    }
  }
  g.pos.copy(heroes[active].pos); g.vehicle = null;
  const tmp = new THREE.Vector3(), direction = new THREE.Vector3();
  function occupied(v, except = active) { return heroes.some((h, i) => i !== except && h.vehicle === v); }
  function hits(p, radius, height, fixtures = false) {
    if (Math.abs(p.x) > bound - radius || Math.abs(p.z) > bound - radius) return true;
    if (fixtures && world.street?.blocksPoint?.(p.x, p.y, p.z, radius, height)) return true;
    return localBoxes(p.x,p.z,radius).some(b => p.y + height > b.minY + .025 && p.y < b.maxY - .025 &&
      p.x > b.minX - radius && p.x < b.maxX + radius && p.z > b.minZ - radius && p.z < b.maxZ + radius);
  }
  function floorAt(p, radius = .35) {
    let y = surface(p.x, p.z, p.y);
    for (const b of localBoxes(p.x,p.z,radius)) if (p.x > b.minX - radius && p.x < b.maxX + radius &&
      p.z > b.minZ - radius && p.z < b.maxZ + radius && b.maxY <= p.y + .1) y = Math.max(y, b.maxY);
    return y;
  }
  // Small sweeps prevent tunnelling, retaining tangential velocity for wall sliding.
  function move(p, velocity, dt, radius, height, wetRule = null, fixtures = false) {
    const steps = Math.max(1, Math.ceil(velocity.length() * dt / .38));
    let collision = false;
    for (let i = 0; i < steps; i++) {
      const step = dt / steps;
      for (const axis of ['x', 'z', 'y']) {
        const old = p[axis], oldY=p.y, oldFloor=floorAt(p,radius); p[axis] += velocity[axis] * step;
        if (expedition && axis !== 'y' && oldY <= oldFloor+.12 && velocity.y<=.1 && !wetRule?.boat) {
          const nextFloor=floorAt(p,radius);
          if (Math.abs(nextFloor-oldFloor)<Math.max(.65,Math.abs(velocity[axis]*step)*1.4)) p.y=nextFloor;
        }
        if (axis === 'y' && p.y < floorAt(p,radius)) { p.y = floorAt(p,radius); velocity.y = 0; continue; }
        const invalidWater = axis !== 'y' && wetRule && wetRule(p);
        if (hits(p, radius, height, fixtures) || invalidWater) {
          p[axis] = old; if (axis!=='y') p.y=oldY; velocity[axis] *= axis === 'y' ? 0 : .12; collision = true;
        }
      }
    }
    return collision;
  }
  // Slab intersection works for both camera occlusion and crosshair convergence.
  function segmentHit(origin, delta, padding = 0) {
    let nearest = 1;
    for (const b of localBoxes(origin.x+delta.x*.5,origin.z+delta.z*.5,Math.hypot(delta.x,delta.z)*.5+padding)) {
      let lo = 0, hi = nearest;
      for (const [axis, min, max] of [['x', b.minX - padding, b.maxX + padding],
        ['y', b.minY - padding, b.maxY + padding], ['z', b.minZ - padding, b.maxZ + padding]]) {
        if (Math.abs(delta[axis]) < 1e-8) { if (origin[axis] < min || origin[axis] > max) { hi = -1; break; } }
        else {
          let a = (min - origin[axis]) / delta[axis], c = (max - origin[axis]) / delta[axis];
          if (a > c) [a, c] = [c, a]; lo = Math.max(lo, a); hi = Math.min(hi, c);
          if (lo > hi) break;
        }
      }
      if (lo <= hi && hi >= 0 && lo >= 0) nearest = Math.min(nearest, lo);
    }
    if (expedition) {
      const samples=Math.max(8,Math.ceil(delta.length()/4));
      for (let i=0;i<=samples;i++) {
        const t=i/samples; if (t>=nearest) break;
        if (origin.y+delta.y*t <= surface(origin.x+delta.x*t,origin.z+delta.z*t,origin.y+delta.y*t)+padding) { nearest=Math.max(0,(i-1)/samples); break; }
      }
    }
    return nearest;
  }
  function safePosition(p, radius = .4, height = 1.85) {
    p.x = clamp(p.x, -bound + radius + 1, bound - radius - 1);
    p.z = clamp(p.z, -bound + radius + 1, bound - radius - 1);
    p.y = clamp(p.y, surface(p.x, p.z,p.y), ceiling);
    if (!hits(p, radius, height)) return p;
    const base = p.clone();
    for (let r = 1; r <= 36; r += 1.5) for (let a = 0; a < 16; a++) {
      p.set(base.x + Math.cos(a * Math.PI / 8) * r, base.y, base.z + Math.sin(a * Math.PI / 8) * r);
      p.y=Math.max(base.y,surface(p.x,p.z,base.y));
      if (!hits(p, radius, height)) return p;
    }
    // A failed local search must not teleport a remote save to the coast.
    return p.copy(base);
  }
  // An older save may have used a formerly empty lot as a parking spot.
  // Do not re-ground legitimate decks, aircraft, or unrelated off-road saves.
  function clearNewFrontage(p,vehicle=null) {
    if (!expedition || !world.querySolids || vehicle && (isAir(vehicle)||vehicle.type==='boat') || Math.abs(p.y-ground(p.x,p.z))>1.5) return p;
    const r=vehicle?1.35:.4,h=vehicle?1.75:1.85;
    const inside=world.querySolids(p.x,p.z,r).some(b=>b.roadsideBuilding && Math.abs(p.x-b.x)<b.w/2+r && Math.abs(p.z-b.z)<b.d/2+r && p.y+h>b.y+.025 && p.y<b.y+b.h-.025);
    return inside?safePosition(p,r,h):p;
  }
  function atDock(v) {
    return expedition && v.type==='boat' && v.station && Math.abs(v.speed)<5 &&
      Math.hypot(v.pos.x-v.home.x,v.pos.z-v.home.z)<18;
  }
  function dockExit(v) {
    if (!atDock(v)) return null;
    loadAt(v.pos);
    for(let radius=0;radius<=14;radius+=2) for(let a=0;a<(radius?16:1);a++) {
      const p=v.pos.clone().add(new THREE.Vector3(Math.cos(a*Math.PI/8)*radius,0,Math.sin(a*Math.PI/8)*radius));
      p.y=surface(p.x,p.z,Infinity);
      if (p.y>v.pos.y+.6 && p.y-v.pos.y<=6 && !hits(p,.4,1.9,true)) return p;
    }
    return null;
  }
  function nearVehicle() {
    if (g.vehicle || g.shopInterior) return null;
    let best = null, distance = 5.4;
    for (const v of vehicles) {
      const dock=atDock(v) && g.pos.y>.3 && Math.abs(surface(g.pos.x,g.pos.z,g.pos.y)-g.pos.y)<.6;
      if (v.wreck || occupied(v) || Math.abs(v.pos.y - g.pos.y) > (dock?6:3.8)) continue;
      const d = Math.hypot(v.pos.x - g.pos.x, v.pos.z - g.pos.z);
      const reach = dock ? 12 : v.type === 'airliner' ? 14 : ['jet','stunt'].includes(v.type) ? 6.5 : 5.4;
      if (d <= reach && (best === null || d < distance)) { best = v; distance = d; }
    }
    return best;
  }
  function interact() {
    if (transition || (Number.isFinite(g.hp) && g.hp <= 0)) return false;
    const h = heroes[active];
    if (g.vehicle) {
      const v = g.vehicle, high = v.pos.y > floorAt(v.pos) + 5;
      let exit = v.pos.clone();
      const offset = v.type === 'airliner' ? 13.5 : v.type === 'stunt' ? 4.8 : v.type === 'jet' ? 4.4 : v.type === 'heli' ? 2.4 : 2.1;
      const landing=dockExit(v);
      let found = !!landing; if (landing) exit.copy(landing);
      for (const sign of found ? [] : [1, -1]) {
        exit.copy(v.pos).add(new THREE.Vector3(Math.cos(v.yaw) * offset * sign, high ? .35 : 0, -Math.sin(v.yaw) * offset * sign));
        if (!hits(exit, .38, 1.85)) { found = true; break; }
      }
      if (!found && !high && !v.burn && !v.wreck) { notify('車門被擋住了，請先移動載具。'); return false; }
      if (!found && !high) safePosition(exit, .38, 1.85);
      h.vehicle = null; v.owner = null; g.vehicle = null;
      g.pos.copy(exit); h.pos.copy(exit); h.vel.copy(v.vel).multiplyScalar(high ? .65 : .2);
      h.falling = 0; h.parachute = false;
      h.mesh.visible = true; h.yaw = yaw;
      notify(high ? '已跳出載具；降落傘將自動展開。' : water(exit.x, exit.z) && exit.y<.25 ? '已下船，使用 WASD 游泳。' : '已離開載具。');
      sound('door'); return true;
    }
    const v = nearVehicle(); if (!v) return false;
    v.ai = false; v.owner = active; v.protected=true; v.lastOwned=clock; h.vehicle = v; g.vehicle = v;
    h.vel.set(0, 0, 0); h.parachute = false; h.chute.visible = false; h.mesh.visible = false;
    g.pos.copy(v.pos); h.pos.copy(v.pos); yaw = v.yaw; pitch = .055;
    if (v.burn > 0) notify('載具正在燃燒！按 F 立即離開並遠離。');
    notify(`${vehicleNames[v.type] || '載具'}：${isAir(v) ? 'WASD 操控，空白鍵上升、C 下降，F 離開。' : v.type === 'boat' ? 'W / S 加速與倒退，A / D 轉向，F 下船。' : 'W / S 油門與倒退，A / D 轉向，空白鍵手煞車，F 下車。'}`);
    sound('door'); return true;
  }
  function saveActive() {
    const h = heroes[active]; h.pos.copy(g.pos); h.yaw = yaw; h.pitch = pitch; h.vehicle = g.vehicle;
  }
  function switchTo(index) {
    index = clamp(Math.floor(finite(index, active)), 0, 2);
    if (index === active) return;
    saveActive(); const start = camera.position.clone(), oldPos = g.pos.clone();
    active = index; g.hero = index;
    const h = heroes[active]; g.vehicle = h.vehicle;
    g.pos.copy(h.vehicle ? h.vehicle.pos : h.pos); yaw = h.yaw; pitch = h.pitch;
    currentSpeed = h.vehicle ? h.vehicle.speed : 0; lookIdle = 0;
    loadAt(g.pos);
    if (!h.parachute && h.falling<=.1) {clearNewFrontage(g.pos,h.vehicle);h.pos.copy(g.pos);if(h.vehicle)h.vehicle.pos.copy(g.pos);}
    streamTraffic(true);
    transition = { elapsed: 0, start, oldPos, destination: g.pos.clone() };
  }
  function walk(dt, input) {
    const h = heroes[active], swimming = water(g.pos.x, g.pos.z) && g.pos.y < .25;
    const floor = floorAt(g.pos), grounded = g.pos.y <= floor + .08 && h.vel.y <= .1;
    if (grounded && !swimming) { g.pos.y = floor; h.vel.y = 0; h.falling = 0; h.parachute = false; }
    if (input.jumpPressed && grounded && !swimming) {
      const summit=expedition && floor>=750; h.vel.y=summit?18:6.4;
      if (summit) notify('山頂躍出！降落傘會在下墜時自動展開。'); sound('jump');
    }
    if (!grounded && !swimming) {
      h.falling += dt;
      if (!h.parachute && g.pos.y > floor + 7 && h.vel.y < -3 && h.falling > .55) {
        h.parachute = true; notify('降落傘已展開：WASD 滑翔，空白鍵減速，C 俯衝。'); sound('parachute');
      }
    }
    let x = clamp(finite(input.x), -1, 1), z = clamp(finite(input.z), -1, 1);
    const length = Math.max(1, Math.hypot(x, z)); x /= length; z /= length;
    const pace = swimming ? 3.2 : h.parachute ? (input.down ? 12 : input.up ? 4.5 : 8) : input.boost ? 8.1 : 4.6;
    tmp.set(Math.cos(yaw) * x - Math.sin(yaw) * z, 0, -Math.sin(yaw) * x - Math.cos(yaw) * z);
    if (h.parachute && x === 0 && z === 0) tmp.set(-Math.sin(yaw) * .65, 0, -Math.cos(yaw) * .65);
    h.vel.x = damp(h.vel.x, tmp.x * pace, h.parachute ? 2 : grounded || swimming ? 12 : 3, dt);
    h.vel.z = damp(h.vel.z, tmp.z * pace, h.parachute ? 2 : grounded || swimming ? 12 : 3, dt);
    if (swimming) { h.vel.y = damp(h.vel.y, (-.62 - g.pos.y) * 6, 6, dt); h.parachute = false; h.falling = 0; }
    else if (h.parachute) h.vel.y = damp(h.vel.y, input.down ? -7.5 : input.up ? -2.1 : -3.4, 3, dt);
    else h.vel.y = Math.max(-38, h.vel.y - 18 * dt);
    const fallSpeed = h.vel.y;
    move(g.pos, h.vel, dt, .37, h.parachute ? 2 : 1.85, null, true);
    if (!swimming && h.vel.y === 0 && fallSpeed < -12 && !h.parachute && damageCooldown <= 0) {
      g.damage?.(Math.round((-fallSpeed - 10) * 2)); damageCooldown = 1;
    }
    if (h.vel.y === 0 && g.pos.y <= floorAt(g.pos) + .08) { h.parachute = false; h.falling = 0; }
    currentSpeed = Math.hypot(h.vel.x, h.vel.z);
    if (currentSpeed > .35) h.mesh.rotation.y = turn(h.mesh.rotation.y, Math.atan2(-h.vel.x, -h.vel.z), 13, dt);
    else h.mesh.rotation.y = turn(h.mesh.rotation.y, yaw, 8, dt);
    h.phase += currentSpeed * dt * 2.25;
    h.mesh.userData.animate?.(h.phase, swimming ? .7 : h.parachute ? .12 : Math.min(1.3, currentSpeed / 5));
    h.mesh.position.copy(g.pos); h.mesh.rotation.x = swimming ? -.65 : 0;
    h.chute.visible = h.parachute; h.mesh.visible = true;
    h.pos.copy(g.pos);
  }
  function drive(dt, input) {
    const v = g.vehicle, control = v.crashLock > 0 ? .18 : 1;
    const throttle = clamp(finite(input.z), -1, 1) * control, steering = clamp(finite(input.x), -1, 1) * control;
    const air = isAir(v), boat = v.type === 'boat';
    const before = v.vel.length();
    v.nitroActive = !!(input.boost && v.nitro && throttle > 0 && !v.wreck);
    v.yaw += v.yawRate * dt; v.yawRate *= Math.exp(-2.2 * dt);
    if (air) {
      const heli = v.type === 'heli', fixed=expedition && ['airliner','stunt'].includes(v.type);
      const floor=floorAt(v.pos), airborne=v.pos.y>floor+.45;
      const maxSpeed=expedition ? heli ? 85 : v.type==='stunt' ? 125 : v.type==='airliner' ? 180 : 165 : heli ? 28 : 58;
      const desired=heli ? throttle*maxSpeed : fixed ? throttle>0 ? maxSpeed : throttle<0 ? airborne ? 28 : -8 : airborne ? maxSpeed*.56 : 0 : throttle>0 ? (input.boost && v.nitro ? 76 : 58) : throttle<0 ? 12 : v.pos.y>2 ? 32 : 0;
      v.speed=damp(v.speed,desired,(heli ? 1.8 : fixed ? .28 : .65)*control,dt);
      v.yaw-=steering*(heli ? 1.3 : v.type==='airliner' ? airborne ? .32 : .55 : fixed ? airborne ? .95 : .65 : .85)*dt;
      v.vel.x=damp(v.vel.x,-Math.sin(v.yaw)*v.speed,2.1*control,dt);
      v.vel.z=damp(v.vel.z,-Math.cos(v.yaw)*v.speed,2.1*control,dt);
      // The OBB solver reports actual forward speed every frame. Preserve thrust
      // instead of applying a second feedback damping that makes runways unusable.
      const thrust=v.speed-(-Math.sin(v.yaw)*v.vel.x-Math.cos(v.yaw)*v.vel.z);
      v.vel.x-=Math.sin(v.yaw)*thrust; v.vel.z-=Math.cos(v.yaw)*thrust;
      const takeoff=v.type==='airliner' ? 58 : v.type==='stunt' ? 26 : 38;
      const lift=!fixed || v.speed>takeoff;
      const vertical=input.up && lift ? (expedition ? heli ? 28 : v.type==='airliner' ? 34 : 42 : heli ? 13 : 17) : input.down ? (expedition ? -28 : -11) : fixed && airborne && v.speed<takeoff ? -14 : 0;
      v.vel.y=damp(v.vel.y,vertical,2.5*control,dt);
      if (v.pos.y>=ceiling-30 && v.vel.y>0) v.vel.y=0;
      move(v.pos,v.vel,dt,heli ? 1.35 : v.type==='airliner' ? 2.6 : 2.7,v.type==='airliner' ? 6.5 : heli ? 2.9 : 2.7);
      v.mesh.rotation.set(damp(v.mesh.rotation.x, v.vel.y * .015 - (heli ? throttle * .12 : 0), 3, dt), v.yaw,
        damp(v.mesh.rotation.z, steering * (heli ? .17 : .36), 3, dt));
    } else {
      const forward = new THREE.Vector3(-Math.sin(v.yaw), 0, -Math.cos(v.yaw));
      const right = new THREE.Vector3(Math.cos(v.yaw), 0, -Math.sin(v.yaw));
      let longitudinal = v.vel.dot(forward), lateral = v.vel.dot(right);
      const skilled = g.hero === 1 && g.skill > 0;
      const nitro = !!(input.boost && v.nitro && throttle > 0 && !v.wreck);
      v.nitroActive = nitro;
      const handbrake = !!input.up && !boat;
      const road=expedition ? nearestRoad?.(v.pos.x,v.pos.z,v.pos.y) : null;
      const roadSegment=road?.segment || road;
      const highway=!!roadSegment && (roadSegment.kind==='highway' || roadSegment.route==='ring' || ['bridge','tunnel'].includes(roadSegment.kind) && roadSegment.width>=28) && (road?.distance??0)<roadSegment.width/2+2 && Math.abs((road?.y??surface(v.pos.x,v.pos.z,v.pos.y))-v.pos.y)<2;
      const acceleration = boat ? expedition ? 20 : 9 : v.type==='tank' ? 11 : expedition && highway ? 30 : v.type === 'sport' ? 18 : 13;
      longitudinal += throttle * acceleration * (nitro ? 1.85 : 1) * dt;
      longitudinal *= Math.exp(-(throttle ? .15 : boat ? .75 : .55) * dt);
      if (throttle && Math.sign(throttle) !== Math.sign(longitudinal) && Math.abs(longitudinal) > 2) longitudinal *= Math.exp(-3.4 * dt);
      if (handbrake) longitudinal *= Math.exp(-1.7 * dt);
      longitudinal = clamp(longitudinal, v.crashLock > 0 ? -100 : -11, v.crashLock > 0 ? 100 : v.type==='tank' ? 24 : boat ? expedition ? 62 : 27 : expedition && highway ? finite(RING_SPEED,105)*(nitro?1.15:1) : nitro ? 65 : v.type === 'sport' ? 45 : 34);
      const turnPower = clamp(Math.abs(longitudinal) / 5, 0, 1) / (1 + Math.abs(longitudinal) / 42);
      v.yaw -= steering * (boat ? 1.05 : skilled ? 1.75 : 1.5) * turnPower * Math.sign(longitudinal || 1) * dt;
      // Rotate the body, then resolve existing velocity in its new frame: genuine lateral inertia.
      forward.set(-Math.sin(v.yaw), 0, -Math.cos(v.yaw)); right.set(Math.cos(v.yaw), 0, -Math.sin(v.yaw));
      lateral = v.vel.dot(right) + (handbrake ? steering * Math.abs(longitudinal) * .07 : 0);
      lateral *= Math.exp(-(v.crashLock > 0 ? .65 : boat ? 1.1 : handbrake ? skilled ? 2.3 : .9 : skilled ? 10 : 5.4) * dt);
      v.vel.copy(forward.multiplyScalar(longitudinal)).addScaledVector(right, lateral);
      v.vel.y = boat ? 0 : -2;
      const wetRule = boat ? p => !water(p.x, p.z) : p => water(p.x,p.z) && p.y<ground(p.x,p.z)+1;
      const crash = move(v.pos, v.vel, dt, boat ? 1.1 : 1.25, boat ? 1.4 : 1.65, wetRule);
      v.pos.y = boat ? (expedition ? -.18 : -.32) + Math.sin(clock * 2.4) * .045 : floorAt(v.pos, 1.25);
      if (crash && before > 11 && damageCooldown <= 0) {
        v.wallImpact = { strength: before, pos: v.pos.clone() }; damageCooldown = .8;
      }
      v.speed = longitudinal;
      const ahead=v.pos.clone().add(new THREE.Vector3(-Math.sin(v.yaw)*2,0,-Math.cos(v.yaw)*2));
      const slope=expedition && !boat ? clamp(Math.atan2(floorAt(ahead)-floorAt(v.pos),2),-.6,.6) : 0;
      // Apply road pitch about the car's lateral axis, not the world's X axis.
      v.mesh.rotation.set(boat ? Math.sin(clock * 1.7) * .025 : slope, v.yaw, boat ? -steering * longitudinal * .003 : 0, boat ? 'XYZ' : 'YXZ');
    }
    currentSpeed = Math.hypot(v.vel.x, v.vel.z);
    if (lookIdle > 1.6 && currentSpeed > 1.5) { yaw = turn(yaw, v.yaw, 2.1, dt); pitch = damp(pitch, air ? .08 : .045, 1.4, dt); }
    v.wheelPhase += dt; v.mesh.userData.animate?.(v.wheelPhase, v.speed);
    g.pos.copy(v.pos); const h = heroes[active]; h.pos.copy(g.pos); h.mesh.visible = false;
  }
  function traffic(dt) {
    aiClock += dt; streamTraffic();
    for (const v of vehicles) {
      if (expedition && v.streamed) {
        const distance=Math.hypot(v.pos.x-g.pos.x,v.pos.z-g.pos.z);
        v.mesh.visible=distance<1200 || occupied(v,-1);
        // Far unowned cars are a reusable LOD pool, not an always-running
        // simulation on terrain whose physical chunk may already be evicted.
        if (distance>1000 && !v.protected && !v.burn && !v.wreck && !occupied(v,-1)) continue;
      }
      if (v === g.vehicle && !v.wreck && !transition && !(Number.isFinite(g.hp) && g.hp <= 0)) continue;
      if (expedition && v.ai && v.roadId && !v.crashLock && !v.wreck && !occupied(v,-1)) {
        let r=roadById.get(v.roadId); if (!drivableRoad(r)) { v.ai=false; continue; }
        let target=roadPoint(r,v.roadDirection>0?1:0,v.roadDirection);
        if (v.pos.distanceTo(target)<Math.max(4,Math.abs(v.speed)*dt+1)) {
          const end=v.roadDirection>0?1:0, key=endpointKey(end?r.bx:r.ax,end?r.bz:r.az,end?r.by:r.ay);
          const options=(junctions.get(key)||[]).filter(o=>o.road.id!==r.id && drivableRoad(o.road));
          if (options.length) {
            const forward=new THREE.Vector3(-Math.sin(v.yaw),0,-Math.cos(v.yaw));
            options.sort((a,b)=> {
              const vec=o=>new THREE.Vector3((o.road.bx-o.road.ax)*(o.end?-1:1),0,(o.road.bz-o.road.az)*(o.end?-1:1)).normalize().dot(forward);
              return vec(b)-vec(a);
            });
            r=options[0].road; v.roadId=r.id; v.roadDirection=options[0].end?-1:1;
          } else v.roadDirection*=-1;
          target=roadPoint(r,v.roadDirection>0?1:0,v.roadDirection);
        }
        direction.copy(target).sub(v.pos); const distance=direction.length(); direction.normalize();
        let pace=r.kind==='highway' ? Math.min(finite(RING_SPEED,105)*.76,95) : 20;
        for (const other of vehicles) if (other!==v && Math.abs(other.pos.y-v.pos.y)<2.5) {
          tmp.copy(other.pos).sub(v.pos); const along=tmp.dot(direction);
          if (along>0 && along<Math.max(12,v.speed*.6) && tmp.addScaledVector(direction,-along).length()<2.8) pace=Math.min(pace,Math.max(0,(along-6)*1.2));
        }
        if (!g.vehicle && g.pos.distanceTo(v.pos)<7) pace=0;
        v.speed=damp(v.speed,pace,2,dt); v.vel.copy(direction).multiplyScalar(Math.min(v.speed,distance/Math.max(dt,.001)));
        v.yaw=turn(v.yaw,Math.atan2(-direction.x,-direction.z),5,dt);
        move(v.pos,v.vel,dt,1.2,1.65,p=>water(p.x,p.z)&&p.y<ground(p.x,p.z)+1);
        v.pos.y=surface(v.pos.x,v.pos.z,v.pos.y); v.mesh.rotation.y=v.yaw;
      } else if (v.ai && v.route && !v.crashLock && !v.wreck && !occupied(v)) {
        let target = v.route[v.waypoint];
        if (v.pos.distanceTo(target) < 2.5) { v.waypoint = (v.waypoint + 1) % v.route.length; target = v.route[v.waypoint]; }
        direction.copy(target).sub(v.pos); direction.y = 0;
        const distance = direction.length(); direction.normalize();
        let pace = v.cruise;
        for (const other of vehicles) if (other !== v && Math.abs(other.pos.y - v.pos.y) < 2) {
          tmp.copy(other.pos).sub(v.pos); const along = tmp.dot(direction);
          if (along > 0 && along < 8 && tmp.clone().addScaledVector(direction, -along).length() < 2.4) pace = Math.min(pace, Math.max(0, along - 3));
        }
        if (!g.vehicle && Math.abs(g.pos.y - v.pos.y) < 2 && g.pos.distanceTo(v.pos) < 5) pace = 0;
        v.speed = damp(v.speed, pace, 3, dt);
        tmp.copy(direction).multiplyScalar(Math.min(v.speed, distance / Math.max(dt, .001)));
        v.vel.lerp(tmp, 1 - Math.exp(-2.4 * dt));
        v.yaw = turn(v.yaw, Math.atan2(-direction.x, -direction.z), 4, dt);
        move(v.pos, v.vel, dt, 1.2, 1.65, p => water(p.x, p.z));
        v.mesh.rotation.y = v.yaw;
      } else {
        const air = isAir(v), boat = v.type === 'boat';
        v.yaw += v.yawRate * dt; v.yawRate *= Math.exp(-2.2 * dt);
        v.vel.x *= Math.exp(-(v.crashLock > 0 ? .65 : 1.5) * dt);
        v.vel.z *= Math.exp(-(v.crashLock > 0 ? .65 : 1.5) * dt);
        v.vel.y = boat ? 0 : Math.max(-16, v.vel.y - (air ? 9 : 18) * dt);
        move(v.pos, v.vel, dt, v.type === 'airliner' ? 2.6 : v.type === 'jet' || v.type==='stunt' ? 2.7 : 1.25, air ? 2.7 : 1.65,
          air ? null : boat ? p => !water(p.x, p.z) : p => water(p.x,p.z)&&p.y<ground(p.x,p.z)+1);
        if (boat) v.pos.y = expedition ? -.18 : -.32;
        v.speed = -Math.sin(v.yaw) * v.vel.x - Math.cos(v.yaw) * v.vel.z;
        v.mesh.rotation.y = v.yaw;
      }
      v.wheelPhase += dt; v.mesh.userData.animate?.(v.wheelPhase, v.speed);
    }
  }
  function view(dt) {
    const air = g.vehicle && isAir(g.vehicle);
    const eye = g.pos.clone().add(new THREE.Vector3(0, g.vehicle ? air ? g.vehicle.type==='airliner' ? 5.4 : 2 : 1.6 : 1.38, 0));
    direction.set(-Math.sin(yaw) * Math.cos(pitch), -Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch));
    if(cameraView==='first'&&!g.shopInterior){
      // Vehicle render visibility stays intact for the existing collision path.
      heroes[active].mesh.visible=false;
      if(g.vehicle){eye.y+=.5;eye.addScaledVector(direction,.9);}
      camera.position.copy(eye);camera.lookAt(eye.clone().add(direction));camera.updateMatrixWorld();return;
    }
    if(!g.shopInterior)heroes[active].mesh.visible=!g.vehicle;
    if (g.shopInterior && !g.vehicle) {
      // Enclosed rooms use an eye-level camera, never a chase camera behind a wall.
      heroes[active].mesh.visible = false;
      camera.position.copy(eye); camera.lookAt(eye.clone().add(direction));
      camera.updateMatrixWorld(); return;
    }
    const distance = g.vehicle ? air ? g.vehicle.type === 'airliner' ? 34 : ['jet','stunt'].includes(g.vehicle.type) ? 14 : 10 : 7 : 4.3;
    const desired = eye.clone().addScaledVector(direction, -distance);
    if (!g.vehicle) desired.add(new THREE.Vector3(Math.cos(yaw) * .55, .12, -Math.sin(yaw) * .55));
    else desired.y += air ? 2 : 1;
    let delta = desired.clone().sub(eye);
    const fraction = segmentHit(eye, delta, .2);
    if (fraction < 1) desired.copy(eye).addScaledVector(delta, Math.max(.06, fraction - .06));
    desired.y = Math.max(surface(desired.x,desired.z,desired.y) + .35, desired.y);
    if (transition) {
      const tr = transition; tr.elapsed += dt;
      const duration = 2.1, u = clamp(tr.elapsed / duration, 0, 1);
      const top = tr.oldPos.clone().lerp(tr.destination, .5); top.y = Math.max(tr.oldPos.y, tr.destination.y) + 105;
      if (u < .48) camera.position.copy(tr.start).lerp(top, THREE.MathUtils.smoothstep(u / .48, 0, 1));
      else camera.position.copy(top).lerp(desired, THREE.MathUtils.smoothstep((u - .48) / .52, 0, 1));
      camera.lookAt(eye); if (u >= 1) transition = null;
    } else {
      camera.position.lerp(desired, 1 - Math.exp(-(g.vehicle ? 8 : 18) * dt));
      // Never allow smoothing to leave the camera behind a wall after a corner.
      delta.copy(camera.position).sub(eye);
      const hit = segmentHit(eye, delta, .17);
      if (hit < 1) camera.position.copy(eye).addScaledVector(delta, Math.max(.04, hit - .05));
      camera.position.y=Math.max(camera.position.y,surface(camera.position.x,camera.position.z,camera.position.y)+.25);
      if (g.vehicle) camera.lookAt(eye.clone().addScaledVector(direction, 35));
      else camera.lookAt(camera.position.clone().add(direction));
    }
    camera.position.y=Math.max(camera.position.y,surface(camera.position.x,camera.position.z,camera.position.y)+.25);
    camera.updateMatrixWorld();
  }
  function aim() {
    camera.getWorldDirection(direction);
    const ray = direction.clone().multiplyScalar(240);
    const hit = segmentHit(camera.position, ray);
    const target = camera.position.clone().addScaledVector(ray, hit);
    // Intersect the ground as well, so downward crosshair aim has correct parallax.
    if (direction.y < -.001) {
      const d = (ground(camera.position.x,camera.position.z) - camera.position.y) / direction.y;
      if (d > 0 && d < 240 * hit && !water(camera.position.x + direction.x * d, camera.position.z + direction.z * d)) target.copy(camera.position).addScaledVector(direction, d);
    }
    return target.sub(g.pos.clone().add(new THREE.Vector3(0, 1.35, 0))).normalize();
  }
  function look(dx, dy) {
    yaw = wrap(yaw - clamp(finite(dx), -1000, 1000) * .0025);
    pitch = clamp(pitch + clamp(finite(dy), -1000, 1000) * .0022, -.85, .9);
    lookIdle = 0;
  }
  function update(dt, simDt, t, input = {}) {
    dt = clamp(finite(dt), 0, .05); simDt = clamp(finite(simDt, dt), 0, .1);
    clock += dt; lookIdle += dt; damageCooldown = Math.max(0, damageCooldown - dt);
    for (const v of vehicles) { v.nitroActive = false; v.crashLock = Math.max(0, finite(v.crashLock) - (v === g.vehicle ? dt : simDt)); }
    if (!transition && !(Number.isFinite(g.hp) && g.hp <= 0)) { if (g.vehicle) drive(dt, input); else walk(dt, input); }
    traffic(simDt);
    for (let i = 0; i < heroes.length; i++) {
      const h = heroes[i];
      if (i !== active) { if (h.vehicle) { h.pos.copy(h.vehicle.pos); h.mesh.visible = false; } else { h.mesh.position.copy(h.pos); h.mesh.visible = true; h.chute.visible = h.parachute; } }
    }
    view(dt); saveActive();
  }
  function state() {
    saveActive();
    return { version: 2, terrainVersion: 13, roadRevision:1, pos: g.pos.toArray(), yaw, pitch, hero: active,
      vehicle: g.vehicle?.id || null, speed: currentSpeed, radio: radioIndex, cameraView,
      heroes: heroes.map(h => ({ pos: h.pos.toArray(), yaw: h.yaw, pitch: h.pitch, vehicle: h.vehicle?.id || null,
        vel: h.vel.toArray(), parachute: h.parachute, falling: h.falling })),
      vehicles: vehicles.map(v => ({ id: v.id, type: v.type, pos: v.pos.toArray(), yaw: v.yaw,
        vel: v.vel.toArray(), speed: v.speed, nitro: !!v.nitro, paint: v.paint,
        hull: v.hull, burn: v.burn, burnBlame: !!v.burnBlame, wreck: v.wreck, wreckAge: v.wreckAge,
        crashLock: v.crashLock, yawRate: v.yawRate,
        ai: v.ai, waypoint: v.waypoint, protected: v.protected, lastOwned: v.lastOwned, roadId: v.roadId, roadDirection: v.roadDirection, streamed: !!v.streamed, station: !!v.station, home: v.home.toArray(), homeYaw: v.homeYaw, homeAI: v.homeAI, cruise: v.cruise, rotation: [v.mesh.rotation.x, v.yaw, v.mesh.rotation.z] })) };
  }
  function vector(data, fallback, limit = expedition ? Math.max(bound, ceiling) : 2000) {
    return Array.isArray(data) && data.length === 3 && data.every(n => Number.isFinite(n) && Math.abs(n) <= limit) ? new THREE.Vector3(...data) : fallback.clone();
  }
  function restorePosition(saved, fallback, data, vehicle = null) {
    const p = vector(saved.pos, fallback);
    if (!expedition) return safePosition(p, vehicle ? 1.25 : .4);
    // Already-supported roads, bridges and tunnel bores win over terrain. Their
    // XYZ must survive even when the mountain above them changed between saves.
    const support = surface(p.x,p.z,p.y), terrain = ground(p.x,p.z);
    const supported = Math.abs(support-p.y) <= .75;
    const flying = saved.parachute === true || finite(saved.falling) > .1 ||
      Math.abs(finite(saved.vel?.[1])) > .1;
    if(!supported && !flying && data.roadRevision!==1 && vehicle?.type!=='boat' &&
      !(vehicle && isAir(vehicle)) && typeof atlas.retiredRoadHeightAt==='function' &&
      atlas.retiredRoadHeightAt(p.x,p.z,p.y)!==null)p.y=support;
    if (!supported && !flying && vehicle?.type !== 'boat' && data.terrainVersion !== 13) {
      const oldTerrain = typeof atlas.legacyGroundAt === 'function' ?
        surfaceY(atlas.legacyGroundAt(p.x,p.z),terrain) :
        Math.hypot(p.x-2400,p.z+4950)<2200 && terrain>=750 ? terrain*2/3 : terrain;
      // Only actors actually resting on the previous terrain migrate. An old
      // airborne save below the new summit keeps its height, velocity and chute.
      if (terrain > p.y+.75 && Math.abs(p.y-oldTerrain) <= 1.5) p.y=terrain;
    }
    p.x=clamp(p.x,-bound+.4,bound-.4); p.z=clamp(p.z,-bound+.4,bound-.4);
    p.y=clamp(p.y,-1000,ceiling);
    return flying?p:clearNewFrontage(p,vehicle);
  }
  function restore(data, worldRelease) {
    if (!data || typeof data !== 'object') return false;
    const restoreData = data.terrainVersion === 13 || /^1\.(?:[3-9]|\d{2,})\./.test(worldRelease || '') ?
      { ...data, terrainVersion:13 } : data;
    active = clamp(Math.floor(finite(g.hero, active)), 0, 2); transition = null;
    cameraView=data.cameraView==='first'?'first':'third';
    const focusHero=Array.isArray(data.heroes)?data.heroes[active]:data;
    const focusVehicle=Array.isArray(data.vehicles)?data.vehicles.find((v,i)=>v?.id===focusHero?.vehicle || Number.isInteger(focusHero?.vehicle)&&i===focusHero.vehicle):null;
    loadAt(vector(focusVehicle?.pos || focusHero?.pos,g.pos));
    for (const v of vehicles) {
      v.owner = null; v.hull = 100; v.burn = 0; v.wreck = false; v.wreckAge = 0;
      v.crashLock = 0; v.yawRate = 0; v.nitroActive = false; delete v.wallImpact;
      v.burnBlame = false; v.physicsRevision = (v.physicsRevision || 0) + 1;
      v.mesh.userData.paint?.(v.paint || v.homePaint);
    }
    if (Array.isArray(data.vehicles)) for (const saved of data.vehicles.slice(0, 100)) {
      if (!saved || typeof saved !== 'object') continue;
      let v = vehicles.find(v => v.id === saved.id && v.type === saved.type);
      // The startup traffic pool is seeded before loading. An ambient ID may
      // already exist with another body style. Rebuild its model, preserving
      // the vehicle object used by collision/hero references and its saved ID.
      if(!v && expedition && saved.streamed===true && /^traffic-\d+$/.test(saved.id) && Object.hasOwn(defaultPaint,saved.type)){
        const prefilled=vehicles.find(o=>o.streamed && o.id===saved.id);
        if(prefilled){
          const mesh=makeVehicle(saved.type,saved.paint || defaultPaint[saved.type]);
          mesh.position.copy(prefilled.pos);root.add(mesh);prefilled.mesh.removeFromParent();
          Object.assign(prefilled,{type:saved.type,mesh,pos:mesh.position,homePaint:saved.paint||defaultPaint[saved.type]});v=prefilled;
        }
      }
      if (!v && expedition && typeof saved.id==='string' && Object.hasOwn(defaultPaint,saved.type) && !vehicles.some(o=>o.id===saved.id)) {
        v=addVehicle(saved.type,0,24); v.id=saved.id; v.streamed=saved.streamed===true; v.station=saved.station===true;
        const n=Number(saved.id.replace('traffic-','')); if (Number.isInteger(n)) streamed=Math.max(streamed,n+1);
      }
      if (!v) continue;
      v.pos.copy(restorePosition(saved, v.pos, restoreData, v));
      if (!expedition && v.type === 'boat') { if (!water(v.pos.x, v.pos.z)) v.pos.set(-198, -.32, 33); v.pos.y = -.32; }
      else if (!expedition && !isAir(v) && water(v.pos.x, v.pos.z)) v.pos.set(3, .18, 24);
      if (!expedition) safePosition(v.pos, v.type === 'airliner' ? 2.6 : v.type === 'jet' || v.type==='stunt' ? 2.7 : 1.25, 1.65);
      v.yaw = wrap(finite(saved.yaw, v.yaw)); v.vel.copy(vector(saved.vel, new THREE.Vector3(), expedition ? 240 : 100));
      v.speed = clamp(finite(saved.speed), -15, expedition ? 220 : 80); v.nitro = saved.nitro === true;
      v.hull = clamp(finite(saved.hull, 100), 0, 100); v.wreck = saved.wreck === true;
      v.burn = v.wreck ? 0 : clamp(finite(saved.burn), 0, 12);
      v.burnBlame = saved.burnBlame === true;
      if (!v.wreck && v.hull <= 0 && !v.burn) v.burn = 6;
      v.wreckAge = clamp(finite(saved.wreckAge), 0, 1000);
      v.crashLock = clamp(finite(saved.crashLock), 0, 4); v.yawRate = clamp(finite(saved.yawRate), -5, 5);
      if (typeof saved.paint === 'string' && /^#[0-9a-f]{6}$/i.test(saved.paint)) { v.paint = saved.paint; v.mesh.userData.paint(v.paint); }
      if (v.wreck) { v.hull = 0; v.mesh.userData.paint?.('#25282b'); }
      v.roadId=roadById.has(saved.roadId)?saved.roadId:null; v.roadDirection=saved.roadDirection===-1?-1:1;
      if(expedition&&saved.ai===true&&saved.roadId){
        // A new intersection may shorten .j without changing its raw ID. Bind
        // only stale ambient references to the live road at the saved XYZ.
        const r=roadById.get(v.roadId),dx=r?r.bx-r.ax:0,dz=r?r.bz-r.az:0;
        const t=r?clamp(((v.pos.x-r.ax)*dx+(v.pos.z-r.az)*dz)/(dx*dx+dz*dz),0,1):0;
        if(!r||Math.hypot(v.pos.x-r.ax-dx*t,v.pos.z-r.az-dz*t)>r.width/2+4||Math.abs(r.ay+(r.by-r.ay)*t-v.pos.y)>2){
          const live=nearestRoad(v.pos.x,v.pos.z,v.pos.y);
          if(live&&drivableRoad(live.segment)&&live.distance<=live.segment.width/2+4&&Math.abs(live.y-v.pos.y)<2)v.roadId=live.segment.id;
        }
      }
      v.ai = saved.ai === true && (!!v.route || !!v.roadId); v.owner = null;
      v.protected=saved.protected===true; v.lastOwned=finite(saved.lastOwned,-1000);
      if (expedition) { v.home.copy(vector(saved.home,v.home)); v.homeYaw=finite(saved.homeYaw,v.homeYaw); v.homeAI=saved.homeAI===true; v.cruise=finite(saved.cruise,v.cruise); }
      v.waypoint = clamp(Math.floor(finite(saved.waypoint)), 0, 3);
      const rotation = vector(saved.rotation, new THREE.Vector3(), 10);
      v.mesh.rotation.set(clamp(rotation.x, -.6, .6), v.yaw, clamp(rotation.z, -.6, .6));
    }
    const claimed = new Set();
    for (let i = 0; i < heroes.length; i++) {
      const h = heroes[i], saved = Array.isArray(data.heroes) ? data.heroes[i] : null;
      h.vehicle = null; h.vel.set(0, 0, 0); h.parachute = false; h.falling = 0;
      if (saved && typeof saved === 'object') {
        h.pos.copy(restorePosition(saved, h.pos, restoreData));
        h.yaw = wrap(finite(saved.yaw)); h.pitch = clamp(finite(saved.pitch, .035), -.85, .9);
        h.vel.copy(vector(saved.vel, new THREE.Vector3(), 80)); h.parachute = saved.parachute === true;
        h.falling = clamp(finite(saved.falling), 0, 30);
        const v = vehicles.find(v => v.id === saved.vehicle);
        if (v && !v.wreck && !claimed.has(v.id)) { h.vehicle = v; v.protected=true; v.owner = i; v.ai = false; claimed.add(v.id); h.pos.copy(v.pos); }
        else if (v?.wreck) h.pos.copy(safePosition(v.pos.clone().add(new THREE.Vector3(3, 0, 0))));
      }
    }
    const h = heroes[active];
    // Top-level fields also accept older saves that have no per-hero state.
    if (!Array.isArray(data.heroes)) {
      h.pos.copy(restorePosition(data, h.pos, restoreData)); h.yaw = wrap(finite(data.yaw)); h.pitch = clamp(finite(data.pitch, .035), -.85, .9);
      const v = vehicles.find(v => v.id === data.vehicle || (Number.isInteger(data.vehicle) && vehicles[data.vehicle] === v));
      if (v && !v.wreck) { h.vehicle = v; v.protected=true; v.owner = active; v.ai = false; h.pos.copy(v.pos); }
      else if (v?.wreck) h.pos.copy(safePosition(v.pos.clone().add(new THREE.Vector3(3, 0, 0))));
    }
    g.vehicle = h.vehicle; g.pos.copy(h.vehicle ? h.vehicle.pos : h.pos); yaw = h.yaw; pitch = h.pitch;
    radioIndex = data.radio === -1 ? 3 : clamp(Math.floor(finite(data.radio)), 0, 3); currentSpeed = h.vehicle ? Math.hypot(h.vehicle.vel.x, h.vehicle.vel.z) : h.vel.length();
    for (const hero of heroes) { hero.mesh.position.copy(hero.pos); hero.mesh.visible = !hero.vehicle; hero.chute.visible = hero.parachute; }
    loadAt(g.pos); view(1); streamTraffic(true); return true;
  }
  function respawn() {
    const h = heroes[active]; if (h.vehicle) { h.vehicle.owner = null; h.vehicle.vel.set(0, 0, 0); h.vehicle.speed = 0; }
    h.vehicle = null; g.vehicle = null; h.vel.set(0, 0, 0); h.parachute = false; h.falling = 0;
    g.pos.set(0, .18, 24); h.pos.copy(g.pos); yaw = 0; pitch = .035;
    h.mesh.position.copy(g.pos); h.mesh.visible = true; h.chute.visible = false; transition = null; currentSpeed = 0;
    // Keep a usable starter car at the respawn point without stealing another hero's car.
    let starter = vehicles[0];
    if (occupied(starter) || starter.burn || starter.protected) starter = vehicles.find(v => v.type === 'sport' && !occupied(v) && !v.burn && !v.protected && !v.streamed);
    if (!starter) { starter=addVehicle('sport',3,24); starter.id=`recovery-${vehicles.length}`; }
    if (starter) {
      resetVehicle(starter, new THREE.Vector3(3, .18, 24)); starter.ai = false; starter.yaw = 0; starter.mesh.rotation.set(0, 0, 0);
    }
    camera.position.set(.55, 1.7, 28.3); view(1); saveActive();
  }
  function resetVehicle(v, position = v.home) {
    v.pos.copy(safePosition(position.clone(), v.type === 'airliner' ? 2.6 : v.type === 'jet' || v.type==='stunt' ? 2.7 : 1.25, 1.65));
    v.yaw = v.homeYaw; v.vel.set(0, 0, 0); v.speed = 0; v.owner = null;
    v.hull = 100; v.burn = 0; v.wreck = false; v.wreckAge = 0; v.crashLock = 0; v.yawRate = 0;
    v.nitroActive = false; v.burnBlame = false; v.ai = v.homeAI; delete v.wallImpact;
    v.mesh.userData.paint?.(v.paint || v.homePaint);
    v.mesh.rotation.set(0, v.yaw, 0); v.physicsRevision = (v.physicsRevision || 0) + 1;
  }
  function wreckVehicle(v) {
    v.wreck = true; v.hull = 0; v.burn = 0; v.nitroActive = false; v.wreckAge = 0;
    v.mesh.userData.paint?.('#25282b');
    for (let i = 0; i < heroes.length; i++) {
      const h = heroes[i]; if (h.vehicle !== v) continue;
      h.vehicle = null; h.vel.set(0, 0, 0); h.parachute = false; h.chute.visible = false;
      h.pos.copy(safePosition(v.pos.clone().add(new THREE.Vector3(Math.cos(v.yaw) * 3, 0, -Math.sin(v.yaw) * 3))));
      h.mesh.position.copy(h.pos); h.mesh.visible = true;
      if (i === active) { g.vehicle = null; g.pos.copy(h.pos); currentSpeed = 0; }
    }
    v.owner = null;
  }
  function reconcile() {
    if (g.vehicle?.wreck) wreckVehicle(g.vehicle);
    if (g.vehicle) {
      tmp.copy(g.vehicle.pos).sub(g.pos); camera.position.add(tmp); g.pos.copy(g.vehicle.pos);
      currentSpeed = Math.hypot(g.vehicle.vel.x, g.vehicle.vel.z);
    }
    for (let i = 0; i < heroes.length; i++) {
      const h = heroes[i]; if (h.vehicle) h.pos.copy(h.vehicle.pos);
      if (i === active) h.pos.copy(g.pos);
      h.mesh.position.copy(h.pos); h.mesh.visible = !h.vehicle;
    }
    view(0); saveActive();
  }
  function placeOnFoot(position, heading = 0, elevation = .035) {
    if (g.vehicle || !position?.isVector3 || ![position.x,position.y,position.z].every(Number.isFinite)) return false;
    const h = heroes[active];
    g.pos.copy(position); h.pos.copy(position); h.vel.set(0,0,0);
    h.vehicle = null; h.parachute = false; h.falling = 0; h.chute.visible = false;
    h.mesh.position.copy(position); h.mesh.visible = true;
    yaw = wrap(finite(heading)); pitch = clamp(finite(elevation,.035),-.85,.9);
    currentSpeed = 0; lookIdle = 0; transition = null;
    loadAt(position); camera.position.copy(position).add(new THREE.Vector3(0,1.38,0));
    view(1); saveActive(); return true;
  }
  function recoverVehicles(dt) {
    for (const v of vehicles) if (v.wreck) {
      v.wreckAge += dt;
      // Recycle only unseen, unoccupied vehicles; never visibly reset an explosion.
      if (v.protected || v.burn || v.wreckAge < 30 || g.pos.distanceTo(v.pos) < 70 || g.pos.distanceTo(v.home) < 70 ||
          heroes.some(h => h.pos.distanceTo(v.pos) < 35 || h.pos.distanceTo(v.home) < 20) ||
          vehicles.some(o => o !== v && o.pos.distanceTo(v.home) < 6)) continue;
      resetVehicle(v);
    }
  }
  function taxiTo(destination) {
    if (!destination || ![destination.x,destination.z].every(Number.isFinite) || transition ||
        (Number.isFinite(g.hp)&&g.hp<=0) || Math.abs(destination.x)>bound-3 || Math.abs(destination.z)>bound-3) return false;
    const h=heroes[active];
    if (g.vehicle?.burn || (!g.vehicle && (h.parachute || g.pos.y>floorAt(g.pos)+2)) ||
        (g.vehicle && g.vehicle.pos.y>floorAt(g.vehicle.pos)+2)) { notify('請先安全降落，並離開燃燒載具。'); return false; }
    const base=new THREE.Vector3(destination.x,finite(destination.y,surface(destination.x,destination.z,Infinity)),destination.z);
    loadAt(base);
    let arrival=null;
    for (let radius=0;radius<=48 && !arrival;radius+=2) for (let a=0;a<(radius?24:1);a++) {
      const p=base.clone().add(new THREE.Vector3(Math.cos(a*Math.PI/12)*radius,0,Math.sin(a*Math.PI/12)*radius));
      p.y=surface(p.x,p.z,base.y);
      if ((!water(p.x,p.z) || p.y>.3 && p.y>ground(p.x,p.z)+1) && !hits(p,.5,1.9,true) && !vehicles.some(v=>v.pos.distanceTo(p)<4)) { arrival=p; break; }
    }
    if (!arrival) { notify('目的地附近沒有安全落腳處。'); return false; }
    if (h.vehicle) { h.vehicle.owner=null; h.vehicle.protected=true; h.vehicle.lastOwned=clock; }
    h.vehicle=null; g.vehicle=null; h.vel.set(0,0,0); h.parachute=false; h.falling=0; h.chute.visible=false;
    g.pos.copy(arrival); h.pos.copy(arrival); h.mesh.position.copy(arrival); h.mesh.visible=true;
    currentSpeed=0; transition=null; loadAt(arrival);
    // Visibility belongs to the arrival camera, not the previous region's
    // 24km frustum (which can contain every scenic-road spawn candidate).
    camera.position.copy(arrival).add(new THREE.Vector3(.55,1.6,4.3)); view(1);
    streamTraffic(true);
    // On a single dead-end scenic road, an inherited car-facing camera can see
    // every legal lane. Choose the outward arrival view before creating traffic,
    // rather than materialising visible cars or inventing roads past the terminus.
    if (expedition && !vehicles.some(v=>v.ai&&!v.wreck&&Math.hypot(v.pos.x-arrival.x,v.pos.z-arrival.z)<600)) {
      yaw=wrap(yaw+Math.PI); camera.position.copy(arrival).add(new THREE.Vector3(-Math.sin(yaw)*-4.3,1.6,-Math.cos(yaw)*-4.3));
      view(1); streamTraffic(true);
    }
    saveActive(); return true;
  }
  function transitInfo() {
    return { localTraffic:vehicles.filter(v=>v.ai&&!v.wreck&&Math.hypot(v.pos.x-g.pos.x,v.pos.z-g.pos.z)<600).length,
      stationFleet:vehicles.filter(v=>v.station&&!v.wreck).length, streamedTraffic:vehicles.filter(v=>v.streamed).length,
      ownedVehicles:vehicles.filter(v=>v.protected||v.owner!==null).length, bounds:bound, flightCeiling:ceiling, expedition };
  }
  function radar() { return vehicles.map(v => ({ x: v.pos.x, z: v.pos.z, kind: 'vehicle' })); }
  function cycleRadio() {
    radioIndex = (radioIndex + 1) % 4;
    notify(['電台：海岸流行', '電台：夜城節奏', '電台：沙漠搖滾', '電台已關閉'][radioIndex]);
    return radioIndex === 3 ? -1 : radioIndex;
  }
  camera.position.copy(g.pos).add(new THREE.Vector3(.55, 1.6, 4.3));
  streamTraffic(true); view(1); g.aim = aim;
  return { update, interact, switchTo, radar, state, restore, respawn, nearVehicle, aim, look,
    taxiTo, transitInfo, placeOnFoot, collisionCars: () => vehicles, reconcile, wreckVehicle, recoverVehicles,
    setCameraView(value){cameraView=value==='first'?'first':'third';view(1);return cameraView;},get cameraView(){return cameraView;},
    get yaw() { return yaw; }, get speed() { return currentSpeed; },
    get radio() { return g.vehicle && radioIndex < 3 ? radioIndex : -1; }, cycleRadio };
}

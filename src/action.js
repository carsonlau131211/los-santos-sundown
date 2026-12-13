import * as THREE from 'three';
import { makePerson, makeVehicle } from './models.js';
import { personCapsule, rayCapsule, sweepPersonOBB, makeRagdoll } from './ragdoll.js';
import { roadsIn as atlasRoadsIn, nearestRoad, routeBetween } from './atlas.js';
import { SHOP_SITES } from './shop-layout.js';
import { POLICE_CAR_LIMIT, POLICE_OFFICER_LIMIT, ESCAPE_SECONDS, IMPACT_CRIME_COOLDOWN, impactCrimeTier, escapeCash } from './wanted-policy.js';

// Fictional, non-graphic arcade simulation. All timers use simDt except visual FX.
export function makeAction(scene, world, g) {
  const people = [], units = [], cars = [], cash = [], effects = [], ragdolls = [];
  const vehicleHistory = new WeakMap();
  let nextCarId = 1;
  const solids = world.solids || [];
  const grid = new Map(), CELL = 16;
  const weapons = [
    { name: '拳擊', rate: .42, range: 3.3, damage: 38, cone: .62 },
    { name: '手槍', rate: .3, range: 62, damage: 34, cone: .13 },
    { name: '衝鋒槍', rate: .085, range: 48, damage: 20, cone: .15 },
    { name: '步槍', rate: .15, range: 92, damage: 43, cone: .105 },
    { name: '狙擊槍', rate: .95, range: 155, damage: 110, cone: .065 },
    { name: '火箭筒', rate: 1.35, range: 100, damage: 130, cone: .09 },
  ];
  const marker = (name, fallback) => world.markers?.[name] || fallback;
  const bank = marker('bank', { x: 9, z: -22 });
  const vault = marker('vault', { x: 23, z: -26 });
  const bagPlace = marker('bag', { x: 29, z: -26 });
  let stars = 0, heat = 0, hidden = 0, seen = false, clock = 0;
  let escapePeak = 0, escapeCount = 0, lastEscapeReward = 0, impactCrimeAt = -Infinity;
  let fireCooldown = 0, spawnCooldown = 2, savePending = false, saving = false;
  let mission = 'ready', hacks = 0, paid = false, hackCooldown = 0;
  let heli = null, lootBag = null, alertCooldown = 0, nextId = 1;
  const shopRobberies = {};
  const SHOP_COOLDOWN = 600;
  let guardSetup = false;
  let npcCooldown = 6;
  const hackSequence = [2, 0, 3, 1], symbols = ['●', '▲', '◆', '■'];
  const random = (a, b) => a + Math.random() * (b - a);
  const dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
  const flat = (x, z, hint) => new THREE.Vector3(x, surface(x, z, hint), z);
  const water = (x, z) => !!world.onWater?.(x, z);
  const bounds = Number.isFinite(world.bounds) ? world.bounds : 360;
  const ground = Number.isFinite(world.groundY) ? world.groundY : world.roads ? .18 : 0;
  // Old flat mock worlds remain supported; streamed worlds resolve each surface.
  const groundAt = (x, z) => {
    const value = world.groundAt?.(x, z);
    return Number.isFinite(value) ? value : ground;
  };
  function surface(x, z, hint = groundAt(x, z)) {
    const value = world.surfaceAt?.(x, z, hint);
    let y = Number.isFinite(value) ? value : Number.isFinite(value?.y) ? value.y : groundAt(x, z);
    // Terrain water masks also cover timber piers. Only a real raised, dry floor
    // may override the submerged terrain; never turn the open sea into a path.
    if (water(x,z) && y <= groundAt(x,z) + .3) {
      const top = world.surfaceAt?.(x,z,Infinity);
      const deck = Number.isFinite(top) ? top : top?.y;
      if (Number.isFinite(deck) && deck > 0 && deck > groundAt(x,z) + .3) y = deck;
    }
    return y;
  }
  const dry = (x,z,hint) => !water(x,z) || (surface(x,z,hint) > 0 && surface(x,z,hint) > groundAt(x,z) + .3);
  // A large flat legacy mock is not a full terrain/stream world.
  const streamed = () => (bounds > 1000 || typeof world.roadsIn === 'function') &&
    typeof world.groundAt === 'function' && typeof world.surfaceAt === 'function';
  const inOriginalCore = (x,z) => Math.abs(x)<=360 && Math.abs(z)<=360;
  const zones = [{ id: 'downtown', x: 0, z: 0 }, { id: 'hills', x: -1650, z: -2450 },
    { id: 'beach', x: -4750, z: 1000 }, { id: 'airport', x: -2800, z: 4300 },
    { id: 'desert', x: 3650, z: -1800 }, { id: 'chiliad', x: 2400, z: -4950 }];
  const zoneAt = (x, z) => zones.reduce((best, zone) => Math.hypot(x-zone.x,z-zone.z) < Math.hypot(x-best.x,z-best.z) ? zone : best).id;
  let populationAnchor = { x: 0, z: 0, zone: 'downtown' }, expeditionPopulation = false;
  let populationRescan = 0;
  const dirty = () => { savePending = true; };
  const notify = text => g.notify?.(text);
  const sound = key => g.sfx?.(key);
  const material = (color, emissive = 0, opacity = 1) => new THREE.MeshStandardMaterial({
    color, emissive: color, emissiveIntensity: emissive, transparent: opacity < 1,
    opacity, roughness: .55, metalness: .15,
  });

  // Spatially hashed centered building AABBs: walking and rays query only nearby cells.
  solids.forEach((s, index) => {
    if (![s.x, s.z, s.w, s.d].every(Number.isFinite)) return;
    const box = { minX: s.x - s.w / 2, maxX: s.x + s.w / 2,
      minZ: s.z - s.d / 2, maxZ: s.z + s.d / 2, height: s.h ?? 30, index };
    for (let x = Math.floor(box.minX / CELL); x <= Math.floor(box.maxX / CELL); x++) {
      for (let z = Math.floor(box.minZ / CELL); z <= Math.floor(box.maxZ / CELL); z++) {
        const key = `${x},${z}`;
        if (!grid.has(key)) grid.set(key, []);
        grid.get(key).push(box);
      }
    }
  });
  function collisionBox(s) {
    if (Number.isFinite(s.minX) && Number.isFinite(s.maxX) && Number.isFinite(s.minZ) && Number.isFinite(s.maxZ)) {
      return { ...s, minY: s.minY ?? s.y ?? 0, height: s.maxY ?? s.height ?? ((s.y ?? 0) + (s.h ?? 30)) };
    }
    if (![s.x, s.z, s.w, s.d].every(Number.isFinite)) return null;
    return { minX:s.x-s.w/2, maxX:s.x+s.w/2, minZ:s.z-s.d/2, maxZ:s.z+s.d/2,
      minY:s.minY ?? s.y ?? 0, height:s.maxY ?? ((s.y ?? 0)+(s.h ?? 30)) };
  }
  function boxesAt(x, z, radius = 0) {
    const found = new Set((world.querySolids?.(x,z,radius) || []).map(collisionBox).filter(Boolean));
    for (let i = Math.floor((x - radius) / CELL); i <= Math.floor((x + radius) / CELL); i++) {
      for (let j = Math.floor((z - radius) / CELL); j <= Math.floor((z + radius) / CELL); j++) {
        for (const b of grid.get(`${i},${j}`) || []) found.add(b);
      }
    }
    return found;
  }
  function open(x, z, radius = .55, yHint) {
    if (Math.abs(x) > bounds || Math.abs(z) > bounds || !dry(x,z,yHint)) return false;
    if (water(x,z) && [[radius,0],[-radius,0],[0,radius],[0,-radius]].some(([dx,dz])=>
      !dry(x+dx,z+dz,yHint) || Math.abs(surface(x+dx,z+dz,yHint)-surface(x,z,yHint))>1.1)) return false;
    for (const b of boxesAt(x, z, radius)) {
      const y = surface(x,z,yHint);
      if (y + 1.8 > (b.minY ?? -.15) && y < b.height && x > b.minX - radius && x < b.maxX + radius && z > b.minZ - radius && z < b.maxZ + radius) return false;
    }
    return true;
  }
  function openCar(x,z,yaw,car) {
    const c = Math.cos(yaw), s = Math.sin(yaw), w = car.width/2, l = car.length/2;
    const ex = w*Math.abs(c)+l*Math.abs(s), ez = w*Math.abs(s)+l*Math.abs(c);
    const y = surface(x,z,car.pos?.y);
    if (Math.abs(x)+ex>bounds || Math.abs(z)+ez>bounds || !dry(x,z,y)) return false;
    for (const sx of [-1,1]) for (const sz of [-1,1]) {
      const px=x+sx*w*c+sz*l*s, pz=z-sx*w*s+sz*l*c;
      if (!dry(px,pz,y) || Math.abs(surface(px,pz,y)-y)>1.1) return false;
    }
    for (const box of boxesAt(x,z,Math.max(ex,ez))) {
      if (y+1.8 <= (box.minY ?? -.15) || y >= box.height) continue;
      const bx = (box.minX+box.maxX)/2-x, bz = (box.minZ+box.maxZ)/2-z;
      const bw = (box.maxX-box.minX)/2, bl = (box.maxZ-box.minZ)/2;
      if (Math.abs(bx)>=bw+ex || Math.abs(bz)>=bl+ez) continue;
      if (Math.abs(bx*c-bz*s)>=w+bw*Math.abs(c)+bl*Math.abs(s)) continue;
      if (Math.abs(bx*s+bz*c)>=l+bw*Math.abs(s)+bl*Math.abs(c)) continue;
      return false;
    }
    return true;
  }
  function rayBox(origin, direction, box, limit) {
    let lo = 0, hi = limit;
    for (const [axis, min, max] of [['x', box.minX, box.maxX], ['y', box.minY ?? -.15, box.height], ['z', box.minZ, box.maxZ]]) {
      const d = direction[axis], p = origin[axis];
      if (Math.abs(d) < 1e-7) { if (p < min || p > max) return null; }
      else {
        let a = (min - p) / d, b = (max - p) / d;
        if (a > b) [a, b] = [b, a];
        lo = Math.max(lo, a); hi = Math.min(hi, b);
        if (lo > hi) return null;
      }
    }
    return lo <= limit ? Math.max(lo, 0) : null;
  }
  function obstruction(origin, direction, range) {
    let nearest = range;
    const checked = new Set();
    // Half-cell sampling cannot skip a crossed hash cell (also inspect adjacent cells).
    for (let s = 0; s <= range + CELL / 2; s += CELL / 2) {
      const travel = Math.min(s, range);
      for (const b of boxesAt(origin.x + direction.x * travel, origin.z + direction.z * travel, CELL / 2)) {
        if (checked.has(b)) continue;
        checked.add(b);
        const d = rayBox(origin, direction, b, nearest);
        if (d !== null) nearest = Math.min(nearest, d);
      }
    }
    return nearest;
  }
  function lineOfSight(a, b) {
    const delta = new THREE.Vector3().subVectors(b, a), length = delta.length();
    return length < .01 || obstruction(a, delta.multiplyScalar(1 / length), length) >= length - .18;
  }
  function safePoint(cx, cz, min = 0, max = 10, radius = .65, hint) {
    for (let i = 0; i < 48; i++) {
      const angle = random(0, Math.PI * 2), r = random(min, max);
      const x = cx + Math.sin(angle) * r, z = cz + Math.cos(angle) * r;
      if (open(x, z, radius, hint)) return flat(x, z, hint);
    }
    return null; // Never force an invalid spawn inside buildings or water.
  }
  function rootOf(model) {
    if (model?.isObject3D) return model;
    return model?.group || model?.root || model?.mesh || model?.object || null;
  }
  function modelRoot(vehicle, color, style = 3, type = 'police') {
    let root;
    try { root = rootOf(vehicle ? makeVehicle(type, color) : makePerson(style)); } catch (_) { /* Factory fallback. */ }
    if (!root?.isObject3D) {
      root = new THREE.Group();
      const mesh = new THREE.Mesh(vehicle ? new THREE.BoxGeometry(1.9, 1, 3.8) : new THREE.CapsuleGeometry(.3, 1, 4, 8), material(color));
      mesh.userData.actionGeometry = true;
      mesh.position.y = vehicle ? .8 : 1; root.add(mesh);
    }
    const privateMaterials = [];
    if (vehicle) privateMaterials.push(root.children[0]?.material);
    root.traverse(o=> { if (o.userData.base || (!vehicle && o.userData.actionGeometry)) privateMaterials.push(o.material); });
    root.traverse(object => {
      if (!object.isMesh) return;
      object.castShadow = true;
      // Factory lamp vertex colors animate on a per-instance cloned geometry.
      if (vehicle && object.userData.base) object.userData.actionGeometry = true;
      // Clone, never recolor factory-shared materials (skin and wheels remain recognizable).
      const tint = m => {
        const copy = m.clone();
        if (!vehicle && /shirt|torso|jacket/i.test(object.name)) copy.color?.set(color);
        return copy;
      };
      object.material = Array.isArray(object.material) ? object.material.map(tint) : tint(object.material);
    });
    for (const entry of new Set(privateMaterials.filter(Boolean))) for (const m of Array.isArray(entry) ? entry : [entry]) m.dispose();
    if (vehicle) root.userData.paint = color => root.children[0]?.material?.color?.set(color);
    scene.add(root);
    return root;
  }
  function dispose(root) {
    if (!root) return;
    scene.remove(root);
    root.traverse(o => {
      if (o.material) for (const m of Array.isArray(o.material) ? o.material : [o.material]) m.dispose();
      // Model geometry may be shared by the factories; only action-owned FX dispose it.
      if (o.userData.actionGeometry) o.geometry?.dispose();
    });
  }
  function owned(mesh) { mesh.userData.actionGeometry = true; return mesh; }
  function person(kind, pos) {
    const color = kind === 'guard' ? 0xe6ab49 : kind === 'cop' ? 0x375acb : [0xee6f91, 0x54c9ac, 0xe8ae55, 0x8f89d9][Math.floor(random(0, 4))];
    const style = kind === 'guard' ? 21 : kind === 'cop' ? 22 : Math.floor(random(3, 21));
    const root = modelRoot(false, color, style); root.position.copy(pos);
    const entity = { id: nextId++, kind, root, pos: root.position, hp: kind === 'npc' ? 45 : kind === 'guard' ? 80 : 90,
      target: pos.clone(), flee: 0, wander: random(0, 3), attack: random(.8, 2.5), steer: Math.random() > .5 ? 1 : -1, blocked: 0, lost: 0, phase: random(0, 6) };
    entity.capsule = personCapsule(root); entity.stagger = 0; entity.impactLock = 0;
    if (kind === 'npc') people.push(entity); else units.push(entity);
    return entity;
  }
  function sidewalkPoint() {
    // Favor sidewalk strips outside building footprints, with a beach-side minority.
    for (let i = 0; i < 45; i++) {
      let x, z;
      if (solids.length && Math.random() < .82) {
        const s = solids[Math.floor(random(0, solids.length))], side = Math.floor(random(0, 4));
        x = s.x + (side < 2 ? (side === 0 ? -1 : 1) * (s.w / 2 + 2.1) : random(-s.w / 2, s.w / 2));
        z = s.z + (side >= 2 ? (side === 2 ? -1 : 1) * (s.d / 2 + 2.1) : random(-s.d / 2, s.d / 2));
      } else { x = random(-90, 90); z = random(-95, 95); }
      if (open(x, z)) return flat(x, z);
    }
    return safePoint(g.pos.x, g.pos.z, 8, 65);
  }
  for (let i = 0; i < 35; i++) {
    const p = i < 7 ? safePoint(-156, random(-110, 130), 0, 14) || sidewalkPoint() : sidewalkPoint();
    if (p) person('npc', p);
  }
  const originalResidents = new Set(people);

  function localRoads(x, z, radius = 220) {
    const query = world.roadsIn || world.atlas?.roadsIn || atlasRoadsIn;
    if (typeof query === 'function') {
      const roads = query(x-radius,z-radius,x+radius,z+radius) || [];
      const piers = roads.filter(r=>/pier/.test(r.kind || ''));
      const onPier = piers.some(r=>{
        const dx=r.bx-r.ax,dz=r.bz-r.az,len=dx*dx+dz*dz;
        const t=THREE.MathUtils.clamp(((x-r.ax)*dx+(z-r.az)*dz)/len,0,1);
        return Math.hypot(x-r.ax-t*dx,z-r.az-t*dz)<(r.width || 10)/2+3;
      });
      return onPier && water(x,z) ? piers : roads;
    }
    return [];
  }
  function flatPath(x, z, hint) {
    if (!open(x,z,.65,hint)) return null;
    const y = surface(x,z,hint);
    // Hiking paths tolerate the taller mountain's continuous grade. Water-mask
    // decks keep their strict ledge test; neither rule permits a cliff or sea path.
    const maxRise = water(x,z) ? 1.1 : 2.4;
    for (const [dx,dz] of [[2,0],[-2,0],[0,2],[0,-2]]) {
      if (!dry(x+dx,z+dz,y) || Math.abs(surface(x+dx,z+dz,y)-y) > maxRise) return null;
    }
    return new THREE.Vector3(x,y,z);
  }
  function populationPoint(x, z, roads, attempt) {
    if (roads.length) {
      const road = roads[attempt % roads.length], dx = road.bx-road.ax, dz = road.bz-road.az;
      const length = Math.hypot(dx,dz);
      if (length > 1) {
        const nearest = ((x-road.ax)*dx+(z-road.az)*dz)/(length*length);
        const t = THREE.MathUtils.clamp(nearest + random(-145,145)/length,.02,.98);
        const pier = /pier/.test(road.kind || '');
        // Bridges have ocean outside their pavement; keep walkers on the deck
        // shoulder rather than trying to populate an imaginary seaward sidewalk.
        const deck = pier || road.kind === 'bridge';
        const side = attempt % 2 ? 1 : -1, edge = (road.width || 10)/2 + (deck ? -1.35 : 1.35);
        const px = road.ax+dx*t+dz/length*edge*side, pz = road.az+dz*t-dx/length*edge*side;
        // Leave the pier's seaward boarding/taxi end clear; use the long deck,
        // not a crowd on the small landing or the steps down to the marina.
        if (pier && Math.hypot(px + 5210,pz - 1200) < 24) return null;
        const hint = (road.ay ?? groundAt(px,pz))*(1-t)+(road.by ?? groundAt(px,pz))*t;
        if (Math.hypot(px-x,pz-z) <= 175) {
          const p = flatPath(px,pz,hint);
          if (p) return { p, road, side };
        }
      }
    }
    if (roads.length && (attempt < 700 || roads.every(r=>/pier/.test(r.kind || '')))) return null;
    // No nearby road: safe, locally flat wilderness paths, never water or solids.
    const angle = attempt * 2.399963229728653, radius = 16 + (attempt % 23)*6;
    const p = flatPath(x+Math.sin(angle)*radius,z+Math.cos(angle)*radius);
    return p ? { p, road: null } : null;
  }
  function populationInfo(x = g.pos.x, z = g.pos.z) {
    let near = 0;
    for (const p of people) if ((p.pos.x-x)**2+(p.pos.z-z)**2 <= 40000) near++;
    const zone = zoneAt(x,z);
    return { count: people.length, near, nearCount: near,
      anchor: { ...populationAnchor }, zone, currentZone: zone, streamed: expeditionPopulation };
  }
  function populateAt(x, z) {
    if (![x,z].every(Number.isFinite)) return populationInfo();
    if (!streamed()) return populationInfo(x,z);
    expeditionPopulation = true;
    // Core residents remain physical and untouched while the player stays there.
    // Only the supplemental pool streams; at most 35 originals + 42 local walkers.
    const protectCore = inOriginalCore(x,z), recyclable = [], retained = [];
    let localCount = 0;
    for (const p of people) {
      const nearby = (p.pos.x-x)**2+(p.pos.z-z)**2 <= 32400;
      if (nearby || (protectCore && originalResidents.has(p))) retained.push(p);
      else recyclable.push(p);
      if (nearby) localCount++;
    }
    const roads = localRoads(x,z);
    const forward = g.aim?.();
    // Reuse standing meshes and IDs; a knocked person is never in this pool.
    for (let attempt = 0; attempt < 1600 && localCount < 42; attempt++) {
      const candidate = populationPoint(x,z,roads,attempt);
      if (!candidate || retained.some(p=>p.pos.distanceToSquared(candidate.p)<(/pier/.test(candidate.road?.kind || '') ? 9 : 2.25))) continue;
      if (attempt < 180 && forward?.isVector3 && (candidate.p.x-x)*forward.x+(candidate.p.z-z)*forward.z > 0) continue;
      const npc = recyclable.pop() || person('npc',candidate.p);
      npc.pos.copy(candidate.p); npc.target.copy(candidate.p); npc.wander = 0;
      npc.flee = 0; npc.blocked = 0; npc.road = candidate.road; npc.roadSide = candidate.side;
      npc.root.rotation.z = 0; retained.push(npc); localCount++;
    }
    for (const npc of recyclable) { const i = people.indexOf(npc); if(i>=0) people.splice(i,1); dispose(npc.root); }
    populationAnchor = { x,z,zone:zoneAt(x,z) };
    populationRescan = .25;
    return populationInfo(x,z);
  }
  // Fresh downtown and direct regional starts are dense before their first frame.
  if (streamed()) populateAt(g.pos.x,g.pos.z);
  function walkingTarget(npc) {
    if (expeditionPopulation && npc.road && npc.flee <= 0) {
      const road = npc.road, dx = road.bx-road.ax, dz = road.bz-road.az, length = Math.hypot(dx,dz);
      const direction = Math.random()<.5 ? -1 : 1, travel = random(5,18);
      const x = npc.pos.x+dx/length*travel*direction, z = npc.pos.z+dz/length*travel*direction;
      const p = flatPath(x,z,npc.pos.y); if(p) return p;
    }
    return safePoint(npc.pos.x,npc.pos.z,3,npc.flee>0?24:13,.65,npc.pos.y);
  }

  function steerMove(entity, destination, speed, dt, radius = .55) {
    const dx = destination.x - entity.pos.x, dz = destination.z - entity.pos.z;
    if (Math.hypot(dx, dz) < .2) return false;
    const base = Math.atan2(dx, dz), step = Math.min(speed * dt, Math.hypot(dx, dz));
    const turns = [0, .45 * entity.steer, .9 * entity.steer, 1.45 * entity.steer, -.75 * entity.steer, 2.1 * entity.steer];
    for (const turn of turns) {
      const angle = base + turn, x = entity.pos.x + Math.sin(angle) * step, z = entity.pos.z + Math.cos(angle) * step;
      const valid = (px,pz) => entity.kind === 'car' ? openCar(px,pz,angle+Math.PI,entity) : open(px,pz,radius,entity.pos.y) && Math.abs(surface(px,pz,entity.pos.y)-entity.pos.y)<1.1;
      if (!valid(x, z)) continue;
      // Verify the complete short movement segment, not just the end point.
      if (!valid((x + entity.pos.x) / 2, (z + entity.pos.z) / 2)) continue;
      entity.pos.set(x, surface(x,z,entity.pos.y), z); entity.root.rotation.y = angle + Math.PI;
      entity.blocked = 0; return true;
    }
    entity.blocked += dt;
    if (entity.blocked > 1.2) { entity.steer *= -1; entity.blocked = 0; }
    return false;
  }
  function addEffect(root, life, update) {
    if (effects.length >= 100) { const old = effects.shift(); dispose(old.root); }
    scene.add(root); effects.push({ root, life, total: life, update });
  }
  function tracer(a, b, color = 0xffe9a3) {
    const delta = new THREE.Vector3().subVectors(b, a), length = delta.length();
    if (length < .02) return;
    const beam = owned(new THREE.Mesh(new THREE.CylinderGeometry(.026, .012, length, 5), material(color, 2.5, .9)));
    beam.position.copy(a).addScaledVector(delta, .5); beam.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), delta.normalize());
    addEffect(beam, .13, (e, progress) => { e.root.material.opacity = 1 - progress; });
  }
  function burst(position, color = 0xffbf5b, big = false) {
    const root = new THREE.Group(); root.position.copy(position);
    const ring = owned(new THREE.Mesh(new THREE.TorusGeometry(1, .04, 6, 28), material(color, 2, .8)));
    ring.rotation.x = Math.PI / 2; root.add(ring);
    for (let i = 0; i < (big ? 14 : 6); i++) {
      const shard = owned(new THREE.Mesh(new THREE.OctahedronGeometry(big ? .22 : .08), material(i % 2 ? color : 0xfff5db, 1.8, .9)));
      shard.userData.velocity = new THREE.Vector3(random(-1, 1), random(.2, 1.5), random(-1, 1)).multiplyScalar(big ? 6 : 2);
      root.add(shard);
    }
    addEffect(root, big ? .85 : .42, (e, progress, dt) => {
      ring.scale.setScalar(1 + progress * (big ? 7 : 2));
      for (const child of root.children) {
        child.material.opacity = (1 - progress) * .85;
        if (child.userData.velocity) { child.position.addScaledVector(child.userData.velocity, dt); child.rotation.y += dt * 5; }
      }
    });
  }
  function raiseCrime(amount, minimum = 1) {
    const before = stars; heat = Math.min(55, heat + amount);
    const thresholds = [0, 1, 6, 13, 24, 38];
    let tier = minimum;
    for (let i = 1; i <= 5; i++) if (heat >= thresholds[i]) tier = Math.max(tier, i);
    stars = Math.max(stars, Math.min(5, tier)); hidden = 0; dirty();
    escapePeak = Math.max(escapePeak,stars);
    if (!before && stars) spawnCooldown = 0;
    if (stars > before && alertCooldown <= 0) { sound('alert'); notify(`通緝 ${stars} 星：離開視線、藏入街巷。`); alertCooldown = 3; }
  }
  function reportImpact(speed, playerSpeed = speed) {
    const tier = impactCrimeTier(speed,playerSpeed);
    if (!tier || g.hp<=0 || clock+1e-8<impactCrimeAt) return false;
    impactCrimeAt = clock + IMPACT_CRIME_COOLDOWN;
    raiseCrime(tier*3,Math.max(tier,Math.min(5,stars+1)));
    g.event?.('wantedImpact',{speed,playerSpeed,stars});
    return true;
  }
  function shopRobberyInfo(id) {
    const entry = shopRobberies[id];
    return { remaining: Math.max(0,(entry?.readyAt ?? 0)-clock), amount:entry?.amount ?? 0, count:entry?.count ?? 0 };
  }
  function robRegister(id) {
    const shop = SHOP_SITES.find(s=>s.id===id);
    if (!shop || g.shopInterior!==id || g.vehicle || g.hp<=0) return false;
    const p = shop.register, o = shop.origin;
    if (Math.hypot(g.pos.x-o.x-p.x,g.pos.z-o.z-p.z)>shop.registerReach || Math.abs(g.pos.y-o.y)>.6) return false;
    const info = shopRobberyInfo(id);
    if (info.remaining>0) { notify(`收銀機已清空　·　${Math.ceil(info.remaining)} 秒後補款。`); return true; }
    const amount = Math.floor(random(2000,5001));
    // Consume the register BEFORE callbacks. Reloading, repeating F, or changing
    // characters cannot duplicate the same payout or reset the bank mission.
    shopRobberies[id] = {readyAt:clock+SHOP_COOLDOWN,amount,count:Math.min(1000000,info.count+1)};
    raiseCrime(6,Math.max(2,Math.min(5,stars+1))); dirty();
    g.addCash?.(amount); sound('cash');
    g.event?.('shopRobbery',{id,amount,stars});
    notify(`${shop.name}　·　取得 $${amount.toLocaleString('en-US')}，通緝 ${stars} 星。`);
    return true;
  }
  function makeCash(pos, amount, id = null, body = null) {
    if (cash.length >= 32) { const old = cash.shift(); dispose(old.root); }
    const root = new THREE.Group(); root.position.copy(pos); root.position.y = surface(pos.x,pos.z,pos.y) + .55;
    root.visible = !body;
    const token = owned(new THREE.Mesh(new THREE.OctahedronGeometry(.3), material(0x67f5bd, 1.2))); root.add(token);
    const halo = owned(new THREE.Mesh(new THREE.TorusGeometry(.48, .025, 5, 20), material(0xb9ffe7, .8)));
    halo.rotation.x = Math.PI / 2; root.add(halo); scene.add(root);
    cash.push({ root, pos: root.position, amount, life: 60, id, body }); dirty();
  }
  function knock(entity, velocity = new THREE.Vector3(0, 3, -5)) {
    if (entity.dead) return null;
    entity.dead = true;
    const collection = entity.kind === 'npc' ? people : units;
    const index = collection.indexOf(entity); if (index !== -1) collection.splice(index, 1);
    if (entity.kind === 'npc') populationRescan = 0;
    const body = makeRagdoll(entity, velocity, open, bounds, surface);
    const glow = owned(new THREE.Mesh(new THREE.CircleGeometry(.85, 24), material(0xff2348, .7, .35)));
    glow.material.depthWrite = false;
    glow.rotation.x = -Math.PI / 2; glow.position.set(entity.pos.x, surface(entity.pos.x,entity.pos.z,entity.pos.y) + .045, entity.pos.z);
    scene.add(glow); body.glow = glow;
    if (ragdolls.length >= 32) retireBody(ragdolls.shift());
    ragdolls.push(body);
    const amount = Math.floor(random(50, 251)); entity.dropAmount = amount;
    makeCash(entity.pos, amount, entity.id, body);
    if (entity.kind === 'guard' && mission === 'guards' && !units.some(e => e.kind === 'guard')) {
      mission = 'vault'; hacks = 0; dirty(); sound('ok'); notify('保全挑戰完成。前往金庫，按 F 進行符號同步。');
    }
    dirty(); return body;
  }
  function retireBody(body) {
    for (const pickup of cash) if (pickup.body === body) pickup.body = null;
    dispose(body.root); dispose(body.glow);
  }
  const playerBlame = blame => blame === true || blame === 'player' || blame?.player === true || blame?.source === 'player';
  function personImpact(entity, damage, velocity, blame, source, speed, force = false) {
    if (entity.dead || !(entity.kind === 'npc' ? people : units).includes(entity)) return false;
    const blamed = playerBlame(blame);
    if (blamed && source==='vehicle') reportImpact(speed);
    if (blamed) raiseCrime(entity.kind === 'npc' ? 2.5 : 4, entity.kind === 'cop' ? 3 : entity.kind === 'npc' ? 1 : 2);
    entity.flee = 12;
    // AI incidents never call player damage or crime; combat HP remains meaningful.
    if (blamed) entity.hp -= damage;
    if (entity.kind === 'npc' || force || entity.hp <= 0) knock(entity, velocity);
    else {
      entity.stagger = .65; entity.impactLock = .35;
      const offset = velocity.clone().multiplyScalar(.035);
      if (open(entity.pos.x + offset.x, entity.pos.z + offset.z)) entity.pos.add(new THREE.Vector3(offset.x, 0, offset.z));
      burst(entity.pos.clone().add(new THREE.Vector3(0, 1, 0)), 0xa7d5ff);
    }
    g.event?.('personImpact', { id: entity.id, kind: entity.kind, source, speed, amount: entity.dropAmount || 0,
      x: entity.pos.x, z: entity.pos.z, velocity: { x: velocity.x, y: velocity.y, z: velocity.z } });
    return true;
  }
  function hit(entity, damage, velocity = new THREE.Vector3(0, 3, -5), blame = true, source = 'projectile') {
    if (entity.kind !== 'car') return personImpact(entity, damage, velocity, blame, source, velocity.length());
    if (entity.wreck) return false;
    if (playerBlame(blame)) raiseCrime(4, 3);
    // Hull is solver-owned and may have changed in traffic since the last shot.
    entity.hp = Math.max(0,entity.hull * 1.8 - damage); entity.hull = Math.max(0, entity.hp / 180 * 100);
    entity.vel.addScaledVector(velocity, .35); entity.crashLock = Math.max(entity.crashLock, .8);
    // A critically damaged hull is ignited on the traffic solver's next step.
    if (entity.hull <= 22 && playerBlame(blame)) entity.burnBlame = true;
    burst(entity.pos.clone().add(new THREE.Vector3(0, 1, 0)), entity.hull <= 22 ? 0xffa565 : 0xa7d5ff);
    dirty(); return true;
  }
  function vehicleSweep(v, prevPos, dt, blame = false) {
    if (!v?.pos || !prevPos || ![v.pos.x, v.pos.z, prevPos.x, prevPos.z].every(Number.isFinite)) return 0;
    const mesh = v.mesh || v.root, yaw = Number.isFinite(v.yaw) ? v.yaw : mesh?.rotation.y || 0;
    const lastYaw = Number.isFinite(v.prevYaw) ? v.prevYaw : vehicleHistory.get(v) ?? yaw;
    const angle = Math.atan2(Math.sin(yaw - lastYaw), Math.cos(yaw - lastYaw));
    vehicleHistory.set(v, yaw);
    const travel = new THREE.Vector3(v.pos.x - prevPos.x, 0, v.pos.z - prevPos.z);
    const seconds = Math.max(.001, Number(dt) || .016);
    const velocity = v.vel?.clone?.() || travel.clone().multiplyScalar(1 / seconds);
    if (![velocity.x, velocity.y, velocity.z].every(Number.isFinite)) return 0;
    const speed = Math.max(Math.hypot(velocity.x, velocity.z), travel.length() / seconds);
    const w = Math.max(.4, (v.width || mesh?.userData.width || 2.2) / 2), l = Math.max(.6, (v.length || mesh?.userData.length || 4.6) / 2);
    const segments = Math.max(1, Math.ceil(Math.abs(angle) / .08));
    let hits = 0;
    for (const entity of [...people, ...units]) {
      if (entity.dead) continue;
      if (Number(v.pos.y || 0) > entity.pos.y + entity.capsule.height || Number(v.pos.y || 0) + 1.8 < entity.pos.y) continue;
      let contact = null;
      for (let i = 0; i < segments; i++) {
        const a = new THREE.Vector3().copy(prevPos).addScaledVector(travel, i / segments);
        const b = new THREE.Vector3().copy(prevPos).addScaledVector(travel, (i + 1) / segments);
        // Small angular slices dilate by the maximum corner excursion; never tunnel while turning.
        const radius = entity.capsule.radius + Math.hypot(w,l) * Math.abs(angle) / segments / 2;
        const t = sweepPersonOBB(a,b,lastYaw + angle * (i + .5) / segments,w,l,entity.pos,radius);
        if (t !== null) { contact = (i + t) / segments; break; }
      }
      if (contact === null || speed < .25) continue;
      if (entity.impactLock > 0) {
        if (entity.kind === 'cop' && playerBlame(blame)) raiseCrime(0,3);
        continue;
      }
      const impulse = travel.lengthSq() > .001 ? travel.clone().normalize().multiplyScalar(speed * .7) : velocity.clone().multiplyScalar(.7);
      impulse.y = Math.min(9, 1.2 + speed * .15); impulse.clampLength(0, 48);
      const damage = speed >= 7 ? Math.max(entity.hp,speed*5) : speed*5;
      if (personImpact(entity, damage, impulse, blame, 'vehicle', speed, speed >= 7)) hits++;
    }
    return hits;
  }
  function blastAt(pos, radius = 7, power = 130, blame = false) {
    if (!pos || ![pos.x,pos.y,pos.z,radius,power].every(Number.isFinite) || radius <= 0 || power <= 0) return 0;
    let count = 0;
    // Motion/traffic owns all car explosion damage (including collisionCars()).
    for (const entity of [...people, ...units]) {
      const center = entity.pos.clone().add(new THREE.Vector3(0,1,0)), delta = center.clone().sub(pos), distance = delta.length();
      if (distance >= radius || !lineOfSight(pos,center)) continue;
      const strength = Math.max(.15,1 - distance / radius);
      if (delta.lengthSq() < .001) delta.set(0,1,.1);
      const velocity = delta.normalize().multiplyScalar(Math.min(38,power * .13) * strength); velocity.y = Math.max(3,velocity.y + 4);
      if (hit(entity,power * strength,velocity,blame,'explosion')) count++;
    }
    return count;
  }
  function frighten(origin) {
    for (const npc of people) if (dist(npc.pos, origin) < 55) {
      npc.flee = random(7, 13);
      const dx = npc.pos.x - origin.x, dz = npc.pos.z - origin.z, length = Math.hypot(dx, dz) || 1;
      npc.target.set(npc.pos.x + dx / length * 22, 0, npc.pos.z + dz / length * 22);
    }
  }
  function fire() {
    if (fireCooldown > 0 || g.hp <= 0) return false;
    const index = THREE.MathUtils.clamp(Math.floor(g.weapon || 0), 0, 5), weapon = weapons[index];
    if (index && !(g.ammo?.[index] > 0)) {
      fireCooldown = .35; notify(`${weapon.name}彈藥不足。`); return false;
    }
    if (index) g.ammo[index]--;
    fireCooldown = weapon.rate; dirty();
    const origin = g.pos.clone().add(new THREE.Vector3(0, 1.35, 0));
    const aim = g.aim?.();
    const direction = aim?.isVector3 && aim.lengthSq() > 1e-8 ? aim.clone().normalize() : new THREE.Vector3(0, 0, -1);
    const wallDistance = obstruction(origin, direction, weapon.range);
    let target = null, targetDistance = wallDistance;
    for (const entity of [...people, ...units, ...cars]) {
      if (entity.dead || entity.wreck) continue;
      let distance;
      if (entity.kind === 'car') {
        const c = Math.cos(entity.yaw), s = Math.sin(entity.yaw), delta = origin.clone().sub(entity.pos);
        const localOrigin = new THREE.Vector3(delta.x*c-delta.z*s,delta.y,delta.x*s+delta.z*c);
        const localDirection = new THREE.Vector3(direction.x*c-direction.z*s,direction.y,direction.x*s+direction.z*c);
        distance = rayBox(localOrigin,localDirection,{minX:-entity.width/2,maxX:entity.width/2,minZ:-entity.length/2,maxZ:entity.length/2,height:1.8},targetDistance);
      } else {
        distance = rayCapsule(origin,direction,entity.pos,entity.capsule,targetDistance);
        // Close melee keeps its original modest forgiveness; ranged aim gets only
        // four centimeters inside eight meters, never a broad distant aim cone.
        if (distance === null && origin.distanceTo(entity.pos) < (index ? 8 : weapon.range)) {
          distance = rayCapsule(origin,direction,entity.pos,{...entity.capsule,radius:entity.capsule.radius + (index ? .04 : .4)},targetDistance);
        }
      }
      if (distance !== null && distance < targetDistance - .001) { targetDistance = distance; target = entity; }
    }
    sound('shot');
    const endpoint = origin.clone().addScaledVector(direction, target ? targetDistance : wallDistance);
    if (index) { tracer(origin, endpoint, index === 5 ? 0xff8a67 : index === 4 ? 0xaadfff : 0xffe9a3); frighten(origin); raiseCrime(.45); }
    else burst(origin.clone().addScaledVector(direction, 1), 0xd4b9ff);
    const damage = weapon.damage * (g.hero === 2 && g.skill > 0 ? 2 : 1);
    if (index === 5) {
      burst(endpoint, 0xff985d, true); sound('boom');
      blastAt(endpoint.clone().addScaledVector(direction,-.04),7,damage,true);
      // Traffic owns fixtures and all cars; its fifth argument skips people,
      // who have already received exactly one local blast above.
      g.radialBlast?.(endpoint,7,damage,true,true);
    } else if (target) {
      const velocity = direction.clone().multiplyScalar(index ? Math.min(20,4 + damage * .09) : 5); velocity.y += index ? 3.5 : 2;
      hit(target, damage, velocity, true, index ? 'projectile' : 'melee'); sound('hit');
    } else if (index && wallDistance < weapon.range) burst(endpoint, 0xffd391);
    return true;
  }

  function policeCar(pos, roadblock = false, fib = false, spawnYaw) {
    if (cars.length >= POLICE_CAR_LIMIT) return;
    const root = modelRoot(true, fib ? 0x222b42 : 0xe5eced, 3, fib ? 'fib' : 'police'); root.position.copy(pos);
    const beacon = owned(new THREE.Mesh(new THREE.BoxGeometry(.85, .13, .3), material(0x61aaff, 2)));
    beacon.position.set(0, 1.65, 0); root.add(beacon);
    const car = { id: `pursuit-${String(nextCarId++).padStart(2,'0')}`, type: fib ? 'fib' : 'police', mesh: root, root, pos: root.position, kind: 'car',
      target: g.pos.clone(), roadblock, fib, beacon, hp: 180, hull: 100, burn: 0, wreck: false, crashLock: 0, spin: 0, vel: new THREE.Vector3(), yaw: 0,
      yawRate: 0, speed: 0, wreckAge: 0,
      width: root.userData.width || 2.2, length: root.userData.length || 4.7, steer: Math.random() > .5 ? 1 : -1, blocked: 0, age: 0 };
    root.rotation.y = Number.isFinite(spawnYaw) ? spawnYaw : roadblock ? Math.PI / 2 : random(0, Math.PI * 2);
    car.yaw = root.rotation.y;
    if (!openCar(car.pos.x,car.pos.z,car.yaw,car)) {
      dispose(root); return;
    }
    car.routeName = nearestRoad(pos.x,pos.z,pos.y)?.segment.route || '';
    car.path = []; car.pathIndex = 0; car.pathClock = 0;
    cars.push(car);
    for (let i = 0; i < (fib ? 2 : 1); i++) {
      if (units.filter(u => u.kind === 'cop').length >= POLICE_OFFICER_LIMIT) break;
      const p = safePoint(pos.x, pos.z, 2, 6,.55,pos.y); if (p) { const officer = person('cop', p); officer.fib = fib; officer.hp = fib ? 120 : 90; }
    }
    return car;
  }
  function makeHeli() {
    if (heli) return;
    const root = new THREE.Group();
    const hull = owned(new THREE.Mesh(new THREE.SphereGeometry(1, 12, 8), material(0x263451)));
    hull.scale.set(1.2, .8, 2); root.add(hull);
    const cockpit = owned(new THREE.Mesh(new THREE.SphereGeometry(.7, 10, 6), material(0x69deee, .5))); cockpit.position.z = -1.35; root.add(cockpit);
    const tail = owned(new THREE.Mesh(new THREE.BoxGeometry(.3, .3, 3.5), material(0x38496c))); tail.position.z = 2.8; root.add(tail);
    const rotor = owned(new THREE.Mesh(new THREE.BoxGeometry(7.8, .06, .2), material(0x92a7ba))); rotor.position.y = 1.1; root.add(rotor);
    const cone = owned(new THREE.Mesh(new THREE.ConeGeometry(5, 24, 24, 1, true), new THREE.MeshBasicMaterial({ color: 0xd7efff, transparent: true, opacity: .07, side: THREE.DoubleSide, depthWrite: false })));
    cone.position.y = -12; root.add(cone);
    const light = new THREE.SpotLight(0xc4eaff, 28, 65, .25, .8, 1); light.position.y = -1; root.add(light);
    const target = new THREE.Object3D(); scene.add(target); light.target = target;
    root.position.set(g.pos.x + 25, surface(g.pos.x,g.pos.z) + 27, g.pos.z + 20); scene.add(root);
    heli = { root, rotor, cone, light, target, age: 0 };
  }
  function removeHeli() { if (heli) { scene.remove(heli.target); dispose(heli.root); heli = null; } }
  function spawnPursuit() {
    if (stars <= 0 || cars.length >= POLICE_CAR_LIMIT) return;
    const anchor = SHOP_SITES.find(s=>s.id===g.shopInterior)?.exterior || g.pos;
    const candidates = [];
    for (const road of localRoads(anchor.x,anchor.z,120)) {
      const dx=road.bx-road.ax,dz=road.bz-road.az,length=Math.hypot(dx,dz);
      if (!(length>1) || (road.width||0)<7 || /pier|foot|runway/.test(road.kind||'')) continue;
      const projection=THREE.MathUtils.clamp(((anchor.x-road.ax)*dx+(anchor.z-road.az)*dz)/(length*length),0,1);
      for (const offset of [-80,-60,-40,40,60,80]) {
        const t=THREE.MathUtils.clamp(projection+offset/length,.04,.96);
        const x=road.ax+dx*t,z=road.az+dz*t,y=road.ay+(road.by-road.ay)*t;
        const distance=Math.hypot(x-anchor.x,z-anchor.z);
        if (distance<35 || distance>95 || Math.abs(y-anchor.y)>4) continue;
        const direction=((anchor.x-x)*dx+(anchor.z-z)*dz)>=0?1:-1;
        const lane=Math.min(3.6,road.width*.22);
        const pos=new THREE.Vector3(x-dz/length*lane*direction,y,z+dx/length*lane*direction);
        candidates.push({pos,yaw:Math.atan2(-dx*direction,-dz*direction),road,distance});
      }
    }
    const anchorRoute=nearestRoad(anchor.x,anchor.z,anchor.y)?.segment.route;
    candidates.sort((a,b)=>Number(b.road.route===anchorRoute)-Number(a.road.route===anchorRoute)||a.distance-b.distance);
    const ambient=g.nearbyCars?.() || [];
    for (const candidate of candidates) {
      if (cars.length>=POLICE_CAR_LIMIT) break;
      const {pos,yaw,road}=candidate;
      if ([...cars,...ambient,g.vehicle].filter(Boolean).some(c=>c.pos && Math.abs(c.pos.y-pos.y)<3 && dist(c.pos,pos)<9)) continue;
      const probe={pos,width:2.208,length:4.725};
      if (!openCar(pos.x,pos.z,yaw,probe) || !pavement(pos.x,pos.z,pos.y,probe.width/2+.15)) continue;
      const car=policeCar(pos,false,stars>=3 && !cars.some(c=>c.fib),yaw);
      if (car) {
        car.routeName=road.route; car.target.copy(anchor);
        g.event?.('policeSpawn',{id:car.id,x:pos.x,y:pos.y,z:pos.z,yaw,route:road.route});
      }
    }
  }
  function pavement(x,z,y,margin=1.25) {
    const road=nearestRoad(x,z,y);
    return !!road && Math.abs(road.y-y)<2 && road.distance<=road.segment.width/2-margin;
  }
  function chaseMove(car,dt) {
    car.pathClock-=dt;
    if (car.pathClock<=0) {
      car.path=routeBetween(car.pos,car.target); car.pathIndex=0; car.pathClock=1.25;
      while (car.pathIndex<car.path.length-1 && dist(car.pos,car.path[car.pathIndex])<4) car.pathIndex++;
    }
    while (car.pathIndex<car.path.length-1 && dist(car.pos,car.path[car.pathIndex])<2.5) car.pathIndex++;
    // Legacy pursuit saves may start off the asphalt. Return only through a
    // clear, dry, same-height corridor; do not teleport or consume another slot.
    const road=nearestRoad(car.pos.x,car.pos.z,car.pos.y);
    if(road&&road.distance<=road.segment.width/2-car.width/2&&Math.abs(road.y-car.pos.y)<1)car.routeName=road.segment.route;
    const returning=!pavement(car.pos.x,car.pos.z,car.pos.y,car.width/2+.15);
    const goal=returning && road && road.distance<35 && Math.abs(road.y-car.pos.y)<2 ? road : car.path[car.pathIndex];
    if (!goal || dist(car.pos,goal)<(returning?.2:3)) return false;
    const stoppingDistance=g.vehicle?12:7;
    const approach=returning?Infinity:Math.max(0,dist(car.pos,car.target)-stoppingDistance);
    if(approach<.05)return false;
    const dx=goal.x-car.pos.x,dz=goal.z-car.pos.z,distance=Math.hypot(dx,dz);
    const yaw=Math.atan2(-dx,-dz),speed=car.routeName==='ring'?38+stars*5:18+stars*2;
    const travel=Math.min(speed*dt,distance,approach),steps=Math.max(1,Math.ceil(travel/.4));
    let moving=false;
    for (let i=0;i<steps;i++) {
      const x=car.pos.x+dx/distance*travel/steps,z=car.pos.z+dz/distance*travel/steps;
      const y=surface(x,z,car.pos.y);
      if(cars.some(other=>other!==car&&Math.abs(other.pos.y-y)<3&&Math.hypot(other.pos.x-x,other.pos.z-z)<6))break;
      const next=returning ? nearestRoad(x,z,y) : null;
      const returningSafely=returning && next && Math.abs(next.y-y)<2 && next.distance<road.distance && dist(car.pos,goal)<35;
      if (Math.abs(y-car.pos.y)>1.1 || (!pavement(x,z,y,car.width/2+.15) && !returningSafely) || !openCar(x,z,yaw,car)) break;
      car.pos.set(x,y,z); car.root.rotation.y=yaw; moving=true;
    }
    return moving;
  }
  function clearPursuit() {
    for (let i = units.length - 1; i >= 0; i--) if (units[i].kind === 'cop') { dispose(units[i].root); units.splice(i, 1); }
    for (const car of cars) dispose(car.root); cars.length = 0; removeHeli();
  }
  function clearGuards() {
    for (let i = units.length - 1; i >= 0; i--) if (units[i].kind === 'guard') { dispose(units[i].root); units.splice(i, 1); }
    guardSetup = false;
  }
  function setupGuards(saved) {
    if (guardSetup) return;
    guardSetup = true;
    const defaults = [{ x: bank.x - 4, z: bank.z - 3 }, { x: bank.x + 5, z: bank.z + 3 },
      { x: vault.x - 6, z: vault.z + 5 }, { x: vault.x + 3, z: vault.z + 4 }];
    const positions = Array.isArray(saved) ? saved : defaults;
    for (const data of positions.slice(0, 4)) {
      const position = open(data.x, data.z) ? flat(data.x, data.z) : safePoint(data.x, data.z, 1, 10);
      if (position) { const guard = person('guard', position); guard.hp = Number.isFinite(data.hp) ? Math.max(1, data.hp) : 80; }
    }
    if (!units.some(u => u.kind === 'guard')) { mission = 'vault'; hacks = 0; dirty(); }
  }
  function syncBag() {
    if (mission !== 'bag') { if (lootBag) { dispose(lootBag); lootBag = null; } return; }
    if (lootBag) return;
    lootBag = new THREE.Group(); lootBag.position.set(bagPlace.x, .65, bagPlace.z);
    const bag = owned(new THREE.Mesh(new THREE.BoxGeometry(.85, .7, .5), material(0x2c4352))); lootBag.add(bag);
    const handle = owned(new THREE.Mesh(new THREE.TorusGeometry(.22, .035, 6, 12, Math.PI), material(0xe9bb66))); handle.position.y = .4; lootBag.add(handle);
    const aura = owned(new THREE.Mesh(new THREE.TorusGeometry(1, .045, 6, 30), material(0x76ffbd, 1.2))); aura.rotation.x = Math.PI / 2; aura.position.y = -.45; lootBag.add(aura);
    scene.add(lootBag);
  }
  function collectBag() {
    if (mission !== 'bag' || g.vehicle || dist(g.pos, bagPlace) > 3) return false;
    mission = 'escape'; stars = 5; heat = 40; hidden = 0; seen = true; spawnCooldown = .2;
    escapePeak = 5;
    syncBag(); dirty(); sound('cash'); sound('alert'); notify('取得虛構戰利品！甩開五星通緝，安全後獲得 $500,000。'); return true;
  }
  function startHeist() {
    mission = 'guards'; hacks = 0; paid = false; clearGuards(); setupGuards();
    raiseCrime(7, 2); dirty(); notify('銀行挑戰開始：擊倒四名卡通保全，再前往金庫。');
  }
  function interact() {
    if (g.hp <= 0 || g.vehicle) return false;
    if (mission === 'ready' && dist(g.pos, bank) < 5) { startHeist(); return true; }
    if (mission === 'guards' && dist(g.pos, bank) < 8) { notify(`尚有 ${units.filter(u => u.kind === 'guard').length} 名保全。`); return true; }
    if (mission === 'vault' && dist(g.pos, vault) < 4) {
      if (hackCooldown > 0) return true;
      const current = Math.floor(clock / .95) % 4;
      if (current === hackSequence[hacks]) {
        hacks++; hackCooldown = .35; sound('ok'); dirty();
        if (hacks >= 4) { mission = 'bag'; syncBag(); notify('金庫同步完成！前往綠色光環拾取戰利品。'); }
        else notify(`同步 ${hacks}/4；下一個符號 ${symbols[hackSequence[hacks]]}，出現時按 F。`);
      } else { hacks = 0; hackCooldown = .6; dirty(); sound('alert'); notify('符號未同步：重新從 ◆ 開始。'); }
      return true;
    }
    if (collectBag()) return true;
    return false;
  }
  function goal() {
    switch (mission) {
      case 'guards': return `擊倒銀行保全（剩餘 ${units.filter(u => u.kind === 'guard').length} 名）`;
      case 'vault': return `金庫同步 ${hacks}/4：目前 ${symbols[Math.floor(clock / .95) % 4]}，等待 ${symbols[hackSequence[Math.min(hacks, 3)]]} 時按 F`;
      case 'bag': return '前往綠色光環，按 F 拾取戰利品';
      case 'escape': return '甩開五星通緝：連續避開警察視線 15 秒即可解除';
      case 'done': return '銀行挑戰完成：$500,000 已入帳';
      default: return '徒步前往 H 銀行標記，開始銀行挑戰';
    }
  }
  function state() {
    return { terrainVersion:13, stars, hidden, seen, mission, goal: goal(), guardLeft: units.filter(u => u.kind === 'guard').length,
      hacks, hackSymbol: symbols[Math.floor(clock / .95) % 4], hackTarget: symbols[hackSequence[Math.min(hacks, 3)]],
      hackTime: .95 - clock % .95, hackTotal: 4, heat, paid, clock,
      wantedRevision:1, escapePeak, escapeCount, lastEscapeReward, policeCarLimit:POLICE_CAR_LIMIT,
      shopRobberies:Object.fromEntries(Object.entries(shopRobberies).map(([id,entry])=>[id,{...entry}])),
      guards: units.filter(u => u.kind === 'guard').map(u => ({ x: u.pos.x, y:u.pos.y, z: u.pos.z, hp: u.hp })),
      pickups: cash.map(c => ({ x: c.pos.x, y:surface(c.pos.x,c.pos.z,c.pos.y), z: c.pos.z, amount: c.amount, life: c.life, id: c.id })),
      wanted: units.filter(u => u.kind === 'cop').map(u => ({ x: u.pos.x, y:u.pos.y, z: u.pos.z, hp: u.hp, fib: !!u.fib })),
      policeCars: cars.map(c => ({ id: c.id, x: c.pos.x, y: c.pos.y, z: c.pos.z, target:c.target.toArray(), roadblock: c.roadblock, fib: c.fib,
        yaw: c.yaw, vel: c.vel.toArray(), hull: c.hull, hp: c.hp, burn: c.burn, burnBlame: !!c.burnBlame, wreck: c.wreck,
        crashLock: c.crashLock, yawRate: c.yawRate, spin: c.spin, age: c.age, wreckAge: c.wreckAge })),
      policeAir:heli ? {pos:heli.root.position.toArray(),target:heli.target.position.toArray(),age:heli.age} : null,
    };
  }
  function radar() {
    return [...units.map(u => ({ x: u.pos.x, z: u.pos.z, kind: u.kind === 'guard' ? 'guard' : 'cop' })),
      ...cars.map(c => ({ x: c.pos.x, z: c.pos.z, kind: 'cop' })),
      ...cash.map(c => ({ x: c.pos.x, z: c.pos.z, kind: 'cash' }))];
  }
  function restore(data) {
    if (!data || typeof data !== 'object') return;
    clearPursuit(); clearGuards();
    for (const body of ragdolls) retireBody(body); ragdolls.length = 0;
    for (const item of cash) dispose(item.root); cash.length = 0;
    const valid = ['ready', 'guards', 'vault', 'bag', 'escape', 'done'];
    mission = valid.includes(data.mission) ? data.mission : 'ready';
    stars = THREE.MathUtils.clamp(Math.floor(Number(data.stars) || 0), 0, 5);
    hidden = THREE.MathUtils.clamp(Number(data.hidden) || 0, 0, 14.999);
    heat = THREE.MathUtils.clamp(Number(data.heat) || [0, 1, 6, 13, 24, 38][stars], 0, 55);
    seen = !!data.seen && stars > 0; hacks = THREE.MathUtils.clamp(Math.floor(Number(data.hacks) || 0), 0, 4);
    clock = Math.max(0, Number(data.clock) || 0); paid = mission === 'done' || !!data.paid;
    const bounded = (value,max) => Number.isFinite(value) ? THREE.MathUtils.clamp(Math.floor(value),0,max) : 0;
    escapePeak = stars ? Math.max(stars,bounded(data.escapePeak,5)) : 0;
    escapeCount = bounded(data.escapeCount,1000000); lastEscapeReward = bounded(data.lastEscapeReward,2500); impactCrimeAt = -Infinity;
    if (paid && mission === 'escape') mission = 'done';
    for (const id of Object.keys(shopRobberies)) delete shopRobberies[id];
    for (const {id} of SHOP_SITES) {
      const entry = data.shopRobberies?.[id];
      if (!entry || !Number.isFinite(entry.readyAt) || !Number.isFinite(entry.amount) || !Number.isFinite(entry.count)) continue;
      shopRobberies[id] = {readyAt:THREE.MathUtils.clamp(entry.readyAt,0,clock+SHOP_COOLDOWN),
        amount:THREE.MathUtils.clamp(Math.floor(entry.amount),2000,5000),count:THREE.MathUtils.clamp(Math.floor(entry.count),1,1000000)};
    }
    if (mission === 'vault' && hacks >= 4) mission = 'bag';
    if (mission === 'guards') setupGuards(Array.isArray(data.guards) ? data.guards.filter(p => Number.isFinite(p.x) && Number.isFinite(p.z)) : null);
    for (const item of (Array.isArray(data.pickups) ? data.pickups : []).slice(0, 32)) {
      if (!Number.isFinite(item.x) || !Number.isFinite(item.z) || Math.abs(item.x)>bounds || Math.abs(item.z)>bounds || !(item.amount > 0)) continue;
      makeCash(flat(item.x, item.z, item.y), Math.min(1000, Math.floor(item.amount)), item.id ?? null);
      cash[cash.length - 1].life = THREE.MathUtils.clamp(Number(item.life) || 60, 1, 60);
    }
    // Rebuild finite saved cars, including destroyed bodies. Legacy saves receive
    // sensible defaults; reconstructing a car never duplicates its saved squad.
    for (const item of (Array.isArray(data.policeCars) ? data.policeCars : []).slice(0, POLICE_CAR_LIMIT)) {
        if (!stars && !item.wreck) continue;
        if (!Number.isFinite(item.x) || !Number.isFinite(item.z) || !open(item.x, item.z, 1.3, item.y)) continue;
        const before = units.length; const car = policeCar(flat(item.x, item.z, item.y), false, !!item.fib, item.yaw);
        for (let i = units.length - 1; i >= before; i--) { dispose(units[i].root); units.splice(i, 1); }
        if (!car) continue;
        if (typeof item.id === 'string' && /^pursuit-\d+$/.test(item.id) && !cars.some(c => c !== car && c.id === item.id)) {
          car.id = item.id; nextCarId = Math.max(nextCarId, Number(item.id.slice(8)) + 1);
        }
        const number = (v, fallback, lo, hi) => THREE.MathUtils.clamp(Number.isFinite(v) ? v : fallback,lo,hi);
        car.pos.y = number(item.y,surface(item.x,item.z),-1000,4000); car.yaw = number(item.yaw,car.yaw,-100,100); car.root.rotation.y = car.yaw;
        const target=item.target;
        if (Array.isArray(target) && target.length===3 && target.every(Number.isFinite) && Math.abs(target[0])<=bounds && Math.abs(target[2])<=bounds && target[1]>=-1000 && target[1]<=4000) car.target.fromArray(target);
        else if (!seen) car.target.copy(car.pos);
        if (Array.isArray(item.vel) && item.vel.length === 3 && item.vel.every(Number.isFinite)) car.vel.fromArray(item.vel).clampLength(0,100);
        car.hull = number(item.hull,100,0,100); car.hp = number(item.hp,car.hull * 1.8,0,180);
        car.wreck = !!item.wreck; car.burnBlame = !!item.burnBlame; if (car.wreck) { car.hull = 0; car.hp = 0; }
        car.burn = number(item.burn,0,0,20); car.crashLock = number(item.crashLock,0,0,5);
        car.yawRate = number(item.yawRate,0,-8,8); car.spin = number(item.spin,0,-8,8);
        car.age = number(item.age,0,0,1000); car.wreckAge = number(item.wreckAge,0,0,1000);
    }
    if (stars > 0) {
      for (const item of (Array.isArray(data.wanted) ? data.wanted : []).slice(0, POLICE_OFFICER_LIMIT)) {
        if (!Number.isFinite(item.x) || !Number.isFinite(item.z) || !open(item.x, item.z, .55, item.y)) continue;
        const cop = person('cop', flat(item.x, item.z, item.y)); cop.hp = Math.max(1, Math.min(120, Number(item.hp) || 90)); cop.fib = !!item.fib;
      }
      const air=data.policeAir;
      const validAirPoint=p=>Array.isArray(p)&&p.length===3&&p.every(Number.isFinite)&&Math.abs(p[0])<=bounds&&Math.abs(p[2])<=bounds&&p[1]>=-1000&&p[1]<=4000;
      if (stars>=4 && validAirPoint(air?.pos) && validAirPoint(air?.target)) {
        makeHeli(); heli.root.position.fromArray(air.pos); heli.target.position.fromArray(air.target);
        heli.age=Math.max(!seen&&hidden>0?3:0,Number.isFinite(air.age)?air.age:0);
      } else if (stars>=4 && (seen || hidden<.1)) makeHeli();
    }
    syncBag(); fireCooldown = 0; hackCooldown = .4; spawnCooldown = 3; savePending = false;
  }
  function resetOnDown() {
    stars = 0; heat = 0; hidden = 0; seen = false; clearPursuit(); clearGuards();
    escapePeak = 0;
    if (mission !== 'done') { mission = 'ready'; hacks = 0; paid = false; }
    syncBag(); fireCooldown = 0; spawnCooldown = 3; dirty();
  }
  function tick(dt) {
    clock += dt; fireCooldown = Math.max(0, fireCooldown - dt); hackCooldown = Math.max(0, hackCooldown - dt);
    spawnCooldown -= dt; alertCooldown = Math.max(0, alertCooldown - dt);
    npcCooldown -= dt;
    populationRescan -= dt;
    if (streamed() && (populationRescan <= 0 || (g.pos.x-populationAnchor.x)**2+(g.pos.z-populationAnchor.z)**2 > 3025)) {
      const info = populationInfo();
      if (info.near < 35 || Math.hypot(g.pos.x-populationAnchor.x,g.pos.z-populationAnchor.z)>55 || info.zone!==populationAnchor.zone) populateAt(g.pos.x,g.pos.z);
      populationRescan = .25;
    }
    if (!expeditionPopulation && people.length < 35 && npcCooldown <= 0) {
      const p = sidewalkPoint();
      if (p && dist(p, g.pos) > 25) person('npc', p);
      npcCooldown = 6;
    }
    const playerEye = g.pos.clone().add(new THREE.Vector3(0, g.vehicle ? 1.65 : 1.3, 0));
    seen = false;
    for (const npc of [...people]) {
      if (npc.dead) continue;
      if (!people.includes(npc)) continue;
      npc.impactLock = Math.max(0,npc.impactLock-dt); npc.stagger = Math.max(0,npc.stagger-dt);
      npc.flee = Math.max(0, npc.flee - dt); npc.wander -= dt;
      if (npc.wander <= 0 || dist(npc.pos, npc.target) < 1) {
        const p = walkingTarget(npc);
        if (p) npc.target.copy(p); npc.wander = random(3, 7);
      }
      const moving = steerMove(npc, npc.target, npc.flee > 0 ? 5.5 : 1.25, dt);
      npc.root.rotation.z = moving ? Math.sin(clock * (npc.flee > 0 ? 13 : 7) + npc.phase) * .035 : 0;
      npc.root.userData.animate?.(clock * (npc.flee > 0 ? 13 : 7) + npc.phase, moving ? npc.flee > 0 ? 1.3 : .6 : 0);
    }
    for (const unit of [...units]) {
      if (unit.dead) continue;
      if (!units.includes(unit)) continue;
      unit.impactLock = Math.max(0,unit.impactLock-dt); unit.stagger = Math.max(0,unit.stagger-dt);
      const distance = dist(unit.pos, g.pos), eye = unit.pos.clone().add(new THREE.Vector3(0, 1.4, 0));
      const canSee = !g.shopInterior && distance < (unit.kind === 'guard' ? 35 : 52 + stars * 3) && lineOfSight(eye, playerEye);
      if (canSee) { if (stars > 0 && unit.kind==='cop') seen = true; unit.target.copy(g.pos); unit.lost = 0; }
      else { unit.lost += dt; if (dist(unit.pos, unit.target) < 2 && unit.lost > 2) { const p = safePoint(unit.pos.x, unit.pos.z, 3, 12); if (p) unit.target.copy(p); } }
      const chasing = unit.kind === 'guard' ? mission === 'guards' : stars > 0;
      const moving = unit.stagger <= 0 && chasing && distance > (canSee ? 8 : 1) && steerMove(unit, unit.target, unit.kind === 'guard' ? 2.6 : unit.fib ? 4.4 : 3.8, dt);
      unit.root.userData.animate?.(clock * 10 + unit.phase, moving ? .9 : 0);
      unit.attack -= dt;
      if (unit.stagger <= 0 && chasing && canSee && distance < (unit.kind === 'guard' ? 25 : 37) && unit.attack <= 0 && g.hp > 0) {
        unit.attack = random(1.45, 2.7) / (1 + stars * .06);
        const hitChance = distance < 10 ? .65 : .32;
        const endpoint = playerEye.clone().add(new THREE.Vector3(random(-.6, .6), random(-.3, .3), random(-.6, .6)));
        tracer(eye, endpoint, unit.kind === 'guard' ? 0xffcc77 : 0x75bcff);
        if (Math.random() < hitChance) { g.damage?.(unit.kind === 'guard' ? 5 : unit.fib ? 8 : 6); sound('hit'); }
      }
      // Far-away squads are retired, not teleported onto the player.
      if (unit.kind === 'cop' && distance > 115) {
        const index = units.indexOf(unit);
        if (index !== -1) { dispose(unit.root); units.splice(index, 1); }
      }
    }
    for (const car of [...cars]) {
      if (!cars.includes(car)) continue;
      car.age += dt; if (car.wreck) car.wreckAge += dt;
      car.hp = THREE.MathUtils.clamp(car.hull,0,100)*1.8;
      car.beacon.material.color.set(Math.sin(clock * 12) > 0 ? 0xff4d77 : 0x4d99ff);
      const distance = dist(car.pos, g.pos);
      const canSee = !g.shopInterior && !car.wreck && stars > 0 && distance < (car.routeName==='ring'?140:65) && lineOfSight(car.pos.clone().add(new THREE.Vector3(0, 1.5, 0)), playerEye);
      if (canSee) { seen = true; car.target.copy(g.pos); }
      const previous = car.pos.clone(); car.prevYaw = car.yaw;
      // Solver impulses survive intact until their lock expires. Roadblocks are
      // actual dynamic cars, not pinned obstacles: pushed roadblocks coast too.
      if (car.crashLock > 0 || car.wreck || car.roadblock) {
        const desiredYaw = car.yaw + (car.yawRate + car.spin) * dt;
        if (openCar(car.pos.x,car.pos.z,desiredYaw,car)) car.yaw = desiredYaw;
        else { car.yawRate *= -.2; car.spin *= -.2; }
        car.yawRate *= Math.exp(-2 * dt); car.spin *= Math.exp(-2 * dt);
        car.vel.clampLength(0,100); car.vel.y -= 18 * dt;
        const steps = Math.max(1,Math.ceil(car.vel.length()*dt/.25));
        for (let k = 0; k < steps; k++) {
          for (const axis of ['x','z']) {
            const old = car.pos[axis]; car.pos[axis] += car.vel[axis]*dt/steps;
            if (!openCar(car.pos.x,car.pos.z,car.yaw,car)) { car.pos[axis] = old; car.vel[axis] *= -.2; }
          }
          const floor = surface(car.pos.x,car.pos.z,car.pos.y);
          car.pos.y = Math.max(floor,car.pos.y + car.vel.y*dt/steps);
          if (car.pos.y <= floor) car.vel.y = 0;
        }
        car.vel.x *= Math.exp(-1.1*dt); car.vel.z *= Math.exp(-1.1*dt);
      } else {
        const moving = stars>0 && chaseMove(car,dt);
        car.vel.copy(car.pos).sub(previous).multiplyScalar(1/dt);
        if (moving) car.yaw = car.root.rotation.y;
      }
      car.crashLock = Math.max(0,car.crashLock-dt);
      car.root.rotation.y = car.yaw;
      car.speed = -Math.sin(car.yaw)*car.vel.x - Math.cos(car.yaw)*car.vel.z;
      car.root.userData.animate?.(clock,car.speed);
      // The common traffic solver sweeps people and ticks the fuse once per step.
      if (distance > (car.routeName==='ring'?650:250) || (car.age > 90 && distance > 45)) {
        const index = cars.indexOf(car); if (index !== -1) { dispose(car.root); cars.splice(index,1); }
      }
    }
    for (let i = ragdolls.length-1; i >= 0; i--) {
      const body = ragdolls[i]; body.step(dt);
      body.glow.position.set(body.root.position.x,surface(body.root.position.x,body.root.position.z,body.root.position.y) + .045,body.root.position.z);
      if (body.age > 45) { retireBody(body); ragdolls.splice(i,1); }
    }
    // FIB cars share the two-body budget; existing high-star air gameplay remains.
    if (stars >= 4) { if (seen || hidden<.1) makeHeli(); } else removeHeli();
    if (heli) {
      heli.age += dt; heli.rotor.rotation.y += dt * 32;
      // Searchlight visits the last reported neighborhood, not an omniscient player lock.
      if (seen || heli.age < 3) heli.target.position.copy(g.pos);
      const center = heli.target.position;
      const altitude = surface(center.x,center.z) + 27;
      const desired = new THREE.Vector3(center.x + Math.sin(clock * .17) * 18, altitude, center.z + Math.cos(clock * .17) * 18);
      heli.root.position.lerp(desired, 1 - Math.exp(-dt * .65));
      heli.root.lookAt(center.x, altitude, center.z); heli.cone.visible = true;
      const helicopterEye = heli.root.position.clone();
      // Narrow moving searchlight and buildings permit fair hiding, even at five stars.
      const spot = flat(center.x + Math.sin(clock * .65) * 9, center.z + Math.cos(clock * .49) * 9);
      if (!g.shopInterior && dist(g.pos, spot) < 9 && lineOfSight(helicopterEye, playerEye)) seen = true;
      heli.target.position.y = surface(center.x,center.z);
    }
    if (stars > 0) {
      hidden = seen ? 0 : hidden + dt;
      if (!g.deferWantedSettlement) settleWanted();
      if (stars>0 && spawnCooldown <= 0) {
        // Do not spawn a fresh pursuer during a successful concealment streak.
        if (seen || hidden < 4) spawnPursuit();
        spawnCooldown = Math.max(5, 12 - stars);
      }
    } else { seen = false; hidden = 0; }
    for (let i = cash.length - 1; i >= 0; i--) {
      const c = cash[i]; c.life -= dt; c.root.rotation.y += dt * 1.6;
      if (c.body) { c.pos.x = c.body.root.position.x; c.pos.z = c.body.root.position.z; }
      const floor = surface(c.pos.x,c.pos.z,c.body?.root.position.y ?? c.pos.y);
      c.root.position.y = floor + .6 + Math.sin(clock * 3 + i) * .13;
      const landed = !c.body || c.body.sleeping || (c.body.age > .7 && c.body.root.position.y < floor + .4);
      c.root.visible = landed;
      if (landed && dist(c.pos, g.pos) < 2.3 && g.hp > 0 && Math.abs(g.pos.y-c.pos.y) < 3) {
        dispose(c.root); cash.splice(i, 1); dirty(); g.addCash?.(c.amount); sound('cash');
        g.event?.('cashPickup',{amount:c.amount,id:c.id,x:c.pos.x,z:c.pos.z});
      }
      else if (c.life <= 0) { dispose(c.root); cash.splice(i, 1); dirty(); }
    }
    if (lootBag) { lootBag.rotation.y = Math.sin(clock) * .15; lootBag.position.y = .65 + Math.sin(clock * 2) * .12; }
    if (g.hp > 0 && !g.vehicle) {
      if (mission === 'ready' && dist(g.pos, bank) < 4.5) startHeist();
      if (mission === 'bag' && dist(g.pos, bagPlace) < 2) collectBag();
    }
    if (!g.deferWantedSettlement) payBankEscape();
  }
  function settleWanted() {
    if (!stars || seen || hidden+1e-8<ESCAPE_SECONDS || g.hp<=0) return;
    const peak=Math.max(stars,escapePeak),reward=mission==='escape'?0:escapeCash(peak);
    stars=0;heat=0;hidden=0;seen=false;escapePeak=0;
    escapeCount=Math.min(1000000,escapeCount+1);lastEscapeReward=reward;
    clearPursuit();dirty();
    if(reward){g.addCash?.(reward);sound('cash');}
    g.event?.('wantedEscape',{peakStars:peak,reward,count:escapeCount});
    notify(reward?`已擺脫通緝！脫逃獎勵 $${reward.toLocaleString('en-US')}。`:'已擺脫通緝。');
  }
  function payBankEscape() {
    if (mission === 'escape' && stars === 0 && g.hp > 0 && !paid) {
      // Set all flags before external callbacks: state()/save() cannot re-enter payout.
      paid = true; mission = 'done'; dirty(); g.addCash?.(500000); sound('cash');
      notify('銀行挑戰成功！$500,000 已入帳。');
    }
  }
  function finishFrame() {
    // Main calls this after the unchanged traffic/debris solvers, so a crime or
    // death in the same fixed step cancels an otherwise-ready escape reward.
    settleWanted();payBankEscape();flushSave();
  }
  function flushSave() {
    if(savePending&&!saving){savePending=false;saving=true;try{g.save?.();}finally{saving=false;}}
  }
  function update(dt, simDt, t) {
    const visualDt = THREE.MathUtils.clamp(Number(dt) || 0, 0, .25);
    let remaining = THREE.MathUtils.clamp(Number(simDt ?? dt) || 0, 0, .3);
    while (remaining > 1e-6) { const step = Math.min(.05, remaining); tick(step); remaining -= step; }
    for (let i = effects.length - 1; i >= 0; i--) {
      const e = effects[i]; e.life -= visualDt; e.update?.(e, 1 - Math.max(0, e.life) / e.total, visualDt);
      if (e.life <= 0) { dispose(e.root); effects.splice(i, 1); }
    }
    // Deferred persistence avoids callback recursion from fire/interact/restore.
    if(!g.deferWantedSettlement)flushSave();
  }
  function diagnostics() {
    return { stars,hidden,seen,escapePeak,escapeCount,lastEscapeReward,policeCarLimit:POLICE_CAR_LIMIT,mission,shopRobberies:state().shopRobberies,population: populationInfo(), people: [...people,...units].filter(e=>!e.dead).map(e=>({id:e.id,kind:e.kind,x:e.pos.x,y:e.pos.y,z:e.pos.z,hp:e.hp,capsule:{...e.capsule}})),
      ragdolls: ragdolls.map(b=>({id:b.id,kind:b.kind,x:b.root.position.x,y:b.root.position.y,z:b.root.position.z,sleeping:b.sleeping,age:b.age,
        joints:b.nodes.map(n=>({x:n.p.x,y:n.p.y,z:n.p.z})),constraints:b.constraints.length})),
      cash: cash.map(c=>({id:c.id,amount:c.amount,x:c.pos.x,y:c.pos.y,z:c.pos.z,available:c.root.visible})),
      cars: cars.map(c=>({id:c.id,type:c.type,route:c.routeName,yaw:c.yaw,speed:c.speed,x:c.pos.x,y:c.pos.y,z:c.pos.z,vel:c.vel.toArray(),hull:c.hull,wreck:c.wreck,crashLock:c.crashLock})), effects:effects.length };
  }
  return { update, finishFrame, fire, interact, radar, state, restore, resetOnDown, robRegister, shopRobberyInfo, reportImpact, vehicleSweep, blastAt, collisionCars:()=>cars, diagnostics, populationInfo, populateAt };
}

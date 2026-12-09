import * as THREE from 'three';
import { makePerson, makeVehicle } from './models.js';

// Fictional, non-graphic arcade simulation. All timers use simDt except visual FX.
export function makeAction(scene, world, g) {
  const people = [], units = [], cars = [], cash = [], effects = [];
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
  let fireCooldown = 0, spawnCooldown = 2, savePending = false, saving = false;
  let mission = 'ready', hacks = 0, paid = false, hackCooldown = 0;
  let heli = null, lootBag = null, alertCooldown = 0, nextId = 1;
  let guardSetup = false;
  let npcCooldown = 6;
  const hackSequence = [2, 0, 3, 1], symbols = ['●', '▲', '◆', '■'];
  const random = (a, b) => a + Math.random() * (b - a);
  const dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
  const flat = (x, z) => new THREE.Vector3(x, 0, z);
  const water = (x, z) => !!world.onWater?.(x, z);
  const bounds = Number.isFinite(world.bounds) ? world.bounds : 360;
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
  function boxesAt(x, z, radius = 0) {
    const found = new Set();
    for (let i = Math.floor((x - radius) / CELL); i <= Math.floor((x + radius) / CELL); i++) {
      for (let j = Math.floor((z - radius) / CELL); j <= Math.floor((z + radius) / CELL); j++) {
        for (const b of grid.get(`${i},${j}`) || []) found.add(b);
      }
    }
    return found;
  }
  function open(x, z, radius = .55) {
    if (Math.abs(x) > bounds || Math.abs(z) > bounds || water(x, z)) return false;
    for (const b of boxesAt(x, z, radius)) {
      if (x > b.minX - radius && x < b.maxX + radius && z > b.minZ - radius && z < b.maxZ + radius) return false;
    }
    return true;
  }
  function rayBox(origin, direction, box, limit) {
    let lo = 0, hi = limit;
    for (const [axis, min, max] of [['x', box.minX, box.maxX], ['y', -.15, box.height], ['z', box.minZ, box.maxZ]]) {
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
  function safePoint(cx, cz, min = 0, max = 10, radius = .65) {
    for (let i = 0; i < 48; i++) {
      const angle = random(0, Math.PI * 2), r = random(min, max);
      const x = cx + Math.sin(angle) * r, z = cz + Math.cos(angle) * r;
      if (open(x, z, radius)) return flat(x, z);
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
      mesh.position.y = vehicle ? .8 : 1; root.add(mesh);
    }
    root.traverse(object => {
      if (!object.isMesh) return;
      object.castShadow = true;
      // Clone, never recolor factory-shared materials (skin and wheels remain recognizable).
      const tint = m => {
        const copy = m.clone();
        if (!vehicle && /shirt|torso|jacket/i.test(object.name)) copy.color?.set(color);
        return copy;
      };
      object.material = Array.isArray(object.material) ? object.material.map(tint) : tint(object.material);
    });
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

  function steerMove(entity, destination, speed, dt, radius = .55) {
    const dx = destination.x - entity.pos.x, dz = destination.z - entity.pos.z;
    if (Math.hypot(dx, dz) < .2) return false;
    const base = Math.atan2(dx, dz), step = Math.min(speed * dt, Math.hypot(dx, dz));
    const turns = [0, .45 * entity.steer, .9 * entity.steer, 1.45 * entity.steer, -.75 * entity.steer, 2.1 * entity.steer];
    for (const turn of turns) {
      const angle = base + turn, x = entity.pos.x + Math.sin(angle) * step, z = entity.pos.z + Math.cos(angle) * step;
      if (!open(x, z, radius)) continue;
      // Verify the complete short movement segment, not just the end point.
      if (!open((x + entity.pos.x) / 2, (z + entity.pos.z) / 2, radius)) continue;
      entity.pos.set(x, entity.pos.y, z); entity.root.rotation.y = angle + Math.PI;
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
    if (stars > before && alertCooldown <= 0) { sound('alert'); notify(`通緝 ${stars} 星：離開視線、藏入街巷。`); alertCooldown = 3; }
  }
  function makeCash(pos, amount) {
    if (cash.length >= 32) { const old = cash.shift(); dispose(old.root); }
    const root = new THREE.Group(); root.position.copy(pos); root.position.y = .55;
    const token = owned(new THREE.Mesh(new THREE.OctahedronGeometry(.3), material(0x67f5bd, 1.2))); root.add(token);
    const halo = owned(new THREE.Mesh(new THREE.TorusGeometry(.48, .025, 5, 20), material(0xb9ffe7, .8)));
    halo.rotation.x = Math.PI / 2; root.add(halo); scene.add(root);
    cash.push({ root, pos: root.position, amount, life: 60 }); dirty();
  }
  function knock(entity) {
    burst(entity.pos.clone().add(new THREE.Vector3(0, 1, 0)), entity.kind === 'npc' ? 0x84f5d0 : 0x92baff);
    if (entity.kind === 'car') {
      burst(entity.pos.clone().add(new THREE.Vector3(0, 1, 0)), 0xffa565, true); sound('boom');
      dispose(entity.root); const index = cars.indexOf(entity); if (index !== -1) cars.splice(index, 1);
      dirty(); return;
    }
    makeCash(entity.pos, entity.kind === 'npc' ? Math.floor(random(20, 91)) : 120);
    dispose(entity.root);
    const collection = entity.kind === 'npc' ? people : units;
    const index = collection.indexOf(entity); if (index !== -1) collection.splice(index, 1);
    if (entity.kind === 'guard' && mission === 'guards' && !units.some(e => e.kind === 'guard')) {
      mission = 'vault'; hacks = 0; dirty(); sound('ok'); notify('保全挑戰完成。前往金庫，按 F 進行符號同步。');
    }
  }
  function hit(entity, damage) {
    entity.hp -= damage; entity.flee = 12;
    if (entity.hp <= 0) knock(entity);
    else burst(entity.pos.clone().add(new THREE.Vector3(0, 1, 0)), 0xa7d5ff);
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
    let target = null, bestScore = Infinity;
    for (const entity of [...people, ...units, ...cars]) {
      const center = entity.pos.clone().add(new THREE.Vector3(0, 1, 0));
      const delta = center.clone().sub(origin), distance = delta.length(), along = delta.dot(direction);
      if (distance > weapon.range || along <= 0 || distance < .01) continue;
      // Full 3D cone: allows modest crosshair forgiveness but never through walls.
      const lateral = Math.sqrt(Math.max(0, distance * distance - along * along));
      if (lateral > (entity.kind === 'car' ? 1.15 : .5) + along * weapon.cone || !lineOfSight(origin, center)) continue;
      const score = lateral / Math.max(1, along) * 55 + along * .012;
      if (score < bestScore) { bestScore = score; target = entity; }
    }
    sound('shot');
    const endpoint = target ? target.pos.clone().add(new THREE.Vector3(0, 1, 0)) : origin.clone().addScaledVector(direction, wallDistance);
    if (index) { tracer(origin, endpoint, index === 5 ? 0xff8a67 : index === 4 ? 0xaadfff : 0xffe9a3); frighten(origin); raiseCrime(.45); }
    else burst(origin.clone().addScaledVector(direction, 1), 0xd4b9ff);
    const damage = weapon.damage * (g.hero === 2 && g.skill > 0 ? 2 : 1);
    if (index === 5) {
      // Stylized immediate rocket burst: bounded radial damage with individual cover checks.
      burst(endpoint, 0xff985d, true); sound('boom');
      let harmed = false;
      for (const entity of [...people, ...units, ...cars]) {
        const center = entity.pos.clone().add(new THREE.Vector3(0, 1, 0));
        const radiusDistance = center.distanceTo(endpoint);
        if (radiusDistance < 7 && lineOfSight(endpoint.clone().addScaledVector(direction, -.2), center)) {
          hit(entity, damage * Math.max(.2, 1 - radiusDistance / 8)); harmed = true;
        }
      }
      if (harmed) raiseCrime(8, 2);
    } else if (target) {
      raiseCrime(target.kind === 'npc' ? 2.5 : 4, target.kind === 'npc' ? 1 : 2);
      hit(target, damage); sound('hit');
    } else if (index && wallDistance < weapon.range) burst(endpoint, 0xffd391);
    return true;
  }

  function policeCar(pos, roadblock = false, fib = false) {
    if (cars.length >= 6) return;
    const root = modelRoot(true, fib ? 0x222b42 : 0xe5eced, 3, fib ? 'fib' : 'police'); root.position.copy(pos);
    const beacon = owned(new THREE.Mesh(new THREE.BoxGeometry(.85, .13, .3), material(0x61aaff, 2)));
    beacon.position.set(0, 1.65, 0); root.add(beacon);
    const car = { root, pos: root.position, kind: 'car', target: g.pos.clone(), roadblock, fib, beacon, hp: 180, steer: Math.random() > .5 ? 1 : -1, blocked: 0, age: 0 };
    root.rotation.y = roadblock ? Math.PI / 2 : random(0, Math.PI * 2);
    cars.push(car);
    for (let i = 0; i < (fib ? 2 : 1); i++) {
      if (units.filter(u => u.kind === 'cop').length >= 12) break;
      const p = safePoint(pos.x, pos.z, 2, 6); if (p) { const officer = person('cop', p); officer.fib = fib; officer.hp = fib ? 120 : 90; }
    }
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
    root.position.set(g.pos.x + 25, 27, g.pos.z + 20); scene.add(root);
    heli = { root, rotor, cone, light, target, age: 0 };
  }
  function removeHeli() { if (heli) { scene.remove(heli.target); dispose(heli.root); heli = null; } }
  function spawnPursuit() {
    if (stars <= 0) return;
    const copCount = units.filter(u => u.kind === 'cop').length;
    const desired = [0, 2, 4, 6, 8, 10][stars];
    if (copCount >= desired && cars.length >= Math.min(stars, 5)) return;
    const p = safePoint(g.pos.x, g.pos.z, 35, 65, 1.5);
    if (p) {
      if (cars.length < Math.min(stars, 5)) {
        const roadblock = stars >= 2 && (!cars.some(c => c.roadblock) || Math.random() < .3);
        const fib = stars >= 3 && (!cars.some(c => c.fib) || Math.random() < .6);
        policeCar(p, roadblock, fib);
      }
      else if (copCount < desired) person('cop', p);
    }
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
      case 'escape': return '甩開五星通緝：避開視線，每藏匿 15 秒減一星';
      case 'done': return '銀行挑戰完成：$500,000 已入帳';
      default: return '徒步前往 H 銀行標記，開始銀行挑戰';
    }
  }
  function state() {
    return { stars, hidden, seen, mission, goal: goal(), guardLeft: units.filter(u => u.kind === 'guard').length,
      hacks, hackSymbol: symbols[Math.floor(clock / .95) % 4], hackTarget: symbols[hackSequence[Math.min(hacks, 3)]],
      hackTime: .95 - clock % .95, hackTotal: 4, heat, paid, clock,
      guards: units.filter(u => u.kind === 'guard').map(u => ({ x: u.pos.x, z: u.pos.z, hp: u.hp })),
      pickups: cash.map(c => ({ x: c.pos.x, z: c.pos.z, amount: c.amount, life: c.life })),
      wanted: units.filter(u => u.kind === 'cop').map(u => ({ x: u.pos.x, z: u.pos.z, hp: u.hp, fib: !!u.fib })),
      policeCars: cars.map(c => ({ x: c.pos.x, z: c.pos.z, roadblock: c.roadblock, fib: c.fib })),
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
    for (const item of cash) dispose(item.root); cash.length = 0;
    const valid = ['ready', 'guards', 'vault', 'bag', 'escape', 'done'];
    mission = valid.includes(data.mission) ? data.mission : 'ready';
    stars = THREE.MathUtils.clamp(Math.floor(Number(data.stars) || 0), 0, 5);
    hidden = THREE.MathUtils.clamp(Number(data.hidden) || 0, 0, 14.999);
    heat = THREE.MathUtils.clamp(Number(data.heat) || [0, 1, 6, 13, 24, 38][stars], 0, 55);
    seen = !!data.seen && stars > 0; hacks = THREE.MathUtils.clamp(Math.floor(Number(data.hacks) || 0), 0, 4);
    clock = Math.max(0, Number(data.clock) || 0); paid = mission === 'done' || !!data.paid;
    if (paid && mission === 'escape') mission = 'done';
    if (mission === 'vault' && hacks >= 4) mission = 'bag';
    if (mission === 'guards') setupGuards(Array.isArray(data.guards) ? data.guards.filter(p => Number.isFinite(p.x) && Number.isFinite(p.z)) : null);
    for (const item of (Array.isArray(data.pickups) ? data.pickups : []).slice(0, 32)) {
      if (!Number.isFinite(item.x) || !Number.isFinite(item.z) || !(item.amount > 0)) continue;
      makeCash(flat(item.x, item.z), Math.min(1000, Math.floor(item.amount)));
      cash[cash.length - 1].life = THREE.MathUtils.clamp(Number(item.life) || 60, 1, 60);
    }
    if (stars > 0) {
      // Rebuild finite saved squads; cars do not duplicate their saved officers.
      for (const item of (Array.isArray(data.policeCars) ? data.policeCars : []).slice(0, 6)) {
        if (!Number.isFinite(item.x) || !Number.isFinite(item.z) || !open(item.x, item.z, 1.3)) continue;
        const before = units.length; policeCar(flat(item.x, item.z), !!item.roadblock, !!item.fib);
        for (let i = units.length - 1; i >= before; i--) { dispose(units[i].root); units.splice(i, 1); }
      }
      for (const item of (Array.isArray(data.wanted) ? data.wanted : []).slice(0, 12)) {
        if (!Number.isFinite(item.x) || !Number.isFinite(item.z) || !open(item.x, item.z)) continue;
        const cop = person('cop', flat(item.x, item.z)); cop.hp = Math.max(1, Math.min(120, Number(item.hp) || 90)); cop.fib = !!item.fib;
      }
      if (stars >= 4) makeHeli();
    }
    syncBag(); fireCooldown = 0; hackCooldown = .4; spawnCooldown = 3; savePending = false;
  }
  function resetOnDown() {
    stars = 0; heat = 0; hidden = 0; seen = false; clearPursuit(); clearGuards();
    if (mission !== 'done') { mission = 'ready'; hacks = 0; paid = false; }
    syncBag(); fireCooldown = 0; spawnCooldown = 3; dirty();
  }
  function tick(dt) {
    clock += dt; fireCooldown = Math.max(0, fireCooldown - dt); hackCooldown = Math.max(0, hackCooldown - dt);
    spawnCooldown -= dt; alertCooldown = Math.max(0, alertCooldown - dt);
    npcCooldown -= dt;
    if (people.length < 35 && npcCooldown <= 0) {
      const p = sidewalkPoint();
      if (p && dist(p, g.pos) > 25) person('npc', p);
      npcCooldown = 6;
    }
    const playerEye = g.pos.clone().add(new THREE.Vector3(0, g.vehicle ? 1.65 : 1.3, 0));
    seen = false;
    for (const npc of people) {
      npc.flee = Math.max(0, npc.flee - dt); npc.wander -= dt;
      if (npc.wander <= 0 || dist(npc.pos, npc.target) < 1) {
        const p = safePoint(npc.pos.x, npc.pos.z, 3, npc.flee > 0 ? 24 : 13);
        if (p) npc.target.copy(p); npc.wander = random(3, 7);
      }
      const moving = steerMove(npc, npc.target, npc.flee > 0 ? 5.5 : 1.25, dt);
      npc.root.rotation.z = moving ? Math.sin(clock * (npc.flee > 0 ? 13 : 7) + npc.phase) * .035 : 0;
      npc.root.userData.animate?.(clock * (npc.flee > 0 ? 13 : 7) + npc.phase, moving ? npc.flee > 0 ? 1.3 : .6 : 0);
    }
    for (const unit of [...units]) {
      const distance = dist(unit.pos, g.pos), eye = unit.pos.clone().add(new THREE.Vector3(0, 1.4, 0));
      const canSee = distance < (unit.kind === 'guard' ? 35 : 52 + stars * 3) && lineOfSight(eye, playerEye);
      if (canSee) { if (stars > 0) seen = true; unit.target.copy(g.pos); unit.lost = 0; }
      else { unit.lost += dt; if (dist(unit.pos, unit.target) < 2 && unit.lost > 2) { const p = safePoint(unit.pos.x, unit.pos.z, 3, 12); if (p) unit.target.copy(p); } }
      const chasing = unit.kind === 'guard' ? mission === 'guards' : stars > 0;
      const moving = chasing && distance > (canSee ? 8 : 1) && steerMove(unit, unit.target, unit.kind === 'guard' ? 2.6 : unit.fib ? 4.4 : 3.8, dt);
      unit.root.userData.animate?.(clock * 10 + unit.phase, moving ? .9 : 0);
      unit.attack -= dt;
      if (chasing && canSee && distance < (unit.kind === 'guard' ? 25 : 37) && unit.attack <= 0 && g.hp > 0) {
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
    for (let i = cars.length - 1; i >= 0; i--) {
      const car = cars[i]; car.age += dt;
      car.beacon.material.color.set(Math.sin(clock * 12) > 0 ? 0xff4d77 : 0x4d99ff);
      const distance = dist(car.pos, g.pos);
      const canSee = stars > 0 && distance < 48 && lineOfSight(car.pos.clone().add(new THREE.Vector3(0, 1.5, 0)), playerEye);
      if (canSee) { seen = true; car.target.copy(g.pos); }
      const moving = !car.roadblock && dist(car.pos, car.target) > 18 && stars > 0 && steerMove(car, car.target, 8 + stars * .5, dt, 1.35);
      car.root.userData.animate?.(clock, moving ? 8 + stars * .5 : 0);
      if (distance > 125 || (car.age > 90 && distance > 45)) { dispose(car.root); cars.splice(i, 1); }
    }
    if (stars >= 4) makeHeli(); else removeHeli();
    if (heli) {
      heli.age += dt; heli.rotor.rotation.y += dt * 32;
      // Searchlight visits the last reported neighborhood, not an omniscient player lock.
      if (seen || heli.age < 3) heli.target.position.copy(g.pos);
      const center = heli.target.position;
      const desired = new THREE.Vector3(center.x + Math.sin(clock * .17) * 18, 27, center.z + Math.cos(clock * .17) * 18);
      heli.root.position.lerp(desired, 1 - Math.exp(-dt * .65));
      heli.root.lookAt(center.x, 27, center.z); heli.cone.visible = true;
      const helicopterEye = heli.root.position.clone();
      // Narrow moving searchlight and buildings permit fair hiding, even at five stars.
      const spot = flat(center.x + Math.sin(clock * .65) * 9, center.z + Math.cos(clock * .49) * 9);
      if (dist(g.pos, spot) < 9 && lineOfSight(helicopterEye, playerEye)) seen = true;
      heli.target.position.y = 0;
    }
    if (stars > 0) {
      hidden = seen ? 0 : hidden + dt;
      if (hidden >= 15) {
        stars--; hidden = 0; heat = [0, 1, 6, 13, 24, 38][stars]; dirty();
        notify(stars ? `成功躲避視線：通緝降至 ${stars} 星。` : '已擺脫通緝。');
        if (!stars) clearPursuit();
      }
      if (spawnCooldown <= 0) {
        // Do not spawn a fresh pursuer during a successful concealment streak.
        if (seen || hidden < 4) spawnPursuit();
        spawnCooldown = Math.max(5, 12 - stars);
      }
    } else { seen = false; hidden = 0; }
    for (let i = cash.length - 1; i >= 0; i--) {
      const c = cash[i]; c.life -= dt; c.root.rotation.y += dt * 1.6; c.root.position.y = .6 + Math.sin(clock * 3 + i) * .13;
      if (dist(c.pos, g.pos) < 2.3 && g.hp > 0) {
        dispose(c.root); cash.splice(i, 1); dirty(); g.addCash?.(c.amount); sound('cash');
      }
      else if (c.life <= 0) { dispose(c.root); cash.splice(i, 1); dirty(); }
    }
    if (lootBag) { lootBag.rotation.y = Math.sin(clock) * .15; lootBag.position.y = .65 + Math.sin(clock * 2) * .12; }
    if (g.hp > 0 && !g.vehicle) {
      if (mission === 'ready' && dist(g.pos, bank) < 4.5) startHeist();
      if (mission === 'bag' && dist(g.pos, bagPlace) < 2) collectBag();
    }
    if (mission === 'escape' && stars === 0 && g.hp > 0 && !paid) {
      // Set all flags before external callbacks: state()/save() cannot re-enter payout.
      paid = true; mission = 'done'; dirty(); g.addCash?.(500000); sound('cash');
      notify('銀行挑戰成功！$500,000 已入帳。');
    }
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
    if (savePending && !saving) {
      savePending = false; saving = true;
      try { g.save?.(); } finally { saving = false; }
    }
  }
  return { update, fire, interact, radar, state, restore, resetOnDown };
}

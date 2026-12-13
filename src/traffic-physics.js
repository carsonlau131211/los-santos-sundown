import * as THREE from 'three';

const clamp = THREE.MathUtils.clamp;
const finite = (n, fallback = 0) => Number.isFinite(n) ? n : fallback;
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
const dot = (a, b) => a.x * b.x + a.z * b.z;
const cross = (a, b) => a.z * b.x - a.x * b.z; // Y-up angular moment.
const flat = v => ({ x: v.x, z: v.z });
const air = v => ['heli', 'jet', 'policeheli', 'airliner', 'stunt'].includes(v.type);

/** Run before() immediately before motion/action updates, then step() after them.
 * Stable live actor references are required; positions and velocities are never replaced.
 * blast's optional fifth argument suppresses pedestrians already handled by an RPG.
 */
export function makeTrafficPhysics(scene, world, g, motion, action) {
  const snapshots = new Map(), cooldowns = new Map();
  let clock = 0, blasting = false, contacts = 0, ignitions = 0, explosions = 0;
  let lastPairs = 0, lastSamples = 0, lastCars = 0, lastMaxRelative = 0;
  const shapeCache = new WeakMap();
  const water = (x, z) => world.onWater ? !!world.onWater(x, z) : x < -184;
  const bound = finite(world.bounds, 360), expedition=bound>=7000;
  const yOf=(value,fallback)=>finite(typeof value==='number'?value:value?.y??value?.height,fallback);
  const terrain=(x,z)=>expedition && world.groundAt ? yOf(world.groundAt(x,z),.18) : water(x,z)?-.78:.18;
  const surface=(x,z,hint)=>expedition && world.surfaceAt ? yOf(world.surfaceAt(x,z,hint),terrain(x,z)) : terrain(x,z);
  const frameSolids=new Map(), dynamicIds=new WeakMap(); let nextSolid=0;
  const solids = (world.solids || []).filter(s => [s.x, s.z, s.w, s.d].every(Number.isFinite)).map((s, i) => ({
    id: `building-${i}`, pos: new THREE.Vector3(s.x, finite(s.y), s.z), yaw: 0,
    shape: { w: s.w / 2, l: s.d / 2, low: 0, high: finite(s.h, 30), mass: Infinity, inv: 0, inertia: Infinity },
  }));
  if (world.markers?.bank) solids.push(staticBox('bank-roof', 23, -33, 39, 31, 8.7, 9.8));
  if (world.markers?.garage) solids.push(staticBox('garage-roof', 75, 79, 31, 30, 7.95, 8.55));
  if (!expedition && world.roads) solids.push(staticBox('bridge', 100, 202, 430, 16, 11.35, 12.8));
  const solidGrid = new Map(), CELL = 16;
  for (const s of solids) cells(s.pos.x - s.shape.w, s.pos.x + s.shape.w, s.pos.z - s.shape.l, s.pos.z + s.shape.l,
    key => { if (!solidGrid.has(key)) solidGrid.set(key, []); solidGrid.get(key).push(s); });
  function staticBox(id, x, z, w, l, low, high) {
    return { id, pos: new THREE.Vector3(x, low, z), yaw: 0,
      shape: { w: w / 2, l: l / 2, low: 0, high: high - low, mass: Infinity, inv: 0, inertia: Infinity } };
  }
  function cells(minX, maxX, minZ, maxZ, visit) {
    for (let x = Math.floor(minX / CELL); x <= Math.floor(maxX / CELL); x++)
      for (let z = Math.floor(minZ / CELL); z <= Math.floor(maxZ / CELL); z++) visit(`${x},${z}`);
  }
  function cars() {
    const list = [...(motion.collisionCars?.() || []), ...(action.collisionCars?.() || [])];
    return [...new Set(list)].filter(v => v?.pos?.isVector3 && v.mesh && v.vel?.isVector3 &&
      [v.pos.x, v.pos.y, v.pos.z].every(Number.isFinite) &&
      (!expedition || v===g.vehicle || v.owner!=null || v.protected || v.burn>0 || finite(v.hull,100)<=22 || Math.hypot(v.pos.x-g.pos.x,v.pos.z-g.pos.z)<850));
  }
  function shape(v) {
    if (v.shape) return v.shape;
    if (shapeCache.has(v)) return shapeCache.get(v);
    const data = v.mesh.userData || {}, mass = finite(v.mass,
      v.type === 'tank' ? 12000 : v.type === 'airliner' ? 16000 : v.type === 'stunt' ? 950 : v.type === 'fib' ? 2100 : v.type === 'sport' ? 1250 : v.type === 'boat' ? 1000 : v.type === 'jet' ? 3000 : air(v) ? 1800 : 1550);
    const w = Math.max(.4, finite(data.width, v.type === 'fib' ? 2.44 : 2.2) / 2);
    const l = Math.max(.8, finite(data.length, v.type === 'fib' ? 5.25 : 4.72) / 2);
    const high = finite(data.collisionHeight, v.type === 'sport' ? 1.45 : v.type === 'boat' ? 1.5 : v.type === 'jet' ? 2.45 : air(v) ? 2.65 : 1.95);
    const result = { w, l, low: .06, high, mass, inv: 1 / mass, inertia: mass * (w * w + l * l) / 3 };
    shapeCache.set(v, result); return result;
  }
  function axes(v) {
    const y = finite(v.yaw), c = Math.cos(y), s = Math.sin(y);
    return [{ x: c, z: -s }, { x: s, z: c }];
  }
  function extents(v) {
    const s = shape(v), c = Math.abs(Math.cos(finite(v.yaw))), t = Math.abs(Math.sin(finite(v.yaw)));
    return { x: s.w * c + s.l * t, z: s.w * t + s.l * c };
  }
  function sat(a, b) {
    const sa = shape(a), sb = shape(b);
    if (a.pos.y + sa.high <= b.pos.y + sb.low || b.pos.y + sb.high <= a.pos.y + sa.low) return null;
    const aa = axes(a), ab = axes(b), delta = { x: b.pos.x - a.pos.x, z: b.pos.z - a.pos.z };
    let depth = Infinity, normal = null;
    for (const n of [...aa, ...ab]) {
      const ra = Math.abs(dot(aa[0], n)) * sa.w + Math.abs(dot(aa[1], n)) * sa.l;
      const rb = Math.abs(dot(ab[0], n)) * sb.w + Math.abs(dot(ab[1], n)) * sb.l;
      const signed = dot(delta, n), overlap = ra + rb - Math.abs(signed);
      if (overlap <= 0) return null;
      if (overlap < depth) { depth = overlap; normal = { x: n.x * (signed >= 0 ? 1 : -1), z: n.z * (signed >= 0 ? 1 : -1) }; }
    }
    // Average opposing support faces, not arbitrary support corners. Keeps centered
    // head-on impacts centered, while offset/T-bone impacts get a useful lever arm.
    function support(v, ax, sh, n) {
      const d0 = dot(ax[0], n), d1 = dot(ax[1], n);
      return { x: v.pos.x + ax[0].x * sh.w * Math.sign(Math.abs(d0) < 1e-5 ? 0 : d0) + ax[1].x * sh.l * Math.sign(Math.abs(d1) < 1e-5 ? 0 : d1),
        z: v.pos.z + ax[0].z * sh.w * Math.sign(Math.abs(d0) < 1e-5 ? 0 : d0) + ax[1].z * sh.l * Math.sign(Math.abs(d1) < 1e-5 ? 0 : d1) };
    }
    const pa = support(a, aa, sa, normal), pb = support(b, ab, sb, { x: -normal.x, z: -normal.z });
    return { depth, normal, point: { x: (pa.x + pb.x) / 2, z: (pa.z + pb.z) / 2 } };
  }
  function before() {
    snapshots.clear();
    for (const v of cars()) snapshots.set(v, { pos: v.pos.clone(), yaw: finite(v.yaw), vel: v.vel.clone(), revision: v.physicsRevision });
  }
  function fx(kind, pos, strength, direction) { g.impactFX?.(kind, pos.clone(), strength, direction); }
  function ignite(v, blame = false) {
    if (v.wreck || v.burn > 0) return;
    // Even a catastrophic first collision leaves a short emergency-exit window.
    v.hull = Math.max(6, finite(v.hull, 100));
    v.burn = 6; v.burnBlame = !!blame; v.crashLock = Math.max(finite(v.crashLock), .8);
    ignitions++; g.event?.('ignition', { id: v.id, seconds: 6, position: { x: v.pos.x, y: v.pos.y, z: v.pos.z } });
    fx('smoke', v.pos, 1); fx('fire', v.pos, .8);
    if (v === g.vehicle) g.notify?.('引擎起火！約 6 秒後爆炸，按 F 下車並遠離！');
  }
  function damage(v, amount, severe = false, blame = false) {
    if (v.wreck) return;
    v.hull = clamp(finite(v.hull, 100) - Math.max(0, amount), 0, 100);
    if (v.kind === 'car' && Number.isFinite(v.hp)) v.hp = Math.min(v.hp, v.hull * 1.8);
    if (severe || v.hull <= 22) ignite(v, blame);
  }
  function pointVelocity(v, r) {
    const rate = finite(v.yawRate);
    return { x: v.vel.x + rate * r.z, z: v.vel.z - rate * r.x };
  }
  function impulse(v, j, r) {
    const s = shape(v); v.vel.x += j.x * s.inv; v.vel.z += j.z * s.inv;
    v.yawRate = clamp(finite(v.yawRate) + cross(r, j) / s.inertia, -4.5, 4.5);
  }
  function resolve(a, b, hit, ra, rb, countEvent = true) {
    const sa = shape(a), sb = shape(b), n = hit.normal;
    const leverA = { x: hit.point.x - a.pos.x, z: hit.point.z - a.pos.z };
    const leverB = { x: hit.point.x - b.pos.x, z: hit.point.z - b.pos.z };
    const va = pointVelocity(a, leverA), vb = b.vel ? pointVelocity(b, leverB) : { x: 0, z: 0 };
    const relative = { x: vb.x - va.x, z: vb.z - va.z }, vn = dot(relative, n);
    const massInv = sa.inv + sb.inv;
    if (!massInv) return;
    const correction = Math.max(0, hit.depth - .005) * .86 / massInv;
    a.pos.x -= n.x * correction * sa.inv; a.pos.z -= n.z * correction * sa.inv;
    if (b.vel) { b.pos.x += n.x * correction * sb.inv; b.pos.z += n.z * correction * sb.inv; }
    if (ra) ra.changed = true; if (rb) rb.changed = true;
    // Separating bodies need positional correction, never an attractive impulse.
    if (vn >= -.05) return;
    const beforeA = flat(a.vel), beforeB = b.vel ? flat(b.vel) : { x: 0, z: 0 };
    const denominator = massInv + cross(leverA, n) ** 2 / sa.inertia + cross(leverB, n) ** 2 / sb.inertia;
    const restitution = -vn < 2 ? 0 : .18;
    const j = -(1 + restitution) * vn / denominator;
    impulse(a, { x: -n.x * j, z: -n.z * j }, leverA);
    if (b.vel) impulse(b, { x: n.x * j, z: n.z * j }, leverB);
    const tangent = { x: -n.z, z: n.x };
    const vt = dot(relative, tangent), td = massInv + cross(leverA, tangent) ** 2 / sa.inertia + cross(leverB, tangent) ** 2 / sb.inertia;
    const jt = clamp(-vt / td, -j * .24, j * .24);
    impulse(a, { x: -tangent.x * jt, z: -tangent.z * jt }, leverA);
    if (b.vel) impulse(b, { x: tangent.x * jt, z: tangent.z * jt }, leverB);
    a.crashLock = Math.max(finite(a.crashLock), clamp(-vn * .045, .22, 1.7));
    if (b.vel) b.crashLock = Math.max(finite(b.crashLock), clamp(-vn * .045, .22, 1.7));
    const key = [String(a.id), String(b.id)].sort().join('|');
    if (!countEvent || (cooldowns.get(key) || 0) > clock) return;
    cooldowns.set(key, clock + .3);
    const speed = -vn; contacts++; lastMaxRelative = Math.max(lastMaxRelative, speed);
    const aa = axes(a), ab = axes(b);
    const headOn = b.vel && Math.abs(dot(aa[1], n)) > .72 && Math.abs(dot(ab[1], n)) > .72 && dot(aa[1], ab[1]) < -.65;
    const severe = speed >= 30 && (headOn || speed >= 48);
    const blame = a === g.vehicle || b === g.vehicle;
    if (blame) { const velocity = a === g.vehicle ? beforeA : beforeB; action.reportImpact?.(speed, Math.hypot(velocity.x,velocity.z)); }
    damage(a, Math.max(0, speed - 3) * 1.35, severe, blame);
    if (b.vel) damage(b, Math.max(0, speed - 3) * 1.35, severe, blame);
    if (g.vehicle === a || g.vehicle === b) g.damage?.(Math.min(24, Math.max(0, speed - 9) * .38));
    const position = new THREE.Vector3(hit.point.x, Math.max(a.pos.y, b.pos.y) + .65, hit.point.z);
    fx('crash', position, clamp(speed / 30, .1, 2), new THREE.Vector3(n.x, 0, n.z));
    if (speed > 4) g.sfx?.(speed > 16 ? 'crash' : 'metal');
    g.event?.('vehicleContact', { a: a.id, b: b.id, relative: speed, normal: { ...n }, beforeA, beforeB,
      afterA: flat(a.vel), afterB: b.vel ? flat(b.vel) : { x: 0, z: 0 } });
  }
  function nearbySolids(v) {
    if (frameSolids.has(v)) return frameSolids.get(v);
    const e = extents(v), result = new Set();
    cells(v.pos.x - e.x, v.pos.x + e.x, v.pos.z - e.z, v.pos.z + e.z,
      key => { for (const s of solidGrid.get(key) || []) result.add(s); });
    if (expedition && world.querySolids) for (const b of world.querySolids(v.pos.x,v.pos.z,Math.hypot(e.x,e.z)+2)||[]) {
      if (!b || ![b.x,b.z,b.w,b.d].every(Number.isFinite)) continue;
      if (!dynamicIds.has(b)) dynamicIds.set(b,`landmark-${nextSolid++}`);
      result.add(staticBox(b.id || dynamicIds.get(b),b.x,b.z,b.w,b.d,finite(b.y),finite(b.y)+finite(b.h,30)));
    }
    return result;
  }
  function groundAndWalls(v, previous, record) {
    const s = shape(v);
    let floor;
    if (v.type==='boat') floor=expedition ? -.18 : -.32;
    else if (expedition && record.floorPoint && Math.hypot(v.pos.x-record.floorPoint.x,v.pos.z-record.floorPoint.z)<1 && Math.abs(previous.y-record.floorHint)<2) floor=record.floor;
    else {
      floor=surface(v.pos.x,v.pos.z,previous.y);
      record.floorPoint={x:v.pos.x,z:v.pos.z}; record.floorHint=previous.y; record.floor=floor;
    }
    const nearby = nearbySolids(v);
    // Aircraft and roof-top cars retain real elevation. No projection to street level.
    for (const b of nearby) {
      const top = b.pos.y + b.shape.high;
      if (top <= previous.y + .12 && Math.abs(v.pos.x - b.pos.x) < b.shape.w && Math.abs(v.pos.z - b.pos.z) < b.shape.l) floor = Math.max(floor, top);
    }
    if (v.pos.y < floor) { v.pos.y = floor; if (v.vel.y < 0) v.vel.y = 0; }
    for (let pass = 0; pass < 3; pass++) for (const b of nearby) {
      const contact = sat(v, b); if (contact) resolve(v, b, contact, record, null);
    }
    const e = extents(v), oldX = v.pos.x, oldZ = v.pos.z;
    v.pos.x = clamp(v.pos.x, -bound + e.x, bound - e.x); v.pos.z = clamp(v.pos.z, -bound + e.z, bound - e.z);
    if (v.pos.x !== oldX) { v.vel.x *= -.12; record.changed = true; }
    if (v.pos.z !== oldZ) { v.vel.z *= -.12; record.changed = true; }
    if (!air(v) || v.pos.y < .6) {
      const ax = axes(v), boat = v.type === 'boat';
      let forbidden = false;
      for (const x of [-1, 1]) for (const z of [-1, 1]) {
        const wet = water(v.pos.x + ax[0].x * s.w * x + ax[1].x * s.l * z,
          v.pos.z + ax[0].z * s.w * x + ax[1].z * s.l * z);
        const cornerX=v.pos.x+ax[0].x*s.w*x+ax[1].x*s.l*z, cornerZ=v.pos.z+ax[0].z*s.w*x+ax[1].z*s.l*z;
        const deck=expedition && surface(cornerX,cornerZ,v.pos.y)>terrain(cornerX,cornerZ)+.8 && v.pos.y>terrain(cornerX,cornerZ)+.8;
        if (boat ? !wet : wet && !deck && (!expedition || v.pos.y<terrain(cornerX,cornerZ)+1)) forbidden = true;
      }
      if (forbidden) {
        v.pos.x = previous.x; v.pos.z = previous.z;
        v.vel.x *= .25; v.vel.z *= .25; record.changed = true;
      }
      if (boat) { v.pos.y = expedition ? -.18 : -.32; v.vel.y = 0; }
    }
  }
  function pairs(records, previous) {
    const grid = new Map(), result = [], visited = new Set();
    records.forEach((r, index) => {
      const v = r.v, e = extents(v), p = previous.get(v);
      cells(Math.min(v.pos.x, p.x) - e.x, Math.max(v.pos.x, p.x) + e.x,
        Math.min(v.pos.z, p.z) - e.z, Math.max(v.pos.z, p.z) + e.z, key => {
          if (!grid.has(key)) grid.set(key, []);
          for (const other of grid.get(key)) {
            const pairKey = `${other}:${index}`; if (visited.has(pairKey)) continue;
            visited.add(pairKey); result.push([records[other], r]);
          }
          grid.get(key).push(index);
        });
    });
    return result;
  }
  function detonate(v) {
    if (v.wreck) return;
    const position = v.pos.clone(), blame = !!v.burnBlame;
    const wasPlayerInside = g.vehicle === v;
    // Occupied blast is fatal; escaped players receive only distance-falloff damage.
    if (wasPlayerInside) g.damage?.(1000);
    v.wreck = true; v.burn = 0; v.hull = 0; v.nitroActive = false;
    if (v.kind === 'car' && Number.isFinite(v.hp)) v.hp = 0;
    motion.wreckVehicle?.(v); v.mesh.userData.paint?.('#25282b');
    explosions++; g.event?.('explosion', { id: v.id, position: { x: position.x, y: position.y, z: position.z } });
    fx('boom', position, 1); g.sfx?.('boom');
    blast(position, 9, 85, blame, false, v, wasPlayerInside);
  }
  // Public calls accept five arguments. Last two are internal exclusion flags only.
  function blast(pos, radius, power, blame = false, skipPeople = false, source = null, skipPlayer = false) {
    if (blasting || !pos || ![pos.x, pos.y ?? 0, pos.z, radius, power].every(Number.isFinite) || radius <= 0 || power <= 0) return;
    blasting = true;
    try {
      const origin = new THREE.Vector3(pos.x, finite(pos.y), pos.z);
      for (const v of cars()) {
        if (v === source) continue;
        const center = v.pos.clone().add(new THREE.Vector3(0, .8, 0));
        const delta = center.sub(origin), distance = delta.length(); if (distance >= radius) continue;
        const falloff = 1 - distance / radius, strength = power * falloff;
        if (distance < .001) delta.set(1, .15, 0); else delta.multiplyScalar(1 / distance);
        const mass = shape(v).mass;
        v.vel.addScaledVector(delta, strength * .32 * 1400 / mass);
        if (!air(v)) v.vel.y = Math.min(v.vel.y, 2.8);
        v.yawRate = clamp(finite(v.yawRate) + (delta.x - delta.z) * strength * .012, -4.5, 4.5);
        v.crashLock = Math.max(finite(v.crashLock), 1.2); damage(v, strength * .75, false, blame);
      }
      if (!skipPeople) action.blastAt?.(origin, radius, power, blame);
      world.street?.blast?.(origin, radius, power, g);
      // Optional action-owned props are handled without modifying static scenery batches.
      for (const object of scene?.children || []) {
        const body = object.userData?.blastBody; if (!body || !body.vel?.isVector3 || !object.position) continue;
        const delta = object.position.clone().sub(origin), distance = delta.length(); if (distance >= radius) continue;
        delta.normalize(); body.vel.addScaledVector(delta, power * (1 - distance / radius) * .2);
        body.damage?.(power * (1 - distance / radius));
      }
      if (!skipPlayer && !g.vehicle && g.pos) {
        const d = g.pos.distanceTo(origin);
        if (d < radius) g.damage?.(Math.min(80, power * .65 * (1 - d / radius) ** 2));
      }
    } finally { blasting = false; }
  }
  function step(dt, simDt = dt) {
    dt = clamp(finite(dt), 0, .1); simDt = clamp(finite(simDt, dt), 0, .1);
    clock += simDt; lastMaxRelative = 0;
    const live = cars(); lastCars = live.length;
    // Capture an expanded swept neighborhood once, not at every CCD sample.
    frameSolids.clear();
    if (expedition) for (const v of live) {
      const old=snapshots.get(v)?.pos||v.pos, e=extents(v), pad=Math.hypot(e.x,e.z)+Math.max(old.distanceTo(v.pos),v.vel.length()*Math.max(dt,simDt))+3;
      const nearby=new Set();
      cells(v.pos.x-pad,v.pos.x+pad,v.pos.z-pad,v.pos.z+pad,key=>{ for(const b of solidGrid.get(key)||[]) nearby.add(b); });
      if (world.querySolids) for(const b of world.querySolids(v.pos.x,v.pos.z,pad)||[]) {
        if(!b || ![b.x,b.z,b.w,b.d].every(Number.isFinite)) continue;
        if(!dynamicIds.has(b)) dynamicIds.set(b,`landmark-${nextSolid++}`);
        nearby.add(staticBox(b.id||dynamicIds.get(b),b.x,b.z,b.w,b.d,finite(b.y),finite(b.y)+finite(b.h,30)));
      }
      frameSolids.set(v,nearby);
    }
    const owned = new Set(motion.collisionCars?.() || []);
    let travel = 0;
    const records = live.map(v => {
      v.hull = clamp(finite(v.hull, 100), 0, 100); v.burn = Math.max(0, finite(v.burn));
      v.yaw = finite(v.yaw, v.mesh.rotation.y); v.yawRate = finite(v.yawRate); v.crashLock = Math.max(0, finite(v.crashLock));
      const snapshot = snapshots.get(v), end = v.pos.clone(), endYaw = v.yaw;
      const duration = v === g.vehicle && owned.has(v) ? dt : simDt;
      const expectedTravel = snapshot ? (snapshot.vel.length() + v.vel.length()) * duration * 1.5 + 2 : 0;
      const valid = snapshot && snapshot.revision === v.physicsRevision && snapshot.pos.distanceTo(end) <= Math.max(18, expectedTravel);
      const start = valid ? snapshot.pos.clone() : end.clone(), startYaw = valid ? snapshot.yaw : endYaw;
      const spinTravel = Math.abs(wrap(endYaw - startYaw)) * Math.hypot(shape(v).w, shape(v).l);
      travel = Math.max(travel, start.distanceTo(end) + spinTravel, v.vel.length() * duration);
      v.pos.copy(start); v.yaw = startYaw;
      return { v, start, end, startYaw, endYaw, duration, changed: !valid };
    });
    const samples = clamp(Math.ceil(travel / .28), 1, 128); lastSamples = samples; lastPairs = 0;
    for (let sample = 0; sample < samples; sample++) {
      const previous = new Map();
      for (const r of records) {
        const v = r.v; previous.set(v, v.pos.clone()); const h = r.duration / samples;
        if (r.changed) { v.pos.addScaledVector(v.vel, h); v.yaw += v.yawRate * h; }
        else { v.pos.copy(r.start).lerp(r.end, (sample + 1) / samples); v.yaw = r.startYaw + wrap(r.endYaw - r.startYaw) * (sample + 1) / samples; }
      }
      for (let pass = 0; pass < 3; pass++) {
        const candidates = pairs(records, previous); if (!pass) lastPairs += candidates.length;
        for (const [a, b] of candidates) {
          const hit = sat(a.v, b.v); if (hit) resolve(a.v, b.v, hit, a, b);
        }
      }
      for (const r of records) {
        const v = r.v, prev = previous.get(v), h = r.duration / samples;
        groundAndWalls(v, prev, r);
        // Exactly one infrastructure and pedestrian sweep per live vehicle/substep.
        const oldPos = v.pos.clone(), oldVel = v.vel.clone();
        world.street?.contact?.(v, prev, h, g);
        if (v.pos.distanceToSquared(oldPos) > 1e-9 || v.vel.distanceToSquared(oldVel) > 1e-9) r.changed = true;
        if (h > 0) action.vehicleSweep?.(v, prev, h, v === g.vehicle);
        v.mesh.rotation.y = v.yaw;
      }
    }
    for (const r of records) {
      const v = r.v; v.speed = -Math.sin(v.yaw) * v.vel.x - Math.cos(v.yaw) * v.vel.z;
      if (!v.wreck && v.hull <= 22 && !v.burn) ignite(v, !!v.burnBlame);
      if (v.wallImpact) {
        const impact = v.wallImpact; delete v.wallImpact;
        if (v === g.vehicle) action.reportImpact?.(impact.strength,impact.strength);
        damage(v, Math.max(0, impact.strength - 8) * 1.1, impact.strength >= 38, v === g.vehicle);
        fx('crash', impact.pos || v.pos, impact.strength / 30); g.sfx?.('crash');
        if (v === g.vehicle) g.damage?.(Math.min(18, impact.strength * .3));
        v.crashLock = Math.max(v.crashLock, .6);
      }
      if (v.burn > 0 && !v.wreck) {
        // Burning uses real time for all cars: switching/exiting cannot freeze the fuse.
        const remaining = v.burn;
        v.burn = v.hull <= 0 ? 0 : Math.max(0, remaining - dt);
        v.hull *= v.burn / remaining; // Works after mid-fire saves; zero exactly at detonation.
        v.fxBurnClock = finite(v.fxBurnClock) - dt;
        if (v.fxBurnClock <= 0) {
          fx('smoke', v.pos, clamp((7 - v.burn) / 5, .4, 1.8));
          fx('fire', v.pos, clamp((7 - v.burn) / 6, .3, 1.4)); v.fxBurnClock = .16;
        }
        if (v.burn <= 1e-6) detonate(v);
      }
      if (v.nitroActive && !v.wreck) {
        v.fxNitroClock = finite(v.fxNitroClock) - dt;
        if (v.fxNitroClock <= 0) { fx('nitro', v.pos, Math.abs(v.speed) / 45, new THREE.Vector3(-Math.sin(v.yaw), 0, -Math.cos(v.yaw))); v.fxNitroClock = .045; }
      }
    }
    motion.recoverVehicles?.(simDt); motion.reconcile?.();
    snapshots.clear();
    for (const [key, expiry] of cooldowns) if (expiry < clock - 1) cooldowns.delete(key);
  }
  function diagnostics() {
    return { cars: lastCars, pairs: lastPairs, samples: lastSamples, contacts, ignitions, explosions,
      burning: cars().filter(v => v.burn > 0).length, wrecks: cars().filter(v => v.wreck).length,
      maxRelative: Math.round(lastMaxRelative * 10) / 10 };
  }
  return { before, step, diagnostics, blast };
}

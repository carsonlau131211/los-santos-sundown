import * as THREE from 'three';
import { makePerson, makeVehicle, makeParachute } from './models.js';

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
  const bound = typeof world.bounds === 'number' ? clamp(world.bounds, 100, 2000) : 360;
  const ground = (x, z) => water(x, z) ? -.78 : .18;
  const boxes = (world.solids || []).map(s => ({
    minX: s.x - s.w / 2, maxX: s.x + s.w / 2,
    minZ: s.z - s.d / 2, maxZ: s.z + s.d / 2,
    minY: finite(s.y), maxY: finite(s.y) + s.h
  }));
  // Suspended structures are not ground solids in world.js, but still stop aircraft.
  if (world.markers?.bank) boxes.push({ minX: 3.5, maxX: 42.5, minZ: -48.5, maxZ: -17.5, minY: 8.7, maxY: 9.8 });
  if (world.markers?.garage) boxes.push({ minX: 59.5, maxX: 90.5, minZ: 64, maxZ: 94, minY: 7.95, maxY: 8.55 });
  if (world.roads) boxes.push({ minX: -115, maxX: 315, minZ: 194, maxZ: 210, minY: 11.35, maxY: 12.8 });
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
  const vehicles = [];
  const vehicleNames = { sport: '跑車', taxi: '計程車', police: '警車', boat: '快艇', heli: '直升機', jet: '噴射機' };
  const defaultPaint = { sport: '#d54943', taxi: '#f4c329', police: '#17222e', boat: '#efefe2', heli: '#496c55', jet: '#b3bdc5' };
  const colors = ['#e8563f', '#2da69b', '#6099d1', '#e4d3a0'];
  function addVehicle(type, x, z, heading = 0, ai = false, color) {
    const mesh = makeVehicle(type, color); mesh.position.set(x, type === 'boat' ? -.32 : .18, z); root.add(mesh);
    const v = { id: `v${vehicles.length}`, type, mesh, pos: mesh.position, yaw: heading,
      vel: new THREE.Vector3(), speed: 0, nitro: false, paint: color || null,
      ai, route: null, waypoint: 0, owner: null, wheelPhase: 0,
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
  g.pos.copy(heroes[active].pos); g.vehicle = null;
  const tmp = new THREE.Vector3(), direction = new THREE.Vector3();
  function occupied(v, except = active) { return heroes.some((h, i) => i !== except && h.vehicle === v); }
  function hits(p, radius, height, fixtures = false) {
    if (Math.abs(p.x) > bound - radius || Math.abs(p.z) > bound - radius) return true;
    if (fixtures && world.street?.blocksPoint?.(p.x, p.y, p.z, radius, height)) return true;
    return boxes.some(b => p.y + height > b.minY + .025 && p.y < b.maxY - .025 &&
      p.x > b.minX - radius && p.x < b.maxX + radius && p.z > b.minZ - radius && p.z < b.maxZ + radius);
  }
  function floorAt(p, radius = .35) {
    let y = ground(p.x, p.z);
    for (const b of boxes) if (p.x > b.minX - radius && p.x < b.maxX + radius &&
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
        const old = p[axis]; p[axis] += velocity[axis] * step;
        if (axis === 'y' && p.y < ground(p.x, p.z)) { p.y = ground(p.x, p.z); velocity.y = 0; continue; }
        const invalidWater = axis !== 'y' && wetRule && wetRule(p);
        if (hits(p, radius, height, fixtures) || invalidWater) {
          p[axis] = old; velocity[axis] *= axis === 'y' ? 0 : .12; collision = true;
        }
      }
    }
    return collision;
  }
  // Slab intersection works for both camera occlusion and crosshair convergence.
  function segmentHit(origin, delta, padding = 0) {
    let nearest = 1;
    for (const b of boxes) {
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
    return nearest;
  }
  function safePosition(p, radius = .4, height = 1.85) {
    p.x = clamp(p.x, -bound + radius + 1, bound - radius - 1);
    p.z = clamp(p.z, -bound + radius + 1, bound - radius - 1);
    p.y = clamp(p.y, ground(p.x, p.z), 240);
    if (!hits(p, radius, height)) return p;
    const base = p.clone();
    for (let r = 1; r <= 36; r += 1.5) for (let a = 0; a < 16; a++) {
      p.set(base.x + Math.cos(a * Math.PI / 8) * r, base.y, base.z + Math.sin(a * Math.PI / 8) * r);
      if (!hits(p, radius, height)) return p;
    }
    return p.set(0, .18, 24);
  }
  function nearVehicle() {
    if (g.vehicle) return null;
    let best = null, distance = 5.4;
    for (const v of vehicles) {
      if (v.wreck || occupied(v) || Math.abs(v.pos.y - g.pos.y) > 3.8) continue;
      const d = Math.hypot(v.pos.x - g.pos.x, v.pos.z - g.pos.z);
      const reach = v.type === 'jet' ? 6.5 : 5.4;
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
      const offset = v.type === 'jet' ? 4.4 : v.type === 'heli' ? 2.4 : 2.1;
      let found = false;
      for (const sign of [1, -1]) {
        exit.copy(v.pos).add(new THREE.Vector3(Math.cos(v.yaw) * offset * sign, high ? .35 : 0, -Math.sin(v.yaw) * offset * sign));
        if (!hits(exit, .38, 1.85)) { found = true; break; }
      }
      if (!found && !high && !v.burn && !v.wreck) { notify('車門被擋住了，請先移動載具。'); return false; }
      if (!found && !high) safePosition(exit, .38, 1.85);
      h.vehicle = null; v.owner = null; g.vehicle = null;
      g.pos.copy(exit); h.pos.copy(exit); h.vel.copy(v.vel).multiplyScalar(high ? .65 : .2);
      h.falling = 0; h.parachute = false;
      h.mesh.visible = true; h.yaw = yaw;
      notify(high ? '已跳出載具；降落傘將自動展開。' : water(exit.x, exit.z) ? '已下船，使用 WASD 游泳。' : '已離開載具。');
      sound('door'); return true;
    }
    const v = nearVehicle(); if (!v) return false;
    v.ai = false; v.owner = active; h.vehicle = v; g.vehicle = v;
    h.vel.set(0, 0, 0); h.parachute = false; h.chute.visible = false; h.mesh.visible = false;
    g.pos.copy(v.pos); h.pos.copy(v.pos); yaw = v.yaw; pitch = .055;
    if (v.burn > 0) notify('載具正在燃燒！按 F 立即離開並遠離。');
    notify(`${vehicleNames[v.type] || '載具'}：${v.type === 'heli' || v.type === 'jet' ? 'WASD 操控，空白鍵上升、C 下降，F 離開。' : v.type === 'boat' ? 'W / S 加速與倒退，A / D 轉向，F 下船。' : 'W / S 油門與倒退，A / D 轉向，空白鍵手煞車，F 下車。'}`);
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
    transition = { elapsed: 0, start, oldPos, destination: g.pos.clone() };
  }
  function walk(dt, input) {
    const h = heroes[active], swimming = water(g.pos.x, g.pos.z) && g.pos.y < .25;
    const floor = floorAt(g.pos), grounded = g.pos.y <= floor + .08 && h.vel.y <= .1;
    if (grounded && !swimming) { g.pos.y = floor; h.vel.y = 0; h.falling = 0; h.parachute = false; }
    if (input.jumpPressed && grounded && !swimming) { h.vel.y = 6.4; sound('jump'); }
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
    const air = v.type === 'heli' || v.type === 'jet', boat = v.type === 'boat';
    const before = v.vel.length();
    v.nitroActive = !!(input.boost && v.nitro && throttle > 0 && !v.wreck);
    v.yaw += v.yawRate * dt; v.yawRate *= Math.exp(-2.2 * dt);
    if (air) {
      const heli = v.type === 'heli';
      v.yaw -= steering * (heli ? 1.3 : .85) * dt;
      const desired = heli ? throttle * (input.boost && v.nitro ? 42 : 28) : throttle > 0 ? (input.boost && v.nitro ? 76 : 58) : throttle < 0 ? 12 : v.pos.y > 2 ? 32 : 0;
      v.speed = damp(v.speed, desired, heli ? 1.8 : .65, dt);
      v.vel.x = damp(v.vel.x, -Math.sin(v.yaw) * v.speed, 2.1 * control, dt);
      v.vel.z = damp(v.vel.z, -Math.cos(v.yaw) * v.speed, 2.1 * control, dt);
      const vertical = input.up ? (heli ? 13 : 17) : input.down ? -11 : 0;
      v.vel.y = damp(v.vel.y, vertical, 2.5 * control, dt);
      if (v.pos.y >= 220 && v.vel.y > 0) v.vel.y = 0;
      move(v.pos, v.vel, dt, heli ? 1.35 : 2.7, heli ? 2.9 : 2.7);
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
      const acceleration = boat ? 9 : v.type === 'sport' ? 18 : 13;
      longitudinal += throttle * acceleration * (nitro ? 1.85 : 1) * dt;
      longitudinal *= Math.exp(-(throttle ? .15 : boat ? .75 : .55) * dt);
      if (throttle && Math.sign(throttle) !== Math.sign(longitudinal) && Math.abs(longitudinal) > 2) longitudinal *= Math.exp(-3.4 * dt);
      if (handbrake) longitudinal *= Math.exp(-1.7 * dt);
      longitudinal = clamp(longitudinal, v.crashLock > 0 ? -100 : -11, v.crashLock > 0 ? 100 : boat ? 27 : nitro ? 65 : v.type === 'sport' ? 45 : 34);
      const turnPower = clamp(Math.abs(longitudinal) / 5, 0, 1) / (1 + Math.abs(longitudinal) / 42);
      v.yaw -= steering * (boat ? 1.05 : skilled ? 1.75 : 1.5) * turnPower * Math.sign(longitudinal || 1) * dt;
      // Rotate the body, then resolve existing velocity in its new frame: genuine lateral inertia.
      forward.set(-Math.sin(v.yaw), 0, -Math.cos(v.yaw)); right.set(Math.cos(v.yaw), 0, -Math.sin(v.yaw));
      lateral = v.vel.dot(right) + (handbrake ? steering * Math.abs(longitudinal) * .07 : 0);
      lateral *= Math.exp(-(v.crashLock > 0 ? .65 : boat ? 1.1 : handbrake ? skilled ? 2.3 : .9 : skilled ? 10 : 5.4) * dt);
      v.vel.copy(forward.multiplyScalar(longitudinal)).addScaledVector(right, lateral);
      v.vel.y = boat ? 0 : -2;
      const wetRule = boat ? p => !water(p.x, p.z) : p => water(p.x, p.z);
      const crash = move(v.pos, v.vel, dt, boat ? 1.1 : 1.25, boat ? 1.4 : 1.65, wetRule);
      v.pos.y = boat ? -.32 + Math.sin(clock * 2.4) * .045 : Math.max(.18, floorAt(v.pos, 1.25));
      if (crash && before > 11 && damageCooldown <= 0) {
        v.wallImpact = { strength: before, pos: v.pos.clone() }; damageCooldown = .8;
      }
      v.speed = longitudinal;
      v.mesh.rotation.set(boat ? Math.sin(clock * 1.7) * .025 : 0, v.yaw, boat ? -steering * longitudinal * .003 : 0);
    }
    currentSpeed = Math.hypot(v.vel.x, v.vel.z);
    if (lookIdle > 1.6 && currentSpeed > 1.5) { yaw = turn(yaw, v.yaw, 2.1, dt); pitch = damp(pitch, air ? .08 : .045, 1.4, dt); }
    v.wheelPhase += dt; v.mesh.userData.animate?.(v.wheelPhase, v.speed);
    g.pos.copy(v.pos); const h = heroes[active]; h.pos.copy(g.pos); h.mesh.visible = false;
  }
  function traffic(dt) {
    aiClock += dt;
    for (const v of vehicles) {
      if (v === g.vehicle && !v.wreck && !transition && !(Number.isFinite(g.hp) && g.hp <= 0)) continue;
      if (v.ai && v.route && !v.crashLock && !v.wreck && !occupied(v)) {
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
        const air = v.type === 'heli' || v.type === 'jet', boat = v.type === 'boat';
        v.yaw += v.yawRate * dt; v.yawRate *= Math.exp(-2.2 * dt);
        v.vel.x *= Math.exp(-(v.crashLock > 0 ? .65 : 1.5) * dt);
        v.vel.z *= Math.exp(-(v.crashLock > 0 ? .65 : 1.5) * dt);
        v.vel.y = boat ? 0 : Math.max(-16, v.vel.y - (air ? 9 : 18) * dt);
        move(v.pos, v.vel, dt, v.type === 'jet' ? 2.7 : 1.25, air ? 2.7 : 1.65,
          air ? null : boat ? p => !water(p.x, p.z) : p => water(p.x, p.z));
        if (boat) v.pos.y = -.32;
        v.speed = -Math.sin(v.yaw) * v.vel.x - Math.cos(v.yaw) * v.vel.z;
        v.mesh.rotation.y = v.yaw;
      }
      v.wheelPhase += dt; v.mesh.userData.animate?.(v.wheelPhase, v.speed);
    }
  }
  function view(dt) {
    const air = g.vehicle && (g.vehicle.type === 'heli' || g.vehicle.type === 'jet');
    const eye = g.pos.clone().add(new THREE.Vector3(0, g.vehicle ? air ? 2 : 1.6 : 1.38, 0));
    direction.set(-Math.sin(yaw) * Math.cos(pitch), -Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch));
    const distance = g.vehicle ? air ? g.vehicle.type === 'jet' ? 14 : 10 : 7 : 4.3;
    const desired = eye.clone().addScaledVector(direction, -distance);
    if (!g.vehicle) desired.add(new THREE.Vector3(Math.cos(yaw) * .55, .12, -Math.sin(yaw) * .55));
    else desired.y += air ? 2 : 1;
    let delta = desired.clone().sub(eye);
    const fraction = segmentHit(eye, delta, .2);
    if (fraction < 1) desired.copy(eye).addScaledVector(delta, Math.max(.06, fraction - .06));
    desired.y = Math.max(ground(desired.x, desired.z) + .35, desired.y);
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
      if (g.vehicle) camera.lookAt(eye.clone().addScaledVector(direction, 35));
      else camera.lookAt(camera.position.clone().add(direction));
    }
    camera.updateMatrixWorld();
  }
  function aim() {
    camera.getWorldDirection(direction);
    const ray = direction.clone().multiplyScalar(240);
    const hit = segmentHit(camera.position, ray);
    const target = camera.position.clone().addScaledVector(ray, hit);
    // Intersect the ground as well, so downward crosshair aim has correct parallax.
    if (direction.y < -.001) {
      const d = (.18 - camera.position.y) / direction.y;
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
    return { version: 2, pos: g.pos.toArray(), yaw, pitch, hero: active,
      vehicle: g.vehicle?.id || null, speed: currentSpeed, radio: radioIndex,
      heroes: heroes.map(h => ({ pos: h.pos.toArray(), yaw: h.yaw, pitch: h.pitch, vehicle: h.vehicle?.id || null,
        vel: h.vel.toArray(), parachute: h.parachute, falling: h.falling })),
      vehicles: vehicles.map(v => ({ id: v.id, type: v.type, pos: v.pos.toArray(), yaw: v.yaw,
        vel: v.vel.toArray(), speed: v.speed, nitro: !!v.nitro, paint: v.paint,
        hull: v.hull, burn: v.burn, burnBlame: !!v.burnBlame, wreck: v.wreck, wreckAge: v.wreckAge,
        crashLock: v.crashLock, yawRate: v.yawRate,
        ai: v.ai, waypoint: v.waypoint, rotation: [v.mesh.rotation.x, v.yaw, v.mesh.rotation.z] })) };
  }
  function vector(data, fallback, limit = 2000) {
    return Array.isArray(data) && data.length === 3 && data.every(n => Number.isFinite(n) && Math.abs(n) <= limit) ? new THREE.Vector3(...data) : fallback.clone();
  }
  function restore(data) {
    if (!data || typeof data !== 'object') return false;
    active = clamp(Math.floor(finite(g.hero, active)), 0, 2); transition = null;
    for (const v of vehicles) {
      v.owner = null; v.hull = 100; v.burn = 0; v.wreck = false; v.wreckAge = 0;
      v.crashLock = 0; v.yawRate = 0; v.nitroActive = false; delete v.wallImpact;
      v.burnBlame = false; v.physicsRevision = (v.physicsRevision || 0) + 1;
      v.mesh.userData.paint?.(v.paint || v.homePaint);
    }
    if (Array.isArray(data.vehicles)) for (const saved of data.vehicles.slice(0, 100)) {
      if (!saved || typeof saved !== 'object') continue;
      const v = vehicles.find(v => v.id === saved.id && v.type === saved.type); if (!v) continue;
      v.pos.copy(vector(saved.pos, v.pos));
      if (v.type === 'boat') { if (!water(v.pos.x, v.pos.z)) v.pos.set(-198, -.32, 33); v.pos.y = -.32; }
      else if (!['heli', 'jet'].includes(v.type) && water(v.pos.x, v.pos.z)) v.pos.set(3, .18, 24);
      safePosition(v.pos, v.type === 'jet' ? 2.7 : 1.25, 1.65);
      v.yaw = wrap(finite(saved.yaw, v.yaw)); v.vel.copy(vector(saved.vel, new THREE.Vector3(), 100));
      v.speed = clamp(finite(saved.speed), -15, 80); v.nitro = saved.nitro === true;
      v.hull = clamp(finite(saved.hull, 100), 0, 100); v.wreck = saved.wreck === true;
      v.burn = v.wreck ? 0 : clamp(finite(saved.burn), 0, 12);
      v.burnBlame = saved.burnBlame === true;
      if (!v.wreck && v.hull <= 0 && !v.burn) v.burn = 6;
      v.wreckAge = clamp(finite(saved.wreckAge), 0, 1000);
      v.crashLock = clamp(finite(saved.crashLock), 0, 4); v.yawRate = clamp(finite(saved.yawRate), -5, 5);
      if (typeof saved.paint === 'string' && /^#[0-9a-f]{6}$/i.test(saved.paint)) { v.paint = saved.paint; v.mesh.userData.paint(v.paint); }
      if (v.wreck) { v.hull = 0; v.mesh.userData.paint?.('#25282b'); }
      v.ai = saved.ai === true && !!v.route; v.owner = null;
      v.waypoint = clamp(Math.floor(finite(saved.waypoint)), 0, 3);
      const rotation = vector(saved.rotation, new THREE.Vector3(), 10);
      v.mesh.rotation.set(clamp(rotation.x, -.6, .6), v.yaw, clamp(rotation.z, -.6, .6));
    }
    const claimed = new Set();
    for (let i = 0; i < heroes.length; i++) {
      const h = heroes[i], saved = Array.isArray(data.heroes) ? data.heroes[i] : null;
      h.vehicle = null; h.vel.set(0, 0, 0); h.parachute = false; h.falling = 0;
      if (saved && typeof saved === 'object') {
        h.pos.copy(safePosition(vector(saved.pos, h.pos)));
        h.yaw = wrap(finite(saved.yaw)); h.pitch = clamp(finite(saved.pitch, .035), -.85, .9);
        h.vel.copy(vector(saved.vel, new THREE.Vector3(), 80)); h.parachute = saved.parachute === true && h.pos.y > floorAt(h.pos) + 2;
        h.falling = clamp(finite(saved.falling), 0, 30);
        const v = vehicles.find(v => v.id === saved.vehicle);
        if (v && !v.wreck && !claimed.has(v.id)) { h.vehicle = v; v.owner = i; v.ai = false; claimed.add(v.id); h.pos.copy(v.pos); }
        else if (v?.wreck) h.pos.copy(safePosition(v.pos.clone().add(new THREE.Vector3(3, 0, 0))));
      }
    }
    const h = heroes[active];
    // Top-level fields also accept older saves that have no per-hero state.
    if (!Array.isArray(data.heroes)) {
      h.pos.copy(safePosition(vector(data.pos, h.pos))); h.yaw = wrap(finite(data.yaw)); h.pitch = clamp(finite(data.pitch, .035), -.85, .9);
      const v = vehicles.find(v => v.id === data.vehicle || (Number.isInteger(data.vehicle) && vehicles[data.vehicle] === v));
      if (v && !v.wreck) { h.vehicle = v; v.owner = active; v.ai = false; h.pos.copy(v.pos); }
      else if (v?.wreck) h.pos.copy(safePosition(v.pos.clone().add(new THREE.Vector3(3, 0, 0))));
    }
    g.vehicle = h.vehicle; g.pos.copy(h.vehicle ? h.vehicle.pos : h.pos); yaw = h.yaw; pitch = h.pitch;
    radioIndex = data.radio === -1 ? 3 : clamp(Math.floor(finite(data.radio)), 0, 3); currentSpeed = h.vehicle ? Math.hypot(h.vehicle.vel.x, h.vehicle.vel.z) : h.vel.length();
    for (const hero of heroes) { hero.mesh.position.copy(hero.pos); hero.mesh.visible = !hero.vehicle; hero.chute.visible = hero.parachute; }
    view(1); return true;
  }
  function respawn() {
    const h = heroes[active]; if (h.vehicle) { h.vehicle.owner = null; h.vehicle.vel.set(0, 0, 0); h.vehicle.speed = 0; }
    h.vehicle = null; g.vehicle = null; h.vel.set(0, 0, 0); h.parachute = false; h.falling = 0;
    g.pos.set(0, .18, 24); h.pos.copy(g.pos); yaw = 0; pitch = .035;
    h.mesh.position.copy(g.pos); h.mesh.visible = true; h.chute.visible = false; transition = null; currentSpeed = 0;
    // Keep a usable starter car at the respawn point without stealing another hero's car.
    let starter = vehicles[0];
    if (occupied(starter)) starter = vehicles.find(v => v.type === 'sport' && !occupied(v));
    if (starter) {
      resetVehicle(starter, new THREE.Vector3(3, .18, 24)); starter.ai = false; starter.yaw = 0; starter.mesh.rotation.set(0, 0, 0);
    }
    camera.position.set(.55, 1.7, 28.3); view(1); saveActive();
  }
  function resetVehicle(v, position = v.home) {
    v.pos.copy(safePosition(position.clone(), v.type === 'jet' ? 2.7 : 1.25, 1.65));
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
  function recoverVehicles(dt) {
    for (const v of vehicles) if (v.wreck) {
      v.wreckAge += dt;
      // Recycle only unseen, unoccupied vehicles; never visibly reset an explosion.
      if (v.wreckAge < 30 || g.pos.distanceTo(v.pos) < 70 || g.pos.distanceTo(v.home) < 70 ||
          heroes.some(h => h.pos.distanceTo(v.pos) < 35 || h.pos.distanceTo(v.home) < 20) ||
          vehicles.some(o => o !== v && o.pos.distanceTo(v.home) < 6)) continue;
      resetVehicle(v);
    }
  }
  function radar() { return vehicles.map(v => ({ x: v.pos.x, z: v.pos.z, kind: 'vehicle' })); }
  function cycleRadio() {
    radioIndex = (radioIndex + 1) % 4;
    notify(['電台：海岸流行', '電台：夜城節奏', '電台：沙漠搖滾', '電台已關閉'][radioIndex]);
    return radioIndex === 3 ? -1 : radioIndex;
  }
  camera.position.copy(g.pos).add(new THREE.Vector3(.55, 1.6, 4.3));
  view(1); g.aim = aim;
  return { update, interact, switchTo, radar, state, restore, respawn, nearVehicle, aim, look,
    collisionCars: () => vehicles, reconcile, wreckVehicle, recoverVehicles,
    get yaw() { return yaw; }, get speed() { return currentSpeed; },
    get radio() { return g.vehicle && radioIndex < 3 ? radioIndex : -1; }, cycleRadio };
}

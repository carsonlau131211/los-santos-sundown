import assert from 'node:assert/strict';
import test from 'node:test';
import { performance } from 'node:perf_hooks';
import { Scene, PerspectiveCamera, Vector3 } from 'three';
import { makeMotion } from '../src/motion.js';
import { makeTrafficPhysics } from '../src/traffic-physics.js';
import { ROADS, RING_LENGTH, RING_SPEED, WORLD_SIZE, groundAt, surfaceAt, isWater, nearestRoad } from '../src/atlas.js';

// Optional integration test: node tests/expedition-lap.mjs
// Include in the Node suite with LAP_CHECK=1 npm test. Kept opt-in because a
// complete 1/60 s lap executes tens of thousands of real swept-physics ticks.
// This is simulation evidence, NOT a browser lap or a GPU/RTX benchmark.
const enabled = !process.env.NODE_TEST_CONTEXT || process.env.LAP_CHECK === '1';
const STEP = 1 / 60, MAX_SIM_SECONDS = 11 * 60;
const MAX_WALL_SECONDS = Number(process.env.LAP_WALL_SECONDS || 120);
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));

function ringGeometry() {
  // Atlas subdivision/intersection suffixes are implementation details. route
  // is the stable belt marker; kind can be highway, bridge, or tunnel.
  const roads = ROADS.filter(r => r.route === 'ring');
  assert(roads.length > 0, 'Atlas must mark its belt segments with route=ring');
  let length = 0;
  const rows = roads.map(r => {
    const len = Math.hypot(r.bx - r.ax, r.bz - r.az);
    const row = { ...r, len, start: length }; length += len; return row;
  });
  for (let i = 0; i < rows.length; i++) {
    const a = rows[i], b = rows[(i + 1) % rows.length];
    assert(Math.hypot(a.bx - b.ax, a.bz - b.az, a.by - b.ay) < .001,
      `Ring is not ordered/closed at ${a.id} -> ${b.id}; adapt test ordering to atlas, not production`);
  }
  assert(Math.abs(length - RING_LENGTH) < .01, 'Marked ring and exported length differ');
  assert(RING_LENGTH > 33000 && RING_LENGTH < 35000, `Expected ~34 km ring, got ${RING_LENGTH}`);
  assert.equal(RING_SPEED, 86, 'Expected 86 m/s ring design speed');
  function pointAt(s) {
    s = ((s % length) + length) % length;
    const r = rows.find(r => s < r.start + r.len) || rows.at(-1);
    const t = (s - r.start) / r.len;
    return { x: r.ax + (r.bx - r.ax) * t, y: r.ay + (r.by - r.ay) * t, z: r.az + (r.bz - r.az) * t };
  }
  function project(p, previousIndex) {
    let best;
    function consider(i) {
      const r = rows[i], dx = r.bx - r.ax, dz = r.bz - r.az;
      const t = clamp(((p.x - r.ax) * dx + (p.z - r.az) * dz) / (r.len * r.len), 0, 1);
      const distance = Math.hypot(p.x - r.ax - dx * t, p.z - r.az - dz * t);
      if (!best || distance < best.distance) best = { index: i, distance, y: r.ay + (r.by - r.ay) * t, s: r.start + r.len * t, r };
    }
    if (previousIndex === undefined) rows.forEach((_, i) => consider(i));
    else for (let d = -5; d <= 5; d++) consider((previousIndex + d + rows.length) % rows.length);
    if (best.distance > 60) rows.forEach((_, i) => consider(i));
    return best;
  }
  return { rows, length, pointAt, project };
}

test('sport car completes the actual atlas ring through throttle/steering and traffic physics', { skip: !enabled }, () => {
  assert(Number.isFinite(MAX_WALL_SECONDS) && MAX_WALL_SECONDS > 0, 'LAP_WALL_SECONDS must be positive');
  const started = performance.now(), ring = ringGeometry();
  // Empty-city fixture omits scenery, props, pedestrians and ambient cars. The
  // street spawn predicate rejects ambient AI placement (motion uses fixtures
  // only for traffic spawning, not driving). Terrain, levels, water, bounds,
  // vehicle models, motion, highway lookup and swept physics remain production.
  const world = { bounds: WORLD_SIZE / 2, solids: [], groundAt, surfaceAt, onWater: isWater,
    street: { blocksPoint: () => true } };
  const scene = new Scene(), camera = new PerspectiveCamera(64, 1, .12, 1150);
  const g = { pos: new Vector3(0, .18, 24), hero: 0, skill: 0, vehicle: null, hp: 100,
    notify() {}, sfx() {}, damage(n) { this.hp -= n; } };
  const motion = makeMotion(scene, camera, world, g);
  // collisionCars() exposes the stable live array. Remove only unoccupied city
  // actors during fixture setup, before restore/the lap; keep the real v0 actor.
  const actors = motion.collisionCars();
  for (const actor of actors.slice(1)) actor.mesh.removeFromParent();
  actors.splice(1);
  const first = ring.rows.find(r => r.kind === 'highway');
  assert(first, 'Ring has no marked highway spawn');
  const startS = first.start + first.len * .5, spawn = ring.pointAt(startS);
  const heading = Math.atan2(-(first.bx - first.ax), -(first.bz - first.az));
  // Normal legacy v1 save: stationary starter sport, no hull/physics overrides,
  // nitro, skill, custom acceleration, roadId, or AI path following.
  const save = { version: 1, hero: 0, pos: [spawn.x, spawn.y, spawn.z], yaw: heading,
    vehicle: 'v0', radio: 0, vehicles: [{ id: 'v0', type: 'sport',
      pos: [spawn.x, spawn.y, spawn.z], yaw: heading, vel: [0, 0, 0],
      speed: 0, nitro: false, ai: false, waypoint: 0 }] };
  assert(motion.restore(JSON.parse(JSON.stringify(save))), 'v1 save restore failed');
  const car = g.vehicle;
  assert.equal(car?.type, 'sport'); assert.equal(car.hull, 100);
  assert(car.pos.distanceTo(new Vector3(spawn.x, spawn.y, spawn.z)) < .01, 'Spawn must stay on marked ring');
  const physics = makeTrafficPhysics(scene, world, g, motion, { collisionCars: () => [] });
  const initialRevision = car.physicsRevision;
  let q = ring.project(car.pos), previousS = q.s, progress = 0, totalDistance = 0, ringDistance = 0;
  let maxSpeed = 0, maxRoadOffset = 0, maxStepDistance = 0, simSeconds = 0, duty = 0;
  let reached = false, failure = '', lastLog = 0, nearDesignTicks = 0;
  const visited = new Set(), kindTicks = {}, samples = [];
  const old = new Vector3();
  // Pulse-density controller emits only W, A, D (z=1, x in {-1,0,1}).
  // It reads the car's world position/yaw and a lookahead on ROADS. It never
  // writes a position, velocity, yaw, speed, or physics constant during the lap.
  for (let tick = 0; tick < Math.round(MAX_SIM_SECONDS / STEP); tick++) {
    const speed = Math.hypot(car.vel.x, car.vel.z);
    const target = ring.pointAt(q.s + Math.max(24, speed * .65));
    const desiredYaw = Math.atan2(-(target.x - car.pos.x), -(target.z - car.pos.z));
    const gain = 1.5 / (1 + speed / 42);
    const command = clamp(-wrap(desiredYaw - car.yaw) * 3 / gain, -1, 1);
    duty += command;
    let x = 0;
    if (duty >= .5) { x = 1; duty -= 1; }
    else if (duty <= -.5) { x = -1; duty += 1; }
    old.copy(car.pos);
    physics.before();
    motion.update(STEP, STEP, (tick + 1) * STEP,
      { x, z: 1, up: false, down: false, boost: false, jumpPressed: false });
    physics.step(STEP, STEP);
    simSeconds = (tick + 1) * STEP;
    const stepDistance = Math.hypot(car.pos.x - old.x, car.pos.z - old.z);
    maxStepDistance = Math.max(maxStepDistance, stepDistance);
    totalDistance += stepDistance;
    q = ring.project(car.pos, q.index);
    let ds = q.s - previousS;
    if (ds < -ring.length / 2) ds += ring.length;
    if (ds > ring.length / 2) ds -= ring.length;
    progress += ds; previousS = q.s;
    const onRing = q.distance <= q.r.width / 2 && Math.abs(car.pos.y - q.y) < 2;
    if (onRing) { ringDistance += stepDistance; visited.add(q.index); }
    maxRoadOffset = Math.max(maxRoadOffset, q.distance);
    const actualSpeed = Math.hypot(car.vel.x, car.vel.z);
    maxSpeed = Math.max(maxSpeed, actualSpeed);
    if (actualSpeed >= RING_SPEED * .95) nearDesignTicks++;
    kindTicks[q.r.kind] = (kindTicks[q.r.kind] || 0) + 1;
    if (tick % 600 === 0) samples.push({ seconds: +simSeconds.toFixed(2), progressM: +progress.toFixed(2), speedMps: +actualSpeed.toFixed(2), roadOffsetM: +q.distance.toFixed(2), kind: q.r.kind });
    if (stepDistance > 4 || car.physicsRevision !== initialRevision) { failure = 'Nonphysical position jump or reset detected'; break; }
    if (g.vehicle !== car || g.hp <= 0 || car.wreck) { failure = 'Driver died, left the sport car, or car wrecked'; break; }
    if (progress >= ring.length) { reached = true; break; }
    if (tick % 600 === 0) {
      const wall = (performance.now() - started) / 1000;
      if (wall > MAX_WALL_SECONDS) { failure = `Wall-time budget ${MAX_WALL_SECONDS}s exhausted before full simulation`; break; }
      if (wall - lastLog > 10) { console.log(`lap progress: sim=${simSeconds.toFixed(1)}s distance=${progress.toFixed(0)}m wall=${wall.toFixed(1)}s`); lastLog = wall; }
    }
  }
  const coveredLength = [...visited].reduce((sum, i) => sum + ring.rows[i].len, 0);
  const projection = nearestRoad(car.pos.x, car.pos.z, car.pos.y);
  const report = { evidence: 'Node simulation only; no browser/GPU claim',
    completed: reached, failure: failure || (reached ? null : '11-minute simulation limit reached'),
    simulationSeconds: +simSeconds.toFixed(3), wallSeconds: +((performance.now() - started) / 1000).toFixed(3),
    ringLengthM: +RING_LENGTH.toFixed(3), designSpeedMps: RING_SPEED,
    actualUnwrappedProgressM: +progress.toFixed(3), actualPathM: +totalDistance.toFixed(3),
    ringTrajectoryFraction: +(ringDistance / Math.max(totalDistance, 1)).toFixed(5),
    ringCoverageFraction: +(coveredLength / ring.length).toFixed(5), maxSpeedMps: +maxSpeed.toFixed(3),
    secondsNearDesignSpeed: +(nearDesignTicks * STEP).toFixed(3), maxRoadOffsetM: +maxRoadOffset.toFixed(3),
    maxTickTravelM: +maxStepDistance.toFixed(3), kinds: kindTicks,
    trafficPhysics: physics.diagnostics(), finalPosition: car.pos.toArray(),
    nearestRoadShape: { kind: projection?.kind ?? null, segmentKind: projection?.segment?.kind ?? null }, samples };
  console.log('LAP_REPORT ' + JSON.stringify(report));
  const hint = 'Integration hint: atlas nearestRoad returns {segment,...}; inspect motion highway lookup (road.kind versus road.segment.kind) and preserve ring highway eligibility through tunnel/bridge segments. No production overrides were used.';
  assert(reached, `${report.failure}; actual ${progress.toFixed(1)}/${ring.length.toFixed(1)}m in ${simSeconds.toFixed(1)}s. ${hint}`);
  assert(ringDistance / totalDistance >= .9, 'At least 90% of actual travelled distance must remain on the ring pavement/level');
  assert(coveredLength / ring.length >= .9, 'At least 90% of marked ring geometry must be visited');
  assert(maxSpeed >= RING_SPEED * .95, `Sport never approached exported ring speed: ${maxSpeed.toFixed(2)}m/s. ${hint}`);
  assert(nearDesignTicks * STEP >= 10, 'Design speed must be sustained, not a one-tick collision spike');
  assert(car.pos.distanceTo(new Vector3(spawn.x, spawn.y, spawn.z)) < 20, 'Complete unwrapped lap must return near initial spawn');
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { makeWorld } from '../src/world.js';
import { makeAction } from '../src/action.js';
import { makeTrafficPhysics } from '../src/traffic-physics.js';
import { nearestRoad } from '../src/atlas.js';

// Headless public-API regression tests. No browser, storage, renderer, patched
// RNG, mutable police/air AI hooks, or changes to other test/source files.
// Only harness-owned player/vehicle movement is assigned directly below.
const clone = value => JSON.parse(JSON.stringify(value));
const near = (actual, expected, message, epsilon = 1e-7) =>
  assert.ok(Math.abs(actual - expected) <= epsilon, `${message}: ${actual} != ${expected}`);
const point = car => [car.x, car.y, car.z];
const wantedEvents = h => h.events.filter(e => /^wanted(?:Impact|Escape)$/.test(e.type));
const escapeEvents = h => h.events.filter(e => e.type === 'wantedEscape');

function harness(t, { realWorld = false, deferred = true, pos = [0, .18, 24] } = {}) {
  const scene = new THREE.Scene();
  const world = realWorld ? makeWorld(scene) : {
    bounds: 25000, groundY: .18, solids: [],
    surfaceAt: () => .18, onWater: () => false, querySolids: () => [],
  };
  const events = [], credits = [], saves = [];
  let action;
  const h = { scene, world, events, credits, saves, onCash: null, onSave: null };
  const player = {
    pos: new THREE.Vector3(...pos), hero: 0, hp: 100, skill: 0,
    weapon: 1, ammo: [0, 96, 150, 150, 20, 6], vehicle: null,
    deferWantedSettlement: deferred,
    notify() {}, sfx() {}, damage() {},
    event: (type, data) => events.push({ type, data: clone(data) }),
    addCash: amount => { credits.push(amount); h.onCash?.(amount); },
    save: () => { saves.push(clone(action.state())); h.onSave?.(); },
  };
  world.ensureAt?.(player.pos.x, player.pos.z);
  action = makeAction(scene, world, player);
  const step = dt => { action.update(dt, dt); if (deferred) action.finishFrame(); };
  const advance = (seconds, afterStep = () => {}) => {
    // Integer-indexed slices avoid an extra partial step from accumulated error.
    const count = Math.ceil(seconds / .05 - 1e-9);
    for (let i = 0; i < count; i++) {
      step(Math.min(.05, seconds - i * .05));
      afterStep(action.state());
    }
  };
  const teleportPlayer = (x, y, z) => {
    player.pos.set(x, y, z); // Explicitly allowed harness-owned player teleport.
    world.ensureAt?.(x, z);
  };
  Object.assign(h, { action, player, step, advance, teleportPlayer });
  t.after(() => { action.resetOnDown(); world.dispose?.(); });
  return h;
}

const activeSave = (stars, extras = {}) => ({
  mission: 'done', paid: true, stars, heat: [0, 1, 6, 13, 24, 38][stars],
  seen: false, hidden: 0, clock: 0, wanted: [], policeCars: [], ...extras,
});
const savedCar = (id, x, z, extras = {}) => ({
  id, x, y: .18, z, yaw: 0, vel: [0, 0, 0], hull: 73, hp: 131.4,
  fib: false, roadblock: false, crashLock: 0, ...extras,
});

function assertEscaped(h, { count = 1, reward = 1000 } = {}) {
  const s = h.action.state();
  assert.equal(s.stars, 0); assert.equal(s.heat, 0);
  assert.equal(s.hidden, 0); assert.equal(s.seen, false); assert.equal(s.escapePeak, 0);
  assert.equal(s.escapeCount, count); assert.equal(s.lastEscapeReward, reward);
  assert.deepEqual(s.wanted, []); assert.deepEqual(s.policeCars, []);
  assert.equal(s.policeAir, null); assert.deepEqual(h.action.collisionCars(), []);
  return s;
}

for (const reload of [true, false]) {
  test(`Real world: last sight target survives concealment ${reload ? 'and save/restore' : 'without reload'}, then pays $1000 at 15s`, t => {
    const h = harness(t, { realWorld: true });
    h.action.restore(activeSave(2, { policeCars: [
      savedCar('pursuit-1', 0, 65, { target: [0, .18, 24] }),
      savedCar('pursuit-2', 0, 80, { target: [0, .18, 24] }),
    ] }));
    assert.deepEqual(h.action.state().policeCars.map(c => c.id), ['pursuit-1', 'pursuit-2']);
    h.step(.05); // Both retained cars naturally see the actual player at z=24.
    assert.equal(h.action.state().seen, true); assert.equal(h.action.state().hidden, 0);
    assert.ok(h.action.state().policeCars.every(c => c.target[2] === 24));
    h.teleportPlayer(0, .18, 200);
    h.step(.05);
    const concealed = clone(h.action.state());
    assert.equal(concealed.seen, false); near(concealed.hidden, .05, 'first unseen tick');
    assert.equal(concealed.policeCars.length, 2, 'fixture retains both real pursuers');
    for (const c of concealed.policeCars) assert.deepEqual(c.target, [0, .18, 24]);
    if (reload) h.action.restore(concealed);
    const restored = h.action.state();
    near(restored.hidden, .05, 'saved unseen progress'); assert.equal(restored.seen, false);
    assert.deepEqual(restored.policeCars.map(c => c.target), [[0, .18, 24], [0, .18, 24]],
      'reload must not redirect last sight to the hidden player at z=200');
    if (reload) {
      assert.deepEqual(restored.policeCars.map(point), concealed.policeCars.map(point));
      assert.deepEqual(restored.policeCars.map(c => c.id), concealed.policeCars.map(c => c.id));
    }
    h.advance(14.94, s => {
      assert.equal(s.seen, false, 'continuous concealment must not acquire z=200 after reload');
      assert.equal(s.stars, 2); assert.equal(s.policeCars.length, 2);
      for (const c of s.policeCars) assert.deepEqual(c.target, [0, .18, 24]);
      assert.deepEqual(h.credits, []);
    });
    near(h.action.state().hidden, 14.99, 'just below 15 continuous unseen seconds');
    h.step(.01);
    assertEscaped(h); assert.deepEqual(h.credits, [1000]);
    assert.deepEqual(escapeEvents(h), [{ type: 'wantedEscape', data: { peakStars: 2, reward: 1000, count: 1 } }]);
    assert.equal(h.events.filter(e => e.type === 'policeSpawn').length, 0, 'no replacement/third car');
    h.advance(1); h.action.finishFrame();
    assertEscaped(h); assert.deepEqual(h.credits, [1000]);
  });
}

test('Legacy unseen cars without targets restore their own positions, never the hidden player', t => {
  const h = harness(t, { realWorld: true, pos: [0, .18, 200] });
  const cars = [savedCar('pursuit-1', 0, 65), savedCar('pursuit-2', 0, 80)];
  h.action.restore(activeSave(2, { hidden: 5, policeCars: cars }));
  const s = h.action.state();
  assert.equal(s.policeCars.length, 2); assert.equal(s.seen, false); near(s.hidden, 5, 'legacy hidden time');
  for (let i = 0; i < cars.length; i++) {
    assert.deepEqual(s.policeCars[i].target, point(cars[i]));
    assert.notDeepEqual(s.policeCars[i].target, h.player.pos.toArray());
  }
  h.step(.05);
  assert.equal(h.action.state().seen, false); near(h.action.state().hidden, 5.05, 'not reacquired');
  assert.deepEqual(h.action.state().policeCars.map(c => c.target), cars.map(point));
});

test('Saved car target validation rejects nonfinite, malformed and out-of-bounds points; inclusive limits survive', t => {
  const h = harness(t, { pos: [300, .18, 300] });
  const b = h.world.bounds;
  const invalid = [
    ['missing', undefined], ['null', null], ['object', { x: 0, y: .18, z: 24 }],
    ['short', [0, .18]], ['long', [0, .18, 24, 0]], ['string component', ['0', .18, 24]],
    ['NaN x', [NaN, .18, 24]], ['Infinity y', [0, Infinity, 24]], ['-Infinity z', [0, .18, -Infinity]],
    ['positive x bound', [b + .001, .18, 24]], ['negative x bound', [-b - .001, .18, 24]],
    ['positive z bound', [0, .18, b + .001]], ['negative z bound', [0, .18, -b - .001]],
    ['below y bound', [0, -1000.001, 24]], ['above y bound', [0, 4000.001, 24]],
  ];
  for (const [label, target] of invalid) {
    const car = savedCar('pursuit-1', 0, 65, { target });
    h.action.restore(activeSave(2, { hidden: 5, policeCars: [car] }));
    const s = h.action.state();
    assert.equal(s.policeCars.length, 1, `${label}: only target is invalid, not the car`);
    assert.deepEqual(s.policeCars[0].target, point(car), `${label}: safe unseen fallback is car.pos`);
    assert.notDeepEqual(s.policeCars[0].target, h.player.pos.toArray(), `${label}: never player fallback`);
    assert.deepEqual(h.player.pos.toArray(), [300, .18, 300], `${label}: restore never relocates player`);
  }
  for (const target of [[0, .18, 24], [b, -1000, -b], [-b, 4000, b]]) {
    h.action.restore(activeSave(2, { hidden: 5, policeCars: [savedCar('pursuit-1', 0, 65, { target })] }));
    assert.deepEqual(h.action.state().policeCars[0].target, target, 'valid bounded target is preserved exactly');
    assert.deepEqual(h.player.pos.toArray(), [300, .18, 300]);
  }
  assert.deepEqual(h.credits, []);
});

test('Zero-star stale hidden/peak/targets never award or synthesize an active pursuit', t => {
  const h = harness(t, { pos: [300, .18, 300] });
  h.action.restore(activeSave(0, { hidden: 99, escapePeak: 5, escapeCount: 7,
    policeCars: [savedCar('pursuit-1', 0, 65, { target: [0, .18, 24] })],
    policeAir: { pos: [20, 27.18, 24], target: [0, .18, 24], age: 10 },
  }));
  assert.equal(h.action.state().escapePeak, 0);
  h.advance(16); h.action.finishFrame();
  assertEscaped(h, { count: 7, reward: 0 }); assert.deepEqual(h.credits, []);
  assert.deepEqual(escapeEvents(h), []);
});

test('Main explicitly defers settlement and keeps motion -> action -> traffic -> street -> finishFrame order', () => {
  // main.js needs a browser to import; inspect just its production wiring, while
  // the following tests exercise real action/traffic behavior independently.
  const main = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  assert.match(main, /\bg\.deferWantedSettlement\s*=\s*true\b/);
  const frameStart = main.indexOf('function frame(now)');
  assert.ok(frameStart >= 0);
  const loopStart = main.indexOf('while(carry', frameStart);
  const loopEnd = main.indexOf('if(dead)break', loopStart);
  assert.ok(loopStart > frameStart && loopEnd > loopStart, 'fixed-step loop is identified');
  const loop = main.slice(loopStart, loopEnd);
  let previous = -1;
  for (const call of ['traffic.before', 'motion.update', 'action.update', 'traffic.step', 'world.street.step', 'action.finishFrame']) {
    const pattern = new RegExp(`\\b${call.replaceAll('.', '\\.')}\\s*\\(`, 'g');
    const matches = [...loop.matchAll(pattern)];
    assert.equal(matches.length, 1, `${call} executes exactly once in the fixed-step body`);
    assert.ok(matches[0].index > previous, `${call} stays after its predecessor`);
    previous = matches[0].index;
  }
});

function ownedActor(id, z, vz) {
  const mesh = new THREE.Group(); mesh.position.set(1000, .18, z);
  return { id, type: 'sport', mesh, pos: mesh.position, vel: new THREE.Vector3(0, 0, vz),
    yaw: vz > 0 ? Math.PI : 0, width: 2.2, length: 4.72,
    crashLock: 0, hull: 100, burn: 0, wreck: false, yawRate: 0 };
}

test('15s boundary: accepted real owned 12m/s traffic collision cancels same-frame escape before finishFrame', t => {
  const h = harness(t, { pos: [300, .18, 300] });
  h.action.restore(activeSave(3, { heat: 13, hidden: 14.99, policeCars: [
    savedCar('pursuit-1', 300, 365, { wreck: true }),
    savedCar('pursuit-2', 300, 380, { wreck: true }),
  ] }));
  assert.equal(h.action.state().policeCars.length, 2, 'saved wrecks occupy the two-body budget');
  const playerCar = ownedActor('player', 2.4, -12), stationaryBody = ownedActor('other', -2.4, 0);
  h.player.vehicle = playerCar;
  const motion = {
    collisionCars: () => [playerCar, stationaryBody],
    update: dt => playerCar.pos.addScaledVector(playerCar.vel, dt),
  };
  const traffic = makeTrafficPhysics(h.scene, h.world, h.player, motion, h.action);
  const dt = 1 / 60;
  traffic.before(); motion.update(dt); h.action.update(dt, dt);
  const pending = h.action.state();
  assert.equal(pending.stars, 3); assert.equal(pending.seen, false);
  assert.ok(pending.hidden > 15, 'this update crosses the escape threshold');
  assert.equal(pending.escapeCount, 0); assert.deepEqual(h.credits, []);
  assert.deepEqual(escapeEvents(h), [], 'update must not commit an early escape');
  traffic.step(dt, dt); // Uses real solver's direct action.reportImpact callback.
  assert.ok(traffic.diagnostics().contacts > 0, 'actual accepted contact, not a synthetic report');
  const contact = h.events.find(e => e.type === 'vehicleContact');
  assert.ok(contact); assert.deepEqual(new Set([contact.data.a, contact.data.b]), new Set(['player', 'other']));
  near(contact.data.relative, 12, 'accepted collision is exactly the 12m/s crime boundary');
  const impacted = h.action.state();
  assert.ok(impacted.stars >= 4); assert.equal(impacted.hidden, 0); assert.equal(impacted.escapeCount, 0);
  h.action.finishFrame(); h.action.finishFrame();
  assert.ok(h.action.state().stars >= 4); assert.equal(h.action.state().hidden, 0);
  assert.equal(h.action.state().escapeCount, 0); assert.equal(h.action.state().lastEscapeReward, 0);
  assert.deepEqual(h.credits, []); assert.deepEqual(escapeEvents(h), []);
  assert.deepEqual(wantedEvents(h), [{ type: 'wantedImpact', data: { speed: 12, playerSpeed: 12, stars: 4 } }]);
});

test('Uncontested boundary settles exactly once at finishFrame, including reentrant finish/save and reload', t => {
  const h = harness(t, { pos: [300, .18, 300] });
  let cashCalls = 0, saveCalls = 0;
  h.onCash = amount => {
    assert.equal(++cashCalls, 1); assert.equal(amount, 1500);
    assertEscaped(h, { reward: 1500 });
    h.action.finishFrame(); h.player.save();
  };
  h.onSave = () => { saveCalls++; assertEscaped(h, { reward: 1500 }); h.action.finishFrame(); };
  h.action.restore(activeSave(3, { hidden: 14.99 }));
  h.action.update(1 / 60, 1 / 60);
  assert.equal(h.action.state().stars, 3); assert.ok(h.action.state().hidden > 15);
  assert.equal(h.action.state().escapeCount, 0); assert.deepEqual(h.credits, []); assert.deepEqual(h.saves, []);
  h.action.finishFrame();
  assertEscaped(h, { reward: 1500 }); assert.deepEqual(h.credits, [1500]);
  assert.equal(cashCalls, 1); assert.ok(saveCalls > 0);
  assert.equal(escapeEvents(h).length, 1);
  assert.deepEqual(escapeEvents(h)[0].data, { peakStars: 3, reward: 1500, count: 1 });
  assert.ok(h.saves.length > 0); assert.ok(h.saves.every(s => s.stars === 0 && s.escapeCount === 1));
  h.action.finishFrame(); h.action.finishFrame();
  h.action.restore(clone(h.saves.at(-1))); h.action.finishFrame(); h.advance(16);
  assertEscaped(h, { reward: 1500 }); assert.deepEqual(h.credits, [1500]);
  assert.equal(cashCalls, 1); assert.equal(escapeEvents(h).length, 1);
});

test('Death after boundary update but before finishFrame cancels reward/count and never replays after reset', t => {
  const h = harness(t, { pos: [300, .18, 300] });
  h.action.restore(activeSave(3, { hidden: 14.99 }));
  h.action.update(1 / 60, 1 / 60);
  assert.ok(h.action.state().hidden > 15); assert.equal(h.action.state().stars, 3);
  h.player.hp = 0; // Harness-owned player dies in the later same-frame phase.
  h.action.finishFrame(); h.action.finishFrame();
  assert.deepEqual(h.credits, []); assert.equal(h.action.state().escapeCount, 0);
  assert.equal(h.action.state().lastEscapeReward, 0); assert.deepEqual(escapeEvents(h), []);
  h.action.resetOnDown(); h.action.finishFrame(); h.player.hp = 100; h.advance(16);
  assertEscaped(h, { count: 0, reward: 0 }); assert.deepEqual(h.credits, []); assert.deepEqual(escapeEvents(h), []);
});

test('Deferred bank escape still pays exactly $500000, not generic cash, and finish/save/reload cannot replay it', t => {
  const h = harness(t, { pos: [300, .18, 300] });
  let calls = 0;
  h.onCash = amount => {
    assert.equal(amount, 500000); assert.equal(++calls, 1);
    const s = assertEscaped(h, { reward: 0 });
    assert.equal(s.paid, true); assert.equal(s.mission, 'done');
    h.action.finishFrame(); h.player.save();
  };
  h.action.restore(activeSave(5, { mission: 'escape', paid: false, heat: 40, hidden: 14.99 }));
  assert.equal(h.action.state().policeAir, null, 'legacy hidden high-star save does not get new air sight');
  h.action.update(1 / 60, 1 / 60);
  assert.equal(h.action.state().stars, 5); assert.equal(h.action.state().paid, false);
  assert.ok(h.action.state().hidden > 15); assert.deepEqual(h.credits, []);
  h.action.finishFrame();
  const s = assertEscaped(h, { reward: 0 });
  assert.equal(s.mission, 'done'); assert.equal(s.paid, true); assert.deepEqual(h.credits, [500000]);
  assert.deepEqual(escapeEvents(h), [{ type: 'wantedEscape', data: { peakStars: 5, reward: 0, count: 1 } }]);
  assert.ok(h.saves.length > 0); assert.ok(h.saves.every(s => s.paid && s.mission === 'done'));
  h.action.finishFrame(); h.action.restore(clone(h.saves.at(-1))); h.action.finishFrame(); h.advance(16);
  assert.equal(calls, 1); assert.deepEqual(h.credits, [500000]); assert.equal(escapeEvents(h).length, 1);
});

function assertDryClearOBB(world, car) {
  const c = Math.cos(car.yaw), s = Math.sin(car.yaw), w = car.width / 2, l = car.length / 2;
  const ex = w * Math.abs(c) + l * Math.abs(s), ez = w * Math.abs(s) + l * Math.abs(c);
  assert.ok(Math.abs(car.pos.x) + ex <= world.bounds && Math.abs(car.pos.z) + ez <= world.bounds);
  for (const [sx, sz] of [[0, 0], [-1, -1], [-1, 1], [1, -1], [1, 1]]) {
    const x = car.pos.x + sx * w * c + sz * l * s, z = car.pos.z - sx * w * s + sz * l * c;
    assert.equal(world.onWater(x, z), false, 'whole body, not just center, stays dry');
    const floor = world.surfaceAt(x, z, car.pos.y);
    assert.ok(Number.isFinite(floor));
    assert.ok(Math.abs(floor - car.pos.y) <= 1.1 + 1e-7, 'all corners retain same-height support');
  }
  const boxes = [...world.solids, ...(world.querySolids?.(car.pos.x, car.pos.z, Math.hypot(ex, ez)) || [])];
  for (const box of boxes) {
    const minX = box.minX ?? box.x - box.w / 2, maxX = box.maxX ?? box.x + box.w / 2;
    const minZ = box.minZ ?? box.z - box.d / 2, maxZ = box.maxZ ?? box.z + box.d / 2;
    if (![minX, maxX, minZ, maxZ].every(Number.isFinite)) continue;
    const low = box.minY ?? box.y ?? 0;
    const high = box.maxY ?? box.height ?? ((box.y ?? 0) + (box.h ?? 30));
    if (car.pos.y + 1.8 <= low || car.pos.y >= high) continue;
    const dx = (minX + maxX) / 2 - car.pos.x, dz = (minZ + maxZ) / 2 - car.pos.z;
    const bw = (maxX - minX) / 2, bl = (maxZ - minZ) / 2;
    // Independent full separating-axis test: car corners/center alone would
    // miss a solid crossing a long rotated side.
    const separated = Math.abs(dx) >= bw + ex || Math.abs(dz) >= bl + ez ||
      Math.abs(dx * c - dz * s) >= w + bw * Math.abs(c) + bl * Math.abs(s) ||
      Math.abs(dx * s + dz * c) >= l + bw * Math.abs(s) + bl * Math.abs(c);
    assert.ok(separated, `full car OBB must clear solid ${box.id ?? `${minX},${minZ}`}`);
  }
}

test('Real world legacy offroad car at x=16 returns through a dry, clear, same-height decreasing-road-distance corridor', t => {
  const h = harness(t, { realWorld: true });
  const legacy = savedCar('pursuit-1', 16, 24); // No target, no crash lock, no wreck branch.
  h.action.restore(activeSave(2, { policeCars: [legacy] }));
  const restored = h.action.state().policeCars;
  assert.equal(restored.length, 1);
  for (const key of ['id', 'x', 'y', 'z', 'yaw', 'hull', 'hp', 'fib', 'roadblock', 'crashLock'])
    assert.equal(restored[0][key], legacy[key], `restore retains ${key}`);
  assert.deepEqual(restored[0].target, point(legacy));
  const body = h.action.collisionCars()[0], initial = body.pos.clone();
  const initialRoad = nearestRoad(initial.x, initial.z, initial.y);
  assert.ok(initialRoad && initialRoad.distance > initialRoad.segment.width / 2 - body.width / 2 - .15,
    'fixture really begins off pavement');
  assertDryClearOBB(h.world, body);
  let returningMoves = 0, travelled = 0;
  for (let i = 0; i < 40; i++) {
    const before = body.pos.clone(), road = nearestRoad(before.x, before.z, before.y);
    h.step(.05);
    assert.equal(h.action.collisionCars().length, 1, 'no deletion, replacement or additional pursuit body in 2s');
    assert.equal(h.action.collisionCars()[0], body, 'the same retained physics body moves; no respawn/teleport');
    assert.equal(h.action.state().policeCars[0].id, legacy.id);
    const movement = body.pos.distanceTo(before); travelled += movement;
    assert.ok(movement <= 22 * .05 + 1e-7, `bounded continuous chase travel, not teleport: ${movement}`);
    near(body.pos.y, .18, 'legacy corridor retains original elevation');
    const afterRoad = nearestRoad(body.pos.x, body.pos.z, body.pos.y);
    assert.ok(afterRoad && Math.abs(afterRoad.y - body.pos.y) < .2);
    const wasOffroad = road.distance > road.segment.width / 2 - body.width / 2 - .15;
    if (wasOffroad && movement > 1e-7) {
      returningMoves++;
      assert.ok(afterRoad.distance < road.distance, 'each actual offroad return step reduces distance to road');
    }
    assertDryClearOBB(h.world, body);
  }
  assert.ok(returningMoves > 0, 'regression must observe actual returning movement, not a frozen valid car');
  assert.ok(travelled > 0 && body.pos.distanceTo(initial) > 0, 'retained legacy car genuinely moves in 2s');
  assert.ok(nearestRoad(body.pos.x, body.pos.z, body.pos.y).distance < initialRoad.distance,
    'improves road proximity without requiring an immediate centerline snap');
  assert.equal(h.events.filter(e => e.type === 'policeSpawn').length, 0);
  assert.deepEqual(h.credits, []);
});

test('Saved high-star air pos/target/age survive hidden reload and never retarget or drop onto hidden player', t => {
  const h = harness(t, { realWorld: true, pos: [0, .18, 200] });
  const air = { pos: [18, 27.18, 42], target: [0, .18, 24], age: 8 };
  h.action.restore(activeSave(5, { hidden: 5, policeAir: air }));
  assert.deepEqual(h.action.state().policeAir, air, 'valid air save remains exact at restore');
  h.step(.05);
  let s = h.action.state();
  assert.equal(s.seen, false); near(s.hidden, 5.05, 'air cannot reacquire hidden z=200');
  assert.deepEqual(s.policeAir.target, air.target); near(s.policeAir.age, 8.05, 'saved air age advances');
  assert.ok(Math.hypot(s.policeAir.pos[0] - h.player.pos.x, s.policeAir.pos[2] - h.player.pos.z) > 100);
  const saved = clone(s); h.action.restore(saved);
  assert.deepEqual(h.action.state().policeAir, saved.policeAir);
  h.advance(.5, current => {
    assert.equal(current.seen, false);
    assert.deepEqual(current.policeAir.target, air.target, 'search remains in last-known neighborhood');
    assert.ok(Math.hypot(current.policeAir.pos[0], current.policeAir.pos[2] - 200) > 100);
  });
  s = h.action.state(); near(s.hidden, 5.55, 'air reload continues the concealment streak');
  assert.deepEqual(h.credits, []);
});

test('Hidden legacy/invalid five-star air saves do not immediately generate new air at the player', t => {
  const h = harness(t, { realWorld: true, pos: [0, .18, 200] });
  for (const policeAir of [undefined, null,
    { pos: [NaN, 27.18, 42], target: [0, .18, 24], age: 8 },
    { pos: [18, 27.18, 42], target: [0, .18, h.world.bounds + 1], age: 8 },
    { pos: [18, 4001, 42], target: [0, .18, 24], age: 8 },
  ]) {
    h.action.restore(activeSave(5, { hidden: 5, policeAir }));
    assert.equal(h.action.state().policeAir, null, 'invalid/absent save is not replaced over the concealed player');
    h.step(.05);
    assert.equal(h.action.state().policeAir, null); assert.equal(h.action.state().seen, false);
    near(h.action.state().hidden, 5.05, 'hidden legacy five-star progress remains intact');
  }
  // Even a legacy valid air snapshot with age=0 must not replay the 3s
  // player-tracking initialization after an already-established hidden streak.
  h.action.restore(activeSave(5, { hidden: 5,
    policeAir: { pos: [18, 27.18, 42], target: [0, .18, 24], age: 0 } }));
  assert.ok(h.action.state().policeAir.age >= 3);
  h.step(.05);
  assert.deepEqual(h.action.state().policeAir.target, [0, .18, 24]);
  assert.equal(h.action.state().seen, false); near(h.action.state().hidden, 5.05, 'age repair avoids initialization reacquisition');
  assert.deepEqual(h.credits, []);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { makeAction } from '../src/action.js';
import { SHOP_SITES } from '../src/shop-layout.js';
import {
  POLICE_CAR_LIMIT, POLICE_OFFICER_LIMIT, ESCAPE_SECONDS,
  ESCAPE_CASH_PER_STAR, IMPACT_CRIME_COOLDOWN, impactCrimeTier, escapeCash,
} from '../src/wanted-policy.js';

// Headless public-API harness: no renderer, DOM, storage, RNG replacement,
// private runtime hooks, shell input or mutation of pursuit entities.
// Teleports below explicitly move the harness-owned player, not police.
const clone = value => JSON.parse(JSON.stringify(value));
const near = (actual, expected, message) =>
  assert.ok(Math.abs(actual - expected) < 1e-7, `${message}: ${actual} != ${expected}`);
const refuges = [[10000, 10000], [-10000, -10000], [10000, -10000], [-10000, 10000]];

function harness(onCash) {
  const scene = new THREE.Scene();
  const world = {
    groundY: .18, bounds: 25000, solids: [], roads: [],
    surfaceAt: () => .18, querySolids: () => [], onWater: () => false,
    markers: { bank: { x: 9, z: -22 }, vault: { x: 23, z: -26 }, bag: { x: 29, z: -26 } },
  };
  const credits = [], events = [], notifications = [], saves = [], injuries = [];
  let action;
  const player = {
    pos: new THREE.Vector3(0, .18, 100), hero: 0, hp: 100,
    weapon: 1, ammo: [0, 100, 100, 100, 100, 100], skill: 0, vehicle: null,
    aim: () => new THREE.Vector3(0, 0, -1),
    notify: text => notifications.push(text), sfx: () => {},
    // Incoming combat is outside this policy test; record it without downing
    // the player while deliberately holding police sight in factory tests.
    damage: amount => injuries.push(amount),
    event: (name, detail) => events.push({ name, detail: clone(detail) }),
    addCash: amount => {
      credits.push(amount);
      onCash?.({ amount, action, player, credits, events, saves });
    },
    save: () => saves.push(clone(action.state())),
  };
  action = makeAction(scene, world, player);
  const place = (x, z, y = .18) => player.pos.set(x, y, z);
  const threats = () => [...action.state().wanted, ...action.state().policeCars];
  function farAway() {
    const points = refuges.filter(([x, z]) => threats().every(p => Math.hypot(x - p.x, z - p.z) > 1000));
    assert.ok(points.length, 'a refuge over 1000m from every public saved pursuit position exists');
    const [x, z] = points.find(([x, z]) => Math.hypot(x - player.pos.x, z - player.pos.z) > 1000) || points[0];
    place(x, z);
  }
  function step(simDt, realDt = 0, externalClock = 987654321) {
    action.update(realDt, simDt, externalClock);
  }
  function advance(seconds, beforeStep = () => {}, realDt = 0) {
    for (let remaining = seconds; remaining > 1e-8;) {
      const dt = Math.min(.05, remaining);
      beforeStep(); step(dt, realDt); remaining -= dt;
    }
  }
  function hiddenFor(seconds) {
    advance(seconds, () => {
      if (threats().some(p => Math.hypot(p.x - player.pos.x, p.z - player.pos.z) < 250)) farAway();
    });
  }
  function seenFor(seconds, check = () => {}) {
    advance(seconds, () => {
      const target = action.state().wanted[0] || action.state().policeCars[0];
      assert.ok(target, 'generated public pursuit position is available to hold sight');
      place(target.x + 12, target.z);
      check(action.state());
    });
    check(action.state());
  }
  function register(shop = SHOP_SITES[0]) {
    player.shopInterior = shop.id;
    place(shop.origin.x + shop.register.x, shop.origin.z + shop.register.z, shop.origin.y);
    return shop.id;
  }
  function beginHiding() {
    // High-star air AI initializes its last-seen target for the first 3s.
    // Hold organic police sight through initialization, then explicitly leave
    // every ground pursuer by >1000m. The timed 15s streak starts only afterward.
    if (action.state().stars >= 4) seenFor(3.1);
    farAway();
  }
  return { action, player, scene, world, credits, events, notifications, saves, injuries,
    step, advance, hiddenFor, seenFor, farAway, beginHiding, place, register };
}

function assertClean(action, count, reward) {
  const s = action.state();
  assert.equal(s.stars, 0); assert.equal(s.heat, 0); assert.equal(s.hidden, 0);
  assert.equal(s.seen, false); assert.equal(s.escapePeak, 0);
  assert.equal(s.escapeCount, count); assert.equal(s.lastEscapeReward, reward);
  assert.deepEqual(s.wanted, []); assert.deepEqual(s.policeCars, []);
  assert.deepEqual(action.collisionCars(), []);
  return s;
}

function activeSave(stars, extras = {}) {
  return { mission: 'ready', stars, hidden: 0, clock: 0, paid: false,
    wanted: [], policeCars: [], ...extras };
}

const legacyCars = () => [
  { id: 'pursuit-41', x: 0, y: .18, z: -80, fib: false, roadblock: true,
    yaw: .25, vel: [3, 0, -4], hull: 73, hp: 131.4, crashLock: .8 },
  { id: 'pursuit-42', x: 100, y: .18, z: 100, fib: true, roadblock: false,
    yaw: -.5, vel: [-6, 0, 8], hull: 47, hp: 84.6, crashLock: .4 },
  { id: 'pursuit-43', x: -100, y: .18, z: 100, fib: true, hull: 61, vel: [1, 0, 2] },
  { id: 'pursuit-44', x: 100, y: .18, z: -80, fib: false, hull: 82, vel: [2, 0, 1] },
  { id: 'pursuit-45', x: -100, y: .18, z: -80, fib: true, hull: 93, vel: [-2, 0, 1] },
  { id: 'pursuit-46', x: 0, y: .18, z: 180, fib: false, hull: 35, vel: [1, 0, -2] },
];
const legacyOfficers = () => Array.from({ length: 6 }, (_, i) => ({
  x: 20 + i * 10, y: .18, z: -80, hp: i === 1 ? 111 : 90, fib: i === 1,
}));

// Pure policy boundaries include both sides of every tier and invalid input.
test('1.3.7 policy constants are the two-car/two-officer, 15s, $500 rules', () => {
  assert.equal(POLICE_CAR_LIMIT, 2); assert.equal(POLICE_OFFICER_LIMIT, 2);
  assert.equal(ESCAPE_SECONDS, 15); assert.equal(ESCAPE_CASH_PER_STAR, 500);
  assert.equal(IMPACT_CRIME_COOLDOWN, 1.5);
});

test('impactCrimeTier tests every 12/24/36/48/60 boundary and clamps to five', () => {
  for (let tier = 1; tier <= 5; tier++) {
    const speed = tier * 12;
    assert.equal(impactCrimeTier(speed - .001), tier - 1, `below ${speed}`);
    assert.equal(impactCrimeTier(speed), tier, `at ${speed}`);
    assert.equal(impactCrimeTier(speed + .001), tier, `above ${speed}`);
  }
  assert.equal(impactCrimeTier(0), 0); assert.equal(impactCrimeTier(-100), 0);
  assert.equal(impactCrimeTier(600), 5);
});

test('impactCrimeTier uses min(relativeSpeed, playerSpeed), not an AI car speed', () => {
  for (const [relative, own, expected] of [[60, 0, 0], [60, 11.999, 0], [60, 12, 1],
    [60, 24, 2], [24, 60, 2], [36, 48, 3], [48, 36, 3], [60, 60, 5], [12, -1, 0]]) {
    assert.equal(impactCrimeTier(relative, own), expected, `${relative}/${own}`);
  }
});

test('impactCrimeTier rejects nonfinite and nonnumeric values in either argument', () => {
  for (const invalid of [NaN, Infinity, -Infinity, '60', '', null, {}, [], true]) {
    assert.equal(impactCrimeTier(invalid), 0);
    assert.equal(impactCrimeTier(60, invalid), 0);
    assert.equal(impactCrimeTier(invalid, 60), 0);
  }
  assert.equal(impactCrimeTier(60, undefined), 5, 'undefined retains the documented default');
});

test('escapeCash floors and bounds a peak to zero through five stars', () => {
  for (let stars = 0; stars <= 5; stars++) assert.equal(escapeCash(stars), stars * 500);
  for (const invalid of [-10, NaN, null, undefined, 'invalid']) assert.equal(escapeCash(invalid), 0);
  assert.equal(escapeCash(2.9), 1000); assert.equal(escapeCash(99), 2500);
});

test('fresh state exposes revision and clean escape accounting', () => {
  const h = harness(), s = h.action.state();
  assert.equal(s.wantedRevision, 1); assert.equal(s.policeCarLimit, 2);
  assertClean(h.action, 0, 0);
  assert.deepEqual(h.credits, []); assert.equal(s.mission, 'ready');
});

test('reportImpact defaults player speed and creates exact initial tiers 1..5', () => {
  for (let tier = 1; tier <= 5; tier++) {
    const h = harness();
    assert.equal(h.action.reportImpact(12 * tier), true);
    assert.equal(h.action.state().stars, tier); assert.equal(h.action.state().escapePeak, tier);
    assert.deepEqual(h.events, [{ name: 'wantedImpact', detail: { speed: tier * 12, playerSpeed: tier * 12, stars: tier } }]);
    assert.deepEqual(h.credits, []);
  }
});

test('reportImpact invalid/slow/stationary/dead calls do not consume a valid crime', () => {
  const h = harness();
  for (const [speed, own] of [[NaN, 60], [Infinity, 60], [60, NaN], [60, Infinity],
    ['60', 60], [60, '60'], [11.999, 60], [60, 0], [60, 11.999]]) {
    assert.equal(h.action.reportImpact(speed, own), false);
    assert.equal(h.action.state().stars, 0); assert.equal(h.action.state().heat, 0);
  }
  h.player.hp = 0; assert.equal(h.action.reportImpact(60), false);
  h.player.hp = -1; assert.equal(h.action.reportImpact(60), false);
  assert.deepEqual(h.events, []);
  h.player.hp = 100; assert.equal(h.action.reportImpact(12, 12), true);
  assert.equal(h.action.state().stars, 1);
});

test('impact deduplication is exactly 1.5 simulation seconds, not visual/external time', () => {
  const h = harness();
  assert.equal(h.action.reportImpact(12), true);
  const initial = h.action.state();
  assert.equal(h.action.reportImpact(60), false);
  assert.equal(h.action.state().heat, initial.heat); assert.equal(h.events.length, 1);
  h.step(0, 100, 1e12);
  assert.equal(h.action.state().clock, 0); assert.equal(h.action.reportImpact(60), false);
  h.advance(1.49); near(h.action.state().clock, 1.49, 'sim clock before cooldown');
  assert.equal(h.action.reportImpact(12), false);
  h.advance(.01); near(h.action.state().clock, 1.5, 'sim clock at cooldown');
  assert.equal(h.action.reportImpact(12), true, `1.5s boundary should accept a crime at sim clock ${h.action.state().clock}`);
  assert.equal(h.action.state().stars, 2); assert.equal(h.events.filter(e=>e.name==='wantedImpact').length, 2);
});

test('successful low-tier impacts escalate 1 -> 2 -> 3 -> 4 -> 5 and stay capped', () => {
  const h = harness();
  for (let i = 1; i <= 7; i++) {
    if (i > 1) h.advance(1.501); // Exact 1.5s is isolated in the boundary test above.
    assert.equal(h.action.reportImpact(12), true);
    assert.equal(h.action.state().stars, Math.min(i, 5));
    assert.equal(h.action.state().escapePeak, Math.min(i, 5));
    assert.equal(h.action.state().hidden, 0);
    assert.equal(h.action.reportImpact(60), false, 'same-clock duplicate never raises a tier');
  }
  assert.equal(h.events.filter(e => e.name === 'wantedImpact').length, 7);
});

test('a higher impact tier jumps immediately; player speed still limits the jump', () => {
  const h = harness();
  assert.equal(h.action.reportImpact(60, 12), true); assert.equal(h.action.state().stars, 1);
  h.advance(1.501);
  assert.equal(h.action.reportImpact(48, 60), true); assert.equal(h.action.state().stars, 4);
  h.advance(1.501);
  assert.equal(h.action.reportImpact(60, 0), false); assert.equal(h.action.state().stars, 4);
  assert.equal(h.action.reportImpact(12), true); assert.equal(h.action.state().stars, 5);
});

test('robRegister invalid player/shop/range/floor gates never award cash or heat', () => {
  const h = harness(), shop = SHOP_SITES[0];
  assert.equal(h.action.robRegister('not-a-shop'), false);
  assert.equal(h.action.robRegister(shop.id), false);
  h.register(); h.player.shopInterior = SHOP_SITES[1].id;
  assert.equal(h.action.robRegister(shop.id), false);
  h.register(); h.player.vehicle = {};
  assert.equal(h.action.robRegister(shop.id), false);
  h.player.vehicle = null; h.player.hp = 0;
  assert.equal(h.action.robRegister(shop.id), false);
  h.player.hp = 100; h.player.pos.x += shop.registerReach + .01;
  assert.equal(h.action.robRegister(shop.id), false);
  h.register(); h.player.pos.y += .61;
  assert.equal(h.action.robRegister(shop.id), false);
  assert.equal(h.action.state().heat, 0); assert.equal(h.action.state().stars, 0);
  assert.deepEqual(h.credits, []); assert.deepEqual(h.action.state().shopRobberies, {});
});

test('successful registers add six heat, at least two stars, then escalate; payout stays $2000..5000', () => {
  const h = harness();
  const first = h.register(); assert.equal(h.action.robRegister(first), true);
  let s = h.action.state();
  assert.equal(s.heat, 6); assert.equal(s.stars, 2); assert.equal(s.escapePeak, 2);
  assert.equal(s.shopRobberies[first].count, 1); assert.equal(s.shopRobberies[first].readyAt, 600);
  assert.ok(Number.isInteger(h.credits[0]) && h.credits[0] >= 2000 && h.credits[0] <= 5000);
  const second = h.register(SHOP_SITES[1]); assert.equal(h.action.robRegister(second), true);
  s = h.action.state(); assert.equal(s.heat, 12); assert.equal(s.stars, 3); assert.equal(s.escapePeak, 3);
  assert.equal(h.credits.length, 2); assert.ok(h.credits.every(n => n >= 2000 && n <= 5000));
  assert.equal(h.action.robRegister(second), true, 'cooldown interaction is handled but not paid');
  assert.equal(h.credits.length, 2); assert.equal(h.action.state().heat, 12);
  assert.equal(h.action.state().stars, 3); assert.equal(h.action.shopRobberyInfo(second).count, 1);
});

test('later successful register robberies keep escalating to the five-star cap', () => {
  const h = harness(), id = h.register();
  for (let count = 1; count <= 5; count++) {
    if (count > 1) {
      const saved = clone(h.action.state());
      h.action.restore({ ...saved, clock: saved.shopRobberies[id].readyAt + .001 });
    }
    assert.equal(h.action.robRegister(id), true);
    assert.equal(h.action.state().stars, Math.min(count + 1, 5));
    assert.equal(h.action.state().heat, count * 6);
    assert.equal(h.action.state().escapePeak, Math.min(count + 1, 5));
    assert.equal(h.action.shopRobberyInfo(id).count, count);
    assert.equal(h.credits.length, count);
  }
});

test('a successful register robbery resets a prior unseen streak as a new crime', () => {
  const h = harness(); h.action.restore(activeSave(2, { escapePeak: 2, heat: 6 }));
  h.farAway(); h.hiddenFor(4); near(h.action.state().hidden, 4, 'prior unseen streak');
  const id = h.register(); assert.equal(h.action.robRegister(id), true);
  assert.equal(h.action.state().hidden, 0); assert.equal(h.action.state().stars, 3);
  assert.equal(h.action.state().heat, 12); assert.equal(h.action.state().escapePeak, 3);
  assert.equal(h.credits.length, 1);
});

test('register cooldown and consumption survive reentrant callbacks and save/restore', () => {
  let reentries = 0;
  const h = harness(({ action, amount }) => {
    if (amount < 2000 || amount > 5000) return;
    assert.equal(action.state().shopRobberies[SHOP_SITES[0].id].count, ++reentries);
    assert.equal(action.robRegister(SHOP_SITES[0].id), true);
    action.update(.25, 0, 1e12);
  });
  const id = h.register(); assert.equal(h.action.robRegister(id), true);
  assert.equal(h.credits.length, 1); assert.equal(reentries, 1);
  const saved = clone(h.action.state()); h.action.restore(saved);
  assert.equal(h.action.robRegister(id), true); assert.equal(h.credits.length, 1);
  // A saved timestamp fixture approaches the original 600s deadline without
  // simulating ten minutes of unrelated pedestrian AI or granting an escape.
  h.action.restore({ ...saved, stars: 0, heat: 0, hidden: 0, escapePeak: 0, clock: 599.99 });
  near(h.action.shopRobberyInfo(id).remaining, .01, 'saved cooldown remaining');
  h.step(0, 100, 1e12); assert.equal(h.action.robRegister(id), true);
  assert.equal(h.credits.length, 1, 'real time cannot bypass register cooldown');
  h.advance(.011); assert.equal(h.action.shopRobberyInfo(id).remaining, 0);
  assert.equal(h.action.robRegister(id), true); assert.equal(h.credits.length, 2);
  assert.equal(h.action.shopRobberyInfo(id).count, 2);
  near(h.action.shopRobberyInfo(id).remaining, 600, 'new successful robbery resets 600s cooldown');
});

test('being seen resets hidden time; a new successful crime also resets a hiding streak', () => {
  const h = harness();
  h.action.restore(activeSave(2, { hidden: 8, escapePeak: 2, wanted: [{ x: 0, y: .18, z: -80, hp: 90 }] }));
  h.place(0, -60); h.step(.05);
  assert.equal(h.action.state().seen, true); assert.equal(h.action.state().hidden, 0);
  h.farAway(); h.hiddenFor(4);
  assert.equal(h.action.state().seen, false); near(h.action.state().hidden, 4, 'unseen streak');
  assert.equal(h.action.reportImpact(12), true);
  assert.equal(h.action.state().hidden, 0); assert.equal(h.action.state().stars, 3);
  h.hiddenFor(1); near(h.action.state().hidden, 1, 'new hiding streak');
  assert.equal(h.action.reportImpact(60), false, 'deduplicated report is not a new crime');
  near(h.action.state().hidden, 1, 'rejected report must not erase hiding progress');
});

test('all five stars clear together at 15 sim seconds, not 14.99 or elapsed visual time', () => {
  const h = harness(); assert.equal(h.action.reportImpact(60), true);
  h.step(.05); assert.ok(h.action.state().policeCars.length > 0, 'real crime generates police');
  h.beginHiding(); const start = h.action.state().clock;
  h.hiddenFor(14.99);
  assert.equal(h.action.state().stars, 5); near(h.action.state().hidden, 14.99, 'just below escape boundary');
  assert.deepEqual(h.credits, []);
  h.step(0, 100, 1e12); assert.equal(h.action.state().stars, 5);
  h.hiddenFor(.01);
  near(h.action.state().clock - start, 15, 'escape uses simulation time');
  assertClean(h.action, 1, 2500); assert.deepEqual(h.credits, [2500]);
  assert.deepEqual(h.events.filter(e => e.name === 'wantedEscape'), [
    { name: 'wantedEscape', detail: { peakStars: 5, reward: 2500, count: 1 } },
  ]);
  h.hiddenFor(16); h.action.interact(); assert.deepEqual(h.credits, [2500]);
  assertClean(h.action, 1, 2500);
});

test('generic escape consumes state/count before addCash, even on reentrant update/save', () => {
  let callbacks = 0;
  const h = harness(({ amount, action }) => {
    assert.equal(amount, 2500); assert.equal(++callbacks, 1);
    assertClean(action, 1, 2500);
    action.update(.05, .05, 1e12);
    assertClean(action, 1, 2500);
  });
  h.action.reportImpact(60); h.step(.05); h.beginHiding(); h.hiddenFor(15);
  assert.equal(callbacks, 1); assert.deepEqual(h.credits, [2500]);
  assert.ok(h.saves.length > 0, 'dirty completion reaches the public save callback');
  assertClean(h.action, 1, 2500);
  const saved = clone(h.action.state()); h.action.restore(saved); h.hiddenFor(16);
  assert.deepEqual(h.credits, [2500]); assertClean(h.action, 1, 2500);
});

test('peak stars determine generic cash and later independent crimes pay once each', () => {
  const h = harness();
  h.action.restore(activeSave(2, { escapePeak: 5 })); h.farAway(); h.hiddenFor(15);
  assertClean(h.action, 1, 2500); assert.deepEqual(h.credits, [2500]);
  assert.equal(h.action.reportImpact(12), true); assert.equal(h.action.state().escapePeak, 1);
  h.farAway(); h.hiddenFor(15);
  assertClean(h.action, 2, 500); assert.deepEqual(h.credits, [2500, 500]);
});

test('zero-star restore never replays an escape from stale peak/hidden/reward fields', () => {
  const h = harness();
  for (const extra of [
    { escapePeak: 5, hidden: 15, escapeCount: 0, lastEscapeReward: 0 },
    { escapePeak: 5, hidden: 99, escapeCount: 7, lastEscapeReward: 2500 },
    {},
  ]) {
    h.action.restore(activeSave(0, extra));
    assert.equal(h.action.state().escapePeak, 0);
    h.hiddenFor(16);
    assert.equal(h.action.state().escapeCount, extra.escapeCount || 0);
    assert.equal(h.action.state().stars, 0);
  }
  assert.deepEqual(h.credits, []);
  assert.equal(h.events.filter(e => e.name === 'wantedEscape').length, 0);
});

test('legacy active wanted with no revision/peak/count can still escape normally', () => {
  const h = harness();
  h.action.restore(activeSave(3, { wanted: [{ x: 0, y: .18, z: -80, hp: 90 }] }));
  assert.equal(h.action.state().wantedRevision, 1); assert.equal(h.action.state().escapePeak, 3);
  h.farAway(); h.hiddenFor(15);
  assertClean(h.action, 1, 1500); assert.deepEqual(h.credits, [1500]);
});

test('death and reset clear without counting or paying a clean escape', () => {
  const h = harness(); h.action.reportImpact(60); h.step(.05); h.beginHiding(); h.hiddenFor(14.99);
  near(h.action.state().hidden, 14.99, 'death fixture is just before escape');
  h.player.hp = 0; h.hiddenFor(.02);
  assert.deepEqual(h.credits, []); assert.equal(h.action.state().escapeCount, 0);
  assert.equal(h.action.reportImpact(60), false);
  h.action.resetOnDown(); assertClean(h.action, 0, 0);
  h.player.hp = 100; h.hiddenFor(16); assert.deepEqual(h.credits, []);
  h.action.restore(activeSave(4)); h.action.resetOnDown(); h.hiddenFor(16);
  assertClean(h.action, 0, 0); assert.deepEqual(h.credits, []);
  assert.equal(h.events.filter(e => e.name === 'wantedEscape').length, 0);
});

test('reset after a prior rewarded escape preserves consumed count, never adds a reward', () => {
  const h = harness(); h.action.reportImpact(12); h.farAway(); h.hiddenFor(15);
  assertClean(h.action, 1, 500);
  h.action.reportImpact(60); h.action.resetOnDown(); h.hiddenFor(16);
  assertClean(h.action, 1, 500); assert.deepEqual(h.credits, [500]);
});

test('legacy bank escape resumes for exactly $500000, no extra generic cash, reentrancy safe', () => {
  let callbacks = 0;
  const h = harness(({ amount, action }) => {
    assert.equal(amount, 500000); assert.equal(++callbacks, 1);
    const s = assertClean(action, 1, 0);
    assert.equal(s.mission, 'done'); assert.equal(s.paid, true);
    action.update(.05, .05, 1e12);
    assert.equal(action.state().paid, true);
  });
  h.action.restore(activeSave(5, { mission: 'escape', heat: 40,
    wanted: [{ x: 0, y: .18, z: -80, hp: 90 }], policeCars: legacyCars().slice(0, 2) }));
  assert.equal(h.action.state().escapePeak, 5); h.beginHiding(); h.hiddenFor(14.99);
  near(h.action.state().hidden, 14.99, 'legacy bank is just below the escape boundary');
  assert.equal(h.action.state().stars, 5); assert.deepEqual(h.credits, []);
  h.hiddenFor(.01); assert.deepEqual(h.credits, [500000]);
  assert.equal(h.action.state().mission, 'done'); assert.equal(h.action.state().paid, true);
  assert.equal(h.events.filter(e => e.name === 'wantedEscape').length, 1);
  assert.equal(h.events.find(e => e.name === 'wantedEscape').detail.reward, 0);
  const saved = clone(h.action.state()); h.action.restore(saved); h.hiddenFor(16);
  assert.deepEqual(h.credits, [500000]); assert.equal(callbacks, 1);
});

test('downed bank escape and resetting an unfinished bank mission pay nothing', () => {
  const h = harness(); h.action.restore(activeSave(5, { mission: 'escape', hidden: 14.99 }));
  h.player.hp = 0; h.farAway(); h.hiddenFor(.02);
  assert.deepEqual(h.credits, []); assert.equal(h.action.state().paid, false);
  h.action.resetOnDown(); h.player.hp = 100; h.hiddenFor(16);
  assertClean(h.action, 0, 0); assert.equal(h.action.state().mission, 'ready');
  assert.deepEqual(h.credits, []);
});

for (const stars of [1, 5]) {
  test(`fresh ${stars}-star pursuit uses real police/FIB factory and never exceeds two cars`, () => {
    const h = harness(); h.action.reportImpact(stars * 12); h.step(.05);
    assert.ok(h.action.state().policeCars.length >= 1, 'first factory car is spawned organically');
    h.seenFor(30, s => {
      assert.equal(s.stars, stars, 'holding sight keeps the tested wanted level active');
      assert.ok(s.policeCars.length <= 2, `${stars}-star factory has ${s.policeCars.length} cars (limit 2)`);
      assert.equal(new Set(s.policeCars.map(c => c.id)).size, s.policeCars.length);
      for (const car of h.action.collisionCars()) {
        assert.equal(car.root.name, car.fib ? 'fib' : 'police');
        assert.equal(car.type, car.fib ? 'fib' : 'police');
        assert.equal(car.root.parent, h.scene); assert.ok(car.width > 0 && car.length > 0);
        assert.ok(car.vel.toArray().every(Number.isFinite));
      }
    });
    assert.ok(h.action.state().policeCars.length >= 1);
    if (stars === 5) {
      assert.equal(h.action.state().policeCars.length, 2, 'five stars fills the two-car fleet');
      assert.ok(h.action.state().policeCars.some(c => c.fib), 'FIB counts within, not outside, the same fleet');
    }
  });

  test(`fresh ${stars}-star pursuit never exceeds two officers including FIB`, () => {
    const h = harness(); h.action.reportImpact(stars * 12); h.step(.05);
    h.seenFor(30, s => {
      assert.ok(s.wanted.length <= 2, `${stars}-star factory has ${s.wanted.length} officers (limit 2)`);
    });
    assert.ok(h.action.state().wanted.length > 0, 'test observes actual spawned officers');
  });

  test(`legacy six-car restore at ${stars} stars hard-caps two and preserves retained IDs/hull/vel`, () => {
    const h = harness(), cars = legacyCars();
    h.action.restore(activeSave(stars, { policeCars: cars }));
    const restored = h.action.state().policeCars;
    assert.equal(restored.length, 2, 'old six-car saves must be capped immediately, before any update');
    assert.deepEqual(restored.map(c => c.id), cars.slice(0, 2).map(c => c.id));
    for (let i = 0; i < 2; i++) {
      for (const key of ['x', 'y', 'z', 'hull', 'hp', 'yaw', 'crashLock', 'fib'])
        assert.equal(restored[i][key], cars[i][key], `retained car ${i}: ${key}`);
      assert.equal(restored[i].vel.length, 3);
      restored[i].vel.forEach((value, axis) => near(value, cars[i].vel[axis], `retained car ${i}: velocity axis ${axis}`));
    }
    assert.equal(restored.filter(c => c.fib).length, 1);
    assert.equal(h.action.collisionCars().length, 2);
    assert.equal(h.action.state().wanted.length, 0, 'restoring cars cannot synthesize duplicate squads');
    const saved = clone(h.action.state()); h.action.restore(saved);
    const again = h.action.state().policeCars;
    assert.equal(again.length, 2);
    for (let i = 0; i < 2; i++) {
      const { vel: actualVel, ...actualFields } = again[i];
      const { vel: expectedVel, ...expectedFields } = restored[i];
      assert.deepEqual(actualFields, expectedFields, 'second restore retains capped fleet identity and physics');
      actualVel.forEach((value, axis) => near(value, expectedVel[axis], `second restore car ${i}: velocity axis ${axis}`));
    }
  });

  test(`legacy six-officer restore at ${stars} stars hard-caps two including FIB`, () => {
    const h = harness(), wanted = legacyOfficers();
    h.action.restore(activeSave(stars, { wanted }));
    assert.deepEqual(h.action.state().wanted, wanted.slice(0, 2), 'retained officers preserve safe positions, health and FIB flag');
    assert.equal(h.action.state().wanted.length, 2);
    assert.deepEqual(h.action.state().policeCars, []);
  });
}

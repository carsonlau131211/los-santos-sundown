import assert from 'node:assert/strict';
import * as THREE from 'three';
import { makeWorld } from '../src/world.js';
import { makeAction } from '../src/action.js';
import { makePerson } from '../src/models.js';

// No DOM, renderer, storage, wall clock, or product-state mutation. Player position,
// aim, health and inventory are supplied by the shell, so this harness owns them.
const originalRandom = Math.random;
let seed = 0x51a7;
Math.random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32);
try {
  const scene = new THREE.Scene(), world = makeWorld(scene);
  const hero = makePerson(0);
  assert.equal(hero.name, 'person-0');
  assert.equal(hero.children.length, 5);
  hero.userData.animate(1, 1);
  assert.ok(hero.children.every(o => Number.isFinite(o.rotation.x)));
  scene.add(hero);
  assert.ok(world.solids.length > 0 && world.markers.vault);
  const messages = [], sounds = [], credits = [], saves = [], injuries = [];
  let action, direction = new THREE.Vector3(0, 0, -1), reenterPayout = false;
  const g = {
    pos: hero.position, hp: 100, weapon: 4, ammo: [0, 6, 0, 0, 12, 0],
    hero: 0, skill: 0, vehicle: null,
    aim: () => direction,
    notify: text => messages.push(text), sfx: key => sounds.push(key),
    damage: amount => { injuries.push(amount); g.hp = Math.max(0, g.hp - amount); },
    addCash: amount => {
      credits.push(amount);
      if (amount === 500000 && reenterPayout) {
        assert.equal(action.state().paid, true);
        assert.equal(action.state().mission, 'done');
        action.update(0, 0); // External callbacks cannot re-enter payout.
      }
    },
    save: () => saves.push(JSON.parse(JSON.stringify(action.state()))),
  };
  action = makeAction(scene, world, g);
  const advance = seconds => {
    for (let left = seconds; left > 1e-8; left -= .05) {
      const dt = Math.min(.05, left);
      action.update(dt, dt);
    }
  };
  const place = p => g.pos.set(p.x, 0, p.z);
  const isOpen = p => !world.onWater(p.x, p.z) && Math.abs(p.x) <= world.bounds && Math.abs(p.z) <= world.bounds
    && !world.solids.some(s => Math.abs(p.x - s.x) < s.w / 2 + .55 && Math.abs(p.z - s.z) < s.d / 2 + .55);
  const checkpoint = () => JSON.parse(JSON.stringify(action.state()));
  const restore = (data, label) => {
    action.restore(JSON.parse(JSON.stringify(data)));
    console.log(`RESTORED checkpoint: ${label}`);
  };

  assert.equal(action.state().mission, 'ready');
  place({ x: 0, z: 24 });
  assert.equal(action.interact(), false, 'outside mission radius');
  place(world.markers.bank);
  g.vehicle = {};
  assert.equal(action.interact(), false, 'vehicle cannot start heist');
  advance(.05);
  assert.equal(action.state().mission, 'ready');
  g.vehicle = null;
  advance(.05); // Organic proximity trigger, not restore.
  assert.equal(action.state().mission, 'guards');
  assert.equal(action.state().guardLeft, 4);
  assert.ok(action.state().stars >= 2);
  assert.ok(saves.length > 0, 'dirty state reaches deferred save callback');
  const guardSave = checkpoint();
  restore(guardSave, 'same organically triggered guards state; no stage skipped');
  assert.deepEqual(action.state().guards, guardSave.guards);
  assert.equal(action.state().stars, guardSave.stars);
  assert.equal(action.state().clock, guardSave.clock);

  // Each guard is defeated using the real fire() cone/LOS/damage code. Position
  // changes are harness teleports to open ground, not a test of shell navigation.
  let shots = 0;
  while (action.state().guardLeft) {
    assert.ok(shots < 12, 'aimed shots must defeat guards within finite ammo');
    const target = action.state().guards[0];
    const firingPoint = [2, -2, 3, -3].map(d => ({ x: target.x, z: target.z + d })).find(isOpen);
    assert.ok(firingPoint, 'an open firing point exists near guard');
    place(firingPoint);
    direction.set(target.x - g.pos.x, 1 - 1.35, target.z - g.pos.z).normalize();
    const ammo = g.ammo[4], before = action.state().guardLeft;
    assert.equal(action.fire(), true);
    shots++;
    assert.equal(g.ammo[4], ammo - 1);
    assert.equal(action.fire(), false, 'cooldown blocks second shot');
    assert.equal(g.ammo[4], ammo - 1, 'cooldown does not consume ammo');
    assert.equal(action.state().guardLeft, before - 1, 'aimed sniper shot defeats guard');
    if (action.state().guardLeft) advance(.96);
  }
  assert.equal(action.state().mission, 'vault', 'guard defeat organically unlocks vault');
  assert.equal(shots, 4);
  console.log(`ORGANIC: bank trigger -> ${shots} aimed guard defeats -> vault`);

  place(world.markers.vault);
  advance(.65);
  while (action.state().hackSymbol === action.state().hackTarget) advance(.05);
  assert.equal(action.interact(), true);
  assert.equal(action.state().hacks, 0, 'wrong symbol resets progress');
  advance(.65);
  for (let progress = 0; progress < 4; progress++) {
    let waited = 0;
    while (action.state().hackSymbol !== action.state().hackTarget) {
      advance(.05); waited += .05;
      assert.ok(waited < 4, 'symbol appears within one bounded cycle');
    }
    assert.equal(action.interact(), true);
    assert.equal(action.state().hacks, progress + 1);
    if (progress < 3) {
      assert.equal(action.interact(), true);
      assert.equal(action.state().hacks, progress + 1, 'hack cooldown prevents duplicate progress');
      advance(.4);
    }
  }
  assert.equal(action.state().mission, 'bag');
  const bagSave = checkpoint();
  restore(bagSave, 'same organically unlocked bag state; tests reconstruction');
  assert.equal(action.state().mission, 'bag');
  place(world.markers.bag);
  g.vehicle = {};
  assert.equal(action.interact(), false);
  advance(.05);
  assert.equal(action.state().mission, 'bag');
  g.vehicle = null;
  advance(.05); // Organic proximity pickup.
  assert.equal(action.state().mission, 'escape');
  assert.equal(action.state().stars, 5);
  assert.equal(action.state().paid, false);
  assert.equal(credits.filter(n => n === 500000).length, 0);
  console.log('ORGANIC: timed vault sequence -> bag pickup -> five-star escape');

  // Let helicopter initialization finish away from mission combat, then break
  // LOS by teleport. Relocate only when a saved/public pursuit position approaches.
  // The single continuous 15-second concealment remains organic: no restore here.
  const refuges = [{ x: -170, z: 330 }, { x: -170, z: -330 }, { x: 350, z: -330 }, { x: 350, z: 330 }];
  assert.ok(refuges.every(isOpen));
  place(refuges[0]);
  advance(3.2);
  place(refuges[1]);
  reenterPayout = true;
  let elapsed = 0, relocations = 1, tierElapsed = action.state().hidden;
  while (action.state().stars > 0) {
    const before = action.state();
    const threats = [...before.wanted, ...before.policeCars];
    if (threats.some(p => Math.hypot(p.x - g.pos.x, p.z - g.pos.z) < 150)) {
      const refuge = refuges.slice(1).find(p => Math.hypot(p.x - g.pos.x, p.z - g.pos.z) > 300
        && threats.every(t => Math.hypot(t.x - p.x, t.z - p.z) > 150));
      assert.ok(refuge, 'safe finite refuge exists');
      place(refuge); relocations++;
    }
    advance(.05); elapsed += .05; tierElapsed += .05;
    const after = action.state();
    assert.equal(after.seen, false, 'scripted concealment must remain out of LOS');
    if (after.stars === before.stars) {
      assert.ok(tierElapsed < 15.051, 'wanted cannot remain beyond 15-second boundary');
      assert.ok(Math.abs(after.hidden - tierElapsed) < 1e-7);
    } else {
      assert.equal(before.stars,5,'all five stars persist until the boundary');
      assert.equal(after.stars,0,'one transition clears every star');
      assert.ok(tierElapsed >= 15 - 1e-7 && tierElapsed <= 15.051, 'escape requires 15 continuous seconds of hiding');
      assert.equal(after.hidden, 0);
      console.log(`ORGANIC: wanted ${before.stars} -> ${after.stars} after ${tierElapsed.toFixed(2)}s concealed`);
      tierElapsed = 0;
    }
    assert.ok(elapsed < 16, 'escape finishes in one bounded concealment interval');
  }
  assert.equal(action.state().mission, 'done');
  assert.equal(action.state().paid, true);
  assert.equal(credits.filter(n => n === 500000).length, 1);
  assert.equal(action.state().wanted.length, 0);
  assert.equal(action.state().policeCars.length, 0);
  const doneSave = checkpoint();
  advance(1);
  action.interact();
  restore(doneSave, 'completed/paid save; must never replay payout');
  advance(1);
  assert.equal(credits.filter(n => n === 500000).length, 1);
  assert.equal(credits.filter(n => n === 500000).reduce((sum,n)=>sum+n,0),500000);
  assert.equal(doneSave.lastEscapeReward,0,'bank keeps its original payout without an extra generic reward');
  console.log(`PASS: full heist, one 15s all-star clearance, one reentrancy-safe payout (${relocations} concealment teleports)`);

  // Explicit restored fixture for otherwise nondeterministic incoming damage.
  place({ x: -170, z: 0 });
  restore({ mission: 'ready', stars: 2, wanted: [{ x: -170, z: 5, hp: 90 }] }, 'nearby wanted officer for health/visibility test');
  g.hp = 100;
  const damageBefore = injuries.length;
  advance(8);
  assert.equal(action.state().seen, true);
  assert.equal(action.state().hidden, 0, 'being seen resets hiding');
  assert.ok(injuries.length > damageBefore && g.hp < 100 && g.hp > 0, 'real officer attack calls shell damage');
  g.weapon = 1; g.ammo[1] = 0;
  assert.equal(action.fire(), false, 'empty magazine refuses firing');
  assert.equal(g.ammo[1], 0);
  advance(.4);
  g.weapon = 0;
  assert.equal(action.fire(), true, 'unarmed attack needs no ammunition');
  g.hp = 0;
  assert.equal(action.fire(), false, 'downed player cannot fire');
  assert.equal(action.interact(), false, 'downed player cannot interact');
  action.resetOnDown();
  assert.equal(action.state().stars, 0);
  assert.equal(action.state().mission, 'ready');
  assert.equal(action.state().wanted.length, 0);
  restore({ mission: 'escape', stars: 99, hidden: 99, paid: true }, 'paid escape normalization and wanted/hidden clamping');
  assert.equal(action.state().mission, 'done');
  assert.equal(action.state().stars, 5);
  assert.equal(action.state().hidden, 14.999);
  assert.ok(sounds.includes('shot') && sounds.includes('cash') && messages.length > 0);
  console.log('PASS: save/restore, ammo/cooldowns, wanted visibility, incoming health damage and downed gates');
  console.log('LIMITS: no shell movement/input/rendering/storage tested; player teleports are explicit. Only the incoming-damage fixture skips to a harder-to-reach state.');
} finally {
  Math.random = originalRandom;
}

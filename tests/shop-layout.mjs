import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { SHOP_SITES } from '../src/shop-layout.js';
import { makeShopInteriorModels } from '../src/shop-interior-models.js';

const near = (a, b, epsilon = 1e-5) => assert.ok(Math.abs(a - b) <= epsilon, `${a} != ${b}`);
const worldPoint = (site, p, y = 0) => new THREE.Vector3(site.origin.x + p.x, site.origin.y + y, site.origin.z + p.z);
const bounds = s => ({ minX: s.x - s.w / 2, maxX: s.x + s.w / 2,
  minY: s.y, maxY: s.y + s.h, minZ: s.z - s.d / 2, maxZ: s.z + s.d / 2 });
function blocks(solids, point, radius = .37, height = 1.85) {
  return solids.some(s => {
    const b = bounds(s);
    if (point.y + height <= b.minY + .001 || point.y >= b.maxY - .001) return false;
    // Same conservative footprint as the pedestrian's axis-separated motion.
    return point.x > b.minX - radius && point.x < b.maxX + radius &&
      point.z > b.minZ - radius && point.z < b.maxZ + radius;
  });
}
function interiorObjects(scene, meshOnly = false) {
  const result = [];
  scene.traverse(o => { if (o.userData.shopInterior && (!meshOnly || o.isMesh)) result.push(o); });
  return result;
}
function solidHit(scene, from, direction, id) {
  scene.updateMatrixWorld(true);
  const ray = new THREE.Raycaster(from, direction.clone().normalize(), 0, 20);
  return ray.intersectObject(scene, true).find(hit =>
    hit.object.userData.parts?.[hit.instanceId]?.solidId === id);
}
function harness(fn) {
  const scene = new THREE.Scene(), models = makeShopInteriorModels(scene);
  try { fn(scene, models); } finally { models.dispose(); }
}

test('Shop layout is pure, deeply immutable and uses the contracted stable portal locations', () => {
  assert.equal(SHOP_SITES.length, 2);
  assert.ok(Object.isFrozen(SHOP_SITES));
  assert.deepEqual(SHOP_SITES.map(s => s.id), ['lark-bakery', 'cove-mart']);
  assert.deepEqual(SHOP_SITES.map(s => s.exterior), [
    { x: -8.2, y: .18, z: 39 }, { x: -59.5, y: .18, z: 20.5 }
  ]);
  assert.deepEqual(SHOP_SITES.map(s => s.origin), [
    { x: -16, y: 400, z: 39 }, { x: -76, y: 400, z: 28 }
  ]);
  for (const site of SHOP_SITES) {
    assert.ok(/[\u4e00-\u9fff]/.test(site.name));
    assert.equal(site.yaw, Math.PI / 2);
    assert.equal(site.indoorYaw, 0);
    assert.deepEqual(site.room, { w: 10, d: 10, h: 4.4 });
    assert.deepEqual(site.entry, { x: 0, z: 3 });
    assert.deepEqual(site.exit, { x: 0, z: 3.8 });
    assert.deepEqual(site.register, { x: 0, z: -2.6 });
    assert.equal(site.registerReach, 1.9);
    for (const key of ['exterior', 'origin', 'room', 'entry', 'exit', 'register']) assert.ok(Object.isFrozen(site[key]));
    assert.ok(Object.isFrozen(site));
  }
});

test('Every collision volume is finite, positive, bottom-Y, immutable and uniquely shop-tagged', () => harness((scene, models) => {
  const ids = new Set();
  for (const site of SHOP_SITES) {
    const solids = models.solidsFor(site.id);
    assert.ok(Object.isFrozen(solids));
    assert.ok(solids.length >= 20 && solids.length < 70);
    for (const s of solids) {
      assert.ok(Object.isFrozen(s));
      assert.equal(s.shopInterior, site.id);
      assert.equal(s.centeredXZ, true);
      assert.equal(s.yIsMin, true);
      assert.ok(!ids.has(s.id), s.id); ids.add(s.id);
      for (const key of ['x', 'y', 'z', 'w', 'h', 'd']) assert.ok(Number.isFinite(s[key]), `${s.id}/${key}`);
      assert.ok(s.w > 0 && s.h > 0 && s.d > 0);
      assert.ok(s.y >= 399.8 && s.y <= 404.6, s.id);
    }
    for (const kind of ['floor', 'ceiling', 'wall', 'counter', 'shelf', 'register']) {
      assert.ok(solids.some(s => s.type === `shop-${kind}`), `${site.id}/${kind}`);
    }
    const floor = solids.find(s => s.type === 'shop-floor');
    assert.equal(floor.y, 399.8); assert.equal(floor.h, .2); assert.equal(bounds(floor).maxY, 400);
    near(bounds(solids.find(s => s.type === 'shop-ceiling')).minY, 404.4);
  }
  assert.deepEqual(models.solidsFor('unknown'), []);
  assert.deepEqual(models.solidsFor(null), []);
}));

test('Entry, exit, and full central aisle clear a radius .37, height 1.85 pedestrian; register is reachable from customer side', () => harness((scene, models) => {
  for (const site of SHOP_SITES) {
    const solids = models.solidsFor(site.id);
    for (const p of [site.entry, site.exit, { x: 0, z: -1.3 }]) assert.ok(!blocks(solids, worldPoint(site, p)), `${site.id}/${JSON.stringify(p)}`);
    for (let n = 0; n <= 102; n++) {
      const z = -1.3 + n * .05;
      for (const x of [-.6, 0, .6]) assert.ok(!blocks(solids, worldPoint(site, { x, z })), `${site.id}/aisle ${x},${z}`);
    }
    assert.ok(Math.hypot(site.register.x, site.register.z + 1.3) < site.registerReach);
    // The register marker intentionally sits on the counter, not in walking space.
    assert.ok(blocks(solids, worldPoint(site, site.register)));
  }
}));

test('Grid flood fill connects playable floor, F exit, and customer-side register without crossing fixtures', () => harness((scene, models) => {
  const step = .2, key = (x, z) => `${x},${z}`;
  for (const site of SHOP_SITES) {
    const solids = models.solidsFor(site.id), start = [0, 15], queue = [start], seen = new Set([key(...start)]);
    for (let n = 0; n < queue.length; n++) {
      const [x, z] = queue[n];
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx, nz = z + dz, k = key(nx, nz);
        if (Math.abs(nx) > 23 || Math.abs(nz) > 23 || seen.has(k)) continue;
        if (blocks(solids, worldPoint(site, { x: nx * step, z: nz * step }))) continue;
        seen.add(k); queue.push([nx, nz]);
      }
    }
    assert.ok(seen.has(key(0, 19)), `${site.id}/exit`);
    assert.ok(seen.has(key(0, -7)), `${site.id}/counter approach`);
    assert.ok(seen.size > 400, `${site.id}/playable room too small: ${seen.size}`);
  }
}));

test('Four enclosing walls, ceiling, floor, counter and shelf boards raycast at exact bottom-Y collider boundaries', () => harness((scene, models) => {
  for (const site of SHOP_SITES) {
    models.setActive(site.id);
    const solids = models.solidsFor(site.id), get = suffix => solids.find(s => s.id === `${site.id}/${suffix}`);
    const checks = [
      ['wall-west', { x: 0, z: 0 }, 3.9, [-1, 0, 0], 'x', site.origin.x - 5],
      ['wall-east', { x: 0, z: 0 }, 3.9, [1, 0, 0], 'x', site.origin.x + 5],
      ['wall-north', { x: 2, z: 0 }, 3.9, [0, 0, -1], 'z', site.origin.z - 5],
      ['wall-south', { x: 2, z: 0 }, 3.9, [0, 0, 1], 'z', site.origin.z + 5],
      ['ceiling', { x: 1, z: 0 }, 2.0, [0, 1, 0], 'y', 404.4],
      ['floor', { x: 0, z: 0 }, 1.0, [0, -1, 0], 'y', 400],
      ['counter', { x: 0, z: 0 }, .4, [0, 0, -1], 'z', site.origin.z - 1.975]
    ];
    for (const [id, p, y, dir, axis, expected] of checks) {
      assert.ok(get(id));
      const hit = solidHit(scene, worldPoint(site, p, y), new THREE.Vector3(...dir), `${site.id}/${id}`);
      assert.ok(hit, `${site.id}/${id} missing visible collider geometry`);
      near(hit.point[axis], expected);
    }
    const board = solids.find(s => s.type === 'shop-shelf' && s.id.endsWith('board-0'));
    const p = new THREE.Vector3(board.x, board.y + .3, board.z);
    const hit = solidHit(scene, p, new THREE.Vector3(0, -1, 0), board.id);
    assert.ok(hit, board.id); near(hit.point.y, board.y + board.h);
    for (const s of solids) {
      const mesh = interiorObjects(scene, true).find(o => o.userData.parts.some(p => p.solidId === s.id));
      assert.ok(mesh, `${s.id}/unrendered invisible collider`);
      const part = mesh.userData.parts.find(p => p.solidId === s.id);
      near(part.x + site.origin.x, s.x); near(part.y + site.origin.y - part.h / 2, s.y); near(part.z + site.origin.z, s.z);
      near(part.w, s.w); near(part.h, s.h); near(part.d, s.d);
    }
  }
}));

test('Room shell and closed exit door block walking out; jumping is capped by the 4.4m ceiling', () => harness((scene, models) => {
  for (const site of SHOP_SITES) {
    const solids = models.solidsFor(site.id);
    for (const p of [{ x: -4.7, z: 0 }, { x: 4.7, z: 0 }, { x: 0, z: -4.7 }, { x: 0, z: 4.7 }]) {
      assert.ok(blocks(solids, worldPoint(site, p)), `${site.id}/wall escape ${JSON.stringify(p)}`);
    }
    assert.ok(!blocks(solids, worldPoint(site, { x: 0, z: 0 }, 2.5)));
    assert.ok(blocks(solids, worldPoint(site, { x: 0, z: 0 }, 2.6)));
  }
}));

test('Only one interior is attached; setActive(null) leaves no mesh/light/raycast leaks in the scene', () => harness((scene, models) => {
  assert.equal(interiorObjects(scene, true).length, 0);
  for (let n = 0; n < 8; n++) {
    const site = SHOP_SITES[n % 2];
    assert.equal(models.setActive(site.id), site.id);
    assert.ok(interiorObjects(scene, true).length > 0);
    for (const o of interiorObjects(scene)) assert.equal(o.userData.shopInterior, site.id);
    let lightCount = 0; scene.traverse(o => { if (o.isLight) { lightCount++; assert.equal(o.castShadow, false); } });
    assert.equal(lightCount, 3);
    models.setActive(null);
    assert.equal(interiorObjects(scene).length, 0);
    assert.equal(models.diagnostics().activeMeshCount, 0);
    for (const target of SHOP_SITES) {
      const ray = new THREE.Raycaster(worldPoint(target, { x: 0, z: 0 }, 1.8), new THREE.Vector3(0, 0, -1));
      assert.equal(ray.intersectObject(scene, true).length, 0);
    }
  }
  models.setActive(SHOP_SITES[0].id);
  assert.equal(models.setActive('not-a-shop'), null);
  assert.equal(interiorObjects(scene).length, 0);
}));

test('Original labels distinguish both shops, fixtures share geometry/materials, and interior materials ignore fog', () => harness((scene, models) => {
  const d = models.diagnostics();
  assert.equal(d.geometryCount, 4);
  assert.ok(d.meshCount < 65, `draw batches ${d.meshCount}`);
  assert.ok(d.materialCount <= 26);
  for (const site of d.sites) {
    const labels = site.signs.map(s => s.label);
    for (const label of ['EXIT F', 'COUNTER F', 'THANK YOU']) assert.ok(labels.includes(label));
    assert.ok(labels.includes(site.id === 'lark-bakery' ? 'LARK' : 'COVE MART'));
    assert.ok(site.meshCount < 35);
    models.setActive(site.id);
    for (const mesh of interiorObjects(scene, true)) {
      assert.ok(mesh.isInstancedMesh);
      assert.equal(mesh.material.fog, false);
      assert.equal(mesh.castShadow, false);
      assert.equal(mesh.receiveShadow, false);
    }
  }
  assert.ok(d.sites[0].solids.some(s => s.type === 'shop-display'));
  assert.ok(d.sites[1].solids.some(s => s.type === 'shop-cooler'));
}));

test('Disposal is idempotent, releases shared GPU resources once, and preserves pre-existing scene state', () => {
  const scene = new THREE.Scene();
  const fog = new THREE.Fog(0xaabbcc, 2, 100), background = new THREE.Color(0x123456);
  scene.fog = fog; scene.background = background;
  const existing = new THREE.Group(); existing.name = 'Existing game'; scene.add(existing);
  const models = makeShopInteriorModels(scene), counts = new Map(), resources = new Set();
  for (const site of SHOP_SITES) {
    models.setActive(site.id);
    for (const mesh of interiorObjects(scene, true)) { resources.add(mesh.geometry); resources.add(mesh.material); }
  }
  for (const resource of resources) {
    counts.set(resource, 0); resource.addEventListener('dispose', () => counts.set(resource, counts.get(resource) + 1));
  }
  models.dispose(); models.dispose();
  assert.deepEqual(scene.children, [existing]);
  assert.equal(scene.fog, fog); assert.equal(scene.background, background);
  for (const count of counts.values()) assert.equal(count, 1);
  assert.equal(models.setActive(SHOP_SITES[0].id), null);
  assert.deepEqual(models.solidsFor(SHOP_SITES[0].id), []);
  assert.equal(models.diagnostics().disposed, true);
});

import * as THREE from 'three';
import { SHOP_SITES } from './shop-layout.js';

// Original bitmap lettering: procedural geometry only, no fonts or network assets.
const FONT = {
  A:['01110','10001','10001','11111','10001','10001','10001'],
  B:['11110','10001','10001','11110','10001','10001','11110'],
  C:['01111','10000','10000','10000','10000','10000','01111'],
  D:['11110','10001','10001','10001','10001','10001','11110'],
  E:['11111','10000','10000','11110','10000','10000','11111'],
  F:['11111','10000','10000','11110','10000','10000','10000'],
  G:['01111','10000','10000','10111','10001','10001','01111'],
  H:['10001','10001','10001','11111','10001','10001','10001'],
  I:['11111','00100','00100','00100','00100','00100','11111'],
  J:['00111','00010','00010','00010','10010','10010','01100'],
  K:['10001','10010','10100','11000','10100','10010','10001'],
  L:['10000','10000','10000','10000','10000','10000','11111'],
  M:['10001','11011','10101','10101','10001','10001','10001'],
  N:['10001','11001','11001','10101','10011','10011','10001'],
  O:['01110','10001','10001','10001','10001','10001','01110'],
  P:['11110','10001','10001','11110','10000','10000','10000'],
  Q:['01110','10001','10001','10001','10101','10010','01101'],
  R:['11110','10001','10001','11110','10100','10010','10001'],
  S:['01111','10000','10000','01110','00001','00001','11110'],
  T:['11111','00100','00100','00100','00100','00100','00100'],
  U:['10001','10001','10001','10001','10001','10001','01110'],
  V:['10001','10001','10001','10001','10001','01010','00100'],
  W:['10001','10001','10001','10101','10101','10101','01010'],
  X:['10001','10001','01010','00100','01010','10001','10001'],
  Y:['10001','10001','01010','00100','00100','00100','00100'],
  Z:['11111','00001','00010','00100','01000','10000','11111']
};

const EMPTY = Object.freeze([]);
const PALETTE = {
  cream: 0xf3e6ca, white: 0xfaf4e6, teal: 0x307c79, mint: 0x93beb2,
  wood: 0xa57043, darkWood: 0x684534, crust: 0xc78837, bread: 0xefc477,
  chocolate: 0x633d2c, cherry: 0xd95852, leaf: 0x59916d,
  ink: 0x263d40, metal: 0xc6d0cb, charcoal: 0x233436, blue: 0x548eb0,
  coral: 0xe57558, yellow: 0xecc764, floor: 0xd3c5ad, coolFloor: 0xd5ded8,
  glass: 0xa7dedb, light: 0xffefce, screen: 0x78dcab
};

/**
 * Isolated portal rooms. Public AABBs use world-centered XZ and BOTTOM Y,
 * matching motion.js. The floor solid has y=399.8, h=.2; mesh center=399.9.
 * Inactive rooms are detached, not merely invisible (Three raycasts ignore visible).
 */
export function makeShopInteriorModels(scene) {
  const root = new THREE.Group();
  root.name = 'Shop interiors / portal rooms';
  root.visible = false;
  scene.add(root);
  const geometries = new Map([
    ['box', new THREE.BoxGeometry(1, 1, 1)],
    ['bun', new THREE.IcosahedronGeometry(1, 1)],
    ['cylinder', new THREE.CylinderGeometry(1, 1, 1, 10)],
    ['croissant', new THREE.TorusGeometry(1, .34, 5, 10, Math.PI * 1.45)]
  ]);
  const materials = new Map();
  for (const [name, color] of Object.entries(PALETTE)) {
    let material;
    if (['light', 'screen'].includes(name)) {
      material = new THREE.MeshBasicMaterial({ color, fog: false, toneMapped: false });
    } else {
      material = new THREE.MeshStandardMaterial({ color, roughness: .86,
        metalness: name === 'metal' ? .35 : 0, fog: false,
        emissive: color, emissiveIntensity: .065,
        ...(name === 'glass' ? { transparent: true, opacity: .24,
          depthWrite: false, side: THREE.DoubleSide } : {}) });
    }
    material.name = `shop/${name}`;
    materials.set(name, material);
  }
  const rooms = new Map();
  const meshes = [];
  const matrix = new THREE.Matrix4(), position = new THREE.Vector3();
  const quaternion = new THREE.Quaternion(), scale = new THREE.Vector3();
  const rotation = new THREE.Euler();
  let activeId = null, disposed = false;

  for (const site of SHOP_SITES) {
    const group = new THREE.Group();
    group.name = `Shop interior / ${site.id}`;
    group.position.set(site.origin.x, site.origin.y, site.origin.z);
    group.userData.shopInterior = site.id;
    const batches = new Map(), solids = [], signs = [], parts = [];
    const bakery = site.id === 'lark-bakery';
    const accent = bakery ? 'teal' : 'blue';

    function piece(material, x, y, z, w, h, d, options = {}) {
      const { geometry = 'box', yaw = 0, pitch = 0, roll = 0, solid = null } = options;
      const part = { material, geometry, x, y, z, w, h, d, yaw, pitch, roll, solidId: null };
      if (solid) {
        // Physical pieces are axis-aligned boxes with precisely matching dimensions.
        if (geometry !== 'box' || yaw || pitch || roll) throw new Error('Shop solid must be an axis-aligned box');
        const collider = Object.freeze({ id: `${site.id}/${solid.id}`,
          shopInterior: site.id, siteId: site.id, type: `shop-${solid.type}`,
          centeredXZ: true, yIsMin: true, x: site.origin.x + x, y: site.origin.y + (y - h / 2),
          z: site.origin.z + z, w, h, d });
        solids.push(collider);
        part.solidId = collider.id;
      }
      parts.push(part);
      const key = `${geometry}/${material}`;
      if (!batches.has(key)) batches.set(key, []);
      batches.get(key).push(part);
      return part;
    }
    function body(id, type, material, x, y, z, w, h, d) {
      return piece(material, x, y, z, w, h, d, { solid: { id, type } });
    }
    function label(text, x, y, z, height, material = 'white', yaw = 0) {
      const cell = height / 7, width = (text.length * 6 - 1) * cell;
      const cos = Math.cos(yaw), sin = Math.sin(yaw);
      for (let k = 0; k < text.length; k++) {
        const glyph = FONT[text[k]];
        if (!glyph) continue;
        for (let row = 0; row < 7; row++) for (let col = 0; col < 5;) {
          if (glyph[row][col] !== '1') { col++; continue; }
          const start = col;
          while (col < 5 && glyph[row][col] === '1') col++;
          const u = -width / 2 + (k * 6 + (start + col) / 2) * cell;
          piece(material, x + u * cos, y + height / 2 - (row + .5) * cell,
            z - u * sin, (col - start) * cell * .9, cell * .83, .016, { yaw });
        }
      }
      signs.push(Object.freeze({ shopInterior: site.id, label: text,
        x: site.origin.x + x, y: site.origin.y + y, z: site.origin.z + z,
        height, width, yaw }));
    }
    function placard(text, x, y, z, w, h, height, yaw = 0, color = accent) {
      piece('wood', x, y, z, w + .1, h + .1, .09, { yaw });
      piece(color, x + Math.sin(yaw) * .06, y, z + Math.cos(yaw) * .06, w, h, .04, { yaw });
      label(text, x + Math.sin(yaw) * .095, y, z + Math.cos(yaw) * .095, height, 'white', yaw);
    }

    // Interior dimensions are clear space; walls begin exactly at +/-5.
    const { w, d, h } = site.room;
    body('floor', 'floor', bakery ? 'floor' : 'coolFloor', 0, -.1, 0, w + .4, .2, d + .4);
    body('ceiling', 'ceiling', 'cream', 0, h + .1, 0, w + .4, .2, d + .4);
    body('wall-west', 'wall', 'cream', -w / 2 - .1, h / 2, 0, .2, h, d + .4);
    body('wall-east', 'wall', 'cream', w / 2 + .1, h / 2, 0, .2, h, d + .4);
    body('wall-north', 'wall', bakery ? 'mint' : 'cream', 0, h / 2, -d / 2 - .1, w, h, .2);
    body('wall-south', 'wall', 'cream', 0, h / 2, d / 2 + .1, w, h, .2);
    // Flat graphic floor inlay and flush wall trim never create invisible barriers.
    for (let n = -4; n <= 4; n++) {
      piece('white', n + .5, .003, 0, .024, .004, 10);
      piece('white', 0, .003, n + .5, 10, .004, .024);
    }
    for (const side of [-1, 1]) {
      piece(accent, side * 4.985, .16, 0, .02, .3, 10);
      piece(accent, 0, .16, side * 4.985, 10, .3, .02);
    }

    // The south-wall door is intentionally closed: exit is exclusively an F portal.
    body('exit-door', 'door', accent, 0, 1.35, 4.96, 1.7, 2.7, .08);
    piece('glass', 0, 1.64, 4.91, 1.34, 1.65, .018);
    piece('metal', .56, 1.12, 4.885, .06, .38, .035);
    piece('cream', 0, .3, 4.90, 1.34, .35, .02);
    placard('EXIT F', 0, 3.18, 4.86, 2.1, .46, .27, Math.PI, 'teal');
    label('THANK YOU', 0, 2.13, 4.89, .19, 'white', Math.PI);
    piece(accent, 0, .012, 3.8, 1.7, .014, .6);

    // Customer-side register is reachable from the entire open central aisle.
    body('counter', 'counter', bakery ? 'wood' : 'blue', 0, .6, -2.6, 6.2, 1.2, 1.25);
    body('counter-top', 'counter', 'cream', 0, 1.24, -2.6, 6.3, .08, 1.3);
    piece(accent, 0, .67, -1.966, 5.88, .22, .02);
    placard('COUNTER F', 0, .69, -1.936, 2.0, .42, .20);
    body('register-drawer', 'register', 'charcoal', 0, 1.37, -2.6, .86, .18, .64);
    piece('metal', 0, 1.37, -2.268, .73, .095, .025);
    piece('ink', .18, 1.37, -2.249, .08, .023, .013);
    body('register-stand', 'register', 'charcoal', 0, 1.57, -2.72, .13, .28, .15);
    body('register-monitor', 'register', 'charcoal', 0, 1.81, -2.72, .70, .42, .09);
    piece('screen', 0, 1.81, -2.667, .60, .32, .015);
    for (let i = 0; i < 3; i++) piece('white', -.08, 1.88 - i * .06, -2.655, .33, .018, .006);
    piece('metal', .44, 1.31, -2.57, .14, .045, .2);
    placard(bakery ? 'LARK' : 'COVE MART', 0, 3.45, -4.91, bakery ? 4.0 : 5.7, .8, bakery ? .57 : .47);
    label(bakery ? 'FRESH BREAD' : 'OPEN EVERY DAY', 0, 2.68, -4.82, .28, 'ink');

    function shelf(id, x, z, sw, sd, levels, material = 'wood') {
      // Exact visible boards and posts, not a single invisible fixture envelope.
      body(`${id}-back`, 'shelf', material, x - sw / 2 + .045, levels.at(-1) / 2, z, .09, levels.at(-1), sd);
      for (const side of [-1, 1]) body(`${id}-post-${side}`, 'shelf', material,
        x + sw / 2 - .045, levels.at(-1) / 2, z + side * (sd / 2 - .045), .09, levels.at(-1), .09);
      for (let n = 0; n < levels.length; n++) body(`${id}-board-${n}`, 'shelf', material, x, levels[n], z, sw, .09, sd);
    }
    if (bakery) {
      // Low-poly pastries under a framed, transparent display case.
      body('pastry-case', 'display', 'glass', -1.85, 1.57, -2.6, 2.35, .58, 1.1);
      piece('teal', -1.85, 1.87, -2.6, 2.45, .055, 1.15);
      for (const x of [-2.98, -.72]) for (const z of [-3.11, -2.09]) piece('metal', x, 1.56, z, .035, .58, .035);
      for (let row = 0; row < 2; row++) for (let n = 0; n < 4; n++) {
        const x = -2.68 + n * .54, z = -2.87 + row * .51;
        piece('cream', x, 1.315, z, .43, .04, .37);
        if (row === 0) {
          piece('crust', x, 1.44, z, .18, .10, .16, { geometry: 'bun' });
          piece('bread', x, 1.49, z, .13, .07, .13, { geometry: 'bun' });
          piece('cherry', x, 1.55, z, .035, .03, .035, { geometry: 'bun' });
        } else {
          piece('crust', x, 1.43, z, .19, .15, .09, { geometry: 'croissant', pitch: Math.PI / 2, yaw: .12 * n });
        }
      }
      shelf('bread-rack', -4.1, .2, 1.35, 4.3, [.32, .93, 1.54, 2.15]);
      for (let level = 0; level < 3; level++) for (let n = 0; n < 7; n++) {
        const z = -1.57 + n * .56, y = .45 + level * .61;
        piece('bread', -3.93, y, z, .30, .12, .16, { geometry: 'bun' });
        for (const dz of [-.09, .09]) piece('cream', -3.91, y + .106, z + dz, .30, .018, .025);
      }
      placard('BAKERY', -4.84, 3.14, .2, 3.0, .58, .38, Math.PI / 2);
      body('tea-console', 'counter', 'wood', 3.72, .49, .7, 1.48, .98, 3.1);
      body('tea-console-top', 'counter', 'cream', 3.72, 1.02, .7, 1.54, .08, 3.16);
      body('coffee-machine', 'appliance', 'charcoal', 3.74, 1.39, -.20, .65, .66, .65);
      piece('metal', 3.405, 1.41, -.2, .028, .38, .5);
      piece('screen', 3.389, 1.52, -.2, .013, .10, .18);
      for (let n = 0; n < 3; n++) {
        piece('cream', 3.5, 1.16, .45 + n * .3, .09, .19, .09, { geometry: 'cylinder' });
        piece('chocolate', 3.5, 1.258, .45 + n * .3, .075, .006, .075, { geometry: 'cylinder' });
      }
      placard('TEA', 4.83, 2.76, .7, 1.8, .52, .32, -Math.PI / 2);
      // A cream-and-teal cake pedestal at the end of the counter.
      piece('white', 1.9, 1.335, -2.65, .54, .08, .54, { geometry: 'cylinder' });
      piece('chocolate', 1.9, 1.47, -2.65, .43, .22, .43, { geometry: 'cylinder' });
      piece('cream', 1.9, 1.60, -2.65, .45, .07, .45, { geometry: 'cylinder' });
      for (let n = 0; n < 6; n++) {
        const a = n * Math.PI / 3;
        piece('cherry', 1.9 + Math.cos(a) * .28, 1.68, -2.65 + Math.sin(a) * .28, .045, .05, .045, { geometry: 'bun' });
      }
    } else {
      // Two stocked gondolas keep a >3m central aisle open all the way to checkout.
      shelf('snacks', -3.35, .55, 1.3, 4.2, [.25, .80, 1.35, 1.90], 'metal');
      shelf('pantry', 2.65, .85, 1.3, 3.6, [.25, .80, 1.35, 1.90], 'metal');
      for (const [sx, sz, count] of [[-3.35, .55, 7], [2.65, .85, 6]]) {
        for (let level = 0; level < 3; level++) for (let n = 0; n < count; n++) {
          const z = sz - (count - 1) * .265 + n * .53, y = .44 + level * .55;
          const color = ['coral', 'blue', 'yellow', 'teal'][(n + level) % 4];
          for (const dx of [-.25, .24]) {
            piece(color, sx + dx, y, z, .36, .28, .36);
            piece('white', sx + dx + .186, y + .015, z, .014, .12, .23);
          }
        }
      }
      placard('SNACKS', -3.35, 2.34, 2.63, 1.35, .35, .21);
      placard('PANTRY', 2.65, 2.34, 2.65, 1.35, .35, .21);
      // Closed cooler body and door form exact collision bounds.
      body('cooler', 'cooler', 'metal', 4.19, 1.40, -2.95, 1.15, 2.8, 3.4);
      piece('charcoal', 3.603, 1.43, -2.95, .026, 2.43, 3.1);
      for (let door = 0; door < 3; door++) {
        const z = -4.0 + door * 1.05;
        piece('glass', 3.585, 1.43, z, .02, 2.15, .95);
        piece('metal', 3.565, 1.30, z + .38, .035, .40, .05);
        for (let level = 0; level < 3; level++) for (let n = 0; n < 3; n++) {
          const bz = z - .26 + n * .26, by = .52 + level * .62;
          piece(['white', 'blue', 'yellow'][door], 3.563, by, bz, .035, .30, .13);
          piece('teal', 3.543, by + .165, bz, .013, .035, .07);
        }
      }
      placard('COLD DRINKS', 3.57, 2.60, -2.95, 2.8, .38, .22, -Math.PI / 2);
      for (let n = 0; n < 4; n++) {
        piece('coral', -2.65 + n * .43, 1.43, -2.6, .28, .29, .35);
        piece('cream', -2.65 + n * .43, 1.44, -2.407, .19, .12, .015);
      }
      piece('cream', 2.17, 1.36, -2.6, .73, .16, .60);
      for (let n = 0; n < 4; n++) piece('yellow', 1.92 + n * .16, 1.47, -2.6, .12, .12, .40);
    }

    for (const z of [-2.0, 2.3]) {
      piece('metal', 0, 4.24, z, 2.2, .08, .44);
      piece('light', 0, 4.185, z, 2.02, .045, .33);
      const light = new THREE.PointLight(bakery ? 0xffe2ad : 0xe6ffef, 28, 13, 2);
      light.position.set(0, 3.5, z);
      light.castShadow = false;
      group.add(light);
    }
    const ambient = new THREE.AmbientLight(bakery ? 0xffefdc : 0xf1fff8, 1.1);
    group.add(ambient);

    for (const [key, batch] of batches) {
      const [geo, mat] = key.split('/');
      const mesh = new THREE.InstancedMesh(geometries.get(geo), materials.get(mat), batch.length);
      mesh.name = `shop/${site.id}/${key}`;
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      mesh.userData.shopInterior = site.id;
      // Raycaster instanceId maps directly to a named exact collider when solid.
      mesh.userData.parts = batch;
      for (let i = 0; i < batch.length; i++) {
        const p = batch[i];
        position.set(p.x, p.y, p.z);
        rotation.set(p.pitch, p.yaw, p.roll);
        quaternion.setFromEuler(rotation);
        scale.set(p.w, p.h, p.d);
        matrix.compose(position, quaternion, scale);
        mesh.setMatrixAt(i, matrix);
      }
      mesh.instanceMatrix.setUsage(THREE.StaticDrawUsage);
      mesh.instanceMatrix.needsUpdate = true;
      mesh.computeBoundingBox();
      mesh.computeBoundingSphere();
      group.add(mesh);
      meshes.push(mesh);
    }
    group.updateMatrixWorld(true);
    rooms.set(site.id, { group, solids: Object.freeze(solids), signs: Object.freeze(signs),
      parts: parts.length, meshes: batches.size, lights: 3 });
  }

  function setActive(id) {
    if (disposed) return null;
    // Detachment also excludes inactive lights and meshes from scene raycasts.
    root.clear();
    activeId = rooms.has(id) ? id : null;
    root.visible = activeId !== null;
    if (activeId !== null) root.add(rooms.get(activeId).group);
    root.updateMatrixWorld(true);
    return activeId;
  }
  function solidsFor(id) {
    return disposed ? EMPTY : rooms.get(id)?.solids ?? EMPTY;
  }
  function diagnostics() {
    return { activeId, disposed, centeredXZ: true, yIsMin: true, roomCount: rooms.size,
      meshCount: meshes.length, activeMeshCount: activeId ? rooms.get(activeId).meshes : 0,
      activeLightCount: activeId ? rooms.get(activeId).lights : 0,
      materialCount: materials.size, geometryCount: geometries.size,
      sites: SHOP_SITES.map(site => {
        const room = rooms.get(site.id);
        return { id: site.id, name: site.name, origin: { ...site.origin }, room: { ...site.room },
          floorY: site.origin.y, ceilingY: site.origin.y + site.room.h,
          active: activeId === site.id, meshCount: room.meshes, partCount: room.parts,
          solidCount: room.solids.length, solids: room.solids, signs: room.signs };
      }) };
  }
  function dispose() {
    if (disposed) return;
    setActive(null);
    root.removeFromParent();
    for (const mesh of meshes) mesh.dispose();
    for (const geometry of geometries.values()) geometry.dispose();
    for (const material of materials.values()) material.dispose();
    for (const room of rooms.values()) room.group.clear();
    disposed = true;
  }
  return { setActive, solidsFor, diagnostics, dispose };
}

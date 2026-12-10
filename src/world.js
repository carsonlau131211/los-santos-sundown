import * as THREE from 'three';
import { createStreetPhysics } from './street-physics.js';
import { makeStreamWorld, inLegacy } from './stream-world.js';
import { groundAt, surfaceAt, isWater, regionAt } from './atlas.js';
import * as atlas from './atlas.js';
import { makeLandmarks } from './landmarks.js';
import { COVE, COVE_RAMP, COVE_RAMP_POINTS, COVE_RAIL_SPANS, COVE_SOLIDS, coveSurfaceAt } from './cove-ramp.js';
import { makeCityFrontages } from './city-frontages.js';

/** Procedural Pacific-city scenery. All positions use Y-up, and ground is Y=0.
 * No lights, cameras, vehicles, characters or external assets are created here.
 * Collision rectangles are axis aligned, ground-supported architectural solids.
 * street: 337 breakable fixtures / 49 merged instanced draws: 67 streetlights,
 * 168 intersection signal units, 84 hydrants, 7 freestanding signs, 11 runway lamps.
 * Call street.contact(v, previousPosition, dt, g) after EACH vehicle's movement;
 * street.step(dt, camera, playerPosition) once per simulation tick;
 * street.blast(position, radius, power, g) on explosions. blocksPoint is optional on foot.
 * diagnostics exposes fixture poses, physical properties, counters and timed break/reset events.
 * Building-attached signs, architectural solids and unrelated environmental furniture stay static.
 */
// Rendering and support share the same dimensions; under-deck traffic keeps its own floor.
function outsideJunctions(min,max,crossings,draw){
  let edge=min;for(const c of crossings){const left=c-6.55,right=c+6.55;if(right<min||left>max)continue;if(left>edge)draw((edge+left)/2,left-edge);edge=Math.max(edge,right);}if(max>edge)draw((edge+max)/2,max-edge);
}
// Keep decorative scenery in the old city, but never across a live approach road.
// Use a bounding circle so corners of box meshes and faceted hill shoulders also clear the lane.
function scenerySite(x,z,radius) {
  const clear=(cx,cz)=>!atlas.roadsIn(cx-radius,cz-radius,cx+radius,cz+radius).some(s=>{
    const t=Math.max(0,Math.min(1,((cx-s.ax)*s.dx+(cz-s.az)*s.dz)*s.invLen2));
    return Math.hypot(cx-s.ax-t*s.dx,cz-s.az-t*s.dz)<radius+s.width/2+3;
  }) && !(Math.abs(cx-COVE.x)<COVE.length/2+radius && Math.abs(cz-COVE.z)<COVE.beamWidth/2+radius);
  if(clear(x,z))return [x,z];
  for(let distance=12;distance<=288;distance+=12)for(let k=0;k<16;k++){
    const a=k*Math.PI/8,px=x+distance*Math.cos(a),pz=z+distance*Math.sin(a);
    if(px>-127 && (z>=0 || pz< -235) && clear(px,pz))return [px,pz];
  }
  return null;
}
function makeCoreWorld(scene) {
  const root = new THREE.Group();
  root.name = 'PALM COAST / procedural world';
  scene.add(root);
  const solids = [];
  const roads = { xs: [-108, -54, 0, 54, 108, 162, 216], zs: [-108, -54, 0, 54, 108, 162] };
  const markers = {
    bank: { x: 9, z: -22 }, store: { x: -57, z: 28 },
    garage: { x: 57, z: 71 }, vault: { x: 23, z: -26 }, bag: { x: 29, z: -26 }
  };
  let seed = 89273;
  const rand = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
  const materials = {};
  const mat = (name, color, options = {}) => {
    materials[name] = new THREE.MeshStandardMaterial({ color, roughness: 0.82, ...options });
    materials[name].name = name;
  };
  mat('land', '#b6aa86'); mat('sand', '#e2c99c'); mat('sandLight', '#f1dbb0');
  // Keep thin asphalt ahead of its tan support slab at the 24 km camera depth range.
  mat('asphalt', '#333d47', { polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 }); mat('sidewalk', '#bcb7a7'); mat('curb', '#e0d7c1');
  mat('white', '#eee9d5'); mat('yellow', '#e7b44f'); mat('terracotta', '#bc745e');
  mat('cream', '#e8d3b0'); mat('stone', '#b5b4a6'); mat('pink', '#d8a093');
  mat('concrete', '#869994'); mat('roof', '#657c79'); mat('metal', '#314d50', { metalness: 0.42, roughness: 0.46 });
  mat('glass', '#24494e', { metalness: 0.4, roughness: 0.32 });
  mat('window', '#e3b66e', { emissive: '#e5aa51', emissiveIntensity: 0.27 });
  mat('teal', '#208884'); mat('mint', '#72c5b4'); mat('red', '#ce655c');
  mat('trunk', '#83634b'); mat('leaf', '#247466'); mat('leafLight', '#4e9870');
  mat('hill', '#857e62'); mat('hillLight', '#a39a71');
  mat('distant', '#727f87'); mat('far', '#8c8b97');
  mat('lamp', '#ffd69a', { emissive: '#ffd6a0', emissiveIntensity: 1.7 });
  mat('neon', '#75ead6', { emissive: '#4ce4c5', emissiveIntensity: 1.1 });
  mat('sun', '#fbd49d', { emissive: '#f5ac69', emissiveIntensity: 0.8 });
  mat('money', '#82a477'); mat('bag', '#403c35');

  const geometries = {
    box: new THREE.BoxGeometry(1, 1, 1),
    cylinder: new THREE.CylinderGeometry(1, 1, 1, 8),
    cone: new THREE.ConeGeometry(1, 1, 7),
    sphere: new THREE.SphereGeometry(1, 10, 7),
    leaf: new THREE.BufferGeometry()
  };
  // A serrated, folded palm frond, not a smooth billboard or a cone.
  const leafVerts = [], leafIndex = [];
  for (let i = 0; i <= 10; i++) {
    const u = i / 10, width = Math.sin(Math.PI * u) * (i % 2 ? 0.20 : 0.34);
    const y = Math.sin(u * Math.PI) * 0.24 - u * u * 0.35;
    leafVerts.push(u, y - 0.045, -width, u, y + 0.07, 0, u, y - 0.045, width);
    if (i < 10) { const a = i * 3; leafIndex.push(a, a + 3, a + 1, a + 1, a + 3, a + 4, a + 1, a + 4, a + 2, a + 2, a + 4, a + 5); }
  }
  geometries.leaf.setAttribute('position', new THREE.Float32BufferAttribute(leafVerts, 3));
  geometries.leaf.setIndex(leafIndex); geometries.leaf.computeVertexNormals();
  materials.leaf.side = materials.leafLight.side = THREE.DoubleSide;
  const batches = new Map();
  const dummy = new THREE.Object3D();
  const street = createStreetPhysics(root, solids, { geometries, materials });
  let capture = null;
  const recordFixturePart = (kind, material, shadow) => {
    const matrix = dummy.matrix.clone();
    matrix.elements[12] -= capture.x; matrix.elements[13] -= capture.y; matrix.elements[14] -= capture.z;
    capture.parts.push({ kind, material, shadow, matrix });
  };
  // Captured meshes never enter the old static batches: panels, lettering and poles move together.
  const fixture = (key, kind, x, z, build, y = 0) => {
    capture = { x, y, z, parts: [] };
    build();
    const parts = capture.parts; capture = null;
    return street.register(key, kind, x, y, z, parts);
  };
  const add = (kind, material, x, y, z, sx, sy, sz, rx = 0, ry = 0, rz = 0, shadow = true) => {
    const key = `${kind}/${material}/${shadow ? 1 : 0}`;
    dummy.position.set(x, y, z); dummy.rotation.set(rx, ry, rz); dummy.scale.set(sx, sy, sz); dummy.updateMatrix();
    if (capture) { recordFixturePart(kind, material, shadow); return; }
    if (!batches.has(key)) batches.set(key, { kind, material, shadow, transforms: [] });
    batches.get(key).transforms.push(dummy.matrix.clone());
  };
  const box = (material, x, y, z, w, h, d, shadow = true) => add('box', material, x, y, z, w, h, d, 0, 0, 0, shadow);
  const solid = (x, z, w, d, h) => solids.push({ x, z, w, d, h });
  const block = (material, x, z, w, d, h, y = 0, collide = true) => {
    box(material, x, y + h / 2, z, w, h, d);
    if (collide && y < 1) solid(x, z, w, d, h);
  };
  const line = (material, a, b, radius = 0.08, kind = 'cylinder') => {
    const start = new THREE.Vector3(...a), end = new THREE.Vector3(...b);
    const delta = end.clone().sub(start), length = delta.length();
    dummy.position.copy(start.add(end).multiplyScalar(0.5));
    dummy.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), delta.normalize());
    dummy.scale.set(radius, length, radius); dummy.updateMatrix();
    const key = `${kind}/${material}/1`;
    if (capture) { recordFixturePart(kind, material, true); return; }
    if (!batches.has(key)) batches.set(key, { kind, material, shadow: true, transforms: [] });
    batches.get(key).transforms.push(dummy.matrix.clone());
  };

  // Lettering is a hand-defined geometric alphabet. It is batched geometry, never a downloaded texture.
  const font = {
    A:['01110','10001','10001','11111','10001','10001','10001'], B:['11110','10001','10001','11110','10001','10001','11110'],
    C:['01111','10000','10000','10000','10000','10000','01111'], D:['11110','10001','10001','10001','10001','10001','11110'],
    E:['11111','10000','10000','11110','10000','10000','11111'], F:['11111','10000','10000','11110','10000','10000','10000'],
    G:['01111','10000','10000','10111','10001','10001','01111'], H:['10001','10001','10001','11111','10001','10001','10001'],
    I:['11111','00100','00100','00100','00100','00100','11111'], J:['00111','00010','00010','00010','10010','10010','01100'],
    K:['10001','10010','10100','11000','10100','10010','10001'], L:['10000','10000','10000','10000','10000','10000','11111'],
    M:['10001','11011','10101','10101','10001','10001','10001'], N:['10001','11001','11001','10101','10011','10011','10001'],
    O:['01110','10001','10001','10001','10001','10001','01110'], P:['11110','10001','10001','11110','10000','10000','10000'],
    Q:['01110','10001','10001','10001','10101','10010','01101'], R:['11110','10001','10001','11110','10100','10010','10001'],
    S:['01111','10000','10000','01110','00001','00001','11110'], T:['11111','00100','00100','00100','00100','00100','00100'],
    U:['10001','10001','10001','10001','10001','10001','01110'], V:['10001','10001','10001','10001','10001','01010','00100'],
    W:['10001','10001','10001','10101','10101','10101','01010'], X:['10001','10001','01010','00100','01010','10001','10001'],
    Y:['10001','10001','01010','00100','00100','00100','00100'], Z:['11111','00001','00010','00100','01000','10000','11111'],
    '0':['01110','10001','10011','10101','11001','10001','01110'], '1':['00100','01100','00100','00100','00100','00100','01110'],
    '2':['01110','10001','00001','00010','00100','01000','11111'], '3':['11110','00001','00001','01110','00001','00001','11110'],
    '4':['10010','10010','10010','11111','00010','00010','00010'], '5':['11111','10000','10000','11110','00001','00001','11110'],
    '6':['01110','10000','10000','11110','10001','10001','01110'], '7':['11111','00001','00010','00100','01000','01000','01000'],
    '8':['01110','10001','10001','01110','10001','10001','01110'], '9':['01110','10001','10001','01111','00001','00001','01110'],
    '$':['00100','01111','10100','01110','00101','11110','00100'], '+':['00000','00100','00100','11111','00100','00100','00000'],
    '-':['00000','00000','00000','11111','00000','00000','00000'], '>':['10000','01000','00100','00010','00100','01000','10000']
  };
  const text = (str, x, y, z, height = 1, material = 'white', face = 'z') => {
    const cell = height / 7, width = str.length * cell * 6 - cell;
    for (let k = 0; k < str.length; k++) {
      const glyph = font[str[k]]; if (!glyph) continue;
      for (let row = 0; row < 7; row++) {
        let col = 0;
        while (col < 5) {
          if (glyph[row][col] !== '1') { col++; continue; }
          const from = col; while (col < 5 && glyph[row][col] === '1') col++;
          const a = -width / 2 + (k * 6 + (from + col) / 2) * cell;
          const b = height / 2 - (row + 0.5) * cell;
          if (face === 'x') box(material, x, y + b, z - a, 0.07, cell * 0.83, (col - from) * cell * 0.92, false);
          else if (face === 'ground') box(material, x + a, y, z + b, (col - from) * cell * 0.92, 0.026, cell * 0.83, false);
          else box(material, x + a, y + b, z, (col - from) * cell * 0.92, cell * 0.83, 0.07, false);
        }
      }
    }
  };
  const sign = (title, x, y, z, w, h = 2, bg = 'teal', face = 'z') => {
    if (face === 'x') { box(bg, x, y, z, 0.24, h, w); text(title, x - 0.15, y, z, Math.min(h * 0.58, w / (title.length * 0.9)), 'white', 'x'); }
    else { box(bg, x, y, z, w, h, 0.24); text(title, x, y, z + 0.15, Math.min(h * 0.58, w / (title.length * 0.9))); }
  };

  // Land, bright dry sand and a jewel-teal low-poly Pacific with actual triangular facets.
  box('land', 116, -0.52, 0, 488, 1, 720, false);
  box('sand', -156, -0.37, 0, 56, 0.70, 720, false);
  box('sandLight', -177, -0.25, 0, 14, 0.35, 720, false);
  const seaGeometry = new THREE.BufferGeometry(), positions = [], colors = [];
  const seaColors = ['#1e8d91', '#18858e', '#23999a', '#36a8a4', '#287f90'].map(c => new THREE.Color(c));
  for (let x = -540; x < -184; x += 18) for (let z = -540; z < 540; z += 24) {
    const x1 = Math.min(x + 18, -184), z1 = z + 24;
    const a = [x, -0.26 + rand() * 0.1, z], b = [x1, -0.26 + rand() * 0.1, z], c = [x1, -0.26 + rand() * 0.1, z1], d = [x, -0.26 + rand() * 0.1, z1];
    for (const triangle of [[a,c,b],[a,d,c]]) {
      const color = seaColors[Math.floor(rand() * seaColors.length)];
      triangle.forEach(v => { positions.push(...v); colors.push(color.r, color.g, color.b); });
    }
  }
  seaGeometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  seaGeometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3)); seaGeometry.computeVertexNormals();
  const ocean = new THREE.Mesh(seaGeometry, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.43, metalness: 0.15, flatShading: true }));
  ocean.name = 'Faceted Pacific'; ocean.receiveShadow = true; root.add(ocean);
  for (let z = -354; z < 350; z += 11) {
    box('mint', -183.5 - rand() * 2, -0.09, z, 1.2 + rand() * 1.5, 0.035, 5 + rand() * 5, false);
    box('sandLight', -171 + rand() * 7, -0.08, z + 2, 3 + rand() * 5, 0.06, 6, false);
  }
  const waveCount = 110, waves = new THREE.InstancedMesh(geometries.box, materials.mint, waveCount);
  const waveData = [];
  for (let i = 0; i < waveCount; i++) waveData.push({ x: -188 - rand() * 300, z: -355 + rand() * 710, w: 0.2 + rand() * 0.5, d: 2 + rand() * 7, phase: rand() * Math.PI * 2 });
  waves.name = 'Pacific shimmer'; waves.instanceMatrix.setUsage(THREE.DynamicDrawUsage); waves.frustumCulled = false; root.add(waves);

  // Main grid. Paint geometry is only a few centimetres above asphalt to avoid z fighting.
  for (const x of roads.xs) {
    const north = x > 125 ? -125 : -222, length = 420 - north;
    box('sidewalk', x, 0.01, (north + 420) / 2, 20, 0.18, length, false);
    box('asphalt', x, 0.105, (north + 420) / 2, 12, 0.045, length, false);
    for (const side of [-1, 1]) outsideJunctions(north,420,roads.zs,(z,len)=>box('curb',x+side*6.3,.16,z,.35,.17,len,false));
    for (let z = north + 5; z < 356; z += 12) if (!roads.zs.some(r => Math.abs(r - z) < 11)) box('yellow', x, 0.14, z, 0.17, 0.025, 5, false);
  }
  for (const z of roads.zs) {
    box('sidewalk', 109, 0.015, z, 478, 0.18, 20, false);
    box('asphalt', 109, 0.13, z, 478, 0.04, 12, false);
    for (const side of [-1, 1]) outsideJunctions(-130,348,roads.xs,(x,len)=>box('curb',x,.17,z+side*6.3,len,.15,.35,false));
    for (let x = -123; x < 348; x += 12) if (!roads.xs.some(r => Math.abs(r - x) < 10)) box('yellow', x, 0.16, z, 5, 0.025, 0.17, false);
  }
  for (const x of roads.xs) for (const z of roads.zs) {
    box('asphalt', x, 0.17, z, 12.1, 0.025, 12.1, false);
    for (const side of [-1, 1]) for (let n = -4; n <= 4; n += 2) {
      box('white', x + n, 0.195, z + side * 9, 1, 0.025, 2.3, false);
      box('white', x + side * 9, 0.195, z + n, 2.3, 0.025, 1, false);
    }
  }
  // Coastal promenade, with a dedicated cycle lane and beach access strips.
  box('sidewalk', -134, 0.04, 0, 10, 0.22, 720, false);
  box('teal', -137, 0.17, 0, 3, 0.03, 720, false);
  for (let z = -330; z <= 330; z += 22) box('white', -137, 0.19, z, 0.11, 0.025, 6, false);
  for (const z of [-108, 0, 108, 216]) box('sidewalk', -159, 0.04, z, 45, 0.14, 5, false);

  const palm = (x, z, h = 10, lean = 0.5) => {
    const angle = rand() * Math.PI * 2, tx = x + Math.cos(angle) * lean, tz = z + Math.sin(angle) * lean;
    line('trunk', [x,0,z], [tx,h,tz], 0.27);
    for (let j = 1; j < h; j += 0.85) add('cylinder', 'terracotta', x + (tx-x)*j/h, j, z+(tz-z)*j/h, 0.285, 0.09, 0.285);
    add('sphere', 'leaf', tx, h, tz, 0.65, 0.48, 0.65);
    for (let k = 0; k < 9; k++) add('leaf', k % 3 ? 'leaf' : 'leafLight', tx, h + 0.18, tz, 4 + rand(), 3.4, 3.4, 0, angle + k * Math.PI * 2 / 9, -0.08 + rand() * 0.3);
    add('sphere', 'trunk', tx + 0.25, h - 0.25, tz, 0.16, 0.19, 0.16);
  };
  const lamp = (x, z, toward = 1) => {
    fixture(`streetlight/${toward}`, 'streetlight', x, z, () => {
      box('metal', x, 0.25, z, 0.52, 0.5, 0.52);
      line('metal', [x,0.5,z], [x,7.6,z], 0.095);
      line('metal', [x,7.6,z], [x+toward*1.5,8,z], 0.075);
      box('metal', x+toward*1.5, 7.92, z, 0.75, 0.2, 0.4);
      box('lamp', x+toward*1.5, 7.79, z, 0.61, 0.05, 0.32, false);
    });
  };
  const hydrant = (x, z) => fixture('hydrant', 'hydrant', x, z, () => {
    add('cylinder', 'metal', x, 0.13, z, 0.32, 0.26, 0.32);
    add('cylinder', 'red', x, 0.65, z, 0.23, 0.86, 0.23);
    add('sphere', 'red', x, 1.1, z, 0.25, 0.17, 0.25);
    line('red', [x-0.39,0.72,z], [x+0.39,0.72,z], 0.14);
    for (const s of [-1,1]) add('cylinder', 'metal', x+s*0.4, 0.72, z, 0.16, 0.09, 0.16, 0, 0, Math.PI/2);
    box('metal', x, 1.28, z, 0.12, 0.13, 0.12);
  });
  const trafficSignal = (x, z, axis, toward) => fixture(`trafficSignal/${axis}/${toward}`, 'trafficSignal', x, z, () => {
    box('metal', x, 0.25, z, 0.48, 0.5, 0.48);
    line('metal', [x,0.5,z], [x,6.2,z], 0.11);
    const hx = x+(axis==='x'?toward*4:0), hz = z+(axis==='z'?toward*4:0);
    line('metal', [x,6.2,z], [hx,6.2,hz], 0.095);
    line('metal', [hx,6.2,hz], [hx,5.4,hz], 0.075);
    box('metal', hx, 5.15, hz, axis==='x'?0.44:0.38, 1.38, axis==='x'?0.38:0.44);
    for (let i=0; i<3; i++) {
      const color=['red','yellow','mint'][i];
      if (axis==='x') box(color, hx, 5.57-i*0.42, hz+0.205, 0.29, 0.29, 0.065, false);
      else box(color, hx+0.205, 5.57-i*0.42, hz, 0.065, 0.29, 0.29, false);
    }
    // A narrow street-name plate on the same pole, not an oversized collision envelope.
    box('teal', x, 3.1, z, axis==='x'?1.7:0.12, 0.36, axis==='x'?0.12:1.7);
    text(axis==='x'?'COAST':'PALM', x+(axis==='z'?0.075:0), 3.1, z+(axis==='x'?0.075:0), 0.23, 'white', axis==='x'?'z':'x');
  });
  for (const x of roads.xs) for (const z of roads.zs) {
    for (const side of [-1,1]) {
      // Keep the two ground signal heads completely outside the new incline.
      const setback=x===54&&z===108?11.4:8.4;
      trafficSignal(x+side*setback, z+side*8.4, 'x', -side);
      trafficSignal(x-side*8.4, z+side*8.4, 'z', -side);
    }
    hydrant(x+8.1, z+13.5);
  };
  const bench = (x, z) => {
    box('trunk', x, 0.62, z, 2.4, 0.16, 0.65); box('trunk', x, 1.1, z-0.32, 2.4, 0.75, 0.12);
    for (const s of [-1,1]) box('metal', x+s*0.8, 0.3, z, 0.11, 0.6, 0.56);
  };
  for (let z = -325; z < 340; z += 30) { palm(-143, z, 10 + rand()*3, 1.4); lamp(-129, z+8, -1); if (Math.abs(z)%3 < 1.5) bench(-131,z+16); }
  for (const x of [-108,-54,0,54,108,162,216]) for (let z = -90; z < 190; z += 54) {
    lamp(x+8,z+15,-1); if (rand() > 0.3) palm(x-9,z+20,8+rand()*4,0.6);
    hydrant(x-8.2,z+30);
  }
  // Nearby reproducible tests, away from the default parked car.
  lamp(7.3,10,-1); lamp(7.3,-8,-1);

  const building = (x, z, w, d, h, material, style = 0) => {
    block(material, x, z, w, d, h);
    box('roof', x, h+0.3, z, w+0.3, 0.6, d+0.3);
    box('cream', x, 0.65, z, w+0.4, 1.3, d+0.4);
    // Ground-level plinth is reflected in collision width, not used as an invisible obstruction.
    for (let y = 3; y < h-1; y += style === 1 ? 3.6 : 4.2) {
      for (const side of [-1,1]) {
        box('glass', x, y, z+side*(d/2+0.045), w-2, 1.85, 0.11, false);
        box('glass', x+side*(w/2+0.045), y, z, 0.11, 1.85, d-2, false);
        box('cream', x, y-1.05, z+side*(d/2+0.13), w+0.6, 0.16, 0.22);
        for (let a = -w/2+2; a < w/2-1; a += 3.4) {
          box(material, x+a, y, z+side*(d/2+0.12), 0.22, 2, 0.14, false);
          if (rand() > 0.78) box('window', x+a+0.65, y, z+side*(d/2+0.14), 0.85, 1.55, 0.04, false);
        }
        for (let a = -d/2+2; a < d/2-1; a += 3.4) box(material, x+side*(w/2+0.13), y, z+a, 0.14, 2, 0.22, false);
      }
    }
    box('metal', x-w*0.2, h+1, z, 3, 1.5, 2.6);
    add('cylinder','metal',x+w*0.22,h+0.8,z+d*0.18,0.55,1.2,0.55);
    if (h > 30) { box('concrete',x,h+2.6,z,w*0.55,4.1,d*0.55); line('metal',[x,h+4,z],[x,h+11,z],0.09); }
  };
  // Central blocks are individually composed; special mission buildings replace the generic blocks.
  for (let ix = 0; ix < roads.xs.length-1; ix++) for (let iz = 0; iz < roads.zs.length-1; iz++) {
    const x = (roads.xs[ix]+roads.xs[ix+1])/2, z = (roads.zs[iz]+roads.zs[iz+1])/2;
    if ((x === 27 && z === -27) || (x === -81 && z === 27) || (x === 81 && z === 81) || (x > 125 && z < -65)) continue;
    // Spacious art-deco civic park just south of the starting street.
    if (x === 27 && z === 27) {
      box('sidewalk',x,0.1,z,34,0.2,34,false);
      add('cylinder','teal',x,0.48,z,4.8,0.65,4.8);
      add('cylinder','mint',x,0.82,z,4.25,0.035,4.25,0,0,0,false);
      add('cone','cream',x,2.45,z,0.7,3.3,0.7);
      for (const a of [-12,12]) { palm(x+a,z+10,10); bench(x+a,z-10); }
      continue;
    }
    const centerBias = Math.max(0, 1-Math.hypot(x-30,z+85)/165);
    const h = 8 + rand()*10 + centerBias*rand()*36;
    const palette = ['cream','stone','terracotta','pink','concrete'];
    if (rand() > 0.46) {
      building(x-8,z,17,29,h,palette[(ix+iz)%5],1);
      building(x+12,z-4,13,20,h*0.62,palette[(ix+iz+2)%5]);
      box('sidewalk',x+12,0.07,z+14,13,0.12,8,false);
    } else building(x,z,30,29,h,palette[(ix+iz)%5],ix%2);
  }
  // North downtown: dramatic stepped silhouettes rather than a uniformly random forest.
  for (const item of [[-82,-151,24,29,48],[-30,-155,28,31,65],[25,-156,27,32,81],[76,-162,25,32,57],[114,-173,18,27,43],[-26,-206,23,25,42],[33,-206,28,25,54]]) {
    building(...item, item[0]<0?'stone':'concrete',1);
  }
  sign('SOLARA',25,73,-139.7,22,3.8,'teal');
  // Small southern and eastern residential compounds, all outside the main driving grid.
  for (let i = 0; i < 25; i++) {
    const x = i < 12 ? -82 + (i%6)*54 : 270 + (i%2)*46;
    const z = i < 12 ? 216 + Math.floor(i/6)*58 : -80 + Math.floor((i-12)/2)*55;
    building(x,z,20+rand()*6,19,6+rand()*5,['cream','pink','terracotta'][i%3]);
    box('terracotta',x,11.2,z,24,0.8,22);
    palm(x-16,z+5,8+rand()*3);
  }

  // PALM UNION bank: open-front, playable interior. No collision box covers the plaza, vault or bag.
  box('sidewalk',23,0.07,-30,40,0.13,38,false);
  block('cream',23,-48,38,1.1,10);
  block('cream',4,-33,1.1,30,10); block('cream',42,-33,1.1,30,10);
  block('cream',35,-18,14,1,8.6); block('cream',5,-18,2,1,8.6);
  box('cream',23,9.25,-33,39,1.1,31);
  box('teal',23,8,-17.25,39,2.2,0.8);
  text('PALM UNION',23,8.05,-16.8,1.45,'white');
  text('BANK',16,5.6,-17.1,1.05,'teal');
  for (const x of [5.5,18,40.5]) block('stone',x,-18.8,0.75,0.75,7);
  // Interior back counters and warm wall bands keep the entrance and all objective points free.
  box('terracotta',23,1.1,-45.7,33,2.1,1.4); solid(23,-45.7,33,1.4,2.1);
  box('window',23,6,-47.3,30,0.4,0.08,false);
  for (let x = 10; x < 40; x += 6) box('glass',x,4.4,-47.35,3.4,2.2,0.1,false);
  block('metal',23,-31,5,2.8,4.2);
  add('cylinder','stone',23,2.1,-29.5,1.7,0.22,1.7,Math.PI/2);
  add('cylinder','metal',23,2.1,-29.33,1.43,0.08,1.43,Math.PI/2);
  for (let i = 0; i < 8; i++) { const a = i*Math.PI/4; box('yellow',23+Math.sin(a)*1.17,2.1+Math.cos(a)*1.17,-29.24,0.13,0.13,0.08); }
  line('stone',[22.4,2.1,-29.15],[23.6,2.1,-29.15],0.065);
  line('stone',[23,1.5,-29.15],[23,2.7,-29.15],0.065);
  sign('VAULT',23,4.7,-29.3,4.6,0.85,'metal');
  add('sphere','bag',29,0.38,-26,0.68,0.38,0.4);
  line('trunk',[28.6,0.45,-26],[28.8,0.8,-26],0.055); line('trunk',[28.8,0.8,-26],[29.2,0.8,-26],0.055); line('trunk',[29.2,0.8,-26],[29.4,0.45,-26],0.055);
  box('money',29,0.63,-25.88,0.38,0.12,0.3);
  text('$',29,0.37,-25.59,0.38,'yellow');
  text('TAKE',29,0.2,-24.7,0.65,'yellow','ground');
  add('cylinder','teal',9,0.13,-22,1.8,0.04,1.8,0,0,0,false);
  text('$',9,0.17,-22,2.1,'white','ground');
  // An upright freestanding street beacon, alongside rather than inside the interaction radius.
  fixture('bankBeacon', 'streetSign', 11.5, -14.5, () => {
    box('teal',11.5,2.2,-14.5,0.5,4.4,0.6); sign('$',11.5,4,-14.2,2,2.1,'teal');
  });
  bench(32,-12); palm(39,-11,11); palm(6,-12,10);

  // Corner market faces east onto the -54 avenue.
  building(-76,28,27,29,8.5,'pink');
  box('glass',-62.35,2.5,28,0.15,3.8,20,false);
  box('teal',-61.3,4.9,28,2.5,0.35,27);
  for (let z = 16; z < 41; z += 3) box('white',-61.25,4.88,z,2.6,0.38,1.45);
  sign('COVE MART',-61.9,6.65,28,24,1.7,'teal','x');
  box('red',-61.2,0.5,40,1.1,1,1.2); box('mint',-61.2,0.5,37.8,1.1,1,1.2);
  text('$',-57,0.2,28,2,'yellow','ground');
  sign('OPEN',-62,2.9,20.5,3,0.9,'red','x');

  // Garage has a visible open bay to the west. Its marker is safely in the access apron.
  box('sidewalk',73,0.06,76,36,0.12,36,false);
  block('stone',90,79,1.2,29,8); block('stone',75,93,30,1.2,8);
  block('stone',75,65,30,1.2,8); block('stone',61,88,1.2,10,8);
  box('terracotta',75,8.25,79,31,0.6,30);
  sign('COAST CUSTOMS',60.2,6.8,77,24,1.8,'metal','x');
  for (const z of [65,83]) box('yellow',60.2,3,z,0.25,6,0.45);
  for (let i = 0; i < 7; i++) box(i%2?'metal':'yellow',60,0.4+i*0.4,83,0.3,0.3,0.5);
  box('red',86,1.1,90,3.4,2.2,1); box('metal',84,0.9,68,4,1.8,1.1);
  text('H',57,0.18,71,2.2,'yellow','ground');
  sign('PAINT + REPAIR',74,4,65.8,23,1.5,'teal');

  // Airport apron is entirely flat and navigable at both externally managed aircraft positions.
  box('sidewalk',236,0.025,-158,204,0.05,158,false);
  box('asphalt',259,0.08,-157,38,0.08,155,false);
  for (let z = -222; z < -78; z += 13) box('white',259,0.13,z,0.45,0.025,6,false);
  for (const z of [-222,-90]) for (let x = 244; x < 275; x += 4) box('white',x,0.13,z,1.7,0.025,12,false);
  text('09',259,0.15,-207,7,'white','ground'); text('27',259,0.15,-106,7,'white','ground');
  box('yellow',222,0.11,-165,1,0.025,72,false);
  box('yellow',222,0.11,-135,59,0.025,0.25,false);
  add('cylinder','metal',200,0.1,-154,13,0.06,13,0,0,0,false);
  add('cylinder','white',200,0.14,-154,10.5,0.025,10.5,0,0,0,false);
  add('cylinder','asphalt',200,0.16,-154,9.9,0.026,9.9,0,0,0,false);
  text('H',200,0.19,-154,10,'white','ground');
  for (const x of [193,207]) box('yellow',x,0.19,-154,0.4,0.025,7,false);
  building(169,-211,51,23,9,'cream');
  box('glass',169,3.7,-199.35,46,4.5,0.1,false);
  sign('PACIFIC AIR',169,7,-199.15,44,2.2,'teal');
  block('stone',146,-174,10,10,22);
  box('metal',146,23,-174,17,3,17); box('glass',146,23,-165.4,15,2.1,0.12,false);
  box('white',146,25,-174,18,0.5,18);
  line('metal',[146,25,-174],[146,31,-174],0.12);
  box('yellow',146,31,-174,4,0.12,0.25);
  fixture('airportSign', 'streetSign', 132, -115, () => {
    sign('AIRPORT >',132,7,-115,17,2.5,'teal');
    for (const x of [124.6,139.4]) line('metal',[x,0,-115],[x,8,-115],0.09);
  });
  for (let z = -230; z < -77; z += 14) fixture('runwayLamp', 'runwayLamp', 282, z, () => {
    add('cylinder','metal',282,0.4,z,0.1,0.8,0.1);
    box('metal',282,0.76,z,0.24,0.09,0.24); box('lamp',282,0.8,z,0.22,0.1,0.22,false);
  });
  // Hangars stand east of the runway; no giant collision rectangle seals off the apron.
  for (const z of [-205,-144]) { block('concrete',323,z,36,42,13); box('glass',304.85,5.6,z,0.1,9,34,false); sign('SKYPORT',304.7,11,z,30,1.5,'metal','x'); }

  // Beach amenities, lifeguard hut and a timber pier offset from the player's boat spawn.
  box('trunk',-195,0.4,47,38,0.7,5,false);
  for (let x = -211; x < -176; x += 5) for (const z of [44.5,49.5]) {
    line('trunk',[x,-1.2,z],[x,1.7,z],0.14);
    line('white',[x,1.45,z],[x+5,1.45,z],0.055);
  }
  for (let x = -211; x < -177; x += 1.25) box('sand',x,0.78,47,0.065,0.035,4.9,false);
  fixture('marinaSign', 'streetSign', -178, 50, () => {
    sign('COVE MARINA',-178,3,50,13,1.6,'teal');
    for (const x of [-183.5,-172.5]) line('metal',[x,0,50],[x,3.7,50],0.075);
  });
  for (const x of [-164,-154]) for (const z of [72,81]) line('trunk',[x,0,z],[x,3,z],0.18);
  box('white',-159,3,76.5,12,0.5,11); box('mint',-159,5.1,76.5,11,4,10);
  box('red',-159,7.4,76.5,14,0.5,13); box('glass',-159,5.5,81.6,9,1.6,0.1,false);
  text('LIFEGUARD',-159,6.6,81.65,0.8,'white');
  for (let i = 0; i < 8; i++) box('trunk',-159,0.3+i*0.35,86-i*0.65,3,0.25,0.7,false);
  for (let i = 0; i < 14; i++) {
    const z = -260+i*37, x = -163+(i%3)*8;
    line('white',[x,0,z],[x,2.3,z],0.05);
    add('cone',i%2?'terracotta':'teal',x,2.35,z,2.2,0.65,2.2);
    box('white',x+2.8,0.23,z+1,0.85,0.25,2.5);
  }

  // A scenic elevated arterial: columns collide, its suspended deck does not block the ground.
  box('concrete',COVE.x,12,COVE.z,COVE.length,1.3,COVE.beamWidth);
  box('asphalt',COVE.x,COVE.deckY-.075,COVE.z,COVE.length,.15,COVE.width);
  for (const s of COVE_RAIL_SPANS) { const x=(s.minX+s.maxX)/2,w=s.maxX-s.minX;box('cream',x,13.3,s.z,w,1.25,.5);box('yellow',x,13.97,s.z,w,.06,.15,false); }
  for(const x of [-115,315]){
    box('cream',x,13.3,202,.5,1.25,16);box('yellow',x,13.97,202,.15,.06,16,false);
    for(const z of [196,198,200,202,204,206,208])box('yellow',x+(x<0?.26:-.26),13.4,z,.035,.28,.8,false);
  }
  // One straight, two-lane city entry. Slab vertices and coveRampHeight use
  // exactly the same 2m stations; neither an offset floor nor an inclined box.
  const ribbon=(name,material,width,topOffset,bottomOffset,points=COVE_RAMP_POINTS)=>{
    const vertices=[];
    const quad=(a,b,c,d)=>vertices.push(...a,...b,...c,...a,...c,...d);
    for(let i=0;i<points.length-1;i++){
      const a=points[i],b=points[i+1],left=54-width/2,right=54+width/2;
      const ay=bottomOffset===null?Math.max(.18,a.y+topOffset):a.y+topOffset,by=bottomOffset===null?Math.max(.18,b.y+topOffset):b.y+topOffset;
      const al=[left,ay,a.z],ar=[right,ay,a.z],bl=[left,by,b.z],br=[right,by,b.z];
      const ab=[left,bottomOffset===null?.18:a.y+bottomOffset,a.z],arb=[right,bottomOffset===null?.18:a.y+bottomOffset,a.z],bb=[left,bottomOffset===null?.18:b.y+bottomOffset,b.z],brb=[right,bottomOffset===null?.18:b.y+bottomOffset,b.z];
      quad(al,bl,br,ar);quad(ab,arb,brb,bb);quad(al,ab,bb,bl);quad(ar,br,brb,arb);
      if(i===0)quad(al,ar,arb,ab);if(i===points.length-2)quad(bl,bb,brb,br);
    }
    const geometry=new THREE.BufferGeometry();geometry.setAttribute('position',new THREE.Float32BufferAttribute(vertices,3));geometry.computeVertexNormals();
    const mesh=new THREE.Mesh(geometry,materials[material]);mesh.name=name;mesh.castShadow=true;mesh.receiveShadow=true;root.add(mesh);
  };
  ribbon('COVE single ramp / asphalt','asphalt',12,0,-.15);
  ribbon('COVE single ramp / concrete','concrete',12,-.15,-.45);
  ribbon('COVE single ramp / grounded toe','concrete',12,-.45,null,COVE_RAMP_POINTS.slice(0,17));
  box('concrete',54,12.55,187,24,.45,18);
  box('asphalt',54,12.7,187.25,24,.15,18.5);
  for(let i=0;i<COVE_RAMP_POINTS.length-1;i++){
    const a=COVE_RAMP_POINTS[i],b=COVE_RAMP_POINTS[i+1],angle=-Math.atan2(b.y-a.y,b.z-a.z),length=Math.hypot(2,b.y-a.y);
    for(const side of [-1,1])add('box','cream',54+side*6.25,(a.y+b.y)/2+.575,(a.z+b.z)/2,.5,1.15,length,angle);
    if(i%6===2)add('box','yellow',54,(a.y+b.y)/2+.012,(a.z+b.z)/2,.17,.024,length,angle,0,0,false);
  }
  for(const side of [-1,1])box('cream',54+side*12.25,13.35,186,.5,1.15,16);
  for (let x = -105; x <= 310; x += 36) {
    const cross=roads.xs.find(c=>Math.abs(c-x)<10), pierX=cross===undefined?x:cross+(x<cross?-11:11);
    block('concrete',pierX,COVE.z,3.5,6,11.4); box('concrete',pierX,10.9,COVE.z,8,1.4,11);
    box('yellow',x,12.82,202,8,0.025,0.18,false);
  }
  fixture('highwaySign', 'streetSign', -6, 211, () => {
    sign('COVE / DOWNTOWN',-6,17.4,211,25,3,'teal');
    line('metal',[-20,12.8,211],[-20,19.4,211],0.12); line('metal',[10,12.8,211],[10,19.4,211],0.12);
  }, 12.8);

  // Cinematic outskirts: faceted hills, an original hillside sign and a distant hazy city.
  for (let i = 0; i < 22; i++) {
    const x = -135 + i*24, z = -298 - rand()*45, h = 22+rand()*57;
    const rx=30+rand()*24,rz=36+rand()*23,p=scenerySite(x,z,Math.max(rx,rz));
    if(p)add('sphere',i%3?'hill':'hillLight',p[0],h*.1-6,p[1],rx,h,rz);
  }
  for (let i = 0; i < 18; i++) {
    const x = 285 + rand()*65, z = 205+rand()*145;
    const rx=28+rand()*30,h=12+rand()*25,rz=30+rand()*30,p=scenerySite(x,z,Math.max(rx,rz));
    if(p)add('sphere',i%2?'hill':'hillLight',p[0],3,p[1],rx,h,rz);
  }
  // Letters sit in front of the northern ridge and can be read from downtown.
  text('SUNCREST',18,44,-276,11,'white');
  for (let x = -20; x <= 58; x += 9) line('metal',[x,28,-277],[x,49,-277],0.18);
  for (let i = 0; i < 26; i++) {
    const x = -110+i*17, z = -374-rand()*35, h = 22+rand()*58;
    const w=10+rand()*10,d=12+rand()*10,p=scenerySite(x,z,Math.hypot(w,d)/2);
    if(!p)continue;
    box(i%2?'distant':'far',p[0],h/2-3,p[1],w,h,d,false);
    if (i%4 === 0) box('distant',p[0],h+2,p[1],2,10,2,false);
  }
  add('sphere','sun',-291,95,-370,25,25,5,0,0,0,false);
  // Street-level place names and an art-deco coastal hotel at the western entrance.
  building(-113,-156,22,29,23,'terracotta');
  sign('TIDELINE',-113,19,-141.3,20,2.7,'teal');
  fixture('palmCoastSign', 'streetSign', -122, 12, () => {
    sign('PALM COAST',-114,5.7,12,18,2.1,'teal');
    line('metal',[-122,0,12],[-122,7,12],0.08);
  });
  fixture('sunsetSign', 'streetSign', -12, 62.5, () => {
    sign('SUNSET AVE',-7,4.5,62.5,10,1,'metal'); line('metal',[-12,0,62.5],[-12,5.3,62.5],0.065);
  });
  fixture('coastSign', 'streetSign', -122, -100, () => {
    sign('COAST HWY',-117,4,-100,10,1.1,'teal'); line('metal',[-122,0,-100],[-122,5,-100],0.065);
  });
  street.finalize();
  // Run after every original random draw. These hand-authored buildings join
  // the existing GPU batches, but NOT the exact 104-object legacy inventory.
  const cityFrontages=makeCityFrontages({box,add,font});

  // One GPU instanced batch per geometry/material/shadow state. Thousands of details, few draws.
  for (const [key, batch] of batches) {
    const mesh = new THREE.InstancedMesh(geometries[batch.kind], materials[batch.material], batch.transforms.length);
    mesh.name = key; mesh.castShadow = batch.shadow; mesh.receiveShadow = batch.kind !== 'leaf';
    batch.transforms.forEach((matrix,i) => mesh.setMatrixAt(i,matrix));
    mesh.instanceMatrix.needsUpdate = true; mesh.computeBoundingSphere(); root.add(mesh);
  }
  root.userData.drawCalls = root.children.length;
  root.userData.procedural = true;
  const update = (t, px, pz) => {
    const time = Number.isFinite(t) ? t : 0;
    for (let i = 0; i < waveData.length; i++) {
      const w = waveData[i], pulse = 0.65+Math.sin(time*0.75+w.phase)*0.35;
      dummy.position.set(w.x+Math.sin(time*0.17+w.phase)*1.2,-0.12+Math.sin(time+w.phase)*0.025,w.z+Math.sin(time*0.25+w.phase)*1.8);
      dummy.rotation.set(0,0,0); dummy.scale.set(w.w*pulse,0.028,w.d*pulse); dummy.updateMatrix(); waves.setMatrixAt(i,dummy.matrix);
    }
    waves.instanceMatrix.needsUpdate = true;
    // No position-dependent scene rebuilding: movement cannot cause popping or new GPU allocations.
  };
  update(0,0,24);
  return {
    solids, update, roads, markers, street, bounds: 360,
    citySolids:cityFrontages.solids,cityFrontageDiagnostics:cityFrontages.diagnostics,
    dispose(){
      street.dispose();const gs=new Set(Object.values(geometries)),ms=new Set(Object.values(materials));
      root.traverse(o=>{if(o.isMesh){gs.add(o.geometry);for(const m of Array.isArray(o.material)?o.material:[o.material])ms.add(m);if(o.isInstancedMesh)o.dispose();}});
      for(const g of gs)g.dispose();for(const m of ms)m.dispose();scene.remove(root);
    },
    onWater: (x,z) => x < -184,
    region: (x,z) => x < -184 ? 'PACIFIC OCEAN' : x < -128 ? 'COVE BEACH' : x > 125 && z < -65 ? 'PACIFIC AIRPORT' : z < -235 ? 'SUNCREST HILLS' : z > 192 ? 'COAST HIGHWAY' : 'PALM COAST'
  };
}

/** Original 1.1 city remains a permanent, independent scene subtree and collider inventory. */
export function makeWorld(scene) {
  const core=makeCoreWorld(scene),stream=makeStreamWorld(scene,core);
  let landmarks=null,time=0;
  const world={...core,bounds:atlas.HALF_BOUND||25000,groundAt,onWater:isWater,
    surfaceAt(x,z,yHint=Infinity) {
      const base=coveSurfaceAt(x,z,yHint,surfaceAt(x,z,yHint));
      const extra=landmarks?.surfaceAt?.(x,z,yHint);
      return Number.isFinite(extra)&&extra<=yHint+.3?Math.max(base,extra):base;
    },
    region:(x,z)=>inLegacy(x,z)?core.region(x,z):(regionAt(x,z)?.name||'洛聖都郊區'),
    querySolids:stream.querySolids,streamInfo:stream.streamInfo,street:stream.street,
    ensureAt(x,z){stream.ensureAt(x,z);},
    setLoadRadius(r){return stream.setRadius(r);},
    pumpStreaming(ms=4,maxJobs=2){return stream.pumpStreaming(ms,maxJobs);},
    update(t,x,z,camera,quality){time=Number.isFinite(t)?t:time;core.update(t,x,z);stream.update(t,x,z,camera,quality);landmarks?.update(time,x,z);},
    dispose(){stream.dispose();landmarks?.dispose?.();core.dispose();}
  };
  landmarks=makeLandmarks(scene,world);
  // Stream query's bounded XZ filter also feeds pedestrians/traffic, camera
  // occlusion and motion's live collision path; decorations cannot be driven through.
  const civicSolids=[...(landmarks?.solids||[]),...COVE_SOLIDS,...core.citySolids];
  stream.setLandmarkSolids(()=>civicSolids);
  world.landmarkDiagnostics=()=>landmarks?.diagnostics?.()||{};
  world.ensureAt(0,24);
  return world;
}

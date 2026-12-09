import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// All fronts point down local -Z. Ground contact is y=0. Dimensions are meters.
// Static colored pieces are baked together; only articulated parts stay separate.
const MAT = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, flatShading: true });
const GLASS = 0x81b5ca, BLACK = 0x171d24, CHROME = 0x9ea9af;
const cache = new Map();
const v = new THREE.Vector3();
const q = new THREE.Quaternion();
const e = new THREE.Euler();
const m = new THREE.Matrix4();

// Reusable local-space face mapping survives merges, recolors and action clones.
export function ensureSurfaceUV(g) {
  if (g.getAttribute('uv')) return g;
  if (!g.getAttribute('normal')) g.computeVertexNormals();
  const p = g.getAttribute('position'), n = g.getAttribute('normal');
  const uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) {
    const x = Math.abs(n.getX(i)), y = Math.abs(n.getY(i)), z = Math.abs(n.getZ(i));
    uv[i * 2] = y >= x && y >= z ? p.getX(i) : x >= z ? p.getZ(i) : p.getX(i);
    uv[i * 2 + 1] = y >= x && y >= z ? p.getZ(i) : p.getY(i);
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return g;
}

let paintTextures = null, paintUsers = 0;
export function acquirePaintTextures(anisotropy = 1) {
  paintUsers++;
  if (paintTextures) return paintTextures;
  const size = 512, diffuse = new Uint8Array(size * size * 4), normal = diffuse.slice();
  let seed = 73491;
  const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  for (let i = 0; i < diffuse.length; i += 4) {
    const flake = random() > .975, shade = flake ? 255 : 232 + Math.floor(random() * 18);
    diffuse.set([shade, shade, shade, 255], i);
    normal.set([128 + Math.round((random() - .5) * (flake ? 32 : 5)), 128 + Math.round((random() - .5) * (flake ? 32 : 5)), 254, 255], i);
  }
  const texture = (data, colorSpace) => {
    const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
    t.name = 'Procedural automotive metalflakes 512'; t.colorSpace = colorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(3, 3);
    t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true; t.anisotropy = anisotropy; t.needsUpdate = true; return t;
  };
  paintTextures = { map: texture(diffuse, THREE.SRGBColorSpace), normalMap: texture(normal, THREE.NoColorSpace) };
  return paintTextures;
}
export function releasePaintTextures() {
  if (paintUsers > 0) paintUsers--;
  if (paintUsers === 0 && paintTextures) {
    paintTextures.map.dispose(); paintTextures.normalMap.dispose(); paintTextures = null;
  }
}
function paintMaterialFor(type, color) {
  const material = new THREE.MeshPhysicalMaterial({
    color, vertexColors: true, metalness: type === 'boat' ? .08 : .58,
    roughness: type === 'fib' ? .38 : .27, clearcoat: 1, clearcoatRoughness: .16,
    flatShading: true, envMapIntensity: 1.05,
    ...(paintTextures || {}), normalScale: new THREE.Vector2(.11, .11)
  });
  material.name = 'vehicle-paint'; material.userData.vehiclePaint = true;
  return material;
}

function bake(geometry, color, position = [0, 0, 0], rotation = [0, 0, 0]) {
  const g = geometry.index ? geometry.toNonIndexed() : geometry;
  if (g !== geometry) geometry.dispose();
  g.deleteAttribute('uv');
  if (!g.getAttribute('normal')) g.computeVertexNormals();
  const c = new THREE.Color(color);
  const a = new Float32Array(g.getAttribute('position').count * 3);
  for (let i = 0; i < a.length; i += 3) { a[i] = c.r; a[i + 1] = c.g; a[i + 2] = c.b; }
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  e.set(...rotation); q.setFromEuler(e); v.set(...position);
  m.compose(v, q, new THREE.Vector3(1, 1, 1));
  g.applyMatrix4(m);
  ensureSurfaceUV(g);
  return g;
}
function box(parts, size, pos, color, rot) { parts.push(bake(new THREE.BoxGeometry(...size), color, pos, rot)); }
function cylinder(parts, top, bottom, height, pos, color, sides = 8, rot) {
  parts.push(bake(new THREE.CylinderGeometry(top, bottom, height, sides), color, pos, rot));
}
function ball(parts, radius, pos, color, scale = [1, 1, 1]) {
  const g = new THREE.IcosahedronGeometry(radius, 0); g.scale(...scale);
  parts.push(bake(g, color, pos));
}
function bar(parts, a, b, width, color) {
  const av = new THREE.Vector3(...a), bv = new THREE.Vector3(...b);
  const g = new THREE.CylinderGeometry(width, width, av.distanceTo(bv), 5);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), bv.clone().sub(av).normalize()));
  parts.push(bake(g, color, av.add(bv).multiplyScalar(0.5).toArray()));
}
// A faceted, closed tapered hull: [z, lowerY, upperY, lowerHalfWidth, upperHalfWidth].
function hull(parts, sections, color) {
  const vertices = [], triangles = [];
  for (const [z, lo, hi, wl, wh] of sections) vertices.push(-wl, lo, z, wl, lo, z, wh, hi, z, -wh, hi, z);
  const quad = (a, b, c, d) => triangles.push(a, b, c, a, c, d);
  for (let i = 0; i < sections.length - 1; i++) {
    const a = i * 4, b = a + 4;
    quad(a, b, b + 1, a + 1); quad(a + 1, b + 1, b + 2, a + 2);
    quad(a + 2, b + 2, b + 3, a + 3); quad(a + 3, b + 3, b, a);
  }
  quad(0, 1, 2, 3);
  const last = (sections.length - 1) * 4; quad(last + 3, last + 2, last + 1, last);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3)); g.setIndex(triangles);
  // The section traversal above winds inward; reverse each face for exterior normals.
  for (let i = 0; i < triangles.length; i += 3) [triangles[i + 1], triangles[i + 2]] = [triangles[i + 2], triangles[i + 1]];
  g.setIndex(triangles);
  parts.push(bake(g, color));
}
function merged(parts) {
  if (!parts.length) return null;
  const result = mergeGeometries(parts, false);
  for (const g of parts) g.dispose();
  result.computeBoundingSphere(); return result;
}
function mesh(geometry, material = MAT) {
  const result = new THREE.Mesh(geometry, material);
  result.castShadow = true; result.receiveShadow = true; return result;
}
function cached(key, build) { if (!cache.has(key)) cache.set(key, build()); return cache.get(key); }

const civilianPalettes = [
  [0xd67938,0x26394c,0xc68c64,0x34271c], [0x805dab,0x192831,0xe7b38c,0x291f1b],
  [0x33a6a0,0xddd2b4,0x915e42,0x151619], [0xd95673,0x3a2746,0xf0c6a0,0xa66b33],
  [0xe8c04c,0x254d6c,0xb87c51,0x28201c], [0x4c79b8,0xc8bbaa,0xf0c19b,0xd2ae67],
  [0xe8e1d6,0x324b38,0x694634,0x16171a], [0x9b373b,0x181f29,0xe7ac82,0x633923],
  [0x8daf51,0x344960,0xbe815c,0x221c18], [0xed8f9d,0x5e6383,0xf3c9a5,0x453226],
  [0x46555f,0xb18552,0x8f5e45,0x181616], [0x984f94,0x242731,0xd7a780,0x958d80],
  [0x4996c5,0x384433,0xa76b4e,0x201a19], [0xf1a457,0x664151,0xf2c4a2,0x792d20],
  [0x526d41,0xb6b6a5,0xdca17b,0x332a22], [0xadccda,0x2a3554,0x79513c,0x141719],
  [0xc33f32,0x4c554f,0xe9b68d,0xc1a37a], [0x6b54a6,0xb59a77,0xa7704d,0x2b2020],
];
function personGeometry(style) {
  let shirt, trousers, skin, hair;
  if (style === 0) [shirt,trousers,skin,hair] = [0x344b71,0x26364f,0xd7a27e,0x44372f];
  else if (style === 1) [shirt,trousers,skin,hair] = [0x348953,0x233047,0x86543a,0x171b1a];
  else if (style === 2) [shirt,trousers,skin,hair] = [0xe8e3d7,0x746352,0xd0a080,0x49372b];
  else if (style === 21) [shirt,trousers,skin,hair] = [0x7b8894,0x29313a,0xbc8a64,0x332820];
  else if (style === 22) [shirt,trousers,skin,hair] = [0x233d5b,0x1b2b43,0xdbab82,0x34281f];
  else [shirt,trousers,skin,hair] = civilianPalettes[style - 3];
  const body = [], leftArm = [], rightArm = [], leftLeg = [], rightLeg = [];
  box(body,[0.43,0.22,0.27],[0,0.91,0],trousers); // hip
  hull(body,[[-0.15,1.02,1.44,0.19,0.27],[0.14,1.02,1.44,0.19,0.27]],shirt);
  box(body,[0.11,0.1,0.12],[0,1.49,0],skin);
  box(body,[0.31,0.34,0.29],[0,1.69,-0.01],skin);
  box(body,[0.33,0.085,0.31],[0,1.86,0.005],hair);
  box(body,[0.32,0.17,0.075],[0,1.78,0.13],hair);
  box(body,[0.035,0.035,0.025],[-0.075,1.72,-0.164],BLACK);
  box(body,[0.035,0.035,0.025],[0.075,1.72,-0.164],BLACK);
  box(body,[0.06,0.065,0.065],[0,1.665,-0.175],skin);
  box(body,[0.085,0.012,0.015],[0,1.605,-0.162],0x744936);
  for (const x of [-0.175,0.175]) box(body,[0.045,0.085,0.07],[x,1.695,0],skin);
  box(body,[0.44,0.045,0.29],[0,0.995,0],BLACK);
  box(body,[0.055,0.045,0.025],[0,0.995,-0.157],CHROME);
  if (style === 0) {
    box(body,[0.15,0.34,0.018],[0,1.28,-0.157],0xe3e8e9);
    box(body,[0.045,0.29,0.025],[0,1.26,-0.173],0x8f3537);
    for (const sign of [-1,1]) box(body,[0.095,0.25,0.026],[sign*0.11,1.30,-0.177],0x48618a,[0,0,sign*0.25]);
  } else if (style === 1) {
    ball(body,0.23,[0,1.465,0.08],0x286b43,[1,0.55,0.82]);
    box(body,[0.27,0.1,0.025],[0,1.125,-0.165],0x286c42);
    for (const x of [-0.065,0.065]) box(body,[0.015,0.16,0.02],[x,1.34,-0.169],0xe3ddca);
  } else if (style === 2) {
    box(body,[0.28,0.07,0.03],[0,1.425,-0.165],skin);
    box(body,[0.11,0.07,0.015],[-0.08,1.31,-0.173],0x887660);
    box(body,[0.12,0.035,0.02],[0,1.575,-0.16],0x766052);
  } else if (style >= 21) {
    box(body,[0.1,0.12,0.025],[-0.125,1.29,-0.164],0x253343);
    box(body,[0.055,0.08,0.035],[0.11,1.34,-0.174],0xd8b454);
    box(body,[0.36,0.075,0.35],[0,1.91,0],shirt);
    box(body,[0.27,0.025,0.14],[0,1.885,-0.21],BLACK);
    box(body,[0.09,0.19,0.09],[0.245,0.94,0],BLACK);
  } else {
    if (style % 3 === 0) box(body,[0.4,0.07,0.02],[0,1.28,-0.167],0xe4d5b4);
    if (style % 4 === 0) box(body,[0.055,0.35,0.025],[0,1.25,-0.172],BLACK);
    if (style % 5 === 0) box(body,[0.35,0.12,0.025],[0,1.715,-0.18],BLACK); // sunglasses
    if (style % 3 === 1) box(body,[0.35,0.18,0.32],[0,1.89,0.01],hair);
  }
  for (const [parts,sign] of [[leftArm,-1],[rightArm,1]]) {
    const bare = style === 2;
    box(parts,[0.17,0.29,0.21],[0,-0.14,0],bare ? skin : shirt,[0,0,-sign*0.06]);
    box(parts,[0.145,0.25,0.17],[0,-0.385,-0.025],bare || (style>=3 && style<21 && style%2===0) ? skin : shirt);
    box(parts,[0.14,0.13,0.17],[0,-0.56,-0.04],skin);
  }
  for (const parts of [leftLeg,rightLeg]) {
    box(parts,[0.18,0.4,0.22],[0,-0.2,0],trousers);
    box(parts,[0.16,0.35,0.19],[0,-0.565,0],trousers);
    box(parts,[0.2,0.12,0.32],[0,-0.75,-0.055],style===1 ? 0xe5e4d7 : BLACK);
  }
  return [body,leftArm,rightArm,leftLeg,rightLeg].map(merged);
}

export function makePerson(style = 0) {
  style = Number.isFinite(style) ? THREE.MathUtils.clamp(Math.floor(style),0,22) : 0;
  const geometries = cached(`person:${style}`,()=>personGeometry(style));
  const group = new THREE.Group(); group.name = `person-${style}`;
  const body = mesh(geometries[0]); group.add(body);
  const limbs = geometries.slice(1).map(g=>mesh(g));
  limbs[0].position.set(-0.315,1.405,0); limbs[1].position.set(0.315,1.405,0);
  limbs[2].position.set(-0.12,0.81,0); limbs[3].position.set(0.12,0.81,0);
  group.add(...limbs);
  group.userData.style = style;
  group.userData.animate = (phase = 0, amount = 0) => {
    const strength = THREE.MathUtils.clamp(amount,0,1.6), stride = Math.sin(phase)*0.72*strength;
    limbs[2].rotation.x = stride; limbs[3].rotation.x = -stride;
    limbs[0].rotation.x = -stride*0.85; limbs[1].rotation.x = stride*0.85;
    limbs[0].rotation.z = -0.08-strength*0.03; limbs[1].rotation.z = 0.08+strength*0.03;
    const bob = Math.abs(Math.sin(phase))*0.045*strength;
    body.position.y = bob; body.rotation.z = Math.sin(phase)*0.025*strength;
    limbs[0].position.y = limbs[1].position.y = 1.405+bob;
  };
  group.userData.animate(0,0); return group;
}

function wheelGeometry(radius, width) {
  return cached(`wheel:${radius}:${width}`,()=>{
    const p=[];
    cylinder(p,radius,radius,width,[0,0,0],BLACK,12,[0,0,Math.PI/2]);
    for (const x of [-width/2-0.004,width/2+0.004]) {
      cylinder(p,radius*0.61,radius*0.61,0.016,[x,0,0],CHROME,8,[0,0,Math.PI/2]);
      cylinder(p,radius*0.25,radius*0.25,0.021,[x*1.03,0,0],0x34404a,6,[0,0,Math.PI/2]);
      for(let i=0;i<4;i++) box(p,[0.022,radius*0.95,0.04],[x*1.02,0,0],0x45515b,[i*Math.PI/4,0,0]);
    }
    return merged(p);
  });
}
function carGeometry(type) {
  const paint=[], detail=[], lights=[], headlamps=[], taillamps=[];
  const sport=type==='sport', armored=type==='fib';
  const width=armored?1.06:0.96, length=armored?2.5:2.25;
  hull(paint,[[-length,0.38,sport?0.67:0.85,width*0.88,width*0.94],[-1.3,0.36,sport?0.83:0.95,width,width],[1.35,0.36,0.92,width,width],[length,0.39,0.79,width*0.94,width*0.92]],0xffffff);
  hull(paint,[[-0.75,0.83,sport?1.29:1.55,width*0.88,width*0.68],[0.75,0.87,sport?1.29:1.55,width*0.9,width*0.73],[1.28,0.85,1.01,width*0.9,width*0.86]],0xffffff);
  const roof=sport?1.3:1.56;
  box(detail,[1.32,0.52,0.035],[0,roof-0.24,-0.77],GLASS,[-0.52,0,0]);
  box(detail,[1.36,0.44,0.035],[0,roof-0.22,0.88],0x50778b,[0.5,0,0]);
  for(const sign of [-1,1]) {
    box(detail,[0.035,0.37,0.63],[sign*(width*0.77),roof-0.23,-0.36],GLASS,[0,0,sign*0.21]);
    box(detail,[0.035,0.37,0.63],[sign*(width*0.77),roof-0.23,0.36],0x4f7d96,[0,0,sign*0.21]);
    box(detail,[0.025,0.42,0.055],[sign*(width*0.78),roof-0.24,0],BLACK);
    box(detail,[0.16,0.11,0.23],[sign*(width+0.07),1.02,-0.65],BLACK);
    box(detail,[0.025,0.045,0.18],[sign*(width+0.015),0.86,0.18],CHROME);
    box(detail,[0.03,0.09,3.45],[sign*(width+0.012),0.53,0.05],BLACK);
  }
  box(detail,[width*1.94,0.16,0.15],[0,0.48,-length-0.03],BLACK);
  box(detail,[width*1.94,0.16,0.15],[0,0.48,length+0.03],BLACK);
  box(detail,[0.63,0.19,0.035],[0,0.68,-length-0.035],0x252e33);
  for(const x of [-width*0.68,width*0.68]) {
    box(headlamps,[sport?0.48:0.38,0.15,0.04],[x,0.7,-length-0.05],0xf5efb3);
    box(taillamps,[0.4,0.13,0.035],[x,0.69,length+0.04],0xb93430);
  }
  box(detail,[0.32,0.1,0.04],[0,0.51,length+0.09],0xd8daca);
  if(sport) {
    // Wedge hood louvers and raised rear spoiler evoke an original eighties supercar.
    for(let i=0;i<5;i++) box(detail,[1.25,0.025,0.065],[0,0.94,1.3+i*0.12],BLACK);
    for(const x of [-0.64,0.64]) box(paint,[0.09,0.24,0.1],[x,1.03,1.86],0xffffff);
    box(paint,[1.95,0.075,0.32],[0,1.16,1.87],0xffffff);
    box(detail,[1.12,0.025,0.09],[0,0.86,-1.29],BLACK);
  } else if(type==='taxi') {
    box(detail,[0.66,0.23,0.32],[0,1.7,0],0xf8d54b);
    // Readable geometric TAXI sign, without canvas textures.
    const y=1.71,z=-0.169;
    box(detail,[0.12,0.024,0.016],[-0.23,y+0.06,z],BLACK); box(detail,[0.024,0.12,0.016],[-0.23,y,z],BLACK);
    for(const x of [-0.11,-0.035]) box(detail,[0.023,0.13,0.016],[x,y,z],BLACK);
    box(detail,[0.09,0.023,0.016],[-0.073,y+0.06,z],BLACK); box(detail,[0.09,0.023,0.016],[-0.073,y,z],BLACK);
    for(const r of [-0.6,0.6]) box(detail,[0.024,0.15,0.016],[0.085,y,z],BLACK,[0,0,r]);
    box(detail,[0.024,0.14,0.016],[0.23,y,z],BLACK);
    for(const sign of [-1,1]) for(let i=0;i<14;i++) box(detail,[0.025,0.065,0.11],[sign*(width+0.023),0.79,-1.0+i*0.15],i%2?0xf3d341:BLACK);
  } else if(type==='police') {
    for(const sign of [-1,1]) {
      box(detail,[0.04,0.36,1.6],[sign*(width+0.023),0.79,0.12],0xe7edf0);
      cylinder(detail,0.105,0.105,0.045,[sign*(width+0.05),0.83,0.1],0xd7b04e,5,[0,0,Math.PI/2]);
    }
    box(detail,[1.37,0.08,0.32],[0,1.62,0],BLACK);
    box(lights,[0.62,0.14,0.29],[-0.36,1.73,0],0xef2739);
    box(lights,[0.62,0.14,0.29],[0.36,1.73,0],0x2878ff);
  } else if(armored) {
    box(paint,[1.93,0.64,2.0],[0,1.53,0.6],0xffffff);
    box(detail,[1.75,0.25,0.06],[0,1.55,-0.43],0x456073);
    for(const sign of [-1,1]) {
      box(detail,[0.04,0.21,0.65],[sign*0.99,1.57,0.23],0x456073);
      for(let i=0;i<3;i++) box(detail,[0.045,0.045,0.79],[sign*1.09,1.05+i*0.17,0.65],0x3b4247);
    }
    box(detail,[1.8,0.29,0.14],[0,0.62,-2.63],0x535c63);
    for(const x of [-0.65,0.65]) box(detail,[0.08,0.65,0.14],[x,0.86,-2.62],BLACK);
  }
  return { paint:merged(paint), detail:merged(detail), lights:merged(lights), headlamps:merged(headlamps), taillamps:merged(taillamps), wheels:[[-width,0.35,-1.4],[width,0.35,-1.4],[-width,0.35,1.38],[width,0.35,1.38]], radius:0.35, length:length*2.1, width:width*2.3 };
}
function aircraftGeometry(type) {
  const p=[],d=[],r=[],tail=[],lights=[];
  const jet=type==='jet', police=type==='policeheli';
  if(jet) {
    hull(p,[[-4.1,0.9,1.12,0.03,0.03],[-1.5,0.7,1.6,0.47,0.52],[1.5,0.73,1.5,0.48,0.44],[3.5,0.86,1.2,0.23,0.19]],0xffffff);
    ball(d,0.66,[0,1.48,-0.95],GLASS,[0.64,0.65,1.6]);
    hull(p,[[-0.75,0.96,1.04,0.48,0.48],[1.6,0.96,1.04,3.45,3.45],[2.15,0.96,1.04,3.4,3.4]],0xffffff);
    for(const s of [-1,1]) {
      // Tailplanes are smaller, below the vertical stabilizer.
      box(p,[1.15,0.08,0.7],[s*0.73,1.15,2.75],0xffffff,[0,s*0.32,s*0.05]);
      cylinder(d,0.29,0.29,0.74,[s*0.67,1.03,2.31],0x3b454e,10,[Math.PI/2,0,0]);
      cylinder(d,0.19,0.19,0.025,[s*0.67,1.03,2.7],BLACK,8,[Math.PI/2,0,0]);
    }
    box(p,[0.1,1.18,1.1],[0,1.75,2.8],0xffffff,[-0.28,0,0]);
    for(const [x,z] of [[-0.55,1.1],[0.55,1.1],[0,-2.0]]) {
      bar(d,[x,0.22,z],[x,0.83,z],0.045,CHROME);
      cylinder(d,0.22,0.22,0.13,[x,0.22,z],BLACK,8,[0,0,Math.PI/2]);
    }
  } else {
    ball(p,0.95,[0,1.55,-0.45],0xffffff,[0.8,0.79,1.23]);
    hull(p,[[0.15,1.25,1.81,0.52,0.48],[3.12,1.68,1.92,0.085,0.08]],0xffffff);
    ball(d,0.76,[0,1.65,-1.02],GLASS,[0.85,0.75,0.72]);
    box(d,[0.07,0.86,0.08],[0,1.7,-1.54],BLACK,[0.17,0,0]);
    for(const s of [-1,1]) {
      box(d,[0.03,0.51,0.59],[s*0.72,1.54,-0.29],0x35434c);
      box(d,[0.12,0.10,2.42],[s*0.82,0.05,-0.25],0x3b444b);
      bar(d,[s*0.82,0.12,-0.86],[s*0.49,1.08,-0.74],0.06,CHROME);
      bar(d,[s*0.82,0.12,0.68],[s*0.43,1.13,0.55],0.06,CHROME);
    }
    box(p,[0.12,0.83,0.68],[0,2.02,2.9],0xffffff,[-0.28,0,0]);
    box(p,[1.18,0.08,0.45],[0,1.86,2.35],0xffffff);
    cylinder(d,0.09,0.11,0.4,[0,2.47,-0.15],CHROME);
    for(let i=0;i<2;i++) box(r,[5.6,0.035,0.16],[0,0,0],BLACK,[0,i*Math.PI/2+0.2,0]);
    cylinder(r,0.16,0.16,0.12,[0,0,0],0x77828a);
    box(tail,[0.04,1.05,0.08],[0,0,0],BLACK);
    box(tail,[0.04,0.08,1.05],[0,0,0],BLACK);
    if(police) {
      box(d,[1.1,0.14,0.22],[0,1.22,-1.17],0xe7e9e6);
      ball(d,0.16,[0.27,0.99,-1.08],0xe9edc5);
      box(lights,[0.18,0.12,0.18],[-0.32,2.17,-0.2],0xef2739);
      box(lights,[0.18,0.12,0.18],[0.32,2.17,-0.2],0x2878ff);
    }
  }
  return {paint:merged(p),detail:merged(d),rotor:merged(r),tail:merged(tail),lights:merged(lights),length:jet?8.3:5.1,width:jet?6.9:3.0};
}
function boatGeometry() {
  const p=[],d=[];
  hull(p,[[-3,0.29,0.94,0.035,0.06],[-1.65,0.08,0.83,0.55,0.96],[1.65,0,0.77,0.63,0.94],[2.2,0.08,0.77,0.58,0.87]],0xffffff);
  box(d,[1.5,0.05,1.85],[0,0.8,0.88],0xd9d0bb);
  box(d,[1.47,0.42,0.055],[0,1.06,-0.33],GLASS,[-0.38,0,0]);
  for(const x of [-0.41,0.41]) {
    box(d,[0.53,0.25,0.51],[x,0.97,0.72],0xf1e9d5);
    box(d,[0.53,0.46,0.15],[x,1.18,0.96],0xe0d8c4);
    bar(d,[x*1.9,0.92,-1.45],[x*1.9,0.92,-0.52],0.027,CHROME);
  }
  box(d,[0.23,0.67,0.38],[0,0.44,2.3],BLACK);
  cylinder(d,0.16,0.16,0.12,[-0.42,1.1,0.19],BLACK,8,[Math.PI/2,0,0]);
  return {paint:merged(p),detail:merged(d),length:5.4,width:1.95};
}
// Original fictional expedition vehicles; no real-world weapon systems are modeled.
function expeditionGeometry(type) {
  const p=[], d=[], prop=[];
  if (type==='tank') {
    hull(p,[[-3.1,.48,1.1,1.35,1.3],[-2.2,.4,1.45,1.4,1.35],[2.6,.4,1.4,1.4,1.35],[3.1,.5,1.1,1.3,1.2]],0xffffff);
    hull(p,[[-1.25,1.4,2.35,.92,.72],[1.45,1.4,2.2,1.05,.78]],0xffffff);
    // A blunt decorative sensor boom, not an operable weapon.
    box(p,[.26,.26,2.2],[0,1.94,-2.2],0xffffff);
    box(d,[.4,.36,.35],[0,1.94,-3.35],0x36444a);
    for (const sign of [-1,1]) {
      box(d,[.62,.95,5.65],[sign*1.49,.48,0],BLACK);
      for(let i=0;i<7;i++) cylinder(d,.35,.35,.64,[sign*1.5,.47,-2.28+i*.76],0x48544b,10,[0,0,Math.PI/2]);
      for(let i=0;i<19;i++) for(const y of [.05,.94]) box(d,[.66,.045,.16],[sign*1.5,y,-2.72+i*.3],0x7a8174);
      box(p,[.48,.12,5.7],[sign*1.49,1.03,0],0xffffff);
      box(d,[.08,.13,.24],[sign*1.14,1.12,-2.66],0xf1e9af);
      for(let i=0;i<4;i++) box(d,[.1,.13,.5],[sign*.9,1.5,1.55+i*.23],BLACK);
    }
    cylinder(d,.4,.4,.1,[0,2.37,.62],0x465443,10);
    box(d,[.65,.18,.1],[0,2.38,-.63],GLASS);
    bar(d,[.6,2.2,1.1],[.6,3.1,1.1],.025,BLACK);
    return {paint:merged(p),detail:merged(d),length:6.9,width:3.65,collisionHeight:2.5};
  }
  if (type==='airliner') {
    hull(p,[[-14,.9,1.6,.12,.1],[-11,.7,2.5,.9,1.02],[-8,.7,3.8,1.43,1.43],[7,.75,3.8,1.43,1.43],[11,.95,3.15,.7,.82],[13,1.1,2.2,.13,.18]],0xffffff);
    hull(p,[[-2,1.8,2,1.5,1.5],[3,1.8,2,12,12],[5,1.8,2,11.6,11.6]],0xffffff);
    box(p,[.2,4.1,3.8],[0,4.95,10.1],0xffffff,[-.28,0,0]);
    for(const sign of [-1,1]) {
      box(p,[5.8,.16,2.1],[sign*3.1,2.77,10.25],0xffffff,[0,sign*.32,sign*.035]);
      cylinder(p,.66,.77,2.7,[sign*4.7,1.25,1.3],0xffffff,12,[Math.PI/2,0,0]);
      cylinder(d,.52,.52,.08,[sign*4.7,1.25,-.09],BLACK,12,[Math.PI/2,0,0]);
      cylinder(d,.29,.45,.16,[sign*4.7,1.25,-.13],CHROME,8,[Math.PI/2,0,0]);
      for(let i=0;i<19;i++) box(d,[.035,.25,.37],[sign*1.455,2.96,-7.3+i*.79],GLASS);
      for(const z of [-7,6.4]) box(d,[.038,1.37,.61],[sign*1.46,2.25,z],0xc3d6da);
      box(d,[.045,.2,15],[sign*1.46,2.52,-.3],0x276b92);
      for(const z of [2.1,2.6]) {
        bar(d,[sign*.95,.33,z],[sign*.95,1.35,z],.07,CHROME);
        cylinder(d,.33,.33,.23,[sign*1.02,.33,z],BLACK,10,[0,0,Math.PI/2]);
      }
      ball(d,.09,[sign*11.8,1.99,3.9],sign<0?0xd92d2b:0x48c789);
    }
    box(d,[1.46,.57,.04],[0,2.74,-10.53],GLASS,[-.44,0,0]);
    for(const z of [-9.05]) {
      bar(d,[0,.28,z],[0,1.15,z],.07,CHROME);
      cylinder(d,.28,.28,.31,[0,.28,z],BLACK,10,[0,0,Math.PI/2]);
    }
    return {paint:merged(p),detail:merged(d),length:28.2,width:24.1,collisionHeight:7.3};
  }
  hull(p,[[-3.6,.62,1.19,.27,.28],[-2,.54,1.55,.48,.49],[.8,.57,1.44,.45,.39],[3.2,.88,1.1,.1,.1]],0xffffff);
  ball(d,.5,[0,1.53,-.25],GLASS,[.83,.64,1.5]);
  box(p,[8.8,.13,1.5],[0,1.08,-.35],0xffffff,[0,0,.015]);
  box(p,[3.7,.1,.94],[0,1.02,2.65],0xffffff);
  box(p,[.09,1.29,1.04],[0,1.69,2.63],0xffffff,[-.22,0,0]);
  cylinder(d,.25,.29,.35,[0,.96,-3.72],CHROME,10,[Math.PI/2,0,0]);
  box(prop,[.13,2.55,.07],[0,0,0],BLACK);
  box(prop,[2.55,.13,.07],[0,0,0],BLACK);
  for(const sign of [-1,1]) {
    bar(d,[sign*.73,.24,-.75],[sign*.35,.7,-.75],.05,CHROME);
    cylinder(d,.24,.24,.19,[sign*.76,.24,-.75],BLACK,10,[0,0,Math.PI/2]);
    box(d,[.18,.035,1.15],[sign*4.13,1.16,-.35],0xe9e7db);
  }
  cylinder(d,.15,.15,.14,[0,.15,2.54],BLACK,8,[0,0,Math.PI/2]);
  return {paint:merged(p),detail:merged(d),prop:merged(prop),length:7.9,width:8.85,collisionHeight:2.4};
}
const vehicleDefaults = {sport:0xd54943,taxi:0xf4c329,police:0x17222e,fib:0x353e42,boat:0xefefe2,heli:0x496c55,policeheli:0x243e58,jet:0xb3bdc5,airliner:0xecebe3,stunt:0xe95432,tank:0x687553};

export function makeVehicle(type, color) {
  if (!Object.hasOwn(vehicleDefaults,type)) throw new Error(`Unknown vehicle type: ${type}`);
  const car=['sport','taxi','police','fib'].includes(type);
  const data=cached(`vehicle:${type}`,()=>['airliner','stunt','tank'].includes(type)?expeditionGeometry(type):car?carGeometry(type):type==='boat'?boatGeometry():aircraftGeometry(type));
  const group=new THREE.Group(); group.name=type;
  const paintMaterial=paintMaterialFor(type,color??vehicleDefaults[type]);
  group.add(mesh(data.paint,paintMaterial),mesh(data.detail));
  for(const kind of ['headlamps','taillamps']) if(data[kind]) {
    const material=cached(`vehicle-${kind}`,()=>new THREE.MeshStandardMaterial({
      vertexColors:true, roughness:.24,
      emissive:kind==='taillamps'?0xff1810:0xffe4af,
      emissiveIntensity:kind==='taillamps'?2.3:1.7
    }));
    material.name=kind; const light=mesh(data[kind],material); light.castShadow=false; group.add(light);
  }
  const wheels=[];
  if(data.wheels) for(const position of data.wheels) {
    const w=mesh(wheelGeometry(data.radius,0.24)); w.position.set(...position); group.add(w); wheels.push(w);
  }
  let rotor, tail, lamp, cone, prop;
  if(data.prop) { prop=mesh(data.prop); prop.position.set(0,.96,-3.94); group.add(prop); }
  if(data.rotor) { rotor=mesh(data.rotor); rotor.position.set(0,2.68,-0.15); group.add(rotor); }
  if(data.tail) { tail=mesh(data.tail); tail.position.set(0.15,1.92,2.92); group.add(tail); }
  if(data.lights) {
    const material=MAT.clone(); material.emissive.set(0xffffff); material.emissiveIntensity=3.8;
    material.name='police-flasher'; material.userData.vertexEmission=true;
    material.onBeforeCompile=(shader)=>{
      shader.fragmentShader=shader.fragmentShader.replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n#ifdef USE_COLOR\n totalEmissiveRadiance *= vColor;\n#endif');
    };
    material.customProgramCacheKey=()=> 'vertex-emission-v1';
    // One draw call for both colors; alter per-half vertex colors to alternate flashes.
    lamp=mesh(data.lights.clone(),material); lamp.castShadow=false; group.add(lamp);
    lamp.userData.base=lamp.geometry.getAttribute('color').array.slice();
  }
  if(type==='policeheli') {
    const g=cached('search-cone',()=>{
      const geometry=new THREE.ConeGeometry(2.5,8,16,1,true);
      // The cone's apex is at the light; its opening points downward.
      geometry.translate(0,-4,0); return geometry;
    });
    const material=cached('search-material',()=>new THREE.MeshBasicMaterial({color:0xfff4ba,transparent:true,opacity:0.075,depthWrite:false,side:THREE.DoubleSide}));
    cone=new THREE.Mesh(g,material); cone.position.set(0.27,0.99,-1.08); cone.rotation.x=0.28; group.add(cone);
  }
  group.userData.type=type; group.userData.length=data.length; group.userData.width=data.width; group.userData.collisionHeight=data.collisionHeight;
  group.userData.paint=(hexColor)=>{
    group.traverse(object=>{
      if(!object.material) return;
      for(const material of Array.isArray(object.material)?object.material:[object.material]) {
        if(material.userData.vehiclePaint || material.name==='vehicle-paint') material.color.set(hexColor);
      }
    });
  };
  group.userData.animate=(t=0,speed=0)=>{
    for(const w of wheels) w.rotation.x=-t*speed/data.radius;
    if(prop) prop.rotation.z=t*(16+Math.min(Math.abs(speed),120)*.6);
    if(rotor) rotor.rotation.y=t*(24+Math.min(Math.abs(speed),30));
    if(tail) tail.rotation.x=t*38;
    if(lamp) {
      const attribute=lamp.geometry.getAttribute('color'), base=lamp.userData.base;
      const redOn=Math.sin(t*14)>=0;
      for(let i=0;i<base.length;i+=3) {
        const red=base[i]>base[i+2], strength=(red===redOn)?1:0.08;
        attribute.array[i]=base[i]*strength; attribute.array[i+1]=base[i+1]*strength; attribute.array[i+2]=base[i+2]*strength;
      }
      attribute.needsUpdate=true;
    }
    if(cone) cone.rotation.z=Math.sin(t*0.6)*0.09;
  };
  group.userData.animate(0,0); return group;
}

export function makeParachute() {
  const geometry=cached('parachute',()=>{
    const canopy=[],strings=[];
    // Open low-poly ram-air canopy with alternating warm panels, above a person's head.
    const count=10, width=4.8;
    for(let i=0;i<count;i++) {
      const x=-width/2+(i+0.5)*width/count;
      const arch=Math.sqrt(Math.max(0,1-(x/(width/2))**2));
      box(canopy,[width/count+0.015,0.25,1.95],[x,3.85+arch*0.72,0],i%2?0xf4c84a:0xe75b3f,[0,0,-x*0.16]);
    }
    for(const side of [-1,1]) for(const z of [-0.83,0.83]) for(const x of [0.55,1.35,2.15]) {
      const top=3.85+Math.sqrt(Math.max(0,1-(x/2.4)**2))*0.72;
      bar(strings,[side*0.22,1.48,0],[side*x,top-0.11,z],0.012,0xdce0d5);
    }
    for(const x of [-0.2,0.2]) box(strings,[0.065,0.5,0.08],[x,1.2,0.17],BLACK);
    return [merged(canopy),merged(strings)];
  });
  const group=new THREE.Group(); group.name='parachute'; group.add(mesh(geometry[0]),mesh(geometry[1])); return group;
}

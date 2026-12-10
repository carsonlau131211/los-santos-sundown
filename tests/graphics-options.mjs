import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { PRESETS, presetOptions, normalizeOptions, effectiveResolution } from '../src/graphics-options.js';
import { makeGraphics } from '../src/graphics.js';
import { makeImpactFX } from '../src/impact-fx.js';

const valid = o => {
  assert.ok(Object.hasOwn(PRESETS, o.preset));
  assert.ok(Number.isInteger(o.radius) && o.radius >= 1 && o.radius <= 5);
  assert.ok([0, 512, 1024, 2048, 4096].includes(o.shadow));
  assert.ok(['off', 'fxaa', 'smaa'].includes(o.aa));
  assert.ok([.75, 1, 1.5].includes(o.pixelRatio));
  assert.ok(o.bloomStrength >= 0 && o.bloomStrength <= 2);
  assert.ok(Math.abs(o.bloomStrength * 20 - Math.round(o.bloomStrength * 20)) < 1e-8);
  for (const key of ['bloom', 'reflections', 'water', 'monitor']) assert.equal(typeof o[key], 'boolean');
};
test('four presets are complete, immutable, and independently copied', () => {
  assert.deepEqual(Object.keys(PRESETS), ['low', 'medium', 'high', 'ultra']);
  for (const id of Object.keys(PRESETS)) {
    valid(PRESETS[id]); assert.ok(Object.isFrozen(PRESETS[id]));
    assert.deepEqual(normalizeOptions(id), PRESETS[id]);
    const copy = presetOptions(id); copy.radius = 0; assert.notEqual(PRESETS[id].radius, 0);
  }
  assert.equal(PRESETS.ultra.shadow, 4096, 'intentional legacy 2048 upgrade');
  assert.equal(PRESETS.low.aa, 'off'); assert.equal(PRESETS.low.shadow, 0);
});
test('legacy quality inputs, corrupt preferences, and quantized fine tuning', () => {
  for (const raw of [undefined, null, 5, [], '', 'RTX', { preset: '__proto__' }, { quality: 'constructor' }]) assert.deepEqual(normalizeOptions(raw), PRESETS.high);
  assert.deepEqual(normalizeOptions({ quality: 'low' }), PRESETS.low);
  const source = { preset: 'ultra', radius: 99, shadow: 2100, bloomStrength: .273, pixelRatio: 1.3, aa: 'bad', water: 'false', bloom: 'true', monitor: 1 };
  const original = JSON.stringify(source), o = normalizeOptions(source);
  assert.equal(JSON.stringify(source), original);
  assert.equal(o.radius, 5); assert.equal(o.shadow, 2048); assert.equal(o.bloomStrength, .25);
  assert.equal(o.pixelRatio, 1.5); assert.equal(o.aa, 'smaa'); assert.equal(o.water, false); assert.equal(o.monitor, true);
  valid(o);
  for (const value of [-Infinity, NaN, Infinity, null, '', {}, 'nope']) valid(normalizeOptions({ radius: value, shadow: value, bloomStrength: value, pixelRatio: value }));
  assert.equal(normalizeOptions({ radius: -9, bloomStrength: -1 }).radius, 1);
  assert.equal(normalizeOptions({ bloomStrength: 99 }).bloomStrength, 2);
  assert.deepEqual(normalizeOptions(o), o, 'normalization is idempotent');
});
test('pixel ratio is a native multiplier with explicit desktop, mobile and GPU caps', () => {
  assert.equal(effectiveResolution(640, 360, 1, 1.5).pixelRatio, 1.5);
  assert.equal(effectiveResolution(640, 360, 2, .75).pixelRatio, 1.5);
  for (const touch of [false, true]) for (const [w, h] of [[640, 360], [3840, 2160], [8000, 8000], [1, 1]]) {
    const r = effectiveResolution(w, h, 4, 1.5, { touch });
    assert.ok(r.width * r.height <= r.limits.maxPixels);
    assert.ok(r.width <= r.limits.maxDimension && r.height <= r.limits.maxDimension);
    assert.ok(r.pixelRatio <= r.limits.maxDPR);
  }
  const gpu = effectiveResolution(1920, 1080, 2, 1.5, { maxTextureSize: 1024 });
  assert.equal(gpu.width, 1024); assert.ok(gpu.capped);
});
function fixture() {
  let dpr = 1, w = 640, h = 360, draws = 0;
  const renderer = {
    capabilities: { isWebGL2: false, maxTextureSize: 4096, getMaxAnisotropy: () => 1 },
    getContext: () => ({}), getPixelRatio: () => dpr, setPixelRatio: v => { dpr = v; },
    getSize: v => v.set(w, h), setSize: (x, y) => { w = x; h = y; }, getDrawingBufferSize: v => v.set(Math.floor(w * dpr), Math.floor(h * dpr)),
    shadowMap: { enabled: true, type: THREE.PCFShadowMap, autoUpdate: true },
    toneMapping: THREE.NoToneMapping, outputColorSpace: THREE.SRGBColorSpace, toneMappingExposure: 1.12,
    render: () => { draws++; }, draws: () => draws,
  };
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera();
  const sun = new THREE.DirectionalLight(0xffd3ae, 2.5), hemi = new THREE.HemisphereLight(0xffe1c5, 0x9caaa8, 1.95);
  scene.add(sun, sun.target, hemi);
  const water = new THREE.MeshStandardMaterial({ color: 0x234a68, roughness: .7 }); water.name = 'ocean';
  const ocean = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), water); scene.add(ocean);
  const dry = { roughness: water.roughness, map: water.map, hook: water.onBeforeCompile };
  const graphics = makeGraphics(renderer, scene, camera, sun, { initialOptions: { ...PRESETS.high, bloom: false, aa: 'off', reflections: false } });
  return { renderer, scene, camera, sun, hemi, water, dry, graphics };
}
test('independent water, shadow, radius/monitor and ultra light controls with restoration', () => {
  const f = fixture(), { graphics, sun, water, renderer } = f;
  assert.ok(water.normalMap); assert.equal(graphics.info().shadowResolution, 1024);
  let frees = 0; sun.shadow.map = { dispose: () => { frees++; } };
  const hook = water.onBeforeCompile;
  graphics.setOptions({ ...graphics.info().options, radius: 4, monitor: true });
  assert.equal(frees, 0); assert.equal(water.onBeforeCompile, hook);
  graphics.setOptions({ ...graphics.info().options, shadow: 2048 });
  assert.equal(frees, 1); assert.equal(sun.shadow.mapSize.x, 2048);
  graphics.setOptions({ ...graphics.info().options, water: false });
  assert.equal(water.map, f.dry.map); assert.equal(water.roughness, f.dry.roughness);
  graphics.setOptions({ ...graphics.info().options, water: true }); assert.ok(water.normalMap);
  const shader = { uniforms: {}, vertexShader: THREE.ShaderLib.standard.vertexShader, fragmentShader: THREE.ShaderLib.standard.fragmentShader };
  water.onBeforeCompile(shader); assert.match(shader.fragmentShader, /float caustic/); assert.match(shader.fragmentShader, /phaseEnvironmentBlend/);
  graphics.setOptions({ ...PRESETS.ultra, aa: 'off', bloom: false, reflections: false });
  for (let i = 0; i < 60; i++) graphics.update(.1, { timeOfDay: .75, rain: true });
  const info = graphics.info(); assert.equal(info.shadowResolution, 4096); assert.equal(info.phase.name, 'neon-night');
  assert.ok(info.lights.key > .5 && info.lights.fill > .5 && info.lights.rim > .5); assert.ok(info.wetAsphalt > .9);
  assert.equal(info.hardwareRTX, false);
  const clock = graphics.info().phase.timeOfDay; graphics.render(.1); assert.equal(graphics.info().phase.timeOfDay, clock, 'update + render advances once');
  assert.equal(renderer.draws(), 1);
  graphics.dispose(); graphics.dispose(); assert.equal(f.scene.children.filter(o => /cinematic/.test(o.name)).length, 0);
  assert.equal(water.roughness, f.dry.roughness); assert.equal(water.onBeforeCompile, f.dry.hook);
  assert.equal(sun.intensity, 2.5); assert.equal(f.hemi.intensity, 1.95); assert.equal(renderer.toneMappingExposure, 1.12);
});
test('AA toggles use one OutputPass, LDR HDR fallback and no radius-only pipeline reinstall', () => {
  const f = fixture();
  const previousImage = globalThis.Image;
  globalThis.Image = class Image { set src(value) { this.url = value; } };
  try {
    f.graphics.setOptions({ ...f.graphics.info().options, aa: 'fxaa', bloom: true });
    assert.equal(f.graphics.info().aa, 'fxaa'); assert.equal(f.graphics.info().bloom, false);
    assert.match(f.graphics.info().renderPath, /OutputPass → FXAA/);
    f.graphics.setOptions({ ...f.graphics.info().options, aa: 'smaa' });
    assert.equal(f.graphics.info().aa, 'smaa'); assert.equal(f.graphics.info().hdr, false);
    assert.match(f.graphics.info().renderPath, /OutputPass → SMAA/);
    const sourceHook = f.water.onBeforeCompile;
    f.graphics.setOptions({ ...f.graphics.info().options, radius: 1, monitor: true });
    assert.equal(f.graphics.info().aa, 'smaa'); assert.equal(f.water.onBeforeCompile, sourceHook);
    f.graphics.setOptions({ ...f.graphics.info().options, aa: 'off' });
    assert.equal(f.graphics.info().renderPath, 'direct renderer');
  } finally { f.graphics.dispose(); globalThis.Image = previousImage; }
});
test('layered smoke, nitro and pressure rings remain bounded and dispose cleanly', () => {
  const scene = new THREE.Scene(), fx = makeImpactFX(scene), p = new THREE.Vector3(0, 1, 0), direction = new THREE.Vector3(1, 0, 0);
  fx.emitTireSmoke(p, 1, direction); fx.emitSmoke(p, 1); fx.emit('nitro', p, 1, direction); fx.emit('boom', p, 2);
  fx.update(.05);
  assert.ok(fx.info().smoke > 0 && fx.info().glow > 0 && fx.info().shockwaves === 1);
  assert.ok(fx.info().drawCalls <= 4);
  for (let i = 0; i < 1000; i++) fx.emit('boom', p, 999);
  assert.ok(fx.info().active <= fx.info().capacity); assert.ok(fx.info().dropped > 0);
  for (const mesh of scene.children[0].children) {
    assert.ok(Array.from(mesh.instanceMatrix.array.slice(0, mesh.count * 16)).every(Number.isFinite));
    assert.equal(mesh.material.depthWrite, false);
  }
  fx.update(10); assert.equal(fx.info().active, 0);
  fx.dispose(); fx.dispose(); assert.equal(scene.children.length, 0);
});

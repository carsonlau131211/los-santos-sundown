import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { FXAAShader } from 'three/addons/shaders/FXAAShader.js';
import { acquirePaintTextures, releasePaintTextures, ensureSurfaceUV } from './models.js';

// All assets are deterministic, local and owned by this graphics instance.
function makeTexture(bytes, size, name, color = false) {
  const t = new THREE.DataTexture(bytes, size, size, THREE.RGBAFormat);
  t.name = name; t.colorSpace = color ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.needsUpdate = true;
  return t;
}
function normalTexture(height, size, strength, name) {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const dx = (height[y * size + (x + 1) % size] - height[y * size + (x + size - 1) % size]) * strength;
    const dy = (height[((y + 1) % size) * size + x] - height[((y + size - 1) % size) * size + x]) * strength;
    const length = Math.sqrt(dx * dx + dy * dy + 1), i = (y * size + x) * 4;
    data.set([Math.round(128 - dx / length * 127), Math.round(128 - dy / length * 127), Math.round(128 + 1 / length * 127), 255], i);
  }
  return makeTexture(data, size, name);
}
function surfaces(anisotropy) {
  const size = 1024, height = new Float32Array(size * size), pixels = new Uint8Array(size * size * 4);
  let seed = 81937;
  const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const i = y * size + x, grain = random(), aggregate = grain > .965 ? .8 : grain < .07 ? -.35 : 0;
    const patch = Math.sin(x * Math.PI * 8 / size) * Math.sin(y * Math.PI * 6 / size) * .08;
    height[i] = grain * .16 + aggregate * .3 + patch;
    const c = Math.round(175 + grain * 31 + aggregate * 44 + patch * 80);
    pixels.set([c, Math.min(255, c + 2), Math.min(255, c + 5), 255], i * 4);
  }
  const asphaltMap = makeTexture(pixels, size, 'HD asphalt aggregate diffuse 1024', true);
  const asphaltNormal = normalTexture(height, size, 2.7, 'HD asphalt aggregate normal 1024');
  const n = 512, waterHeight = new Float32Array(n * n), waterPixels = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const u = x / n * Math.PI * 2, v = y / n * Math.PI * 2;
    const h = Math.sin(u * 9 + Math.sin(v * 3) * .7) * .35 + Math.sin(v * 13 + u * 4) * .18 + Math.sin(u * 29 - v * 21) * .07;
    waterHeight[y * n + x] = h;
    const c = Math.round(233 + h * 20); waterPixels.set([c, Math.min(255, c + 5), Math.min(255, c + 7), 255], (y * n + x) * 4);
  }
  const waterMap = makeTexture(waterPixels, n, 'Pacific ripple diffuse 512', true);
  const waterNormal = normalTexture(waterHeight, n, 7, 'Pacific ripple normal 512');
  const textures = [asphaltMap, asphaltNormal, waterMap, waterNormal];
  textures.forEach(t => { t.anisotropy = anisotropy; });
  return { asphaltMap, asphaltNormal, waterMap, waterNormal, textures };
}
function proceduralEnvironment(renderer) {
  const width = 1024, height = 512, data = new Uint8Array(width * height * 4);
  const top = new THREE.Color('#6293bd'), horizon = new THREE.Color('#ffd2a4'), ground = new THREE.Color('#657c79');
  const c = new THREE.Color();
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const latitude = 1 - y / height * 2;
    c.copy(latitude > 0 ? horizon : ground);
    if (latitude > 0) c.lerp(top, Math.pow(latitude, .55));
    const azimuth = x / width * Math.PI * 2;
    const sun = Math.exp(-Math.pow((x / width - .67) * 90, 2) - Math.pow((y / height - .38) * 90, 2));
    c.r += sun * 3; c.g += sun * 1.95; c.b += sun * .96;
    // Dark skyline shapes and bright narrow windows produce actual specular features.
    const tower = .08 + (Math.sin(Math.floor(x / 15) * 13.9) * .5 + .5) * .16;
    if (latitude < tower && latitude > -.14 && Math.sin(azimuth * 17) > -.35) {
      c.multiplyScalar(.42);
      if (x % 15 < 2 && y % 9 < 2) c.setRGB(1, .72, .35);
    }
    const i = (y * width + x) * 4;
    data.set([Math.min(255, Math.round(c.r * 255)), Math.min(255, Math.round(c.g * 255)), Math.min(255, Math.round(c.b * 255)), 255], i);
  }
  const sky = new THREE.DataTexture(data, width, height, THREE.RGBAFormat);
  // Values above were generated in linear working space, not sRGB canvas bytes.
  sky.colorSpace = THREE.LinearSRGBColorSpace; sky.mapping = THREE.EquirectangularReflectionMapping;
  sky.magFilter = sky.minFilter = THREE.LinearFilter; sky.needsUpdate = true;
  const pmrem = new THREE.PMREMGenerator(renderer);
  try { return pmrem.fromEquirectangular(sky); }
  finally { sky.dispose(); pmrem.dispose(); }
}
function supportsHDR(renderer) {
  const gl = renderer.getContext();
  const webgl2 = !!renderer.capabilities.isWebGL2;
  const floatColorBuffer = webgl2 && !!gl.getExtension('EXT_color_buffer_float');
  if (!floatColorBuffer) return { webgl2, floatColorBuffer, hdr: false };
  // Extension presence alone is not a framebuffer completeness guarantee.
  const oldFramebuffer = gl.getParameter(gl.FRAMEBUFFER_BINDING), oldTexture = gl.getParameter(gl.TEXTURE_BINDING_2D);
  const texture = gl.createTexture(), framebuffer = gl.createFramebuffer();
  let hdr = false;
  try {
    gl.bindTexture(gl.TEXTURE_2D, texture); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, 2, 2, 0, gl.RGBA, gl.HALF_FLOAT, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    hdr = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
  } finally {
    gl.bindFramebuffer(gl.FRAMEBUFFER, oldFramebuffer); gl.bindTexture(gl.TEXTURE_2D, oldTexture);
    gl.deleteFramebuffer(framebuffer); gl.deleteTexture(texture); renderer.resetState();
  }
  return { webgl2, floatColorBuffer, hdr };
}

export function makeGraphics(renderer, scene, camera, sun, { touch = false, initialQuality = touch ? 'low' : 'high' } = {}) {
  const capabilities = supportsHDR(renderer), maxTexture = renderer.capabilities.maxTextureSize;
  const previous = { environment: scene.environment, toneMapping: renderer.toneMapping,
    outputColorSpace: renderer.outputColorSpace, exposure: renderer.toneMappingExposure,
    shadowEnabled: renderer.shadowMap.enabled, shadowType: renderer.shadowMap.type,
    pixelRatio: renderer.getPixelRatio(), sunShadow: sun?.castShadow };
  const anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const assets = surfaces(anisotropy), paint = acquirePaintTextures(anisotropy);
  const time = { value: 0 }, seen = new WeakSet(), saved = new WeakMap();
  let envTarget = null, environmentError = null, quality = null, disposed = false;
  let composer = null, bloomPass = null, fxaaPass = null;
  let width = renderer.getSize(new THREE.Vector2()).x || 1, height = renderer.getSize(new THREE.Vector2()).y || 1;
  let dbWidth = 0, dbHeight = 0, currentDPR = 0;
  const buffer = new THREE.Vector2();
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05; renderer.outputColorSpace = THREE.SRGBColorSpace;

  function remember(material) {
    if (saved.has(material)) return;
    saved.set(material, { map: material.map, normalMap: material.normalMap, roughness: material.roughness,
      metalness: material.metalness, flatShading: material.flatShading, emissiveIntensity: material.emissiveIntensity,
      onBeforeCompile: material.onBeforeCompile, customProgramCacheKey: material.customProgramCacheKey,
      normalScale: material.normalScale?.clone(), depthWrite: material.depthWrite, fragmentShader: material.fragmentShader });
  }
  function worldMapping(material, water = false) {
    material.onBeforeCompile = shader => {
      shader.uniforms.surfaceTime = time;
      shader.vertexShader = 'varying vec2 vSurfaceWorldUV;\nuniform float surfaceTime;\n' + shader.vertexShader;
      shader.vertexShader = shader.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
        ${water ? 'transformed.y += sin(position.x * .095 + surfaceTime * .72) * .035 + sin(position.z * .14 - surfaceTime * .51) * .025;' : ''}`);
      shader.vertexShader = shader.vertexShader.replace('#include <uv_vertex>', `#include <uv_vertex>
        vec4 surfaceWorld = vec4(position, 1.0);
        #ifdef USE_INSTANCING
          surfaceWorld = instanceMatrix * surfaceWorld;
        #endif
        surfaceWorld = modelMatrix * surfaceWorld;
        vSurfaceWorldUV = surfaceWorld.xz * ${water ? '.095' : '.24'};
        #ifdef USE_MAP
          vMapUv = (mapTransform * vec3(vSurfaceWorldUV ${water ? '+ vec2(surfaceTime * .009, surfaceTime * -.006)' : ''}, 1.0)).xy;
        #endif
        #ifdef USE_NORMALMAP
          vNormalMapUv = (normalMapTransform * vec3(vSurfaceWorldUV ${water ? '+ vec2(surfaceTime * -.015, surfaceTime * .012)' : ''}, 1.0)).xy;
        #endif`);
    };
    material.customProgramCacheKey = () => water ? 'pacific-world-uv-ripples-v2' : 'asphalt-world-uv-v2';
  }
  let nextMaterialScan = 0;
  function upgradeScene() {
    scene.traverseVisible(object => {
      if (!object.material) return;
      const materials = Array.isArray(object.material) ? object.material : [object.material];
      for (const material of materials) {
        if (seen.has(material)) continue;
        seen.add(material); remember(material);
        if (material.isShaderMaterial && /sky/i.test(object.name || '') || material.isShaderMaterial && material.uniforms?.top && material.uniforms?.base) {
          // Shader sky stays linear in composer targets; direct fallback gets ACES once.
          if (!material.fragmentShader.includes('tonemapping_fragment')) material.fragmentShader = material.fragmentShader.replace('#include <colorspace_fragment>', '#include <tonemapping_fragment>\n#include <colorspace_fragment>');
          material.depthWrite = false; material.needsUpdate = true;
        }
        if (!material.isMeshStandardMaterial) continue;
        if (material.name === 'asphalt') {
          material.map = assets.asphaltMap; material.normalMap = assets.asphaltNormal;
          material.normalScale.set(.32, .32); material.roughness = .91; material.metalness = .02;
          worldMapping(material); material.needsUpdate = true;
        } else if (object.name === 'Faceted Pacific' || /ocean|seawater/i.test(material.name)) {
          ensureSurfaceUV(object.geometry); material.map = assets.waterMap; material.normalMap = assets.waterNormal;
          material.normalScale.set(.38, .38); material.roughness = .25; material.metalness = .08;
          worldMapping(material, true); material.needsUpdate = true;
        } else if (material.userData.vehiclePaint || material.name === 'vehicle-paint') {
          ensureSurfaceUV(object.geometry); material.map = paint.map; material.normalMap = paint.normalMap;
          material.normalScale.set(.11, .11); material.needsUpdate = true;
        }
        if (material.userData.vertexEmission || material.name === 'police-flasher') {
          material.onBeforeCompile = shader => {
            shader.fragmentShader = shader.fragmentShader.replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n#ifdef USE_COLOR\n totalEmissiveRadiance *= vColor;\n#endif');
          };
          material.customProgramCacheKey = () => 'vertex-emission-v1'; material.needsUpdate = true;
        }
        // Small fixtures only; never turn the shared white facade/crosswalk batch emissive.
        if (/^(neon|signGlow|signage|downtownSign|neonSign)$/i.test(material.name)) material.emissiveIntensity = Math.max(material.emissiveIntensity, 2.6);
        if (material.name === 'lamp') material.emissiveIntensity = Math.max(material.emissiveIntensity, 2.2);
        if (material.name === 'glass') { material.roughness = .22; material.metalness = .3; }
        if (material.name === 'white' && object.isInstancedMesh) {
          // SOLARA and TIDELINE letters share a material with crosswalks and roofs.
          // Mask only the two actual sign volumes, never the entire white batch.
          material.onBeforeCompile = shader => {
            shader.vertexShader = 'varying vec3 vSignWorld;\n' + shader.vertexShader;
            shader.fragmentShader = 'varying vec3 vSignWorld;\n' + shader.fragmentShader;
            shader.vertexShader = shader.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
              vec4 signPosition = vec4(position, 1.0);
              #ifdef USE_INSTANCING
                signPosition = instanceMatrix * signPosition;
              #endif
              vSignWorld = (modelMatrix * signPosition).xyz;`);
            shader.fragmentShader = shader.fragmentShader.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
              vec3 solaraDelta = abs(vSignWorld - vec3(25.0, 73.0, -139.55));
              vec3 hotelDelta = abs(vSignWorld - vec3(-113.0, 19.0, -141.15));
              float solara = step(solaraDelta.x, 11.5) * step(solaraDelta.y, 1.3) * step(solaraDelta.z, .09);
              float hotel = step(hotelDelta.x, 10.5) * step(hotelDelta.y, 1.1) * step(hotelDelta.z, .09);
              totalEmissiveRadiance += vec3(1.9, 1.72, 1.38) * max(solara, hotel);`);
          };
          material.customProgramCacheKey = () => 'white-downtown-letter-mask-v1'; material.needsUpdate = true;
        }
      }
    });
  }
  function destroyPipeline() {
    if (!composer) return;
    // Composer.dispose does not dispose user passes in three r170.
    composer.passes.forEach(pass => pass.dispose?.()); composer.dispose();
    composer = bloomPass = fxaaPass = null; dbWidth = dbHeight = 0;
  }
  function shadowSize() { return quality === 'low' ? 0 : Math.min(quality === 'ultra' ? 2048 : 1024, maxTexture); }
  function freeShadowMap() {
    if (!sun?.shadow) return;
    sun.shadow.map?.dispose(); sun.shadow.map = null;
    sun.shadow.mapPass?.dispose(); sun.shadow.mapPass = null;
  }
  function desiredDPR() {
    const device = typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1;
    return Math.min(device, quality === 'ultra' ? (touch ? 1.5 : 2) : quality === 'high' ? (touch ? 1.25 : 1.5) : 1);
  }
  function syncBuffer() {
    renderer.getDrawingBufferSize(buffer);
    if (buffer.x === dbWidth && buffer.y === dbHeight) return;
    dbWidth = Math.max(1, buffer.x); dbHeight = Math.max(1, buffer.y);
    if (composer) composer.setSize(dbWidth, dbHeight);
    if (fxaaPass) fxaaPass.uniforms.resolution.value.set(1 / dbWidth, 1 / dbHeight);
  }
  function resize(w, h) {
    if (disposed) return;
    width = Math.max(1, Math.floor(Number(w) || 1)); height = Math.max(1, Math.floor(Number(h) || 1));
    currentDPR = desiredDPR();
    if (renderer.getPixelRatio() !== currentDPR) renderer.setPixelRatio(currentDPR);
    const logical = renderer.getSize(new THREE.Vector2());
    if (logical.x !== width || logical.y !== height) renderer.setSize(width, height, false);
    camera.aspect = width / height; camera.updateProjectionMatrix(); syncBuffer();
  }
  function setQuality(q) {
    if (disposed) return;
    if (!['low', 'high', 'ultra'].includes(q)) q = 'high';
    if (q === quality) { resize(width, height); return; }
    quality = q; destroyPipeline(); freeShadowMap();
    const shadows = shadowSize() > 0;
    renderer.shadowMap.enabled = shadows; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.shadowMap.autoUpdate = true; renderer.shadowMap.needsUpdate = true;
    if (sun?.shadow) {
      sun.castShadow = shadows; sun.shadow.mapSize.setScalar(shadowSize() || 1024);
      sun.shadow.autoUpdate = true; sun.shadow.needsUpdate = true;
      sun.shadow.normalBias = .035; sun.shadow.bias = -.00015;
    }
    if (capabilities.hdr && quality !== 'low') {
      if (!envTarget && !environmentError) {
        try { envTarget = proceduralEnvironment(renderer); scene.environment = envTarget.texture; }
        catch (error) { environmentError = String(error.message || error); }
      }
      renderer.getDrawingBufferSize(buffer);
      const target = new THREE.WebGLRenderTarget(Math.max(1, buffer.x), Math.max(1, buffer.y), { type: THREE.HalfFloatType, depthBuffer: true });
      target.texture.name = 'Graphics HDR linear scene'; target.texture.colorSpace = THREE.LinearSRGBColorSpace;
      composer = new EffectComposer(renderer, target); composer.setPixelRatio(1);
      composer.addPass(new RenderPass(scene, camera));
      if (quality !== 'low') {
        bloomPass = new UnrealBloomPass(new THREE.Vector2(Math.max(1, buffer.x), Math.max(1, buffer.y)), quality === 'ultra' ? .32 : .23, .32, 1.35);
        composer.addPass(bloomPass);
      }
      composer.addPass(new OutputPass());
      // FXAA needs display-referred luminance: ALWAYS after ACES + sRGB OutputPass.
      fxaaPass = new ShaderPass(FXAAShader); fxaaPass.material.toneMapped = false;
      composer.addPass(fxaaPass);
    }
    resize(width, height); upgradeScene();
  }
  function render(dt = 0) {
    if (disposed) return;
    time.value += THREE.MathUtils.clamp(Number(dt) || 0, 0, .1);
    if (desiredDPR() !== currentDPR) resize(width, height);
    syncBuffer();
    // Streamed batches share materials. Inspect newly visible meshes at most
    // four times per second instead of traversing the six districts every frame.
    const now=performance.now(); if(now>=nextMaterialScan){upgradeScene();nextMaterialScan=now+250;}
    if (composer) composer.render(dt); else renderer.render(scene, camera);
  }
  function info() {
    const fallbacks = [];
    if (!capabilities.webgl2) fallbacks.push('WebGL2 unavailable');
    if (!capabilities.hdr && quality !== 'low') fallbacks.push('RGBA16F render target unsupported: direct ACES rendering; no bloom/FXAA/PMREM');
    if (environmentError) fallbacks.push('PMREM unavailable: ' + environmentError);
    if (quality === 'ultra' && maxTexture < 2048) fallbacks.push('2048 shadow texture unsupported');
    return { quality, activeQuality: quality, requestedQuality: quality, shadowResolution: shadowSize(),
      shadowType: shadowSize() ? 'PCFSoftShadowMap' : 'none', dynamicShadows: !!shadowSize(),
      bloom: !!bloomPass, bloomStrength: bloomPass?.strength || 0, bloomThreshold: bloomPass?.threshold || 0,
      fxaa: !!fxaaPass, fxaaAfterOutput: !!fxaaPass, toneMapping: 'ACESFilmicToneMapping',
      renderPath: composer ? 'HDR composer: RenderPass → bloom → OutputPass → FXAA' : 'direct renderer',
      pbr: true, pbrTextures: { asphalt: 1024, paint: 512, water: 512 }, reflections: envTarget ? 'procedural PMREM' : previous.environment ? 'existing environment' : 'none',
      webgl2: capabilities.webgl2, floatColorBuffer: capabilities.floatColorBuffer, hdrSupported: capabilities.hdr, hdr: !!composer,
      drawingBuffer: { width: dbWidth, height: dbHeight }, pixelRatio: renderer.getPixelRatio(),
      composerResolution: composer ? { width: composer.renderTarget1.width, height: composer.renderTarget1.height } : null,
      fallback: fallbacks.length ? fallbacks.join('; ') : null, rayTracing: false, hardwareRTX: false, disposed };
  }
  function dispose() {
    if (disposed) return;
    disposed = true; destroyPipeline(); freeShadowMap();
    scene.traverse(object => {
      if (!object.material) return;
      for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
        const state = saved.get(material);
        if (state) { Object.assign(material, state); material.needsUpdate = true; }
        // Factories created during this instance may already carry shared cached maps.
        if (material.map === paint.map) material.map = null;
        if (material.normalMap === paint.normalMap) material.normalMap = null;
      }
    });
    scene.environment = previous.environment; envTarget?.dispose(); envTarget = null;
    assets.textures.forEach(t => t.dispose()); releasePaintTextures();
    renderer.toneMapping = previous.toneMapping; renderer.toneMappingExposure = previous.exposure;
    renderer.outputColorSpace = previous.outputColorSpace; renderer.shadowMap.enabled = previous.shadowEnabled;
    renderer.shadowMap.type = previous.shadowType; renderer.setPixelRatio(previous.pixelRatio);
    if (sun) sun.castShadow = previous.sunShadow;
  }
  setQuality(initialQuality);
  return { setQuality, resize, render, info, dispose };
}

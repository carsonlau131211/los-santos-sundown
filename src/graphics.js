import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js';
import { normalizeOptions, presetOptions, effectiveResolution } from './graphics-options.js';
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
function proceduralEnvironment(renderer, palette = null) {
  const width = palette ? 512 : 1024, height = palette ? 256 : 512, data = new Uint8Array(width * height * 4);
  const top = new THREE.Color(palette?.top || '#6293bd'), horizon = new THREE.Color(palette?.base || '#ffd2a4'), ground = new THREE.Color(palette?.ground || '#657c79');
  const c = new THREE.Color();
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const latitude = 1 - y / height * 2;
    c.copy(latitude > 0 ? horizon : ground);
    if (latitude > 0) c.lerp(top, Math.pow(latitude, .55));
    const azimuth = x / width * Math.PI * 2;
    const sun = Math.exp(-Math.pow((x / width - .67) * 90, 2) - Math.pow((y / height - .38) * 90, 2));
    const solar = palette?.solar ?? 1;
    c.r += sun * 3 * solar; c.g += sun * 1.95 * solar; c.b += sun * .96 * solar;
    // Dark skyline shapes and bright narrow windows produce actual specular features.
    const tower = .08 + (Math.sin(Math.floor(x / 15) * 13.9) * .5 + .5) * .16;
    if (latitude < tower && latitude > -.14 && Math.sin(azimuth * 17) > -.35) {
      c.multiplyScalar(.42);
      if (x % 15 < 2 && y % 9 < 2) c.setRGB(...(palette?.neon ? (x % 30 < 15 ? [.08, .85, 1] : [1, .08, .48]) : [1, .72, .35]));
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

export function makeGraphics(renderer, scene, camera, sun, { touch = false, initialQuality = touch ? 'low' : 'high', initialOptions } = {}) {
  const capabilities = supportsHDR(renderer), maxTexture = renderer.capabilities.maxTextureSize;
  const previous = { environment: scene.environment, toneMapping: renderer.toneMapping,
    outputColorSpace: renderer.outputColorSpace, exposure: renderer.toneMappingExposure,
    shadowEnabled: renderer.shadowMap.enabled, shadowType: renderer.shadowMap.type,
    pixelRatio: renderer.getPixelRatio(), sunShadow: sun?.castShadow, environmentIntensity: scene.environmentIntensity, shadowAutoUpdate: renderer.shadowMap.autoUpdate, sunColor: sun?.color.clone(), sunIntensity: sun?.intensity, sunMapSize: sun?.shadow?.mapSize.clone(), sunNormalBias: sun?.shadow?.normalBias, sunBias: sun?.shadow?.bias, sunAutoUpdate: sun?.shadow?.autoUpdate };
  const anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const assets = surfaces(anisotropy), paint = acquirePaintTextures(anisotropy);
  const time = { value: 0 }, seen = new WeakSet(), saved = new WeakMap();
  let envTarget = null, phaseTargets = [], environmentError = null, quality = null, options = null, disposed = false;
  let resolution = null, pipelineKey = '', shadowResolution = -1, pipelineError = null;
  let updatePending = false;
  const waterMaterials = new Set(), asphaltMaterials = new Set();
  const wetness = { value: 0 }, phaseMap = { value: null }, phaseBlend = { value: 0 };
  let dayClock = .5, cinematicBlend = 0, phaseName = 'dusk', rain = null;
  let phaseInfo = null;
  const hemisphere = scene.children.find(o => o.isHemisphereLight);
  const hemiSaved = hemisphere ? { color: hemisphere.color.clone(), ground: hemisphere.groundColor.clone(), intensity: hemisphere.intensity } : null;
  const threePoint = ['key', 'fill', 'rim'].map((name, i) => {
    const light = new THREE.DirectionalLight([0xffbb88, 0x69caff, 0xfa54bb][i], 0);
    light.name = 'cinematic-' + name; light.castShadow = false; scene.add(light, light.target); return light;
  });
  const palettes = [
    { name: 'sunrise', top: '#829ec4', base: '#ffd7ad', low: '#d89094', ground: '#626c76', solar: .9, sun: '#ffd0a0', sunPower: 2.15, hemi: '#f9c9ae', hemiPower: 1.85, key: '#ffc297', keyPower: .55, fill: '#a0c9ff', fillPower: .24, rim: '#ffd9b0', rimPower: .48 },
    { name: 'day', top: '#639ac7', base: '#d9eafb', low: '#b8cbd8', ground: '#738b79', solar: 1, sun: '#fff1d4', sunPower: 2.65, hemi: '#daeaff', hemiPower: 2, key: '#ffecd2', keyPower: .3, fill: '#a0d6ff', fillPower: .18, rim: '#cbe4ff', rimPower: .28 },
    { name: 'dusk', top: '#6898ba', base: '#ffd3ad', low: '#eba697', ground: '#657c79', solar: 1, sun: '#ffd3ae', sunPower: 2.5, hemi: '#ffe1c5', hemiPower: 1.95, key: '#ffb579', keyPower: .5, fill: '#87b9ef', fillPower: .28, rim: '#ff91b7', rimPower: .55 },
    { name: 'neon-night', top: '#080f2a', base: '#263757', low: '#382842', ground: '#101725', solar: .02, neon: true, sun: '#93afff', sunPower: .2, hemi: '#7188c5', hemiPower: .72, key: '#ff819d', keyPower: .85, fill: '#49c9ff', fillPower: .72, rim: '#ce69ff', rimPower: 1.1 },
  ];
  const lightColor = new THREE.Color(), scratchColor = new THREE.Color();
  let composer = null, bloomPass = null, fxaaPass = null, smaaPass = null;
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
      envMapIntensity: material.envMapIntensity, envMap: material.envMap, color: material.color?.clone(),
      normalScale: material.normalScale?.clone(), depthWrite: material.depthWrite, fragmentShader: material.fragmentShader });
  }
  function worldMapping(material, water = false) {
    material.onBeforeCompile = shader => {
      shader.uniforms.surfaceTime = time; shader.uniforms.surfaceWetness = wetness;
      shader.fragmentShader = 'varying vec2 vSurfaceWorldUV; uniform float surfaceTime; uniform float surfaceWetness;\n' + shader.fragmentShader;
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
      if (water) {
        // Analytic normal ripples and a view-dependent refracted-tint approximation.
        // No screen-space readback, planar camera or claim of true ray refraction.
        shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
          vec2 ripple = vec2(cos(vSurfaceWorldUV.x * 8.0 + surfaceTime * 1.3), sin(vSurfaceWorldUV.y * 11.0 - surfaceTime * .9));
          normal = normalize(normal + vec3(ripple.x * .08, ripple.y * .08, 0.0));`);
        shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>', `
          float grazing = pow(1.0 - abs(dot(normal, normalize(vViewPosition))), 3.0);
          float caustic = .5 + .5 * sin(vSurfaceWorldUV.x * 5.0 + ripple.y + surfaceTime * .7) * cos(vSurfaceWorldUV.y * 7.0 - surfaceTime * .6);
          outgoingLight = mix(outgoingLight * vec3(.78, .96, 1.07) + vec3(.008, .032, .038) * caustic, outgoingLight, grazing);
          #include <opaque_fragment>`);
      } else {
        shader.fragmentShader = shader.fragmentShader.replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
          float puddle = smoothstep(.16, .72, .5 + .5 * sin(vSurfaceWorldUV.x * .63 + sin(vSurfaceWorldUV.y * .47)));
          roughnessFactor = mix(roughnessFactor, .12 + .12 * puddle, surfaceWetness * puddle);`);
        shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
          diffuseColor.rgb *= 1.0 - surfaceWetness * .28;`);
      }
    };
    material.customProgramCacheKey = () => water ? 'pacific-refraction-ripples-v3' : 'asphalt-rain-puddles-v3';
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
          worldMapping(material); asphaltMaterials.add(material); material.needsUpdate = true;
        } else if (object.name === 'Faceted Pacific' || /ocean|seawater/i.test(material.name)) {
          ensureSurfaceUV(object.geometry); material.map = assets.waterMap; material.normalMap = assets.waterNormal;
          material.normalScale.set(.38, .38); material.roughness = .25; material.metalness = .08;
          waterMaterials.add(material); applyWater(material); material.needsUpdate = true;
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
        attachEnvironmentBlend(material);
        if (material.name === 'glass' || material.userData.vehiclePaint || material.name === 'vehicle-paint') {
          material.envMapIntensity = options.reflections ? (saved.get(material).envMapIntensity ?? 1) : 0;
        }
      }
    });
  }
  function attachEnvironmentBlend(material) {
    const compile = material.onBeforeCompile, cacheKey = material.customProgramCacheKey();
    material.onBeforeCompile = shader => {
      compile.call(material, shader);
      shader.uniforms.phaseEnvironment = phaseMap; shader.uniforms.phaseEnvironmentBlend = phaseBlend;
      const chunk = THREE.ShaderChunk.envmap_physical_pars_fragment.replace(/textureCubeUV\( envMap, (.*?) \)/g,
        '(phaseEnvironmentBlend > 0.0 ? mix(textureCubeUV( envMap, $1 ), textureCubeUV( phaseEnvironment, $1 ), phaseEnvironmentBlend) : textureCubeUV( envMap, $1 ))');
      shader.fragmentShader = 'uniform sampler2D phaseEnvironment; uniform float phaseEnvironmentBlend;\n' + shader.fragmentShader;
      shader.fragmentShader = shader.fragmentShader.replace('#include <envmap_physical_pars_fragment>', chunk);
    };
    material.customProgramCacheKey = () => cacheKey + '-phase-pmrem-v1';
    material.needsUpdate = true;
  }
  function applyWater(material) {
    const state = saved.get(material);
    if (options.water) {
      material.map = assets.waterMap; material.normalMap = assets.waterNormal;
      material.normalScale.set(.38, .38); material.roughness = .25; material.metalness = .08;
      worldMapping(material, true);
    } else {
      for (const key of ['map', 'normalMap', 'roughness', 'metalness', 'onBeforeCompile', 'customProgramCacheKey']) material[key] = state[key];
      if (state.normalScale) material.normalScale.copy(state.normalScale);
    }
    material.needsUpdate = true;
  }
  function destroyPipeline() {
    if (!composer) return;
    // Composer.dispose does not dispose user passes in three r170.
    composer.passes.forEach(pass => pass.dispose?.()); composer.dispose();
    composer = bloomPass = fxaaPass = smaaPass = null; dbWidth = dbHeight = 0;
  }
  function shadowSize() { const cap = Math.min(maxTexture, 4096); return options.shadow ? [4096, 2048, 1024, 512].find(n => n <= options.shadow && n <= cap) || 0 : 0; }
  function freeShadowMap() {
    if (!sun?.shadow) return;
    sun.shadow.map?.dispose(); sun.shadow.map = null;
    sun.shadow.mapPass?.dispose(); sun.shadow.mapPass = null;
  }
  function desiredDPR() {
    const device = typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1;
    resolution = effectiveResolution(width, height, device, options.pixelRatio, { touch, maxTextureSize: Math.min(maxTexture, renderer.capabilities.maxRenderbufferSize || maxTexture) });
    return resolution.pixelRatio;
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
  function configurePipeline() {
    const bloom = options.bloom && options.bloomStrength > 0 && capabilities.hdr;
    const key = `${bloom}:${options.aa}:${capabilities.hdr}`;
    if (key === pipelineKey) { if (bloomPass) bloomPass.strength = options.bloomStrength; return; }
    destroyPipeline(); pipelineKey = key; pipelineError = null;
    if (!bloom && options.aa === 'off') return;
    try {
      renderer.getDrawingBufferSize(buffer);
      const target = new THREE.WebGLRenderTarget(Math.max(1, buffer.x), Math.max(1, buffer.y), { type: capabilities.hdr ? THREE.HalfFloatType : THREE.UnsignedByteType, depthBuffer: true });
      target.texture.name = 'Graphics linear scene'; target.texture.colorSpace = THREE.LinearSRGBColorSpace;
      try { composer = new EffectComposer(renderer, target); } catch (error) { target.dispose(); throw error; }
      composer.setPixelRatio(1); composer.addPass(new RenderPass(scene, camera));
      if (bloom) { bloomPass = new UnrealBloomPass(buffer.clone(), options.bloomStrength, .32, 1.35); composer.addPass(bloomPass); }
      composer.addPass(new OutputPass());
      // AA consumes display-referred luminance. OutputPass is the ONLY final ACES/sRGB conversion.
      if (options.aa === 'fxaa') { fxaaPass = new ShaderPass(FXAAShader); fxaaPass.material.toneMapped = false; composer.addPass(fxaaPass); }
      if (options.aa === 'smaa') {
        // r170 SMAAPass includes official area/search PNG data URLs: no CDN or HTTP assets.
        smaaPass = new SMAAPass(Math.max(1, buffer.x), Math.max(1, buffer.y));
        if (!capabilities.hdr) { smaaPass.edgesRT.texture.type = THREE.UnsignedByteType; smaaPass.weightsRT.texture.type = THREE.UnsignedByteType; }
        for (const material of [smaaPass.materialEdges, smaaPass.materialWeights, smaaPass.materialBlend]) material.toneMapped = false;
        composer.addPass(smaaPass);
      }
    } catch (error) { pipelineError = String(error.message || error); destroyPipeline(); }
  }
  function configureEnvironment() {
    if (!options.reflections) {
      scene.environment = null; phaseBlend.value = 0;
      envTarget?.dispose(); envTarget = null; phaseTargets.forEach(t => t.dispose()); phaseTargets = []; phaseMap.value = null;
      return;
    }
    if (!envTarget && !environmentError) {
      try { envTarget = proceduralEnvironment(renderer); }
      catch (error) { environmentError = String(error.message || error); }
    }
    if (quality === 'ultra' && envTarget && !phaseTargets.length && !environmentError) {
      try { for (const palette of palettes) phaseTargets.push(proceduralEnvironment(renderer, palette)); }
      catch (error) { phaseTargets.forEach(t => t.dispose()); phaseTargets = []; environmentError = String(error.message || error); }
    }
    if (quality !== 'ultra' && phaseTargets.length) { phaseTargets.forEach(t => t.dispose()); phaseTargets = []; }
    scene.environment = envTarget?.texture || previous.environment;
    phaseMap.value = scene.environment; phaseBlend.value = 0;
  }
  function setOptions(raw) {
    if (disposed) return;
    const next = normalizeOptions(raw), old = options;
    options = next; quality = next.preset;
    const size = shadowSize();
    if (size !== shadowResolution) {
      freeShadowMap(); shadowResolution = size;
      renderer.shadowMap.enabled = size > 0; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      renderer.shadowMap.autoUpdate = true; renderer.shadowMap.needsUpdate = true;
      if (sun?.shadow) {
        sun.castShadow = size > 0; sun.shadow.mapSize.setScalar(size || 1024);
        sun.shadow.autoUpdate = true; sun.shadow.needsUpdate = true;
        sun.shadow.normalBias = .035; sun.shadow.bias = -.00015;
        // Reuse the existing fitted shadow camera; additional cinematic lights never cast shadows.
      }
    }
    if (!old || old.reflections !== next.reflections || old.preset !== next.preset) configureEnvironment();
    if (old && old.water !== next.water) for (const material of waterMaterials) { applyWater(material); attachEnvironmentBlend(material); }
    if (old && old.reflections !== next.reflections) scene.traverse(object => {
      for (const m of object.material ? (Array.isArray(object.material) ? object.material : [object.material]) : []) {
        if (m.name === 'glass' || m.userData.vehiclePaint || m.name === 'vehicle-paint') m.envMapIntensity = next.reflections ? saved.get(m)?.envMapIntensity ?? 1 : 0;
      }
    });
    configurePipeline(); resize(width, height);
    if (!old) upgradeScene();
    return { ...options };
  }
  function setQuality(q) { return setOptions(presetOptions(q)); }
  function update(dt = 0, state = {}) {
    if (disposed) return;
    updatePending = true;
    const step = THREE.MathUtils.clamp(Number(dt) || 0, 0, .1);
    time.value += step;
    if (Number.isFinite(state.timeOfDay)) dayClock = ((state.timeOfDay % 1) + 1) % 1;
    else if (quality === 'ultra') dayClock = (dayClock + step / 480) % 1;
    if (typeof state.rain === 'boolean' || Number.isFinite(state.rain)) rain = THREE.MathUtils.clamp(Number(state.rain), 0, 1);
    const index = Math.floor(dayClock * 4), nextIndex = (index + 1) % 4;
    const fraction = THREE.MathUtils.smoothstep(dayClock * 4 - index, 0, 1), a = palettes[index], b = palettes[nextIndex];
    phaseName = fraction < .5 ? a.name : b.name;
    const smooth = 1 - Math.exp(-step * 2.5), targetUltra = quality === 'ultra' ? 1 : 0;
    cinematicBlend += (targetUltra - cinematicBlend) * smooth;
    const mixColor = (field) => lightColor.set(a[field]).lerp(scratchColor.set(b[field]), fraction);
    const power = field => THREE.MathUtils.lerp(a[field], b[field], fraction);
    const night = THREE.MathUtils.lerp(index === 3 ? 1 : 0, nextIndex === 3 ? 1 : 0, fraction);
    if (sun) {
      sun.color.copy(previous.sunColor).lerp(mixColor('sun'), cinematicBlend);
      sun.intensity = THREE.MathUtils.lerp(previous.sunIntensity, power('sunPower'), cinematicBlend);
    }
    if (hemisphere) {
      hemisphere.color.copy(hemiSaved.color).lerp(mixColor('hemi'), cinematicBlend);
      hemisphere.groundColor.copy(hemiSaved.ground).lerp(mixColor('ground'), cinematicBlend);
      hemisphere.intensity = THREE.MathUtils.lerp(hemiSaved.intensity, power('hemiPower'), cinematicBlend);
    }
    const offsets = [[-24, 32, 18], [22, 13, 8], [4, 22, -30]];
    for (let i = 0; i < threePoint.length; i++) {
      const light = threePoint[i], field = ['key', 'fill', 'rim'][i];
      light.color.copy(mixColor(field)); light.intensity = power(field + 'Power') * cinematicBlend;
      light.target.position.copy(sun?.target.position || camera.position);
      light.position.copy(light.target.position); light.position.x += offsets[i][0]; light.position.y += offsets[i][1]; light.position.z += offsets[i][2];
    }
    const targetWetness = (rain ?? night * .8) * cinematicBlend;
    wetness.value += (targetWetness - wetness.value) * (1 - Math.exp(-step * .7));
    if (options.reflections && phaseTargets.length === 4) {
      scene.environment = phaseTargets[index].texture; phaseMap.value = phaseTargets[nextIndex].texture; phaseBlend.value = fraction;
    }
    // Main alone owns fog and sky uniforms; it can use this smoothly interpolated palette.
    phaseInfo = { name: phaseName, timeOfDay: dayClock, blend: cinematicBlend, night, top: mixColor('top').getHex(), base: mixColor('base').getHex(), low: mixColor('low').getHex(), wetness: wetness.value };
    const now = performance.now(); if (now >= nextMaterialScan) { upgradeScene(); nextMaterialScan = now + 250; }
  }
  function render(dt = 0) {
    if (disposed) return;
    if (!updatePending) update(dt);
    updatePending = false;
    if (desiredDPR() !== currentDPR) resize(width, height);
    syncBuffer();
    if (composer) composer.render(dt); else renderer.render(scene, camera);
  }
  function info() {
    const fallbacks = [];
    if (!capabilities.webgl2) fallbacks.push('WebGL2 unavailable');
    if (!capabilities.hdr && options.bloom) fallbacks.push('RGBA16F unsupported: bloom disabled; AA uses LDR composer');
    if (pipelineError) fallbacks.push('Postprocessing unavailable: ' + pipelineError);
    if (environmentError) fallbacks.push('PMREM unavailable: ' + environmentError);
    if (options.shadow > shadowSize()) fallbacks.push('Shadow request capped by GPU texture limit');
    if (resolution?.capped) fallbacks.push('Resolution capped by DPR/pixel/dimension limits');
    const aa = smaaPass ? 'smaa' : fxaaPass ? 'fxaa' : 'off';
    const effective = { ...options, shadow: shadowSize(), bloom: !!bloomPass, bloomStrength: bloomPass?.strength || 0, aa, reflections: options.reflections && !!scene.environment, pixelRatio: renderer.getPixelRatio() };
    return { quality, activeQuality: quality, requestedQuality: quality, options: { ...options }, effective,
      shadowResolution: shadowSize(), shadowType: shadowSize() ? 'PCFSoftShadowMap' : 'none', dynamicShadows: !!shadowSize(),
      bloom: !!bloomPass, bloomStrength: bloomPass?.strength || 0, bloomThreshold: bloomPass?.threshold || 0,
      aa, fxaa: !!fxaaPass, smaa: !!smaaPass, fxaaAfterOutput: !!fxaaPass, aaAfterOutput: aa !== 'off', toneMapping: 'ACESFilmicToneMapping',
      renderPath: composer ? `${capabilities.hdr ? 'HDR' : 'LDR'} composer: RenderPass${bloomPass ? ' → bloom' : ''} → OutputPass${aa !== 'off' ? ' → ' + aa.toUpperCase() : ''}` : 'direct renderer',
      pbr: true, pbrTextures: { asphalt: 1024, paint: 512, water: options.water ? 512 : 0 }, reflections: effective.reflections ? 'procedural PMREM' : 'none',
      water: options.water, waterRefraction: options.water ? 'analytic ripple normals + view-dependent tint approximation' : 'off', wetAsphalt: wetness.value,
      phase: phaseInfo, lights: { sun: sun?.intensity || 0, hemisphere: hemisphere?.intensity || 0, key: threePoint[0].intensity, fill: threePoint[1].intensity, rim: threePoint[2].intensity, shadowCasters: shadowSize() ? 1 : 0 },
      webgl2: capabilities.webgl2, floatColorBuffer: capabilities.floatColorBuffer, hdrSupported: capabilities.hdr, hdr: !!composer && capabilities.hdr,
      drawingBuffer: { width: dbWidth, height: dbHeight }, pixelRatio: renderer.getPixelRatio(), pixelRatioMultiplier: options.pixelRatio, resolutionCap: resolution,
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
    scene.environment = previous.environment; scene.environmentIntensity = previous.environmentIntensity;
    envTarget?.dispose(); envTarget = null; phaseTargets.forEach(t => t.dispose()); phaseTargets = [];
    waterMaterials.clear(); asphaltMaterials.clear();
    for (const light of threePoint) { light.target.removeFromParent(); light.removeFromParent(); light.dispose(); }
    if (hemisphere) { hemisphere.color.copy(hemiSaved.color); hemisphere.groundColor.copy(hemiSaved.ground); hemisphere.intensity = hemiSaved.intensity; }
    assets.textures.forEach(t => t.dispose()); releasePaintTextures();
    renderer.toneMapping = previous.toneMapping; renderer.toneMappingExposure = previous.exposure;
    renderer.outputColorSpace = previous.outputColorSpace; renderer.shadowMap.enabled = previous.shadowEnabled;
    renderer.shadowMap.type = previous.shadowType; renderer.shadowMap.autoUpdate = previous.shadowAutoUpdate; renderer.setPixelRatio(previous.pixelRatio);
    if (sun) { sun.castShadow = previous.sunShadow; sun.color.copy(previous.sunColor); sun.intensity = previous.sunIntensity; if (sun.shadow) { sun.shadow.mapSize.copy(previous.sunMapSize); sun.shadow.normalBias = previous.sunNormalBias; sun.shadow.bias = previous.sunBias; sun.shadow.autoUpdate = previous.sunAutoUpdate; } }
  }
  setOptions(initialOptions || presetOptions(initialQuality)); update(0);
  return { setQuality, setOptions, resize, update, render, getPhase: () => phaseInfo, info, dispose };
}

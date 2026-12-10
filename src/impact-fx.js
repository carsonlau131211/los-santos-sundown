import * as THREE from 'three';

const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
const rand = (lo, hi) => lo + Math.random() * (hi - lo);
const UP = new THREE.Vector3(0, 1, 0);
const KIND = { spark: 0, smoke: 1, fire: 2, flash: 3, nitro: 4, tire: 5, nitroCore: 6, shock: 7 };

/** Three r170; world-space emitters, no textures, timers, lights or per-emission meshes.
 * strength accepts normalized intensity or raw vehicle speed (m/s).
 * direction is the outgoing/exhaust direction, not the vehicle's forward vector.
 */
export function makeImpactFX(scene) {
  if (!scene?.add) throw new TypeError('makeImpactFX requires a Three scene');
  const root = new THREE.Group();
  root.name = 'pooled-impact-fx';
  scene.add(root);
  let disposed = false, time = 0, credits = 220, flashAt = -1, boomAt = -1;
  let emitted = 0, dropped = 0, peak = 0;
  const dummy = new THREE.Object3D(), color = new THREE.Color();
  const axis = new THREE.Vector3(), aim = new THREE.Vector3();

  function makePool(name, capacity, geometry, smoky = false) {
    // Attribute follows packed instance order, independently of simulation slots.
    const alpha = new THREE.InstancedBufferAttribute(new Float32Array(capacity), 1);
    alpha.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute('fxAlpha', alpha);
    const material = new THREE.MeshBasicMaterial({
      color: 0xffffff, transparent: true, depthWrite: false,
      blending: smoky ? THREE.NormalBlending : THREE.AdditiveBlending,
      toneMapped: smoky, fog: smoky,
    });
    material.onBeforeCompile = shader => {
      shader.vertexShader = 'attribute float fxAlpha; varying float vFxAlpha; varying float vFxShade;\n' + shader.vertexShader;
      shader.vertexShader = shader.vertexShader.replace('#include <begin_vertex>',
        '#include <begin_vertex>\nvFxAlpha = fxAlpha; vFxShade = 0.72 + 0.28 * abs(dot(normal, normalize(vec3(0.4, 1.0, 0.6))));');
      shader.fragmentShader = 'varying float vFxAlpha; varying float vFxShade;\n' + shader.fragmentShader;
      shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>',
        '#include <color_fragment>\ndiffuseColor.a *= vFxAlpha;' + (smoky ? '\ndiffuseColor.rgb *= vFxShade;' : ''));
    };
    material.customProgramCacheKey = () => smoky ? 'impact-smoke-alpha-v1' : 'impact-glow-alpha-v1';
    const mesh = new THREE.InstancedMesh(geometry, material, capacity);
    mesh.name = name;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    // Dispersed world-space particles have no useful static bounding sphere.
    mesh.frustumCulled = false;
    mesh.count = 0;
    mesh.renderOrder = smoky ? 2 : 3;
    mesh.setColorAt(0, color.setRGB(1, 1, 1));
    mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
    root.add(mesh);
    const states = Array.from({ length: capacity }, () => ({
      pos: new THREE.Vector3(), vel: new THREE.Vector3(),
      kind: 0, age: 0, life: 1, size: 1, phase: 0, floor: 0, power: 1,
    }));
    const free = new Int32Array(capacity), active = new Int32Array(capacity);
    for (let i = 0; i < capacity; i++) free[i] = capacity - i - 1;
    return { mesh, geometry, material, alpha, states, free, active, capacity, count: 0, freeCount: capacity };
  }

  const sparks = makePool('metal-streaks', 448, new THREE.BoxGeometry(1, 1, 1));
  const glow = makePool('flame-flash-nitro', 192, new THREE.IcosahedronGeometry(1, 0));
  const smoke = makePool('rising-smoke', 128, new THREE.IcosahedronGeometry(1, 1), true);
  const shock = makePool('explosion-pressure-ring', 24, new THREE.TorusGeometry(1, .018, 4, 32));
  shock.mesh.renderOrder = 3;
  const pools = [sparks, glow, smoke, shock];

  function spawn(pool, kind, p, power, directed = false) {
    if (pool.freeCount === 0 || credits < 1) { dropped++; return null; }
    credits--;
    const index = pool.free[--pool.freeCount];
    pool.active[pool.count++] = index;
    const s = pool.states[index];
    s.kind = kind; s.age = 0; s.power = power;
    s.phase = rand(0, Math.PI * 2);
    s.pos.set(p.x, Number.isFinite(p.y) ? p.y : 0, p.z);
    s.floor = s.pos.y - .12;
    s.vel.set(rand(-1, 1), rand(.3, 1.6), rand(-1, 1));
    if (kind === KIND.spark) {
      s.life = rand(.24, .72); s.size = rand(.018, .034);
      s.vel.multiplyScalar(rand(3, 7) * (.7 + power * .22));
      if (directed) s.vel.addScaledVector(aim, rand(2, 5) * power);
    } else if (kind === KIND.smoke || kind === KIND.tire) {
      s.life = rand(1.5, 2.8); s.size = rand(.3, .6) * (.75 + power * .25);
      s.pos.x += rand(-.2, .2); s.pos.z += rand(-.2, .2);
      s.vel.set(rand(-.35, .35), rand(.65, 1.25), rand(-.35, .35));
      if (kind === KIND.tire) { s.life = rand(.65, 1.35); s.size *= .55; s.vel.y *= .3; if (directed) s.vel.addScaledVector(aim, .8 * power); }
    } else if (kind === KIND.fire) {
      s.life = rand(.24, .65); s.size = rand(.13, .3) * (.8 + power * .2);
      s.vel.set(rand(-.55, .55), rand(1.1, 2.7), rand(-.55, .55));
      s.pos.x += rand(-.3, .3); s.pos.z += rand(-.3, .3);
    } else if (kind === KIND.flash) {
      s.life = .115; s.size = .24 + power * .14;
      s.vel.set(0, 0, 0);
    } else if (kind === KIND.shock) {
      s.life = .42; s.size = .65 + power * .5; s.vel.set(0, 0, 0); s.pos.y += .08;
    } else {
      s.life = rand(.09, .19); s.size = rand(.065, .11) * (.8 + power * .15);
      s.vel.copy(aim).multiplyScalar(rand(7, 12) * (.8 + power * .12));
      // Tiny cone spread retains a clear exhaust axis, including vertical jets.
      s.vel.x += rand(-.35, .35); s.vel.y += rand(-.35, .35); s.vel.z += rand(-.35, .35);
    }
    emitted++;
    return s;
  }

  function flash(p, power) {
    // One small amber contact flash at a time, never a giant white bloom sphere.
    if (time - flashAt < .065) return;
    if (spawn(glow, KIND.flash, p, power)) flashAt = time;
  }

  function emit(kind, position, strength = 1, direction) {
    if (disposed || !position || !Number.isFinite(position.x) || !Number.isFinite(position.z)) return;
    if (!['sparks', 'crash', 'smoke', 'tireSmoke', 'tires', 'fire', 'boom', 'nitro'].includes(kind)) return;
    const raw = Number.isFinite(strength) ? Math.abs(strength) : 1;
    if (raw === 0) return;
    // Raw speeds must not create thousands of particles or unbounded HDR values.
    const power = clamp(raw <= 3 ? raw : .6 + Math.sqrt(raw / 15), .15, 2.6);
    const directed = !!direction && Number.isFinite(direction.x) && Number.isFinite(direction.y) && Number.isFinite(direction.z);
    aim.set(directed ? direction.x : 0, directed ? direction.y : 0, directed ? direction.z : 1);
    if (aim.lengthSq() < .000001) aim.set(0, 0, 1);
    aim.normalize();
    const burst = (pool, type, amount) => {
      const count = Math.min(pool.freeCount, Math.floor(credits), amount);
      dropped += amount - count;
      for (let i = 0; i < count; i++) spawn(pool, type, position, power, directed);
    };
    switch (kind) {
      case 'sparks':
        burst(sparks, KIND.spark, Math.ceil(12 + power * 9)); flash(position, power); break;
      case 'crash':
        burst(sparks, KIND.spark, Math.ceil(15 + power * 10));
        burst(smoke, KIND.smoke, Math.ceil(2 + power)); flash(position, power); break;
      case 'smoke': burst(smoke, KIND.smoke, Math.ceil(2 + power)); break;
      case 'tireSmoke': case 'tires': burst(smoke, KIND.tire, Math.ceil(1 + power * 2)); break;
      case 'fire': burst(glow, KIND.fire, Math.ceil(2 + power * 2)); break;
      case 'boom':
        if (time - boomAt < .12) { dropped++; break; }
        boomAt = time;
        burst(sparks, KIND.spark, Math.ceil(28 + power * 12));
        burst(glow, KIND.fire, Math.ceil(7 + power * 3));
        burst(smoke, KIND.smoke, Math.ceil(5 + power * 2));
        burst(shock, KIND.shock, 1); flash(position, power); break;
      case 'nitro':
        burst(glow, KIND.nitro, Math.ceil(4 + power * 2));
        burst(glow, KIND.nitroCore, Math.ceil(1 + power)); break;
      default: break;
    }
    peak = Math.max(peak, pools.reduce((n, pool) => n + pool.count, 0));
  }

  function update(dt) {
    if (disposed || !Number.isFinite(dt) || dt < 0) return;
    const elapsed = Math.min(dt, 60), step = Math.min(elapsed, .1);
    time += elapsed;
    credits = Math.min(220, credits + elapsed * 700);
    for (const pool of pools) {
      let i = 0;
      while (i < pool.count) {
        const index = pool.active[i], s = pool.states[index];
        s.age += elapsed;
        if (s.age >= s.life) {
          pool.free[pool.freeCount++] = index;
          pool.active[i] = pool.active[--pool.count];
          continue;
        }
        const u = s.age / s.life, fade = 1 - u;
        if (s.kind === KIND.spark) {
          s.vel.y -= 12 * step;
          s.vel.multiplyScalar(Math.exp(-1.4 * step));
        } else if (s.kind === KIND.smoke || s.kind === KIND.tire) {
          s.vel.y += .3 * step;
          s.vel.x += Math.sin(time * 1.5 + s.phase) * .08 * step;
        }
        s.pos.addScaledVector(s.vel, step);
        if (s.kind === KIND.spark && s.pos.y < s.floor) {
          s.pos.y = s.floor; s.vel.y = Math.abs(s.vel.y) * .28;
          s.vel.x *= .6; s.vel.z *= .6;
        }
        dummy.position.copy(s.pos);
        dummy.quaternion.identity();
        let opacity = fade;
        if (s.kind === KIND.spark) {
          const velocity = s.vel.length();
          axis.copy(s.vel).normalize();
          if (velocity > .001) dummy.quaternion.setFromUnitVectors(UP, axis);
          dummy.scale.set(s.size, Math.max(s.size * 2, velocity * .025 * fade), s.size);
          color.setRGB(3.8 * fade + .7, 1.3 * fade + .22, .23 * fade + .06);
          opacity = Math.min(1, fade * 2);
        } else if (s.kind === KIND.smoke || s.kind === KIND.tire) {
          const size = s.size * (1 + u * 2.4);
          dummy.scale.set(size, size * (1.05 + u * .5), size);
          dummy.quaternion.setFromAxisAngle(UP, s.phase + s.age * .18);
          const grey = s.kind === KIND.tire ? .32 + u * .12 : .065 + u * .04;
          color.setRGB(grey, grey * .95, grey * .92);
          opacity = Math.min(1, u * 10) * fade * (s.kind === KIND.tire ? .2 : .32);
        } else if (s.kind === KIND.fire) {
          const flicker = .8 + .2 * Math.sin(s.age * 53 + s.phase);
          const size = s.size * (.6 + Math.sin(u * Math.PI) * .5);
          dummy.scale.set(size * flicker, size * (1.5 + fade), size * flicker);
          dummy.quaternion.setFromAxisAngle(UP, s.phase);
          color.setRGB(3.8 * flicker, .35 + 1.3 * fade * flicker, .025 + .08 * fade);
          opacity = Math.min(1, fade * 1.8);
        } else if (s.kind === KIND.flash) {
          dummy.scale.setScalar(s.size * (1 + u * 1.1));
          color.setRGB(3.8, 1.7, .3);
          opacity = fade * fade * .65;
        } else if (s.kind === KIND.shock) {
          dummy.rotation.x = -Math.PI / 2;
          dummy.scale.setScalar(s.size * (1 + u * 8));
          color.setRGB(1.4, .42 + fade * .35, .12);
          opacity = fade * fade * .32;
        } else {
          axis.copy(s.vel).normalize();
          dummy.quaternion.setFromUnitVectors(UP, axis);
          const core = s.kind === KIND.nitroCore;
          const width = s.size * (.4 + fade * .6) * (core ? .4 : 1);
          dummy.scale.set(width, (.18 + s.vel.length() * .017) * fade, width);
          // Azure outer jet, cyan core: HDR is localized and very short-lived.
          if (core) color.setRGB(1.4 + fade, 2.6 + fade, 3.8);
          else color.setRGB(.06 + .13 * fade, .5 + 1.5 * fade, 2.6 + 1.6 * fade);
          opacity = fade * .8;
        }
        dummy.updateMatrix();
        pool.mesh.setMatrixAt(i, dummy.matrix);
        pool.mesh.setColorAt(i, color);
        pool.alpha.array[i] = opacity;
        i++;
      }
      const previous = pool.mesh.count;
      pool.mesh.count = pool.count;
      pool.mesh.visible = pool.count > 0;
      if (pool.count || previous) {
        // Only upload the active prefix; buffers remain fixed-size for their lifetime.
        const count = Math.max(1, pool.count);
        for (const [attribute, size] of [[pool.mesh.instanceMatrix, 16], [pool.mesh.instanceColor, 3], [pool.alpha, 1]]) {
          attribute.clearUpdateRanges(); attribute.addUpdateRange(0, count * size); attribute.needsUpdate = true;
        }
      }
    }
  }

  return {
    emit, update,
    emitTireSmoke(position, strength = 1, direction) { emit('tireSmoke', position, strength, direction); },
    emitSmoke(position, strength = 1, direction) { emit('smoke', position, strength, direction); },
    info() {
      return { active: pools.reduce((n, p) => n + p.count, 0), capacity: pools.reduce((n, p) => n + p.capacity, 0),
        sparks: sparks.count, glow: glow.count, smoke: smoke.count, shockwaves: shock.count,
        emitted, dropped, peak, drawCalls: pools.filter(p => p.mesh.visible && p.mesh.count > 0).length,
        disposed };
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      root.removeFromParent();
      for (const pool of pools) {
        pool.count = pool.mesh.count = 0;
        pool.mesh.dispose(); pool.geometry.dispose(); pool.material.dispose();
      }
      root.clear();
    },
  };
}

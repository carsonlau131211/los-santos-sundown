import * as THREE from 'three';

const UP = new THREE.Vector3(0, 1, 0), DOWN = new THREE.Vector3(0, -1, 0);
// Model-sized standing capsule; excludes the empty space beside arms and above hats.
export function personCapsule(root) {
  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(root), size = box.getSize(new THREE.Vector3());
  const height = Math.max(1.6, size.y), radius = THREE.MathUtils.clamp(size.x * .34, .24, .34);
  return { radius, low: Math.max(0, box.min.y - root.position.y) + radius, high: height - radius, height };
}
export function rayCapsule(origin, direction, pos, capsule, limit) {
  const r = capsule.radius, ox = origin.x - pos.x, oz = origin.z - pos.z;
  let best = Infinity;
  const a = direction.x ** 2 + direction.z ** 2, b = ox * direction.x + oz * direction.z;
  const c = ox * ox + oz * oz - r * r, disc = b * b - a * c;
  if (a > 1e-10 && disc >= 0) for (const t of [(-b - Math.sqrt(disc)) / a, (-b + Math.sqrt(disc)) / a]) {
    const y = origin.y + direction.y * t - pos.y;
    if (t >= 0 && y >= capsule.low && y <= capsule.high) best = Math.min(best, t);
  }
  for (const y of [capsule.low, capsule.high]) {
    const d = new THREE.Vector3(ox, origin.y - pos.y - y, oz), dot = d.dot(direction);
    const det = dot * dot - (d.lengthSq() - r * r);
    if (det >= 0) { const t = -dot - Math.sqrt(det); if (t >= 0) best = Math.min(best, t); }
  }
  return best <= limit ? best : null;
}
// Continuous translation in OBB space, including rounded corners of capsule dilation.
export function sweepPersonOBB(a, b, yaw, halfWidth, halfLength, pos, radius) {
  const c = Math.cos(yaw), s = Math.sin(yaw);
  const local = p => ({ x: (p.x - pos.x) * c - (p.z - pos.z) * s, z: (p.x - pos.x) * s + (p.z - pos.z) * c });
  const p = local(a), q = local(b), dx = q.x - p.x, dz = q.z - p.z;
  let best = Infinity;
  const slab = (w, l) => {
    let lo = 0, hi = 1;
    for (const [v, d, h] of [[p.x, dx, w], [p.z, dz, l]]) {
      if (Math.abs(d) < 1e-10) { if (Math.abs(v) > h) return; }
      else { let t = (-h - v) / d, u = (h - v) / d; if (t > u) [t, u] = [u, t]; lo = Math.max(lo, t); hi = Math.min(hi, u); if (lo > hi) return; }
    }
    best = Math.min(best, lo);
  };
  slab(halfWidth + radius, halfLength); slab(halfWidth, halfLength + radius);
  const aa = dx * dx + dz * dz;
  for (const x of [-halfWidth, halfWidth]) for (const z of [-halfLength, halfLength]) {
    const ox = p.x - x, oz = p.z - z, cc = ox * ox + oz * oz - radius * radius;
    if (cc <= 0) best = 0;
    const bb = ox * dx + oz * dz, det = bb * bb - aa * cc;
    if (aa > 1e-10 && det >= 0) { const t = (-bb - Math.sqrt(det)) / aa; if (t >= 0 && t <= 1) best = Math.min(best, t); }
  }
  return Number.isFinite(best) ? best : null;
}

// The factory has one baked torso/head plus four separate limbs. Keep those exact
// meshes: a distance-constrained rigid torso cage and four ball-jointed limbs.
export function makeRagdoll(entity, velocity, open, bounds, ground = 0) {
  const floorAt = (x,z,hint) => typeof ground === 'function' ? ground(x,z,hint) : ground;
  const root = entity.root;
  root.userData.animate?.(0, 0); root.updateMatrixWorld(true);
  const initial = root.matrixWorld.clone();
  const rest = [[0,.91,0],[0,1.7,0],[-.315,1.405,0],[.315,1.405,0],[-.12,.81,0],[.12,.81,0],[0,1.25,-.25],[-.315,.81,-.04],[.315,.81,-.04],[-.12,.04,-.055],[.12,.04,-.055]];
  const nodes = rest.map((v, i) => {
    const p = new THREE.Vector3(...v).applyMatrix4(initial);
    const kick = velocity.clone();
    // A height-dependent impulse provides actual angular momentum, not a spin animation.
    kick.addScaledVector(new THREE.Vector3(velocity.x, 0, velocity.z), (v[1] - .9) * .42);
    kick.y += (i > 6 ? (i % 2 ? .8 : -.4) : 0);
    return { p, prev: p.clone().addScaledVector(kick, -1 / 120), radius: i === 1 ? .22 : i > 6 ? .11 : .17 };
  });
  const constraints = [];
  const link = (a, b) => constraints.push({ a, b, length: nodes[a].p.distanceTo(nodes[b].p) });
  for (let i = 0; i < 7; i++) for (let j = i + 1; j < 7; j++) link(i, j);
  for (const [a, b] of [[2,7],[3,8],[4,9],[5,10]]) link(a,b);
  const torso = root.children[0], limbs = root.children.slice(1,5);
  const anchor = nodes[0].p.clone(); root.position.copy(anchor); root.rotation.set(0,0,0); root.scale.set(1,1,1);
  const matrix = new THREE.Matrix4(), quat = new THREE.Quaternion();
  let age = 0, quiet = 0, sleeping = false, accumulator = 0;
  function render() {
    const center = nodes[0].p; root.position.copy(center);
    const up = nodes[1].p.clone().sub(center).normalize();
    const right = nodes[3].p.clone().sub(nodes[2].p).normalize();
    const forward = right.clone().cross(up).normalize(); right.copy(up).cross(forward).normalize();
    matrix.makeBasis(right, up, forward); quat.setFromRotationMatrix(matrix);
    if (torso) { torso.quaternion.copy(quat); torso.position.copy(new THREE.Vector3(0,-.91,0).applyQuaternion(quat)); }
    for (let i = 0; i < limbs.length; i++) {
      const a = nodes[i + 2].p, b = nodes[i + 7].p;
      limbs[i].position.copy(a).sub(center);
      limbs[i].quaternion.setFromUnitVectors(DOWN, b.clone().sub(a).normalize());
    }
  }
  function step(dt) {
    age += dt;
    if (sleeping) return;
    accumulator += dt;
    const h = 1/120, count = Math.min(36,Math.floor((accumulator + 1e-9)/h)); accumulator -= count*h;
    for (let k = 0; k < count; k++) {
      for (const n of nodes) {
        const v = n.p.clone().sub(n.prev).multiplyScalar(.997); n.prev.copy(n.p); n.p.add(v); n.p.y -= 18 * h * h;
      }
      for (let iteration = 0; iteration < 9; iteration++) {
        for (const c of constraints) {
          const a = nodes[c.a].p, b = nodes[c.b].p, delta = b.clone().sub(a), len = delta.length();
          if (len > 1e-7) { delta.multiplyScalar((len - c.length) / len * .5); a.add(delta); b.sub(delta); }
        }
        for (const n of nodes) {
          const floor = floorAt(n.p.x,n.p.z,n.prev.y);
          if (n.p.y < floor + n.radius) {
            const vy = n.p.y - n.prev.y, vx = n.p.x - n.prev.x, vz = n.p.z - n.prev.z;
            n.p.y = floor + n.radius; n.prev.y = n.p.y + Math.min(0, vy) * .22;
            n.prev.x = n.p.x - vx * .72; n.prev.z = n.p.z - vz * .72;
          }
          if (!open(n.p.x, n.p.z, n.radius, n.p.y) || Math.abs(n.p.x) > bounds || Math.abs(n.p.z) > bounds) {
            const dx = n.p.x - n.prev.x, dz = n.p.z - n.prev.z;
            n.p.x = n.prev.x; n.p.z = n.prev.z; n.prev.x = n.p.x + dx * .2; n.prev.z = n.p.z + dz * .2;
          }
        }
      }
    }
    const speed = Math.max(...nodes.map(n => n.p.distanceTo(n.prev) * 120));
    quiet = speed < .22 && age > 1 ? quiet + dt : 0;
    sleeping = quiet > 1.2 || age > 18; render();
  }
  render();
  return { id: entity.id, kind: entity.kind, root, nodes, constraints, step, get age() { return age; }, get sleeping() { return sleeping; } };
}

// Procedural instruments: no network, media files, or audio before unlock().
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const TAU = Math.PI * 2;

export function makeAudio() {
  let ctx = null, master, music, effects, engineGain, engineOsc, engineFilter;
  let sirenGain, sirenOsc, noise, muted = false, paused = false, allowed = false;
  let station = -1, step = 0, next = 0, engineLevel = 0, sirenLevel = 0;
  const live = new Set();
  const impactAt = { metal: -1, crash: -1 };
  // Each station has its own original 16-bar progression and melodic vocabulary.
  const stations = [
    { bpm: 104, wave: 'triangle', roots: [45, 41, 48, 43], minor: true,
      tune: [12,null,15,19,null,22,19,15,12,10,null,7,10,15,null,19], color: 2100 },
    { bpm: 126, wave: 'square', roots: [38, 41, 36, 43], minor: true,
      tune: [0,12,null,7,10,null,15,12,7,null,10,19,15,12,null,10], color: 1300 },
    { bpm: 82, wave: 'sine', roots: [48, 45, 41, 43], minor: false,
      tune: [19,null,null,16,14,null,12,null,7,null,12,14,null,16,19,null], color: 3300 },
  ];
  const hz = n => 440 * Math.pow(2, (n - 69) / 12);
  function ramp(node, value, time = .08) {
    if (!ctx || !node) return;
    node.gain.cancelScheduledValues(ctx.currentTime);
    node.gain.setTargetAtTime(value, ctx.currentTime, Math.max(.005, time));
  }
  function clear(group) {
    for (const voice of [...live]) if (!group || voice.group === group) {
      try { voice.source.stop(); } catch (_) { /* already ended */ }
      voice.clean();
    }
  }
  function voice({ freq = 440, endFreq, wave = 'sine', duration = .15,
    gain = .1, at, group = 'effects', noisy = false, cutoff = 5000,
    filterType = 'lowpass', endCutoff, resonance = 1 }) {
    if (!ctx || paused || !allowed || muted || live.size >= 72) return;
    at = at ?? ctx.currentTime;
    const source = noisy ? ctx.createBufferSource() : ctx.createOscillator();
    const envelope = ctx.createGain(), filter = ctx.createBiquadFilter();
    filter.type = filterType; filter.frequency.setValueAtTime(cutoff, at);
    filter.Q.value = resonance;
    if (endCutoff) filter.frequency.exponentialRampToValueAtTime(Math.max(40, endCutoff), at + duration);
    if (noisy) source.buffer = noise;
    else {
      source.type = wave; source.frequency.setValueAtTime(Math.max(20, freq), at);
      if (endFreq) source.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), at + duration);
    }
    envelope.gain.setValueAtTime(0, at);
    envelope.gain.linearRampToValueAtTime(gain, at + .006);
    envelope.gain.exponentialRampToValueAtTime(.0001, at + duration);
    source.connect(filter); filter.connect(envelope);
    envelope.connect(group === 'music' ? music : effects);
    const entry = { source, group, clean() {
      source.onended = null; source.disconnect(); filter.disconnect(); envelope.disconnect(); live.delete(entry);
    } };
    source.onended = () => entry.clean(); live.add(entry);
    source.start(at); source.stop(at + duration + .015);
  }
  function init() {
    if (ctx) return true;
    const Audio = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!Audio) return false;
    try {
      ctx = new Audio(); master = ctx.createGain(); music = ctx.createGain(); effects = ctx.createGain();
      master.gain.value = muted ? 0 : .48; music.gain.value = .52; effects.gain.value = .8;
      const limiter = ctx.createDynamicsCompressor(); limiter.threshold.value = -15;
      limiter.knee.value = 14; limiter.ratio.value = 5;
      music.connect(master); effects.connect(master); master.connect(limiter); limiter.connect(ctx.destination);
      noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
      const data = noise.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
      engineOsc = ctx.createOscillator(); engineOsc.type = 'sawtooth';
      engineFilter = ctx.createBiquadFilter(); engineFilter.type = 'lowpass'; engineFilter.frequency.value = 240;
      engineGain = ctx.createGain(); engineGain.gain.value = 0;
      engineOsc.connect(engineFilter); engineFilter.connect(engineGain); engineGain.connect(effects); engineOsc.start();
      sirenOsc = ctx.createOscillator(); sirenOsc.type = 'sine';
      sirenGain = ctx.createGain(); sirenGain.gain.value = 0;
      sirenOsc.connect(sirenGain); sirenGain.connect(effects); sirenOsc.start();
      return true;
    } catch (_) {
      if (ctx) { try { const p = ctx.close(); if (p?.catch) p.catch(() => {}); } catch (_) {} }
      ctx = null; return false;
    }
  }
  function run() {
    if (!ctx || paused || !allowed) return;
    try { const p = ctx.resume(); if (p?.catch) p.catch(() => {}); } catch (_) {}
    next = ctx.currentTime + .04;
  }
  function sequence(s, index, at) {
    const pos = index % 16, bar = Math.floor(index / 16), root = s.roots[Math.floor(bar / 4) % 4];
    const tick = 60 / s.bpm / 4, third = s.minor ? 3 : 4;
    const note = (n, d, g, wave = s.wave) => voice({ freq: hz(n), duration: d, gain: g, wave, at, group: 'music', cutoff: s.color });
    if (pos === 0) {
      for (const interval of [0, third, 7, 14]) note(root + 12 + interval, tick * (station === 1 ? 3 : 13), .028, station === 2 ? 'triangle' : 'sine');
    }
    if (station === 0 && pos % 4 === 0) note(root + (pos === 12 ? 7 : 0), tick * 2.5, .17, 'sine');
    if (station === 1 && pos % 2 === 0) note(root + (pos % 8 === 6 ? 12 : 0), tick * .8, .12, 'sawtooth');
    if (station === 2 && [0, 6, 10].includes(pos)) note(root - 12 + (pos === 10 ? 7 : 0), tick * 3, .16, 'sine');
    const melody = s.tune[(pos + (bar % 4 === 3 ? 4 : 0)) % 16];
    if (melody !== null && (station !== 2 || bar % 2 === 0)) note(root + 12 + melody, tick * (station === 2 ? 3 : .9), station === 1 ? .038 : .075);
    if (pos % (station === 1 ? 4 : 8) === 0) voice({ freq: 125, endFreq: 38, duration: .17, gain: .22, at, group: 'music' });
    if (pos === 4 || pos === 12) voice({ noisy: true, duration: station === 2 ? .065 : .11, gain: .085, at, cutoff: 2200, group: 'music' });
    if (pos % 2 === (station === 2 ? 1 : 0)) voice({ noisy: true, duration: .026, gain: pos % 4 === 2 ? .025 : .012, at, cutoff: 8500, group: 'music' });
  }
  return {
    unlock() { allowed = true; if (init()) run(); },
    setMuted(value) { muted = !!value; if (muted) clear(); ramp(master, muted ? 0 : .48, .025); },
    sfx(name, speed, volume = 1) {
      if (!ctx || paused || !allowed || muted || ctx.state !== 'running') return;
      const t = ctx.currentTime;
      const tone = (freq, endFreq, duration, gain, wave = 'sine', delay = 0) => voice({ freq, endFreq, duration, gain, wave, at: t + delay });
      // New impacts accept either (name, speed, volume) or (name, {speed, volume}).
      // Rate/voice caps keep repeated collision callbacks from masking the music.
      let impactGain = 1, impactSpeed = .5;
      if (name === 'metal' || name === 'crash') {
        if (speed && typeof speed === 'object') { volume = speed.volume ?? volume; speed = speed.speed; }
        const raw = Number(speed);
        impactSpeed = Number.isFinite(raw) ? clamp(Math.abs(raw) / 40, 0, 1) : .5;
        const level = Number(volume);
        impactGain = clamp(Number.isFinite(level) ? level : 1, 0, 1) * (.4 + .6 * impactSpeed);
        if (!impactGain || live.size > 64 || t - impactAt[name] < (name === 'metal' ? .045 : .1)) return;
        impactAt[name] = t;
      }
      switch (name) {
        case 'metal':
          // A dry fracture followed by inharmonic, falling metallic resonances.
          voice({ noisy: true, duration: .045, gain: .23 * impactGain, cutoff: 5700,
            filterType: 'highpass', resonance: .7 });
          tone(165, 55, .075, .14 * impactGain, 'triangle');
          tone(940, 905, .25, .105 * impactGain);
          tone(1510, 1440, .18, .065 * impactGain, 'sine', .008);
          tone(2470, 2300, .11, .04 * impactGain, 'triangle', .003);
          break;
        case 'crash': {
          const length = .2 + impactSpeed * .24;
          // Resonant sliding noise + descending tire squeal, beneath a low thump.
          voice({ noisy: true, duration: length, gain: .27 * impactGain, cutoff: 2100,
            endCutoff: 650, filterType: 'bandpass', resonance: 2.8 });
          voice({ freq: 830 + impactSpeed * 360, endFreq: 340, wave: 'sawtooth',
            duration: length * .9, gain: .075 * impactGain, cutoff: 1600,
            endCutoff: 600, filterType: 'bandpass', resonance: 1.7, at: t + .012 });
          tone(105 + impactSpeed * 35, 29, .22, .29 * impactGain);
          voice({ noisy: true, duration: .065, gain: .16 * impactGain, cutoff: 800 });
          break;
        }
        case 'shot': voice({ noisy: true, duration: .075, gain: .26, cutoff: 3300 }); tone(140, 45, .08, .2); break;
        case 'boom': voice({ noisy: true, duration: .7, gain: .36, cutoff: 750 }); tone(90, 24, .55, .34); break;
        case 'cash': tone(880, null, .14, .12, 'triangle'); tone(1320, null, .22, .12, 'triangle', .10); tone(1760, null, .25, .09, 'sine', .2); break;
        case 'alert': tone(740, 550, .18, .14, 'square'); tone(740, 550, .18, .14, 'square', .22); break;
        case 'hit': tone(160, 45, .18, .24, 'triangle'); voice({ noisy: true, duration: .08, gain: .15, cutoff: 1700 }); break;
        case 'ok': tone(520, null, .12, .12, 'sine'); tone(780, null, .2, .12, 'sine', .09); break;
        case 'switch': tone(460, 820, .065, .09, 'triangle'); break;
        case 'nitro': voice({ noisy: true, duration: .6, gain: .19, cutoff: 2500 }); tone(140, 700, .5, .09, 'sawtooth'); break;
        default: break;
      }
    },
    update(dt, state = {}) {
      const requested = Number.isInteger(state.radio) && state.radio >= 0 && state.radio < 3 ? state.radio : -1;
      if (requested !== station) { station = requested; step = 0; clear('music'); next = ctx ? ctx.currentTime + .04 : 0; }
      if (!ctx || paused || !allowed || ctx.state !== 'running') return;
      const speed = clamp(Math.abs(Number(state.speed) || 0) / 45, 0, 1);
      engineLevel = state.vehicle ? .025 + speed * .075 : 0;
      sirenLevel = Number(state.stars) > 0 ? .026 + Math.min(5, Number(state.stars)) * .007 : 0;
      ramp(engineGain, muted ? 0 : engineLevel); ramp(sirenGain, muted ? 0 : sirenLevel, .12);
      engineOsc.frequency.setTargetAtTime(38 + speed * 110, ctx.currentTime, .12);
      engineFilter.frequency.setTargetAtTime(180 + speed * 650, ctx.currentTime, .12);
      sirenOsc.frequency.setTargetAtTime(710 + Math.sin(ctx.currentTime * 4.8) * 240, ctx.currentTime, .035);
      if (station < 0 || muted) { next = ctx.currentTime + .04; return; }
      const s = stations[station], tick = 60 / s.bpm / 4;
      if (next < ctx.currentTime) next = ctx.currentTime + .015;
      // Small lookahead; no timers or ever-growing pre-rendered audio buffers.
      for (let budget = 0; next < ctx.currentTime + .12 && budget < 4; budget++) {
        sequence(s, step++, next); next += tick;
      }
    },
    suspend() {
      paused = true; clear(); ramp(engineGain, 0, .01); ramp(sirenGain, 0, .01);
      if (ctx) { try { const p = ctx.suspend(); if (p?.catch) p.catch(() => {}); } catch (_) {} }
    },
    resume() { paused = false; run(); },
  };
}

const mapCache = new WeakMap();
const C = { land: '#172b36', block: '#243e49', edge: '#385661', ocean: '#79bbb9',
  beach: '#c7c5a5', road: '#405a63', major: '#92aaa5', ink: '#0b1924', white: '#ecf4e8', gold: '#eac875', teal: '#8ee6d3' };
function staticMap(world, size, canvas) {
  let sizes = mapCache.get(world);
  if (!sizes) { sizes = new Map(); mapCache.set(world, sizes); }
  if (sizes.has(size)) return sizes.get(size);
  const off = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(size, size) : canvas.ownerDocument.createElement('canvas');
  off.width = off.height = size;
  const g = off.getContext('2d');
  if (!g) return null;
  g.scale(size / 720, size / 720); g.translate(360, 360);
  g.fillStyle = C.land; g.fillRect(-360, -360, 720, 720);
  // Pacific and shore remain on the western edge of the north-up world.
  g.fillStyle = C.ocean; g.fillRect(-360, -360, 176, 720);
  g.fillStyle = C.beach; g.fillRect(-184, -360, 56, 720);
  g.fillStyle = '#ddd4b5'; g.fillRect(-184, -360, 14, 720);
  g.strokeStyle = '#92cbc7'; g.lineWidth = 1.5;
  for (let x = -338; x < -200; x += 23) {
    g.beginPath(); g.moveTo(x,-340); g.bezierCurveTo(x + 13,-110,x - 13,110,x,340); g.stroke();
  }
  // Promenade, beach access and pier use the same footprints as world.js.
  g.fillStyle = C.edge; g.fillRect(-139,-360,10,720);
  g.fillStyle = C.teal; g.fillRect(-138.5,-360,3,720);
  g.fillStyle = C.edge;
  for (const z of [-108,0,108,216]) g.fillRect(-181.5,z-2.5,45,5);
  g.fillStyle = '#847a60'; g.fillRect(-214,44.5,38,5);
  const roads = world.roads || {}, xs = roads.xs || [], zs = roads.zs || [];
  const drawRoad = (x1,z1,x2,z2,width=12) => {
    g.lineCap = 'butt'; g.strokeStyle = C.edge; g.lineWidth = width + 8;
    g.beginPath(); g.moveTo(x1,z1); g.lineTo(x2,z2); g.stroke();
    g.strokeStyle = C.road; g.lineWidth = width; g.stroke();
    g.strokeStyle = C.major; g.lineWidth = .65; g.setLineDash([5,7]); g.stroke(); g.setLineDash([]);
  };
  xs.forEach(x => drawRoad(x,x > 125 ? -125 : -222,x,420));
  zs.forEach(z => drawRoad(-130,z,348,z));
  // Flat airport apron and north/south runway: no fictional rotation.
  g.fillStyle = C.edge; g.fillRect(134,-237,204,158);
  g.fillStyle = '#0d202b'; g.fillRect(240,-234.5,38,155);
  g.strokeStyle = '#d6dfd1'; g.lineWidth = .45; g.setLineDash([6,7]);
  g.beginPath(); g.moveTo(259,-222); g.lineTo(259,-78); g.stroke(); g.setLineDash([]);
  g.fillStyle = '#d6dfd1';
  for (const z of [-222,-90]) for (let x = 244; x < 275; x += 4) g.fillRect(x-.85,z-6,1.7,12);
  g.strokeStyle = C.gold; g.lineWidth = 1;
  g.beginPath(); g.moveTo(222,-201); g.lineTo(222,-129); g.moveTo(192.5,-135); g.lineTo(251.5,-135); g.stroke();
  g.beginPath(); g.arc(200,-154,13,0,TAU); g.fillStyle = C.ink; g.fill();
  g.strokeStyle = C.white; g.lineWidth = .6; g.stroke();
  g.beginPath(); g.moveTo(197,-159); g.lineTo(197,-149); g.moveTo(203,-159); g.lineTo(203,-149); g.moveTo(197,-154); g.lineTo(203,-154); g.stroke();
  for (const solid of world.solids || []) {
    if (!Number.isFinite(solid.x) || !Number.isFinite(solid.z)) continue;
    const w = Math.max(1, solid.w || 1), d = Math.max(1, solid.d || 1);
    g.fillStyle = (solid.h || 0) > 25 ? '#2c4852' : C.block;
    g.fillRect(solid.x - w/2, solid.z - d/2, w, d);
    g.strokeStyle = C.edge; g.lineWidth = .65; g.strokeRect(solid.x-w/2,solid.z-d/2,w,d);
  }
  // Elevated coast highway sits above its collision-support columns.
  drawRoad(-115,202,315,202,14);
  sizes.set(size, off); if (sizes.size > 4) sizes.delete(sizes.keys().next().value);
  return off;
}
function marker(g, kind, x, y, radius = 9) {
  g.save(); g.translate(x,y); g.lineWidth = 1.4;
  g.fillStyle = C.ink; g.strokeStyle = C.teal;
  g.beginPath(); g.arc(0,0,radius,0,TAU); g.fill(); g.stroke();
  g.fillStyle = C.white; g.strokeStyle = C.white;
  const s = radius / 9; g.scale(s,s);
  if (kind === 'bank') {
    g.font = 'bold 11px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('H',0,.5);
  } else if (kind === 'store') {
    g.fillRect(-5,-3,9,3); g.fillRect(2,-3,4,2); g.beginPath(); g.moveTo(-4,0);g.lineTo(-1,0);g.lineTo(1,5);g.lineTo(-2,5);g.closePath();g.fill();
  } else if (kind === 'garage') {
    g.beginPath();g.moveTo(-5,-1);g.lineTo(-3,-4);g.lineTo(3,-4);g.lineTo(5,-1);g.closePath();g.stroke();g.strokeRect(-5,-1,10,4);g.fillRect(-4,3,2,2);g.fillRect(2,3,2,2);
  } else if (kind === 'heli') {
    g.beginPath();g.moveTo(-6,-4);g.lineTo(6,-4);g.moveTo(0,-4);g.lineTo(0,-1);g.stroke();
    g.strokeRect(-3,-1,6,4);g.beginPath();g.moveTo(-4,5);g.lineTo(4,5);g.stroke();
  } else if (kind === 'runway' || kind === 'jet') {
    g.beginPath();g.moveTo(0,-6);g.lineTo(1,-1);g.lineTo(6,2);g.lineTo(6,3);g.lineTo(1,2);g.lineTo(1,5);g.lineTo(3,6);g.lineTo(-3,6);g.lineTo(-1,5);g.lineTo(-1,2);g.lineTo(-6,3);g.lineTo(-6,2);g.lineTo(-1,-1);g.closePath();g.fill();
  } else if (kind === 'boat') {
    g.beginPath();g.moveTo(-6,1);g.lineTo(6,1);g.lineTo(3,5);g.lineTo(-3,5);g.closePath();g.fill();g.beginPath();g.moveTo(0,-6);g.lineTo(0,0);g.lineTo(5,0);g.closePath();g.stroke();
  } else {
    g.font = 'bold 11px sans-serif';g.textAlign = 'center';g.textBaseline = 'middle';g.fillText(kind === 'vault' ? 'V' : '$',0,.5);
  }
  g.restore();
}

/** Full map fills the canvas exactly: x=u*720-360, z=v*720-360. */
export function drawMap(canvas, world, { x = 0, z = 0, yaw = 0, full = false, points = [], target = null, waypoint = null } = {}) {
  if (!canvas || !world) return;
  const g = canvas.getContext('2d'); if (!g) return;
  const width = canvas.width, height = canvas.height; if (!width || !height) return;
  const size = Math.min(width,height), ox = (width-size)/2, oy = (height-size)/2;
  const pixelRatio = width / (canvas.clientWidth || width);
  const unit = Math.max(1, pixelRatio);
  // Match output resolution while bounding memory; four backgrounds per world.
  const background = staticMap(world, Math.min(2048, Math.max(720, Math.ceil(size))), canvas);
  g.clearRect(0,0,width,height); g.save(); g.beginPath();g.rect(ox,oy,size,size);g.clip();
  g.fillStyle = C.ink;g.fillRect(ox,oy,size,size);
  const scale = full ? size/720 : size/210;
  const project = (px,pz) => {
    let dx = full ? px : px-x, dz = full ? pz : pz-z;
    if (!full) { const c=Math.cos(yaw),s=Math.sin(yaw),a=dx;dx=c*a-s*dz;dz=s*a+c*dz; }
    return [ox+size/2+dx*scale,oy+size/2+dz*scale];
  };
  g.save();g.translate(ox+size/2,oy+size/2);g.scale(scale,scale);
  if (!full) { g.rotate(yaw);g.translate(-x,-z); }
  if (background) g.drawImage(background,-360,-360,720,720);g.restore();
  const radius = full ? Math.max(8*unit,size/85) : 8*unit;
  const labels = { bank:'銀行',store:'武器店',garage:'車庫',vault:'金庫',bag:'現金',runway:'跑道',boat:'船隻',heli:'直升機',jet:'噴射機' };
  const locations = { ...(world.markers || {}), runway:{x:259,z:-157}, boat:{x:-198,z:33}, heli:{x:200,z:-154}, jet:{x:230,z:-165} };
  const labelQueue = [], occupied = [];
  const reserve = (px,py,r) => occupied.push({left:px-r-2*unit,right:px+r+2*unit,top:py-r-2*unit,bottom:py+r+2*unit});
  for (const p of [{x,z},target,waypoint]) {
    if (p && Number.isFinite(p.x) && Number.isFinite(p.z)) { const [px,py]=project(p.x,p.z); reserve(px,py,12*unit); }
  }
  for (const [kind,p] of Object.entries(locations)) {
    if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.z)) continue;
    // Interior objectives are useful only while they are the current target.
    if ((kind === 'vault' || kind === 'bag') && !(target && Number.isFinite(target.x) && Number.isFinite(target.z) && Math.hypot(target.x-p.x,target.z-p.z)<1)) continue;
    const [px,py] = project(p.x,p.z);
    if (px<ox-radius || py<oy-radius || px>ox+size+radius || py>oy+size+radius) continue;
    marker(g,kind,px,py,radius);
    reserve(px,py,radius);
    if (full) {
      labelQueue.push({text:labels[kind] || kind,px,py,r:radius,color:C.white,fontSize:Math.max(11*unit,size/55)});
    }
  }
  for (const p of points || []) {
    if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.z)) continue;
    const [px,py]=project(p.x,p.z), r=(p.kind==='cash'?3:2.7)*unit;
    g.fillStyle = p.kind==='cop'?'#8abfff':p.kind==='guard'?'#fa8a7e':p.kind==='cash'?C.gold:'#d2ded9';
    g.strokeStyle=C.ink;g.lineWidth=1.4*unit;
    g.beginPath(); if(p.kind==='cash') {g.moveTo(px,py-r-1);g.lineTo(px+r+1,py);g.lineTo(px,py+r+1);g.lineTo(px-r-1,py);g.closePath();} else g.arc(px,py,r,0,TAU);g.fill();g.stroke();
  }
  for (const [p,color,isTarget] of [[waypoint,C.teal,false],[target,'#ffb07d',true]]) {
    if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.z)) continue;
    const [rawX,rawY]=project(p.x,p.z), margin=12*unit;
    const px=full?rawX:clamp(rawX,ox+margin,ox+size-margin),py=full?rawY:clamp(rawY,oy+margin,oy+size-margin);
    const r=(isTarget?8:6)*unit;g.strokeStyle=C.ink;g.lineWidth=4*unit;g.beginPath();g.arc(px,py,r,0,TAU);g.stroke();g.strokeStyle=color;g.lineWidth=2*unit;g.stroke();
    g.beginPath();g.moveTo(px-r-3*unit,py);g.lineTo(px+r+3*unit,py);g.moveTo(px,py-r-3*unit);g.lineTo(px,py+r+3*unit);g.stroke();
    if (full) labelQueue.unshift({text:isTarget?'目標':'導航點',px,py,r:r+3*unit,color,fontSize:11*unit});
  }
  // Measured label boxes avoid other text and icons, including crowded aircraft.
  // At very small sizes omit a label rather than stacking unreadable lettering.
  for (const label of labelQueue) {
    const {text,px,py,r,color,fontSize}=label;
    g.font=`600 ${fontSize}px sans-serif`;g.textAlign='center';g.textBaseline='top';
    const w=g.measureText(text).width+6*unit,h=fontSize+6*unit,gap=5*unit;
    const candidates=[[px,py+r+gap],[px,py-r-gap-h],[px+r+gap+w/2,py-h/2],[px-r-gap-w/2,py-h/2]];
    for (let row=1;row<=4;row++) candidates.push([px,py+r+gap+row*(h+gap)],[px,py-r-gap-h-row*(h+gap)]);
    for (const [cx,top] of candidates) {
      const box={left:cx-w/2,right:cx+w/2,top,bottom:top+h};
      if (box.left<ox+4*unit || box.right>ox+size-4*unit || box.top<oy+26*unit || box.bottom>oy+size-4*unit) continue;
      if (occupied.some(b => box.left<b.right && box.right>b.left && box.top<b.bottom && box.bottom>b.top)) continue;
      occupied.push(box);g.lineWidth=3*unit;g.strokeStyle=C.ink;g.fillStyle=color;
      g.strokeText(text,cx,top+3*unit);g.fillText(text,cx,top+3*unit);break;
    }
  }
  const [playerX,playerY]=project(x,z);
  g.save();g.translate(playerX,playerY);g.rotate(full?-yaw:0);
  // Local forward is -Z; positive yaw faces -X, hence -yaw on north-up map.
  const pr=(full?8:7)*unit;g.beginPath();g.moveTo(0,-pr*1.35);g.lineTo(pr*.8,pr);g.lineTo(0,pr*.52);g.lineTo(-pr*.8,pr);g.closePath();
  g.fillStyle=C.white;g.strokeStyle=C.ink;g.lineWidth=2.3*unit;g.fill();g.stroke();g.restore();
  if(full) {
    g.save();g.fillStyle='#b7d1cf';g.font=`600 ${Math.max(12*unit,size/45)}px sans-serif`;g.textAlign='center';
    const [px,py]=project(-304,-80);g.translate(px,py);g.rotate(-Math.PI/2);g.fillText('太平洋  /  PACIFIC',0,0);g.restore();
    g.font=`600 ${11*unit}px sans-serif`;g.fillStyle=C.white;g.textAlign='right';g.fillText('北 N ↑',ox+size-12*unit,oy+20*unit);
  } else {
    // North rotates around the player instead of incorrectly staying at the top.
    const nx=Math.sin(yaw),ny=-Math.cos(yaw),r=size*.40;
    g.font=`bold ${10*unit}px sans-serif`;g.textAlign='center';g.textBaseline='middle';g.strokeStyle=C.ink;g.lineWidth=3*unit;g.fillStyle=C.gold;
    g.strokeText('N',ox+size/2+nx*r,oy+size/2+ny*r);g.fillText('N',ox+size/2+nx*r,oy+size/2+ny*r);
  }
  g.restore();g.strokeStyle='#6a9597';g.lineWidth=2*unit;g.strokeRect(ox+unit,oy+unit,size-2*unit,size-2*unit);
}

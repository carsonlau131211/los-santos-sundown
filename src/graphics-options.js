// Shared by graphics, preferences and UI. Values are requests, not GPU guarantees.
export const PRESETS = Object.freeze({
  low: Object.freeze({ preset: 'low', radius: 1, shadow: 0, bloom: false, bloomStrength: .25, aa: 'off', pixelRatio: .75, reflections: false, water: false, monitor: false }),
  medium: Object.freeze({ preset: 'medium', radius: 2, shadow: 512, bloom: false, bloomStrength: .25, aa: 'fxaa', pixelRatio: .75, reflections: true, water: true, monitor: false }),
  high: Object.freeze({ preset: 'high', radius: 3, shadow: 1024, bloom: true, bloomStrength: .25, aa: 'fxaa', pixelRatio: 1, reflections: true, water: true, monitor: false }),
  ultra: Object.freeze({ preset: 'ultra', radius: 5, shadow: 4096, bloom: true, bloomStrength: .35, aa: 'smaa', pixelRatio: 1.5, reflections: true, water: true, monitor: false }),
});
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const presetId = id => typeof id === 'string' && own(PRESETS, id) ? id : 'high';
const finite = value => (typeof value === 'number' || typeof value === 'string' && value.trim() !== '') && Number.isFinite(Number(value));
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
const closest = (value, choices, fallback) => finite(value) ? choices.reduce((a, b) => Math.abs(b - Number(value)) < Math.abs(a - Number(value)) ? b : a) : fallback;
const boolean = (value, fallback) => value === true || value === 1 || value === 'true' ? true : value === false || value === 0 || value === 'false' ? false : fallback;
export function presetOptions(id) { return { ...PRESETS[presetId(id)] }; }
export function normalizeOptions(raw) {
  if (typeof raw === 'string') return presetOptions(raw);
  const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const base = presetOptions(source.preset ?? source.quality);
  return {
    preset: base.preset,
    radius: finite(source.radius) ? clamp(Math.round(Number(source.radius)), 1, 5) : base.radius,
    shadow: closest(source.shadow, [0, 512, 1024, 2048, 4096], base.shadow),
    bloom: boolean(source.bloom, base.bloom),
    bloomStrength: finite(source.bloomStrength) ? Math.round(clamp(Number(source.bloomStrength), 0, 2) * 20) / 20 : base.bloomStrength,
    aa: ['off', 'fxaa', 'smaa'].includes(source.aa) ? source.aa : base.aa,
    pixelRatio: closest(source.pixelRatio, [.75, 1, 1.5], base.pixelRatio),
    reflections: boolean(source.reflections, base.reflections),
    water: boolean(source.water, base.water),
    monitor: boolean(source.monitor, base.monitor),
  };
}

// Explicit effective limits prevent native-DPR supersampling from exhausting VRAM.
export const RESOLUTION_LIMITS = Object.freeze({ desktop: Object.freeze({ maxDPR: 2, maxPixels: 8294400, maxDimension: 4096 }), touch: Object.freeze({ maxDPR: 1.5, maxPixels: 3686400, maxDimension: 2560 }) });
export function effectiveResolution(width, height, nativeDPR, multiplier, { touch = false, maxTextureSize = 4096 } = {}) {
  width = finite(width) ? Math.max(1, Math.floor(Number(width))) : 1;
  height = finite(height) ? Math.max(1, Math.floor(Number(height))) : 1;
  nativeDPR = finite(nativeDPR) && Number(nativeDPR) > 0 ? Number(nativeDPR) : 1;
  multiplier = closest(multiplier, [.75, 1, 1.5], 1);
  const limits = RESOLUTION_LIMITS[touch ? 'touch' : 'desktop'];
  const maxDimension = Math.min(limits.maxDimension, Math.max(1, finite(maxTextureSize) ? Number(maxTextureSize) : 4096));
  const requestedDPR = nativeDPR * multiplier;
  const pixelRatio = Math.min(requestedDPR, limits.maxDPR, Math.sqrt(limits.maxPixels / width / height), maxDimension / width, maxDimension / height);
  return { pixelRatio, requestedDPR, nativeDPR, multiplier, width: Math.max(1, Math.floor(width * pixelRatio)), height: Math.max(1, Math.floor(height * pixelRatio)), capped: pixelRatio < requestedDPR, limits: { ...limits, maxDimension } };
}

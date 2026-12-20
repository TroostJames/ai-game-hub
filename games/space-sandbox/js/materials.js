// Materials + packed colour helpers. Colours are Uint32 little-endian ABGR
// (bytes in memory: R,G,B,A) so a Uint32Array can be uploaded as RGBA8 directly.

export const EMPTY = 0, ROCK = 1, ICE = 2, METAL = 3, PLASMA = 4;
export const DENSITY = new Float32Array([0, 1, 0.6, 2.5, 1.5]);
export const MAT_NAMES = ['Empty', 'Rock', 'Ice', 'Metal', 'Plasma'];
export const CANNON_MATS = [ROCK, ICE, METAL, PLASMA];
/** Alpha used to flag emissive (glowing) cells in body textures. */
export const EMISSIVE_ALPHA = 254;

export function rgba(r, g, b, a = 255) {
  r = r < 0 ? 0 : r > 255 ? 255 : r | 0;
  g = g < 0 ? 0 : g > 255 ? 255 : g | 0;
  b = b < 0 ? 0 : b > 255 ? 255 : b | 0;
  return ((a << 24) | (b << 16) | (g << 8) | r) >>> 0;
}
export const cR = (c) => c & 255;
export const cG = (c) => (c >>> 8) & 255;
export const cB = (c) => (c >>> 16) & 255;
export const cA = (c) => c >>> 24;
export function withAlpha(c, a) { return ((c & 0x00ffffff) | (a << 24)) >>> 0; }
export function scaleRGB(c, f) { return rgba(cR(c) * f, cG(c) * f, cB(c) * f, cA(c)); }
export function lerpRGB(c1, c2, t) {
  return rgba(cR(c1) + (cR(c2) - cR(c1)) * t, cG(c1) + (cG(c2) - cG(c1)) * t, cB(c1) + (cB(c2) - cB(c1)) * t, cA(c1));
}
function lerp3(a, b, t) { return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]; }
export function ramp(stops, t) { // stops: [[t, [r,g,b]], ...]
  if (t <= stops[0][0]) return stops[0][1];
  for (let i = 1; i < stops.length; i++) {
    if (t <= stops[i][0]) {
      const a = stops[i - 1], b = stops[i];
      return lerp3(a[1], b[1], (t - a[0]) / (b[0] - a[0]));
    }
  }
  return stops[stops.length - 1][1];
}

const BASE = [
  null,
  [[122, 108, 96], [96, 88, 82], [146, 124, 100], [110, 96, 80]],
  [[205, 228, 248], [172, 206, 236], [226, 240, 255], [150, 190, 225]],
  [[156, 160, 170], [124, 128, 140], [180, 172, 160], [140, 150, 165]],
  [[255, 196, 96], [255, 150, 60], [255, 232, 160], [255, 120, 50]],
];

/** Base colour for a material with variation h in [0,1). */
export function matColor(mat, h) {
  const set = BASE[mat] || BASE[1];
  const c = set[Math.floor(h * set.length) % set.length];
  const f = 0.9 + 0.2 * ((h * 7.31) % 1);
  return rgba(c[0] * f, c[1] * f, c[2] * f, mat === PLASMA ? EMISSIVE_ALPHA : 255);
}

const HOT_STOPS = [
  [0, [70, 26, 18]], [0.25, [170, 44, 18]], [0.5, [255, 120, 30]],
  [0.75, [255, 210, 110]], [0.92, [255, 245, 210]], [1, [225, 240, 255]],
];
/** Hot plasma colour LUT, alpha 0 => additive in the GL particle shader. */
export const HOT_LUT = new Uint32Array(256);
for (let i = 0; i < 256; i++) { const c = ramp(HOT_STOPS, i / 255); HOT_LUT[i] = rgba(c[0], c[1], c[2], 0); }
export function hotColor(t, a = 0) {
  const c = HOT_LUT[t <= 0 ? 0 : t >= 1 ? 255 : (t * 255) | 0];
  return withAlpha(c, a);
}
/** Cooled-plasma rock colours (dark basalt / slag). */
export const COOL_LUT = new Uint32Array(16);
for (let i = 0; i < 16; i++) {
  const t = i / 15;
  COOL_LUT[i] = rgba(70 + 40 * t + (i % 3) * 8, 58 + 26 * t, 54 + 20 * t + (i % 2) * 10, 255);
}

const STAR_PAL = [ // hue 0 red dwarf -> 1 blue giant: [core, mid, edge]
  [[255, 236, 200], [255, 150, 70], [220, 70, 30]],
  [[255, 250, 230], [255, 205, 110], [255, 130, 40]],
  [[255, 255, 245], [255, 236, 170], [255, 175, 80]],
  [[245, 250, 255], [190, 215, 255], [120, 160, 255]],
];
export function starPalette(hue) {
  const f = Math.max(0, Math.min(0.999, hue)) * (STAR_PAL.length - 1);
  const i = Math.floor(f), t = f - i;
  const a = STAR_PAL[i], b = STAR_PAL[Math.min(i + 1, STAR_PAL.length - 1)];
  return [lerp3(a[0], b[0], t), lerp3(a[1], b[1], t), lerp3(a[2], b[2], t)];
}
/** Star cell colour; rn = normalised radius 0..1, n = noise 0..1. */
export function starColor(pal, rn, n) {
  const t = Math.min(1, Math.max(0, rn * rn * 0.9 + (n - 0.5) * 0.25));
  const c = t < 0.5 ? lerp3(pal[0], pal[1], t * 2) : lerp3(pal[1], pal[2], (t - 0.5) * 2);
  const f = 0.9 + 0.2 * n;
  return rgba(c[0] * f, c[1] * f, c[2] * f, EMISSIVE_ALPHA);
}

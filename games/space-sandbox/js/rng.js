// Seeded hash RNG + value noise helpers (deterministic, allocation free).

export function hash32(n) {
  n |= 0;
  n = Math.imul(n ^ (n >>> 16), 0x7feb352d);
  n = Math.imul(n ^ (n >>> 15), 0x846ca68b);
  return (n ^ (n >>> 16)) >>> 0;
}

export function hash3(x, y, s) {
  return hash32(Math.imul(x | 0, 0x1f1f1f1f) ^ hash32(Math.imul(y | 0, 0x2c1b3c6d) ^ hash32(s | 0)));
}

/** Uniform float in [0,1) from integer lattice coords + seed. */
export function rand3(x, y, s) { return hash3(x, y, s) / 4294967296; }

export class RNG {
  constructor(seed) { this.s = (seed >>> 0) || 0x9e3779b9; }
  next() { // mulberry32
    let t = (this.s = (this.s + 0x6d2b79f5) | 0);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  range(a, b) { return a + (b - a) * this.next(); }
  int(a, b) { return a + Math.floor(this.next() * (b - a + 1)); }
  chance(p) { return this.next() < p; }
  pick(arr) { return arr[Math.floor(this.next() * arr.length)]; }
  gauss() { let u = 0, v = 0; while (u === 0) u = this.next(); v = this.next(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(6.283185307 * v); }
}

export function vnoise(x, y, s) {
  const xi = Math.floor(x), yi = Math.floor(y);
  let fx = x - xi, fy = y - yi;
  fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy);
  const a = rand3(xi, yi, s), b = rand3(xi + 1, yi, s), c = rand3(xi, yi + 1, s), d = rand3(xi + 1, yi + 1, s);
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
}

export function fbm(x, y, s, oct = 4) {
  let v = 0, amp = 0.5, f = 1, norm = 0;
  for (let i = 0; i < oct; i++) {
    v += amp * vnoise(x * f, y * f, s + i * 1013);
    norm += amp; amp *= 0.5; f *= 2.03;
  }
  return v / norm;
}

/** Periodic value noise (period p lattice cells) for tileable textures. */
export function vnoiseP(x, y, s, p) {
  const xi = Math.floor(x), yi = Math.floor(y);
  let fx = x - xi, fy = y - yi;
  fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy);
  const x0 = ((xi % p) + p) % p, y0 = ((yi % p) + p) % p, x1 = (x0 + 1) % p, y1 = (y0 + 1) % p;
  const a = rand3(x0, y0, s), b = rand3(x1, y0, s), c = rand3(x0, y1, s), d = rand3(x1, y1, s);
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
}

export function fbmP(x, y, s, oct, p) {
  let v = 0, amp = 0.5, f = 1, norm = 0;
  for (let i = 0; i < oct; i++) {
    v += amp * vnoiseP(x * f, y * f, s + i * 1013, p * f);
    norm += amp; amp *= 0.5; f *= 2;
  }
  return v / norm;
}

// Procedural content: planets, asteroids, stars, black holes, sectors.
import { Body } from './body.js';
import { RNG, rand3, vnoise, fbm, hash3 } from './rng.js';
import { ROCK, ICE, METAL, PLASMA, EMISSIVE_ALPHA, rgba, ramp, starPalette, starColor, matColor } from './materials.js';

export const G = 8;
export const SECTOR = 6000;
export const PLANET_TYPES = ['terran', 'desert', 'rocky', 'ice', 'lava', 'banded'];

const PAL = {
  terran: { ocean: [[12, 40, 110], [24, 78, 160], [40, 120, 190]], land: [[60, 128, 62], [104, 140, 66], [160, 146, 96], [120, 104, 84]], atmo: [90, 160, 255] },
  desert: { a: [[150, 86, 44], [196, 132, 70], [226, 176, 110], [176, 104, 60], [240, 206, 150]], atmo: [255, 180, 110] },
  rocky: { a: [[70, 66, 64], [104, 98, 92], [138, 130, 120], [92, 84, 80]], atmo: null },
  ice: { a: [[150, 190, 225], [196, 222, 244], [235, 245, 255], [120, 160, 210]], atmo: [170, 220, 255] },
  lava: { a: [[34, 26, 26], [56, 40, 36], [78, 54, 44], [44, 32, 30]], atmo: [255, 110, 40] },
  banded: { a: [[196, 150, 200], [120, 90, 170], [230, 200, 220], [90, 70, 140], [240, 170, 150]], atmo: [200, 150, 255] },
};

function tint(c, t, amt) { return [c[0] + (t[0] - c[0]) * amt, c[1] + (t[1] - c[1]) * amt, c[2] + (t[2] - c[2]) * amt]; }

/** Layered planet: metal core, rock mantle, coloured crust. */
export function makePlanet(rng, R, type, opts = {}) {
  const size = Math.ceil(R * 2 + 6);
  const b = new Body(size, size);
  const c = size / 2;
  const s = rng.int(1, 1e9);
  const pal = PAL[type] || PAL.rocky;
  const tintCol = [rng.range(40, 255), rng.range(40, 255), rng.range(40, 255)];
  const tintAmt = rng.range(0.0, 0.22);
  const icyWorld = type === 'ice' || !!opts.icy;
  const bandF = rng.range(5, 11);
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      const dx = i + 0.5 - c, dy = j + 0.5 - c;
      const d = Math.sqrt(dx * dx + dy * dy);
      const edge = R * (1 + 0.035 * (vnoise(dx * 0.12 + 50, dy * 0.12 + 50, s) - 0.5));
      if (d > edge) continue;
      const rn = d / R;
      const nx = dx / R, ny = dy / R;
      const n = fbm(nx * 2.4 + 10, ny * 2.4 + 10, s, 4);
      let col, mat = rn < 0.32 ? METAL : ROCK;
      if (type === 'terran') {
        if (n < 0.52) col = ramp([[0, pal.ocean[0]], [0.4, pal.ocean[1]], [0.52, pal.ocean[2]]], n);
        else col = ramp([[0.52, pal.land[0]], [0.6, pal.land[1]], [0.68, pal.land[2]], [0.8, pal.land[3]]], n);
        const cap = Math.abs(ny) - (0.72 - (n - 0.5) * 0.4);
        if (cap > 0) { col = [232, 240, 250]; if (rn > 0.5) mat = ICE; }
        if (n >= 0.52 && fbm(nx * 6 + 3, ny * 6, s + 7, 2) > 0.66) col = tint(col, [245, 248, 255], 0.55); // clouds-ish
      } else if (type === 'banded') {
        const band = 0.5 + 0.5 * Math.sin(ny * bandF + (n - 0.5) * 5);
        col = ramp([[0, pal.a[0]], [0.3, pal.a[1]], [0.55, pal.a[2]], [0.8, pal.a[3]], [1, pal.a[4]]], band);
        if (rn > 0.4) mat = ICE;
      } else if (type === 'lava') {
        const k = fbm(nx * 3 + 4, ny * 3 + 4, s + 3, 3);
        col = ramp([[0, pal.a[0]], [0.5, pal.a[2]], [1, pal.a[1]]], n);
        if (Math.abs(k - 0.5) < 0.035 || (n > 0.66 && rn > 0.5)) { mat = PLASMA; col = ramp([[0, [255, 90, 20]], [1, [255, 200, 90]]], rand3(i, j, s)); }
      } else {
        const a = pal.a;
        col = ramp([[0, a[0]], [0.35, a[1]], [0.6, a[2]], [1, a[3]]], n);
        if (type === 'rocky' || type === 'desert') { // craters / dunes
          const cr = vnoise(nx * 7 + 9, ny * 7 + 9, s + 5);
          if (cr > 0.72) col = tint(col, [30, 26, 24], 0.35);
        }
        if (icyWorld && rn > 0.45) mat = ICE;
      }
      if (type !== 'lava' || mat !== PLASMA) col = tint(col, tintCol, tintAmt);
      const f = (0.93 + 0.14 * rand3(i, j, s)) * (0.8 + 0.2 * Math.sqrt(Math.max(0, 1 - rn * rn)));
      const idx = j * size + i;
      b.mat[idx] = mat;
      b.col[idx] = rgba(col[0] * f, col[1] * f, col[2] * f, mat === PLASMA ? EMISSIVE_ALPHA : 255);
    }
  }
  b.recompute(false);
  if (pal.atmo && R > 24) b.atmo = tint(pal.atmo, tintCol, tintAmt);
  b.name = type;
  return b;
}

/** Lumpy asteroid with angular-noise outline. */
export function makeAsteroid(rng, R) {
  const size = Math.ceil(R * 2.8 + 6);
  const b = new Body(size, size);
  const c = size / 2, s = rng.int(1, 1e9);
  const kind = rng.next();
  const base = kind < 0.68 ? [[96, 86, 78], [128, 116, 102], [84, 78, 74]] : kind < 0.84 ? [[150, 180, 205], [190, 215, 235], [120, 150, 180]] : [[120, 120, 128], [150, 146, 140], [96, 98, 110]];
  const mainMat = kind < 0.68 ? ROCK : kind < 0.84 ? ICE : METAL;
  const lump = rng.range(0.25, 0.45);
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      const dx = i + 0.5 - c, dy = j + 0.5 - c;
      const d = Math.sqrt(dx * dx + dy * dy);
      const a = Math.atan2(dy, dx);
      const edge = R * (1 - lump * 0.5 + lump * fbm(Math.cos(a) * 1.3 + 5, Math.sin(a) * 1.3 + 5, s, 3) + 0.08 * (vnoise(dx * 0.4, dy * 0.4, s + 1) - 0.5));
      if (d > edge) continue;
      const n = fbm(dx / R * 2 + 3, dy / R * 2 + 3, s + 2, 3);
      let col = ramp([[0, base[2]], [0.5, base[0]], [1, base[1]]], n);
      let mat = mainMat;
      if (mainMat === ROCK && rand3(i, j, s + 9) < 0.06) { mat = METAL; col = [150, 140, 120]; }
      if (vnoise(dx * 0.35 + 7, dy * 0.35 + 7, s + 4) > 0.74) col = tint(col, [40, 36, 34], 0.35);
      const f = (0.9 + 0.2 * rand3(i, j, s)) * (0.78 + 0.22 * Math.max(0, 1 - d / edge));
      b.mat[j * size + i] = mat;
      b.col[j * size + i] = rgba(col[0] * f, col[1] * f, col[2] * f, 255);
    }
  }
  b.recompute(true);
  if (b.cells === 0) { b.setCell(Math.floor(c), Math.floor(c), ROCK, matColor(ROCK, 0.3)); b.recompute(false); }
  b.name = 'asteroid';
  return b;
}

export function makeStar(rng, R, hue) {
  const size = Math.ceil(R * 2 + 6);
  const b = new Body(size, size);
  const c = size / 2, s = rng.int(1, 1e9);
  const pal = starPalette(hue);
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      const dx = i + 0.5 - c, dy = j + 0.5 - c;
      const d2 = dx * dx + dy * dy;
      if (d2 > R * R) continue;
      const rn = Math.sqrt(d2) / R;
      const n = vnoise(dx * 0.09 + 3, dy * 0.09 + 3, s) * 0.7 + rand3(i, j, s) * 0.3;
      b.mat[j * size + i] = PLASMA;
      b.col[j * size + i] = starColor(pal, rn, n);
    }
  }
  b.recompute(false);
  b.isStar = true;
  setStarLook(b, hue);
  b.name = 'star';
  return b;
}

export function setStarLook(b, hue) {
  b.starHue = hue;
  b.starPal = starPalette(hue);
  const m = b.starPal[1];
  b.glow = [m[0] / 255, m[1] / 255, m[2] / 255];
}

export function bhHorizon(mass) { return Math.max(8, 0.06 * Math.sqrt(mass)); }

export function makeBlackHole(mass) {
  const b = new Body(1, 1);
  b.isBlackHole = true;
  b.mass = mass; b.cells = 0; b.I = mass;
  b.horizon = bhHorizon(mass);
  b.radius = b.horizon * 2.6;
  b.cx = 0.5; b.cy = 0.5;
  b.name = 'black hole';
  return b;
}

function orbitVel(M, r) { return Math.sqrt(G * M / Math.max(1, r)); }

function place(b, x, y, vx, vy, omega) { b.x = x; b.y = y; b.vx = vx; b.vy = vy; b.omega = omega; b.angle = 0; b.updateTrig(); return b; }

function addRing(world, host, rIn, rOut, count, rng, colA, colB) {
  for (let k = 0; k < count; k++) {
    const r = rIn + (rOut - rIn) * Math.sqrt(rng.next());
    const a = rng.next() * Math.PI * 2;
    const v = orbitVel(host.mass, r);
    const t = rng.next();
    const c = rgba(colA[0] + (colB[0] - colA[0]) * t, colA[1] + (colB[1] - colA[1]) * t, colA[2] + (colB[2] - colA[2]) * t, 255);
    world.p.add(host.x + Math.cos(a) * r, host.y + Math.sin(a) * r,
      host.vx - Math.sin(a) * v, host.vy + Math.cos(a) * v, t < 0.6 ? ICE : ROCK, c, 0);
  }
}

function belt(world, star, out, rng, rMid, width, count) {
  for (let k = 0; k < count; k++) {
    const r = rMid + (rng.next() - 0.5) * width;
    const a = rng.next() * Math.PI * 2;
    const ast = makeAsteroid(rng, rng.range(3, 10));
    const v = orbitVel(star.mass, r);
    place(ast, star.x + Math.cos(a) * r, star.y + Math.sin(a) * r, star.vx - Math.sin(a) * v, star.vy + Math.cos(a) * v, rng.range(-0.5, 0.5));
    out.push(ast);
  }
}

function starSystem(world, cx, cy, rng, out, home) {
  const starR = home ? 250 : rng.range(180, 320);
  const hue = home ? 0.55 : Math.min(1, Math.max(0, rng.next() * rng.next() * 1.3 + rng.range(0, 0.3)));
  const star = place(makeStar(rng, starR, hue), cx, cy, 0, 0, 0.02);
  out.push(star);
  if (home) {
    const plan = [
      { r: 1500, a: 0, R: 95, type: 'terran', ring: true, moon: 22 },
      { r: 2450, a: 2.3, R: 58, type: 'desert' },
      { r: 3900, a: 4.1, R: 80, type: 'banded', moon: 16 },
      { r: 5200, a: 1.2, R: 44, type: 'ice' },
    ];
    for (const p of plan) {
      const pl = makePlanet(rng, p.R, p.type);
      const v = orbitVel(star.mass, p.r);
      place(pl, cx + Math.cos(p.a) * p.r, cy + Math.sin(p.a) * p.r, -Math.sin(p.a) * v, Math.cos(p.a) * v, 0.05);
      out.push(pl);
      if (p.moon) {
        const md = p.R * 4 + 40, ma = p.a + 2.2;
        const moon = makePlanet(rng, p.moon, 'rocky');
        const mv = orbitVel(pl.mass, md);
        place(moon, pl.x + Math.cos(ma) * md, pl.y + Math.sin(ma) * md, pl.vx - Math.sin(ma) * mv, pl.vy + Math.cos(ma) * mv, 0.1);
        out.push(moon);
      }
      if (p.ring) addRing(world, pl, p.R * 1.5, p.R * 2.3, Math.round(1800 * world.densityScale), rng, [200, 190, 170], [150, 175, 210]);
    }
    belt(world, star, out, rng, 3200, 260, 36);
    return;
  }
  const nPl = rng.int(1, 4);
  let orbit = starR * 4 + rng.range(300, 700);
  let beltDone = false;
  for (let k = 0; k < nPl; k++) {
    const R = rng.range(30, 110);
    const far = orbit > 2600;
    let type = rng.pick(PLANET_TYPES);
    if (far && rng.chance(0.6)) type = rng.chance(0.5) ? 'ice' : 'banded';
    if (!far && type === 'ice') type = 'lava';
    const pl = makePlanet(rng, R, type, { icy: far });
    const a = rng.next() * Math.PI * 2, v = orbitVel(star.mass, orbit);
    place(pl, cx + Math.cos(a) * orbit, cy + Math.sin(a) * orbit, -Math.sin(a) * v, Math.cos(a) * v, rng.range(-0.1, 0.1));
    out.push(pl);
    if (R > 55 && rng.chance(0.55)) {
      const md = R * 3 + rng.range(40, 140), ma = rng.next() * 6.283;
      const moon = makePlanet(rng, rng.range(8, 20), rng.chance(0.5) ? 'rocky' : 'ice');
      const mv = orbitVel(pl.mass, md);
      place(moon, pl.x + Math.cos(ma) * md, pl.y + Math.sin(ma) * md, pl.vx - Math.sin(ma) * mv, pl.vy + Math.cos(ma) * mv, 0.1);
      out.push(moon);
    }
    if (R > 70 && rng.chance(0.35)) addRing(world, pl, R * 1.5, R * 2.2, Math.round(900 * world.densityScale), rng, [190, 180, 160], [140, 160, 200]);
    const gap = rng.range(700, 1200) + R * 2;
    if (!beltDone && rng.chance(0.45)) { belt(world, star, out, rng, orbit + gap * 0.5, 200, rng.int(20, 45)); beltDone = true; }
    orbit += gap;
  }
}

function asteroidField(world, cx, cy, rng, out) {
  const n = rng.int(10, 30);
  const dvx = rng.range(-12, 12), dvy = rng.range(-12, 12);
  const spread = rng.range(900, 1900);
  for (let k = 0; k < n; k++) {
    const r = spread * Math.sqrt(rng.next()), a = rng.next() * 6.283;
    const R = rng.next() < 0.15 ? rng.range(15, 25) : rng.range(4, 14);
    const ast = makeAsteroid(rng, R);
    place(ast, cx + Math.cos(a) * r, cy + Math.sin(a) * r, dvx + rng.range(-10, 10), dvy + rng.range(-10, 10), rng.range(-0.6, 0.6));
    out.push(ast);
  }
}

function nebula(world, cx, cy, rng) {
  const n = Math.round(1500 * world.densityScale);
  const R = rng.range(450, 850);
  const hueA = [rng.range(120, 255), rng.range(60, 200), rng.range(120, 255)];
  const hueB = [rng.range(60, 200), rng.range(90, 220), rng.range(150, 255)];
  const spin = rng.range(-0.03, 0.03);
  const blobs = rng.int(1, 3);
  for (let k = 0; k < n; k++) {
    const bi = k % blobs;
    const bx = cx + (bi === 0 ? 0 : Math.cos(bi * 2.4) * R * 0.9), by = cy + (bi === 0 ? 0 : Math.sin(bi * 2.4) * R * 0.9);
    const rr = Math.abs(rng.gauss()) * R * 0.45, a = rng.next() * 6.283;
    const x = bx + Math.cos(a) * rr, y = by + Math.sin(a) * rr;
    const t = rng.next();
    const c = rgba(hueA[0] + (hueB[0] - hueA[0]) * t, hueA[1] + (hueB[1] - hueA[1]) * t, hueA[2] + (hueB[2] - hueA[2]) * t, 255);
    world.p.add(x, y, -(y - cy) * spin + rng.range(-3, 3), (x - cx) * spin + rng.range(-3, 3), t < 0.5 ? ICE : ROCK, c, 0);
  }
}

/** Populate one sector; returns the bodies created (already added to the world by caller). */
export function generateSector(world, sx, sy) {
  const rng = new RNG(hash3(sx, sy, world.seed));
  const out = [];
  const cx = sx * SECTOR, cy = sy * SECTOR;
  if (sx === 0 && sy === 0) { starSystem(world, 0, 0, rng, out, true); return out; }
  const roll = rng.next();
  const jx = rng.range(-900, 900), jy = rng.range(-900, 900);
  if (roll < 0.12) starSystem(world, cx + rng.range(-300, 300), cy + rng.range(-300, 300), rng, out, false);
  else if (roll < 0.42) asteroidField(world, cx + jx, cy + jy, rng, out);
  else if (roll < 0.54) {
    nebula(world, cx + jx, cy + jy, rng);
    if (rng.chance(0.5)) asteroidField(world, cx - jx, cy - jy, rng, out);
  } else {
    const k = rng.int(0, 3);
    for (let i = 0; i < k; i++) {
      const ast = makeAsteroid(rng, rng.range(4, 16));
      place(ast, cx + rng.range(-2500, 2500), cy + rng.range(-2500, 2500), rng.range(-15, 15), rng.range(-15, 15), rng.range(-0.5, 0.5));
      out.push(ast);
    }
    if (rng.chance(0.08)) {
      const pl = makePlanet(rng, rng.range(30, 70), rng.pick(['rocky', 'ice', 'lava']));
      place(pl, cx + jx, cy + jy, rng.range(-8, 8), rng.range(-8, 8), rng.range(-0.1, 0.1));
      out.push(pl);
    } else if (rng.chance(0.02)) {
      out.push(place(makeBlackHole(rng.range(150000, 400000)), cx + jx, cy + jy, 0, 0, 0));
    }
  }
  return out;
}

/** Spawner presets. */
export const SPAWN_KINDS = ['Asteroid', 'Moon', 'Planet', 'Star', 'Black hole'];
export const SPAWN_RADIUS = [10, 28, 70, 190, 30];
export function spawnBody(kind, rng) {
  switch (kind) {
    case 0: return makeAsteroid(rng, rng.range(8, 13));
    case 1: return makePlanet(rng, 28, rng.chance(0.5) ? 'rocky' : 'ice');
    case 2: return makePlanet(rng, 70, rng.pick(PLANET_TYPES));
    case 3: return makeStar(rng, 190, rng.next());
    default: return makeBlackHole(250000);
  }
}

// World simulation: sectors, gravity, particles, collisions, accretion, merging,
// cratering, splitting, star ignition, supernovae and black holes.
import { Body } from './body.js';
import { Particles } from './particles.js';
import { RNG } from './rng.js';
import {
  DENSITY, ROCK, ICE, METAL, PLASMA, EMISSIVE_ALPHA, HOT_LUT, COOL_LUT,
  rgba, withAlpha, starColor, matColor,
} from './materials.js';
import { generateSector, makeBlackHole, makePlanet, bhHorizon, setStarLook, spawnBody, SECTOR, G } from './gen.js';

export { G, SECTOR };
export const DT = 1 / 60;
export const ACTIVE_R = 14000;
export const STAR_MASS = 120000;
export const NOVA_MASS = 700000;
export const BH_REMNANT = 300000;
const MAJOR_MASS = 300;          // bodies at/above this pull everything directly
const PSRC_MASS = 4000;          // bodies at/above this pull particles directly
const GN = 256, GC = 48, INV_GC = 1 / GC, GP = G * 10; // particle self-gravity grid
const BPN = 128, BPC = 256, INV_BPC = 1 / BPC;       // body broadphase grid
const ACCRETE_V = 50, CRATER_V = 250, MERGE_V = 40;
const COOL_TIME = 14;
const WELL_R = 500, WELL_A = 1400, REPEL_A = 900;
const MAX_FX = 256, MAX_PROJ = 512;

export class World {
  constructor({ seed = 20261220, particleCap = 30000, densityScale = 1 } = {}) {
    this.seed = seed;
    this.densityScale = densityScale;
    this.rng = new RNG(seed ^ 0x5bd1e995);
    this.p = new Particles(60000);
    this.p.cap = Math.min(particleCap, 60000);
    this.bodies = [];
    this.active = [];
    this.major = [];
    this.stars = [];
    this.removed = [];
    this.sectors = new Map();
    this.ship = null;
    this.time = 0; this.steps = 0;
    this.shake = 0;
    this.events = 0;
    // particle gravity sources (flat arrays)
    this.nSrc = 0;
    this.srcX = new Float64Array(256); this.srcY = new Float64Array(256);
    this.srcGM = new Float64Array(256); this.srcE2 = new Float64Array(256); this.srcCut = new Float64Array(256);
    // self gravity grid
    this.gm = new Float64Array(GN * GN); this.gmx = new Float64Array(GN * GN); this.gmy = new Float64Array(GN * GN);
    this.fax = new Float32Array(GN * GN); this.fay = new Float32Array(GN * GN); this.fstamp = new Int32Array(GN * GN);
    this.gstamp = 0; this.gox = 0; this.goy = 0;
    // broadphase
    this.bpHead = new Int32Array(BPN * BPN).fill(-1); this.bpNext = new Int32Array(8192); this.bpBody = [];
    this.bpox = 0; this.bpoy = 0;
    // clumping hash
    this.HS = 1 << 17;
    this.hkey = new Int32Array(this.HS); this.hst = new Int32Array(this.HS); this.hcnt = new Int32Array(this.HS);
    this.hvx = new Float32Array(this.HS); this.hvy = new Float32Array(this.HS); this.hvv = new Float32Array(this.HS);
    this.hbody = new Int32Array(this.HS); this.hstamp = 0;
    this.pslot = new Int32Array(60000);
    // tools
    this.well = { on: false, x: 0, y: 0, vx: 0, vy: 0, sign: 1 };
    this.tractor = { on: false, x: 0, y: 0, dx: 1, dy: 0, len: 700, vx: 0, vy: 0 };
    // projectiles
    this.prN = 0;
    this.prX = new Float64Array(MAX_PROJ); this.prY = new Float64Array(MAX_PROJ);
    this.prVX = new Float32Array(MAX_PROJ); this.prVY = new Float32Array(MAX_PROJ);
    this.prLife = new Float32Array(MAX_PROJ); this.prType = new Uint8Array(MAX_PROJ);
    this.prTX = new Float64Array(MAX_PROJ); this.prTY = new Float64Array(MAX_PROJ);
    this.prTarget = new Array(MAX_PROJ).fill(null);
    // effects
    this.fxN = 0;
    this.fxX = new Float64Array(MAX_FX); this.fxY = new Float64Array(MAX_FX);
    this.fxR = new Float32Array(MAX_FX); this.fxLife = new Float32Array(MAX_FX); this.fxMax = new Float32Array(MAX_FX);
    this.fxCol = new Float32Array(MAX_FX * 3); this.fxKind = new Uint8Array(MAX_FX); this.fxA = new Float32Array(MAX_FX);
    this.tmp = new Float64Array(2); this.tmp2 = new Float64Array(2);
    this.craterBudget = 0;
    this.splitBudget = 0;
    this.hitBody = null; this.hitGX = 0; this.hitGY = 0;
    this.beamHit = false;
  }

  // ---------------------------------------------------------------- bodies
  addBody(b) { b.updateTrig(); this.bodies.push(b); return b; }
  killBody(b) { if (b.alive) { b.alive = false; this.removed.push(b); } }
  touch(b) { b.touched = true; if (b.sector) b.sector.touched = true; }

  // ---------------------------------------------------------------- sectors
  sectorKey(sx, sy) { return sx + ',' + sy; }
  updateSectors(maxGen) {
    const csx = Math.round(this.ship.x / SECTOR), csy = Math.round(this.ship.y / SECTOR);
    let gen = 0;
    for (let ring = 0; ring <= 2 && gen < maxGen; ring++) {
      for (let dy = -ring; dy <= ring && gen < maxGen; dy++) {
        for (let dx = -ring; dx <= ring && gen < maxGen; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
          const sx = csx + dx, sy = csy + dy, key = this.sectorKey(sx, sy);
          if (this.sectors.has(key)) continue;
          const rec = { sx, sy, bodies: null, touched: false };
          this.sectors.set(key, rec);
          const list = generateSector(this, sx, sy);
          for (const b of list) { b.sector = rec; this.addBody(b); }
          rec.bodies = list;
          gen++;
        }
      }
    }
    return gen;
  }
  unloadFarSectors() {
    const csx = Math.round(this.ship.x / SECTOR), csy = Math.round(this.ship.y / SECTOR);
    for (const [key, rec] of this.sectors) {
      if (Math.max(Math.abs(rec.sx - csx), Math.abs(rec.sy - csy)) <= 4) continue;
      if (rec.touched) continue;
      let keep = false;
      for (const b of rec.bodies) if (b.alive && b.touched) { keep = true; break; }
      if (keep) { rec.touched = true; continue; }
      for (const b of rec.bodies) this.killBody(b);
      this.sectors.delete(key);
    }
    // cull far particles
    const P = this.p, lim = SECTOR * 4.5, sx = this.ship.x, sy = this.ship.y;
    for (let i = P.count - 1; i >= 0; i--) {
      if (Math.abs(P.x[i] - sx) > lim || Math.abs(P.y[i] - sy) > lim) P.remove(i);
    }
  }

  // ---------------------------------------------------------------- step
  step(dt, input) {
    this.steps++; this.time += dt;
    this.craterBudget = 40;
    if (this.steps % 10 === 1) this.updateSectors(this.ship.warp > 2000 ? 3 : 1);
    if (this.steps % 120 === 0) this.unloadFarSectors();
    this.computeActive();
    this.buildGrid();
    this.bodyGravity();
    this.ship.update(this, input, dt);
    this.applyToolsToBodies(dt);
    this.integrateBodies(dt);
    this.buildBroadphase();
    this.stepParticles(dt);
    this.bodyCollisions();
    this.stepProjectiles(dt);
    if (this.steps % 10 === 5) this.clump();
    this.splitPass();
    if (this.steps % 15 === 0) this.stellarEvolution();
    for (let k = 0; k < this.active.length; k++) { const b = this.active[k]; if (b.comDirty && b.alive) b.syncCOM(); }
    this.stepFx(dt);
    this.shake *= Math.exp(-dt * 4);
    let w = 0;
    for (let k = 0; k < this.bodies.length; k++) { const b = this.bodies[k]; if (b.alive) this.bodies[w++] = b; }
    this.bodies.length = w;
  }

  computeActive() {
    const sx = this.ship.x, sy = this.ship.y;
    const act = this.active, maj = this.major, st = this.stars;
    act.length = 0; maj.length = 0; st.length = 0;
    let ns = 0;
    const AR = ACTIVE_R, AR2x = (2 * ACTIVE_R) * (2 * ACTIVE_R);
    for (let k = 0; k < this.bodies.length; k++) {
      const b = this.bodies[k];
      if (!b.alive) continue;
      if (b.isStar) st.push(b);
      const dx = b.x - sx, dy = b.y - sy, d2 = dx * dx + dy * dy;
      const R = AR + b.radius;
      b.active = d2 < R * R;
      if (b.active) { act.push(b); b.updateTrig(); b.ax = 0; b.ay = 0; }
      const big = b.isBlackHole || b.mass >= 20000;
      if ((b.isBlackHole || b.mass >= MAJOR_MASS) && (b.active || (big && d2 < AR2x))) maj.push(b);
      if ((b.isBlackHole || b.mass >= PSRC_MASS) && (b.active || (big && d2 < AR2x)) && ns < 256) {
        this.srcX[ns] = b.x; this.srcY[ns] = b.y; this.srcGM[ns] = G * b.mass;
        const e = b.isBlackHole ? b.horizon * 0.7 : b.radius * 0.5;
        this.srcE2[ns] = e * e + 16;
        this.srcCut[ns] = 600 * b.mass; // skip when accel < ~0.013
        ns++;
      }
    }
    this.nSrc = ns;
  }

  buildGrid() {
    const ox = Math.floor(this.ship.x * INV_GC) - GN / 2, oy = Math.floor(this.ship.y * INV_GC) - GN / 2;
    const gox = ox * GC, goy = oy * GC;
    this.gox = gox; this.goy = goy; this.gstamp++;
    const gm = this.gm, gmx = this.gmx, gmy = this.gmy;
    gm.fill(0); gmx.fill(0); gmy.fill(0);
    const P = this.p, px = P.x, py = P.y, pm = P.mat;
    for (let i = 0; i < P.count; i++) {
      const rx = px[i] - gox, ry = py[i] - goy;
      const gi = Math.floor(rx * INV_GC), gj = Math.floor(ry * INV_GC);
      if (gi < 0 || gj < 0 || gi >= GN || gj >= GN) continue;
      const k = gj * GN + gi, m = DENSITY[pm[i]];
      gm[k] += m; gmx[k] += m * rx; gmy[k] += m * ry;
    }
    for (let a = 0; a < this.active.length; a++) {
      const b = this.active[a];
      if (b.isBlackHole || b.mass >= MAJOR_MASS) continue;
      const rx = b.x - gox, ry = b.y - goy;
      const gi = Math.floor(rx * INV_GC), gj = Math.floor(ry * INV_GC);
      if (gi < 0 || gj < 0 || gi >= GN || gj >= GN) continue;
      const k = gj * GN + gi;
      gm[k] += b.mass; gmx[k] += b.mass * rx; gmy[k] += b.mass * ry;
    }
  }

  computeField(k) {
    const gm = this.gm, gmx = this.gmx, gmy = this.gmy;
    const ci = k % GN, cj = (k - ci) / GN;
    const px = (ci + 0.5) * GC, py = (cj + 0.5) * GC;
    let ax = 0, ay = 0;
    for (let dj = -2; dj <= 2; dj++) {
      const jj = cj + dj;
      if (jj < 0 || jj >= GN) continue;
      for (let di = -2; di <= 2; di++) {
        if (di === 0 && dj === 0) continue;
        const ii = ci + di;
        if (ii < 0 || ii >= GN) continue;
        const nk = jj * GN + ii, m = gm[nk];
        if (m <= 0) continue;
        const dx = gmx[nk] / m - px, dy = gmy[nk] / m - py;
        const r2 = dx * dx + dy * dy + 576;
        const inv = GP * m / (r2 * Math.sqrt(r2));
        ax += dx * inv; ay += dy * inv;
      }
    }
    this.fax[k] = ax; this.fay[k] = ay; this.fstamp[k] = this.gstamp;
  }

  /** Grid acceleration at world point, excluding own mass m0 (for small bodies). */
  gridAccel(x, y, m0, out) {
    out[0] = 0; out[1] = 0;
    const rx = x - this.gox, ry = y - this.goy;
    const gi = Math.floor(rx * INV_GC), gj = Math.floor(ry * INV_GC);
    if (gi < 0 || gj < 0 || gi >= GN || gj >= GN) return;
    const k = gj * GN + gi;
    if (this.fstamp[k] !== this.gstamp) this.computeField(k);
    out[0] = this.fax[k]; out[1] = this.fay[k];
    const m = this.gm[k] - m0;
    if (m > 0.5) {
      const dx = (this.gmx[k] - m0 * rx) / m - rx, dy = (this.gmy[k] - m0 * ry) / m - ry;
      const r2 = dx * dx + dy * dy + 64, inv = GP * m / (r2 * Math.sqrt(r2));
      out[0] += dx * inv; out[1] += dy * inv;
    }
  }

  bodyGravity() {
    const act = this.active, maj = this.major, t = this.tmp;
    for (let a = 0; a < act.length; a++) {
      const A = act[a];
      let ax = 0, ay = 0;
      for (let k = 0; k < maj.length; k++) {
        const B = maj[k];
        if (B === A) continue;
        const dx = B.x - A.x, dy = B.y - A.y;
        const e = B.isBlackHole ? B.horizon : B.radius * 0.6 + A.radius * 0.3;
        const r2 = dx * dx + dy * dy + e * e + 4;
        const inv = G * B.mass / (r2 * Math.sqrt(r2));
        ax += dx * inv; ay += dy * inv;
      }
      if (!A.isBlackHole && A.mass < MAJOR_MASS) {
        this.gridAccel(A.x, A.y, A.mass, t);
        ax += t[0]; ay += t[1];
      }
      A.ax = ax; A.ay = ay;
    }
  }

  applyToolsToBodies(dt) {
    const w = this.well;
    if (!w.on) return;
    const damp = Math.exp(-2.2 * dt);
    for (let a = 0; a < this.active.length; a++) {
      const b = this.active[a];
      if (b.isBlackHole || b.isStar || b.mass > 6000) continue;
      const dx = w.x - b.x, dy = w.y - b.y, d2 = dx * dx + dy * dy;
      if (d2 > WELL_R * WELL_R) continue;
      const d = Math.sqrt(d2) + 1e-6;
      if (w.sign > 0) {
        const f = WELL_A * 0.5 * Math.min(1, d / 120) / d;
        b.ax += dx * f; b.ay += dy * f;
        b.vx = w.vx + (b.vx - w.vx) * damp; b.vy = w.vy + (b.vy - w.vy) * damp;
        b.omega *= damp;
      } else {
        const f = -REPEL_A * 0.5 * (1 - d / WELL_R) / d;
        b.ax += dx * f; b.ay += dy * f;
      }
    }
  }

  integrateBodies(dt) {
    const act = this.active;
    for (let a = 0; a < act.length; a++) {
      const b = act[a];
      b.vx += b.ax * dt; b.vy += b.ay * dt;
      b.x += b.vx * dt; b.y += b.vy * dt;
      if (b.omega !== 0) { b.angle += b.omega * dt; if (b.angle > 6.283185307) b.angle -= 6.283185307; else if (b.angle < 0) b.angle += 6.283185307; }
      b.updateTrig();
    }
  }

  buildBroadphase() {
    const head = this.bpHead; head.fill(-1);
    const ox = Math.floor(this.ship.x * INV_BPC) - BPN / 2, oy = Math.floor(this.ship.y * INV_BPC) - BPN / 2;
    this.bpox = ox * BPC; this.bpoy = oy * BPC;
    let ne = 0;
    const act = this.active;
    for (let a = 0; a < act.length; a++) {
      const b = act[a];
      const R = b.radius + 2;
      let i0 = Math.floor((b.x - R - this.bpox) * INV_BPC), i1 = Math.floor((b.x + R - this.bpox) * INV_BPC);
      let j0 = Math.floor((b.y - R - this.bpoy) * INV_BPC), j1 = Math.floor((b.y + R - this.bpoy) * INV_BPC);
      if (i1 < 0 || j1 < 0 || i0 >= BPN || j0 >= BPN) continue;
      if (i0 < 0) i0 = 0; if (j0 < 0) j0 = 0; if (i1 >= BPN) i1 = BPN - 1; if (j1 >= BPN) j1 = BPN - 1;
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        if (ne >= this.bpNext.length) {
          const nn = new Int32Array(ne * 2); nn.set(this.bpNext); this.bpNext = nn;
        }
        const c = j * BPN + i;
        this.bpBody[ne] = b; this.bpNext[ne] = head[c]; head[c] = ne; ne++;
      }
    }
  }

  /** Body with a solid cell at world (x,y) or null. Sets hitGX/hitGY. Black holes hit inside horizon. */
  solidAt(x, y) {
    const bi = Math.floor((x - this.bpox) * INV_BPC), bj = Math.floor((y - this.bpoy) * INV_BPC);
    if (bi < 0 || bj < 0 || bi >= BPN || bj >= BPN) return null;
    for (let e = this.bpHead[bj * BPN + bi]; e >= 0; e = this.bpNext[e]) {
      const b = this.bpBody[e];
      if (!b.alive) continue;
      const dx = x - b.x, dy = y - b.y, d2 = dx * dx + dy * dy, R = b.radius + 1;
      if (d2 > R * R) continue;
      if (b.isBlackHole) { if (d2 < b.horizon * b.horizon) { this.hitBody = b; return b; } continue; }
      const gx = dx * b.cos + dy * b.sin + b.cx, gy = -dx * b.sin + dy * b.cos + b.cy;
      if (gx < 0 || gy < 0 || gx >= b.w || gy >= b.h) continue;
      if (b.mat[(gy | 0) * b.w + (gx | 0)] !== 0) { this.hitBody = b; this.hitGX = gx; this.hitGY = gy; return b; }
    }
    return null;
  }

  /** March a ray; returns distance to first solid cell or -1. */
  castRay(x0, y0, dx, dy, maxLen) {
    for (let t = 0; t <= maxLen; t += 1.5) {
      if (this.solidAt(x0 + dx * t, y0 + dy * t)) return t;
    }
    return -1;
  }

  // ---------------------------------------------------------------- particles
  stepParticles(dt) {
    const P = this.p, px = P.x, py = P.y, pvx = P.vx, pvy = P.vy, plife = P.life, pcol = P.col, pmat = P.mat;
    const sx = this.ship.x, sy = this.ship.y, AR = ACTIVE_R;
    const ns = this.nSrc, SX = this.srcX, SY = this.srcY, SGM = this.srcGM, SE = this.srcE2, SC = this.srcCut;
    const gox = this.gox, goy = this.goy, gm = this.gm, gmx = this.gmx, gmy = this.gmy, fax = this.fax, fay = this.fay, fst = this.fstamp, gst = this.gstamp;
    const head = this.bpHead, next = this.bpNext, ebody = this.bpBody, bpox = this.bpox, bpoy = this.bpoy;
    const well = this.well, wOn = well.on, wx = well.x, wy = well.y, wvx = well.vx, wvy = well.vy, wSign = well.sign;
    const wDamp = Math.exp(-2.6 * dt);
    const tr = this.tractor, tOn = tr.on;
    const cool = dt / COOL_TIME, phase = this.steps & 7;
    const WR2 = WELL_R * WELL_R;
    for (let i = P.count - 1; i >= 0; i--) {
      let x = px[i], y = py[i];
      const dsx = x - sx, dsy = y - sy;
      if (dsx > AR || dsx < -AR || dsy > AR || dsy < -AR) continue;
      let ax = 0, ay = 0;
      for (let k = 0; k < ns; k++) {
        const dx = SX[k] - x, dy = SY[k] - y, d2 = dx * dx + dy * dy;
        if (d2 > SC[k]) continue;
        const r2 = d2 + SE[k], inv = SGM[k] / (r2 * Math.sqrt(r2));
        ax += dx * inv; ay += dy * inv;
      }
      const rx = x - gox, ry = y - goy;
      const gi = Math.floor(rx * INV_GC), gj = Math.floor(ry * INV_GC);
      if (gi >= 0 && gj >= 0 && gi < GN && gj < GN) {
        const k = gj * GN + gi;
        if (fst[k] !== gst) this.computeField(k);
        ax += fax[k]; ay += fay[k];
        const m = gm[k];
        if (m > 1.5) {
          const dx = gmx[k] / m - rx, dy = gmy[k] / m - ry, r2 = dx * dx + dy * dy + 64;
          const inv = GP * m / (r2 * Math.sqrt(r2));
          ax += dx * inv; ay += dy * inv;
        }
      }
      let vx = pvx[i], vy = pvy[i];
      if (wOn) {
        const dx = wx - x, dy = wy - y, d2 = dx * dx + dy * dy;
        if (d2 < WR2) {
          const d = Math.sqrt(d2) + 1e-6;
          if (wSign > 0) {
            const f = WELL_A * (d < 100 ? d / 100 : 1) / d;
            ax += dx * f; ay += dy * f;
            vx = wvx + (vx - wvx) * wDamp; vy = wvy + (vy - wvy) * wDamp;
          } else {
            const f = -REPEL_A * (1 - d / WELL_R) / d;
            ax += dx * f; ay += dy * f;
          }
        }
      }
      if (tOn) {
        const dx = x - tr.x, dy = y - tr.y;
        const along = dx * tr.dx + dy * tr.dy;
        if (along > -20 && along < tr.len) {
          const perp = Math.abs(dx * tr.dy - dy * tr.dx);
          if (perp < 40 + along * 0.25) {
            const d = Math.sqrt(dx * dx + dy * dy) + 1e-6;
            const f = 900 / d * (d < 30 ? d / 30 : 1);
            ax -= dx * f; ay -= dy * f;
            const dd = d < 40 ? Math.exp(-8 * dt) : Math.exp(-2 * dt);
            vx = tr.vx + (vx - tr.vx) * dd; vy = tr.vy + (vy - tr.vy) * dd;
          }
        }
      }
      vx += ax * dt; vy += ay * dt;
      x += vx * dt; y += vy * dt;
      let removed = false;
      const bi = Math.floor((x - bpox) * INV_BPC), bj = Math.floor((y - bpoy) * INV_BPC);
      if (bi >= 0 && bj >= 0 && bi < BPN && bj < BPN) {
        for (let e = head[bj * BPN + bi]; e >= 0; e = next[e]) {
          const b = ebody[e];
          const dx = x - b.x, dy = y - b.y, d2 = dx * dx + dy * dy, R = b.radius + 1;
          if (d2 > R * R || !b.alive) continue;
          if (b.isBlackHole) {
            if (d2 < b.horizon * b.horizon) { b.mass += DENSITY[pmat[i]]; removed = true; break; }
            continue;
          }
          const gx = dx * b.cos + dy * b.sin + b.cx, gy = -dx * b.sin + dy * b.cos + b.cy;
          if (gx < 0 || gy < 0 || gx >= b.w || gy >= b.h) continue;
          if (b.mat[(gy | 0) * b.w + (gx | 0)] === 0) continue;
          px[i] = x; py[i] = y; pvx[i] = vx; pvy[i] = vy;
          if (this.particleHit(i, b, gx, gy, dx, dy)) { removed = true; break; }
          x = px[i]; y = py[i]; vx = pvx[i]; vy = pvy[i];
          break;
        }
      }
      if (removed) { P.remove(i); continue; }
      px[i] = x; py[i] = y; pvx[i] = vx; pvy[i] = vy;
      let life = plife[i];
      if (life > 0) {
        life -= cool;
        if (life <= 0) { plife[i] = 0; pmat[i] = ROCK; pcol[i] = COOL_LUT[i & 15]; }
        else { plife[i] = life; if ((i & 7) === phase) pcol[i] = HOT_LUT[(life * 255) | 0]; }
      }
    }
  }

  /** Particle i entered a solid cell of b. Returns true if particle consumed. */
  particleHit(i, b, gx, gy, dx, dy) {
    const P = this.p;
    const pvx = P.vx[i], pvy = P.vy[i];
    const svx = b.vx - b.omega * dy, svy = b.vy + b.omega * dx; // surface velocity
    const rvx = pvx - svx, rvy = pvy - svy;
    const sp = Math.sqrt(rvx * rvx + rvy * rvy);
    // local-frame relative velocity, march back to last empty cell
    let lvx = rvx * b.cos + rvy * b.sin, lvy = -rvx * b.sin + rvy * b.cos;
    const ll = Math.sqrt(lvx * lvx + lvy * lvy);
    let ei = 0, ej = 0, found = false;
    if (ll > 1e-3) {
      lvx /= ll; lvy /= ll;
      for (let k = 1; k <= 14; k++) {
        const ti = Math.floor(gx - lvx * k * 0.75), tj = Math.floor(gy - lvy * k * 0.75);
        if (!b.solid(ti, tj)) { ei = ti; ej = tj; found = true; break; }
      }
    }
    if (!found) {
      let ux = gx - b.cx, uy = gy - b.cy; const ul = Math.sqrt(ux * ux + uy * uy) + 1e-6; ux /= ul; uy /= ul;
      for (let k = 1; k <= 400; k++) {
        const ti = Math.floor(gx + ux * k), tj = Math.floor(gy + uy * k);
        if (!b.solid(ti, tj)) { ei = ti; ej = tj; found = true; break; }
      }
      if (!found) return true;
    }
    const hot = P.life[i] > 0;
    if (b.isStar || (sp < ACCRETE_V && !(hot && sp > 20))) {
      const m = P.mat[i], dm = DENSITY[m];
      let mat = m, col;
      if (b.isStar) {
        mat = PLASMA;
        const ddx = ei + 0.5 - b.cx, ddy = ej + 0.5 - b.cy;
        col = starColor(b.starPal, Math.min(1, Math.sqrt(ddx * ddx + ddy * ddy) / Math.max(1, b.radius)), Math.random());
      } else if (hot) { mat = PLASMA; col = withAlpha(P.col[i], EMISSIVE_ALPHA); }
      else col = withAlpha(P.col[i], 255);
      const M0 = b.mass;
      if (b.setCell(ei, ej, mat, col) >= 0) {
        const Mt = M0 + dm;
        b.vx = (M0 * b.vx + dm * pvx) / Mt; b.vy = (M0 * b.vy + dm * pvy) / Mt;
        b.omega += dm * (dx * rvy - dy * rvx) / Math.max(b.I, 1) * 0.5;
        if (b.omega > 2) b.omega = 2; else if (b.omega < -2) b.omega = -2;
        this.touch(b);
      }
      return true;
    }
    // bounce
    let nx = (b.solid(ei - 1, ej) ? 1 : 0) - (b.solid(ei + 1, ej) ? 1 : 0);
    let ny = (b.solid(ei, ej - 1) ? 1 : 0) - (b.solid(ei, ej + 1) ? 1 : 0);
    if (nx === 0 && ny === 0) { nx = ei + 0.5 - b.cx; ny = ej + 0.5 - b.cy; }
    let wnx = nx * b.cos - ny * b.sin, wny = nx * b.sin + ny * b.cos;
    const nl = Math.sqrt(wnx * wnx + wny * wny) + 1e-9; wnx /= nl; wny /= nl;
    const vn = rvx * wnx + rvy * wny;
    let ox = rvx, oy = rvy;
    if (vn < 0) { ox = rvx - 2 * vn * wnx; oy = rvy - 2 * vn * wny; }
    P.vx[i] = svx + ox * 0.4; P.vy[i] = svy + oy * 0.4;
    b.toWorld(ei + 0.5, ej + 0.5, this.tmp2);
    P.x[i] = this.tmp2[0]; P.y[i] = this.tmp2[1];
    if (sp > CRATER_V && this.craterBudget > 0 && Math.random() < 0.35) {
      this.craterBudget--;
      this.crater(b, this.tmp2[0] - wnx * 1.5, this.tmp2[1] - wny * 1.5, sp > 600 ? 2 : 1.2, sp * 0.25, 8, wnx * sp * 0.15, wny * sp * 0.15);
    }
    return false;
  }

  /** Spawn a particle from a body cell's colour/material. */
  cellToParticle(mat, col, x, y, vx, vy, force) {
    const P = this.p;
    if (mat === PLASMA) return P.add(x, y, vx, vy, PLASMA, HOT_LUT[150 + ((Math.random() * 100) | 0)], 0.6 + Math.random() * 0.4, force);
    return P.add(x, y, vx, vy, mat, withAlpha(col, 255), 0, force);
  }

  /**
   * Remove cells within radius r of world (wx,wy) from body b; cells become particles
   * (up to `budget`) flying outward at ~ejectV plus (bvx,bvy) bias.
   */
  crater(b, wx, wy, r, ejectV, budget, bvx = 0, bvy = 0, hot = false) {
    if (b.isBlackHole || !b.alive) return 0;
    const t = this.tmp2;
    b.toLocal(wx, wy, t);
    const gx = t[0], gy = t[1];
    const i0 = Math.max(0, Math.floor(gx - r - 1)), i1 = Math.min(b.w - 1, Math.floor(gx + r + 1));
    const j0 = Math.max(0, Math.floor(gy - r - 1)), j1 = Math.min(b.h - 1, Math.floor(gy + r + 1));
    if (i1 < i0 || j1 < j0) return 0;
    const est = Math.PI * r * r;
    const prob = Math.min(1, budget / Math.max(1, est), (this.p.cap - this.p.count + 50) / Math.max(1, est));
    const c = b.cos, s = b.sin, r2 = r * r;
    let removed = 0;
    for (let j = j0; j <= j1; j++) {
      const ly = j + 0.5 - gy;
      for (let i = i0; i <= i1; i++) {
        const idx = j * b.w + i;
        const m = b.mat[idx];
        if (m === 0) continue;
        const lx = i + 0.5 - gx, d2 = lx * lx + ly * ly;
        if (d2 > r2 * (0.75 + 0.5 * Math.random())) continue;
        const col = b.col[idx];
        b.clearCell(idx);
        removed++;
        if (Math.random() < prob) {
          const ox = i + 0.5 - b.cx, oy = j + 0.5 - b.cy;
          const wox = ox * c - oy * s, woy = ox * s + oy * c; // world offset from COM
          const px = b.x + wox, py = b.y + woy;
          const d = Math.sqrt(d2) + 0.5;
          const ex = (lx * c - ly * s) / d, ey = (lx * s + ly * c) / d;
          const v = ejectV * (0.3 + 0.9 * Math.random());
          const vx = b.vx - b.omega * woy + ex * v + bvx * Math.random(), vy = b.vy + b.omega * wox + ey * v + bvy * Math.random();
          if (hot || b.isStar) this.p.add(px, py, vx, vy, PLASMA, HOT_LUT[170 + ((Math.random() * 85) | 0)], 0.7 + 0.3 * Math.random(), false);
          else this.cellToParticle(m, col, px, py, vx, vy, false);
        }
      }
    }
    if (removed) { this.touch(b); if (b.cells <= 0) this.killBody(b); }
    return removed;
  }

  /** Turn every cell of a body into particles (capped) and remove it. */
  shatter(b, speed) {
    const P = this.p, c = b.cos, s = b.sin;
    const prob = Math.min(1, (P.cap - P.count + 20) / Math.max(1, b.cells), 3000 / Math.max(1, b.cells));
    for (let j = 0; j < b.h; j++) for (let i = 0; i < b.w; i++) {
      const idx = j * b.w + i, m = b.mat[idx];
      if (m === 0 || Math.random() >= prob) continue;
      const ox = i + 0.5 - b.cx, oy = j + 0.5 - b.cy;
      const wox = ox * c - oy * s, woy = ox * s + oy * c, d = Math.sqrt(wox * wox + woy * woy) + 1;
      const v = speed * (0.2 + 0.8 * Math.random());
      this.cellToParticle(m, b.col[idx], b.x + wox, b.y + woy, b.vx - b.omega * woy + wox / d * v, b.vy + b.omega * wox + woy / d * v, false);
    }
    this.killBody(b);
  }

  // ---------------------------------------------------------------- body collisions
  bodyCollisions() {
    const act = this.active, n = act.length;
    for (let a = 0; a < n; a++) {
      const A = act[a];
      if (!A.alive) continue;
      for (let c = a + 1; c < n; c++) {
        const B = act[c];
        if (!B.alive || !A.alive) continue;
        const dx = B.x - A.x, dy = B.y - A.y, R = A.radius + B.radius;
        if (dx * dx + dy * dy > R * R) continue;
        if (A.isBlackHole || B.isBlackHole) this.blackHoleContact(A.isBlackHole ? A : B, A.isBlackHole ? B : A);
        else this.collide(A, B);
      }
    }
  }

  overlap(big, small) {
    const ca = Math.cos(small.angle - big.angle), sa = Math.sin(small.angle - big.angle);
    const dx = small.x - big.x, dy = small.y - big.y;
    const tx = dx * big.cos + dy * big.sin + big.cx, ty = -dx * big.sin + dy * big.cos + big.cy;
    const sw = small.w, sh = small.h, smat = small.mat, bmat = big.mat, bw = big.w, bh = big.h;
    let cnt = 0, sx = 0, sy = 0;
    // quick bounds of the small grid inside big grid
    for (let j = 0; j < sh; j++) {
      const ly = j + 0.5 - small.cy;
      const rowx = -ly * sa + tx, rowy = ly * ca + ty;
      for (let i = 0; i < sw; i++) {
        if (smat[j * sw + i] === 0) continue;
        const lx = i + 0.5 - small.cx;
        const gx = lx * ca + rowx, gy = lx * sa + rowy;
        if (gx < 0 || gy < 0 || gx >= bw || gy >= bh) continue;
        if (bmat[(gy | 0) * bw + (gx | 0)] !== 0) { cnt++; sx += gx; sy += gy; }
      }
    }
    if (cnt > 0) { big.toWorld(sx / cnt, sy / cnt, this.tmp); }
    return cnt;
  }

  collide(A, B) {
    const big = A.mass >= B.mass ? A : B, small = big === A ? B : A;
    const cnt = this.overlap(big, small);
    if (cnt === 0) return;
    const hx = this.tmp[0], hy = this.tmp[1];
    const rvx = small.vx - big.vx, rvy = small.vy - big.vy;
    const vr = Math.sqrt(rvx * rvx + rvy * rvy);
    const Mt = big.mass + small.mass;
    const vesc = Math.sqrt(2 * G * Mt / Math.max(1, big.radius + small.radius));
    if (big.isStar || small.cells < 6 || vr < Math.max(MERGE_V, vesc)) { this.merge(big, small, hx, hy, vr); return; }
    // high-speed impact
    const mu = big.mass * small.mass / Mt;
    const E = 0.5 * mu * vr * vr;
    let rc = Math.sqrt(E) / 450;
    rc = rc < 2 ? 2 : rc > 60 ? 60 : rc;
    let nx = small.x - big.x, ny = small.y - big.y;
    const nl = Math.sqrt(nx * nx + ny * ny) + 1e-9; nx /= nl; ny /= nl;
    const vcx = (big.mass * big.vx + small.mass * small.vx) / Mt, vcy = (big.mass * big.vy + small.mass * small.vy) / Mt;
    const budget = Math.min(1500, 200 + rc * 40);
    this.addFx(0, hx, hy, rc * 4 + 20, 0.6, 1, 0.75, 0.45, Math.min(1, 0.3 + rc / 30));
    this.shake += Math.min(12, rc * 0.3) * this.shakeScale(hx, hy);
    if (rc >= small.radius * 0.7 || small.cells < 40) {
      this.crater(big, hx, hy, rc * 0.8, vr * 0.3, budget * 0.5, (vcx - big.vx), (vcy - big.vy));
      this.shatter(small, vr * 0.35);
      big.vx += (vcx - big.vx) * 0.5; big.vy += (vcy - big.vy) * 0.5;
      return;
    }
    this.crater(small, hx, hy, rc * 0.7, vr * 0.3, budget * 0.5);
    this.crater(big, hx, hy, rc, vr * 0.3, budget * 0.5);
    const closing = -(rvx * nx + rvy * ny);
    if (closing > 0) {
      const j = 1.3 * closing * mu;
      big.vx -= j / big.mass * nx; big.vy -= j / big.mass * ny;
      small.vx += j / Math.max(1, small.mass) * nx; small.vy += j / Math.max(1, small.mass) * ny;
    }
    small.x += nx * 1.5; small.y += ny * 1.5;
  }

  merge(big, small, hx, hy, vr) {
    const Mb = big.mass, Ms = small.mass, Mt = Mb + Ms;
    if (Ms <= 0) { this.killBody(small); return; }
    const vcx = (Mb * big.vx + Ms * small.vx) / Mt, vcy = (Mb * big.vy + Ms * small.vy) / Mt;
    const ccx = (Mb * big.x + Ms * small.x) / Mt, ccy = (Mb * big.y + Ms * small.y) / Mt;
    const L = big.I * big.omega + small.I * small.omega
      + Mb * ((big.x - ccx) * (big.vy - vcy) - (big.y - ccy) * (big.vx - vcx))
      + Ms * ((small.x - ccx) * (small.vy - vcy) - (small.y - ccy) * (small.vx - vcx));
    const ca = Math.cos(small.angle - big.angle), sa = Math.sin(small.angle - big.angle);
    const xform = () => {
      const dx = small.x - big.x, dy = small.y - big.y;
      return [dx * big.cos + dy * big.sin + big.cx, -dx * big.sin + dy * big.cos + big.cy];
    };
    // pre-grow to cover the small body's footprint
    let [tx, ty] = xform();
    const r = small.radius + 2;
    big.ensure(Math.floor(tx - r), Math.floor(ty - r), Math.ceil(tx + r), Math.ceil(ty + r));
    [tx, ty] = xform();
    let rs = big.reshapes;
    const starify = big.isStar;
    const sw = small.w, sh = small.h;
    const maxPush = Math.min(220, big.radius * 0.6 + 25);
    for (let j = 0; j < sh; j++) {
      const ly = j + 0.5 - small.cy;
      for (let i = 0; i < sw; i++) {
        const sidx = j * sw + i, m = small.mat[sidx];
        if (m === 0) continue;
        if (big.reshapes !== rs) { [tx, ty] = xform(); rs = big.reshapes; }
        const lx = i + 0.5 - small.cx;
        const gx = lx * ca - ly * sa + tx, gy = lx * sa + ly * ca + ty;
        let mat = m, col = small.col[sidx];
        if (starify) {
          const ddx = gx - big.cx, ddy = gy - big.cy;
          mat = PLASMA; col = starColor(big.starPal, Math.min(1, Math.sqrt(ddx * ddx + ddy * ddy) / Math.max(1, big.radius)), Math.random());
        }
        if (big.setCell(gx, gy, mat, col) >= 0) continue;
        let ux = gx - big.cx, uy = gy - big.cy;
        const ul = Math.sqrt(ux * ux + uy * uy) + 1e-6; ux /= ul; uy /= ul;
        for (let k = 1; k < maxPush; k++) {
          if (big.reshapes !== rs) break;
          const qi = Math.floor(gx + ux * k), qj = Math.floor(gy + uy * k);
          if (!big.solid(qi, qj)) { big.setCell(qi, qj, mat, col); break; }
        }
      }
    }
    big.vx = vcx; big.vy = vcy;
    big.syncCOM();
    if (Ms > 0.03 * Mb) big.recompute(false);
    let om = L / Math.max(1, big.I);
    big.omega = om > 2 ? 2 : om < -2 ? -2 : om;
    this.touch(big);
    this.killBody(small);
    if (Ms > 500) {
      const e = Math.min(1, Ms / 20000 + vr / 200);
      this.addFx(0, hx, hy, Math.sqrt(Ms) * 1.5 + 30, 0.8, 1, 0.8, 0.5, 0.25 + 0.5 * e);
      this.shake += Math.min(15, Math.sqrt(Ms) * 0.05) * this.shakeScale(hx, hy);
    }
  }

  blackHoleContact(bh, o) {
    if (o.isBlackHole) {
      const big = bh.mass >= o.mass ? bh : o, small = big === bh ? o : bh;
      const dx = small.x - big.x, dy = small.y - big.y;
      if (dx * dx + dy * dy > big.horizon * big.horizon * 1.5) return;
      const Mt = big.mass + small.mass;
      big.vx = (big.mass * big.vx + small.mass * small.vx) / Mt; big.vy = (big.mass * big.vy + small.mass * small.vy) / Mt;
      big.mass = Mt; big.horizon = bhHorizon(Mt); big.radius = big.horizon * 2.6;
      this.killBody(small);
      this.addFx(1, big.x, big.y, big.horizon * 30, 2.5, 0.7, 0.6, 1, 0.8);
      this.shake += 10 * this.shakeScale(big.x, big.y);
      return;
    }
    const t = this.tmp2;
    o.toLocal(bh.x, bh.y, t);
    const gx = t[0], gy = t[1], R = bh.radius, h2 = bh.horizon * bh.horizon, R2 = R * R;
    const i0 = Math.max(0, Math.floor(gx - R)), i1 = Math.min(o.w - 1, Math.floor(gx + R));
    const j0 = Math.max(0, Math.floor(gy - R)), j1 = Math.min(o.h - 1, Math.floor(gy + R));
    let eaten = 0;
    const c = o.cos, s = o.sin;
    for (let j = j0; j <= j1; j++) {
      const ly = j + 0.5 - gy;
      for (let i = i0; i <= i1; i++) {
        const idx = j * o.w + i, m = o.mat[idx];
        if (m === 0) continue;
        const lx = i + 0.5 - gx, d2 = lx * lx + ly * ly;
        if (d2 < h2) { eaten += DENSITY[m]; o.clearCell(idx); }
        else if (d2 < R2 && Math.random() < 0.05 * (1 - d2 / R2) + 0.005) {
          const col = o.col[idx];
          const ox = i + 0.5 - o.cx, oy = j + 0.5 - o.cy, wox = ox * c - oy * s, woy = ox * s + oy * c;
          o.clearCell(idx);
          this.cellToParticle(m, col, o.x + wox, o.y + woy, o.vx - o.omega * woy, o.vy + o.omega * wox, false);
        }
      }
    }
    if (eaten > 0) {
      const Mt = bh.mass + eaten;
      bh.vx = (bh.mass * bh.vx + eaten * o.vx) / Mt; bh.vy = (bh.mass * bh.vy + eaten * o.vy) / Mt;
      bh.mass = Mt; bh.horizon = bhHorizon(Mt); bh.radius = bh.horizon * 2.6;
    }
    if (o.cells <= 0) this.killBody(o); else this.touch(o);
  }

  // ---------------------------------------------------------------- clumping
  clump() {
    const P = this.p, n = P.count;
    if (n < 6) return;
    const HS = this.HS, mask = HS - 1;
    const hkey = this.hkey, hst = this.hst, hcnt = this.hcnt, hvx = this.hvx, hvy = this.hvy, hvv = this.hvv, hbody = this.hbody;
    const st = ++this.hstamp;
    const px = P.x, py = P.y, pvx = P.vx, pvy = P.vy, life = P.life, pslot = this.pslot;
    const sx = this.ship.x, sy = this.ship.y, AR = ACTIVE_R;
    for (let i = 0; i < n; i++) {
      pslot[i] = -1;
      if (life[i] > 0) continue;
      const x = px[i], y = py[i];
      if (Math.abs(x - sx) > AR || Math.abs(y - sy) > AR) continue;
      const kx = Math.floor(x * 0.25), ky = Math.floor(y * 0.25);
      const key = ((kx & 0xffff) | (ky << 16)) | 0;
      let s = Math.imul(key, 0x9e3779b1) >>> 15 & mask;
      for (let probe = 0; probe < 64; probe++) {
        if (hst[s] !== st) { hst[s] = st; hkey[s] = key; hcnt[s] = 0; hvx[s] = 0; hvy[s] = 0; hvv[s] = 0; hbody[s] = -1; break; }
        if (hkey[s] === key) break;
        s = (s + 1) & mask;
      }
      if (hkey[s] !== key || hst[s] !== st) continue;
      const vx = pvx[i], vy = pvy[i];
      hcnt[s]++; hvx[s] += vx; hvy[s] += vy; hvv[s] += vx * vx + vy * vy;
      pslot[i] = s;
    }
    const newBodies = [];
    for (let i = n - 1; i >= 0; i--) {
      const s = pslot[i];
      if (s < 0) continue;
      const c = hcnt[s];
      if (c < 6) continue;
      const mvx = hvx[s] / c, mvy = hvy[s] / c;
      const disp2 = hvv[s] / c - (mvx * mvx + mvy * mvy);
      if (disp2 > 144) continue;
      let bi = hbody[s];
      if (bi < 0) {
        const b = new Body(10, 10);
        const kx = Math.floor(px[i] * 0.25), ky = Math.floor(py[i] * 0.25);
        b.x = kx * 4 - 3 + 5; b.y = ky * 4 - 3 + 5; // grid (0,0) at world (kx*4-3, ky*4-3)
        b.vx = mvx; b.vy = mvy; b.touched = true;
        bi = hbody[s] = newBodies.length;
        newBodies.push(b);
      }
      const b = newBodies[bi];
      const gx = px[i] - (b.x - b.cx), gy = py[i] - (b.y - b.cy);
      let placed = b.setCell(gx, gy, P.mat[i], withAlpha(P.col[i], 255)) >= 0;
      if (!placed) {
        for (let k = 0; k < 8 && !placed; k++) {
          const ox = (k % 3) - 1, oy = ((k / 3) | 0) - 1;
          placed = b.setCell(gx + ox, gy + oy + (k >= 4 ? 1 : 0), P.mat[i], withAlpha(P.col[i], 255)) >= 0;
        }
      }
      P.remove(i);
    }
    for (const b of newBodies) {
      if (b.cells === 0) continue;
      b.recompute(true);
      this.addBody(b);
    }
  }

  // ---------------------------------------------------------------- splitting
  splitPass() {
    let budget = 600000;
    for (let a = 0; a < this.active.length && budget > 0; a++) {
      const b = this.active[a];
      if (!b.alive || !b.needsSplitCheck || b.isBlackHole) continue;
      if (this.time - b.lastSplit < 0.25) continue;
      b.lastSplit = this.time; b.needsSplitCheck = false;
      budget -= b.w * b.h;
      this.split(b);
    }
  }

  split(b) {
    b.syncCOM();
    if (b.cells <= 0) { this.killBody(b); return; }
    const comp = b.components();
    if (comp.count <= 1) { b.recompute(true); if (b.cells < 4) this.dissolve(b); return; }
    const sizes = comp.sizes, lab = comp.labels, nc = comp.count;
    let largest = 1;
    for (let l = 2; l <= nc; l++) if (sizes[l] > sizes[largest]) largest = l;
    const bb = new Int32Array((nc + 1) * 4);
    for (let l = 0; l <= nc; l++) { bb[l * 4] = 1e9; bb[l * 4 + 1] = 1e9; bb[l * 4 + 2] = -1; bb[l * 4 + 3] = -1; }
    const w = b.w, h = b.h;
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      const l = lab[j * w + i];
      if (l === 0 || l === largest) continue;
      const o = l * 4;
      if (i < bb[o]) bb[o] = i; if (j < bb[o + 1]) bb[o + 1] = j; if (i > bb[o + 2]) bb[o + 2] = i; if (j > bb[o + 3]) bb[o + 3] = j;
    }
    const kids = new Array(nc + 1).fill(null);
    for (let l = 1; l <= nc; l++) {
      if (l === largest || sizes[l] < 4) continue;
      const o = l * 4;
      kids[l] = new Body(bb[o + 2] - bb[o] + 1, bb[o + 3] - bb[o + 1] + 1);
    }
    const c = b.cos, s = b.sin;
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      const idx = j * w + i, l = lab[idx];
      if (l === 0 || l === largest) continue;
      const m = b.mat[idx], col = b.col[idx];
      const k = kids[l];
      if (k) {
        const o = l * 4, ki = (j - bb[o + 1]) * k.w + (i - bb[o]);
        k.mat[ki] = m; k.col[ki] = col;
      } else {
        const ox = i + 0.5 - b.cx, oy = j + 0.5 - b.cy, wox = ox * c - oy * s, woy = ox * s + oy * c;
        this.cellToParticle(m, col, b.x + wox, b.y + woy, b.vx - b.omega * woy, b.vy + b.omega * wox, false);
      }
      b.clearCell(idx);
    }
    const t = this.tmp;
    for (let l = 1; l <= nc; l++) {
      const k = kids[l];
      if (!k) continue;
      const o = l * 4;
      k.angle = b.angle; k.updateTrig();
      k.recompute(false); // sets cx,cy (x,y garbage until set below)
      b.toWorld(k.cx + bb[o], k.cy + bb[o + 1], t);
      k.x = t[0]; k.y = t[1];
      const wox = k.x - b.x, woy = k.y - b.y;
      k.vx = b.vx - b.omega * woy; k.vy = b.vy + b.omega * wox; k.omega = b.omega;
      k.touched = true; k.isStar = false;
      if (b.isStar) k.glow = b.glow;
      this.addBody(k);
      k.active = true; this.active.push(k);
    }
    b.recompute(true);
    if (b.cells < 4) this.dissolve(b);
  }

  dissolve(b) {
    if (b.cells > 0) this.shatter(b, 5); else this.killBody(b);
  }

  // ---------------------------------------------------------------- stars
  stellarEvolution() {
    for (let a = 0; a < this.active.length; a++) {
      const b = this.active[a];
      if (!b.alive || b.isBlackHole) continue;
      if (!b.isStar && b.mass > STAR_MASS) this.ignite(b);
      else if (b.isStar && b.mass > NOVA_MASS) this.supernova(b);
      else if (b.isStar && b.mass < STAR_MASS * 0.35) { b.isStar = false; }
    }
  }

  ignite(b) {
    b.isStar = true;
    const hue = Math.min(1, Math.max(0, (b.mass - STAR_MASS) / 400000 + 0.3 + Math.random() * 0.2));
    setStarLook(b, hue);
    b.recompute(false);
    const R = Math.max(1, b.radius);
    for (let j = 0; j < b.h; j++) for (let i = 0; i < b.w; i++) {
      const idx = j * b.w + i;
      if (b.mat[idx] === 0) continue;
      const dx = i + 0.5 - b.cx, dy = j + 0.5 - b.cy;
      b.mat[idx] = PLASMA;
      b.col[idx] = starColor(b.starPal, Math.min(1, Math.sqrt(dx * dx + dy * dy) / R), Math.random() * 0.5 + 0.25);
    }
    b.markAllDirty();
    b.recompute(false);
    this.touch(b);
    this.addFx(0, b.x, b.y, R * 8, 2.0, 1, 0.9, 0.6, 1);
    this.addFx(1, b.x, b.y, R * 6, 2.0, 1, 0.85, 0.5, 0.8);
    this.shake += 15 * this.shakeScale(b.x, b.y);
    this.events++;
  }

  supernova(b) {
    if (!b.alive) return;
    const P = this.p, M = b.mass, R = Math.max(10, b.radius);
    const want = Math.min(16000, Math.max(3000, P.cap * 0.5));
    const prob = Math.min(1, want / Math.max(1, b.cells));
    const c = b.cos, s = b.sin;
    for (let j = 0; j < b.h; j++) for (let i = 0; i < b.w; i++) {
      const idx = j * b.w + i;
      if (b.mat[idx] === 0 || Math.random() >= prob) continue;
      const ox = i + 0.5 - b.cx, oy = j + 0.5 - b.cy, wox = ox * c - oy * s, woy = ox * s + oy * c;
      const d = Math.sqrt(wox * wox + woy * woy) + 1;
      const slow = Math.random() < 0.4;
      const v = slow ? 30 + 200 * Math.random() : 300 + 1100 * Math.random() * Math.random();
      const life = slow ? 0.6 + 0.4 * Math.random() : 1;
      P.add(b.x + wox, b.y + woy, b.vx + wox / d * v, b.vy + woy / d * v, PLASMA, HOT_LUT[200 + ((Math.random() * 55) | 0)], life, true);
    }
    const x = b.x, y = b.y, vx = b.vx, vy = b.vy;
    this.killBody(b);
    let rem;
    if (M > BH_REMNANT) rem = makeBlackHole(Math.max(80000, M * 0.3));
    else rem = makePlanet(this.rng, 9, 'rocky');
    if (!rem.isBlackHole) { for (let k = 0; k < rem.mat.length; k++) if (rem.mat[k]) { rem.mat[k] = METAL; rem.col[k] = rgba(200 + Math.random() * 55, 200, 230, 255); } rem.recompute(false); }
    rem.x = x; rem.y = y; rem.vx = vx; rem.vy = vy; rem.touched = true;
    this.addBody(rem);
    this.addFx(0, x, y, R * 14, 3.5, 1, 1, 0.95, 1);
    this.addFx(0, x, y, R * 5, 1.2, 1, 1, 1, 1);
    this.addFx(1, x, y, 5000, 6, 0.6, 0.8, 1, 0.9);
    this.addFx(1, x, y, 2600, 3.5, 1, 0.7, 0.4, 0.9);
    this.shake += 40 * this.shakeScale(x, y);
    this.blast(x, y, 3200, 500, R * 0.7);
    this.events++;
  }

  /** Radial impulse on particles and small bodies. */
  blast(x, y, radius, strength, inner = 0) {
    const P = this.p, r2 = radius * radius;
    for (let i = 0; i < P.count; i++) {
      const dx = P.x[i] - x, dy = P.y[i] - y, d2 = dx * dx + dy * dy;
      if (d2 > r2 || d2 < inner * inner) continue;
      const d = Math.sqrt(d2) + 1, f = strength * (1 - d / radius) / d;
      P.vx[i] += dx * f; P.vy[i] += dy * f;
    }
    for (let a = 0; a < this.active.length; a++) {
      const b = this.active[a];
      if (!b.alive || b.isBlackHole || b.isStar) continue;
      const dx = b.x - x, dy = b.y - y, d2 = dx * dx + dy * dy;
      if (d2 > r2 || d2 < 1) continue;
      const d = Math.sqrt(d2), f = strength * 0.4 * (1 - d / radius) / d * Math.min(1, 3000 / Math.max(1, b.mass));
      b.vx += dx * f; b.vy += dy * f;
    }
  }

  shakeScale(x, y) {
    const dx = x - this.ship.x, dy = y - this.ship.y;
    return 1 / (1 + (dx * dx + dy * dy) / (2500 * 2500));
  }

  // ---------------------------------------------------------------- projectiles
  fireBolt(x, y, vx, vy) { this.addProj(0, x, y, vx, vy, 1.4); }
  fireTorpedo(x, y, vx, vy, tx, ty) {
    const i = this.addProj(1, x, y, vx, vy, 12);
    if (i < 0) return;
    // home on the body nearest the aim point
    let best = null, bd = 900 * 900;
    for (const b of this.active) {
      if (!b.alive) continue;
      const dx = b.x - tx, dy = b.y - ty, d2 = Math.max(0, Math.sqrt(dx * dx + dy * dy) - b.radius) ** 2;
      if (d2 < bd) { bd = d2; best = b; }
    }
    this.prTarget[i] = best; this.prTX[i] = tx; this.prTY[i] = ty;
  }
  addProj(type, x, y, vx, vy, life) {
    if (this.prN >= MAX_PROJ) return -1;
    const i = this.prN++;
    this.prType[i] = type; this.prX[i] = x; this.prY[i] = y; this.prVX[i] = vx; this.prVY[i] = vy; this.prLife[i] = life; this.prTarget[i] = null;
    return i;
  }
  removeProj(i) {
    const l = --this.prN;
    if (i !== l) {
      this.prType[i] = this.prType[l]; this.prX[i] = this.prX[l]; this.prY[i] = this.prY[l];
      this.prVX[i] = this.prVX[l]; this.prVY[i] = this.prVY[l]; this.prLife[i] = this.prLife[l];
      this.prTX[i] = this.prTX[l]; this.prTY[i] = this.prTY[l]; this.prTarget[i] = this.prTarget[l];
    }
    this.prTarget[l] = null;
  }
  stepProjectiles(dt) {
    for (let i = this.prN - 1; i >= 0; i--) {
      const type = this.prType[i];
      let vx = this.prVX[i], vy = this.prVY[i];
      if (type === 1) {
        const tg = this.prTarget[i];
        let tx = this.prTX[i], ty = this.prTY[i];
        if (tg && tg.alive) { tx = tg.x; ty = tg.y; }
        const sp = Math.sqrt(vx * vx + vy * vy) + 1e-6;
        let dx = tx - this.prX[i], dy = ty - this.prY[i];
        const dl = Math.sqrt(dx * dx + dy * dy) + 1e-6; dx /= dl; dy /= dl;
        // relative to target velocity
        const tvx = tg && tg.alive ? tg.vx : 0, tvy = tg && tg.alive ? tg.vy : 0;
        let rvx = vx - tvx, rvy = vy - tvy;
        rvx += dx * 700 * dt; rvy += dy * 700 * dt;
        const rs = Math.sqrt(rvx * rvx + rvy * rvy);
        // damp lateral motion so it homes instead of orbiting
        const along = rvx * dx + rvy * dy;
        rvx = dx * along + (rvx - dx * along) * Math.exp(-2.5 * dt);
        rvy = dy * along + (rvy - dy * along) * Math.exp(-2.5 * dt);
        if (rs > 1000) { rvx *= 1000 / rs; rvy *= 1000 / rs; }
        vx = rvx + tvx; vy = rvy + tvy;
        void sp;
      }
      const ox = this.prX[i], oy = this.prY[i];
      const nx = ox + vx * dt, ny = oy + vy * dt;
      const segx = nx - ox, segy = ny - oy, seg = Math.sqrt(segx * segx + segy * segy);
      const steps = Math.max(1, Math.ceil(seg / 2));
      let hit = null, hx = nx, hy = ny;
      for (let k = 1; k <= steps; k++) {
        const qx = ox + segx * k / steps, qy = oy + segy * k / steps;
        const b = this.solidAt(qx, qy);
        if (b) { hit = b; hx = qx; hy = qy; break; }
      }
      this.prX[i] = nx; this.prY[i] = ny; this.prVX[i] = vx; this.prVY[i] = vy;
      this.prLife[i] -= dt;
      if (hit) {
        if (hit.isBlackHole) { this.addFx(0, hx, hy, 30, 0.3, 0.7, 0.5, 1, 0.7); this.removeProj(i); continue; }
        if (type === 0) {
          this.crater(hit, hx, hy, 4, 90, 40, -vx * 0.05, -vy * 0.05);
          this.addFx(0, hx, hy, 26, 0.25, 1, 0.8, 0.4, 0.9);
        } else this.torpedoBlast(hx, hy, hit);
        this.removeProj(i);
        continue;
      }
      if (this.prLife[i] <= 0) {
        if (type === 1) this.torpedoBlast(nx, ny, null);
        this.removeProj(i);
      }
    }
  }
  torpedoBlast(x, y, hit) {
    if (hit && hit.isStar) { this.supernova(hit); return; }
    const R = 40;
    for (let a = 0; a < this.active.length; a++) {
      const b = this.active[a];
      if (!b.alive || b.isBlackHole) continue;
      const dx = b.x - x, dy = b.y - y, rr = b.radius + R;
      if (dx * dx + dy * dy > rr * rr) continue;
      this.crater(b, x, y, R, 220, 2500, 0, 0);
    }
    this.blast(x, y, 420, 260, 0);
    this.addFx(0, x, y, 260, 1.2, 1, 0.75, 0.4, 1);
    this.addFx(0, x, y, 90, 0.5, 1, 1, 0.9, 1);
    this.addFx(1, x, y, 520, 1.1, 1, 0.7, 0.4, 0.8);
    this.shake += 18 * this.shakeScale(x, y);
  }

  // ---------------------------------------------------------------- effects
  addFx(kind, x, y, r, life, cr, cg, cb, a) {
    let i = this.fxN;
    if (i >= MAX_FX) { i = (Math.random() * MAX_FX) | 0; } else this.fxN++;
    this.fxKind[i] = kind; this.fxX[i] = x; this.fxY[i] = y; this.fxR[i] = r; this.fxLife[i] = life; this.fxMax[i] = life;
    this.fxCol[i * 3] = cr; this.fxCol[i * 3 + 1] = cg; this.fxCol[i * 3 + 2] = cb; this.fxA[i] = a;
  }
  stepFx(dt) {
    for (let i = this.fxN - 1; i >= 0; i--) {
      this.fxLife[i] -= dt;
      if (this.fxLife[i] <= 0) {
        const l = --this.fxN;
        if (i !== l) {
          this.fxKind[i] = this.fxKind[l]; this.fxX[i] = this.fxX[l]; this.fxY[i] = this.fxY[l]; this.fxR[i] = this.fxR[l];
          this.fxLife[i] = this.fxLife[l]; this.fxMax[i] = this.fxMax[l]; this.fxA[i] = this.fxA[l];
          this.fxCol[i * 3] = this.fxCol[l * 3]; this.fxCol[i * 3 + 1] = this.fxCol[l * 3 + 1]; this.fxCol[i * 3 + 2] = this.fxCol[l * 3 + 2];
        }
      }
    }
  }

  // ---------------------------------------------------------------- spawning / queries
  spawn(kind, x, y, vx, vy) {
    const b = spawnBody(kind, this.rng);
    b.x = x; b.y = y; b.vx = vx; b.vy = vy; b.touched = true;
    b.omega = b.isBlackHole ? 0 : (Math.random() - 0.5) * 0.2;
    this.addBody(b);
    this.addFx(0, x, y, Math.max(40, b.radius * 2.5), 0.6, 0.6, 0.8, 1, 0.7);
    return b;
  }
  nearestMajor(x, y, exclude = null) {
    let best = null, bd = Infinity;
    for (const b of this.major) {
      if (b === exclude || !b.alive) continue;
      const dx = b.x - x, dy = b.y - y, d = Math.sqrt(dx * dx + dy * dy) - b.radius;
      // weight by mass so big things win at range
      const score = d / Math.sqrt(Math.max(1, b.mass) / 1000);
      if (score < bd) { bd = score; best = b; }
    }
    return best;
  }
  nearestBody(x, y, minCells = 0) {
    let best = null, bd = Infinity;
    for (const b of this.bodies) {
      if (!b.alive || (!b.isBlackHole && b.cells < minCells)) continue;
      const dx = b.x - x, dy = b.y - y, d = Math.sqrt(dx * dx + dy * dy) - b.radius;
      if (d < bd) { bd = d; best = b; }
    }
    return best;
  }

  /** Ship vs bodies: push out radially, kill inward velocity, inherit surface velocity. */
  shipCollide(ship) {
    const R = 6;
    for (let iter = 0; iter < 3; iter++) {
      let b = this.solidAt(ship.x, ship.y);
      if (!b) {
        for (let k = 0; k < 8 && !b; k++) {
          const a = k * 0.785398;
          b = this.solidAt(ship.x + Math.cos(a) * R, ship.y + Math.sin(a) * R);
        }
      }
      if (!b || b.isBlackHole) return;
      let nx = ship.x - b.x, ny = ship.y - b.y;
      const nl = Math.sqrt(nx * nx + ny * ny) + 1e-6; nx /= nl; ny /= nl;
      let moved = 0;
      for (let k = 0; k < 120; k++) {
        ship.x += nx; ship.y += ny; moved++;
        if (!this.solidAt(ship.x, ship.y) && !this.solidAt(ship.x - nx * R, ship.y - ny * R)) break;
      }
      const ox = ship.x - b.x, oy = ship.y - b.y;
      const svx = b.vx - b.omega * oy, svy = b.vy + b.omega * ox;
      let rvx = ship.vx - svx, rvy = ship.vy - svy;
      const vn = rvx * nx + rvy * ny;
      if (vn < 0) { rvx -= vn * nx; rvy -= vn * ny; }
      rvx *= 0.92; rvy *= 0.92;
      ship.vx = svx + rvx; ship.vy = svy + rvy;
      ship.landedOn = b;
      if (moved < 2) return;
    }
  }
}

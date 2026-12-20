// Renderer-agnostic primitive lists (camera-relative world units, premultiplied colours).
// tri: x,y,r,g,b,a per vertex (a=0 => additive). glow: x,y,radius,r,g,b,a,kind,param.
import { TOOLS } from './ship.js';
import { SPAWN_RADIUS } from './gen.js';

export const GLOW_STRIDE = 9;
export const GLOW_SOFT = 0, GLOW_RING = 1, GLOW_BH = 2, GLOW_DISC = 3;

export class Prims {
  constructor() {
    this.tri = new Float32Array(6 * 3 * 8000); this.nTri = 0; // vertex count
    this.under = new Float32Array(GLOW_STRIDE * 2048); this.nUnder = 0;
    this.over = new Float32Array(GLOW_STRIDE * 4096); this.nOver = 0;
    this.streaks = new Float64Array(160 * 2); this.streakInit = false;
  }
  reset() { this.nTri = 0; this.nUnder = 0; this.nOver = 0; }
  vert(x, y, r, g, b, a, add) {
    if (this.nTri * 6 + 6 > this.tri.length) return;
    const o = this.nTri * 6, t = this.tri;
    t[o] = x; t[o + 1] = y; t[o + 2] = r * a; t[o + 3] = g * a; t[o + 4] = b * a; t[o + 5] = add ? 0 : a;
    this.nTri++;
  }
  triangle(x1, y1, x2, y2, x3, y3, r, g, b, a, add = false) {
    this.vert(x1, y1, r, g, b, a, add); this.vert(x2, y2, r, g, b, a, add); this.vert(x3, y3, r, g, b, a, add);
  }
  line(x1, y1, x2, y2, w, r, g, b, a, add = false) {
    let dx = x2 - x1, dy = y2 - y1;
    const l = Math.sqrt(dx * dx + dy * dy) || 1;
    const nx = -dy / l * w * 0.5, ny = dx / l * w * 0.5;
    this.triangle(x1 + nx, y1 + ny, x2 + nx, y2 + ny, x2 - nx, y2 - ny, r, g, b, a, add);
    this.triangle(x1 + nx, y1 + ny, x2 - nx, y2 - ny, x1 - nx, y1 - ny, r, g, b, a, add);
  }
  circle(x, y, rad, w, r, g, b, a, add = false, seg = 48) {
    let px = x + rad, py = y;
    for (let i = 1; i <= seg; i++) {
      const t = i / seg * Math.PI * 2, qx = x + Math.cos(t) * rad, qy = y + Math.sin(t) * rad;
      this.line(px, py, qx, qy, w, r, g, b, a, add);
      px = qx; py = qy;
    }
  }
  glow(layer, x, y, rad, r, g, b, a, kind = 0, param = 0) {
    const arr = layer === 0 ? this.under : this.over;
    const n = layer === 0 ? this.nUnder : this.nOver;
    if ((n + 1) * GLOW_STRIDE > arr.length) return;
    const o = n * GLOW_STRIDE;
    arr[o] = x; arr[o + 1] = y; arr[o + 2] = rad; arr[o + 3] = r; arr[o + 4] = g; arr[o + 5] = b; arr[o + 6] = a; arr[o + 7] = kind; arr[o + 8] = param;
    if (layer === 0) this.nUnder++; else this.nOver++;
  }
}

/** Fill prims for one frame. view = {camX, camY, zoom, w, h, time}. */
export function buildPrims(P, world, ship, input, view, showUI) {
  P.reset();
  const cx = view.camX, cy = view.camY, z = view.zoom;
  const hw = view.w / 2 / z, hh = view.h / 2 / z;
  const vis = (x, y, r) => Math.abs(x - cx) < hw + r && Math.abs(y - cy) < hh + r;
  const px = 1 / z; // one screen pixel in world units
  // ---- star halos, atmospheres, black holes
  for (const b of world.bodies) {
    if (!b.alive) continue;
    if (b.isStar && b.glow) {
      const g = b.glow, R = b.radius;
      if (vis(b.x, b.y, R * 9)) {
        P.glow(0, b.x - cx, b.y - cy, R * 9, g[0], g[1], g[2], 0.22);
        P.glow(0, b.x - cx, b.y - cy, R * 3.2, g[0], g[1], g[2], 0.55);
        P.glow(1, b.x - cx, b.y - cy, R * 1.45, g[0] * 0.9 + 0.1, g[1] * 0.9 + 0.1, g[2] * 0.9 + 0.1, 0.45);
      }
    } else if (b.isBlackHole) {
      const R = b.horizon * 9;
      if (vis(b.x, b.y, R)) {
        P.glow(0, b.x - cx, b.y - cy, b.horizon * 14, 0.5, 0.35, 0.9, 0.25);
        P.glow(1, b.x - cx, b.y - cy, R, 1, 0.62, 0.32, 1, GLOW_BH, b.horizon / R);
      }
    } else if (b.atmo && b.cells > 2000) {
      const R = b.radius;
      if (vis(b.x, b.y, R * 1.4)) P.glow(0, b.x - cx, b.y - cy, R * 1.13, b.atmo[0] / 255, b.atmo[1] / 255, b.atmo[2] / 255, 0.42, GLOW_RING, 0.065);
    } else if (b.glow && b.cells > 0) { // ex-star chunks keep glowing a bit
      if (vis(b.x, b.y, b.radius * 3)) P.glow(0, b.x - cx, b.y - cy, b.radius * 3, b.glow[0], b.glow[1], b.glow[2], 0.3);
    }
  }
  // ---- effects
  for (let i = 0; i < world.fxN; i++) {
    const t = world.fxLife[i] / world.fxMax[i]; // 1 -> 0
    const x = world.fxX[i] - cx, y = world.fxY[i] - cy, R = world.fxR[i];
    const cr = world.fxCol[i * 3], cg = world.fxCol[i * 3 + 1], cb = world.fxCol[i * 3 + 2], a = world.fxA[i];
    if (world.fxKind[i] === 0) {
      const rr = R * (0.5 + 0.5 * Math.sqrt(1 - t) + 0.2);
      if (vis(world.fxX[i], world.fxY[i], rr)) P.glow(1, x, y, rr, cr, cg, cb, a * t * t * 1.4);
    } else {
      const rr = R * Math.sqrt(1 - t) + 10;
      if (vis(world.fxX[i], world.fxY[i], rr)) P.glow(1, x, y, rr, cr, cg, cb, a * t * 0.75, GLOW_RING, 0.012 + 0.03 * t);
    }
  }
  // ---- projectiles
  for (let i = 0; i < world.prN; i++) {
    const x = world.prX[i] - cx, y = world.prY[i] - cy;
    if (!vis(world.prX[i], world.prY[i], 200)) continue;
    const vx = world.prVX[i], vy = world.prVY[i];
    if (world.prType[i] === 0) {
      const tl = 0.018;
      P.line(x - vx * tl, y - vy * tl, x, y, Math.max(2.2 * px, 1.4), 1, 0.85, 0.5, 1, true);
      P.glow(1, x, y, Math.max(10, 8 * px), 1, 0.7, 0.3, 0.8);
    } else {
      const sp = Math.sqrt(vx * vx + vy * vy) + 1e-6, ux = vx / sp, uy = vy / sp;
      const s = Math.max(5, 6 * px);
      P.triangle(x + ux * s * 1.6, y + uy * s * 1.6, x - uy * s * 0.6, y + ux * s * 0.6, x + uy * s * 0.6, y - ux * s * 0.6, 1, 0.9, 0.8, 1);
      P.line(x, y, x - ux * Math.min(160, sp * 0.12), y - uy * Math.min(160, sp * 0.12), s * 0.8, 1, 0.45, 0.2, 0.9, true);
      P.glow(1, x, y, Math.max(40, 30 * px), 1, 0.4, 0.25, 0.9);
      P.glow(1, x, y, Math.max(14, 10 * px), 1, 0.9, 0.7, 1);
    }
  }
  // ---- warp streaks
  const sp = ship.speed;
  if (sp > 1500) {
    const s = P.streaks;
    const ux = ship.vx / sp, uy = ship.vy / sp;
    if (!P.streakInit) { for (let i = 0; i < s.length; i += 2) { s[i] = cx + (Math.random() - 0.5) * hw * 2; s[i + 1] = cy + (Math.random() - 0.5) * hh * 2; } P.streakInit = true; }
    const len = Math.min(sp * 0.06, hw * 1.5);
    const a = Math.min(1, (sp - 1500) / 6000);
    for (let i = 0; i < s.length; i += 2) {
      if (!vis(s[i], s[i + 1], len) || Math.random() < 0.01) {
        s[i] = cx + ux * hw * 1.2 + (Math.random() - 0.5) * hw * 2.4 + ux * Math.random() * hw;
        s[i + 1] = cy + uy * hh * 1.2 + (Math.random() - 0.5) * hh * 2.4 + uy * Math.random() * hh;
      }
      const x = s[i] - cx, y = s[i + 1] - cy;
      P.line(x, y, x - ux * len, y - uy * len, 1.3 * px, 0.6, 0.8, 1, 0.5 * a, true);
    }
  } else P.streakInit = false;

  // ---- ship + tool visuals
  const sx = ship.x - cx, sy = ship.y - cy;
  const fx = Math.cos(ship.angle), fy = Math.sin(ship.angle), rx = -fy, ry = fx;
  const S = Math.max(1, 20 / (16 * z)); // keep the ship >= ~20px on screen
  const tf = (lx, ly) => [sx + (fx * lx + rx * ly) * S, sy + (fy * lx + ry * ly) * S];
  const tc = TOOLS[ship.tool].color;
  if (ship.thrusting || ship.warping) {
    const f = ship.warping ? 2.2 : ship.boosting ? 1.8 : 1;
    const fl = (8 + Math.random() * 6) * f;
    const [a1x, a1y] = tf(-5, -2.6), [a2x, a2y] = tf(-5, 2.6), [a3x, a3y] = tf(-5 - fl, 0);
    const col = ship.warping ? [0.5, 0.7, 1] : [1, 0.6, 0.25];
    P.triangle(a1x, a1y, a2x, a2y, a3x, a3y, col[0], col[1], col[2], 0.9, true);
    const [g1x, g1y] = tf(-7 - fl * 0.3, 0);
    P.glow(1, g1x, g1y, (10 + fl) * S, col[0], col[1], col[2], 0.55);
  }
  // hull
  const pts = [tf(11, 0), tf(-6, -7.5), tf(-3, 0), tf(-6, 7.5)];
  P.triangle(pts[0][0], pts[0][1], pts[1][0], pts[1][1], pts[2][0], pts[2][1], 0.78, 0.84, 0.92, 1);
  P.triangle(pts[0][0], pts[0][1], pts[2][0], pts[2][1], pts[3][0], pts[3][1], 0.6, 0.66, 0.76, 1);
  const c1 = tf(5, 0), c2 = tf(0, -2), c3 = tf(0, 2);
  P.triangle(c1[0], c1[1], c2[0], c2[1], c3[0], c3[1], 0.35, 0.85, 1, 1);
  const w1 = tf(-6, -7.5), w2 = tf(-2.5, -6.5), w3 = tf(-6, 7.5), w4 = tf(-2.5, 6.5);
  P.line(w1[0], w1[1], w2[0], w2[1], 1.4 * S, tc[0], tc[1], tc[2], 1);
  P.line(w3[0], w3[1], w4[0], w4[1], 1.4 * S, tc[0], tc[1], tc[2], 1);
  const n0 = tf(11, 0), n1 = tf(14, 0);
  P.line(n0[0], n0[1], n1[0], n1[1], 1.6 * S, tc[0], tc[1], tc[2], 1);
  if (ship.flash > 0) { P.glow(1, n1[0], n1[1], 16 * S, tc[0], tc[1], tc[2], ship.flash * 0.8); ship.flash = Math.max(0, ship.flash - 0.15); }

  const nx = ship.x + fx * 12 - cx, ny = ship.y + fy * 12 - cy;
  if (ship.beamOn) {
    const ex = nx + ship.beamDX * ship.beamLen, ey = ny + ship.beamDY * ship.beamLen;
    const jitter = 0.7 + Math.random() * 0.5;
    P.line(nx, ny, ex, ey, Math.max(5 * px, 3) * jitter, 0.2, 1, 0.8, 0.5, true);
    P.line(nx, ny, ex, ey, Math.max(1.8 * px, 1), 0.85, 1, 0.95, 1, true);
    if (ship.beamHit) { P.glow(1, ex, ey, Math.max(26, 18 * px), 0.4, 1, 0.8, 1); P.glow(1, ex, ey, Math.max(8, 6 * px), 1, 1, 1, 1); }
  }
  if (ship.tractorOn) {
    const L = 700, dx = ship.beamDX, dy = ship.beamDY, ox = -dy, oy = dx;
    const w0 = 40, w1 = 40 + L * 0.25;
    const pulse = 0.12 + 0.06 * Math.sin(view.time * 10);
    P.triangle(nx + ox * w0 * 0.3, ny + oy * w0 * 0.3, nx + dx * L + ox * w1, ny + dy * L + oy * w1, nx + dx * L - ox * w1, ny + dy * L - oy * w1, 0.3, 0.9, 1, pulse, true);
    P.triangle(nx + ox * w0 * 0.3, ny + oy * w0 * 0.3, nx + dx * L - ox * w1, ny + dy * L - oy * w1, nx - ox * w0 * 0.3, ny - oy * w0 * 0.3, 0.3, 0.9, 1, pulse, true);
  }
  if (world.well.on) {
    const wx = world.well.x - cx, wy = world.well.y - cy;
    const pos = world.well.sign > 0;
    const col = pos ? [0.65, 0.45, 1] : [1, 0.5, 0.35];
    const ph = (view.time * (pos ? -1.2 : 1.2)) % 1;
    const pp = (ph + 1) % 1;
    P.glow(1, wx, wy, 500, col[0], col[1], col[2], 0.5, GLOW_RING, 0.02);
    P.glow(1, wx, wy, 500 * (pos ? 1 - pp : pp) + 10, col[0], col[1], col[2], 0.6, GLOW_RING, 0.04);
    P.glow(1, wx, wy, 120, col[0], col[1], col[2], 0.6);
  }
  if (!showUI) return;
  // ---- reticle / tool previews
  const ax = input.aimX - cx, ay = input.aimY - cy;
  const rs = 9 * px;
  P.line(ax - rs, ay, ax - rs * 0.35, ay, 1.5 * px, 1, 1, 1, 0.75);
  P.line(ax + rs * 0.35, ay, ax + rs, ay, 1.5 * px, 1, 1, 1, 0.75);
  P.line(ax, ay - rs, ax, ay - rs * 0.35, 1.5 * px, 1, 1, 1, 0.75);
  P.line(ax, ay + rs * 0.35, ax, ay + rs, 1.5 * px, 1, 1, 1, 0.75);
  const tool = TOOLS[ship.tool].id;
  if (tool === 'spawner') {
    const R = SPAWN_RADIUS[ship.spawnKind];
    P.circle(ax, ay, R, 1.5 * px, 0.5, 0.9, 1, 0.6, false, 40);
  } else if (tool === 'well' && !world.well.on) {
    P.circle(ax, ay, 500, 1 * px, 0.7, 0.5, 1, 0.25, false, 64);
  }
}

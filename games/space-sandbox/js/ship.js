// Player craft + mounted tools.
import { G } from './gen.js';
import { CANNON_MATS, PLASMA, matColor, HOT_LUT } from './materials.js';
import { SPAWN_KINDS } from './gen.js';

export const TOOLS = [
  { id: 'blaster', name: 'Blaster', alt: 'Scatter shot', color: [1, 0.75, 0.35] },
  { id: 'beam', name: 'Disintegrator', alt: 'Tractor beam', color: [0.45, 1, 0.85] },
  { id: 'cannon', name: 'Matter Cannon', alt: 'Wide build spray', color: [0.75, 0.8, 1] },
  { id: 'well', name: 'Gravity Well', alt: 'Repulsor', color: [0.7, 0.5, 1] },
  { id: 'spawner', name: 'Spawner', alt: 'Spawn in orbit', color: [0.5, 0.9, 1] },
  { id: 'nova', name: 'Nova Torpedo', alt: 'Torpedo', color: [1, 0.45, 0.3] },
];

const THRUST = 280, BOOST = 6, WARP_MAX = 20000;

export class Ship {
  constructor(x, y) {
    this.x = x; this.y = y; this.vx = 0; this.vy = 0; this.angle = 0;
    this.assist = true; this.tool = 0; this.matIdx = 0; this.spawnKind = 2;
    this.warp = 0; this.warping = false;
    this.fireCd = 0; this.thrusting = 0; this.boosting = false;
    this.beamOn = false; this.beamLen = 0; this.beamHit = false; this.tractorOn = false;
    this.landedOn = null; this.nearest = null; this.refBody = null;
    this.flash = 0;
  }
  get mat() { return CANNON_MATS[this.matIdx]; }
  get speed() { return Math.sqrt(this.vx * this.vx + this.vy * this.vy); }

  update(world, input, dt) {
    const k = input.keys;
    const ax0 = input.aimX - this.x, ay0 = input.aimY - this.y;
    if (ax0 * ax0 + ay0 * ay0 > 4) {
      const target = Math.atan2(ay0, ax0);
      let d = target - this.angle;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      this.angle += d * Math.min(1, dt * 22);
    }
    const fx = Math.cos(this.angle), fy = Math.sin(this.angle);
    const rx = -fy, ry = fx;
    let tx = 0, ty = 0;
    if (k.KeyW || k.ArrowUp) { tx += fx; ty += fy; }
    if (k.KeyS || k.ArrowDown) { tx -= fx * 0.7; ty -= fy * 0.7; }
    if (k.KeyA || k.ArrowLeft) { tx -= rx * 0.8; ty -= ry * 0.8; }
    if (k.KeyD || k.ArrowRight) { tx += rx * 0.8; ty += ry * 0.8; }
    this.boosting = !!(k.ShiftLeft || k.ShiftRight);
    const thrusting = tx !== 0 || ty !== 0;
    this.thrusting = thrusting ? (k.KeyW || k.ArrowUp ? 1 : 0.5) : 0;
    this.landedOn = null;
    // ---------- warp drive
    if (k.KeyF) {
      this.warping = true;
      this.warp = Math.min(WARP_MAX, Math.max(this.warp, 400, this.speed) * Math.exp(1.6 * dt));
      this.vx = fx * this.warp; this.vy = fy * this.warp;
      this.x += this.vx * dt; this.y += this.vy * dt;
      this.beamOn = false; this.tractorOn = false; world.well.on = false; world.tractor.on = false;
      return;
    }
    if (this.warping) {
      this.warp *= Math.exp(-2.2 * dt);
      const sp = this.speed + 1e-6;
      this.vx = this.vx / sp * this.warp; this.vy = this.vy / sp * this.warp;
      if (this.warp < 250) { this.warping = false; this.warp = 0; }
      this.x += this.vx * dt; this.y += this.vy * dt;
      world.well.on = false; world.tractor.on = false; this.beamOn = false;
      return;
    }
    // ---------- gravity
    let gax = 0, gay = 0;
    const maj = world.major;
    for (let i = 0; i < maj.length; i++) {
      const b = maj[i];
      const dx = b.x - this.x, dy = b.y - this.y;
      const e = b.isBlackHole ? b.horizon * 1.5 : b.radius * 0.4;
      const r2 = dx * dx + dy * dy + e * e + 25;
      const inv = G * b.mass / (r2 * Math.sqrt(r2));
      gax += dx * inv; gay += dy * inv;
    }
    let ax = gax, ay = gay;
    const acc = THRUST * (this.boosting ? BOOST : 1);
    if (thrusting) {
      const tl = Math.sqrt(tx * tx + ty * ty);
      ax += tx / tl * acc * Math.min(1, tl); ay += ty / tl * acc * Math.min(1, tl);
    }
    // ---------- flight assist: hold station relative to the dominant nearby body
    const ref = world.nearestMajor(this.x, this.y);
    this.refBody = ref;
    let rvx = 0, rvy = 0;
    if (ref) {
      const dx = ref.x - this.x, dy = ref.y - this.y, d = Math.sqrt(dx * dx + dy * dy);
      if (d < ref.radius * 6 + 1500) { rvx = ref.vx; rvy = ref.vy; } else this.refBody = null;
    }
    if (this.assist) {
      const dvx = rvx - this.vx, dvy = rvy - this.vy, dv = Math.sqrt(dvx * dvx + dvy * dvy);
      if (!thrusting) {
        // cancel gravity and damp drift
        ax -= gax; ay -= gay;
        if (dv > 1e-3) { const a = Math.min(dv * 2.5, 600); ax += dvx / dv * a; ay += dvy / dv * a; }
      } else {
        // damp lateral drift so the ship goes where it points
        const tl = Math.sqrt(tx * tx + ty * ty), ux = tx / tl, uy = ty / tl;
        const along = -(dvx * ux + dvy * uy);
        const lx = -dvx - along * ux, ly = -dvy - along * uy;
        ax -= lx * 1.2; ay -= ly * 1.2;
      }
    }
    this.vx += ax * dt; this.vy += ay * dt;
    this.x += this.vx * dt; this.y += this.vy * dt;
    world.shipCollide(this);
    this.useTools(world, input, dt, fx, fy);
  }

  useTools(world, input, dt, fx, fy) {
    const lmb = input.mouse[0], rmb = input.mouse[2];
    const nx = this.x + fx * 12, ny = this.y + fy * 12;
    let adx = input.aimX - nx, ady = input.aimY - ny;
    const adl = Math.sqrt(adx * adx + ady * ady) + 1e-6;
    adx /= adl; ady /= adl;
    this.fireCd -= dt;
    world.well.on = false; world.tractor.on = false;
    this.beamOn = false; this.tractorOn = false;
    const clicksL = input.takeClick(0), clicksR = input.takeClick(2);
    switch (TOOLS[this.tool].id) {
      case 'blaster':
        if (lmb && this.fireCd <= 0) {
          world.fireBolt(nx, ny, this.vx + adx * 1700, this.vy + ady * 1700);
          this.fireCd = 0.085; this.flash = 1;
        } else if (rmb && this.fireCd <= 0) {
          for (let k = -3; k <= 3; k++) {
            const a = Math.atan2(ady, adx) + k * 0.06 + (Math.random() - 0.5) * 0.03;
            world.fireBolt(nx, ny, this.vx + Math.cos(a) * 1500, this.vy + Math.sin(a) * 1500);
          }
          this.fireCd = 0.4; this.flash = 1;
        }
        break;
      case 'beam': {
        if (lmb) {
          const maxLen = Math.min(700, adl);
          const t = world.castRay(nx, ny, adx, ady, maxLen);
          this.beamOn = true; this.beamHit = t >= 0; this.beamLen = t >= 0 ? t : maxLen;
          this.beamDX = adx; this.beamDY = ady;
          if (t >= 0) {
            const b = world.hitBody;
            if (b && !b.isBlackHole) {
              const hx = nx + adx * (t + 1.5), hy = ny + ady * (t + 1.5);
              world.crater(b, hx, hy, 3, 14, 30, -adx * 18, -ady * 18);
            }
          }
        } else if (rmb) {
          const tr = world.tractor;
          tr.on = true; tr.x = nx; tr.y = ny; tr.dx = adx; tr.dy = ady; tr.len = 700; tr.vx = this.vx; tr.vy = this.vy;
          this.tractorOn = true; this.beamDX = adx; this.beamDY = ady;
        }
        break;
      }
      case 'cannon': {
        if (lmb || rmb) {
          const n = lmb ? 7 : 10;
          const base = Math.atan2(ady, adx);
          const m = this.mat;
          for (let k = 0; k < n; k++) {
            const spread = lmb ? 0.06 : 0.7;
            const a = base + (Math.random() - 0.5) * spread;
            const v = lmb ? 380 + Math.random() * 80 : 40 + Math.random() * 70;
            const col = m === PLASMA ? HOT_LUT[210 + ((Math.random() * 45) | 0)] : matColor(m, Math.random());
            const off = Math.random() * 6;
            world.p.add(nx + Math.cos(a) * off, ny + Math.sin(a) * off, this.vx + Math.cos(a) * v, this.vy + Math.sin(a) * v,
              m, m === PLASMA ? col : (col | 0xff000000) >>> 0, m === PLASMA ? 1 : 0, true);
          }
          this.flash = 0.5;
        }
        break;
      }
      case 'well': {
        if (lmb || rmb) {
          const w = world.well;
          w.on = true; w.x = input.aimX; w.y = input.aimY; w.vx = this.vx; w.vy = this.vy; w.sign = lmb ? 1 : -1;
        }
        break;
      }
      case 'spawner': {
        if (clicksL > 0) world.spawn(this.spawnKind, input.aimX, input.aimY, this.vx, this.vy);
        if (clicksR > 0) {
          const host = world.nearestMajor(input.aimX, input.aimY);
          let vx = this.vx, vy = this.vy;
          if (host) {
            const dx = input.aimX - host.x, dy = input.aimY - host.y, d = Math.sqrt(dx * dx + dy * dy) + 1;
            const v = Math.sqrt(G * host.mass / d);
            vx = host.vx - dy / d * v; vy = host.vy + dx / d * v;
          }
          world.spawn(this.spawnKind, input.aimX, input.aimY, vx, vy);
        }
        break;
      }
      case 'nova': {
        if ((lmb || rmb) && this.fireCd <= 0) {
          world.fireTorpedo(nx, ny, this.vx + adx * 160, this.vy + ady * 160, input.aimX, input.aimY);
          this.fireCd = 0.9; this.flash = 1;
        }
        break;
      }
    }
  }
}
export { SPAWN_KINDS };

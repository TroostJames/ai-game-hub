// Rigid pixel body: a grid of material cells that translates and rotates.
// Grid coords (gx,gy): cell (i,j) covers [i,i+1)x[j,j+1). (cx,cy) = centre of mass in grid
// coords; (x,y) = world position of the COM. world = (x,y) + R(angle) * (g - c).
import { DENSITY } from './materials.js';

let NEXT_ID = 1;
let labelBuf = new Int32Array(1 << 16);
let stackBuf = new Int32Array(1 << 16);

export class Body {
  constructor(w, h) {
    this.id = NEXT_ID++;
    this.w = Math.max(1, w | 0); this.h = Math.max(1, h | 0);
    this.mat = new Uint8Array(this.w * this.h);
    this.col = new Uint32Array(this.w * this.h);
    this.cx = this.w / 2; this.cy = this.h / 2;
    this.smx = 0; this.smy = 0; // sum of density * cell-centre (grid coords)
    this.x = 0; this.y = 0; this.vx = 0; this.vy = 0;
    this.angle = 0; this.omega = 0; this.cos = 1; this.sin = 0;
    this.ax = 0; this.ay = 0;
    this.mass = 0; this.cells = 0; this.I = 1; this.radius = 1;
    this.isStar = false; this.isBlackHole = false; this.horizon = 0;
    this.starPal = null; this.glow = null; this.atmo = null;
    this.alive = true; this.active = false; this.touched = false; this.sector = null;
    this.needsSplitCheck = false; this.lastSplit = -1e9;
    this.comDirty = false; this.reshapes = 0; this.lastOx = 0; this.lastOy = 0;
    // texture dirty rect (inclusive) + realloc flag for renderers
    this.dirty = true; this.dx0 = 0; this.dy0 = 0; this.dx1 = this.w - 1; this.dy1 = this.h - 1;
    this.texRealloc = true; this.gpu = null; this.c2d = null;
    this.name = '';
  }

  updateTrig() { this.cos = Math.cos(this.angle); this.sin = Math.sin(this.angle); }

  toLocal(wx, wy, out) {
    const dx = wx - this.x, dy = wy - this.y;
    out[0] = dx * this.cos + dy * this.sin + this.cx;
    out[1] = -dx * this.sin + dy * this.cos + this.cy;
  }
  toWorld(gx, gy, out) {
    const lx = gx - this.cx, ly = gy - this.cy;
    out[0] = this.x + lx * this.cos - ly * this.sin;
    out[1] = this.y + lx * this.sin + ly * this.cos;
  }
  solid(i, j) { return i >= 0 && j >= 0 && i < this.w && j < this.h && this.mat[j * this.w + i] !== 0; }

  markDirty(i, j) {
    if (!this.dirty) { this.dirty = true; this.dx0 = this.dx1 = i; this.dy0 = this.dy1 = j; return; }
    if (i < this.dx0) this.dx0 = i; else if (i > this.dx1) this.dx1 = i;
    if (j < this.dy0) this.dy0 = j; else if (j > this.dy1) this.dy1 = j;
  }
  markAllDirty() { this.dirty = true; this.dx0 = 0; this.dy0 = 0; this.dx1 = this.w - 1; this.dy1 = this.h - 1; }

  /** Grow grid so cells [i0..i1]x[j0..j1] (current coords) exist. */
  ensure(i0, j0, i1, j1) {
    if (i0 >= 0 && j0 >= 0 && i1 < this.w && j1 < this.h) { this.lastOx = 0; this.lastOy = 0; return; }
    const pad = 6 + ((Math.max(this.w, this.h) * 0.2) | 0);
    let nx0 = 0, ny0 = 0, nx1 = this.w - 1, ny1 = this.h - 1;
    if (i0 < 0) nx0 = i0 - pad;
    if (j0 < 0) ny0 = j0 - pad;
    if (i1 >= this.w) nx1 = i1 + pad;
    if (j1 >= this.h) ny1 = j1 + pad;
    this.reshape(nx0, ny0, nx1 - nx0 + 1, ny1 - ny0 + 1);
  }

  /** New grid whose (0,0) is old (ox,oy). Cells keep their world position. */
  reshape(ox, oy, nw, nh) {
    const ow = this.w, oh = this.h;
    const nm = new Uint8Array(nw * nh), nc = new Uint32Array(nw * nh);
    const i0 = Math.max(0, ox), i1 = Math.min(ow, ox + nw);
    const j0 = Math.max(0, oy), j1 = Math.min(oh, oy + nh);
    if (i1 > i0) {
      for (let j = j0; j < j1; j++) {
        const src = j * ow, dst = (j - oy) * nw - ox;
        nm.set(this.mat.subarray(src + i0, src + i1), dst + i0);
        nc.set(this.col.subarray(src + i0, src + i1), dst + i0);
      }
    }
    this.mat = nm; this.col = nc; this.w = nw; this.h = nh;
    this.cx -= ox; this.cy -= oy;
    this.smx -= ox * this.mass; this.smy -= oy * this.mass;
    this.lastOx = ox; this.lastOy = oy;
    this.reshapes++;
    this.texRealloc = true; this.markAllDirty();
  }

  /** Set an empty cell (grows the grid if needed). Returns index or -1 if occupied. */
  setCell(i, j, m, c) {
    i = Math.floor(i); j = Math.floor(j);
    if (i < 0 || j < 0 || i >= this.w || j >= this.h) {
      this.ensure(i, j, i, j);
      i -= this.lastOx; j -= this.lastOy;
    }
    const idx = j * this.w + i;
    if (this.mat[idx] !== 0) return -1;
    const d = DENSITY[m];
    this.mat[idx] = m; this.col[idx] = c;
    this.mass += d; this.cells++;
    this.smx += d * (i + 0.5); this.smy += d * (j + 0.5);
    const dx = i + 0.5 - this.cx, dy = j + 0.5 - this.cy, r2 = dx * dx + dy * dy;
    this.I += d * r2;
    const r = Math.sqrt(r2) + 0.75;
    if (r > this.radius) this.radius = r;
    this.markDirty(i, j);
    this.comDirty = true;
    return idx;
  }

  /** Clear cell by index; returns old material. */
  clearCell(idx) {
    const m = this.mat[idx];
    if (m === 0) return 0;
    const d = DENSITY[m];
    const i = idx % this.w, j = (idx / this.w) | 0;
    this.mass -= d; this.cells--;
    this.smx -= d * (i + 0.5); this.smy -= d * (j + 0.5);
    const dx = i + 0.5 - this.cx, dy = j + 0.5 - this.cy;
    this.I = Math.max(1, this.I - d * (dx * dx + dy * dy));
    this.mat[idx] = 0; this.col[idx] = 0;
    this.markDirty(i, j);
    this.needsSplitCheck = true; this.comDirty = true;
    return m;
  }

  /** Move COM bookkeeping to the true COM without moving any cell in the world. */
  syncCOM() {
    this.comDirty = false;
    if (this.mass <= 1e-6 || this.isBlackHole) return;
    const ncx = this.smx / this.mass, ncy = this.smy / this.mass;
    const dcx = ncx - this.cx, dcy = ncy - this.cy;
    if (dcx === 0 && dcy === 0) return;
    this.x += dcx * this.cos - dcy * this.sin;
    this.y += dcx * this.sin + dcy * this.cos;
    this.cx = ncx; this.cy = ncy;
  }

  /** Full rescan: mass, COM, inertia, radius; optionally crop a sparse grid. */
  recompute(allowCrop = true) {
    if (this.isBlackHole) return;
    const w = this.w, h = this.h, mat = this.mat;
    let mass = 0, cells = 0, smx = 0, smy = 0, minI = w, minJ = h, maxI = -1, maxJ = -1;
    for (let j = 0; j < h; j++) {
      const row = j * w;
      for (let i = 0; i < w; i++) {
        const m = mat[row + i];
        if (m === 0) continue;
        const d = DENSITY[m];
        mass += d; cells++; smx += d * (i + 0.5); smy += d * (j + 0.5);
        if (i < minI) minI = i; if (i > maxI) maxI = i;
        if (j < minJ) minJ = j; if (j > maxJ) maxJ = j;
      }
    }
    this.mass = mass; this.cells = cells; this.smx = smx; this.smy = smy;
    if (cells === 0) { this.radius = 0; this.I = 1; return; }
    this.updateTrig();
    this.syncCOM();
    let I = 0, r2max = 0;
    const cx = this.cx, cy = this.cy;
    for (let j = minJ; j <= maxJ; j++) {
      const row = j * w, dy = j + 0.5 - cy;
      for (let i = minI; i <= maxI; i++) {
        const m = mat[row + i];
        if (m === 0) continue;
        const dx = i + 0.5 - cx, r2 = dx * dx + dy * dy;
        I += DENSITY[m] * r2;
        if (r2 > r2max) r2max = r2;
      }
    }
    this.I = Math.max(1, I + mass * 0.17);
    this.radius = Math.sqrt(r2max) + 0.75;
    if (allowCrop) {
      const bw = maxI - minI + 1, bh = maxJ - minJ + 1;
      if ((bw + 4) * (bh + 4) < 0.5 * w * h) this.reshape(minI - 2, minJ - 2, bw + 4, bh + 4);
    }
  }

  /** 8-connected flood fill. Returns { count, sizes[1..count], labels }. labels valid until next call. */
  components() {
    const w = this.w, h = this.h, n = w * h, mat = this.mat;
    if (labelBuf.length < n) labelBuf = new Int32Array(Math.ceil(n * 1.25));
    if (stackBuf.length < n) stackBuf = new Int32Array(Math.ceil(n * 1.25));
    const lab = labelBuf, st = stackBuf;
    lab.fill(0, 0, n);
    const sizes = [0];
    let nl = 0;
    for (let idx = 0; idx < n; idx++) {
      if (mat[idx] === 0 || lab[idx] !== 0) continue;
      nl++;
      let sp = 0, size = 0;
      st[sp++] = idx; lab[idx] = nl;
      while (sp > 0) {
        const k = st[--sp];
        size++;
        const i = k % w, j = (k - i) / w;
        for (let dj = -1; dj <= 1; dj++) {
          const jj = j + dj;
          if (jj < 0 || jj >= h) continue;
          for (let di = -1; di <= 1; di++) {
            const ii = i + di;
            if (ii < 0 || ii >= w) continue;
            const q = jj * w + ii;
            if (mat[q] !== 0 && lab[q] === 0) { lab[q] = nl; st[sp++] = q; }
          }
        }
      }
      sizes.push(size);
    }
    return { count: nl, sizes, labels: lab };
  }

  typeName() {
    if (this.isBlackHole) return 'Black hole';
    if (this.isStar) return 'Star';
    if (this.cells > 9000) return 'Planet';
    if (this.cells > 1200) return 'Moon';
    if (this.cells > 60) return 'Asteroid';
    return 'Debris';
  }
}

// Canvas2D fallback renderer with the same interface as GLRenderer.
import { GLOW_STRIDE } from './prims.js';
import { fbmP, RNG } from './rng.js';

function makeCanvas(w, h) {
  const c = document.createElement('canvas'); c.width = w; c.height = h; return c;
}

export class C2DRenderer {
  constructor(canvas) {
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('no 2d context');
    this.ctx = ctx; this.canvas = canvas; this.name = 'Canvas2D';
    this.w = 1; this.h = 1; this.dpr = 1;
    this.buildBackground();
    this.layer = null; this.layerCtx = null; this.img = null; this.pix = null;
  }

  buildBackground() {
    // tileable nebula: 128px tile, drawn scaled
    const N = 128, neb = makeCanvas(N, N), nctx = neb.getContext('2d');
    const id = nctx.createImageData(N, N);
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const n = fbmP(i / 16, j / 16, 7, 4, 8), n2 = fbmP(i / 16 + 3, j / 16 + 5, 19, 4, 8);
      const a = Math.max(0, (n - 0.42) / 0.45), b = Math.max(0, (n2 - 0.48) / 0.42);
      const o = (j * N + i) * 4;
      id.data[o] = 3 + 30 * a + 5 * b; id.data[o + 1] = 4 + 9 * a + 28 * b; id.data[o + 2] = 10 + 40 * a + 36 * b; id.data[o + 3] = 255;
    }
    nctx.putImageData(id, 0, 0);
    this.neb = neb;
    this.starTiles = [];
    const rng = new RNG(99);
    const specs = [[512, 420, 0.5], [512, 160, 0.8], [512, 60, 1.0]];
    for (const [S, count, bright] of specs) {
      const c = makeCanvas(S, S), x = c.getContext('2d');
      for (let k = 0; k < count; k++) {
        const t = rng.next(), b = (0.35 + 0.65 * rng.next()) * bright;
        const col = t < 0.2 ? [255, 200, 150] : t < 0.55 ? [190, 215, 255] : [255, 255, 255];
        x.fillStyle = `rgba(${col[0]},${col[1]},${col[2]},${b.toFixed(2)})`;
        const sz = rng.next() < 0.1 * bright ? 2 : 1;
        x.fillRect(Math.floor(rng.next() * S), Math.floor(rng.next() * S), sz, sz);
      }
      this.starTiles.push(c);
    }
    this.patterns = null;
  }

  resize(w, h) {
    this.w = w; this.h = h; this.dpr = 1;
    this.canvas.width = Math.max(1, Math.round(w)); this.canvas.height = Math.max(1, Math.round(h));
    this.layer = makeCanvas(this.canvas.width, this.canvas.height);
    this.layerCtx = this.layer.getContext('2d');
    this.img = this.layerCtx.createImageData(this.canvas.width, this.canvas.height);
    this.pix = new Uint32Array(this.img.data.buffer);
    this.patterns = null;
  }

  releaseBody(b) { b.c2d = null; }

  tile(img, ox, oy, scale) {
    const ctx = this.ctx, S = img.width * scale;
    const x0 = -(((ox % S) + S) % S), y0 = -(((oy % S) + S) % S);
    for (let y = y0; y < this.h; y += S) for (let x = x0; x < this.w; x += S) ctx.drawImage(img, x, y, S, S);
  }

  render(f) {
    const ctx = this.ctx, W = this.w, H = this.h, z = f.zoom;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    ctx.fillStyle = '#02030a'; ctx.fillRect(0, 0, W, H);
    ctx.imageSmoothingEnabled = true;
    this.tile(this.neb, f.camX * 0.02, f.camY * 0.02, 10);
    ctx.imageSmoothingEnabled = false;
    ctx.globalCompositeOperation = 'lighter';
    this.tile(this.starTiles[0], f.camX * 0.04, f.camY * 0.04, 1);
    this.tile(this.starTiles[1], f.camX * 0.09, f.camY * 0.09, 1);
    this.tile(this.starTiles[2], f.camX * 0.18, f.camY * 0.18, 1);
    ctx.globalCompositeOperation = 'source-over';
    const pr = f.prims;
    this.drawGlows(pr.under, pr.nUnder, z, f.time);
    this.drawBodies(f);
    this.drawParticles(f);
    this.drawGlows(pr.over, pr.nOver, z, f.time);
    this.drawTris(pr, z);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
  }

  drawBodies(f) {
    const ctx = this.ctx, z = f.zoom, hw = this.w / 2, hh = this.h / 2;
    const stars = f.world.stars;
    ctx.imageSmoothingEnabled = z < 1;
    for (const b of f.world.bodies) {
      if (!b.alive || b.isBlackHole || b.cells <= 0) continue;
      const sx = (b.x - f.camX) * z + hw, sy = (b.y - f.camY) * z + hh, R = (b.radius + 2) * z;
      if (sx < -R || sy < -R || sx > this.w + R || sy > this.h + R) continue;
      if (R < 0.5) continue;
      let c = b.c2d;
      if (!c || b.texRealloc || c.w !== b.w || c.h !== b.h) {
        const cv = makeCanvas(b.w, b.h);
        const cx = cv.getContext('2d');
        const img = new ImageData(new Uint8ClampedArray(b.col.buffer, b.col.byteOffset, b.w * b.h * 4), b.w, b.h);
        cx.putImageData(img, 0, 0);
        c = b.c2d = { cv, cx, img, w: b.w, h: b.h };
        b.texRealloc = false; b.dirty = false;
      } else if (b.dirty) {
        const dw = b.dx1 - b.dx0 + 1, dh = b.dy1 - b.dy0 + 1;
        if (dw > 0 && dh > 0) c.cx.putImageData(c.img, 0, 0, b.dx0, b.dy0, dw, dh);
        b.dirty = false;
      }
      ctx.setTransform(z * b.cos, z * b.sin, -z * b.sin, z * b.cos, sx, sy);
      ctx.drawImage(c.cv, -b.cx, -b.cy);
      // cheap terminator for round bodies
      if (!b.isStar && b.cells > 1500 && b.radius * z > 5) {
        let best = null, bd = Infinity;
        for (const s of stars) { const d2 = (s.x - b.x) ** 2 + (s.y - b.y) ** 2; if (d2 < bd) { bd = d2; best = s; } }
        ctx.setTransform(1, 0, 0, 1, sx, sy);
        const r = b.radius * z;
        let lx = 0, ly = 0, a = 0.55;
        if (best) { const d = Math.sqrt(bd) || 1; lx = (best.x - b.x) / d; ly = (best.y - b.y) / d; a = 0.78; }
        const g = ctx.createLinearGradient(lx * r, ly * r, -lx * r, -ly * r);
        g.addColorStop(0, 'rgba(0,0,8,0)'); g.addColorStop(0.45, 'rgba(0,0,8,0.05)'); g.addColorStop(1, `rgba(0,0,10,${a})`);
        ctx.fillStyle = g;
        ctx.beginPath(); ctx.arc(0, 0, r - 0.5, 0, Math.PI * 2); ctx.fill();
      }
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }

  drawParticles(f) {
    const P = f.world.p, n = P.count;
    if (n === 0) return;
    const W = this.canvas.width, H = this.canvas.height, pix = this.pix, z = f.zoom;
    pix.fill(0);
    const hw = W / 2, hh = H / 2, cx = f.camX, cy = f.camY, px = P.x, py = P.y, col = P.col;
    const s = z >= 2 ? Math.min(6, Math.floor(z)) : 1;
    for (let i = 0; i < n; i++) {
      const x = Math.floor((px[i] - cx) * z + hw), y = Math.floor((py[i] - cy) * z + hh);
      if (x < 0 || y < 0 || x + s > W || y + s > H) continue;
      const c = (col[i] | 0xff000000) >>> 0;
      if (s === 1) pix[y * W + x] = c;
      else for (let dy = 0; dy < s; dy++) { const row = (y + dy) * W + x; for (let dx = 0; dx < s; dx++) pix[row + dx] = c; }
    }
    this.layerCtx.putImageData(this.img, 0, 0);
    this.ctx.drawImage(this.layer, 0, 0);
  }

  drawGlows(arr, n, z, time) {
    const ctx = this.ctx, hw = this.w / 2, hh = this.h / 2;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    for (let i = 0; i < n; i++) {
      const s = i * GLOW_STRIDE;
      const x = arr[s] * z + hw, y = arr[s + 1] * z + hh, R = arr[s + 2] * z;
      if (R < 0.5 || x < -R || y < -R || x > this.w + R || y > this.h + R) continue;
      const r = Math.round(arr[s + 3] * 255), g = Math.round(arr[s + 4] * 255), b = Math.round(arr[s + 5] * 255);
      const a = Math.min(1, arr[s + 6]), kind = arr[s + 7], p = arr[s + 8];
      const c = (al) => `rgba(${r},${g},${b},${Math.max(0, Math.min(1, al)).toFixed(3)})`;
      if (kind === 2) {
        ctx.globalCompositeOperation = 'lighter';
        const gr = ctx.createRadialGradient(x, y, R * p, x, y, R);
        gr.addColorStop(0, 'rgba(255,240,220,0.9)'); gr.addColorStop(0.08, c(0.8)); gr.addColorStop(0.3, c(0.25)); gr.addColorStop(1, c(0));
        ctx.fillStyle = gr; ctx.beginPath(); ctx.arc(x, y, R, 0, Math.PI * 2); ctx.fill();
        ctx.globalCompositeOperation = 'source-over';
        ctx.fillStyle = '#000'; ctx.beginPath(); ctx.arc(x, y, R * p, 0, Math.PI * 2); ctx.fill();
        continue;
      }
      ctx.globalCompositeOperation = 'lighter';
      let gr;
      if (kind === 1) {
        const t = Math.max(0.01, p);
        gr = ctx.createRadialGradient(x, y, 0, x, y, R);
        gr.addColorStop(Math.max(0, 0.9 - t * 2), c(0)); gr.addColorStop(0.9, c(a)); gr.addColorStop(Math.min(1, 0.9 + t), c(0));
      } else {
        gr = ctx.createRadialGradient(x, y, 0, x, y, R);
        gr.addColorStop(0, c(a)); gr.addColorStop(0.25, c(a * 0.45)); gr.addColorStop(0.6, c(a * 0.1)); gr.addColorStop(1, c(0));
      }
      ctx.fillStyle = gr;
      ctx.fillRect(x - R, y - R, R * 2, R * 2);
    }
    ctx.globalCompositeOperation = 'source-over';
  }

  drawTris(pr, z) {
    const ctx = this.ctx, t = pr.tri, n = pr.nTri, hw = this.w / 2, hh = this.h / 2;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    let last = '', lastAdd = -1;
    for (let v = 0; v + 2 < n; v += 3) {
      const o = v * 6;
      const a = t[o + 5], add = a === 0 ? 1 : 0;
      let r, g, b, al;
      if (add) { r = t[o + 2]; g = t[o + 3]; b = t[o + 4]; al = 1; }
      else { r = t[o + 2] / a; g = t[o + 3] / a; b = t[o + 4] / a; al = a; }
      const key = `rgba(${(r * 255) | 0},${(g * 255) | 0},${(b * 255) | 0},${al.toFixed(2)})`;
      if (add !== lastAdd) { ctx.globalCompositeOperation = add ? 'lighter' : 'source-over'; lastAdd = add; }
      if (key !== last) { ctx.fillStyle = key; last = key; }
      ctx.beginPath();
      ctx.moveTo(t[o] * z + hw, t[o + 1] * z + hh);
      ctx.lineTo(t[o + 6] * z + hw, t[o + 7] * z + hh);
      ctx.lineTo(t[o + 12] * z + hw, t[o + 13] * z + hh);
      ctx.fill();
    }
    ctx.globalCompositeOperation = 'source-over';
  }
}

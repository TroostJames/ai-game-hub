// Structure-of-arrays particle pool with swap-remove. No per-particle objects.
export class Particles {
  constructor(capacity) {
    this.capacity = capacity;
    this.cap = capacity; // effective cap (quality / adaptive)
    this.count = 0;
    this.x = new Float64Array(capacity);
    this.y = new Float64Array(capacity);
    this.vx = new Float32Array(capacity);
    this.vy = new Float32Array(capacity);
    this.life = new Float32Array(capacity); // >0 = hot plasma temperature (1 = hottest)
    this.mat = new Uint8Array(capacity);
    this.col = new Uint32Array(capacity);
    this.recycle = 0;
  }
  /** Returns index or -1. force=true overwrites an existing particle when full. */
  add(x, y, vx, vy, mat, col, life, force = false) {
    let i;
    if (this.count < this.cap) i = this.count++;
    else if (force && this.count > 0) { this.recycle = (this.recycle + 7919) % this.count; i = this.recycle; }
    else return -1;
    this.x[i] = x; this.y[i] = y; this.vx[i] = vx; this.vy[i] = vy;
    this.mat[i] = mat; this.col[i] = col; this.life[i] = life;
    return i;
  }
  remove(i) {
    const l = --this.count;
    if (i !== l) {
      this.x[i] = this.x[l]; this.y[i] = this.y[l]; this.vx[i] = this.vx[l]; this.vy[i] = this.vy[l];
      this.mat[i] = this.mat[l]; this.col[i] = this.col[l]; this.life[i] = this.life[l];
    }
  }
  free() { return this.cap - this.count; }
}

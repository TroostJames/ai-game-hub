// DOM HUD: stats, toolbar, radar/minimap, help overlay, slow-mo indicator.
import { TOOLS } from './ship.js';
import { MAT_NAMES } from './materials.js';
import { SPAWN_KINDS } from './gen.js';
import { SECTOR } from './world.js';

const $ = (id) => document.getElementById(id);

export class HUD {
  constructor(onTool) {
    this.stats = $('stats'); this.slow = $('slowmo'); this.help = $('help'); this.hint = $('hint');
    this.paused = $('paused'); this.radar = $('radar'); this.rctx = this.radar.getContext('2d');
    this.toolbar = $('toolbar'); this.toast = $('toast');
    this.buttons = TOOLS.map((t, i) => {
      const b = document.createElement('button');
      b.className = 'tool';
      b.innerHTML = `<span class="k">${i + 1}</span><span class="n">${t.name}</span><span class="s"></span>`;
      b.title = `${t.name} (LMB) / ${t.alt} (RMB)`;
      b.addEventListener('mousedown', (e) => e.stopPropagation());
      b.addEventListener('click', (e) => { e.preventDefault(); onTool(i); b.blur(); });
      this.toolbar.appendChild(b);
      return b;
    });
    this.lastTool = -1; this.lastSub = '';
    this.t = 0; this.frame = 0; this.toastT = 0;
    this.hintTimer = 14;
  }
  showToast(msg) { this.toast.textContent = msg; this.toast.classList.add('on'); this.toastT = 1.6; }
  toggleHelp(force) { const on = force ?? this.help.hidden; this.help.hidden = !on; if (on) this.hint.classList.add('gone'); }

  update(dt, g) {
    this.frame++; this.t += dt;
    if (this.toastT > 0) { this.toastT -= dt; if (this.toastT <= 0) this.toast.classList.remove('on'); }
    if (this.hintTimer > 0) { this.hintTimer -= dt; if (this.hintTimer <= 0) this.hint.classList.add('gone'); }
    const ship = g.ship, world = g.world;
    const sub = TOOLS[ship.tool].id === 'cannon' ? MAT_NAMES[ship.mat] : TOOLS[ship.tool].id === 'spawner' ? SPAWN_KINDS[ship.spawnKind] : '';
    if (ship.tool !== this.lastTool || sub !== this.lastSub) {
      this.buttons.forEach((b, i) => {
        b.classList.toggle('on', i === ship.tool);
        const s = b.querySelector('.s');
        s.textContent = i === 2 ? MAT_NAMES[ship.mat] : i === 4 ? SPAWN_KINDS[ship.spawnKind] : '';
      });
      this.lastTool = ship.tool; this.lastSub = sub;
    }
    this.paused.hidden = !g.paused;
    if (this.frame % 3 === 0) this.drawRadar(g);
    if (this.t < 0.25) return;
    this.t = 0;
    const sp = ship.speed;
    const near = world.nearestBody(ship.x, ship.y, 60) || world.nearestBody(ship.x, ship.y);
    let nearTxt = '—';
    if (near) {
      const d = Math.max(0, Math.hypot(near.x - ship.x, near.y - ship.y) - near.radius);
      nearTxt = `${near.typeName()} · ${fmtMass(near.mass)} · ${fmt(d)} u`;
    }
    const sx = Math.round(ship.x / SECTOR), sy = Math.round(ship.y / SECTOR);
    this.stats.innerHTML =
      `<b>${g.renderer.name}</b> · ${g.quality} · ${g.fps.toFixed(0)} fps · step ${g.stepMs.toFixed(1)} ms<br>` +
      `particles ${world.p.count.toLocaleString()} / ${world.p.cap.toLocaleString()} · bodies ${world.bodies.length} (${world.active.length} active)<br>` +
      `speed ${fmt(sp)} u/s${ship.warping ? ' <span class="warp">WARP</span>' : ''} · assist ${ship.assist ? 'on' : 'off'}<br>` +
      `pos ${fmt(ship.x)}, ${fmt(ship.y)} · sector ${sx}, ${sy}<br>` +
      `nearest: ${nearTxt}`;
    const slow = g.simRatio < 0.93 && !g.paused;
    this.slow.hidden = !slow;
    if (slow) this.slow.textContent = `SIM SLOWED · ${Math.round(g.simRatio * 100)}% speed`;
  }

  drawRadar(g) {
    const c = this.rctx, S = this.radar.width, R = S / 2, range = 20000, k = R / range;
    const ship = g.ship;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, S, S);
    c.fillStyle = 'rgba(8,14,30,0.72)';
    c.beginPath(); c.arc(R, R, R - 1, 0, Math.PI * 2); c.fill();
    c.strokeStyle = 'rgba(120,170,255,0.25)'; c.lineWidth = 1;
    c.beginPath(); c.arc(R, R, R - 1, 0, Math.PI * 2); c.stroke();
    c.beginPath(); c.arc(R, R, 14000 * k, 0, Math.PI * 2); c.setLineDash([3, 4]); c.stroke(); c.setLineDash([]);
    // sector grid
    c.save(); c.beginPath(); c.arc(R, R, R - 1, 0, Math.PI * 2); c.clip();
    c.strokeStyle = 'rgba(120,170,255,0.08)';
    const gx0 = Math.ceil((ship.x - range) / SECTOR - 0.5), gy0 = Math.ceil((ship.y - range) / SECTOR - 0.5);
    for (let i = 0; i < 8; i++) {
      const wx = (gx0 + i - 0.5) * SECTOR, x = R + (wx - ship.x) * k;
      const wy = (gy0 + i - 0.5) * SECTOR, y = R + (wy - ship.y) * k;
      c.beginPath(); c.moveTo(x, 0); c.lineTo(x, S); c.stroke();
      c.beginPath(); c.moveTo(0, y); c.lineTo(S, y); c.stroke();
    }
    for (const b of g.world.bodies) {
      if (!b.alive) continue;
      const dx = b.x - ship.x, dy = b.y - ship.y;
      if (Math.abs(dx) > range || Math.abs(dy) > range) continue;
      const x = R + dx * k, y = R + dy * k;
      let col, r;
      if (b.isBlackHole) { col = '#b98cff'; r = 3; c.strokeStyle = col; c.beginPath(); c.arc(x, y, r + 1.5, 0, 7); c.stroke(); col = '#000'; }
      else if (b.isStar) { const gl = b.glow || [1, 0.9, 0.5]; col = `rgb(${gl[0] * 255 | 0},${gl[1] * 255 | 0},${gl[2] * 255 | 0})`; r = 3.5; }
      else if (b.cells > 9000) { col = '#6fb6ff'; r = 2.2; }
      else if (b.cells > 1200) { col = '#9fc7d8'; r = 1.6; }
      else { col = '#8a8174'; r = 1; }
      c.fillStyle = col; c.beginPath(); c.arc(x, y, r, 0, 7); c.fill();
    }
    c.restore();
    // ship
    c.translate(R, R); c.rotate(ship.angle);
    c.fillStyle = '#e8f4ff';
    c.beginPath(); c.moveTo(6, 0); c.lineTo(-4, -3.5); c.lineTo(-2, 0); c.lineTo(-4, 3.5); c.closePath(); c.fill();
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.fillStyle = 'rgba(180,210,255,0.55)'; c.font = '10px ui-monospace, monospace';
    c.fillText('20k', S - 26, S - 8);
  }
}

function fmt(v) {
  const a = Math.abs(v);
  if (a >= 1e6) return (v / 1e6).toFixed(2) + 'M';
  if (a >= 1e4) return (v / 1e3).toFixed(1) + 'k';
  return Math.round(v).toString();
}
function fmtMass(m) { return fmt(m) + ' m'; }

// Pixel Cosmos — boot, fixed-step loop and glue.
import { World, DT } from './world.js';
import { Ship, TOOLS } from './ship.js';
import { Input } from './input.js';
import { Prims, buildPrims } from './prims.js';
import { HUD } from './hud.js';
import { GLRenderer } from './render-gl.js';
import { C2DRenderer } from './render-2d.js';
import { SPAWN_KINDS } from './gen.js';
import { CANNON_MATS, MAT_NAMES } from './materials.js';

const TIER_CAP = { high: 60000, mid: 30000, low: 12000 };
const MIN_CAP = 4000;

async function getCaps() {
  try {
    const m = await import('../../../shared/caps.js');
    return await m.detectCaps();
  } catch (e) {
    let webgl2 = false;
    try { webgl2 = !!document.createElement('canvas').getContext('webgl2'); } catch (_) { /* none */ }
    const cores = navigator.hardwareConcurrency || 2;
    return { webgpu: false, webgl2, webgl: webgl2, softwareGL: false, wasm: typeof WebAssembly === 'object', cores, memoryGB: navigator.deviceMemory || 0, tier: !webgl2 || cores <= 2 ? 'low' : cores >= 8 ? 'high' : 'mid', rendererName: '' };
  }
}

function makeRenderer(want, caps) {
  let canvas = document.getElementById('game');
  if (want !== '2d' && caps.webgl2 !== false) {
    try { return new GLRenderer(canvas); } catch (e) {
      console.warn('WebGL2 renderer unavailable, using Canvas2D:', e.message);
      const c2 = document.createElement('canvas'); c2.id = 'game'; canvas.replaceWith(c2); canvas = c2;
    }
  }
  return new C2DRenderer(canvas);
}

async function boot() {
  const params = new URLSearchParams(location.search);
  const caps = await getCaps();
  // Block direct links on devices this game can't be played on (see games.json "requires").
  try {
    const rq = await import('../../../shared/requirements.js');
    const entry = await rq.loadGameEntry('space-sandbox', '../../games.json');
    const res = rq.checkRequirements(entry && entry.requires, caps);
    if (!res.ok) { rq.showBlocker('Pixel Cosmos', res.reasons, '../../index.html'); return; }
  } catch (e) { /* requirements module missing: run anyway */ }
  let quality = params.get('quality');
  if (!TIER_CAP[quality]) quality = caps.tier || 'mid';
  const renderer = makeRenderer(params.get('renderer') === '2d' ? '2d' : 'gl', caps);
  const canvas = renderer.canvas;
  const input = new Input(canvas);
  const tierCap = TIER_CAP[quality];
  const world = new World({ seed: Number(params.get('seed')) || 20261220, particleCap: tierCap, densityScale: quality === 'low' ? 0.6 : 1 });

  // ship spawns between the home star and its ringed planet
  world.ship = new Ship(0, 0);
  world.updateSectors(1);
  const home = world.bodies.find((b) => b.name === 'terran') || world.bodies[0];
  const ship = world.ship;
  ship.x = home.x - 420; ship.y = home.y + 30; ship.vx = home.vx; ship.vy = home.vy;
  world.updateSectors(25);

  const prims = new Prims();
  const g = {
    world, ship, input, renderer, quality, caps, paused: false,
    camX: ship.x, camY: ship.y, offX: 0, offY: 0, zoom: 0.5, zoomTarget: 0.5,
    fps: 60, stepMs: 0, simRatio: 1, showUI: true,
  };
  const hud = new HUD((i) => setTool(i));
  const setTool = (i) => { ship.tool = ((i % TOOLS.length) + TOOLS.length) % TOOLS.length; };

  function resize() {
    const dpr = renderer.name === 'WebGL2' ? Math.min(window.devicePixelRatio || 1, 1.5) : 1;
    renderer.resize(innerWidth, innerHeight, dpr);
  }
  addEventListener('resize', resize);
  resize();

  function handleKeys() {
    for (const code of input.takePressed()) {
      if (code.startsWith('Digit')) { const n = +code.slice(5); if (n >= 1 && n <= 6) setTool(n - 1); }
      else if (code === 'KeyQ' || code === 'KeyE') {
        ship.matIdx = (ship.matIdx + (code === 'KeyE' ? 1 : CANNON_MATS.length - 1)) % CANNON_MATS.length;
        hud.showToast('Material: ' + MAT_NAMES[ship.mat]);
      } else if (code === 'BracketLeft' || code === 'BracketRight') {
        ship.spawnKind = (ship.spawnKind + (code === 'BracketRight' ? 1 : SPAWN_KINDS.length - 1)) % SPAWN_KINDS.length;
        hud.showToast('Spawn: ' + SPAWN_KINDS[ship.spawnKind]);
      } else if (code === 'KeyX') { ship.assist = !ship.assist; hud.showToast('Flight assist ' + (ship.assist ? 'ON' : 'OFF')); }
      else if (code === 'KeyH') hud.toggleHelp();
      else if (code === 'KeyP') g.paused = !g.paused;
      else if (code === 'Tab') g.showUI = !g.showUI, document.body.classList.toggle('noui', !g.showUI);
    }
    if (input.ctrlWheel) { setTool(ship.tool + Math.sign(input.ctrlWheel)); input.ctrlWheel = 0; }
    if (input.wheel) {
      g.zoomTarget = Math.min(8, Math.max(0.03, g.zoomTarget * Math.pow(1.18, -input.wheel)));
      input.wheel = 0;
    }
  }

  function updateAim() {
    if (input.aimOverride) { input.aimX = input.aimOverride.x; input.aimY = input.aimOverride.y; return; }
    input.aimX = g.camX + (input.mx - innerWidth / 2) / g.zoom;
    input.aimY = g.camY + (input.my - innerHeight / 2) / g.zoom;
  }

  let last = performance.now(), acc = 0;
  let simAcc = 0, realAcc = 0, fpsFrames = 0, fpsTime = 0, slowTime = 0, fastTime = 0;
  let frameEMA = 16;
  function frame(now) {
    requestAnimationFrame(frame);
    const real = Math.min(0.25, Math.max(0, (now - last) / 1000));
    last = now;
    handleKeys();
    updateAim();
    let steps = 0;
    const t0 = performance.now();
    if (!g.paused) {
      acc += real;
      while (acc >= DT && steps < 2) { world.step(DT, input); acc -= DT; steps++; }
      if (acc > DT) acc = 0; // can't keep up: drop time (slow motion), never spiral
      simAcc += steps * DT; realAcc += real;
      if (realAcc > 0.5) { g.simRatio = Math.min(1, simAcc / realAcc); simAcc = 0; realAcc = 0; }
      for (const b of world.removed) renderer.releaseBody(b);
      world.removed.length = 0;
    } else { acc = 0; }
    const t1 = performance.now();
    if (steps > 0) g.stepMs = g.stepMs * 0.9 + ((t1 - t0) / steps) * 0.1;
    // camera
    const k = 1 - Math.exp(-real * 4);
    const look = Math.min(1, 0.12);
    let tx = ship.vx * look, ty = ship.vy * look;
    const lim = 0.22 * Math.min(innerWidth, innerHeight) / g.zoom;
    const tl = Math.hypot(tx, ty); if (tl > lim) { tx *= lim / tl; ty *= lim / tl; }
    if (ship.warping) { tx = 0; ty = 0; }
    g.offX += (tx - g.offX) * k; g.offY += (ty - g.offY) * k;
    g.zoom = Math.exp(Math.log(g.zoom) + (Math.log(g.zoomTarget) - Math.log(g.zoom)) * (1 - Math.exp(-real * 10)));
    const sh = Math.min(30, world.shake);
    g.camX = ship.x + g.offX + (Math.random() - 0.5) * sh / g.zoom;
    g.camY = ship.y + g.offY + (Math.random() - 0.5) * sh / g.zoom;
    updateAim();
    const view = { camX: g.camX, camY: g.camY, zoom: g.zoom, w: innerWidth, h: innerHeight, time: world.time };
    buildPrims(prims, world, ship, input, view, g.showUI);
    renderer.render({ camX: g.camX, camY: g.camY, zoom: g.zoom, time: world.time, world, prims });
    hud.update(real, g);
    // fps + adaptive particle cap
    fpsFrames++; fpsTime += real;
    if (fpsTime >= 0.5) { g.fps = fpsFrames / fpsTime; fpsFrames = 0; fpsTime = 0; }
    const ft = performance.now() - now + 0; void ft;
    frameEMA = frameEMA * 0.95 + real * 1000 * 0.05;
    if (!g.paused) {
      if (frameEMA > 36 && g.stepMs > 6) { slowTime += real; fastTime = 0; } else if (frameEMA < 19) { fastTime += real; slowTime = 0; } else { slowTime = 0; fastTime = 0; }
      if (slowTime > 2 && world.p.cap > MIN_CAP) {
        world.p.cap = Math.max(MIN_CAP, Math.floor(world.p.cap * 0.85));
        if (world.p.count > world.p.cap) world.p.count = world.p.cap;
        slowTime = 0;
      } else if (fastTime > 5 && world.p.cap < tierCap) {
        world.p.cap = Math.min(tierCap, Math.floor(world.p.cap * 1.1));
        fastTime = 0;
      }
    }
  }

  // ---------------------------------------------------------------- test hooks
  window.__game = {
    world, ship, input, g, hud,
    get renderer() { return renderer.name; },
    get fps() { return g.fps; },
    stats() {
      return {
        renderer: renderer.name, quality, fps: +g.fps.toFixed(1), stepMs: +g.stepMs.toFixed(2), simRatio: +g.simRatio.toFixed(2),
        particles: world.p.count, cap: world.p.cap, bodies: world.bodies.length, active: world.active.length,
        stars: world.stars.length, blackHoles: world.bodies.filter((b) => b.isBlackHole).length,
        ship: { x: Math.round(ship.x), y: Math.round(ship.y), speed: Math.round(ship.speed) }, zoom: g.zoom, time: +world.time.toFixed(2),
      };
    },
    aim(x, y) { input.aimOverride = { x, y }; },
    clearAim() { input.aimOverride = null; },
    setTool(i) { setTool(i); },
    hold(btn, ms) { input.mouse[btn] = true; input.clicks[btn]++; setTimeout(() => { input.mouse[btn] = false; }, ms); },
    key(code, ms) { input.keys[code] = true; setTimeout(() => { input.keys[code] = false; }, ms); },
    press(code) { input.pressed.push(code); },
    zoom(z) { g.zoomTarget = z; g.zoom = z; },
    teleport(x, y, vx = 0, vy = 0) { ship.x = x; ship.y = y; ship.vx = vx; ship.vy = vy; g.camX = x; g.camY = y; g.offX = g.offY = 0; },
    find(type) {
      const list = world.bodies.filter((b) => b.alive && b.typeName() === type);
      list.sort((a, b) => Math.hypot(a.x - ship.x, a.y - ship.y) - Math.hypot(b.x - ship.x, b.y - ship.y));
      return list[0] || null;
    },
    spawn(kind, x, y, vx = 0, vy = 0) { return world.spawn(kind, x, y, vx, vy); },
    help(on) { hud.toggleHelp(on); },
  };
  document.body.classList.add('ready');
  requestAnimationFrame((t) => { last = t; frame(t); });
}

boot().catch((e) => {
  console.error(e);
  const el = document.getElementById('fatal');
  if (el) { el.hidden = false; el.textContent = 'Failed to start: ' + (e && e.message ? e.message : e); }
});

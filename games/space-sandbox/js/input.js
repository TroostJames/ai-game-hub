// Keyboard / mouse / wheel / basic touch input.
const GAME_KEYS = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyF', 'KeyX', 'KeyH', 'KeyP', 'KeyQ', 'KeyE', 'Space',
  'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'BracketLeft', 'BracketRight', 'Tab',
  'Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6', 'ShiftLeft', 'ShiftRight']);

export class Input {
  constructor(canvas) {
    this.canvas = canvas;
    this.keys = Object.create(null);
    this.mouse = [false, false, false];
    this.clicks = [0, 0, 0];
    this.mx = innerWidth / 2 + 120; this.my = innerHeight / 2;
    this.wheel = 0; this.ctrlWheel = 0;
    this.pressed = [];
    this.aimX = 0; this.aimY = 0;
    this.aimOverride = null; // {x,y} world, for scripted tests
    this.hasMouse = false;
    addEventListener('keydown', (e) => {
      if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;
      if (GAME_KEYS.has(e.code) && !e.ctrlKey && !e.metaKey) e.preventDefault();
      if (!e.repeat) this.pressed.push(e.code);
      this.keys[e.code] = true;
    });
    addEventListener('keyup', (e) => { this.keys[e.code] = false; });
    addEventListener('blur', () => { this.keys = Object.create(null); this.mouse[0] = this.mouse[1] = this.mouse[2] = false; });
    canvas.addEventListener('mousedown', (e) => {
      e.preventDefault();
      this.mx = e.clientX; this.my = e.clientY; this.hasMouse = true;
      if (e.button < 3) { this.mouse[e.button] = true; this.clicks[e.button]++; }
    });
    addEventListener('mouseup', (e) => { if (e.button < 3) this.mouse[e.button] = false; });
    addEventListener('mousemove', (e) => { this.mx = e.clientX; this.my = e.clientY; this.hasMouse = true; });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    addEventListener('wheel', (e) => {
      if (e.target !== canvas && !(e.ctrlKey)) return;
      e.preventDefault();
      const d = Math.sign(e.deltaY) * Math.min(3, Math.abs(e.deltaY) / 100 + 0.5);
      if (e.ctrlKey) this.ctrlWheel += Math.sign(e.deltaY); else this.wheel += d;
    }, { passive: false });
    // basic touch: one finger aims + fires, two fingers thrust toward aim
    const touch = (e) => {
      e.preventDefault();
      const t = e.touches[0];
      if (t) { this.mx = t.clientX; this.my = t.clientY; }
      this.mouse[0] = e.touches.length === 1;
      this.keys.KeyW = e.touches.length >= 2;
    };
    canvas.addEventListener('touchstart', (e) => { touch(e); if (e.touches.length === 1) this.clicks[0]++; }, { passive: false });
    canvas.addEventListener('touchmove', touch, { passive: false });
    canvas.addEventListener('touchend', touch, { passive: false });
  }
  takeClick(b) { const c = this.clicks[b]; this.clicks[b] = 0; return c; }
  takePressed() { const p = this.pressed; this.pressed = []; return p; }
}

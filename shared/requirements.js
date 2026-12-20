// Game requirement checks shared by the hub (to block Play) and by game pages
// (to block direct links). A game declares requirements in games.json, e.g.
//   "requires": { "input": ["keyboard", "mouse"], "gpu": "webgl2", "minTier": "low" }
// Omit a key to mean "anything works". A game that adapts to touch should list
// "input": ["touch-or-mouse"] or leave input out, so tablets and phones can play.
// URL override for testing: ?force=1 skips the block.

const TIERS = ['low', 'mid', 'high'];

export function checkRequirements(req, caps) {
  const reasons = [];
  if (!req) return { ok: true, reasons };
  const inp = (caps && caps.input) || {};
  for (const need of req.input || []) {
    if (need === 'mouse' && !inp.mouseLikely) reasons.push('a mouse or trackpad');
    if (need === 'keyboard' && !inp.keyboardLikely) reasons.push('a keyboard');
    if (need === 'touch' && !inp.touch) reasons.push('a touch screen');
  }
  if (req.gpu === 'webgpu' && !caps.webgpu) reasons.push('WebGPU support');
  if (req.gpu === 'webgl2' && !caps.webgl2) reasons.push('WebGL2 support');
  if (req.gpu === 'webgl' && !caps.webgl) reasons.push('WebGL support');
  if (req.minTier && TIERS.indexOf(caps.tier) < TIERS.indexOf(req.minTier)) reasons.push(`a ${req.minTier}-end or better device`);
  if (req.threads && !caps.threads) reasons.push('WebAssembly threads');
  let forced = false;
  try { forced = new URLSearchParams(location.search).get('force') === '1'; } catch (e) { /* ignore */ }
  return { ok: forced || reasons.length === 0, reasons, forced };
}

export function requirementsText(reasons) {
  if (!reasons.length) return '';
  const list = reasons.length === 1 ? reasons[0] : reasons.slice(0, -1).join(', ') + ' and ' + reasons[reasons.length - 1];
  return `Needs ${list}.`;
}

// Fetch the hub's games.json and return the entry for this game (or null).
export async function loadGameEntry(id, registryUrl) {
  try {
    const r = await fetch(registryUrl, { cache: 'no-cache' });
    const list = await r.json();
    return list.find((g) => g.id === id) || null;
  } catch (e) { return null; }
}

// Full-screen block for game pages opened directly on an unsupported device.
export function showBlocker(title, reasons, hubUrl) {
  const d = document.createElement('div');
  d.setAttribute('role', 'alertdialog');
  d.style.cssText = 'position:fixed;inset:0;z-index:9999;display:flex;align-items:center;justify-content:center;' +
    'background:#05060d;color:#e8ecff;font:16px/1.5 system-ui,sans-serif;text-align:center;padding:24px';
  const box = document.createElement('div');
  box.style.maxWidth = '440px';
  const h = document.createElement('h1'); h.textContent = `${title} can't run on this device`; h.style.fontSize = '22px';
  const p = document.createElement('p'); p.textContent = requirementsText(reasons) + ' Try it on a PC or laptop.';
  const a = document.createElement('a'); a.href = hubUrl; a.textContent = 'Back to the hub';
  a.style.cssText = 'display:inline-block;margin-top:12px;padding:10px 18px;border-radius:999px;background:#6c7bff;color:#fff;text-decoration:none';
  box.append(h, p, a); d.append(box); document.body.append(d);
}

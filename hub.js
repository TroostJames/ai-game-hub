import { detectCaps, capsLabel } from './shared/caps.js';
import { checkRequirements, requirementsText } from './shared/requirements.js';

let caps = null;

const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };

function starfield() {
  const c = $('stars'); if (!c) return;
  const ctx = c.getContext('2d'); if (!ctx) return;
  const w = (c.width = innerWidth), h = (c.height = innerHeight);
  for (let i = 0; i < 160; i++) {
    ctx.globalAlpha = 0.25 + Math.random() * 0.75;
    ctx.fillStyle = Math.random() < 0.15 ? '#9be7ff' : '#fff';
    const s = Math.random() < 0.1 ? 2 : 1;
    ctx.fillRect(Math.random() * w, Math.random() * h, s, s);
  }
}

async function showCaps() {
  try {
    caps = await detectCaps();
    $('device-summary').textContent = `${capsLabel(caps)} \u00b7 ${caps.tier.toUpperCase()} quality`;
    const chips = $('device-chips');
    const items = [
      ['WebGPU', caps.webgpu], ['WebGL2', caps.webgl2], ['WebGL', caps.webgl],
      ['WASM', caps.wasm], ['SIMD', caps.simd], ['Threads', caps.threads],
      ['Cross-origin isolated', caps.crossOriginIsolated],
    ];
    for (const [name, on] of items) chips.append(el('li', on ? 'on' : '', `${name}: ${on ? 'yes' : 'no'}`));
    if (caps.softwareGL) chips.append(el('li', '', 'Software rendering'));
    if (caps.memoryGB) chips.append(el('li', '', `~${caps.memoryGB} GB RAM`));
    if (caps.rendererName) chips.append(el('li', '', caps.rendererName));
    chips.append(el('li', '', `Device: ${caps.input.formFactor}${caps.input.touchOnly ? ' (touch only)' : ''}`));
    chips.append(el('li', 'tier', `Tier: ${caps.tier}`));
  } catch (e) {
    $('device-summary').textContent = 'Could not detect device capabilities.';
  }
}

let games = [], activeTag = null;

function card(g) {
  const a = el('article', 'card');
  const t = el('div', 'thumb fallback');
  if (g.thumbnail) {
    const img = new Image();
    img.alt = ''; img.loading = 'lazy';
    img.onload = () => { t.classList.remove('fallback'); t.prepend(img); };
    img.src = g.thumbnail;
  }
  t.append(el('span', 'status ' + (g.status || ''), g.status || ''));
  const b = el('div', 'body');
  b.append(el('h3', '', g.title), el('p', '', g.tagline));
  const badges = el('div', 'badges');
  (g.tags || []).forEach((x) => badges.append(el('span', 'tag', '#' + x)));
  (g.tech || []).forEach((x) => badges.append(el('span', 'tech', x)));
  if ((g.platforms || []).length) badges.append(el('span', 'tech', (g.platforms || []).join(' / ')));
  const check = caps ? checkRequirements(g.requires, caps) : { ok: true, reasons: [] };
  let play;
  if (check.ok) {
    play = el('a', 'play', 'Play');
    play.href = g.path;
    play.setAttribute('aria-label', 'Play ' + g.title);
  } else {
    play = el('span', 'play blocked', 'PC only');
    play.setAttribute('aria-disabled', 'true');
    a.classList.add('unavailable');
  }
  b.append(badges);
  if (!check.ok) b.append(el('p', 'req', requirementsText(check.reasons) + ' Not available on this device.'));
  b.append(play);
  a.append(t, b);
  return a;
}

function render() {
  const q = $('search').value.trim().toLowerCase();
  const list = games.filter((g) =>
    (!activeTag || (g.tags || []).includes(activeTag)) &&
    (!q || [g.title, g.tagline, ...(g.tags || []), ...(g.tech || [])].join(' ').toLowerCase().includes(q)));
  const grid = $('grid');
  grid.replaceChildren(...list.map(card));
  $('empty').hidden = list.length > 0;
}

function renderTags() {
  const box = $('tag-filters');
  const tags = [...new Set(games.flatMap((g) => g.tags || []))].sort();
  const mk = (label, tag) => {
    const b = el('button', '', label); b.type = 'button';
    b.setAttribute('aria-pressed', String(activeTag === tag));
    b.onclick = () => { activeTag = tag; renderTags(); render(); };
    return b;
  };
  box.replaceChildren(mk('All', null), ...tags.map((t) => mk(t, t)));
}

async function main() {
  starfield();
  await showCaps();
  try {
    const r = await fetch('games.json', { cache: 'no-cache' });
    games = await r.json();
  } catch (e) {
    $('empty').hidden = false; $('empty').textContent = 'Could not load games.json.';
    return;
  }
  renderTags(); render();
  $('search').addEventListener('input', render);
}
main();

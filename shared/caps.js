// Capability detection shared by the hub and every game.
// Usage: import { detectCaps, capsLabel } from '../../shared/caps.js';

function withTimeout(promise, ms) {
  return Promise.race([promise, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);
}

async function detectWebGPU() {
  try {
    if (!('gpu' in navigator) || !navigator.gpu) return false;
    const adapter = await withTimeout(navigator.gpu.requestAdapter(), 1500);
    return !!adapter;
  } catch (e) { return false; }
}

function probeGL() {
  const out = { webgl2: false, webgl: false, rendererName: '' };
  try {
    const c = document.createElement('canvas');
    let gl = c.getContext('webgl2');
    if (gl) out.webgl2 = true;
    else {
      gl = c.getContext('webgl') || c.getContext('experimental-webgl');
    }
    if (gl) {
      out.webgl = true;
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      out.rendererName = String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER) || '');
      const lose = gl.getExtension('WEBGL_lose_context');
      if (lose) lose.loseContext();
    }
  } catch (e) { /* ignore */ }
  return out;
}

function detectWasm() {
  const r = { wasm: false, simd: false };
  try {
    if (typeof WebAssembly === 'object' && typeof WebAssembly.validate === 'function') {
      r.wasm = WebAssembly.validate(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]));
      if (r.wasm) {
        // (module (func (result v128) i32.const 0 i8x16.splat drop... ) minimal SIMD probe
        r.simd = WebAssembly.validate(new Uint8Array([
          0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]));
      }
    }
  } catch (e) { /* ignore */ }
  return r;
}

// Input / form-factor detection. "any-" queries look at every connected device,
// so a tablet with a mouse and keyboard attached counts as having them.
export function detectInput() {
  const mq = (q) => { try { return matchMedia(q).matches; } catch (e) { return false; } };
  const touch = (navigator.maxTouchPoints || 0) > 0 || 'ontouchstart' in window;
  const finePointer = mq('(any-pointer: fine)');
  const hover = mq('(any-hover: hover)');
  const ua = navigator.userAgent || '';
  // iPadOS reports itself as a Mac; touch points give it away.
  const ipad = /iPad/.test(ua) || (/Macintosh/.test(ua) && (navigator.maxTouchPoints || 0) > 1);
  const mobile = (navigator.userAgentData && navigator.userAgentData.mobile) || /Android|iPhone|iPod|Mobile/i.test(ua) || ipad;
  const touchOnly = touch && !(finePointer && hover);
  const minSide = Math.min(screen.width || innerWidth, screen.height || innerHeight);
  const formFactor = !mobile && !touchOnly ? 'desktop' : (minSide >= 600 ? 'tablet' : 'phone');
  return { touch, finePointer, hover, touchOnly, mobile: !!mobile, formFactor,
    // Physical keyboards can't be detected reliably: assume one exists alongside a mouse/trackpad,
    // or on any device with no touch screen at all (desktops, including ones that report pointer: none).
    mouseLikely: !touch || (finePointer && hover),
    keyboardLikely: !touch || (finePointer && hover) };
}

export async function detectCaps() {
  const [webgpu] = await Promise.all([detectWebGPU()]);
  const gl = probeGL();
  const { wasm, simd } = detectWasm();
  const softwareGL = /swiftshader|llvmpipe|software|basic render/i.test(gl.rendererName);
  const coi = typeof crossOriginIsolated !== 'undefined' && !!crossOriginIsolated;
  const threads = wasm && coi && typeof SharedArrayBuffer !== 'undefined';
  const cores = navigator.hardwareConcurrency || 2;
  const memoryGB = navigator.deviceMemory || 0; // 0 = unknown (Chromium-only API)

  let tier;
  if (gl.webgl2 && !softwareGL && cores >= 8) tier = 'high';
  else if (!gl.webgl2 || softwareGL || cores <= 2) tier = 'low';
  else tier = 'mid';
  try {
    const q = new URLSearchParams(location.search).get('quality');
    if (q === 'high' || q === 'mid' || q === 'low') tier = q;
  } catch (e) { /* ignore */ }

  return {
    webgpu, webgl2: gl.webgl2, webgl: gl.webgl, softwareGL, wasm, simd, threads,
    crossOriginIsolated: coi, cores, memoryGB, tier, rendererName: gl.rendererName,
    input: detectInput(),
  };
}

export function capsLabel(caps) {
  const parts = [];
  if (caps.webgpu) parts.push('WebGPU');
  if (caps.webgl2) parts.push('WebGL2');
  else if (caps.webgl) parts.push('WebGL');
  else parts.push('No GPU');
  if (caps.softwareGL) parts.push('software render');
  parts.push(`${caps.cores} cores`);
  return parts.join(' \u00b7 ');
}

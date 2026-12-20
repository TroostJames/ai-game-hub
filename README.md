# AI Game Hub

A static hub for browser games, hosted on GitHub Pages at
https://troostjames.github.io/ai-game-hub/. No build step, no external CDNs.
Each game is a self-contained folder and can use any web tech: WebGL, WebGPU,
WASM, Canvas, etc. Games adapt to the visitor's hardware using `shared/caps.js`.

## Local development

```
python3 -m http.server 8123
# open http://localhost:8123/
```

All URLs must be relative (no leading slash) so the site works under `/ai-game-hub/`.

## Adding a game

1. Create `games/<id>/index.html` (plus any assets, JS, WASM...).
2. Add a link back to the hub: `<a href="../../index.html">Hub</a>`.
3. Optionally detect hardware:
   ```js
   import { detectCaps, capsLabel } from '../../shared/caps.js';
   const caps = await detectCaps(); // { webgpu, webgl2, webgl, softwareGL, wasm, simd, threads, crossOriginIsolated, cores, memoryGB, tier, rendererName }
   ```
   `caps.tier` is `high`, `mid` or `low`; users can force it with `?quality=high|mid|low`.
4. Add an entry to `games.json` (`id`, `title`, `tagline`, `path`, `thumbnail`, `tags`, `tech`, `status`).
   A missing thumbnail falls back to a generated starfield.
5. Declare what the game needs with `requires` (and optionally `platforms` for the badge):
   ```json
   "requires": { "input": ["keyboard", "mouse"], "gpu": "webgl2", "minTier": "mid", "threads": true },
   "platforms": ["desktop"]
   ```
   Every key is optional. `input` can list `keyboard`, `mouse`, `touch`. If a game adapts to
   touch as well as keyboard and mouse, leave `input` out so tablets and phones can play.
   The hub greys out Play on devices that don't meet `requires` (a tablet with a mouse and
   keyboard attached passes). Game pages should also call `checkRequirements` from
   `shared/requirements.js` on load so direct links are blocked too (see
   `games/space-sandbox/js/main.js`). `?force=1` skips the check for testing.

## GitHub Pages limits and cross-origin isolation

GitHub Pages cannot set custom HTTP headers, so `SharedArrayBuffer` and WASM
threads (which need COOP/COEP) are unavailable by default. For a game that needs
them, opt in by adding to its `index.html` head:

```html
<script src="../../shared/enable-coi.js"></script>   <!-- plus a copy of coi-serviceworker.js in the game folder -->
```

The service worker's scope is its own directory, so copy `shared/coi-serviceworker.js`
into the game folder (`games/<id>/coi-serviceworker.js`); `enable-coi.js` registers
the copy next to the page, then reloads the page once. Not used by default.
Cross-origin embeds then need CORS/CORP headers (the worker uses
`COEP: credentialless`).

## 404

`404.html` is served by GitHub Pages for unknown URLs and links back to the hub.

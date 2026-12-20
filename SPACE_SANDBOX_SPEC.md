# Space Sandbox — design spec

Location: `games/space-sandbox/` (static ES modules, no build step, must run from GitHub Pages under a sub-path, so use only relative URLs).
Entry: `games/space-sandbox/index.html`. Link back to hub: `../../index.html`.
Shared device detection: `../../shared/caps.js` exports `async detectCaps()` returning
`{ webgpu, webgl2, webgl, softwareGL, wasm, cores, memoryGB, tier: 'high'|'mid'|'low', rendererName }`.
URL overrides: `?renderer=gl|2d`, `?quality=high|mid|low`.

## Core idea
Pixel-physics space sandbox. Matter is made of pixels ("cells", 1 cell = 1 world unit). Pixels are either
**free particles** or are bound into **bodies** (rigid pixel grids that rotate). Gravity pulls free pixels
together; clumps become bodies; bodies merge into planets; enough mass ignites a star; too much mass goes
supernova and can leave a black hole. The player flies a craft through an effectively infinite procedurally
generated space and creates/destroys matter with craft-mounted tools.

## Precision / scale
World positions are JS doubles (Float64Array for particles). Render with a floating origin: subtract camera
position on the CPU before uploading to the GPU as float32.

## Modules (suggested)
- `js/main.js` boot, fixed-step loop, glue
- `js/rng.js` seeded hash RNG + value noise
- `js/materials.js` materials: 0 empty, 1 rock (density 1), 2 ice (0.6), 3 metal (2.5), 4 plasma (1.5); colour helpers (packed RGBA Uint32, little-endian ABGR)
- `js/body.js` Body: `mat: Uint8Array`, `col: Uint32Array` (alpha 0 = empty), `w,h`, `cx,cy` (centre of mass in grid coords), `x,y` (world pos of COM), `vx,vy`, `angle`, `omega`, `mass`, `cells`, `radius` (max cell dist from COM), `isStar`, `isBlackHole`, dirty rect for texture upload, `needsSplitCheck`. Methods: set/clear cell, grow grid (shift indices + cx/cy so nothing moves in world), recompute COM (adjust x,y so cells don't move), world<->local transforms, flood-fill split into components.
- `js/particles.js` SoA pool: Float64 x,y; Float32 vx,vy,life; Uint8 mat; Uint32 col; swap-remove.
- `js/world.js` sectors, gravity, collisions, accretion, merging, cratering, splitting, star ignition, supernova, black holes.
- `js/gen.js` procedural sector content.
- `js/ship.js` craft + tools.
- `js/render-gl.js` WebGL2 renderer, `js/render-2d.js` Canvas2D fallback with the same interface.
- `js/hud.js` HUD, toolbar, radar/minimap, help overlay.
- `js/input.js` keyboard/mouse/wheel (+ basic touch if cheap).

## Physics
- Fixed dt = 1/60. Per frame run at most 2 steps; if the machine can't keep up the game runs in slow motion (never spiral). Show a "sim slowed x%" indicator.
- G = 8. Body mass = sum of cell densities. Orbit speed v = sqrt(G M / r).
- Active radius ~14000 units around the ship: bodies/particles outside are frozen (kept, not simulated).
- Body–body gravity N² over active bodies (softened). Semi-implicit Euler.
- Particle gravity: from every active body (point mass, softened) + particle self-gravity via a coarse grid
  (cell ~48 units, ~256×256 window centred on ship; per-cell mass + COM; each particle sums 5×5 neighbourhood). Small bodies (<300 cells) also feel the grid.
- Particle vs body: if inside bounding circle, transform to body local grid; if the cell is solid:
  relative speed (include ω×r) < ~50 → accrete (step back to last empty cell, set cell with particle colour/material, conserve momentum, update ω); else bounce (reflect, damp 0.4) and if speed > ~250 knock out a small crater (radius 1–2) whose cells become particles.
- Clumping: every ~10 steps hash active particles into 4-unit cells; any cell with ≥6 particles and low velocity dispersion (<12) becomes a new small body.
- Body–body collision: bounding circles overlap → pixel test (iterate smaller body's cells transformed into larger grid). Low relative speed (< ~40 or below mutual escape speed) → merge smaller into larger (occupied target cells push outward radially), conserve momentum. High speed → both lose cells around the contact as ejecta particles (count scales with impact energy, capped) + separating impulse.
- Splitting: bodies with removed cells get a throttled flood-fill (≤ every 0.25 s). Largest component stays; components < 4 cells become particles; others become new bodies inheriting v + ω×r.
- Star: mass > STAR_MASS (~120k) → ignite: convert cells to plasma (white-yellow core → orange edge, animated emissive in shader), big additive glow, lights other bodies.
- Supernova: mass > ~700k OR hit by a Nova torpedo → most cells become high-speed hot plasma particles (they cool over time into rock colour/material so remnants can re-form bodies); leaves a black hole if mass was large, else a small metal core.
- Black hole: special body, tiny visual radius, large mass, event horizon radius ~ (mass based, ≥8). Eats particles inside horizon and cells of bodies that overlap the horizon (adds their mass). Render as black disc with swirling accretion glow.
- Plasma particles glow and cool (life) → become rock.

## Procedural space
Sector size 6000. Generate sectors within 2 rings of the ship as it flies (seeded by sector coords, deterministic).
- ~12% star system: star (radius 180–320) + 1–4 planets (radius 30–110) on circular orbits (correct orbital velocity), maybe moons, maybe an asteroid belt.
- ~30% asteroid field: 10–30 lumpy asteroids (radius 4–25, angular-noise outline), slow random velocities.
- ~12% dust nebula: particle cloud (~1500 particles, capped by quality) that can collapse.
- rest: sparse.
- Sector (0,0) is always a star system; ship spawns near a planet so the first screen looks great.
Planets are layered: metal core, rock mantle, varied crust palette (per-planet hue), ice caps / icy worlds far from star. Per-cell colour noise.

## Craft
Ship faces the mouse. W thrust forward, S reverse/brake, A/D strafe, Shift boost (×6), hold F warp drive
(exponential acceleration up to ~20000 u/s, collisions ignored, star streaks; release to decelerate).
X toggles flight assist (auto-damp velocity relative to nearest body when no thrust). Ship collides with bodies (push out, kill normal velocity — sandbox, no death); can land on planets. Gravity affects ship.

Tools (1–6 or wheel+Ctrl / toolbar click), LMB uses, RMB alt-fire:
1. **Blaster** – fast bolts; craters radius ~4, ejecta particles.
2. **Disintegrator beam** – hold; ray to mouse up to ~700 units; removes cells radius ~3 at first hit each step → slow particles. Alt: tractor (pulls particles toward ship nose).
3. **Matter cannon** – sprays particles of selected material (Q/E cycles rock/ice/metal/plasma) toward the mouse; alt = wide low-speed spray for building.
4. **Gravity well** – hold: attractor at mouse world position (radius ~500) pulling particles and small bodies + damping their velocity relative to the well so they coalesce fast. Alt = repulsor.
5. **Spawner** – click spawns a body at the mouse with the ship's velocity; [ and ] pick size: asteroid / moon / planet / star / black hole.
6. **Nova torpedo** – slow homing-ish missile; big explosion crater radius ~40; hitting a star triggers supernova.

## Camera / feel
Follows ship smoothly; mouse wheel zoom 0.03–8 px/unit (smooth). Infinite parallax starfield (3+ layers) +
subtle fbm nebula background in a full-screen shader (pass camera offsets mod a period per layer to keep precision). Speed streaks when warping. Screen shake on big explosions. Engine flame. Radar/minimap (top-right, ~20000 unit range) with body dots by type. HUD: tool bar, material, speed, coordinates/sector, fps, particle/body counts, nearest body type & mass, renderer label (WebGL2 / Canvas2D), slow-mo indicator. H toggles help overlay with controls. Pause with P.

## Rendering
WebGL2 path: background shader; bodies as textured rotated quads (RGBA8, dirty-rect texSubImage2D, NEAREST when zoom ≥ 1 else LINEAR + mipmaps); lighting from up to 4 nearest stars using a spherical-normal approximation (day/night terminator) + ambient; stars emissive + additive glow; particles as GL_POINTS; a coloured triangle/line batch for ship, bolts, beams, UI markers; additive flashes for explosions.
Canvas2D fallback: same interface; body offscreen canvases updated with putImageData dirty rects; particles written into a screen-sized ImageData layer; simpler background.
Quality tier sets particle cap (high 60k, mid 30k, low 12k) and adaptively lowers it if frames are slow.

## Must
- No console errors. Works in Chrome headless with `--use-gl=swiftshader` and with `?renderer=2d`.
- Expose `window.__game` for testing (state, counts, fps).

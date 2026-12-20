// WebGL2 renderer: background (nebula FBO + parallax stars), lit body quads,
// GL_POINTS particles, triangle batch and additive glow sprites.
import { GLOW_STRIDE } from './prims.js';

const VS_FULL = `#version 300 es
in vec2 aPos; out vec2 vUV;
void main(){ vUV = aPos*0.5+0.5; gl_Position = vec4(aPos,0.,1.); }`;

const HASH = `
float h21(vec2 p){ p = fract(p*vec2(123.34, 456.21)); p += dot(p, p+45.32); return fract(p.x*p.y); }
float vn(vec2 p, float per){ vec2 i = floor(p), f = fract(p); f = f*f*(3.-2.*f);
  float a = h21(mod(i,per)), b = h21(mod(i+vec2(1,0),per)), c = h21(mod(i+vec2(0,1),per)), d = h21(mod(i+vec2(1,1),per));
  return mix(mix(a,b,f.x), mix(c,d,f.x), f.y); }`;

const FS_NEB = `#version 300 es
precision highp float;
in vec2 vUV; out vec4 o;
uniform vec2 uRes; uniform vec2 uOff; uniform float uScale;
${HASH}
float fbm(vec2 p){ float v=0., a=.5, per=64.; for(int i=0;i<5;i++){ v += a*vn(p, per); p*=2.; per*=2.; a*=.5; } return v; }
void main(){
  vec2 q = ((vUV-0.5)*uRes*uScale + uOff) / 900.0;
  vec2 w = vec2(fbm(q+vec2(3.1,1.7)), fbm(q+vec2(8.3,2.8)));
  float n = fbm(q + w*1.6);
  float n2 = fbm(q*2.0 + w*2.0 + 11.0);
  vec3 c = vec3(0.012,0.016,0.04);
  c += vec3(0.22,0.07,0.30) * smoothstep(0.42, 0.85, n) * 0.9;
  c += vec3(0.04,0.20,0.26) * smoothstep(0.48, 0.9, n2) * 0.8;
  c += vec3(0.30,0.12,0.10) * smoothstep(0.62, 0.95, n*n2*1.7) * 0.7;
  float dust = smoothstep(0.55, 0.75, fbm(q*3.0 + 40.0));
  c *= 1.0 - dust*0.45;
  o = vec4(c, 1.0);
}`;

const FS_BG = `#version 300 es
precision highp float;
in vec2 vUV; out vec4 o;
uniform sampler2D uNeb; uniform vec2 uRes; uniform float uTime; uniform float uZoom;
uniform vec2 uOff[3];
${HASH}
vec3 stars(vec2 q, float cell, float dens, float bright, float seed){
  vec2 c = floor(q/cell); vec2 f = q - c*cell;
  c = mod(c, 4096.0/cell);
  float r = h21(c + seed);
  if (r > dens) return vec3(0.);
  vec2 pos = vec2(h21(c+13.1+seed), h21(c+71.7+seed))*(cell-6.)+3.;
  float d = length(f-pos);
  float sz = 0.55 + h21(c+5.3+seed)*0.9;
  float b = exp(-d*d/(sz*sz)) * bright * (0.35 + h21(c+9.1+seed)*0.9);
  b *= 0.8 + 0.2*sin(uTime*(1.0+h21(c)*3.0) + r*60.0);
  float t = h21(c+2.2+seed);
  vec3 tint = t < 0.2 ? vec3(1.0,0.75,0.55) : t < 0.55 ? vec3(0.75,0.85,1.0) : vec3(1.0);
  return tint*b;
}
void main(){
  vec2 frag = (vUV-0.5)*uRes;
  vec3 c = texture(uNeb, vUV).rgb;
  float zs = pow(clamp(uZoom,0.03,8.0), 0.12);
  c += stars(frag/zs + uOff[0], 16.0, 0.16, 0.6, 0.0);
  c += stars(frag/zs + uOff[1], 32.0, 0.30, 0.95, 17.0);
  c += stars(frag + uOff[2], 64.0, 0.22, 1.35, 31.0);
  o = vec4(c, 1.0);
}`;

const VS_BODY = `#version 300 es
in vec2 aPos;
uniform vec2 uView; uniform vec2 uPos; uniform vec2 uRot; uniform vec2 uSize; uniform vec2 uCom;
out vec2 vUV; out vec2 vOff;
void main(){
  vec2 g = aPos*uSize; vec2 l = g - uCom;
  vec2 w = vec2(l.x*uRot.x - l.y*uRot.y, l.x*uRot.y + l.y*uRot.x);
  vOff = w; vUV = aPos;
  vec2 p = (uPos + w)*uView; gl_Position = vec4(p.x, -p.y, 0., 1.);
}`;
const FS_BODY = `#version 300 es
precision highp float;
in vec2 vUV; in vec2 vOff; out vec4 o;
uniform sampler2D uTex; uniform vec3 uLDir[4]; uniform vec3 uLCol[4]; uniform vec3 uAmb;
uniform float uRad; uniform float uStar; uniform float uTime; uniform vec2 uSize; uniform float uChunkGlow;
${HASH}
void main(){
  vec4 c = texture(uTex, vUV);
  if (c.a < 0.03) discard;
  vec3 base = c.rgb / c.a;
  float cov = clamp(c.a * 1.1, 0.0, 1.0);
  float em = (c.a > 0.993 && c.a < 0.9995) ? 1.0 : 0.0;
  if (uStar > 0.5) {
    vec2 g = floor(vUV*uSize);
    float n = h21(g);
    float gran = 0.5 + 0.5*sin(vOff.x*0.07 + uTime*0.9 + sin(vOff.y*0.05 - uTime*0.6)*2.0) * sin(vOff.y*0.08 - uTime*0.7 + n);
    float fl = 1.0 + 0.18*gran + 0.06*sin(uTime*3.0 + n*6.28);
    float r = length(vOff)/uRad;
    vec3 col = base*fl*1.08 + vec3(0.12,0.08,0.02)*max(0.0, 1.0-r);
    o = vec4(col*cov, cov); return;
  }
  vec2 q = vOff / uRad; float r2 = dot(q,q);
  vec3 n = normalize(vec3(q, sqrt(max(0.0, 1.0-r2)) + 0.15));
  vec3 lit = uAmb;
  for (int i=0;i<4;i++) lit += uLCol[i]*max(0.0, dot(n, uLDir[i]));
  vec3 col = base*lit + base*em*(0.9 + 0.2*sin(uTime*4.0 + vOff.x*0.3)) + base*uChunkGlow;
  o = vec4(col*cov, cov);
}`;

const VS_PART = `#version 300 es
in vec2 aPos; in vec4 aCol;
uniform vec2 uView; uniform float uSize;
out vec4 vCol; flat out float vHot;
void main(){
  vCol = aCol; vHot = aCol.a < 0.5 ? 1.0 : 0.0;
  vec2 p = aPos*uView; gl_Position = vec4(p.x, -p.y, 0., 1.);
  gl_PointSize = vHot > 0.5 ? max(2.5, uSize*2.6) : uSize;
}`;
const FS_PART = `#version 300 es
precision mediump float;
in vec4 vCol; flat in float vHot; out vec4 o;
void main(){
  if (vHot > 0.5) { float d = length(gl_PointCoord-0.5)*2.0; float a = max(0.0, 1.0-d); a*=a; o = vec4(vCol.rgb*a*1.3, 0.0); }
  else o = vec4(vCol.rgb, 1.0);
}`;

const VS_TRI = `#version 300 es
in vec2 aPos; in vec4 aCol; uniform vec2 uView; out vec4 vCol;
void main(){ vCol = aCol; vec2 p = aPos*uView; gl_Position = vec4(p.x,-p.y,0.,1.); }`;
const FS_TRI = `#version 300 es
precision mediump float; in vec4 vCol; out vec4 o; void main(){ o = vCol; }`;

const VS_GLOW = `#version 300 es
in vec2 aPos; in vec2 aUV; in vec4 aCol; in vec2 aKind;
uniform vec2 uView; out vec2 vUV; out vec4 vCol; flat out vec2 vKind;
void main(){ vUV = aUV; vCol = aCol; vKind = aKind; vec2 p = aPos*uView; gl_Position = vec4(p.x,-p.y,0.,1.); }`;
const FS_GLOW = `#version 300 es
precision highp float;
in vec2 vUV; in vec4 vCol; flat in vec2 vKind; out vec4 o;
uniform float uTime;
void main(){
  float r = length(vUV);
  if (r > 1.0) discard;
  int k = int(vKind.x + 0.5);
  vec3 c = vCol.rgb * vCol.a;
  if (k == 0) { float a = exp(-r*r*5.0) * (1.0 - r); o = vec4(c*a, 0.0); }
  else if (k == 1) { float t = max(vKind.y, 0.005); float a = exp(-pow((r-0.9)/t, 2.0)); o = vec4(c*a, 0.0); }
  else if (k == 2) {
    float hr = vKind.y;
    if (r < hr) { o = vec4(0.0,0.0,0.0,1.0); return; }
    float ang = atan(vUV.y, vUV.x);
    float sw = 0.5 + 0.5*sin(ang*3.0 + uTime*2.2 - log(r)*9.0);
    float disk = exp(-pow((r - hr*2.0)/(hr*1.1), 2.0)) * (0.45 + 0.75*sw);
    float ring = exp(-pow((r - hr*1.08)/(hr*0.09), 2.0));
    float halo = exp(-r*3.5)*0.25;
    vec3 col = c*disk*1.4 + vec3(1.0,0.92,0.8)*ring*1.2 + c*halo;
    o = vec4(col*(1.0-r), 0.0);
  } else { float a = smoothstep(1.0, 0.5, r); o = vec4(c*a, 0.0); }
}`;

function compile(gl, type, src) {
  const s = gl.createShader(type);
  gl.shaderSource(s, src); gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error('shader: ' + gl.getShaderInfoLog(s));
  return s;
}
function program(gl, vs, fs, attribs) {
  const p = gl.createProgram();
  gl.attachShader(p, compile(gl, gl.VERTEX_SHADER, vs));
  gl.attachShader(p, compile(gl, gl.FRAGMENT_SHADER, fs));
  attribs.forEach((a, i) => gl.bindAttribLocation(p, i, a));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('link: ' + gl.getProgramInfoLog(p));
  const u = {};
  const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
  for (let i = 0; i < n; i++) {
    const info = gl.getActiveUniform(p, i);
    const name = info.name.replace(/\[0\]$/, '');
    u[name] = gl.getUniformLocation(p, info.name);
  }
  return { p, u };
}

export class GLRenderer {
  constructor(canvas) {
    const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, depth: false, stencil: false, premultipliedAlpha: true, powerPreference: 'high-performance' });
    if (!gl) throw new Error('no webgl2');
    this.gl = gl; this.canvas = canvas; this.name = 'WebGL2';
    this.lost = false;
    canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); this.lost = true; });
    this.pNeb = program(gl, VS_FULL, FS_NEB, ['aPos']);
    this.pBg = program(gl, VS_FULL, FS_BG, ['aPos']);
    this.pBody = program(gl, VS_BODY, FS_BODY, ['aPos']);
    this.pPart = program(gl, VS_PART, FS_PART, ['aPos', 'aCol']);
    this.pTri = program(gl, VS_TRI, FS_TRI, ['aPos', 'aCol']);
    this.pGlow = program(gl, VS_GLOW, FS_GLOW, ['aPos', 'aUV', 'aCol', 'aKind']);
    // full-screen quad
    this.vaoFull = gl.createVertexArray(); gl.bindVertexArray(this.vaoFull);
    const fb = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, fb);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    // unit quad for bodies
    this.vaoQuad = gl.createVertexArray(); gl.bindVertexArray(this.vaoQuad);
    const qb = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, qb);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    // particles
    this.vaoPart = gl.createVertexArray(); gl.bindVertexArray(this.vaoPart);
    this.bPartPos = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, this.bPartPos);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    this.bPartCol = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, this.bPartCol);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 4, gl.UNSIGNED_BYTE, true, 0, 0);
    this.partPos = new Float32Array(60000 * 2);
    // triangles
    this.vaoTri = gl.createVertexArray(); gl.bindVertexArray(this.vaoTri);
    this.bTri = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, this.bTri);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 24, 0);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 24, 8);
    // glows: x,y,u,v,r,g,b,a,kind,param = 10 floats/vertex, 6 verts per sprite
    this.vaoGlow = gl.createVertexArray(); gl.bindVertexArray(this.vaoGlow);
    this.bGlow = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, this.bGlow);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 40, 0);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 40, 8);
    gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 4, gl.FLOAT, false, 40, 16);
    gl.enableVertexAttribArray(3); gl.vertexAttribPointer(3, 2, gl.FLOAT, false, 40, 32);
    this.glowVerts = new Float32Array(4096 * 6 * 10);
    gl.bindVertexArray(null);
    this.nebTex = null; this.nebFbo = null; this.nebW = 0; this.nebH = 0;
    this.lightDir = new Float32Array(12); this.lightCol = new Float32Array(12);
    this.frame = 0;
    this.w = 1; this.h = 1; this.dpr = 1;
  }

  resize(w, h, dpr) {
    this.w = w; this.h = h; this.dpr = dpr;
    this.canvas.width = Math.max(1, Math.round(w * dpr)); this.canvas.height = Math.max(1, Math.round(h * dpr));
    const gl = this.gl;
    const nw = Math.max(1, Math.ceil(this.canvas.width / 4)), nh = Math.max(1, Math.ceil(this.canvas.height / 4));
    if (!this.nebTex) { this.nebTex = gl.createTexture(); this.nebFbo = gl.createFramebuffer(); }
    gl.bindTexture(gl.TEXTURE_2D, this.nebTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, nw, nh, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.nebFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.nebTex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.nebW = nw; this.nebH = nh; this.nebKey = '';
  }

  releaseBody(b) {
    if (b.gpu) { this.gl.deleteTexture(b.gpu.tex); b.gpu = null; }
  }

  uploadBody(b, wantMips) {
    const gl = this.gl;
    let g = b.gpu;
    if (!g) { g = b.gpu = { tex: gl.createTexture(), w: 0, h: 0, mipDirty: true, mipFrame: -100 }; b.texRealloc = true; }
    gl.bindTexture(gl.TEXTURE_2D, g.tex);
    if (b.texRealloc || g.w !== b.w || g.h !== b.h) {
      gl.pixelStorei(gl.UNPACK_ROW_LENGTH, 0); gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, 0); gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, b.w, b.h, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(b.col.buffer, b.col.byteOffset, b.w * b.h * 4));
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      g.w = b.w; g.h = b.h; g.mipDirty = true; g.hasMips = false;
      b.texRealloc = false; b.dirty = false;
    } else if (b.dirty) {
      const dw = b.dx1 - b.dx0 + 1, dh = b.dy1 - b.dy0 + 1;
      if (dw > 0 && dh > 0) {
        gl.pixelStorei(gl.UNPACK_ROW_LENGTH, b.w); gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, b.dx0); gl.pixelStorei(gl.UNPACK_SKIP_ROWS, b.dy0);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, b.dx0, b.dy0, dw, dh, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(b.col.buffer, b.col.byteOffset, b.w * b.h * 4));
        gl.pixelStorei(gl.UNPACK_ROW_LENGTH, 0); gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, 0); gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0);
      }
      b.dirty = false; g.mipDirty = true;
    }
    if (wantMips && (g.mipDirty || !g.hasMips) && (this.frame - g.mipFrame > 8 || !g.hasMips)) {
      gl.generateMipmap(gl.TEXTURE_2D); g.mipDirty = false; g.hasMips = true; g.mipFrame = this.frame;
    }
    const useMips = wantMips && g.hasMips;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, useMips ? gl.LINEAR_MIPMAP_LINEAR : (wantMips ? gl.LINEAR : gl.NEAREST));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, wantMips ? gl.LINEAR : gl.NEAREST);
  }

  render(f) {
    const gl = this.gl;
    if (this.lost || gl.isContextLost()) return;
    this.frame++;
    const W = this.canvas.width, H = this.canvas.height;
    const z = f.zoom, time = f.time;
    const vx = 2 * z / this.w, vy = 2 * z / this.h;
    gl.disable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE);
    // ---- nebula (quarter res, parallax 0.02)
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.nebFbo);
    gl.viewport(0, 0, this.nebW, this.nebH);
    gl.disable(gl.BLEND);
    gl.useProgram(this.pNeb.p);
    const PER = 900 * 64;
    const nebScale = 1 / Math.pow(Math.max(0.03, z), 0.08);
    gl.uniform2f(this.pNeb.u.uRes, this.w, this.h);
    gl.uniform2f(this.pNeb.u.uOff, mod(f.camX * 0.02, PER), mod(f.camY * 0.02, PER));
    gl.uniform1f(this.pNeb.u.uScale, nebScale);
    gl.bindVertexArray(this.vaoFull);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    // ---- background
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, W, H);
    gl.useProgram(this.pBg.p);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.nebTex);
    gl.uniform1i(this.pBg.u.uNeb, 0);
    gl.uniform2f(this.pBg.u.uRes, this.w, this.h);
    gl.uniform1f(this.pBg.u.uTime, time);
    gl.uniform1f(this.pBg.u.uZoom, z);
    const off = this.bgOff || (this.bgOff = new Float32Array(6));
    off.set([mod(f.camX * 0.04, 4096), mod(f.camY * 0.04, 4096), mod(f.camX * 0.09, 4096), mod(f.camY * 0.09, 4096), mod(f.camX * 0.18, 4096), mod(f.camY * 0.18, 4096)]);
    gl.uniform2fv(this.pBg.u.uOff, off);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    // ---- glows under bodies
    this.drawGlows(f.prims.under, f.prims.nUnder, vx, vy, time);
    // ---- bodies
    this.drawBodies(f, vx, vy);
    // ---- particles
    this.drawParticles(f, vx, vy);
    // ---- glows over + triangles
    this.drawGlows(f.prims.over, f.prims.nOver, vx, vy, time);
    this.drawTris(f.prims, vx, vy);
    gl.bindVertexArray(null);
  }

  drawBodies(f, vx, vy) {
    const gl = this.gl, P = this.pBody, u = P.u;
    gl.useProgram(P.p);
    gl.bindVertexArray(this.vaoQuad);
    gl.activeTexture(gl.TEXTURE0);
    gl.uniform1i(u.uTex, 0);
    gl.uniform2f(u.uView, vx, vy);
    gl.uniform1f(u.uTime, f.time);
    const z = f.zoom, hw = this.w / 2 / z, hh = this.h / 2 / z;
    const stars = f.world.stars;
    const wantMips = z < 0.75;
    const ld = this.lightDir, lc = this.lightCol;
    for (const b of f.world.bodies) {
      if (!b.alive || b.isBlackHole || b.cells <= 0) continue;
      const rx = b.x - f.camX, ry = b.y - f.camY;
      if (Math.abs(rx) > hw + b.radius + 2 || Math.abs(ry) > hh + b.radius + 2) continue;
      if (b.radius * z < 0.35) continue;
      this.uploadBody(b, wantMips);
      gl.uniform2f(u.uPos, rx, ry);
      gl.uniform2f(u.uRot, b.cos, b.sin);
      gl.uniform2f(u.uSize, b.w, b.h);
      gl.uniform2f(u.uCom, b.cx, b.cy);
      gl.uniform1f(u.uRad, Math.max(1, b.radius));
      gl.uniform1f(u.uStar, b.isStar ? 1 : 0);
      gl.uniform1f(u.uChunkGlow, !b.isStar && b.glow ? 0.35 : 0);
      if (!b.isStar) {
        ld.fill(0); lc.fill(0);
        // up to 4 nearest stars
        let nl = 0, amb = 0.09;
        const used = this._used || (this._used = []); used.length = 0;
        for (let k = 0; k < 4; k++) {
          let best = null, bd = Infinity;
          for (const s of stars) {
            if (!s.alive || s === b || used.includes(s)) continue;
            const d2 = (s.x - b.x) ** 2 + (s.y - b.y) ** 2;
            if (d2 < bd) { bd = d2; best = s; }
          }
          if (!best) break;
          used.push(best);
          const d = Math.sqrt(bd) + 1e-3;
          const I = 1.35 / (1 + (d / 12000) ** 2);
          if (I < 0.02) break;
          const lz = 0.16;
          const nrm = Math.sqrt(1 + lz * lz);
          ld[nl * 3] = (best.x - b.x) / d / nrm; ld[nl * 3 + 1] = (best.y - b.y) / d / nrm; ld[nl * 3 + 2] = lz / nrm;
          const g = best.glow || [1, 0.9, 0.7];
          lc[nl * 3] = I * (0.55 + 0.45 * g[0]); lc[nl * 3 + 1] = I * (0.55 + 0.45 * g[1]); lc[nl * 3 + 2] = I * (0.55 + 0.45 * g[2]);
          nl++;
        }
        if (nl === 0) amb = 0.5;
        gl.uniform3fv(u.uLDir, ld); gl.uniform3fv(u.uLCol, lc);
        gl.uniform3f(u.uAmb, amb * 0.9, amb * 0.95, amb * 1.15);
      }
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
  }

  drawParticles(f, vx, vy) {
    const gl = this.gl, P = f.world.p, n = P.count;
    if (n === 0) return;
    const pos = this.partPos, cx = f.camX, cy = f.camY, px = P.x, py = P.y;
    for (let i = 0; i < n; i++) { pos[i * 2] = px[i] - cx; pos[i * 2 + 1] = py[i] - cy; }
    gl.useProgram(this.pPart.p);
    gl.bindVertexArray(this.vaoPart);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.bPartPos);
    gl.bufferData(gl.ARRAY_BUFFER, pos.subarray(0, n * 2), gl.STREAM_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.bPartCol);
    gl.bufferData(gl.ARRAY_BUFFER, new Uint8Array(P.col.buffer, 0, n * 4), gl.STREAM_DRAW);
    gl.uniform2f(this.pPart.u.uView, vx, vy);
    gl.uniform1f(this.pPart.u.uSize, Math.min(14, Math.max(1, f.zoom * this.dpr * 1.05)));
    gl.drawArrays(gl.POINTS, 0, n);
  }

  drawTris(pr, vx, vy) {
    if (pr.nTri === 0) return;
    const gl = this.gl;
    gl.useProgram(this.pTri.p);
    gl.bindVertexArray(this.vaoTri);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.bTri);
    gl.bufferData(gl.ARRAY_BUFFER, pr.tri.subarray(0, pr.nTri * 6), gl.STREAM_DRAW);
    gl.uniform2f(this.pTri.u.uView, vx, vy);
    gl.drawArrays(gl.TRIANGLES, 0, pr.nTri);
  }

  drawGlows(arr, n, vx, vy, time) {
    if (n === 0) return;
    const gl = this.gl, v = this.glowVerts;
    let o = 0;
    const CX = [-1, 1, 1, -1, 1, -1], CY = [-1, -1, 1, -1, 1, 1];
    for (let i = 0; i < n; i++) {
      const s = i * GLOW_STRIDE;
      const x = arr[s], y = arr[s + 1], R = arr[s + 2];
      for (let k = 0; k < 6; k++) {
        v[o++] = x + CX[k] * R; v[o++] = y + CY[k] * R; v[o++] = CX[k]; v[o++] = CY[k];
        v[o++] = arr[s + 3]; v[o++] = arr[s + 4]; v[o++] = arr[s + 5]; v[o++] = arr[s + 6];
        v[o++] = arr[s + 7]; v[o++] = arr[s + 8];
      }
    }
    gl.useProgram(this.pGlow.p);
    gl.bindVertexArray(this.vaoGlow);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.bGlow);
    gl.bufferData(gl.ARRAY_BUFFER, v.subarray(0, o), gl.STREAM_DRAW);
    gl.uniform2f(this.pGlow.u.uView, vx, vy);
    gl.uniform1f(this.pGlow.u.uTime, time);
    gl.drawArrays(gl.TRIANGLES, 0, n * 6);
  }
}

function mod(a, m) { return ((a % m) + m) % m; }

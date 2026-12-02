/**
 * Jellyfish Drift in 3D (v3.62.0): deep water seen from the side, drawn on
 * the graphics card.
 *
 *   - moon jellies, sea nettles and comb jellies. Each bell is a clear shell
 *     worked out a ray at a time, so its edges glow where the eye looks
 *     through more of it, with what is inside showing through: the moon
 *     jelly's four horseshoes and fine canals, the nettle's stripes, the
 *     comb jelly's rows of combs catching the light in colours
 *   - bells that pulse (quick in, slow out) and drift on each pulse, the
 *     tentacles and mouth arms trailing behind, each a chain that follows
 *   - shafts of light from the surface, marine snow in three layers, bubbles
 *   - the pointer is a light: rest it and they turn towards it. A tap sends
 *     a current that pushes them and lights them up
 *   - with music, the bells fall in with the beat and the water brightens
 *
 * Options: look 'natural' | 'glow' (neon colours, the light added).
 * make() gives null without WebGL2.
 */
export function make (canvas, opt) {
  opt = Object.assign({ width: 1280, height: 800, dpr: 1, look: 'natural', seed: 3, speed: 1, level: null }, opt || {});
  const W = opt.width, H = opt.height, S = opt.dpr;
  canvas.width = Math.max(1, Math.round(W * S)); canvas.height = Math.max(1, Math.round(H * S));
  const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, premultipliedAlpha: false, preserveDrawingBuffer: false, powerPreference: 'low-power' });
  if (!gl) return null;
  const CW = canvas.width, CH = canvas.height;
  // how big things are: a phone gets smaller jellies than a wide window, but not tiny ones
  const U = Math.max(0.72, Math.min(1.3, Math.min(W, H * 1.3) / 900));

  let seed = opt.seed * 9301 + 49297;
  const rnd = () => { seed = (seed * 9301 + 49297) % 233280; return seed / 233280; };
  const rr = (a, b) => a + rnd() * (b - a);
  const TAU = Math.PI * 2;

  const KINDS = {
    moon: { k: 0, R: [56, 84], Hn: 0.36, B: 1.2, period: [2.8, 3.8], col: [0.6, 0.74, 0.9], rim: [0.82, 0.92, 1], inner: [0.82, 0.62, 0.88], tent: [0.75, 0.86, 1], arm: [0.78, 0.85, 1], neon: [0.3, 0.95, 1], neon2: [1, 0.35, 0.85] },
    nettle: { k: 1, R: [42, 58], Hn: 0.62, B: 1.4, period: [2, 2.7], col: [1, 0.6, 0.28], rim: [1, 0.82, 0.58], inner: [0.72, 0.22, 0.1], tent: [1, 0.42, 0.3], arm: [1, 0.92, 0.84], neon: [1, 0.55, 0.2], neon2: [1, 0.3, 0.55] },
    comb: { k: 2, R: [21, 31], Hn: 1.45, B: 1.55, period: [0, 0], col: [0.7, 0.86, 1], rim: [0.85, 0.95, 1], inner: [0.6, 0.85, 1], neon: [0.55, 1, 0.85], neon2: [0.7, 0.5, 1] },
  };
  // how far the bell is squeezed: quick in, slow out
  const squeeze = u => u < 0.28 ? Math.sin(u / 0.28 * Math.PI / 2) : 0.5 + 0.5 * Math.cos((u - 0.28) / 0.72 * Math.PI);

  const COMMON = `#version 300 es
precision highp float;
float h12(vec2 p){ vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 31.32); return fract((q.x + q.y) * q.z); }
vec2 h22(vec2 p){ return vec2(h12(p), h12(p + 17.31)); }
float n2(vec2 x){ vec2 i = floor(x), f = fract(x); vec2 u = f*f*(3.-2.*f);
  return mix(mix(h12(i), h12(i+vec2(1,0)), u.x), mix(h12(i+vec2(0,1)), h12(i+vec2(1,1)), u.x), u.y); }
float fbm(vec2 p){ float a = 0., b = 0.5; for (int i = 0; i < 4; i++){ a += b * n2(p); p = mat2(0.8,-0.6,0.6,0.8) * p * 2.03; b *= 0.5; } return a; }
`;
  const VS_FULL = '#version 300 es\nin vec2 p; void main(){ gl_Position = vec4(p, 0., 1.); }';
  // The water: deep below, light from the surface, shafts, marine snow, bubbles.
  const BG_FS = COMMON + `
uniform vec2 uRes; uniform float uTime, uLevel, uPulse, uGlow;
uniform vec3 uPtr;        // where the pointer is (device px, y down) and how much its light is on
uniform vec4 uBub[16];    // bubbles: x, y, radius
uniform vec4 uCur[4];     // currents from taps: x, y, start, strength
out vec4 o;
void main(){
  vec2 fc = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y);
  vec2 uv = fc / uRes, p = (fc - 0.5 * uRes) / uRes.y;
  float up = 1. - uv.y;
  vec3 deep = mix(vec3(0.006, 0.02, 0.042), vec3(0.003, 0.006, 0.02), uGlow);
  vec3 high = mix(vec3(0.03, 0.14, 0.2), vec3(0.012, 0.05, 0.1), uGlow);
  vec3 col = mix(deep, high, pow(up, 2.2));
  // shafts of light from the surface, slanting and slowly shifting
  float x = p.x - uv.y * 0.24;
  float sh = pow(smoothstep(0.42, 0.8, fbm(vec2(x * 4.5, uTime * 0.045))), 2.);
  float sh2 = pow(smoothstep(0.45, 0.85, fbm(vec2(x * 10. + 3., uTime * 0.07))), 2.);
  col += vec3(0.07, 0.2, 0.22) * (sh * 0.8 + sh2 * 0.45) * pow(up, 1.7) * (1. - 0.6 * uGlow) * (1. + uLevel * 0.6 + uPulse * 0.5);
  col += vec3(0.05, 0.16, 0.18) * pow(up, 9.) * (0.7 + 0.3 * fbm(vec2(p.x * 7. + uTime * 0.1, uTime * 0.06)));
  // the pointer's light
  float pd = length(fc - uPtr.xy) / uRes.y;
  col += vec3(0.05, 0.11, 0.13) * exp(-pd * pd * 28.) * uPtr.z;
  // marine snow: three layers, the near ones bigger and quicker
  for (int l = 0; l < 3; l++){
    float fl = float(l), sc = 36. - fl * 10.;
    vec2 q = p * sc + vec2(sin(uTime * 0.11 + fl) * 0.4, -uTime * (0.1 + 0.08 * fl));
    vec2 id = floor(q), f = fract(q) - 0.5;
    vec2 at = (h22(id + fl * 17.) - 0.5) * 0.7 + vec2(0.08 * sin(uTime * 0.6 + h12(id) * 6.), 0.);
    float d = length(f - at), sz = (0.03 + 0.035 * h12(id + 5.)) * (1. + fl * 0.5);
    float pres = step(0.58, h12(id + 3. + fl));
    float lit = 0.3 + 0.7 * up + exp(-pd * 7.) * uPtr.z * 2.5;
    col += vec3(0.5, 0.6, 0.62) * smoothstep(sz, sz * 0.25, d) * pres * (0.07 + 0.05 * fl) * lit;
  }
  // bubbles: a thin bright ring and a fleck of light
  for (int i = 0; i < 16; i++){
    if (uBub[i].z <= 0.) continue;
    vec2 d = (fc - uBub[i].xy) / uBub[i].z; float r = length(d);
    if (r > 1.2) continue;
    float ring = smoothstep(1.05, 0.9, r) * (0.2 + 0.8 * smoothstep(0.6, 1., r));
    float hi = smoothstep(0.3, 0., length(d - vec2(-0.35, -0.38)));
    col += vec3(0.4, 0.62, 0.68) * (ring * 0.45 + hi * 0.7) * (0.35 + 0.65 * up);
  }
  // a tap's current: a faint ring spreading
  for (int i = 0; i < 4; i++){
    if (uCur[i].w <= 0.) continue;
    float age = uTime - uCur[i].z; if (age < 0. || age > 3.) continue;
    float r = length(fc - uCur[i].xy) / uRes.y - age * 0.22;
    col += vec3(0.08, 0.2, 0.24) * exp(-r * r * 1200.) * exp(-age * 1.3) * uCur[i].w;
  }
  vec2 c = uv - 0.5; col *= 1. - 0.7 * dot(c, c);
  o = vec4(col + (h12(fc + fract(uTime) * 9.) - 0.5) / 255., 1.);
}`;

  // A bell, on a square round it: each pixel follows its ray through the clear shell.
  const BELL_VS = `#version 300 es
in vec2 p;
uniform vec2 uRes, uC; uniform float uRot, uHalf, uB;
out vec2 vL;
void main(){
  float c = cos(uRot), s = sin(uRot);
  vec2 w = uC + mat2(c, s, -s, c) * vec2(p.x, -p.y) * uHalf;
  gl_Position = vec4(w.x / uRes.x * 2. - 1., 1. - w.y / uRes.y * 2., 0., 1.);
  vL = p * uB;
}`;
  const BELL_FS = COMMON + `
uniform float uTime, uGlow;
uniform vec4 uJ;    // height (in radii), squeeze, kind, pitch
uniform vec4 uJ2;   // brightness, fog, seed, bound
uniform int uN;     // steps along each ray
uniform vec3 uCol, uRim, uIn, uWater;
in vec2 vL;
out vec4 o;
vec3 hue(float h){ return clamp(abs(fract(h + vec3(0., 2. / 3., 1. / 3.)) * 6. - 3.) - 1., 0., 1.); }
/* how dense the animal is at p (bell space: radius 1, apex up, margin at y 0), and its colour */
float dens(vec3 p, out vec3 c){
  float kind = uJ.z, s = uJ.y, Hn = uJ.x;
  float rho = length(p.xz), th = atan(p.z, p.x);
  c = uCol;
  if (kind < 1.5) {
    float rs = 1. - 0.2 * s, hs = 1. + 0.3 * s;
    if (kind > 0.5) rs *= 1. + 0.025 * cos(th * 32.);
    vec2 q = vec2(rho / rs, p.y / (Hn * hs));
    float k = length(q), yy = q.y;
    float thick = kind > 0.5 ? mix(0.1, 0.36, clamp(yy, 0., 1.)) : mix(0.07, 0.3, clamp(yy, 0., 1.));
    float shell = smoothstep(1., 0.965, k) * smoothstep(1. - thick - 0.04, 1. - thick, k) * smoothstep(-0.04, 0.04, yy);
    float d = shell * 0.8;
    // the margin, a little brighter
    float rim = exp(-pow(length(vec2(q.x - 1., yy * Hn * 1.6)) / 0.045, 2.));
    d += rim * 2.2; c = mix(c, uRim, clamp(rim * 2., 0., 1.));
    if (kind < 0.5) {
      // canals, out from the middle to the margin
      float canal = smoothstep(0.016, 0.005, rho * abs(sin(th * 8.))) * step(0.08, rho)
                  * smoothstep(1. - thick - 0.07, 1. - thick, k) * smoothstep(1. - thick + 0.09, 1. - thick + 0.02, k);
      d += canal * 1.8; c = mix(c, uRim, clamp(canal, 0., 1.) * 0.5);
      // the four horseshoes, seen through the top
      float tf = mod(th, 1.5708) - 0.7854;
      vec2 lp = vec2(rho * cos(tf) - 0.34, rho * sin(tf));
      float g = smoothstep(0.045, 0.015, abs(length(lp) - 0.12)) * smoothstep(-0.12, -0.03, lp.x)
              * smoothstep(1. - thick - 0.13, 1. - thick - 0.08, k) * smoothstep(1. - thick, 1. - thick - 0.04, k) * step(0.2, yy);
      d += g * 4.; c = mix(c, uIn, clamp(g * 2., 0., 1.) * 0.8);
    } else {
      // the nettle's stripes, out from the top
      float st = smoothstep(0.55, 0.92, abs(cos(th * 8.))) * smoothstep(1. - thick, 1. - thick * 0.4, k) * smoothstep(1., 0.97, k) * smoothstep(0.02, 0.2, yy) * smoothstep(0.98, 0.65, yy);
      d += st * 1.4; c = mix(c, uIn, clamp(st, 0., 1.) * 0.75);
      // the mouth, a darker core under the bell
      float m = exp(-pow(rho / 0.16, 2.)) * smoothstep(-0.05, 0.1, yy) * smoothstep(0.6, 0.2, yy);
      d += m * 1.2; c = mix(c, uIn, clamp(m, 0., 1.) * 0.5);
    }
    return d;
  }
  // a comb jelly: an egg of clear jelly with eight rows of combs
  float wob = 1. + 0.04 * sin(p.y * 6. + uTime * 2. + uJ2.z);
  vec2 q = vec2(rho / wob, p.y / Hn);
  float k = length(q);
  float d = smoothstep(1., 0.95, k) * smoothstep(0.8, 0.9, k) * 0.55;
  float row = smoothstep(0.07, 0.025, rho * abs(sin(th * 4.))) * smoothstep(0.86, 0.96, k) * smoothstep(1.04, 0.99, k) * smoothstep(0.88, 0.3, abs(q.y));
  float plates = smoothstep(0.2, 0.9, sin(q.y * 36. - uTime * 8.) * 0.5 + 0.5);
  vec3 irid = hue(fract(q.y * 1.3 + th * 0.16 - uTime * 0.5));
  d += row * (1.5 + 4.5 * plates);
  c = mix(c, irid * 2.2, clamp(row * plates * 2.5, 0., 1.));
  float gut = exp(-pow(rho / 0.13, 2.)) * smoothstep(0.75, 0.2, abs(q.y));
  d += gut * 0.7; c = mix(c, uIn, clamp(gut, 0., 1.) * 0.6);
  return d;
}
void main(){
  float B = uJ2.w, r2 = dot(vL, vL);
  if (r2 >= B * B) discard;
  float zh = sqrt(B * B - r2), cp = cos(uJ.w), sp = sin(uJ.w);
  int N = uN;
  float dz = 2. * zh / float(N), jit = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  vec3 acc = vec3(0.); float A = 0.;
  for (int i = 0; i < 48; i++){
    if (i >= N) break;
    float z = zh - (float(i) + jit) * dz;
    vec3 v = vec3(vL, z);
    vec3 b = vec3(v.x, cp * v.y + sp * v.z, -sp * v.y + cp * v.z);
    vec3 c; float d = dens(b, c);
    if (d <= 0.002) continue;
    float lit = 0.62 + 0.38 * clamp(b.y / max(uJ.x, 0.4), 0., 1.);
    float a = 1. - exp(-d * dz * 1.7);
    acc += (1. - A) * a * c * lit;
    A += (1. - A) * a;
    if (A > 0.97) break;
  }
  acc *= uJ2.x;
  acc = mix(acc, uWater * A, uJ2.y);
  A *= 1. - uJ2.y * 0.45;
  o = uGlow > 0.5 ? vec4(acc * 1.5, A * 0.3) : vec4(acc, A * 0.85);
}`;
  // Tentacles and mouth arms: ribbons along their chains.
  const STRIP_VS = `#version 300 es
in vec2 aP; in vec2 aUV; in vec4 aC;
uniform vec2 uRes;
out vec2 vUV; out vec4 vC;
void main(){ gl_Position = vec4(aP.x / uRes.x * 2. - 1., 1. - aP.y / uRes.y * 2., 0., 1.); vUV = aUV; vC = aC; }`;
  const STRIP_FS = `#version 300 es
precision highp float;
uniform float uGlow;
in vec2 vUV; in vec4 vC;
out vec4 o;
void main(){
  float arm = step(1.5, vUV.y), along = vUV.y - 2. * arm, across = vUV.x;
  float a = vC.a;
  if (arm < 0.5) a *= smoothstep(1., 0.15, abs(across)) * (1. - 0.65 * along);
  else {
    // a mouth arm: a ribbon with ruffled edges and folds down it
    float ruff = 0.78 + 0.22 * sin(along * 60. + across * 2.);
    a *= smoothstep(1., ruff - 0.2, abs(across)) * (0.7 + 0.3 * abs(sin(across * 2.5 + along * 14.))) * (1. - 0.55 * along);
  }
  o = vec4(vC.rgb * a, uGlow > 0.5 ? a * 0.3 : a);
}`;

  // ---------- GL plumbing ----------
  const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
  const prog = (vs, fs, attrs) => {
    const p = gl.createProgram(); gl.attachShader(p, sh(gl.VERTEX_SHADER, vs)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs));
    attrs.forEach((a, i) => gl.bindAttribLocation(p, i, a)); gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    const u = {}; const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) { const a = gl.getActiveUniform(p, i); u[a.name.replace(/\[0\]$/, '')] = gl.getUniformLocation(p, a.name); }
    return { p, u };
  };
  const P = { bg: prog(VS_FULL, BG_FS, ['p']), bell: prog(BELL_VS, BELL_FS, ['p']), strip: prog(STRIP_VS, STRIP_FS, ['aP', 'aUV', 'aC']) };
  const vaoFull = gl.createVertexArray(); gl.bindVertexArray(vaoFull);
  const bFull = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, bFull); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  const vaoQuad = gl.createVertexArray(); gl.bindVertexArray(vaoQuad);
  const bQuad = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, bQuad); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  const vaoStrip = gl.createVertexArray(); gl.bindVertexArray(vaoStrip);
  const bStrip = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, bStrip);
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 32, 0);
  gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 32, 8);
  gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 4, gl.FLOAT, false, 32, 16);
  gl.bindVertexArray(null);
  let lost = false;
  canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); lost = true; });

  // ---------- the animals ----------
  class Chain {
    constructor (n, seg, x, y) { this.n = n; this.seg = seg; this.p = []; for (let i = 0; i < n; i++) this.p.push([x, y + i * seg, x, y + i * seg]); }
    step (ax, ay, drag, gx, gy, dt) {
      const p = this.p, seg = this.seg;
      p[0][2] = p[0][0]; p[0][3] = p[0][1]; p[0][0] = ax; p[0][1] = ay;
      for (let i = 1; i < this.n; i++) {
        const q = p[i], vx = (q[0] - q[2]) * drag, vy = (q[1] - q[3]) * drag;
        q[2] = q[0]; q[3] = q[1]; q[0] += vx + gx * dt * dt; q[1] += vy + gy * dt * dt;
      }
      for (let it = 0; it < 2; it++) for (let i = 1; i < this.n; i++) {
        const a = p[i - 1], b = p[i], dx = b[0] - a[0], dy = b[1] - a[1], d = Math.hypot(dx, dy) || 1, k = seg / d;
        b[0] = a[0] + dx * k; b[1] = a[1] + dy * k;
      }
    }
    move (dx, dy) { for (const q of this.p) { q[0] += dx; q[2] += dx; q[1] += dy; q[3] += dy; } }
  }

  const jellies = [];
  // a point of the bell (bell space, in radii) as it is seen: x, y on the page and how near
  function seen (j, bx, by, bz) {
    const cp = Math.cos(j.pitch), sp = Math.sin(j.pitch), cr = Math.cos(j.roll), sr = Math.sin(j.roll);
    const vy = cp * by - sp * bz, vz = sp * by + cp * bz;
    const lx = bx * j.R, ly = -vy * j.R;
    return [j.x + cr * lx - sr * ly, j.y + sr * lx + cr * ly, vz];
  }
  function makeJelly (kind, z) {
    const K = KINDS[kind];
    const j = {
      kind, K, z, R: rr(K.R[0], K.R[1]) * U * (0.42 + 0.58 * z),
      x: rr(0.08, 0.92) * W, y: rr(0.12, 0.72) * H, vx: 0, vy: 0,
      roll: rr(-0.5, 0.5), rollT: 0, pitch0: rr(-0.35, 0.55), pitch: 0, pitchPh: rnd() * TAU,
      phase: rnd() * 3, c: 0, period: K.period[0] ? rr(K.period[0], K.period[1]) : 0, lit: 0, glow: 0, wander: rnd() * 100,
      tents: [], arms: [], spin: rr(-0.15, 0.15)
    };
    j.pitch = j.pitch0;
    if (kind === 'moon') {
      for (let i = 0; i < 36; i++) j.tents.push({ a: i / 36 * TAU + rr(-0.05, 0.05), c: new Chain(6, j.R * rr(0.07, 0.11), j.x, j.y), w: 0.9 });
      for (let i = 0; i < 4; i++) j.arms.push({ a: i / 4 * TAU + 0.785, c: new Chain(8, j.R * 0.1, j.x, j.y), w: j.R * 0.13, r: 0.1 });
    } else if (kind === 'nettle') {
      for (let i = 0; i < 16; i++) j.tents.push({ a: i / 16 * TAU + rr(-0.08, 0.08), c: new Chain(20, j.R * rr(0.2, 0.34), j.x, j.y), w: 1.2 });
      for (let i = 0; i < 4; i++) j.arms.push({ a: i / 4 * TAU + rr(-0.2, 0.2), c: new Chain(16, j.R * rr(0.22, 0.3), j.x, j.y), w: j.R * 0.26, r: 0.16 });
    }
    return j;
  }
  const area = (W * H) / (1280 * 800);
  const plan = [['moon', 2 + Math.max(1, Math.round(area))], ['nettle', 1 + Math.round(area)], ['comb', 1 + Math.round(area * 0.7)]];
  for (const [kind, n] of plan) for (let i = 0; i < n; i++) jellies.push(makeJelly(kind, rr(0.3, 1)));

  const bubbles = [], currents = [];
  const ptr = { x: 0, y: 0, on: false, light: 0, still: 0, lastMove: 0 };
  let lastBeat = -9, prevLevel = 0, pulse = 0;

  function stepJelly (j, t, dt) {
    const K = j.K;
    if (K.k < 2) {
      // each pulse pushes it along, a little; between pulses it sinks a little
      const prev = j.c;
      j.phase += dt / j.period;
      j.c = squeeze(j.phase % 1);
      const push = Math.max(0, j.c - prev) / Math.max(dt, 1e-3) * 34 * U * (0.6 + 0.4 * j.z);
      j.vx += Math.sin(j.roll) * push * dt; j.vy -= Math.cos(j.roll) * push * dt;
      j.vy += 7 * U * dt;
    } else {
      // a comb jelly glides on its combs, turning over slowly
      j.roll += j.spin * dt;
      j.vx += (Math.sin(j.roll) * 9 * U + Math.sin(t * 0.2 + j.wander) * 3 * U - j.vx) * dt;
      j.vy += (-Math.cos(j.roll) * 9 * U + Math.cos(t * 0.17 + j.wander) * 3 * U - j.vy) * dt;
    }
    // where it heads: a slow wander, back from the edges, towards a resting light
    let want = 0.35 * Math.sin(t * 0.13 + j.wander) + 0.15 * Math.sin(t * 0.31 + j.wander * 2);
    if (j.x < j.R * 1.5) want = 0.6; else if (j.x > W - j.R * 1.5) want = -0.6;
    if (j.y < H * 0.12) { want *= 0.3; j.vy += 10 * U * dt; }
    if (j.y > H * 0.9) want *= 0.3;
    if (ptr.on && ptr.still > 0.6) {
      const dx = ptr.x - j.x, dy = ptr.y - j.y, d = Math.hypot(dx, dy);
      if (d < Math.max(W, H) * 0.55) { want = Math.max(-0.9, Math.min(0.9, Math.atan2(dx, -dy))); j.vx += dx / (d + 1) * 6 * U * dt; j.vy += dy / (d + 1) * 6 * U * dt; }
    }
    if (K.k < 2) j.roll += (Math.max(-0.8, Math.min(0.8, want)) - j.roll) * Math.min(1, dt * 0.5);
    j.pitch = j.pitch0 + 0.16 * Math.sin(t * 0.27 + j.pitchPh);
    // currents from taps: a ring that spreads and pushes what it passes
    for (const c of currents) {
      const age = t - c.at; if (age < 0 || age > 3) continue;
      const r = age * H * 0.22, dx = j.x - c.x, dy = j.y - c.y, d = Math.hypot(dx, dy) || 1, band = 120 * U;
      if (d < r + j.R && d > r - band) {
        const f = c.w * (1 - Math.abs(d - r) / band) * 220 * U * Math.exp(-age);
        j.vx += dx / d * f * dt; j.vy += dy / d * f * dt;
        if (!c.hit.has(j)) { c.hit.add(j); j.glow = 1; }
      }
    }
    // room for each other: they drift apart rather than pile up
    for (const o of jellies) {
      if (o === j || Math.abs(o.z - j.z) > 0.35) continue;
      const ox = j.x - o.x, oy = j.y - o.y, od = Math.hypot(ox, oy), need = (j.R + o.R) * 1.3;
      if (od < need && od > 0) { const f = (1 - od / need) * 40 * U; j.vx += ox / od * f * dt; j.vy += oy / od * f * dt; }
    }
    const drag = Math.pow(0.35, dt); j.vx *= drag; j.vy *= drag;
    j.x += j.vx * dt; j.y += j.vy * dt;
    j.x = Math.max(-j.R, Math.min(W + j.R, j.x)); j.y = Math.max(-j.R * 2, Math.min(H + j.R, j.y));
    j.glow = Math.max(0, j.glow - dt * 0.6);
    // the pointer's light on it
    const ld = ptr.light > 0 ? Math.hypot(ptr.x - j.x, ptr.y - j.y) : 1e9;
    const lit = Math.pow(Math.max(0, 1 - ld / (330 * U)), 2) * ptr.light;
    j.lit += (lit - j.lit) * Math.min(1, dt * 3);
    // tentacles and arms trail from their anchors: gravity, and the water held back as it moves
    const rs = K.k < 2 ? 1 - 0.2 * j.c : 1;
    const cx = -j.vx * 0.6, cy = -j.vy * 0.6, sub = Math.max(1, Math.round(dt * 60)), h = dt / sub;
    const gT = (j.kind === 'nettle' ? 140 : 40) * U, gA = (j.kind === 'nettle' ? 90 : 60) * U;
    for (let k = 0; k < sub; k++) {
      for (const tt of j.tents) { const [ax, ay] = seen(j, rs * Math.cos(tt.a), 0, rs * Math.sin(tt.a)); tt.c.step(ax, ay, 0.9, cx, cy + gT, h); }
      for (const a of j.arms) { const [ax, ay] = seen(j, a.r * Math.cos(a.a), 0.03, a.r * Math.sin(a.a)); a.c.step(ax, ay, 0.88, cx, cy + gA, h); }
    }
  }

  function step (t, dt, level) {
    // a beat: the level rising past a mark
    if (level - prevLevel > 0.16 && level > 0.35 && t - lastBeat > 0.3) {
      lastBeat = t; pulse = 1;
      for (const j of jellies) if (j.K.k < 2) j.phase += (Math.round(j.phase) - j.phase) * 0.6;
    }
    prevLevel = level; pulse *= Math.exp(-dt * 3);
    ptr.light += ((ptr.on ? 1 : 0) - ptr.light) * Math.min(1, dt * 3);
    ptr.still = ptr.on ? ptr.still + dt : 0;
    for (const j of jellies) stepJelly(j, t, dt);
    if (rnd() < dt * 0.3) { const bx = rr(0.05, 0.95) * W; for (let b = 0; b < 6; b++) bubbles.push({ x: bx + rr(-5, 5) * U, y: H + 10 + b * 15 * U, r: rr(2, 4.5) * U, ph: rnd() * TAU, v: rr(45, 75) * U }); }
    for (const b of bubbles) { b.y -= b.v * dt; b.x += Math.sin(t * 3 + b.ph) * 10 * U * dt; }
    for (let i = bubbles.length - 1; i >= 0; i--) if (bubbles[i].y < -20) bubbles.splice(i, 1);
    while (bubbles.length > 16) bubbles.shift();
    while (currents.length > 4 || (currents.length && t - currents[0].at > 3)) currents.shift();
  }

  // ---------- drawing ----------
  let verts = new Float32Array(8 * 6 * 2000);
  function colourOf (j, which) {
    const neon = opt.look === 'glow';
    const K = j.K;
    return neon ? (which === 'arm' || which === 'inner' ? K.neon2 : K.neon) : K[which] || K.col;
  }
  // a ribbon along a chain into verts from n on; gives the new n
  function smooth (p) {
    const out = [];
    for (let i = 0; i < p.length - 1; i++) {
      const a = p[Math.max(0, i - 1)], b = p[i], c = p[i + 1], d = p[Math.min(p.length - 1, i + 2)];
      out.push(b);
      for (const t of [1 / 3, 2 / 3]) {
        const t2 = t * t, t3 = t2 * t;
        const f = k => 0.5 * (2 * b[k] + (c[k] - a[k]) * t + (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k]) * t2 + (3 * b[k] - a[k] - 3 * c[k] + d[k]) * t3);
        out.push([f(0), f(1)]);
      }
    }
    out.push(p[p.length - 1]);
    return out;
  }
  function ribbon (pts, w, col, alpha, arm, n, twist = 0) {
    pts = smooth(pts);
    const m = pts.length;
    if (n + (m - 1) * 6 * 8 > verts.length) { const v = new Float32Array(verts.length * 2); v.set(verts); verts = v; }
    const L = [], Rr = [];
    for (let i = 0; i < m; i++) {
      const a = pts[Math.max(0, i - 1)], b = pts[Math.min(m - 1, i + 1)];
      const dx = b[0] - a[0], dy = b[1] - a[1], d = Math.hypot(dx, dy) || 1;
      const u = i / (m - 1), turn = twist ? 0.3 + 0.7 * Math.abs(Math.cos(u * 9 + twist)) : 1;
      const ww = Math.max(1.6, w * S * turn * (arm ? 1 - 0.55 * u : 1 - 0.5 * u)) / 2;
      const nx = -dy / d * ww, ny = dx / d * ww;
      L.push([pts[i][0] * S + nx, pts[i][1] * S + ny]); Rr.push([pts[i][0] * S - nx, pts[i][1] * S - ny]);
    }
    const thin = arm ? 1 : Math.min(1, w * S / 1.6);
    const a8 = alpha * thin, v = verts;
    const put = (p, ac, al) => { v[n] = p[0]; v[n + 1] = p[1]; v[n + 2] = ac; v[n + 3] = al; v[n + 4] = col[0]; v[n + 5] = col[1]; v[n + 6] = col[2]; v[n + 7] = a8; n += 8; };
    for (let i = 0; i < m - 1; i++) {
      const u0 = i / (m - 1) + (arm ? 2 : 0), u1 = (i + 1) / (m - 1) + (arm ? 2 : 0);
      put(L[i], -1, u0); put(Rr[i], 1, u0); put(L[i + 1], -1, u1);
      put(Rr[i], 1, u0); put(Rr[i + 1], 1, u1); put(L[i + 1], -1, u1);
    }
    return n;
  }
  const WATER = [0.01, 0.05, 0.08];
  const fogged = (c, f) => [c[0] + (WATER[0] - c[0]) * f, c[1] + (WATER[1] - c[1]) * f, c[2] + (WATER[2] - c[2]) * f];

  let lastT = null, warm = false;
  function render (t, dt = 0.033) {
    if (lost) return false;
    t *= opt.speed;
    const level = typeof opt.level === 'function' ? Math.max(0, Math.min(1, opt.level() || 0)) : 0;
    if (!warm) { for (let i = 0; i < 150; i++) step(t - 5 + i / 30, 1 / 30, 0); warm = true; }
    step(t, lastT === null ? dt : Math.min(0.05, Math.max(0, t - lastT)), level);
    lastT = t;
    const glow = opt.look === 'glow' ? 1 : 0;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, CW, CH);
    gl.disable(gl.BLEND);
    // the water
    gl.bindVertexArray(vaoFull);
    let u = P.bg.u; gl.useProgram(P.bg.p);
    gl.uniform2f(u.uRes, CW, CH); gl.uniform1f(u.uTime, t); gl.uniform1f(u.uLevel, level); gl.uniform1f(u.uPulse, pulse); gl.uniform1f(u.uGlow, glow);
    gl.uniform3f(u.uPtr, ptr.x * S, ptr.y * S, ptr.light);
    const bb = new Float32Array(64); bubbles.forEach((b, i) => bb.set([b.x * S, b.y * S, b.r * S, 0], i * 4)); gl.uniform4fv(u.uBub, bb);
    const cc = new Float32Array(16); currents.forEach((c, i) => cc.set([c.x * S, c.y * S, c.at, c.w], i * 4)); gl.uniform4fv(u.uCur, cc);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    // the animals, the far ones first
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    const order = jellies.slice().sort((a, b) => a.z - b.z);
    let n = 0; const ranges = [];
    for (const j of order) {
      const start = n, f = (1 - j.z) * 0.65, b = (0.64 + 0.5 * j.z) * (1 + j.lit * 0.75 + j.glow + pulse * 0.4 + level * 0.25);
      const tc = fogged(colourOf(j, 'tent').map(x => Math.min(1, x * b)), f), ac = fogged(colourOf(j, 'arm').map(x => Math.min(1, x * b)), f);
      for (const tt of j.tents) n = ribbon(tt.c.p, tt.w * (0.6 + 0.4 * j.z), tc, (j.kind === 'moon' ? 0.32 : 0.5) * (1 - f * 0.5), false, n);
      for (const a of j.arms) n = ribbon(a.c.p, a.w, ac, (j.kind === 'moon' ? 0.3 : 0.3) * (1 - f * 0.5), true, n, j.kind === 'nettle' ? t * 0.7 + a.a * 2 : 0);
      ranges.push([start / 8, (n - start) / 8]);
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, bStrip); gl.bufferData(gl.ARRAY_BUFFER, verts.subarray(0, n), gl.STREAM_DRAW);
    order.forEach((j, i) => {
      const [first, count] = ranges[i];
      if (count) {
        gl.bindVertexArray(vaoStrip); gl.useProgram(P.strip.p);
        gl.uniform2f(P.strip.u.uRes, CW, CH); gl.uniform1f(P.strip.u.uGlow, glow);
        gl.drawArrays(gl.TRIANGLES, first, count);
      }
      gl.bindVertexArray(vaoQuad); u = P.bell.u; gl.useProgram(P.bell.p);
      const K = j.K, s = K.k < 2 ? j.c : 0;
      const b = (0.64 + 0.5 * j.z) * (1 + j.lit * 0.75 + j.glow + pulse * 0.4 + level * 0.25) * (glow ? 1.2 : 1);
      gl.uniform2f(u.uRes, CW, CH); gl.uniform2f(u.uC, j.x * S, j.y * S); gl.uniform1f(u.uRot, j.roll);
      gl.uniform1f(u.uHalf, K.B * j.R * S); gl.uniform1f(u.uB, K.B);
      gl.uniform1f(u.uTime, t); gl.uniform1f(u.uGlow, glow);
      gl.uniform4f(u.uJ, K.Hn, s, K.k, j.pitch); gl.uniform4f(u.uJ2, b, (1 - j.z) * 0.65, j.wander, K.B);
      gl.uniform3fv(u.uCol, glow ? K.neon.map(x => x * 0.75) : K.col); gl.uniform3fv(u.uRim, glow ? K.neon : K.rim); gl.uniform3fv(u.uIn, glow ? K.neon2 : K.inner);
      gl.uniform3fv(u.uWater, WATER); gl.uniform1i(u.uN, Math.max(16, Math.min(44, Math.round(j.R * S * K.B / 2.5))));
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    });
    gl.disable(gl.BLEND);
    return true;
  }

  return {
    ready: () => true,
    render,
    /** A tap (CSS pixels): a current that pushes them and lights them. */
    tap (x, y, t) { currents.push({ x, y, at: t * opt.speed, w: 1, hit: new Set() }); },
    /** The pointer (CSS pixels), or on false gone. */
    pointer (x, y, on = true) { if (on && (Math.abs(x - ptr.x) > 3 || Math.abs(y - ptr.y) > 3)) ptr.still = 0; ptr.x = x; ptr.y = y; ptr.on = on; },
    set (o) { for (const k of ['look']) if (k in o) opt[k] = o[k]; },
    stop () { const x = gl.getExtension('WEBGL_lose_context'); if (x) x.loseContext(); }
  };
}

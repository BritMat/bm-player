/**
 * The 3D sky (v3.60.0): peaks over a sea of cloud, drawn on the graphics card.
 *
 * The mountains are raymarched once into a kept picture (colour, and how far
 * away each point is), in ten bands over a few frames so no single draw runs
 * long. Each frame after that only the cloud sea is worked out, at half size,
 * and laid over the kept picture with the haze, the light and the look:
 *
 *   photo    the scene as it is
 *   print    a black and white print, warm in the highlights, with grain
 *   planes   a screen print in five inks, with dots where two inks meet
 *
 * The light follows the time of day (dawn, day, dusk, night). For a song,
 * opt.song gives its loudness along its length (env) and how far it has
 * played (progress): the main ridge is then the song's shape, lit up to
 * where it has played, with a light at that point. opt.text puts words in
 * the sky behind the near peaks (the Screen print clock).
 *
 * makeSky gives null where WebGL2 is not there, and the scene draws its
 * plain sky instead. Nothing here runs by itself: render(t, dt) draws one
 * frame and says whether the picture is ready.
 *
 * v3.65.0: the programs are built on other threads (gl-build.js) and kept
 * with the context, which the Home scenes share (gl-shared.js). Until 3.64.0
 * they were built while the page waited, each time the sky was made: at the
 * start, on a new window size, a new look and a new song in The Song's Range.
 * On the laptop's Direct3D that held the window still for seconds. The
 * crest of a song's range is found on the graphics card and read back
 * without waiting for it (a pixel pack buffer and a fence), not by reading
 * the whole picture back.
 */
import { programs, bandPacer, gpuGate } from './gl-build.js';
import { isShared } from './gl-shared.js';

export function makeSky (canvas, opt) {

  opt = Object.assign({ width: 1280, height: 800, dpr: 1, mode: 'photo', phase: 'dawn', seed: 7, accent: '#e8907a', cloud: 1,
    speed: 1, peakX: 0.62, song: null, breathe: null, text: null, sunSide: -1 }, opt || {});
  const W = opt.width, H = opt.height, S = opt.dpr;
  canvas.width = Math.max(1, Math.round(W * S)); canvas.height = Math.max(1, Math.round(H * S));
  const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, premultipliedAlpha: false, preserveDrawingBuffer: false, powerPreference: 'low-power' });
  if (!gl) return null;
  const hex = (h) => { h = h.replace('#', ''); const n = parseInt(h, 16); return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255]; };
  const lin = (c) => c.map(v => Math.pow(v, 2.2));
  const norm = (v) => { const l = Math.hypot(v[0], v[1], v[2]); return v.map(x => x / l); };

  // ---------- light by time of day (linear colours) ----------
  const PH = {
    dawn:  { sun: [opt.sunSide * 0.82, 0.07, 0.55], sunCol: [1.0, 0.52, 0.36], top: [0.01, 0.018, 0.042], hor: [0.48, 0.3, 0.28], amb: [0.1, 0.12, 0.19], fog: [0.3, 0.27, 0.32], shadowH: 3.0, stars: 0.35, glow: 1.0, exp: 1.25, cs: 1.7 },
    day:   { sun: [opt.sunSide * 0.55, 0.55, 0.62], sunCol: [1.0, 0.95, 0.88], top: [0.16, 0.3, 0.55], hor: [0.62, 0.7, 0.8], amb: [0.3, 0.38, 0.5], fog: [0.6, 0.67, 0.76], shadowH: -9, stars: 0, glow: 0.35, exp: 0.9, cs: 1.5 },
    dusk:  { sun: [-opt.sunSide * 0.85, 0.05, 0.5], sunCol: [1.0, 0.42, 0.25], top: [0.03, 0.04, 0.075], hor: [0.5, 0.27, 0.22], amb: [0.09, 0.1, 0.17], fog: [0.3, 0.26, 0.3], shadowH: 3.4, stars: 0.5, glow: 1.0, exp: 1.3, cs: 1.6 },
    night: { sun: [opt.sunSide * 0.5, 0.42, 0.75], sunCol: [0.42, 0.5, 0.68], top: [0.006, 0.009, 0.018], hor: [0.04, 0.055, 0.085], amb: [0.025, 0.032, 0.055], fog: [0.05, 0.065, 0.095], shadowH: -9, stars: 1, glow: 0.12, exp: 1.6, cs: 0.75 }
  };

  // ---------- shaders ----------
  const VS = '#version 300 es\nin vec2 p; void main(){ gl_Position = vec4(p, 0., 1.); }';
  const COMMON = `#version 300 es
precision highp float;
uniform vec2 uRes, uOff; uniform float uCloudSun, uTime, uSeed, uStars, uGlow, uShadowH, uSong, uCloudBase, uCloudAmt, uBreath, uExp;
uniform vec3 uSun, uSunCol, uTop, uHor, uAmb, uFog, uCam, uLook; uniform vec4 uPeak; uniform vec2 uWind;
uniform sampler2D uEnv;
const mat2 M2 = mat2(0.8, -0.6, 0.6, 0.8);
float h12(vec2 p){ vec3 q = fract(vec3(p.xyx) * 0.1031 + uSeed * 0.013); q += dot(q, q.yzx + 31.32); return fract((q.x + q.y) * q.z); }
vec3 nd(vec2 x){ vec2 i = floor(x), f = fract(x); vec2 u = f*f*f*(f*(f*6.-15.)+10.), du = 30.*f*f*(f*(f-2.)+1.);
  float a = h12(i), b = h12(i+vec2(1,0)), c = h12(i+vec2(0,1)), d = h12(i+vec2(1,1));
  return vec3(a + (b-a)*u.x + (c-a)*u.y + (a-b-c+d)*u.x*u.y, du*(vec2(b-a, c-a) + (a-b-c+d)*u.yx)); }
float n2(vec2 x){ vec2 i = floor(x), f = fract(x); vec2 u = f*f*(3.-2.*f);
  return mix(mix(h12(i), h12(i+vec2(1,0)), u.x), mix(h12(i+vec2(0,1)), h12(i+vec2(1,1)), u.x), u.y); }
float mound(vec2 d, float r, float sharp, float ph){ float a = atan(d.y, d.x); float rr = r * (1. + 0.24*cos(3.*a + ph) + 0.09*cos(7.*a + ph*2.3)); return pow(max(0., 1. - length(d)/rr), sharp); }
float envAt(float u){ return texture(uEnv, vec2(clamp(u, 0., 1.), 0.5)).r; }
float terrain(vec2 p, int oct){
  vec2 q = p * 0.42 + uSeed * 1.7; float a = 0., b = 0.5; vec2 d = vec2(0.);
  for (int i = 0; i < 14; i++){ if (i >= oct) break; vec3 n = nd(q); d += n.yz; a += b * n.x / (1. + dot(d, d)); b *= 0.5; q = M2 * q * 2.02; }
  float h;
  if (uSong > 0.5) {
    float u = (p.x / (max(p.y, 1.) * 0.516) + 1.) * 0.5;
    float e = envAt(u);
    float band = exp(-pow((p.y - uPeak.y) / (2.6 + 1.5*e), 2.));
    h = (2.25 + e * uPeak.z) * band * (0.72 + 0.56 * a) + (a * 1.6 - 0.7) * (1. - 0.6 * band);
  } else {
    vec2 c = uPeak.xy; float r = uPeak.w;
    float m = uPeak.z * mound(p - c, r, 1.5, 0.6)
      + 0.62 * uPeak.z * mound(p - c - vec2(5.2, 4.), r * 0.85, 1.6, 2.1)
      + 0.5 * uPeak.z * mound(p - c - vec2(-7.5, 3.5), r * 0.95, 1.6, 4.)
      + 0.42 * uPeak.z * mound(p - c - vec2(-14., -0.5), r * 0.9, 1.5, 1.)
      + 0.55 * uPeak.z * mound(p - c - vec2(12., 9.), r * 1.1, 1.5, 3.)
      + 0.35 * uPeak.z * mound(p - c - vec2(-4., 14.), r * 1.3, 1.4, 5.);
    h = m * (0.72 + 0.62 * a) + a * 2.0 - 0.6;
  }
  return h;
}
vec3 camRay(vec2 frag){ vec2 uv = (frag - 0.5 * uRes) / uRes.y; vec3 f = normalize(uLook - uCam); vec3 r = normalize(cross(vec3(0,1,0), f)); vec3 u = cross(f, r); return normalize(f * 1.55 + uv.x * r + uv.y * u); }
vec3 sky(vec3 rd){
  float y = max(rd.y, 0.);
  vec3 c = mix(uHor, uTop, 1. - exp(-y * 8.5));
  float s = max(dot(rd, uSun), 0.);
  c += uSunCol * uGlow * (0.22 * pow(s, 5.) + 0.6 * pow(s, 48.)) * (1. - 0.7 * y);
  if (uStars > 0.) { vec2 sp = rd.xz / (rd.y + 0.25) * 90.; vec2 cell = floor(sp); float r = h12(cell + 7.); if (r > 0.994) { float d = length(fract(sp) - 0.5); c += uStars * smoothstep(0.12, 0.0, d) * (0.4 + 2.5 * (r - 0.994) / 0.006) * smoothstep(0.02, 0.25, rd.y) * vec3(0.9, 0.95, 1.); } }
  return c;
}
vec3 fogCol(vec3 rd){ float s = max(dot(rd, uSun), 0.); return mix(uFog, uSunCol * 0.55, pow(s, 6.) * uGlow); }
`;
  const TERRAIN_FS = COMMON + `
uniform float uLit;
layout(location = 0) out vec4 oCol; layout(location = 1) out vec4 oDep;
vec4 pack(float v){ vec4 e = fract(vec4(1., 255., 65025., 16581375.) * v); return e - e.yzww * vec4(1./255., 1./255., 1./255., 0.); }
float shadow(vec3 ro, vec3 rd){ float res = 1., t = 0.05; for (int i = 0; i < 48; i++){ vec3 p = ro + rd * t; float h = p.y - terrain(p.xz, 7); res = min(res, 10. * h / t); t += clamp(h, 0.04, 0.7); if (res < 0.002 || t > 30.) break; } return clamp(res, 0., 1.); }
void main(){
  vec2 frag = gl_FragCoord.xy + uOff;
  vec3 ro = uCam, rd = camRay(frag);
  float tmax = 120., t = 0.3, hit = 0.;
  for (int i = 0; i < 400; i++){ vec3 p = ro + rd * t; float dh = p.y - terrain(p.xz, 9); if (dh < 0.0012 * t) { hit = 1.; break; } t += 0.42 * dh; if (t > tmax) break; }
  vec3 col;
  if (hit > 0.5) {
    for (int i = 0; i < 6; i++){ vec3 p = ro + rd * t; float dh = p.y - terrain(p.xz, 9); t += 0.5 * dh; }
    vec3 p = ro + rd * t;
    float e = 0.0018 * t;
    float hc = terrain(p.xz, 14);
    vec3 n = normalize(vec3(terrain(p.xz - vec2(e, 0), 14) - terrain(p.xz + vec2(e, 0), 14), 2. * e, terrain(p.xz - vec2(0, e), 14) - terrain(p.xz + vec2(0, e), 14)));
    // material: dark rock, snow that holds on gentle slopes high up, a few grey streaks
    float rn = n2(p.xz * 3.1) * 0.6 + n2(p.xz * 11.) * 0.4;
    vec3 rock = mix(vec3(0.045, 0.042, 0.04), vec3(0.11, 0.1, 0.095), rn);
    float snow = smoothstep(0.52, 0.72, n.y + 0.22 * (rn - 0.5) + 0.06 * (p.y - 2.5)) * smoothstep(1.0, 2.2, p.y + rn * 0.8);
    vec3 alb = mix(rock, vec3(0.82, 0.84, 0.88), snow);
    float dif = clamp(dot(n, uSun), 0., 1.);
    float sh = dif > 0.001 ? shadow(p + n * 0.02, uSun) : 0.;
    float earth = smoothstep(uShadowH - 0.7, uShadowH + 0.5, p.y);
    float skyL = 0.5 + 0.5 * n.y;
    float bnc = clamp(0.4 - 0.6 * n.y, 0., 1.);
    vec3 L = uSunCol * dif * sh * earth * 3.2 * uLit + uAmb * skyL * 1.6 + uAmb * bnc * 0.4 * vec3(1.1, 1., 0.95);
    col = alb * L;
    // aerial perspective, and a low haze that gathers over the cloud tops
    float fo = 1. - exp(-0.011 * t);
    float lowHaze = (1. - exp(-0.04 * t)) * exp(-max(p.y - uCloudBase, 0.) * 1.6) * 0.55;
    col = mix(col, fogCol(rd), clamp(fo + lowHaze, 0., 1.));
  } else { col = sky(rd); t = tmax; }
  oCol = vec4(pow(clamp(col / 4., 0., 1.), vec3(1. / 2.2)) + (h12(frag * 1.37) - 0.5) / 255., 1.);
  oDep = pack(clamp(t / 140., 0., 0.9999));
}`;
  const CLOUD_FS = COMMON + `
uniform sampler2D uDep; uniform vec2 uFull;
out vec4 o;
float unpack(vec4 e){ return dot(e, vec4(1., 1./255., 1./65025., 1./16581375.)); }
float cloudH(vec2 p, int oct){ vec2 q = p * 0.34 + uWind * uTime; float a = 0., b = 0.5; for (int i = 0; i < 6; i++){ if (i >= oct) break; float v = n2(q) * 2. - 1.; a += b * sqrt(v * v + 0.015); q = M2 * q * 2.07 + 1.3; b *= 0.5; } return uCloudBase + uCloudAmt * a + uBreath; }
void main(){
  vec2 frag = gl_FragCoord.xy * 2.;
  vec3 ro = uCam, rd = camRay(frag);
  float tt = unpack(texture(uDep, gl_FragCoord.xy / uFull)) * 140.;
  if (rd.y > -0.002) { o = vec4(0.); return; }
  float top = uCloudBase + uCloudAmt + abs(uBreath) + 0.05, bot = uCloudBase - 0.05;
  float t0 = max((top - ro.y) / rd.y, 0.), t1 = min((bot - ro.y) / rd.y, min(tt, 110.));
  if (t0 > t1) { o = vec4(0.); return; }
  float t = t0, dt = (t1 - t0) / 56., hit = 0.;
  for (int i = 0; i < 56; i++){ vec3 p = ro + rd * t; if (p.y < cloudH(p.xz, 4)) { hit = 1.; break; } t += dt; }
  if (hit < 0.5) { o = vec4(0.); return; }
  float a = t - dt, b = t;
  for (int i = 0; i < 6; i++){ float m = 0.5 * (a + b); vec3 p = ro + rd * m; if (p.y < cloudH(p.xz, 5)) b = m; else a = m; }
  t = b; vec3 p = ro + rd * t;
  float e = 0.03 + 0.002 * t;
  float hc = cloudH(p.xz, 6);
  vec3 n = normalize(vec3(cloudH(p.xz - vec2(e, 0), 6) - cloudH(p.xz + vec2(e, 0), 6), 2. * e, cloudH(p.xz - vec2(0, e), 6) - cloudH(p.xz + vec2(0, e), 6)));
  float inside = hc - (p + rd * 0.25).y;
  float alpha = clamp(1. - exp(-inside * 9.), 0., 1.) * smoothstep(tt, tt - 0.6, t);
  float wrap = clamp(dot(n, uSun) * 0.6 + 0.4, 0., 1.);
  float earth = smoothstep(uShadowH - 1.6, uShadowH + 0.2, p.y + 0.9);
  float hgt = clamp((p.y - uCloudBase) / max(uCloudAmt, 0.01), 0., 1.);
  float fwd = pow(max(dot(rd, uSun), 0.), 5.);
  vec3 alb = vec3(0.9, 0.92, 0.95);
  vec3 L = uAmb * (0.45 + 1.2 * n.y) * (0.45 + 0.75 * hgt) + uSunCol * (wrap * uCloudSun * earth + fwd * 0.7) * (0.35 + 0.65 * hgt);
  vec3 col = alb * L;
  float fo = 1. - exp(-0.014 * t);
  col = mix(col, fogCol(rd), fo);
  o = vec4(pow(clamp(col / 4., 0., 1.), vec3(1. / 2.2)) + (h12(gl_FragCoord.xy * 1.71) - 0.5) / 255., alpha);
}`;
  const COMP_FS = COMMON + `
uniform sampler2D uCol, uCol2, uCloud, uText, uDep2; uniform vec3 uGlowAt; uniform float uMode, uSplit, uGrain, uTextOn, uLight, uPlay; uniform vec3 uAccent, uTone;
out vec4 o;
float unpack(vec4 e){ return dot(e, vec4(1., 1./255., 1./65025., 1./16581375.)); }
vec3 aces(vec3 x){ return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0., 1.); }
void main(){
  vec2 uv = gl_FragCoord.xy / uRes;
  vec3 col = pow(texture(uCol, uv).rgb, vec3(2.2)) * 4.;
  if (uSong > 0.5) { vec3 lit = pow(texture(uCol2, uv).rgb, vec3(2.2)) * 4.; float k = smoothstep(uSplit + 0.012, uSplit - 0.03, uv.x); col = mix(col, lit, k); }
  if (uTextOn > 0.5) { float d = unpack(texture(uDep2, uv)) * 140.; vec4 tx = texture(uText, vec2(uv.x, 1. - uv.y)); col = mix(col, pow(tx.rgb, vec3(2.2)) * 1.2, tx.a * smoothstep(24., 30., d)); }
  vec4 cl = texture(uCloud, uv);
  col = mix(col, pow(cl.rgb, vec3(2.2)) * 4., cl.a);
  if (uGlowAt.z > 0.) { vec2 d = (gl_FragCoord.xy - uGlowAt.xy) / uGlowAt.z; float r2 = dot(d, d); col += pow(uAccent, vec3(2.2)) * (exp(-r2 * 0.6) * 0.5 + exp(-r2 * 14.) * 1.6) + vec3(1., 0.9, 0.85) * exp(-r2 * 90.) * 2.; }
  col *= uExp;
  col = aces(col);
  col = pow(col, vec3(1. / 2.2));
  float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
  if (uMode > 0.5 && uMode < 1.5) {
    // silver print: a firm curve, cool shadows, highlights warmed by the toning colour, grain
    float g = smoothstep(0.02, 0.98, l); g = g * g * (3. - 2. * g) * 0.85 + g * 0.15;
    col = mix(vec3(g) * vec3(0.96, 0.98, 1.02), vec3(g) * mix(vec3(1.), uTone, 0.35), smoothstep(0.35, 0.95, g));
    float gr = h12(gl_FragCoord.xy + fract(uTime * 7.) * 97.) - 0.5;
    col += gr * uGrain * (0.6 + 0.4 * (1. - g));
  } else if (uMode > 1.5) {
    // screen print: five inks, the warm faces in the accent, dots where two inks meet
    vec2 cell = gl_FragCoord.xy / 4.; float dotv = length(fract(cell) - 0.5) * 1.414;
    float warm = clamp((col.r - col.b) * 3., 0., 1.) * step(unpack(texture(uDep2, uv)) * 140., 100.);
    float lv = clamp(l * 4.2 + 0.05, 0., 4.);
    float base = floor(lv), fr = fract(lv);
    float lvq = base + step(dotv, fr * 1.1 - 0.05);
    vec3 inks0 = vec3(0.051, 0.059, 0.071), inks1 = vec3(0.15, 0.18, 0.24), inks2 = vec3(0.36, 0.4, 0.47), inks3 = vec3(0.72, 0.7, 0.71), inks4 = vec3(0.93, 0.94, 0.95);
    vec3 q = lvq < 0.5 ? inks0 : lvq < 1.5 ? inks1 : lvq < 2.5 ? inks2 : lvq < 3.5 ? inks3 : inks4;
    if (warm > 0.35 && lvq > 1.5) q = mix(q, uAccent, 0.85);
    col = q;
  }
  o = vec4(col + (h12(gl_FragCoord.xy + fract(uTime) * 31.) - 0.5) / 255., 1.);
}`;

  // ---------- GL plumbing ----------
  // the crest of the range, for a song: for each column, how far down the first near rock is
  const CREST_FS = `#version 300 es
precision highp float;
uniform sampler2D uDep; uniform int uH;
out vec4 o;
void main(){
  int x = int(gl_FragCoord.x), y = uH - 1;
  for (int i = 0; i < uH; i++){
    if (y <= 0) break;
    vec4 t = texelFetch(uDep, ivec2(x, y), 0);
    if ((t.r + t.g / 255.) * 140. < 32.) break;
    y--;
  }
  float v = float(uH - 1 - y);
  o = vec4(floor(v / 256.) / 255., mod(v, 256.) / 255., 0., 1.);
}`;
  const progs = programs(gl);
  const PT = progs.make(VS, TERRAIN_FS), PC = progs.make(VS, CLOUD_FS), PX = progs.make(VS, COMP_FS), PK = opt.song ? progs.make(VS, CREST_FS) : null;
  const vb = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, vb); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  const tex = (w, h, data, fmt) => { const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, fmt || gl.RGBA8, w, h, 0, fmt === gl.R8 ? gl.RED : gl.RGBA, gl.UNSIGNED_BYTE, data || null); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE); return t; };
  const CW = canvas.width, CH = canvas.height, HW = Math.ceil(CW / 2), HH = Math.ceil(CH / 2);
  const mkCache = () => { const c = tex(CW, CH), d = tex(CW, CH); gl.bindTexture(gl.TEXTURE_2D, d); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST); const f = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, c, 0); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, d, 0); gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]); return { c, d, f }; };
  const A = mkCache(), B = opt.song ? mkCache() : null;
  const cloudT = tex(HW, HH), cloudF = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, cloudF); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, cloudT, 0);
  const envData = new Uint8Array(256); if (opt.song) for (let i = 0; i < 256; i++) envData[i] = Math.max(0, Math.min(255, Math.round(opt.song.env(i / 255) * 255)));
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  const envT = tex(256, 1, envData, gl.R8);
  const textCv = opt.text ? document.createElement('canvas') : null; let textT = null, textKey = '';
  if (textCv) { textCv.width = CW; textCv.height = CH; textT = tex(CW, CH); }
  const blank = tex(1, 1, new Uint8Array([0, 0, 0, 0]));
  const crestT = opt.song ? tex(CW, 1) : null, crestF = opt.song ? gl.createFramebuffer() : null, crestBuf = opt.song ? gl.createBuffer() : null;
  if (crestF) { gl.bindFramebuffer(gl.FRAMEBUFFER, crestF); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, crestT, 0); gl.bindFramebuffer(gl.FRAMEBUFFER, null); }

  // ---------- scene state ----------
  let P, band = 0, bands = 16, ready = false, wind = [0, 0];
  const gate = gpuGate(gl), perFrame = bandPacer(Math.max(1, (opt.bandsPerStep || 2) * 2), gate);   // v3.67.0: paced by the graphics card
  const cam = opt.song ? [0, 2.9, 0] : [0, 2.75, 0], look = opt.song ? [0, 3.25, 10] : [0, 3.1, 10];
  const peakWorld = () => { const z = 18; return [(opt.peakX - 0.5) * (W / H) / 1.55 * z, z, 5.6, 6.8]; };
  const setU = (pr, extra) => {
    const u = pr.u; gl.useProgram(pr.p);
    const set3 = (k, v) => u[k] && gl.uniform3fv(u[k], v), set1 = (k, v) => u[k] && gl.uniform1f(u[k], v);
    u.uRes && gl.uniform2f(u.uRes, CW, CH); u.uOff && gl.uniform2f(u.uOff, 0, 0);
    set1('uSeed', opt.seed); set1('uStars', P.stars); set1('uGlow', P.glow); set1('uShadowH', opt.shadowH != null ? opt.shadowH : P.shadowH); set1('uSong', opt.song ? 1 : 0);
    set1('uCloudSun', P.cs); set1('uCloudBase', opt.song ? 1.75 : 1.55); set1('uCloudAmt', 0.55 * opt.cloud); set1('uExp', P.exp);
    set3('uSun', norm(P.sun)); set3('uSunCol', P.sunCol); set3('uTop', P.top); set3('uHor', P.hor); set3('uAmb', P.amb); set3('uFog', P.fog);
    set3('uCam', cam); set3('uLook', look);
    if (u.uPeak) { const pk = opt.song ? [0, 13, 4.4, 0] : peakWorld(); gl.uniform4f(u.uPeak, pk[0], pk[1], pk[2], pk[3]); }
    if (u.uEnv) { gl.activeTexture(gl.TEXTURE5); gl.bindTexture(gl.TEXTURE_2D, envT); gl.uniform1i(u.uEnv, 5); }
    if (extra) extra(u);
  };
  const phase = () => { P = JSON.parse(JSON.stringify(PH[opt.phase] || PH.dawn)); const ac = lin(hex(opt.accent)); if (opt.phase === 'dawn' || opt.phase === 'dusk') P.sunCol = P.sunCol.map((v, i) => v * 0.5 + ac[i] * 0.9); band = 0; ready = false; };
  phase();

  const buildStep = () => {
    // render the terrain cache in horizontal bands, a few per frame, so no single draw runs long
    const n = perFrame();   // 0 while the card is still on the last bands (v3.67.0)
    if (!n) return;
    if (band < bands) {
      for (let k = 0; k < n && band < bands; k++, band++) {
        const y0 = Math.floor(CH * band / bands), y1 = Math.floor(CH * (band + 1) / bands);
        gl.enable(gl.SCISSOR_TEST); gl.scissor(0, y0, CW, y1 - y0); gl.viewport(0, 0, CW, CH);
        for (const [C, lit] of [[A, opt.song ? 0.12 : 1], [B, 1.25]]) { if (!C) continue; gl.bindFramebuffer(gl.FRAMEBUFFER, C.f); setU(PT, (u) => gl.uniform1f(u.uLit, lit)); gl.drawArrays(gl.TRIANGLES, 0, 3); }
        gl.disable(gl.SCISSOR_TEST);
      }
      gate.mark();
      return;
    }
    if (!ready) { ready = true; startCrest(); }
  };
  let crestY = null, crestSync = null;
  const this_crest = (x) => { const i = Math.max(0, Math.min(CW - 1, Math.round(x * S))); return crestY[i]; };
  // worked out on the graphics card into one row, which comes back when it is done (pollCrest), with nothing waiting for it
  const startCrest = () => {
    if (!PK) return;
    gl.bindFramebuffer(gl.FRAMEBUFFER, crestF); gl.viewport(0, 0, CW, 1);
    gl.useProgram(PK.p); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, A.d); gl.uniform1i(PK.u.uDep, 0); gl.uniform1i(PK.u.uH, CH);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, crestBuf); gl.bufferData(gl.PIXEL_PACK_BUFFER, CW * 4, gl.STREAM_READ);
    gl.readPixels(0, 0, CW, 1, gl.RGBA, gl.UNSIGNED_BYTE, 0);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    crestSync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0); gl.flush();
  };
  const pollCrest = () => {
    if (!crestSync) return;
    const st = gl.clientWaitSync(crestSync, 0, 0);
    if (st === gl.TIMEOUT_EXPIRED) return;
    gl.deleteSync(crestSync); crestSync = null;
    if (st === gl.WAIT_FAILED) return;
    const px = new Uint8Array(CW * 4);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, crestBuf); gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, px); gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    const c = new Float32Array(CW);
    for (let x = 0; x < CW; x++) c[x] = (px[x * 4] * 256 + px[x * 4 + 1]) / S;
    crestY = c;
  };
  let fontAsked = false;
  const drawText = () => {
    if (!textCv) return;
    if (!fontAsked && document.fonts && document.fonts.load) { fontAsked = true; document.fonts.load(opt.text.font).then(() => { textKey = ''; }, () => {}); }
    const s = opt.text.get(); if (s === textKey) return; textKey = s;
    const g = textCv.getContext('2d'); g.clearRect(0, 0, CW, CH);
    g.fillStyle = opt.text.color || '#eef0f3'; g.textAlign = 'center'; g.textBaseline = 'alphabetic'; g.font = opt.text.font.replace(/(\d+)px/, (m, n) => Math.round(n * S) + 'px');
    g.fillText(s, CW / 2 + (opt.text.dx || 0) * S, (opt.text.y || H * 0.5) * S);
    gl.bindTexture(gl.TEXTURE_2D, textT); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, textCv);
  };
  // One frame, driven by the scene runner: t is its clock in seconds, dt the step.
  const render = (t, dt) => {
    if (!progs.ready()) return false;   // still being built, on other threads
    if (!ready) { buildStep(); if (!ready) return false; }
    pollCrest();
    const sp = opt.speed;
    wind[0] += dt * 0.012 * sp; wind[1] += dt * -0.03 * sp;
    const br = opt.breathe ? (opt.breathe(t) - 0.5) * 0.16 : 0;
    // clouds at half size
    gl.bindFramebuffer(gl.FRAMEBUFFER, cloudF); gl.viewport(0, 0, HW, HH);
    setU(PC, (u) => { gl.uniform2f(u.uRes, HW, HH); gl.uniform1f(u.uTime, 1); gl.uniform2f(u.uWind, wind[0] * 10, wind[1] * 10); gl.uniform1f(u.uBreath, br); gl.uniform2f(u.uRes, HW, HH); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, A.d); gl.uniform1i(u.uDep, 0); });
    // the cloud pass works out its own ray from full-size coordinates
    gl.useProgram(PC.p); gl.uniform2f(PC.u.uRes, CW, CH);
    if (PC.u.uFull) gl.uniform2f(PC.u.uFull, HW, HH);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    // composite
    drawText();
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, CW, CH);
    setU(PX, (u) => {
      const bind = (unit, t, name) => { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t); u[name] && gl.uniform1i(u[name], unit); };
      bind(0, A.c, 'uCol'); bind(1, B ? B.c : A.c, 'uCol2'); bind(2, cloudT, 'uCloud'); bind(3, textT || blank, 'uText'); bind(4, A.d, 'uDep2');
      gl.uniform1f(u.uMode, opt.mode === 'print' ? 1 : opt.mode === 'planes' ? 2 : 0);
      const pr = opt.song ? Math.max(0, Math.min(1, opt.song.progress(t))) : 0;
      gl.uniform1f(u.uSplit, pr);
      if (u.uGlowAt) { if (opt.song && crestY) { const x = pr * W; gl.uniform3f(u.uGlowAt, x * S, (H - this_crest(x) + 1) * S, (30 + 4 * Math.sin(t * 1.3)) * S); } else gl.uniform3f(u.uGlowAt, 0, 0, 0); }
      u.uGrain && gl.uniform1f(u.uGrain, 0.09); u.uTextOn && gl.uniform1f(u.uTextOn, textCv ? 1 : 0); u.uTime && gl.uniform1f(u.uTime, t);
      u.uAccent && gl.uniform3fv(u.uAccent, hex(opt.accent)); u.uTone && gl.uniform3fv(u.uTone, hex(opt.accent));
    });
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    return true;
  };
  return {
    ready: () => ready,
    crest (x) { if (!crestY) return H * 0.5; const i = Math.max(0, Math.min(CW - 1, Math.round(x * S))); return crestY[i]; },
    set (o) { const rebuild = ['phase', 'accent', 'seed', 'peakX', 'cloud'].some(k => k in o && o[k] !== opt[k]); Object.assign(opt, o); if (rebuild) { phase(); } },
    render,
    // on the shared canvas the context stays, with its programs, for the next scene (gl-shared.js frees the rest)
    stop () { gate.stop(); if (crestSync) { try { gl.deleteSync(crestSync); } catch (_) {} crestSync = null; } if (isShared(canvas)) return; const lose = gl.getExtension('WEBGL_lose_context'); if (lose) lose.loseContext(); canvas.width = 0; canvas.height = 0; }
  };
}

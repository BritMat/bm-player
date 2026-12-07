/**
 * Aurora Lake in 3D (v3.62.0): a mountain lake under the northern lights,
 * drawn on the graphics card.
 *
 * The land (snowy peaks across the water, spruce along the shores) and what
 * the still lake shows of it are raymarched once into a kept picture, in
 * bands over a few frames. Each frame then works out only the aurora (at
 * half size: it is soft) and lays the picture together: the sky with its
 * stars and the curtains, the land lit by them, and the lake showing all of
 * it through small moving waves.
 *
 *   colour   'green', 'violet' or 'both'
 *   shoot    shooting stars now and then
 *
 * make() gives null without WebGL2. render(t, dt) draws one frame and says
 * whether the picture is ready. tap(x, y) in CSS pixels: a star in the sky,
 * or rings on the water.
 */
import { programs, bandPacer, gpuGate } from './gl-build.js';
import { isShared } from './gl-shared.js';

export function make (canvas, opt) {
  opt = Object.assign({ width: 1280, height: 800, dpr: 1, colour: 'green', shoot: true, seed: 3, speed: 1, bandsPerStep: 2, level: null }, opt || {});
  const W = opt.width, H = opt.height, S = opt.dpr;
  canvas.width = Math.max(1, Math.round(W * S)); canvas.height = Math.max(1, Math.round(H * S));
  const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, premultipliedAlpha: false, preserveDrawingBuffer: false, powerPreference: 'low-power' });
  if (!gl) return null;
  const CW = canvas.width, CH = canvas.height;
  const portrait = H > W;
  // the horizon, from the bottom: lower on a tall screen, so the sky has the room
  const HZ = portrait ? 0.40 : 0.37;

  const PAL = {
    green: [[0.15, 1.0, 0.42], [0.05, 0.75, 0.55], [0.35, 0.25, 0.9], [0.55, 0.12, 0.6]],
    violet: [[0.85, 0.25, 0.85], [0.6, 0.2, 1.0], [0.35, 0.25, 1.0], [0.25, 0.15, 0.7]],
    both: [[0.15, 1.0, 0.45], [0.1, 0.8, 0.6], [0.9, 0.2, 0.75], [0.55, 0.15, 0.85]],
  };

  const VS = '#version 300 es\nin vec2 p; void main(){ gl_Position = vec4(p, 0., 1.); }';
  const COMMON = `#version 300 es
precision highp float;
uniform vec2 uRes; uniform float uSeed, uHz, uF, uTime;
/* v3.62.2: uOne is always 1. Each loop ends on n * uOne, a count Direct3D's compiler cannot know, so it
   keeps the loop a loop instead of writing its body out n times. On the laptop's Iris Xe the land
   program with its loops written out did not finish building in two minutes. */
uniform int uOne;
const mat2 M2 = mat2(0.8, -0.6, 0.6, 0.8);
const vec3 CAM = vec3(0., 0.45, 0.);
const vec3 MOON = normalize(vec3(-0.62, 0.36, -0.32));
float h12(vec2 p){ vec3 q = fract(vec3(p.xyx) * 0.1031 + uSeed * 0.013); q += dot(q, q.yzx + 31.32); return fract((q.x + q.y) * q.z); }
vec2 h22(vec2 p){ return vec2(h12(p), h12(p + 17.31)); }
float n2(vec2 x){ vec2 i = floor(x), f = fract(x); vec2 u = f*f*(3.-2.*f);
  return mix(mix(h12(i), h12(i+vec2(1,0)), u.x), mix(h12(i+vec2(0,1)), h12(i+vec2(1,1)), u.x), u.y); }
vec3 nd(vec2 x){ vec2 i = floor(x), f = fract(x); vec2 u = f*f*f*(f*(f*6.-15.)+10.), du = 30.*f*f*(f*(f-2.)+1.);
  float a = h12(i), b = h12(i+vec2(1,0)), c = h12(i+vec2(0,1)), d = h12(i+vec2(1,1));
  return vec3(a + (b-a)*u.x + (c-a)*u.y + (a-b-c+d)*u.x*u.y, du*(vec2(b-a, c-a) + (a-b-c+d)*u.yx)); }
float fbm(vec2 p){ float a = 0., b = 0.5; for (int i = 0; i < 5 * uOne; i++){ a += b * n2(p); p = M2 * p * 2.03; b *= 0.5; } return a; }
/* the camera looks level, the picture moved down (a shifted lens), so the lake mirrors the sky exactly about the horizon */
vec3 camRay(vec2 frag){ vec2 uv = (frag - vec2(0.5 * uRes.x, uHz * uRes.y)) / uRes.y; return normalize(vec3(uv, uF)); }
/* land: the far shore with the range behind it, the near shores at the sides */
float shoreFar(float x){ return 19. + 6. * fbm(vec2(x * 0.045, 3.1)) + 2. * sin(x * 0.07); }
float shoreSide(float z){ return 6.5 + 0.62 * z + 3. * fbm(vec2(z * 0.08, 7.7)); }
float landness(vec2 p){
  float L = max(p.y - shoreFar(p.x), abs(p.x) - shoreSide(p.y));
  // the near shores, in the corners
  L = max(L, 3.2 * (1. - length((p - vec2(-8.5, 11.)) / vec2(3.6, 4.6))) - 0.6 * fbm(p * 0.9));
  return L;
}
float range(vec2 p){
  vec2 q = p * 0.11 + uSeed * 1.3; float a = 0., b = 0.5; vec2 d = vec2(0.);
  for (int i = 0; i < 9 * uOne; i++){ vec3 n = nd(q); d += n.yz; a += b * n.x / (1. + dot(d, d)); b *= 0.5; q = M2 * q * 2.02; }
  float far = smoothstep(0., 22., p.y - shoreFar(p.x));
  float peaks = 0.;
  peaks += 13. * pow(max(0., 1. - length((p - vec2(-14., 62.)) * vec2(1., 0.8)) / 20.), 1.35);
  peaks += 17. * pow(max(0., 1. - length((p - vec2(9., 74.)) * vec2(1., 0.8)) / 23.), 1.4);
  peaks += 10. * pow(max(0., 1. - length((p - vec2(30., 58.)) * vec2(1., 0.9)) / 17.), 1.35);
  peaks += 9. * pow(max(0., 1. - length((p - vec2(-38., 70.)) * vec2(1., 0.9)) / 18.), 1.3);
  return far * (peaks * (0.62 + 0.7 * a) + a * 6.);
}
/* spruce: a cone in each cell, tall and close, a few cells empty */
float spruce(vec2 p, float k){
  vec2 c = floor(p / 0.42); float best = 0.;
  for (int q = 0; q < 9 * uOne; q++){
    vec2 cell = c + vec2(q % 3 - 1, q / 3 - 1); vec2 r = h22(cell);
    if (r.x < 0.18) continue;
    vec2 at = (cell + 0.2 + 0.6 * r) * 0.42;
    float hgt = (0.9 + 1.1 * r.y) * k, rad = 0.26 + 0.1 * r.x;
    float d = length(p - at);
    // tiers of drooping branches: the cone's edge rippled
    float tier = 0.12 * sin(d * 60. - hgt * 9.);
    best = max(best, hgt * (1. - d / rad) + tier * smoothstep(0., rad, d) * hgt * 0.15);
  }
  return best;
}
float landH(vec2 p, bool trees){
  float L = landness(p);
  if (L < -0.5) return -0.6;
  float near = smoothstep(14., 10., p.y) * smoothstep(-1., 0.5, L);
  float bank = smoothstep(-0.5, 2.5, L) * (0.35 + 0.5 * fbm(p * 0.3)) * (1. - 0.75 * near);
  float h = -0.6 + 0.6 * smoothstep(-0.5, 0.6, L) + bank + range(p);
  if (trees) { float zone = smoothstep(0.2, 1.4, L) * (1. - smoothstep(3.2, 5.5, h)) * smoothstep(0.32, 0.55, fbm(p * 0.18 + 4.)); zone = max(zone, near * smoothstep(0.1, 0.9, L)); if (zone > 0.01) h += spruce(p, 0.85) * zone; }
  return h;
}
`;
  // The kept picture: the land, and the land as the lake shows it.
  const LAND_FS = COMMON + `
uniform vec2 uOff;
layout(location = 0) out vec4 oCol; layout(location = 1) out vec4 oInfo;
/* what a ray from ro sees of the land: its colour lit by the moon and the night sky, how much aurora light it takes, and how far */
bool land(vec3 ro, vec3 rd, out vec3 col, out float take, out float dist){
  // v3.62.2: one loop and one call of landH. Direct3D's compiler writes out the whole of landH in
  // each place it is called, and the graphics driver then takes as long again to ready what it
  // wrote. So the one call serves four stages in turn: along the ray till it meets the land (0),
  // a few steps closer (1), the heights the shading needs round that point (2), and towards the
  // moon for its shadow (3). In stage 2: 0-3 round the point with trees, for the slope, 4-7
  // farther out without, for the mountain's broad shape, 8 the bare ground, 9 with its trees,
  // 10-11 either side, for the valleys.
  float t = 0.05, tmax = 160.; bool hit = false;
  int stage = 0, k = 0;
  vec3 p = ro + rd * t, so = vec3(0.), n = vec3(0., 1., 0.);
  float e = 0., E = 0., st = 0.2, res = 1., dif = 0.;
  float hs[12];
  dist = tmax;
  for (int i = 0; i < 380 * uOne; i++){
    vec2 q = p.xz; bool tr = true;
    if (stage == 2) {
      int m = k < 4 ? k : k < 8 ? k - 4 : 4;
      vec2 o = vec2(m == 0 ? -1. : m == 1 ? 1. : 0., m == 2 ? -1. : m == 3 ? 1. : 0.) * (k < 4 ? e : E);
      if (k == 10) o = vec2(0.8, 0.); else if (k == 11) o = vec2(-0.8, 0.);
      q += o; tr = k < 4 || k == 9;
    } else if (stage == 3) q = (so + MOON * st).xz;
    float h = landH(q, tr);
    if (stage == 0) {
      float dh = p.y - h;
      if (dh < 0.0015 * t) { hit = true; dist = t; stage = 1; k = 0; }
      else { t += max(0.4 * dh, 0.004 * t); p = ro + rd * t; if (t > tmax || i >= 319) { dist = t; break; } }
    } else if (stage == 1) {
      t += 0.5 * (p.y - h); p = ro + rd * t;
      k++; if (k == 5) { e = 0.0025 * t + 0.002; E = e * 7. + 0.15; stage = 2; k = 0; }
    } else if (stage == 2) {
      hs[k] = h; k++;
      if (k == 12) {
        n = normalize(vec3(hs[0] - hs[1], 2. * e, hs[2] - hs[3]));
        dif = max(dot(n, MOON), 0.);
        if (dif <= 0.001) { res = 0.; break; }
        so = p + n * 0.1 + MOON * 0.05; st = 0.2; res = 1.; stage = 3; k = 0;
      }
    } else {
      float hh = (so + MOON * st).y - h;
      res = min(res, 5. * hh / st); st += clamp(hh, 0.05, 1.2); k++;
      if (res < 0.003 || st > 60. || k == 40) break;
    }
  }
  if (!hit) return false;
  float rn = n2(p.xz * 2.3) * 0.6 + n2(p.xz * 9.) * 0.4;
  // a tree is where the trees stand up off the ground here, not wherever the ray stopped a little above it
  float bare = hs[8], tree = hs[9] - bare;
  float rs = n2(p.xz * 0.22) * 0.65 + n2(p.xz * 0.9) * 0.35;
  vec3 rock = mix(vec3(0.014, 0.014, 0.016), vec3(0.042, 0.04, 0.042), rn) * mix(0.45, 1., smoothstep(1.5, 4., p.y));
  // snow lies where the mountain's broad shape is gentle enough to hold it; the small bumps only
  // break it here and there, and gullies down the faces show the rock in streaks
  vec3 nc = normalize(vec3(hs[4] - hs[5], 2. * E, hs[6] - hs[7]));
  vec2 down = normalize(nc.xz + 1e-4);
  float gully = n2(vec2(dot(p.xz, vec2(-down.y, down.x)) * 1.1, dot(p.xz, down) * 0.25));
  float snow = smoothstep(0.42, 0.6, nc.y + 0.15 * (n.y - nc.y) * exp(-t * 0.015) + 0.12 * (rs - 0.5) - 0.3 * smoothstep(0.4, 0.8, gully) * (1. - nc.y))
             * smoothstep(2.8, 5.5, p.y + rs * 2.);
  vec3 alb = mix(rock, vec3(0.5, 0.55, 0.64), snow);
  // valleys darker: less sky reaches them
  float occ = smoothstep(-1., 6., p.y - 0.5 * hs[10] - 0.5 * hs[11] + 3.);
  if (tree > 0.08) alb = mix(vec3(0.006, 0.01, 0.009), vec3(0.016, 0.024, 0.02), rn) + vec3(0.3, 0.32, 0.36) * smoothstep(0.75, 0.98, n.y) * 0.25;
  float sh = dif > 0.001 ? clamp(res, 0., 1.) : 0.;
  sh = mix(sh, 1., 0.15);
  vec3 sky = vec3(0.02, 0.03, 0.06);
  col = alb * (vec3(0.46, 0.53, 0.72) * dif * sh * 1.05 + sky * (0.3 + 0.7 * n.y) * 0.85 * (0.5 + 0.5 * occ));
  take = (0.35 + 0.65 * max(n.y, 0.)) * dot(alb, vec3(0.33));
  float fo = 1. - exp(-0.012 * t);
  col = mix(col, vec3(0.012, 0.02, 0.035), fo);
  take *= 1. - fo;
  return true;
}
vec4 pack(float v){ vec4 e = fract(vec4(1., 255., 65025., 16581375.) * v); return e - e.yzww * vec4(1./255., 1./255., 1./255., 0.); }
void main(){
  vec2 frag = gl_FragCoord.xy + uOff;
  vec3 rd = camRay(frag);
  vec3 col = vec3(0.); float take = 0., dist = 160., kind = 0.;
  // one ray into the land: straight, or for the lake from where it meets the water, turned up.
  // (land() once in the program, not three times: Direct3D's compiler takes the whole of it
  // in each place it is called, and a program three times the size took far longer to build.)
  vec3 ro = CAM, r2 = rd; bool lake = false; float tw = 0.;
  if (rd.y < 0.) {
    tw = -CAM.y / rd.y;
    vec2 at = (CAM + rd * tw).xz;
    if (!(landness(at) > -0.45 || tw > 140.)) { ro = vec3(at.x, 0.002, at.y); r2 = vec3(rd.x, -rd.y, rd.z); lake = true; }
  }
  if (land(ro, r2, col, take, dist)) kind = lake ? 0.75 : 0.5;
  else if (lake) { kind = 1.; dist = tw; }
  oCol = vec4(pow(clamp(col * 2., 0., 1.), vec3(1. / 2.2)) + (h12(frag * 1.37) - 0.5) / 255., take);
  oInfo = vec4(pack(clamp(dist / 200., 0., 0.999)).xyz, kind);
}`;
  // The aurora, at half size: the sky's half only (the lake takes it mirrored).
  const AUR_FS = COMMON + `
uniform vec3 uPal[4]; uniform float uLevel, uLean;
out vec4 o;
/* curtain k: a line across the sky at about distance D, waving along its length */
float lineZ(float x, float t, float k, float D){
  return D * (1. + 0.00004 * x * x) + D * (0.28 * sin(x * 0.016 + t * 0.017 + k * 2.3) + 0.14 * sin(x * 0.041 - t * 0.011 + k) + 0.35 * (fbm(vec2(x * 0.009 + k * 3.1, t * 0.008)) - 0.5)) + uLean * 6.; }
vec3 curtain(vec3 rd, float t, float k, float D, float H0, float HT, float gain){
  float lh = length(rd.xz); vec2 hd = rd.xz / lh; float te = rd.y / lh;
  float s = D / max(hd.y, 0.08);
  for (int i = 0; i < 4 * uOne; i++) s = lineZ(s * hd.x, t, k, D) / max(hd.y, 0.08);
  float x = s * hd.x, h = s * te;
  float base = H0 + 2.5 * sin(x * 0.03 + t * 0.02 + k) + 2. * fbm(vec2(x * 0.05, t * 0.02 + k));
  float rel = h - base;
  if (rel < -10. || s > 600.) return vec3(0.);
  // a sharp lower edge, fading upwards, with a soft glow below the edge
  float prof = smoothstep(-1.4, 0.4, rel) * (0.5 * exp(-max(rel, 0.) / HT) + 0.9 * exp(-max(rel, 0.) / (HT * 0.14))) + 0.07 * exp(-rel * rel * 0.06);
  // rays along it, drifting, fine and coarse
  float xr = x + rel * 0.12 * sin(x * 0.05 + t * 0.03 + k);    // rays lean a little, and bend
  float rays = 0.42 + 0.45 * pow(n2(vec2(xr * 0.32 + t * 0.35, k * 7.)), 2.) + 0.3 * pow(n2(vec2(xr * 1.4 - t * 0.6, k * 7. + 3.)), 3.) * smoothstep(0.2, 0.8, n2(vec2(x * 0.08, t * 0.05 + k)));
  // where along it the light is, coming and going slowly
  float along = smoothstep(0.35, 0.8, n2(vec2(x * 0.014 - t * 0.012, k * 3.)));
  // seen edge on, where it folds, the light is longer in it and brighter
  float e = 0.5; float dz = (lineZ(x + e, t, k, D) - lineZ(x - e, t, k, D)) / (2. * e);
  vec2 nrm = normalize(vec2(-dz, 1.));
  float fold = min(1. / max(abs(dot(hd, nrm)), 0.08), 6.);
  float f = clamp(rel / (HT * 2.6), 0., 1.);
  vec3 c = f < 0.25 ? mix(uPal[0], uPal[1], f / 0.25) : f < 0.6 ? mix(uPal[1], uPal[2], (f - 0.25) / 0.35) : mix(uPal[2], uPal[3], (f - 0.6) / 0.4);
  return c * (1. - 0.45 * f) * prof * rays * along * (0.35 + 0.65 * fold) * gain * exp(-s / 900.);
}
void main(){
  vec2 frag = gl_FragCoord.xy * 2.;
  vec3 rd = camRay(frag);
  if (rd.y < -0.01) { o = vec4(0.); return; }
  rd.y = max(rd.y, 0.001);
  float t = uTime, lv = 0.8 + 0.45 * uLevel;
  vec3 acc = curtain(rd, t, 0., 110., 26., 13., 0.6)
           + curtain(rd, t * 1.1, 1., 165., 36., 17., 0.42)
           + curtain(rd, t * 0.9, 2., 80., 21., 9., 0.38)
           + curtain(rd, t * 1.2, 3., 240., 48., 22., 0.3);
  acc *= lv;
  // a glow low on the horizon, and the night's own faint green
  acc += uPal[1] * 0.03 * exp(-rd.y * 7.) * lv;
  o = vec4(acc, 1.);
}`;
  // Laying it together.
  const COMP_FS = COMMON + `
uniform sampler2D uCol, uInfo, uAur; uniform vec3 uPal[4]; uniform vec4 uRipple[6]; uniform vec4 uStar[8]; uniform vec4 uShoot; uniform float uLevel;
out vec4 o;
float unpack(vec3 e){ return dot(e, vec3(1., 1./255., 1./65025.)); }
vec3 decode(vec4 c){ return pow(c.rgb, vec3(2.2)) / 2.; }
vec3 skyCol(vec3 rd){
  float y = max(rd.y, 0.);
  vec3 c = mix(vec3(0.012, 0.02, 0.032), vec3(0.0015, 0.0025, 0.006), 1. - exp(-y * 6.));
  // the Milky Way, faint, across the sky
  float band = exp(-pow((rd.x * 0.8 + rd.y - 0.55) / 0.16, 2.)) * fbm(rd.xy * 6. + 2.);
  c += vec3(0.02, 0.022, 0.03) * band;
  return c;
}
vec3 stars(vec3 rd, float tw){
  // in pixels of the sky, so each star is a point
  vec2 sp = vec2(atan(rd.x, rd.z), asin(clamp(rd.y, -1., 1.))) * uRes.y * uF * 0.5;
  vec2 cell = floor(sp / 2.5); float r = h12(cell);
  if (r < 0.962) return vec3(0.);
  vec2 at = (cell + 0.2 + 0.6 * h22(cell + 3.)) * 2.5;
  float d = length(sp - at), b = pow((r - 0.962) / 0.038, 3.);
  float twk = 0.7 + 0.3 * sin(tw * (1.5 + 4. * h12(cell + 9.)) + r * 60.);
  vec3 tint = mix(vec3(1., 0.85, 0.7), vec3(0.75, 0.85, 1.), h12(cell + 5.));
  return tint * exp(-d * d * 1.8) * (0.035 + 0.9 * b) * twk * smoothstep(0.0, 0.1, rd.y);
}
vec3 aurAt(vec2 frag){ return texture(uAur, frag / uRes).rgb; }
void main(){
  vec2 frag = gl_FragCoord.xy;
  vec2 uv = frag / uRes;
  vec3 rd = camRay(frag);
  vec4 cc = texture(uCol, uv), inf = texture(uInfo, uv);
  float kind = inf.a;
  vec3 auroraLight = (uPal[0] * 0.6 + uPal[1] * 0.4) * (0.5 + 0.4 * uLevel);
  vec3 col;
  float hzY = uHz * uRes.y;
  if (kind < 0.25) {
    col = skyCol(rd) + stars(rd, uTime) + aurAt(frag);
    // stars of yours, and a shooting star
    for (int i = 0; i < 8 * uOne; i++){ if (uStar[i].z <= 0.) continue; float d = length(frag - uStar[i].xy); float age = uTime - uStar[i].w; col += vec3(0.9, 0.95, 1.) * smoothstep(3.5 * uStar[i].z, 0., d) * (1.2 + 2. * exp(-age * 1.5)) * smoothstep(0., 0.6, age); }
    if (uShoot.w > 0.) { vec2 a = uShoot.xy, b = a + vec2(-0.32, -0.12) * uRes.y * uShoot.z; vec2 pa = frag - a, ba = b - a; float h = clamp(dot(pa, ba) / dot(ba, ba), 0., 1.); float d = length(pa - ba * h); col += vec3(0.85, 0.92, 1.) * smoothstep(1.6, 0., d) * h * h * uShoot.w * 1.4; }
  } else if (kind < 0.6) {
    col = decode(cc) + auroraLight * cc.a * 0.6;
  } else {
    // the water: its waves, the rings of a tap, and what it shows, mirrored about the horizon
    float tw = -CAM.y / min(rd.y, -0.0005);
    vec2 wp = (CAM + rd * tw).xz;
    vec2 g = vec2(0.);
    float tt = uTime * 0.6;
    g += (vec2(n2(wp * vec2(0.9, 2.2) + vec2(tt, 0.)), n2(wp * vec2(0.9, 2.2) + vec2(4.1, tt))) - 0.5) * 0.06;
    g += (vec2(n2(wp * vec2(3.1, 7.) - vec2(tt * 1.7, 0.)), n2(wp * vec2(3.1, 7.) + vec2(9.3, tt * 1.4))) - 0.5) * 0.03;
    for (int i = 0; i < 6 * uOne; i++){ if (uRipple[i].z <= 0.) continue; float age = uTime - uRipple[i].z; float d = length(wp - uRipple[i].xy); float ring = d - age * 1.1; g += normalize(wp - uRipple[i].xy + 1e-4) * sin(ring * 14.) * exp(-ring * ring * 6.) * exp(-age * 0.8) * 0.12 * uRipple[i].w; }
    g *= 1. + 0.6 * uLevel;
    // the waves move what the water shows: little near, more far, as the angle flattens
    vec2 off = vec2(g.x, g.y * 1.6) * uRes.y * 0.12 / (1. + tw * 0.08);
    vec2 mir = vec2(frag.x, 2. * hzY - frag.y) + off;
    vec4 info = texture(uInfo, (frag + off * 0.4) / uRes);
    vec3 refl;
    if (info.a > 0.9) refl = skyCol(vec3(rd.x, -rd.y, rd.z)) + stars(normalize(vec3(rd.x, -rd.y + g.y * 0.2, rd.z)), uTime) * 0.6 + aurAt(mir);
    else refl = decode(texture(uCol, (frag + off * 0.4) / uRes)) + auroraLight * texture(uCol, (frag + off * 0.4) / uRes).a * 0.5;
    float fres = 0.22 + 0.7 * pow(1. - clamp(-rd.y * 3., 0., 1.), 4.);
    vec3 body = vec3(0.004, 0.01, 0.012);
    col = mix(body, refl, fres);
    // glints where the waves face the bright aurora
    col += aurAt(mir) * smoothstep(0.03, 0.08, length(g)) * 0.6;
  }
  // a slight vignette, the light as a camera at night has it, and dither
  vec2 c = uv - 0.5;
  col *= 1. - 0.35 * dot(c, c);
  col = 1. - exp(-col * 2.);
  col = pow(col, vec3(1. / 2.2));
  o = vec4(col + (h12(frag + fract(uTime) * 7.) - 0.5) / 255., 1.);
}`;

  // ---------- GL plumbing ----------
  // the programs are built on other threads where the browser can (gl-build.js)
  const progs = programs(gl);
  const P = { land: progs.make(VS, LAND_FS), aur: progs.make(VS, AUR_FS), comp: progs.make(VS, COMP_FS) };
  const buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const vao = gl.createVertexArray(); gl.bindVertexArray(vao); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  const tex = (w, h, filter) => { const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE); return t; };
  const colT = tex(CW, CH, gl.LINEAR), infoT = tex(CW, CH, gl.NEAREST);
  const landFB = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, landFB);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, colT, 0);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, infoT, 0);
  gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
  const AW = Math.ceil(CW / 2), AH = Math.ceil(CH / 2);
  const aurT = tex(AW, AH, gl.LINEAR), aurFB = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, aurFB);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, aurT, 0);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);

  // v3.67.0: paced by the graphics card (gpuGate), in bands of about 60 000 pixels, so no one draw holds the card long
  const BANDS = Math.max(16, Math.min(48, Math.ceil(CW * CH / 60000)));
  const gate = gpuGate(gl), perFrame = bandPacer(Math.max(1, opt.bandsPerStep * 2), gate);
  let band = 0, landDone = false, lost = false;
  const ripples = [], starsMine = [];
  let shoot = { x: 0, y: 0, len: 0, at: -99, next: 6 + Math.random() * 10 };
  let lean = 0;
  const pal = () => (PAL[opt.colour] || PAL.green).flat();
  const common = (u, t) => { gl.uniform2f(u.uRes, CW, CH); gl.uniform1f(u.uSeed, opt.seed); gl.uniform1f(u.uHz, HZ); gl.uniform1f(u.uF, portrait ? 1.05 : 1.25); gl.uniform1f(u.uTime, t); gl.uniform1i(u.uOne, 1); };
  const onLost = e => { e.preventDefault(); lost = true; };
  canvas.addEventListener('webglcontextlost', onLost);

  function render (t, dt = 0.033) {
    if (lost || !progs.ready()) return false;
    t *= opt.speed;
    const level = typeof opt.level === 'function' ? Math.max(0, Math.min(1, opt.level() || 0)) : 0;
    gl.bindVertexArray(vao);
    // the land, a few bands a frame until it is all there, and the card has drawn them (v3.67.0)
    if (!landDone) {
      const n = perFrame();   // 0 while the card is still on the last bands
      if (n && band < BANDS) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, landFB);
        gl.viewport(0, 0, CW, CH);
        gl.useProgram(P.land.p); common(P.land.u, t); gl.uniform2f(P.land.u.uOff, 0, 0);
        gl.enable(gl.SCISSOR_TEST);
        for (let k = 0; k < n && band < BANDS; k++, band++) {
          const y0 = Math.floor(band * CH / BANDS), y1 = Math.floor((band + 1) * CH / BANDS);
          gl.scissor(0, y0, CW, y1 - y0);
          gl.drawArrays(gl.TRIANGLES, 0, 3);
        }
        gl.disable(gl.SCISSOR_TEST);
        gate.mark();
      } else if (n) landDone = true;
      if (!landDone) return false;
    }
    // the aurora
    gl.bindFramebuffer(gl.FRAMEBUFFER, aurFB);
    gl.viewport(0, 0, AW, AH);
    gl.useProgram(P.aur.p); common(P.aur.u, t); gl.uniform3fv(P.aur.u.uPal, pal()); gl.uniform1f(P.aur.u.uLevel, level); gl.uniform1f(P.aur.u.uLean, lean);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    // a shooting star now and then
    if (opt.shoot && t > shoot.next) { shoot = { x: (0.3 + 0.6 * Math.random()) * CW, y: (HZ + 0.25 + 0.3 * Math.random()) * CH, len: 0.6 + Math.random() * 0.5, at: t, next: t + 8 + Math.random() * 18 }; }
    const sa = t - shoot.at, sw = sa >= 0 && sa < 0.9 ? Math.sin(Math.PI * sa / 0.9) : 0;
    const sp = Math.min(1, sa / 0.9);
    // laying it together
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, CW, CH);
    const u = P.comp.u;
    gl.useProgram(P.comp.p); common(u, t); gl.uniform3fv(u.uPal, pal()); gl.uniform1f(u.uLevel, level);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, colT); gl.uniform1i(u.uCol, 0);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, infoT); gl.uniform1i(u.uInfo, 1);
    gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, aurT); gl.uniform1i(u.uAur, 2);
    const rp = new Float32Array(24); ripples.forEach((r, i) => { if (i < 6) rp.set([r.x, r.z, r.at, 1], i * 4); }); gl.uniform4fv(u.uRipple, rp);
    const st = new Float32Array(32); starsMine.forEach((s, i) => { if (i < 8) st.set([s.x, s.y, s.size, s.at], i * 4); }); gl.uniform4fv(u.uStar, st);
    gl.uniform4f(u.uShoot, shoot.x + (-0.32 * CH * shoot.len) * sp * 0.6, shoot.y + (-0.12 * CH * shoot.len) * sp * 0.6, shoot.len * 0.5, sw);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    while (ripples.length && t - ripples[0].at > 8) ripples.shift();
    return true;
  }

  /** A tap at x, y (CSS pixels): rings on the water, or a new star in the sky. */
  function tap (x, y, t) {
    const fx = x * S, fy = CH - y * S;
    const hz = HZ * CH;
    if (fy < hz) {
      // where the tap meets the water
      const uvx = (fx - 0.5 * CW) / CH, uvy = (fy - hz) / CH, f = portrait ? 1.05 : 1.25;
      const d = Math.hypot(uvx, uvy, f), rd = [uvx / d, uvy / d, f / d];
      const tw = -0.45 / Math.min(rd[1], -0.0005);
      ripples.push({ x: rd[0] * tw, z: rd[2] * tw, at: t * opt.speed });
      if (ripples.length > 6) ripples.shift();
    } else {
      starsMine.push({ x: fx, y: fy, size: S * (0.8 + Math.random() * 0.6), at: t * opt.speed });
      if (starsMine.length > 8) starsMine.shift();
    }
  }

  return {
    ready: () => landDone,
    render,
    tap,
    lean (v) { lean = Math.max(-1, Math.min(1, v)); },
    set (o) { if ('colour' in o) opt.colour = o.colour; if ('shoot' in o) opt.shoot = !!o.shoot; },
    // v3.65.0: on the shared canvas the context stays, with its programs, for the next scene (gl-shared.js frees the rest)
    stop () { canvas.removeEventListener('webglcontextlost', onLost); gate.stop(); if (isShared(canvas)) return; const x = gl.getExtension('WEBGL_lose_context'); if (x) x.loseContext(); }
  };
}

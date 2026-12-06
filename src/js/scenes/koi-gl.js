/**
 * Koi Pond in 3D (v3.62.0): a pond at night seen from above, drawn on the
 * graphics card. Moonlight from above, the warm light of a lantern from one
 * corner.
 *
 *   - koi of seven kinds (kohaku, yamabuki, showa, platinum, sanke, tancho,
 *     chagoi), each body round in the water and shaded as one, scales and
 *     all, with fins that trail and a tail that sweeps; the deeper ones
 *     softer and greener under the water, every one casting its shadow on
 *     the floor
 *   - the floor of river stones in silt, the lantern's light raking across
 *     them and shifting with the waves
 *   - lily pads afloat, apart from each other, turning slowly, two with
 *     flowers, their shadows below
 *   - petals now and then, falling from the tree over one corner with a
 *     small ring, then drifting
 *   - a tap: rings across the water that send the fish away ('touch'), or
 *     food they come for ('feed')
 *   - with music, they swim round in a ring in time with it ('dance')
 *
 * The fish swim here, in JS (a head that wanders and a body that follows,
 * with a swimmer's wave down it); the picture is worked out a pixel at a
 * time from them. The floor's pebbles are drawn once for a size and kept.
 * make() gives null without WebGL2.
 */
import { programs } from './gl-build.js';
import { isShared } from './gl-shared.js';

export function make (canvas, opt) {
  opt = Object.assign({ width: 1280, height: 800, dpr: 1, tap: 'touch', petals: true, dance: true, seed: 5, speed: 1, level: null, fish: 7 }, opt || {});
  const W = opt.width, H = opt.height, S = opt.dpr;
  canvas.width = Math.max(1, Math.round(W * S)); canvas.height = Math.max(1, Math.round(H * S));
  const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, premultipliedAlpha: false, preserveDrawingBuffer: false, powerPreference: 'low-power' });
  if (!gl) return null;
  const CW = canvas.width, CH = canvas.height, AR = W / H;
  const NF = Math.max(1, Math.min(8, opt.fish | 0)), K = 12, NP = 7;

  let seed = opt.seed * 9301 + 49297;
  const rnd = () => { seed = (seed * 9301 + 49297) % 233280; return seed / 233280; };

  const VS = '#version 300 es\nin vec2 p; void main(){ gl_Position = vec4(p, 0., 1.); }';
  const COMMON = `#version 300 es
precision highp float;
uniform vec2 uRes; uniform float uTime, uSeed;
/* v3.62.2: uOne is always 1. Each loop ends on n * uOne, a count Direct3D's compiler cannot know, so it
   keeps the loop a loop instead of writing its body out n times (with each fish's loop written out,
   the pond's program took 13 s to build on the laptop's Iris Xe). */
uniform int uOne;
float h12(vec2 p){ vec3 q = fract(vec3(p.xyx) * 0.1031 + uSeed * 0.013); q += dot(q, q.yzx + 31.32); return fract((q.x + q.y) * q.z); }
vec2 h22(vec2 p){ return vec2(h12(p), h12(p + 17.31)); }
float n2(vec2 x){ vec2 i = floor(x), f = fract(x); vec2 u = f*f*(3.-2.*f);
  return mix(mix(h12(i), h12(i+vec2(1,0)), u.x), mix(h12(i+vec2(0,1)), h12(i+vec2(1,1)), u.x), u.y); }
float fbm(vec2 p){ float a = 0., b = 0.5; for (int i = 0; i < 5 * uOne; i++){ a += b * n2(p); p = mat2(0.8,-0.6,0.6,0.8) * p * 2.03; b *= 0.5; } return a; }
/* pond coordinates: the screen's height is 1, the middle is 0 */
vec2 pond(vec2 frag){ return (frag - 0.5 * uRes) / uRes.y; }
`;
  // The floor of the pond, once: pebbles in silt, and how high each point is.
  const FLOOR_FS = COMMON + `
out vec4 o;
/* round stones in cells, some left out: the height here (0 to 1) and the stone's colour */
float stones(vec2 p, float gap, float tall, out vec3 col){
  vec2 c = floor(p); float h = 0.; col = vec3(0.);
  for (int k = 0; k < 9 * uOne; k++){
    vec2 cell = c + vec2(k % 3 - 1, k / 3 - 1);
    if (h12(cell + 9.) < gap) continue;
    vec2 at = cell + 0.25 + 0.5 * h22(cell);
    float r = 0.32 + 0.2 * h12(cell + 5.), an = h12(cell + 6.) * 6.28;
    vec2 d = mat2(cos(an), -sin(an), sin(an), cos(an)) * (p - at) * vec2(1., 1.2 + 0.5 * h12(cell + 4.)) / r;
    float dd = dot(d, d);
    if (dd >= 1.) continue;
    float hh = sqrt(1. - dd) * tall * (0.7 + 0.3 * h12(cell + 3.));
    if (hh > h) {
      h = hh;
      col = mix(vec3(0.1, 0.095, 0.085), vec3(0.24, 0.225, 0.19), h12(cell + 7.));
      col = mix(col, vec3(0.21, 0.14, 0.085), step(0.8, h12(cell + 11.)) * 0.7);
      col = mix(col, vec3(0.32, 0.31, 0.29), step(0.93, h12(cell + 13.)) * 0.6);
      col *= 0.82 + 0.36 * n2(p * 3. + cell * 1.7);
    }
  }
  return h;
}
void main(){
  vec2 q = pond(gl_FragCoord.xy);
  // stones of two sizes, each a rounded dome, the silt settled round them so only their tops show
  vec3 colA, colB; float hA = stones(q * 10., 0.45, 1., colA), hB = stones(q * 27., 0.25, 0.55, colB);
  float h = max(hA, hB); vec3 stone = hA >= hB ? colA : colB;
  float level = 0.18 + 0.55 * smoothstep(0.3, 0.75, fbm(q * 2.6 + 3.));
  float show = smoothstep(level, level + 0.06, h);
  vec3 mud = vec3(0.058, 0.06, 0.043) * (0.7 + 0.6 * fbm(q * 40.)) * (0.75 + 0.25 * smoothstep(level - 0.2, level, h));
  o = vec4(mix(mud, stone * (0.45 + 0.55 * smoothstep(level, 1., h)), show), max(h, level));
}`;
  const MAIN_FS = COMMON + `
uniform sampler2D uFloor;
uniform vec4 uFish[${NF * K / 2}];     // the spines' points, two to a vec4
uniform vec4 uFishI[${NF}];           // length, width, depth (0 surface to 1 floor), kind
uniform vec4 uPad[${NP}];             // x, y, radius, turn
uniform vec4 uRing[8];                // x, y, start, strength
uniform vec4 uBit[16];                // petals and food: x, y, turn, kind (1 petal, 2 food)
uniform float uLevel;
/* v3.65.0: the window's width over its height, a uniform: written into the source it made the
   program new for every window shape, built again on each maximise and restore */
uniform float uAR;
out vec4 o;
const vec3 MOON = normalize(vec3(-0.35, 0.45, 1.));
/* a stone lantern on the bank, just past the top right corner */
#define LANT vec2(0.5 * uAR + 0.04, 0.43)
vec3 gLight; float gLant;
float lantAt(vec2 p){ float d = length(p - LANT); return exp(-d * 2.6) / (1. + 2. * exp(-d * 9.)); }
vec3 lightAt(vec2 p){ float l = lantAt(p); return vec3(0.07, 0.095, 0.15) + vec3(1., 0.6, 0.28) * l * 1.2; }
vec2 pt(int f, int i){ int k = f * ${K} + i; vec4 v = uFish[k / 2]; return (k % 2 == 0) ? v.xy : v.zw; }
/* the water's surface: its slope here */
vec2 waves(vec2 p){
  float t = uTime;
  vec2 g = (vec2(n2(p * 7. + vec2(t * 0.35, 0.)), n2(p * 7. + vec2(5.2, -t * 0.3))) - 0.5) * 0.25;
  g += (vec2(n2(p * 19. - vec2(t * 0.6, 0.)), n2(p * 19. + vec2(2.7, t * 0.55))) - 0.5) * 0.1;
  for (int i = 0; i < 8 * uOne; i++){
    if (uRing[i].w <= 0.) continue;
    float age = t - uRing[i].z; if (age < 0. || age > 5.) continue;
    vec2 d = p - uRing[i].xy; float r = length(d) + 1e-4;
    float ring = r - age * 0.16;
    g += d / r * cos(ring * 70.) * exp(-ring * ring * 700.) * exp(-age * 0.9) * uRing[i].w * 0.9;
  }
  return g * (1. + 0.4 * uLevel);
}
/* a lily pad: a disc with a notch, its edge turned up a little */
float padMask(vec2 p, vec4 pd, out vec2 lp){
  vec2 d = p - pd.xy; float c = cos(pd.w), s = sin(pd.w); lp = mat2(c, -s, s, c) * d / pd.z;
  float r = length(lp), a = atan(lp.y, lp.x);
  float edge = 1. + 0.025 * sin(a * 9. + pd.w * 3.);
  float notch = smoothstep(0.035, 0.09, abs(a)) + step(r, 0.08);
  return smoothstep(edge, edge - 0.03, r) * clamp(notch, 0., 1.);
}
/* a koi near p: what of it is here (alpha), its colour, and where along it */
struct Hit { float a; vec3 col; float depth; };
float segD(vec2 p, vec2 a, vec2 b, out float h){ vec2 pa = p - a, ba = b - a; h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-8), 0., 1.); return length(pa - ba * h); }
vec3 koiSkin(float kind, float s, float side, vec2 q, float f){
  // q: the fish's own coordinates for its pattern (s along, side across)
  float n = fbm(q * vec2(5., 3.) + f * 7.3), n2v = fbm(q * vec2(9., 6.) + f * 3.1 + 4.);
  vec3 white = vec3(0.92, 0.9, 0.86), red = vec3(0.86, 0.22, 0.08), black = vec3(0.035, 0.03, 0.03), gold = vec3(0.95, 0.66, 0.16);
  if (kind < 0.5) return mix(white, red, smoothstep(0.48, 0.54, n) * step(0.05, s));                                   // kohaku
  if (kind < 1.5) return gold * (0.85 + 0.3 * n2v);                                                                    // yamabuki
  if (kind < 2.5) { vec3 c = mix(black, red, smoothstep(0.46, 0.52, n)); return mix(c, white, smoothstep(0.58, 0.64, n2v) * step(0.1, s)); }   // showa
  if (kind < 3.5) return vec3(0.88, 0.9, 0.92) * (0.9 + 0.2 * n2v);                                                    // platinum
  if (kind < 4.5) { vec3 c = mix(white, red, smoothstep(0.5, 0.56, n) * step(0.05, s)); return mix(c, black, smoothstep(0.66, 0.7, n2v) * step(0.2, s)); }   // sanke
  if (kind < 5.5) return mix(white, red, smoothstep(0.075, 0.06, length(vec2(s - 0.1, side * 0.05))));                 // tancho
  return mix(vec3(0.33, 0.25, 0.13), vec3(0.45, 0.36, 0.2), n2v);                                                      // chagoi
}
void koi(vec2 p, int f, inout vec4 acc, inout float accDepth){
  vec4 fi = uFishI[f];
  float L = fi.x, Wd = fi.y;
  // the nearest point of the spine, and how far along it
  float best = 9., bs = 0.; vec2 bdir = vec2(1., 0.), bpos = vec2(0.);
  vec2 head = pt(f, 0), mid = pt(f, ${K / 2});
  if (length(p - mid) > L * 0.85) return;
  for (int i = 0; i < ${K - 1} * uOne; i++){
    vec2 a = pt(f, i), b = pt(f, i + 1); float h; float d = segD(p, a, b, h);
    if (d < best) { best = d; bs = (float(i) + h) / ${K - 1}.; bdir = normalize(a - b + 1e-6); bpos = mix(a, b, h); }
  }
  // past the tail: the fin, a fan that spreads and forks
  vec2 tail = pt(f, ${K - 1}), td = normalize(pt(f, ${K - 2}) - tail + 1e-6);
  float along = dot(tail - p, td) / L;     // >0 past the tail tip
  vec2 perp = vec2(-bdir.y, bdir.x);
  float side = dot(p - bpos, perp);
  float wprof = Wd * (0.55 + 0.45 * smoothstep(0.0, 0.16, bs)) * (1. - 0.86 * smoothstep(0.32, 0.97, bs)) * smoothstep(-0.02, 0.05, bs);
  float soft = 0.0012 + fi.z * 0.004;
  float depthTint = fi.z;
  vec4 here = vec4(0.);
  if (best < wprof + soft) {
    float z = sqrt(max(0., 1. - pow(best / max(wprof, 1e-4), 2.)));
    vec3 n = normalize(vec3(perp * sign(side) * (1. - z) * 1.6, z + 0.15));
    vec3 skin = koiSkin(fi.w, bs, side / max(wprof, 1e-4), vec2(bs * 3., side / Wd), float(f));
    // scales: a fine net over the back
    vec2 sq = vec2(bs * L, side) * 260.;
    float scl = smoothstep(0.35, 0.5, abs(fract(sq.x + 0.5 * floor(sq.y)) - 0.5) + 0.12 * abs(fract(sq.y) - 0.5));
    skin *= 0.95 + 0.06 * scl;
    float metal = (fi.w > 0.5 && fi.w < 1.5) || (fi.w > 2.5 && fi.w < 3.5) ? 1. : 0.;
    vec3 Ld = normalize(vec3(LANT - p, 0.45));
    float dif = 0.55 * max(dot(n, MOON), 0.) + 0.45;
    float difL = max(dot(n, Ld), 0.);
    float spec = pow(max(dot(reflect(-MOON, n), vec3(0., 0., 1.)), 0.), 24. + 40. * metal) * (0.3 + 0.8 * metal);
    float specL = pow(max(dot(reflect(-Ld, n), vec3(0., 0., 1.)), 0.), 16. + 30. * metal) * (0.3 + 0.8 * metal);
    vec3 col = skin * (vec3(0.075, 0.1, 0.16) * 1.6 * dif + vec3(1., 0.6, 0.28) * gLant * 1.7 * (0.25 + difL))
             + vec3(0.5, 0.6, 0.8) * spec * 0.25 + vec3(1., 0.7, 0.4) * specL * gLant * 1.2;
    col *= 0.22 + 0.78 * pow(z, 0.7);
    col *= 0.75 + 0.25 * clamp(dot(perp * sign(side), normalize(LANT - p)) * 2. + 0.5, 0., 1.) * (0.4 + gLant * 2.);
    // the eyes, and a darker line down the back
    vec2 eyeL = head - bdir * L * 0.06 + perp * Wd * 0.62, eyeR = head - bdir * L * 0.06 - perp * Wd * 0.62;
    col *= 1. - 0.85 * smoothstep(Wd * 0.17, Wd * 0.1, min(length(p - eyeL), length(p - eyeR)));
    col *= 1. - 0.18 * smoothstep(0.25, 0., abs(side) / max(wprof, 1e-4)) * smoothstep(0.1, 0.3, bs);
    here = vec4(col, smoothstep(wprof + soft, wprof - soft, best));
  } else if (bs > 0.15 && bs < 0.36 && abs(side) < wprof + Wd * 1.25) {
    // the pectoral fins, out to each side, swept back and see-through
    float fx = (bs - 0.15) / 0.21, fy = (abs(side) - wprof) / (Wd * 1.25);
    float fin = smoothstep(1., 0.75, length(vec2(fx * 1.25 - fy * 0.55, fy))) * smoothstep(0., 0.05, fy);
    if (fin > 0.) here = vec4(mix(koiSkin(fi.w, 0.3, 0., vec2(1., 0.), float(f)), vec3(0.85, 0.83, 0.8), 0.3) * gLight * 1.3 * (0.93 + 0.07 * sin(fy / (fx + 0.25) * 30.)), fin * 0.32);
  }
  if (here.a < 0.02 && along > -0.02 && along < 0.34) {
    // the tail: two soft lobes that spread from the root, forked at the end, with fine rays
    float sp = abs(dot(p - tail, vec2(-td.y, td.x))) / Wd;
    float u = clamp(along / 0.32, 0., 1.);
    float span = 0.25 + 1.25 * pow(u, 0.75);
    float end = 0.72 + 0.28 * smoothstep(0.1, 1.1, sp);
    float a = smoothstep(span, span - 0.3, sp) * smoothstep(end, end - 0.14, u) * smoothstep(-0.02, 0.03, along);
    float rays = 0.9 + 0.1 * sin(sp / span * 26.);
    if (a > 0.) here = vec4(mix(koiSkin(fi.w, 0.95, 0., vec2(3., sp), float(f)), vec3(0.85, 0.83, 0.8), 0.3) * gLight * 1.3 * rays, a * (0.55 - 0.2 * u));
  }
  if (here.a <= 0.) return;
  // under the water: the deeper, the greener and the fainter
  here.rgb = here.rgb * exp(-vec3(1.5, 0.9, 1.05) * depthTint * 0.75) + vec3(0.006, 0.011, 0.009) * gLight * 2.5 * depthTint;
  here.a *= 1. - 0.3 * depthTint;
  // over what is below it (drawn shallowest last)
  if (fi.z <= accDepth) { acc.rgb = mix(acc.rgb, here.rgb, here.a); acc.a = max(acc.a, here.a); accDepth = fi.z; }
  else { acc.rgb = mix(here.rgb, acc.rgb, acc.a); acc.a = max(acc.a, here.a); }
}
/* how much of a fish is over a point, for its shadow (only the body, softly) */
float koiShadow(vec2 p, int f){
  vec4 fi = uFishI[f];
  vec2 mid = pt(f, ${K / 2});
  if (length(p - mid) > fi.x * 0.8) return 0.;
  float best = 9., bs = 0.;
  for (int i = 0; i < ${K - 2} * uOne; i += 2){ vec2 a = pt(f, i), b = pt(f, i + 2); float h; float d = segD(p, a, b, h); if (d < best) { best = d; bs = (float(i) + 2. * h) / ${K - 1}.; } }
  float w = fi.y * (1. - 0.8 * smoothstep(0.3, 1., bs)) * 1.1;
  return smoothstep(w + 0.02, w - 0.01, best) * 0.55;
}
void main(){
  vec2 frag = gl_FragCoord.xy, p = pond(frag);
  vec2 g = waves(p);
  vec3 N = normalize(vec3(-g * 0.35, 1.));
  gLant = lantAt(p); gLight = lightAt(p);
  // the floor, seen through the moving water
  vec2 pf = p + g * 0.03;
  vec2 uv = (pf * uRes.y + 0.5 * uRes) / uRes, px = 1.5 / uRes;
  vec4 fl = texture(uFloor, uv);
  // the stones' slopes, from the heights around, so the lantern rakes across them
  vec2 slope = vec2(texture(uFloor, uv + vec2(px.x, 0.)).a - texture(uFloor, uv - vec2(px.x, 0.)).a,
                    texture(uFloor, uv + vec2(0., px.y)).a - texture(uFloor, uv - vec2(0., px.y)).a) / (3. / uRes.y);
  vec3 fn = normalize(vec3(-slope * 0.02, 1.));
  vec3 Lf = normalize(vec3(LANT - pf, 0.35));
  float caus = pow(max(0., 1. - abs(n2(pf * 30. + vec2(uTime * 0.25, 0.)) - n2(pf * 30. + vec2(3.3, -uTime * 0.21))) * 6.), 4.);
  vec3 floorC = fl.rgb * (vec3(0.07, 0.095, 0.15) * (0.3 + 0.6 * max(dot(fn, MOON), 0.))
                         + vec3(1., 0.6, 0.28) * gLant * 1.35 * (0.15 + 1.1 * max(dot(fn, Lf), 0.)) * (1. + caus * 0.8));
  // shadows on the floor, away from the lantern where it shines, else soft under the moon
  vec2 toL = normalize(LANT - p);
  vec2 off = mix(vec2(-0.02, 0.026), toL * 0.06, clamp(gLant * 2.2, 0., 1.));
  float shade = 0.;
  vec2 sp = pf + off;
  for (int f = 0; f < ${NF} * uOne; f++) shade = max(shade, koiShadow(sp + off * 0.6 * uFishI[f].z, f) * (1. - uFishI[f].z * 0.6));
  for (int i = 0; i < ${NP} * uOne; i++){ if (uPad[i].z <= 0.) continue; vec2 lp; shade = max(shade, padMask(sp + off * 0.4, uPad[i], lp) * 0.8); }
  floorC *= 1. - shade * (0.35 + 0.5 * clamp(gLant * 2.5, 0., 1.));
  // the water between: it takes the red first, then the rest, and glows a little green where lit
  vec3 col = floorC * exp(-vec3(1.5, 0.9, 1.05) * 0.7) + vec3(0.006, 0.011, 0.009) * gLight * 2.5;
  // the koi
  vec4 acc = vec4(0.); float accD = 2.;
  for (int f = 0; f < ${NF} * uOne; f++) koi(p + g * 0.012 * (0.4 + uFishI[f].z), f, acc, accD);
  col = mix(col, acc.rgb, acc.a);
  // food and petals: food sinks, petals float
  for (int i = 0; i < 16 * uOne; i++){
    if (uBit[i].w <= 0.) continue;
    vec2 d = p - uBit[i].xy;
    if (uBit[i].w < 1.5) {
      float c = cos(uBit[i].z), s = sin(uBit[i].z); vec2 q = mat2(c, -s, s, c) * d;
      float a = smoothstep(1., 0.75, length(q / vec2(0.013, 0.008))) * clamp((uBit[i].w - 1.) / 0.4, 0., 1.);
      col = mix(col, vec3(0.95, 0.74, 0.8) * (0.8 + 0.25 * (q.x / 0.013)) * (lightAt(uBit[i].xy) * 1.3 + 0.015), a * 0.9);
    } else {
      float a = smoothstep(0.0045, 0.0025, length(d));
      col = mix(col, vec3(0.42, 0.27, 0.12) * gLight * 1.4, a);
    }
  }
  // the pads, on top, two of them with a flower
  for (int i = 0; i < ${NP} * uOne; i++){
    if (uPad[i].z <= 0.) continue;
    vec2 lp; float m = padMask(p, uPad[i], lp);
    if (m <= 0.) continue;
    float r = length(lp), a = atan(lp.y, lp.x);
    float veins = 1. - 0.18 * smoothstep(0.8, 1., abs(sin(a * 13. + 0.6 * sin(r * 9.)))) * smoothstep(0.08, 0.35, r);
    vec3 leaf = mix(vec3(0.03, 0.07, 0.025), vec3(0.075, 0.15, 0.045), smoothstep(0.95, 0.1, r)) * veins * (0.75 + 0.5 * fbm(lp * 3.5 + float(i) * 3.));
    leaf = mix(leaf, vec3(0.13, 0.1, 0.035), smoothstep(0.6, 0.78, fbm(lp * 2.2 + float(i) * 7.)) * 0.55);
    // the rim turned up, its red underside showing
    float rim = smoothstep(0.88, 1., r);
    leaf = mix(leaf, vec3(0.14, 0.045, 0.03), smoothstep(0.92, 1., r) * 0.55);
    leaf *= 0.85 + 0.15 * smoothstep(0.15, 0.6, abs(a)) ;
    vec3 pn = normalize(vec3(lp / max(r, 1e-3) * rim * 1.2, 1.));
    vec3 Ld = normalize(vec3(LANT - uPad[i].xy, 0.5));
    float dif = 0.6 + 0.5 * max(dot(pn, MOON), 0.);
    float wet = pow(max(dot(reflect(-Ld, pn), vec3(0., 0., 1.)), 0.), 40.) * gLant * 0.5
              + pow(max(dot(reflect(-MOON, pn), vec3(0., 0., 1.)), 0.), 30.) * 0.03;
    vec3 pc = leaf * dif * (vec3(0.07, 0.095, 0.15) + vec3(1., 0.6, 0.28) * gLant * 0.75) * 1.45 + wet * vec3(1., 0.85, 0.65);
    if (i < 2) {
      // a water lily: two rings of pointed petals, cupped, round a gold heart
      vec2 fp = lp - vec2(-0.18, 0.12); float fr = length(fp), fa = atan(fp.y, fp.x) + float(i) * 0.7;
      float t1 = 1. - abs(fract(fa / 6.2832 * 9.) - 0.5) * 2., t2 = 1. - abs(fract(fa / 6.2832 * 9. + 0.5) - 0.5) * 2.;
      float r1 = 0.52 * (0.45 + 0.55 * pow(t1, 0.7)), r2 = 0.35 * (0.45 + 0.55 * pow(t2, 0.7));
      float m1 = smoothstep(r1, r1 - 0.025, fr), m2 = smoothstep(r2, r2 - 0.02, fr);
      float fm = max(m1, m2);
      vec3 fc = vec3(0.86, 0.6, 0.7) * (0.55 + 0.45 * smoothstep(0.1, 0.52, fr)) * (0.6 + 0.4 * smoothstep(0., 0.35, t1));
      vec3 fc2 = vec3(0.97, 0.88, 0.92) * (0.6 + 0.4 * smoothstep(0.06, 0.35, fr)) * (0.65 + 0.35 * smoothstep(0., 0.35, t2));
      fc = mix(fc, fc2, m2);
      fc = mix(fc, vec3(1., 0.75, 0.22) * (0.7 + 0.3 * n2(fp * 80.)), smoothstep(0.085, 0.06, fr));
      pc = mix(pc, fc * (gLight * 1.5 + 0.02), fm);
      m = max(m, fm);
    }
    col = mix(col, pc, m);
  }
  // the surface: the night sky in it, faint, and glints of the moon and the lantern
  vec3 V = vec3(0., 0., 1.);
  float fres = 0.02 + 0.25 * pow(1. - N.z, 3.);
  col += vec3(0.02, 0.03, 0.05) * fres;
  float glint = pow(max(dot(reflect(-normalize(vec3(-0.3, 0.4, 1.)), N), V), 0.), 260.);
  col += vec3(0.7, 0.78, 1.) * glint * 0.35;
  float glintL = pow(max(dot(reflect(-normalize(vec3(LANT - p, 0.4)), N), V), 0.), 60.) * gLant;
  col += vec3(1., 0.66, 0.3) * glintL * 1.6;
  // the shadow of a tree over the far corner
  float tr = -p.x / uAR * 1.6 + p.y;
  float branch = smoothstep(0.5, 0.6, fbm(p * 3.2 + vec2(1.3, 7.1)) + 0.5 * smoothstep(0.1, 0.9, tr)) * smoothstep(0.2, 0.9, tr);
  col *= 1. - branch * 0.5;
  // a vignette, and the camera's curve
  vec2 c = frag / uRes - 0.5;
  col *= 1. - 0.9 * dot(c, c);
  col = 1. - exp(-col * 2.);
  col = pow(col, vec3(1. / 2.2));
  o = vec4(col + (h12(frag + fract(uTime) * 7.) - 0.5) / 255., 1.);
}`;

  // ---------- GL plumbing ----------
  // the programs are built on other threads where the browser can (gl-build.js)
  const progs = programs(gl);
  const P = { floor: progs.make(VS, FLOOR_FS), main: progs.make(VS, MAIN_FS) };
  const buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const vao = gl.createVertexArray(); gl.bindVertexArray(vao); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  const floorT = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, floorT); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, CW, CH, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
  const floorFB = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, floorFB); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, floorT, 0);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  let floorDone = false, lost = false;
  const onLost = e => { e.preventDefault(); lost = true; };
  canvas.addEventListener('webglcontextlost', onLost);

  // ---------- the fish ----------
  const KINDS = [0, 1, 2, 3, 4, 5, 6, 0];
  const fish = [];
  for (let f = 0; f < NF; f++) {
    const L = 0.2 + rnd() * 0.1, x = (rnd() - 0.5) * AR * 0.8, y = (rnd() - 0.5) * 0.8, a = rnd() * Math.PI * 2;
    const pts = []; for (let i = 0; i < K; i++) pts.push([x - Math.cos(a) * L * i / (K - 1), y - Math.sin(a) * L * i / (K - 1)]);
    fish.push({ L, Wd: L * (0.1 + rnd() * 0.02), depth: f < 2 ? 0.7 + rnd() * 0.25 : 0.1 + rnd() * 0.4, kind: KINDS[f % KINDS.length], a, v: 0.05 + rnd() * 0.03, wander: rnd() * 100, phase: rnd() * 6, pts, flee: 0 });
  }
  fish.sort((p, q) => q.depth - p.depth);
  const pads = [];
  // pads apart from each other, fewer on a narrow screen, none right under the lantern
  const nPads = Math.max(3, Math.min(NP, Math.round(3 + 2.5 * AR))), lx = 0.5 * AR + 0.04, ly = 0.43;
  for (let tries = 0; pads.length < nPads && tries < 400; tries++) {
    const pad = { x: (rnd() - 0.5) * AR * 0.95, y: (rnd() - 0.5) * 0.92, r: 0.05 + rnd() * 0.045, a: rnd() * 6.28, spin: (rnd() - 0.5) * 0.03 };
    if (Math.hypot(pad.x - lx, pad.y - ly) < 0.3) continue;
    if (pads.some(o => Math.hypot(o.x - pad.x, o.y - pad.y) < (o.r + pad.r) * 1.15 + 0.01)) continue;
    pads.push(pad);
  }
  const rings = [], bits = [];
  let nextPetal = 3, lastBeat = 0, prevLevel = 0;
  const steer = (f, ang, k, dt) => { let d = ang - f.a; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; f.a += Math.max(-1, Math.min(1, d)) * k * dt; };

  function step (t, dt, level) {
    for (const f of fish) {
      const [hx, hy] = f.pts[0];
      // wander, with a pull back into the pond near its edges
      f.wander += dt * 0.35;
      f.a += (Math.sin(f.wander * 1.3) * 0.6 + Math.sin(f.wander * 0.47 + f.L * 40) * 0.4) * 0.5 * dt;
      const ex = AR * 0.5 - 0.08, ey = 0.42;
      if (Math.abs(hx) > ex || Math.abs(hy) > ey) steer(f, Math.atan2(-hy, -hx), 1.4, dt);
      // food: the nearest, if near enough
      let food = null, fd = 0.45;
      for (const b of bits) if (b.kind === 2) { const d = Math.hypot(b.x - hx, b.y - hy); if (d < fd) { fd = d; food = b; } }
      let speed = f.v;
      if (food) { steer(f, Math.atan2(food.y - hy, food.x - hx), 3, dt); speed = f.v * 2.2; if (fd < 0.02) food.kind = 0; }
      else if (opt.dance && level > 0.05) {
        // round in a ring, in time with the music
        const r = Math.hypot(hx, hy), tang = Math.atan2(hy, hx) + Math.PI / 2 - (r - 0.25) * 2.5;
        steer(f, tang, 1.2 + level * 2, dt); speed = f.v * (1 + level * 1.4);
      }
      if (f.flee > 0) { f.flee -= dt; speed = f.v * 4; }
      f.phase += dt * (5 + speed * 55);
      f.pts[0] = [hx + Math.cos(f.a) * speed * dt, hy + Math.sin(f.a) * speed * dt];
      const seg = f.L / (K - 1);
      for (let i = 1; i < K; i++) {
        const [ax, ay] = f.pts[i - 1], [bx, by] = f.pts[i];
        const dx = bx - ax, dy = by - ay, d = Math.hypot(dx, dy) || 1;
        f.pts[i] = [ax + dx / d * seg, ay + dy / d * seg];
      }
    }
    for (const p of pads) p.a += p.spin * dt;
    // petals now and then, food sinking away
    if (opt.petals && t > nextPetal) {
      // a petal falls from the tree over the top left corner, and floats off slowly
      nextPetal = t + 6 + rnd() * 10;
      const x = -AR * (0.1 + rnd() * 0.38), y = 0.05 + rnd() * 0.4;
      bits.push({ x, y, a: rnd() * 6, kind: 1, vx: 0.004 + rnd() * 0.006, vy: -0.004 - rnd() * 0.006, life: 45, age: 0 });
      rings.push({ x, y, at: t, w: 0.25 }); if (rings.length > 8) rings.shift();
    }
    for (const b of bits) { b.life -= dt; if (b.kind === 1) { b.age += dt; b.x += b.vx * dt; b.y += b.vy * dt; b.a += dt * 0.15; } }
    for (let i = bits.length - 1; i >= 0; i--) if (bits[i].kind === 0 || bits[i].life <= 0 || bits[i].y < -0.6) bits.splice(i, 1);
    // a ring on each beat
    if (opt.dance && level - prevLevel > 0.18 && t - lastBeat > 0.35) { lastBeat = t; rings.push({ x: (rnd() - 0.5) * AR * 0.6, y: (rnd() - 0.5) * 0.6, at: t, w: 0.5 + level * 0.5 }); }
    prevLevel = level;
    while (rings.length > 8 || (rings.length && t - rings[0].at > 5)) rings.shift();
  }

  let lastT = null;
  function render (t, dt = 0.033) {
    if (lost || !progs.ready()) return false;
    t *= opt.speed;
    const level = typeof opt.level === 'function' ? Math.max(0, Math.min(1, opt.level() || 0)) : 0;
    gl.bindVertexArray(vao);
    if (!floorDone) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, floorFB); gl.viewport(0, 0, CW, CH);
      gl.useProgram(P.floor.p); gl.uniform2f(P.floor.u.uRes, CW, CH); gl.uniform1f(P.floor.u.uSeed, opt.seed); gl.uniform1i(P.floor.u.uOne, 1);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      floorDone = true;
      // the fish settle into their shapes before the first picture
      for (let i = 0; i < 90; i++) step(t - 3 + i / 30, 1 / 30, 0);
    }
    step(t, lastT === null ? dt : Math.min(0.05, Math.max(0, t - lastT)), level);
    lastT = t;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, CW, CH);
    const u = P.main.u;
    gl.useProgram(P.main.p);
    gl.uniform2f(u.uRes, CW, CH); gl.uniform1f(u.uTime, t); gl.uniform1f(u.uSeed, opt.seed); gl.uniform1f(u.uLevel, level); gl.uniform1i(u.uOne, 1); gl.uniform1f(u.uAR, AR);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, floorT); gl.uniform1i(u.uFloor, 0);
    const fp = new Float32Array(NF * K * 2), fi = new Float32Array(NF * 4);
    fish.forEach((f, k) => {
      for (let i = 0; i < K; i++) {
        // the swimmer's wave down the body, more towards the tail
        const [ax, ay] = f.pts[Math.max(0, i - 1)], [bx, by] = f.pts[Math.min(K - 1, i + 1)];
        const dx = ax - bx, dy = ay - by, d = Math.hypot(dx, dy) || 1;
        const amp = f.L * 0.06 * Math.pow(i / (K - 1), 1.5) * (1 + (f.flee > 0 ? 1 : 0));
        const w = Math.sin(f.phase - i * 0.55) * amp;
        fp[(k * K + i) * 2] = f.pts[i][0] - dy / d * w; fp[(k * K + i) * 2 + 1] = f.pts[i][1] + dx / d * w;
      }
      fi.set([f.L, f.Wd, f.depth, f.kind], k * 4);
    });
    gl.uniform4fv(u.uFish, fp); gl.uniform4fv(u.uFishI, fi);
    const pd = new Float32Array(NP * 4); pads.slice(0, NP).forEach((p, i) => pd.set([p.x, p.y + Math.sin(t * 0.4 + i) * 0.002, p.r, p.a], i * 4)); gl.uniform4fv(u.uPad, pd);
    const rg = new Float32Array(32); rings.forEach((r, i) => rg.set([r.x, r.y, r.at, r.w], i * 4)); gl.uniform4fv(u.uRing, rg);
    const bt = new Float32Array(64); bits.slice(-16).forEach((b, i) => bt.set([b.x, b.y, b.a, b.kind === 1 ? 1 + 0.4 * Math.max(0.01, Math.min(1, b.age * 2, b.life / 5)) : b.kind], i * 4)); gl.uniform4fv(u.uBit, bt);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    return true;
  }

  /** A tap (CSS pixels): rings and fish frightened away, or food. */
  function tap (x, y, t) {
    const px = (x - W / 2) / H, py = (H / 2 - y) / H;
    t *= opt.speed;
    rings.push({ x: px, y: py, at: t, w: 1 }); if (rings.length > 8) rings.shift();
    if (opt.tap === 'feed') { for (let i = 0; i < 5; i++) bits.push({ x: px + (rnd() - 0.5) * 0.05, y: py + (rnd() - 0.5) * 0.05, a: 0, kind: 2, life: 25 }); }
    else for (const f of fish) { const [hx, hy] = f.pts[0]; const d = Math.hypot(hx - px, hy - py); if (d < 0.3) { f.a = Math.atan2(hy - py, hx - px); f.flee = 1.2; } }
  }

  return {
    ready: () => floorDone,
    render,
    tap,
    set (o) { for (const k of ['tap', 'petals', 'dance']) if (k in o) opt[k] = o[k]; },
    // v3.65.0: on the shared canvas the context stays, with its programs, for the next scene (gl-shared.js frees the rest)
    stop () { canvas.removeEventListener('webglcontextlost', onLost); if (isShared(canvas)) return; const x = gl.getExtension('WEBGL_lose_context'); if (x) x.loseContext(); }
  };
}

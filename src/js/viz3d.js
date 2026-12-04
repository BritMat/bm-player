/**
 * viz3d: the visualiser's 3D styles (v3.64.0), drawn by the graphics card.
 *
 *   The Song's Range (Wave)   a slow flight along a valley over a sea of
 *        cloud, between mountains the music raises: the bass the peaks
 *        nearest the middle, the treble those out at the sides. The peaks
 *        catch the alpenglow, and a beat warms the light.
 *   Glass bubbles (Bubbles)   glass bubbles rise in 3D through a dark room
 *        of soft lights, bending the lights behind them, a film's colours
 *        round their rims. More and larger as the music is louder, swelling
 *        with the bass, and a beat pops the biggest well up the screen.
 *   Neon tunnel (Neon)   flying through a tunnel of glowing rings, round,
 *        six-sided and three-sided, each lit by a part of the sound. Faster
 *        with the music, a beat flashes the near rings and twists them.
 *   Liquid orb (new)   a glossy drop of coloured chrome in a dark studio,
 *        rippling, swelling and spinning with the music: the bass its big
 *        lobes, the mids its waves, the treble its fine ripples.
 *
 * Each is one full-screen shader: the mountains and the orb are found by
 * marching rays to them, the bubbles and rings worked out exactly. They take
 * the visualiser's sound (its bars, five bands, how loud, the beat) and its
 * colours. In silence nothing new comes: no bubbles, the tunnel drifts, the
 * orb rests, the mountains settle.
 *
 * Drawn on a canvas of its own over the visualiser's (as Neon's was), at a
 * size that suits the machine: each style starts at its own share of the
 * screen's pixels and goes down a step when frames come late, up again
 * slowly when they come on time. The programs are built without holding the
 * app up (gl-build.js), and until they are ready the flat style draws.
 * Without WebGL 2, in Lite, on the Low quality setting, or where the
 * graphics are drawn by the processor (no graphics card: unless asked, for
 * the checks), make() gives null and the flat styles draw, as before.
 */

import { programs } from './scenes/gl-build.js';

const HEAD = `#version 300 es
precision highp float;
out vec4 o;
uniform vec2 uRes; uniform float uTime, uLoud, uPunch, uBeat; uniform float uB[5]; uniform vec3 uC0, uC1, uC2;
uniform int uOne;
float h21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
`;

const VS = `#version 300 es
void main(){ vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2); gl_Position = vec4(p * 2. - 1., 0., 1.); }`;

const FS = {
  range: HEAD + `
uniform sampler2D uLand;      // mountains, a tile of ridged noise
uniform sampler2D uSpec;      // the sound across the range: 64 levels, low in the middle, high at the sides
uniform float uFly;           // how far we have flown
float spec(float x){ return texture(uSpec, vec2(clamp(abs(x) / 10.0, 0.0, 1.0), 0.5)).r; }
float land(vec2 p){
  float big = texture(uLand, p * 0.030).r;
  float m = 0.45 + 1.2 * spec(p.x);                                        // the music raises the peaks
  float valley = smoothstep(1.0, 5.0, abs(p.x));                             // a valley to fly along
  float h = big * big * 9.5 * m * (0.10 + 0.90 * valley);
  h += texture(uLand, p * 0.13).r * 0.45 * (0.3 + 0.7 * valley);
  return h - 0.9;                                                            // the valley floor under the clouds
}
float cloud(vec2 p){
  float a = texture(uLand, p * 0.045 + vec2(uTime * 0.004, 0.0)).r;
  float b = texture(uLand, p * 0.15 - vec2(0.0, uTime * 0.006)).r;
  return 0.08 + 0.46 * smoothstep(0.15, 0.80, a * 0.7 + b * 0.4);
}
vec3 glowCol(){ return mix(vec3(1.0, 0.56, 0.40), uC1, 0.45); }           // the alpenglow, a touch of the chosen colours
vec3 horizon(vec3 rd);
vec3 sky(vec3 rd, vec3 sun){
  float y = rd.y;
  vec3 top = mix(vec3(0.06, 0.08, 0.15), uC0 * 0.6, 0.25);
  vec3 c = mix(vec3(0.62, 0.55, 0.60), top, smoothstep(-0.02, 0.45, y));
  c = mix(c, glowCol() * 0.95, exp(-max(y, 0.0) * 14.0) * 0.75);            // the warm band at the horizon
  float s = max(dot(rd, sun), 0.0);
  c += glowCol() * (pow(s, 14.0) * 0.30 + smoothstep(0.9993, 0.9997, s) * 1.6) * (1.0 + 0.7 * uPunch);
  return c;
}
vec3 horizon(vec3 rd){                                       // the air far off: the sky low down, without the sun
  vec3 top = mix(vec3(0.06, 0.08, 0.15), uC0 * 0.6, 0.25);
  vec3 c = mix(vec3(0.46, 0.50, 0.62), top, 0.15);
  return mix(c, glowCol() * 0.95, 0.22) * 0.9;
}
void main(){
  vec2 uv = (gl_FragCoord.xy - 0.5 * uRes) / uRes.y;
  vec3 ro = vec3(sin(uTime * 0.05) * 0.6, 1.70 + 0.12 * sin(uTime * 0.11), uFly);
  vec3 rd = normalize(vec3(uv.x, uv.y - 0.17, 1.35));
  vec3 sun = normalize(vec3(0.85, 0.16, -0.45));             // low, behind and to the right: the peaks ahead glow
  vec3 col = sky(rd, sun);
  // march over the land and the cloud tops together
  float t = 0.4, hit = -1.0; bool isCloud = false;
  for (int i = 0; i < 120 * uOne; i++) {
    vec3 p = ro + rd * t;
    float dl = p.y - land(p.xz), dc = p.y > 0.6 ? p.y - 0.54 : p.y - cloud(p.xz);   // the clouds are no higher than 0.54
    float d = min(dl, dc);
    if (d < 0.002 * t) { hit = t; isCloud = dc < dl; break; }
    t += max(0.012, d * 0.36);
    if (t > 110.0) break;
  }
  if (hit < 0.0 && rd.y < 0.03) col = mix(horizon(rd), col, smoothstep(-0.01, 0.03, rd.y));   // the far cloud, not a gap
  if (hit > 0.0 && !isCloud) {
    vec3 p = ro + rd * hit;
    vec2 e = vec2(0.03, 0.0);
    vec3 n = normalize(vec3(land(p.xz - e.xy) - land(p.xz + e.xy), 2.0 * e.x, land(p.xz - e.yx) - land(p.xz + e.yx)));
    float dif = max(dot(n, sun), 0.0);
    float det = texture(uLand, p.xz * 0.5).r;
    n = normalize(n + vec3(det - 0.5, 0.0, texture(uLand, p.xz * 0.5 + 0.37).r - 0.5) * 0.35);   // the fine rock, in the light only
    float snow = smoothstep(0.30, 0.60, n.y + 0.25 * (det - 0.5)) * smoothstep(0.5, 1.4, p.y + det * 0.6);
    vec3 rock = mix(vec3(0.06, 0.07, 0.09), vec3(0.12, 0.14, 0.18), det);
    vec3 alb = mix(rock, vec3(0.90, 0.92, 0.96), snow);
    vec3 warm = glowCol() * (1.55 + 0.8 * uPunch);
    vec3 cool = mix(vec3(0.24, 0.31, 0.50), uC0, 0.2);
    vec3 c = alb * (warm * pow(dif, 1.1) + cool * (0.28 + 0.32 * n.y));
    c = mix(c, vec3(0.30, 0.35, 0.50), smoothstep(1.0, 0.2, p.y) * 0.7);       // the mist at the clouds' level
    float fog = 1.0 - exp(-hit * 0.035);
    col = mix(c, horizon(rd), fog);
  } else if (hit > 0.0) {
    // cloud tops: soft, lit warm on the side to the sun, blue-grey in their hollows, glowing at thin edges
    vec3 p = ro + rd * hit;
    vec2 e = vec2(0.16, 0.0);
    vec3 n = normalize(vec3(cloud(p.xz - e.xy) - cloud(p.xz + e.xy), 2.0 * e.x, cloud(p.xz - e.yx) - cloud(p.xz + e.yx)));
    float lit = clamp(dot(n, sun) * 0.6 + 0.4, 0.0, 1.0);
    float top = smoothstep(0.10, 0.52, p.y);
    vec3 c = mix(vec3(0.46, 0.51, 0.66), vec3(0.93, 0.93, 0.96), top);
    c = c * (0.55 + 0.55 * lit) + glowCol() * pow(lit, 3.0) * top * (0.45 + 0.5 * uPunch);
    float fog = 1.0 - exp(-hit * 0.03);
    col = mix(c, horizon(rd), fog);
    col = mix(col, horizon(rd) * 1.05, (1.0 - n.y) * 0.35);     // soft at their edges
  }
  col = pow(col, vec3(0.95));
  o = vec4(col, 1.0);
}`,
  bubbles: HEAD + `
uniform vec4 uBub[18];     // x y z, radius (0: none); far to near
uniform vec2 uPop[18];     // how far through popping (0 whole, 1 gone), its film's own turn
uniform vec4 uLit[9];    // the lights behind: x y, size, which colour (0 to 1) ; strength in uLitK
uniform float uLitK[9];
vec3 pal(float f){ return f < 0.5 ? mix(uC1, uC2, f * 2.0) : mix(uC2, uC1 * 0.6 + uC0, f * 2.0 - 1.0); }
// what is behind: a dark room in the colours, soft lights out of focus
vec3 back(vec2 p){
  vec3 c = mix(uC0 * 0.35, uC0 * 0.08, smoothstep(-0.6, 0.7, p.y)) + uC1 * 0.05 * (1.0 - length(p) * 0.6);
  for (int i = 0; i < 9 * uOne; i++) {
    vec4 l = uLit[i];
    float d = length(p - l.xy) / l.z;
    float disc = smoothstep(1.0, 0.9, d) * (0.6 + 0.4 * smoothstep(0.3, 1.0, d));   // a lens's bright rim
    c += pal(l.w) * disc * uLitK[i];
  }
  return c;
}
// thin-film colours: a soap or glass film shimmers by its thickness
vec3 film(float t){ return 0.5 + 0.5 * cos(6.2831 * (vec3(0.0, 0.33, 0.67) + t)); }
void main(){
  vec2 uv = (gl_FragCoord.xy - 0.5 * uRes) / uRes.y;
  vec3 ro = vec3(0.0), rd = normalize(vec3(uv, -1.6));
  vec2 bp = uv;                                   // where the back is seen from here: bent by the nearest bubble
  vec3 col = vec3(0.0); float cover = 0.0;
  vec3 lay = vec3(0.0); float trans = 1.0;
  // far to near: each bubble lets most light through and adds its shine
  for (int i = 0; i < 18 * uOne; i++) {
    vec4 b = uBub[i];
    if (b.w <= 0.0) continue;
    vec2 pop = uPop[i];
    float r = b.w * (1.0 + 0.25 * pop.x);
    vec3 oc = ro - b.xyz;
    float h = dot(oc, rd), c = dot(oc, oc) - r * r, disc = h * h - c;
    if (disc <= 0.0) continue;
    float t = -h - sqrt(disc);
    vec3 p = ro + rd * t, n = normalize(p - b.xyz);
    float ct = max(dot(n, -rd), 0.0);
    float fr = 0.04 + 0.96 * pow(1.0 - ct, 3.0);
    // the light behind, seen through the glass: turned over and drawn in, as a lens does
    vec2 bent = b.xy / max(-b.z, 0.5) * 1.6 + (uv - b.xy / max(-b.z, 0.5) * 1.6) * -0.55 + n.xy * 0.05;
    vec3 thru = back(bent) * 1.15;
    // the shine: a window above left, a second light low right, the film's colours round the rim
    vec3 R = reflect(rd, n);
    float win = smoothstep(0.84, 0.88, dot(R, normalize(vec3(-0.45, 0.75, 0.45))));
    float win2 = smoothstep(0.93, 0.96, dot(R, normalize(vec3(0.6, -0.2, 0.75)))) * 0.6;
    vec3 tint = film(ct * 2.2 + pop.y + p.y * 0.4);
    vec3 rim = mix(uC2, tint, 0.55) * pow(1.0 - ct, 2.5) * 1.3;
    vec3 room = mix(uC0 * 0.5 + 0.03, uC1 * 0.30 + uC2 * 0.10, R.y * 0.5 + 0.5) * (0.25 + 0.75 * fr);   // the room, seen in the glass
    float caustic = smoothstep(0.55, 0.95, dot(n, normalize(vec3(0.45, -0.65, 0.6)))) * (1.0 - fr);      // light gathered low inside
    vec3 shine = rim + room + mix(uC2, vec3(1.0), 0.4) * caustic * 0.35 + vec3(1.0) * (win * 1.8 + win2);
    float fade = 1.0 - pop.x;
    lay = mix(lay, thru, fade * (1.0 - fr * 0.6));
    lay += shine * fade;
    cover = max(cover, fade);
    // a popping bubble leaves a ring of light
  }
  vec3 bg = back(uv);
  col = mix(bg, lay, cover);
  col += lay * 0.0;
  col = col / (1.0 + col * 0.25);
  o = vec4(col, 1.0);
}`,
  tunnel: HEAD + `
uniform float uZ, uTwist;           // how far we have flown; how far the rings have turned
const float SP = 1.25;               // between rings
const float PI = 3.14159265;
// the outline of a ring with n sides (round when n is large), at angle a: its radius there
float poly(float a, float n){ float s = 2.0 * PI / n; float m = mod(a, s) - 0.5 * s; return cos(PI / n) / cos(m); }
vec3 ringCol(float k){
  float f = fract(k * 0.2);
  vec3 c = f < 0.4 ? mix(uC1, uC2, f / 0.4) : f < 0.8 ? mix(uC2, uC1 * 0.7 + uC0 * 0.6, (f - 0.4) / 0.4) : mix(uC1 * 0.7 + uC0 * 0.6, uC1, (f - 0.8) / 0.2);
  return c;
}
void main(){
  vec2 uv = (gl_FragCoord.xy - 0.5 * uRes) / uRes.y;
  // a little sway, as if flown by hand
  vec2 sway = vec2(sin(uTime * 0.37), cos(uTime * 0.29)) * 0.12;
  vec3 rd = normalize(vec3(uv * 1.25 + sway * 0.25, 1.0));
  vec3 ro = vec3(sway * 0.35, 0.0);
  float R = 1.0;
  vec3 col = vec3(0.0);
  // the wall: where the ray meets the tube, faint lines along it and the rings' light on it
  float rxy = length(rd.xy);
  float tw = R / max(rxy, 1e-3);
  vec3 pw = ro + rd * tw;
  float zw = pw.z + uZ, aw = atan(pw.y, pw.x) + zw * 0.25 + uTwist;
  float rails = pow(abs(cos(aw * 3.0)), 400.0) * 0.6;
  float near = abs(fract(zw / SP + 0.5) - 0.5) * SP;
  float fog = exp(-tw * 0.10);
  col += uC0 * (0.05 + 0.03 * uLoud) * fog + mix(uC1, uC2, 0.5) * rails * fog * (0.2 + 0.8 * uB[2]);
  col += ringCol(floor(zw / SP + 0.5)) * exp(-near * near * 18.0) * 0.18 * fog;
  // the rings, each a glowing outline floating in the tube, lit by its part of the sound
  float k0 = floor(uZ / SP) + 1.0;
  for (int i = 0; i < 14 * uOne; i++) {
    float k = k0 + float(i);
    float zr = k * SP - uZ;                                  // its distance ahead
    if (zr < 0.05) continue;
    float t = (zr - ro.z) / rd.z;
    vec2 q = ro.xy + rd.xy * t;
    float sides = mod(k, 3.0) == 0.0 ? 6.0 : mod(k, 3.0) == 1.0 ? 3.0 : 40.0;
    float turn = uTwist * (mod(k, 2.0) == 0.0 ? 1.0 : -1.3) + k * 0.4;
    float r = length(q), a = atan(q.y, q.x) - turn;
    float band = mod(k, 5.0);
    float lv = band < 0.5 ? uB[0] : band < 1.5 ? uB[1] : band < 2.5 ? uB[2] : band < 3.5 ? uB[3] : uB[4];
    float size = 0.82 * (0.86 + 0.18 * lv) * (1.0 + 0.06 * uPunch);
    float d = abs(r - size * poly(a, sides));
    float w = 0.006 + 0.004 * t;                             // thin and sharp, a little softer far off
    float glow = 0.006 / (d + w) + exp(-d * d / (w * w)) * 0.9;
    float core = exp(-d * d / (w * w * 0.16));
    float fade = exp(-zr * 0.16) * smoothstep(0.05, 0.6, zr);
    float lit = fade * (0.25 + 1.4 * lv + 1.0 * uPunch * exp(-zr * 0.5));
    col += ringCol(k) * glow * lit + vec3(1.0) * core * lit * 0.35;
  }
  float m = max(col.r, max(col.g, col.b));
  col *= (1.0 - exp(-m * 1.3)) / max(m, 1e-4) * 1.05;            // brighter without washing to white
  float a = clamp(max(col.r, max(col.g, col.b)) * 1.3, 0.0, 1.0);
  o = vec4(col, a);
}`,
  orb: HEAD + `
uniform mat3 uRot;
vec3 env(vec3 r){
  // a studio seen in the drop: dark walls in the colours, a horizon glow, a big white softbox
  // above left, a coloured strip to the right, the colour's light from below
  float y = r.y;
  vec3 c = mix(uC0 * 0.25, uC0 * 0.9 + uC1 * 0.12, smoothstep(-0.3, 1.0, y));
  c += uC1 * 0.9 * exp(-y * y * 60.0) * (0.6 + 0.8 * uLoud);
  vec2 k = vec2(r.x + 0.45, y - 0.55);
  c += vec3(1.0, 0.98, 0.94) * 3.0 * smoothstep(0.30, 0.26, abs(k.x)) * smoothstep(0.20, 0.16, abs(k.y));
  c += uC2 * 2.2 * smoothstep(0.07, 0.04, abs(r.x - 0.75)) * smoothstep(-0.3, -0.2, y) * smoothstep(0.75, 0.65, y);
  c += uC1 * (0.5 + 1.5 * uPunch) * smoothstep(-0.55, -1.0, y);
  return c;
}
float disp(vec3 n){
  float t = uTime;
  float lo = sin(2.1 * n.x + t * 0.71) * sin(2.4 * n.y - t * 0.53) * sin(1.8 * n.z + t * 0.62);
  float md = sin(5.2 * n.x - t * 1.3 + 2.0 * n.y) * sin(4.7 * n.z + t * 1.1) * sin(5.5 * n.y + t * 0.9);
  float hi = sin(12.0 * n.x + t * 3.1) * sin(13.0 * n.y - t * 2.7) * sin(11.0 * n.z + t * 2.9);
  return lo * (0.025 + 0.12 * uB[0]) + md * (0.008 + 0.05 * (uB[1] + uB[2])) + hi * (0.002 + 0.018 * (uB[3] + uB[4]));
}
float R(){ return 0.70 * (1.0 + 0.10 * uB[0] + 0.07 * uPunch); }
float map(vec3 p){
  vec3 q = uRot * p;
  float l = length(q);
  return (l - R() - disp(q / max(l, 1e-3))) * 0.62;
}
vec3 nor(vec3 p){
  vec2 e = vec2(0.002, 0.0);
  return normalize(vec3(map(p + e.xyy) - map(p - e.xyy), map(p + e.yxy) - map(p - e.yxy), map(p + e.yyx) - map(p - e.yyx)));
}
void main(){
  vec2 uv = (gl_FragCoord.xy - 0.5 * uRes) / uRes.y;
  vec3 ro = vec3(0.0, 0.0, 3.4), rd = normalize(vec3(uv, -1.55));
  // the halo behind it, and the beat's flash
  float rr = length(uv);
  vec3 bg = uC1 * (0.10 + 0.25 * uLoud + 0.25 * uPunch) * exp(-rr * rr * 3.5) + uC2 * 0.05 * exp(-rr * rr * 12.0);
  float a = clamp(max(bg.r, max(bg.g, bg.b)) * 1.4, 0.0, 1.0);
  // march to the drop (bounded: inside a sphere round it)
  float b = dot(ro, rd), cc = dot(ro, ro) - 1.25 * 1.25, h = b * b - cc;
  vec3 col = bg;
  if (h > 0.0) {
    float t = -b - sqrt(h), tEnd = -b + sqrt(h), hit = -1.0;
    for (int i = 0; i < 64 * uOne; i++) {
      float d = map(ro + rd * t);
      if (d < 0.0008) { hit = t; break; }
      t += d;
      if (t > tEnd) break;
    }
    if (hit > 0.0) {
      vec3 p = ro + rd * hit, n = nor(p), r = reflect(rd, n);
      float fr = pow(1.0 - max(dot(n, -rd), 0.0), 5.0);
      vec3 f0 = mix(uC1, vec3(1.0), 0.45) * 0.75;                            // a coloured metal, like liquid chrome
      col = env(r) * (f0 + (1.0 - f0) * fr);
      col += uC1 * 0.06 * (0.3 + uB[0]) * (1.0 - fr);
      a = 1.0;
    }
  }
  col = col / (1.0 + col * 0.35);                                        // soft highlights
  o = vec4(col, a);
}`,
};

/* The colours, three for each choice (dark, main, light), as the flat styles
   take them (viz-art.js tone): Original is each style's own. */
const ORIGINAL = {
  range:   [[0.10, 0.12, 0.25], [1.00, 0.56, 0.40], [0.90, 0.92, 0.96]],   // night blue, alpenglow, snow
  bubbles: [[0.05, 0.10, 0.16], [1.00, 0.48, 0.16], [0.30, 0.90, 0.58]],   // orange and green, as the flat Bubbles
  tunnel:  [[0.10, 0.05, 0.25], [0.48, 0.36, 1.00], [1.00, 0.36, 0.70]],   // blue-violet to pink
  orb:     [[0.10, 0.06, 0.22], [0.56, 0.36, 1.00], [0.36, 0.86, 1.00]],   // violet chrome, a cyan light
};
const SETS = {
  fire: [[0.35, 0.05, 0.02], [1.00, 0.42, 0.10], [1.00, 0.85, 0.45]],
  ice:  [[0.04, 0.16, 0.30], [0.30, 0.75, 0.95], [0.85, 0.97, 1.00]],
  mono: [[0.10, 0.10, 0.11], [0.60, 0.60, 0.62], [0.95, 0.95, 0.96]],
};
function hsl (h, s, l) {
  h = ((h % 360) + 360) % 360 / 60;
  const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs(h % 2 - 1)), m = l - c / 2;
  const [r, g, b] = h < 1 ? [c, x, 0] : h < 2 ? [x, c, 0] : h < 3 ? [0, c, x] : h < 4 ? [0, x, c] : h < 5 ? [x, 0, c] : [c, 0, x];
  return [r + m, g + m, b + m];
}
let ACCENT = { th: null, h: 230 };
function accentHue () {
  const th = document.documentElement.getAttribute('data-theme');
  if (ACCENT.th !== th) {
    ACCENT = { th, h: 230 };
    const c = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim(), m = /^#?([0-9a-f]{6})$/i.exec(c);
    if (m) {
      const [r, g, b] = [0, 2, 4].map(i => parseInt(m[1].slice(i, i + 2), 16) / 255);
      const mx = Math.max(r, g, b), d = mx - Math.min(r, g, b);
      if (d) ACCENT.h = ((mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4) * 60 + 360) % 360;
    }
  }
  return ACCENT.h;
}
export function palette (colors, style, t) {
  if (SETS[colors]) return SETS[colors];
  if (colors === 'theme') { const h = accentHue(); return [hsl(h, 0.6, 0.12), hsl(h, 0.85, 0.6), hsl(h + 40, 0.8, 0.78)]; }
  if (colors === 'rainbow') { const h = t * 20; return [hsl(h, 0.6, 0.12), hsl(h + 120, 0.95, 0.6), hsl(h + 240, 0.95, 0.7)]; }
  return ORIGINAL[style];
}

/* The mountains: a tile of ridged noise that wraps, five octaves, made once. */
function landTile (n = 256) {
  const rnd = new Float32Array(64 * 64); let s = 7;
  for (let i = 0; i < rnd.length; i++) { s = (s * 16807) % 2147483647; rnd[i] = s / 2147483647; }
  const at = (x, y, p) => rnd[((y % p + p) % p) * 64 + ((x % p + p) % p)];
  const vn = (x, y, p) => {
    const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi, u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
    const a = at(xi, yi, p), b = at(xi + 1, yi, p), c = at(xi, yi + 1, p), d = at(xi + 1, yi + 1, p);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  };
  const out = new Float32Array(n * n);                 // in floats (a half-float texture): 256 steps showed as terraces on the peaks
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    let h = 0, amp = 0.55, w = 0, prev = 1;
    for (let o = 0, p = 4; o < 5; o++, p *= 2) {
      const r = 1 - Math.abs(vn(x / n * p, y / n * p, p) * 2 - 1), v = r * r * prev;
      h += v * amp; w += amp; prev = Math.min(1, v * 1.6); amp *= 0.5;
    }
    out[y * n + x] = Math.max(0, Math.min(1, h / w));
  }
  return out;
}

/* Each style's own moving parts, stepped by the clock; made counts what the
   music made (bubbles, beats acted on), which silence stops. */
const N_BUB = 18, N_LIT = 9;
const STATE = {
  range: () => ({ fly: 0, sp: new Float32Array(64), made: 0 }),
  bubbles: () => ({ bubs: [], lights: null, spawn: 0, lastBeat: -1, seed: 1, made: 0 }),
  tunnel: () => ({ z: 0, twist: 0, lastBeat: -1, made: 0 }),
  orb: () => ({ spin: 0, lastBeat: -1, made: 0 }),
};
function rnd (st) { st.seed = (st.seed * 16807) % 2147483647; return st.seed / 2147483647; }
const STEP = {
  range (st, t, dt, a) {
    st.fly += (a.quiet ? 0.5 : 0.9 + 1.2 * a.loud) * dt;
    for (let i = 0; i < 64; i++) { const v = a.quiet ? 0 : a.spec[i], k = v > st.sp[i] ? 0.35 : 0.06; st.sp[i] += (v - st.sp[i]) * k * Math.min(2, dt * 30); }
    if (!a.quiet && a.beatN !== st.lastBeat) { st.lastBeat = a.beatN; st.made++; }
  },
  bubbles (st, t, dt, a) {
    const asp = a.W / Math.max(1, a.H);
    if (!st.lights) { st.lights = []; for (let i = 0; i < N_LIT; i++) st.lights.push({ x: (rnd(st) * 2 - 1) * asp * 0.55, y: rnd(st) * 1.0 - 0.5, s: 0.04 + rnd(st) * 0.10, c: rnd(st), v: rnd(st) }); }
    if (!a.quiet) {
      st.spawn += dt * (0.8 + 4.0 * a.loud);
      while (st.spawn > 1 && st.bubs.filter(b => !b.pop).length < N_BUB - 2) {
        st.spawn -= 1; st.made++;
        st.bubs.push({ x: (rnd(st) * 2 - 1) * asp * 0.5 / 0.615 * 1.05, y: -1.05, z: -2.6 - rnd(st) * 3.5, r: 0.06 + rnd(st) * 0.16 * (0.5 + a.loud), vy: 0.12 + rnd(st) * 0.18, ph: rnd(st) * 6.28, pop: 0, film: rnd(st) });
      }
      if (st.spawn > 1) st.spawn = 1;
      if (a.beatN !== st.lastBeat) {                                   // a beat pops the biggest bubble well up the screen
        st.lastBeat = a.beatN;
        const c = st.bubs.filter(b => !b.pop && b.y > -0.2).sort((p, q) => q.r - p.r)[0];
        if (c && a.strength > 0.5) c.pop = 0.001;
      }
    }
    for (const b of st.bubs) { b.y += (b.vy + 0.15 * a.bands[1]) * dt; b.x += Math.sin(t * 0.9 + b.ph) * 0.05 * dt; if (b.pop) b.pop += dt * 4; }
    for (let i = st.bubs.length - 1; i >= 0; i--) if (st.bubs[i].pop >= 1 || st.bubs[i].y > 1.2) st.bubs.splice(i, 1);
    for (const l of st.lights) { l.x += Math.sin(t * 0.13 + l.v * 9) * 0.02 * dt; l.y += Math.cos(t * 0.11 + l.v * 7) * 0.02 * dt; }
  },
  tunnel (st, t, dt, a) {
    st.z += (a.quiet ? 0.4 : 1.6 + 2.2 * a.loud + 5.0 * a.punch) * dt;
    st.twist += (0.15 + (a.quiet ? 0 : 1.2 * a.punch)) * dt;
    if (!a.quiet && a.beatN !== st.lastBeat) { st.lastBeat = a.beatN; st.made++; }
  },
  orb (st, t, dt, a) {
    st.spin += (0.25 + (a.quiet ? 0 : 0.9 * a.bands[2] + 1.5 * a.punch)) * dt;
    if (!a.quiet && a.beatN !== st.lastBeat) { st.lastBeat = a.beatN; st.made++; }
  },
};

/* Each style's size, as a share of the visualiser's pixels: it starts at its
   own step (the mountains cost the most) and moves down a step when frames
   come late, up again when they have come on time for a while. */
const SCALES = [1, 0.8, 0.64, 0.5, 0.4, 0.32];
const START = { range: 2, bubbles: 0, tunnel: 0, orb: 1 };

function softwareGL (gl) {
  try {
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    return /swiftshader|llvmpipe|software|basic render/i.test(String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER) || ''));
  } catch (_) { return false; }
}

export class Viz3D {
  /** A 3D layer on this canvas, or null: no WebGL 2, or graphics drawn by the processor unless forced. */
  static make (canvas, { force = false } = {}) {
    try { return new Viz3D(canvas, force); } catch (e) { console.warn('[BM Player] the 3D visualisers are not available here, the flat ones draw:', e?.message || e); return null; }
  }

  constructor (canvas, force) {
    const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
    if (!gl) throw new Error('no WebGL 2');
    if (!force && softwareGL(gl)) { try { gl.getExtension('WEBGL_lose_context')?.loseContext(); } catch (_) {} throw new Error('the graphics are drawn by the processor'); }
    this.canvas = canvas; this.gl = gl; this.lost = false;
    this._onLost = e => { e.preventDefault(); this.lost = true; };
    canvas.addEventListener('webglcontextlost', this._onLost, false);
    this.S = {}; this.failed = {}; this.level = { ...START }; this.best = { ...START };
    // drawn by the processor (only when asked, for the checks): the smallest size from the start
    if (softwareGL(gl)) for (const k in this.level) this.level[k] = this.best[k] = SCALES.length - 1;
    this._gaps = []; this._goodSince = 0;
    this._spec = new Float32Array(64);
  }

  destroy () {
    try { this.canvas.removeEventListener('webglcontextlost', this._onLost); } catch (_) {}
    try { this.gl.getExtension('WEBGL_lose_context')?.loseContext(); } catch (_) {}
  }

  /** How many things the music has made in this style (bubbles, beats acted on): silence makes none. */
  made (style) { return this.S[style]?.st.made || 0; }
  /** What it is doing, for the diagnostics and the checks. */
  info (style) { const k = SCALES[this.level[style] ?? 0]; return { style, scale: k, w: this.canvas.width, h: this.canvas.height, ready: !!this.S[style]?.ok }; }

  _textures () {
    if (this._land) return;
    const gl = this.gl, tex = (unit, w, h, data, wrap) => {
      const t = gl.createTexture(); gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      if (data instanceof Float32Array) gl.texImage2D(gl.TEXTURE_2D, 0, gl.R16F, w, h, 0, gl.RED, gl.FLOAT, data);
      else gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, w, h, 0, gl.RED, gl.UNSIGNED_BYTE, data);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
      return t;
    };
    this._land = tex(0, 256, 256, landTile(), gl.REPEAT);
    this._sp8 = new Uint8Array(64);
    this._specT = tex(1, 64, 1, this._sp8, gl.CLAMP_TO_EDGE);
  }

  // Late frames: a step smaller. On time for eight seconds: a step back up, no higher than the style's own.
  _pace (style, now, want) {
    const g = this._gaps;
    if (this._paceStyle !== style) { this._paceStyle = style; g.length = 0; this._prev = 0; this._goodSince = now; }
    const gap = this._prev ? now - this._prev : 0;
    this._prev = now;
    // a frame four times late: a step down at once, not after thirty of them
    if (gap > want * 4 && gap < 0.5 && this.level[style] < SCALES.length - 1) { this.level[style]++; g.length = 0; this._goodSince = now; return; }
    if (gap && gap < 0.5) g.push(gap);
    if (g.length < 30) return;
    const m = [...g].sort((a, b) => a - b)[15]; g.length = 0;
    if (m > want * 1.5 + 0.004 && this.level[style] < SCALES.length - 1) { this.level[style]++; this._goodSince = now; }
    else if (m < want * 1.15 + 0.002) { if (now - this._goodSince > 8 && this.level[style] > this.best[style]) { this.level[style]--; this._goodSince = now; } }
    else this._goodSince = now;
  }

  /**
   * Draws a style for this frame from the visualiser's sound (viz: _getFreq,
   * _loudness, beat, opts, canvas) and its bands (bandsOf). False while its
   * program is building, or if it cannot be drawn: the flat style draws then.
   */
  draw (style, viz, bandsOf, want = 1 / 60) {
    const gl = this.gl;
    if (this.lost || this.failed[style] || gl.isContextLost()) return false;
    let S = this.S[style];
    if (!S) { const pr = programs(gl); S = this.S[style] = { pr, h: pr.make(VS, FS[style], []), st: STATE[style](), ok: false, last: 0 }; }
    try { if (!S.pr.ready()) return false; } catch (e) { console.warn('[BM Player] a 3D visualiser did not build, the flat one draws:', e?.message || e); this.failed[style] = true; return false; }
    S.ok = true;
    const now = performance.now() / 1000, dt = S.last ? Math.min(0.1, Math.max(0.001, now - S.last)) : 1 / 60;
    S.last = now;
    // the sound: the bars, spread over 64; five bands; how loud; the beat
    const freq = viz._getFreq(), n = freq.length, spec = this._spec;
    for (let i = 0; i < 64; i++) { const x = i / 63 * (n - 1), j = Math.floor(x), f = x - j; spec[i] = ((freq[j] || 0) * (1 - f) + (freq[Math.min(n - 1, j + 1)] || 0) * f) / 255; }
    const loud = viz._loudness(), beat = viz.beat || {};
    const a = { spec, bands: bandsOf(freq), loud, punch: beat.punch || 0, beatN: beat.n || 0, strength: beat.strength || 0, quiet: !(loud > 0.01), W: viz.canvas.width, H: viz.canvas.height };
    if (a.quiet) a.punch = 0;
    STEP[style](S.st, now, dt, a);
    this._pace(style, now, want);
    const k = SCALES[this.level[style]], c = this.canvas;
    const W = Math.max(2, Math.round(viz.canvas.width * k)), H = Math.max(2, Math.round(viz.canvas.height * k));
    if (c.width !== W) c.width = W;
    if (c.height !== H) c.height = H;
    const u = S.h.u, pal = palette(viz.opts?.colors, style, now);
    gl.useProgram(S.h.p);
    gl.uniform2f(u.uRes, W, H); gl.uniform1f(u.uTime, now); gl.uniform1f(u.uLoud, loud);
    gl.uniform1f(u.uPunch, a.punch); gl.uniform1f(u.uBeat, a.beatN % 1000);
    if (u.uB) gl.uniform1fv(u.uB, a.bands.slice(0, 5));
    gl.uniform3fv(u.uC0, pal[0]); gl.uniform3fv(u.uC1, pal[1]); gl.uniform3fv(u.uC2, pal[2]);
    gl.uniform1i(u.uOne, 1);
    this['_u_' + style](S.st, u, a, now, W, H);
    gl.viewport(0, 0, W, H); gl.disable(gl.BLEND);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    return true;
  }

  _u_range (st, u) {
    const gl = this.gl; this._textures();
    for (let i = 0; i < 64; i++) this._sp8[i] = Math.round(Math.min(1, st.sp[i]) * 255);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this._specT);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 64, 1, gl.RED, gl.UNSIGNED_BYTE, this._sp8);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this._land);
    gl.uniform1i(u.uLand, 0); gl.uniform1i(u.uSpec, 1); gl.uniform1f(u.uFly, st.fly % 10000);
  }

  _u_bubbles (st, u, a, now) {
    const gl = this.gl;
    const sorted = [...st.bubs].sort((p, q) => p.z - q.z).slice(-N_BUB);
    const B = this._B || (this._B = new Float32Array(N_BUB * 4)), PP = this._PP || (this._PP = new Float32Array(N_BUB * 2));
    B.fill(0); PP.fill(0);
    const swell = 1 + 0.10 * a.bands[0] + 0.12 * a.punch;
    sorted.forEach((b, i) => { const s = -b.z / 2.6; B.set([b.x * s, b.y * s, b.z, b.r * swell * s], i * 4); PP.set([b.pop, b.film + now * 0.05], i * 2); });
    gl.uniform4fv(u.uBub, B); gl.uniform2fv(u.uPop, PP);
    const L = this._L || (this._L = new Float32Array(N_LIT * 4)), K = this._K || (this._K = new Float32Array(N_LIT));
    (st.lights || []).forEach((l, i) => { L.set([l.x, l.y, l.s, l.c], i * 4); K[i] = 0.25 + 0.9 * (a.quiet ? 0.1 : a.bands[i % 5]); });
    gl.uniform4fv(u.uLit, L); gl.uniform1fv(u.uLitK, K);
  }

  _u_tunnel (st, u) { this.gl.uniform1f(u.uZ, st.z); this.gl.uniform1f(u.uTwist, st.twist); }

  _u_orb (st, u) {
    const y = st.spin * 0.6, x = 0.35 * Math.sin(st.spin * 0.27);
    const cy = Math.cos(y), sy = Math.sin(y), cx = Math.cos(x), sx = Math.sin(x);
    this.gl.uniformMatrix3fv(u.uRot, false, [cy, sx * sy, -cx * sy, 0, cx, sx, sy, -sx * cy, cx * cy]);
  }
}

/** The 3D style that stands in for each of the visualiser's styles. */
export const STYLE_3D = { wave: 'range', bubbles: 'bubbles', neon: 'tunnel', orb: 'orb' };

/**
 * The Tools tab's photo tools (v3.72.0): the ones that work on a picture's
 * pixels. Filters, art effects, ASCII art, parts hidden under a blur, a
 * plain background taken off, the picture as colour blind eyes see it, and
 * all of a photo's details.
 *
 * Each shows a small copy as you change things (900 pixels across at most)
 * and does the work on the whole picture only when it is saved, so a big
 * photo stays quick to try things on. The pure parts (applyFilter, keyOut,
 * seeAs, asciiOf, exifAll) are exported for the checks.
 */
import { h, field, row, input, select, check, buttons, drop, status, save, imageOf, canvasBlob, baseName, copy, facts, fmtBytes, textOut } from './ui.js';

const IMG = 'image/*,.heic,.avif';
const VIEW_W = 900, VIEW_H = 560;
const canvas = (w, hh) => { const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(hh)); return c; };
const ctx2d = c => c.getContext('2d', { willReadFrequently: true });
const clamp = v => v < 0 ? 0 : v > 255 ? 255 : v;
const lum = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
const hexRgb = s => { const m = /^#?([0-9a-f]{6})$/i.exec(String(s || '')); const n = m ? parseInt(m[1], 16) : 0; return [n >> 16 & 255, n >> 8 & 255, n & 255]; };
/** A slider with its number beside it: .box goes in a field. */
const slider = (v, min, max, unit = '%') => { const r = input(String(v), { type: 'range', min, max, step: 1 }), val = h('span', { class: 'tl-val', text: v + unit }); r.addEventListener('input', () => { val.textContent = r.value + unit; }); r.box = h('div', { class: 'tl-range' }, r, val); return r; };
const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / ((b - a) || 1e-6))); return t * t * (3 - 2 * t); };
const extOf = f => /png$/i.test(f?.type || f?.name || '') ? 'png' : /webp$/i.test(f?.type || f?.name || '') ? 'webp' : 'jpg';
const TYPES = { webp: 'image/webp', jpg: 'image/jpeg', png: 'image/png' };
// a preview drawn at most once a frame, however fast a slider moves
const later = fn => { let q = 0; return () => { if (!q) q = requestAnimationFrame(() => { q = 0; fn(); }); }; };

/** A picture drawn on a canvas at a scale: k = 1 for the whole picture. */
function drawn (img, k = 1) {
  const c = canvas(img.naturalWidth * k, img.naturalHeight * k);
  const g = ctx2d(c); g.imageSmoothingQuality = 'high'; g.drawImage(img, 0, 0, c.width, c.height);
  return c;
}
const viewScale = img => Math.min(VIEW_W / img.naturalWidth, VIEW_H / img.naturalHeight, 1);
/** The preview canvas a tool draws into, sized to the picture, shown once there is one. */
function preview () { return h('canvas', { class: 'tl-canvas tl-fit', width: VIEW_W, height: 300, hidden: true }); }
function show (view, c) { view.width = c.width; view.height = c.height; view.getContext('2d').drawImage(c, 0, 0); view.hidden = false; }

/** A box blur of one channel set, radius r, in place (two passes, each direction). */
function boxBlur (src, w, hh, r) {
  const out = new Float32Array(src.length), tmp = new Float32Array(src.length);
  const n = 2 * r + 1;
  for (let y = 0; y < hh; y++) {
    let acc = 0;
    for (let x = -r; x <= r; x++) acc += src[y * w + Math.min(w - 1, Math.max(0, x))];
    for (let x = 0; x < w; x++) {
      tmp[y * w + x] = acc / n;
      acc += src[y * w + Math.min(w - 1, x + r + 1)] - src[y * w + Math.max(0, x - r)];
    }
  }
  for (let x = 0; x < w; x++) {
    let acc = 0;
    for (let y = -r; y <= r; y++) acc += tmp[Math.min(hh - 1, Math.max(0, y)) * w + x];
    for (let y = 0; y < hh; y++) {
      out[y * w + x] = acc / n;
      acc += tmp[Math.min(hh - 1, y + r + 1) * w + x] - tmp[Math.max(0, y - r) * w + x];
    }
  }
  return out;
}

// ── filters ─────────────────────────────────────────────────────────────
export const FILTERS = [
  ['grey', 'Grey'], ['sepia', 'Sepia'], ['invert', 'Invert'], ['duotone', 'Duotone'], ['posterise', 'Posterise'],
  ['threshold', 'Black and white (threshold)'], ['colourise', 'Colourise'], ['vignette', 'Vignette'], ['grain', 'Film grain'],
  ['sharpen', 'Sharpen'], ['gamma', 'Gamma'], ['hue', 'Turn the hue'], ['solarise', 'Solarise'],
];
/**
 * One filter on an ImageData's pixels, in place. s is its strength from 0 to 1
 * (for gamma 0.5 leaves it as it was, for hue it is the turn of the colour
 * wheel). o.a and o.b are the colours for duotone and colourise.
 */
export function applyFilter (im, name, s = 1, o = {}) {
  const d = im.data, w = im.width, hh = im.height, mix = (a, b) => a + (b - a) * s;
  const A = hexRgb(o.a || '#1b1f6b'), B = hexRgb(o.b || '#ffd36b');
  if (name === 'sharpen') {
    const out = new Uint8ClampedArray(d);
    for (let c = 0; c < 3; c++) {
      const ch = new Float32Array(w * hh); for (let i = 0; i < w * hh; i++) ch[i] = d[i * 4 + c];
      const bl = boxBlur(ch, w, hh, 1);
      for (let i = 0; i < w * hh; i++) out[i * 4 + c] = clamp(ch[i] + (ch[i] - bl[i]) * s * 2.5);
    }
    d.set(out); return im;
  }
  const lut = new Uint8ClampedArray(256);
  if (name === 'posterise') { const L = Math.round(2 + (1 - s) * 14); for (let v = 0; v < 256; v++) lut[v] = Math.round(Math.round(v / 255 * (L - 1)) / (L - 1) * 255); }
  if (name === 'gamma') { const gm = Math.pow(2, (s - 0.5) * 2); for (let v = 0; v < 256; v++) lut[v] = 255 * Math.pow(v / 255, 1 / gm); }
  if (name === 'solarise') { const t = 255 * (1 - s * 0.9); for (let v = 0; v < 256; v++) lut[v] = v > t ? 255 - v : v; }
  // the turn of the colour wheel, as a matrix on RGB (keeps the brightness)
  let H = null;
  if (name === 'hue') {
    const a = s * 2 * Math.PI, cs = Math.cos(a), sn = Math.sin(a);
    H = [0.213 + cs * 0.787 - sn * 0.213, 0.715 - cs * 0.715 - sn * 0.715, 0.072 - cs * 0.072 + sn * 0.928,
      0.213 - cs * 0.213 + sn * 0.143, 0.715 + cs * 0.285 + sn * 0.140, 0.072 - cs * 0.072 - sn * 0.283,
      0.213 - cs * 0.213 - sn * 0.787, 0.715 - cs * 0.715 + sn * 0.715, 0.072 + cs * 0.928 + sn * 0.072];
  }
  const cx = w / 2, cy = hh / 2, far = Math.hypot(cx, cy);
  const lc = lum(A[0], A[1], A[2]);
  let seed = 12345; const rand = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  for (let i = 0, p = 0; i < d.length; i += 4, p++) {
    const r = d[i], g = d[i + 1], b = d[i + 2], y = lum(r, g, b);
    let R = r, G = g, Bl = b;
    switch (name) {
      case 'grey': R = G = Bl = y; break;
      case 'sepia': R = 0.393 * r + 0.769 * g + 0.189 * b; G = 0.349 * r + 0.686 * g + 0.168 * b; Bl = 0.272 * r + 0.534 * g + 0.131 * b; break;
      case 'invert': R = 255 - r; G = 255 - g; Bl = 255 - b; break;
      case 'duotone': { const t = y / 255; R = A[0] + (B[0] - A[0]) * t; G = A[1] + (B[1] - A[1]) * t; Bl = A[2] + (B[2] - A[2]) * t; break; }
      case 'threshold': R = G = Bl = y > 255 * (1 - s * 0.9) - 13 ? 255 : 0; break;
      case 'colourise': { const k = y - lc; R = A[0] + k; G = A[1] + k; Bl = A[2] + k; break; }
      case 'vignette': { const x = p % w, yy = (p / w) | 0, f = 1 - s * 0.85 * smooth(0.45, 1.05, Math.hypot(x - cx, yy - cy) / far); d[i] = r * f; d[i + 1] = g * f; d[i + 2] = b * f; continue; }
      case 'grain': { const n = ((rand() + rand() + rand()) / 3 - 0.5) * 2 * s * 70; d[i] = clamp(r + n); d[i + 1] = clamp(g + n); d[i + 2] = clamp(b + n); continue; }
      case 'posterise': case 'gamma': case 'solarise': d[i] = lut[r]; d[i + 1] = lut[g]; d[i + 2] = lut[b]; continue;
      case 'hue': d[i] = clamp(H[0] * r + H[1] * g + H[2] * b); d[i + 1] = clamp(H[3] * r + H[4] * g + H[5] * b); d[i + 2] = clamp(H[6] * r + H[7] * g + H[8] * b); continue;
      default: continue;
    }
    // grey, sepia, invert, duotone, colourise and threshold go part of the way with the strength
    const m = name === 'threshold' ? 1 : s;
    d[i] = clamp(r + (R - r) * m); d[i + 1] = clamp(g + (G - g) * m); d[i + 2] = clamp(b + (Bl - b) * m);
  }
  return im;
}

export function photoFilters (p, ctx) {
  const which = select(FILTERS, 'grey');
  const amt = input('100', { type: 'range', min: 0, max: 100, step: 1 }), amtV = h('span', { class: 'tl-val', text: '100%' });
  const a = input('#1b1f6b', { type: 'color' }), b = input('#ffd36b', { type: 'color' });
  const colours = row(field('Dark colour', a), field('Light colour', b));
  const view = preview(), say = status(), kept = h('p', { class: 'tl-note' });
  let img = null, file = null, steps = [];   // the filters kept, run again on the whole picture when it is saved
  const strengthFor = () => +amt.value / 100;
  const run = (c, list) => { const g = ctx2d(c), im = g.getImageData(0, 0, c.width, c.height); for (const st of list) applyFilter(im, st.name, st.s, st); g.putImageData(im, 0, 0); return c; };
  const now = () => ({ name: which.value, s: strengthFor(), a: a.value, b: b.value });
  const draw = later(() => {
    colours.hidden = !['duotone', 'colourise'].includes(which.value);
    b.closest('.tl-field').hidden = which.value === 'colourise';
    if (!img) return;
    show(view, run(drawn(img, viewScale(img)), [...steps, now()]));
  });
  // gamma starts in the middle (no change), the hue a third of the way round
  which.onchange = () => { amt.value = which.value === 'gamma' ? '50' : which.value === 'hue' ? '33' : '100'; amtV.textContent = amt.value + '%'; draw(); };
  amt.oninput = () => { amtV.textContent = amt.value + '%'; draw(); };
  a.oninput = b.oninput = draw;
  const saved = () => { kept.textContent = steps.length ? 'Kept: ' + steps.map(st => FILTERS.find(f => f[0] === st.name)[1] + ' ' + Math.round(st.s * 100) + '%').join(', ') + ', and this one on top.' : ''; };
  p.append(drop({ accept: IMG, label: 'Drop a photo here', onFiles: async ([f]) => { try { img = await imageOf(f); file = f; steps = []; saved(); draw(); say.say(img.naturalWidth + ' × ' + img.naturalHeight); } catch (e) { say.say(e.message, 'bad'); } } }),
    row(field('Filter', which), field('Strength', h('div', { class: 'tl-range' }, amt, amtV))), colours, view, kept,
    buttons(['Keep this and add another', () => { if (!img) return; steps.push(now()); saved(); draw(); }],
      ['Start again', () => { steps = []; saved(); draw(); }],
      ['Save', async () => { if (!img) return; say.say('Working on the whole picture…'); const ext = extOf(file); await save(baseName(file.name) + ' filtered.' + ext, await canvasBlob(run(drawn(img), [...steps, now()]), TYPES[ext], 0.92), ctx); say.say(''); }, { primary: true }]), say);
  draw();
}

// ── art effects ─────────────────────────────────────────────────────────
export const EFFECTS = [['sketch', 'Pencil sketch'], ['halftone', 'Halftone dots'], ['emboss', 'Emboss'], ['edges', 'Edges'], ['pixel', 'Pixel art']];
/** An art effect drawn from a canvas into a new one. s from 0 to 1; k is the picture's scale, so a preview looks as the whole will. */
export function artEffect (src, name, s = 0.5, o = {}, k = 1) {
  const w = src.width, hh = src.height, out = canvas(w, hh), g = ctx2d(out);
  const im = ctx2d(src).getImageData(0, 0, w, hh), d = im.data, n = w * hh;
  const grey = new Float32Array(n); for (let i = 0; i < n; i++) grey[i] = lum(d[i * 4], d[i * 4 + 1], d[i * 4 + 2]);
  if (name === 'sketch') {
    // the grey picture, lightened by a blurred copy of its negative (a colour dodge)
    const inv = new Float32Array(n); for (let i = 0; i < n; i++) inv[i] = 255 - grey[i];
    const bl = boxBlur(boxBlur(inv, w, hh, Math.max(1, Math.round((2 + s * 14) * k))), w, hh, Math.max(1, Math.round((2 + s * 14) * k)));
    // the dodge alone is faint: its lines are drawn darker, and a little of the photo's own shade is kept
    const o2 = g.createImageData(w, hh), e = o2.data;
    for (let i = 0; i < n; i++) {
      const dodge = bl[i] >= 255 ? 255 : Math.min(255, grey[i] * 255 / (255 - bl[i]));
      const v = Math.max(0, 255 - (255 - dodge) * 2.4) * (0.78 + 0.22 * grey[i] / 255);
      e[i * 4] = e[i * 4 + 1] = e[i * 4 + 2] = v; e[i * 4 + 3] = 255;
    }
    g.putImageData(o2, 0, 0); return out;
  }
  if (name === 'halftone') {
    const cell = Math.max(3, (4 + s * 22) * k), colour = !!o.colour;
    g.fillStyle = '#fff'; g.fillRect(0, 0, w, hh);
    for (let y = 0; y < hh; y += cell) for (let x = 0; x < w; x += cell) {
      let r = 0, gg = 0, b = 0, c = 0;
      for (let yy = y; yy < Math.min(hh, y + cell); yy += 2) for (let xx = x; xx < Math.min(w, x + cell); xx += 2) { const i = ((yy | 0) * w + (xx | 0)) * 4; r += d[i]; gg += d[i + 1]; b += d[i + 2]; c++; }
      if (!c) continue; r /= c; gg /= c; b /= c;
      const rad = cell * 0.5 * Math.sqrt(1 - lum(r, gg, b) / 255) * 1.15;
      if (rad < 0.3) continue;
      g.fillStyle = colour ? `rgb(${r | 0},${gg | 0},${b | 0})` : '#000';
      g.beginPath(); g.arc(x + cell / 2, y + cell / 2, rad, 0, Math.PI * 2); g.fill();
    }
    return out;
  }
  if (name === 'emboss' || name === 'edges') {
    const o2 = g.createImageData(w, hh), e = o2.data, at = (x, y) => grey[Math.min(hh - 1, Math.max(0, y)) * w + Math.min(w - 1, Math.max(0, x))];
    for (let y = 0; y < hh; y++) for (let x = 0; x < w; x++) {
      let v;
      if (name === 'emboss') v = 128 + (s * 2 + 0.3) * (-2 * at(x - 1, y - 1) - at(x, y - 1) - at(x - 1, y) + at(x + 1, y) + at(x, y + 1) + 2 * at(x + 1, y + 1)) / 3;
      else {
        const gx = -at(x - 1, y - 1) - 2 * at(x - 1, y) - at(x - 1, y + 1) + at(x + 1, y - 1) + 2 * at(x + 1, y) + at(x + 1, y + 1);
        const gy = -at(x - 1, y - 1) - 2 * at(x, y - 1) - at(x + 1, y - 1) + at(x - 1, y + 1) + 2 * at(x, y + 1) + at(x + 1, y + 1);
        v = Math.min(255, Math.hypot(gx, gy) * (0.5 + s * 1.5));
        if (o.dark) v = 255 - v;   // dark lines on white, as drawn with a pen
      }
      const i = (y * w + x) * 4; e[i] = e[i + 1] = e[i + 2] = clamp(v); e[i + 3] = 255;
    }
    g.putImageData(o2, 0, 0); return out;
  }
  // pixel art: the picture made small, its colours cut to a few, then drawn big with no smoothing
  const block = Math.max(2, Math.round((3 + s * 29) * k)), sw = Math.max(1, Math.round(w / block)), sh = Math.max(1, Math.round(hh / block));
  const small = canvas(sw, sh), sg = ctx2d(small); sg.imageSmoothingQuality = 'high'; sg.drawImage(src, 0, 0, sw, sh);
  const sm = sg.getImageData(0, 0, sw, sh), pal = palette(sm.data, o.colours || 16);
  for (let i = 0; i < sm.data.length; i += 4) { const c = nearest(pal, sm.data[i], sm.data[i + 1], sm.data[i + 2]); sm.data[i] = c[0]; sm.data[i + 1] = c[1]; sm.data[i + 2] = c[2]; }
  sg.putImageData(sm, 0, 0);
  g.imageSmoothingEnabled = false; g.drawImage(small, 0, 0, w, hh);
  return out;
}
/** A few colours that stand for a picture's pixels: k-means from colours spread through it. */
export function palette (data, k = 16) {
  const px = []; for (let i = 0; i < data.length; i += 4) px.push(data[i], data[i + 1], data[i + 2]);
  const n = px.length / 3; if (!n) return [[0, 0, 0]];
  let cs = Array.from({ length: Math.min(k, n) }, (_, j) => { const i = Math.floor((j + 0.5) * n / Math.min(k, n)) * 3; return [px[i], px[i + 1], px[i + 2]]; });
  const lab = new Uint16Array(n);
  for (let it = 0; it < 8; it++) {
    const sum = cs.map(() => [0, 0, 0, 0]);
    for (let i = 0; i < n; i++) { const c = nearestIdx(cs, px[i * 3], px[i * 3 + 1], px[i * 3 + 2]); lab[i] = c; const t = sum[c]; t[0] += px[i * 3]; t[1] += px[i * 3 + 1]; t[2] += px[i * 3 + 2]; t[3]++; }
    cs = cs.map((c, j) => sum[j][3] ? [sum[j][0] / sum[j][3], sum[j][1] / sum[j][3], sum[j][2] / sum[j][3]] : c);
  }
  return cs.map(c => c.map(Math.round));
}
function nearestIdx (cs, r, g, b) { let best = 0, bd = Infinity; for (let j = 0; j < cs.length; j++) { const c = cs[j], dd = (r - c[0]) ** 2 + (g - c[1]) ** 2 + (b - c[2]) ** 2; if (dd < bd) { bd = dd; best = j; } } return best; }
const nearest = (cs, r, g, b) => cs[nearestIdx(cs, r, g, b)];

export function artEffects (p, ctx) {
  const which = select(EFFECTS, 'sketch');
  const amt = input('50', { type: 'range', min: 0, max: 100, step: 1 }), amtV = h('span', { class: 'tl-val', text: '50%' });
  const colour = check('Dots in the picture\'s colours'), dark = check('Dark lines on white', true);
  const cols = select([['8', '8 colours'], ['16', '16 colours'], ['32', '32 colours']], '16');
  const view = preview(), say = status();
  let img = null, file = null;
  const opts = () => ({ colour: colour.input.checked, dark: dark.input.checked, colours: +cols.value });
  const draw = later(() => {
    colour.hidden = which.value !== 'halftone'; dark.hidden = which.value !== 'edges'; cols.closest('.tl-field').hidden = which.value !== 'pixel';
    if (!img) return;
    const k = viewScale(img); show(view, artEffect(drawn(img, k), which.value, +amt.value / 100, opts(), k));
  });
  which.onchange = draw; amt.oninput = () => { amtV.textContent = amt.value + '%'; draw(); }; colour.input.onchange = dark.input.onchange = cols.onchange = draw;
  p.append(drop({ accept: IMG, label: 'Drop a picture here', onFiles: async ([f]) => { try { img = await imageOf(f); file = f; draw(); } catch (e) { say.say(e.message, 'bad'); } } }),
    row(field('Effect', which), field('Size of it', h('div', { class: 'tl-range' }, amt, amtV))), row(h('div', { class: 'tl-field' }, colour, dark), field('Colours', cols)), view,
    buttons(['Save PNG', async () => { if (!img) return; say.say('Working on the whole picture…'); await save(baseName(file.name) + ' ' + which.value + '.png', await canvasBlob(artEffect(drawn(img), which.value, +amt.value / 100, opts(), 1)), ctx); say.say(''); }, { primary: true }]), say);
  draw();
}

// ── ASCII art ───────────────────────────────────────────────────────────
export const CHARSETS = { plain: ' .:-=+*#%@', fine: ' .\'`^",:;Il!i><~+_-?][}{1)(|\\/tfjrxnuvczXYUJCLQ0OZmwqpdbkhao*#MW&8%B@$', blocks: ' ░▒▓█' };
/** A picture as lines of characters, dark to light. gray: one value 0 to 255 for each pixel. */
export function asciiOf (gray, w, hh, cols, chars = CHARSETS.plain, invert = false) {
  // a character is about twice as tall as it is wide
  const cw = w / cols, chh = cw * 2, rows = Math.max(1, Math.round(hh / chh)), lines = [];
  for (let r = 0; r < rows; r++) {
    let line = '';
    for (let c = 0; c < cols; c++) {
      let acc = 0, n = 0;
      for (let y = Math.floor(r * chh); y < Math.min(hh, Math.floor((r + 1) * chh)); y++) for (let x = Math.floor(c * cw); x < Math.min(w, Math.floor((c + 1) * cw)); x++) { acc += gray[y * w + x]; n++; }
      const v = n ? acc / n / 255 : 1, t = invert ? v : 1 - v;
      line += chars[Math.min(chars.length - 1, Math.floor(t * chars.length))];
    }
    lines.push(line.replace(/\s+$/, ''));
  }
  return lines.join('\n');
}
export function asciiArt (p, ctx) {
  const cols = input('100', { type: 'range', min: 30, max: 220, step: 2 }), colsV = h('span', { class: 'tl-val', text: '100' });
  const set = select([['plain', 'Simple ( .:-=+*#%@)'], ['fine', 'Fine, 70 characters'], ['blocks', 'Blocks (░▒▓█)']], 'plain');
  const inv = check('For a dark background'), out = textOut({ name: () => baseName(file?.name || 'picture') + ' ascii.txt', rows: 14 }, ctx), say = status();
  out.area.classList.add('tl-ascii');
  let img = null, file = null;
  const make = () => {
    if (!img) return '';
    const k = Math.min(1, 1200 / img.naturalWidth), c = drawn(img, k), d = ctx2d(c).getImageData(0, 0, c.width, c.height).data, gray = new Float32Array(c.width * c.height);
    for (let i = 0; i < gray.length; i++) gray[i] = d[i * 4 + 3] < 20 ? 255 : lum(d[i * 4], d[i * 4 + 1], d[i * 4 + 2]);
    return asciiOf(gray, c.width, c.height, +cols.value, CHARSETS[set.value], inv.input.checked);
  };
  const draw = later(() => { colsV.textContent = cols.value; out.set(make()); });
  cols.oninput = set.onchange = inv.input.onchange = draw;
  const png = async () => {
    const text = make(); if (!text) return;
    const lines = text.split('\n'), fs = 12, c = canvas(Math.max(...lines.map(l => l.length)) * fs * 0.6 + 24, lines.length * fs * 1.2 + 24), g = c.getContext('2d');
    const dark = inv.input.checked; g.fillStyle = dark ? '#0d0f12' : '#fff'; g.fillRect(0, 0, c.width, c.height);
    g.fillStyle = dark ? '#eef0f3' : '#111'; g.font = `${fs}px ui-monospace, Consolas, "DejaVu Sans Mono", monospace`; g.textBaseline = 'top';
    lines.forEach((l, i) => g.fillText(l, 12, 12 + i * fs * 1.2));
    await save(baseName(file?.name || 'picture') + ' ascii.png', await canvasBlob(c), ctx);
  };
  p.append(drop({ accept: IMG, label: 'Drop a picture here', onFiles: async ([f]) => { try { img = await imageOf(f); file = f; draw(); } catch (e) { say.say(e.message, 'bad'); } } }),
    row(field('Characters across', h('div', { class: 'tl-range' }, cols, colsV)), field('Characters', set)), h('div', { class: 'tl-field' }, inv), out, buttons(['Save as a picture', png]), say);
}

// ── parts hidden ────────────────────────────────────────────────────────
/** Boxes of a picture blurred or made into big pixels, in place. Boxes in the canvas's own pixels. */
export function hideBoxes (c, boxes, how = 'blur', s = 0.5) {
  const g = ctx2d(c);
  for (const b of boxes) {
    const x = Math.max(0, Math.round(b.x)), y = Math.max(0, Math.round(b.y)), w = Math.min(c.width - x, Math.round(b.w)), hh = Math.min(c.height - y, Math.round(b.h));
    if (w < 1 || hh < 1) continue;
    const part = canvas(w, hh), pg = part.getContext('2d'); pg.drawImage(c, x, y, w, hh, 0, 0, w, hh);
    if (how === 'pixel') {
      const cell = Math.max(4, Math.round(Math.min(w, hh) / (4 + (1 - s) * 16))), sw = Math.max(1, Math.round(w / cell)), sh = Math.max(1, Math.round(hh / cell));
      const small = canvas(sw, sh); small.getContext('2d').drawImage(part, 0, 0, sw, sh);
      g.save(); g.imageSmoothingEnabled = false; g.drawImage(small, x, y, w, hh); g.restore();
    } else if (how === 'black') { g.fillStyle = '#000'; g.fillRect(x, y, w, hh); }
    else {
      // blurred from a copy with its edges carried out, so the blur does not fade to clear at the box's edge
      const r = Math.max(4, Math.round(Math.min(w, hh) * (0.08 + s * 0.3))), pad = canvas(w + r * 4, hh + r * 4), pd = pad.getContext('2d');
      pd.drawImage(part, 0, 0, w, hh, 0, 0, pad.width, pad.height); pd.drawImage(part, r * 2, r * 2);
      g.save(); g.beginPath(); g.rect(x, y, w, hh); g.clip(); g.filter = `blur(${r}px)`; g.drawImage(pad, x - r * 2, y - r * 2); g.restore();
    }
  }
  return c;
}
export function hideParts (p, ctx) {
  const how = select([['blur', 'Blur'], ['pixel', 'Big pixels'], ['black', 'A black box']], 'blur');
  const amt = slider(60, 0, 100), view = preview(), say = status();
  view.classList.add('tl-draw');
  let img = null, file = null, k = 1, boxes = [], drag = null;
  const draw = later(() => {
    if (!img) return;
    const c = hideBoxes(drawn(img, k), boxes.map(b => ({ x: b.x * k, y: b.y * k, w: b.w * k, h: b.h * k })), how.value, +amt.value / 100);
    if (drag) { const g = c.getContext('2d'); g.strokeStyle = '#fff'; g.setLineDash([6, 4]); g.lineWidth = 2; g.strokeRect(drag.x * k, drag.y * k, drag.w * k, drag.h * k); }
    show(view, c);
  });
  const at = e => { const r = view.getBoundingClientRect(); return [(e.clientX - r.left) / r.width * view.width / k, (e.clientY - r.top) / r.height * view.height / k]; };
  view.addEventListener('pointerdown', e => { if (!img) return; view.setPointerCapture(e.pointerId); const [x, y] = at(e); drag = { x0: x, y0: y, x, y, w: 0, h: 0 }; });
  view.addEventListener('pointermove', e => { if (!drag) return; const [x, y] = at(e); Object.assign(drag, { x: Math.min(x, drag.x0), y: Math.min(y, drag.y0), w: Math.abs(x - drag.x0), h: Math.abs(y - drag.y0) }); draw(); });
  view.addEventListener('pointerup', () => { if (drag && drag.w > 4 && drag.h > 4) boxes.push({ x: drag.x, y: drag.y, w: drag.w, h: drag.h }); drag = null; draw(); say.say(boxes.length ? boxes.length + (boxes.length === 1 ? ' part hidden' : ' parts hidden') : ''); });
  how.onchange = amt.oninput = draw;
  p.append(drop({ accept: IMG, label: 'Drop a picture here', onFiles: async ([f]) => { try { img = await imageOf(f); file = f; k = viewScale(img); boxes = []; draw(); say.say('Drag over each part to hide: a face, a name, a number plate.'); } catch (e) { say.say(e.message, 'bad'); } } }),
    row(field('Hide under', how), field('How much', amt.box)), view,
    buttons(['Take the last one off', () => { boxes.pop(); draw(); }], ['Take them all off', () => { boxes = []; draw(); }],
      ['Save', async () => { if (!img) return; const ext = extOf(file); await save(baseName(file.name) + ' hidden.' + ext, await canvasBlob(hideBoxes(drawn(img), boxes, how.value, +amt.value / 100), TYPES[ext], 0.92), ctx); }, { primary: true }]), say);
}

// ── a plain background taken off ───────────────────────────────────────
/**
 * Alpha for each pixel of an ImageData, in place, for one kind of background:
 *   plain   the colour round its edges (white, a wall, a studio sheet), within tol (0 to 1),
 *           only where it joins the edges when o.joined
 *   green   a green (or o.key) screen, with the green that spills onto the subject taken off
 *   ink     marks on paper (a signature, a drawing): the paper goes, the marks stay,
 *           in their own colour or in o.ink
 * soft (0 to 1) is how gradually an edge goes from kept to taken. Gives the colour taken off.
 */
export function keyOut (im, kind = 'plain', tol = 0.25, soft = 0.3, o = {}) {
  const d = im.data, w = im.width, hh = im.height, n = w * hh;
  if (kind === 'ink') {
    const L = new Float32Array(n); for (let i = 0; i < n; i++) L[i] = lum(d[i * 4], d[i * 4 + 1], d[i * 4 + 2]);
    const sorted = Float32Array.from(L).sort(), paper = sorted[Math.floor(n * 0.6)], inkL = sorted[Math.floor(n * 0.01)];
    const top = paper - (paper - inkL) * (0.08 + tol * 0.5), bottom = Math.max(inkL, top - (paper - inkL) * (0.1 + soft * 0.8));
    const ink = o.ink ? hexRgb(o.ink) : null;
    for (let i = 0; i < n; i++) {
      const a = 1 - smooth(bottom, top, L[i]);
      if (ink) { d[i * 4] = ink[0]; d[i * 4 + 1] = ink[1]; d[i * 4 + 2] = ink[2]; }
      d[i * 4 + 3] = Math.round(a * 255);
    }
    return { paper: Math.round(paper) };
  }
  if (kind === 'green') {
    const key = o.key ? hexRgb(o.key) : [0, 255, 0], kg = key[1] >= Math.max(key[0], key[2]);
    for (let i = 0; i < n; i++) {
      const r = d[i * 4], g = d[i * 4 + 1], b = d[i * 4 + 2];
      // how much greener (or bluer) than its other colours a pixel is
      const lead = kg ? g - Math.max(r, b) : b - Math.max(r, g);
      const lo = 15 + tol * 80, a = 1 - smooth(lo, lo + 20 + soft * 90, lead);
      if (a < 1) { if (kg) d[i * 4 + 1] = Math.min(g, Math.max(r, b)); else d[i * 4 + 2] = Math.min(b, Math.max(r, g)); }   // the spill
      d[i * 4 + 3] = Math.round(d[i * 4 + 3] * a);
    }
    return { key };
  }
  // the edges' colour: the middle value of each channel round the border
  const ring = []; for (let x = 0; x < w; x++) ring.push(x, (hh - 1) * w + x); for (let y = 1; y < hh - 1; y++) ring.push(y * w, y * w + w - 1);
  const med = c => { const v = ring.map(i => d[i * 4 + c]).sort((a, b) => a - b); return v[v.length >> 1]; };
  const bg = [med(0), med(1), med(2)];
  const near = new Float32Array(n), t0 = tol * 160, t1 = t0 + 10 + soft * 120;
  for (let i = 0; i < n; i++) near[i] = Math.hypot(d[i * 4] - bg[0], d[i * 4 + 1] - bg[1], d[i * 4 + 2] - bg[2]);
  let reach = null;
  if (o.joined !== false) {
    // only the background that joins the edges, so a white shirt on a white wall keeps its middle
    reach = new Uint8Array(n); const q = new Int32Array(n); let qh = 0, qt = 0;
    for (const i of ring) if (near[i] < t1 && !reach[i]) { reach[i] = 1; q[qt++] = i; }
    while (qh < qt) {
      const i = q[qh++], x = i % w;
      for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) if (j >= 0 && j < n && !reach[j] && near[j] < t1) { reach[j] = 1; q[qt++] = j; }
    }
  }
  for (let i = 0; i < n; i++) {
    if (reach && !reach[i]) continue;
    const a = smooth(t0, t1, near[i]);
    if (a < 1 && a > 0.02) for (let c = 0; c < 3; c++) d[i * 4 + c] = clamp((d[i * 4 + c] - bg[c] * (1 - a)) / a);   // its own colour, without the background mixed in
    d[i * 4 + 3] = Math.round(d[i * 4 + 3] * a);
  }
  return { bg };
}
export function cutBackground (p, ctx) {
  const kind = select([['plain', 'A plain background (white, a wall, one colour)'], ['green', 'A green screen'], ['ink', 'Paper behind a signature or a drawing']], 'plain');
  const tol = slider(25, 0, 100), soft = slider(30, 0, 100);
  const joined = check('Only the background that joins the edges', true), ink = select([['', 'In their own colour'], ['#111111', 'Black'], ['#1a3a8f', 'Dark blue']], '');
  const view = preview(), say = status();
  let img = null, file = null;
  const cut = c => { const g = ctx2d(c), im = g.getImageData(0, 0, c.width, c.height), r = keyOut(im, kind.value, +tol.value / 100, +soft.value / 100, { joined: joined.input.checked, ink: ink.value }); g.putImageData(im, 0, 0); return [c, r]; };
  const draw = later(() => {
    joined.hidden = kind.value !== 'plain'; ink.closest('.tl-field').hidden = kind.value !== 'ink';
    if (!img) return;
    const [c, r] = cut(drawn(img, viewScale(img)));
    show(view, c);
    say.say(r.bg ? 'The background taken as rgb(' + r.bg.join(', ') + ').' : r.paper != null ? 'The paper taken as brightness ' + r.paper + ' of 255.' : '');
  });
  kind.onchange = tol.oninput = soft.oninput = joined.input.onchange = ink.onchange = draw;
  p.append(drop({ accept: IMG, label: 'Drop a picture here', onFiles: async ([f]) => { try { img = await imageOf(f); file = f; draw(); } catch (e) { say.say(e.message, 'bad'); } } }),
    field('The background', kind), row(field('How much is taken', tol.box), field('Soft edges', soft.box)), row(h('div', { class: 'tl-field' }, joined), field('The marks', ink)), view,
    h('p', { class: 'tl-note', text: 'For a plain background only. The squares show where the picture is now see-through.' }),
    buttons(['Save PNG', async () => { if (!img) return; await save(baseName(file.name) + ' cut out.png', await canvasBlob(cut(drawn(img))[0]), ctx); }, { primary: true }],
      ['Save WebP', async () => { if (!img) return; await save(baseName(file.name) + ' cut out.webp', await canvasBlob(cut(drawn(img))[0], 'image/webp', 0.92), ctx); }]), say);
  draw();
}

// ── as colour blind eyes see it ─────────────────────────────────────────
// Machado, Oliveira and Fernandes (2009), at full strength, on linear RGB.
const CVD = {
  protan: [0.152286, 1.052583, -0.204868, 0.114503, 0.786281, 0.099216, -0.003882, -0.048116, 1.051998],
  deutan: [0.367322, 0.860646, -0.227968, 0.280085, 0.672501, 0.047413, -0.011820, 0.042940, 0.968881],
  tritan: [1.255528, -0.076749, -0.178779, -0.078411, 0.930809, 0.147602, 0.004733, 0.691367, 0.303900],
};
export const SIGHT = [['protan', 'Protanopia (no red cones)'], ['deutan', 'Deuteranopia (no green cones)'], ['tritan', 'Tritanopia (no blue cones)'], ['achroma', 'No colour at all']];
const toLin = new Float32Array(256).map((_, v) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); });
const toSrgb = x => { x = x <= 0 ? 0 : x >= 1 ? 1 : x; return 255 * (x <= 0.0031308 ? 12.92 * x : 1.055 * Math.pow(x, 1 / 2.4) - 0.055); };
/** An ImageData as seen with one kind of colour blindness, in place. */
export function seeAs (im, kind) {
  const d = im.data, M = CVD[kind];
  // the way back to sRGB through a table: 4096 steps of linear light
  const back = new Uint8ClampedArray(4097); for (let i = 0; i <= 4096; i++) back[i] = toSrgb(i / 4096);
  const B = x => back[x <= 0 ? 0 : x >= 1 ? 4096 : (x * 4096) | 0];
  for (let i = 0; i < d.length; i += 4) {
    const r = toLin[d[i]], g = toLin[d[i + 1]], b = toLin[d[i + 2]];
    if (!M) { const y = B(0.2126 * r + 0.7152 * g + 0.0722 * b); d[i] = d[i + 1] = d[i + 2] = y; continue; }
    d[i] = B(M[0] * r + M[1] * g + M[2] * b); d[i + 1] = B(M[3] * r + M[4] * g + M[5] * b); d[i + 2] = B(M[6] * r + M[7] * g + M[8] * b);
  }
  return im;
}
export function colourBlind (p, ctx) {
  const which = select([['all', 'All four, side by side'], ...SIGHT], 'all'), view = preview(), say = status();
  let img = null, file = null;
  const one = (c, kind) => { const g = ctx2d(c), im = g.getImageData(0, 0, c.width, c.height); seeAs(im, kind); g.putImageData(im, 0, 0); return c; };
  const sheet = k => {
    if (which.value !== 'all') return one(drawn(img, k), which.value);
    const w = img.naturalWidth * k, hh = img.naturalHeight * k, gap = Math.round(Math.max(8, w * 0.02)), lab = Math.round(Math.max(18, w * 0.05));
    const out = canvas(w * 2 + gap * 3, (hh + lab) * 2 + gap * 3), g = out.getContext('2d');
    g.fillStyle = '#16181d'; g.fillRect(0, 0, out.width, out.height);
    SIGHT.forEach(([kind, name], i) => {
      const x = gap + (i % 2) * (w + gap), y = gap + (i >> 1) * (hh + lab + gap);
      g.drawImage(one(drawn(img, k), kind), x, y + lab);
      g.fillStyle = '#eef0f3'; g.font = `600 ${Math.round(lab * 0.62)}px Outfit, system-ui, sans-serif`; g.textBaseline = 'middle'; g.fillText(name, x, y + lab / 2, w);
    });
    return out;
  };
  const draw = later(() => { if (img) show(view, sheet(which.value === 'all' ? viewScale(img) / 2 : viewScale(img))); });
  which.onchange = draw;
  p.append(drop({ accept: IMG, label: 'Drop a picture, a chart or a page here', onFiles: async ([f]) => { try { img = await imageOf(f); file = f; draw(); } catch (e) { say.say(e.message, 'bad'); } } }),
    field('Seen with', which), view, h('p', { class: 'tl-note', text: 'About 1 in 12 men and 1 in 200 women see colours in one of these ways, most of them a milder form. Colours that become the same here are best told apart some other way too.' }),
    buttons(['Save PNG', async () => { if (!img) return; const k = Math.min(1, 2400 / img.naturalWidth); await save(baseName(file.name) + ' ' + which.value + '.png', await canvasBlob(sheet(k)), ctx); }, { primary: true }]), say);
}

// ── all of a photo's details ────────────────────────────────────────────
const TAGS = {
  0x010f: 'Camera maker', 0x0110: 'Camera', 0x0112: 'Turn', 0x011a: 'X resolution', 0x011b: 'Y resolution', 0x0131: 'Software', 0x0132: 'Changed', 0x013b: 'Artist', 0x8298: 'Copyright',
  0x829a: 'Exposure', 0x829d: 'Aperture', 0x8822: 'Exposure programme', 0x8827: 'ISO', 0x9003: 'Taken', 0x9004: 'Digitised', 0x9010: 'Time zone', 0x9201: 'Shutter speed value', 0x9202: 'Aperture value',
  0x9204: 'Exposure bias', 0x9207: 'Metering', 0x9209: 'Flash', 0x920a: 'Focal length', 0xa002: 'Width', 0xa003: 'Height', 0xa405: 'Focal length (35 mm)', 0xa402: 'Exposure mode', 0xa403: 'White balance',
  0xa406: 'Scene', 0xa430: 'Owner', 0xa431: 'Body serial number', 0xa433: 'Lens maker', 0xa434: 'Lens', 0xa001: 'Colour space',
};
const GPS = { 0x0001: 'latRef', 0x0002: 'lat', 0x0003: 'lonRef', 0x0004: 'lon', 0x0005: 'altRef', 0x0006: 'alt', 0x0007: 'time', 0x001d: 'date' };
const u16 = (b, o, le) => le ? b[o] | b[o + 1] << 8 : b[o] << 8 | b[o + 1];
const u32 = (b, o, le) => (le ? (b[o] | b[o + 1] << 8 | b[o + 2] << 16 | b[o + 3] << 24) : (b[o] << 24 | b[o + 1] << 16 | b[o + 2] << 8 | b[o + 3])) >>> 0;
/** Every tag a photo's EXIF block (a TIFF) holds that is worth saying, by name, and its GPS place. */
export function exifAll (t) {
  const out = {}, gps = {}; if (!t || t.length < 8) return { tags: out, gps: null };
  const le = t[0] === 0x49, SIZE = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 9: 4, 10: 8 };
  const value = (type, cnt, vo) => {
    const at = i => vo + i * SIZE[type];
    if (type === 2) return String.fromCharCode(...t.subarray(vo, vo + cnt)).replace(/\0+$/, '').trim();
    const one = i => type === 3 ? u16(t, at(i), le) : type === 4 ? u32(t, at(i), le) : type === 9 ? u32(t, at(i), le) | 0
      : type === 5 ? u32(t, at(i), le) / (u32(t, at(i) + 4, le) || 1) : type === 10 ? (u32(t, at(i), le) | 0) / ((u32(t, at(i) + 4, le) | 0) || 1) : t[at(i)];
    return cnt === 1 ? one(0) : Array.from({ length: Math.min(cnt, 8) }, (_, i) => one(i));
  };
  const ifd = (off, names, into, depth = 0) => {
    if (off + 2 > t.length || depth > 4) return;
    const n = u16(t, off, le);
    for (let i = 0; i < n; i++) {
      const e = off + 2 + i * 12; if (e + 12 > t.length) break;
      const tag = u16(t, e, le), type = u16(t, e + 2, le), cnt = u32(t, e + 4, le), size = (SIZE[type] || 1) * cnt;
      if (!SIZE[type]) continue;
      const vo = size > 4 ? u32(t, e + 8, le) : e + 8;
      if (vo + size > t.length) continue;
      if (tag === 0x8769 && names === TAGS) { ifd(u32(t, e + 8, le), TAGS, into, depth + 1); continue; }
      if (tag === 0x8825 && names === TAGS) { ifd(u32(t, e + 8, le), GPS, gps, depth + 1); continue; }
      const name = names[tag]; if (name) into[name] = value(type, cnt, vo);
    }
  };
  ifd(u32(t, 4, le), TAGS, out);
  const deg = v => Array.isArray(v) ? v[0] + (v[1] || 0) / 60 + (v[2] || 0) / 3600 : v;
  const place = gps.lat != null && gps.lon != null ? { lat: deg(gps.lat) * (gps.latRef === 'S' ? -1 : 1), lon: deg(gps.lon) * (gps.lonRef === 'W' ? -1 : 1), alt: gps.alt != null ? gps.alt * (gps.altRef === 1 ? -1 : 1) : null } : null;
  return { tags: out, gps: place };
}
/** The EXIF block of a JPEG, PNG or WebP file, and what else it holds. */
export function exifOf (b) {
  const found = { kind: '' }; let tiff = null;
  if (b[0] === 0xff && b[1] === 0xd8) {
    found.kind = 'JPEG'; let o = 2;
    while (o + 4 <= b.length && b[o] === 0xff) {
      const m = b[o + 1]; if (m === 0xda || m === 0xd9) break;
      const len = u16(b, o + 2, false), seg = b.subarray(o + 4, o + 2 + len);
      if (m === 0xe1 && seg[0] === 0x45 && seg[1] === 0x78) tiff = seg.subarray(6);
      else if (m === 0xe1) found.xmp = true;
      else if (m === 0xe2 && String.fromCharCode(...seg.subarray(0, 11)) === 'ICC_PROFILE') found.icc = iccName(seg.subarray(14)) || 'yes';
      else if (m === 0xed) found.iptc = true;
      else if (m >= 0xc0 && m <= 0xc3) found.progressive = m === 0xc2;
      o += 2 + len;
    }
  } else if (b[0] === 137 && b[1] === 80) {
    found.kind = 'PNG'; let o = 8;
    while (o + 12 <= b.length) {
      const len = u32(b, o, false), type = String.fromCharCode(...b.subarray(o + 4, o + 8));
      if (type === 'eXIf') tiff = b.subarray(o + 8, o + 8 + len);
      else if (type === 'iCCP') found.icc = String.fromCharCode(...b.subarray(o + 8, o + 8 + Math.min(79, len))).split('\0')[0] || 'yes';
      else if (/tEXt|iTXt|zTXt/.test(type)) found.text = true;
      o += 12 + len; if (type === 'IEND') break;
    }
  } else if (b[0] === 0x52 && b[8] === 0x57) {
    found.kind = 'WebP'; let o = 12;
    while (o + 8 <= b.length) {
      const type = String.fromCharCode(...b.subarray(o, o + 4)), len = u32(b, o + 4, true);
      if (type === 'EXIF') { tiff = b.subarray(o + 8, o + 8 + len); if (tiff[0] === 0x45) tiff = tiff.subarray(6); }
      else if (type === 'XMP ') found.xmp = true;
      else if (type === 'ICCP') found.icc = iccName(b.subarray(o + 8, o + 8 + len)) || 'yes';
      o += 8 + len + (len & 1);
    }
  }
  return { ...exifAll(tiff), found };
}
/** The name an ICC colour profile gives itself (its desc tag), when it says. */
function iccName (p) {
  if (!p || p.length < 132) return '';
  const n = u32(p, 128, false);
  for (let i = 0; i < Math.min(n, 64); i++) {
    const e = 132 + i * 12; if (e + 12 > p.length) break;
    if (String.fromCharCode(...p.subarray(e, e + 4)) !== 'desc') continue;
    const off = u32(p, e + 4, false), type = String.fromCharCode(...p.subarray(off, off + 4));
    if (type === 'desc') { const len = u32(p, off + 8, false); return String.fromCharCode(...p.subarray(off + 12, off + 12 + Math.min(len, 80))).replace(/\0+$/, ''); }
    if (type === 'mluc') { const len = u32(p, off + 20, false), at = off + u32(p, off + 24, false); let s = ''; for (let k = 0; k < Math.min(len, 160); k += 2) s += String.fromCharCode(p[at + k] << 8 | p[at + k + 1]); return s.replace(/\0+$/, ''); }
  }
  return '';
}
const TURNS = { 1: 'Upright', 2: 'Mirrored', 3: 'Upside down', 4: 'Upside down, mirrored', 5: 'On its side, mirrored', 6: 'A quarter turn right', 7: 'On its side, mirrored', 8: 'A quarter turn left' };
const say1 = (k, v) => {
  if (k === 'Exposure' && typeof v === 'number') return v >= 1 ? v + ' s' : '1/' + Math.round(1 / v) + ' s';
  if (k === 'Aperture' && typeof v === 'number') return 'f/' + v.toFixed(1);
  if (/Focal length/.test(k) && typeof v === 'number') return Math.round(v * 10) / 10 + ' mm';
  if (k === 'Turn') return TURNS[v] || v;
  if (k === 'Flash' && typeof v === 'number') return v & 1 ? 'Fired' : 'Did not fire';
  if (k === 'White balance') return v === 1 ? 'Set by hand' : 'Automatic';
  if (k === 'Colour space') return v === 1 ? 'sRGB' : v === 65535 ? 'Not sRGB' : v;
  if (k === 'Exposure bias' && typeof v === 'number') return (v > 0 ? '+' : '') + Math.round(v * 100) / 100 + ' EV';
  if (Array.isArray(v)) return v.map(x => typeof x === 'number' ? Math.round(x * 1000) / 1000 : x).join(', ');
  return typeof v === 'number' ? String(Math.round(v * 1000) / 1000) : String(v);
};
const SKIP = new Set(['X resolution', 'Y resolution', 'Shutter speed value', 'Aperture value', 'Width', 'Height', 'Exposure programme', 'Metering', 'Exposure mode', 'Scene']);
export function photoDetails (p, ctx) {
  const out = h('div', { class: 'tl-details' }), say = status(); let text = '';
  p.append(drop({ accept: 'image/jpeg,image/png,image/webp,' + IMG, label: 'Drop a photo here', onFiles: async ([f]) => {
    out.innerHTML = ''; say.say('');
    try {
      const b = new Uint8Array(await f.arrayBuffer()), r = exifOf(b);
      let size = '';
      try { const img = await imageOf(new File([b], f.name, { type: f.type })); size = img.naturalWidth + ' × ' + img.naturalHeight + ' (' + (img.naturalWidth * img.naturalHeight / 1e6).toFixed(1) + ' megapixels)'; URL.revokeObjectURL(img._url); } catch (_) {}
      const pairs = [['File', f.name], ['Size on disk', fmtBytes(f.size)], ['Kind', r.found.kind || f.type || 'not known'], size && ['Picture', size],
        ...Object.entries(r.tags).filter(([k]) => !SKIP.has(k)).map(([k, v]) => [k, say1(k, v)]),
        r.gps && ['Place', r.gps.lat.toFixed(6) + ', ' + r.gps.lon.toFixed(6) + (r.gps.alt != null ? ', ' + Math.round(r.gps.alt) + ' m up' : '')],
        r.found.icc && ['Colour profile', r.found.icc], r.found.xmp && ['XMP details', 'Yes'], r.found.iptc && ['IPTC details', 'Yes'], r.found.text && ['Text notes', 'Yes'],
        r.found.progressive != null && ['Drawn as it loads', r.found.progressive ? 'Yes (progressive)' : 'No (baseline)']].filter(Boolean);
      out.append(facts(pairs));
      if (r.gps) out.append(h('p', { class: 'tl-note', text: 'This photo says where it was taken. Take the details out of photos takes it out, with the rest.' }));
      if (!Object.keys(r.tags).length) out.append(h('p', { class: 'tl-note', text: 'No camera details are kept in this file.' }));
      text = pairs.map(([k, v]) => k + ': ' + v).join('\n');
    } catch (e) { say.say(e.message, 'bad'); }
  } }), out, buttons(['Copy them all', () => text && copy(text, ctx)]), say);
}

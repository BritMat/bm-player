/**
 * The Tools tab's colour tools (v3.67.0): converting, contrast, palettes and
 * gradients. The sums are exported for the checks.
 */
import { h, field, row, input, select, buttons, status, copy, save, canvasBlob, facts } from './ui.js';

const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
/** Any CSS colour as [r, g, b, a] (0 to 255, a 0 to 1), or null. */
export function parseColour (s) {
  s = String(s || '').trim(); if (!s) return null;
  let m = /^#?([0-9a-f]{3,8})$/i.exec(s);
  if (m && [3, 4, 6, 8].includes(m[1].length)) { let x = m[1]; if (x.length < 6) x = [...x].map(c => c + c).join(''); return [0, 2, 4].map(i => parseInt(x.slice(i, i + 2), 16)).concat(x.length === 8 ? parseInt(x.slice(6, 8), 16) / 255 : 1); }
  if (typeof document === 'undefined') return null;
  const g = document.createElement('canvas').getContext('2d'); g.fillStyle = '#010203'; g.fillStyle = s;
  const f = g.fillStyle; if (f === '#010203' && !/^#?010203$/i.test(s) && !/rgb\(\s*1\D+2\D+3\b/.test(s)) return null;
  if (f.startsWith('#')) return parseColour(f);
  m = /rgba?\(([^)]+)\)/.exec(f); if (!m) return null;
  const p = m[1].split(',').map(Number); return [p[0], p[1], p[2], p[3] ?? 1];
}
export const toHex = ([r, g, b, a = 1]) => '#' + [r, g, b].map(v => Math.round(v).toString(16).padStart(2, '0')).join('') + (a < 1 ? Math.round(a * 255).toString(16).padStart(2, '0') : '');
export function toHsl ([r, g, b]) {
  r /= 255; g /= 255; b /= 255; const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2; let hh = 0, s = 0;
  if (mx !== mn) { const d = mx - mn; s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn); hh = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; hh *= 60; }
  return [hh, s * 100, l * 100];
}
export function fromHsl (hh, s, l) {
  s /= 100; l /= 100; const k = n => (n + hh / 30) % 12, a = s * Math.min(l, 1 - l);
  return [0, 8, 4].map(n => Math.round(255 * (l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1)))));
}
const lin = c => { c /= 255; return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
export function toOklch ([r, g, b]) {
  const R = lin(r), G = lin(g), B = lin(b);
  const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B), m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B), s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, Bb = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return [L * 100, Math.hypot(A, Bb), (Math.atan2(Bb, A) * 180 / Math.PI + 360) % 360];
}
/** WCAG relative luminance and contrast ratio. */
export const luminance = ([r, g, b]) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
export const contrastRatio = (a, b) => { const x = luminance(a), y = luminance(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };

function colourInput (value, onChange) {
  const txt = input(value), pick = input(value, { type: 'color' }), sw = h('span', { class: 'tl-sw' });
  const set = c => { sw.style.background = toHex(c); pick.value = toHex(c).slice(0, 7); onChange(c); };
  txt.oninput = () => { const c = parseColour(txt.value); if (c) set(c); };
  pick.oninput = () => { txt.value = pick.value; set(parseColour(pick.value)); };
  const w = h('div', { class: 'tl-colour' }, pick, txt, sw); w.get = () => parseColour(txt.value) || parseColour(pick.value); w.set = v => { txt.value = v; set(parseColour(v)); };
  return w;
}

export function colour (p, ctx) {
  const out = h('div', { class: 'tl-sums' });
  const show = c => {
    out.innerHTML = ''; if (!c) return;
    const [hh, s, l] = toHsl(c), [L, C, H] = toOklch(c), r1 = n => Math.round(n * 10) / 10;
    for (const [k, v] of [['HEX', toHex(c)], ['RGB', `rgb(${c.slice(0, 3).map(Math.round).join(' ')}${c[3] < 1 ? ' / ' + r1(c[3]) : ''})`], ['HSL', `hsl(${Math.round(hh)} ${Math.round(s)}% ${Math.round(l)}%)`], ['OKLCH', `oklch(${r1(L)}% ${(Math.round(C * 1000) / 1000)} ${Math.round(H)})`]])
      out.append(h('div', { class: 'tl-sum' }, h('b', { text: k }), h('code', { text: v }), h('button', { type: 'button', class: 'gm-x', title: 'Copy', 'aria-label': 'Copy ' + k, onclick: () => copy(v, ctx), text: '⧉' })));
  };
  const ci = colourInput('#e8907a', show);
  p.append(field('Colour', ci, 'Type it any way CSS knows: #e8907a, rgb(232 144 122), hsl(12 70% 70%), tomato'), out);
  show(ci.get());
}

export function contrast (p, ctx) {
  const say = status(), demo = h('div', { class: 'tl-demo' }, h('p', { class: 'big', text: 'Large text, 24 pixels' }), h('p', { text: 'Normal text at 16 pixels, as most of a page is.' })), out = h('div');
  const run = () => {
    const f = fg.get(), b = bg.get(); if (!f || !b) return;
    const r = contrastRatio(f, b), mark = ok => ok ? 'passes' : 'fails';
    demo.style.color = toHex(f); demo.style.background = toHex(b);
    say.say('Contrast ' + (Math.round(r * 100) / 100) + ' to 1.', r >= 4.5 ? 'ok' : r >= 3 ? '' : 'bad');
    out.innerHTML = ''; out.append(facts([['Normal text, AA (4.5)', mark(r >= 4.5)], ['Normal text, AAA (7)', mark(r >= 7)], ['Large text, AA (3)', mark(r >= 3)], ['Large text, AAA (4.5)', mark(r >= 4.5)], ['Icons and borders (3)', mark(r >= 3)]]));
  };
  const fg = colourInput('#14171c', run), bg = colourInput('#f3f4f6', run);
  p.append(row(field('Text', fg), field('Background', bg)), buttons(['Swap them', () => { const a = toHex(fg.get()), b = toHex(bg.get()); fg.set(b); bg.set(a); }]), say, demo, out);
  run();
}

/** Colours that go with one: a harmony as hex values. */
export function harmony (c, kind) {
  const [hh, s, l] = toHsl(c), at = (dh, ds = 0, dl = 0) => toHex(fromHsl((hh + dh + 360) % 360, clamp(s + ds, 0, 100), clamp(l + dl, 4, 96)));
  switch (kind) {
    case 'complement': return [at(0), at(180), at(0, -10, 18), at(180, -10, 18), at(0, 0, -20)];
    case 'analogous': return [at(-40), at(-20), at(0), at(20), at(40)];
    case 'triad': return [at(0), at(120), at(240), at(0, -15, 20), at(120, -15, 20)];
    case 'split': return [at(0), at(150), at(210), at(0, -15, 22), at(0, 0, -22)];
    case 'square': return [at(0), at(90), at(180), at(270)];
    case 'shades': return [-36, -24, -12, 0, 12, 24, 36].map(d => at(0, 0, d));
    default: return [at(0)];
  }
}
export function palette (p, ctx) {
  const kind = select([['analogous', 'Neighbours (analogous)'], ['complement', 'Opposites (complementary)'], ['triad', 'Three apart (triadic)'], ['split', 'Split opposites'], ['square', 'Four apart'], ['shades', 'Lighter and darker']], 'analogous');
  const out = h('div', { class: 'tl-swatches' }); let cols = [];
  const run = () => { const c = base.get(); if (!c) return; cols = harmony(c, kind.value); out.innerHTML = ''; for (const x of cols) out.append(h('button', { type: 'button', class: 'tl-swatch', title: 'Copy ' + x, onclick: () => copy(x, ctx) }, h('i', { style: { background: x } }), h('b', { text: x }))); };
  const base = colourInput('#5b8cff', run);
  kind.onchange = run;
  p.append(row(field('Start from', base), field('Kind', kind)), out, buttons(['Copy as CSS', () => copy(':root {\n' + cols.map((x, i) => `  --colour-${i + 1}: ${x};`).join('\n') + '\n}', ctx)]));
  run();
}

export function gradient (p, ctx) {
  const kind = select([['linear', 'Linear'], ['radial', 'Radial'], ['conic', 'Conic']], 'linear'), angle = input('135', { type: 'range', min: 0, max: 360, step: 1 }), av = h('span', { class: 'tl-val', text: '135°' });
  const size = select([['1920x1080', '1920 × 1080'], ['1080x1080', '1080 × 1080'], ['2560x1440', '2560 × 1440'], ['1080x1920', '1080 × 1920 (phone)']], '1920x1080');
  const view = h('div', { class: 'tl-grad' }), code = h('code', { class: 'tl-code' }); let css = '';
  const stops = [colourInput('#ff7a59', () => run()), colourInput('#7b5cff', () => run())];
  const stopsBox = h('div', { class: 'tl-stops' }, stops);
  const run = () => {
    const list = stops.map((s, i) => `${toHex(s.get() || [0, 0, 0])} ${Math.round(i / Math.max(1, stops.length - 1) * 100)}%`).join(', ');
    css = kind.value === 'linear' ? `linear-gradient(${angle.value}deg, ${list})` : kind.value === 'radial' ? `radial-gradient(circle at center, ${list})` : `conic-gradient(from ${angle.value}deg at center, ${list})`;
    view.style.background = css; code.textContent = 'background: ' + css + ';'; av.textContent = angle.value + '°';
  };
  angle.oninput = run; kind.onchange = run;
  const png = async () => {
    const [W, H] = size.value.split('x').map(Number), c = document.createElement('canvas'); c.width = W; c.height = H; const g = c.getContext('2d');
    const cols = stops.map(s => toHex(s.get() || [0, 0, 0])), a = (+angle.value - 90) * Math.PI / 180;
    let gr;
    if (kind.value === 'linear') { const len = Math.abs(W * Math.cos(a)) + Math.abs(H * Math.sin(a)); gr = g.createLinearGradient(W / 2 - Math.cos(a) * len / 2, H / 2 - Math.sin(a) * len / 2, W / 2 + Math.cos(a) * len / 2, H / 2 + Math.sin(a) * len / 2); }
    else if (kind.value === 'radial') gr = g.createRadialGradient(W / 2, H / 2, 0, W / 2, H / 2, Math.hypot(W, H) / 2);
    else gr = g.createConicGradient(a, W / 2, H / 2);   // CSS starts at the top, the canvas at the right
    cols.forEach((col, i) => gr.addColorStop(i / Math.max(1, cols.length - 1), col));
    g.fillStyle = gr; g.fillRect(0, 0, W, H);
    await save('gradient ' + size.value + '.png', await canvasBlob(c), ctx);
  };
  p.append(view, row(field('Kind', kind), field('Angle', h('div', { class: 'tl-range' }, angle, av))), field('Colours', stopsBox),
    buttons(['Add a colour', () => { if (stops.length >= 6) return; const s = colourInput('#ffffff', () => run()); stops.push(s); stopsBox.append(s); run(); }], ['Take the last off', () => { if (stops.length <= 2) return; stops.pop().remove(); run(); }]),
    code, row(field('Picture size', size)), buttons(['Copy CSS', () => copy('background: ' + css + ';', ctx)], ['Save PNG', png, { primary: true }]));
  run();
}

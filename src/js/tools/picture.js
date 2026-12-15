/**
 * The Tools tab's picture makers (v3.72.0): what is drawn round, over or
 * out of pictures. Words for a meme or a caption, a watermark, borders and
 * a round profile picture, pictures joined, cut into tiles or put on a
 * sheet, two compared with a slider, a screenshot in a frame, icons and
 * favicons, SVG files tidied and turned into PNG, and many pictures turned
 * or cropped at once. All drawn in the page, so they work on the phone too.
 *
 * The pure parts (makeIco, tidySvg, svgFacts, fitBox) are exported for the
 * checks.
 */
import { h, field, row, input, select, check, buttons, drop, status, save, saveMany, imageOf, canvasBlob, baseName, copy, facts, fmtBytes, textOut, area } from './ui.js';

const IMG = 'image/*,.heic,.avif';
const TYPES = { webp: 'image/webp', jpg: 'image/jpeg', png: 'image/png' };
const canvas = (w, hh) => { const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(hh)); return c; };
const extOf = f => /png$/i.test(f?.type || f?.name || '') ? 'png' : /webp$/i.test(f?.type || f?.name || '') ? 'webp' : 'jpg';
const range = (v, min, max, unit = '') => { const r = input(String(v), { type: 'range', min, max, step: 1 }), val = h('span', { class: 'tl-val', text: v + unit }); r.addEventListener('input', () => { val.textContent = r.value + unit; }); r.box = h('div', { class: 'tl-range' }, r, val); return r; };
const FONT = 'Outfit, system-ui, -apple-system, "Segoe UI", sans-serif';
// Browsers draw a canvas up to about 16384 pixels a side (less on phones): a join or a sheet is kept within it
const MAX_SIDE = 16000, MAX_AREA = 120e6;
/** A width and height made smaller, keeping their shape, to fit a canvas's limits. */
export function fitBox (w, hh, side = MAX_SIDE, areaMax = MAX_AREA) {
  const k = Math.min(1, side / w, side / hh, Math.sqrt(areaMax / (w * hh)));
  return [Math.max(1, Math.round(w * k)), Math.max(1, Math.round(hh * k)), k];
}
function roundRect (g, x, y, w, hh, r) { r = Math.max(0, Math.min(r, w / 2, hh / 2)); g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + hh, r); g.arcTo(x + w, y + hh, x, y + hh, r); g.arcTo(x, y + hh, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); }
/** The lines a text breaks into to fit a width. */
function wrap (g, text, maxW) {
  const out = [];
  for (const para of String(text).split('\n')) {
    let line = '';
    for (const word of para.split(/\s+/).filter(Boolean)) {
      const t = line ? line + ' ' + word : word;
      if (g.measureText(t).width > maxW && line) { out.push(line); line = word; } else line = t;
    }
    out.push(line);
  }
  return out;
}
/** The preview: the result made small enough to show (900 by 600 at most), shown once there is one. */
const view = () => h('canvas', { class: 'tl-canvas tl-fit', width: 900, height: 300, hidden: true });
const toView = (v, c) => { const k = Math.min(1, 900 / c.width, 600 / c.height); v.width = Math.max(1, Math.round(c.width * k)); v.height = Math.max(1, Math.round(c.height * k)); const g = v.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(c, 0, 0, v.width, v.height); v.hidden = false; };
async function saveAs (name, c, fmt, ctx) { return save(name + '.' + fmt, await canvasBlob(c, TYPES[fmt], 0.92), ctx); }
const formatPick = (v = 'png') => select([['png', 'PNG'], ['jpg', 'JPG'], ['webp', 'WebP']], v);
// a preview drawn at most once a frame, however fast a slider moves
const later = fn => { let q = 0; return () => { if (!q) q = requestAnimationFrame(() => { q = 0; fn(); }); }; };

// ── words for a meme or a caption ───────────────────────────────────────
export function memeText (p, ctx) {
  const style = select([['meme', 'A meme: white words with a black edge, at the top and the bottom'], ['caption', 'A caption: on a white band above the picture'], ['bar', 'Under it: on a dark band below']], 'meme');
  const top = input('', { placeholder: 'Words at the top' }), bottom = input('', { placeholder: 'Words at the bottom' }), size = range(10, 4, 20, '%');
  const caps = check('In capitals', true), v = view(), say = status();
  let img = null, file = null;
  const make = () => {
    const iw = img.naturalWidth, ih = img.naturalHeight, fs = Math.round(Math.min(iw, ih) * +size.value / 100), s = style.value;
    const probe = canvas(10, 10).getContext('2d'); probe.font = `700 ${fs}px ${FONT}`;
    const tx = t => caps.input.checked && s === 'meme' ? t.toUpperCase() : t;
    const pad = Math.round(fs * 0.6), lines = s === 'meme' ? [] : wrap(probe, tx(top.value), iw - pad * 2), band = s === 'meme' || !top.value.trim() ? 0 : lines.length * fs * 1.25 + pad * 2;
    const c = canvas(iw, ih + band), g = c.getContext('2d');
    if (s === 'caption') { g.fillStyle = '#fff'; g.fillRect(0, 0, iw, band); g.drawImage(img, 0, band); }
    else if (s === 'bar') { g.drawImage(img, 0, 0); g.fillStyle = '#111'; g.fillRect(0, ih, iw, band); }
    else g.drawImage(img, 0, 0);
    g.textAlign = 'center';
    if (s === 'meme') {
      g.font = `800 ${fs}px Impact, Anton, "Arial Black", ${FONT}`; g.lineJoin = 'round'; g.lineWidth = Math.max(2, fs / 7); g.strokeStyle = '#000'; g.fillStyle = '#fff';
      const put = (t, y, base) => { g.textBaseline = base; const ls = wrap(g, tx(t), iw - pad * 2); ls.forEach((l, i) => { const yy = base === 'top' ? y + i * fs * 1.1 : y - (ls.length - 1 - i) * fs * 1.1; g.strokeText(l, iw / 2, yy); g.fillText(l, iw / 2, yy); }); };
      if (top.value.trim()) put(top.value, pad, 'top');
      if (bottom.value.trim()) put(bottom.value, ih - pad, 'bottom');
    } else {
      g.font = `600 ${fs}px ${FONT}`; g.textBaseline = 'top'; g.fillStyle = s === 'caption' ? '#111' : '#f4f4f4';
      const y0 = s === 'caption' ? pad : ih + pad;
      lines.forEach((l, i) => g.fillText(l, iw / 2, y0 + i * fs * 1.25));
    }
    return c;
  };
  const draw = later(() => { bottom.closest('.tl-field').hidden = style.value !== 'meme'; caps.hidden = style.value !== 'meme'; top.placeholder = style.value === 'meme' ? 'Words at the top' : 'The words'; if (img) toView(v, make()); });
  for (const e of [style, top, bottom, size]) e.addEventListener('input', draw);
  caps.input.onchange = draw;
  p.append(drop({ accept: IMG, label: 'Drop a picture here', onFiles: async ([f]) => { try { img = await imageOf(f); file = f; draw(); } catch (e) { say.say(e.message, 'bad'); } } }),
    field('How', style), row(field('Words', top), field('Words at the bottom', bottom)), row(field('Size', size.box), h('div', { class: 'tl-field' }, caps)), v,
    buttons(['Save JPG', () => img && saveAs(baseName(file.name) + ' words', make(), 'jpg', ctx), { primary: true }], ['Save PNG', () => img && saveAs(baseName(file.name) + ' words', make(), 'png', ctx)]), say);
  draw();
}

// ── a watermark on many pictures ────────────────────────────────────────
const SPOTS = [['br', 'Bottom right'], ['bl', 'Bottom left'], ['tr', 'Top right'], ['tl', 'Top left'], ['c', 'In the middle'], ['b', 'Bottom middle'], ['tile', 'All over, at a slant']];
function stamp (g, W, H, mark, spot, size, alpha, margin) {
  g.save(); g.globalAlpha = alpha;
  const draw1 = (x, y) => { if (mark.img) g.drawImage(mark.img, x, y, mark.w, mark.h); else { g.font = mark.font; g.textBaseline = 'top'; g.lineWidth = Math.max(1, mark.h / 14); g.strokeStyle = 'rgba(0,0,0,.55)'; g.strokeText(mark.text, x, y); g.fillStyle = mark.colour; g.fillText(mark.text, x, y); } };
  if (spot === 'tile') {
    g.translate(W / 2, H / 2); g.rotate(-Math.PI / 6);
    const stepX = mark.w * 1.8, stepY = mark.h * 3.2, R = Math.hypot(W, H);
    for (let y = -R; y < R; y += stepY) for (let x = -R + ((y / stepY) % 2 ? stepX / 2 : 0); x < R; x += stepX) draw1(x, y);
  } else {
    const m = margin, x = /l$/.test(spot) ? m : /r$/.test(spot) ? W - mark.w - m : (W - mark.w) / 2, y = /^t/.test(spot) ? m : spot === 'c' ? (H - mark.h) / 2 : H - mark.h - m;
    draw1(x, y);
  }
  g.restore();
}
export function watermark (p, ctx) {
  const what = select([['text', 'Words'], ['logo', 'A logo or a picture']], 'text'), text = input('© ' + new Date().getFullYear(), { placeholder: 'Your name or site' });
  const colour = input('#ffffff', { type: 'color' }), spot = select(SPOTS, 'br'), size = range(20, 5, 60, '%'), alpha = range(55, 10, 100, '%');
  const fmt = select([['same', 'As they were'], ['jpg', 'JPG'], ['png', 'PNG'], ['webp', 'WebP']], 'same');
  const v = view(), say = status(); let files = [], logo = null, first = null;
  const logoDrop = drop({ accept: IMG, label: 'Drop the logo here (a PNG with a see-through background is best)', onFiles: async ([f]) => { try { logo = await imageOf(f); draw(); } catch (e) { say.say(e.message, 'bad'); } } });
  const markFor = (W, H, g) => {
    const w = W * +size.value / 100;
    if (what.value === 'logo') return logo ? { img: logo, w, h: w * logo.naturalHeight / logo.naturalWidth } : null;
    const fs = Math.max(10, Math.round(w / Math.max(4, text.value.length) * 1.7)); g.font = `600 ${fs}px ${FONT}`;
    return { text: text.value, font: g.font, colour: colour.value, w: g.measureText(text.value).width, h: fs * 1.15 };
  };
  const make = img => { const c = canvas(img.naturalWidth, img.naturalHeight), g = c.getContext('2d'); g.drawImage(img, 0, 0); const m = markFor(c.width, c.height, g); if (m && (m.img || m.text.trim())) stamp(g, c.width, c.height, m, spot.value, 0, +alpha.value / 100, Math.round(Math.min(c.width, c.height) * 0.03)); return c; };
  const draw = later(() => { logoDrop.hidden = what.value !== 'logo'; text.closest('.tl-field').hidden = colour.closest('.tl-field').hidden = what.value === 'logo'; if (first) toView(v, make(first)); });
  for (const e of [what, text, colour, spot, size, alpha]) e.addEventListener('input', draw);
  p.append(drop({ accept: IMG, multiple: true, label: 'Drop the pictures here, as many as you like', onFiles: async fs => { files = fs; try { if (first) URL.revokeObjectURL(first._url); first = await imageOf(fs[0]); draw(); say.say(fs.length + (fs.length === 1 ? ' picture' : ' pictures') + '. The first is shown.'); } catch (e) { say.say(e.message, 'bad'); } } }),
    row(field('The mark', what), field('Where', spot)), row(field('Words', text), field('Colour', colour)), logoDrop, row(field('Size', size.box), field('How strong', alpha.box)), v, field('Save as', fmt),
    buttons(['Save them all', async () => {
      if (!files.length) return; const out = [];
      for (const [i, f] of files.entries()) {
        say.say(`Working on ${i + 1} of ${files.length}…`);
        try { const img = await imageOf(f), e = fmt.value === 'same' ? extOf(f) : fmt.value, b = await canvasBlob(make(img), TYPES[e], 0.92); URL.revokeObjectURL(img._url); out.push({ name: baseName(f.name) + ' marked.' + e, data: new Uint8Array(await b.arrayBuffer()) }); }
        catch (e) { say.say(f.name + ': ' + e.message, 'bad'); }
      }
      if (out.length) { await saveMany(out, ctx); say.say(out.length + ' saved.', 'ok'); }
    }, { primary: true }]), say);
  draw();
}

// ── borders, round corners and a circle ─────────────────────────────────
export function borders (p, ctx) {
  const shape = select([['frame', 'A border round it'], ['round', 'Round corners'], ['circle', 'A circle (a profile picture)'], ['polaroid', 'An instant photo, white with a deeper foot']], 'frame');
  const width = range(4, 0, 20, '%'), radius = range(8, 0, 50, '%'), colour = input('#ffffff', { type: 'color' }), shadow = check('A soft shadow under it');
  const side = select([['0', 'As big as it is'], ['1024', '1024 pixels'], ['512', '512 pixels'], ['400', '400 pixels']], '0');
  const v = view(), say = status(); let img = null, file = null;
  const make = () => {
    const iw = img.naturalWidth, ih = img.naturalHeight, s = shape.value;
    if (s === 'circle') {
      const d = +side.value || Math.min(iw, ih), c = canvas(d, d), g = c.getContext('2d'), m = Math.min(iw, ih), b = d * +width.value / 200;
      g.beginPath(); g.arc(d / 2, d / 2, d / 2, 0, Math.PI * 2); g.closePath();
      if (b > 0) { g.fillStyle = colour.value; g.fill(); }
      g.save(); g.beginPath(); g.arc(d / 2, d / 2, d / 2 - b, 0, Math.PI * 2); g.clip();
      g.drawImage(img, (iw - m) / 2, (ih - m) / 2, m, m, b, b, d - b * 2, d - b * 2); g.restore();
      return c;
    }
    const bw = Math.round(Math.min(iw, ih) * +width.value / 100), foot = s === 'polaroid' ? Math.round(Math.max(bw, Math.min(iw, ih) * 0.04)) * 4 : bw;
    const sh = shadow.input.checked ? Math.round(Math.min(iw, ih) * 0.04) : 0;
    const W = iw + bw * 2, H = ih + bw + foot, c = canvas(W + sh * 2, H + sh * 2), g = c.getContext('2d');
    const r = s === 'round' ? Math.min(W, H) * +radius.value / 200 : s === 'polaroid' ? Math.min(W, H) * 0.01 : 0;
    if (sh) { g.save(); g.shadowColor = 'rgba(0,0,0,.35)'; g.shadowBlur = sh; g.shadowOffsetY = sh / 3; roundRect(g, sh, sh, W, H, r); g.fillStyle = bw ? colour.value : '#000'; g.fill(); g.restore(); }
    g.save(); roundRect(g, sh, sh, W, H, r); g.clip();
    if (bw) { g.fillStyle = colour.value; g.fillRect(sh, sh, W, H); }
    const ir = s === 'round' && bw ? Math.max(0, r - bw) : r;
    roundRect(g, sh + bw, sh + bw, iw, ih, ir); g.clip(); g.drawImage(img, sh + bw, sh + bw); g.restore();
    return c;
  };
  const draw = later(() => { radius.box.closest('.tl-field').hidden = shape.value !== 'round'; side.closest('.tl-field').hidden = shape.value !== 'circle'; shadow.hidden = shape.value === 'circle'; if (img) toView(v, make()); });
  for (const e of [shape, width, radius, colour, side]) e.addEventListener('input', draw);
  shadow.input.onchange = draw;
  p.append(drop({ accept: IMG, label: 'Drop a picture here', onFiles: async ([f]) => { try { img = await imageOf(f); file = f; draw(); } catch (e) { say.say(e.message, 'bad'); } } }),
    row(field('Shape', shape), field('Border', width.box)), row(field('Colour', colour), field('Corners', radius.box)), row(field('Size', side), h('div', { class: 'tl-field' }, shadow)), v,
    buttons(['Save PNG', () => img && saveAs(baseName(file.name) + ' ' + shape.value, make(), 'png', ctx), { primary: true }]), say);
  draw();
}

// ── pictures joined, cut into tiles, put on a sheet ─────────────────────
async function images (files, say) { const out = []; for (const f of files) { try { out.push(await imageOf(f)); } catch (e) { say.say(e.message, 'bad'); } } return out; }
const free = imgs => imgs.forEach(i => i?._url && URL.revokeObjectURL(i._url));
export function imageJoin (p, ctx) {
  const dir = select([['col', 'In a column, one under another (long screenshots)'], ['row', 'Side by side']], 'col'), match = check('Make them the same width (or height)', true);
  const gap = range(0, 0, 80, ' px'), bg = input('#ffffff', { type: 'color' }), fmt = formatPick('png'), v = view(), say = status();
  let imgs = [];
  const make = () => {
    const col = dir.value === 'col', g0 = +gap.value;
    const base = match.input.checked ? Math.max(...imgs.map(i => col ? i.naturalWidth : i.naturalHeight)) : 0;
    const sz = imgs.map(i => { const k = base ? base / (col ? i.naturalWidth : i.naturalHeight) : 1; return [i.naturalWidth * k, i.naturalHeight * k]; });
    let W = col ? Math.max(...sz.map(s => s[0])) : sz.reduce((a, s) => a + s[0], 0) + g0 * (imgs.length - 1);
    let H = col ? sz.reduce((a, s) => a + s[1], 0) + g0 * (imgs.length - 1) : Math.max(...sz.map(s => s[1]));
    const [cw, chh, k] = fitBox(W, H), c = canvas(cw, chh), g = c.getContext('2d');
    g.fillStyle = bg.value; g.fillRect(0, 0, cw, chh); g.scale(k, k);
    let at = 0;
    imgs.forEach((im, i) => { const [w, hh] = sz[i]; if (col) g.drawImage(im, (W - w) / 2, at, w, hh); else g.drawImage(im, at, (H - hh) / 2, w, hh); at += (col ? hh : w) + g0; });
    if (k < 1) say.say(`Made ${Math.round(k * 100)}% of its size, the most a picture can be here.`);
    return c;
  };
  const draw = later(() => { if (imgs.length) toView(v, make()); });
  for (const e of [dir, gap, bg]) e.addEventListener('input', draw);
  match.input.onchange = draw;
  p.append(drop({ accept: IMG, multiple: true, label: 'Drop the pictures here, in the order they go', onFiles: async fs => { free(imgs); imgs = await images(fs, say); draw(); } }),
    row(field('How', dir), field('Space between', gap.box)), row(field('Background', bg), h('div', { class: 'tl-field' }, match)), v, field('Save as', fmt),
    buttons(['Save', () => imgs.length && saveAs('joined', make(), fmt.value, ctx), { primary: true }]), say);
}
export function imageTiles (p, ctx) {
  const grid = select([['3x3', '3 × 3 (a grid of posts)'], ['1x3', '3 across (a wide picture in three)'], ['3x1', '3 down'], ['2x2', '2 × 2'], ['2x3', '2 down, 3 across'], ['4x4', '4 × 4']], '3x3');
  const square = check('Square tiles (the picture cut to fit)', true), fmt = formatPick('jpg'), v = view(), say = status();
  let img = null, file = null;
  const cut = () => {
    const [rows, cols] = grid.value.split('x').map(Number), iw = img.naturalWidth, ih = img.naturalHeight;
    let tw = iw / cols, th = ih / rows, ox = 0, oy = 0;
    if (square.input.checked) { const s = Math.min(tw, th); tw = th = s; ox = (iw - s * cols) / 2; oy = (ih - s * rows) / 2; }
    const tiles = [];
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) { const t = canvas(tw, th); t.getContext('2d').drawImage(img, ox + c * tw, oy + r * th, tw, th, 0, 0, t.width, t.height); tiles.push({ r, c, t }); }
    return { tiles, rows, cols, tw, th, ox, oy };
  };
  const draw = later(() => {
    if (!img) return;
    const { rows, cols, tw, th, ox, oy } = cut(), c = canvas(img.naturalWidth, img.naturalHeight), g = c.getContext('2d');
    g.drawImage(img, 0, 0); g.strokeStyle = '#fff'; g.lineWidth = Math.max(2, img.naturalWidth / 300); g.setLineDash([g.lineWidth * 4, g.lineWidth * 3]);
    for (let r = 0; r <= rows; r++) { g.beginPath(); g.moveTo(ox, oy + r * th); g.lineTo(ox + cols * tw, oy + r * th); g.stroke(); }
    for (let k = 0; k <= cols; k++) { g.beginPath(); g.moveTo(ox + k * tw, oy); g.lineTo(ox + k * tw, oy + rows * th); g.stroke(); }
    toView(v, c);
  });
  grid.onchange = draw; square.input.onchange = draw;
  p.append(drop({ accept: IMG, label: 'Drop a picture here', onFiles: async ([f]) => { try { img = await imageOf(f); file = f; draw(); } catch (e) { say.say(e.message, 'bad'); } } }),
    row(field('Tiles', grid), h('div', { class: 'tl-field' }, square)), v, field('Save as', fmt),
    buttons(['Save the tiles', async () => {
      if (!img) return; const out = [];
      // numbered from the top left, row by row
      for (const { r, c, t } of cut().tiles) { const b = await canvasBlob(t, TYPES[fmt.value], 0.92); out.push({ name: `${baseName(file.name)} ${String(r * 10 + c + 1).padStart(2, '0')} row ${r + 1} col ${c + 1}.${fmt.value}`, data: new Uint8Array(await b.arrayBuffer()) }); }
      await saveMany(out, ctx); say.say(out.length + ' tiles saved.', 'ok');
    }, { primary: true }]), say);
}
export function picSheet (p, ctx) {
  const cols = range(4, 1, 10), shape = select([['1', 'Square'], ['1.333', '4:3'], ['0.75', '3:4'], ['1.778', '16:9'], ['0', 'As each one is (a row as tall as its tallest)']], '1');
  const cell = select([['300', '300 pixels a picture'], ['500', '500 pixels'], ['800', '800 pixels']], '500'), gap = range(12, 0, 60, ' px');
  const names = check('Each one\'s name under it'), bg = input('#ffffff', { type: 'color' }), fmt = formatPick('jpg'), v = view(), say = status();
  let imgs = [], files = [];
  const make = () => {
    const n = imgs.length, C = Math.min(+cols.value, n), R = Math.ceil(n / C), cw = +cell.value, ar = +shape.value, g0 = +gap.value;
    const lab = names.input.checked ? Math.round(cw * 0.09) : 0, ch = ar ? cw / ar : cw;
    const W = C * cw + (C + 1) * g0, H = R * (ch + lab) + (R + 1) * g0, [w2, h2, k] = fitBox(W, H), c = canvas(w2, h2), g = c.getContext('2d');
    g.fillStyle = bg.value; g.fillRect(0, 0, w2, h2); g.scale(k, k);
    imgs.forEach((im, i) => {
      const x = g0 + (i % C) * (cw + g0), y = g0 + Math.floor(i / C) * (ch + lab + g0), iw = im.naturalWidth, ih = im.naturalHeight;
      if (ar) { const s = Math.max(cw / iw, ch / ih), sw = cw / s, sh = ch / s; g.drawImage(im, (iw - sw) / 2, (ih - sh) / 2, sw, sh, x, y, cw, ch); }
      else { const s = Math.min(cw / iw, ch / ih); g.drawImage(im, x + (cw - iw * s) / 2, y + (ch - ih * s) / 2, iw * s, ih * s); }
      if (lab) { g.fillStyle = luminous(bg.value) ? '#222' : '#eee'; g.font = `500 ${Math.round(lab * 0.55)}px ${FONT}`; g.textBaseline = 'middle'; g.textAlign = 'center'; g.fillText(files[i]?.name || '', x + cw / 2, y + ch + lab / 2, cw); }
    });
    return c;
  };
  const draw = later(() => { if (imgs.length) toView(v, make()); });
  for (const e of [cols, shape, cell, gap, bg]) e.addEventListener('input', draw);
  names.input.onchange = draw;
  p.append(drop({ accept: IMG, multiple: true, label: 'Drop the pictures here, as many as you like', onFiles: async fs => { free(imgs); files = fs; imgs = await images(fs, say); draw(); } }),
    row(field('Across', cols.box), field('Each one', shape)), row(field('Size', cell), field('Space between', gap.box)), row(field('Background', bg), h('div', { class: 'tl-field' }, names)), v, field('Save as', fmt),
    buttons(['Save', () => imgs.length && saveAs('sheet of ' + imgs.length, make(), fmt.value, ctx), { primary: true }]), say);
}
const luminous = hex => { const n = parseInt(String(hex).slice(1), 16); return (0.2126 * (n >> 16 & 255) + 0.7152 * (n >> 8 & 255) + 0.0722 * (n & 255)) > 140; };

// ── two compared with a slider ──────────────────────────────────────────
export function imageCompare (p, ctx) {
  const box = h('div', { class: 'tl-compare' }), before = h('img', { alt: 'Before' }), after = h('img', { alt: 'After' }), knob = h('input', { type: 'range', min: 0, max: 100, value: 50, class: 'tl-compare-knob', 'aria-label': 'Where the two meet' });
  const afterWrap = h('div', { class: 'tl-compare-after' }, after), line = h('i', { class: 'tl-compare-line' });
  box.append(before, afterWrap, line, knob);
  const how = select([['split', 'Split where the slider is'], ['side', 'Side by side'], ['diff', 'What changed, lit up']], 'split'), say = status();
  let A = null, B = null;
  const set = () => { const x = knob.value + '%'; afterWrap.style.clipPath = `inset(0 0 0 ${x})`; line.style.left = x; };
  knob.oninput = set;
  const take = async (fs) => {
    try {
      const im = await Promise.all(fs.slice(0, 2).map(f => imageOf(f)));
      if (im.length === 1) { if (!A || B) { A = im[0]; B = null; } else B = im[0]; } else [A, B] = im;
      if (A) before.src = A.src; if (B) after.src = B.src;
      box.classList.toggle('has', !!(A && B)); set();
      say.say(A && B ? 'Drag across the pictures to compare.' : 'Now the second one.');
    } catch (e) { say.say(e.message, 'bad'); }
  };
  const make = () => {
    const W = A.naturalWidth, H = A.naturalHeight;
    if (how.value === 'side') { const s = H / B.naturalHeight, c = canvas(W + B.naturalWidth * s + 16, H), g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, H); g.drawImage(A, 0, 0); g.drawImage(B, W + 16, 0, B.naturalWidth * s, H); return c; }
    const c = canvas(W, H), g = c.getContext('2d', { willReadFrequently: true });
    if (how.value === 'diff') {
      g.drawImage(A, 0, 0); const a = g.getImageData(0, 0, W, H); g.drawImage(B, 0, 0, W, H); const b = g.getImageData(0, 0, W, H);
      for (let i = 0; i < a.data.length; i += 4) { const d = Math.abs(a.data[i] - b.data[i]) + Math.abs(a.data[i + 1] - b.data[i + 1]) + Math.abs(a.data[i + 2] - b.data[i + 2]), y = (a.data[i] + a.data[i + 1] + a.data[i + 2]) / 9; if (d > 24) { b.data[i] = 255; b.data[i + 1] = 40; b.data[i + 2] = 90; } else { b.data[i] = b.data[i + 1] = b.data[i + 2] = y; } }
      g.putImageData(b, 0, 0); return c;
    }
    const x = W * knob.value / 100; g.drawImage(A, 0, 0); g.save(); g.beginPath(); g.rect(x, 0, W - x, H); g.clip(); g.drawImage(B, 0, 0, W, H); g.restore();
    g.fillStyle = '#fff'; g.fillRect(x - Math.max(1, W / 600), 0, Math.max(2, W / 300), H);
    return c;
  };
  p.append(drop({ accept: IMG, multiple: true, label: 'Drop two pictures here, before and after', onFiles: take }), box, field('Save it as', how),
    buttons(['Save PNG', () => A && B && saveAs('compared', make(), 'png', ctx), { primary: true }]), say);
}

// ── a screenshot in a frame ─────────────────────────────────────────────
export const FRAMES = [['browser', 'A browser window'], ['mac', 'A Mac window'], ['win', 'A Windows window'], ['phone', 'A phone'], ['laptop', 'A laptop']];
export function frameShot (img, kind, o = {}) {
  const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height, dark = !!o.dark, u = Math.max(1, iw / 1000);
  const pad = o.bg === 'none' ? Math.round(24 * u) : Math.round(Math.max(iw, ih) * 0.07);
  let fw, fh, sx, sy;
  if (kind === 'phone') { const bez = Math.round(iw * 0.045); fw = iw + bez * 2; fh = ih + bez * 2; sx = bez; sy = bez; }
  else if (kind === 'laptop') { const bez = Math.round(iw * 0.03); fw = iw + bez * 2; fh = ih + bez * 2 + Math.round(iw * 0.06); sx = bez; sy = bez; }
  else { const bar = Math.round((kind === 'browser' ? 52 : kind === 'win' ? 34 : 30) * u); fw = iw; fh = ih + bar; sx = 0; sy = bar; }
  const extra = kind === 'laptop' ? Math.round(iw * 0.08) : 0;
  const c = canvas(fw + pad * 2 + extra * 2, fh + pad * 2), g = c.getContext('2d'), X = pad + extra, Y = pad;
  if (o.bg && o.bg !== 'none') {
    if (o.bg === 'grad') { const gr = g.createLinearGradient(0, 0, c.width, c.height); gr.addColorStop(0, '#e9e4ff'); gr.addColorStop(1, '#ffe2cf'); g.fillStyle = gr; }
    else g.fillStyle = o.bg;
    g.fillRect(0, 0, c.width, c.height);
  }
  const frame = dark ? '#202228' : '#f2f3f5', ink = dark ? '#c9ccd3' : '#5a5f6a';
  g.save(); g.shadowColor = 'rgba(10,12,20,.28)'; g.shadowBlur = 40 * u; g.shadowOffsetY = 14 * u;
  if (kind === 'phone') { roundRect(g, X, Y, fw, fh, fw * 0.12); g.fillStyle = '#0e0f12'; g.fill(); }
  else if (kind === 'laptop') { roundRect(g, X, Y, fw, fh - Math.round(iw * 0.06), 18 * u); g.fillStyle = '#1b1c20'; g.fill(); }
  else { roundRect(g, X, Y, fw, fh, kind === 'win' ? 8 * u : 12 * u); g.fillStyle = frame; g.fill(); }
  g.restore();
  g.save();
  if (kind === 'phone') roundRect(g, X + sx, Y + sy, iw, ih, fw * 0.09); else if (kind === 'laptop') g.rect(X + sx, Y + sy, iw, ih); else { roundRect(g, X, Y, fw, fh, kind === 'win' ? 8 * u : 12 * u); g.clip(); g.beginPath(); g.rect(X, Y + sy, iw, ih); }
  g.clip(); g.drawImage(img, X + sx, Y + sy, iw, ih); g.restore();
  if (kind === 'mac' || kind === 'browser') ['#ff5f57', '#febc2e', '#28c840'].forEach((col, i) => { g.fillStyle = col; g.beginPath(); g.arc(X + (20 + i * 20) * u, Y + sy / 2, 6 * u, 0, Math.PI * 2); g.fill(); });
  if (kind === 'browser') {
    const bw = Math.min(fw * 0.6, 640 * u), bx = X + (fw - bw) / 2, bh = sy * 0.56;
    roundRect(g, bx, Y + (sy - bh) / 2, bw, bh, bh / 2); g.fillStyle = dark ? '#2d3038' : '#ffffff'; g.fill();
    g.fillStyle = ink; g.font = `${Math.round(bh * 0.5)}px ${FONT}`; g.textBaseline = 'middle'; g.textAlign = 'center'; g.fillText(o.url || '', bx + bw / 2, Y + sy / 2, bw - 20 * u);
  }
  if (kind === 'win') {
    const s = sy * 0.32, cy = Y + sy / 2; g.strokeStyle = ink; g.lineWidth = Math.max(1, u);
    const xs = [X + fw - 120 * u, X + fw - 75 * u, X + fw - 28 * u];
    g.beginPath(); g.moveTo(xs[0] - s / 2, cy); g.lineTo(xs[0] + s / 2, cy); g.stroke();
    g.strokeRect(xs[1] - s / 2, cy - s / 2, s, s);
    g.beginPath(); g.moveTo(xs[2] - s / 2, cy - s / 2); g.lineTo(xs[2] + s / 2, cy + s / 2); g.moveTo(xs[2] + s / 2, cy - s / 2); g.lineTo(xs[2] - s / 2, cy + s / 2); g.stroke();
    if (o.url) { g.fillStyle = ink; g.font = `${Math.round(sy * 0.38)}px ${FONT}`; g.textBaseline = 'middle'; g.textAlign = 'left'; g.fillText(o.url, X + 14 * u, cy, fw * 0.6); }
  }
  if (kind === 'phone') { const nw = fw * 0.28, nh = sy * 0.75; roundRect(g, X + (fw - nw) / 2, Y + sy * 0.55, nw, nh, nh / 2); g.fillStyle = '#0e0f12'; g.fill(); }
  if (kind === 'laptop') {
    const bh = Math.round(iw * 0.06), by = Y + fh - bh, bw = fw + extra * 2;
    const gr = g.createLinearGradient(0, by, 0, by + bh); gr.addColorStop(0, '#d9dbe0'); gr.addColorStop(1, '#9fa3ab');
    g.fillStyle = gr; roundRect(g, X - extra, by, bw, bh, bh * 0.4); g.fill();
    g.fillStyle = 'rgba(0,0,0,.18)'; roundRect(g, X + fw / 2 - fw * 0.08, by, fw * 0.16, bh * 0.3, bh * 0.15); g.fill();
  }
  return c;
}
export function screenFrame (p, ctx) {
  const kind = select(FRAMES, 'browser'), dark = check('Dark'), url = input('', { placeholder: 'An address or a title for the bar' });
  const bg = select([['grad', 'A soft colour wash'], ['#ffffff', 'White'], ['#111318', 'Near black'], ['none', 'See-through']], 'grad');
  const v = view(), say = status(); let img = null, file = null;
  const make = () => frameShot(img, kind.value, { dark: dark.input.checked, url: url.value, bg: bg.value });
  const draw = later(() => { url.closest('.tl-field').hidden = !['browser', 'win'].includes(kind.value); if (img) toView(v, make()); });
  for (const e of [kind, url, bg]) e.addEventListener('input', draw);
  dark.input.onchange = draw;
  p.append(drop({ accept: IMG, label: 'Drop a screenshot here', onFiles: async ([f]) => { try { img = await imageOf(f); file = f; draw(); } catch (e) { say.say(e.message, 'bad'); } } }),
    row(field('Frame', kind), field('Behind it', bg)), row(field('In the bar', url), h('div', { class: 'tl-field' }, dark)), v,
    buttons(['Save PNG', () => img && saveAs(baseName(file.name) + ' framed', make(), 'png', ctx), { primary: true }]), say);
}

// ── icons and favicons ──────────────────────────────────────────────────
/** An .ico file holding PNG pictures: [{ size, data: Uint8Array of a PNG }]. */
export function makeIco (pngs) {
  const n = pngs.length, head = 6 + n * 16, total = head + pngs.reduce((a, x) => a + x.data.length, 0);
  const out = new Uint8Array(total), dv = new DataView(out.buffer);
  dv.setUint16(2, 1, true); dv.setUint16(4, n, true);
  let at = head;
  pngs.forEach((x, i) => {
    const e = 6 + i * 16;
    out[e] = x.size >= 256 ? 0 : x.size; out[e + 1] = x.size >= 256 ? 0 : x.size;   // 0 means 256
    dv.setUint16(e + 4, 1, true); dv.setUint16(e + 6, 32, true);
    dv.setUint32(e + 8, x.data.length, true); dv.setUint32(e + 12, at, true);
    out.set(x.data, at); at += x.data.length;
  });
  return out;
}
const SITE = [[16, 'favicon-16.png'], [32, 'favicon-32.png'], [48, 'favicon-48.png'], [180, 'apple-touch-icon.png'], [192, 'icon-192.png'], [512, 'icon-512.png']];
export function iconMaker (p, ctx) {
  const shape = select([['square', 'Square, as it is'], ['round', 'Round corners'], ['circle', 'A circle']], 'square'), pad = range(0, 0, 30, '%');
  const bg = input('#ffffff', { type: 'color' }), clear = check('See-through behind it', true), v = h('div', { class: 'tl-icons' }), say = status();
  const out = textOut({ name: 'icons.html', rows: 9 }, ctx);
  let img = null;
  const draw1 = size => {
    const c = canvas(size, size), g = c.getContext('2d'), m = Math.min(img.naturalWidth, img.naturalHeight), p0 = size * +pad.value / 100;
    g.save();
    if (shape.value === 'circle') { g.beginPath(); g.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2); g.clip(); }
    else if (shape.value === 'round') { roundRect(g, 0, 0, size, size, size * 0.22); g.clip(); }
    if (!clear.input.checked) { g.fillStyle = bg.value; g.fillRect(0, 0, size, size); }
    g.imageSmoothingQuality = 'high';
    g.drawImage(img, (img.naturalWidth - m) / 2, (img.naturalHeight - m) / 2, m, m, p0, p0, size - p0 * 2, size - p0 * 2);
    g.restore();
    return c;
  };
  const png = async size => new Uint8Array(await (await canvasBlob(draw1(size))).arrayBuffer());
  const draw = later(() => {
    bg.closest('.tl-field').hidden = clear.input.checked;
    if (!img) return; v.innerHTML = '';
    for (const s of [16, 32, 48, 64, 128, 256]) { const c = draw1(s); c.className = 'tl-icon'; c.title = s + ' × ' + s; v.append(h('figure', {}, c, h('figcaption', { text: String(s) }))); }
    out.set(['<link rel="icon" href="/favicon.ico" sizes="48x48">', '<link rel="icon" type="image/png" sizes="32x32" href="/favicon-32.png">', '<link rel="icon" type="image/png" sizes="16x16" href="/favicon-16.png">',
      '<link rel="apple-touch-icon" href="/apple-touch-icon.png">', '<link rel="manifest" href="/site.webmanifest">'].join('\n'));
  });
  for (const e of [shape, pad, bg]) e.addEventListener('input', draw);
  clear.input.onchange = draw;
  p.append(drop({ accept: IMG + ',image/svg+xml', label: 'Drop a picture or a logo here, square is best', onFiles: async ([f]) => { try { img = await imageOf(f); draw(); } catch (e) { say.say(e.message, 'bad'); } } }),
    row(field('Shape', shape), field('Space round it', pad.box)), row(field('Background', bg), h('div', { class: 'tl-field' }, clear)), v,
    buttons(['Save the site\'s icons', async () => {
      if (!img) return;
      const files = [{ name: 'favicon.ico', data: makeIco([{ size: 16, data: await png(16) }, { size: 32, data: await png(32) }, { size: 48, data: await png(48) }]) }];
      for (const [s, name] of SITE) files.push({ name, data: await png(s) });
      files.push({ name: 'site.webmanifest', data: new TextEncoder().encode(JSON.stringify({ icons: [{ src: '/icon-192.png', sizes: '192x192', type: 'image/png' }, { src: '/icon-512.png', sizes: '512x512', type: 'image/png' }] }, null, 2)) });
      await saveMany(files, ctx); say.say(files.length + ' files saved. The lines below go in the page\'s <head>.', 'ok');
    }, { primary: true }],
    ['Save an app icon (.ico)', async () => { if (!img) return; const list = []; for (const s of [16, 24, 32, 48, 64, 128, 256]) list.push({ size: s, data: await png(s) }); await save('icon.ico', makeIco(list), ctx); }],
    ['Save a PNG of each size', async () => { if (!img) return; const files = []; for (const s of [16, 32, 48, 64, 128, 256, 512, 1024]) files.push({ name: `icon-${s}.png`, data: await png(s) }); await saveMany(files, ctx); }]), out, say);
}

// ── SVG files ───────────────────────────────────────────────────────────
const EDITORS = /^(inkscape|sodipodi|sketch|serif|figma|illustrator|i|x|graph|a|krita|vectornator|bx):/i;
/**
 * An SVG's text tidied: comments, metadata and editors' own parts taken out, empty groups
 * and spaces gone, numbers to a few places. Gives { text, before, after, removed }.
 */
export function tidySvg (text, o = {}) {
  const places = o.places ?? 2, doc = new DOMParser().parseFromString(String(text), 'image/svg+xml');
  if (doc.querySelector('parsererror') || doc.documentElement.nodeName.toLowerCase() !== 'svg') throw new Error('this is not an SVG this tool can read');
  const removed = { comments: 0, metadata: 0, editor: 0, empty: 0 };
  const round = s => s.replace(/-?\d*\.\d+(?:e[-+]?\d+)?/gi, m => { const v = +(+m).toFixed(places); return String(v === 0 ? 0 : v).replace(/^(-?)0\./, '$1.'); });
  const walk = node => {
    for (const ch of [...node.childNodes]) {
      if (ch.nodeType === 8) { ch.remove(); removed.comments++; continue; }
      if (ch.nodeType === 3) { if (!ch.textContent.trim() && !/^(text|tspan|textPath|style)$/i.test(node.nodeName)) ch.remove(); continue; }
      if (ch.nodeType !== 1) { ch.remove(); continue; }
      const nm = ch.nodeName;
      if (/^(metadata|sodipodi:namedview|inkscape:.*)$/i.test(nm) || (EDITORS.test(nm))) { ch.remove(); removed.metadata++; continue; }
      if (o.titles === false && /^(title|desc)$/i.test(nm)) { ch.remove(); continue; }
      for (const at of [...ch.attributes]) {
        if (EDITORS.test(at.name) || /^xmlns:(inkscape|sodipodi|sketch|serif|figma|i|x|graph|a|bx)$/i.test(at.name) || at.name === 'data-name') { ch.removeAttribute(at.name); removed.editor++; continue; }
        if (/^(d|points|transform|viewBox|x|y|x1|y1|x2|y2|cx|cy|r|rx|ry|width|height|stroke-width|offset|opacity|fill-opacity|stroke-opacity|font-size|letter-spacing)$/.test(at.name)) ch.setAttribute(at.name, round(at.value).replace(/\s+/g, ' ').trim());
      }
      walk(ch);
      if (/^(g|defs)$/i.test(nm) && !ch.childNodes.length && !ch.attributes.length) { ch.remove(); removed.empty++; }
    }
  };
  for (const at of [...doc.documentElement.attributes]) if (/^xmlns:(inkscape|sodipodi|sketch|serif|figma|i|x|graph|a|bx|rdf|cc|dc)$/i.test(at.name) || EDITORS.test(at.name)) { doc.documentElement.removeAttribute(at.name); removed.editor++; }
  walk(doc.documentElement);
  // the root alone: an editor's comment before it and the XML line go, a page does not need them
  for (const n of doc.childNodes) if (n.nodeType === 8) removed.comments++;
  const out = new XMLSerializer().serializeToString(doc.documentElement).replace(/>\s+</g, '><').trim();
  return { text: out, before: new Blob([text]).size, after: new Blob([out]).size, removed };
}
/** What an SVG holds: its size and viewBox, what it is made of, its colours and fonts, and anything to be wary of. */
export function svgFacts (text) {
  const doc = new DOMParser().parseFromString(String(text), 'image/svg+xml'), s = doc.documentElement;
  if (doc.querySelector('parsererror') || s.nodeName.toLowerCase() !== 'svg') throw new Error('this is not an SVG this tool can read');
  const all = [...s.querySelectorAll('*')], kinds = {};
  for (const e of all) kinds[e.nodeName] = (kinds[e.nodeName] || 0) + 1;
  const colours = new Set(), fonts = new Set();
  const col = v => { if (v && !/^(none|currentColor|inherit|transparent)$/i.test(v) && !/^url\(/.test(v)) colours.add(v.trim().toLowerCase()); };
  for (const e of [s, ...all]) {
    col(e.getAttribute('fill')); col(e.getAttribute('stroke')); col(e.getAttribute('stop-color'));
    const st = e.getAttribute('style') || ''; for (const m of st.matchAll(/(?:fill|stroke|stop-color)\s*:\s*([^;]+)/g)) col(m[1]);
    const f = e.getAttribute('font-family') || (/font-family\s*:\s*([^;]+)/.exec(st) || [])[1]; if (f) fonts.add(f.replace(/['"]/g, '').trim());
  }
  const images = all.filter(e => /^image$/i.test(e.nodeName));
  return {
    width: s.getAttribute('width') || '', height: s.getAttribute('height') || '', viewBox: s.getAttribute('viewBox') || '',
    elements: all.length, kinds, colours: [...colours], fonts: [...fonts],
    images: images.length, embedded: images.filter(e => /^data:/.test(e.getAttribute('href') || e.getAttribute('xlink:href') || '')).length,
    scripts: all.filter(e => /^script$/i.test(e.nodeName)).length + all.filter(e => [...e.attributes].some(a => /^on/i.test(a.name))).length,
    links: all.filter(e => /^a$/i.test(e.nodeName)).length, text: all.filter(e => /^text$/i.test(e.nodeName)).length,
  };
}
const count = (k, one) => k ? k + ' ' + one + (k === 1 ? '' : 's') : '';
export function svgTidy (p, ctx) {
  const places = select([['1', '1 place after the point'], ['2', '2 places'], ['3', '3 places'], ['4', '4 places']], '2'), titles = check('Keep titles and descriptions (screen readers say them)', true);
  const src = area('', { rows: 6, placeholder: 'Or paste an SVG here' }), out = textOut({ name: () => (name || 'tidied') + '.svg', rows: 8 }, ctx), info = h('div', { class: 'tl-details' }), say = status();
  let name = '';
  const run = () => {
    info.innerHTML = ''; out.set('');
    if (!src.value.trim()) return;
    try {
      const f = svgFacts(src.value), r = tidySvg(src.value, { places: +places.value, titles: titles.input.checked });
      out.set(r.text);
      const parts = Object.entries(f.kinds).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, n]) => n + ' ' + k).join(', ');
      info.append(facts([['Size', [f.width, f.height].filter(Boolean).join(' × ') || 'not given'], ['viewBox', f.viewBox || 'none'], ['Made of', f.elements + ' parts' + (parts ? ': ' + parts : '')],
        ['Colours', f.colours.length ? f.colours.slice(0, 16).join(', ') + (f.colours.length > 16 ? ' and ' + (f.colours.length - 16) + ' more' : '') : 'none set'],
        f.fonts.length && ['Fonts', f.fonts.join(', ')], f.images && ['Pictures in it', f.images + (f.embedded ? ', ' + f.embedded + ' held inside the file' : '')],
        f.scripts && ['Scripts', f.scripts + ' (code that runs when the SVG is opened in a browser)'], ['Tidied', fmtBytes(r.before) + ' to ' + fmtBytes(r.after) + ' (' + Math.max(0, Math.round((1 - r.after / r.before) * 100)) + '% less)'],
        ['Taken out', [count(r.removed.comments, 'comment'), count(r.removed.metadata, 'metadata or editor part'), count(r.removed.editor, 'editor attribute'), count(r.removed.empty, 'empty group')].filter(Boolean).join(', ') || 'nothing']]));
      if (!f.viewBox) info.append(h('p', { class: 'tl-note', text: 'With no viewBox it will not scale to other sizes on a page.' }));
      say.say('');
    } catch (e) { say.say(e.message, 'bad'); }
  };
  src.addEventListener('input', run); places.onchange = run; titles.input.onchange = run;
  p.append(drop({ accept: '.svg,image/svg+xml', label: 'Drop an SVG here', onFiles: async ([f]) => { name = baseName(f.name) + ' tidied'; src.value = await f.text(); run(); } }), src,
    row(field('Numbers to', places), h('div', { class: 'tl-field' }, titles)), info, out, say);
}
export function svgToPng (p, ctx) {
  const size = select([['1', 'As it says (1×)'], ['2', 'Twice as big (2×)'], ['4', '4×'], ['w512', '512 pixels across'], ['w1024', '1024 pixels across'], ['w2048', '2048 pixels across']], '2');
  const bg = select([['', 'See-through'], ['#ffffff', 'White'], ['#000000', 'Black']], ''), v = view(), say = status();
  let files = [], first = null;
  const render = async (f) => {
    const text = await f.text(), doc = new DOMParser().parseFromString(text, 'image/svg+xml'), s = doc.documentElement;
    if (doc.querySelector('parsererror') || s.nodeName.toLowerCase() !== 'svg') throw new Error(f.name + ' is not an SVG this tool can read');
    const vb = (s.getAttribute('viewBox') || '').split(/[\s,]+/).map(Number), px = a => { const m = /^([\d.]+)(px)?$/.exec(s.getAttribute(a) || ''); return m ? +m[1] : NaN; };
    let w = px('width'), hh = px('height');
    if (!(w > 0) || !(hh > 0)) { w = vb[2] || 300; hh = vb[3] || 150; }
    const k = size.value[0] === 'w' ? +size.value.slice(1) / w : +size.value, W = Math.round(w * k), H = Math.round(hh * k);
    s.setAttribute('width', W); s.setAttribute('height', H);
    const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(doc)], { type: 'image/svg+xml' }));
    try {
      const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error(f.name + ' could not be drawn')); i.src = url; });
      const c = canvas(W, H), g = c.getContext('2d'); if (bg.value) { g.fillStyle = bg.value; g.fillRect(0, 0, W, H); } g.drawImage(img, 0, 0, W, H);
      return c;
    } finally { URL.revokeObjectURL(url); }
  };
  const draw = async () => { if (!first) return; try { const c = await render(first); toView(v, c); say.say(c.width + ' × ' + c.height + (files.length > 1 ? ', and ' + (files.length - 1) + ' more' : '')); } catch (e) { say.say(e.message, 'bad'); } };
  size.onchange = bg.onchange = draw;
  p.append(drop({ accept: '.svg,image/svg+xml', multiple: true, label: 'Drop SVG files here', onFiles: fs => { files = fs; first = fs[0]; draw(); } }), row(field('Size', size), field('Behind it', bg)), v,
    buttons(['Save PNG', async () => {
      if (!files.length) return;
      if (files.length === 1) return save(baseName(files[0].name) + '.png', await canvasBlob(await render(files[0])), ctx);
      const out = []; for (const f of files) { try { out.push({ name: baseName(f.name) + '.png', data: new Uint8Array(await (await canvasBlob(await render(f))).arrayBuffer()) }); } catch (e) { say.say(e.message, 'bad'); } }
      if (out.length) await saveMany(out, ctx);
    }, { primary: true }]), say);
}

// ── many pictures turned or cropped at once ─────────────────────────────
export function batchTurn (p, ctx) {
  const turn = select([['0', 'Not turned'], ['90', 'A quarter turn right'], ['180', 'Upside down'], ['270', 'A quarter turn left']], '0'), flip = select([['', 'Not flipped'], ['h', 'Flipped across'], ['v', 'Flipped down']], '');
  const ratio = select([['0', 'Not cropped'], ['1', 'Square 1:1'], ['0.8', 'Portrait 4:5'], ['1.7778', 'Wide 16:9'], ['0.5625', 'Tall 9:16'], ['1.5', '3:2'], ['1.3333', '4:3']], '0');
  const fmt = select([['same', 'As they were'], ['jpg', 'JPG'], ['png', 'PNG'], ['webp', 'WebP']], 'same'), table = h('div', { class: 'tl-table' }), say = status();
  let files = [];
  const make = img => {
    const rot = +turn.value, sw0 = rot % 180 ? img.naturalHeight : img.naturalWidth, sh0 = rot % 180 ? img.naturalWidth : img.naturalHeight, r = +ratio.value;
    let W = sw0, H = sh0; if (r) { if (W / H > r) W = H * r; else H = W / r; }
    const c = canvas(W, H), g = c.getContext('2d');
    g.translate(c.width / 2, c.height / 2); g.rotate(rot * Math.PI / 180); g.scale(flip.value === 'h' ? -1 : 1, flip.value === 'v' ? -1 : 1);
    g.drawImage(img, -img.naturalWidth / 2, -img.naturalHeight / 2);
    return c;
  };
  p.append(drop({ accept: IMG, multiple: true, label: 'Drop the pictures here, as many as you like', onFiles: fs => { files = fs; table.innerHTML = ''; say.say(fs.length + (fs.length === 1 ? ' picture' : ' pictures') + ' ready.'); } }),
    row(field('Turn', turn), field('Flip', flip)), row(field('Crop to', ratio, 'From the middle of each'), field('Save as', fmt)),
    buttons(['Save them all', async () => {
      if (!files.length) return; const out = []; table.innerHTML = '';
      for (const [i, f] of files.entries()) {
        say.say(`Working on ${i + 1} of ${files.length}…`);
        try { const img = await imageOf(f), c = make(img), e = fmt.value === 'same' ? extOf(f) : fmt.value; URL.revokeObjectURL(img._url); out.push({ name: baseName(f.name) + ' turned.' + e, data: new Uint8Array(await (await canvasBlob(c, TYPES[e], 0.92)).arrayBuffer()) }); table.append(h('div', { class: 'tl-tr' }, h('span', { text: f.name }), h('span', { text: c.width + ' × ' + c.height }))); }
        catch (e) { table.append(h('div', { class: 'tl-tr' }, h('span', { text: f.name }), h('span', { class: 'bad', text: e.message }))); }
      }
      if (out.length) { await saveMany(out, ctx); say.say(out.length + ' saved.', 'ok'); }
    }, { primary: true }]), table, say);
}

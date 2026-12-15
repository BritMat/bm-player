/**
 * The Tools tab's image tools (v3.67.0), drawn in the page on a canvas.
 *
 * Taking the details out of a photo does not draw it again: the parts of
 * the file that hold them (EXIF, XMP, IPTC, text) are left out and the
 * picture's own bytes are kept as they are, so nothing is lost. The way a
 * camera said to turn the picture is kept, so it still stands up.
 */
import { h, field, row, input, select, check, buttons, drop, status, fmtBytes, save, saveMany, imageOf, canvasBlob, baseName, copy } from './ui.js';

const TYPES = { webp: 'image/webp', jpg: 'image/jpeg', png: 'image/png' };
const extFor = f => /png$/i.test(f.type) ? 'png' : /webp$/i.test(f.type) ? 'webp' : 'jpg';
const IMG = 'image/*,.heic,.avif';
const canvas = (w, h2) => { const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h2)); return c; };

/** An image drawn again at a size, as a Blob. */
async function redraw (img, w, h2, type, q, fill = null) {
  const c = canvas(w, h2), g = c.getContext('2d');
  if (fill) { g.fillStyle = fill; g.fillRect(0, 0, c.width, c.height); }
  g.imageSmoothingQuality = 'high';
  g.drawImage(img, 0, 0, c.width, c.height);
  return canvasBlob(c, type, q);
}

export function imageConvert (p, ctx) {
  const fmt = select([['webp', 'WebP (smallest)'], ['jpg', 'JPG'], ['png', 'PNG (exact)']], 'webp');
  const q = input('82', { type: 'range', min: 40, max: 100, step: 1 }), qv = h('span', { class: 'tl-val', text: '82' });
  const max = select([['0', 'As it is'], ['3840', '3840'], ['2560', '2560'], ['1920', '1920'], ['1280', '1280'], ['1024', '1024'], ['800', '800']], '1920');
  const table = h('div', { class: 'tl-table' }), say = status();
  let files = [], made = [];
  q.oninput = () => { qv.textContent = q.value; };
  const run = async () => {
    if (!files.length) return;
    made = []; table.innerHTML = ''; let before = 0, after = 0;
    for (const [i, f] of files.entries()) {
      say.say(`Working on ${i + 1} of ${files.length}…`);
      try {
        const img = await imageOf(f), m = +max.value, k = m && img.naturalWidth > m ? m / img.naturalWidth : 1;
        const blob = await redraw(img, img.naturalWidth * k, img.naturalHeight * k, TYPES[fmt.value], +q.value / 100, fmt.value === 'jpg' ? '#fff' : null);
        URL.revokeObjectURL(img._url);
        made.push({ name: baseName(f.name) + '.' + fmt.value, data: new Uint8Array(await blob.arrayBuffer()) });
        before += f.size; after += blob.size;
        table.append(h('div', { class: 'tl-tr' }, h('span', { text: f.name }), h('span', { text: fmtBytes(f.size) + ' → ' + fmtBytes(blob.size) }), h('span', { class: blob.size < f.size ? 'ok' : 'bad', text: (blob.size < f.size ? '−' : '+') + Math.abs(Math.round((1 - blob.size / f.size) * 100)) + '%' })));
      } catch (e) { table.append(h('div', { class: 'tl-tr' }, h('span', { text: f.name }), h('span', { class: 'bad', text: e.message }))); }
    }
    say.say(made.length ? `${made.length} done: ${fmtBytes(before)} to ${fmtBytes(after)}.` : 'None could be read.', made.length ? 'ok' : 'bad');
  };
  p.append(drop({ accept: IMG, multiple: true, label: 'Drop images here, as many as you like', onFiles: fs => { files = fs; run(); } }),
    row(field('Format', fmt), field('No wider than', max, 'pixels; smaller ones stay as they are')), field('Quality', h('div', { class: 'tl-range' }, q, qv), 'For WebP and JPG. 80 to 85 looks the same as the original to most eyes.'),
    buttons(['Do it again with these settings', run], ['Save all', () => made.length && saveMany(made, ctx), { primary: true }]), say, table);
}

export function imageResize (p, ctx) {
  const w = input('', { type: 'number', min: 1, max: 20000 }), hh = input('', { type: 'number', min: 1, max: 20000 });
  const keep = check('Keep its shape', true), pct = select([['', 'Or a percentage…'], ['25', '25%'], ['50', '50%'], ['75', '75%'], ['150', '150%'], ['200', '200%']], '');
  const say = status(); let img = null, file = null;
  w.oninput = () => { if (img && keep.input.checked && +w.value) hh.value = Math.round(+w.value * img.naturalHeight / img.naturalWidth); };
  hh.oninput = () => { if (img && keep.input.checked && +hh.value) w.value = Math.round(+hh.value * img.naturalWidth / img.naturalHeight); };
  pct.onchange = () => { if (img && +pct.value) { w.value = Math.round(img.naturalWidth * pct.value / 100); hh.value = Math.round(img.naturalHeight * pct.value / 100); } };
  p.append(drop({ accept: IMG, label: 'Drop an image here', onFiles: async ([f]) => { try { img = await imageOf(f); file = f; w.value = img.naturalWidth; hh.value = img.naturalHeight; say.say(img.naturalWidth + ' × ' + img.naturalHeight + ' now.'); } catch (e) { say.say(e.message, 'bad'); } } }),
    row(field('Width', w), field('Height', hh)), row(h('div', { class: 'tl-field' }, keep), field('Size', pct)), say,
    buttons(['Save', async () => { if (!img) return; const W = Math.max(1, Math.min(20000, +w.value || img.naturalWidth)), H = Math.max(1, Math.min(20000, +hh.value || img.naturalHeight)); const ext = extFor(file); await save(baseName(file.name) + ' ' + W + 'x' + H + '.' + ext, await redraw(img, W, H, TYPES[ext], 0.92, ext === 'jpg' ? '#fff' : null), ctx); }, { primary: true }]));
}

export function imageCrop (p, ctx) {
  const ratio = select([['0', 'As it is'], ['1', 'Square 1:1'], ['0.8', 'Portrait 4:5'], ['0.75', '3:4'], ['1.7778', 'Wide 16:9'], ['0.5625', 'Tall 9:16'], ['1.5', '3:2'], ['2.3333', 'Cinema 21:9']], '0');
  const view = h('canvas', { class: 'tl-canvas tl-crop', width: 900, height: 560 });
  let img = null, file = null, rot = 0, fx = false, fy = false, box = null, drag = null;
  const turned = () => (rot % 180 ? [img.naturalHeight, img.naturalWidth] : [img.naturalWidth, img.naturalHeight]);
  const fit = () => { const [W, H] = turned(); return Math.min(view.width / W, view.height / H); };
  const reset = () => { if (!img) return; const [W, H] = turned(), r = +ratio.value || W / H; let bw = W, bh = W / r; if (bh > H) { bh = H; bw = H * r; } box = { x: (W - bw) / 2, y: (H - bh) / 2, w: bw, h: bh }; draw(); };
  const paint = (g, W, H) => { g.save(); g.translate(W / 2, H / 2); g.rotate(rot * Math.PI / 180); g.scale(fx ? -1 : 1, fy ? -1 : 1); g.drawImage(img, -img.naturalWidth / 2, -img.naturalHeight / 2); g.restore(); };
  const draw = () => {
    const g = view.getContext('2d'); g.clearRect(0, 0, view.width, view.height); if (!img) return;
    const k = fit(), [W, H] = turned(), ox = (view.width - W * k) / 2, oy = (view.height - H * k) / 2;
    g.save(); g.translate(ox, oy); g.scale(k, k); paint(g, W, H); g.restore();
    g.fillStyle = 'rgba(0,0,0,.55)'; g.beginPath(); g.rect(ox, oy, W * k, H * k); g.rect(ox + box.x * k, oy + box.y * k, box.w * k, box.h * k); g.fill('evenodd');
    g.strokeStyle = '#fff'; g.lineWidth = 1.5; g.strokeRect(ox + box.x * k, oy + box.y * k, box.w * k, box.h * k);
  };
  view.addEventListener('pointerdown', e => { if (!box) return; view.setPointerCapture(e.pointerId); drag = { x: e.offsetX, y: e.offsetY, bx: box.x, by: box.y }; });
  view.addEventListener('pointermove', e => { if (!drag) return; const k = fit() * view.clientWidth / view.width, [W, H] = turned(); box.x = Math.max(0, Math.min(W - box.w, drag.bx + (e.offsetX - drag.x) / k)); box.y = Math.max(0, Math.min(H - box.h, drag.by + (e.offsetY - drag.y) / k)); draw(); });
  view.addEventListener('pointerup', () => { drag = null; });
  ratio.onchange = reset;
  p.append(drop({ accept: IMG, label: 'Drop an image here', onFiles: async ([f]) => { try { img = await imageOf(f); file = f; rot = 0; fx = fy = false; reset(); } catch (e) { p.querySelector('.tl-status')?.say?.(e.message, 'bad'); } } }),
    field('Shape', ratio, 'Drag the bright part to choose what stays'), view,
    buttons(['Turn left', () => { if (img) { rot = (rot + 270) % 360; reset(); } }], ['Turn right', () => { if (img) { rot = (rot + 90) % 360; reset(); } }], ['Flip across', () => { if (img) { fx = !fx; draw(); } }], ['Flip down', () => { if (img) { fy = !fy; draw(); } }],
      ['Save', async () => { if (!img) return; const [W, H] = turned(), full = canvas(W, H); paint(full.getContext('2d'), W, H); const out = canvas(box.w, box.h); out.getContext('2d').drawImage(full, box.x, box.y, box.w, box.h, 0, 0, out.width, out.height); const ext = extFor(file); await save(baseName(file.name) + ' cropped.' + ext, await canvasBlob(out, TYPES[ext], 0.92), ctx); }, { primary: true }]), status());
}

export function imageAdjust (p, ctx) {
  const S = (label, min, max, v, unit = '') => { const r = input(String(v), { type: 'range', min, max, step: 1 }), val = h('span', { class: 'tl-val', text: v + unit }); r.oninput = () => { val.textContent = r.value + unit; draw(); }; r._d = v; return [r, field(label, h('div', { class: 'tl-range' }, r, val))]; };
  const [br, brF] = S('Brightness', 50, 150, 100, '%'), [ct, ctF] = S('Contrast', 50, 150, 100, '%'), [sa, saF] = S('Saturation', 0, 200, 100, '%'), [wa, waF] = S('Warmth', -50, 50, 0), [bl, blF] = S('Blur', 0, 20, 0, ' px');
  const view = h('canvas', { class: 'tl-canvas', width: 900, height: 560 });
  let img = null, file = null;
  const render = (c, k) => {
    const g = c.getContext('2d'); g.clearRect(0, 0, c.width, c.height);
    g.filter = `brightness(${br.value}%) contrast(${ct.value}%) saturate(${sa.value}%) blur(${bl.value * k}px)`;
    g.drawImage(img, 0, 0, c.width, c.height); g.filter = 'none';
    const w = +wa.value; if (w) { g.globalCompositeOperation = 'soft-light'; g.fillStyle = w > 0 ? `rgba(255,140,40,${w / 100})` : `rgba(40,120,255,${-w / 100})`; g.fillRect(0, 0, c.width, c.height); g.globalCompositeOperation = 'source-over'; }
  };
  const draw = () => { if (!img) return; const k = Math.min(900 / img.naturalWidth, 560 / img.naturalHeight, 1); view.width = Math.round(img.naturalWidth * k); view.height = Math.round(img.naturalHeight * k); render(view, k); };
  p.append(drop({ accept: IMG, label: 'Drop a photo here', onFiles: async ([f]) => { img = await imageOf(f); file = f; draw(); } }), row(brF, ctF), row(saF, waF), blF, view,
    buttons(['Back to how it was', () => { for (const r of [br, ct, sa, wa, bl]) { r.value = r._d; r.dispatchEvent(new Event('input')); } }],
      ['Save', async () => { if (!img) return; const c = canvas(img.naturalWidth, img.naturalHeight); render(c, 1); const ext = extFor(file); await save(baseName(file.name) + ' edited.' + ext, await canvasBlob(c, TYPES[ext], 0.92), ctx); }, { primary: true }]));
}

// ── photo details: read, and taken out without drawing the picture again ──
const u16 = (b, o, le) => le ? b[o] | b[o + 1] << 8 : b[o] << 8 | b[o + 1];
const u32 = (b, o, le) => (le ? (b[o] | b[o + 1] << 8 | b[o + 2] << 16 | b[o + 3] << 24) : (b[o] << 24 | b[o + 1] << 16 | b[o + 2] << 8 | b[o + 3])) >>> 0;
/** The few EXIF details worth saying (camera, date, place, software, turn) from a TIFF block. Exported for the checks. */
export function readExif (t) {
  const out = {}; if (t.length < 8) return out;
  const le = t[0] === 0x49; const ascii = (o, n) => String.fromCharCode(...t.slice(o, o + n)).replace(/\0+$/, '').trim();
  const ifd = (off, depth = 0) => {
    if (off + 2 > t.length || depth > 3) return;
    const n = u16(t, off, le);
    for (let i = 0; i < n; i++) {
      const e = off + 2 + i * 12; if (e + 12 > t.length) break;
      const tag = u16(t, e, le), type = u16(t, e + 2, le), cnt = u32(t, e + 4, le), vo = cnt > 4 && type === 2 ? u32(t, e + 8, le) : e + 8;
      if (type === 2 && vo + cnt <= t.length) { const s = ascii(vo, cnt); if (tag === 0x010f) out.make = s; else if (tag === 0x0110) out.model = s; else if (tag === 0x0131) out.software = s; else if (tag === 0x9003 || tag === 0x0132) out.date = out.date || s; else if (tag === 0x013b) out.artist = s; }
      else if (tag === 0x0112) out.orientation = u16(t, e + 8, le);
      else if (tag === 0x8825) out.gps = true;
      else if (tag === 0x8769) ifd(u32(t, e + 8, le), depth + 1);
    }
  };
  ifd(u32(t, 4, le));
  return out;
}
/** A JPEG without its EXIF, XMP, IPTC and comments; the colour profile and the picture kept, a turn kept in a small EXIF of its own. */
export function stripJpeg (b) {
  if (b[0] !== 0xff || b[1] !== 0xd8) throw new Error('this is not a JPEG');
  const parts = [b.subarray(0, 2)], found = {}; let o = 2, orient = 1;
  while (o + 4 <= b.length) {
    if (b[o] !== 0xff) throw new Error('this JPEG is damaged');
    const m = b[o + 1];
    if (m === 0xd9 || m === 0xda) { parts.push(b.subarray(o)); break; }
    const len = u16(b, o + 2, false), seg = b.subarray(o, o + 2 + len);
    const isExif = m === 0xe1 && seg[4] === 0x45 && seg[5] === 0x78 && seg[6] === 0x69 && seg[7] === 0x66;
    if (isExif) { const ex = readExif(seg.subarray(10)); Object.assign(found, ex); orient = ex.orientation || 1; found.exif = true; }
    else if (m === 0xe1) found.xmp = true;
    else if (m === 0xed) found.iptc = true;
    else if (m === 0xfe) found.comment = true;
    if (!(m === 0xe1 || m === 0xed || m === 0xfe)) parts.push(seg);
    o += 2 + len;
  }
  if (orient !== 1) {
    // Exif, II*, one entry: Orientation (SHORT, 1)
    const x = new Uint8Array([0xff, 0xe1, 0, 34, 0x45, 0x78, 0x69, 0x66, 0, 0, 0x49, 0x49, 0x2a, 0, 8, 0, 0, 0, 1, 0, 0x12, 0x01, 3, 0, 1, 0, 0, 0, orient, 0, 0, 0, 0, 0, 0, 0]);
    parts.splice(1, 0, x);
  }
  const out = new Uint8Array(parts.reduce((a, x) => a + x.length, 0)); let k = 0; for (const x of parts) { out.set(x, k); k += x.length; }
  return { bytes: out, found };
}
/** A PNG without its text, EXIF and time chunks. */
export function stripPng (b) {
  const sig = [137, 80, 78, 71, 13, 10, 26, 10]; if (sig.some((v, i) => b[i] !== v)) throw new Error('this is not a PNG');
  const parts = [b.subarray(0, 8)], found = {}; let o = 8;
  while (o + 12 <= b.length) {
    const len = u32(b, o, false), type = String.fromCharCode(...b.subarray(o + 4, o + 8)), end = o + 12 + len;
    if (['tEXt', 'zTXt', 'iTXt', 'eXIf', 'tIME'].includes(type)) { found[type === 'eXIf' ? 'exif' : type === 'tIME' ? 'time' : 'text'] = true; if (type === 'eXIf') Object.assign(found, readExif(b.subarray(o + 8, o + 8 + len))); }
    else parts.push(b.subarray(o, end));
    o = end; if (type === 'IEND') break;
  }
  const out = new Uint8Array(parts.reduce((a, x) => a + x.length, 0)); let k = 0; for (const x of parts) { out.set(x, k); k += x.length; }
  return { bytes: out, found };
}
/** A WebP without its EXIF and XMP chunks. */
export function stripWebp (b) {
  if (String.fromCharCode(...b.subarray(0, 4)) !== 'RIFF' || String.fromCharCode(...b.subarray(8, 12)) !== 'WEBP') throw new Error('this is not a WebP');
  const parts = [], found = {}; let o = 12;
  while (o + 8 <= b.length) {
    const type = String.fromCharCode(...b.subarray(o, o + 4)), len = u32(b, o + 4, true), end = o + 8 + len + (len & 1);
    if (type === 'EXIF' || type === 'XMP ') { found[type === 'EXIF' ? 'exif' : 'xmp'] = true; if (type === 'EXIF') { let t = b.subarray(o + 8, o + 8 + len); if (t[0] === 0x45) t = t.subarray(6); Object.assign(found, readExif(t)); } }
    else { const c = b.slice(o, end); if (type === 'VP8X') c[8] &= ~0x0c; parts.push(c); }
    o = end;
  }
  const size = 4 + parts.reduce((a, x) => a + x.length, 0), out = new Uint8Array(8 + size);
  out.set(b.subarray(0, 4)); new DataView(out.buffer).setUint32(4, size, true); out.set(b.subarray(8, 12), 8);
  let k = 12; for (const x of parts) { out.set(x, k); k += x.length; }
  return { bytes: out, found };
}
export function stripAny (b) {
  if (b[0] === 0xff && b[1] === 0xd8) return { ...stripJpeg(b), ext: 'jpg' };
  if (b[0] === 137 && b[1] === 80) return { ...stripPng(b), ext: 'png' };
  if (b[0] === 0x52 && b[8] === 0x57) return { ...stripWebp(b), ext: 'webp' };
  throw new Error('only JPG, PNG and WebP are handled here');
}
const foundWords = f => [f.gps && 'its place (GPS)', (f.make || f.model) && 'the camera (' + [f.make, f.model].filter(Boolean).join(' ') + ')', f.date && 'the date (' + f.date + ')', f.software && 'the software (' + f.software + ')', f.artist && 'a name (' + f.artist + ')', f.xmp && 'XMP details', f.iptc && 'IPTC details', f.text && 'text notes', f.comment && 'a comment'].filter(Boolean);

export function imageExif (p, ctx) {
  const list = h('div', { class: 'tl-table' }), say = status(); let made = [];
  p.append(drop({ accept: 'image/jpeg,image/png,image/webp', multiple: true, label: 'Drop photos here', onFiles: async fs => {
    made = []; list.innerHTML = '';
    for (const f of fs) {
      try {
        const r = stripAny(new Uint8Array(await f.arrayBuffer())), words = foundWords(r.found);
        made.push({ name: baseName(f.name) + ' (clean).' + r.ext, data: r.bytes });
        list.append(h('div', { class: 'tl-tr' }, h('span', { text: f.name }), h('span', { text: words.length ? 'Took out ' + words.join(', ') : 'Nothing to take out' }), h('span', { class: 'ok', text: '−' + fmtBytes(f.size - r.bytes.length) })));
      } catch (e) { list.append(h('div', { class: 'tl-tr' }, h('span', { text: f.name }), h('span', { class: 'bad', text: e.message }))); }
    }
    say.say(made.length ? made.length + ' ready to save. The pictures themselves are not changed.' : '', 'ok');
  } }), list, say, buttons(['Save all', () => made.length && saveMany(made, ctx), { primary: true }]));
}

const SOCIAL = [['1080x1080', 'Instagram post, square'], ['1080x1350', 'Instagram post, portrait'], ['1080x1920', 'Story or Reel'], ['1280x720', 'YouTube thumbnail'], ['1200x630', 'Link preview (Open Graph)'], ['1600x900', 'X post'], ['1500x500', 'X header'], ['1200x627', 'LinkedIn post'], ['1584x396', 'LinkedIn banner'], ['2560x1440', 'YouTube banner'], ['820x312', 'Facebook cover']];   // v3.72.0: the X header, a LinkedIn post and the YouTube banner
export function imageSocial (p, ctx) {
  const size = select(SOCIAL.map(([v, l]) => [v, l + ' (' + v.replace('x', '×') + ')']), '1080x1080');
  const how = select([['fill', 'Fill it (cut the edges)'], ['fit', 'Fit it in (blurred edges)'], ['fitc', 'Fit it in (plain colour)']], 'fill');
  const bg = input('#111318', { type: 'color' }), text = input('', { placeholder: 'Words on it, if you want any' }), tc = input('#ffffff', { type: 'color' });
  const view = h('canvas', { class: 'tl-canvas', width: 1080, height: 1080 });
  let img = null, file = null;
  const draw = () => {
    const [W, H] = size.value.split('x').map(Number); view.width = W; view.height = H;
    const g = view.getContext('2d'); g.fillStyle = bg.value; g.fillRect(0, 0, W, H);
    if (img) {
      const iw = img.naturalWidth, ih = img.naturalHeight, cover = Math.max(W / iw, H / ih), contain = Math.min(W / iw, H / ih);
      if (how.value === 'fit') { g.filter = 'blur(28px) brightness(.7)'; g.drawImage(img, (W - iw * cover) / 2 - 30, (H - ih * cover) / 2 - 30, iw * cover + 60, ih * cover + 60); g.filter = 'none'; }
      const k = how.value === 'fill' ? cover : contain;
      g.drawImage(img, (W - iw * k) / 2, (H - ih * k) / 2, iw * k, ih * k);
    }
    if (text.value.trim()) {
      const fs = Math.round(H * 0.075); g.font = `700 ${fs}px Outfit, system-ui, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'bottom';
      const grad = g.createLinearGradient(0, H * 0.55, 0, H); grad.addColorStop(0, 'rgba(0,0,0,0)'); grad.addColorStop(1, 'rgba(0,0,0,.6)'); g.fillStyle = grad; g.fillRect(0, H * 0.55, W, H * 0.45);
      g.fillStyle = tc.value; g.fillText(text.value.trim(), W / 2, H - H * 0.07, W * 0.9);
    }
  };
  for (const e of [size, how, bg, text, tc]) e.addEventListener('input', draw);
  p.append(drop({ accept: IMG, label: 'Drop an image here', onFiles: async ([f]) => { img = await imageOf(f); file = f; draw(); } }), row(field('Size', size), field('How it fits', how)), row(field('Background', bg), field('Text colour', tc)), field('Text', text), view,
    buttons(['Save JPG', async () => save(baseName(file?.name || 'image') + ' ' + size.value + '.jpg', await canvasBlob(view, 'image/jpeg', 0.92), ctx), { primary: true }], ['Save PNG', async () => save(baseName(file?.name || 'image') + ' ' + size.value + '.png', await canvasBlob(view), ctx)]));
  draw();
}

/** The main colours of pixels by k-means: [{ hex, share }]. Exported for the checks. */
export function mainColours (data, k = 6) {
  const px = []; for (let i = 0; i < data.length; i += 4) if (data[i + 3] > 128) px.push([data[i], data[i + 1], data[i + 2]]);
  if (!px.length) return [];
  let cs = Array.from({ length: k }, (_, i) => px[Math.floor((i + 0.5) * px.length / k)].slice());
  const lab = new Int32Array(px.length);
  for (let it = 0; it < 12; it++) {
    const sum = cs.map(() => [0, 0, 0, 0]);
    for (let i = 0; i < px.length; i++) { let best = 0, bd = Infinity; for (let j = 0; j < k; j++) { const d = (px[i][0] - cs[j][0]) ** 2 + (px[i][1] - cs[j][1]) ** 2 + (px[i][2] - cs[j][2]) ** 2; if (d < bd) { bd = d; best = j; } } lab[i] = best; const s = sum[best]; s[0] += px[i][0]; s[1] += px[i][1]; s[2] += px[i][2]; s[3]++; }
    cs = cs.map((c, j) => sum[j][3] ? [sum[j][0] / sum[j][3], sum[j][1] / sum[j][3], sum[j][2] / sum[j][3]] : c);
  }
  const n = cs.map(() => 0); for (const l of lab) n[l]++;
  const hex = c => '#' + c.map(v => Math.round(v).toString(16).padStart(2, '0')).join('');
  return cs.map((c, j) => ({ hex: hex(c), share: n[j] / px.length })).filter(c => c.share > 0.005).sort((a, b) => b.share - a.share);
}
export function imageColours (p, ctx) {
  const out = h('div', { class: 'tl-swatches' }), how = select([['5', '5 colours'], ['6', '6 colours'], ['8', '8 colours'], ['10', '10 colours']], '6');
  let img = null;
  const run = () => {
    if (!img) return;
    const k = Math.min(1, 120 / Math.max(img.naturalWidth, img.naturalHeight)), c = canvas(img.naturalWidth * k, img.naturalHeight * k), g = c.getContext('2d');
    g.drawImage(img, 0, 0, c.width, c.height);
    const cols = mainColours(g.getImageData(0, 0, c.width, c.height).data, +how.value);
    out.innerHTML = '';
    for (const col of cols) out.append(h('button', { type: 'button', class: 'tl-swatch', title: 'Copy ' + col.hex, onclick: () => copy(col.hex, ctx) }, h('i', { style: { background: col.hex } }), h('b', { text: col.hex }), h('span', { text: Math.round(col.share * 100) + '%' })));
  };
  how.onchange = run;
  p.append(drop({ accept: IMG, label: 'Drop an image here', onFiles: async ([f]) => { img = await imageOf(f); run(); } }), field('How many', how), out, h('p', { class: 'tl-note', text: 'Press a colour to copy it.' }));
}

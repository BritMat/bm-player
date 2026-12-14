/**
 * GIFs in the page (v3.70.0): pictures made into an animated GIF, and a
 * GIF's frames saved as pictures. Both work on the phone too.
 *
 * Making one: each picture is drawn at one size, given its own 256 colours
 * (a median cut of its colours, so a photo keeps its tones, with error
 * diffusion if asked), and packed with GIF's LZW. Reading one: the engine's
 * own image decoder (ImageDecoder) gives each frame whole, as it is shown.
 */
import { h, field, row, input, select, check, buttons, drop, status, progress, fmtBytes, fmtTime, save, saveMany, baseName, imageOf, canvasBlob } from './ui.js';

// ── colours ────────────────────────────────────────────────────────

/**
 * 256 colours (at most) for a picture, by median cut on its colours at 5 bits a channel, and the index
 * of each pixel, with Floyd-Steinberg error diffusion if dither. rgba: the pixels (alpha ignored).
 * Returns { palette: Uint8Array(colours * 3), indices: Uint8Array(pixels) }.
 */
export function quantize (rgba, w, hgt, { colours = 256, dither = true } = {}) {
  const n = w * hgt, count = new Uint32Array(32768), sum = new Float64Array(32768 * 3);
  for (let i = 0, o = 0; i < n; i++, o += 4) {
    const r = rgba[o], g = rgba[o + 1], b = rgba[o + 2], k = (r >> 3) << 10 | (g >> 3) << 5 | (b >> 3);
    count[k]++; sum[k * 3] += r; sum[k * 3 + 1] += g; sum[k * 3 + 2] += b;
  }
  const used = []; for (let k = 0; k < 32768; k++) if (count[k]) used.push(k);
  // boxes of bins; the one with the most pixels times its widest side is split at its weighted middle
  const ch = (k, c) => c === 0 ? k >> 10 : c === 1 ? (k >> 5) & 31 : k & 31;
  const box = bins => {
    let px = 0; const lo = [31, 31, 31], hi = [0, 0, 0];
    for (const k of bins) { px += count[k]; for (let c = 0; c < 3; c++) { const v = ch(k, c); if (v < lo[c]) lo[c] = v; if (v > hi[c]) hi[c] = v; } }
    const span = hi.map((v, c) => v - lo[c]), axis = span.indexOf(Math.max(...span));
    return { bins, px, axis, score: bins.length > 1 ? px * (span[axis] + 1) : -1 };
  };
  const boxes = [box(used)];
  while (boxes.length < colours) {
    let best = -1, bi = -1;
    boxes.forEach((b, i) => { if (b.score > best) { best = b.score; bi = i; } });
    if (bi < 0) break;
    const b = boxes[bi];
    b.bins.sort((x, y) => ch(x, b.axis) - ch(y, b.axis));
    let half = 0, cut = 0;
    for (; cut < b.bins.length - 1; cut++) { half += count[b.bins[cut]]; if (half >= b.px / 2) break; }
    boxes.splice(bi, 1, box(b.bins.slice(0, cut + 1)), box(b.bins.slice(cut + 1)));
  }
  const palette = new Uint8Array(boxes.length * 3), lut = new Int16Array(32768).fill(-1);
  boxes.forEach((b, i) => {
    let r = 0, g = 0, bl = 0, px = 0;
    for (const k of b.bins) { r += sum[k * 3]; g += sum[k * 3 + 1]; bl += sum[k * 3 + 2]; px += count[k]; lut[k] = i; }
    palette[i * 3] = Math.round(r / px); palette[i * 3 + 1] = Math.round(g / px); palette[i * 3 + 2] = Math.round(bl / px);
  });
  // a colour no box holds (only met with dithering) goes to its nearest, found once
  const near = k => {
    if (lut[k] >= 0 && !dither) return lut[k];
    const r = (k >> 10) * 8 + 4, g = ((k >> 5) & 31) * 8 + 4, b = (k & 31) * 8 + 4;
    let best = 0, bd = Infinity;
    for (let i = 0; i < boxes.length; i++) { const dr = palette[i * 3] - r, dg = palette[i * 3 + 1] - g, db = palette[i * 3 + 2] - b, d = dr * dr * 2 + dg * dg * 4 + db * db * 3; if (d < bd) { bd = d; best = i; } }
    return best;
  };
  const exact = new Int16Array(32768).fill(-1);
  const idx = k => exact[k] >= 0 ? exact[k] : (exact[k] = near(k));
  const indices = new Uint8Array(n);
  if (!dither) {
    for (let i = 0, o = 0; i < n; i++, o += 4) indices[i] = lut[(rgba[o] >> 3) << 10 | (rgba[o + 1] >> 3) << 5 | (rgba[o + 2] >> 3)];
    return { palette, indices };
  }
  let cur = new Float32Array(w * 3 + 6), nxt = new Float32Array(w * 3 + 6);
  for (let y = 0; y < hgt; y++) {
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4, e = (x + 1) * 3;
      const r = Math.max(0, Math.min(255, rgba[o] + cur[e])), g = Math.max(0, Math.min(255, rgba[o + 1] + cur[e + 1])), b = Math.max(0, Math.min(255, rgba[o + 2] + cur[e + 2]));
      const i = idx((r >> 3) << 10 | (g >> 3) << 5 | (b >> 3)); indices[y * w + x] = i;
      const er = r - palette[i * 3], eg = g - palette[i * 3 + 1], eb = b - palette[i * 3 + 2];
      cur[e + 3] += er * 7 / 16; cur[e + 4] += eg * 7 / 16; cur[e + 5] += eb * 7 / 16;
      nxt[e - 3] += er * 3 / 16; nxt[e - 2] += eg * 3 / 16; nxt[e - 1] += eb * 3 / 16;
      nxt[e] += er * 5 / 16; nxt[e + 1] += eg * 5 / 16; nxt[e + 2] += eb * 5 / 16;
      nxt[e + 3] += er / 16; nxt[e + 4] += eg / 16; nxt[e + 5] += eb / 16;
    }
    [cur, nxt] = [nxt, cur]; nxt.fill(0);
  }
  return { palette, indices };
}

// ── writing a GIF ──────────────────────────────────────────────────

class Bytes {
  constructor () { this.b = new Uint8Array(1 << 16); this.n = 0; }
  byte (v) { if (this.n === this.b.length) { const x = new Uint8Array(this.b.length * 2); x.set(this.b); this.b = x; } this.b[this.n++] = v; }
  word (v) { this.byte(v & 255); this.byte(v >> 8 & 255); }
  str (s) { for (const c of s) this.byte(c.charCodeAt(0)); }
  all (a) { for (const v of a) this.byte(v); }
  out () { return this.b.slice(0, this.n); }
}

/** GIF's LZW: the indices packed as codes of 9 to 12 bits, in blocks of 255 bytes. */
export function lzw (indices, minSize, to) {
  const clear = 1 << minSize, eoi = clear + 1, dict = new Int16Array(4096 * 256);
  let size = minSize + 1, next = eoi + 1, acc = 0, bits = 0, block = [];
  const emit = code => {
    acc |= code << bits; bits += size;
    while (bits >= 8) { block.push(acc & 255); acc >>>= 8; bits -= 8; if (block.length === 255) { to.byte(255); to.all(block); block = []; } }
  };
  const reset = () => { dict.fill(-1); size = minSize + 1; next = eoi + 1; };
  to.byte(minSize);
  reset(); emit(clear);
  let prefix = indices[0];
  for (let i = 1; i < indices.length; i++) {
    const k = indices[i], key = prefix << 8 | k, hit = dict[key];
    if (hit >= 0) { prefix = hit; continue; }
    emit(prefix);
    if (next < 4096) { dict[key] = next++; if (next > (1 << size) && size < 12) size++; }
    else { emit(clear); reset(); }
    prefix = k;
  }
  emit(prefix); emit(eoi);
  if (bits > 0) block.push(acc & 255);
  if (block.length) { to.byte(block.length); to.all(block); }
  to.byte(0);
}

/**
 * An animated GIF: frames of { indices, palette } at w by h, each with its own colours, shown for
 * delay hundredths of a second; loop: true to play for ever.
 */
export function encodeGif (frames, w, hgt, { delay = 50, loop = true } = {}) {
  const o = new Bytes();
  o.str('GIF89a'); o.word(w); o.word(hgt); o.byte(0); o.byte(0); o.byte(0);   // no colours shared by all frames
  if (loop) { o.byte(0x21); o.byte(0xff); o.byte(11); o.str('NETSCAPE2.0'); o.byte(3); o.byte(1); o.word(0); o.byte(0); }
  for (const f of frames) {
    const ncol = f.palette.length / 3, bits = Math.max(1, Math.ceil(Math.log2(Math.max(2, ncol)))), size = 1 << bits;
    o.byte(0x21); o.byte(0xf9); o.byte(4); o.byte(0); o.word(Math.max(2, Math.round(f.delay ?? delay))); o.byte(0); o.byte(0);
    o.byte(0x2c); o.word(0); o.word(0); o.word(w); o.word(hgt); o.byte(0x80 | (bits - 1));
    for (let i = 0; i < size; i++) { o.byte(f.palette[i * 3] || 0); o.byte(f.palette[i * 3 + 1] || 0); o.byte(f.palette[i * 3 + 2] || 0); }
    lzw(f.indices, Math.max(2, bits), o);
  }
  o.byte(0x3b);
  return o.out();
}

// ── pictures to a GIF ──────────────────────────────────────────────

const SHAPES = { first: 0, '1:1': 1, '4:3': 4 / 3, '16:9': 16 / 9, '4:5': 4 / 5, '9:16': 9 / 16 };

export function gifMake (p, ctx) {
  let pics = [];
  const list = h('ol', { class: 'tl-list' }), say = status(), bar = progress();
  const width = select([['240', '240 pixels'], ['320', '320 pixels'], ['480', '480 pixels'], ['640', '640 pixels'], ['800', '800 pixels']], '480');
  const shape = select([['first', 'As the first picture'], ['1:1', 'Square'], ['4:3', '4:3'], ['16:9', 'Wide (16:9)'], ['4:5', 'Portrait (4:5)'], ['9:16', 'Tall (9:16)']], 'first');
  const fit = select([['cover', 'Fill it, cutting the edges'], ['contain', 'Fit it whole, with a border']], 'cover');
  const bg = input('#000000', { type: 'color' });
  const each = select([['0.1', '0.1 seconds'], ['0.2', '0.2 seconds'], ['0.5', 'Half a second'], ['1', '1 second'], ['2', '2 seconds'], ['3', '3 seconds'], ['5', '5 seconds']], '0.5');
  const loop = check('Play it over and over', true), dither = check('Smooth gradients (dither)', true);
  const out = h('div', { class: 'tl-result', hidden: true });
  let made = null, url = '';
  const draw = () => {
    list.innerHTML = '';
    pics.forEach((f, i) => list.append(h('li', {}, h('span', { text: f.name + ' · ' + fmtBytes(f.size || 0) }),
      h('button', { type: 'button', class: 'gm-x', title: 'Earlier', 'aria-label': 'Earlier', disabled: i === 0, onclick: () => { [pics[i - 1], pics[i]] = [pics[i], pics[i - 1]]; draw(); }, text: '↑' }),
      h('button', { type: 'button', class: 'gm-x', title: 'Later', 'aria-label': 'Later', disabled: i === pics.length - 1, onclick: () => { [pics[i + 1], pics[i]] = [pics[i], pics[i + 1]]; draw(); }, text: '↓' }),
      h('button', { type: 'button', class: 'gm-x', title: 'Take it off', 'aria-label': 'Take it off', onclick: () => { pics.splice(i, 1); draw(); }, text: '×' }))));
  };
  const make = async () => {
    if (pics.length < 2) { say.say('Two pictures or more are needed.', 'bad'); return; }
    if (pics.length > 300) { say.say('300 pictures at most in one GIF.', 'bad'); return; }
    say.say(''); out.hidden = true; go.disabled = true;
    try {
      const W = +width.value;
      let H = 0;
      const frames = [];
      for (let i = 0; i < pics.length; i++) {
        bar.set(i / pics.length * 100, 'Picture ' + (i + 1) + ' of ' + pics.length);
        const img = await imageOf(pics[i]);
        try {
          if (!H) { const r = SHAPES[shape.value] || img.naturalWidth / img.naturalHeight; H = Math.max(2, Math.round(W / r / 2) * 2); }
          const c = h('canvas', { width: W, height: H }), g = c.getContext('2d', { willReadFrequently: true });
          g.fillStyle = bg.value; g.fillRect(0, 0, W, H);
          const s = (fit.value === 'cover' ? Math.max : Math.min)(W / img.naturalWidth, H / img.naturalHeight), dw = img.naturalWidth * s, dh = img.naturalHeight * s;
          g.imageSmoothingQuality = 'high'; g.drawImage(img, (W - dw) / 2, (H - dh) / 2, dw, dh);
          const q = quantize(g.getImageData(0, 0, W, H).data, W, H, { dither: dither.input.checked });
          frames.push({ ...q, delay: +each.value * 100 });
        } finally { URL.revokeObjectURL(img._url); }
        await new Promise(r => setTimeout(r));
      }
      bar.set(100, 'Packing it');
      await new Promise(r => setTimeout(r));
      made = encodeGif(frames, W, H, { loop: loop.input.checked });
      if (url) URL.revokeObjectURL(url);
      url = URL.createObjectURL(new Blob([made], { type: 'image/gif' }));
      out.innerHTML = '';
      out.append(h('img', { class: 'tl-gif', src: url, alt: 'The GIF made' }), h('p', { class: 'tl-result-name' }, h('b', { text: W + ' × ' + H }), ' · ' + pics.length + ' pictures, ' + fmtTime(pics.length * +each.value) + (loop.input.checked ? ' over and over' : '') + ', ' + fmtBytes(made.length)),
        buttons(['Save GIF', () => save(baseName(pics[0].name) + ' animation.gif', made, ctx, [{ name: 'GIF', extensions: ['gif'] }]), { primary: true }]));
      out.hidden = false;
      say.say('Made. It plays above.', 'ok');
    } catch (e) { say.say('It could not be made: ' + (e.message || e), 'bad'); }
    bar.done(); go.disabled = false;
  };
  const go = h('button', { type: 'button', class: 'dash-action-btn tl-primary', text: 'Make the GIF', onclick: make });
  p.append(drop({ accept: 'image/*', multiple: true, label: 'Drop pictures here, in order', onFiles: fs => { pics = pics.concat(fs); draw(); } }), list,
    row(field('Width', width), field('Shape', shape)), row(field('Each picture', fit), field('Border colour', bg)), row(field('Each shows for', each), h('div', { class: 'tl-field' }, loop, dither)),
    h('div', { class: 'tl-btns' }, go), say, bar, out,
    h('p', { class: 'tl-note', text: 'Each picture gets its own 256 colours. Photos make large GIFs: a smaller width keeps it light.' }));
  return () => { if (url) URL.revokeObjectURL(url); };
}

// ── a GIF to pictures ──────────────────────────────────────────────

/** An animated picture's type from its first bytes. */
export function animType (b) {
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return 'image/gif';
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return 'image/webp';
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
  return '';
}

/** Each frame of an animated picture as a canvas, with how long it shows (seconds). Needs the engine's ImageDecoder. */
export async function framesOf (bytes, onFrame) {
  if (typeof ImageDecoder === 'undefined') throw new Error('this engine cannot read a GIF\'s frames');
  const type = animType(bytes);
  if (!type) throw new Error('it is not a GIF, an animated WebP or a PNG');
  const dec = new ImageDecoder({ data: bytes, type });
  try {
    await dec.tracks.ready;
    const n = dec.tracks.selectedTrack?.frameCount || 1, out = [];
    for (let i = 0; i < n; i++) {
      const { image } = await dec.decode({ frameIndex: i });
      const c = h('canvas', { width: image.displayWidth, height: image.displayHeight });
      c.getContext('2d').drawImage(image, 0, 0);
      out.push({ canvas: c, secs: (image.duration || 0) / 1e6 });
      image.close();
      onFrame?.(i + 1, n);
    }
    return out;
  } finally { dec.close(); }
}

export function gifFrames (p, ctx) {
  const say = status(), bar = progress(), grid = h('div', { class: 'tl-frames' });
  const fmt = select([['png', 'PNG'], ['jpg', 'JPG']], 'png'), how = select([['files', 'As separate files'], ['zip', 'In one ZIP']], 'files');
  let frames = [], name = 'frames';
  const keep = async () => {
    if (!frames.length) return;
    say.say('Making the pictures…');
    const files = [];
    for (let i = 0; i < frames.length; i++) {
      const b = await canvasBlob(frames[i].canvas, fmt.value === 'png' ? 'image/png' : 'image/jpeg', 0.92);
      files.push({ name: name + ' ' + String(i + 1).padStart(String(frames.length).length, '0') + '.' + fmt.value, data: new Uint8Array(await b.arrayBuffer()) });
    }
    if (how.value === 'zip') { const { makeZip } = await import('./files.js'); await save(name + ' frames.zip', await makeZip(files), ctx); }
    else await saveMany(files, ctx);
    say.say(files.length + ' pictures.', 'ok');
  };
  p.append(drop({ accept: 'image/gif,image/webp,image/png,.gif,.webp,.apng', label: 'Drop a GIF here', onFiles: async ([f]) => {
    frames = []; grid.innerHTML = ''; say.say('Reading it…'); name = baseName(f.name);
    try {
      frames = await framesOf(new Uint8Array(await f.arrayBuffer()), (i, n) => bar.set(i / n * 100, 'Frame ' + i + ' of ' + n));
      bar.done();
      const total = frames.reduce((s, x) => s + x.secs, 0), c0 = frames[0].canvas;
      say.say(frames.length + (frames.length === 1 ? ' frame' : ' frames') + ', ' + c0.width + ' × ' + c0.height + (total ? ', ' + fmtTime(total) + ' to play through' : '') + '.', 'ok');
      for (const fr of frames.slice(0, 60)) { const t = h('canvas', { width: 120, height: Math.max(1, Math.round(120 * fr.canvas.height / fr.canvas.width)) }); t.getContext('2d').drawImage(fr.canvas, 0, 0, t.width, t.height); grid.append(t); }
      if (frames.length > 60) grid.append(h('span', { class: 'tl-note', text: 'and ' + (frames.length - 60) + ' more' }));
    } catch (e) { bar.done(); say.say('Its frames could not be read: ' + (e.message || e), 'bad'); }
  } }), say, bar, grid, row(field('Format', fmt), field('Saved', how)), buttons(['Save the frames', keep, { primary: true }]),
  h('p', { class: 'tl-note', text: 'Each frame is saved whole, as it shows when the GIF plays. Animated WebP and PNG work too.' }));
}

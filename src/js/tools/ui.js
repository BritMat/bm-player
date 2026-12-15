/**
 * What the tools are built from (v3.67.0): fields, a place to drop files, a
 * result with Copy and Save, a progress bar. Each tool (tools/*.js) builds
 * its panel with these, so every tool looks and behaves the same.
 *
 * Saving: in the desktop app through a save dialog (api.tools.save), where
 * there is none (the checks, the phone) as a download.
 */
export const h = (tag, props = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k === 'text') e.textContent = v;
    else if (k === 'html') e.innerHTML = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'style' && typeof v === 'object') Object.assign(e.style, v);
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat()) if (k != null && k !== false) e.append(k.nodeType ? k : String(k));
  return e;
};
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

let uid = 0;
/** A labelled field: the label, the control, an optional note under it. */
export function field (label, control, note) {
  // v3.72.0: a slider in its box with its number is labelled itself, not the box
  const c = /^(INPUT|SELECT|TEXTAREA)$/.test(control.tagName) ? control : control.querySelector?.('input, select, textarea') || control;
  const id = c.id || (c.id = 'tf' + (++uid));
  return h('div', { class: 'tl-field' }, h('label', { for: id, text: label }), control, note ? h('span', { class: 'tl-note', text: note }) : null);
}
export const row = (...kids) => h('div', { class: 'tl-row' }, ...kids);
export const input = (value = '', o = {}) => h('input', { class: 'tl-in', type: o.type || 'text', value, placeholder: o.placeholder, min: o.min, max: o.max, step: o.step, spellcheck: o.spell ? 'true' : 'false', autocomplete: 'off', ...(o.attrs || {}) });
export const area = (value = '', o = {}) => { const t = h('textarea', { class: 'tl-area' + (o.mono === false ? '' : ' mono'), rows: o.rows || 8, placeholder: o.placeholder, spellcheck: 'false', readonly: o.readonly }); t.value = value; return t; };
export function select (options, value) {
  const s = h('select', { class: 'tl-in' });
  for (const o of options) { const [v, l] = Array.isArray(o) ? o : [o, o]; s.append(h('option', { value: v, text: l })); }
  if (value != null) s.value = value;
  return s;
}
export function check (label, on = false) {
  const c = h('input', { type: 'checkbox' }); c.checked = on;
  const w = h('label', { class: 'tl-check' }, c, h('span', { text: label }));
  w.input = c; return w;
}
/** Buttons in a row. Each: [label, onclick, { primary, id }]. */
export function buttons (...list) {
  return h('div', { class: 'tl-btns' }, list.filter(Boolean).map(([l, fn, o = {}]) => h('button', { type: 'button', class: 'dash-action-btn' + (o.primary ? ' tl-primary' : ' st-quiet'), id: o.id, onclick: fn, text: l })));
}
export const fmtBytes = n => n < 1024 ? n + ' bytes' : n < 1048576 ? (n / 1024).toFixed(1) + ' KB' : n < 1073741824 ? (n / 1048576).toFixed(1) + ' MB' : (n / 1073741824).toFixed(2) + ' GB';
// v3.70.0: seconds always in two figures (0:05, not 0:5), and rounded before the minutes are counted (1:00, not 0:60)
export const fmtTime = s => {
  s = Math.max(0, +s || 0);
  const tenths = s < 59.95 && s % 1 !== 0, t = tenths ? Math.round(s * 10) / 10 : Math.round(s);
  const hh = Math.floor(t / 3600), m = Math.floor(t % 3600 / 60), sec = t % 60;
  return (hh ? hh + ':' + String(m).padStart(2, '0') : m) + ':' + (tenths ? sec.toFixed(1).padStart(4, '0') : String(Math.round(sec)).padStart(2, '0'));
};
/** "1:23.5" or "83.5" or "1:02:03" in seconds; NaN when it is not a time. */
export const parseTime = s => { s = String(s || '').trim(); if (!s) return NaN; const p = s.split(':').map(Number); if (p.some(x => !Number.isFinite(x))) return NaN; return p.reduce((a, x) => a * 60 + x, 0); };

/**
 * A place to drop files, with a button to choose them. accept: '.mp4,video/*'.
 * onFiles(File[]) is told each time. The files' places on disk, for the
 * media tools, come from ctx.pathOf(file).
 */
export function drop ({ accept = '', multiple = false, label = 'Drop a file here', onFiles }) {
  const inp = h('input', { type: 'file', accept, multiple, hidden: true });
  const name = h('span', { class: 'tl-drop-name' });
  const zone = h('div', { class: 'tl-drop', tabindex: '0', role: 'button', 'aria-label': label + ', or press to choose' },
    h('span', { class: 'tl-drop-lbl', text: label }), h('span', { class: 'tl-drop-or', text: 'or press to choose' }), name, inp);
  const take = list => { const fs = [...(list || [])]; if (!fs.length) return; const all = fs.reduce((a, f) => a + (+f.size || 0), 0), sz = all ? ' · ' + fmtBytes(all) : '';   // v3.68.0: a file from disk may not know its size until read
    name.textContent = (fs.length === 1 ? fs[0].name : fs.length + ' files') + sz; zone.classList.add('has'); onFiles(multiple ? fs : [fs[0]]); };
  zone.addEventListener('click', e => { if (e.target !== inp) inp.click(); });
  zone.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); inp.click(); } });
  inp.addEventListener('change', () => { take(inp.files); inp.value = ''; });
  zone.addEventListener('dragover', e => { e.preventDefault(); e.stopPropagation(); zone.classList.add('over'); });
  zone.addEventListener('dragleave', () => zone.classList.remove('over'));
  zone.addEventListener('drop', e => { e.preventDefault(); e.stopPropagation(); zone.classList.remove('over'); take(e.dataTransfer?.files); });
  zone.take = take;
  return zone;
}

/** A line that says how things went: ok, a fault, or plain. */
export function status () {
  const s = h('p', { class: 'tl-status', role: 'status', 'aria-live': 'polite' });
  s.say = (text, kind = '') => { s.textContent = text || ''; s.className = 'tl-status' + (kind ? ' ' + kind : ''); };
  return s;
}

/** A progress bar with words beside it. */
export function progress () {
  const bar = h('div', { class: 'tl-bar' }, h('i'));
  const words = h('span', { class: 'tl-bar-words' });
  const w = h('div', { class: 'tl-progress', hidden: true }, bar, words);
  w.set = (pct, text = '') => { w.hidden = false; bar.firstChild.style.width = Math.max(0, Math.min(100, pct || 0)) + '%'; words.textContent = text; };
  w.done = () => { w.hidden = true; };
  return w;
}

export async function copy (text, ctx) {
  try { await navigator.clipboard.writeText(String(text)); ctx?.osd?.('Copied'); return true; }
  catch (_) { ctx?.osd?.('Could not copy'); return false; }
}

/** Saves bytes or a Blob under a name: a save dialog in the app, a download elsewhere. */
export async function save (name, data, ctx, filters) {
  const bytes = data instanceof Blob ? new Uint8Array(await data.arrayBuffer()) : data instanceof Uint8Array ? data : typeof data === 'string' ? new TextEncoder().encode(data) : new Uint8Array(data);
  const tl = ctx?.api?.tools;
  if (tl?.save) {
    const r = await tl.save(name, bytes, filters);
    if (r?.error) { ctx?.osd?.('Not saved: ' + r.error); return null; }
    if (r?.path && !r.said) ctx?.osd?.('Saved ' + fmtBytes(r.size));   // v3.69.0: the phone says where itself
    return r;
  }
  const a = h('a', { href: URL.createObjectURL(new Blob([bytes])), download: name });
  document.body.append(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
  return { path: name, size: bytes.length };
}
/** Many files at once: into one folder in the app, a zip elsewhere is left to the tool. */
export async function saveMany (files, ctx) {
  const tl = ctx?.api?.tools;
  if (tl?.saveAll) { const r = await tl.saveAll(files); if (r?.paths) ctx?.osd?.('Saved ' + r.paths.length + ' files'); return r; }
  for (const f of files) await save(f.name, f.data, ctx);
  return { paths: files.map(f => f.name) };
}

/** A text result with Copy and Save. */
export function textOut ({ name = 'result.txt', rows = 10, placeholder = '' } = {}, ctx) {
  const t = area('', { rows, readonly: true, placeholder });
  const wrap = h('div', { class: 'tl-out' }, t, buttons(['Copy', () => copy(t.value, ctx)], ['Save', () => save(typeof name === 'function' ? name() : name, t.value, ctx)]));
  wrap.set = v => { t.value = v; };
  wrap.area = t;
  return wrap;
}

/** Reads a File as bytes, text or an image. */
export const bytesOf = f => f.arrayBuffer().then(b => new Uint8Array(b));
export const textOf = f => f.text();
export async function imageOf (f) {
  // v3.68.0: a file on disk from the Gallery (sheet.js PathFile) is read now, at its turn
  const name = f?.name;
  if (!(f instanceof Blob) && typeof f?.blob === 'function') f = await f.blob();
  return new Promise((ok, no) => { const u = URL.createObjectURL(f), i = new Image(); i.onload = () => ok(Object.assign(i, { _url: u })); i.onerror = () => { URL.revokeObjectURL(u); no(new Error(name + ' is not a picture this app can read')); }; i.src = u; });
}
// v3.72.0: what the picture tools share (images.js, photo.js, picture.js)
export const IMG = 'image/*,.heic,.avif';
export const IMAGE_TYPES = { webp: 'image/webp', jpg: 'image/jpeg', png: 'image/png' };
/** The kind a picture is saved as when it stays as it was: PNG and WebP stay, the rest become JPG. */
export const extFor = f => /png$/i.test(f?.type || f?.name || '') ? 'png' : /webp$/i.test(f?.type || f?.name || '') ? 'webp' : 'jpg';
export const canvasOf = (w, hh) => { const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(hh)); return c; };
/** A slider with its number beside it: its .box goes in a field. */
export function slider (v, min, max, unit = '%') {
  const r = input(String(v), { type: 'range', min, max, step: 1 }), val = h('span', { class: 'tl-val', text: v + unit });
  r.addEventListener('input', () => { val.textContent = r.value + unit; });
  r.box = h('div', { class: 'tl-range' }, r, val);
  return r;
}
/** A preview drawn at most once a frame, however fast a slider moves. */
export const later = fn => { let q = 0; return () => { if (!q) q = requestAnimationFrame(() => { q = 0; fn(); }); }; };
/** Numbers read from bytes, little-endian when le. */
export const u16 = (b, o, le) => le ? b[o] | b[o + 1] << 8 : b[o] << 8 | b[o + 1];
export const u32 = (b, o, le) => (le ? (b[o] | b[o + 1] << 8 | b[o + 2] << 16 | b[o + 3] << 24) : (b[o] << 24 | b[o + 1] << 16 | b[o + 2] << 8 | b[o + 3])) >>> 0;
export function canvasBlob (c, type = 'image/png', q = 0.9) { return new Promise((ok, no) => c.toBlob(b => b ? ok(b) : no(new Error('the picture could not be made')), type, q)); }
export const baseName = n => String(n || 'file').replace(/\.[^.]+$/, '');
/** A small grid of numbers: [[label, value], ...]. */
export function facts (pairs) { return h('dl', { class: 'tl-facts' }, pairs.filter(Boolean).flatMap(([k, v]) => [h('dt', { text: k }), h('dd', { text: String(v) })])); }

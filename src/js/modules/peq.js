/**
 * The parametric equalizer (v3.68.0): bands at any frequency and width, on
 * top of the fifteen-band equalizer, for films and songs alike
 * (sound-chain.js, effect 'peq').
 *
 *   parseApo(text)     an Equalizer APO file, or AutoEq's ParametricEQ.txt
 *                      (the same format), read as it is: its preamp and its
 *                      filters, with notes on what was not taken
 *   writeApo(peq)      the same format back, for Equalizer APO, Peace,
 *                      Wavelet, Poweramp and the rest
 *   PEQ                the panel's part: the bands, on or off, kept in
 *                      localStorage (bm_peq), drawn as a curve
 *
 * Equalizer APO's kinds read: PK and PEQ (and Modal) as a peak, LS, LSC and
 * LSQ as a low shelf, HS, HSC and HSQ as a high shelf, LP and LPQ, HP and
 * HPQ, and NO, a notch. A shelf or pass with no Q gets 0.707, a notch 20. A
 * width in octaves (BW Oct) becomes its Q. First-order shelves and passes
 * (LS 6dB, LP1), band passes and all passes are not made here, and are
 * left out and counted, and so are OFF filters.
 */
import { BAND_TYPES, peqOf, peqResponse } from '../sound-chain.js';

const KEY = 'bm_peq';
export const KIND_NAMES = { peak: 'Peak', lowshelf: 'Low shelf', highshelf: 'High shelf', lowpass: 'Low pass', highpass: 'High pass', notch: 'Notch' };
const APO_OUT = { peak: 'PK', lowshelf: 'LSC', highshelf: 'HSC', lowpass: 'LPQ', highpass: 'HPQ', notch: 'NO' };
const APO_IN = { PK: 'peak', PEQ: 'peak', MODAL: 'peak', LS: 'lowshelf', LSC: 'lowshelf', LSQ: 'lowshelf', HS: 'highshelf', HSC: 'highshelf', HSQ: 'highshelf', LP: 'lowpass', LPQ: 'lowpass', HP: 'highpass', HPQ: 'highpass', NO: 'notch' };
const NO_GAIN = new Set(['lowpass', 'highpass', 'notch']);
const round = (x, d) => Math.round(x * 10 ** d) / 10 ** d;
/** A width in octaves as a Q. */
export const bwToQ = bw => { const p = Math.pow(2, bw); return Math.sqrt(p) / (p - 1); };

export function parseApo (text) {
  let gain = 0, sawPreamp = false;
  const bands = [], skipped = [], ignored = new Set();
  let channels = false, graphic = false;
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, '').trim();
    if (!line) continue;
    const m = /^([A-Za-z]+)\s*\d*\s*:\s*(.*)$/.exec(line);
    if (!m) continue;
    const cmd = m[1].toLowerCase(), rest = m[2].trim();
    if (cmd === 'preamp') {
      const v = /^(-?\d+(?:\.\d+)?)\s*dB/i.exec(rest);
      if (v) { gain += +v[1]; sawPreamp = true; }
      continue;
    }
    if (cmd === 'channel') { channels = true; continue; }
    if (cmd === 'graphiceq') { graphic = true; continue; }
    if (cmd !== 'filter') { ignored.add(m[1]); continue; }
    const t = rest.split(/\s+/);
    if (/^off$/i.test(t[0])) { skipped.push(rest); continue; }
    if (!/^on$/i.test(t[0])) continue;
    let k = (t[1] || '').toUpperCase(), i = 2;
    // first-order and fixed-slope variants: "LS 6dB", "LSC 12 dB", "LP1"
    if (/^\d+(\.\d+)?(dB)?$/i.test(t[2] || '') && /^(LS|HS|LSC|HSC)$/.test(k)) { const sl = parseFloat(t[2]); i = /dB$/i.test(t[2]) ? 3 : 4; if (sl !== 12) { skipped.push(rest); continue; } }
    const kind = APO_IN[k];
    if (!kind) { skipped.push(rest); continue; }
    let f = null, g = 0, q = null;
    for (; i < t.length; i++) {
      const w = t[i].toLowerCase();
      if (w === 'fc') f = parseFloat(t[++i]);
      else if (w === 'gain') g = parseFloat(t[++i]);
      else if (w === 'q') q = parseFloat(t[++i]);
      else if (w === 'bw' && /^oct$/i.test(t[i + 1] || '')) { q = bwToQ(parseFloat(t[i + 2])); i += 2; }
    }
    if (!(f > 0)) { skipped.push(rest); continue; }
    if (!(q > 0)) q = kind === 'notch' ? 20 : kind === 'peak' ? 1 : 0.707;
    bands.push([kind, round(f, 2), NO_GAIN.has(kind) ? 0 : round(g || 0, 2), round(q, 4)]);
  }
  const notes = [];
  if (skipped.length) notes.push(skipped.length + ' filter' + (skipped.length > 1 ? 's' : '') + ' of a kind not made here, or off, left out');
  if (graphic) notes.push('a GraphicEQ line is not read: AutoEq\'s ParametricEQ.txt is the one to load');
  if (channels) notes.push('filters for one channel only were put on both');
  if (ignored.size) notes.push('left as they were: ' + [...ignored].join(', '));
  if (bands.length > 32) notes.push('the first 32 filters taken, of ' + bands.length);
  return { gain: round(gain, 2), bands: bands.slice(0, 32), notes, found: bands.length || sawPreamp };
}

export function writeApo (peq) {
  const p = peqOf(peq);
  const lines = ['# From BM Player\'s parametric equalizer' + (p?.name ? ': ' + p.name : ''), 'Preamp: ' + (p?.gain || 0) + ' dB'];
  (p?.bands || []).forEach(([t, f, g, q], i) => lines.push(`Filter ${i + 1}: ON ${APO_OUT[t]} Fc ${f} Hz` + (NO_GAIN.has(t) ? '' : ` Gain ${g} dB`) + ` Q ${q}`));
  return lines.join('\r\n') + '\r\n';
}

const BLANK = ['peak', 1000, 0, 1];
const mk = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };

export class PEQ {
  constructor ({ osd, apply, save, files } = {}) {
    this.osd = osd || (() => {}); this.apply = apply || (() => {});
    this.saveFile = save || null;       // (name, text) => saves it, in the app a save dialog
    this.files = files || null;
    let s = {}; try { s = JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch (_) {}
    this.on = !!s.on; this.name = String(s.name || ''); this.gain = +s.gain || 0;
    this.bands = Array.isArray(s.bands) ? (peqOf({ gain: 0, bands: s.bands })?.bands || []) : [];
  }
  _save () { try { localStorage.setItem(KEY, JSON.stringify({ on: this.on, name: this.name, gain: this.gain, bands: this.bands })); } catch (_) {} }
  /** What sound-chain.js is given: the bands when on and there are any. */
  get fx () { return { peq: this.on ? peqOf({ name: this.name, gain: this.gain, bands: this.bands }) : null }; }
  _changed (say, redraw = true) { this._save(); this.apply(); if (redraw) this.sync(); else this.draw(); if (say) this.osd(say); }

  setOn (on) { this.on = !!on && (this.bands.length > 0 || !!this.gain); this._changed(this.on ? 'Parametric equaliser on' + (this.name ? ': ' + this.name : '') : 'Parametric equaliser off'); }
  /** Bands from a file or elsewhere: kept, and on. */
  use ({ name = '', gain = 0, bands = [] }) {
    const p = peqOf({ name, gain, bands });
    this.name = p?.name || name; this.gain = p?.gain || 0; this.bands = p?.bands || [];
    this.on = !!p; this._changed(p ? 'Parametric equaliser: ' + (this.name || this.bands.length + ' filters') : null);
  }
  load (text, name = '') {
    const r = parseApo(text);
    if (!r.found) { this.osd('No filters in that file'); return r; }
    this.use({ name, gain: r.gain, bands: r.bands });
    this._note(r.notes);
    return r;
  }
  clear () { this.bands = []; this.gain = 0; this.name = ''; this.on = false; this._changed('Parametric equaliser cleared'); }

  wire (root) {
    this.root = root; if (!root) return;
    root.querySelector('[data-peq-on]')?.addEventListener('change', e => this.setOn(e.target.checked));
    root.querySelector('[data-peq-add]')?.addEventListener('click', () => { this.bands.push(BLANK.slice()); this.on = true; this._changed(null); root.querySelector('.peq-band:last-child select')?.focus(); });
    root.querySelector('[data-peq-clear]')?.addEventListener('click', () => this.clear());
    const file = root.querySelector('[data-peq-file]');
    root.querySelector('[data-peq-load]')?.addEventListener('click', () => file?.click());
    file?.addEventListener('change', async () => {
      const f = file.files?.[0]; file.value = ''; if (!f) return;
      try { this.load(await f.text(), f.name.replace(/\.(txt|cfg)$/i, '').replace(/\s*ParametricEQ$/i, '')); } catch (e) { this.osd('That file could not be read: ' + (e.message || e)); }
    });
    root.querySelector('[data-peq-save]')?.addEventListener('click', async () => {
      const text = writeApo({ name: this.name, gain: this.gain, bands: this.bands }), name = (this.name || 'parametric') + ' ParametricEQ.txt';
      if (this.saveFile) await this.saveFile(name, text);
    });
    const pre = root.querySelector('[data-peq-gain]');
    pre?.addEventListener('change', () => { this.gain = Math.max(-24, Math.min(12, +pre.value || 0)); this._changed(null, false); });
    // a band's fields: what changed, in place, so the field being typed in keeps its place
    const list = root.querySelector('[data-peq-bands]');
    list?.addEventListener('change', e => {
      const row = e.target.closest('.peq-band'); if (!row) return;
      const i = +row.dataset.i, b = this.bands[i]; if (!b) return;
      const k = e.target.dataset.k;
      if (k === 'type') { b[0] = BAND_TYPES.includes(e.target.value) ? e.target.value : 'peak'; if (NO_GAIN.has(b[0])) b[2] = 0; if (b[0] === 'notch' && b[3] < 2) b[3] = 10; this._changed(null); return; }
      const v = parseFloat(e.target.value);
      if (!Number.isFinite(v)) { this.sync(); return; }
      if (k === 'f') b[1] = Math.max(10, Math.min(22000, v));
      if (k === 'g') b[2] = Math.max(-24, Math.min(24, v));
      if (k === 'q') b[3] = Math.max(0.1, Math.min(20, v));
      e.target.value = k === 'f' ? b[1] : k === 'g' ? b[2] : b[3];
      this._changed(null, false);
    });
    list?.addEventListener('click', e => {
      const x = e.target.closest('[data-peq-del]'); if (!x) return;
      this.bands.splice(+x.closest('.peq-band').dataset.i, 1);
      if (!this.bands.length && !this.gain) this.on = false;
      this._changed(null);
    });
    this.sync();
  }

  _note (notes) {
    const n = this.root?.querySelector('[data-peq-msg]');
    if (n) { n.textContent = notes?.length ? 'Read, but ' + notes.join('; ') + '.' : ''; n.hidden = !notes?.length; }
  }

  sync () {
    const root = this.root; if (!root) return;
    const on = root.querySelector('[data-peq-on]'); if (on) on.checked = this.on;
    const nm = root.querySelector('[data-peq-name]'); if (nm) nm.textContent = this.name ? '(' + this.name + ')' : this.bands.length ? '' : '(no filters yet)';
    const pre = root.querySelector('[data-peq-gain]'); if (pre && document.activeElement !== pre) pre.value = this.gain;
    const list = root.querySelector('[data-peq-bands]');
    if (list) {
      list.innerHTML = '';
      this.bands.forEach((b, i) => {
        const row = mk('div', 'peq-band'); row.dataset.i = i;
        const sel = mk('select', 'snd-select'); sel.dataset.k = 'type'; sel.setAttribute('aria-label', 'Filter ' + (i + 1) + ': its kind');
        for (const t of BAND_TYPES) { const o = mk('option', null, KIND_NAMES[t]); o.value = t; sel.appendChild(o); }
        sel.value = b[0];
        const num = (k, v, label, unit, o = {}) => {
          const w = mk('label', 'peq-num'), inp = mk('input');
          inp.type = 'number'; inp.dataset.k = k; inp.value = v; inp.step = o.step || 'any'; inp.min = o.min; inp.max = o.max; inp.disabled = !!o.off;
          inp.setAttribute('aria-label', 'Filter ' + (i + 1) + ': ' + label);
          w.append(inp, mk('span', null, unit)); return w;
        };
        const del = mk('button', 'peq-del', '✕'); del.type = 'button'; del.dataset.peqDel = ''; del.setAttribute('aria-label', 'Remove filter ' + (i + 1));
        row.append(mk('span', 'peq-n', String(i + 1)), sel, num('f', b[1], 'frequency in hertz', 'Hz', { min: 10, max: 22000, step: 1 }), num('g', b[2], 'gain in decibels', 'dB', { min: -24, max: 24, step: 0.1, off: NO_GAIN.has(b[0]) }), num('q', b[3], 'Q', 'Q', { min: 0.1, max: 20, step: 0.01 }), del);
        list.appendChild(row);
      });
    }
    this.draw();
  }

  /** The bands' curve, from 20 Hz to 20 kHz, -15 to +15 dB. */
  draw () {
    const c = this.root?.querySelector('[data-peq-curve]'); if (!c) return;
    const w = c.clientWidth || 300, hgt = c.clientHeight || 90, dpr = Math.min(2, window.devicePixelRatio || 1);
    if (c.width !== Math.round(w * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(hgt * dpr); }
    const g = c.getContext('2d'); if (!g) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, hgt);
    const css = getComputedStyle(c), line = css.getPropertyValue('--accent').trim() || '#8191ff', grid = css.getPropertyValue('--border').trim() || 'rgba(127,127,127,.3)';
    const y = db => hgt / 2 - db / 15 * (hgt / 2 - 4);
    g.strokeStyle = grid; g.lineWidth = 1;
    for (const f of [100, 1000, 10000]) { const x = Math.log10(f / 20) / 3 * w; g.beginPath(); g.moveTo(x, 0); g.lineTo(x, hgt); g.stroke(); }
    g.beginPath(); g.moveTo(0, y(0)); g.lineTo(w, y(0)); g.stroke();
    const p = peqOf({ gain: this.gain, bands: this.bands });
    g.strokeStyle = line; g.globalAlpha = this.on ? 1 : 0.45; g.lineWidth = 2; g.beginPath();
    for (let i = 0; i <= w; i += 2) { const f = 20 * Math.pow(1000, i / w), d = Math.max(-15, Math.min(15, peqResponse(p, f))); i ? g.lineTo(i, y(d)) : g.moveTo(i, y(d)); }
    g.stroke(); g.globalAlpha = 1;
  }
}

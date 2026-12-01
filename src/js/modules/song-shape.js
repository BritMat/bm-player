/**
 * A song's shape (v3.60.0): how loud each part of it is, for The Song's
 * Range on Home (scenes/sky.js), where the main ridge is the song.
 *
 * While a song plays in the app's own engine, its level is read from the
 * engine's analyser a few times a second and kept in 96 parts along its
 * length, the loudest moment of each part. So the first time a song plays
 * its range forms as it plays, and from then on the whole range is there
 * from the start. Shapes are kept in localStorage, 96 bytes a song, the
 * 400 songs played last. Nothing is read from the file and nothing is sent
 * anywhere. Songs that mpv plays (formats the engine cannot read) have no
 * shape, and their Home shows the usual peaks.
 */
export const PARTS = 96;
const KEY = 'bm_shapes', KEEP = 400;
let shapes = null, cur = null, buf = null, timer = 0, dirty = 0;

function load () {
  if (shapes) return shapes;
  try { shapes = JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch (_) { shapes = {}; }
  return shapes;
}
function save () {
  if (!cur || !dirty) return;
  const s = load();
  delete s[cur.path];
  s[cur.path] = btoa(String.fromCharCode(...cur.v));
  const keys = Object.keys(s);
  for (let i = 0; i < keys.length - KEEP; i++) delete s[keys[i]];
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch (_) {}
  dirty = 0;
}
function decode (str) {
  try { const b = atob(str), v = new Uint8Array(PARTS); for (let i = 0; i < PARTS && i < b.length; i++) v[i] = b.charCodeAt(i); return v; } catch (_) { return null; }
}

/**
 * The shape of a song: { at(u), parts } where at(u) gives the ridge's height
 * along the song (u from 0 to 1), 0 to 1, and parts says how many of the 96
 * have been heard. Null when nothing is known of it yet.
 */
export function shapeOf (path) {
  if (!path) return null;
  const v = cur && cur.path === path ? cur.v : decode(load()[path] || '');
  if (!v) return null;
  let lo = 255, hi = 0, parts = 0;
  for (const x of v) if (x) { parts++; if (x < lo) lo = x; if (x > hi) hi = x; }
  if (!parts) return null;
  const span = Math.max(24, hi - lo), base = Math.max(0, hi - span);
  const h = Array.from(v, x => x ? Math.max(0, (x - base) / span) : 0);
  // a little smoothing, so the ridge is a range and not a fence
  const sm = h.map((x, i) => (h[Math.max(0, i - 1)] + 2 * x + h[Math.min(PARTS - 1, i + 1)]) / 4);
  return {
    parts,
    at (u) { const f = Math.max(0, Math.min(PARTS - 1.001, u * (PARTS - 1))), i = Math.floor(f), k = f - i; return 0.05 + 0.85 * (sm[i] + (sm[i + 1] - sm[i]) * k); }
  };
}

/** Starts listening: a few times a second while the engine plays a song. */
export function startShapes () {
  if (timer) return;
  timer = setInterval(() => { try { sample(); } catch (_) {} }, 300);
  window.addEventListener('beforeunload', save);
}

// one look at the level, into the part of the song it is in
function sample () {
    const m = window.bmMusic, e = m?.engine;
    if (!m?.engineOwns?.() || !e?.el || e.el.paused) { if (dirty) save(); return; }
    const path = m.currentPath, d = e.duration, t = e.currentTime;
    if (!path || !(d > 8) || !(t >= 0)) return;
    const a = e.getAnalyser?.(); if (!a || typeof a.getFloatTimeDomainData !== 'function') return;
    if (!cur || cur.path !== path) { save(); cur = { path, v: decode(load()[path] || '') || new Uint8Array(PARTS) }; }
    if (!buf || buf.length !== a.fftSize) buf = new Float32Array(a.fftSize);
    a.getFloatTimeDomainData(buf);
    let sum = 0; for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
    const db = 10 * Math.log10(sum / buf.length + 1e-9);            // -90 (silence) to 0
    const v = Math.max(1, Math.min(255, Math.round((db + 60) / 60 * 254) + 1));
    const i = Math.min(PARTS - 1, Math.floor(t / d * PARTS));
    if (v > cur.v[i]) { cur.v[i] = v; dirty++; }
    if (dirty > 12) save();
}

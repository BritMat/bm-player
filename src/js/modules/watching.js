/**
 * What you are watching (v3.71.0): the films and episodes watched to the
 * end, the next episode of a show you finished one of, and from these and
 * the watch history (history.js), Continue watching for Home and the Films
 * tab.
 *
 * Watched: played to 92% of its length, to its credits, or to the next
 * episode's card (app/episodes.js), or marked by hand in the Films tab.
 * Up next: the next episode, kept when one ends, until it is started.
 * Both in localStorage: the last 5000 watched and the last 30 up next.
 */
import history from './history.js';

const WATCHED = 'bm_watched', NEXT = 'bm_up_next';
const read = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k) || 'null'); return v ?? d; } catch (_) { return d; } };
const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (_) {} };
/** One file's key, as the history keeps it: one kind of slash, a lower-case drive. */
export const keyOf = p => String(p || '').replace(/\\/g, '/').replace(/^([a-z]):/i, (_, d) => d.toLowerCase() + ':');

let watched = read(WATCHED, {});
if (!watched || typeof watched !== 'object' || Array.isArray(watched)) watched = {};
let next = read(NEXT, []);
if (!Array.isArray(next)) next = [];
const fns = new Set();
const changed = () => { for (const fn of fns) { try { fn(); } catch (e) { console.error('[BM Player] watching:', e); } } };
/** fn() when what is watched or up next changes. */
export const onWatching = fn => { fns.add(fn); return () => fns.delete(fn); };

export const isWatched = p => !!watched[keyOf(p)];
/** Marks a file watched (or not), and takes it out of up next. */
export function setWatched (p, on = true) {
  const k = keyOf(p);
  if (!k) return;
  if (on) {
    watched[k] = Date.now();
    const keys = Object.keys(watched);
    if (keys.length > 5000) for (const old of keys.sort((a, b) => watched[a] - watched[b]).slice(0, keys.length - 5000)) delete watched[old];
  } else delete watched[k];
  write(WATCHED, watched);
  changed();
}

/** The next episode of a show, kept to offer: show is its name, path the next file, after the one just watched. */
export function setUpNext (show, path, after) {
  const k = keyOf(path);
  if (!k || isWatched(path)) return;
  next = [{ show: String(show || ''), path, after: after || '', at: Date.now() }, ...next.filter(x => keyOf(x.path) !== k && x.show !== show)].slice(0, 30);
  write(NEXT, next);
  changed();
}
/** A file was started: it is no longer up next. */
export function started (path) {
  const k = keyOf(path), n = next.length;
  next = next.filter(x => keyOf(x.path) !== k);
  if (next.length !== n) { write(NEXT, next); changed(); }
}
export const upNext = () => next.slice();

/**
 * Continue watching, the newest first: films and episodes stopped part of the way (kind 'resume', with
 * pos and duration), and next episodes not started (kind 'next'). recs: the history's records.
 */
export function continueList (recs = history.list(), max = 12) {
  const out = [], seen = new Set();
  for (const r of recs || []) {
    if (!r || r.kind === 'audio' || typeof r.path !== 'string' || /^[a-z][a-z0-9+.-]*:\/\//i.test(r.path)) continue;
    const k = keyOf(r.path), d = +r.duration || 0, pos = +r.lastPosition || 0;
    if (seen.has(k) || watched[k]) continue;
    if (pos < Math.max(60, d * 0.03)) continue;          // only just started
    if (d && pos > d * 0.92) continue;                   // as good as finished
    seen.add(k);
    out.push({ kind: 'resume', path: r.path, pos, duration: d, at: r.lastPlayed || 0 });
  }
  for (const x of next) {
    const k = keyOf(x.path);
    if (seen.has(k) || watched[k]) continue;
    seen.add(k);
    out.push({ kind: 'next', path: x.path, show: x.show, at: x.at || 0 });
  }
  return out.sort((a, b) => b.at - a.at).slice(0, max);
}

/**
 * How far into each file the history says you are: a function of a path giving 0 to 1, with 1 for
 * one watched. Made once for a whole list, as the Films tab draws hundreds of episodes at a time.
 */
export function progressMap (recs = history.list()) {
  const at = new Map();
  for (const r of recs || []) if (r && r.duration > 0) at.set(r.key || keyOf(r.path), Math.max(0, Math.min(1, (r.lastPosition || 0) / r.duration)));
  return path => { const k = keyOf(path); return watched[k] ? 1 : (at.get(k) || 0); };
}
export const progressOf = path => progressMap()(path);

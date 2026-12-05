/**
 * Above the Clouds (v3.60.0): the Modern look's Home scene. Peaks over a sea
 * of cloud, drawn in 3D on the graphics card by sky-gl.js, then put on the
 * runner's canvas each frame.
 *
 * The light follows the clock (first light, daylight, dusk, night with stars)
 * unless a time of day is held. While music plays the cloud sea rises and
 * settles with it, slowly. Three looks of the same scene:
 *
 *   photo    Living sky, the scene as it is
 *   print    Silver print, black and white with a warm tone and grain
 *   planes   Screen print, five inks with dots, the clock behind the peaks
 *   range    The Song's Range: while a song plays in the app's engine, the
 *            main ridge is the song's shape (modules/song-shape.js), lit up
 *            to where it has played, and a click on it moves the song there
 *
 * The mountains are drawn once for a size and a time of day and kept, so a
 * frame costs only the clouds. A new size is drawn again after the window
 * has stopped changing, with the last picture shown stretched meanwhile.
 * Without WebGL2 a plain sky in the same colours is drawn instead.
 *
 * v3.65.0: the sky is drawn on the canvas the Home scenes share
 * (gl-shared.js), and made again there for a new size or song, with its
 * programs as they were built, so nothing waits on the compiler. A new look
 * is a new look on the same sky, unless it needs the clock's words or the
 * song's range. Through a change the last picture stays, stretched, and the
 * new one comes in over it.
 */
import { makeSky } from './sky-gl.js';
import { sharedCanvas, scope, inScope, free } from './gl-shared.js';
import { shapeOf } from '../modules/song-shape.js';

export const LOOKS = [['photo', 'Living sky'], ['print', 'Silver print'], ['planes', 'Screen print'], ['range', 'The song\'s range']];
export const SKIES = [['auto', 'Follows the clock'], ['dawn', 'First light'], ['day', 'Daylight'], ['dusk', 'Dusk'], ['night', 'Night']];

/** The time of day for a clock time: dawn from 05:30, day from 08:30, dusk from 16:00, night from 18:30. */
export function skyAt (date = new Date()) {
  const h = date.getHours() + date.getMinutes() / 60;
  return h < 5.5 ? 'night' : h < 8.5 ? 'dawn' : h < 16 ? 'day' : h < 18.5 ? 'dusk' : 'night';
}

// The plain sky, for a machine without WebGL2 and while the first picture is drawn.
const PLAIN = { dawn: ['#0c1119', '#3a3341', '#b98274'], day: ['#4f6b88', '#8fa4b8', '#d9e0e6'], dusk: ['#0b0f17', '#2b2b3a', '#a8634f'], night: ['#05070b', '#0e1320', '#1f2838'] };

export default {
  id: 'sky', name: 'Above the Clouds', maxDpr: 1.25, fps: 30,
  start (host) {
    const o = { look: host.opts.look || 'photo', sky: host.opts.sky || 'auto', accent: host.opts.accent || '#e8907a', clock: host.opts.clock || null };
    const low = host.tier === 'low', still = !!host.opts.still;   // Lite: one still picture, drawn whole in its first frame
    let w = host.w, h = host.h, dpr = host.dpr * (low ? 0.75 : 1);
    let gl = null, eng = null, failed = false, sc = null, hold = null, made = { range: false, text: false }, pictured = false;
    let level = 0, swell = 0.5, phase = '', shown = 0, cleared = true, resizeT = 0, lastPhaseCheck = -1;
    const now = () => o.sky === 'auto' ? skyAt() : o.sky;
    const font = "200 330px 'Spectral', Georgia, serif";
    // The Song's Range: the song now playing in the engine, and what is known of its shape
    let song = null, songPath = null, songParts = 0, songAt = 0, lastLook = -1;
    const engine = () => { const m = window.bmMusic; return m?.engineOwns?.() && m.currentPath && m.engine?.duration > 8 ? m.engine : null; };
    const wantsText = () => o.look === 'planes' && !!o.clock;
    // what is on the runner's canvas now, kept to stand in while the next picture is made
    const keep = () => {
      const c = host.canvas; if (!c.width || !c.height || cleared) return;
      try { hold = hold || document.createElement('canvas'); hold.width = c.width; hold.height = c.height; hold.getContext('2d').drawImage(c, 0, 0); shown = 0; } catch (_) { hold = null; }
    };
    const putAway = () => { if (!eng) return; try { inScope(sc, () => eng.stop()); } catch (_) {} free(sc); eng = null; };
    const build = () => {
      putAway();
      if (failed) return;
      gl = sharedCanvas() || document.createElement('canvas');
      sc = scope();
      phase = now();
      song = null;
      if (o.look === 'range') {
        const e = engine(), sh = e ? shapeOf(window.bmMusic.currentPath) : null;
        songPath = e ? window.bmMusic.currentPath : null; songParts = sh ? sh.parts : 0;
        song = { env: sh ? sh.at : () => 0.05, progress: () => { const x = engine(); return x ? x.currentTime / x.duration : 0; } };
      }
      made = { range: o.look === 'range', text: wantsText() };
      pictured = false;
      try {
        eng = inScope(sc, () => makeSky(gl, { width: w, height: h, dpr, mode: o.look === 'range' ? 'photo' : o.look, phase, accent: o.accent, seed: 7, peakX: 0.68, song: song && songPath ? song : null,
          speed: host.reduced ? 0.5 : 1, breathe: () => swell, bandsPerStep: 2,   // a still too, drawn again until it is there (v3.65.0)
          text: wantsText() ? { get: o.clock, font, y: h * 0.56 } : null }));
      } catch (e) { console.warn('[BM Player] the 3D sky could not start:', e); eng = null; }
      if (!eng) { free(sc); failed = true; }
    };
    const plain = () => {
      const c = host.canvas, g = host.ctx, p = PLAIN[phase || now()] || PLAIN.dawn;
      g.setTransform(1, 0, 0, 1, 0, 0);
      const gr = g.createLinearGradient(0, 0, 0, c.height);
      gr.addColorStop(0, p[0]); gr.addColorStop(0.55, p[1]); gr.addColorStop(1, p[2]);
      g.fillStyle = gr; g.fillRect(0, 0, c.width, c.height);
    };
    // under the new picture: the last one if there is one, else the plain sky
    const under = () => { if (hold) { const c = host.canvas; host.ctx.drawImage(hold, 0, 0, c.width, c.height); } else plain(); };
    build();
    return {
      /** For the checks (v3.65.0): drawn on the graphics card, and its picture there. */
      get drawnIn3D () { return !failed; },
      ready: () => pictured && !!eng,
      frame (dt, t) {
        // the time of day is looked at once a minute
        if (o.sky === 'auto' && Math.floor(t / 60) !== lastPhaseCheck) { lastPhaseCheck = Math.floor(t / 60); if (now() !== phase && eng) { phase = now(); eng.set({ phase }); } }
        swell += ((0.5 + level * 0.5) - swell) * Math.min(1, dt * 0.8);
        // The Song's Range: built again for a new song, and as more of a first-heard song's shape comes in
        if (o.look === 'range' && Math.floor(t) !== lastLook) {
          lastLook = Math.floor(t);
          const e = engine(), p = e ? window.bmMusic.currentPath : null, sh = p ? shapeOf(p) : null;
          if (p !== songPath || (sh && sh.parts - songParts >= 6 && t - songAt > 15)) { songAt = t; keep(); build(); }
        }
        const g = host.ctx, c = host.canvas;
        if (!eng) { plain(); return; }
        let ok = false;
        try { ok = inScope(sc, () => eng.render(t, dt)); } catch (e) {
          // a program that would not build here: the plain sky from now on
          console.warn('[BM Player] the 3D sky could not draw:', e); putAway(); failed = true; plain(); return;
        }
        g.setTransform(1, 0, 0, 1, 0, 0);
        // until a picture is ready the last one (or the plain sky) stands in
        if (!ok) { if (cleared || hold) { under(); shown = 0; } if (still) host.later?.(60); return; }   // a still (Lite) is drawn again until it is there
        cleared = false; pictured = true;
        // a new picture comes in over a second, over the last one
        if (shown < 1) { shown = Math.min(1, shown + dt / (hold ? 0.6 : 1.2)); under(); g.globalAlpha = shown; }
        g.drawImage(gl, 0, 0, c.width, c.height);
        g.globalAlpha = 1;
        if (shown >= 1) hold = null;
      },
      resize (nw, nh, nd) {
        w = nw; h = nh; dpr = nd * (low ? 0.75 : 1);
        clearTimeout(resizeT); resizeT = setTimeout(() => { keep(); build(); }, 350);
      },
      beat (l) { level = l; },
      pointer (kind, x) {
        // a click on the range moves the song to that point
        if (kind !== 'down' || o.look !== 'range' || !songPath) return;
        const e = engine(); if (e && w > 0) e.seek(Math.max(0, Math.min(1, x / w)) * e.duration);
      },
      set (key, value) {
        if (key === 'look' || key === 'clock') {
          if (o[key] === value) return;
          o[key] = value;
          // a new look is the same sky drawn another way, unless the range or the clock's words come or go
          if (eng && made.range === (o.look === 'range') && made.text === wantsText()) { eng.set({ mode: o.look === 'range' ? 'photo' : o.look }); return; }
          songPath = null; keep(); build();
        }
        else if (key === 'sky') { o.sky = value; if (eng) { phase = now(); eng.set({ phase }); } }
        else if (key === 'accent') { o.accent = value; eng?.set({ accent: value }); }
      },
      stop () { clearTimeout(resizeT); putAway(); hold = null; }
    };
  }
};

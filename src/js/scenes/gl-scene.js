/**
 * A Home scene drawn in 3D on the graphics card (v3.62.0), the way Above the
 * Clouds is (sky.js): an engine (lake-gl.js, koi-gl.js, jelly-gl.js) draws
 * into a canvas of its own, and each frame that picture is put on the
 * runner's canvas.
 *
 * glScene(hand, makeEngine, cfg) gives a scene for the runner (runner.js says
 * what a scene gives), with the hand-drawn scene (hand: aurora-2d.js and the
 * others) as its stand-in. A machine without WebGL2, or an engine that will
 * not start, gets the hand-drawn scene, as before 3.62.0.
 *
 *   cfg.keys      the options the scene takes (runner.set), with their first
 *                 values: { colour: 'green', shoot: true }
 *   cfg.choices   for an option with set values, the values it may take:
 *                 { colour: ['green', 'violet', 'both'] }; anything else is
 *                 not passed on
 *   cfg.plain     three colours, top to bottom, for the plain picture shown
 *                 while the first one is worked out
 *   cfg.pointer   (engine, kind, x, y, t, w, h): what a pointer does
 *   cfg.seed      the engine's seed
 *
 * The engine is made again for a new size a moment after the window stops
 * changing (the last picture stretched meanwhile), and the new one comes in
 * over a second. Lite (opts.still) is drawn again until the first picture is
 * whole (v3.62.1: in steps, not in one frame, so a weak machine's graphics
 * card is never held for long). Low quality
 * draws at a lower resolution, and with less motion asked for the scene goes
 * at half speed. The running scene has drawnIn3D: true, for the checks.
 *
 * v3.62.1: an engine may take a while before its first picture (its programs
 * built on other threads, gl-build.js): the plain picture stands in, and a
 * still (Lite) asks the runner to draw it again (host.later) until the
 * picture is there.
 * ready() says when it is. An engine that throws while drawing (a program
 * that would not build) is put away and the hand-drawn scene takes over.
 *
 * v3.65.0: the engines draw on the one canvas the Home scenes share
 * (gl-shared.js), whose context keeps the programs they built. A new size
 * makes the engine again there, which is only new textures now, not a new
 * context and every program built again (that held the whole window still
 * for seconds on maximise and restore on the laptop). The last picture stays,
 * stretched, until the new one is ready, and the new one comes in over it.
 */
import { sharedCanvas, scope, inScope, free } from './gl-shared.js';

export function glScene (hand, makeEngine, cfg) {
  return {
    id: hand.id, name: hand.name, maxDpr: cfg.maxDpr || 1.25, fps: cfg.fps || 40,
    start (host) {
      const doc = typeof document !== 'undefined' && document.createElement ? document : null;
      if (!doc) return hand.start(host);
      const low = host.tier === 'low', still = !!host.opts?.still;
      const o = {};
      const fits = (k, v) => !cfg.choices?.[k] || cfg.choices[k].includes(v);
      for (const [k, v] of Object.entries(cfg.keys)) o[k] = host.opts && k in host.opts && fits(k, host.opts[k]) ? host.opts[k] : v;
      let w = host.w, h = host.h, rdpr = host.dpr, dpr = host.dpr * (low ? 0.7 : 1);
      let gl = null, eng = null, inner = null, level = 0, resizeT = 0, shown = 0, cleared = true, now = 0, pictured = false, sc = null, hold = null;
      const putAway = () => { if (!eng) return; try { inScope(sc, () => eng.stop()); } catch (_) {} free(sc); eng = null; };
      const build = (first) => {
        putAway();
        gl = sharedCanvas() || doc.createElement('canvas');
        sc = scope(); pictured = false;
        try {
          eng = inScope(sc, () => makeEngine(gl, { width: w, height: h, dpr, ...o, seed: cfg.seed || 3, speed: host.reduced ? 0.5 : 1, level: () => level, bandsPerStep: 2 }));
        } catch (e) { console.warn('[BM Player] the 3D ' + hand.name + ' could not start:', e); eng = null; }
        // no WebGL2 here: the hand-drawn scene, on the same canvas (later, at a new size, the plain picture)
        if (!eng) { free(sc); gl = null; if (first) inner = hand.start(host); }
      };
      // what is on the runner's canvas now, kept to stand in while the engine is made again
      const keep = () => {
        const c = host.canvas; if (!c.width || !c.height || cleared) return;
        try { hold = hold || doc.createElement('canvas'); hold.width = c.width; hold.height = c.height; hold.getContext('2d').drawImage(c, 0, 0); shown = 0; } catch (_) { hold = null; }
      };
      const plain = () => {
        const c = host.canvas, g = host.ctx, p = cfg.plain;
        g.setTransform(1, 0, 0, 1, 0, 0);
        const gr = g.createLinearGradient(0, 0, 0, c.height);
        gr.addColorStop(0, p[0]); gr.addColorStop(0.55, p[1]); gr.addColorStop(1, p[2]);
        g.fillStyle = gr; g.fillRect(0, 0, c.width, c.height);
      };
      build(true);
      if (inner) return inner;
      const me = {
        drawnIn3D: true,
        /** True once the engine's own picture is on the canvas. */
        ready: () => !!inner || pictured,
        frame (dt, t) {
          now = t;
          if (inner) { inner.frame(dt, t); return; }
          const g = host.ctx, c = host.canvas;
          if (!eng) { plain(); return; }
          let ok = false;
          try { ok = inScope(sc, () => eng.render(t, dt)); } catch (e) {
            // it will not draw here after all: the hand-drawn scene, from now on
            console.warn('[BM Player] the 3D ' + hand.name + ' could not draw, so it is drawn by hand:', e);
            putAway();
            gl = null; hold = null; me.drawnIn3D = false;
            inner = hand.start({ ...host, w, h, dpr: rdpr, opts: { ...host.opts, ...o } });
            inner.frame(dt, t);
            return;
          }
          g.setTransform(1, 0, 0, 1, 0, 0);
          // until a picture is ready the plain one stands in (the canvas is empty after a resize)
          // until a picture is ready the last one (or the plain one) stands in
          const under = () => { if (hold) g.drawImage(hold, 0, 0, c.width, c.height); else plain(); };
          if (!ok) { if (cleared || hold) { under(); shown = 0; } if (still) host.later?.(60); return; }
          cleared = false; pictured = true;
          if (shown < 1) { shown = still ? 1 : Math.min(1, shown + dt / (hold ? 0.6 : 1.2)); under(); g.globalAlpha = shown; }
          g.drawImage(gl, 0, 0, c.width, c.height);
          g.globalAlpha = 1;
          if (shown >= 1) hold = null;
        },
        resize (nw, nh, nd) {
          if (inner) { inner.resize?.(nw, nh, nd); return; }
          if (nw === w && nh === h && nd * (low ? 0.7 : 1) === dpr) return;
          w = nw; h = nh; rdpr = nd; dpr = nd * (low ? 0.7 : 1);
          clearTimeout(resizeT); resizeT = setTimeout(() => { keep(); build(false); }, 350);
        },
        beat (l) { level = l; inner?.beat?.(l); },
        pointer (kind, x, y) { if (inner) inner.pointer?.(kind, x, y); else if (eng && cfg.pointer) cfg.pointer(eng, kind, x, y, now, w, h); },
        rest (on) { inner?.rest?.(on); },
        set (key, value) {
          if (!(key in cfg.keys) || !fits(key, value)) return;
          o[key] = value;
          if (inner) inner.set?.(key, value); else eng?.set({ [key]: value });
        },
        stop () { clearTimeout(resizeT); putAway(); hold = null; inner?.stop?.(); }
      };
      return me;
    }
  };
}

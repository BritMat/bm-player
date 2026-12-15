/**
 * The scene runner (v3.47.0): one scene on one canvas, run the same way
 * whatever the scene is. The scene kit is this and kit.js.
 *
 * A scene is one file whose default export says what it is and starts it:
 *
 *   export default {
 *     id: 'crows', name: 'Crow Field',
 *     start (host) { ...; return { frame (dt, t) { ... }, resize (w, h, dpr) { ... } } },
 *   };
 *
 * start(host) is given { canvas, ctx, w, h, dpr, tier, reduced, kit, opts } and
 * gives back the running scene (opts: what run() was given for it, such as
 * Aurora Lake's colour). Of its parts only frame is needed:
 *
 *   frame(dt, t)          draw one frame. dt: the seconds since the last
 *                         frame, never more than 0.05, so a stall does not
 *                         make anything jump. t: the clock, in seconds.
 *   resize(w, h, dpr)     the view's size in CSS pixels, and the pixel ratio
 *                         the canvas is drawn at (at most 2, or the scene's
 *                         maxDpr). The canvas is w * dpr by h * dpr.
 *   pointer(kind, x, y)   'move', 'down', 'up' or 'leave', in CSS pixels
 *   beat(level)           the music, 0 (none) to 1, while something plays
 *   rest(on)              drawing stops (Home out of sight, a film playing,
 *                         nobody there) or starts again
 *   set(key, value)       one of its options changed (runner.set)
 *   stop()                the scene is put away: let go of what it holds
 *
 * host.later(ms), from v3.62.1: a still scene (Lite) whose picture was not
 * ready in its one frame asks to be drawn again after ms.
 *
 * host.reduced is true when the system asks for less motion: the scene
 * slows itself (the realistic scenes go at half speed, the theme ones at a
 * third). host.tier is perf.js's quality tier, for how much to draw.
 *
 * The runner keeps to the battery saver and to a window behind others
 * (power.js frameGap: 30 frames a second, else at most about 72), sizes the
 * canvas to its box and the pixel ratio, and contains a scene's errors: a
 * scene that throws is stopped and its canvas cleared, and Home goes on. It
 * counts what a scene costs (cost(): frames and milliseconds a frame), for
 * the checks and for Diagnostics.
 *
 * v3.48.0: opts.level, a function giving the music's level, is asked each
 * frame and handed to the scene's beat(). A scene may ask for fewer frames
 * than the runner allows (def.fps: a slow one looks the same at 40 a second
 * and costs half). With opts.still (Lite), a scene is
 * a still picture: one frame is drawn, and it moves only when touched, for a
 * few seconds (wake).
 *
 * v3.65.0: balance for a weaker graphics card. A scene drawn in 3D whose
 * frames keep coming late (the middle of 45 gaps over half as long again as
 * the scene asks for) is drawn at a smaller size: its pixel ratio times 0.8,
 * then 0.64, then 0.5, the picture stretched to fill. After 12 seconds on time
 * it steps back up. A step is a new size for the scene, which on the shared
 * context (gl-shared.js) builds nothing. Frames after a start, a new size or
 * a rest are not counted, nor a window behind others. scale() says where it
 * is, for the checks and Diagnostics.
 *
 * v3.72.0: a scene resting out of sight (another tab, a film playing) for a
 * minute is put away, its canvas and layers let go, and started afresh when
 * Home shows again, with its options as they were. One resting on Home
 * itself, nobody there, keeps its picture.
 */
import { frameGap, frameAfter, cancelFrame } from '../power.js';

const FREE_AFTER = 60000;
import { perf } from '../perf.js';
import * as kit from './kit.js';

export class SceneRunner {
  /**
   * canvas: where the scene draws. The rest are for the checks: the frame
   * clock (raf, caf, now) and the least time between frames (gap, in ms).
   */
  constructor (canvas, opts = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this._raf = opts.raf || (f => requestAnimationFrame(f));
    this._caf = opts.caf || (id => cancelAnimationFrame(id));
    // v3.72.0: on the page's own clock, the time between two frames is waited out with a timer (power.js frameAfter)
    this._timed = !opts.raf;
    this._freeAfter = opts.freeAfter ?? (this._timed ? FREE_AFTER : 0);   // a scene out of sight is put away after this (v3.72.0)
    this._now = opts.now || (() => performance.now());
    this._gap = opts.gap || (() => frameGap('decor'));
    this._level = opts.level || null;
    this.still = !!opts.still;
    this._awake = 0;
    this.def = null; this.scene = null;
    this.running = false; this.resting = false;
    this.w = 0; this.h = 0; this.dpr = 1;
    this._stats = { frames: 0, ms: 0, errors: 0 };
    this._scale = 1; this._gaps = []; this._skip = 60; this._goodSince = 0;
    this._onResize = () => this.resize();
    try { window.addEventListener('resize', this._onResize); } catch (_) {}
    try { if (typeof ResizeObserver === 'function') { this._ro = new ResizeObserver(this._onResize); this._ro.observe(canvas); } } catch (_) { this._ro = null; }
  }

  /** Puts a scene on the canvas, the one there stopped first, and starts it drawing. False if it would not start. */
  run (def, opts = {}) {
    this.stop();
    this._scale = 1; this._gaps = []; this._skip = 60; this._goodSince = 0;
    if (!def || typeof def.start !== 'function') return false;
    this.def = def; this._opts = opts; this._sets = new Map();
    this._stats = { frames: 0, ms: 0, errors: 0 };
    this._size();
    let scene;
    try {
      scene = def.start({ canvas: this.canvas, ctx: this.ctx, w: this.w, h: this.h, dpr: this.dpr, tier: perf.tier, reduced: kit.reducedMotion(), kit, opts, later: ms => this._later(ms) });
      if (!scene || typeof scene.frame !== 'function') throw new Error('start() gave no frame()');
    } catch (e) { this._fail('start', e); return false; }
    this.scene = scene;
    this._last = 0;
    if (!this.resting) this._show();
    return true;
  }

  /** One of the scene's options (Aurora Lake's colour): a still is drawn again. */
  set (key, value) {
    this._sets?.set(key, value);   // kept, for a scene started afresh after a rest out of sight
    if (!this.scene?.set) return;
    this._call('set', key, value);
    if (this.still && !this.running && !this.resting) this._stillFrame();
  }

  /** A still scene moves for a while (a touch), then stands still again. */
  wake (ms = 5000) {
    if (!this.scene || this.resting) return;
    this._awake = this._now() + ms;
    this._go();
  }

  /** The canvas's box changed: the canvas is sized again, and the scene told. */
  resize () {
    if (!this.def || this._freed) return;
    // A canvas out of sight (its view hidden) has no size: the scene keeps the
    // one it had, rather than drawing itself again for a single pixel and once
    // more on the way back.
    const box = this.canvas.getBoundingClientRect?.();
    if (box && (!box.width || !box.height)) return;
    const { w, h, dpr } = this;
    this._size();
    const changed = w !== this.w || h !== this.h || dpr !== this.dpr;
    if (changed) { this._gaps = []; this._skip = 60; }
    if (this.scene?.resize && changed) this._call('resize', this.w, this.h, this.dpr);
    // a still: drawn again at the new size, and once more when a scene has redrawn its layers
    if (changed && this.still && !this.running && !this.resting) { this._stillFrame(); clearTimeout(this._stillT); this._stillT = setTimeout(() => this._stillFrame(), 400); }
  }

  /**
   * Drawing stops (true) or starts again (false), and the scene is told. The
   * first frame after a rest is a normal step, not the whole time away.
   */
  rest (on, away = false) {
    on = !!on;
    // away: Home is out of sight. A minute of that and the scene is put away (v3.72.0).
    if (!on || !away) { clearTimeout(this._freeT); this._freeT = 0; }
    else if (!this._freeT && !this._freed && this._freeAfter && this.scene) this._freeT = setTimeout(() => this._free(), this._freeAfter);
    if (on === this.resting) return;
    this.resting = on;
    if (on) { this.running = false; this._cancel(); }
    if (!on && this._freed) { const f = this._freed; this._freed = null; this.run(f.def, f.opts); for (const [k, v] of f.sets) this.set(k, v); return; }
    if (this.scene?.rest) this._call('rest', on);
    if (!on && this.scene) { this._last = 0; this._gaps = []; this._skip = 30; this._show(); }
  }

  // Put away while resting out of sight: the scene let go, the canvas made one pixel (v3.72.0)
  _free () {
    this._freeT = 0;
    if (!this.resting || !this.scene) return;
    const f = { def: this.def, opts: this._opts, sets: this._sets || new Map() };
    const s = this.scene; this.scene = null;
    try { s.stop?.(); } catch (_) {}
    this.canvas.width = 1; this.canvas.height = 1;
    this._freed = f;
  }
  /** Whether the scene is put away for now (v3.72.0), for the checks. */
  get freed () { return !!this._freed; }

  /** A pointer event from the page, in window coordinates: the scene gets it in its own. */
  pointer (kind, clientX, clientY) {
    if (!this.scene) return;
    if (this.still && kind === 'down') this.wake();
    if (!this.scene.pointer) return;
    const r = this.canvas.getBoundingClientRect();
    this._call('pointer', kind, clientX - r.left, clientY - r.top);
  }

  /** The music's level, 0 to 1. */
  beat (level) {
    if (this.scene?.beat) this._call('beat', Math.max(0, Math.min(1, Number(level) || 0)));
  }

  /** Frames drawn since the scene started, and the milliseconds a frame took on average. */
  cost () {
    const s = this._stats;
    return { frames: s.frames, msPerFrame: s.frames ? s.ms / s.frames : 0, errors: s.errors, scale: this._scale };
  }

  /** The share of its pixel ratio a 3D scene is drawn at: 1, or less on a card that cannot keep up. */
  scale () { return this._scale; }

  // How late the frames come, and a step down or up when it is time (v3.65.0).
  _govern (gap, want, now) {
    if (this.still || !this.scene?.drawnIn3D) return;
    if (this._skip > 0) { this._skip--; return; }
    // a window behind others, or the battery saver, asks for fewer frames: those are not late
    if (this._gap() > 20) { this._gaps = []; return; }
    this._gaps.push(gap);
    if (this._gaps.length < 45) return;
    const mid = this._gaps.slice().sort((a, b) => a - b)[22];
    this._gaps = [];
    const STEPS = [1, 0.8, 0.64, 0.5], i = STEPS.indexOf(this._scale);
    if (mid > want * 1.5 + 4 && i < STEPS.length - 1) { this._step(STEPS[i + 1]); this._goodSince = 0; return; }
    if (mid < want * 1.15 + 2) { if (!this._goodSince) this._goodSince = now; else if (now - this._goodSince > 12000 && i > 0) { this._step(STEPS[i - 1]); this._goodSince = 0; } }
    else this._goodSince = 0;
  }

  _step (k) {
    this._scale = k;
    const { w, h, dpr } = this;
    this._size();
    this._gaps = []; this._skip = 60;
    if (this.scene?.resize && (w !== this.w || h !== this.h || dpr !== this.dpr)) this._call('resize', this.w, this.h, this.dpr);
  }

  /** The scene put away, and the canvas cleared. */
  stop () {
    this.running = false; this._cancel(); clearTimeout(this._stillT); clearTimeout(this._laterT); clearTimeout(this._freeT); this._freeT = 0; this._freed = null;
    const s = this.scene; this.scene = null; this.def = null;
    if (s?.stop) { try { s.stop(); } catch (e) { console.warn('[BM Player] a scene failed to stop:', e); } }
    this._clear();
  }

  /** The runner itself put away, with what it listens to. */
  destroy () {
    this.stop();
    try { window.removeEventListener('resize', this._onResize); } catch (_) {}
    try { this._ro?.disconnect(); } catch (_) {}
  }

  _size () {
    const r = this.canvas.getBoundingClientRect?.() || {};
    const max = this.def?.maxDpr ?? 2;
    this.dpr = Math.max(0.5, Math.min(max, globalThis.devicePixelRatio || 1)) * (this._scale || 1);
    this.w = Math.max(1, Math.round(r.width || this.canvas.offsetWidth || 1));
    this.h = Math.max(1, Math.round(r.height || this.canvas.offsetHeight || 1));
    const cw = Math.round(this.w * this.dpr), ch = Math.round(this.h * this.dpr);
    if (this.canvas.width !== cw) this.canvas.width = cw;
    if (this.canvas.height !== ch) this.canvas.height = ch;
  }

  // Drawing, or for a still one frame of it.
  _show () { if (this.still && this._now() >= this._awake) this._stillFrame(); else this._go(); }

  /**
   * v3.62.1: a still whose picture is not ready in its frame (a 3D scene
   * still building its programs) is drawn again in a moment, until it is.
   * Nothing for a scene that is moving or resting.
   */
  _later (ms = 120) {
    if (!this.still || this.running || this.resting || !this.scene) return;
    clearTimeout(this._laterT); this._laterT = setTimeout(() => this._stillFrame(), ms);
  }

  _stillFrame () {
    if (!this.scene || this.running) return;
    this._caf(this._sid);
    this._sid = this._raf(() => { if (this.scene && !this.running && !this.resting) this._draw(this._now(), 1 / 60); });
  }

  _go () {
    if (this.running || !this.scene) return;
    this.running = true;
    this._next(0);
  }

  // The next frame, in ms: at a refresh, after a timer for a long wait (v3.72.0)
  _next (ms) {
    if (this._timed) this._h = frameAfter(() => this._tick(), ms, this._raf);
    else this._id = this._raf(() => this._tick());
  }
  _cancel () { if (this._timed) cancelFrame(this._h, this._caf); else this._caf(this._id); }

  _tick () {
    if (!this.running) return;
    const now = this._now();
    // a still that was touched stands still again after its while
    if (this.still && now >= this._awake) { this.running = false; return; }
    const gap = Math.max(this._gap(), this.def?.fps ? 1000 / this.def.fps - 2 : 0);
    if (this._last && now - this._last < gap) { this._next(gap - (now - this._last)); return; }
    const dt = this._last ? Math.min(0.05, (now - this._last) / 1000) : 1 / 60;
    if (this._last) this._govern(now - this._last, Math.max(1000 / 60, gap + 2), now);
    this._last = now;
    this._draw(now, dt);
    if (this.running) this._next(gap);
  }

  _draw (now, dt) {
    if (this._level && this.scene.beat) { let v = 0; try { v = this._level() || 0; } catch (_) {} this._call('beat', Math.max(0, Math.min(1, v))); if (!this.scene) return; }
    const t0 = this._now();
    try { this.scene.frame(dt, now / 1000); } catch (e) { this._fail('frame', e); return; }
    this._stats.frames++; this._stats.ms += this._now() - t0;
  }

  _call (what, ...args) {
    try { this.scene[what](...args); } catch (e) { this._fail(what, e); }
  }

  // A scene that throws is stopped and its canvas left clear: Home goes on.
  _fail (where, e) {
    this._stats.errors++;
    console.warn(`[BM Player] the scene ${this.def?.id || ''} stopped (${where}):`, e);
    this.running = false; this._cancel();
    const s = this.scene; this.scene = null;
    try { s?.stop?.(); } catch (_) {}
    this._clear();
  }

  _clear () {
    try { this.ctx?.setTransform(1, 0, 0, 1, 0, 0); this.ctx?.clearRect(0, 0, this.canvas.width, this.canvas.height); } catch (_) {}
  }
}

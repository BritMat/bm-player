/**
 * power: how hard the page works (v3.39.0).
 *
 * Asked for: less power and less need of a strong machine. What draws all
 * the time is the visualiser and, on the home screen, the background (the
 * fluid, a theme's scene, the fox). Two things here, both read by the loops
 * that draw (frameGap):
 *
 *   Battery saver. On battery power (main.js tells, through Electron's
 *   powerMonitor), or always, or never, as set in Preferences. While it is
 *   on, the visualiser and the backgrounds draw at most 30 frames a second
 *   instead of 72, which about halves what they cost. Films are mpv's and
 *   are not touched.
 *
 *   Resting. The home screen's background stops after two minutes with no
 *   pointer or key and nothing playing, and starts again at the first touch.
 *   It went on drawing at full speed for as long as the app was left open.
 *
 * A window that is not in front draws its background at 30 a second too.
 *
 * v3.72.0, two more for less power. Calm: after 20 seconds with no pointer or
 * key and nothing playing, the home screen's background draws at 30 a second
 * too, until the first touch, and rests at two minutes as before. Its motion
 * is slow there and goes by the clock, so it looks the same. And a loop that
 * draws fewer frames than the screen shows waits the time out with a timer
 * (frameAfter): it asked for every refresh and let most go by, so on a 144 Hz
 * screen the page woke 144 times a second to draw 30.
 */
import { perf } from './perf.js';
const KEY = 'bm_battery_saver';               // 'auto' (on battery), 'on' or 'off'
const REST_AFTER = 120000, CALM_AFTER = 20000;

export const power = { mode: 'auto', battery: false, saver: false, idle: false, blurred: false, calm: false };
const listeners = new Set();

/** fn(power, what) whenever something here changes: what is 'saver', 'idle', 'calm' or 'blurred'. */
export function onPower (fn) { listeners.add(fn); return () => listeners.delete(fn); }
function tell (what) { for (const f of listeners) { try { f(power, what); } catch (_) {} } }

/** The least time between two frames, in ms: 'viz' for the visualiser, 'decor' for the backgrounds. */
export function frameGap (kind) {
  if (power.saver) return 31;
  return kind === 'decor' && (power.blurred || power.calm) ? 31 : 12;
}

/**
 * fn at the screen's first refresh once ms have gone, as a frame loop asks for
 * its next frame (v3.72.0). A long wait is a timer first, ending a little
 * before the frame is due, then the refresh: the frame comes on the same
 * refresh as before, with the ones in between slept through. How late timers
 * come is learned (late): about a millisecond mostly, but up to 16 where
 * Windows keeps its coarse clock on battery, and there the timer is not used
 * unless it can still save a refresh. A short wait is a plain
 * requestAnimationFrame. Gives a handle for cancelFrame.
 */
let late = 4;
export function frameAfter (fn, ms = 0, raf = f => requestAnimationFrame(f)) {
  const f = perf.refreshMs || 1000 / 60, h = { r: 0, t: 0 }, wait = ms - (late * 1.5 + 1);
  if (wait < f) { h.r = raf(fn); return h; }
  const due = performance.now() + wait;
  h.t = setTimeout(() => {
    h.t = 0;
    const l = Math.min(40, Math.max(0, performance.now() - due));
    late = Math.max(l, late * 0.98);
    h.r = raf(fn);
  }, wait);
  return h;
}
export function cancelFrame (h, caf = id => cancelAnimationFrame(id)) {
  if (!h) return;
  clearTimeout(h.t); if (h.r) caf(h.r);
  h.t = h.r = 0;
}

function update () {
  const saver = power.mode === 'on' || (power.mode === 'auto' && power.battery);
  if (saver === power.saver) return;
  power.saver = saver;
  try { document.documentElement.classList.toggle('battery-saver', saver); } catch (_) {}
  tell('saver');
}

export function setSaverMode (mode) {
  power.mode = ['auto', 'on', 'off'].includes(mode) ? mode : 'auto';
  try { localStorage.setItem(KEY, power.mode); } catch (_) {}
  update();
}

export function setBattery (on) { power.battery = !!on; update(); }

/** Starts listening: the battery (api.power), input for resting, focus. playing() says whether anything plays. */
export function startPower ({ api, playing = () => false } = {}) {
  try { power.mode = ['auto', 'on', 'off'].includes(localStorage.getItem(KEY)) ? localStorage.getItem(KEY) : 'auto'; } catch (_) {}
  try { api?.power?.onBattery?.(on => { const was = power.saver; setBattery(on); if (power.saver !== was && power.mode === 'auto') window.bmApp?.showOSD?.(power.saver ? 'On battery: battery saver on' : 'Plugged in: battery saver off'); }); } catch (_) {}
  try { api?.power?.battery?.().then(on => setBattery(on)).catch(() => {}); } catch (_) {}
  update();
  let last = performance.now();
  const touch = () => { last = performance.now(); if (power.calm) { power.calm = false; tell('calm'); } if (power.idle) { power.idle = false; tell('idle'); } };
  for (const ev of ['pointermove', 'pointerdown', 'keydown', 'wheel', 'touchstart']) window.addEventListener(ev, touch, { passive: true, capture: true });
  setInterval(() => {
    const still = performance.now() - last, quiet = !playing();
    const calm = still > CALM_AFTER && quiet, idle = still > REST_AFTER && quiet;
    if (calm !== power.calm) { power.calm = calm; tell('calm'); }
    if (idle !== power.idle) { power.idle = idle; tell('idle'); }
  }, 5000);
  onPower((p, what) => { if (what === 'idle') { try { document.documentElement.classList.toggle('bm-resting', p.idle); } catch (_) {} } });
  window.addEventListener('blur', () => { power.blurred = true; tell('blurred'); });
  window.addEventListener('focus', () => { power.blurred = false; tell('blurred'); });
}

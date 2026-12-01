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
 *
 * The mountains are drawn once for a size and a time of day and kept, so a
 * frame costs only the clouds. A new size is drawn again after the window
 * has stopped changing, with the last picture shown stretched meanwhile.
 * Without WebGL2 a plain sky in the same colours is drawn instead.
 */
import { makeSky } from './sky-gl.js';

export const LOOKS = [['photo', 'Living sky'], ['print', 'Silver print'], ['planes', 'Screen print']];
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
    let gl = document.createElement('canvas'), eng = null, failed = false;
    let level = 0, swell = 0.5, phase = '', shown = 0, cleared = true, resizeT = 0, lastPhaseCheck = -1;
    const now = () => o.sky === 'auto' ? skyAt() : o.sky;
    const font = "200 330px 'Spectral', Georgia, serif";
    const build = () => {
      eng?.stop(); eng = null;
      if (failed) return;
      gl = document.createElement('canvas');
      phase = now();
      try {
        eng = makeSky(gl, { width: w, height: h, dpr, mode: o.look, phase, accent: o.accent, seed: 7, peakX: 0.68,
          speed: host.reduced ? 0.5 : 1, breathe: () => swell, bandsPerStep: still ? 10 : 2,
          text: o.look === 'planes' && o.clock ? { get: o.clock, font, y: h * 0.56 } : null });
      } catch (e) { console.warn('[BM Player] the 3D sky could not start:', e); eng = null; }
      if (!eng) failed = true;
    };
    const plain = () => {
      const c = host.canvas, g = host.ctx, p = PLAIN[phase || now()] || PLAIN.dawn;
      g.setTransform(1, 0, 0, 1, 0, 0);
      const gr = g.createLinearGradient(0, 0, 0, c.height);
      gr.addColorStop(0, p[0]); gr.addColorStop(0.55, p[1]); gr.addColorStop(1, p[2]);
      g.fillStyle = gr; g.fillRect(0, 0, c.width, c.height);
    };
    build();
    return {
      frame (dt, t) {
        // the time of day is looked at once a minute
        if (o.sky === 'auto' && Math.floor(t / 60) !== lastPhaseCheck) { lastPhaseCheck = Math.floor(t / 60); if (now() !== phase && eng) { phase = now(); eng.set({ phase }); } }
        swell += ((0.5 + level * 0.5) - swell) * Math.min(1, dt * 0.8);
        const g = host.ctx, c = host.canvas;
        if (!eng) { plain(); return; }
        const ok = eng.render(t, dt);
        g.setTransform(1, 0, 0, 1, 0, 0);
        // until a picture is ready the plain sky stands in (the canvas is empty after a resize)
        if (!ok) { if (cleared) { plain(); shown = 0; } return; }
        cleared = false;
        // a new picture comes in over a second, over the plain sky
        if (shown < 1) { shown = Math.min(1, shown + dt / 1.2); plain(); g.globalAlpha = shown; }
        g.drawImage(gl, 0, 0, c.width, c.height);
        g.globalAlpha = 1;
      },
      resize (nw, nh, nd) {
        w = nw; h = nh; dpr = nd * (low ? 0.75 : 1); cleared = true;
        clearTimeout(resizeT); resizeT = setTimeout(build, 350);
      },
      beat (l) { level = l; },
      set (key, value) {
        if (key === 'look' || key === 'clock') { o[key] = value; build(); }
        else if (key === 'sky') { o.sky = value; if (eng) { phase = now(); eng.set({ phase }); } }
        else if (key === 'accent') { o.accent = value; eng?.set({ accent: value }); }
      },
      stop () { clearTimeout(resizeT); eng?.stop(); eng = null; gl.width = 0; gl.height = 0; }
    };
  }
};

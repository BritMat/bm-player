/**
 * The Modern themes' Home (v3.60.0): the clock in the sky, the time of day
 * of the scene behind (Above the Clouds, scenes/sky.js), and the song that
 * is playing, set large low in the cloud with its three buttons.
 *
 * Its parts are added to the welcome screen once, the first time a Modern
 * theme is chosen, and modern.css shows them only under those themes. The
 * song's buttons press the music bar's own, so they do what those do. The
 * clock and the song are looked at every second while Home is in sight and
 * the theme is a Modern one, and not at all otherwise.
 */
import { el } from '../util.js';

const SKY_NAMES = { auto: 'Sky follows the clock', dawn: 'Sky held at first light', day: 'Sky held at daylight', dusk: 'Sky held at dusk', night: 'Sky held at night' };
const NOW_NAMES = { dawn: 'first light', day: 'daylight', dusk: 'dusk', night: 'night' };
const ORDER = ['auto', 'dawn', 'day', 'dusk', 'night'];
const svg = d => `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="${d}"/></svg>`;
const ICON = {
  sun: 'M12 8.5a3.5 3.5 0 1 0 0 7a3.5 3.5 0 1 0 0-7zM12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6L7 7M17 17l1.4 1.4M5.6 18.4L7 17M17 7l1.4-1.4',
  prev: 'M18 6.5v11L10 12zM7 6.5v11', next: 'M6 6.5v11l8-5.5zM17 6.5v11'
};
const PLAY = '<svg viewBox="0 0 24 24" aria-hidden="true" fill="currentColor"><path d="M8 5.5v13l11-6.5z"/></svg>';
const PAUSE = '<svg viewBox="0 0 24 24" aria-hidden="true" fill="currentColor"><path d="M7.5 5h3v14h-3zM13.5 5h3v14h-3z"/></svg>';
const store = k => { try { return localStorage.getItem(k); } catch (_) { return null; } };
const isModern = () => (document.documentElement.getAttribute('data-theme') || '').startsWith('modern');

let mounted = false;

export function mountModernHome (app) {
  if (mounted) return;
  const ws = el('welcome-screen'), center = ws?.querySelector('.welcome-center');
  if (!ws || !center) return;
  mounted = true;

  const shade = document.createElement('div');
  shade.className = 'mh-shade'; shade.setAttribute('aria-hidden', 'true');
  el('scene-canvas')?.after(shade);

  const clock = document.createElement('div');
  clock.className = 'mh-clock';
  clock.innerHTML = '<div class="mh-time" id="mh-time" role="timer" aria-live="off"></div><div class="mh-day" id="mh-day"></div>'
    + `<button type="button" class="mh-sky" id="mh-sky">${svg(ICON.sun)}<span id="mh-sky-label"></span></button>`;
  ws.appendChild(clock);

  const now = document.createElement('div');
  now.className = 'mh-now';
  now.innerHTML = '<h2 class="mh-title" id="mh-title"></h2><div class="mh-meta" id="mh-meta"></div>'
    + `<div class="mh-ctl"><button type="button" id="mh-prev" aria-label="Previous">${svg(ICON.prev)}</button>`
    + `<button type="button" class="mh-play" id="mh-play" aria-label="Play">${PLAY}</button>`
    + `<button type="button" id="mh-next" aria-label="Next">${svg(ICON.next)}</button></div>`;
  center.querySelector('.welcome-actions')?.before(now);

  el('mh-prev').addEventListener('click', () => el('np-btn-prev')?.click());
  el('mh-play').addEventListener('click', () => el('np-btn-play')?.click());
  el('mh-next').addEventListener('click', () => el('np-btn-next')?.click());
  el('mh-sky').addEventListener('click', () => {
    const cur = store('bm_sky') || 'auto';
    app.setSky?.(ORDER[(ORDER.indexOf(cur) + 1) % ORDER.length]);
    tick();
  });
  window.addEventListener('bm-sky', () => tick());

  let last = { time: '', song: '', playing: null };
  const tick = () => {
    if (!isModern() || !ws.classList.contains('active')) return;
    const d = new Date();
    const t = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
    const held = store('bm_sky') || 'auto';
    const sky = held === 'auto' ? skyAt(d) : held;
    if (t !== last.time) { el('mh-time').textContent = t; last.time = t; }
    el('mh-day').textContent = d.toLocaleDateString(undefined, { weekday: 'long' }) + ' · ' + NOW_NAMES[sky];
    el('mh-sky-label').textContent = SKY_NAMES[held] || SKY_NAMES.auto;
    ws.classList.toggle('mh-poster', document.documentElement.getAttribute('data-theme') === 'modern' && store('bm_sky_look') === 'planes');
    // the song: what the music bar shows, while there is one
    const title = (el('np-title')?.textContent || '').trim();
    const has = !!(window.bmMusic?.currentPath && title);
    ws.classList.toggle('mh-has-song', has);
    if (has) {
      const artist = (el('np-artist')?.textContent || '').trim(), album = (el('np-format')?.textContent || '').trim();
      const song = title + '|' + artist;
      if (song !== last.song) { el('mh-title').textContent = title; el('mh-title').title = title; el('mh-meta').textContent = [artist, album].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join(' · '); last.song = song; }
      const playing = !!app.isPlaying;
      if (playing !== last.playing) { const b = el('mh-play'); b.innerHTML = playing ? PAUSE : PLAY; b.setAttribute('aria-label', playing ? 'Pause' : 'Play'); last.playing = playing; }
    }
  };
  tick();
  setInterval(tick, 1000);
}

// the same hours as scenes/sky.js skyAt, kept here so Home does not load the 3D code to name the time of day
function skyAt (date) {
  const h = date.getHours() + date.getMinutes() / 60;
  return h < 5.5 ? 'night' : h < 8.5 ? 'dawn' : h < 16 ? 'day' : h < 18.5 ? 'dusk' : 'night';
}

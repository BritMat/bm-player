/**
 * m-sound (v3.49.0, Sound lab): the sound modes, clear voice and night mode
 * on the phone, one sheet for the music and the videos, kept together
 * (m-player.js sound()). The music hears them through the engine, in Web
 * Audio as on the desktop, and a video through mpv's audio filter, made by the
 * same sound-chain.js the desktop gives its mpv, and let through by Java
 * only when it is made of that file's own filters (AfGuard.java).
 *
 * Slowed and Nightcore also play the music slower or faster, the pitch
 * following, as a record would. A video keeps its own speed: Slowed gives
 * it the reverb only, and Nightcore nothing.
 */
import { MODES, VOICES, lavfi } from './sound-chain.js';
import { player } from './m-player.js';
import { sheet, toast } from './m-ui.js';
import { parse as opraParse, search as opraSearch, curve as opraCurve } from './modules/opra-db.js';   // v3.66.0

// OPRA's database, read once (about 13 MB, fetched and kept by Java: LocalServer.opra)
let opraDb = null, opraLoading = null;
async function opra () {
  if (opraDb) return opraDb;
  if (!opraLoading) opraLoading = (async () => {
    const r = await fetch('/net/opra/database_v1.jsonl');
    if (!r.ok) throw new Error(r.status === 599 ? 'OPRA could not be reached' : 'OPRA answered ' + r.status);
    opraDb = opraParse(await r.text());
    return opraDb;
  })().finally(() => { opraLoading = null; });
  return opraLoading;
}
const esc = t => String(t || '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export const modeName = m => (MODES.find(x => x[0] === m) || MODES[0])[1];

/** What the sheet's row says: the mode, and clear voice and night mode when on. */
export function soundNote () {
  const s = player.sound();
  const vfx = VOICES.find(x => x[0] === s.voicefx && x[0] !== 'off');
  return [s.mode !== 'off' ? modeName(s.mode) : '', s.voice ? 'Clear voice' : '', s.night ? 'Night' : '', s.key ? 'Key ' + (s.key > 0 ? '+' : '') + s.key : '', vfx ? vfx[1] : ''].filter(Boolean).join(', ') || 'Normal';
}

/** mpv's audio filter for a video, from what is kept ('' for none). */
export function videoAf () {
  const s = player.sound();
  return lavfi({ mode: s.mode, voice: s.voice, night: s.night, key: s.key, voicefx: s.voicefx, headroom: s.headroom, crossfeed: s.crossfeed, hp: s.hp, peq: s.peq });   // v3.59.0: the key, the voice changer, headroom and crossfeed too (v3.66.0: and headphone correction, v3.68.0: and the parametric equaliser)
}

const chips = (key, list, cur) => `<div class="eq-presets snd-chips" role="group">${list.map(([k, l]) => `<button type="button" class="chip${k === cur ? ' on' : ''}" data-${key}="${k}" aria-pressed="${k === cur}">${l}</button>`).join('')}</div>`;

/** film: opened from the video player, where the speed is the video's own. */
export function soundSheet ({ film = false } = {}) {
  const cur = player.sound(), onOff = [['off', 'Off'], ['on', 'On']];
  const body = document.createElement('div');
  body.className = 'snd';
  body.innerHTML = '<div class="snd-h">Sound mode</div>' + chips('mode', MODES, cur.mode) +
    `<p class="snd-note">${film ? 'Slowed and Nightcore change the speed of music only. A video keeps its own speed (Slowed gives it the reverb).' : 'Slowed and Nightcore play songs slower or faster, lower or higher, as a record would.'}</p>` +
    '<div class="snd-h">Clear voice</div>' + chips('voice', onOff, cur.voice ? 'on' : 'off') +
    '<p class="snd-note">Brings the words forward over the music and the bangs, for films.</p>' +
    '<div class="snd-h">Night mode</div>' + chips('night', onOff, cur.night ? 'on' : 'off') +
    '<p class="snd-note">Quiet voices come up and loud bangs come down, for late at night.</p>' +
    // v3.59.0: the key, the speed kept, and a voice changer (sound-chain.js)
    `<div class="snd-h">Key <span class="snd-key-val" data-key-val>${cur.key > 0 ? '+' : ''}${cur.key}</span></div>` + chips('step', [['-1', 'Lower'], ['1', 'Higher'], ['0', 'As made']], '') +
    '<p class="snd-note">Higher or lower a semitone at a time, at the same speed.</p>' +
    '<div class="snd-h">Voice changer</div>' + chips('vfx', VOICES, cur.voicefx) +
    // v3.59.0: hi-fi
    '<div class="snd-h">No clipping</div>' + chips('headroom', onOff, player.hifiGet().headroom ? 'on' : 'off') +
    '<p class="snd-note">The sound lowered by as much as the equaliser lifts it, and a limiter that stops it going past full, the peaks between samples too.</p>' +
    '<div class="snd-h">Crossfeed</div>' + chips('crossfeed', onOff, player.hifiGet().crossfeed ? 'on' : 'off') +
    '<p class="snd-note">For headphones: the lows reach both ears, as from speakers.</p>' +
    (film ? '' : '<div class="snd-h">Pure</div>' + chips('pure', onOff, player.hifiGet().pure ? 'on' : 'off') +
    '<p class="snd-note">Songs go to Android at their own rate with nothing in the way: no equaliser, effects or visualiser.</p>') +
    // v3.66.0: headphone correction, as on the desktop: a curve from OPRA for each way out
    '<div class="snd-h">Headphone correction</div><div class="hp-cur" data-hp-cur></div>' +
    '<input type="search" class="hp-q" data-hp-q placeholder="Your headphones, by name" aria-label="Your headphones, by name" autocomplete="off">' +
    '<div class="hp-list" data-hp-list></div>' +
    '<p class="snd-note hp-opra"><img src="vendor/opra/opra-logo.png" alt="OPRA" width="64"> EQ curves from OPRA, an open database of headphone EQ, CC BY-SA 4.0: github.com/opra-project/OPRA. Kept for the way out it is chosen on.</p>' +
    // v3.68.0: the parametric equaliser, as on the desktop (modules/peq.js), a file loaded from the phone
    '<div class="peq" data-peq-box><div class="snd-h">Parametric equaliser</div>' +
    '<label class="peq-on"><input type="checkbox" data-peq-on> On <span class="snd-note" data-peq-name></span></label>' +
    '<canvas class="peq-curve" data-peq-curve aria-hidden="true"></canvas>' +
    '<label class="peq-pre">Preamp <input type="number" data-peq-gain min="-24" max="12" step="0.1" value="0" aria-label="The parametric equaliser\'s preamp, in decibels"> dB</label>' +
    '<div class="peq-bands" data-peq-bands></div>' +
    '<div class="peq-btns"><button type="button" class="chip" data-peq-add>Add a filter</button><button type="button" class="chip" data-peq-load>Load a file</button><button type="button" class="chip" data-peq-save>Save</button><button type="button" class="chip" data-peq-clear>Clear</button></div>' +
    '<p class="snd-note" data-peq-msg hidden></p>' +
    '<p class="snd-note">Filters at any frequency and width. AutoEq\'s ParametricEQ.txt and Equalizer APO files load as they are.</p>' +
    '<input type="file" accept=".txt,.cfg,text/plain" data-peq-file hidden></div>' +
    `<p class="snd-note snd-path" data-path>${player.signal()}</p>`;
  // every chip from what is kept, after each tap
  const mark = () => {
    const s = player.sound();
    for (const c of body.querySelectorAll('button.chip')) {
      const [key] = Object.keys(c.dataset);
      if (key === 'step' || c.closest('[data-peq-box]')) continue;   // v3.68.0: the parametric equaliser's buttons are its own
      const hf = player.hifiGet();
      const on = key === 'mode' ? c.dataset.mode === s.mode : key === 'vfx' ? c.dataset.vfx === s.voicefx : ['headroom', 'crossfeed', 'pure'].includes(key) ? (c.dataset[key] === 'on') === !!hf[key] : (c.dataset[key] === 'on') === !!s[key];
      c.classList.toggle('on', on); c.setAttribute('aria-pressed', String(on));
    }
  };
  body.addEventListener('click', e => {
    const b = e.target.closest('button.chip'); if (!b || b.closest('[data-peq-box]')) return;
    const [key] = Object.keys(b.dataset);
    const val = b.dataset[key];
    if (key === 'step') { const k = val === '0' ? 0 : player.sound().key + (+val); player.setSound({ key: k }); const v = body.querySelector('[data-key-val]'); if (v) { const n = player.sound().key; v.textContent = (n > 0 ? '+' : '') + n; } }
    else if (key === 'vfx') player.setSound({ voicefx: val });
    else if (['headroom', 'crossfeed', 'pure'].includes(key)) player.setHifi({ [key]: val === 'on' });
    else player.setSound(key === 'mode' ? { mode: val } : { [key]: val === 'on' });
    mark();
    setTimeout(() => { const p = body.querySelector('[data-path]'); if (p) p.textContent = player.signal(); }, 300);
  });
  // headphone correction: what is on now, a search, the headphones found, then a curve (v3.66.0)
  const hpCur = body.querySelector('[data-hp-cur]'), q = body.querySelector('[data-hp-q]'), list = body.querySelector('[data-hp-list]');
  const showCur = () => {
    const hp = player.hpNow(), where = player.outName() || 'The phone';
    hpCur.innerHTML = hp ? `<div class="hp-by">${esc(where)}: ${esc(hp.name)}, EQ by ${esc(hp.author)}${hp.details ? ' · ' + esc(hp.details) : ''}</div><button type="button" class="chip" data-hp-off>Off</button>`
      : `<p class="snd-note">None for ${esc(where.toLowerCase())}. Look for your headphones by name.</p>`;
  };
  showCur();
  let t = 0;
  q.addEventListener('input', () => {
    clearTimeout(t);
    t = setTimeout(async () => {
      const text = q.value.trim();
      if (text.length < 2) { list.innerHTML = ''; return; }
      if (!opraDb) list.innerHTML = '<p class="snd-note">Looking… (the first time, OPRA\'s database, about 13 MB, is fetched and kept)</p>';
      let found;
      try { found = opraSearch(await opra(), text); } catch (e) { list.innerHTML = '<p class="snd-note">' + esc(String(e.message || e)) + '.</p>'; return; }
      if (q.value.trim() !== text) return;
      list.innerHTML = found.length ? found.map(p => `<div class="hp-item"><div class="hp-name">${esc(p.vendor + ' ' + p.name)}</div>${p.eqs.map(e => `<button type="button" class="chip hp-eq" data-hp-eq="${esc(e.id)}">EQ by ${esc(e.author)}${e.details ? ' · ' + esc(e.details) : ''}</button>`).join('')}</div>`).join('')
        : '<p class="snd-note">No headphones by that name in OPRA.</p>';
    }, 300);
  });
  body.addEventListener('click', e => {
    const b = e.target.closest('[data-hp-eq],[data-hp-off]'); if (!b) return;
    e.stopPropagation();
    if (b.hasAttribute('data-hp-off')) player.setHp(null);
    else { const c = opraDb && opraCurve(opraDb, b.dataset.hpEq); if (!c) return; player.setHp(c); list.innerHTML = ''; q.value = ''; }
    showCur();
    setTimeout(() => { const p = body.querySelector('[data-path]'); if (p) p.textContent = player.signal(); }, 300);
  }, true);
  // v3.68.0: the parametric equaliser's part, the sound set again after each change
  import('./modules/peq.js').then(({ PEQ }) => {
    const peq = new PEQ({ apply: () => { player.setSound({}); const p = body.querySelector('[data-path]'); if (p) setTimeout(() => { p.textContent = player.signal(); }, 300); }, osd: t => toast(t),
      // v3.69.0: saved into Downloads, as the Tools tab saves (m-tools.js)
      save: async (name, text) => { const { saveToDownloads } = await import('./m-tools.js'); const r = await saveToDownloads(name, new TextEncoder().encode(text)); if (r?.error) toast('Not saved: ' + r.error); } });
    peq.wire(body.querySelector('[data-peq-box]'));
    body.__peq = peq;
  }).catch(e => console.warn('[sound] the parametric equaliser did not load:', e && e.message));
  sheet({ title: 'Sound', sub: film ? 'For this video and the music.' : 'For the music and the videos.', body, wide: true });
}

/**
 * m-games: the Games tab on the phone (v3.61.0), as the desktop has it
 * (src/js/dash/games.js), with no game inside the app:
 *
 *   Made for BM Player   five small games, each fetched the first time
 *   By other people      games under open licences, unchanged, with who
 *                        made them and their licence
 *   Game Boy Advance     your own .gba files, chosen with Android's picker,
 *                        played by mGBA, fetched the first time
 *   Your own             a folder of HTML games you choose
 *
 * A game plays in a window of its own (GameActivity.java) with no way to
 * the app and none to the internet. Games made for a keyboard get buttons
 * on the screen: the arrows and the keys they need. Android's side is
 * Games.java; its news comes as 'games' events: { e: 'got', id, error }
 * once a game has been fetched, { e: 'changed' } after the pickers.
 */
import { call, on } from './m-android.js';
import { $, esc, sheet, toast } from './m-ui.js';
import { ICONS } from './icons.js';

const size = n => n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB';
const DOMAIN = '.appassets.androidplatform.net';
/** The buttons a game made for a keyboard needs on a phone (GameActivity.GamePad). */
const PADS = { trail: 'arrows+space:Pause', bricks: 'space:Send' };
const tint = s => { let h = 5381; for (let i = 0; i < s.length; i++) h = (h * 33) ^ s.charCodeAt(i); return `hsl(${Math.abs(h) % 360} 32% 30%)`; };
const initials = s => (String(s || '').replace(/[^\p{L}\p{N} ]/gu, ' ').trim().split(/\s+/).slice(0, 2).map(w => [...w][0] || '').join('') || '?').toUpperCase();

const g = { st: null, busy: new Set(), wanted: null, ready: false };

function hex (name, fallback) {
  try {
    const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    if (/^#[0-9a-f]{6}$/i.test(v)) return v.toLowerCase();
  } catch (_) {}
  return fallback;
}
/** The theme's colours, for a game of ours and the GBA player. */
const colours = () => new URLSearchParams({ bg: hex('--bg', '#0b0f1a'), fg: hex('--text', '#e8ecf5'), mu: hex('--text-muted', '#8a93a8'), ac: hex('--accent', '#6c8cff'), pn: hex('--surface', '#151b2b') }).toString();

export function initGames () {
  const list = $('gm-list');
  list.addEventListener('click', e => {
    const b = e.target.closest('[data-act]'); if (!b || b.disabled) return;
    const f = ACT[b.dataset.act]; if (f) f(b.dataset.id || '');
  });
  on('games', d => {
    if (d.e === 'got') {
      g.busy.delete(d.id);
      if (d.error) toast((d.id === 'core' ? 'The GBA player' : 'That game') + ' could not be fetched: ' + d.error, 5000);
      refresh();
      const w = g.wanted; g.wanted = null;
      if (!d.error && w && (w.id === d.id || (d.id === 'core' && w.kind === 'gba'))) play(w);
      return;
    }
    if (d.e === 'changed') { if (d.added === 0) toast('Only .gba files can be added.', 2600); refresh(); }
  });
}

/** The tab is shown: the list as Android has it now. */
export function loadGames () { refresh(); }

function refresh () {
  try { g.st = JSON.parse(call('gamesState') || 'null'); } catch (_) { g.st = null; }
  draw();
}

function row ({ id, name, sub, note, act, actLabel, x, xLabel, busy, missing }) {
  return `<div class="gm-row${missing ? ' gm-missing' : ''}">`
    + `<button type="button" class="gm-main" data-act="${act}" data-id="${esc(id)}"${busy ? ' disabled' : ''}>`
    + `<span class="gm-art" style="background:${tint(name)}" aria-hidden="true">${esc(initials(name))}</span>`
    + `<span class="gm-txt"><span class="t1">${esc(name)}</span><span class="t2">${esc(sub || '')}</span>${note ? `<span class="gm-note">${esc(note)}</span>` : ''}</span>`
    + `<span class="gm-go">${busy ? '<span class="m-spin gm-spin"></span>' : esc(actLabel)}</span></button>`
    + (x ? `<button type="button" class="more gm-x" data-act="${x}" data-id="${esc(id)}" aria-label="${esc(xLabel)}">${ICONS.x || '×'}</button>` : '')
    + '</div>';
}

function draw () {
  const s = g.st, list = $('gm-list');
  if (!list) return;
  if (!s || !Array.isArray(s.builtin)) {
    list.innerHTML = '<div class="m-empty"><p>The games could not be listed on this phone.</p></div>';
    return;
  }
  const fetched = x => row({ id: x.id, name: x.name, sub: x.blurb, act: 'play', actLabel: x.installed ? 'Play' : 'Get',
    note: g.busy.has(x.id) || x.busy ? 'Getting it…' : (x.by ? `by ${x.by}, ${x.licence}` : '') + (x.installed ? '' : (x.by ? ', ' : '') + size(x.size + (x.extra || 0))),
    busy: g.busy.has(x.id) || x.busy, x: x.installed ? 'remove' : '', xLabel: 'Remove ' + x.name + ' from this phone' });
  const core = s.core || {};
  const coreNote = core.installed ? `Played with ${core.name} ${core.version}, which is on this phone.`
    : `Played with ${core.name || 'mGBA'} ${core.version || ''} (${size(core.size || 0)}), fetched the first time you play.`;
  const roms = (s.roms || []).map(r => row({ id: r.id, name: r.name, sub: 'Your file', act: 'rom', actLabel: 'Play',
    note: g.busy.has('core') && g.wanted?.id === r.id ? 'Getting the player…' : '', busy: g.busy.has('core') && g.wanted?.id === r.id, x: 'unlist', xLabel: 'Take ' + r.name + ' out of the list. The file stays.' })).join('');
  const mine = (s.mine || []).map(m => row({ id: m.id, name: m.name, sub: m.entry === 'index.html' ? 'A folder with an index.html' : m.entry, act: 'mine', actLabel: 'Play' })).join('');
  list.innerHTML =
    `<h2 class="st-h gm-h">Made for BM Player</h2><div class="gm-sec">${s.builtin.map(fetched).join('')}</div>`
    + `<p class="gm-foot">Each is fetched the first time you get it and kept on this phone. A game plays in a window of its own, with no way to the app or the internet.</p>`
    + `<h2 class="st-h gm-h">By other people</h2><div class="gm-sec">${(s.open || []).map(fetched).join('')}</div>`
    + `<p class="gm-foot">Unchanged, each with its licence. Frank Force's LittleJS Arcade (MIT), with Box2D (zlib) for pool and mini golf.</p>`
    + `<h2 class="st-h gm-h">Game Boy Advance</h2><div class="gm-sec">${roms}</div>`
    + `<p class="gm-foot">${esc(coreNote)} Only your own game files: none come with the app. On the screen: the arrows, A and B, L and R, Start and Select.</p>`
    + `<div class="gm-btns"><button type="button" class="st-btn" data-act="addroms">Add GBA games</button>${core.installed ? '<button type="button" class="st-btn" data-act="uncore">Remove the player</button>' : ''}</div>`
    + `<h2 class="st-h gm-h">Your own</h2><div class="gm-sec">${mine}</div>`
    + `<p class="gm-foot">${s.folder ? (mine ? esc(s.folder) : 'No games found in ' + esc(s.folder) + '. A game is a folder with an index.html inside, or an .html file.') : 'Choose a folder of HTML games. Each folder in it with an index.html is a game, and so is each .html file.'}</p>`
    + `<div class="gm-btns"><button type="button" class="st-btn" data-act="folder">${s.folder ? 'Change folder' : 'Choose folder'}</button>${s.folder ? '<button type="button" class="st-btn" data-act="unfolder">Forget folder</button>' : ''}</div>`
    + '<div class="st-foot"></div>';
}

/** In its own window, with the buttons it needs. */
function play (w) {
  const s = g.st || {};
  if (w.kind === 'gba') {
    call('gameOpen', `https://gba${DOMAIN}/index.html?rom=${w.id}&${colours()}`, w.name, 'gba', hex('--bg', '#000000'));
    return;
  }
  const x = (s.builtin || []).concat(s.open || []).find(y => y.id === w.id); if (!x) return;
  // one of ours takes the theme's colours; a game by someone else is opened as its author made it
  const url = x.by ? `https://b-${x.id}${DOMAIN}/${x.entry}${x.query ? '?' + x.query : ''}` : `https://b-${x.id}${DOMAIN}/index.html?${colours()}`;
  call('gameOpen', url, x.name, PADS[x.id] || '', x.by ? '#000000' : hex('--bg', '#000000'));
}

const ACT = {
  play (id) {
    const s = g.st || {}, x = (s.builtin || []).concat(s.open || []).find(y => y.id === id); if (!x) return;
    if (x.installed) { play({ kind: 'game', id, name: x.name }); return; }
    if (g.busy.has(id)) return;
    g.busy.add(id); g.wanted = { kind: 'game', id, name: x.name };
    call('gamesGet', id);
    draw();
  },
  remove (id) {
    const s = g.st || {}, x = (s.builtin || []).concat(s.open || []).find(y => y.id === id);
    sheet({ title: x?.name || 'Remove', sub: 'Remove it from this phone? It can be fetched again any time. Its saves stay.', items: [
      { icon: 'trash', label: 'Remove', action: () => { call('gamesRemove', id); refresh(); } },
    ] });
  },
  rom (id) {
    const r = (g.st?.roms || []).find(x => x.id === id); if (!r) return;
    if (g.st?.core?.installed) { play({ kind: 'gba', id, name: r.name }); return; }
    if (g.busy.has('core')) return;
    g.busy.add('core'); g.wanted = { kind: 'gba', id, name: r.name };
    call('gamesGet', 'core');
    draw();
  },
  unlist (id) { call('gamesRemoveRom', id); refresh(); },
  mine (id) {
    const m = (g.st?.mine || []).find(x => x.id === id); if (!m) return;
    call('gameOpen', `https://u-${id}${DOMAIN}/${m.entry.split('/').map(encodeURIComponent).join('/')}`, m.name, '', '#000000');
  },
  addroms () { call('gamesAddRoms'); },
  uncore () { call('gamesRemove', 'core'); refresh(); },
  folder () { call('gamesPickFolder'); },
  unfolder () { call('gamesClearFolder'); refresh(); },
};

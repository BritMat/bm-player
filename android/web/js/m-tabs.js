/**
 * m-tabs: which tabs the bottom bar shows, and the bar itself when they do
 * not all fit (v3.69.0).
 *
 * Home and Settings are always there. Music, Videos, Photos, Games, Tools
 * and TV can each be switched off in Settings, Tabs. TV is off until it is
 * switched on: most people have no TV playlist.
 *
 * With six tabs or fewer the bar is as it was, every tab with its name.
 * With more, it is compact: each tab an icon, the name only under the one
 * open, and the bar slides sideways under the finger, faded at an edge
 * where more tabs wait past it. The tab opened is brought into view.
 */
import { $ } from './m-ui.js';

const KEY = 'bm_m_tabs';
export const TABS = [
  { id: 'home', name: 'Home', fixed: true },
  { id: 'music', name: 'Music' },
  { id: 'videos', name: 'Videos' },
  { id: 'photos', name: 'Photos' },
  { id: 'tv', name: 'TV', off: true, note: 'Live channels from an M3U playlist, with a TV guide.' },
  { id: 'games', name: 'Games' },
  { id: 'tools', name: 'Tools', note: 'Small tools for pictures, PDFs, files, text, colours and numbers.' },
  { id: 'settings', name: 'Settings', fixed: true },
];
const COMPACT_OVER = 6;

let chosen = {};
try { chosen = JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch (_) { chosen = {}; }

/** Whether a tab is on the bar. */
export const tabOn = id => { const t = TABS.find(x => x.id === id); if (!t) return false; if (t.fixed) return true; return id in chosen ? !!chosen[id] : !t.off; };

let onHidden = () => {};
/** Switches a tab on or off, and kept. Switching off the tab that is open goes Home. */
export function setTab (id, on) {
  const t = TABS.find(x => x.id === id); if (!t || t.fixed) return;
  chosen[id] = !!on;
  try { localStorage.setItem(KEY, JSON.stringify(chosen)); } catch (_) {}
  apply();
  if (!on) onHidden(id);
}

/** The bar as the choices say: the tabs shown, and compact when there are many. */
export function apply () {
  const nav = $('nav'); if (!nav) return;
  let n = 0;
  for (const b of nav.querySelectorAll('button[data-tab]')) { const on = tabOn(b.dataset.tab); b.hidden = !on; if (on) n++; }
  nav.classList.toggle('compact', n > COMPACT_OVER);
  nav.dataset.count = String(n);
  edges();
  reveal();
}

/** The faded edges: only where more tabs wait past the edge. */
function edges () {
  const nav = $('nav'); if (!nav) return;
  const more = nav.scrollWidth - nav.clientWidth;
  nav.classList.toggle('more-l', more > 2 && nav.scrollLeft > 2);
  nav.classList.toggle('more-r', more > 2 && nav.scrollLeft < more - 2);
}

/** The open tab brought into view, centred where it can be. */
export function reveal () {
  const nav = $('nav'), b = nav?.querySelector('button.on'); if (!b || !nav.classList.contains('compact')) return;
  const want = b.offsetLeft + b.offsetWidth / 2 - nav.clientWidth / 2;
  nav.scrollTo({ left: Math.max(0, want), behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
}

/** Settings, Tabs: a switch for each tab that can be switched off. */
function drawSettings (box) {
  box.innerHTML = '';
  for (const t of TABS) {
    if (t.fixed) continue;
    const row = document.createElement('label'); row.className = 'st-row st-switch';
    const txt = document.createElement('span'); txt.className = 'st-text';
    const l = document.createElement('span'); l.className = 'st-label'; l.textContent = t.name;
    txt.append(l);
    if (t.note) { const n = document.createElement('span'); n.className = 'st-note'; n.textContent = t.note; txt.append(n); }
    const c = document.createElement('input'); c.type = 'checkbox'; c.dataset.tabSwitch = t.id; c.checked = tabOn(t.id);
    c.addEventListener('change', () => setTab(t.id, c.checked));
    row.append(txt, c); box.append(row);
  }
}

export function initTabs ({ hidden } = {}) {
  if (hidden) onHidden = hidden;
  const nav = $('nav');
  nav?.addEventListener('scroll', edges, { passive: true });
  window.addEventListener('resize', () => { edges(); reveal(); });
  const box = $('st-tabs'); if (box) drawSettings(box);
  apply();
}

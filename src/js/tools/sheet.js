/**
 * A tool opened where its files are (v3.68.0). The PDF tab's PDF tools and
 * the Images tab's Edit menu open a tool of the Tools tab in a sheet at the
 * side, with the file already in it: the PDF that is open, the picture that
 * is shown, or the pictures of the folder. The tool is the Tools tab's own
 * (the same code, the same panel), so it works and looks the same in both
 * places, and the Tools tab still has every one.
 *
 *   menu(button, items)        a short list under a button: [{ id, files }],
 *                              files() giving what the tool starts with, and
 *                              { heading } between them
 *   openSheet(id, files, o)    the tool in the sheet, resolving once it is open
 *   PathFile                   a file on disk, read only when a tool needs it
 */
import { GROUPS, TOOLS } from './catalogue.js';
import { h } from './ui.js';
import { fileURL } from '../util.js';
import { setIcon } from '../icons.js';

/**
 * A file on disk the way the tools take one: a name, a size, a type, its
 * bytes when asked for (arrayBuffer, blob, text), and its place on disk
 * (path, which ctx.pathOf gives the media tools). A folder of pictures is
 * many of these, and none is read until its turn, so a big folder does not
 * fill the memory.
 */
const TYPES = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', bmp: 'image/bmp', avif: 'image/avif', tif: 'image/tiff', tiff: 'image/tiff', pdf: 'application/pdf' };
export class PathFile {
  constructor (path, size = 0, name) {
    this.path = String(path);
    this.name = name || this.path.split(/[\\/]/).pop();
    this.size = +size || 0;
    this.type = TYPES[(this.name.split('.').pop() || '').toLowerCase()] || '';
  }
  async arrayBuffer () {
    const r = await fetch(fileURL(this.path));
    if (!r.ok) throw new Error(this.name + ' could not be read');
    const b = await r.arrayBuffer();
    this.size = b.byteLength;
    return b;
  }
  async blob () { return new Blob([await this.arrayBuffer()], { type: this.type }); }
  async text () { return new TextDecoder().decode(await this.arrayBuffer()); }
}

/** Bytes as a file the tools take, for a document only in memory (the PDF tab's edits). */
export const memFile = (bytes, name, type = 'application/pdf') => new File([bytes], name, { type });

let api = null, osd = null, openFile = null;
/** What the sheet's tools are given: set once by the app (parts.js). */
export function setup (o = {}) { api = o.api || null; osd = o.osd || null; openFile = o.openFile || null; }

// Without setup(), the page's own: window.api, and the player's message and Play (window.bmApp).
const ctx = () => {
  const a = api || (typeof window !== 'undefined' ? window.api : null) || null;
  return {
    api: a,
    osd: (t, ms) => (osd || ((x, y) => window.bmApp?.showOSD?.(x, y)))(t, ms),
    pathOf: f => { if (f instanceof PathFile) return f.path; try { return a?.files?.pathOf?.(f) || ''; } catch (_) { return ''; } },
    openFile: p => (openFile || (q => { window.bmApp?.switchDest?.('video'); window.bmApp?.playMedia?.([q]); }))(p),
    inApp: !!a?.tools,
  };
};

let sheet = null, parts = null, current = null, lastFocus = null;
function build () {
  if (sheet) return sheet;
  const close = h('button', { type: 'button', class: 'tl-sheet-x', 'aria-label': 'Close the tool (Esc)', title: 'Close (Esc)', onclick: () => closeSheet() });
  const title = h('h3', { class: 'tl-sheet-title' }), sub = h('p', { class: 'tl-sheet-sub' });
  const body = h('div', { class: 'tools-panel tl-sheet-panel' });
  const box = h('div', { class: 'tl-sheet-box', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'tl-sheet-title' },
    h('div', { class: 'tl-sheet-head' }, h('div', { class: 'tl-sheet-t' }, title, sub), close),
    h('div', { class: 'tl-sheet-scroll' }, body),
    h('p', { class: 'tl-sheet-foot', text: 'Every tool is also in the Tools tab.' }));
  title.id = 'tl-sheet-title';
  try { setIcon(close, 'close'); } catch (_) { close.textContent = '✕'; }
  sheet = h('div', { class: 'tl-sheet', hidden: true }, h('div', { class: 'tl-sheet-back', onclick: () => closeSheet() }), box);
  // kept beside it, not as its properties: an element's own title is the text of its tooltip
  parts = { body, title, sub, box };
  // A file dropped anywhere on the sheet goes to the tool's drop zone, not to the player.
  sheet.addEventListener('dragover', e => { if (body.querySelector('.tl-drop')) { e.preventDefault(); e.stopPropagation(); } });
  sheet.addEventListener('drop', e => {
    const zone = body.querySelector('.tl-drop');
    e.stopPropagation();
    if (!zone || e.target.closest('.tl-drop')) return;
    e.preventDefault(); e.__bmHandled = true; zone.take?.(e.dataTransfer?.files);
  });
  // Keys stay in the sheet: the picture viewer under it, and the player's own keys, do not see them.
  sheet.addEventListener('keydown', e => {
    if (e.key === 'Escape') { e.preventDefault(); closeSheet(); }
    else if (e.key === 'Tab') {
      const f = [...box.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')].filter(x => !x.disabled && !x.hidden && x.offsetParent !== null);
      if (f.length && e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
      else if (f.length && !e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
    }
    e.stopPropagation();
  });
  document.body.append(sheet);
  return sheet;
}

/** Whether a tool sheet is open (the picture viewer leaves its keys alone then). */
export const isOpen = () => !!sheet && !sheet.hidden;

/**
 * Opens tool id in the sheet with files in it (none: the tool asks for
 * them as usual). Resolves to the sheet's panel, or null if the tool cannot
 * open here.
 */
export async function openSheet (id, files = [], o = {}) {
  const t = TOOLS.find(x => x.id === id), c = ctx();
  if (!t || (t.app && !c.inApp)) return null;
  const s = build(), P = parts;
  stopCurrent();
  P.title.textContent = o.title || t.name;
  P.sub.textContent = o.sub || t.blurb;
  P.body.innerHTML = '';
  if (s.hidden) lastFocus = document.activeElement;
  s.hidden = false;
  requestAnimationFrame(() => s.classList.add('open'));
  current = { id, stop: null };
  try {
    const mod = await GROUPS.find(g => g.id === t.group).mod();
    if (current?.id !== id) return null;
    const stop = await mod[id](P.body, c);
    current.stop = typeof stop === 'function' ? stop : null;
    const list = (files || []).filter(Boolean);
    const zone = P.body.querySelector('.tl-drop');
    if (list.length && zone?.take) zone.take(list);
  } catch (e) {
    console.error('[BM Player] the tool could not open:', e);
    P.body.append(h('p', { class: 'tl-status bad', text: 'This tool could not open: ' + (e.message || e) }));
  }
  (P.body.querySelector('input:not([type=file]), textarea, select, button:not(.tl-sheet-x)') || P.box.querySelector('.tl-sheet-x'))?.focus({ preventScroll: true });
  return P.body;
}

function stopCurrent () { try { current?.stop?.(); } catch (_) {} current = null; }

export function closeSheet () {
  if (!sheet || sheet.hidden) return;
  stopCurrent();
  sheet.classList.remove('open');
  sheet.hidden = true;
  parts.body.innerHTML = '';
  try { lastFocus?.focus?.({ preventScroll: true }); } catch (_) {}
  lastFocus = null;
}

/**
 * A short list of tools under a button, each opening in the sheet. items:
 * [{ id, label, note, files }]: label and note in place of the tool's own
 * name and blurb, files() what the tool starts with (a promise is fine).
 * A second press closes it, and so do Escape and a press elsewhere.
 */
let openMenu = null;
export function menu (button, items) {
  if (openMenu) { const was = openMenu.button; closeMenu(); if (was === button) return; }
  const c = ctx();
  items = items.map(it => ({ ...it }));
  const list = items.filter(it => it.heading || (it.t = TOOLS.find(x => x.id === it.id)) && (!it.t.app || c.inApp))
    .filter((it, i, all) => !it.heading || (all[i + 1] && !all[i + 1].heading));   // no heading over nothing
  const m = h('div', { class: 'tl-menu', role: 'menu', 'aria-label': button.getAttribute('aria-label') || button.textContent.trim() || 'Tools' },
    list.map(it => it.heading ? h('p', { class: 'tl-menu-h', role: 'presentation', text: it.heading }) : h('button', {
      type: 'button', class: 'tl-menu-it', role: 'menuitem', 'data-tool': it.id,
      onclick: async () => { closeMenu(); let files = []; try { files = (await it.files?.()) || []; } catch (e) { osd?.(e.message || String(e)); } openSheet(it.id, files, { title: it.label, sub: it.note }); },
    }, h('span', { class: 'tl-menu-name', text: it.label || it.t.name }), h('span', { class: 'tl-menu-sub', text: it.note || it.t.blurb }))));
  document.body.append(m);
  const r = button.getBoundingClientRect(), w = Math.min(340, window.innerWidth - 16);
  m.style.width = w + 'px';
  m.style.left = Math.max(8, Math.min(r.left, window.innerWidth - w - 8)) + 'px';
  const below = window.innerHeight - r.bottom - 8, above = r.top - 8;
  if (below >= Math.min(m.offsetHeight, 320) || below >= above) { m.style.top = (r.bottom + 6) + 'px'; m.style.maxHeight = below + 'px'; }
  else { m.style.bottom = (window.innerHeight - r.top + 6) + 'px'; m.style.maxHeight = above + 'px'; }
  button.setAttribute('aria-expanded', 'true');
  const away = e => { if (!m.contains(e.target) && e.target !== button && !button.contains(e.target)) closeMenu(); };
  const keys = e => {
    const its = [...m.querySelectorAll('.tl-menu-it')], i = its.indexOf(document.activeElement);
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeMenu(); button.focus(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); e.stopPropagation(); its[(i + 1) % its.length]?.focus(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); e.stopPropagation(); its[(i - 1 + its.length) % its.length]?.focus(); }
  };
  setTimeout(() => document.addEventListener('mousedown', away, true), 0);
  m.addEventListener('keydown', keys);
  openMenu = { m, button, away };
  m.querySelector('.tl-menu-it')?.focus({ preventScroll: true });
}
export function closeMenu () {
  if (!openMenu) return;
  document.removeEventListener('mousedown', openMenu.away, true);
  openMenu.button.setAttribute('aria-expanded', 'false');
  openMenu.m.remove();
  openMenu = null;
}

/**
 * The playlist panel (v3.71.0): mpv's own list of what plays next, rebuilt.
 *
 * Drag a file to another place (or Alt and the up and down arrows), play a
 * whole folder in order, save the list as an .m3u and open one, take files
 * out, and clear it. The list is mpv's: the panel shows it and changes it
 * with mpv's commands, so what mpv plays next is what the panel says.
 *
 * Its methods are BMPlayer's own: app.js copies them onto the player (mixin.js).
 */
import { el, escapeHtml, pickFolder } from '../util.js';
import { ICONS } from '../icons.js';

const nameOf = p => String(p || '').split(/[\\/]/).pop() || String(p || '');
/** mpv's playlist-move puts an entry in front of another: the target for an entry to end at index `to`. */
export const moveTarget = (from, to) => (to > from ? to + 1 : to);

export default class PlaylistFeature {
  wirePlaylistPanel () {
    const later = () => setTimeout(() => this.renderPlaylistPanel(), 250);
    el('pl-add')?.addEventListener('click', async () => { await this.openDialog(true); later(); });
    el('pl-folder')?.addEventListener('click', () => this.playFolder());
    el('pl-load')?.addEventListener('click', () => this.importM3u());
    el('pl-save')?.addEventListener('click', () => this.exportM3u());
    el('pl-clear')?.addEventListener('click', () => { this.api?.mpv.cmd('playlist-clear'); later(); });
    const list = el('pl-list');
    if (!list) return;
    list.addEventListener('click', e => {
      const row = e.target.closest('.pl-item');
      if (!row) return;
      const i = +row.dataset.idx;
      if (e.target.closest('.pl-item-rm')) { e.stopPropagation(); this.api?.mpv.cmd('playlist-remove', i); later(); return; }
      this.api?.mpv.cmd('set_property', 'playlist-pos', i);
    });
    list.addEventListener('keydown', e => {
      const row = e.target.closest?.('.pl-item');
      if (!row) return;
      const i = +row.dataset.idx, n = list.querySelectorAll('.pl-item').length;
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); this.api?.mpv.cmd('set_property', 'playlist-pos', i); }
      else if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); this._plFocus = Math.min(i, n - 2); this.api?.mpv.cmd('playlist-remove', i); later(); }
      else if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
        e.preventDefault();
        const to = i + (e.key === 'ArrowUp' ? -1 : 1);
        if (to >= 0 && to < n) this.playlistMove(i, to);
      } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        e.preventDefault();
        list.querySelectorAll('.pl-item')[Math.max(0, Math.min(n - 1, i + (e.key === 'ArrowUp' ? -1 : 1)))]?.focus();
      }
    });
    // drag to another place: a line shows where it will go
    let from = -1;
    const clear = () => list.querySelectorAll('.drop-before, .drop-after').forEach(r => r.classList.remove('drop-before', 'drop-after'));
    const where = e => {
      const row = e.target.closest('.pl-item');
      if (!row) return null;
      const r = row.getBoundingClientRect(), after = e.clientY > r.top + r.height / 2;
      return { row, after, to: +row.dataset.idx + (after ? 1 : 0) };
    };
    list.addEventListener('dragstart', e => {
      const row = e.target.closest('.pl-item');
      if (!row) return;
      from = +row.dataset.idx;
      row.classList.add('dragging');
      e.dataTransfer.effectAllowed = 'move';
      try { e.dataTransfer.setData('text/plain', String(from)); } catch (_) {}
    });
    list.addEventListener('dragover', e => {
      if (from < 0) return;
      const w = where(e);
      if (!w) return;
      e.preventDefault();
      clear();
      w.row.classList.add(w.after ? 'drop-after' : 'drop-before');
    });
    list.addEventListener('dragleave', e => { if (!list.contains(e.relatedTarget)) clear(); });
    list.addEventListener('drop', e => {
      const w = where(e);
      clear();
      if (from < 0 || !w) return;
      e.preventDefault();
      // the place among the others once it has left its own
      const to = w.to > from ? w.to - 1 : w.to;
      if (to !== from) this.playlistMove(from, to);
      from = -1;
    });
    list.addEventListener('dragend', () => { from = -1; clear(); list.querySelectorAll('.dragging').forEach(r => r.classList.remove('dragging')); });
    // mpv's list changed (a file ended, one was added): drawn again while the panel is open
    this.api?.mpv.onProp?.(p => {
      if (!p || (p.name !== 'playlist-count' && p.name !== 'playlist-pos')) return;
      if (!el('panel-playlist')?.classList.contains('open')) return;
      clearTimeout(this._plT);
      this._plT = setTimeout(() => this.renderPlaylistPanel(), 120);
    });
  }

  /** Moves the file at index from so that it ends at index to, and keeps it in focus. */
  async playlistMove (from, to) {
    this._plFocus = to;
    await this.api?.mpv.cmd('playlist-move', from, moveTarget(from, to));
    this.renderPlaylistPanel();
  }

  async renderPlaylistPanel () {
    const list = el('pl-list');
    if (!list) return;
    let pl = [];
    try { pl = await this.api?.mpv.getPlaylist?.(); } catch (_) {}
    if (!Array.isArray(pl)) pl = [];
    const count = el('pl-count');
    if (count) count.textContent = pl.length ? `${pl.length} ${pl.length === 1 ? 'file' : 'files'}` : '';
    el('pl-save')?.toggleAttribute('disabled', !pl.length);
    el('pl-clear')?.toggleAttribute('disabled', pl.length < 2);
    if (!pl.length) { list.innerHTML = '<p class="pl-empty">Nothing here yet. Add files, or a folder to play from start to end.</p>'; return; }
    const focus = this._plFocus ?? (list.contains(document.activeElement) ? +document.activeElement.dataset?.idx : null);
    this._plFocus = null;
    list.innerHTML = pl.map((item, i) => {
      const name = item.title || nameOf(item.filename);
      return `<div class="pl-item${item.current ? ' playing' : ''}" data-idx="${i}" draggable="true" tabindex="0" role="listitem" title="${escapeHtml(item.filename || '')}"${item.current ? ' aria-current="true"' : ''}>`
        + `<span class="pl-grip" aria-hidden="true"></span><span class="pl-item-idx">${i + 1}</span><span class="pl-item-name">${escapeHtml(name)}</span>`
        + `<button type="button" class="pl-item-rm" aria-label="Take ${escapeHtml(name)} out of the playlist" title="Take out">${ICONS.x}</button></div>`;
    }).join('');
    if (Number.isFinite(focus) && focus >= 0) list.querySelectorAll('.pl-item')[Math.min(focus, pl.length - 1)]?.focus({ preventScroll: false });
    else list.querySelector('.pl-item.playing')?.scrollIntoView({ block: 'nearest' });
  }

  /**
   * Plays every video and song in a folder and the folders in it, in order (2 before 10). With
   * something playing they are added after it, and otherwise the first starts.
   */
  async playFolder (dir) {
    dir = dir || await pickFolder(this.api);
    if (!dir) return;
    let files = [];
    try { files = await this.api?.films?.folder?.(dir); } catch (_) {}
    if (!Array.isArray(files) || !files.length) { this.showOSD?.('No videos or songs in that folder', 2600); return; }
    if (this.isPlaying && this._currentFilePath) {
      for (const f of files) await this.api?.mpv.append(f);
      this.showOSD?.(`${files.length} ${files.length === 1 ? 'file' : 'files'} added to the playlist`, 2400);
      this.renderPlaylistPanel();
    } else {
      this.playMedia(files);
      this.showOSD?.(`Playing ${files.length} ${files.length === 1 ? 'file' : 'files'} from ${nameOf(dir)}`, 2400);
    }
  }
}


#!/usr/bin/env node
/**
 * BM Player — modules smoke test
 *
 * src/js/modules/ is ~1,500 lines across nine files that no test had ever
 * executed. These are the modules that own persisted user data — bookmarks,
 * history, settings — so a bug here quietly loses or corrupts something the
 * user cares about, rather than throwing somewhere anyone would notice.
 *
 * Run with: npm run test:modules
 */

import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { JSDOM } from 'jsdom';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const results = [];
const pass = n => { results.push(true); console.log('  \x1b[32m✓\x1b[0m ' + n); };
const fail = (n, e) => {
  results.push(false);
  console.log('  \x1b[31m✗\x1b[0m ' + n);
  if (e) console.log('      ' + String(e.stack || e.message || e).split('\n').slice(0, 3).join('\n      '));
};
const step = async (n, fn) => { try { await fn(); pass(n); } catch (e) { fail(n, e); } };
const load = rel => import(pathToFileURL(path.join(ROOT, rel)).href);

/* ── minimal browser surface: these modules persist to localStorage ── */
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://bm.local/' });
const store = new Map();
const ls = {
  getItem: k => (store.has(String(k)) ? store.get(String(k)) : null),
  setItem: (k, v) => store.set(String(k), String(v)),
  removeItem: k => store.delete(String(k)),
  clear: () => store.clear(),
  key: i => [...store.keys()][i] ?? null,
  get length() { return store.size; },
};
Object.defineProperty(dom.window, 'localStorage', { value: ls, configurable: true });
for (const k of ['window', 'document', 'Event', 'CustomEvent']) {
  try { globalThis[k] = dom.window[k]; }
  catch { Object.defineProperty(globalThis, k, { value: dom.window[k], configurable: true, writable: true }); }
}
globalThis.localStorage = ls;
globalThis.fetch = async () => ({ ok: false, status: 404, text: async () => '' });

async function main() {
  console.log('\nBM Player — modules smoke test\n');

  /* ── bookmarks ────────────────────────────────────────────────── */
  const { bookmarks } = await load('src/js/modules/bookmarks.js');
  const FILE = 'C:\\Users\\b\\Videos\\Rock & Roll <live>.mkv';

  await step('bookmarks add/list round-trips a hostile path', () => {
    bookmarks.clearForFile(FILE);
    bookmarks.add(FILE, 42.5, 'Chapter one');
    const list = bookmarks.list(FILE);
    if (list.length !== 1) throw new Error('expected 1, got ' + list.length);
    if (Math.abs(list[0].t - 42.5) > 0.001) throw new Error('time not preserved: ' + list[0].t);
  });

  await step('bookmarks dedupe positions within a second', () => {
    bookmarks.clearForFile(FILE);
    bookmarks.add(FILE, 42.5, 'first');
    bookmarks.add(FILE, 42.9, 'near-duplicate');
    if (bookmarks.list(FILE).length !== 1) throw new Error('dedupe window not applied');
  });

  await step('bookmarks persist across a module reload', async () => {
    const fresh = await import(pathToFileURL(path.join(ROOT, 'src/js/modules/bookmarks.js')).href + '?reload=1');
    if (!fresh.bookmarks.list(FILE).length) throw new Error('nothing was written to localStorage');
  });

  await step('bookmarks remove by timestamp, then clear', () => {
    // remove() is keyed on time, not an id — the panel passes row.dataset.t.
    bookmarks.clearForFile(FILE);
    bookmarks.add(FILE, 10, 'a');
    bookmarks.add(FILE, 90, 'b');
    if (!bookmarks.remove(FILE, 10)) throw new Error('remove returned false for a real timestamp');
    if (bookmarks.list(FILE).length !== 1) throw new Error('remove did not take');
    if (bookmarks.remove(FILE, 999)) throw new Error('remove claimed success for a timestamp that does not exist');
    bookmarks.clearForFile(FILE);
    if (bookmarks.list(FILE).length) throw new Error('clearForFile left entries');
  });

  await step('bookmarks export/import round-trips', () => {
    bookmarks.clearForFile(FILE);
    bookmarks.add(FILE, 12, 'a');
    const dump = bookmarks.exportAll();
    bookmarks.clearForFile(FILE);
    bookmarks.importAll(dump);
    if (!bookmarks.list(FILE).length) throw new Error('import lost the entries');
  });

  await step('bookmarks tolerate corrupt stored JSON', async () => {
    localStorage.setItem('bm_bookmarks', '{not json');
    const fresh = await import(pathToFileURL(path.join(ROOT, 'src/js/modules/bookmarks.js')).href + '?corrupt=1');
    fresh.bookmarks.list(FILE);        // must not throw at import or on read
    localStorage.removeItem('bm_bookmarks');
  });

  /* ── history ──────────────────────────────────────────────────── */
  const { history } = await load('src/js/modules/history.js');

  await step('history records an open and resumes mid-file', () => {
    history.clear();
    history.onOpened({ path: FILE, isVideo: true });
    history.onTimeUpdate({ timePos: 300, duration: 1200 });
    history.onClose({ path: FILE, timePos: 300 });
    const pos = history.getResumePosition(FILE);
    if (!pos || Math.abs(pos - 300) > 1) throw new Error('resume position lost, got ' + pos);
  });

  await step('history does not offer to resume a finished file', () => {
    history.clear();
    history.onOpened({ path: FILE, isVideo: true });
    history.onTimeUpdate({ timePos: 1195, duration: 1200 });
    history.onClose({ path: FILE, timePos: 1195 });
    const pos = history.getResumePosition(FILE);
    // Resuming five seconds from the end is worse than starting over.
    if (pos && pos > 1100) throw new Error('offered to resume at ' + pos + 's of 1200s');
  });

  await step('history list and remove', () => {
    history.clear();
    history.onOpened({ path: FILE, isVideo: true });
    history.onTimeUpdate({ timePos: 10, duration: 100 });
    if (!history.list().length) throw new Error('list() is empty after an open');
    history.remove(FILE);
    if (history.list().some(e => e.path === FILE)) throw new Error('remove did nothing');
  });

  await step('history onChange fires and unsubscribes', () => {
    let fired = 0;
    const off = history.onChange(() => fired++);
    history.onOpened({ path: FILE, isVideo: true });
    if (!fired) throw new Error('no change event');
    off();
    const was = fired;
    history.onOpened({ path: FILE + '2', isVideo: true });
    if (fired !== was) throw new Error('listener still firing after unsubscribe');
  });

  /* ── settings ─────────────────────────────────────────────────── */
  const { settings } = await load('src/js/modules/settings.js');

  await step('settings get/set with a dotted path', () => {
    const all = settings.exportAll();
    if (!all || !Object.keys(all).length) throw new Error('no defaults defined');
    const probe = 'playback.autoResume';
    const original = settings.get(probe);
    settings.set(probe, !original);
    if (settings.get(probe) === original) throw new Error('set() had no effect on ' + probe);
    settings.set(probe, original);
  });

  await step('settings reject a malformed import instead of wiping state', () => {
    const before = JSON.stringify(settings.exportAll());
    for (const junk of [null, undefined, 'not an object', 42, []]) {
      try { settings.importAll(junk); } catch (_) {}
    }
    if (JSON.stringify(settings.exportAll()) !== before) {
      throw new Error('a bad import mutated the stored settings');
    }
  });

  await step('settings export/import round-trips', () => {
    const dump = settings.exportAll();
    settings.importAll(JSON.parse(JSON.stringify(dump)));
    if (JSON.stringify(settings.exportAll()) !== JSON.stringify(dump)) {
      throw new Error('round-trip changed the settings');
    }
  });

  await step('settings survive corrupt stored JSON', async () => {
    localStorage.setItem('bm_settings', '}{');
    const fresh = await import(pathToFileURL(path.join(ROOT, 'src/js/modules/settings.js')).href + '?corrupt=1');
    if (!fresh.settings.exportAll()) throw new Error('recovered to nothing');
    localStorage.removeItem('bm_settings');
  });

  /* ── playlist I/O ─────────────────────────────────────────────── */
  const m3u = await load('src/js/modules/playlist-io.js');

  await step('M3U parser handles EXTINF, comments and blank lines', () => {
    const text = [
      '#EXTM3U', '',
      '#EXTINF:183,Artist - Track One',
      'C:\\Music\\one.mp3',
      '# a plain comment',
      '#EXTINF:-1,Live Stream',
      'http://example.com/stream.m3u8',
      '   ',
      'D:\\Music\\no extinf.flac',
    ].join('\n');
    const out = m3u.parseM3u(text);
    if (out.length !== 3) throw new Error('expected 3 entries, got ' + out.length);
    if (!String(out[0].title || '').includes('Track One')) throw new Error('EXTINF title lost');
    if (!String(out[2].path || '').includes('no extinf')) throw new Error('entry without EXTINF was dropped');
  });

  await step('M3U parser survives junk input', () => {
    for (const junk of ['', '   ', '#EXTM3U', 'not a playlist at all', '\n\n\n']) {
      if (!Array.isArray(m3u.parseM3u(junk))) throw new Error('did not return an array for ' + JSON.stringify(junk));
    }
  });

  await step('M3U serialize/parse round-trips awkward paths', () => {
    const items = [
      { path: 'C:\\Music\\a & b.mp3', title: 'A & B', duration: 200 },
      { path: '/home/u/c#1.flac', title: 'C #1', duration: -1 },
    ];
    const out = m3u.parseM3u(m3u.serializeM3u(items));
    if (out.length !== 2) throw new Error('round-trip lost entries: ' + out.length);
    if (out[0].path !== items[0].path) throw new Error('path mangled: ' + out[0].path);
    if (out[1].path !== items[1].path) throw new Error('path with # mangled: ' + out[1].path);
  });

  await step('isM3uPath recognises both extensions and nothing else', () => {
    if (!m3u.isM3uPath('/a/b.m3u') || !m3u.isM3uPath('/a/b.M3U8')) throw new Error('missed a playlist');
    if (m3u.isM3uPath('/a/b.mp3') || m3u.isM3uPath('/a/m3u')) throw new Error('false positive');
  });

  /* ── TV / IPTV ────────────────────────────────────────────────── */
  const { TVModule } = await load('src/js/modules/tv.js');

  await step('TVModule constructs without a live player', () => {
    new TVModule({ onStatus: () => {}, onProgress: () => {}, onChannels: () => {} });
  });

  // v3.52.0
  const tvMod = await load('src/js/modules/tv.js');
  const LIST = [
    '﻿#EXTM3U',
    '#EXTINF:-1 tvg-id="one.in" tvg-logo="https://logos.example/one.png" group-title="News, World",One News',
    'http://tv.example/one.m3u8',
    '#EXTINF:-1 group-title="Sports",Zed Sport, HD',
    '#EXTVLCOPT:http-user-agent=Player/1.0',
    '#EXTVLCOPT:http-referrer=https://ref.example/',
    'http://tv.example/zed.m3u8',
    '#EXTINF:-1,Alpha Films',
    '#EXTGRP:Films',
    'http://tv.example/alpha.ts|User-Agent=Kodi%2F20&Referer=https://k.example/',
    '#EXTINF:-1 tvg-name="Named In The Tag" group-title="Sports",',
    'rtmp://tv.example/live/four',
    '# a note, not a channel',
    '',
  ].join('\r\n');

  await step('a playlist is read whole: a comma inside a quoted group, #EXTGRP, and a channel\'s own user agent and referrer', async () => {
    const ch = await tvMod.parseM3u(LIST);
    if (ch.length !== 4) throw new Error('expected 4 channels, got ' + ch.length + ': ' + JSON.stringify(ch.map(c => c.title)));
    const [one, zed, alpha, four] = ch;
    if (one.title !== 'One News' || one.group !== 'News, World') throw new Error('the comma inside the group\'s quotes cut the line: ' + JSON.stringify(one));
    if (one.logo !== 'https://logos.example/one.png' || one.id !== 'one.in') throw new Error('logo or id lost: ' + JSON.stringify(one));
    if (zed.title !== 'Zed Sport, HD') throw new Error('a comma in the name cut it: ' + zed.title);
    if (zed.ua !== 'Player/1.0' || zed.ref !== 'https://ref.example/') throw new Error('#EXTVLCOPT not read: ' + JSON.stringify(zed));
    if (alpha.group !== 'Films') throw new Error('#EXTGRP not read: ' + alpha.group);
    if (alpha.url !== 'http://tv.example/alpha.ts' || alpha.ua !== 'Kodi/20' || alpha.ref !== 'https://k.example/') throw new Error('headers after | not read: ' + JSON.stringify(alpha));
    if (four.title !== 'Named In The Tag' || four.url !== 'rtmp://tv.example/live/four') throw new Error('tvg-name or an rtmp address: ' + JSON.stringify(four));
    if (one.ua || one.ref) throw new Error('one channel\'s headers reached another');
  });

  await step('a long playlist is read in slices, saying how far it is, and none of it is lost', async () => {
    const lines = ['#EXTM3U']; for (let i = 0; i < 30000; i++) lines.push(`#EXTINF:-1 group-title="G${i % 7}",Ch ${i}`, `http://tv.example/${i}`);
    const said = [];
    const ch = await tvMod.parseM3u(lines.join('\n'), { slice: 2, onProgress: n => said.push(n) });
    if (ch.length !== 30000 || ch[29999].title !== 'Ch 29999') throw new Error('channels lost: ' + ch.length);
    if (!said.length) throw new Error('nothing was said of how far it was');
  });

  await step('TV: search by words, groups, favourites, recent, three orders, and next and previous round the ends', async () => {
    store.clear();
    const played = [];
    const tv = new TVModule({ onPlay: ch => played.push(ch.title), api: { load: async src => ({ text: LIST, source: src, at: 1000 }) } });
    const r = await tv.loadPlaylist('/lists/mine.m3u');
    if (r.error || tv.totalChannels !== 4) throw new Error('not loaded: ' + JSON.stringify(r.error));
    const names = () => tv.channels.map(c => c.title).join('|');
    if (names() !== 'One News|Zed Sport, HD|Alpha Films|Named In The Tag') throw new Error('not in the playlist\'s order: ' + names());
    tv.setSortBy('name'); if (names() !== 'Alpha Films|Named In The Tag|One News|Zed Sport, HD') throw new Error('by name: ' + names());
    tv.setSortBy('group'); if (tv.channels[0].group !== 'Films' || tv.channels[3].group !== 'Sports') throw new Error('by group: ' + names());
    tv.setSortBy('list');
    if (tv.groups.join('|') !== 'Films|News, World|Sports') throw new Error('groups: ' + tv.groups.join('|'));
    tv.setSearch('sport zed'); if (names() !== 'Zed Sport, HD') throw new Error('two words, either way round: ' + names());
    tv.setSearch('WORLD'); if (names() !== 'One News') throw new Error('a group\'s name is searched too: ' + names());
    tv.setSearch('');
    tv.setGroupFilter('Sports'); if (tv.channels.length !== 2) throw new Error('group: ' + names());
    tv.setGroupFilter(tvMod.FAVS); if (tv.channels.length) throw new Error('favourites before any');
    if (tv.toggleFavorite('http://tv.example/zed.m3u8') !== true || names() !== 'Zed Sport, HD') throw new Error('a favourite is not listed: ' + names());
    if (!JSON.parse(store.get('bm_tv_favs') || '[]').length && ![...store.values()].some(v => v.includes('zed.m3u8'))) throw new Error('the favourite was not saved');
    tv.setGroupFilter('all');
    tv.play(tv.channels[3]); if (played.join() !== 'Named In The Tag' || !tv.isLive) throw new Error('not played');
    tv.step(1); if (tv.currentChannel.title !== 'One News') throw new Error('next from the last is not the first: ' + tv.currentChannel.title);
    tv.step(-1); if (tv.currentChannel.title !== 'Named In The Tag') throw new Error('previous from the first is not the last');
    tv.setGroupFilter(tvMod.RECENT); if (names() !== 'Named In The Tag|One News') throw new Error('recent, latest first: ' + names());
    tv.stop(); if (tv.isLive || tv.currentChannel) throw new Error('still live after stop');
  });

  // v3.65.0: the TV guide. A playlist's own guide address and catch-up, said once on #EXTM3U or on a
  // channel, and the address of a past programme in each of the ways playlists ask for it.
  await step('TV guide: the playlist\'s guide address and catch-up are read, and a past programme\'s address made each way', async () => {
    const G = await load('src/js/modules/tv-guide.js');
    const text = [
      '#EXTM3U url-tvg="https://epg.example/a.xml.gz" x-tvg-url="https://epg.example/b.xml" catchup="shift" catchup-days="2"',
      '#EXTINF:-1 tvg-id="One.uk" group-title="News",One',
      'http://tv.example/one.m3u8?token=t',
      '#EXTINF:-1 tvg-id="two" catchup="append" catchup-source="?start={utc}&end={utcend}&dur={duration:60}" catchup-days="7",Two',
      'http://tv.example/two.m3u8',
      '#EXTINF:-1 catchup="default" catchup-source="http://arch.example/{Y}/{m}/{d}/{H}{M}.ts?o=${offset}&d=${duration}" timeshift="1",Three',
      'http://tv.example/three.ts',
      '#EXTINF:-1 catchup="flussonic",Four',
      'http://fs.example/four/index.m3u8?token=x',
      '#EXTINF:-1 catchup="fs",Five',
      'http://fs.example/five/mpegts',
      '#EXTINF:-1 catchup="xc" tvg-shift="-1",Six',
      'http://xc.example:8080/live/user/pass/123.ts',
      '',
    ].join('\n');
    const ch = await tvMod.parseM3u(text);
    if (ch.header.guide !== 'https://epg.example/a.xml.gz,https://epg.example/b.xml') throw new Error('the guide addresses: ' + JSON.stringify(ch.header));
    const [one, two, three, four, five, six] = ch;
    if (one.cu?.type !== 'shift' || one.cu.days !== 2) throw new Error('catch-up said once for all was not given to a channel: ' + JSON.stringify(one.cu));
    if (two.cu.type !== 'append' || two.cu.days !== 7) throw new Error('a channel\'s own catch-up: ' + JSON.stringify(two.cu));
    if (six.shift !== -1) throw new Error('tvg-shift: ' + six.shift);
    const s = Date.UTC(2026, 11, 5, 9, 30) / 1000, e = s + 3600, now = s + 5400;
    const want = [
      [one, 'http://tv.example/one.m3u8?token=t&utc=' + s + '&lutc=' + now],
      [two, 'http://tv.example/two.m3u8?start=' + s + '&end=' + e + '&dur=60'],
      [three, 'http://arch.example/2026/12/05/0930.ts?o=5400&d=3600'],
      [four, 'http://fs.example/four/index-' + s + '-3600.m3u8?token=x'],
      [five, 'http://fs.example/five/timeshift_abs-' + s + '.ts'],
      [six, 'http://xc.example:8080/timeshift/user/pass/60/2026-12-05:09-30/123.ts'],
    ];
    for (const [c, u] of want) { const got = G.catchupUrl(c, s, e, now); if (got !== u) throw new Error(`${c.title}: ${got} where ${u}`); }
    // too far back, not started, or no catch-up
    if (G.catchupUrl(one, now - 3 * 86400, now - 3 * 86400 + 600, now) !== null) throw new Error('older than its days');
    if (G.catchupUrl(two, now + 60, now + 600, now) !== null) throw new Error('a programme not started yet');
    if (G.catchupUrl({ url: 'http://x/y', title: 'n' }, s, e, now) !== null) throw new Error('a channel with no catch-up');
    // the playlist kept by the app: its id and name, and the guide's channel for each
    const tv = new TVModule({ api: { load: async src => ({ id: 'p2', name: 'Mine', text, source: src, at: 5 }) } });
    await tv.loadPlaylist('/x/mine.m3u');
    if (tv.playlistId !== 'p2' || tv.playlistName !== 'Mine' || tv.guideUrls.length !== 2) throw new Error('kept playlist: ' + JSON.stringify({ id: tv.playlistId, name: tv.playlistName, urls: tv.guideUrls }));
    const want2 = tv.guideWant();
    if (want2.length !== 6 || want2[0][0] !== 'One.uk' || want2[2][1] !== 'Three') throw new Error('asked of the guide: ' + JSON.stringify(want2.slice(0, 3)));
    if (tv.applyGuide(['one.uk', '', 'three.x', '', '', '']) !== 2 || tv.channels[0].gid !== 'one.uk' || tv.channels[1].gid) throw new Error('guide channels: ' + JSON.stringify(tv.channels.map(c => c.gid)));
    tv.guideOwn = 'https://mine.example/g.xml';
    if (tv.guideUrls.join() !== 'https://mine.example/g.xml') throw new Error('a guide chosen for the playlist is not the one used');
    // a file's path with spaces in it is one address; web addresses between spaces are several
    tv.guideOwn = 'C:\\Users\\Bristo Mathew\\TV guide.xml.gz';
    if (tv.guideUrls.length !== 1 || !/Bristo Mathew/.test(tv.guideUrls[0])) throw new Error('a path with spaces: ' + JSON.stringify(tv.guideUrls));
    tv.guideOwn = 'http://a.example/x.xml http://b.example/y.xml.gz';
    if (tv.guideUrls.length !== 2) throw new Error('two web addresses between spaces: ' + JSON.stringify(tv.guideUrls));
    if (G.clock(Date.UTC(2026, 0, 1, 12, 5) / 1000).length !== 5 || G.dayName(Date.now() / 1000) !== 'Today') throw new Error('clock or day name');
  });

  await step('TV: a playlist that cannot be read leaves the channels there, and the kept copy comes back at the next start', async () => {
    store.clear();
    let answer = { text: LIST, source: 'https://lists.example/a.m3u', at: Date.now() - 7 * 3600 * 1000 };
    const said = [];
    const api = { load: async () => answer, restore: async () => ({ text: LIST, source: 'https://lists.example/a.m3u', at: Date.now() - 7 * 3600 * 1000 }) };
    const tv = new TVModule({ onStatus: (t, m) => said.push(t), api });
    if (!(await tv.restore()) || tv.totalChannels !== 4) throw new Error('the kept playlist did not come back');
    if (tv.sourceName !== 'lists.example' && !/a\.m3u|lists\.example/.test(tv.sourceName)) throw new Error('where it is from: ' + tv.sourceName);
    if (!tv.needsRefresh) throw new Error('a web playlist seven hours old is not asked for again');
    answer = { error: 'the server answered 503' };
    const r = await tv.loadPlaylist(tv.source);
    if (!r.kept || tv.totalChannels !== 4 || said.at(-1) !== 'kept') throw new Error('the channels went with the failed reload: ' + JSON.stringify([r.kept, tv.totalChannels, said]));
    const none = new TVModule({ onStatus: (t) => said.push(t), api: { load: async () => ({ error: 'no' }), restore: async () => null } });
    if (await none.restore()) throw new Error('something restored from nothing');
    const e = await none.loadPlaylist('https://x.example/l.m3u'); if (!e.error || e.kept || said.at(-1) !== 'error') throw new Error('a first load that fails is not an error');
    const local = new TVModule({ api: { restore: async () => ({ text: LIST, source: '/lists/mine.m3u', at: 1 }) } });
    await local.restore(); if (local.needsRefresh) throw new Error('a file on this computer is read again by itself');
  });

  await step('TV: a channel that drops is tried again with longer waits, six times, then given up', async () => {
    store.clear();
    const said = [], again = [];
    const tv = new TVModule({ onPlay: (ch, retry) => { if (retry) again.push(ch.title); }, onStatus: (t, m, ms) => said.push([t, ms]) });
    if (tv.onStreamError() !== 0) throw new Error('tried again with nothing playing');
    tv.play({ url: 'http://tv.example/x', title: 'X', group: 'G' });
    const waits = []; for (let i = 0; i < 6; i++) waits.push(tv.onStreamError());
    if (waits[0] !== 2000 || waits.some((w, i) => i && w <= waits[i - 1] && w !== 30000) || Math.max(...waits) > 30000) throw new Error('the waits: ' + waits.join());
    if (!tv.isLive) throw new Error('given up before the sixth try');
    if (tv.onStreamError() !== 0 || tv.isLive || said.at(-1)[0] !== 'failed') throw new Error('not given up after six: ' + JSON.stringify(said.at(-1)));
    tv.play({ url: 'http://tv.example/y', title: 'Y', group: 'G' });
    tv.onStreamError(); tv.stop();
    await new Promise(r => setTimeout(r, 30));
    if (again.length) throw new Error('a stopped channel was tried again');
  });

  /* ── the remaining modules at least load and construct ────────── */
  await step('ABRepeat constructs', async () => {
    const mod = await load('src/js/modules/abrepeat.js');
    const Cls = mod.default || mod.ABRepeat;
    if (typeof Cls === 'function') new Cls({ mpvApi: () => null, osd: () => {} });
  });

  await step('SpeedMenu constructs', async () => {
    const mod = await load('src/js/modules/speed-menu.js');
    const Cls = mod.default || mod.SpeedMenu;
    if (typeof Cls === 'function') new Cls({ mpvApi: () => null, osd: () => {} });
  });

  await step('lite-mode module loads', async () => {
    const { liteMode } = await load('src/js/modules/lite-mode.js');
    if (!liteMode) throw new Error('no export');
  });

  // v3.46.0: the subtitle search opens opensubtitles.com with the film's name (its old service closed).
  await step('filmName: a film\'s name from its file, the release words taken off', async () => {
    const { filmName } = await load('src/js/util.js');
    const cases = [['C:\\Films\\12. The.Film.Name.2019.1080p.BluRay.x264-GRP.mkv', 'The Film Name 2019'], ['/m/Battle of Assassin [WEB-DL 720p].mp4', 'Battle of Assassin'],
      ['/m/Some_Show_S01E02_HDTV.avi', 'Some Show S01E02'], ['plain.mkv', 'plain'], ['', '']];
    for (const [p, want] of cases) { const got = filmName(p); if (got !== want) throw new Error(`${p}: ${got}`); }
  });

  // A stream's unknown length (Infinity) showed as "Infinity:NaN" (v3.25.0).
  await step('fmtSec: minutes, hours, and an unknown length as --:--', async () => {
    const { fmtSec } = await load('src/js/util.js');
    const cases = [[0, '0:00'], [NaN, '0:00'], [-5, '0:00'], [75, '1:15'], [3725, '1:02:05'], [Infinity, '--:--']];
    for (const [v, want] of cases) if (fmtSec(v) !== want) throw new Error(`fmtSec(${v}) is ${fmtSec(v)}, expected ${want}`);
  });

  // The sound chain (v3.47.0): each effect written once, for mpv and for the
  // in-app engine. What mpv is given must be what 3.46.0 gave it, exactly,
  // for each of these settings (the strings below were taken from that
  // version's sound.js), so films sound as they did.
  // v3.59.0: the equalizer has fifteen bands, the same peaking filter in both
  // players, and ten gains from before are spread over them, so its strings
  // are the new ones; everything else is as 3.46.0 gave it.
  await step('sound chain: mpv gets the filters 3.46.0 gave it (the equalizer as 3.59.0 makes it), and none when every effect is off', async () => {
    const { lavfi } = await load('src/js/sound-chain.js');
    const cases = [
      ["nothing", {"eq": [0, 0, 0, 0, 0, 0, 0, 0, 0, 0]}, ""],
      ["one band", {"eq": [0, 0, 6, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]}, "lavfi=[equalizer=f=63:width_type=q:width=1.8:g=6]"],
      ["rock, ten gains from before, spread over fifteen", {"eq": [5, 4, -2, -4, -2, 2, 5, 6, 6, 5]}, "lavfi=[equalizer=f=25:width_type=q:width=1.8:g=5,equalizer=f=40:width_type=q:width=1.8:g=4.5,equalizer=f=63:width_type=q:width=1.8:g=4,equalizer=f=160:width_type=q:width=1.8:g=-2.5,equalizer=f=250:width_type=q:width=1.8:g=-4,equalizer=f=400:width_type=q:width=1.8:g=-2.5,equalizer=f=630:width_type=q:width=1.8:g=-0.5,equalizer=f=1000:width_type=q:width=1.8:g=2,equalizer=f=1600:width_type=q:width=1.8:g=4,equalizer=f=2500:width_type=q:width=1.8:g=5.5,equalizer=f=4000:width_type=q:width=1.8:g=6,equalizer=f=6300:width_type=q:width=1.8:g=6,equalizer=f=10000:width_type=q:width=1.8:g=5.5,equalizer=f=16000:width_type=q:width=1.8:g=5]"],
      ["half dB", {"eq": [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, -3.5]}, "lavfi=[equalizer=f=16000:width_type=q:width=1.8:g=-3.5]"],
      ["mono", {"eq": [0, 0, 0, 0, 0, 0, 0, 0, 0, 0], "channels": "mono"}, "lavfi=[aformat=channel_layouts=stereo,pan=stereo|c0=0.5*c0+0.5*c1|c1=0.5*c0+0.5*c1]"],
      ["left", {"eq": [0, 0, 0, 0, 0, 0, 0, 0, 0, 0], "channels": "left"}, "lavfi=[aformat=channel_layouts=stereo,pan=stereo|c0=c0|c1=c0]"],
      ["right", {"eq": [0, 0, 0, 0, 0, 0, 0, 0, 0, 0], "channels": "right"}, "lavfi=[aformat=channel_layouts=stereo,pan=stereo|c0=c1|c1=c1]"],
      ["swap", {"eq": [0, 0, 0, 0, 0, 0, 0, 0, 0, 0], "channels": "swap"}, "lavfi=[aformat=channel_layouts=stereo,pan=stereo|c0=c1|c1=c0]"],
      ["stereo named", {"eq": [0, 0, 0, 0, 0, 0, 0, 0, 0, 0], "channels": "stereo"}, ""],
      ["night", {"eq": [0, 0, 0, 0, 0, 0, 0, 0, 0, 0], "night": true}, "lavfi=[acompressor=threshold=0.05:ratio=4:attack=8:release=250:makeup=2,alimiter=limit=0.95]"],
      ["boost 150", {"eq": [0, 0, 0, 0, 0, 0, 0, 0, 0, 0], "boost": 1.5}, "lavfi=[volume=1.5,alimiter=limit=0.95]"],
      ["boost 200", {"eq": [0, 0, 0, 0, 0, 0, 0, 0, 0, 0], "boost": 2.0}, "lavfi=[volume=2,alimiter=limit=0.95]"],
      ["boost 100", {"eq": [0, 0, 0, 0, 0, 0, 0, 0, 0, 0], "boost": 1.0}, ""],
      ["all", {"eq": [3, 0, 0, 0, 0, 0, 0, 0, 0, 0], "channels": "mono", "night": true, "boost": 1.5}, "lavfi=[equalizer=f=25:width_type=q:width=1.8:g=3,equalizer=f=40:width_type=q:width=1.8:g=2,aformat=channel_layouts=stereo,pan=stereo|c0=0.5*c0+0.5*c1|c1=0.5*c0+0.5*c1,acompressor=threshold=0.05:ratio=4:attack=8:release=250:makeup=2,volume=1.5,alimiter=limit=0.95]"],
    ];
    for (const [name, s, want] of cases) { const got = lavfi(s); if (got !== want) throw new Error(`${name}: ${got}\n      expected ${want}`); }
  });

  await step('sound chain: settings come out complete and in range, whatever is given', async () => {
    const { settings, EQ_FREQUENCIES, CHANNELS, EFFECTS } = await load('src/js/sound-chain.js');
    const s = settings({ eq: [40, -40, 'x', null, 3.5], channels: 'sideways', boost: 9, night: 1 });
    if (s.eq.length !== EQ_FREQUENCIES.length || s.eq.slice(0, 5).join(',') !== '12,-12,0,0,3.5' || s.eq.slice(5).some(g => g !== 0)) throw new Error('eq: ' + s.eq);
    if (s.channels !== 'stereo' || s.boost !== 2 || s.night !== true) throw new Error(JSON.stringify(s));
    const d = settings();
    if (d.eq.some(g => g) || d.channels !== 'stereo' || d.boost !== 1 || d.night) throw new Error('the defaults are not all off: ' + JSON.stringify(d));
    if (EFFECTS.some(e => e.on(d))) throw new Error('an effect is on with every setting off: ' + EFFECTS.filter(e => e.on(d)).map(e => e.id));
    if (settings({ boost: 0.5 }).boost !== 1 || settings({ boost: 'loud' }).boost !== 1) throw new Error('a boost under 100% or unreadable was not 100%');
    if (CHANNELS.map(c => c[0]).join() !== 'stereo,mono,left,right,swap') throw new Error('the channels are ' + CHANNELS.map(c => c[0]));
    for (const e of EFFECTS) if (typeof e.on !== 'function' || typeof e.mpv !== 'function' || typeof e.web !== 'function') throw new Error(e.id + ' is missing a form');
  });


  // Sound lab (v3.49.0): what mpv is given for each sound mode, clear voice
  // and the preamp, written out, so a change to any of them is seen here.
  // scripts/sound-check.mjs plays them against the engine's forms, and
  // scripts/integration-mpv.cjs gives them to a real mpv.
  await step('sound chain: mpv gets the sound modes, clear voice and the preamp as written', async () => {
    const { lavfi } = await load('src/js/sound-chain.js');
    const cases = [
      ["off", {"mode": "off"}, ""],
      ["slowed", {"mode": "slowed"}, "lavfi=[asplit=2[slowedd][slowedw];[slowedw]highpass=f=200,aecho=0:1:5.6|10.5|14|15.7:0.5|0.45|0.4|0.35,aecho=1:0.8:34|37.1|56.7|73.9:0.4|0.33|0.27|0.22,aecho=1:0.8:93|154.8|216.1|277.6:0.45|0.35|0.27|0.2,volume=0.7[slowedr];[slowedd][slowedr]amix=inputs=2,volume=2,alimiter=limit=0.95]"],
      ["nightcore", {"mode": "nightcore"}, ""],
      ["8d", {"mode": "8d"}, "lavfi=[aformat=channel_layouts=stereo,pan=stereo|c0=0.6*c0+0.4*c1|c1=0.4*c0+0.6*c1,apulsator=hz=0.1:amount=0.9,asplit=2[spaced][spacew];[spacew]highpass=f=200,aecho=0:1:8.4|11|13.9|15.9:0.5|0.45|0.4|0.35,aecho=1:0.8:27.3|35.8|50.4|68.7:0.35|0.3|0.25|0.2,volume=0.3[spacer];[spaced][spacer]amix=inputs=2,volume=2,alimiter=limit=0.95]"],
      ["bass", {"mode": "bass"}, "lavfi=[lowshelf=g=8:f=100:t=s:w=1,alimiter=limit=0.95]"],
      ["karaoke", {"mode": "karaoke"}, "lavfi=[aformat=channel_layouts=stereo,asplit=2[ka][kb];[kb]lowpass=f=180,lowpass=f=180,pan=stereo|c0=c1|c1=c0[kc];[ka]pan=stereo|c0=c0-c1|c1=c1-c0[kd];[kd][kc]amix=inputs=2,volume=2,alimiter=limit=0.95]"],
      ["hall", {"mode": "hall"}, "lavfi=[asplit=2[halld][hallw];[hallw]highpass=f=200,aecho=0:1:7.3|12.4|15.1|19.4:0.5|0.45|0.4|0.35,aecho=1:0.8:19.8|28.5|45.3|59.4:0.35|0.3|0.25|0.2,aecho=1:0.8:72.2|133|171.9|231.9:0.4|0.3|0.22|0.16,volume=0.5[hallr];[halld][hallr]amix=inputs=2,volume=2,alimiter=limit=0.95]"],
      ["lofi", {"mode": "lofi"}, "lavfi=[highpass=f=200,lowpass=f=3800,vibrato=f=0.5:d=0.6]"],
      ["wide", {"mode": "wide"}, "lavfi=[aformat=channel_layouts=stereo,pan=stereo|c0=1.3*c0-0.3*c1|c1=1.3*c1-0.3*c0,alimiter=limit=0.95]"],
      ["clear voice", {"voice": true}, "lavfi=[dialoguenhance,pan=stereo|c0=c0+0.4*c2|c1=c1+0.4*c2,alimiter=limit=0.95]"],
      ["preamp", {"preamp": -3.5, "eq": [2]}, "lavfi=[volume=-3.5dB,equalizer=f=25:width_type=q:width=1.8:g=2]"],
      ["preamp up", {"preamp": 3}, "lavfi=[volume=3dB,alimiter=limit=0.95]"],
    ];
    for (const [name, s, want] of cases) { const got = lavfi(s); if (got !== want) throw new Error(`${name}: ${got}\n      expected ${want}`); }
  });

  await step('sound chain: the modes, one at a time, with Slowed and Nightcore playing slower and faster', async () => {
    const { settings, MODES, RATES, rateOf, EFFECTS } = await load('src/js/sound-chain.js');
    const d = settings();
    if (d.mode !== 'off' || d.voice !== false || d.preamp !== 0) throw new Error('the new settings are not off by default: ' + JSON.stringify(d));
    if (settings({ mode: 'loud' }).mode !== 'off' || settings({ preamp: 40 }).preamp !== 12 || settings({ preamp: 'x' }).preamp !== 0) throw new Error('an unknown mode or preamp was let through');
    if (MODES.map(m => m[0]).join() !== 'off,slowed,nightcore,8d,bass,karaoke,hall,lofi,wide') throw new Error('the modes are ' + MODES.map(m => m[0]));
    if (rateOf({ mode: 'slowed' }) !== 0.85 || rateOf({ mode: 'nightcore' }) !== 1.25 || rateOf({ mode: 'hall' }) !== 1 || rateOf() !== 1) throw new Error('the rates: ' + JSON.stringify(RATES));
    // each mode turns on its own effect only (Nightcore has none: it is only faster)
    for (const [m] of MODES) {
      const on = EFFECTS.filter(e => e.on(settings({ mode: m }))).map(e => e.id).filter(id => id !== 'limit');
      const want = m === 'off' || m === 'nightcore' ? '' : m;
      if (on.join() !== want) throw new Error(`${m} turns on ${on.join() || 'nothing'}`);
    }
  });

  // v3.50.0: the lyrics of every song saved at once (Preferences, Settings).
  await step('lyrics saver: one song at a time, a pause only after LRCLIB was asked, the same song again when the connection is back, and Stop', async () => {
    const { LyricsSaver } = await load('src/js/modules/lyrics-saver.js');
    const asked = [], states = [];
    let down = false, running = 0, most = 0;
    const api = { music: { lyrics: async (file, meta, opts) => {
      running++; most = Math.max(most, running); asked.push({ file, meta, opts });
      await new Promise(r => setTimeout(r, 2)); running--;
      if (down) return { source: 'none', offline: true, fetched: true };
      if (file === 'b') return { source: 'none', fetched: true };
      if (file === 'c') return { source: 'tags', synced: '[00:01.00]own' };
      return { source: 'lrclib', synced: '[00:01.00]x', saved: true, fetched: true };
    } } };
    const songs = ['a', 'b', 'c', 'd'].map(p => ({ path: p, meta: { title: p.toUpperCase(), artist: 'X' } }));
    const sv = new LyricsSaver({ api, onChange: st => states.push(st), gap: 15, wait: 60000 });
    const t0 = Date.now();
    const end = await sv.start(songs);
    if (most !== 1) throw new Error(most + ' songs looked up at once');
    if (asked.map(a => a.file).join() !== 'a,b,c,d' || !asked.every(a => a.opts.online === true && a.opts.youtube === false)) throw new Error('asked ' + JSON.stringify(asked.map(a => [a.file, a.opts])));
    if (end.done !== 4 || end.found !== 3 || end.none !== 1 || end.running) throw new Error('the count: ' + JSON.stringify(end));
    if (Date.now() - t0 < 2 * 15) throw new Error('no pause after the songs LRCLIB was asked about');
    if (!states[0].running || states.at(-1).running) throw new Error('running not told: ' + JSON.stringify([states[0], states.at(-1)]));
    // out of reach: it waits, and goes on with the same song when the connection is back
    asked.length = 0; down = true;
    const run = sv.start(songs.slice(0, 2));
    await new Promise(r => setTimeout(r, 30));
    if (!sv.state.waiting || asked.length !== 1) throw new Error('not waiting for the connection: ' + JSON.stringify(sv.state) + ' asked ' + asked.length);
    down = false; window.dispatchEvent(new Event('online'));
    const back = await run;
    if (asked.map(a => a.file).join() !== 'a,a,b' || back.done !== 2) throw new Error('after the connection came back: ' + asked.map(a => a.file) + ' ' + JSON.stringify(back));
    // Stop: after the song being looked up, nothing more asked
    asked.length = 0;
    const long = Array.from({ length: 50 }, (_, i) => ({ path: 'a' + i, meta: { title: 'T' + i } }));
    const r2 = sv.start(long);
    await new Promise(r => setTimeout(r, 25));
    sv.stop();
    const st = await r2, n = asked.length;
    await new Promise(r => setTimeout(r, 40));
    if (!st.stopped || st.running || asked.length !== n || n >= 50) throw new Error('Stop: ' + JSON.stringify(st) + ', asked ' + n + ' then ' + asked.length);
    // a song that keeps failing while the device is online: left for next time, the rest go on
    const sv3 = new LyricsSaver({ api: { music: { lyrics: async f => f === 'x' ? { source: 'none', offline: true, fetched: true } : { source: 'lrclib', synced: 'y', fetched: true } } }, gap: 0, wait: 1 });
    const e3 = await sv3.start([{ path: 'x', meta: {} }, { path: 'y', meta: {} }]);
    if (e3.missed !== 1 || e3.found !== 1 || e3.none !== 0 || e3.done !== 2) throw new Error('a song that keeps failing: ' + JSON.stringify(e3));
    // a second start while running is not a second run
    const sv2 = new LyricsSaver({ api, gap: 0 });
    const p1 = sv2.start(songs), p2 = await sv2.start(songs);
    if (!p2.running) throw new Error('a second start ran alongside the first');
    await p1;
  });

  // v3.51.0: the graphics card's name is kept between starts, so a start does not make a WebGL context only to ask it.
  // v3.68.0: not during the first start either, where the one question took a quarter of a second.
  await step('performance info: the graphics card asked after the start, kept, and given at the next start', async () => {
    const { liteMode } = await load('src/js/modules/lite-mode.js');
    const L = liteMode.constructor, realCreate = document.createElement.bind(document);
    const realIdle = window.requestIdleCallback, later = [];
    let made = 0;
    document.createElement = t => { if (t === 'canvas') { made++; return { getContext: () => ({ getExtension: () => ({ UNMASKED_RENDERER_WEBGL: 1 }), getParameter: () => 'Test Card 9000' }) }; } return realCreate(t); };
    window.requestIdleCallback = f => later.push(f);
    try {
      localStorage.removeItem('bm_gl_renderer');
      const a = new L(), first = a.detectPerfInfo();
      if (first.webglRenderer !== null || made !== 0) throw new Error(`the first start asked at once: ${first.webglRenderer}, ${made} contexts`);
      later.splice(0).forEach(f => f()); await new Promise(r => setTimeout(r, 1700));   // asked 1.5 s after the app is idle
      if (made !== 1 || localStorage.getItem('bm_gl_renderer') !== 'Test Card 9000' || a.detectPerfInfo().webglRenderer !== 'Test Card 9000') throw new Error(`after the start: ${made} contexts, kept ${localStorage.getItem('bm_gl_renderer')}`);
      const next = new L().detectPerfInfo();
      if (next.webglRenderer !== 'Test Card 9000' || made !== 1) throw new Error(`the next start: ${next.webglRenderer}, ${made} contexts`);
    } finally { document.createElement = realCreate; window.requestIdleCallback = realIdle; localStorage.removeItem('bm_gl_renderer'); }
  });

  // v3.69.0: when the fox, a scene or the fluid made a WebGL context, the name is read from it, and Lite mode makes none of its own
  await step('performance info: the graphics card read from a context the app made, with no context made only to ask', async () => {
    const { liteMode } = await load('src/js/modules/lite-mode.js');
    const { noteGL, glNoted } = await load('src/js/util.js');
    const L = liteMode.constructor, realCreate = document.createElement.bind(document);
    const realIdle = window.requestIdleCallback, later = [];
    let made = 0;
    document.createElement = t => { if (t === 'canvas') { made++; return { getContext: () => null }; } return realCreate(t); };
    window.requestIdleCallback = f => later.push(f);
    try {
      localStorage.removeItem('bm_gl_renderer');
      noteGL({ getExtension: () => ({ UNMASKED_RENDERER_WEBGL: 1 }), getParameter: () => 'Shared Card 1' });
      if (glNoted() !== 'Shared Card 1' || localStorage.getItem('bm_gl_renderer') !== 'Shared Card 1') throw new Error('the name was not read from the context: ' + glNoted());
      const a = new L();
      if (a.detectPerfInfo().webglRenderer !== 'Shared Card 1') throw new Error('the start did not have it');
      later.splice(0).forEach(f => f()); await new Promise(r => setTimeout(r, 4200));   // the kept name is asked about again 4 s after the app is idle
      if (made !== 0 || a.detectPerfInfo().webglRenderer !== 'Shared Card 1') throw new Error(`${made} contexts made only to ask, name ${a.detectPerfInfo().webglRenderer}`);
    } finally { document.createElement = realCreate; window.requestIdleCallback = realIdle; localStorage.removeItem('bm_gl_renderer'); }
  });

  // ── v3.59.0: picture quality, where the sound goes, what each film keeps ──
  const fakeMpv = () => { const said = []; return { said, cmd: (c, k, v) => { said.push([c, k, v]); return Promise.resolve(null); } }; };
  await step('picture quality: auto is Fast in Lite and Balanced elsewhere, each preset says its scalers to mpv', async () => {
    const { Quality, PRESETS } = await load('src/js/modules/quality.js');
    localStorage.removeItem('bm_quality');
    const m = fakeMpv(); let lite = true;
    const q = new Quality({ mpv: () => m, lite: () => lite });
    if (q.used !== 'fast') throw new Error('auto in Lite: ' + q.used);
    lite = false; if (q.used !== 'balanced') throw new Error('auto elsewhere: ' + q.used);
    q.setPreset('high');
    const got = Object.fromEntries(m.said.filter(x => x[0] === 'set_property').map(x => [x[1], x[2]]));
    for (const [k, v] of Object.entries(PRESETS.high)) if (got[k] !== v) throw new Error(`high: ${k} is ${got[k]}, not ${v}`);
    if (got['video-sync'] !== 'audio' || got.interpolation !== 'no') throw new Error('smooth motion was on: ' + got['video-sync']);
    q.setMotion(true); q.setHdr('natural');
    const later = Object.fromEntries(m.said.map(x => [x[1], x[2]]));
    if (later['video-sync'] !== 'display-resample' || later.interpolation !== 'yes' || later['tone-mapping'] !== 'bt.2390') throw new Error('motion and HDR: ' + JSON.stringify(later));
    const kept = new Quality({ mpv: () => fakeMpv(), lite: () => false });
    if (kept.preset !== 'high' || !kept.motion || kept.hdr !== 'natural') throw new Error('not kept: ' + JSON.stringify(kept));
    q.setPreset('nonsense'); if (q.preset !== 'high') throw new Error('an unknown preset was taken');
    localStorage.removeItem('bm_quality');
  });
  await step('where the sound goes: the browser device is found by the name mpv gives it, and asked for only when something is tied to an output', async () => {
    const { matchDevice } = await load('src/js/modules/output.js');
    const devs = [
      { kind: 'audiooutput', deviceId: 'default', label: 'Default - Speakers (Realtek(R) Audio)' },
      { kind: 'audiooutput', deviceId: 'a1', label: 'Speakers (Realtek(R) Audio)' },
      { kind: 'audiooutput', deviceId: 'b2', label: 'Headphones (WH-1000XM4 Stereo)' },
      { kind: 'audioinput', deviceId: 'c3', label: 'Microphone (Realtek(R) Audio)' },
    ];
    if (matchDevice('Speakers (Realtek(R) Audio)', devs)?.deviceId !== 'a1') throw new Error('the speakers');
    if (matchDevice('Headphones (WH-1000XM4 Stereo)', devs)?.deviceId !== 'b2') throw new Error('the headphones');
    if (matchDevice('HDMI (LG TV)', devs) !== null) throw new Error('a device that is not there was matched');
    if (matchDevice('', devs) !== null) throw new Error('nothing matched something');
    // v3.59.0, from the laptop's check: asking the system for its devices starts the audio service (200 MB more),
    // so the output is followed only once a preset or a correction is tied to one
    const { Output } = await load('src/js/modules/output.js');
    const asked = [], listened = [];
    const had = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { mediaDevices: { enumerateDevices: async () => { asked.push(1); return devs; }, addEventListener: (k) => listened.push(k) } } });
    try {
      const out = new Output({ mpv: () => fakeMpv(), engine: () => null });
      out.applyAll(); out.setDevice('auto');
      await new Promise(z => setTimeout(z, 20));
      if (asked.length || listened.length) throw new Error('the devices were asked for with nothing tied to an output: ' + JSON.stringify({ asked: asked.length, listened }));
      const heard = []; out.onOutput = n => heard.push(n);
      out.follow(); out.follow();
      await new Promise(z => setTimeout(z, 20));
      if (asked.length !== 1 || listened.join() !== 'devicechange') throw new Error('follow did not start following, once: ' + JSON.stringify({ asked: asked.length, listened }));
      if (out._outNow !== 'Speakers (Realtek(R) Audio)' || heard.length) throw new Error('the output in use, without a change said: ' + JSON.stringify({ now: out._outNow, heard }));
    } finally { if (had) Object.defineProperty(globalThis, 'navigator', had); else delete globalThis.navigator; }
  });
  await step('what each film keeps: the series from the name, its tracks matched by language, kept and given back', async () => {
    const { FilmMemory, seriesOf, pickTrack } = await load('src/js/modules/film-memory.js');
    const cases = [['D:/TV/Dark/Dark.S01E02.1080p.mkv', 'dark'], ['/m/The Office (US) - s03e07 - Branch Wars.mkv', 'the office (us)'], ['/m/show_name_2x05.avi', 'show name'], ['/m/Inception.2010.mkv', null], ['/m/Clip S1.mp4', null]];
    for (const [p, want] of cases) if (seriesOf(p) !== want) throw new Error(`${p}: ${seriesOf(p)}`);
    const tracks = [{ id: 1, type: 'video' }, { id: 1, type: 'audio', lang: 'jpn' }, { id: 2, type: 'audio', lang: 'eng', title: 'Commentary' }, { id: 3, type: 'audio', lang: 'eng' }, { id: 1, type: 'sub', lang: 'eng' }];
    if (pickTrack(tracks, 'audio', { id: 2, lang: 'eng', title: '' }, false) !== 3) throw new Error('by language, not by number, in another episode');
    if (pickTrack(tracks, 'audio', { id: 2, lang: 'eng', title: 'Commentary' }, true) !== 2) throw new Error('its own number in the same film');
    if (pickTrack(tracks, 'sub', { off: true }) !== 'no') throw new Error('subtitles off');
    localStorage.removeItem('bm_film_memory');
    const m = fakeMpv(); const zoom = []; const said = [];
    const fm = new FilmMemory({ mpv: () => m, picture: { setZoom: z => zoom.push(['z', z]), setPan: (x, y) => zoom.push(['p', x, y]) }, osd: t => said.push(t) });
    fm.open('D:/TV/Dark/Dark.S01E01.mkv'); fm.tracks(tracks); fm._quietUntil = 0;
    const chosen = tracks.map(t => ({ ...t, selected: (t.type === 'audio' && t.id === 1) || (t.type === 'video') }));
    fm.tracks(chosen); fm.delay('sub', -0.5); fm.view(150, [20, 0]);
    // the next episode, never opened: the series' choices, by language, and no zoom
    m.said.length = 0; fm.open('E:/Other/Dark.S01E02.mkv');
    const ep2 = [{ id: 1, type: 'video' }, { id: 1, type: 'audio', lang: 'eng' }, { id: 2, type: 'audio', lang: 'jpn' }, { id: 1, type: 'sub', lang: 'eng' }];
    fm.tracks(ep2);
    const got = Object.fromEntries(m.said.map(x => [x[1], x[2]]));
    if (got.aid !== 2 || got.sid !== 'no' || got['sub-delay'] !== -0.5) throw new Error('the next episode: ' + JSON.stringify(got));
    if (zoom.length) throw new Error('the zoom went to another episode');
    if (!/last episode/.test(said.at(-1) || '')) throw new Error('not said: ' + said.at(-1));
    // the first episode again: its own, with its zoom
    m.said.length = 0; fm.open('D:/TV/Dark/Dark.S01E01.mkv'); fm.tracks(tracks);
    if (!zoom.some(z => z[0] === 'z' && z[1] === 150)) throw new Error('its zoom: ' + JSON.stringify(zoom));
    // a song mpv plays, with its cover as a video: nothing kept
    const n = Object.keys(fm.files).length;
    fm.open('/music/a.mp3'); fm._quietUntil = 0; fm.tracks([{ id: 1, type: 'video', albumart: true, selected: true }, { id: 1, type: 'audio', selected: true }]);
    if (Object.keys(fm.files).length !== n) throw new Error('a song was kept as a film');
    localStorage.removeItem('bm_film_memory');
  });

  // v3.59.0: songs made equally loud: where the level comes from, never past the peak, and BS.1770's gates
  await step('even loudness: tags first, then what was measured, never past the peak, and the quiet parts gated out', async () => {
    const { levelFor, integrate, TARGET } = await load('src/js/loudness.js');
    const near = (a, b) => Math.abs(a - b) < 0.05;
    if (levelFor('off', { rgTrack: -6 }).db !== 0) throw new Error('off still levelled');
    let r = levelFor('track', { rgTrack: -6.5, rgAlbum: -4 });
    if (!near(r.db, -6.5) || r.from !== 'tags') throw new Error('the song\'s tags: ' + JSON.stringify(r));
    r = levelFor('album', { rgTrack: -6.5, rgAlbum: -4 });
    if (!near(r.db, -4) || r.from !== 'album tags') throw new Error('album mode: ' + JSON.stringify(r));
    r = levelFor('album', { rgTrack: -6.5 });
    if (!near(r.db, -6.5)) throw new Error('album mode with no album tag: ' + JSON.stringify(r));
    r = levelFor('track', {}, { lufs: -24, peak: 0.2 });
    if (!near(r.db, TARGET + 24) || r.from !== 'measured') throw new Error('measured: ' + JSON.stringify(r));
    // lifted 8 dB a peak of 0.5 would pass full: held at 5.5 (0.5 dB under it)
    r = levelFor('track', { rgTrack: 8, rgTrackPeak: 0.5 });
    if (!near(r.db, -20 * Math.log10(0.5) - 0.5)) throw new Error('past the peak: ' + JSON.stringify(r));
    if (levelFor('track', {}, null).from !== null) throw new Error('nothing known, and a level');
    // integrate: a steady -20 LUFS with silence and a quiet tail is -20
    const p = l => Math.pow(10, (l + 0.691) / 10);
    const blocks = [...Array(50).fill(p(-20)), ...Array(20).fill(0), ...Array(10).fill(p(-45))];
    if (!near(integrate(blocks), -20)) throw new Error('gated: ' + integrate(blocks));
    if (integrate([0, 0]) !== null) throw new Error('silence measured');
  });

  await step('play counts: half a song or four minutes heard is a play, a jump is not hearing, and the smart lists', async () => {
    localStorage.removeItem('bm_music_plays');
    const { Plays } = await load('src/js/modules/plays.js');
    const pl = new Plays();
    pl.start('/m/a.mp3');
    for (let t = 0; t <= 60; t += 0.25) pl.time('/m/a.mp3', t, 200);     // a minute of a 200 s song
    if (pl.count('/m/a.mp3')) throw new Error('counted after a minute of 200 s');
    pl.time('/m/a.mp3', 150, 200);                                         // a seek ahead: not heard
    for (let t = 150; t <= 160; t += 0.25) pl.time('/m/a.mp3', t, 200);
    if (pl.count('/m/a.mp3')) throw new Error('a seek counted as hearing');
    for (let t = 160; t <= 200; t += 0.25) pl.time('/m/a.mp3', t, 200);
    if (pl.count('/m/a.mp3') !== 1) throw new Error('half heard and not counted: ' + pl.count('/m/a.mp3'));
    for (let t = 0; t <= 200; t += 0.25) pl.time('/m/a.mp3', t, 200);
    if (pl.count('/m/a.mp3') !== 1) throw new Error('counted twice in one play');
    pl.start('/m/long.flac');
    for (let t = 0; t <= 241; t += 0.25) pl.time('/m/long.flac', t, 1200);
    if (pl.count('/m/long.flac') !== 1) throw new Error('four minutes of a long one not counted');
    pl.add('/m/long.flac');
    const tracks = [{ path: '/m/a.mp3', added: 3 }, { path: '/m/long.flac', added: 1 }, { path: '/m/new.mp3', added: 9 }];
    const names = l => l.map(t => t.path.split('/').pop()).join(',');
    if (names(pl.list('most', tracks)) !== 'long.flac,a.mp3') throw new Error('most played: ' + names(pl.list('most', tracks)));
    if (names(pl.list('recent', tracks)) !== 'new.mp3,a.mp3,long.flac') throw new Error('recently added: ' + names(pl.list('recent', tracks)));
    if (names(pl.list('never', tracks)) !== 'new.mp3') throw new Error('never played: ' + names(pl.list('never', tracks)));
    if (new Plays().count('/m/long.flac') !== 2) throw new Error('not kept');
    localStorage.removeItem('bm_music_plays');
  });

  await step('karaoke: word times kept from the lyrics, and guessed from each word\'s length where there are none', async () => {
    const { parseLRC, wordsOf } = await load('src/js/modules/lyrics.js');
    const L = parseLRC('[00:10.00]<00:10.00>Hello <00:10.60>there <00:11.30>world<00:12.00>\n[00:13.00]plain line here\n[00:20.00][00:30.00]<00:20.00>twice <00:20.50>sung');
    if (L.length !== 4 || L[0].text !== 'Hello there world') throw new Error('lines: ' + JSON.stringify(L));
    if (JSON.stringify(L[0].words.map(w => [w.t, w.w])) !== JSON.stringify([[10, 'Hello '], [10.6, 'there '], [11.3, 'world']])) throw new Error('words: ' + JSON.stringify(L[0].words));
    if (L[1].words) throw new Error('a line without word times has words');
    if (L[3].t !== 30 || L[3].words[1].t !== 30.5) throw new Error('a line sung again: its words at its own time: ' + JSON.stringify(L[3]));
    const g = wordsOf(L[1], 16);
    if (!g.est || g.words.length !== 3 || g.words[0].t !== 13 || !(g.words[1].t > 13 && g.words[2].t < 16)) throw new Error('guessed: ' + JSON.stringify(g));
    if (g.words.map(w => w.w).join('') !== 'plain line here') throw new Error('the words do not make the line: ' + g.words.map(w => w.w).join('|'));
    const real = wordsOf(L[0], 13);
    if (real.est || real.words.length !== 3) throw new Error('real word times taken as guessed');
  });

  await step('hi-fi: headroom is the most everything lifts, a correction is checked, and both reach mpv', async () => {
    const { settings, headroomOf, lavfi } = await load('src/js/sound-chain.js');
    const z = Array(15).fill(0);
    if (headroomOf(settings({ eq: z, headroom: true })) !== 0) throw new Error('headroom with nothing lifted');
    const one = z.slice(); one[8] = 6;
    const h = headroomOf(settings({ eq: one, headroom: true }));
    if (h < 6 || h > 6.5) throw new Error('one band at +6: ' + h);
    const two = z.slice(); two[7] = 6; two[8] = 6;   // two bands side by side add up past either
    if (!(headroomOf(settings({ eq: two, headroom: true })) > 7)) throw new Error('two bands side by side: ' + headroomOf(settings({ eq: two, headroom: true })));
    if (headroomOf(settings({ eq: one })) !== 0) throw new Error('headroom when it is off');
    const s = settings({ hp: { name: 'x', gain: -3, bands: [['lowshelf', 105, 4, 0.7], ['peak', 3000, -2, 1.4], ['bandpass', 1000, 3, 1], ['peak', 5, 1, 1]] } });
    if (s.hp.bands.length !== 2) throw new Error('bands it does not make were kept: ' + JSON.stringify(s.hp.bands));
    const af = lavfi({ hp: s.hp, crossfeed: true, headroom: true });
    for (const part of ['volume=-3dB', 'lowshelf=f=105:width_type=q:width=0.7:g=4', 'equalizer=f=3000:width_type=q:width=1.4:g=-2', 'crossfeed=strength=0.2:range=0.5:slope=0.5:level_in=0.9:level_out=1'])
      if (!af.includes(part)) throw new Error('mpv lacks ' + part + ': ' + af);
    if (!/^lavfi=\[volume=-[\d.]+dB,/.test(af)) throw new Error('the headroom does not come first: ' + af);
    if (settings({ hp: { bands: 'x' } }).hp !== null || settings({}).crossfeed !== false) throw new Error('not off by default');
  });

  /* ── v3.60.0: a song's shape, and the sky's hours ───────────── */
  await step('a song\'s shape is kept as it plays, quiet parts low and loud parts high, and is there the next time', async () => {
    const { shapeOf, startShapes, PARTS } = await load('src/js/modules/song-shape.js');
    if (shapeOf('/m/a.flac') !== null) throw new Error('a song never played has a shape');
    // a stand-in engine: a 100 s song whose level rises along it
    const eng = { el: { paused: false }, duration: 100, currentTime: 0, getAnalyser: () => ({ fftSize: 256, getFloatTimeDomainData: b => { const a = 0.01 + 0.5 * eng.currentTime / 100; for (let i = 0; i < b.length; i++) b[i] = (i % 2 ? a : -a); } }) };
    globalThis.window.bmMusic = { engine: eng, currentPath: '/m/a.flac', engineOwns: () => true };
    globalThis.btoa = globalThis.btoa || (s => Buffer.from(s, 'binary').toString('base64'));
    globalThis.atob = globalThis.atob || (s => Buffer.from(s, 'base64').toString('binary'));
    const realSet = globalThis.setInterval; let tick = null;
    globalThis.setInterval = (f) => { tick = f; return 1; };
    globalThis.window.addEventListener = globalThis.window.addEventListener || (() => {});
    try { startShapes(); } finally { globalThis.setInterval = realSet; }
    for (let t = 0; t < 50; t += 0.5) { eng.currentTime = t; tick(); }
    const half = shapeOf('/m/a.flac');
    if (!half || half.parts < PARTS * 0.45 || half.parts > PARTS * 0.55) throw new Error('after half the song, parts heard: ' + (half && half.parts));
    for (let t = 50; t < 100; t += 0.5) { eng.currentTime = t; tick(); }
    globalThis.window.bmMusic.currentPath = '/m/b.flac'; eng.currentTime = 1; tick();   // the next song: the first is saved
    const full = shapeOf('/m/a.flac');
    if (!full || full.parts < PARTS - 1) throw new Error('the whole song was not kept: ' + (full && full.parts));
    if (!(full.at(0.95) > full.at(0.05) + 0.3)) throw new Error(`the loud end is not higher: ${full.at(0.05)} then ${full.at(0.95)}`);
    if (!JSON.parse(localStorage.getItem('bm_shapes'))['/m/a.flac']) throw new Error('not kept in localStorage');
    delete globalThis.window.bmMusic;
  });

  await step('Above the Clouds names the time of day from the clock', async () => {
    const { skyAt, LOOKS, SKIES } = await load('src/js/scenes/sky.js');
    const at = (h, m) => skyAt(new Date(2026, 11, 1, h, m));
    const got = [at(4, 0), at(6, 0), at(12, 0), at(17, 0), at(19, 0)].join(' ');
    if (got !== 'night dawn day dusk night') throw new Error('got ' + got);
    if (LOOKS.map(x => x[0]).join() !== 'photo,print,planes,range' || SKIES[0][0] !== 'auto') throw new Error('looks or times changed');
  });

  // v3.66.0: hi-res from end to end
  await step('hi-res: a song in a few letters (FLAC 24/96, MP3 320k, DSD64), and what counts as hi-res', async () => {
    const h = await load('src/js/modules/hires.js');
    const cases = [
      [{ codec: 'FLAC', bits: 24, sampleRate: 96000, lossless: true }, 'a.flac', 'FLAC 24/96', true],
      [{ codec: 'FLAC', bits: 16, sampleRate: 44100, lossless: true }, 'a.flac', 'FLAC 16/44.1', false],
      [{ codec: 'MPEG 1 Layer 3', bitrate: 320, sampleRate: 44100, lossless: false }, 'a.mp3', 'MP3 320k', false],
      [{ codec: 'DSD', bits: 1, sampleRate: 5644800 }, 'a.dsf', 'DSD128', true],
      [{ codec: 'ALAC', bits: 24, sampleRate: 48000, lossless: true }, 'a.m4a', 'ALAC 24/48', true],
      [{ codec: 'PCM', bits: 16, sampleRate: 88200 }, 'a.aiff', 'AIFF 16/88.2', true],
      [{ codec: 'Opus', sampleRate: 48000, bitrate: 160, lossless: false }, 'a.opus', 'Opus 160k', false],
    ];
    for (const [t, p, q, hi] of cases) {
      if (h.qualityOf(t, p) !== q) throw new Error(p + ': ' + h.qualityOf(t, p) + ', not ' + q);
      if (h.isHiRes(t, p) !== hi) throw new Error(q + ' hi-res should be ' + hi);
    }
    if (h.qualityOf(null, 'a.flac') !== '' || h.qualityOf({}, 'a.flac') !== '') throw new Error('a song not read says nothing');
    if (!/DSD64 \(2\.8 MHz, 1-bit\), played as PCM/.test(h.qualityWords({ codec: 'DSD', bits: 1, sampleRate: 2822400 }, 'x.dff'))) throw new Error('DSD in words: ' + h.qualityWords({ codec: 'DSD', bits: 1, sampleRate: 2822400 }, 'x.dff'));
    if (!h.NEVER_HIRES.has('mp3') || h.NEVER_HIRES.has('m4a') || h.NEVER_HIRES.has('flac')) throw new Error('the formats never hi-res');
  });

  await step('hi-fi: the formats mpv put to the device and its answers read from its log, the resampler and dither said to mpv', async () => {
    const f = await load('src/js/modules/hifi.js');
    const log = [
      { prefix: 'ao/wasapi', text: 'requested format: 44100 Hz, stereo channels, s32' },
      { prefix: 'ao/wasapi', text: 'Trying stereo s32 (32/32 bits) @ 44100hz (exclusive) -> unsupported' },
      { prefix: 'ao/wasapi', text: 'Trying stereo float (32/32 bits) @ 44100hz (exclusive) -> unsupported' },
      { prefix: 'ao/wasapi', text: 'Trying stereo s32 (32/24 bits) @ 44100hz (exclusive) -> unsupported' },
      { prefix: 'ao/wasapi', text: 'Trying stereo s16 (16/16 bits) @ 44100hz (exclusive) -> ok' },
      { prefix: 'ao/wasapi', text: 'Trying stereo s32 (32/24 bits) @ 48000hz (exclusive) -> close' },
      'Trying stereo s32 (32/32 bits) @ 44100hz (exclusive) -> unsupported',
    ];
    const t = f.triedFormats(log);
    if (t.length !== 5) throw new Error('each format once: ' + JSON.stringify(t));
    if (t.find(x => x.bits === 16).ok !== true || t.find(x => x.bits === 24 && x.rate === 44100).ok !== false || t.find(x => x.rate === 48000).ok !== true) throw new Error('the answers: ' + JSON.stringify(t));
    const words = t.map(f.formatWords);
    if (!words.includes('24-bit in a 32-bit frame at 44.1 kHz') || !words.includes('32-bit float at 44.1 kHz') || !words.includes('16-bit at 44.1 kHz')) throw new Error('in words: ' + words.join(' / '));
    if (f.resamplerOpts({ soxr: true }) !== 'resampler=soxr,precision=28,cheby=1,dither_method=triangular_hp') throw new Error('SoX: ' + f.resamplerOpts({ soxr: true }));
    if (f.resamplerOpts(null) !== f.SWR + ',dither_method=triangular_hp') throw new Error('no SoX: ' + f.resamplerOpts(null));
    if (!/SoX/.test(f.resamplerName({ soxr: true })) || /SoX/.test(f.resamplerName({}))) throw new Error('the resampler named');
    // v3.67.0: newer mpv writes Windows' own message and the code in brackets (the 3.66.0 laptop check read every answer as refused)
    const win = f.triedFormats([
      'Trying stereo s32 (32/24 bits) @ 44100hz (exclusive) -> AUDCLNT_E_UNSUPPORTED_FORMAT (0x88890008)',
      'Trying stereo s16 (16/16 bits) @ 48000hz (exclusive) -> Le format n\u2019est pas pris en charge. (0x88890008)',
      'Trying stereo s16 (16/16 bits) @ 44100hz (exclusive) -> The operation completed successfully. (0x0)',
    ]);
    if (win.map(x => x.ok).join() !== 'false,false,true') throw new Error('Windows\' words: ' + JSON.stringify(win));
    if (f.answerOk('S_OK (0x0)') !== true || f.answerOk('S_FALSE (0x1)') !== true || f.answerOk('E_FAIL (0x80004005)') !== false) throw new Error('the codes');
    const guess = f.takenLast(f.triedFormats(['Trying stereo s32 (32/24 bits) @ 44100hz (exclusive) -> ???', 'Trying stereo s16 (16/16 bits) @ 44100hz (exclusive) -> ???']));
    if (!guess[1].ok || guess[0].ok || !guess[1].guessed) throw new Error('the last tried taken when nothing read as taken: ' + JSON.stringify(guess));
  });

  await step('3D scenes: the first picture paced by the graphics card, nothing more sent while it is busy, more when it kept up, one when it was late (v3.67.0)', async () => {
    const g = await load('src/js/scenes/gl-build.js');
    // a pretend card: each fence is done after "need" polls
    let need = 0, polled = 0;
    const gl = { TIMEOUT_EXPIRED: 1, ALREADY_SIGNALED: 2, WAIT_FAILED: 3, SYNC_GPU_COMMANDS_COMPLETE: 9,
      fenceSync () { polled = 0; return {}; }, flush () {}, deleteSync () {}, clientWaitSync () { return polled++ < need ? 1 : 2; } };
    const gate = g.gpuGate(gl), pace = g.bandPacer(4, gate), seq = [];
    const step = () => { const n = pace(); seq.push(n); if (n) gate.mark(); };
    for (let i = 0; i < 5; i++) step();
    need = 3; for (let i = 0; i < 4; i++) step();
    if (seq.join() !== '1,2,3,4,4,0,0,0,1') throw new Error('the bands each frame: ' + seq.join());
  });

  await step('the fox\'s friends: every mesh has the parts the renderer moves, a box gives each colourway by its odds, a colourway leaves the eyes and nose alone (v3.67.0)', async () => {
    globalThis.localStorage = globalThis.localStorage || (() => { const m = new Map(); return { getItem: k => m.has(k) ? m.get(k) : null, setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k) }; })();
    const P = await load('src/js/pets/index.js');
    for (const p of P.PETS) {
      const m = await P.loadPet(p.id);
      if (!m.TRIANGLES?.length || m.TRIANGLES.length < 700) throw new Error(p.id + ': ' + m.TRIANGLES?.length + ' triangles');
      const parts = new Set(m.TRIANGLES.map(t => t[16]));
      for (const k of [0, 1, 2, 3, 4, 5]) if (!parts.has(k)) throw new Error(p.id + ' has no part ' + k);
      for (const k of ['PIVOTS', 'SPOTS', 'MOUTH', 'HAT', 'NECK', 'SKIN']) if (!m[k]) throw new Error(p.id + ' has no ' + k);
      if (p.id !== 'fox' && m.NAME !== p.id) throw new Error(p.id + ' is called ' + m.NAME);
    }
    let seed = 7; const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const n = {}; for (let i = 0; i < 20000; i++) { const b = P.drawBox(rand); n[b.way] = (n[b.way] || 0) + 1; n[b.pet] = (n[b.pet] || 0) + 1; }
    if (Math.abs(n.classic / 20000 - 0.8) > 0.02 || Math.abs(n.aurora / 20000 - 0.01) > 0.004) throw new Error('the odds: ' + JSON.stringify(n));
    for (const p of P.PETS) if (Math.abs(n[p.id] / 20000 - 0.2) > 0.02) throw new Error(p.id + ' came ' + n[p.id] + ' times');
    const t = P.tintOf('golden');
    const fur = t([1, 1, 1], 0, 1, 0), eye = t([0.3, 0.2, 0.1], 4, 1, 0), glint = t([1, 1, 1], 0, 0, 0);
    if (fur[2] > 0.7 || eye[0] !== 0.3 || glint[2] !== 1) throw new Error('golden: ' + JSON.stringify({ fur, eye, glint }));
    if (P.tintOf('classic') !== null) throw new Error('classic is a tint');
    localStorage.removeItem('bm_pet');
    P.choice.opened({ pet: 'panda', way: 'mint' });
    const c = P.choice.get();
    if (c.pet !== 'panda' || c.way !== 'mint' || c.boxes !== 1 || P.choice.waysFor('panda').map(w => w.id).join() !== 'classic,mint') throw new Error('kept: ' + JSON.stringify(c));
    P.choice.set({ pet: 'kitten', way: 'golden' });
    if (P.choice.get().way !== 'classic') throw new Error('a colourway never found is shown');
  });

  await step('Tools: CSV, diff, Markdown (escaped), SQL, cron, base64, the catalogue\'s search (v3.67.0)', async () => {
    const T = await load('src/js/tools/text.js');
    const rows = T.parseCsv('name;age\n"Ann ""A"" B";30\n"x\ny";-0.5\n');
    if (rows.length !== 3 || rows[1][0] !== 'Ann "A" B' || rows[2][0] !== 'x\ny') throw new Error('CSV: ' + JSON.stringify(rows));
    const j = T.csvToJson('a,b,c\n1,true,007\n'); if (j[0].a !== 1 || j[0].b !== true || j[0].c !== '007') throw new Error('CSV to JSON: ' + JSON.stringify(j));
    if (T.jsonToCsv([{ a: 1, b: 'x,y' }, { a: 2, c: { d: 1 } }]) !== 'a,b,c\n1,"x,y",\n2,,"{""d"":1}"') throw new Error('JSON to CSV: ' + T.jsonToCsv([{ a: 1, b: 'x,y' }, { a: 2, c: { d: 1 } }]));
    const d = T.diffLines('a\nb\nc', 'a\nB\nc\nd');
    if (d.map(x => x[0]).join('') !== ' -+ +') throw new Error('diff: ' + JSON.stringify(d));
    const patch = T.unified(d); if (!patch.includes('@@ -1,3 +1,4 @@') || !patch.includes('-b\n+B')) throw new Error('patch: ' + patch);
    const md = T.markdown2html('# Hi\n\n**b** <script>x</script> [l](javascript:alert(1)) [ok](https://a.b)\n\n- one\n- two');
    if (!md.includes('<h1>Hi</h1>') || md.includes('<script>') || md.includes('href="javascript') || !md.includes('href="https://a.b"') || !md.includes('<ul><li>one</li>')) throw new Error('markdown: ' + md);
    const q = T.formatSql("select a, b from t where x = 'and' and y > 2 order by a");
    if (q !== "SELECT a,\n  b\nFROM t\nWHERE x = 'and'\n  AND y > 2\nORDER BY a") throw new Error('SQL: ' + JSON.stringify(q));
    const c = T.cronRead('*/15 9-17 * * mon-fri', new Date(2026, 11, 5, 18, 0));   // a Saturday at 18:00
    if (c.next[0].getDay() !== 1 || c.next[0].getHours() !== 9 || c.next[0].getMinutes() !== 0 || c.next[1].getMinutes() !== 15) throw new Error('cron next: ' + c.next.map(String));
    if (!/Every 15 minutes/.test(T.cronRead('*/15 * * * *').words) || !/At 14:30/.test(T.cronRead('30 14 * * *').words)) throw new Error('cron words');
    if (T.base64Encode('héllo') !== 'aMOpbGxv' || new TextDecoder().decode(T.base64Bytes('aMOpbGxv')) !== 'héllo') throw new Error('base64');
    if (T.CASES.snake('Hello WorldWide test') !== 'hello_world_wide_test' || T.CASES.camel('make a tone') !== 'makeATone') throw new Error('case');
    if (T.countWords('One two. Three four five!').words !== 5) throw new Error('words');
    const C = await load('src/js/tools/catalogue.js');
    if (!['compressVideo', 'imageConvert', 'pdfCompress'].every(id => C.find('compress').slice(0, 4).some(t => t.id === id)) || !C.find('qr').some(t => t.id === 'qr') || C.find('nonsenseword').length) throw new Error('search');
    const ids = new Set(); for (const t of C.TOOLS) { if (ids.has(t.id)) throw new Error('two tools called ' + t.id); ids.add(t.id); }
    for (const t of C.TOOLS) { if (!C.GROUPS.some(g => g.id === t.group)) throw new Error(t.id + ' is in no group'); const m = await C.modOf(t); if (typeof m[t.id] !== 'function') throw new Error((t.mod || t.group) + ' has no tool ' + t.id); }
  });

  // v3.70.0: the GIF maker's colours and LZW (read back by a small decoder here), the frequencies, a click
  // track, the keypad's and a call's tones, binaural beats, a WAV's header and times written out
  await step('Tools: a GIF made and read back, a spectrum, a click track, phone tones, binaural beats, WAV headers and times (v3.70.0)', async () => {
    const U = await load('src/js/tools/ui.js');
    if ([0, 5, 5.25, 59.96, 90, 3725].map(U.fmtTime).join() !== '0:00,0:05,0:05.3,1:00,1:30,1:02:05') throw new Error('times: ' + [0, 5, 5.25, 59.96, 90, 3725].map(U.fmtTime).join());
    const G = await load('src/js/tools/gif.js');
    const W = 61, H = 37, rgba = new Uint8ClampedArray(W * H * 4);
    for (let i = 0; i < W * H; i++) { rgba[i * 4] = (i * 7) % 256; rgba[i * 4 + 1] = (i * 13) % 256; rgba[i * 4 + 2] = i % W * 4; rgba[i * 4 + 3] = 255; }
    const q1 = G.quantize(rgba, W, H, { dither: false }), q2 = G.quantize(rgba, W, H, { dither: true });
    if (q1.palette.length > 768 || q1.indices.length !== W * H || Math.max(...q2.indices) * 3 >= q2.palette.length) throw new Error('colours');
    const two = { palette: new Uint8Array([0, 0, 0, 255, 255, 255]), indices: Uint8Array.from({ length: W * H }, (_, i) => (i >> 3) & 1), delay: 7 };
    const gif = G.encodeGif([{ ...q1, delay: 25 }, two], W, H);
    // read it back: the frames' colour tables and LZW, as any GIF reader would
    const readGif = b => {
      let o = 13; const frames = [];
      if (String.fromCharCode(...b.subarray(0, 6)) !== 'GIF89a' || (b[6] | b[7] << 8) !== W || (b[8] | b[9] << 8) !== H) throw new Error('GIF header');
      let delay = 0;
      while (b[o] !== 0x3b) {
        if (b[o] === 0x21) { if (b[o + 1] === 0xf9) delay = b[o + 4] | b[o + 5] << 8; o += 2; while (b[o]) o += b[o] + 1; o++; continue; }
        if (b[o] !== 0x2c) throw new Error('GIF block ' + b[o]);
        const size = 1 << ((b[o + 9] & 7) + 1), pal = b.subarray(o + 10, o + 10 + size * 3); o += 10 + size * 3;
        const min = b[o++]; const data = []; while (b[o]) { data.push(...b.subarray(o + 1, o + 1 + b[o])); o += b[o] + 1; } o++;
        const out = []; let cs = min + 1, dict = [], bit = 0, prev = null;
        const clear = 1 << min, reset = () => { dict = Array.from({ length: clear }, (_, i) => [i]); dict.push(null, null); cs = min + 1; };
        reset();
        for (;;) {
          let code = 0; for (let k = 0; k < cs; k++, bit++) code |= ((data[bit >> 3] >> (bit & 7)) & 1) << k;
          if (code === clear) { reset(); prev = null; continue; }
          if (code === clear + 1) break;
          const e = code < dict.length ? dict[code] : [...prev, prev[0]];
          out.push(...e);
          if (prev) dict.push([...prev, e[0]]);
          prev = e;
          if (dict.length === 1 << cs && cs < 12) cs++;
        }
        frames.push({ delay, rgb: out.map(i => [pal[i * 3], pal[i * 3 + 1], pal[i * 3 + 2]]) });
      }
      return frames;
    };
    const fr = readGif(gif);
    const same = (f, q) => f.rgb.length === W * H && f.rgb.every((c, i) => c[0] === q.palette[q.indices[i] * 3] && c[1] === q.palette[q.indices[i] * 3 + 1] && c[2] === q.palette[q.indices[i] * 3 + 2]);
    if (fr.length !== 2 || !same(fr[0], q1) || !same(fr[1], two) || fr[0].delay !== 25 || fr[1].delay !== 7) throw new Error('the GIF read back differs: ' + fr.length + ' frames');
    if (G.animType(gif) !== 'image/gif' || G.animType(new Uint8Array([0x89, 0x50, 0x4e, 0x47])) !== 'image/png' || G.animType(new Uint8Array(12))) throw new Error('kinds');
    const S = await load('src/js/tools/sound.js');
    const n = 2048, re = Float64Array.from({ length: n }, (_, i) => Math.sin(2 * Math.PI * 37 * i / n)), im = new Float64Array(n);
    S.makeFFT(n)(re, im);
    const mag = Array.from({ length: n / 2 }, (_, i) => Math.hypot(re[i], im[i])), peak = mag.indexOf(Math.max(...mag));
    if (peak !== 37 || Math.abs(mag[37] - n / 2) > 1e-6) throw new Error('FFT: peak at ' + peak);
    const tone = Float32Array.from({ length: 44100 }, (_, i) => Math.sin(2 * Math.PI * 1000 * i / 44100));
    const sp = await S.spectrum(tone, 2048, 4), col = sp.subarray(1024 * 2, 1024 * 3), top = col.indexOf(Math.max(...col));
    if (Math.abs(top - 1000 / (44100 / 2048)) > 1 || Math.abs(col[top]) > 2) throw new Error('spectrum: band ' + top + ' at ' + col[top].toFixed(1) + ' dB');
    const ct = S.clickTrack({ bpm: 120, beats: 4, secs: 4, sound: 'beep' });
    let on = 0; for (let i = 0, quiet = 9999; i < ct.length; i++) { if (Math.abs(ct[i]) > 0.02 && quiet > 2000) on++; quiet = Math.abs(ct[i]) > 0.02 ? 0 : quiet + 1; }
    if (on !== 8) throw new Error('click track: ' + on + ' beats in 4 s at 120');
    if (S.clickOf('beep', 2).f <= S.clickOf('beep', 1).f || S.clickOf('click', 0).gain >= S.clickOf('click', 1).gain) throw new Error('the one is higher, between the beats quieter');
    const goe = (x, f) => { const c = 2 * Math.cos(2 * Math.PI * f / 44100); let a = 0, b = 0; for (const v of x) { const t = v + c * a - b; b = a; a = t; } return Math.sqrt(a * a + b * b - c * a * b) / x.length; };
    const five = S.toneParts(S.dialParts('5', 0.2, 0));
    if (!(goe(five, 770) > 0.1 && goe(five, 1336) > 0.1 && goe(five, 697) < 0.01 && goe(five, 1209) < 0.01)) throw new Error('DTMF 5 is 770 and 1336 Hz');
    if (Math.abs(S.toneParts(S.dialParts('12,3', 0.1, 0.1)).length / 44100 - 1.6) > 0.001 || S.dialParts('x?').length) throw new Error('a number dialled');
    const ring = S.callParts('uk', 'ring', 6);
    if (JSON.stringify(ring.slice(0, 4).map(x => [!!x[0], x[1]])) !== '[[true,0.4],[false,0.2],[true,0.4],[false,2]]' || Math.abs(ring.reduce((t, x) => t + x[1], 0) - 6) > 1e-9) throw new Error('UK ringing: ' + JSON.stringify(ring));
    if (S.callParts('us', 'busy', 2).length !== 4 || S.CALL.europe.dial[0][0] !== 425 || S.callParts('europe', 'dial', 3).length !== 1) throw new Error('call tones');
    const [L, R] = S.binauralSamples({ base: 200, beat: 6, secs: 3 });
    const zc = x => { let c = 0; for (let i = 22053; i < 22053 + 88200; i++) if (x[i - 1] < 0 && x[i] >= 0) c++; return c / 2; };   // two seconds, not starting where a wave does
    if (zc(L) !== 200 || zc(R) !== 206 || L[0] !== 0) throw new Error('binaural: ' + zc(L) + ' and ' + zc(R) + ' Hz');
    const w = S.pcm16([new Float32Array(10), new Float32Array(10)], 48000), dv = new DataView(w.buffer);
    if (w.length !== 44 + 40 || dv.getUint16(22, true) !== 2 || dv.getUint32(24, true) !== 48000 || dv.getUint16(32, true) !== 4) throw new Error('WAV header');
  });

  await step('Tools: MD5 and CRC-32, a file\'s kind from its bytes, photo details taken out and the turn kept, PDF page lists, colours and sums (v3.67.0)', async () => {
    const F = await load('src/js/tools/files.js');
    if (F.md5(new TextEncoder().encode('')) !== 'd41d8cd98f00b204e9800998ecf8427e' || F.md5(new TextEncoder().encode('The quick brown fox jumps over the lazy dog')) !== '9e107d9d372bb6826bd81d3542a419d6') throw new Error('MD5');
    if (F.md5(new Uint8Array(1000).fill(97)) !== 'cabe45dcc9ae5b66ba86600cca6b8ba8') throw new Error('MD5 of a long input');
    if (F.crc32(new TextEncoder().encode('123456789')) !== 0xcbf43926) throw new Error('CRC-32');
    if (F.kindOf(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10])).name !== 'PNG image' || F.kindOf(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d])).name !== 'PDF document' || !/Matroska/.test(F.kindOf(new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 1])).name)) throw new Error('kinds');
    const I = await load('src/js/tools/images.js');
    // a JPEG with an EXIF block (camera, GPS, turned) and a comment, then the picture's bytes
    const tiff = [0x49, 0x49, 0x2a, 0, 8, 0, 0, 0, 3, 0, 0x0f, 0x01, 2, 0, 4, 0, 0, 0, 0x41, 0x43, 0x4d, 0, 0x12, 0x01, 3, 0, 1, 0, 0, 0, 6, 0, 0, 0, 0x25, 0x88, 4, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    const app1 = [0xff, 0xe1, 0, 2 + 6 + tiff.length, 0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff];
    const jpg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0x4a, 0x46, ...app1, 0xff, 0xfe, 0, 5, 104, 105, 33, 0xff, 0xda, 0, 2, 1, 2, 3, 0xff, 0xd9]);
    const r = I.stripJpeg(jpg);
    if (!r.found.gps || r.found.make !== 'ACM' || r.found.orientation !== 6 || !r.found.comment) throw new Error('found: ' + JSON.stringify(r.found));
    const again = I.stripJpeg(r.bytes);
    if (again.found.gps || again.found.make || again.found.comment || again.found.orientation !== 6) throw new Error('after: ' + JSON.stringify(again.found));
    if (r.bytes[r.bytes.length - 1] !== 0xd9 || r.bytes.length >= jpg.length) throw new Error('the picture\'s bytes');
    const cols = I.mainColours(new Uint8ClampedArray([255, 0, 0, 255, 250, 5, 0, 255, 0, 0, 255, 255, 0, 0, 250, 255]), 2);
    if (cols.length !== 2 || cols.some(x => Math.abs(x.share - 0.5) > 0.01)) throw new Error('colours: ' + JSON.stringify(cols));
    const P = await load('src/js/tools/pdf.js');
    if (JSON.stringify(P.ranges('1-3, 5, 8-', 9)) !== '[[1,2,3],[5],[8,9]]' || P.ranges('x, 20', 9).length) throw new Error('ranges');
    const N = await load('src/js/tools/numbers.js');
    if (Math.abs(N.convert('temperature', 100, '°C', '°F') - 212) > 1e-9 || Math.abs(N.convert('length', 1, 'mile', 'km') - 1.609344) > 1e-9) throw new Error('units');
    if (Math.abs(N.loanPlan(100000, 6, 360).pay - 599.55) > 0.01) throw new Error('loan: ' + N.loanPlan(100000, 6, 360).pay);
    const net = N.cidrInfo('192.168.1.77/26'); if (net.network !== '192.168.1.64' || net.broadcast !== '192.168.1.127' || net.hosts !== 62 || net.kind !== 'private') throw new Error('CIDR: ' + JSON.stringify(net));
    if (N.between('2026-12-01', '2026-12-08').work !== 5) throw new Error('working days');
    const K = await load('src/js/tools/colour.js');
    if (Math.abs(K.contrastRatio([0, 0, 0], [255, 255, 255]) - 21) > 1e-9 || K.toHex([232, 144, 122]) !== '#e8907a') throw new Error('colour sums');
    const ok = K.toOklch([255, 0, 0]); if (Math.abs(ok[0] - 62.8) > 0.2 || Math.abs(ok[2] - 29.2) > 0.5) throw new Error('OKLCH of red: ' + ok);
    const M = await load('src/js/tools/make.js');
    if (M.wifiText({ ssid: 'a;b', pass: 'p', sec: 'WPA' }) !== 'WIFI:T:WPA;S:a\\;b;P:p;;') throw new Error('wifi: ' + M.wifiText({ ssid: 'a;b', pass: 'p', sec: 'WPA' }));
    const pw = M.makePassword(24, { symbols: false, plain: true }); if (pw.length !== 24 || /[^A-Za-z0-9]/.test(pw) || /[Il1O0o]/.test(pw)) throw new Error('password: ' + pw);
    const k = new TextEncoder().encode('12345678901234567890'); if (await M.totpAt(k, 59000, { digits: 8 }) !== '94287082') throw new Error('TOTP');
  });

  // v3.72.0: a frame loop sleeps through the refreshes it would let go by, and a calm Home draws less
  await step('power: a long wait for a frame is a timer then a refresh, a short one a refresh, and calm slows the backgrounds (v3.72.0)', async () => {
    const Pw = await load('src/js/power.js'), wait = ms => new Promise(z => setTimeout(z, ms));
    let asked = [];
    const raf = f => { asked.push(performance.now()); setTimeout(() => f(performance.now()), 0); return asked.length; };
    let t = performance.now(); await new Promise(res => Pw.frameAfter(res, 5, raf));
    if (asked.length !== 1 || asked[0] - t > 4) throw new Error('a short wait was not a refresh at once: ' + (asked[0] - t).toFixed(1) + ' ms');
    asked = []; t = performance.now(); await new Promise(res => Pw.frameAfter(res, 90, raf));
    if (asked.length !== 1 || !(asked[0] - t > 55 && asked[0] - t < 90)) throw new Error('a long wait asked for its refresh after ' + (asked[0] - t).toFixed(1) + ' ms');
    asked = []; let ran = 0; const h = Pw.frameAfter(() => ran++, 60, raf); Pw.cancelFrame(h, () => {}); await wait(100);
    if (ran || asked.length) throw new Error('a frame cancelled still came');
    Pw.power.calm = true;
    const calm = [Pw.frameGap('decor'), Pw.frameGap('viz')]; Pw.power.calm = false;
    if (calm.join() !== '31,12' || Pw.frameGap('decor') !== 12) throw new Error('calm: ' + calm + ', awake ' + Pw.frameGap('decor'));
  });

  // v3.72.0: the photo tools' own sums, with no page: filters, a background taken off three ways, colour
  // blind sight, ASCII art, a photo's details read from a TIFF made here, an ICO's header, a canvas's limits
  await step('Tools: photo filters, backgrounds taken off, colour blind sight, ASCII art, all of a photo\'s details, an ICO (v3.72.0)', async () => {
    const P = await load('src/js/tools/photo.js'), Q = await load('src/js/tools/picture.js');
    const img = (w, h, f) => { const d = new Uint8ClampedArray(w * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const c = f(x, y); d.set([c[0], c[1], c[2], c[3] ?? 255], (y * w + x) * 4); } return { width: w, height: h, data: d }; };
    const at = (im, x, y) => [...im.data.subarray((y * im.width + x) * 4, (y * im.width + x) * 4 + 4)];
    const run = (name, s, c, o) => P.applyFilter(img(1, 1, () => c), name, s, o).data;
    if (run('invert', 1, [10, 200, 30]).join() !== '245,55,225,255') throw new Error('invert');
    if (run('grey', 0, [10, 200, 30]).join() !== '10,200,30,255') throw new Error('a filter at no strength changes nothing');
    const sep = run('sepia', 1, [255, 255, 255]); if (sep[0] !== 255 || sep[2] > 245) throw new Error('sepia: ' + sep);
    if (run('gamma', 0.5, [37, 128, 250]).join() !== '37,128,250,255') throw new Error('gamma in the middle changes nothing');
    if (run('hue', 0, [200, 60, 30]).slice(0, 3).some((v, i) => Math.abs(v - [200, 60, 30][i]) > 1) || run('hue', 1, [200, 60, 30]).slice(0, 3).some((v, i) => Math.abs(v - [200, 60, 30][i]) > 1)) throw new Error('a whole turn of the hue');
    if (![...run('posterise', 1, [100, 140, 200]).slice(0, 3)].every(v => v === 0 || v === 255)) throw new Error('posterise at full strength: two levels');
    const duo = o => run('duotone', 1, o, { a: '#102030', b: '#f0e0d0' }).slice(0, 3).join();
    if (duo([0, 0, 0]) !== '16,32,48' || duo([255, 255, 255]) !== '240,224,208') throw new Error('duotone: ' + duo([0, 0, 0]) + ' / ' + duo([255, 255, 255]));
    // a plain background: white round a red square, and a white middle inside a red ring stays, unless asked
    const sq = img(10, 10, (x, y) => x > 2 && x < 7 && y > 2 && y < 7 ? [210, 20, 20] : [255, 255, 255]); const k1 = P.keyOut(sq, 'plain', 0.25, 0.3);
    if (k1.bg.join() !== '255,255,255' || at(sq, 0, 0)[3] !== 0 || at(sq, 5, 5)[3] !== 255) throw new Error('a white background: ' + JSON.stringify([k1, at(sq, 0, 0), at(sq, 5, 5)]));
    const ring = () => img(12, 12, (x, y) => { const m = Math.max(Math.abs(x - 5.5), Math.abs(y - 5.5)); return m > 3.5 && m < 5 ? [200, 30, 30] : [255, 255, 255]; });
    const r1 = ring(); P.keyOut(r1, 'plain', 0.25, 0.3); const r2 = ring(); P.keyOut(r2, 'plain', 0.25, 0.3, { joined: false });
    if (at(r1, 0, 0)[3] !== 0 || at(r1, 6, 6)[3] !== 255 || at(r2, 6, 6)[3] !== 0) throw new Error('the white inside the ring: ' + at(r1, 6, 6)[3] + ' kept, ' + at(r2, 6, 6)[3] + ' when not joined');
    const gs = img(2, 1, x => x ? [200, 150, 120] : [20, 230, 30]); P.keyOut(gs, 'green', 0.25, 0.3);
    if (at(gs, 0, 0)[3] !== 0 || at(gs, 1, 0)[3] !== 255) throw new Error('a green screen: ' + at(gs, 0, 0) + ' / ' + at(gs, 1, 0));
    const ink = img(20, 20, x => x === 10 || x === 11 ? [25, 30, 60] : [238, 236, 230]); P.keyOut(ink, 'ink', 0.25, 0.3, { ink: '#111111' });
    if (at(ink, 0, 0)[3] !== 0 || at(ink, 10, 5).join() !== '17,17,17,255') throw new Error('a signature off its paper: ' + at(ink, 0, 0) + ' / ' + at(ink, 10, 5));
    // colour blind sight: red and green closer for a deuteranope, no colour at all is grey, white stays white
    const rg = () => img(3, 1, x => [[230, 30, 30], [30, 180, 40], [255, 255, 255]][x]);
    const dist = im => Math.hypot(...[0, 1, 2].map(i => at(im, 0, 0)[i] - at(im, 1, 0)[i]));
    const d0 = dist(rg()), de = P.seeAs(rg(), 'deutan'), ac = P.seeAs(rg(), 'achroma');
    if (!(dist(de) < d0 * 0.6) || at(de, 2, 0).slice(0, 3).some(v => v < 253) || new Set(at(ac, 0, 0).slice(0, 3)).size !== 1) throw new Error('colour blind sight: ' + [d0, dist(de), at(de, 2, 0), at(ac, 0, 0)].join(' / '));
    // ASCII: dark on the left, light on the right, the trailing spaces gone
    if (P.asciiOf(Float32Array.from({ length: 8 * 4 }, (_, i) => i % 8 < 4 ? 0 : 255), 8, 4, 4) !== '@@') throw new Error('ASCII: ' + JSON.stringify(P.asciiOf(Float32Array.from({ length: 32 }, (_, i) => i % 8 < 4 ? 0 : 255), 8, 4, 4)));
    if (P.palette(new Uint8ClampedArray([250, 0, 0, 255, 255, 5, 0, 255, 0, 0, 250, 255, 0, 5, 255, 255]), 2).map(c => c[0] > 200 ? 'r' : 'b').sort().join() !== 'b,r') throw new Error('a palette of two');
    // a TIFF with a camera, its settings and a place, made here, read bare and from a JPEG's APP1
    const out = [], put = (o, b) => b.forEach((v, i) => { out[o + i] = v; }), le16 = v => [v & 255, v >> 8 & 255], le32 = v => [v & 255, v >> 8 & 255, v >> 16 & 255, v >>> 24 & 255];
    const rat = (n, d) => [...le32(n), ...le32(d)], str = t => [...new TextEncoder().encode(t), 0];
    let end = 8;
    const ifd = list => {
      const o = end; end += 2 + list.length * 12 + 4; put(o, le16(list.length));
      list.forEach(([tag, type, count, b], i) => { const e = o + 2 + i * 12; put(e, [...le16(tag), ...le16(type), ...le32(count)]); if (b.length <= 4) put(e + 8, [...b, 0, 0, 0, 0].slice(0, 4)); else { put(e + 8, le32(end)); put(end, b); end += b.length + (b.length & 1); } });
      put(o + 2 + list.length * 12, le32(0)); return o;
    };
    put(0, [0x49, 0x49, 0x2a, 0, 0, 0, 0, 0]);
    const exif = ifd([[0x829a, 5, 1, rat(1, 250)], [0x829d, 5, 1, rat(28, 10)], [0x8827, 3, 1, le16(400)], [0x9003, 2, 20, str('2026:12:15 10:30:00')]]);
    const gps = ifd([[1, 2, 2, str('N')], [2, 5, 3, [...rat(53, 1), ...rat(2, 1), ...rat(0, 1)]], [3, 2, 2, str('W')], [4, 5, 3, [...rat(7, 1), ...rat(18, 1), ...rat(0, 1)]]]);
    put(4, le32(ifd([[0x010f, 2, 6, str('Canon')], [0x0112, 3, 1, le16(6)], [0x8769, 4, 1, le32(exif)], [0x8825, 4, 1, le32(gps)]])));
    const tiff = Uint8Array.from({ length: end }, (_, i) => out[i] || 0);
    const t = P.exifAll(tiff);
    if (t.tags['Camera maker'] !== 'Canon' || t.tags.Turn !== 6 || Math.abs(t.tags.Exposure - 0.004) > 1e-9 || t.tags.Aperture !== 2.8 || t.tags.ISO !== 400 || t.tags.Taken !== '2026:12:15 10:30:00') throw new Error('the tags: ' + JSON.stringify(t.tags));
    if (!t.gps || Math.abs(t.gps.lat - 53.0333) > 1e-3 || Math.abs(t.gps.lon + 7.3) > 1e-6) throw new Error('the place: ' + JSON.stringify(t.gps));
    const jpg = new Uint8Array([0xff, 0xd8, 0xff, 0xe1, ...[(tiff.length + 8) >> 8, (tiff.length + 8) & 255], 0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff, 0xff, 0xc2, 0, 2, 0xff, 0xda, 0, 2, 0xff, 0xd9]);
    const j = P.exifOf(jpg);
    if (j.found.kind !== 'JPEG' || j.tags['Camera maker'] !== 'Canon' || !j.gps || j.found.progressive !== true) throw new Error('from a JPEG: ' + JSON.stringify(j));
    if (Object.keys(P.exifAll(new Uint8Array([0x4d, 0x4d, 0, 0x2a, 0xff, 0xff, 0xff, 0xff])).tags).length) throw new Error('a broken TIFF');
    // an ICO of two PNGs: 256 written as 0, each one's place and length
    const ico = Q.makeIco([{ size: 16, data: new Uint8Array([1, 2, 3]) }, { size: 256, data: new Uint8Array([4, 5]) }]), dv = new DataView(ico.buffer);
    if (dv.getUint16(2, true) !== 1 || dv.getUint16(4, true) !== 2 || ico[6] !== 16 || ico[22] !== 0 || dv.getUint32(14, true) !== 3 || dv.getUint32(18, true) !== 38 || dv.getUint32(34, true) !== 41 || ico.length !== 43) throw new Error('ICO: ' + [...ico]);
    if (Q.fitBox(40000, 2000).join() !== '16000,800,0.4' || Q.fitBox(20000, 20000)[0] > 10955 || Q.fitBox(300, 200).join() !== '300,200,1') throw new Error('a canvas\'s limits: ' + Q.fitBox(40000, 2000) + ' / ' + Q.fitBox(20000, 20000));
  });

  await step('loudness measured ahead: an album\'s loudness from its songs, by length, used in album mode before a song\'s own', async () => {
    const L = await load('src/js/loudness.js');
    const a = L.albumLoudness([{ lufs: -10, peak: 0.9, dur: 100 }, { lufs: -20, peak: 0.5, dur: 100 }]);
    if (!a || a.lufs !== -12.6 || a.peak !== 0.9) throw new Error('two songs: ' + JSON.stringify(a));
    const b = L.albumLoudness([{ lufs: -10, dur: 300 }, { lufs: -20, dur: 10 }]);
    if (!(b.lufs > -10.5 && b.lufs < -10)) throw new Error('a long song weighs more: ' + JSON.stringify(b));
    if (L.albumLoudness([{ lufs: -10, dur: 100 }, { lufs: NaN, dur: 100 }]) !== null || L.albumLoudness([{ lufs: -10, dur: 100 }]) !== null) throw new Error('a song not measured, or one song alone, gives no album');
    let r = L.levelFor('album', {}, { lufs: -12, peak: 0.5 }, { lufs: -14, peak: 0.9 });
    if (r.db !== -4 || r.from !== 'measured album') throw new Error('album mode with a measured album: ' + JSON.stringify(r));
    r = L.levelFor('album', { rgAlbum: -6, rgAlbumPeak: 0.8 }, { lufs: -12 }, { lufs: -14 });
    if (r.db !== -6 || r.from !== 'album tags') throw new Error('album tags first: ' + JSON.stringify(r));
    r = L.levelFor('track', {}, { lufs: -12, peak: 0.5 }, { lufs: -14 });
    if (r.db !== -6 || r.from !== 'measured') throw new Error('song mode keeps the song\'s own: ' + JSON.stringify(r));
    // the leveller takes what was measured ahead, and an album from its peers
    const lv = new L.Leveller(null, { tags: p => ({ a: { album: 'X' }, b: { album: 'X' } }[p] || null), peers: () => [{ path: 'a', dur: 100 }, { path: 'b', dur: 100 }] });
    lv.addAhead({ a: { lufs: -10, peak: 0.9 }, b: { lufs: -20, peak: 0.5 }, c: { lufs: NaN } });
    lv.mode = 'track'; if (lv.level('b').db !== 2 || lv.level('b').from !== 'measured') throw new Error('a song measured ahead: ' + JSON.stringify(lv.level('b')));
    lv.mode = 'album'; if (lv.level('b').db !== -5.4 || lv.level('b').from !== 'measured album') throw new Error('its album: ' + JSON.stringify(lv.level('b')));
    if (lv.ahead.c) throw new Error('a measurement that is not a number was kept');
  });

  await step('the phone\'s OPRA reader finds headphones and reads a curve as the desktop\'s does', async () => {
    const o = await load('src/js/modules/opra-db.js');
    const text = [
      { type: 'vendor', id: 'sennheiser', data: { name: 'Sennheiser' } },
      { type: 'product', id: 'hd600', data: { name: 'HD 600', vendor_id: 'sennheiser', type: 'headphones', subtype: 'over_the_ear' } },
      { type: 'product', id: 'hd650', data: { name: 'HD 650', vendor_id: 'sennheiser' } },
      { type: 'eq', id: 'hd600-x', data: { type: 'parametric_eq', product_id: 'hd600', author: 'oratory1990', details: 'Harman', parameters: { gain_db: -6.1, bands: [{ type: 'low_shelf', frequency: 105, gain_db: 5.5, q: 0.71 }, { type: 'peak_dip', frequency: 2500, gain_db: -2, q: 1.2 }, { type: 'band_pass', frequency: 300, gain_db: 1 }] } } },
    ].map(x => JSON.stringify(x)).join('\n') + '\nnot json\n';
    const db = o.parse(text), found = o.search(db, 'senn 600');
    if (found.length !== 1 || found[0].vendor !== 'Sennheiser' || found[0].eqs[0].author !== 'oratory1990') throw new Error('search: ' + JSON.stringify(found));
    if (o.search(db, 'hd 650').length !== 0) throw new Error('headphones with no curve are not offered');
    const c = o.curve(db, 'hd600-x');
    if (c.name !== 'Sennheiser HD 600' || c.gain !== -6.1 || c.bands.length !== 2 || c.bands[0][0] !== 'lowshelf' || c.skipped !== 1) throw new Error('the curve: ' + JSON.stringify(c));
  });

  // v3.71.0: films and series
  await step('film names: episodes from S01E02, 1x02, a season\'s folder and a folder of numbered files; films with their year; extras and samples left out', async () => {
    const F = await load('src/js/modules/film-names.js');
    const P = p => F.parseName(p);
    const ep = (p, show, s, e, title) => { const i = P(p); if (!i || i.kind !== 'episode' || i.show !== show || i.season !== s || i.episode !== e || (title !== undefined && i.title !== title)) throw new Error(p + ': ' + JSON.stringify(i)); };
    ep('D:/TV/Breaking Bad/Season 1/Breaking.Bad.S01E02.Cats.in.the.Bag.720p.BluRay.x264.mkv', 'Breaking Bad', 1, 2, 'Cats in the Bag');
    ep('D:/TV/Breaking Bad/Season 1/S01E03.mkv', 'Breaking Bad', 1, 3, null);
    ep('D:/TV/The Office (US)/Series 2/02 - The Fire.mp4', 'The Office (US)', 2, 2, 'The Fire');
    ep('D:/TV/The Office (US)/Season 3/Episode 4.mkv', 'The Office (US)', 3, 4);
    ep('D:/TV/Show/show.1x05.title.avi', 'Show', 1, 5);
    if (P('D:/TV/Show/Show S02E05E06 Double.mkv').last !== 6) throw new Error('a double episode');
    const film = (p, title, year) => { const i = P(p); if (!i || i.kind !== 'film' || i.title !== title || (i.year || null) !== year) throw new Error(p + ': ' + JSON.stringify(i)); };
    film('D:/Films/The.Matrix.1999.1080p.BluRay.x264-GROUP.mkv', 'The Matrix', 1999);
    film('D:/Films/Blade Runner 2049 (2017).mkv', 'Blade Runner 2049', 2017);
    film('D:/Films/2001 A Space Odyssey (1968) [1080p].mp4', '2001 A Space Odyssey', 1968);
    film('C:/Down/12. Battle of Assassin.mkv', 'Battle of Assassin', null);
    if (P('D:/Films/Extras/Making of.mkv') !== null || P('D:/Films/Movie.Name.2010.sample.mkv') !== null) throw new Error('extras or a sample was kept');
    const files = ['D:/TV/Breaking Bad/Season 1/S01E03.mkv', 'D:/TV/Breaking Bad/Season 2/Breaking.Bad.S02E01.mkv', 'D:/TV/Breaking Bad/Season 1/Breaking.Bad.S01E02.mkv',
      'D:/Anime/Kimi/01. Start.mkv', 'D:/Anime/Kimi/03. End.mkv', 'D:/Anime/Kimi/02. Middle.mkv', 'D:/Films/Inception.mkv', 'D:/Films/Top/1. One.mkv'].map(path => ({ path }));
    const lib = F.buildLibrary(files);
    const names = lib.shows.map(s => s.name + ':' + s.episodes.map(e => F.episodeLabel(e.info)).join(','));
    if (names.join('|') !== 'Breaking Bad:S1 E2,S1 E3,S2 E1|Kimi:S1 E1,S1 E2,S1 E3') throw new Error('the shows: ' + names.join('|'));
    if (lib.films.map(f => f.info.title).join() !== 'Inception,One') throw new Error('the films: ' + lib.films.map(f => f.info.title));
    const bb = lib.shows[0];
    if (F.nextIn(bb, 'D:\\TV\\Breaking Bad\\Season 1\\S01E03.mkv')?.path !== 'D:/TV/Breaking Bad/Season 2/Breaking.Bad.S02E01.mkv') throw new Error('the next episode, across seasons and slashes');
    if (F.nextIn(bb, 'D:/TV/Breaking Bad/Season 2/Breaking.Bad.S02E01.mkv') !== null) throw new Error('after the last episode there is no next');
  });

  await step('what you are watching: watched, up next, Continue watching from the history, how far in', async () => {
    const W = await load('src/js/modules/watching.js');
    const recs = [
      { key: 'd:/a.mkv', path: 'D:\\a.mkv', lastPosition: 600, duration: 6000, lastPlayed: 30, kind: 'video' },     // part of the way
      { key: 'd:/b.mkv', path: 'D:/b.mkv', lastPosition: 20, duration: 6000, lastPlayed: 40, kind: 'video' },         // only just started
      { key: 'd:/c.mkv', path: 'D:/c.mkv', lastPosition: 5900, duration: 6000, lastPlayed: 50, kind: 'video' },       // as good as finished
      { key: 'd:/song.mp3', path: 'D:/song.mp3', lastPosition: 100, duration: 200, lastPlayed: 60, kind: 'audio' },   // a song
      { key: 'http://x', path: 'http://x/s.m3u8', lastPosition: 900, duration: 3000, lastPlayed: 70, kind: 'video' }, // a stream
    ];
    let list = W.continueList(recs);
    if (list.length !== 1 || list[0].path !== 'D:\\a.mkv' || list[0].kind !== 'resume') throw new Error('continue: ' + JSON.stringify(list));
    W.setUpNext('Show', 'D:/show/S01E02.mkv', 'D:/show/S01E01.mkv');
    list = W.continueList(recs);
    if (list.length !== 2 || list[0].kind !== 'next' || list[0].show !== 'Show') throw new Error('the next episode first, as the newest: ' + JSON.stringify(list));
    W.setUpNext('Show', 'D:/show/S01E03.mkv', 'D:/show/S01E02.mkv');
    if (W.upNext().filter(x => x.show === 'Show').length !== 1) throw new Error('a show keeps one next episode');
    W.started('D:\\show\\S01E03.mkv');
    if (W.upNext().length) throw new Error('a started episode is still up next');
    W.setWatched('D:/a.mkv');
    if (!W.isWatched('D:\\a.mkv') || W.continueList(recs).length) throw new Error('a watched film is still in Continue watching');
    const at = W.progressMap(recs);
    if (at('D:/a.mkv') !== 1 || Math.abs(at('d:/b.mkv') - 20 / 6000) > 1e-9 || at('D:/none.mkv') !== 0) throw new Error('how far in');
    W.setWatched('D:/a.mkv', false);
    if (W.isWatched('D:/a.mkv')) throw new Error('could not be marked as not watched');
    if (!JSON.parse(localStorage.getItem('bm_watched') || '{}') || localStorage.getItem('bm_up_next') == null) throw new Error('nothing was kept');
  });

  await step('chapters: openings, recaps and credits found by name, each chapter\'s end, and when the next episode\'s card shows', async () => {
    const E = await load('src/js/app/episodes.js');
    const k = t => E.chapterKind(t);
    const want = { 'Intro': 'intro', 'Opening': 'intro', 'OP': 'intro', 'Opening Credits': 'intro', 'Recap': 'recap', 'Previously on': 'recap', 'End Credits': 'credits', 'Ending': 'credits', 'ED': 'credits', 'Outro': 'credits', 'Chapter 3': '', 'Post-Intro': '', '': '' };
    for (const [t, v] of Object.entries(want)) if (k(t) !== v) throw new Error(`"${t}" is "${k(t)}", not "${v}"`);
    const cs = E.chaptersOf([{ title: 'Recap', time: 0 }, { title: 'Intro', time: 60 }, { title: 'Part A', time: 150 }, { title: 'Credits', time: 1300 }, { title: 'Preview', time: 1380 }], 1400);
    if (cs.map(c => c.kind).join() !== 'recap,intro,,credits,' || cs[1].end !== 150 || cs[4].end !== 1400) throw new Error('chapters: ' + JSON.stringify(cs));
    if (E.cardAt(cs, 1400) !== 1300) throw new Error('the card at the credits: ' + E.cardAt(cs, 1400));
    if (E.cardAt([], 1400) !== 1385) throw new Error('the card 15 seconds before the end');
    if (E.cardAt([], 90) !== null) throw new Error('a clip under two minutes gets no card');
    if (E.cardAt(E.chaptersOf([{ title: 'Credits', time: 100 }, { title: 'Story', time: 200 }], 1400), 1400) !== 1385) throw new Error('credits early in a file are not the end');
  });

  const bad = results.filter(r => !r).length;
  console.log(`\n${results.length - bad}/${results.length} checks passed.\n`);
  process.exit(bad ? 1 : 0);
}

main().catch(e => { console.error(e); process.exit(1); });

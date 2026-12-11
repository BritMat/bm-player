#!/usr/bin/env node
/**
 * The phone's guide reader (src/js/modules/xmltv.js, v3.69.0) against the
 * desktop's (main/tv-guide.js, its worker): one XMLTV guide, with the
 * awkward parts guides have, read through both, and every answer compared.
 *
 * The desktop's worker is run as the app runs it, from its own source in a
 * worker thread, with Electron stood in for (it is asked for nothing).
 *
 *   node scripts/guide-parity.mjs
 */
import { createRequire } from 'node:module';
import { Worker } from 'node:worker_threads';
import zlib from 'node:zlib';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const Module = require('node:module');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'bm-guide-'));
const real = Module._load;
Module._load = function (req, ...a) { return req === 'electron' ? { app: { getPath: () => TMP }, net: {} } : real.call(this, req, ...a); };
const desk = require(path.join(ROOT, 'main', 'tv-guide.js'));
Module._load = real;
const { guideReader, keyFor } = await import(pathToFileURL(path.join(ROOT, 'src', 'js', 'modules', 'xmltv.js')).href);

let fails = 0;
const ok = (c, what) => { console.log((c ? '  ok   ' : '  FAIL ') + what); if (!c) fails++; };

// ── the guide: what real ones do ────────────────────────────────────
const T0 = Math.floor(Date.UTC(2026, 11, 10, 12, 0, 0) / 1000);
const ts = (t, zone = '+0000') => { const d = new Date((t + (zone === '+0100' ? 3600 : zone === '-0500' ? -5 * 3600 : 0)) * 1000); const p = n => String(n).padStart(2, '0'); return `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())} ${zone}`; };
const prog = (ch, s, e, title, more = '', zone = '+0000') => `<programme start="${ts(s, zone)}" stop="${ts(e, zone)}" channel="${ch}"><title lang="en">${title}</title>${more}</programme>`;
const xml = ['<?xml version="1.0" encoding="UTF-8"?>', '<!DOCTYPE tv SYSTEM "xmltv.dtd">', '<tv generator-info-name="test">',
  '<channel id="news.one"><display-name>News One HD</display-name><icon src="https://logo.example/n1.png"/></channel>',
  '<channel id="films.uk"><display-name lang="en">Films &amp; More</display-name><display-name>Films+</display-name></channel>',
  '<channel id="sport.x"><display-name>Sport X</display-name></channel>',
  '<channel id="not.asked"><display-name>Nobody Asked</display-name></channel>',
  '<channel id="empty"/>'];
for (let k = -6; k < 10; k++) xml.push(prog('news.one', T0 + k * 1800, T0 + (k + 1) * 1800, 'News at ' + k, k === 0 ? '<sub-title>The &lt;main&gt; stories</sub-title><desc><![CDATA[Headlines & weather, <live>.]]></desc><category>News</category><episode-num system="onscreen">S1 E' + k + '</episode-num>' : ''));
// films in another time zone, one overlapping the next, one with no stop
xml.push(prog('films.uk', T0 - 7200, T0 + 1800, 'Long Film', '<category>Film</category>', '+0100'));
xml.push(prog('films.uk', T0, T0 + 5400, 'Overlapping Film', '', '+0100'));
xml.push(`<programme start="${ts(T0 + 5400, '-0500')}" channel="films.uk"><title>No End Given</title></programme>`);
// sport by its name only in the playlist, with entities and a long title
xml.push(prog('sport.x', T0 - 900, T0 + 2700, 'Match &#8211; Final ' + 'x'.repeat(200)));
xml.push(prog('sport.x', T0 + 2700, T0 + 6300, 'After the &quot;match&quot;'));
// not asked for, outside the days kept, a self-closed programme, no title
xml.push(prog('not.asked', T0, T0 + 600, 'Unwanted'));
xml.push(prog('news.one', T0 - 10 * 86400, T0 - 10 * 86400 + 600, 'Too old'));
xml.push(`<programme start="${ts(T0)}" stop="${ts(T0 + 60)}" channel="news.one"/>`);
xml.push(prog('news.one', T0 + 20 * 3600, T0 + 21 * 3600, ''));
xml.push('</tv>');
const body = Buffer.from(xml.join('\n'));
const want = [['news.one', 'News One', ''], ['', 'Films & More', ''], ['', 'Sport X HD', ''], ['missing.id', 'Not There', '']];
const keep = { keepFrom: T0 - 3 * 86400, keepTo: T0 + 4 * 86400 };

// ── through the desktop's worker ─────────────────────────────────────
async function desktop (bytes) {
  const w = new Worker(`(${desk.workerMain.toString()})()`, { eval: true });
  let rid = 0; const waits = new Map();
  w.on('message', m => { if (m.rid && waits.has(m.rid)) { waits.get(m.rid)(m); waits.delete(m.rid); } });
  const ask = msg => new Promise(r => { const id = ++rid; waits.set(id, r); w.postMessage({ ...msg, rid: id }); });
  await ask({ type: 'begin', job: 1, want, ...keep, src: ['test'] });
  for (let i = 0; i < bytes.length; i += 777) w.postMessage({ type: 'chunk', job: 1, buf: new Uint8Array(bytes.subarray(i, i + 777)) });   // in awkward pieces
  await ask({ type: 'next', job: 1 });
  const end = await ask({ type: 'end', job: 1, file: path.join(TMP, 'g.json'), key: 'k' });
  const q = async (type, o) => (await ask({ type, ...o })).r;
  const out = { gids: end.gids, info: end.info, now: await q('now', { gids: end.gids, t: T0 + 60 }), range: await q('range', { gids: end.gids, from: T0 - 3600, to: T0 + 7200 }),
    detail: await q('detail', { gid: 'news.one', s: T0 }), none: await q('detail', { gid: 'news.one', s: T0 + 1 }) };
  await w.terminate();
  return out;
}

// ── through the phone's reader, fed as the phone's worker feeds it ───
async function phone (bytes) {
  const g = guideReader();
  g.begin({ want, ...keep, src: ['test'] });
  let stream = new Blob([bytes]).stream();
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) stream = stream.pipeThrough(new DecompressionStream('gzip'));
  const rd = stream.pipeThrough(new TextDecoderStream('utf-8')).getReader();
  for (;;) { const { done, value } = await rd.read(); if (done) break; for (let i = 0; i < value.length; i += 501) g.feedText(value.slice(i, i + 501)); }
  g.nextSource();
  g.finish();
  const gids = g.match(want);
  return { gids, info: g.info(), now: g.now(gids, T0 + 60), range: g.range(gids, T0 - 3600, T0 + 7200), detail: g.detail('news.one', T0), none: g.detail('news.one', T0 + 1), dump: g.dump(keyFor(['test'], want)) };
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const strip = i => i && { ...i, at: 0 };
for (const [label, bytes] of [['plain', body], ['gzipped', zlib.gzipSync(body)]]) {
  console.log('\n' + label);
  const d = await desktop(bytes), p = await phone(bytes);
  ok(same(d.gids, p.gids) && d.gids.join() === 'news.one,films.uk,sport.x,', 'the same channels matched, by id and by name: ' + p.gids.join());
  ok(same(strip(d.info), strip(p.info)), 'the same counts and span: ' + JSON.stringify(strip(p.info)));
  ok(same(d.now, p.now), 'the same now and next on each channel');
  ok(same(d.range, p.range), 'the same stretch of the day on each channel');
  ok(same(d.detail, p.detail) && /Headlines & weather, <live>\./.test(p.detail?.desc) && p.detail?.sub === 'The <main> stories' && p.detail?.ep === 'S1 E0', 'the same programme in full, its CDATA and entities read');
  ok(d.none === null && p.none === null, 'and no programme for a time that is not a start');
  ok(p.range[1].every((x, i, l) => !l[i + 1] || x.e <= l[i + 1].s), 'an overlap cut, so one time finds one programme');
  ok(p.range[2][0].t.length === 160 && p.range[2][0].t.endsWith('…') && /Match – Final/.test(p.range[2][0].t), 'a long title cut, a numbered entity read');
  const g2 = guideReader(); ok(g2.load(JSON.parse(JSON.stringify(p.dump)), keyFor(['test'], want)) && same(g2.now(p.gids, T0 + 60), p.now), 'kept and read again, it answers the same');
  ok(!guideReader().load(p.dump, 'another key'), 'a kept guide for other channels is not taken');
}
fs.rmSync(TMP, { recursive: true, force: true });
if (fails) { console.log(`\nguide-parity: ${fails} failed`); process.exit(1); }
console.log('\nguide-parity: the phone and the desktop read guides alike');

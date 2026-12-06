/**
 * The TV guide's small pieces for the page (v3.65.0): the address of a past
 * programme (catch-up), times and days for the grid. The guide itself is read
 * and asked in the main process (main/tv-guide.js); the tab is app/tv-tab.js.
 *
 * Catch-up, as playlists write it on a channel (or once on #EXTM3U):
 *
 *   catchup="default"  catchup-source is the whole address of the programme
 *   catchup="append"   catchup-source is added to the channel's address
 *   catchup="shift"    ?utc=<start>&lutc=<now> added to the channel's address
 *   catchup="flussonic" (or "fs")  index.m3u8 becomes index-<start>-<length>.m3u8,
 *                      and an mpegts address timeshift_abs-<start>.ts
 *   catchup="xc"       an Xtream address /live/u/p/1.ts becomes
 *                      /timeshift/u/p/<minutes>/<Y-m-d:H-M>/1.ts
 *   catchup-days, timeshift or tvg-rec: how many days back it goes
 *
 * In a catchup-source: {utc} {start} ${start} the start, {utcend} {end}
 * ${end} the end, {lutc} {now} {timestamp} ${timestamp} now, all in Unix
 * seconds; {duration} ${duration} the length in seconds, {duration:60} in
 * minutes (any divider); {offset} ${offset} how long ago it started; {Y} {m}
 * {d} {H} {M} {S} the start's date and time (UTC), and {utc:Y-m-d H:M:S} the
 * same in one.
 */

const pad = n => String(n).padStart(2, '0');

/** A start's parts, in UTC. */
function parts (t) {
  const d = new Date(t * 1000);
  return { Y: d.getUTCFullYear(), m: pad(d.getUTCMonth() + 1), d: pad(d.getUTCDate()), H: pad(d.getUTCHours()), M: pad(d.getUTCMinutes()), S: pad(d.getUTCSeconds()) };
}

/** {name} and ${name} in a template filled in for a programme. */
export function fillCatchup (tpl, start, end, now) {
  const p = parts(start), dur = Math.max(1, Math.round(end - start)), off = Math.max(0, Math.round(now - start));
  const val = (k, arg) => {
    const div = arg && /^\d+$/.test(arg) ? +arg : 1;
    switch (k.toLowerCase()) {
      case 'utc': case 'start': if (arg && !/^\d+$/.test(arg)) return arg.replace(/[YmdHMS]/g, c => p[c]); return String(Math.floor(start));
      case 'utcend': case 'end': return String(Math.floor(end));
      case 'lutc': case 'now': case 'timestamp': return String(Math.floor(now));
      case 'duration': return String(Math.round(dur / div));
      case 'offset': return String(Math.round(off / div));
      case 'y': return k === 'Y' ? String(p.Y) : null;
      default: return k.length === 1 && 'YmdHMS'.includes(k) ? String(p[k]) : null;
    }
  };
  return String(tpl).replace(/\$?\{([A-Za-z_]+)(?::([^}]*))?\}/g, (m, k, arg) => val(k, arg) ?? m);
}

/**
 * The address to play a programme that has started (s, e: its start and end
 * in Unix seconds) from its beginning, or null when the channel has no
 * catch-up, the programme is too far back, or it has not started.
 */
export function catchupUrl (ch, s, e, now = Date.now() / 1000) {
  const c = ch?.cu; if (!c || !ch.url) return null;
  if (!(s < now)) return null;
  if (c.days > 0 && s < now - c.days * 86400 - 60) return null;
  const type = c.type || (c.source ? (/^[a-z]+:\/\//i.test(c.source) ? 'default' : 'append') : 'shift');
  const url = ch.url, dur = Math.max(60, Math.round(Math.min(e, now) - s) || 60);
  switch (type) {
    case 'default': return c.source ? fillCatchup(c.source, s, e, now) : null;
    case 'append': return c.source ? url + fillCatchup(c.source, s, e, now) : null;
    case 'shift': case 'timeshift': return url + (url.includes('?') ? '&' : '?') + `utc=${Math.floor(s)}&lutc=${Math.floor(now)}`;
    case 'flussonic': case 'flussonic-hls': case 'flussonic-ts': case 'fs': {
      const q = url.indexOf('?'), base = q < 0 ? url : url.slice(0, q), tail = q < 0 ? '' : url.slice(q);
      const hls = /^(.*\/)([^/]+?)\.m3u8$/.exec(base);
      if (hls) return `${hls[1]}${hls[2] === 'mono' ? 'mono' : 'index'}-${Math.floor(s)}-${dur}.m3u8${tail}`;
      const ts = /^(.*\/)(mpegts|[^/]+\.ts)$/.exec(base);
      if (ts) return `${ts[1]}timeshift_abs-${Math.floor(s)}.ts${tail}`;
      return `${base.replace(/\/$/, '')}/timeshift_abs-${Math.floor(s)}.ts${tail}`;
    }
    case 'xc': {
      const m = /^(https?:\/\/[^/]+)\/(?:live\/)?([^/]+)\/([^/]+)\/(\d+)(\.\w+)?(\?.*)?$/.exec(url);
      if (!m) return null;
      const p = parts(s);
      return `${m[1]}/timeshift/${m[2]}/${m[3]}/${Math.ceil(dur / 60)}/${p.Y}-${p.m}-${p.d}:${p.H}-${p.M}/${m[4]}${m[5] || '.ts'}${m[6] || ''}`;
    }
    default: return null;
  }
}

/** "21:30" in this computer's time (the guide's own shift for the channel added). */
export function clock (t, shiftHours = 0) {
  const d = new Date((t + shiftHours * 3600) * 1000);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Midnight at the start of the day t is in, this computer's time, in Unix seconds. */
export function dayStart (t) { const d = new Date(t * 1000); d.setHours(0, 0, 0, 0); return d.getTime() / 1000; }

/** "Today", "Tomorrow", "Yesterday", or "Wed 9" for a day's start. */
export function dayName (t, now = Date.now() / 1000) {
  const k = Math.round((dayStart(t) - dayStart(now)) / 86400);
  if (k === 0) return 'Today';
  if (k === 1) return 'Tomorrow';
  if (k === -1) return 'Yesterday';
  const d = new Date(t * 1000);
  return d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric' });
}

/** How far through a programme t is, 0 to 1. */
export const through = (p, t) => p ? Math.max(0, Math.min(1, (t - p.s) / Math.max(1, p.e - p.s))) : 0;

/**
 * What a video file is, from its name and its folder (v3.71.0): an episode
 * of a series (its show, season and number) or a film (its title and year).
 * The Films tab builds its library from these, and the player finds the
 * next episode with them.
 *
 * An episode is known by:
 *   - S01E02, S1E2, S01E02E03 or 1x02 in its name. The show is the name
 *     before it, or the folder's when the name starts with it.
 *   - a number in a season's folder ("Season 2", "Series 2", "S02"), as in
 *     "02 - Title.mkv" or "Episode 2.mkv". The show is the folder above.
 *   - a number at the start of its name ("12. Title", "12 - Title") or after
 *     a dash ("Show - 12"), when three or more files of its folder are
 *     numbered so (byFolder, as one file alone cannot say). The show is the
 *     folder's name, or the name before the dash.
 * Everything else is a film. The words a release adds (1080p, BluRay, x265...)
 * are taken off, and a year in the name becomes the film's year.
 *
 * Pure functions, no page and no files: the checks run them as they are.
 */

const RELEASE = /\b(2160p|1080p|1080i|720p|576p|480p|4k|uhd|hdr10?\+?|dv|dolby ?vision|10 ?bit|8 ?bit|x26[45]|h\.?26[45]|hevc|avc|av1|xvid|divx|bluray|blu ray|bdrip|brrip|bdremux|web ?dl|web ?rip|webrip|hdrip|dvdrip|dvd ?scr|hdtv|pdtv|remux|aac(2 0|5 1)?|ac3|eac3|e ac3|ddp?(2 0|5 1|7 1)?|dts(-hd)?|truehd|atmos|flac|opus|yify|yts|rarbg|proper|repack|extended|unrated|remastered|imax|internal|limited|nf|amzn|dsnp|hmax|atvp|multi|dual audio|subbed|dubbed)\b/i;
const SEASON_DIR = /^(?:season|series|staffel|saison|temporada|stagione)[\s._-]*(\d{1,3})$|^s(\d{1,3})$/i;
const EXTRAS_DIR = /^(extras?|featurettes?|behind the scenes|deleted scenes|interviews|specials?|trailers?|samples?|shorts?|bonus)$/i;

const slash = p => String(p || '').replace(/\\/g, '/');
/** The last part of a path, and the folders above it, nearest first. */
export function partsOf (path) {
  const segs = slash(path).split('/').filter(Boolean);
  const file = segs.pop() || '';
  return { file, base: file.replace(/\.[a-z0-9]{1,5}$/i, ''), folders: segs.reverse() };
}
/** A show's name as the library keys it: lower case, letters and digits, single spaces. */
export const keyOf = s => String(s || '').toLowerCase().replace(/&/g, 'and').replace(/['’`]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** A name with dots and underscores as spaces, the release's words and anything in brackets taken off. */
export function tidy (s, { keepYear = false } = {}) {
  let n = String(s || '').replace(/[._]+/g, ' ').replace(/\[[^\]]*\]|\{[^}]*\}/g, ' ');
  const m = RELEASE.exec(n);
  if (m && m.index > 0) n = n.slice(0, m.index);
  if (!keepYear) n = n.replace(/[([]?\b(19\d{2}|20\d{2})\b[)\]]?\s*$/, '');
  return n.replace(/\(\s*\)/g, ' ').replace(/^[\s\-–—:.]+|[\s\-–—:.([]+$/g, '').replace(/\s+/g, ' ').trim();
}

/** A film's title and year from its name: "The.Matrix.1999.1080p.BluRay" is The Matrix, 1999. */
export function filmOf (base) {
  const n = String(base || '').replace(/[._]+/g, ' ').replace(/\[[^\]]*\]/g, ' ');
  // the year is the last 19xx or 20xx before the release's words, in brackets or not
  const cut = RELEASE.exec(n), head = cut && cut.index > 0 ? n.slice(0, cut.index) : n;
  let year = null, title = head;
  const ys = [...head.matchAll(/(?:^|[\s(])((?:19|20)\d{2})(?=[\s)]|$)/g)];
  const y = ys.length ? ys[ys.length - 1] : null;
  if (y && y.index > 0) { year = +y[1]; title = head.slice(0, y.index); }
  title = tidy(title, { keepYear: true }) || tidy(n) || String(base || '');
  return { title, year };
}

/**
 * One file: { kind: 'episode', show, showKey, season, episode, last (a double episode's second), title }
 * or { kind: 'film', title, year } or null for a folder of extras. Numbered files that need their
 * folder to say (byFolder) come back as films here, with a number: { kind: 'film', ..., num, numShow }.
 */
export function parseName (path) {
  const { base, folders } = partsOf(path);
  if (folders.some(f => EXTRAS_DIR.test(f.trim()))) return null;
  if (/\bsample\b/i.test(base) && !/\bsamples?\b.*\b(of|from)\b/i.test(base)) return null;
  const n = base.replace(/[._]+/g, ' ');
  const seasonDir = folders[0] ? SEASON_DIR.exec(folders[0].trim()) : null;
  const dirSeason = seasonDir ? +(seasonDir[1] || seasonDir[2]) : null;
  const showDir = seasonDir ? folders[1] : folders[0];

  // S01E02, S1E2, S01E02E03, S01E02-E03, 1x02
  let m = n.match(/^(.*?)\b[sS](\d{1,3})[\s-]*[eE](\d{1,4})(?:[\s-]*[eE]?(\d{1,4}))?(?!\d)(.*)$/) || n.match(/^(.*?)\b(\d{1,2})x(\d{2,3})(?!\d)()(.*)$/);
  if (m) {
    const [, before, s, e, e2, after] = m;
    let show = tidy(before);
    const dirName = tidy(showDir || '');
    // the folder's spelling when it names the same show ("show.1x05" in a folder "Show"), or the folder's name when the file has none
    if (!show || (dirName && keyOf(dirName) === keyOf(show))) show = dirName || show || 'Unknown show';
    const last = e2 && +e2 > +e && +e2 - +e < 5 ? +e2 : null;
    return { kind: 'episode', show, showKey: keyOf(show), season: +s, episode: +e, last, title: tidy(after.replace(/^[\s\-–—:.]+/, '')) || null };
  }
  // in a season's folder: "Episode 2", "Ep 02", "E02", or a number first
  if (seasonDir) {
    m = n.match(/^(?:.*?\b)?(?:episode|ep|e)[\s.-]*(\d{1,4})(?!\d)(.*)$/i) || n.match(/^(\d{1,4})(?!\d)(?:\s*[-–—.:)]\s*|\s+)(.*)$/);
    if (m) {
      const show = tidy(showDir || '') || 'Unknown show';
      return { kind: 'episode', show, showKey: keyOf(show), season: dirSeason, episode: +m[1], last: null, title: tidy(m[2]) || null };
    }
  }
  // "Episode 12" anywhere, with the show before it
  m = n.match(/^(.*?)\b(?:episode|ep)[\s.-]*(\d{1,4})(?!\d)(.*)$/i);
  if (m && tidy(m[1])) {
    const show = tidy(m[1]);
    return { kind: 'episode', show, showKey: keyOf(show), season: 1, episode: +m[2], last: null, title: tidy(m[3].replace(/^[\s\-–—:.]+/, '')) || null };
  }
  const film = { kind: 'film', ...filmOf(base) };
  // a number the folder may make an episode: "12. Title", "12 - Title", or "Show - 12"
  m = n.match(/^(\d{1,3})(?!\d)\s*[.\-–—)]\s*(.+)$/) || n.match(/^(\d{1,3})\s+(\D.*)$/);
  if (m && !/^(19|20)\d{2}$/.test(m[1])) return { ...film, title: tidy(m[2]) || film.title, num: +m[1], numShow: null, numTitle: tidy(m[2]) };
  m = n.match(/^(.*?\S)\s+[-–—]\s+(\d{1,4})(?!\d)(?:\s*[-–—]\s*(.*))?/);
  if (m && tidy(m[1])) return { ...film, num: +m[2], numShow: tidy(m[1]), numTitle: m[3] ? tidy(m[3]) : null };
  return film;
}

/**
 * Every file of a library, each parsed, with the numbered files of a folder made episodes where three or
 * more of them are numbered alike. files: [{ path, ... }]. Returns the same objects with .info.
 */
export function byFolder (files) {
  const out = files.map(f => ({ ...f, info: parseName(f.path) })).filter(f => f.info);
  const groups = new Map();
  for (const f of out) {
    if (f.info.kind !== 'film' || f.info.num == null) continue;
    const { folders } = partsOf(f.path);
    const key = slash(f.path).replace(/\/[^/]*$/, '') + '\n' + (f.info.numShow ? keyOf(f.info.numShow) : '');
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({ f, folder: folders[0] || '' });
  }
  for (const list of groups.values()) {
    if (list.length < 3 || new Set(list.map(x => x.f.info.num)).size < 3) continue;
    for (const { f, folder } of list) {
      const i = f.info, show = i.numShow || tidy(folder) || 'Unknown show';
      // a folder named "Show Season 2" or "Show S2" says its season
      const sm = !i.numShow && folder.match(/^(.*?)[\s._-]+(?:season|series|s)[\s._-]*(\d{1,2})$/i);
      const name = sm && tidy(sm[1]) ? tidy(sm[1]) : show;
      f.info = { kind: 'episode', show: name, showKey: keyOf(name), season: sm ? +sm[2] : 1, episode: i.num, last: null, title: i.numTitle || null };
    }
  }
  return out;
}

const natural = (a, b) => String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' });
/** Episodes in the order they are watched: season, number, then name. */
export const episodeOrder = (a, b) => (a.info.season - b.info.season) || (a.info.episode - b.info.episode) || natural(a.path, b.path);

/**
 * The library: shows (each with its seasons and episodes in order) and films, from scanned files.
 * files: [{ path, size, mtime, added }]. A show is the same show in any folder.
 */
export function buildLibrary (files) {
  const all = byFolder(files || []);
  const shows = new Map(), films = [];
  for (const f of all) {
    if (f.info.kind === 'film') { films.push(f); continue; }
    const k = f.info.showKey;
    if (!shows.has(k)) shows.set(k, { key: k, name: f.info.show, episodes: [], added: 0 });
    const s = shows.get(k);
    s.episodes.push(f);
    s.added = Math.max(s.added, f.added || f.mtime || 0);
    // the name most of its files spell it with: the longest among equals is the fullest
    const lower = x => x === x.toLowerCase();
    if (keyOf(f.info.show) === k && (f.info.show.length > s.name.length || (lower(s.name) && !lower(f.info.show)))) s.name = f.info.show;
  }
  const list = [...shows.values()].map(s => {
    s.episodes.sort(episodeOrder);
    const seasons = new Map();
    for (const e of s.episodes) { if (!seasons.has(e.info.season)) seasons.set(e.info.season, []); seasons.get(e.info.season).push(e); }
    s.seasons = [...seasons.entries()].sort((a, b) => a[0] - b[0]).map(([n, eps]) => ({ n, episodes: eps }));
    return s;
  }).sort((a, b) => natural(a.name, b.name));
  films.sort((a, b) => natural(a.info.title, b.info.title) || (a.info.year || 0) - (b.info.year || 0));
  return { shows: list, films };
}

/** The episode after a file in its show, across seasons, or null (the last, or not an episode). */
export function nextIn (show, path) {
  if (!show) return null;
  const k = slash(path).toLowerCase(), i = show.episodes.findIndex(e => slash(e.path).toLowerCase() === k);
  return i >= 0 && i < show.episodes.length - 1 ? show.episodes[i + 1] : null;
}

/** A short label for an episode: S1 E2, or S1 E2-E3 for a double. */
export const episodeLabel = i => i && i.kind === 'episode' ? `S${i.season} E${i.episode}${i.last ? '-E' + i.last : ''}` : '';

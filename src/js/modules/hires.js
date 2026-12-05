/**
 * What a song is, in a few letters (v3.66.0): its format, depth and rate,
 * as "FLAC 24/96", "MP3 320k" or "DSD64", from the tags main/library.js
 * reads (music-metadata's format), and whether it is hi-res.
 *
 * Hi-res here is what the industry means by it: lossless, and more than a
 * CD holds (more than 16 bits, or a rate above 48 kHz), or DSD. A song
 * whose tags are not read yet says nothing.
 */
const ext = p => String(p || '').split('.').pop().toLowerCase();

/** The codec's short name: FLAC, ALAC, MP3, AAC, Opus, Vorbis, WAV, AIFF, WavPack, APE, WMA, DSD. */
export function codecShort (codec, path) {
  const c = String(codec || ''), e = ext(path);
  if (/dsd|dst/i.test(c) || e === 'dsf' || e === 'dff') return 'DSD';
  if (/flac/i.test(c)) return 'FLAC';
  if (/alac/i.test(c)) return 'ALAC';
  if (/layer\s*3|mp3/i.test(c)) return 'MP3';
  if (/aac|mp4a/i.test(c)) return 'AAC';
  if (/opus/i.test(c)) return 'Opus';
  if (/vorbis/i.test(c)) return 'Vorbis';
  if (/wavpack/i.test(c) || e === 'wv') return 'WavPack';
  if (/monkey|\bape\b/i.test(c) || e === 'ape') return 'APE';
  if (/wma|windows media/i.test(c)) return 'WMA';
  if (/pcm|wav|aiff/i.test(c) || e === 'wav' || e === 'aif' || e === 'aiff') return e === 'aif' || e === 'aiff' ? 'AIFF' : 'WAV';
  return c.split(/\s+/)[0] || e.toUpperCase();
}

const rateShort = r => { const k = r / 1000; return Number.isInteger(k) ? String(k) : String(Math.round(k * 10) / 10); };

/** DSD64, DSD128... from the bit rate of one channel (64 times 44.1 kHz is DSD64). */
export function dsdName (rate) { const n = Math.round((rate || 0) / 44100); return n >= 32 ? 'DSD' + n : 'DSD'; }

export function isDSD (t, path) { return codecShort(t?.codec, path) === 'DSD' || (t?.bits === 1 && (t?.sampleRate || 0) >= 2822400); }

/** Hi-res: lossless with more than 16 bits or above 48 kHz, or DSD. */
export function isHiRes (t, path) {
  if (!t) return false;
  if (isDSD(t, path)) return true;
  const lossless = t.lossless === true || ['FLAC', 'ALAC', 'WAV', 'AIFF', 'WavPack', 'APE'].includes(codecShort(t.codec, path));
  return !!(lossless && ((t.bits || 0) > 16 || (t.sampleRate || 0) > 48000));
}

/** "FLAC 24/96", "WAV 16/44.1", "MP3 320k", "DSD64", or '' when nothing is known. */
export function qualityOf (t, path) {
  if (!t || (!t.codec && !t.sampleRate)) return '';
  const name = codecShort(t.codec, path);
  if (isDSD(t, path)) return dsdName(t.sampleRate);
  const lossless = t.lossless === true || ['FLAC', 'ALAC', 'WAV', 'AIFF', 'WavPack', 'APE'].includes(name);
  if (lossless && t.bits && t.sampleRate) return name + ' ' + t.bits + '/' + rateShort(t.sampleRate);
  if (t.bitrate) return name + ' ' + t.bitrate + 'k';
  return name + (t.sampleRate ? ' ' + rateShort(t.sampleRate) + ' kHz' : '');
}

/** The same in words, for a tooltip: "FLAC, 24-bit, 96 kHz, lossless". */
export function qualityWords (t, path) {
  if (!t || (!t.codec && !t.sampleRate)) return '';
  if (isDSD(t, path)) return dsdName(t.sampleRate) + ' (' + (t.sampleRate / 1e6).toFixed(1) + ' MHz, 1-bit), played as PCM';
  const name = codecShort(t.codec, path);
  return [name, t.bits ? t.bits + '-bit' : '', t.sampleRate ? rateShort(t.sampleRate) + ' kHz' : '', t.bitrate && !t.lossless ? t.bitrate + ' kbit/s' : '', t.lossless ? 'lossless' : t.lossless === false ? 'lossy' : ''].filter(Boolean).join(', ');
}

/** Formats that are never hi-res, so a Hi-res list need not read their tags. */
export const NEVER_HIRES = new Set(['mp3', 'aac', 'ogg', 'opus', 'm4b']);

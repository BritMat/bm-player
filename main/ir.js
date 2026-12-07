'use strict';
/**
 * Impulse responses for room correction (v3.68.0): a WAV read and checked,
 * written again as 32-bit float for mpv and the engine to read, and the most
 * it lifts any frequency, for the headroom.
 *
 *   readWav(buffer)            { rate, channels: [Float32Array] }, or an
 *                              Error in words (not a WAV, a kind it cannot
 *                              read, too long, too many channels)
 *   writeWavF32(channels, rate)  the bytes of a 32-bit float WAV
 *   irPeakDb(h, rate)          the most |H| between 20 Hz and 20 kHz, in dB
 *
 * WAVs of 8, 16, 24 and 32-bit integers and 32 and 64-bit floats, plain or
 * WAVE_FORMAT_EXTENSIBLE, as REW, Acourate, rePhase and Equalizer APO's
 * convolution files are.
 */

const MAX_SECONDS = 10;     // afir's maxir in sound-chain.js (ROOM_MAX_S)
const MAX_CHANNELS = 2;

function readWav (buf) {
  const b = Buffer.isBuffer(buf) ? buf : Buffer.from(buf);
  if (b.length < 44 || b.toString('ascii', 0, 4) !== 'RIFF' || b.toString('ascii', 8, 12) !== 'WAVE') throw new Error('it is not a WAV file');
  let o = 12, fmt = null, data = null;
  while (o + 8 <= b.length) {
    const id = b.toString('ascii', o, o + 4), size = b.readUInt32LE(o + 4), at = o + 8;
    if (id === 'fmt ') {
      let tag = b.readUInt16LE(at);
      const ch = b.readUInt16LE(at + 2), rate = b.readUInt32LE(at + 4), bits = b.readUInt16LE(at + 14);
      if (tag === 0xfffe && size >= 40) tag = b.readUInt16LE(at + 24);   // WAVE_FORMAT_EXTENSIBLE: its sub-format
      fmt = { tag, ch, rate, bits };
    } else if (id === 'data') {
      data = b.subarray(at, Math.min(b.length, at + size));
    }
    o = at + size + (size & 1);
  }
  if (!fmt || !data) throw new Error('the WAV has no sound in it');
  const { tag, ch, rate, bits } = fmt;
  if (!(ch >= 1)) throw new Error('the WAV has no channels');
  if (ch > MAX_CHANNELS) throw new Error('it has ' + ch + ' channels: room correction takes one, for both speakers, or two, left and right');
  if (!(rate >= 8000 && rate <= 384000)) throw new Error('its rate, ' + rate + ' Hz, is not one a room response is made at');
  const read = tag === 3 && bits === 32 ? (i) => data.readFloatLE(i * 4)
    : tag === 3 && bits === 64 ? (i) => data.readDoubleLE(i * 8)
      : tag === 1 && bits === 16 ? (i) => data.readInt16LE(i * 2) / 32768
        : tag === 1 && bits === 24 ? (i) => data.readIntLE(i * 3, 3) / 8388608
          : tag === 1 && bits === 32 ? (i) => data.readInt32LE(i * 4) / 2147483648
            : tag === 1 && bits === 8 ? (i) => (data[i] - 128) / 128 : null;
  if (!read) throw new Error('it is ' + bits + '-bit ' + (tag === 3 ? 'float' : tag === 1 ? 'PCM' : 'of a kind (' + tag + ')') + ', which cannot be read here');
  const frames = Math.floor(data.length / (bits / 8) / ch);
  if (!frames) throw new Error('the WAV is empty');
  if (frames > rate * MAX_SECONDS) throw new Error('it is ' + (frames / rate).toFixed(1) + ' seconds long: a room response of up to ' + MAX_SECONDS + ' seconds is taken');
  const channels = Array.from({ length: ch }, () => new Float32Array(frames));
  for (let i = 0; i < frames; i++) for (let c = 0; c < ch; c++) { const v = read(i * ch + c); channels[c][i] = Number.isFinite(v) ? v : 0; }
  if (channels.every(x => x.every(v => v === 0))) throw new Error('it is silent');
  return { rate, channels };
}

function writeWavF32 (channels, rate) {
  const n = channels[0].length, c = channels.length, d = Buffer.alloc(n * 4 * c);
  for (let i = 0; i < n; i++) for (let k = 0; k < c; k++) d.writeFloatLE(channels[k][i], (i * c + k) * 4);
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + d.length, 4); h.write('WAVE', 8); h.write('fmt ', 12);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(3, 20); h.writeUInt16LE(c, 22); h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * 4 * c, 28); h.writeUInt16LE(4 * c, 32); h.writeUInt16LE(32, 34); h.write('data', 36); h.writeUInt32LE(d.length, 40);
  return Buffer.concat([h, d]);
}

/** An FFT in place, of a power of two (radix 2). */
function fft (re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const a = -2 * Math.PI / len, wr = Math.cos(a), wi = Math.sin(a);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const p = i + k, q = p + len / 2, tr = re[q] * cr - im[q] * ci, ti = re[q] * ci + im[q] * cr;
        re[q] = re[p] - tr; im[q] = im[p] - ti; re[p] += tr; im[p] += ti;
        const nr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = nr;
      }
    }
  }
}

/** The most a response lifts any frequency from 20 Hz to 20 kHz (or half its rate), in dB. */
function irPeakDb (h, rate) {
  let n = 8192; while (n < h.length && n < (1 << 21)) n <<= 1;
  const re = new Float64Array(n), im = new Float64Array(n);
  for (let i = 0; i < Math.min(h.length, n); i++) re[i] = h[i];
  fft(re, im);
  const top = Math.min(20000, rate / 2), lo = Math.ceil(20 * n / rate), hi = Math.floor(top * n / rate);
  let m = 0;
  for (let k = lo; k <= hi; k++) m = Math.max(m, re[k] * re[k] + im[k] * im[k]);
  return 10 * Math.log10(Math.max(m, 1e-20));
}

module.exports = { readWav, writeWavF32, irPeakDb, MAX_SECONDS, MAX_CHANNELS };

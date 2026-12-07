/**
 * The sound chain (v3.47.0): each sound effect written once, for both of the
 * app's players.
 *
 * Films, and music mpv plays itself, go through mpv. Songs from the library
 * go through the in-app engine (audio-engine.js, Web Audio). Until v3.47.0
 * each effect was written twice, as FFmpeg filters for mpv in sound.js and
 * as Web Audio nodes in audio-engine.js, kept alike by hand. Here each is one
 * entry of EFFECTS, its two forms side by side, in the order it is heard:
 *
 *   on(s)      whether it is in the chain for these settings
 *   mpv(s)     its FFmpeg filters, for mpv's af
 *   web(ctx)   its Web Audio nodes, { input, output, set(s, to) }, made the
 *              first time it is on; set() is given every change after that,
 *              and to(param, value) to change a value without a click
 *   heard      before the point the visualiser listens at, so it shows the
 *              music as it is shaped (the equalizer), at any volume
 *   fade       seconds to settle to nothing before it leaves the chain, for
 *              an effect that would click if taken out at once
 *
 * An effect that is off is not in the chain at all, in either player, so it
 * costs nothing: with a flat equalizer, stereo, no night mode and no boost,
 * the sound goes from the file to the volume and through nothing else.
 *
 * The settings, one object for both players (settings() fills it in):
 *   eq        a gain in dB for each of EQ_FREQUENCIES, -12 to 12 (15 bands
 *             since v3.59.0; ten gains from before are spread over them)
 *   preamp    a gain in dB before the equalizer, -12 to 12 (v3.49.0)
 *   channels  stereo, mono, left, right or swap
 *   night     true or false
 *   boost     1 to 2 (100% to 200%)
 *   voice     clear voice, true or false (v3.49.0)
 *   mode      one of MODES, or 'off' (v3.49.0)
 *   key       the key, in semitones, -12 to 12, the speed kept (v3.59.0)
 *   voicefx   one of VOICES, or 'off': a voice changer (v3.59.0)
 *   hp        headphone correction (v3.59.0): null, or { name, gain, bands },
 *             each band [type, frequency, gain in dB, Q], type 'peak',
 *             'lowshelf' or 'highshelf' (from OPRA, modules/headphones.js)
 *   crossfeed true or false (v3.59.0): some of each ear's lows in the other,
 *             as from speakers, for headphones (FFmpeg's crossfeed)
 *   headroom  true or false (v3.59.0): the whole sound lowered by as much as
 *             the equalizer, the preamp and the correction lift it at most,
 *             so a boost cannot clip
 *   peq       the parametric equalizer (v3.68.0): null, or { name, gain,
 *             bands }, each band [type, frequency, gain in dB, Q], type one
 *             of BAND_TYPES, from the panel or an AutoEq or Equalizer APO
 *             file (peq.js). Heard, as the equalizer is
 *   room      room and speaker correction (v3.68.0): null, or { name, path,
 *             url, channels, peak }: a filter's impulse response (REW and
 *             the like export one), applied by convolution. mpv reads it
 *             from path (FFmpeg's afir), the engine from url (a
 *             ConvolverNode). peak is the most it lifts any frequency, in
 *             dB, for the headroom
 *   surround  headphone surround for films (v3.68.0): null, or { path }: a
 *             5.1 or 7.1 film's speakers placed around the head through a
 *             dummy head's measurements (FFmpeg's headphone filter). mpv
 *             only, and only given for a film with more than two channels
 *
 * Sound modes (v3.49.0, Sound lab): one tap for a whole sound, one at a
 * time. Two of them, Slowed and Nightcore, also play songs slower or faster
 * with the pitch following, as a record would: rateOf() says how much, and
 * each player applies it to the music's speed (the engine in setSpeed, mpv
 * through its speed for a song it plays). A film keeps its own speed.
 *
 * Where the two players' forms are not the same filter, they are the same
 * sum: the reverb is FFmpeg's aecho in both (what comes in plus a few
 * delayed copies, at fixed gains), the stereo effects are one table of
 * gains (mix), and the Web Audio compressors have their automatic make-up
 * gain taken off again (makeup), which mpv's have not, so night mode and the
 * limiter are as loud in both. Clear voice is the exception: mpv's
 * dialoguenhance separates the voice by its spectrum, which Web Audio cannot
 * do. The engine lifts the voice's frequencies in the middle of the stereo
 * picture instead, the same idea done simply.
 */

/**
 * The equalizer's bands (v3.59.0): fifteen, two thirds of an octave apart,
 * the ISO centres. Each band is the same filter in both players, a peaking
 * filter of Q 1.8 (FFmpeg's equalizer with width_type=q is the same
 * cookbook filter as Web Audio's peaking), so a curve sounds the same in a
 * film and a song. Before v3.59.0 there were ten, an octave apart (TEN).
 */
export const EQ_FREQUENCIES = [25, 40, 63, 100, 160, 250, 400, 630, 1000, 1600, 2500, 4000, 6300, 10000, 16000];
export const EQ_Q = 1.8;
export const TEN = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
/** Gains for other bands spread over these, straight between them on a scale of octaves (ten from before, a drawn curve). */
export function eqFrom (gains, from = TEN) {
  const lf = from.map(Math.log2);
  return EQ_FREQUENCIES.map(f => {
    const x = Math.log2(f);
    if (x <= lf[0]) return +gains[0] || 0;
    if (x >= lf[lf.length - 1]) return +gains[gains.length - 1] || 0;
    let i = 0; while (lf[i + 1] < x) i++;
    const k = (x - lf[i]) / (lf[i + 1] - lf[i]), g = (+gains[i] || 0) * (1 - k) + (+gains[i + 1] || 0) * k;
    return Math.round(g * 2) / 2;
  });
}
/**
 * What the equalizer does at a frequency, in dB: the bands' cookbook
 * filters at the given rate, added. Drawn as the curve over the spectrum.
 */
export function eqResponse (gains, f, rate = 48000) {
  let sum = 0;
  EQ_FREQUENCIES.forEach((f0, i) => { const g = +gains[i] || 0; if (g && f0 < rate / 2) sum += magDb(rbj('peak', f0, g, EQ_Q, rate), f, rate); });
  return sum;
}
/**
 * The cookbook filters (Robert Bristow-Johnson's), as FFmpeg's biquads make
 * them with width_type=q and as Web Audio's peaking filter is:
 * [b0, b1, b2, a0, a1, a2]. type 'peak', 'lowshelf' or 'highshelf'.
 */
export function rbj (type, f0, db, q, rate) {
  const A = Math.pow(10, db / 40), w0 = 2 * Math.PI * f0 / rate, c = Math.cos(w0), al = Math.sin(w0) / (2 * q), sA = 2 * Math.sqrt(A) * al;
  // v3.68.0, for the parametric equalizer: FFmpeg's lowpass, highpass and bandreject with width_type=q are these
  if (type === 'lowpass') return [(1 - c) / 2, 1 - c, (1 - c) / 2, 1 + al, -2 * c, 1 - al];
  if (type === 'highpass') return [(1 + c) / 2, -(1 + c), (1 + c) / 2, 1 + al, -2 * c, 1 - al];
  if (type === 'notch') return [1, -2 * c, 1, 1 + al, -2 * c, 1 - al];
  if (type === 'lowshelf') return [A * ((A + 1) - (A - 1) * c + sA), 2 * A * ((A - 1) - (A + 1) * c), A * ((A + 1) - (A - 1) * c - sA), (A + 1) + (A - 1) * c + sA, -2 * ((A - 1) + (A + 1) * c), (A + 1) + (A - 1) * c - sA];
  if (type === 'highshelf') return [A * ((A + 1) + (A - 1) * c + sA), -2 * A * ((A - 1) + (A + 1) * c), A * ((A + 1) + (A - 1) * c - sA), (A + 1) - (A - 1) * c + sA, 2 * ((A - 1) - (A + 1) * c), (A + 1) - (A - 1) * c - sA];
  return [1 + al * A, -2 * c, 1 - al * A, 1 + al / A, -2 * c, 1 - al / A];
}
/** A biquad's gain at f, in dB. */
export function magDb ([b0, b1, b2, a0, a1, a2], f, rate) {
  const w = 2 * Math.PI * f / rate, cw = Math.cos(w), c2 = Math.cos(2 * w), sw = Math.sin(w), s2 = Math.sin(2 * w);
  const nr = b0 + b1 * cw + b2 * c2, ni = -(b1 * sw + b2 * s2), dr = a0 + a1 * cw + a2 * c2, di = -(a1 * sw + a2 * s2);
  return 10 * Math.log10((nr * nr + ni * ni) / (dr * dr + di * di));
}
/** The headphone correction's response at f, in dB (its gain included). */
export function hpResponse (hp, f, rate = 48000) {
  if (!hp) return 0;
  let sum = hp.gain || 0;
  for (const [type, f0, g, q] of hp.bands) if (g && f0 < rate / 2) sum += magDb(rbj(type, f0, g, q, rate), f, rate);
  return sum;
}
/** The kinds of band the parametric equalizer has (v3.68.0). A pass or a notch has no gain. */
export const BAND_TYPES = ['peak', 'lowshelf', 'highshelf', 'lowpass', 'highpass', 'notch'];
const NO_GAIN = new Set(['lowpass', 'highpass', 'notch']);
/** The parametric equalizer's response at f, in dB, its gain included (v3.68.0). */
export function peqResponse (peq, f, rate = 48000) {
  if (!peq) return 0;
  let sum = peq.gain || 0;
  for (const [type, f0, g, q] of peq.bands) if ((g || NO_GAIN.has(type)) && f0 < rate / 2) sum += magDb(rbj(type, f0, g, q, rate), f, rate);
  return sum;
}
/**
 * How much the sound is lowered for headroom (v3.59.0): the most the
 * preamp, the equalizer and the correction lift any frequency, in half
 * decibels, rounded up. 0 when nothing lifts. v3.68.0: the parametric
 * equalizer too, and the room correction's own most, added on top.
 */
export function headroomOf (s) {
  if (!s.headroom) return 0;
  let top = 0;
  for (let i = 0; i <= 120; i++) { const f = 20 * Math.pow(1000, i / 120); top = Math.max(top, s.preamp + eqResponse(s.eq, f) + hpResponse(s.hp, f) + peqResponse(s.peq, f)); }
  top += Math.max(0, s.room?.peak || 0);
  return Math.ceil(Math.max(0, top) * 2) / 2;
}
export const CHANNELS = [['stereo', 'Stereo'], ['mono', 'Mono'], ['left', 'Left only'], ['right', 'Right only'], ['swap', 'Swapped']];
/** The sound modes (v3.49.0), in the order the screens show them. */
export const MODES = [['off', 'Off'], ['slowed', 'Slowed + reverb'], ['nightcore', 'Nightcore'], ['8d', '8D'], ['bass', 'Bass boost'],
  ['karaoke', 'Vocal remover'], ['hall', 'Concert hall'], ['lofi', 'Lo-fi'], ['wide', 'Wider stereo']];
/** The voice changer (v3.59.0), in the order the screens show it. */
export const VOICES = [['off', 'Off'], ['chipmunk', 'Chipmunk'], ['deep', 'Deep'], ['robot', 'Robot'], ['alien', 'Alien'], ['echo', 'Echo'], ['radio', 'Old radio']];
/** How much faster a mode plays songs, the pitch following. */
export const RATES = { slowed: 0.85, nightcore: 1.25 };

const num = (v, lo, hi, d) => { const n = Number(v); return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : d; };
/** The settings, complete and in range, from any part of them. */
export function settings (s = {}) {
  // ten gains, from before v3.59.0 (kept, or the phone's), spread over the fifteen bands
  const eq = Array.isArray(s.eq) && s.eq.length === TEN.length ? eqFrom(s.eq) : s.eq;
  return {
    eq: EQ_FREQUENCIES.map((_, i) => num(eq?.[i], -12, 12, 0)),
    preamp: num(s.preamp, -12, 12, 0),
    channels: CHANNELS.some(([k]) => k === s.channels) ? s.channels : 'stereo',
    night: !!s.night,
    boost: num(s.boost, 1, 2, 1),
    voice: !!s.voice,
    mode: MODES.some(([k]) => k === s.mode) ? s.mode : 'off',
    key: Math.round(num(s.key, -12, 12, 0)),
    voicefx: VOICES.some(([k]) => k === s.voicefx) ? s.voicefx : 'off',
    hp: hpOf(s.hp),
    crossfeed: !!s.crossfeed,
    headroom: !!s.headroom,
    peq: peqOf(s.peq),
    room: roomOf(s.room),
    surround: s.surround && typeof s.surround.path === 'string' && pathOk(s.surround.path) ? { path: s.surround.path } : null,
  };
}
/** The parametric equalizer, checked (v3.68.0): null, or { name, gain, bands } with at most 32 bands of kinds it knows. */
export function peqOf (p) {
  if (!p || !Array.isArray(p.bands)) return null;
  const bands = p.bands.filter(b => Array.isArray(b) && BAND_TYPES.includes(b[0]) && +b[1] >= 10 && +b[1] <= 22000 && Number.isFinite(+b[2]) && +b[3] > 0)
    .slice(0, 32).map(b => [b[0], +b[1], NO_GAIN.has(b[0]) ? 0 : Math.max(-24, Math.min(24, +b[2])), Math.max(0.1, Math.min(20, +b[3]))]);
  return bands.length || +p.gain ? { name: String(p.name || ''), gain: num(p.gain, -24, 12, 0), bands } : null;
}
// A file mpv is to read in the filter graph: a full path the app wrote, nothing that ends a line.
const pathOk = p => p.length > 2 && p.length < 1024 && !/[\0-\x1f]/.test(p);
/** Room correction, checked (v3.68.0): null, or { name, path, url, channels (1 or 2), peak in dB }. */
function roomOf (r) {
  if (!r || typeof r.path !== 'string' || !pathOk(r.path)) return null;
  return { name: String(r.name || ''), path: r.path, url: typeof r.url === 'string' ? r.url : '', channels: r.channels === 2 ? 2 : 1, peak: num(r.peak, -60, 60, 0) };
}
/** A headphone correction, checked: null, or { name, gain, bands } with at most 20 bands it knows. */
function hpOf (h) {
  if (!h || !Array.isArray(h.bands)) return null;
  const bands = h.bands.filter(b => Array.isArray(b) && ['peak', 'lowshelf', 'highshelf'].includes(b[0]) && b[1] >= 10 && b[1] <= 22000 && Number.isFinite(+b[2]) && +b[3] > 0)
    .slice(0, 20).map(b => [b[0], +b[1], Math.max(-24, Math.min(24, +b[2])), Math.max(0.1, Math.min(20, +b[3]))]);
  return bands.length || +h.gain ? { name: String(h.name || ''), gain: num(h.gain, -24, 12, 0), bands } : null;
}
/** How much faster songs play in these settings' mode: 1 for most, 0.85 for Slowed, 1.25 for Nightcore. */
export const rateOf = s => RATES[settings(s).mode] || 1;

// Which ear hears what: for the music's left and right, how much goes to the
// left ear and how much to the right. mpv's pan filter is written from this
// same table, so the two players cannot disagree.
const ROUTES = { mono: [[0.5, 0.5], [0.5, 0.5]], left: [[1, 1], [0, 0]], right: [[0, 0], [1, 1]], swap: [[0, 1], [1, 0]] };
const pan = r => 'pan=stereo|' + [0, 1].map(to => `c${to}=` + [0, 1].filter(from => r[from][to])
  .map(from => (r[from][to] === 1 ? '' : r[from][to] + '*') + 'c' + from).join('+')).join('|');

// Night mode: quiet voices come up and loud bangs come down. A compressor
// from 26 dB below full, 4 to 1, then twice as loud (+6 dB).
const NIGHT = { threshold: 0.05, ratio: 4, attack: 0.008, release: 0.25, makeup: 2 };

const compressor = (ctx, o) => { const c = ctx.createDynamicsCompressor(); for (const k in o) c[k].value = o[k]; return c; };

/**
 * The make-up gain a Web Audio compressor adds by itself (v3.49.0): the
 * specification has it lift the sound by (1 / the curve at full scale)^0.6,
 * and mpv's acompressor has no such thing, so night mode was some 12 dB
 * louder in the engine than in mpv, and a 200% boost a little over double.
 * Worked out here the way Chromium and Firefox work it out (their
 * DynamicsCompressorKernel: the knee is an exponential curve, its k found so
 * the slope at the knee's end is 1/ratio), and taken off again after the
 * compressor. threshold and knee in dB.
 */
export function makeup (threshold, knee, ratio) {
  const lin = db => Math.pow(10, db / 20), db = x => 20 * Math.log10(x);
  const lt = lin(threshold), curve = (x, k) => x < lt ? x : lt + (1 - Math.exp(-k * (x - lt))) / k;
  const slopeAt = (x, k) => { if (x < lt) return 1; const x2 = x * 1.001; return (db(curve(x2, k)) - db(curve(x, k))) / (db(x2) - db(x)); };
  let lo = 0.1, hi = 10000, k = 5;
  const x = lin(threshold + knee);
  for (let i = 0; i < 15; i++) { if (slopeAt(x, k) < 1 / ratio) hi = k; else lo = k; k = Math.sqrt(lo * hi); }
  const kneeDb = threshold + knee, yKnee = db(curve(lin(kneeDb), k));
  const full = 1 < lin(kneeDb) ? curve(1, k) : lin(yKnee + (0 - kneeDb) / ratio);
  return Math.pow(1 / full, 0.6);
}
// A compressor with its own make-up gain taken off: { input, output }.
const evenCompressor = (ctx, o) => {
  const c = compressor(ctx, o), g = ctx.createGain();
  g.gain.value = 1 / makeup(o.threshold, o.knee ?? 30, o.ratio ?? 12);
  c.connect(g);
  return { input: c, output: g };
};

// Two channels, mixed as speakers would: a 5.1 film's centre (its voices)
// is in both, where the left and right alone would be the front pair only.
const stereo = ctx => { const g = ctx.createGain(); g.channelCount = 2; g.channelCountMode = 'explicit'; g.channelInterpretation = 'speakers'; return g; };

/**
 * A table of gains, m[to] = [from the left, from the right], for both
 * players: mpv's pan filter is written from it, and the engine's gains are
 * set from it (v3.49.0, for the modes. The channels above keep their own
 * table and wording, so mpv is given what 3.46.0 gave it).
 */
// The positive terms first: FFmpeg's pan reads a leading minus only as part of a number ("-1*c0", not "-c0").
const mix = m => 'pan=stereo|' + m.map((row, to) => `c${to}=` + row
  .map((g, from) => [g, from]).filter(([g]) => g).sort((a, b) => (b[0] > 0) - (a[0] > 0))
  .map(([g, from], i) => (g < 0 ? '-' : i ? '+' : '') + (Math.abs(g) === 1 ? '' : Math.abs(g) + '*') + 'c' + from)
  .join('')).join('|');
function mixNode (ctx, m) {
  const input = stereo(ctx), split = ctx.createChannelSplitter(2), merge = ctx.createChannelMerger(2);
  input.connect(split);
  const g = m.map((row, to) => row.map((v, from) => { const n = ctx.createGain(); n.gain.value = v; split.connect(n, from); n.connect(merge, 0, to); return n; }));
  return { input, output: merge, g };
}

/**
 * FFmpeg's aecho, [in, out, delays in ms, decays]: what comes in times in,
 * plus each delay at its decay, all times out. Nothing is fed back, so its
 * Web Audio form is the same sum exactly.
 */
const aecho = ([i, o, d, k]) => `aecho=${i}:${o}:${d.join('|')}:${k.join('|')}`;
function echoNode (ctx, [i, o, d, k]) {
  const input = ctx.createGain(), output = ctx.createGain();
  output.gain.value = o;
  if (i) { const dry = ctx.createGain(); dry.gain.value = i; input.connect(dry); dry.connect(output); }
  d.forEach((ms, n) => { const dl = ctx.createDelay(1); dl.delayTime.value = ms / 1000; const g = ctx.createGain(); g.gain.value = k[n]; input.connect(dl); dl.connect(g); g.connect(output); });
  return { input, output };
}
/** Nodes one after another, as one: { input, output }. */
function series (...nodes) {
  for (let n = 1; n < nodes.length; n++) (nodes[n - 1].output || nodes[n - 1]).connect(nodes[n].input || nodes[n]);
  return { input: nodes[0].input || nodes[0], output: nodes[nodes.length - 1].output || nodes[nodes.length - 1] };
}
const biquad = (ctx, type, f, extra = {}) => {
  const b = ctx.createBiquadFilter(); b.type = type; b.frequency.value = f;
  // FFmpeg's lowpass and highpass default to a Q of 0.707 (Butterworth), and Web Audio's Q is in dB for these two
  if (type === 'lowpass' || type === 'highpass') b.Q.value = -3.0103;
  for (const k in extra) b[k].value = extra[k];
  return b;
};

/**
 * A reverb: the sound as it is, and beside it the same sound without its
 * lowest notes (they would boom) through three echoes one after another,
 * each echo of the one before, which makes many reflections from few.
 * mpv: asplit and amix (amix halves each, so the volume after doubles it
 * back). The engine: the same two paths, added.
 */
// The delays are not whole milliseconds, nor near multiples of each other:
// with whole ones every tap lines up at 1 kHz and its multiples, and a held
// note there rang five times as loud. These were picked from a search for
// the smallest peak in the response (about 10 dB at one narrow frequency for
// the hall, for a steady tone, while the sound as a whole is as loud as it was).
const REVERBS = {
  hall: { wet: 0.5, stages: [[0, 1, [7.3, 12.4, 15.1, 19.4], [0.5, 0.45, 0.4, 0.35]], [1, 0.8, [19.8, 28.5, 45.3, 59.4], [0.35, 0.3, 0.25, 0.2]], [1, 0.8, [72.2, 133, 171.9, 231.9], [0.4, 0.3, 0.22, 0.16]]] },
  slowed: { wet: 0.7, stages: [[0, 1, [5.6, 10.5, 14, 15.7], [0.5, 0.45, 0.4, 0.35]], [1, 0.8, [34, 37.1, 56.7, 73.9], [0.4, 0.33, 0.27, 0.22]], [1, 0.8, [93, 154.8, 216.1, 277.6], [0.45, 0.35, 0.27, 0.2]]] },
  space: { wet: 0.3, stages: [[0, 1, [8.4, 11, 13.9, 15.9], [0.5, 0.45, 0.4, 0.35]], [1, 0.8, [27.3, 35.8, 50.4, 68.7], [0.35, 0.3, 0.25, 0.2]]] },
};
const REVERB_LOW = 200;
const reverbMpv = (id, p = REVERBS[id]) => `asplit=2[${id}d][${id}w];[${id}w]highpass=f=${REVERB_LOW},${p.stages.map(aecho).join(',')},volume=${p.wet}[${id}r];[${id}d][${id}r]amix=inputs=2,volume=2`;
function reverbNode (ctx, id) {
  const p = REVERBS[id], input = ctx.createGain(), output = ctx.createGain(), wet = ctx.createGain();
  wet.gain.value = p.wet;
  input.connect(output);
  const path = series(biquad(ctx, 'highpass', REVERB_LOW), ...p.stages.map(st => echoNode(ctx, st)), wet);
  input.connect(path.input); path.output.connect(output);
  return { input, output };
}

// 8D: the music narrowed a little, then sent round the head, one ear's
// level rising as the other's falls (FFmpeg's apulsator, sine: each ear's
// gain is 1 - a/2 + a/2 * sin, the right half a turn behind), once in ten
// seconds, in a small room.
const CIRCLE = { hz: 0.1, amount: 0.9, narrow: [[0.6, 0.4], [0.4, 0.6]] };
function circleNode (ctx) {
  const pre = mixNode(ctx, CIRCLE.narrow), split = ctx.createChannelSplitter(2), merge = ctx.createChannelMerger(2), a = CIRCLE.amount;
  pre.output.connect(split);
  const lfo = ctx.createOscillator(); lfo.type = 'sine'; lfo.frequency.value = CIRCLE.hz;
  [1, -1].forEach((sign, ch) => {
    const g = ctx.createGain(); g.gain.value = 1 - a / 2;
    const depth = ctx.createGain(); depth.gain.value = sign * a / 2;
    lfo.connect(depth); depth.connect(g.gain);
    split.connect(g, ch); g.connect(merge, 0, ch);
  });
  try { lfo.start(); } catch (_) {}
  return { input: pre.input, output: merge, stop: () => { try { lfo.stop(); } catch (_) {} } };
}

// Lo-fi: the top and bottom taken off, as from a small old speaker, and a
// slow wow, the pitch wavering as a worn tape's does (FFmpeg's vibrato: a
// delay of up to 5 ms, swung by depth).
const LOFI = { low: 200, high: 3800, hz: 0.5, depth: 0.6 };
function wowNode (ctx, hz = LOFI.hz, depth = LOFI.depth) {
  const dl = ctx.createDelay(0.02), lfo = ctx.createOscillator(), swing = ctx.createGain();
  dl.delayTime.value = 0.005 - 0.0025 * depth;
  lfo.type = 'sine'; lfo.frequency.value = hz; swing.gain.value = 0.0025 * depth;
  lfo.connect(swing); swing.connect(dl.delayTime);
  try { lfo.start(); } catch (_) {}
  return { input: dl, output: dl, stop: () => { try { lfo.stop(); } catch (_) {} } };
}

// The vocal remover: what is the same in both ears (the singer, usually) is
// taken away, above about 180 Hz.
const KARAOKE_LOW = 180;
const VOICE_BAND = [250, 3500];
// How much of the voice is added to each ear, in each player: about the voice again (+6 dB) in both.
const VOICE_LIFT = { mpv: 0.4, web: 1 };
// extrastereo m=1.6: each ear's own part 1.3, the other's -0.3
const WIDE = [[1.3, -0.3], [-0.3, 1.3]];
// The modes that can make the sound louder than it came: the limiter goes after them.
const LOUD = new Set(['slowed', '8d', 'bass', 'karaoke', 'hall', 'wide']);

/**
 * A key change without the speed (v3.59.0). mpv: the sound made faster by
 * the ratio (asetrate, so the pitch rises with it), back to its rate, then
 * slowed by as much again with its pitch kept (atempo). The engine: the
 * pitch shifter in worklets/pitch.js, loaded the first time it is needed;
 * until it is ready the sound goes through as it is.
 */
const PITCH_RATE = 48000, PITCH_MAKEUP = 1.07;
// FFmpeg's crossfeed, at its own strength (the sides 6 dB lower in the lows) and range (from about 1 kHz down)
const CROSSFEED = { strength: 0.2, range: 0.5, slope: 0.5, in: 0.9 };
/** The low shelf FFmpeg's crossfeed puts on the sides, as it works it out: [b0, b1, b2, a0, a1, a2]. */
export function crossfeedCoefs (rate) {
  const A = Math.pow(10, CROSSFEED.strength * -30 / 40), w0 = 2 * Math.PI * (1 - CROSSFEED.range) * 2100 / rate, c = Math.cos(w0);
  const al = Math.sin(w0) / 2 * Math.sqrt((A + 1 / A) * (1 / CROSSFEED.slope - 1) + 2), sA = 2 * Math.sqrt(A) * al;
  return [A * ((A + 1) - (A - 1) * c + sA), 2 * A * ((A - 1) - (A + 1) * c), A * ((A + 1) - (A - 1) * c - sA), (A + 1) + (A - 1) * c + sA, -2 * ((A - 1) + (A + 1) * c), (A + 1) + (A - 1) * c - sA];
}
const semis = n => Math.pow(2, n / 12);
function pitchMpv (ratio) {
  const r = Math.round(PITCH_RATE * ratio);
  return [`aresample=${PITCH_RATE}`, `asetrate=${r}`, `aresample=${PITCH_RATE}`, `atempo=${+(PITCH_RATE / r).toFixed(6)}`];
}
const worklet = ctx => {
  if (!ctx.__bmPitch) ctx.__bmPitch = (ctx.audioWorklet && typeof AudioWorkletNode === 'function')
    ? ctx.audioWorklet.addModule(new URL('./worklets/pitch.js', import.meta.url).href)
    : Promise.reject(new Error('no AudioWorklet here'));
  return ctx.__bmPitch;
};
function pitchNode (ctx, ratio = 1) {
  const input = stereo(ctx), output = ctx.createGain();
  let node = null, gone = false;
  input.connect(output);
  worklet(ctx).then(() => {
    if (gone) return;
    node = new AudioWorkletNode(ctx, 'bm-pitch', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2], parameterData: { ratio } });
    input.disconnect(output); input.connect(node); node.connect(output);
    // The two heads' Hann windows add up to full for a held note, and to three quarters of the
    // power for sound that differs between them (most of a song): halfway between, +0.6 dB.
    output.gain.value = PITCH_MAKEUP;
  }).catch(e => { if (!pitchNode.said) { pitchNode.said = true; console.warn('[sound-chain] the key cannot be changed here:', e && e.message); } });
  return {
    input, output,
    ratio: r => { ratio = r; if (node) node.parameters.get('ratio').value = r; },
    stop: () => { gone = true; try { node?.disconnect(); } catch (_) {} },
  };
}

// The voice changer (v3.59.0): each the same sum in both players.
//   chipmunk, deep   seven semitones up, six down (the key change above)
//   robot            the sound's level swung 50 times a second from nothing
//                    to full (FFmpeg's tremolo at full depth), and a short
//                    metallic echo
//   alien            four semitones up and a fast warble (FFmpeg's vibrato)
//   echo             echoes a quarter of a second apart, dying away
//   radio            one speaker's worth: mono, no lows or highs
const VOICE = {
  chipmunk: { key: 7 }, deep: { key: -6 }, alien: { key: 4, wobble: [7, 0.5] },
  robot: { am: 50, make: 1.6, echo: [0.8, 0.9, [6.3, 12.7], [0.4, 0.25]] },
  // two stages, the second echoing the first, as the reverbs are made: repeats that die away
  echo: { echoes: [[1, 0.85, [250], [0.45]], [1, 0.85, [500], [0.3]]] },
  radio: { band: [400, 3400], make: 1.6 },
};
function voiceMpv (id) {
  const v = VOICE[id]; if (!v) return [];
  const f = [];
  if (v.key) f.push(...pitchMpv(semis(v.key)));
  if (v.wobble) f.push(`vibrato=f=${v.wobble[0]}:d=${v.wobble[1]}`);
  if (v.am) f.push(`tremolo=f=${v.am}:d=1`);
  if (v.band) f.push('aformat=channel_layouts=stereo', pan(ROUTES.mono), `highpass=f=${v.band[0]}`, `lowpass=f=${v.band[1]}`);
  if (v.echo) f.push(aecho(v.echo));
  if (v.echoes) f.push(...v.echoes.map(aecho));
  if (v.make) f.push(`volume=${v.make}`);
  return f;
}
function voiceNode (ctx, id) {
  const v = VOICE[id], parts = [], stops = [];
  if (v.key) { const p = pitchNode(ctx, semis(v.key)); parts.push(p); stops.push(p.stop); }
  if (v.wobble) { const w = wowNode(ctx, v.wobble[0], v.wobble[1]); parts.push(w); stops.push(w.stop); }
  if (v.am) {
    // 0.5 + 0.5 of a sine: from nothing to full, as tremolo at depth 1
    const g = ctx.createGain(), lfo = ctx.createOscillator(), half = ctx.createGain();
    g.gain.value = 0.5; half.gain.value = 0.5; lfo.type = 'sine'; lfo.frequency.value = v.am;
    lfo.connect(half); half.connect(g.gain);
    try { lfo.start(); } catch (_) {}
    parts.push(g); stops.push(() => { try { lfo.stop(); } catch (_) {} });
  }
  if (v.band) parts.push(mixNode(ctx, ROUTES.mono.map(r => r.slice())), biquad(ctx, 'highpass', v.band[0]), biquad(ctx, 'lowpass', v.band[1]));
  if (v.echo) parts.push(echoNode(ctx, v.echo));
  if (v.echoes) parts.push(...v.echoes.map(st => echoNode(ctx, st)));
  if (v.make) { const g = ctx.createGain(); g.gain.value = v.make; parts.push(g); }
  const all = series(stereo(ctx), ...parts);
  return { ...all, stop: () => stops.forEach(f => f()) };
}

/**
 * Bands of the cookbook's kinds as filters (v3.68.0), shared by the
 * headphone correction and the parametric equalizer: a peak is FFmpeg's
 * equalizer, a shelf, a pass or a notch FFmpeg's filter of that kind (a
 * notch is its bandreject), each with its Q. In the engine a peak is Web
 * Audio's peaking filter and the rest the same cookbook filter as an IIR
 * filter, so both players have the same numbers. A peak or shelf at 0 dB is
 * left out.
 */
const bandMpv = ([t, f, g, q]) => t === 'peak' ? `equalizer=f=${f}:width_type=q:width=${q}:g=${g}`
  : t === 'notch' ? `bandreject=f=${f}:width_type=q:width=${q}`
    : NO_GAIN.has(t) ? `${t}=f=${f}:width_type=q:width=${q}` : `${t}=f=${f}:width_type=q:width=${q}:g=${g}`;
const used = b => b[2] || NO_GAIN.has(b[0]);
const bandsMpv = c => [...(c.gain ? [`volume=${c.gain}dB`] : []), ...c.bands.filter(used).map(bandMpv)];
function bandsWeb (ctx, pick) {
  const input = ctx.createGain(), output = ctx.createGain(); let key = '', nodes = [];
  input.connect(output);
  return {
    input, output,
    set: s => {
      const c = pick(s), k = JSON.stringify(c); if (k === key) return; key = k;
      try { input.disconnect(); } catch (_) {} for (const n of nodes) { try { n.disconnect(); } catch (_) {} }
      nodes = [];
      if (c) {
        nodes = c.bands.filter(used).map(([t, f, g, q]) => {
          if (t === 'peak') { const b = ctx.createBiquadFilter(); b.type = 'peaking'; b.frequency.value = f; b.Q.value = q; b.gain.value = g; return b; }
          const k = rbj(t, f, g, q, ctx.sampleRate);
          return ctx.createIIRFilter(k.slice(0, 3), k.slice(3));
        });
        const gain = ctx.createGain(); gain.gain.value = Math.pow(10, (c.gain || 0) / 20); nodes.unshift(gain);
      }
      let at = input; for (const n of nodes) { at.connect(n); at = n; } at.connect(output);
    },
  };
}

/**
 * A file's place for FFmpeg's filter graph (v3.68.0): forward slashes, then
 * escaped for an option's value (\\ ' :) and again for the graph (\\ ' [ ] , ;),
 * as FFmpeg's notes on filtergraph escaping say. lavfi() hands the graph to
 * mpv by its length, so mpv reads none of it.
 */
export const fgPath = p => String(p).replace(/\\/g, '/').replace(/[\\':]/g, '\\$&').replace(/[\\'[\],;]/g, '\\$&');

/**
 * Taking an afir response as it is, with no normalising (v3.68.0). FFmpeg
 * from 7 (from its git build N-112783, 18 November 2023) calls that
 * irnorm=-1 and ignores the older gtype. Before, irnorm is unknown, which
 * would fail the whole filter graph, and it is gtype=none. setFFmpeg() is
 * given mpv's ffmpeg-version once mpv has started. A version it cannot read
 * is taken to be new.
 */
export function firNorm (v) {
  const t = String(v || '').trim();
  let m = /^n?(\d+)\.(\d+)/.exec(t);
  if (m) return +m[1] >= 7 ? 'irnorm=-1' : 'gtype=none';
  m = /^N-(\d+)/.exec(t);
  if (m) return +m[1] >= 112783 ? 'irnorm=-1' : 'gtype=none';
  return 'irnorm=-1';
}
// known: mpv's version has been read. Until then the room correction is left out of mpv's graph, because
// mpv plays no sound at all when its filter graph cannot start, not just none of the effects.
const FIR = { norm: 'irnorm=-1', known: false };
export function setFFmpeg (version) { FIR.norm = firNorm(version); FIR.known = true; return FIR.norm; }
/** A room correction's response is at most this long, in seconds (afir's maxir). */
export const ROOM_MAX_S = 10;

/** The room correction in the engine: a ConvolverNode, not normalised, made once the response is read. */
function convolverNode (ctx) {
  const input = stereo(ctx), output = ctx.createGain(); let key = '', conv = null;
  input.connect(output);   // as it is until the response is read
  const swap = next => {
    try { input.disconnect(); } catch (_) {} try { conv?.disconnect(); } catch (_) {}
    conv = next;
    if (conv) { input.connect(conv); conv.connect(output); } else input.connect(output);
  };
  const node = {
    input, output, loading: null,   // loading: until the response is read and in place (WebChain.ready)
    set: s => {
      const url = s.room?.url || '', k = url; if (k === key) return; key = k;
      if (!url) { swap(null); node.loading = null; return; }
      node.loading = fetch(url).then(r => { if (!r.ok) throw new Error('it answered ' + r.status); return r.arrayBuffer(); })
        .then(b => ctx.decodeAudioData(b))
        .then(buf => { if (key !== k) return; const c = ctx.createConvolver(); c.normalize = false; c.buffer = buf; swap(c); })
        .catch(e => { if (!convolverNode.said) { convolverNode.said = true; console.warn('[sound-chain] the room correction could not be read:', e && e.message); } });
    },
    stop: () => { key = '\0'; },
  };
  return node;
}

/** Headphone surround (v3.68.0): FFmpeg's headphone filter's speakers, and its gain back for eight channels. */
export const SURROUND = { map: 'FL|FR|FC|LFE|BL|BR|SL|SR', gain: 24, lfe: -3 };

export const EFFECTS = [
  {
    // Headphone surround for films (v3.68.0): a 5.1 or 7.1 film made 7.1,
    // then each speaker heard through a dummy head's two ears at its place
    // around the head (FFmpeg's headphone filter, the measurements read from
    // their file: src/vendor/kemar/kemar-7.1.wav). The filter lowers the sound
    // 3 dB a channel, which gain=24 gives back for eight, and puts the LFE
    // in both ears as it is, here 3 dB down. First, while the film still has
    // its channels. mpv only: the engine plays stereo songs, and goes
    // through as it is.
    id: 'surround',
    on: s => !!s.surround,
    mpv: s => ['aformat=channel_layouts=7.1', `anull[bmsur];amovie=filename=${fgPath(s.surround.path)}[bmhrir];[bmsur][bmhrir]headphone=map=${SURROUND.map}:hrir=multich:gain=${SURROUND.gain}:lfe=${SURROUND.lfe}`],
    web: ctx => { const g = ctx.createGain(); return { input: g, output: g }; },
  },
  {
    // The equalizer's preamp (v3.49.0): the whole sound up or down before the
    // bands, so a curve that lifts every band need not crackle.
    // v3.59.0: and the headroom, the sound lowered by as much as everything lifts it
    id: 'preamp', heard: true,
    on: s => s.preamp - headroomOf(s) !== 0,
    mpv: s => [`volume=${+(s.preamp - headroomOf(s)).toFixed(1)}dB`],
    web: ctx => { const g = ctx.createGain(); return { input: g, output: g, set: (s, to) => to(g.gain, Math.pow(10, (s.preamp - headroomOf(s)) / 20)) }; },
  },
  {
    // The equalizer: fifteen bands (v3.59.0), each the same peaking filter
    // in both players (EQ_Q). Before, ten bands of two different widths.
    id: 'eq', heard: true, fade: 0.2,
    on: s => s.eq.some(g => g !== 0),
    mpv: s => s.eq.flatMap((g, i) => g ? [`equalizer=f=${EQ_FREQUENCIES[i]}:width_type=q:width=${EQ_Q}:g=${g}`] : []),
    web: ctx => {
      const bands = EQ_FREQUENCIES.map(f => {
        const b = ctx.createBiquadFilter();
        b.type = 'peaking'; b.frequency.value = f; b.Q.value = EQ_Q; b.gain.value = 0;
        return b;
      });
      for (let i = 1; i < bands.length; i++) bands[i - 1].connect(bands[i]);
      const last = bands.map(() => 0);
      return {
        input: bands[0], output: bands[bands.length - 1], bands,
        set: (s, to) => bands.forEach((b, i) => { if (s.eq[i] !== last[i]) { last[i] = s.eq[i]; to(b.gain, s.eq[i]); } }),
      };
    },
  },
  {
    // The parametric equalizer (v3.68.0): bands at any frequency and width,
    // made in the panel or loaded from an AutoEq or Equalizer APO file
    // (peq.js). Heard, as the equalizer is.
    id: 'peq', heard: true,
    on: s => !!s.peq,
    mpv: s => bandsMpv(s.peq),
    web: ctx => bandsWeb(ctx, s => s.peq),
  },
  {
    // The key (v3.59.0): up or down in semitones, the speed kept. Heard, so
    // the visualiser shows the notes where they now are.
    id: 'key', heard: true,
    on: s => s.key !== 0,
    mpv: s => pitchMpv(semis(s.key)),
    web: ctx => { const p = pitchNode(ctx); return { ...p, set: s => p.ratio(semis(s.key || 0)) }; },
  },
  {
    // Headphone correction (v3.59.0): a pair of headphones' measured curve
    // turned into filters (OPRA), so they sound as a neutral pair would. Not
    // heard: the visualiser shows the music, not the headphones. Peaks are
    // the same filter in both players; a shelf is FFmpeg's with its Q in
    // mpv and the same cookbook filter as an IIR filter in the engine.
    id: 'hp',
    on: s => !!s.hp,
    mpv: s => bandsMpv(s.hp),
    web: ctx => bandsWeb(ctx, s => s.hp),
  },
  {
    // Room and speaker correction (v3.68.0): a filter's impulse response, as
    // REW and other room tools export one, applied by convolution. mpv:
    // FFmpeg's afir, the response read from its file and taken as it is
    // (firNorm), one response for every channel, or a stereo one for the
    // two speakers, the sound made stereo first. The engine: a ConvolverNode,
    // not normalised either, the response decoded at the engine's rate.
    // Not heard: it corrects the room, and the visualiser shows the music.
    // headroomOf() lowers the sound by the most it lifts.
    id: 'room',
    on: s => !!s.room,
    mpv: s => !FIR.known ? [] : [...(s.room.channels === 2 ? ['aformat=channel_layouts=stereo'] : []),
      `anull[bmroom];amovie=filename=${fgPath(s.room.path)}[bmir];[bmroom][bmir]afir=${FIR.norm}:irfmt=${s.room.channels === 2 ? 'input' : 'mono'}:maxir=${ROOM_MAX_S}`],
    web: ctx => convolverNode(ctx),
  },
  {
    // Crossfeed (v3.59.0), for headphones: the difference between the ears
    // lowered below about 1 kHz, so the lows reach both, as from speakers.
    // FFmpeg's crossfeed, and its sum written out for the engine: the middle
    // as it is, the sides through the same low shelf, the ears made again.
    id: 'crossfeed',
    on: s => s.crossfeed,
    mpv: () => [`crossfeed=strength=${CROSSFEED.strength}:range=${CROSSFEED.range}:slope=${CROSSFEED.slope}:level_in=${CROSSFEED.in}:level_out=1`],
    web: ctx => {
      const input = stereo(ctx), split = ctx.createChannelSplitter(2), merge = ctx.createChannelMerger(2);
      input.connect(split);
      const mid = ctx.createGain(), side = ctx.createGain(); mid.gain.value = 0.5 * CROSSFEED.in; side.gain.value = 0.5 * CROSSFEED.in;
      const neg = ctx.createGain(); neg.gain.value = -1;
      split.connect(mid, 0); split.connect(mid, 1); split.connect(side, 0); split.connect(neg, 1); neg.connect(side);
      const c = crossfeedCoefs(ctx.sampleRate), shelf = ctx.createIIRFilter(c.slice(0, 3), c.slice(3));
      side.connect(shelf);
      const sideNeg = ctx.createGain(); sideNeg.gain.value = -1; shelf.connect(sideNeg);
      mid.connect(merge, 0, 0); shelf.connect(merge, 0, 0);
      mid.connect(merge, 0, 1); sideNeg.connect(merge, 0, 1);
      return { input, output: merge };
    },
  },
  {
    // Clear voice (v3.49.0), for films: mpv's dialoguenhance finds what is
    // the voice and puts it in a centre channel of its own, which is added
    // back to both ears, so the words come forward over the music and the
    // bangs. It takes stereo (a 5.1 film is made stereo first, while it is
    // on). The engine lifts the voice's band in the middle of the stereo
    // picture by about as much.
    id: 'voice',
    on: s => s.voice,
    // dialoguenhance's centre is the voice at some 2.6 times: 0.4 of it in each ear is about twice the voice (+6 dB)
    mpv: () => ['dialoguenhance', `pan=stereo|c0=c0+${VOICE_LIFT.mpv}*c2|c1=c1+${VOICE_LIFT.mpv}*c2`],
    web: ctx => {
      const input = stereo(ctx), split = ctx.createChannelSplitter(2), merge = ctx.createChannelMerger(2), mid = ctx.createGain(), lift = ctx.createGain();
      input.connect(split);
      mid.gain.value = 0.5; lift.gain.value = VOICE_LIFT.web;
      for (const ch of [0, 1]) { split.connect(mid, ch); const d = ctx.createGain(); split.connect(d, ch); d.connect(merge, 0, ch); }
      const band = series(mid, biquad(ctx, 'highpass', VOICE_BAND[0]), biquad(ctx, 'lowpass', VOICE_BAND[1]), lift);
      for (const ch of [0, 1]) band.output.connect(merge, 0, ch);
      return { input, output: merge };
    },
  },
  {
    // Which ear hears what. Two channels first, mixed as speakers would: a
    // 5.1 film's centre (its voices) is in both, where pan's c0 and c1 alone
    // would be the front left and right only.
    id: 'channels',
    on: s => s.channels !== 'stereo',
    mpv: s => ['aformat=channel_layouts=stereo', pan(ROUTES[s.channels])],
    web: ctx => {
      const two = ctx.createGain();
      two.channelCount = 2; two.channelCountMode = 'explicit'; two.channelInterpretation = 'speakers';
      const split = ctx.createChannelSplitter(2), merge = ctx.createChannelMerger(2);
      two.connect(split);
      const g = [0, 1].map(from => [0, 1].map(to => { const n = ctx.createGain(); split.connect(n, from); n.connect(merge, 0, to); return n; }));
      return { input: two, output: merge, set: s => { const r = ROUTES[s.channels]; if (r) for (const f of [0, 1]) for (const t of [0, 1]) g[f][t].gain.value = r[f][t]; } };
    },
  },
  {
    // The voice changer (v3.59.0): one at a time, before night mode.
    id: 'voicefx',
    on: s => s.voicefx !== 'off',
    mpv: s => voiceMpv(s.voicefx),
    web: ctx => {
      // made again when the voice changes: each is a different set of nodes
      const input = stereo(ctx), output = ctx.createGain(); let cur = null, id = null;
      return {
        input, output,
        set: s => {
          if (s.voicefx === id || s.voicefx === 'off') return;
          if (cur) { try { input.disconnect(cur.input); cur.output.disconnect(output); } catch (_) {} cur.stop?.(); }
          id = s.voicefx; cur = voiceNode(ctx, id); input.connect(cur.input); cur.output.connect(output);
        },
        stop: () => cur?.stop?.(),
      };
    },
  },
  {
    id: 'night',
    on: s => s.night,
    mpv: () => [`acompressor=threshold=${NIGHT.threshold}:ratio=${NIGHT.ratio}:attack=${NIGHT.attack * 1000}:release=${NIGHT.release * 1000}:makeup=${NIGHT.makeup}`],
    web: ctx => {
      // the engine's knee is softer (12 dB): a compressor's knee in Web Audio is in decibels, FFmpeg's a ratio.
      // Its own make-up gain is taken off (v3.49.0): only NIGHT.makeup, as in mpv.
      const comp = evenCompressor(ctx, { threshold: Math.round(20 * Math.log10(NIGHT.threshold)), knee: 12, ratio: NIGHT.ratio, attack: NIGHT.attack, release: NIGHT.release });
      const up = ctx.createGain(); up.gain.value = NIGHT.makeup;
      comp.output.connect(up);
      return { input: comp.input, output: up };
    },
  },
  // The sound modes (v3.49.0): one at a time, after night mode and before
  // the boost and the limiter. Nightcore is only faster (rateOf), so it has
  // no filters here.
  {
    id: 'slowed',
    on: s => s.mode === 'slowed',
    mpv: () => [reverbMpv('slowed')],
    web: ctx => reverbNode(ctx, 'slowed'),
  },
  {
    id: '8d',
    on: s => s.mode === '8d',
    mpv: () => ['aformat=channel_layouts=stereo', mix(CIRCLE.narrow), `apulsator=hz=${CIRCLE.hz}:amount=${CIRCLE.amount}`, reverbMpv('space')],
    web: ctx => { const c = circleNode(ctx), r = reverbNode(ctx, 'space'); c.output.connect(r.input); return { input: c.input, output: r.output, stop: c.stop }; },
  },
  {
    // A low shelf, +8 dB below about 100 Hz: FFmpeg's lowshelf with a slope
    // of 1 is the same filter as Web Audio's (FFmpeg's bass, given the same
    // numbers, came out 1.4 dB stronger: scripts/sound-check.mjs).
    id: 'bass',
    on: s => s.mode === 'bass',
    mpv: () => ['lowshelf=g=8:f=100:t=s:w=1'],
    web: ctx => { const b = biquad(ctx, 'lowshelf', 100, { gain: 8 }); return { input: b, output: b }; },
  },
  {
    // Each ear less the other, which takes away what is the same in both,
    // and the other ear's lowest notes added back, so the bass and the kick
    // drum (also in the middle) stay: left is L - R + low(R), right is
    // R - L + low(L). At the bottom that is L and R again, and above it L - R
    // and R - L, with no dip between the two (a low and a high filter added
    // would cancel each other at the crossing).
    id: 'karaoke',
    on: s => s.mode === 'karaoke',
    // The low filter twice over, steeper, so less of a voice above it comes back with the bass.
    mpv: () => ['aformat=channel_layouts=stereo', `asplit=2[ka][kb];[kb]lowpass=f=${KARAOKE_LOW},lowpass=f=${KARAOKE_LOW},${mix([[0, 1], [1, 0]])}[kc];[ka]${mix([[1, -1], [-1, 1]])}[kd];[kd][kc]amix=inputs=2,volume=2`],
    web: ctx => {
      const input = stereo(ctx), output = ctx.createGain(), diff = mixNode(ctx, [[1, -1], [-1, 1]]);
      const low = series(biquad(ctx, 'lowpass', KARAOKE_LOW), biquad(ctx, 'lowpass', KARAOKE_LOW), mixNode(ctx, [[0, 1], [1, 0]]));
      input.connect(diff.input); diff.output.connect(output);
      input.connect(low.input); low.output.connect(output);
      return { input, output };
    },
  },
  {
    id: 'hall',
    on: s => s.mode === 'hall',
    mpv: () => [reverbMpv('hall')],
    web: ctx => reverbNode(ctx, 'hall'),
  },
  {
    id: 'lofi',
    on: s => s.mode === 'lofi',
    mpv: () => [`highpass=f=${LOFI.low}`, `lowpass=f=${LOFI.high}`, `vibrato=f=${LOFI.hz}:d=${LOFI.depth}`],
    web: ctx => { const w = wowNode(ctx); return { ...series(biquad(ctx, 'highpass', LOFI.low), biquad(ctx, 'lowpass', LOFI.high), w), stop: w.stop }; },
  },
  {
    // Wider: what differs between the ears made half as much again (the
    // middle stays as it is). FFmpeg's extrastereo at 1.6, written as gains.
    id: 'wide',
    on: s => s.mode === 'wide',
    mpv: () => ['aformat=channel_layouts=stereo', mix(WIDE)],
    web: ctx => mixNode(ctx, WIDE),
  },
  {
    id: 'boost',
    on: s => s.boost > 1,
    mpv: s => [`volume=${s.boost}`],
    web: ctx => { const g = ctx.createGain(); return { input: g, output: g, set: s => { g.gain.value = s.boost; } }; },
  },
  {
    // A limiter after night mode or a boost, so the loud parts do not crackle.
    // No level= for mpv: FFmpeg before 5.1 has no such option, and an option
    // it does not know fails the whole filter, equalizer and all. v3.49.0:
    // also after clear voice, a preamp above 0 and the modes that add sound.
    // The engine's has its own make-up gain taken off: it only holds the
    // peaks down, as mpv's does.
    id: 'limit',
    on: s => s.night || s.boost > 1 || s.voice || s.preamp > 0 || LOUD.has(s.mode) || s.voicefx !== 'off' || !!s.surround || (!!s.room && !s.headroom),   // v3.68.0: and the surround's eight channels in two, and a room correction with no headroom
    mpv: () => ['alimiter=limit=0.95'],
    web: ctx => evenCompressor(ctx, { threshold: -1.5, knee: 0, ratio: 20, attack: 0.002, release: 0.1 }),
  },
];

/** mpv's af for these settings: one lavfi filter, or '' when every effect is off. */
export function lavfi (s) {
  s = settings(s);
  const parts = EFFECTS.filter(e => e.on(s)).flatMap(e => e.mpv(s));
  if (!parts.length) return '';
  const g = parts.join(',');
  // v3.68.0: a graph that reads a file (the room's response, the surround's head) is handed to mpv by its
  // length in bytes (%n%), so a bracket or a comma in the file's place cannot end mpv's own reading of it
  return /amovie=/.test(g) ? `lavfi=graph=%${new TextEncoder().encode(g).length}%${g}` : `lavfi=[${g}]`;
}

/**
 * The same chain in Web Audio, for the in-app engine:
 *
 *   from -> [heard effects] -> heard -> [the others] -> to
 *
 * from is the song, heard a node the visualiser listens to, to the volume.
 * Nothing is between them until an effect is on. Changing the settings puts
 * effects in and takes them out; the links that stay are left alone.
 */
export class WebChain {
  constructor (ctx, { from, heard, to }) {
    this.ctx = ctx; this.from = from; this.heard = heard; this.to = to;
    this.made = new Map();       // effect id -> its nodes, made the first time it is on
    this.live = [];              // the effects in the chain now, in order
    this.links = [];             // [a, b]: what this chain connected
    this._fading = new Map();    // effect id -> timer: off, settling before it leaves
    this._settled = new Set();
    this.s = settings();
    this._wire([]);
  }

  /** A value glides while the sound runs (a step clicks), and is set outright at rest. */
  _to (param, v) {
    try {
      if (this.ctx.state === 'running') param.setTargetAtTime(v, this.ctx.currentTime, 0.02);
      else { param.cancelScheduledValues(0); param.value = v; }
    } catch (_) { param.value = v; }
  }

  set (next) {
    const s = this.s = settings(next);
    const to = (p, v) => this._to(p, v);
    const ids = [];
    for (const e of EFFECTS) {
      let n = this.made.get(e.id);
      if (e.on(s)) {
        clearTimeout(this._fading.get(e.id)); this._fading.delete(e.id);
        if (!n) { n = e.web(this.ctx); this.made.set(e.id, n); }
        n.set?.(s, to);
        ids.push(e.id);
      } else if (n && this.live.includes(e.id) && e.fade && this.ctx.state === 'running' && !this._settled.has(e.id)) {
        // Leaving: brought to nothing first (a flat equalizer), then out.
        n.set?.(s, to);
        if (!this._fading.has(e.id)) {
          this._fading.set(e.id, setTimeout(() => {
            this._fading.delete(e.id); this._settled.add(e.id);
            try { this.set(this.s); } finally { this._settled.delete(e.id); }
          }, e.fade * 1000));
        }
        ids.push(e.id);
      } else if (n) n.set?.(s, to);   // out of the chain, at its resting values for when it comes back
    }
    this._wire(ids);
  }

  _wire (ids) {
    const nodes = id => this.made.get(id);
    const isHeard = id => EFFECTS.find(e => e.id === id)?.heard;
    const path = [this.from, ...ids.filter(isHeard).map(nodes), this.heard, ...ids.filter(id => !isHeard(id)).map(nodes), this.to];
    const links = [];
    for (let i = 1; i < path.length; i++) links.push([path[i - 1].output || path[i - 1], path[i].input || path[i]]);
    const has = (list, [a, b]) => list.some(([x, y]) => x === a && y === b);
    for (const l of this.links) if (!has(links, l)) { try { l[0].disconnect(l[1]); } catch (_) {} }
    for (const l of links) if (!has(this.links, l)) l[0].connect(l[1]);
    this.links = links; this.live = ids;
  }

  /** Resolves once the effects' worklets (the key's pitch shifter) are loaded and in place, or could not be. */
  ready () {
    // v3.68.0: and a room correction's response, read and in place
    const room = [...this.made.values()].map(n => n.loading).filter(Boolean).map(p => p.catch(() => {}));
    return Promise.all([(this.ctx.__bmPitch || Promise.resolve()).catch(() => {}), ...room]).then(() => new Promise(r => setTimeout(r, 0)));
  }

  /** The timers stopped, for an engine being taken down, and the effects' own oscillators. */
  destroy () {
    for (const t of this._fading.values()) clearTimeout(t); this._fading.clear();
    for (const n of this.made.values()) { try { n.stop?.(); } catch (_) {} }
  }
}

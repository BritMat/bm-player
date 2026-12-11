#!/usr/bin/env python3
"""
The head set for headphone surround (v3.68.0): eight loudspeakers around a
head, as FFmpeg's headphone filter takes them (hrir=multich): one WAV, two
channels for each speaker in the order of the map (FL FR FC LFE BL BR SL SR),
the left ear's response then the right ear's.

The measurements are MIT's KEMAR dummy head (Bill Gardner and Keith Martin,
MIT Media Lab, 1994), "provided free with no restrictions on use, provided the
authors are cited when the data is used in any research or commercial
application". They are read from the tables of Aristotel Digenis's MIT HRTF
C Library (MIT licence), as libspatialaudio carries them:

  git clone --depth 1 https://github.com/videolabs/libspatialaudio
  python3 tools/hrtf/build-hrir.py libspatialaudio/source/mit_hrtf/normal/mit_hrtf_normal_48000.h

Only the numbers are read from the table, as text. The set was measured on
the right side only (azimuth 0 to 180, the right ear second): a speaker on
the left is its mirror, the ears swapped.

The dummy head's own ear and microphone colour is in every measurement, so
it is taken out: the average of every direction's power for both ears (the
diffuse field), smoothed to a third of an octave, is evened out by a minimum
phase filter, as headphone surround sets usually are. The level is set so a
centre voice comes out of each ear about 3 dB lower than it went in, as a
stereo downmix puts the centre.

  speakers: front left and right at 30 degrees, centre, the LFE (which the
  filter adds to both ears as it is, not through these), the sides at 100
  degrees and the backs at 145, which suits 5.1 and 7.1 both (ITU-R BS.775)
"""
import re
import sys
import numpy as np

RATE = 48000
TAPS = 256
SPEAKERS = [('FL', -30), ('FR', 30), ('FC', 0), ('LFE', 0), ('BL', -145), ('BR', 145), ('SL', -100), ('SR', 100)]

def read_table(path):
    src = open(path, encoding='utf-8', errors='replace').read()
    pat = re.compile(r'//\s*H(-?\d+)e(\d+)a\.wav\s*\{([^}]*)\}\s*,\s*\{([^}]*)\}', re.S)
    nums = lambda t: np.array([int(x) for x in t.replace('\n', ' ').split(',') if x.strip()], dtype=float) / 32768.0
    sets = {(int(m.group(1)), int(m.group(2))): (nums(m.group(3)), nums(m.group(4))) for m in pat.finditer(src)}
    if (0, 0) not in sets or (0, 90) not in sets:
        sys.exit('that file does not hold the KEMAR table at elevation 0')
    return sets

def pair(sets, az):
    """Left and right ear for a speaker at az degrees (negative: to the left)."""
    l, r = sets[(0, abs(az))]
    return (r, l) if az < 0 else (l, r)

def smooth(power, freqs, third=1 / 3):
    out = np.empty_like(power)
    for i, f in enumerate(freqs):
        if f <= 0:
            out[i] = power[i]
            continue
        lo, hi = f * 2 ** (-third / 2), f * 2 ** (third / 2)
        sel = (freqs >= lo) & (freqs <= hi)
        out[i] = power[sel].mean()
    return out

def min_phase(mag, n):
    """A minimum phase filter of n taps with this magnitude (on an FFT grid of len(mag) = N/2 + 1)."""
    N = (len(mag) - 1) * 2
    logm = np.log(np.maximum(mag, 1e-8))
    cep = np.fft.irfft(logm, N)
    fold = np.zeros(N)
    fold[0] = cep[0]
    fold[1:N // 2] = 2 * cep[1:N // 2]
    fold[N // 2] = cep[N // 2]
    h = np.fft.irfft(np.exp(np.fft.rfft(fold)), N)
    return h[:n]

def main(path, out):
    sets = read_table(path)
    N = 4096
    freqs = np.fft.rfftfreq(N, 1 / RATE)
    # the diffuse field: every direction, both ears
    power = np.zeros(len(freqs))
    for l, r in sets.values():
        power += np.abs(np.fft.rfft(l, N)) ** 2 + np.abs(np.fft.rfft(r, N)) ** 2
    power /= 2 * len(sets)
    df = np.sqrt(smooth(power, freqs))
    band = (freqs >= 200) & (freqs <= 8000)
    df /= np.sqrt((df[band] ** 2).mean())
    inv = 1 / np.clip(df, 10 ** (-12 / 20), 10 ** (12 / 20))     # at most 12 dB either way
    inv[freqs < 40] = inv[np.argmin(np.abs(freqs - 40))]           # the lowest notes left as they are
    inv[freqs > 18000] = inv[np.argmin(np.abs(freqs - 18000))]
    eq = min_phase(inv, 512)
    fade = np.ones(TAPS)
    fade[-32:] = np.cos(np.linspace(0, np.pi / 2, 32)) ** 2
    irs = {}
    for name, az in SPEAKERS:
        l, r = pair(sets, az)
        irs[name] = tuple(np.convolve(x, eq)[:TAPS] * fade for x in (l, r))
    # a centre voice about 3 dB lower in each ear, over the voice's range
    cl, cr = irs['FC']
    g = lambda h: np.sqrt((np.abs(np.fft.rfft(h, N))[band] ** 2).mean())
    k = 10 ** (-3 / 20) / ((g(cl) + g(cr)) / 2)
    data = np.zeros((TAPS, 2 * len(SPEAKERS)), dtype=np.float32)
    for i, (name, _) in enumerate(SPEAKERS):
        data[:, 2 * i] = irs[name][0] * k
        data[:, 2 * i + 1] = irs[name][1] * k
    write_wav(out, data)
    for i, (name, az) in enumerate(SPEAKERS):
        el, er = (data[:, 2 * i] ** 2).sum(), (data[:, 2 * i + 1] ** 2).sum()
        print(f'{name:>3} {az:>5}: left {10 * np.log10(el):6.1f} dB, right {10 * np.log10(er):6.1f} dB')
    print('peak', float(np.abs(data).max()), 'written', out)

def write_wav(path, data):
    """32-bit float WAV, the channels as they are."""
    frames, ch = data.shape
    body = data.astype('<f4').tobytes()
    fmt = (3).to_bytes(2, 'little') + ch.to_bytes(2, 'little') + RATE.to_bytes(4, 'little') + (RATE * ch * 4).to_bytes(4, 'little') + (ch * 4).to_bytes(2, 'little') + (32).to_bytes(2, 'little')
    chunks = b'fmt ' + len(fmt).to_bytes(4, 'little') + fmt + b'data' + len(body).to_bytes(4, 'little') + body
    with open(path, 'wb') as f:
        f.write(b'RIFF' + (4 + len(chunks)).to_bytes(4, 'little') + b'WAVE' + chunks)

if __name__ == '__main__':
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    main(sys.argv[1], sys.argv[2] if len(sys.argv) > 2 else 'src/vendor/kemar/kemar-7.1.wav')

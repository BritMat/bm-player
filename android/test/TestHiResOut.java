package io.github.britmat.bmplayer;

import android.media.AudioFormat;

/** HiResOut's choice among what a USB DAC offers (v3.66.0), without Android. */
public class TestHiResOut {
    static int bad = 0;
    static void ok(boolean c, String what) { System.out.println((c ? "  ok   " : "  FAIL ") + what); if (!c) bad++; }

    public static void main(String[] a) {
        final int P16 = AudioFormat.ENCODING_PCM_16BIT, P24 = AudioFormat.ENCODING_PCM_24BIT_PACKED, P32 = AudioFormat.ENCODING_PCM_32BIT, PF = AudioFormat.ENCODING_PCM_FLOAT, BP = HiResOut.BIT_PERFECT;
        int[][] dac = {
            { P16, 44100, 0 }, { P24, 44100, 0 }, { P32, 44100, 0 }, { P16, 44100, BP },
            { P16, 96000, 0 }, { P24, 96000, 0 }, { P32, 96000, BP },
            { PF, 48000, 0 },
        };
        int[] c = HiResOut.choose(dac, 44100, 16, true);
        ok(c != null && c[0] == 3 && c[1] == 1, "a 16-bit song at 44.1 kHz with Pure: bit-perfect, 16-bit");
        c = HiResOut.choose(dac, 44100, 16, false);
        ok(c != null && c[0] == 2 && c[1] == 0, "without Pure: the widest at its rate, through the mixer");
        c = HiResOut.choose(dac, 44100, 24, true);
        ok(c != null && c[0] == 2 && c[1] == 0, "a 24-bit song at 44.1 kHz with no 32-bit bit-perfect offer: the widest through the mixer");
        c = HiResOut.choose(dac, 96000, 24, true);
        ok(c != null && c[0] == 6 && c[1] == 1, "a 24-bit song at 96 kHz with Pure: bit-perfect, 32-bit (AAudio's)");
        c = HiResOut.choose(dac, 96000, 24, false);
        ok(c != null && c[0] == 5 && c[1] == 0, "without Pure the bit-perfect offer is not taken");
        ok(HiResOut.choose(dac, 192000, 24, true) == null, "nothing at 192 kHz: none");
        ok(HiResOut.choose(dac, 0, 16, true) == null && HiResOut.choose(null, 44100, 16, true) == null, "a rate not known, or no offers: none");
        c = HiResOut.choose(dac, 48000, 16, false);
        ok(c != null && c[0] == 7, "float is taken where it is all there is");
        ok(HiResOut.rank(P32) > HiResOut.rank(PF) && HiResOut.rank(PF) > HiResOut.rank(P24) && HiResOut.rank(P24) > HiResOut.rank(P16), "wider first: 32-bit, float, 24-bit, 16-bit");
        ok("44.1 kHz".equals(HiResOut.khz(44100)) && "96 kHz".equals(HiResOut.khz(96000)), "rates in words");
        ok(new HiResOut.Fmt(44100, 24).hiRes() && new HiResOut.Fmt(96000, 16).hiRes() && !new HiResOut.Fmt(48000, 16).hiRes(), "hi-res: more than 16 bits or above 48 kHz");
        System.out.println(bad == 0 ? "HiResOut: all passed" : "HiResOut: " + bad + " failed");
        if (bad > 0) System.exit(1);
    }
}

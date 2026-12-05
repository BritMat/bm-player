package io.github.britmat.bmplayer;

import android.content.Context;
import android.media.AudioAttributes;
import android.media.AudioDeviceInfo;
import android.media.AudioFormat;
import android.media.AudioManager;
import android.media.AudioMixerAttributes;
import android.media.MediaMetadataRetriever;
import android.net.Uri;
import android.os.Build;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Hi-res songs on the phone (v3.66.0).
 *
 * The songs play in mpv in Android itself (MusicPlayer, v3.61.0), through
 * mpv's AudioTrack output. That output sends every song whose samples are
 * whole numbers as 16-bit, and never above the phone's own rate (Android's
 * nativeOutputSampleRate, 48 kHz on most phones): a 24-bit or 96 kHz song
 * lost its extra bits and rate in mpv itself, before Android had it. mpv's
 * AAudio output (in mpv since late 2025) sends deeper songs as 32-bit whole
 * numbers on Android 12 and later, and at the song's own rate. So:
 *
 *   - A hi-res song (more than 16 bits, or above 48 kHz, as Android's own
 *     reader says, MediaMetadataRetriever, Android 12 and later) plays
 *     through AAudio, AudioTrack after it if AAudio will not start. Other
 *     songs and the videos keep AudioTrack, as before.
 *   - With a USB DAC on Android 14 and later, Android is asked to run the
 *     DAC at the song's own rate (AudioMixerAttributes, through
 *     AudioManager.setPreferredMixerAttributes), in the widest format the
 *     DAC offers at that rate. With Pure on, and where the phone offers it
 *     for the song's rate and a format mpv sends (16-bit, or 32-bit for a
 *     deeper song), bit-perfect: Android mixes nothing in and leaves the
 *     volume to the DAC. Which Android gives depends on the phone's maker.
 *
 * What was asked and what Android said goes to the log and to the page, for
 * the sound sheet's signal path. Main thread.
 */
final class HiResOut {
    private HiResOut() { }

    static final String AO_STANDARD = "audiotrack,opensles";
    static final String AO_HIRES = "aaudio,audiotrack,opensles";

    /** A song's rate and bits, 0 where Android did not say. */
    static final class Fmt {
        final int rate, bits;
        Fmt(int rate, int bits) { this.rate = rate; this.bits = bits; }
        boolean hiRes() { return bits > 16 || rate > 48000; }
    }

    private static final Map<String, Fmt> seen = new LinkedHashMap<String, Fmt>(64, 0.75f, true) {
        @Override protected boolean removeEldestEntry(Map.Entry<String, Fmt> e) { return size() > 400; }
    };

    /** What the song is, from Android's own reader, kept by its address. Null before Android 12 or when it cannot say. */
    static Fmt of(Context c, Uri u) {
        if (u == null || Build.VERSION.SDK_INT < 31) return null;
        String key = u.toString();
        synchronized (seen) { Fmt k = seen.get(key); if (k != null) return k; }
        MediaMetadataRetriever r = new MediaMetadataRetriever();
        try {
            r.setDataSource(c, u);
            Fmt k = new Fmt(num(r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_SAMPLERATE)), num(r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_BITS_PER_SAMPLE)));
            synchronized (seen) { seen.put(key, k); }
            return k;
        } catch (Exception e) {
            BMLog.w("hi-res: the song's format could not be read: " + e.getMessage());
            return null;
        } finally {
            try { r.release(); } catch (Exception ignored) { }
        }
    }

    private static int num(String s) { try { return s == null ? 0 : Integer.parseInt(s.trim()); } catch (NumberFormatException e) { return 0; } }

    /** mpv's audio outputs as set now (mpv starts with the standard ones, Mpv.java). */
    static String aoNow = AO_STANDARD;

    /** mpv's audio outputs: changing them makes mpv open its sound again, so only when they change. */
    static void setAo(String ao) {
        if (ao.equals(aoNow)) return;
        try { is.xyz.mpv.MPVLib.setPropertyString("ao", ao); aoNow = ao; } catch (Throwable t) { BMLog.w("hi-res: mpv's audio output: " + t); }
    }

    /** mpv's audio outputs for this song: AAudio first for a hi-res one on Android 12 and later. */
    static String aoFor(Fmt k) { return k != null && k.hiRes() && Build.VERSION.SDK_INT >= 31 ? AO_HIRES : AO_STANDARD; }

    /** The USB DAC the sound goes to, if one is plugged in. */
    static AudioDeviceInfo usbOut(AudioManager am) {
        if (am == null) return null;
        for (AudioDeviceInfo d : am.getDevices(AudioManager.GET_DEVICES_OUTPUTS)) {
            int t = d.getType();
            if (t == AudioDeviceInfo.TYPE_USB_DEVICE || t == AudioDeviceInfo.TYPE_USB_HEADSET) return d;
        }
        return null;
    }

    static final int BIT_PERFECT = 1;   // AudioMixerAttributes.MIXER_BEHAVIOR_BIT_PERFECT

    /** How wide an encoding is, for choosing: 32-bit, float, 24-bit, 16-bit. */
    static int rank(int enc) {
        switch (enc) {
            case AudioFormat.ENCODING_PCM_32BIT: return 5;
            case AudioFormat.ENCODING_PCM_FLOAT: return 4;
            case AudioFormat.ENCODING_PCM_24BIT_PACKED: return 3;
            case AudioFormat.ENCODING_PCM_16BIT: return 1;
            default: return 0;
        }
    }

    static String encName(int enc) {
        switch (enc) {
            case AudioFormat.ENCODING_PCM_32BIT: return "32-bit";
            case AudioFormat.ENCODING_PCM_FLOAT: return "32-bit float";
            case AudioFormat.ENCODING_PCM_24BIT_PACKED: return "24-bit";
            case AudioFormat.ENCODING_PCM_16BIT: return "16-bit";
            default: return "format " + enc;
        }
    }

    /**
     * The choice among what the DAC offers, as [index, bitPerfect ? 1 : 0],
     * or null for none at the song's rate. Each offer is [encoding, rate,
     * behaviour]. Plain arrays, so the choice can be tested without Android.
     */
    static int[] choose(int[][] offers, int rate, int bits, boolean pure) {
        if (offers == null || rate <= 0) return null;
        int want = bits > 16 ? AudioFormat.ENCODING_PCM_32BIT : AudioFormat.ENCODING_PCM_16BIT;
        if (pure) for (int i = 0; i < offers.length; i++) if (offers[i][2] == BIT_PERFECT && offers[i][1] == rate && offers[i][0] == want) return new int[] { i, 1 };
        int best = -1;
        for (int i = 0; i < offers.length; i++) {
            if (offers[i][2] == BIT_PERFECT || offers[i][1] != rate) continue;
            if (best < 0 || rank(offers[i][0]) > rank(offers[best][0])) best = i;
        }
        return best < 0 ? null : new int[] { best, 0 };
    }

    private static AudioAttributes media() { return new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_MUSIC).build(); }

    private static AudioDeviceInfo setOn = null;

    /**
     * The USB DAC for this song (Android 14 and later): its own rate, and
     * bit-perfect with Pure where offered. A sentence for the signal path,
     * or null when there is no USB DAC (and anything asked before is let go).
     */
    static String usbFor(Context c, Fmt k, boolean pure) {
        AudioManager am = (AudioManager) c.getSystemService(Context.AUDIO_SERVICE);
        AudioDeviceInfo d = usbOut(am);
        if (d == null) { clear(c); return null; }
        String name = d.getProductName() == null ? "the USB DAC" : "the USB DAC \"" + d.getProductName() + "\"";
        if (Build.VERSION.SDK_INT < 34) return name + ": before Android 14, Android chooses the rate it runs at.";
        try {
            List<AudioMixerAttributes> list = am.getSupportedMixerAttributes(d);
            int[][] offers = new int[list.size()][];
            JSONArray log = new JSONArray();
            for (int i = 0; i < list.size(); i++) {
                AudioFormat f = list.get(i).getFormat();
                offers[i] = new int[] { f.getEncoding(), f.getSampleRate(), list.get(i).getMixerBehavior() };
                log.put(encName(f.getEncoding()) + " " + f.getSampleRate() + (offers[i][2] == BIT_PERFECT ? " bit-perfect" : ""));
            }
            BMLog.i("hi-res: " + name + " offers " + log);
            if (k == null || k.rate <= 0) { clear(c); return name + ": the song's rate is not known, so Android runs the DAC as it chooses."; }
            int[] pick = choose(offers, k.rate, k.bits, pure);
            if (pick == null) { clear(c); return name + " offers nothing at " + khz(k.rate) + ", so Android converts the song to a rate it offers."; }
            AudioMixerAttributes m = list.get(pick[0]);
            boolean ok = am.setPreferredMixerAttributes(media(), d, m);
            setOn = ok ? d : setOn;
            String what = encName(m.getFormat().getEncoding()) + " at " + khz(m.getFormat().getSampleRate());
            BMLog.i("hi-res: " + name + ": asked for " + what + (pick[1] == 1 ? ", bit-perfect" : "") + ": " + (ok ? "taken" : "refused"));
            if (!ok) return name + ": Android refused " + what + ".";
            return name + " at " + what + (pick[1] == 1 ? ", bit-perfect: nothing mixed in, and the DAC's own volume" : pure ? ", through Android's mixer (the phone offers no bit-perfect mode for this song)" : ", through Android's mixer");
        } catch (Throwable t) {
            BMLog.w("hi-res: the USB DAC: " + t);
            return name + ": Android could not be asked (" + t.getClass().getSimpleName() + ").";
        }
    }

    /** What was asked of Android for the DAC, let go: the music stopped, or the DAC went. */
    static void clear(Context c) {
        if (setOn == null || Build.VERSION.SDK_INT < 34) { setOn = null; return; }
        try {
            AudioManager am = (AudioManager) c.getSystemService(Context.AUDIO_SERVICE);
            am.clearPreferredMixerAttributes(media(), setOn);
        } catch (Throwable t) { BMLog.w("hi-res: letting the DAC go: " + t); }
        setOn = null;
    }

    static String khz(int r) { return r % 1000 == 0 ? (r / 1000) + " kHz" : String.format(java.util.Locale.US, "%.1f kHz", r / 1000.0); }

    /** For the page: what the song is and how it goes out. */
    static JSONObject describe(Fmt k, String ao, String usb) {
        JSONObject o = new JSONObject();
        try {
            if (k != null) { o.put("rate", k.rate); o.put("bits", k.bits); o.put("hiRes", k.hiRes()); }
            o.put("ao", ao.startsWith("aaudio") ? "aaudio" : "audiotrack");
            if (usb != null) o.put("usb", usb);
        } catch (Exception ignored) { }
        return o;
    }
}

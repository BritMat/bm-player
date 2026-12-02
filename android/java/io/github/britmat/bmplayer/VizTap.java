package io.github.britmat.bmplayer;

import android.content.Context;
import android.content.pm.PackageManager;
import android.media.audiofx.Visualizer;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;

import java.nio.charset.Charset;

/**
 * What the visualisers hear when mpv plays the music (v3.61.0): Android's
 * Visualizer, on mpv's own audio session (Mpv.session), so it hears BM
 * Player's sound and nothing else. The page asks for the latest moment of
 * sound each time it draws (Bridge.vizWave) and works out the rest itself
 * (m-native.js), as the web engine's analyser did.
 *
 * Android lets an app listen to sound only with the microphone permission,
 * even its own: nothing is recorded, and the microphone is not used. Open
 * only while something asks: a few seconds without, it closes.
 */
final class VizTap {
    private static final Charset LATIN1 = Charset.forName("ISO-8859-1");
    private static Visualizer viz;
    private static int session;
    private static byte[] buf;
    private static int rate;
    private static long asked, tried;
    private static boolean failed;
    private static String why = "";
    private static final Handler h = new Handler(Looper.getMainLooper());
    private static final Runnable idle = new Runnable() {
        public void run() {
            synchronized (VizTap.class) {
                if (viz != null && SystemClock.uptimeMillis() - asked >= 3000) close();
                else if (viz != null) h.postDelayed(this, 1000);
            }
        }
    };

    private VizTap() { }

    /**
     * The latest moment of the music's sound as 8-bit samples (128 is
     * silence), one character each, or "" when there is none to hear. Any
     * thread (the page's).
     */
    static synchronized String wave(Context c) {
        asked = SystemClock.uptimeMillis();
        if (Mpv.session == 0 || !Mpv.created) return "";
        if (viz == null || session != Mpv.session) {
            if (failed && asked - tried < 5000) return "";        // it would not open: tried again in a while, not each frame
            tried = asked;
            if (!open(c)) return "";
        }
        try {
            if (viz.getWaveForm(buf) != Visualizer.SUCCESS) return "";
            return new String(buf, LATIN1);
        } catch (Throwable t) {
            BMLog.w("visualiser: " + t);
            close();
            return "";
        }
    }

    /** { ok, rate, size, why } for the page. Any thread. */
    static synchronized String info(Context c) {
        boolean allowed = c.checkSelfPermission("android.permission.RECORD_AUDIO") == PackageManager.PERMISSION_GRANTED;
        return "{\"ok\":" + (viz != null) + ",\"allowed\":" + allowed + ",\"rate\":" + (rate > 0 ? rate : 48000)
                + ",\"size\":" + (buf == null ? 1024 : buf.length) + ",\"why\":" + org.json.JSONObject.quote(why) + "}";
    }

    private static boolean open(Context c) {
        close();
        if (c.checkSelfPermission("android.permission.RECORD_AUDIO") != PackageManager.PERMISSION_GRANTED) { why = "permission"; return false; }
        try {
            Visualizer v = new Visualizer(Mpv.session);
            v.setEnabled(false);
            int[] range = Visualizer.getCaptureSizeRange();
            int size = Math.min(2048, Math.max(range[0], Math.min(range[1], 1024)));
            v.setCaptureSize(size);
            v.setScalingMode(Visualizer.SCALING_MODE_AS_PLAYED);
            v.setEnabled(true);
            viz = v;
            session = Mpv.session;
            buf = new byte[size];
            rate = v.getSamplingRate() / 1000;
            why = "";
            if (failed) BMLog.i("visualiser: listening again");
            failed = false;
            h.removeCallbacks(idle);
            h.postDelayed(idle, 1000);
            return true;
        } catch (Throwable t) {
            why = String.valueOf(t.getMessage());
            if (!failed) BMLog.w("visualiser: Android's would not open on the music: " + t);
            failed = true;
            return false;
        }
    }

    static synchronized void close() {
        h.removeCallbacks(idle);
        if (viz == null) return;
        try { viz.setEnabled(false); } catch (Throwable ignored) { }
        try { viz.release(); } catch (Throwable ignored) { }
        viz = null;
        session = 0;
    }
}

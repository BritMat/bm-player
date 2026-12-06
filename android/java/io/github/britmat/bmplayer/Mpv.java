package io.github.britmat.bmplayer;

import android.content.Context;
import android.content.SharedPreferences;
import android.media.AudioManager;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;

import java.io.File;
import java.io.FileOutputStream;
import java.util.ArrayDeque;
import java.util.Locale;

import is.xyz.mpv.MPVLib;

/**
 * mpv itself, one per app (v3.61.0). It used to belong to the window and
 * play only videos (MpvPlayer). Now the music plays in it too (MusicPlayer),
 * and the music belongs to the app, so it goes on when the window or the
 * page goes. One of the two has mpv at a time: a video that opens takes it
 * from the music, and the music takes it back when it plays again.
 *
 * Made once a run, in the order mpv-android's own player makes it (create,
 * the options, init). Every call into mpv is made on the main thread. mpv's
 * own thread reports through MPVLib's one listener, which is here: each
 * report is posted to the main thread and handed to whichever has mpv now.
 */
final class Mpv {
    /** mpv-android's release the libraries come from (android/build-apk.mjs pins it). */
    static final String RELEASE = "2026-09-17";

    static final int NONE = 0, VIDEO = 1, MUSIC = 2;

    // mpv's events (mpv_event_id), as the glue passes them on.
    static final int EV_SHUTDOWN = 1, EV_START_FILE = 6, EV_END_FILE = 7, EV_FILE_LOADED = 8,
            EV_IDLE = 11, EV_VIDEO_RECONFIG = 17, EV_PLAYBACK_RESTART = 21;
    // mpv's log levels: fatal 10, error 20, warn 30, info 40.
    private static final int LOG_WARN = 30;

    /** The videos or the music: what mpv says, on the main thread. */
    interface User {
        void onProperty(String name, Object value);
        void onEvent(int id);
        /** mpv went to the other one (ended false), or ended by itself (true): what this had in it is gone. */
        void lost(boolean ended);
    }

    static boolean created, broken, checked;
    /** This run found mpv had closed the app as it started: the music plays with the web engine this run. */
    static boolean webThisRun;
    static String versions;
    /** The audio session mpv's sound plays in, so the visualiser can listen to it (VizTap). 0: none of its own. */
    static int session;
    private static int mode = NONE;
    private static User video, music;
    private static final Handler main = new Handler(Looper.getMainLooper());

    private Mpv() { }

    static int mode() { return mode; }

    /** Whether u has mpv now. */
    static boolean holds(User u) { return created && u != null && ((mode == VIDEO && video == u) || (mode == MUSIC && music == u)); }

    /**
     * u takes mpv for the videos or the music, and the one that had it is
     * told. Returns the mode before. Main thread.
     */
    static int take(int m, User u) {
        int was = mode;
        User had = was == VIDEO ? video : was == MUSIC ? music : null;
        if (m == VIDEO) video = u; else music = u;
        mode = m;
        if (had != null && had != u) {
            try { had.lost(false); } catch (Throwable t) { BMLog.w("mpv: handing over: " + t); }
        }
        return was;
    }

    /** u is going for good (its window closed). */
    static void forget(User u) {
        if (video == u) { video = null; if (mode == VIDEO) mode = NONE; }
        if (music == u) { music = null; if (mode == MUSIC) mode = NONE; }
    }

    static boolean hasVideoUser() { return video != null; }

    /** Once a run: did mpv bring the app down last time? */
    static synchronized void lastRun(SharedPreferences p) {
        if (checked) return;
        checked = true;
        if (p.getBoolean("mpv_starting", false)) {
            BMLog.e("mpv did not start last time: the app closed while it was starting. "
                    + "Videos play with the web engine until mpv is chosen again in Settings, and the music with the web engine this run.");
            p.edit().putBoolean("mpv_starting", false).putBoolean("mpv_off", true).putBoolean("music_web_once", true).commit();
            webThisRun = true;
        }
    }

    static boolean libsPresent(Context app) {
        try {
            String dir = app.getApplicationInfo().nativeLibraryDir;
            return dir != null && new File(dir, "libmpv.so").exists() && new File(dir, "libplayer.so").exists();
        } catch (Exception e) { return false; }
    }

    /** Why mpv cannot play here, or null when it can (as far as is known before it is started). */
    static String whyNot(Context app) {
        if (broken) return "mpv could not be started on this phone.";
        if (MPVLib.loadError() != null) return "mpv's files could not be loaded (" + MPVLib.loadError() + ").";
        if (!libsPresent(app)) return "mpv is not in this app for this phone's processor (" + android.os.Build.SUPPORTED_ABIS[0] + ").";
        return null;
    }

    // ── starting mpv ─────────────────────────────────────────────────
    /** mpv made and started, if it was not. hz: the screen's refresh rate when a video asks, else 0. Main thread. */
    static boolean ensure(Context ctx, float hz) {
        if (created) return true;
        if (broken) return false;
        Context app = ctx.getApplicationContext();
        SharedPreferences prefs = app.getSharedPreferences("bm", Context.MODE_PRIVATE);
        lastRun(prefs);
        if (!MPVLib.load()) { BMLog.e("mpv's libraries could not be loaded: " + MPVLib.loadError()); return false; }
        File conf = new File(app.getFilesDir(), "mpv"), cache = new File(app.getCacheDir(), "mpv");
        conf.mkdirs();
        cache.mkdirs();
        fontsConf(app, new File(conf, "fonts.conf"));
        long t0 = SystemClock.uptimeMillis();
        prefs.edit().putBoolean("mpv_starting", true).commit();
        MPVLib.setListener(LISTENER);
        try {
            MPVLib.create(app);
        } catch (Throwable t) {
            broken = true;
            BMLog.e("mpv could not be made: " + t);
            prefs.edit().putBoolean("mpv_starting", false).apply();
            return false;
        }
        // mpv exists from here: whatever happens, create() is not called again in this run.
        try {
            // A folder of its own for settings (only fonts.conf, which tells
            // libass where Android keeps its fonts) and one for its caches.
            MPVLib.setOptionString("config", "yes");
            MPVLib.setOptionString("config-dir", conf.getPath());
            MPVLib.setOptionString("gpu-shader-cache-dir", cache.getPath());
            MPVLib.setOptionString("icc-cache-dir", cache.getPath());
            MPVLib.setOptionString("msg-level", "all=warn");
            // mpv-android's choices for a phone.
            MPVLib.setOptionString("profile", "fast");
            MPVLib.setOptionString("vo", "gpu");
            MPVLib.setOptionString("gpu-context", "android");
            MPVLib.setOptionString("opengl-es", "yes");
            MPVLib.setOptionString("hwdec", "mediacodec,mediacodec-copy");
            MPVLib.setOptionString("hwdec-codecs", "h264,hevc,mpeg4,mpeg2video,vp8,vp9,av1");
            MPVLib.setOptionString("ao", "audiotrack,opensles");
            // v3.48.0: half a second of sound ready ahead, not mpv's fifth of
            // one. The phone's log had "Audio device underrun" several times a
            // second in a film's first half minute, while the picture's decoder
            // started (a gap heard each time). The volume swipe sets Android's
            // own volume, so nothing waits on this but the boost past 100%.
            MPVLib.setOptionString("audio-buffer", "0.5");
            MPVLib.setOptionString("audio-set-media-role", "yes");
            MPVLib.setOptionString("volume-max", "150");                 // the volume swipe's boost (v3.42.0)
            // v3.61.0: the sound in a session of its own, which the visualiser
            // can listen to (and only to it, not to other apps).
            try {
                AudioManager am = (AudioManager) app.getSystemService(Context.AUDIO_SERVICE);
                int s = am == null ? 0 : am.generateAudioSessionId();
                if (s > 0) {
                    MPVLib.setOptionString("audiotrack-session-id", String.valueOf(s)); session = s;
                    // v3.66.0: AAudio, for hi-res songs (HiResOut), in the same session, so the visualiser hears it too
                    try { MPVLib.setOptionString("aaudio-session-id", String.valueOf(s)); } catch (Throwable t) { BMLog.w("mpv: AAudio's session: " + t); }
                }
            } catch (Throwable t) { BMLog.w("mpv: no audio session of its own: " + t); }
            // v3.61.0: the songs that follow open before they are needed, and
            // play on with no gap when their sound is the same kind.
            MPVLib.setOptionString("prefetch-playlist", "yes");
            MPVLib.setOptionString("gapless-audio", "weak");
            // What mpv keeps in memory ahead of where it plays, and behind:
            // by how much memory the phone has (v3.45.0). It was 64 MB both
            // ways on every phone since Android 8, a lot on a 2 GB one.
            int mb = cacheMegabytes(app);
            MPVLib.setOptionString("demuxer-max-bytes", String.valueOf(mb * 1024 * 1024));
            MPVLib.setOptionString("demuxer-max-back-bytes", String.valueOf(mb / 2 * 1024 * 1024));
            if (hz > 1) MPVLib.setOptionString("display-fps-override", String.valueOf(hz));
            // BM Player's own: the last picture stays at the end (as a video
            // element does), subtitle files beside the film are found, and
            // subtitles in the phone's language are chosen, unless the film
            // is already in that language.
            MPVLib.setOptionString("keep-open", "yes");
            MPVLib.setOptionString("sub-auto", "fuzzy");
            MPVLib.setOptionString("slang", languages());
            MPVLib.setOptionString("subs-with-matching-audio", "no");
            MPVLib.setOptionString("sub-font", "sans-serif");
            MPVLib.init();
            MPVLib.setOptionString("save-position-on-quit", "no");
            MPVLib.setOptionString("force-window", "no");
            MPVLib.setOptionString("idle", "yes");
            MPVLib.observeProperty("time-pos", MPVLib.FORMAT_DOUBLE);
            MPVLib.observeProperty("duration", MPVLib.FORMAT_DOUBLE);
            MPVLib.observeProperty("pause", MPVLib.FORMAT_FLAG);
            MPVLib.observeProperty("paused-for-cache", MPVLib.FORMAT_FLAG);
            MPVLib.observeProperty("seeking", MPVLib.FORMAT_FLAG);
            MPVLib.observeProperty("eof-reached", MPVLib.FORMAT_FLAG);
            MPVLib.observeProperty("idle-active", MPVLib.FORMAT_FLAG);
            MPVLib.observeProperty("speed", MPVLib.FORMAT_DOUBLE);
            MPVLib.observeProperty("track-list", MPVLib.FORMAT_NONE);
            MPVLib.observeProperty("sid", MPVLib.FORMAT_STRING);
            MPVLib.observeProperty("aid", MPVLib.FORMAT_STRING);
            MPVLib.observeProperty("hwdec-current", MPVLib.FORMAT_STRING);
            created = true;
            versions = MPVLib.getPropertyString("mpv-version") + ", FFmpeg " + MPVLib.getPropertyString("ffmpeg-version");
            BMLog.i("mpv started in " + (SystemClock.uptimeMillis() - t0) + " ms: " + versions + " (mpv-android " + RELEASE + ")");
        } catch (Throwable t) {
            broken = true;
            BMLog.e("mpv could not be started: " + t);
        } finally {
            prefs.edit().putBoolean("mpv_starting", false).apply();
        }
        return created;
    }

    /** mpv goes (the app is closing, or nothing needs it). Main thread. */
    static void destroy() {
        if (!created) return;
        created = false;
        mode = NONE;
        MPVLib.setListener(null);
        try { MPVLib.destroy(); } catch (Throwable t) { BMLog.w("mpv destroy: " + t); }
        VizTap.close();
        BMLog.i("mpv closed");
    }

    @SuppressWarnings("deprecation")
    /** 64 MB on a phone with 4 GB or more, 48 from 3 GB, 32 below, 16 on one Android calls low on memory. */
    private static int cacheMegabytes(Context app) {
        try {
            android.app.ActivityManager am = (android.app.ActivityManager) app.getSystemService(Context.ACTIVITY_SERVICE);
            if (am == null) return 32;
            if (am.isLowRamDevice()) return 16;
            android.app.ActivityManager.MemoryInfo mi = new android.app.ActivityManager.MemoryInfo();
            am.getMemoryInfo(mi);
            // A phone sold as 4 GB tells of 3.5 GB or so: what the system keeps is not counted.
            long mb = mi.totalMem / (1024L * 1024L);
            return mb >= 3400 ? 64 : mb >= 2600 ? 48 : 32;
        } catch (Exception e) { return 32; }
    }

    /** The phone's language, as subtitle languages are written in films (en,eng). */
    private static String languages() {
        Locale l = Locale.getDefault();
        String two = l.getLanguage();
        // Java's old names for three languages.
        if ("in".equals(two)) two = "id"; else if ("iw".equals(two)) two = "he"; else if ("ji".equals(two)) two = "yi";
        String three = "";
        try { three = l.getISO3Language(); } catch (Exception ignored) { }
        if (two.length() == 0) return "en,eng";
        return three.length() > 0 && !three.equals(two) ? two + "," + three : two;
    }

    /**
     * Where libass finds fonts for subtitles: Android's own. The same as
     * mpv-android writes (Utils.writeFontsConf, MIT licence).
     */
    private static void fontsConf(Context app, File f) {
        String s = "<fontconfig>\n<dir>/system/fonts/</dir>\n<dir>/product/fonts/</dir>\n"
                + "<cachedir>" + app.getCacheDir().getPath() + "</cachedir>\n"
                + "<alias><family>serif</family><prefer><family>Noto Serif</family></prefer></alias>\n"
                + "<alias><family>sans-serif</family><prefer><family>Roboto</family><family>Noto Sans</family></prefer></alias>\n"
                + "<alias><family>monospace</family><prefer><family>Droid Sans Mono</family></prefer></alias>\n"
                + "</fontconfig>\n";
        try {
            FileOutputStream o = new FileOutputStream(f);
            try { o.write(s.getBytes("UTF-8")); } finally { o.close(); }
        } catch (Exception e) { BMLog.w("mpv fonts.conf: " + e); }
    }

    // ── from mpv ─────────────────────────────────────────────────────
    private static final ArrayDeque<String> errors = new ArrayDeque<String>();
    private static int logged;                  // mpv's lines in the app's log for this file
    private static volatile long timeAt;
    private static volatile boolean timeNow;
    // v3.48.0: the sound running dry, told at most every half minute with a
    // count (it filled a third of the phone's log, a line each time), and a
    // phone camera's own tags in its films, which mpv skips, not told at all.
    private static int underruns;
    private static long underrunTold;

    /** mpv's last few warnings and errors, for a file that would not play. */
    static String lastErrors() {
        StringBuilder b = new StringBuilder();
        synchronized (errors) { for (String l : errors) b.append(b.length() > 0 ? "\n" : "").append(l); }
        return b.toString();
    }

    static void newFile() { synchronized (errors) { errors.clear(); logged = 0; } }

    private static User now() { return mode == VIDEO ? video : mode == MUSIC ? music : null; }

    // These three run on mpv's thread: nothing here calls into mpv, and the
    // rest is posted to the main thread.
    private static final MPVLib.Listener LISTENER = new MPVLib.Listener() {
        @Override
        public void property(final String name, final Object value) {
            if ("time-pos".equals(name)) {
                long t = SystemClock.uptimeMillis();
                if (!timeNow && t - timeAt < 250) return;              // four times a second is plenty
                timeNow = false;
                timeAt = t;
            }
            main.post(new Runnable() {
                public void run() {
                    User u = now();
                    if (u == null || !created) return;
                    try { u.onProperty(name, value); } catch (Throwable t) { BMLog.w("mpv " + name + ": " + t); }
                }
            });
        }

        @Override
        public void event(final int id) {
            if (id == EV_PLAYBACK_RESTART) timeNow = true;
            main.post(new Runnable() {
                public void run() {
                    if (id == EV_SHUTDOWN) { stopped(); return; }
                    User u = now();
                    if (u == null || !created) return;
                    try { u.onEvent(id); } catch (Throwable t) { BMLog.w("mpv event " + id + ": " + t); }
                }
            });
        }

        @Override
        public void log(String prefix, int level, String text) {
            if (level > LOG_WARN || text == null) return;
            if (text.startsWith("Skipping unhandled metadata")) return;
            if (text.contains("Audio device underrun")) {
                long t = SystemClock.elapsedRealtime();
                int n;
                synchronized (errors) {
                    underruns++;
                    if (underrunTold != 0 && t - underrunTold < 30000) return;
                    n = underruns; underruns = 0; underrunTold = t;
                }
                BMLog.w("mpv: the sound ran dry" + (n > 1 ? " " + n + " times since the last note" : "") + " (audio device underrun)");
                return;
            }
            String line = "[" + prefix + "] " + text.trim();
            synchronized (errors) {
                errors.addLast(line);
                while (errors.size() > 6) errors.removeFirst();
                if (logged++ >= 40) return;                            // a broken file can say the same thing a thousand times
            }
            BMLog.w("mpv " + line);
        }
    };

    /** mpv ended by itself, which it should not: it is made again when next needed. */
    private static void stopped() {
        if (!created) return;
        BMLog.e("mpv stopped by itself: " + lastErrors());
        User u = now();
        created = false;
        mode = NONE;
        MPVLib.setListener(null);
        try { MPVLib.destroy(); } catch (Throwable t) { BMLog.w("mpv destroy: " + t); }
        VizTap.close();
        if (u != null) { try { u.lost(true); } catch (Throwable t) { BMLog.w("mpv stopped: " + t); } }
    }
}

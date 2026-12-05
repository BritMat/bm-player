package io.github.britmat.bmplayer;

import android.content.BroadcastReceiver;
import android.content.ContentUris;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.provider.MediaStore;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.Locale;
import java.util.Random;

import is.xyz.mpv.MPVLib;

/**
 * The music, played by mpv in Android itself (v3.61.0).
 *
 * Until 3.60 the songs played in the page, and Android slows a page that is
 * out of sight: with the screen off, or another app in front, and most of
 * all on Bluetooth, songs broke up, jumped ahead or skipped. Now the page
 * hands over its queue in the order it plays, and the songs go on here, with
 * or without the page:
 *
 *   - mpv holds the song playing and the one after it, opens that one before
 *     it is needed, and goes into it with no gap. Each time it moves on, the
 *     next one is put after it, so the queue never waits on the page.
 *   - The notification, the lock screen and the headset's buttons work it
 *     directly (PlaybackService), not through the page.
 *   - It asks Android for the sound (audio focus): a call pauses it and it
 *     plays on after, another app's sound pauses it, and headphones pulled
 *     out (or a Bluetooth headset gone) pause it.
 *
 * The page still decides what plays (its queue, shuffle and repeat) and
 * shows it. It hears what happens here as 'music' events (MusicPlayer.emit),
 * and when it opens again it asks how things stand (state()).
 *
 * Until something plays, a queue is only kept here (parked): mpv is not
 * started for a song that waits, paused, from the last time. A video that
 * takes mpv parks the music where it was, to go on from there.
 *
 * All of it on the main thread, but state(), which any thread may read.
 */
final class MusicPlayer implements Mpv.User, AudioManager.OnAudioFocusChangeListener {
    private static MusicPlayer one;

    static MusicPlayer get(Context c) {
        if (one == null) one = new MusicPlayer(c.getApplicationContext());
        return one;
    }

    /** The music here has a queue: the notification and the buttons are its. */
    static boolean owns() { return one != null && one.has; }

    /** Any thread: the queue's state for a page that opens, as JSON. */
    static String snapshot() { MusicPlayer m = one; return m == null ? "{\"has\":false}" : m.state(); }

    private static final class Item {
        long id, albumId;
        String src = "", title = "", artist = "", album = "";
        double duration;
        Uri uri;
    }

    private final Context app;
    private final SharedPreferences prefs;
    private final Handler h = new Handler(Looper.getMainLooper());
    private final Random random = new Random();

    private volatile ArrayList<Item> items = new ArrayList<Item>();
    private volatile int at = -1;
    private String repeat = "off";
    private boolean shuffle;
    private volatile boolean has;           // a queue: the bar and the notification show it

    // mpv's side. inMpv: the song is in mpv (else parked, to load at resumeAt).
    private boolean inMpv, active, loaded;
    private String waitFor;                 // the file just asked for, until mpv starts it
    private String curFile, nextFile;
    private int nextAt = -1;
    private int[] wrapPerm;                 // the new round's order, when the next one starts it (shuffle, repeat all)
    private double resumeAt;
    private int failedRun;

    private volatile boolean paused = true;
    private volatile double time, duration;
    private volatile long timeAt;
    private volatile double speed = 1;      // the speed chosen, times a sound mode's
    private boolean pitch = true;           // false while a mode's speed takes the pitch with it
    private String af = "";
    private boolean gapless = true;
    private long timeSent;

    private boolean focus, resumeOnGain, ducked;
    private Object focusReq;                // an AudioFocusRequest (Android 8 and later), kept untyped for Android 7
    private BroadcastReceiver noisy;
    private boolean noisyOn;

    private MusicPlayer(Context app) {
        this.app = app;
        prefs = app.getSharedPreferences("bm", Context.MODE_PRIVATE);
    }

    // ── which engine plays the music ─────────────────────────────────
    private static boolean checked;
    private static String crashedOn;

    /**
     * Whether mpv plays the music here, for the page: JSON { available,
     * reason, web, crashed }. web: Settings chose the web engine. Any thread.
     */
    static String info(Context c) {
        Context app = c.getApplicationContext();
        SharedPreferences p = app.getSharedPreferences("bm", Context.MODE_PRIVATE);
        lastRun(p);
        JSONObject o = new JSONObject();
        try {
            String why = Mpv.whyNot(app);
            if (why == null && p.getBoolean("music_web_once", false)) why = "mpv closed the app last time.";
            o.put("available", why == null);
            if (why != null) o.put("reason", why);
            o.put("web", p.getBoolean("music_web", false));
            if (crashedOn != null) o.put("crashed", crashedOn);
        } catch (Exception ignored) { }
        return o.toString();
    }

    /** Once a run: did the app go down while mpv opened a song? Then the web engine plays the music this run. */
    private static synchronized void lastRun(SharedPreferences p) {
        Mpv.lastRun(p);
        if (checked) return;
        checked = true;
        String s = p.getString("music_opening", null);
        if (s != null && s.length() > 0) {
            crashedOn = s;
            BMLog.e("the app closed while mpv was opening a song last time (" + s + "): the web engine plays the music this run");
            p.edit().remove("music_opening").putBoolean("music_web_once", true).commit();
        } else if (p.getBoolean("music_web_once", false) && !Mpv.webThisRun) {
            // the run after: mpv again
            p.edit().remove("music_web_once").apply();
        }
    }

    static void choose(Context c, boolean mpv) {
        c.getApplicationContext().getSharedPreferences("bm", Context.MODE_PRIVATE).edit().putBoolean("music_web", !mpv).apply();
    }

    // ── from the page ────────────────────────────────────────────────
    /**
     * A new queue, or the same one from another place: { items: [{ id, src,
     * title, artist, album, albumId, duration }], at, start, play, repeat,
     * shuffle, gapless, speed, pitch, af }. items in the order they play.
     */
    void set(String json) {
        JSONObject o;
        try { o = new JSONObject(json); } catch (Exception e) { BMLog.w("music: " + e); return; }
        readSound(o);
        ArrayList<Item> list = parse(o.optJSONArray("items"));
        if (list.isEmpty()) { close(); return; }
        items = list;
        repeat = repeatOf(o.optString("repeat", repeat));
        shuffle = o.optBoolean("shuffle", shuffle);
        has = true;
        failedRun = 0;
        int i = Math.max(0, Math.min(items.size() - 1, o.optInt("at", 0)));
        double start = Math.max(0, o.optDouble("start", 0));
        if (o.optBoolean("play", false)) load(i, start, false);
        else park(i, start);
    }

    /**
     * The same song goes on, in a queue that changed around it (a song added,
     * taken out, moved; shuffle or repeat changed): { items, at, repeat,
     * shuffle }.
     */
    void list(String json) {
        JSONObject o;
        try { o = new JSONObject(json); } catch (Exception e) { BMLog.w("music: " + e); return; }
        ArrayList<Item> list = parse(o.optJSONArray("items"));
        if (list.isEmpty()) { close(); return; }
        Item was = current();
        items = list;
        repeat = repeatOf(o.optString("repeat", repeat));
        shuffle = o.optBoolean("shuffle", shuffle);
        has = true;
        at = Math.max(0, Math.min(items.size() - 1, o.optInt("at", at)));
        Item now = current();
        if (was != null && now != null && !sameSong(was, now)) {
            // the song playing went (taken out of the queue): the one now in its place
            if (inMpv && !paused) load(at, 0, false); else park(at, 0);
            return;
        }
        if (inMpv) {
            MPVLib.setPropertyString("loop-file", "one".equals(repeat) ? "inf" : "no");
            queueNext(true);
        }
    }

    /**
     * A control: play, pause, toggle, next, prev, at (n: song n, playing),
     * ready (n: song n, waiting at its start), seek (s), seekBy (s), speed
     * (a rate), pitch (no: the pitch follows the speed, as Slowed and
     * Nightcore have it), af (sound-chain.js's filter), gapless (yes, no),
     * repeat (off, all, one), close.
     */
    void command(String cmd, String value) {
        if (cmd == null) return;
        double v = 0;
        try { if (value != null && value.length() > 0 && value.matches("-?[0-9.]+")) v = Double.parseDouble(value); } catch (NumberFormatException ignored) { }
        switch (cmd) {
            case "play": play(); break;
            case "pause": pause(); break;
            case "toggle": if (paused) play(); else pause(); break;
            case "next": next(); break;
            case "prev": prev(); break;
            case "at": if (has && v >= 0 && v < items.size()) load((int) v, 0, false); break;
            case "ready": if (has && v >= 0 && v < items.size()) park((int) v, 0); break;
            case "seek": seek(v); break;
            case "seekBy": seek(position() + v); break;
            case "speed": setSpeed(v, pitch); break;
            case "pitch": setSpeed(speed, !"no".equals(value)); break;
            case "af": setAf(value == null ? "" : value); break;
            case "gapless": gapless = !"0".equals(value) && !"no".equals(value); if (inMpv) MPVLib.setPropertyString("gapless-audio", gapless ? "weak" : "no"); break;
            case "repeat": repeat = repeatOf(value); if (inMpv) { MPVLib.setPropertyString("loop-file", "one".equals(repeat) ? "inf" : "no"); queueNext(true); } break;
            case "close": close(); break;
            case "pure": pure = "yes".equals(value); { Item c = current(); if (inMpv && c != null) outFor(c); } break;   // v3.66.0
            default: BMLog.w("music: no such control: " + cmd);
        }
    }

    /** A button in the notification, the lock screen or a headset (PlaybackService). */
    void remote(String action, Object value) {
        double v = value instanceof Number ? ((Number) value).doubleValue() : 0;
        if ("play".equals(action)) play();
        else if ("pause".equals(action)) pause();
        else if ("toggle".equals(action)) { if (paused) play(); else pause(); }
        else if ("next".equals(action)) next();
        else if ("prev".equals(action)) prev();
        else if ("seek".equals(action)) seek(v);
        else if ("seekBy".equals(action)) seek(position() + v);
        else if ("close".equals(action)) { close(); emit("closed"); }
    }

    // ── playing ──────────────────────────────────────────────────────
    private Item current() { return at >= 0 && at < items.size() ? items.get(at) : null; }

    private void play() {
        if (!has) return;
        if (!inMpv) { load(at, resumeAt, false); return; }
        focus(true);
        listenNoisy(true);
        MPVLib.setPropertyBoolean("pause", false);
    }

    private void pause() {
        if (!has) return;
        if (!inMpv) { setPaused(true); return; }
        MPVLib.setPropertyBoolean("pause", true);
    }

    private void next() {
        if (!has) return;
        int to;
        if (at < items.size() - 1) to = at + 1;
        else if ("all".equals(repeat)) { newRound(); to = 0; }
        else return;                                           // the last song: Next does nothing
        load(to, 0, false);
    }

    private void prev() {
        if (!has) return;
        // Into the song a little: back to its start. At its start: the one before.
        if (position() > 3 || at == 0) { seek(0); if (paused) play(); return; }
        load(at - 1, 0, false);
    }

    private void seek(double t) {
        if (!has) return;
        t = Math.max(0, t);
        if (duration > 1) t = Math.min(t, duration - 0.25);
        if (!inMpv) { resumeAt = t; setTime(t); tell(); return; }
        MPVLib.command(new String[] { "seek", String.format(Locale.US, "%.3f", t), "absolute" });
        setTime(t);
        tell();
    }

    /** Where the song is now: from mpv's last word, and the time since if it plays. */
    double position() {
        double t = time;
        if (!paused && inMpv && loaded) t += (SystemClock.elapsedRealtime() - timeAt) / 1000.0 * speed;
        return duration > 0 ? Math.min(t, duration) : t;
    }

    /** Pure on the page (v3.66.0): nothing in the way, and a USB DAC bit-perfect where the phone offers it. */
    private boolean pure = false;

    /**
     * mpv's way out for this song, and the USB DAC (v3.66.0, HiResOut):
     * AAudio for a hi-res song, AudioTrack for the rest, and a USB DAC at
     * the song's own rate. The page hears what was done ('hires').
     */
    private void outFor(Item it) {
        if (it == null || !Mpv.holds(this)) return;
        HiResOut.Fmt k = HiResOut.of(app, it.uri);
        String ao = HiResOut.aoFor(k);
        if (!ao.equals(HiResOut.aoNow)) {
            HiResOut.setAo(ao);
            BMLog.i("music: mpv's sound out by " + (ao.startsWith("aaudio") ? "AAudio" : "AudioTrack") + (k != null ? ", for a " + k.bits + "-bit song at " + k.rate + " Hz" : ""));
        }
        String usb = HiResOut.usbFor(app, k, pure);
        emit("hires", "d", HiResOut.describe(k, HiResOut.aoNow, usb));
    }

    /** Song i, from start seconds, into mpv: playing, or paused there. */
    private void load(int i, double start, boolean startPaused) {
        if (i < 0 || i >= items.size()) return;
        if (!Mpv.ensure(app, 0)) {
            park(i, start);
            emitError("mpv could not start, so the music plays with the phone's web engine.", true);
            return;
        }
        takeMpv();
        at = i;
        Item it = items.get(i);
        String f = fileOf(it);
        if (f == null) {
            // gone from the phone, or not allowed: said, and the next one
            emitFailed(it, false);
            if (failedRun < 4 && i + 1 < items.size()) { load(i + 1, 0, startPaused); return; }
            park(i, 0);
            return;
        }
        outFor(it);   // v3.66.0: AAudio for a hi-res song, and the USB DAC at its rate
        prefs.edit().putString("music_opening", it.src).commit();   // kept until it is heard: if the app goes down, the next run knows
        MPVLib.setPropertyBoolean("pause", startPaused);
        if (!startPaused) { focus(true); listenNoisy(true); }
        waitFor = f;
        curFile = f;
        nextFile = null;
        nextAt = -1;
        wrapPerm = null;
        active = loaded = false;
        inMpv = true;
        duration = it.duration;
        if (start > 0.5) MPVLib.command(new String[] { "loadfile", f, "replace", "-1", String.format(Locale.US, "start=%.3f", start) });
        else MPVLib.command(new String[] { "loadfile", f, "replace" });
        setTime(start);
        setPaused(startPaused);
        BMLog.i("music: " + (startPaused ? "ready: " : "playing ") + (i + 1) + " of " + items.size());
        queueNext(false);
        emitTrack();
        tell();
    }

    /** The queue waits, not in mpv: song i, at start seconds. */
    private void park(int i, double start) {
        at = Math.max(0, Math.min(items.size() - 1, i));
        if (inMpv && Mpv.holds(this)) MPVLib.command(new String[] { "stop" });
        inMpv = active = loaded = false;
        waitFor = curFile = nextFile = null;
        nextAt = -1;
        wrapPerm = null;
        resumeAt = start;
        Item it = current();
        duration = it == null ? 0 : it.duration;
        setTime(start);
        setPaused(true);
        emitTrack();
        tell();
    }

    /** mpv set for the music: no picture, the file's own sound track, and the music's sound. */
    private void takeMpv() {
        int was = Mpv.take(Mpv.MUSIC, this);
        if (was == Mpv.MUSIC && inMpv) return;
        MPVLib.setPropertyString("vid", "no");
        MPVLib.setPropertyString("aid", "auto");
        MPVLib.setPropertyString("sid", "no");
        MPVLib.setPropertyString("audio-delay", "0");
        MPVLib.setPropertyString("mute", "no");
        MPVLib.setPropertyString("ab-loop-a", "no");
        MPVLib.setPropertyString("ab-loop-b", "no");
        MPVLib.setPropertyDouble("volume", ducked ? 50.0 : 100.0);
        MPVLib.setPropertyString("keep-open", "yes");
        MPVLib.setPropertyString("gapless-audio", gapless ? "weak" : "no");
        MPVLib.setPropertyString("loop-file", "one".equals(repeat) ? "inf" : "no");
        MPVLib.setPropertyString("audio-pitch-correction", pitch ? "yes" : "no");
        MPVLib.setPropertyDouble("speed", speed);
        MPVLib.setPropertyString("af", af);
    }

    /**
     * The song after this one, put after it in mpv so mpv opens it early and
     * goes into it with no gap. again: the queue changed, what waits is put
     * right.
     */
    private void queueNext(boolean again) {
        if (!inMpv) return;
        int to = -1;
        int[] perm = null;
        if ("one".equals(repeat)) to = -1;                     // the song goes round by itself (loop-file)
        else if (at < items.size() - 1) to = at + 1;
        else if ("all".equals(repeat)) {
            if (shuffle && items.size() > 1) { perm = shuffled(at); to = perm[0]; }
            else to = 0;
        }
        String f = to < 0 ? null : fileOf(items.get(to));
        if (again || f == null || !f.equals(nextFile)) {
            if (nextFile != null || again) MPVLib.command(new String[] { "playlist-clear" });   // all but the song playing
            nextFile = null;
            if (f != null) MPVLib.command(new String[] { "loadfile", f, "append" });
            nextFile = f;
        }
        nextAt = f == null ? -1 : to;
        wrapPerm = perm;
    }

    /** A new round's order, the song just heard not first: perm[k] is where the k-th comes from now. */
    private int[] shuffled(int last) {
        int n = items.size();
        int[] p = new int[n];
        for (int k = 0; k < n; k++) p[k] = k;
        for (int k = n - 1; k > 0; k--) { int j = random.nextInt(k + 1); int x = p[k]; p[k] = p[j]; p[j] = x; }
        if (n > 1 && p[0] == last) { int x = p[0]; p[0] = p[1]; p[1] = x; }
        return p;
    }

    /** Repeat all came round: shuffled, a new order (the page is told). */
    private void newRound() {
        if (!shuffle || items.size() < 2) return;
        apply(wrapPerm != null ? wrapPerm : shuffled(at));
    }

    private void apply(int[] perm) {
        ArrayList<Item> list = new ArrayList<Item>(items.size());
        JSONArray p = new JSONArray();
        for (int k : perm) { list.add(items.get(k)); p.put(k); }
        items = list;
        wrapPerm = null;
        try { JSONObject o = new JSONObject(); o.put("e", "order"); o.put("perm", p); send(o); } catch (Exception ignored) { }
    }

    private void setSpeed(double r, boolean keepPitch) {
        if (!(r > 0)) return;
        speed = Math.max(0.25, Math.min(4, r));
        pitch = keepPitch;
        if (inMpv && Mpv.holds(this)) {
            time = position(); timeAt = SystemClock.elapsedRealtime();
            MPVLib.setPropertyString("audio-pitch-correction", pitch ? "yes" : "no");
            MPVLib.setPropertyDouble("speed", speed);
        }
        tell();
    }

    private void setAf(String f) {
        if (!AfGuard.ok(f)) { BMLog.w("music: the page's audio filter was not taken (only sound-chain.js's own filters are)"); return; }
        if (f.equals(af)) return;
        af = f;
        if (inMpv && Mpv.holds(this)) MPVLib.setPropertyString("af", af);
    }

    private void readSound(JSONObject o) {
        if (o.has("speed")) { double r = o.optDouble("speed", 1); if (r > 0) speed = Math.max(0.25, Math.min(4, r)); }
        if (o.has("pitch")) pitch = o.optBoolean("pitch", true);
        if (o.has("af")) { String f = o.optString("af", ""); if (AfGuard.ok(f)) af = f; }
        if (o.has("gapless")) gapless = o.optBoolean("gapless", true);
    }

    /** Stopped, and put away: the queue, the notification, the sound. */
    void close() {
        boolean was = has;
        has = false;
        HiResOut.clear(app);   // v3.66.0: the USB DAC as Android chooses again
        if (inMpv && Mpv.holds(this)) MPVLib.command(new String[] { "stop" });
        inMpv = active = loaded = false;
        waitFor = curFile = nextFile = null;
        nextAt = -1;
        items = new ArrayList<Item>();
        at = -1;
        resumeAt = 0;
        setTime(0);
        duration = 0;
        setPaused(true);
        resumeOnGain = false;
        focus(false);
        listenNoisy(false);
        prefs.edit().remove("music_opening").apply();
        if (was) tell();
        // with no window left, mpv need not stay
        if (!Mpv.hasVideoUser() && Mpv.mode() != Mpv.VIDEO) Mpv.destroy();
    }

    /** The app is closing: the music stops for good. */
    static void stopAll() { if (one != null) one.close(); }

    // ── from mpv ─────────────────────────────────────────────────────
    @Override
    public void lost(boolean ended) {
        // A video took mpv, or mpv ended: the music waits where it was.
        if (!inMpv) return;
        double t = position();
        inMpv = active = loaded = false;
        waitFor = curFile = nextFile = null;
        nextAt = -1;
        resumeAt = t;
        setTime(t);
        resumeOnGain = false;
        focus(false);
        listenNoisy(false);
        setPaused(true);
        tell();
        if (ended && has) emitError("mpv stopped. Press play to go on.", false);
    }

    @Override
    public void onProperty(String name, Object v) {
        if (!inMpv) return;
        if ("pause".equals(name)) {
            boolean p = Boolean.TRUE.equals(v);
            if (p == paused) return;
            time = position(); timeAt = SystemClock.elapsedRealtime();
            setPaused(p);
            if (!p) { focus(true); listenNoisy(true); }
            else listenNoisy(false);
            tell();
        } else if (!active) {
            return;                                            // a video's last news, or the song before
        } else if ("time-pos".equals(name)) {
            if (!(v instanceof Double)) return;
            setTime((Double) v);
            long now = SystemClock.elapsedRealtime();
            MainActivity a = MainActivity.current;
            if (a != null && a.seen() && now - timeSent >= 240) { timeSent = now; sendTime(); }
        } else if ("duration".equals(name)) {
            if (!(v instanceof Double)) return;
            double d = (Double) v;
            if (d > 0 && Math.abs(d - duration) > 0.5) { duration = d; tell(); }
            else duration = d;
            emit("duration", "d", d);
        } else if ("eof-reached".equals(name)) {
            if (Boolean.TRUE.equals(v) && nextFile == null && !"one".equals(repeat)) ended();
        } else if ("idle-active".equals(name)) {
            if (Boolean.TRUE.equals(v) && waitFor == null) {
                // nothing left in mpv (the last one would not play): the queue waits at its start
                BMLog.i("music: nothing more to play");
                inMpv = active = loaded = false;
                curFile = nextFile = null;
                resumeAt = 0;
                setTime(0);
                setPaused(true);
                focus(false);
                tell();
                emit("end");
            }
        } else if ("paused-for-cache".equals(name)) {
            emit("buffering", "v", Boolean.TRUE.equals(v));
        }
    }

    @Override
    public void onEvent(int id) {
        if (!inMpv) return;
        if (id == Mpv.EV_START_FILE) {
            String path = MPVLib.getPropertyString("path");
            Integer pos = MPVLib.getPropertyInt("playlist-pos");
            int p = pos == null ? -1 : pos;
            if (waitFor != null) {
                if (p == 0 && waitFor.equals(path)) { waitFor = null; started(); }
                return;                                        // the song before ending, or one asked for and replaced
            }
            if (p >= 1 && nextFile != null && nextFile.equals(path)) {
                // mpv went on into the next song by itself: it becomes the one playing, and the one after it waits
                MPVLib.command(new String[] { "playlist-remove", "0" });
                int to = nextAt;
                if (wrapPerm != null) { apply(wrapPerm); to = 0; }
                at = to;
                curFile = nextFile;
                nextFile = null;
                Item it = current();
                duration = it == null ? 0 : it.duration;
                outFor(it);   // v3.66.0
                setTime(0);
                started();
                queueNext(false);
                emitTrack();
                tell();
            }
        } else if (id == Mpv.EV_FILE_LOADED) {
            if (!active) return;
            loaded = true;
            failedRun = 0;
            Double d = MPVLib.getPropertyDouble("duration");
            if (d != null && d > 0) duration = d;
            emit("loaded");
            tell();
        } else if (id == Mpv.EV_PLAYBACK_RESTART) {
            if (active) prefs.edit().remove("music_opening").apply();   // it is heard: no longer a risk
            timeAt = SystemClock.elapsedRealtime();
            sendTime();
        } else if (id == Mpv.EV_END_FILE) {
            if (!active || waitFor != null) return;
            boolean wasLoaded = loaded;
            active = loaded = false;
            prefs.edit().remove("music_opening").apply();
            if (!wasLoaded) {
                // It would not open. mpv goes on to the next one by itself, if one waits.
                Item it = current();
                emitFailed(it, false);
                if (failedRun >= 4) {
                    MPVLib.command(new String[] { "playlist-clear" });
                    nextFile = null;
                    nextAt = -1;
                }
            }
        }
    }

    private void started() {
        active = true;
        loaded = false;
        Mpv.newFile();
    }

    /** The last song came to its end: the queue waits at its start, paused, as the page's own did. */
    private void ended() {
        BMLog.i("music: the end of the queue");
        MPVLib.setPropertyBoolean("pause", true);
        MPVLib.command(new String[] { "seek", "0", "absolute" });
        setTime(0);
        setPaused(true);
        listenNoisy(false);
        tell();
        emit("end");
    }

    private void setPaused(boolean p) {
        if (p == paused) return;
        paused = p;
        try { JSONObject o = new JSONObject(); o.put("e", "pause"); o.put("v", p); o.put("t", position()); send(o); } catch (Exception ignored) { }
    }

    private void setTime(double t) {
        time = Math.max(0, t);
        timeAt = SystemClock.elapsedRealtime();
    }

    // ── files ────────────────────────────────────────────────────────
    private ArrayList<Item> parse(JSONArray a) {
        ArrayList<Item> list = new ArrayList<Item>();
        if (a == null) return list;
        MainActivity win = MainActivity.current;
        for (int k = 0; k < a.length() && k < 20000; k++) {
            JSONObject o = a.optJSONObject(k);
            if (o == null) continue;
            Item it = new Item();
            it.id = o.optLong("id", 0);
            it.src = o.optString("src", "");
            it.title = o.optString("title", "");
            it.artist = o.optString("artist", "");
            it.album = o.optString("album", "");
            it.albumId = o.optLong("albumId", 0);
            it.duration = Math.max(0, o.optDouble("duration", 0));
            it.uri = uriOf(it.src, win);
            if (it.uri != null) list.add(it);
        }
        return list;
    }

    /** The page's address for a song as Android's: /media/audio/ID, or /opened/N (a file another app gave). */
    private static Uri uriOf(String src, MainActivity win) {
        try {
            if (src.startsWith("/media/audio/")) return ContentUris.withAppendedId(MediaStore.Audio.Media.EXTERNAL_CONTENT_URI, Long.parseLong(src.substring(13)));
            if (src.startsWith("/opened/") && win != null && win.server != null) return win.server.uri(Integer.parseInt(src.substring(8)));
        } catch (Exception ignored) { }
        return null;
    }

    private String fileOf(Item it) { return it == null || it.uri == null ? null : MpvPlayer.readable(app, it.uri); }

    private static boolean sameSong(Item a, Item b) { return a.src.equals(b.src); }

    private static String repeatOf(String r) { return "all".equals(r) || "one".equals(r) ? r : "off"; }

    // ── telling the page and Android ─────────────────────────────────
    /** Any thread. */
    String state() {
        try {
            JSONObject o = new JSONObject();
            o.put("has", has);
            if (!has) return o.toString();
            JSONArray list = new JSONArray();
            ArrayList<Item> its = items;
            for (Item it : its) {
                JSONObject i = new JSONObject();
                i.put("id", it.id);
                i.put("src", it.src);
                i.put("title", it.title);
                i.put("artist", it.artist);
                i.put("album", it.album);
                i.put("albumId", it.albumId);
                i.put("duration", it.duration);
                list.put(i);
            }
            o.put("items", list);
            o.put("at", at);
            o.put("paused", paused);
            o.put("t", position());
            o.put("d", duration);
            o.put("repeat", repeat);
            o.put("shuffle", shuffle);
            o.put("inMpv", inMpv);
            return o.toString();
        } catch (Exception e) { return "{\"has\":false}"; }
    }

    private void emitTrack() {
        Item it = current();
        try {
            JSONObject o = new JSONObject();
            o.put("e", "track");
            o.put("at", at);
            if (it != null) { o.put("id", it.id); o.put("src", it.src); }
            o.put("t", time);
            o.put("d", duration);
            o.put("paused", paused);
            send(o);
        } catch (Exception ignored) { }
    }

    private void emitFailed(Item it, boolean partway) {
        failedRun++;
        if (it != null) BMLog.w("music: could not play " + (it.id != 0 ? "song " + it.id : it.src) + ": " + Mpv.lastErrors().replace('\n', ' '));
        try {
            JSONObject o = new JSONObject();
            o.put("e", "failed");
            if (it != null) { o.put("id", it.id); o.put("src", it.src); o.put("title", it.title); }
            o.put("partway", partway);
            o.put("many", failedRun >= 4);
            send(o);
        } catch (Exception ignored) { }
    }

    private void emitError(String text, boolean web) {
        BMLog.w("music: " + text);
        try { JSONObject o = new JSONObject(); o.put("e", "error"); o.put("text", text); o.put("web", web); send(o); } catch (Exception ignored) { }
    }

    private void sendTime() { emit("time", "t", position()); }

    private void emit(String e) { emit(e, null, null); }

    private void emit(String e, String key, Object value) {
        try {
            JSONObject o = new JSONObject();
            o.put("e", e);
            if (key != null) o.put(key, value);
            send(o);
        } catch (Exception ignored) { }                        // NaN, which JSON cannot carry
    }

    private void send(JSONObject o) {
        MainActivity a = MainActivity.current;
        if (a != null) a.emit("music", o);
    }

    /** Android is told what plays: the notification, the lock screen, a car's screen. */
    private void tell() {
        Item it = current();
        try {
            JSONObject o = new JSONObject();
            o.put("has", has && it != null);
            if (has && it != null) {
                o.put("playing", !paused);
                o.put("title", it.title);
                o.put("artist", it.artist);
                o.put("album", it.album);
                o.put("duration", duration);
                o.put("position", position());
                o.put("speed", speed);
                o.put("artId", it.id > 0 ? it.id : -1);
                o.put("albumId", it.albumId > 0 ? it.albumId : -1);
            }
            PlaybackService.update(app, o.toString());
        } catch (Exception e) { BMLog.w("music: the notification: " + e); }
    }

    // ── sound ────────────────────────────────────────────────────────
    private void focus(boolean want) {
        AudioManager am = (AudioManager) app.getSystemService(Context.AUDIO_SERVICE);
        if (am == null || want == focus) return;
        if (want) {
            int r;
            if (Build.VERSION.SDK_INT >= 26) {
                if (focusReq == null) {
                    focusReq = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
                            .setAudioAttributes(new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA)
                                    .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC).build())
                            .setOnAudioFocusChangeListener(this, h)
                            .build();
                }
                r = am.requestAudioFocus((AudioFocusRequest) focusReq);
            } else {
                r = requestOld(am);
            }
            focus = r == AudioManager.AUDIOFOCUS_REQUEST_GRANTED;
            if (!focus) BMLog.w("music: Android did not give the sound (a call?)");
        } else {
            if (Build.VERSION.SDK_INT >= 26) { if (focusReq != null) am.abandonAudioFocusRequest((AudioFocusRequest) focusReq); }
            else abandonOld(am);
            focus = false;
            if (ducked) duck(false);
        }
    }

    @SuppressWarnings("deprecation")
    private int requestOld(AudioManager am) { return am.requestAudioFocus(this, AudioManager.STREAM_MUSIC, AudioManager.AUDIOFOCUS_GAIN); }

    @SuppressWarnings("deprecation")
    private void abandonOld(AudioManager am) { am.abandonAudioFocus(this); }

    @Override
    public void onAudioFocusChange(int change) {
        if (!has) return;
        if (change == AudioManager.AUDIOFOCUS_LOSS) {
            BMLog.i("music: another app took the sound: paused");
            focus = false;
            resumeOnGain = false;
            pause();
        } else if (change == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT) {
            BMLog.i("music: the sound is wanted for a moment (a call?): paused until it comes back");
            resumeOnGain = !paused;
            pause();
        } else if (change == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK) {
            // Android 8 and later lower the sound by themselves.
            if (Build.VERSION.SDK_INT < 26) duck(true);
        } else if (change == AudioManager.AUDIOFOCUS_GAIN) {
            if (ducked) duck(false);
            if (resumeOnGain) { resumeOnGain = false; play(); }
        }
    }

    private void duck(boolean on) {
        ducked = on;
        if (inMpv && Mpv.holds(this)) MPVLib.setPropertyDouble("volume", on ? 50.0 : 100.0);
    }

    /** Headphones pulled out, or a Bluetooth headset gone: the music pauses. */
    private void listenNoisy(boolean on) {
        if (on == noisyOn) return;
        if (noisy == null) {
            noisy = new BroadcastReceiver() {
                @Override
                public void onReceive(Context c, Intent i) {
                    if (AudioManager.ACTION_AUDIO_BECOMING_NOISY.equals(i.getAction()) && !paused) {
                        BMLog.i("music: headphones disconnected: paused");
                        pause();
                    }
                }
            };
        }
        try {
            if (on) Compat.register(app, noisy, new IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY));
            else app.unregisterReceiver(noisy);
            noisyOn = on;
        } catch (Exception e) { BMLog.w("music: headphones receiver: " + e); }
    }
}

package io.github.britmat.bmplayer;

import android.os.Build;
import android.webkit.JavascriptInterface;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.Locale;

/**
 * What the page can ask of Android: window.BMAndroid. These run on a thread
 * of the WebView's own, so anything that touches the window is handed to the
 * main thread. Data (the library, pictures, the songs themselves) does not
 * come this way but from LocalServer, as ordinary web requests.
 */
final class Bridge {
    private final MainActivity a;

    Bridge(MainActivity a) { this.a = a; }

    private void onUi(Runnable r) { a.ui.post(r); }

    // Lyrics kept on the phone (v3.50.0, LyricsStore): read and written from
    // the page's thread, a small file at a time.
    private LyricsStore lyrics;
    private synchronized LyricsStore lyrics() { if (lyrics == null) lyrics = new LyricsStore(a); return lyrics; }

    @JavascriptInterface
    public String lyricsRead(String name) { return lyrics().read(name); }

    @JavascriptInterface
    public boolean lyricsWrite(String name, String json) { return lyrics().write(name, json); }

    @JavascriptInterface
    public int lyricsCount() { return lyrics().count(); }

    @JavascriptInterface
    public int lyricsClear() { return lyrics().clear(); }

    // v3.69.0: what the Tools tab makes, saved into Downloads (Downloads.java), sent in pieces
    private Downloads downloads;
    private synchronized Downloads downloads() { if (downloads == null) downloads = new Downloads(a); return downloads; }

    @JavascriptInterface
    public String saveBegin(String name, String mime) { return downloads().begin(name, mime); }

    @JavascriptInterface
    public boolean saveChunk(String id, String b64) { return downloads().chunk(id, b64); }

    @JavascriptInterface
    public String saveEnd(String id) { return downloads().end(id); }

    @JavascriptInterface
    public String info() {
        try {
            JSONObject o = new JSONObject();
            o.put("version", BuildInfo.VERSION_NAME);
            o.put("versionCode", BuildInfo.VERSION_CODE);
            o.put("sdk", Build.VERSION.SDK_INT);
            o.put("release", Build.VERSION.RELEASE);
            o.put("device", Build.MANUFACTURER + " " + Build.MODEL);
            JSONArray abis = new JSONArray();
            for (String s : Build.SUPPORTED_ABIS) abis.put(s);
            o.put("abis", abis);
            o.put("webview", a.webViewVersion());
            o.put("locale", Locale.getDefault().toString());
            return o.toString();
        } catch (Exception e) { return "{}"; }
    }

    /** The page has started and listens for events (window.BMNative). */
    @JavascriptInterface
    public void ready() { a.pageReady(); }

    /** 'granted', 'ask' or 'denied' (refused for good: only the app's settings can change it). */
    @JavascriptInterface
    public String permission(String kind) { return a.access.permissionState(kind); }

    @JavascriptInterface
    public void requestPermission(final String kind) {
        onUi(new Runnable() { public void run() { a.access.askPermission(kind); } });
    }

    @JavascriptInterface
    public void openAppSettings() {
        onUi(new Runnable() { public void run() { a.access.openAppSettings(); } });
    }

    /** What is playing, for the notification, the lock screen and headphone buttons: JSON. */
    @JavascriptInterface
    public void playback(final String json) {
        onUi(new Runnable() { public void run() { PlaybackService.update(a, json); } });
    }

    @JavascriptInterface
    public void orientation(final String mode) {
        onUi(new Runnable() { public void run() { a.screen.orientation(mode); } });
    }

    @JavascriptInterface
    public void immersive(final boolean on) {
        onUi(new Runnable() { public void run() { a.screen.immersive(on); } });
    }

    /** v3.48.0: a film open, playing or not, its size, and whether more are around it: JSON, for picture-in-picture. */
    @JavascriptInterface
    public void pip(final String json) {
        onUi(new Runnable() { public void run() { if (a.pip != null) a.pip.state(json); } });
    }

    @JavascriptInterface
    public boolean pipSupported() { return Pip.supported(a); }

    @JavascriptInterface
    public void keepScreenOn(final boolean on) {
        onUi(new Runnable() { public void run() { a.screen.keepScreenOn(on); } });
    }

    @JavascriptInterface
    public void bars(final String color, final boolean light) {
        onUi(new Runnable() { public void run() { a.screen.bars(color, light); } });
    }

    @JavascriptInterface
    public void brightness(final float v) {
        onUi(new Runnable() { public void run() { a.screen.brightness(v); } });
    }

    /** On battery (true) or charging, for the battery saver. Changes come as 'battery' events. */
    @JavascriptInterface
    public boolean onBattery() { return a.onBattery(); }

    @JavascriptInterface
    public void openUrl(final String url) {
        if (url == null || !(url.startsWith("https://") || url.startsWith("mailto:") || url.startsWith("market://"))) return;
        onUi(new Runnable() { public void run() { a.openExternal(url); } });
    }

    @JavascriptInterface
    public void toast(final String text) {
        onUi(new Runnable() { public void run() { Toast.makeText(a, text, Toast.LENGTH_SHORT).show(); } });
    }

    @JavascriptInterface
    public void share(final String text, final String subject) {
        onUi(new Runnable() { public void run() { a.share(text, subject); } });
    }

    @JavascriptInterface
    public void log(String text) { BMLog.i("page: " + text); }

    /** The app's own log, for the About page: what went wrong, to report. */
    @JavascriptInterface
    public String logText() { return BMLog.text(); }

    /** Where the sound goes now (v3.55.1, AudioRoute): JSON, or "{}" before it is known. */
    @JavascriptInterface
    public String audioRoute() { AudioRoute r = a.route; return r == null ? "{}" : r.state().toString(); }

    /** Behind the other apps, the music playing on. */
    @JavascriptInterface
    public void background() {
        onUi(new Runnable() { public void run() { a.moveTaskToBack(true); } });
    }

    /** Closed from the page: the music stops with it. */
    @JavascriptInterface
    public void exit() {
        onUi(new Runnable() { public void run() { PlaybackService.stopAll(); a.finish(); } });
    }

    // ── videos with mpv (MpvPlayer) ──────────────────────────────────
    /** Whether mpv can play videos here, and if not, why: JSON { available, reason, off, crashed }. */
    @JavascriptInterface
    public String mpvState() { return a.mpv.state(); }

    /** mpv chosen in Settings (true), or the web engine (false). */
    @JavascriptInterface
    public void mpvEnable(boolean on) { a.mpv.setOn(on); }

    /** Plays src (/media/video/ID or /opened/N) from start seconds. Its progress comes as 'mpv' events. */
    @JavascriptInterface
    public void mpvOpen(final String src, final double start, final boolean paused) {
        onUi(new Runnable() { public void run() { a.mpv.open(src, start, paused); } });
    }

    /** v3.69.0: a TV channel: { url, ua, ref, paused } (MpvPlayer.openStream). */
    @JavascriptInterface
    public void mpvOpenStream(final String json) {
        onUi(new Runnable() { public void run() {
            try { JSONObject o = new JSONObject(json); a.mpv.openStream(o.optString("url"), o.optString("ua"), o.optString("ref"), o.optBoolean("paused")); }
            catch (Exception e) { BMLog.w("mpvOpenStream: " + e); }
        } });
    }

    /** A command in mpv's own words, as a JSON list of strings: ["seek","10","relative"]. */
    @JavascriptInterface
    public void mpvCommand(String json) {
        final String[] args;
        try {
            JSONArray j = new JSONArray(json);
            args = new String[j.length()];
            for (int k = 0; k < args.length; k++) args[k] = j.isNull(k) ? null : String.valueOf(j.get(k));
        } catch (Exception e) { BMLog.w("mpv command " + json + ": " + e); return; }
        onUi(new Runnable() { public void run() { a.mpv.command(args); } });
    }

    @JavascriptInterface
    public void mpvClose() {
        onUi(new Runnable() { public void run() { a.mpv.close(); } });
    }

    /** Subtitles the page has as text (a chosen file, or one beside the video). */
    @JavascriptInterface
    public void mpvSubAdd(final String name, final String text) {
        if (text == null || text.length() > 8 * 1024 * 1024) return;
        onUi(new Runnable() { public void run() { a.mpv.addSubtitles(name, text); } });
    }

    // ── the music in mpv (MusicPlayer, v3.61.0) ───────────────────────
    /** Whether mpv plays the music here: JSON { available, reason, web, crashed }. */
    @JavascriptInterface
    public String musicInfo() { return MusicPlayer.info(a); }

    /** Settings: mpv plays the music (true), or the phone's web engine (false). */
    @JavascriptInterface
    public void musicChoose(boolean mpv) { MusicPlayer.choose(a, mpv); }

    /** A queue to play, or to keep waiting (MusicPlayer.set). */
    @JavascriptInterface
    public void musicSet(final String json) {
        onUi(new Runnable() { public void run() { MusicPlayer.get(a).set(json); } });
    }

    /** The queue changed around the song playing (MusicPlayer.list). */
    @JavascriptInterface
    public void musicList(final String json) {
        onUi(new Runnable() { public void run() { MusicPlayer.get(a).list(json); } });
    }

    /** A control: play, pause, next, seek and the rest (MusicPlayer.command). */
    @JavascriptInterface
    public void musicDo(final String cmd, final String value) {
        onUi(new Runnable() { public void run() { MusicPlayer.get(a).command(cmd, value); } });
    }

    /** How the music stands, for a page that opens while it plays. */
    @JavascriptInterface
    public String musicState() { return MusicPlayer.snapshot(); }

    /** The music's latest moment of sound for the visualisers, one character a sample (VizTap). */
    @JavascriptInterface
    public String vizWave() { return VizTap.wave(a); }

    @JavascriptInterface
    public String vizInfo() { return VizTap.info(a); }

    /** A video is open in the page, or closed: the headset's buttons are its while it is. */
    @JavascriptInterface
    public void videoShown(boolean on) { PlaybackService.videoOpen = on; }

    // ── the Games tab (Games, GameActivity, v3.61.0) ──────────────────
    @JavascriptInterface
    public String gamesState() { return Games.state(a); }

    /** A game (or 'core', the GBA player's) fetched: { e: 'got', id, error } comes as a 'games' event. */
    @JavascriptInterface
    public void gamesGet(final String id) {
        Games.get(a, id, new Games.Done() {
            public void done(String error) {
                try { JSONObject o = new JSONObject(); o.put("e", "got"); o.put("id", id); if (error != null) o.put("error", error); a.emit("games", o); }
                catch (Exception ignored) { }
            }
        });
    }

    @JavascriptInterface
    public boolean gamesRemove(String id) { return Games.remove(a, id); }

    @JavascriptInterface
    public void gamesAddRoms() { onUi(new Runnable() { public void run() { a.pickGames(false); } }); }

    @JavascriptInterface
    public void gamesRemoveRom(String id) { Games.removeRom(a, id); }

    @JavascriptInterface
    public void gamesPickFolder() { onUi(new Runnable() { public void run() { a.pickGames(true); } }); }

    @JavascriptInterface
    public void gamesClearFolder() { Games.clearFolder(a); }

    /** A game in its own window: url on its own address (Games.serve), pad the buttons it needs, bg its colour. */
    @JavascriptInterface
    public void gameOpen(final String url, final String name, final String pad, final String bg) {
        onUi(new Runnable() { public void run() { GameActivity.open(a, url, name, pad, bg); } });
    }

    /** Android's file picker: 'video', 'audio', 'image', 'pdf' or 'any'. The file comes back as an 'open' event. */
    @JavascriptInterface
    public void pickMedia(final String kind) {
        onUi(new Runnable() { public void run() { a.files.pickMedia(kind); } });
    }

    /** The video (or song) at src in another app, which Android asks the user to pick. */
    @JavascriptInterface
    public void openWith(final String src) {
        onUi(new Runnable() { public void run() { a.files.openWith(src); } });
    }

    // ── v3.42.0 ──────────────────────────────────────────────────────
    /** The file at src (a picture, a PDF, a video) sent to another app. */
    @JavascriptInterface
    public void shareFile(final String src, final String type) {
        onUi(new Runnable() { public void run() { a.files.shareFile(src, type); } });
    }

    /** A file chosen earlier, by the key its 'open' event carried: its address now (/opened/N), or null. */
    @JavascriptInterface
    public String reopen(String key) { return key == null ? null : a.files.reopen(key); }

    /** The brightness now, 0 to 1, for the video player's swipe. */
    @JavascriptInterface
    public float screenBrightness() { return a.screen.screenBrightness(); }

    /** The music volume, JSON { v, max }. */
    @JavascriptInterface
    public String volume() { return a.screen.volume(); }

    @JavascriptInterface
    public void setVolume(final int v) {
        onUi(new Runnable() { public void run() { a.screen.setVolume(v); } });
    }

    /** The battery's charge in percent, or -1. */
    @JavascriptInterface
    public int batteryLevel() { return a.batteryLevel(); }

    // ── deleting and sharing what is selected (v3.45.0) ──────────────
    /**
     * Deletes pictures, videos or songs: JSON { kind: 'image' | 'video' |
     * 'audio', ids: [...], folder }. Android 11 and later ask the person
     * themselves; before that the page asks first. The answer comes as a
     * 'deleted' event (MediaDelete).
     */
    @JavascriptInterface
    public void deleteMedia(final String json) {
        onUi(new Runnable() { public void run() { a.deleter.start(json); } });
    }

    /** Several files to another app at once: JSON { srcs: ['/media/image/12', ...], type }. */
    @JavascriptInterface
    public void shareFiles(final String json) {
        onUi(new Runnable() { public void run() { a.files.shareFiles(json); } });
    }

    // ── updates from GitHub (v3.44.0, Updater) ───────────────────────
    /** Where an update stands, JSON: { state, current, latest, version, size, got, total, error, canInstall, metered, ... }. Changes come as 'update' events. */
    @JavascriptInterface
    public String updateState() { return Updater.get(a).state(); }

    /** Looks on GitHub. manual: asked for by the person (said in the log). */
    @JavascriptInterface
    public void updateCheck(boolean manual) { Updater.get(a).check(manual); }

    @JavascriptInterface
    public void updateDownload() { Updater.get(a).download(); }

    @JavascriptInterface
    public void updateCancel() { Updater.get(a).cancel(); }

    @JavascriptInterface
    public void updateInstall() { Updater.get(a).install(); }

    /** Android's setting that lets BM Player install apps: the install goes on once it is given. */
    @JavascriptInterface
    public void updateAllowInstalls() {
        onUi(new Runnable() { public void run() { a.allowInstalls(); } });
    }
}

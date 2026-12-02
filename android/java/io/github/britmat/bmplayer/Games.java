package io.github.britmat.bmplayer;

import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.database.Cursor;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.provider.DocumentsContract;
import android.provider.OpenableColumns;
import android.webkit.WebResourceResponse;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * The Games tab on the phone (v3.61.0), as the desktop has it
 * (main/games-service.js), with no game inside the app:
 *
 *   built-in   small games written for BM Player, fetched the first time
 *              they are wanted and kept in the app's files (games/builtin)
 *   open       games by other people under open licences, unchanged, each
 *              with its licence, fetched the same way. Several share an
 *              engine, kept once (games/shared)
 *   GBA        your own .gba files, chosen with Android's file picker,
 *              played by mGBA built for the web, fetched the first time
 *   your own   a folder of HTML games you choose
 *
 * What is fetched is listed in games-catalog.json (the desktop's, inside
 * the APK) with each file's length and SHA-256. A file that does not match
 * is not kept. It comes from games/ in the app's repository on GitHub.
 *
 * A game plays in a window of its own (GameActivity), in a WebView that has
 * no way to the app: no bridge, nothing of the app's files, and nothing
 * from the internet. Each game has its own address, so its own storage:
 *
 *   https://b-<id>.appassets.androidplatform.net/...   a fetched game
 *   https://gba.appassets.androidplatform.net/...      the GBA player, its core (core/) and a game of yours (rom/<id>)
 *   https://u-<id>.appassets.androidplatform.net/...   a game from your folder
 */
final class Games {
    static final String BASE = "https://raw.githubusercontent.com/BritMat/bm-player/main/games/";
    static final String DOMAIN = ".appassets.androidplatform.net";
    private static final int TIMEOUT = 30000;
    private static final long ROM_MAX = 64L * 1024 * 1024;
    private static final int MINE_MAX = 300;
    /** Played with a keyboard and a mouse only: not listed on a phone. */
    private static final String[] NOT_ON_A_PHONE = { "radius-raid" };

    // Nothing from the network, and nothing of the app's. Games of your own may be built with an engine that needs eval.
    private static final String OWN = "default-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' data: blob:; "
            + "font-src 'self' data:; connect-src 'self' data: blob:; worker-src 'self' blob:; frame-src 'none'; form-action 'none'; base-uri 'self'; object-src 'none'";
    static final String POLICY_BUILTIN = OWN + "; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'";
    static final String POLICY_GBA = OWN + "; script-src 'self' 'wasm-unsafe-eval'";
    static final String POLICY_MINE = OWN.replace("frame-src 'none'", "frame-src 'self'") + "; script-src 'self' 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval' blob:";

    private static JSONObject catalog;
    private static final ExecutorService work = Executors.newSingleThreadExecutor();
    private static final Handler main = new Handler(Looper.getMainLooper());
    private static final java.util.Set<String> busy = java.util.Collections.synchronizedSet(new java.util.HashSet<String>());

    private Games() { }

    static synchronized JSONObject catalog(Context c) {
        if (catalog != null) return catalog;
        try (InputStream in = c.getAssets().open("games/games-catalog.json")) {
            catalog = new JSONObject(new String(readAll(in, 4 * 1024 * 1024), "UTF-8"));
        } catch (Exception e) {
            BMLog.w("games: the list could not be read: " + e);
            catalog = new JSONObject();
        }
        return catalog;
    }

    private static File home(Context c) { return new File(c.getFilesDir(), "games"); }
    private static File gameDir(Context c, JSONObject g) { return new File(home(c), "builtin/" + g.optString("id") + "/" + g.optInt("version", 1)); }
    private static File sharedDir(Context c, JSONObject s) { return new File(home(c), "shared/" + s.optString("id") + "/" + s.optInt("version", 1)); }
    private static File coreDir(Context c) { JSONObject k = catalog(c).optJSONObject("core"); return new File(home(c), "cores/" + (k == null ? "mgba" : k.optString("id")) + "/" + (k == null ? "" : k.optString("version"))); }

    private static boolean phone(JSONObject g) { for (String id : NOT_ON_A_PHONE) if (id.equals(g.optString("id"))) return false; return true; }

    /** A fetched game, ours or by someone else, by its id. */
    static JSONObject game(Context c, String id) {
        for (String k : new String[] { "builtin", "open" }) {
            JSONArray a = catalog(c).optJSONArray(k);
            for (int i = 0; a != null && i < a.length(); i++) { JSONObject g = a.optJSONObject(i); if (g != null && id.equals(g.optString("id"))) return g; }
        }
        return null;
    }

    private static JSONObject shared(Context c, String id) {
        JSONArray a = catalog(c).optJSONArray("shared");
        for (int i = 0; a != null && i < a.length(); i++) { JSONObject s = a.optJSONObject(i); if (s != null && id.equals(s.optString("id"))) return s; }
        return null;
    }

    private static JSONObject[] sharedOf(Context c, JSONObject g) {
        JSONArray ids = g.optJSONArray("shared");
        if (ids == null) return new JSONObject[0];
        JSONObject[] out = new JSONObject[ids.length()];
        int n = 0;
        for (int i = 0; i < ids.length(); i++) { JSONObject s = shared(c, ids.optString(i)); if (s != null) out[n++] = s; }
        return java.util.Arrays.copyOf(out, n);
    }

    private static long bytes(JSONObject item) {
        long n = 0;
        JSONArray f = item.optJSONArray("files");
        for (int i = 0; f != null && i < f.length(); i++) n += f.optJSONObject(i).optLong("size");
        return n;
    }

    private static boolean installed(File dir, JSONObject item) {
        JSONArray f = item.optJSONArray("files");
        if (f == null) return false;
        for (int i = 0; i < f.length(); i++) {
            JSONObject x = f.optJSONObject(i);
            File file = new File(dir, x.optString("path"));
            if (!file.isFile() || file.length() != x.optLong("size")) return false;
        }
        return true;
    }

    // ── what the page shows ──────────────────────────────────────────
    static String state(Context c) {
        try {
            JSONObject o = new JSONObject();
            JSONArray built = new JSONArray(), open = new JSONArray();
            for (String k : new String[] { "builtin", "open" }) {
                JSONArray a = catalog(c).optJSONArray(k);
                for (int i = 0; a != null && i < a.length(); i++) {
                    JSONObject g = a.optJSONObject(i);
                    if (g == null || !phone(g)) continue;
                    JSONObject x = new JSONObject();
                    for (String f : new String[] { "id", "name", "blurb", "keys", "by", "licence", "source", "entry", "query" }) if (g.has(f)) x.put(f, g.opt(f));
                    x.put("version", g.optInt("version", 1));
                    long extra = 0;
                    boolean all = installed(gameDir(c, g), g);
                    for (JSONObject s : sharedOf(c, g)) if (!installed(sharedDir(c, s), s)) { extra += bytes(s); all = false; }
                    x.put("size", bytes(g));
                    x.put("extra", extra);
                    x.put("installed", all);
                    x.put("busy", busy.contains("g:" + g.optString("id")));
                    (k.equals("builtin") ? built : open).put(x);
                }
            }
            o.put("builtin", built);
            o.put("open", open);
            JSONObject k = catalog(c).optJSONObject("core");
            if (k != null) {
                JSONObject core = new JSONObject();
                core.put("name", k.optString("name"));
                core.put("version", k.optString("version"));
                core.put("licence", k.optString("licence"));
                core.put("source", k.optString("source"));
                core.put("size", bytes(k));
                core.put("installed", installed(coreDir(c), k));
                core.put("busy", busy.contains("core"));
                o.put("core", core);
            }
            o.put("roms", roms(c));
            String folder = prefs(c).getString("games_folder", null);
            o.put("folder", folder == null ? JSONObject.NULL : folderName(c, Uri.parse(folder)));
            JSONArray mine = new JSONArray();
            for (Mine m : mine(c, false)) { JSONObject x = new JSONObject(); x.put("id", m.id); x.put("name", m.name); x.put("entry", m.entry); mine.put(x); }
            o.put("mine", mine);
            return o.toString();
        } catch (Exception e) {
            BMLog.w("games: " + e);
            return "{}";
        }
    }

    // ── fetching ─────────────────────────────────────────────────────
    interface Done { void done(String error); }

    /** A game and what it shares, fetched in the background. done on the main thread: null, or why not. */
    static void get(final Context ctx, final String id, final Done done) {
        final Context c = ctx.getApplicationContext();
        final JSONObject g = "core".equals(id) ? catalog(c).optJSONObject("core") : game(c, id);
        if (g == null) { done.done("there is no such game"); return; }
        final String key = "core".equals(id) ? "core" : "g:" + id;
        if (!busy.add(key)) return;
        work.execute(new Runnable() {
            public void run() {
                String err = null;
                try {
                    if ("core".equals(id)) fetch(c, g, "cores/" + g.optString("id") + "/" + g.optString("version"), coreDir(c));
                    else {
                        for (JSONObject s : sharedOf(c, g)) fetch(c, s, s.optString("id") + "/" + s.optInt("version", 1), sharedDir(c, s));
                        fetch(c, g, g.optString("id") + "/" + g.optInt("version", 1), gameDir(c, g));
                    }
                    BMLog.i("games: got " + id);
                } catch (Exception e) {
                    err = String.valueOf(e.getMessage());
                    BMLog.w("games: " + id + " could not be fetched: " + err);
                }
                busy.remove(key);
                final String e2 = err;
                main.post(new Runnable() { public void run() { done.done(e2); } });
            }
        });
    }

    /** Every file of a catalogue entry, each checked, put in place together or not at all. */
    private static void fetch(Context c, JSONObject item, String from, File dir) throws Exception {
        if (installed(dir, item)) return;
        File tmp = new File(dir.getPath() + ".part");
        wipe(tmp);
        try {
            JSONArray files = item.getJSONArray("files");
            for (int i = 0; i < files.length(); i++) {
                JSONObject f = files.getJSONObject(i);
                String rel = f.optString("src", f.getString("path"));
                byte[] b = download(BASE + from + "/" + rel);
                if (b.length != f.getLong("size") || !sha256(b).equals(f.getString("sha256")))
                    throw new Exception(f.getString("path") + " is not the file this version expects");
                File to = new File(tmp, f.getString("path"));
                if (!to.getCanonicalPath().startsWith(tmp.getCanonicalPath() + File.separator)) throw new Exception("a file outside its folder");
                to.getParentFile().mkdirs();
                try (FileOutputStream o = new FileOutputStream(to)) { o.write(b); }
            }
            wipe(dir);
            dir.getParentFile().mkdirs();
            if (!tmp.renameTo(dir)) throw new Exception("the files could not be put in place");
        } finally {
            wipe(tmp);
        }
    }

    private static byte[] download(String u) throws Exception {
        HttpURLConnection h = (HttpURLConnection) new URL(u).openConnection();
        h.setConnectTimeout(TIMEOUT);
        h.setReadTimeout(TIMEOUT);
        h.setRequestProperty("User-Agent", "BM Player/" + BuildInfo.VERSION_NAME + " (+https://github.com/BritMat/bm-player)");
        try {
            int code = h.getResponseCode();
            if (code != 200) throw new Exception("the server answered " + code);
            try (InputStream in = h.getInputStream()) { return readAll(in, 16 * 1024 * 1024); }
        } finally { h.disconnect(); }
    }

    static boolean remove(Context c, String id) {
        if ("core".equals(id)) { wipe(new File(home(c), "cores")); return true; }
        JSONObject g = game(c, id);
        if (g == null) return false;
        wipe(new File(home(c), "builtin/" + id));
        // what it shared goes with the last game that used it
        for (JSONObject s : sharedOf(c, g)) {
            boolean used = false;
            for (String k : new String[] { "builtin", "open" }) {
                JSONArray a = catalog(c).optJSONArray(k);
                for (int i = 0; a != null && i < a.length(); i++) {
                    JSONObject x = a.optJSONObject(i);
                    if (x == null || x == g || !installed(gameDir(c, x), x)) continue;
                    for (JSONObject t : sharedOf(c, x)) if (t.optString("id").equals(s.optString("id"))) used = true;
                }
            }
            if (!used) wipe(new File(home(c), "shared/" + s.optString("id")));
        }
        return true;
    }

    // ── your own GBA games ───────────────────────────────────────────
    private static SharedPreferences prefs(Context c) { return c.getApplicationContext().getSharedPreferences("bm", Context.MODE_PRIVATE); }

    static JSONArray roms(Context c) {
        try { return new JSONArray(prefs(c).getString("games_roms", "[]")); } catch (Exception e) { return new JSONArray(); }
    }

    /** Files chosen in Android's picker: kept with their permission, by their address. */
    static int addRoms(Context c, Intent data) {
        if (data == null) return 0;
        java.util.ArrayList<Uri> us = new java.util.ArrayList<Uri>();
        if (data.getClipData() != null) for (int i = 0; i < data.getClipData().getItemCount(); i++) us.add(data.getClipData().getItemAt(i).getUri());
        else if (data.getData() != null) us.add(data.getData());
        JSONArray list = roms(c);
        int added = 0;
        for (Uri u : us) {
            if (u == null) continue;
            String name = displayName(c, u);
            if (name == null || !name.toLowerCase(Locale.US).endsWith(".gba")) { BMLog.w("games: not a .gba file: " + name); continue; }
            try { c.getContentResolver().takePersistableUriPermission(u, Intent.FLAG_GRANT_READ_URI_PERMISSION); } catch (Exception ignored) { }
            String id = idOf(u.toString());
            boolean have = false;
            for (int i = 0; i < list.length(); i++) if (id.equals(list.optJSONObject(i).optString("id"))) have = true;
            if (have) continue;
            try {
                JSONObject r = new JSONObject();
                r.put("id", id);
                r.put("uri", u.toString());
                r.put("name", name.substring(0, name.length() - 4));
                r.put("added", System.currentTimeMillis());
                list.put(r);
                added++;
            } catch (Exception ignored) { }
        }
        prefs(c).edit().putString("games_roms", list.toString()).apply();
        return added;
    }

    static void removeRom(Context c, String id) {
        JSONArray list = roms(c), keep = new JSONArray();
        for (int i = 0; i < list.length(); i++) {
            JSONObject r = list.optJSONObject(i);
            if (r == null) continue;
            if (id.equals(r.optString("id"))) {
                try { c.getContentResolver().releasePersistableUriPermission(Uri.parse(r.optString("uri")), Intent.FLAG_GRANT_READ_URI_PERMISSION); } catch (Exception ignored) { }
                continue;
            }
            keep.put(r);
        }
        prefs(c).edit().putString("games_roms", keep.toString()).apply();
    }

    private static Uri romUri(Context c, String id) {
        JSONArray list = roms(c);
        for (int i = 0; i < list.length(); i++) { JSONObject r = list.optJSONObject(i); if (r != null && id.equals(r.optString("id"))) return Uri.parse(r.optString("uri")); }
        return null;
    }

    // ── your own folder of HTML games ────────────────────────────────
    static void setFolder(Context c, Intent data) {
        Uri u = data == null ? null : data.getData();
        if (u == null) return;
        try { c.getContentResolver().takePersistableUriPermission(u, Intent.FLAG_GRANT_READ_URI_PERMISSION); } catch (Exception ignored) { }
        String was = prefs(c).getString("games_folder", null);
        if (was != null && !was.equals(u.toString())) {
            try { c.getContentResolver().releasePersistableUriPermission(Uri.parse(was), Intent.FLAG_GRANT_READ_URI_PERMISSION); } catch (Exception ignored) { }
        }
        prefs(c).edit().putString("games_folder", u.toString()).apply();
        mineCache = null;
    }

    static void clearFolder(Context c) {
        String was = prefs(c).getString("games_folder", null);
        if (was != null) { try { c.getContentResolver().releasePersistableUriPermission(Uri.parse(was), Intent.FLAG_GRANT_READ_URI_PERMISSION); } catch (Exception ignored) { } }
        prefs(c).edit().remove("games_folder").apply();
        mineCache = null;
    }

    private static final class Mine { String id, name, entry, dirDoc; }
    private static java.util.List<Mine> mineCache;
    private static String mineFor;

    /** The games in your folder: each folder in it with an index.html, and each .html file in it. */
    static synchronized java.util.List<Mine> mine(Context c, boolean again) {
        String folder = prefs(c).getString("games_folder", null);
        if (folder == null) return new java.util.ArrayList<Mine>();
        if (!again && mineCache != null && folder.equals(mineFor)) return mineCache;
        java.util.ArrayList<Mine> out = new java.util.ArrayList<Mine>();
        Uri tree = Uri.parse(folder);
        String root = DocumentsContract.getTreeDocumentId(tree);
        for (String[] d : children(c, tree, root)) {
            if (out.size() >= MINE_MAX) break;
            String doc = d[0], name = d[1], mime = d[2];
            if (name.startsWith(".")) continue;
            if (DocumentsContract.Document.MIME_TYPE_DIR.equals(mime)) {
                for (String[] k : children(c, tree, doc)) if ("index.html".equalsIgnoreCase(k[1])) {
                    Mine m = new Mine(); m.id = idOf(doc); m.name = name; m.entry = "index.html"; m.dirDoc = doc; out.add(m); break;
                }
            } else if (name.toLowerCase(Locale.US).matches(".*\\.html?$")) {
                Mine m = new Mine(); m.id = idOf(doc); m.name = name.replaceAll("(?i)\\.html?$", ""); m.entry = name; m.dirDoc = root; out.add(m);
            }
        }
        java.util.Collections.sort(out, new java.util.Comparator<Mine>() { public int compare(Mine a, Mine b) { return a.name.compareToIgnoreCase(b.name); } });
        mineCache = out;
        mineFor = folder;
        return out;
    }

    /** { documentId, name, mime } of what is in a folder of the tree. */
    private static java.util.List<String[]> children(Context c, Uri tree, String doc) {
        java.util.ArrayList<String[]> out = new java.util.ArrayList<String[]>();
        Uri kids = DocumentsContract.buildChildDocumentsUriUsingTree(tree, doc);
        try (Cursor q = c.getContentResolver().query(kids, new String[] { DocumentsContract.Document.COLUMN_DOCUMENT_ID,
                DocumentsContract.Document.COLUMN_DISPLAY_NAME, DocumentsContract.Document.COLUMN_MIME_TYPE }, null, null, null)) {
            while (q != null && q.moveToNext() && out.size() < 4000) out.add(new String[] { q.getString(0), String.valueOf(q.getString(1)), String.valueOf(q.getString(2)) });
        } catch (Exception e) { BMLog.w("games: your folder could not be read: " + e); }
        return out;
    }

    private static String folderName(Context c, Uri tree) {
        try {
            String id = DocumentsContract.getTreeDocumentId(tree);
            int colon = id.indexOf(':');
            String path = colon >= 0 ? id.substring(colon + 1) : id;
            return path.length() == 0 ? "The phone's storage" : path;
        } catch (Exception e) { return tree.getLastPathSegment(); }
    }

    // ── serving a game to its window ─────────────────────────────────
    private static final Map<String, String> TYPES = new HashMap<String, String>();
    static {
        String[] t = { "html", "text/html", "htm", "text/html", "js", "text/javascript", "mjs", "text/javascript", "css", "text/css", "json", "application/json",
                "wasm", "application/wasm", "txt", "text/plain", "xml", "application/xml", "png", "image/png", "jpg", "image/jpeg", "jpeg", "image/jpeg",
                "gif", "image/gif", "webp", "image/webp", "svg", "image/svg+xml", "ico", "image/x-icon", "bmp", "image/bmp", "mp3", "audio/mpeg",
                "ogg", "audio/ogg", "oga", "audio/ogg", "wav", "audio/wav", "m4a", "audio/mp4", "opus", "audio/ogg", "mp4", "video/mp4", "webm", "video/webm",
                "woff2", "font/woff2", "woff", "font/woff", "ttf", "font/ttf", "otf", "font/otf" };
        for (int i = 0; i < t.length; i += 2) TYPES.put(t[i], t[i + 1]);
    }

    private static String typeOf(String name) {
        int dot = name.lastIndexOf('.');
        String t = dot < 0 ? null : TYPES.get(name.substring(dot + 1).toLowerCase(Locale.US));
        return t == null ? "application/octet-stream" : t;
    }

    static WebResourceResponse refuse(int code, String why) {
        Map<String, String> h = new HashMap<String, String>();
        h.put("Cache-Control", "no-store");
        try { return new WebResourceResponse("text/plain", "utf-8", code, why, h, new java.io.ByteArrayInputStream(why.getBytes("UTF-8"))); }
        catch (Exception e) { return null; }
    }

    private static WebResourceResponse send(InputStream in, long size, String name, String policy, String type) {
        Map<String, String> h = new HashMap<String, String>();
        h.put("Content-Security-Policy", policy);
        h.put("X-Content-Type-Options", "nosniff");
        h.put("Cache-Control", "no-store");
        h.put("Access-Control-Allow-Origin", "null");
        if (size >= 0) h.put("Content-Length", String.valueOf(size));
        String t = type != null ? type : typeOf(name);
        return new WebResourceResponse(t, t.startsWith("text/") || t.endsWith("javascript") || t.endsWith("json") ? "utf-8" : null, 200, "OK", h, in);
    }

    /** A file inside a folder and nowhere else: no way up and out of it. */
    private static File inside(File dir, String rel) {
        try {
            if (rel.isEmpty() || rel.indexOf('\0') >= 0) return null;
            File f = new File(dir, rel).getCanonicalFile();
            String d = dir.getCanonicalPath();
            return f.getPath().startsWith(d + File.separator) && f.isFile() ? f : null;
        } catch (Exception e) { return null; }
    }

    /** What the game's window asks for: its own files, and nothing else. */
    static WebResourceResponse serve(Context c, Uri url, String method) {
        try {
            if (method != null && !"GET".equalsIgnoreCase(method) && !"HEAD".equalsIgnoreCase(method)) return refuse(405, "Not allowed");
            String host = url.getHost() == null ? "" : url.getHost();
            if (!"https".equals(url.getScheme()) || !host.endsWith(DOMAIN)) return refuse(403, "Not here");
            String who = host.substring(0, host.length() - DOMAIN.length());
            String rel = url.getPath() == null ? "" : url.getPath().replaceFirst("^/+", "");
            if (rel.isEmpty()) rel = "index.html";
            if ("gba".equals(who)) {
                if (rel.startsWith("core/")) {
                    String name = rel.substring(5);
                    JSONObject k = catalog(c).optJSONObject("core");
                    if (k == null || !listed(k, name)) return refuse(404, "Not found");
                    File f = inside(coreDir(c), name);
                    return f == null ? refuse(404, "Not found") : send(new FileInputStream(f), f.length(), name, POLICY_GBA, null);
                }
                if (rel.startsWith("rom/")) {
                    Uri u = romUri(c, rel.substring(4));
                    if (u == null) return refuse(404, "Not found");
                    long size = sizeOf(c, u);
                    if (size > ROM_MAX) return refuse(403, "Not a game");
                    InputStream in = c.getContentResolver().openInputStream(u);
                    return in == null ? refuse(404, "Not found") : send(in, size, "rom.gba", POLICY_GBA, "application/octet-stream");
                }
                if (!rel.matches("[a-z]+\\.(html|js|css)")) return refuse(404, "Not found");
                try { return send(c.getAssets().open("games/gba/" + rel), -1, rel, POLICY_GBA, null); }
                catch (Exception e) { return refuse(404, "Not found"); }
            }
            if (who.startsWith("b-")) {
                JSONObject g = game(c, who.substring(2));
                if (g == null) return refuse(404, "Not found");
                // its own files, or those of what it shares with other games: the ones listed and no others
                File dir = null;
                if (listed(g, rel)) dir = gameDir(c, g);
                else for (JSONObject s : sharedOf(c, g)) if (listed(s, rel)) { dir = sharedDir(c, s); break; }
                File f = dir == null ? null : inside(dir, rel);
                return f == null ? refuse(404, "Not found") : send(new FileInputStream(f), f.length(), rel, POLICY_BUILTIN, null);
            }
            if (who.startsWith("u-")) {
                Mine m = null;
                for (Mine x : mine(c, false)) if (("u-" + x.id).equals(who)) m = x;
                if (m == null) return refuse(404, "Not found");
                Uri doc = find(c, Uri.parse(prefs(c).getString("games_folder", "")), m.dirDoc, rel);
                if (doc == null) return refuse(404, "Not found");
                InputStream in = c.getContentResolver().openInputStream(doc);
                return in == null ? refuse(404, "Not found") : send(in, sizeOf(c, doc), rel, POLICY_MINE, null);
            }
            return refuse(404, "Not found");
        } catch (Exception e) {
            BMLog.w("games: serving " + url + ": " + e);
            return refuse(500, "Error");
        }
    }

    private static boolean listed(JSONObject item, String rel) {
        JSONArray f = item.optJSONArray("files");
        for (int i = 0; f != null && i < f.length(); i++) if (rel.equals(f.optJSONObject(i).optString("path"))) return true;
        return false;
    }

    /** A file of your folder by its path from a game's folder, one name at a time: no way up and out. */
    private static Uri find(Context c, Uri tree, String fromDoc, String rel) {
        String doc = fromDoc;
        String[] parts = rel.split("/");
        for (int i = 0; i < parts.length; i++) {
            String p = parts[i];
            if (p.isEmpty() || ".".equals(p) || "..".equals(p)) return null;
            String next = null;
            for (String[] k : children(c, tree, doc)) if (k[1].equals(p)) { next = k[0]; break; }
            if (next == null) return null;
            doc = next;
        }
        return DocumentsContract.buildDocumentUriUsingTree(tree, doc);
    }

    // ── small things ─────────────────────────────────────────────────
    private static long sizeOf(Context c, Uri u) {
        try (Cursor q = c.getContentResolver().query(u, new String[] { OpenableColumns.SIZE }, null, null, null)) {
            if (q != null && q.moveToFirst() && !q.isNull(0)) return q.getLong(0);
        } catch (Exception ignored) { }
        return -1;
    }

    private static String displayName(Context c, Uri u) {
        try (Cursor q = c.getContentResolver().query(u, new String[] { OpenableColumns.DISPLAY_NAME }, null, null, null)) {
            if (q != null && q.moveToFirst()) return q.getString(0);
        } catch (Exception ignored) { }
        return u.getLastPathSegment();
    }

    static String idOf(String s) {
        try {
            byte[] h = MessageDigest.getInstance("SHA-1").digest(s.getBytes("UTF-8"));
            StringBuilder b = new StringBuilder();
            for (int i = 0; i < 6; i++) b.append(String.format(Locale.US, "%02x", h[i]));
            return b.toString();
        } catch (Exception e) { return Integer.toHexString(s.hashCode()); }
    }

    private static String sha256(byte[] b) throws Exception {
        byte[] h = MessageDigest.getInstance("SHA-256").digest(b);
        StringBuilder s = new StringBuilder();
        for (byte x : h) s.append(String.format(Locale.US, "%02x", x));
        return s.toString();
    }

    private static byte[] readAll(InputStream in, int max) throws Exception {
        ByteArrayOutputStream o = new ByteArrayOutputStream();
        byte[] buf = new byte[65536];
        int n;
        while ((n = in.read(buf)) > 0) {
            o.write(buf, 0, n);
            if (o.size() > max) throw new Exception("too large");
        }
        return o.toByteArray();
    }

    private static void wipe(File f) {
        if (f == null || !f.exists()) return;
        File[] kids = f.listFiles();
        if (kids != null) for (File k : kids) wipe(k);
        f.delete();
    }
}

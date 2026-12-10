package io.github.britmat.bmplayer;

import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;

import org.json.JSONObject;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.HashMap;
import java.util.Map;

/**
 * What the Tools tab makes, saved into Downloads (v3.69.0), in a folder
 * "BM Player" there.
 *
 * The page sends a file in pieces (begin, then chunk after chunk of Base64,
 * then end), so a large one never has to cross to Java as one string. The
 * pieces go into a file in the app's cache, and at the end it is copied to
 * Downloads: from Android 10 through MediaStore, which needs no permission,
 * and before that into the Download folder itself where writing to storage
 * was allowed (asked for when deleting, MediaDelete.java), else into the
 * app's own Download folder on the phone's storage, which the answer names.
 */
final class Downloads {
    private final Context c;
    private final Map<String, File> open = new HashMap<>();
    private final Map<String, String[]> meta = new HashMap<>();
    private int n = 0;
    private static final long MAX = 512L * 1024 * 1024;

    Downloads(Context c) { this.c = c; }

    /** Starts a file. Its id, or "" when it cannot be made. */
    synchronized String begin(String name, String mime) {
        try {
            File d = new File(c.getCacheDir(), "saving"); if (!d.isDirectory() && !d.mkdirs()) return "";
            String id = "s" + (++n) + "-" + System.currentTimeMillis();
            File f = new File(d, id);
            new FileOutputStream(f).close();
            open.put(id, f);
            meta.put(id, new String[] { clean(name), mime == null || mime.isEmpty() ? "application/octet-stream" : mime });
            return id;
        } catch (Exception e) { BMLog.w("downloads: begin " + e); return ""; }
    }

    /** A piece of it, in Base64. False when it could not be added. */
    synchronized boolean chunk(String id, String b64) {
        File f = open.get(id); if (f == null) return false;
        try {
            byte[] b = Base64.decode(b64, Base64.DEFAULT);
            if (f.length() + b.length > MAX) { drop(id); return false; }
            try (FileOutputStream o = new FileOutputStream(f, true)) { o.write(b); }
            return true;
        } catch (Exception e) { BMLog.w("downloads: chunk " + e); drop(id); return false; }
    }

    /** Copies it to Downloads: { ok, name, where, size } or { error }. */
    synchronized String end(String id) {
        File f = open.remove(id); String[] m = meta.remove(id);
        JSONObject o = new JSONObject();
        try {
            if (f == null || m == null) throw new Exception("the file was not started");
            long size = f.length();
            String name = m[0], where;
            if (Build.VERSION.SDK_INT >= 29) {
                ContentValues v = new ContentValues();
                v.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
                v.put(MediaStore.MediaColumns.MIME_TYPE, m[1]);
                v.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/BM Player");
                v.put(MediaStore.MediaColumns.IS_PENDING, 1);
                ContentResolver r = c.getContentResolver();
                Uri u = r.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
                if (u == null) throw new Exception("Android did not make the file");
                try (InputStream in = new FileInputStream(f); OutputStream out = r.openOutputStream(u)) {
                    if (out == null) throw new Exception("Android did not open the file");
                    copy(in, out);
                }
                v.clear(); v.put(MediaStore.MediaColumns.IS_PENDING, 0);
                r.update(u, v, null, null);
                where = "Download/BM Player";
            } else {
                File dir;
                boolean may = c.checkCallingOrSelfPermission(MediaDelete.WRITE) == PackageManager.PERMISSION_GRANTED;
                if (may) { dir = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), "BM Player"); where = "Download/BM Player"; }
                else { dir = c.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS); where = "Android/data/" + c.getPackageName() + "/files/Download"; }
                if (dir == null) throw new Exception("there is no storage to save to");
                if (!dir.isDirectory() && !dir.mkdirs()) throw new Exception("the folder could not be made");
                File out = unique(dir, name);
                try (InputStream in = new FileInputStream(f); OutputStream os = new FileOutputStream(out)) { copy(in, os); }
                name = out.getName();
            }
            o.put("ok", true); o.put("name", name); o.put("where", where); o.put("size", size);
        } catch (Exception e) {
            BMLog.w("downloads: end " + e);
            try { o.put("error", String.valueOf(e.getMessage())); } catch (Exception ignored) {}
        } finally { if (f != null) f.delete(); }
        return o.toString();
    }

    private void drop(String id) { File f = open.remove(id); meta.remove(id); if (f != null) f.delete(); }

    private static void copy(InputStream in, OutputStream out) throws Exception {
        byte[] b = new byte[64 * 1024]; int k;
        while ((k = in.read(b)) > 0) out.write(b, 0, k);
    }

    private static File unique(File dir, String name) {
        File f = new File(dir, name); if (!f.exists()) return f;
        int dot = name.lastIndexOf('.'); String base = dot > 0 ? name.substring(0, dot) : name, ext = dot > 0 ? name.substring(dot) : "";
        for (int i = 2; i < 1000; i++) { f = new File(dir, base + " (" + i + ")" + ext); if (!f.exists()) return f; }
        return new File(dir, base + " " + System.currentTimeMillis() + ext);
    }

    /** A name Android will take: no folders, nothing it refuses, not too long. */
    static String clean(String name) {
        String s = name == null ? "" : name.replaceAll("[\\\\/:*?\"<>|\\x00-\\x1f]", "_").trim();
        if (s.isEmpty() || s.startsWith(".")) s = "file" + s;
        return s.length() > 120 ? s.substring(0, 120) : s;
    }
}

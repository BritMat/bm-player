package io.github.britmat.bmplayer;

import android.content.Context;
import android.net.Uri;
import android.webkit.WebResourceResponse;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.FilterInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.Comparator;
import java.util.HashMap;
import java.util.Map;

/**
 * The TV tab's fetching (v3.69.0), for LocalServer:
 *
 *   /net/tv/list?u=URL    a playlist, up to 64 MB
 *   /net/tv/guide?u=URL   an XMLTV guide, up to 300 MB, as it comes (gzipped or not)
 *   /net/tv/logo?u=URL    a channel's logo, kept on the phone (files/tv-logos), so it
 *                         shows offline and at once the next time
 *
 * Fetched here and not by the page because the page is held to the web's
 * cross-origin rules, so a server that does not allow other sites could not
 * be read at all; the desktop app fetches through Electron for the same
 * reason. Redirects are followed, from http to https too. A failure is
 * answered with a line saying why, which the page shows.
 */
final class TvNet {
    private static final long LIST_MAX = 64L * 1024 * 1024, GUIDE_MAX = 300L * 1024 * 1024, LOGO_MAX = 1024 * 1024;
    private static final int LOGOS_KEPT = 3000;
    private final Context app;

    TvNet(Context c) { app = c.getApplicationContext(); }

    WebResourceResponse serve(Uri u) {
        String path = u.getPath(), url = u.getQueryParameter("u");
        if (url == null || !(url.startsWith("http://") || url.startsWith("https://"))) return text(400, "That is not a web address.");
        if ("/net/tv/list".equals(path)) return stream(url, LIST_MAX, 25000, "text/plain", "the playlist");
        if ("/net/tv/guide".equals(path)) return stream(url, GUIDE_MAX, 60000, "application/octet-stream", "the guide");
        if ("/net/tv/logo".equals(path)) return logo(url);
        return text(404, "Not found.");
    }

    /** Opened, following redirects (HttpURLConnection does not go from http to https by itself). */
    private static HttpURLConnection open(String url, int readTimeout) throws IOException {
        for (int hop = 0; hop < 6; hop++) {
            HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
            c.setInstanceFollowRedirects(false);
            c.setConnectTimeout(15000);
            c.setReadTimeout(readTimeout);
            c.setRequestProperty("User-Agent", "BM Player " + BuildInfo.VERSION_NAME + " for Android (https://github.com/BritMat/bm-player)");
            c.setRequestProperty("Accept", "*/*");
            int code = c.getResponseCode();
            if (code >= 300 && code < 400) {
                String to = c.getHeaderField("Location");
                c.disconnect();
                if (to == null) throw new IOException("the server sent it on, but not where");
                url = new URL(new URL(url), to).toString();
                continue;
            }
            return c;
        }
        throw new IOException("too many redirects");
    }

    /** The body as it comes, cut off past max bytes, the connection closed with it. */
    private WebResourceResponse stream(String url, final long max, int readTimeout, String type, final String what) {
        try {
            final HttpURLConnection c = open(url, readTimeout);
            int code = c.getResponseCode();
            if (code != 200) { c.disconnect(); return text(502, "The server answered " + code + "."); }
            long len = c.getContentLengthLong();
            if (len > max) { c.disconnect(); return text(413, "That is larger than " + (max >> 20) + " MB."); }
            InputStream in = new FilterInputStream(c.getInputStream()) {
                long got = 0;
                @Override public int read() throws IOException { int b = super.read(); if (b >= 0 && ++got > max) throw new IOException(what + " is larger than " + (max >> 20) + " MB"); return b; }
                @Override public int read(byte[] b, int off, int n) throws IOException { int k = super.read(b, off, n); if (k > 0 && (got += k) > max) throw new IOException(what + " is larger than " + (max >> 20) + " MB"); return k; }
                @Override public void close() throws IOException { try { super.close(); } finally { c.disconnect(); } }
            };
            Map<String, String> h = new HashMap<String, String>();
            h.put("Cache-Control", "no-store");
            return new WebResourceResponse(type, null, 200, "OK", h, in);
        } catch (IOException e) {
            BMLog.w("TV: " + what + " not fetched: " + e);
            return text(599, cause(e));
        }
    }

    private static String cause(IOException e) {
        String m = String.valueOf(e.getMessage());
        if (e instanceof java.net.SocketTimeoutException) return "No answer in time.";
        if (e instanceof java.net.UnknownHostException) return "That server could not be found. Is the phone online?";
        return m.length() > 160 ? m.substring(0, 160) : m;
    }

    // ── logos ──────────────────────────────────────────────────────────
    private WebResourceResponse logo(String url) {
        File dir = new File(app.getFilesDir(), "tv-logos");
        File f = new File(dir, sha1(url));
        Map<String, String> h = new HashMap<String, String>();
        h.put("Cache-Control", "max-age=86400");
        try {
            if (!f.isFile()) {
                if (!dir.isDirectory() && !dir.mkdirs()) return text(500, "No room for logos.");
                HttpURLConnection c = open(url, 10000);
                try {
                    if (c.getResponseCode() != 200) return text(404, "No logo.");
                    byte[] b = readAll(c.getInputStream(), LOGO_MAX);
                    if (b == null || b.length == 0) return text(404, "No logo.");
                    File tmp = new File(dir, f.getName() + ".tmp");
                    try (FileOutputStream o = new FileOutputStream(tmp)) { o.write(b); }
                    if (!tmp.renameTo(f)) { tmp.delete(); return new WebResourceResponse(sniff(b), null, 200, "OK", h, new ByteArrayInputStream(b)); }
                } finally { c.disconnect(); }
                trim(dir);
            } else f.setLastModified(System.currentTimeMillis());
            byte[] head = new byte[16];
            try (FileInputStream in = new FileInputStream(f)) { int k = in.read(head); if (k < head.length) head = Arrays.copyOf(head, Math.max(0, k)); }
            return new WebResourceResponse(sniff(head), null, 200, "OK", h, new FileInputStream(f));
        } catch (IOException e) {
            return text(404, "No logo.");
        }
    }

    /** The oldest logos let go, past the number kept. */
    private static void trim(File dir) {
        File[] fs = dir.listFiles();
        if (fs == null || fs.length <= LOGOS_KEPT) return;
        Arrays.sort(fs, new Comparator<File>() { public int compare(File a, File b) { return Long.compare(a.lastModified(), b.lastModified()); } });
        for (int i = 0; i < fs.length - LOGOS_KEPT + 300; i++) fs[i].delete();
    }

    private static String sniff(byte[] b) {
        if (b.length >= 4 && (b[0] & 0xff) == 0x89 && b[1] == 'P' && b[2] == 'N' && b[3] == 'G') return "image/png";
        if (b.length >= 3 && (b[0] & 0xff) == 0xff && (b[1] & 0xff) == 0xd8) return "image/jpeg";
        if (b.length >= 4 && b[0] == 'G' && b[1] == 'I' && b[2] == 'F') return "image/gif";
        if (b.length >= 12 && b[0] == 'R' && b[1] == 'I' && b[2] == 'F' && b[3] == 'F' && b[8] == 'W' && b[9] == 'E' && b[10] == 'B' && b[11] == 'P') return "image/webp";
        if (b.length >= 12 && b[4] == 'f' && b[5] == 't' && b[6] == 'y' && b[7] == 'p' && b[8] == 'a' && b[9] == 'v' && b[10] == 'i') return "image/avif";
        if (b.length >= 4 && b[0] == 0 && b[1] == 0 && b[2] == 1 && b[3] == 0) return "image/x-icon";
        for (byte x : b) { if (x == '<') return "image/svg+xml"; if (x != ' ' && x != '\n' && x != '\r' && x != '\t' && (x & 0xff) != 0xef && (x & 0xff) != 0xbb && (x & 0xff) != 0xbf) break; }
        return "application/octet-stream";   // the WebView looks at a picture's first bytes itself
    }

    private static byte[] readAll(InputStream in, long max) throws IOException {
        ByteArrayOutputStream o = new ByteArrayOutputStream();
        byte[] b = new byte[16384]; int k; long got = 0;
        try { while ((k = in.read(b)) > 0) { got += k; if (got > max) return null; o.write(b, 0, k); } } finally { in.close(); }
        return o.toByteArray();
    }

    private static String sha1(String s) {
        try {
            byte[] d = MessageDigest.getInstance("SHA-1").digest(s.getBytes("UTF-8"));
            StringBuilder b = new StringBuilder(); for (byte x : d) b.append(String.format("%02x", x & 0xff)); return b.toString();
        } catch (Exception e) { return Integer.toHexString(s.hashCode()); }
    }

    private static WebResourceResponse text(int code, String msg) {
        Map<String, String> h = new HashMap<String, String>();
        h.put("Cache-Control", "no-store");
        try { return new WebResourceResponse("text/plain", "utf-8", code, code == 200 ? "OK" : "Status " + code, h, new ByteArrayInputStream(msg.getBytes("UTF-8"))); }
        catch (Exception e) { return null; }
    }
}

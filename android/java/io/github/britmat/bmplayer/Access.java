package io.github.britmat.bmplayer;

import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import android.webkit.PermissionRequest;

import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

/**
 * Permissions (v3.47.0, from MainActivity): reading the phone's music,
 * videos and pictures, notifications, and the microphone the page asks for
 * when the fox listens. The page asks through Bridge, as a.access, and hears
 * back in a 'permission' event. Moved as they were: nothing here changed.
 * v3.70.0: the camera too, for the Tools tab's camera tool.
 */
final class Access {
    static final int REQ_MEDIA = 7, REQ_MIC = 21;
    private final MainActivity a;
    private PermissionRequest pendingMic;

    Access(MainActivity a) { this.a = a; }

    /** What a kind of access needs: Android 13 split reading media in two, before it there was one. */
    static String[] permissionsFor(String kind) {
        if ("notifications".equals(kind)) return Build.VERSION.SDK_INT >= 33 ? new String[] { "android.permission.POST_NOTIFICATIONS" } : new String[0];
        if ("mic".equals(kind)) return new String[] { "android.permission.RECORD_AUDIO" };
        if ("camera".equals(kind)) return new String[] { "android.permission.CAMERA" };
        if (Build.VERSION.SDK_INT >= 33) return new String[] { "video".equals(kind) ? "android.permission.READ_MEDIA_VIDEO"
                : "image".equals(kind) ? "android.permission.READ_MEDIA_IMAGES" : "android.permission.READ_MEDIA_AUDIO" };
        return new String[] { "android.permission.READ_EXTERNAL_STORAGE" };
    }

    /** 'granted', 'ask', or 'denied' (refused for good: only the app's settings can change it). */
    String permissionState(String kind) {
        String[] ps = permissionsFor(kind);
        if (ps.length == 0) return "granted";
        String p = ps[0];
        if (a.checkSelfPermission(p) == PackageManager.PERMISSION_GRANTED) return "granted";
        boolean asked = a.getSharedPreferences("bm", Context.MODE_PRIVATE).getBoolean("asked:" + p, false);
        return asked && !a.shouldShowRequestPermissionRationale(p) ? "denied" : "ask";
    }

    void askPermission(String kind) {
        String[] ps = permissionsFor(kind);
        if (ps.length == 0) { permissionResult(); return; }
        a.getSharedPreferences("bm", Context.MODE_PRIVATE).edit().putBoolean("asked:" + ps[0], true).apply();
        if (a.checkSelfPermission(ps[0]) == PackageManager.PERMISSION_GRANTED) { permissionResult(); return; }
        a.requestPermissions(ps, REQ_MEDIA);
    }

    /** Android's answer to a request (MainActivity.onRequestPermissionsResult), other than deleting's. */
    void onResult(int code, int[] results) {
        if (code == REQ_MIC && pendingMic != null) {
            PermissionRequest r = pendingMic;
            pendingMic = null;
            String[] got = allowed(r);
            if (got.length > 0) r.grant(got);
            else r.deny();
        }
        permissionResult();
    }

    /** What the page asked for that Android lets it have now: the microphone, the camera, or both. */
    private String[] allowed(PermissionRequest r) {
        List<String> out = new ArrayList<>();
        for (String res : r.getResources()) {
            String p = androidFor(res);
            if (p != null && a.checkSelfPermission(p) == PackageManager.PERMISSION_GRANTED) out.add(res);
        }
        return out.toArray(new String[0]);
    }

    private static String androidFor(String res) {
        if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(res)) return "android.permission.RECORD_AUDIO";
        if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(res)) return "android.permission.CAMERA";
        return null;
    }

    /**
     * The page asks for the microphone (v3.42.0: the fox listens, after
     * Talk is pressed; v3.70.0: the voice recorder) or the camera (v3.70.0:
     * the camera tool, once it is turned on). Only the app's own page, only
     * those two, and only once Android's own permission is given: asked for
     * here the first time. Anything else is refused. On the UI thread.
     */
    void micRequest(PermissionRequest r) {
        boolean ours = r.getOrigin() != null && MainActivity.HOST.equals(r.getOrigin().getHost());
        List<String> missing = new ArrayList<>();
        boolean known = false;
        for (String res : r.getResources()) {
            String p = androidFor(res);
            if (p == null) { known = false; break; }
            known = true;
            if (a.checkSelfPermission(p) != PackageManager.PERMISSION_GRANTED) missing.add(p);
        }
        if (!ours || !known) { r.deny(); return; }
        if (missing.isEmpty()) { r.grant(allowed(r)); return; }
        if (pendingMic != null) pendingMic.deny();
        pendingMic = r;
        android.content.SharedPreferences.Editor e = a.getSharedPreferences("bm", Context.MODE_PRIVATE).edit();
        for (String p : missing) e.putBoolean("asked:" + p, true);
        e.apply();
        a.requestPermissions(missing.toArray(new String[0]), REQ_MIC);
    }

    void micCanceled(PermissionRequest r) {
        if (pendingMic == r) pendingMic = null;
    }

    private void permissionResult() {
        try {
            JSONObject o = new JSONObject();
            o.put("audio", permissionState("audio"));
            o.put("video", permissionState("video"));
            o.put("image", permissionState("image"));
            o.put("mic", permissionState("mic"));
            o.put("camera", permissionState("camera"));
            o.put("notifications", permissionState("notifications"));
            BMLog.i("access: music " + o.optString("audio") + ", videos " + o.optString("video") + ", pictures " + o.optString("image") + ", microphone " + o.optString("mic"));
            a.emit("permission", o);
        } catch (Exception e) { BMLog.w("permission result: " + e); }
    }

    /** The app's page in Android's settings, for access refused for good. */
    void openAppSettings() {
        try { a.startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + a.getPackageName()))); }
        catch (Exception e) { BMLog.w("settings: " + e); }
    }
}

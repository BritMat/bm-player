package io.github.britmat.bmplayer;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.res.Configuration;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.RectF;
import android.graphics.Typeface;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.SystemClock;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.HapticFeedbackConstants;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;

import java.util.HashSet;

/**
 * A game, in a window of its own (v3.61.0, the Games tab). Its WebView has no
 * way to the app: no bridge to Java, nothing of the app's files, and nothing
 * from the internet (Games.serve answers every request it makes, and only
 * with the game's own files). Each game has its own address, so its own
 * storage for its saves.
 *
 * Games made for a keyboard get buttons on the screen: the arrows and the
 * keys the game needs, which the WebView hears as a keyboard's. The GBA
 * player has a whole pad (the arrows, A and B, L and R, Start and Select).
 * Back closes the game.
 */
public class GameActivity extends Activity {
    static final String URL = "url", NAME = "name", PAD = "pad", BG = "bg";

    private WebView web;
    private FrameLayout root;
    private LinearLayout frame;
    private GamePad left, right;
    private String pad;

    static void open(Context c, String url, String name, String pad, String bg) {
        Intent i = new Intent(c, GameActivity.class).putExtra(URL, url).putExtra(NAME, name).putExtra(PAD, pad).putExtra(BG, bg);
        c.startActivity(i);
    }

    @Override
    @SuppressLint("SetJavaScriptEnabled")
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        String url = getIntent().getStringExtra(URL);
        Uri u = url == null ? null : Uri.parse(url);
        if (u == null || !"https".equals(u.getScheme()) || u.getHost() == null || !u.getHost().endsWith(Games.DOMAIN)) { finish(); return; }
        pad = getIntent().getStringExtra(PAD);
        int bg = Color.BLACK;
        try { bg = Color.parseColor(getIntent().getStringExtra(BG)); } catch (Exception ignored) { }
        requestWindowFeature(Window.FEATURE_NO_TITLE);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        getWindow().getDecorView().setBackgroundColor(bg);
        if (Build.VERSION.SDK_INT >= 28) getWindow().getAttributes().layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;

        web = new WebView(this);
        web.setBackgroundColor(bg);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setSupportMultipleWindows(false);
        s.setJavaScriptCanOpenWindowsAutomatically(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setGeolocationEnabled(false);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setUseWideViewPort(true);
        s.setLoadWithOverviewMode(true);
        s.setUserAgentString(s.getUserAgentString() + " BMPlayerGame/" + BuildInfo.VERSION_NAME);
        web.setWebChromeClient(new WebChromeClient());
        web.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
                // every request answered here: the game's files, or a refusal
                return Games.serve(getApplicationContext(), r.getUrl(), r.getMethod());
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                Uri to = r.getUrl();
                Uri from = Uri.parse(getIntent().getStringExtra(URL));
                // a game may go to another page of its own, and nowhere else
                return !(to.getHost() != null && to.getHost().equals(from.getHost()));
            }
        });

        root = new FrameLayout(this);
        root.setBackgroundColor(bg);
        frame = new LinearLayout(this);
        root.addView(frame, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        if (pad != null && pad.length() > 0) {
            left = new GamePad(this, pad, true);
            right = new GamePad(this, pad, false);
        }
        lay();
        // Close, in a corner, small
        TextView x = new TextView(this);
        x.setText("✕");
        x.setTextColor(0xCCFFFFFF);
        x.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16);
        x.setGravity(Gravity.CENTER);
        x.setContentDescription("Close the game");
        x.setBackgroundColor(0x40000000);
        x.setOnClickListener(new View.OnClickListener() { public void onClick(View v) { finish(); } });
        int d = dp(40);
        FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(d, d, Gravity.TOP | Gravity.END);
        lp.setMargins(0, dp(8), dp(8), 0);
        root.addView(x, lp);
        setContentView(root);
        immersive();
        web.requestFocus();
        web.loadUrl(url);
        BMLog.i("games: playing " + u.getHost().replace(Games.DOMAIN, "") + (pad != null && pad.length() > 0 ? " with buttons (" + pad + ")" : ""));
    }

    /** The game, and its buttons below it (upright) or either side of it (on its side). */
    private void lay() {
        frame.removeAllViews();
        boolean side = getResources().getConfiguration().orientation == Configuration.ORIENTATION_LANDSCAPE;
        if (left == null) {
            frame.addView(web, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
            return;
        }
        for (View v : new View[] { web, left, right }) if (v.getParent() != null) ((ViewGroup) v.getParent()).removeView(v);
        if (side) {
            frame.setOrientation(LinearLayout.HORIZONTAL);
            frame.addView(left, new LinearLayout.LayoutParams(dp(190), ViewGroup.LayoutParams.MATCH_PARENT));
            frame.addView(web, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 1));
            frame.addView(right, new LinearLayout.LayoutParams(dp(190), ViewGroup.LayoutParams.MATCH_PARENT));
        } else {
            frame.setOrientation(LinearLayout.VERTICAL);
            frame.addView(web, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1));
            LinearLayout row = new LinearLayout(this);
            row.setOrientation(LinearLayout.HORIZONTAL);
            row.addView(left, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 1));
            row.addView(right, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 1));
            frame.addView(row, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp("gba".equals(pad) ? 250 : 200)));
        }
    }

    @Override
    public void onConfigurationChanged(Configuration c) {
        super.onConfigurationChanged(c);
        lay();
        immersive();
    }

    @SuppressWarnings("deprecation")
    private void immersive() {
        getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY | View.SYSTEM_UI_FLAG_FULLSCREEN
                | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_LAYOUT_STABLE);
    }

    @Override
    public void onWindowFocusChanged(boolean focus) {
        super.onWindowFocusChanged(focus);
        if (focus) immersive();
    }

    @Override
    protected void onPause() {
        super.onPause();
        if (web != null) {
            // the GBA player keeps its saves when its page is put away
            web.evaluateJavascript("try{dispatchEvent(new Event('pagehide'))}catch(e){}", null);
            web.onPause();
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (web != null) web.onResume();
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() { finish(); }

    @Override
    protected void onDestroy() {
        if (web != null) {
            try { ((ViewGroup) web.getParent()).removeView(web); } catch (Exception ignored) { }
            web.destroy();
            web = null;
        }
        super.onDestroy();
    }

    /** A key the game hears as the keyboard's. */
    void key(int code, boolean down) {
        if (web == null) return;
        long t = SystemClock.uptimeMillis();
        web.dispatchKeyEvent(new KeyEvent(t, t, down ? KeyEvent.ACTION_DOWN : KeyEvent.ACTION_UP, code, 0));
    }

    int dp(int v) { return Math.round(v * getResources().getDisplayMetrics().density); }

    /**
     * Buttons on the screen, for a game made for a keyboard. The left one has
     * the arrows, the right one the game's keys. Several fingers at once, and
     * a finger may slide from one arrow to the next.
     *
     *   arrows+space:Pause   Trail: the arrows, and Space
     *   space:Send           Bricks: Space only (the paddle follows a finger)
     *   gba                  the GBA player's: the arrows, A, B, L, R, Start, Select
     */
    static final class GamePad extends View {
        private static final int ACCENT = 0xFFE8907A;
        private final GameActivity a;
        private final boolean leftSide;
        private final boolean arrows;
        private final String[] labels;
        private final int[] codes;
        private final RectF[] boxes;
        private final HashSet<Integer> down = new HashSet<Integer>();
        private final Paint fill = new Paint(Paint.ANTI_ALIAS_FLAG), line = new Paint(Paint.ANTI_ALIAS_FLAG), text = new Paint(Paint.ANTI_ALIAS_FLAG);

        GamePad(GameActivity a, String kind, boolean leftSide) {
            super(a);
            this.a = a;
            this.leftSide = leftSide;
            if ("gba".equals(kind)) {
                arrows = leftSide;
                labels = leftSide ? new String[] { "L", "Select" } : new String[] { "B", "A", "R", "Start" };
                codes = leftSide ? new int[] { KeyEvent.KEYCODE_A, KeyEvent.KEYCODE_DEL } : new int[] { KeyEvent.KEYCODE_Z, KeyEvent.KEYCODE_X, KeyEvent.KEYCODE_S, KeyEvent.KEYCODE_ENTER };
            } else if (kind.startsWith("space")) {
                arrows = false;
                String l = kind.contains(":") ? kind.substring(kind.indexOf(':') + 1) : "Space";
                labels = leftSide ? new String[0] : new String[] { l };
                codes = leftSide ? new int[0] : new int[] { KeyEvent.KEYCODE_SPACE };
            } else {
                arrows = leftSide;
                String l = kind.contains(":") ? kind.substring(kind.indexOf(':') + 1) : "Space";
                labels = leftSide ? new String[0] : new String[] { l, "Enter" };
                codes = leftSide ? new int[0] : new int[] { KeyEvent.KEYCODE_SPACE, KeyEvent.KEYCODE_ENTER };
            }
            boxes = new RectF[labels.length];
            for (int i = 0; i < boxes.length; i++) boxes[i] = new RectF();
            fill.setStyle(Paint.Style.FILL);
            line.setStyle(Paint.Style.STROKE);
            line.setStrokeWidth(a.dp(1));
            text.setTextAlign(Paint.Align.CENTER);
            text.setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL));
            setHapticFeedbackEnabled(true);
        }

        private float cx, cy, r;      // the arrows: their middle and reach

        @Override
        protected void onSizeChanged(int w, int h, int ow, int oh) {
            float m = a.dp(14);
            if (arrows) {
                r = Math.min(w, h) / 2f - m;
                cx = w / 2f; cy = h / 2f + (labels.length > 0 ? a.dp(14) : 0);
                r = Math.min(r, Math.min(cx, h - cy) - m);
                // the shoulder and Select on the arrows' side, small, in the top corners
                float bw = a.dp(64), bh = a.dp(30);
                if (labels.length > 0) boxes[0].set(m, m / 2, m + bw, m / 2 + bh);
                if (labels.length > 1) boxes[1].set(w - m - bw, m / 2, w - m, m / 2 + bh);
                return;
            }
            int n = labels.length;
            if (n == 0) return;
            if (n == 1) { float s = Math.min(w, h) * .42f; boxes[0].set(w / 2f - s, h / 2f - s * .5f, w / 2f + s, h / 2f + s * .5f); return; }
            if (n == 2) {
                float s = Math.min(w / 2.4f, h / 3f);
                boxes[0].set(w * .5f - s * 1.1f, h * .3f - s * .5f, w * .5f + s * 1.1f, h * .3f + s * .5f);
                boxes[1].set(w * .5f - s * 1.1f, h * .7f - s * .5f, w * .5f + s * 1.1f, h * .7f + s * .5f);
                return;
            }
            // GBA: B low left, A high right, as a Game Boy Advance has them; R and Start small in the corners
            float s = Math.min(w / 4.2f, h / 3.6f);
            float bx = w * .34f, by = h * .62f, ax = w * .68f, ay = h * .44f;
            boxes[0].set(bx - s, by - s, bx + s, by + s);
            boxes[1].set(ax - s, ay - s, ax + s, ay + s);
            float bw = a.dp(64), bh = a.dp(30);
            boxes[2].set(w - m - bw, m / 2, w - m, m / 2 + bh);
            boxes[3].set(m, m / 2, m + bw, m / 2 + bh);
        }

        @Override
        protected void onDraw(Canvas c) {
            text.setTextSize(a.dp(13));
            if (arrows) {
                float s = r * .36f;
                int[][] dirs = { { 0, -1, KeyEvent.KEYCODE_DPAD_UP }, { 0, 1, KeyEvent.KEYCODE_DPAD_DOWN }, { -1, 0, KeyEvent.KEYCODE_DPAD_LEFT }, { 1, 0, KeyEvent.KEYCODE_DPAD_RIGHT } };
                for (int[] d : dirs) {
                    float x = cx + d[0] * r * .66f, y = cy + d[1] * r * .66f;
                    boolean on = down.contains(d[2]);
                    fill.setColor(on ? (ACCENT & 0x88FFFFFF) : 0x22FFFFFF);
                    line.setColor(on ? ACCENT : 0x55FFFFFF);
                    c.drawCircle(x, y, s, fill);
                    c.drawCircle(x, y, s, line);
                    // an arrowhead
                    android.graphics.Path p = new android.graphics.Path();
                    float k = s * .38f;
                    p.moveTo(x + d[0] * k, y + d[1] * k);
                    p.lineTo(x - d[0] * k * .6f + d[1] * k, y - d[1] * k * .6f + d[0] * k);
                    p.lineTo(x - d[0] * k * .6f - d[1] * k, y - d[1] * k * .6f - d[0] * k);
                    p.close();
                    fill.setColor(0xDDFFFFFF);
                    c.drawPath(p, fill);
                }
            }
            for (int i = 0; i < labels.length; i++) {
                RectF b = boxes[i];
                boolean on = down.contains(codes[i]);
                boolean round = Math.abs(b.width() - b.height()) < 2;
                fill.setColor(on ? (ACCENT & 0x88FFFFFF) : 0x22FFFFFF);
                line.setColor(on ? ACCENT : 0x55FFFFFF);
                float rr = round ? b.width() / 2 : a.dp(6);
                c.drawRoundRect(b, rr, rr, fill);
                c.drawRoundRect(b, rr, rr, line);
                text.setColor(0xDDFFFFFF);
                text.setTextSize(round ? b.height() * .34f : a.dp(13));
                c.drawText(labels[i], b.centerX(), b.centerY() - (text.descent() + text.ascent()) / 2, text);
            }
        }

        /** What a finger at x, y presses: an arrow or two (a diagonal), or a button. */
        private void hits(float x, float y, HashSet<Integer> into) {
            for (int i = 0; i < labels.length; i++) {
                RectF b = boxes[i];
                RectF grown = new RectF(b.left - a.dp(8), b.top - a.dp(8), b.right + a.dp(8), b.bottom + a.dp(8));
                if (grown.contains(x, y)) { into.add(codes[i]); return; }
            }
            if (!arrows) return;
            float dx = x - cx, dy = y - cy, dist = (float) Math.hypot(dx, dy);
            if (dist < r * .2f || dist > r * 1.5f) return;
            double ang = Math.toDegrees(Math.atan2(dy, dx));       // 0 is right, 90 down
            if (ang > -67.5 && ang < 67.5) into.add(KeyEvent.KEYCODE_DPAD_RIGHT);
            if (ang > 22.5 && ang < 157.5) into.add(KeyEvent.KEYCODE_DPAD_DOWN);
            if (ang > 112.5 || ang < -112.5) into.add(KeyEvent.KEYCODE_DPAD_LEFT);
            if (ang > -157.5 && ang < -22.5) into.add(KeyEvent.KEYCODE_DPAD_UP);
        }

        @Override
        @SuppressLint("ClickableViewAccessibility")
        public boolean onTouchEvent(MotionEvent e) {
            HashSet<Integer> now = new HashSet<Integer>();
            int act = e.getActionMasked();
            for (int i = 0; i < e.getPointerCount(); i++) {
                boolean lifting = (act == MotionEvent.ACTION_UP || act == MotionEvent.ACTION_POINTER_UP) && i == e.getActionIndex();
                if (act == MotionEvent.ACTION_CANCEL || lifting) continue;
                hits(e.getX(i), e.getY(i), now);
            }
            boolean pressed = false;
            for (Integer k : now) if (!down.contains(k)) { a.key(k, true); pressed = true; }
            for (Integer k : new HashSet<Integer>(down)) if (!now.contains(k)) a.key(k, false);
            down.clear();
            down.addAll(now);
            if (pressed) performHapticFeedback(HapticFeedbackConstants.KEYBOARD_TAP);
            invalidate();
            return true;
        }
    }
}

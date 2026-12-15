/**
 * Crow Field (v3.71.0): a half-cut wheat field at golden hour, a scene for
 * the scene kit (runner.js says what a scene gives), chosen on Home with the
 * scene picker, and the Harvest theme's own.
 *
 *   - the sky a deck of cloud lit from behind, far country in haze, the
 *     standing crop beyond the cut with gusts running over it as light, the
 *     stubble in the harvester's rows, hay bales, a fence, an old oak and a
 *     scarecrow, each with its shadow, and wheat close by in the wind
 *   - crows walk, peck and call, and perch on the posts, the bales and the oak
 *   - a tap near them, a quick sweep over them or a shake of the scarecrow
 *     sends them up, and they circle and come back. Hold the pointer still over
 *     the stubble and a little grain falls, and the bold ones creep over
 *   - with music, each beat sends a gust through the crop, and every fourth
 *     one a crow calls
 *
 * Options (runner.run(def, opts), runner.set): look 'evening' | 'morning'
 * (morning has mist), wind true | false. The sky, the country, the crop, the
 * stubble and the bales are drawn once for a size and a look, and again a
 * moment after the window stops changing size. Ported from the demo shown
 * with the roadmap.
 */
import { TAU, TIER, rnd, clamp, lerp, smooth, canvas, seeded, noise, noise2, hash2, free } from './kit.js';

export const LOOKS = [['evening', 'Evening'], ['morning', 'Morning']];

export default {
  id: 'crows',
  name: 'Crow Field',
  maxDpr: 1.5,
  fps: 45,
  bright: true,   // a lit sky and field: Home shades its words over it (effects.js)
  start (host) {
    var opts = { look: 'evening', wind: true, ...(host.opts || {}) };
    // the quality tier: fewer rows of wheat close by and less chaff in the light on a slow machine
    var q = TIER[host.tier] || 1, low = q < 0.75;
    var ctx = host.ctx;
    // The camera is a pinhole HC metres above the stubble, looking level. F is its
    // focal length in CSS pixels, HZ the horizon line. Depth gz is in metres.
    var W = 0, H = 0, DPR = 1, S = 1, HZ = 0, F = 1000, HC = 1.5;
    var reduce = !!host.reduced;
    var sstep = smooth;
    function fbm(x, y) { return noise2(x, y) * 0.5 + noise2(x * 2.03 + 5.2, y * 2.03 + 1.3) * 0.25 + noise2(x * 4.1 + 9.7, y * 4.1 + 3.1) * 0.15 + noise2(x * 8.3 + 2.4, y * 8.3 + 7.6) * 0.1; }
    function mix3(a, b, t) { return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]; }
    function rgb(c, a) { return a === undefined ? 'rgb(' + (c[0] | 0) + ',' + (c[1] | 0) + ',' + (c[2] | 0) + ')' : 'rgba(' + (c[0] | 0) + ',' + (c[1] | 0) + ',' + (c[2] | 0) + ',' + (+a).toFixed(3) + ')'; }

    // where the ground at depth gz meets the screen, and back again
    function gy2(gz) { return HZ + F * HC / gz; }
    function gzOf(y) { return F * HC / Math.max(0.5, y - HZ); }
    function gxOf(x, gz) { return (x - W / 2) * gz / F; }
    // a point in the world (gx across, gy up, gz away, in metres) to [x, y, px per metre]
    function proj(gx, gyv, gz) { var k = F / gz; return [W / 2 + gx * k, HZ + (HC - gyv) * k, k]; }

    /* ── two times of day ─────────────────────────────────────────── */
    var PAL = {
      evening: {
        zen: [58, 70, 118], mid: [178, 120, 128], hor: [255, 184, 104], glow: [255, 200, 130],
        sunX: 0.6, sunH: 0.12, sunCore: [255, 246, 214],
        cloudLit: [255, 178, 118], cloudDark: [96, 70, 104], cloudLo: 0.47,
        land: [64, 46, 52], hedge: [34, 22, 20],
        wheat: [214, 150, 66], wheatLit: [255, 214, 128], wheatDark: [120, 74, 30], stem: [176, 120, 52],
        ground: [150, 102, 54], groundDark: [84, 54, 30], straw: [236, 186, 110],
        bale: [150, 100, 46], baleDark: [78, 50, 26], wood: [58, 44, 34],
        rim: [255, 206, 130], light: [255, 176, 96], shade: [52, 30, 44], tree: [36, 24, 22], mist: 0
      },
      morning: {
        zen: [104, 150, 204], mid: [176, 198, 220], hor: [255, 230, 190], glow: [255, 238, 200],
        sunX: 0.3, sunH: 0.2, sunCore: [255, 252, 238],
        cloudLit: [255, 246, 232], cloudDark: [150, 164, 190], cloudLo: 0.55,
        land: [104, 116, 120], hedge: [52, 60, 54],
        wheat: [226, 186, 104], wheatLit: [255, 236, 178], wheatDark: [140, 104, 52], stem: [186, 150, 80],
        ground: [168, 136, 88], groundDark: [100, 80, 52], straw: [244, 218, 160],
        bale: [176, 138, 76], baleDark: [100, 78, 44], wood: [76, 64, 54],
        rim: [255, 240, 204], light: [255, 232, 190], shade: [60, 64, 92], tree: [48, 44, 42], mist: 1
      }
    };
    var palKey = PAL[opts.look] ? opts.look : 'evening', P = PAL[palKey];
    var SUN = { x: 0, y: 0, az: 0, elev: 0.2, dir: [0, 0.2, 1] };   // dir points from the field towards the sun

    /* ── the wind: gusts that roll in from the far right towards you ── */
    var windOn = opts.wind !== false, beat = { level: 0, armed: true, pulse: 0, n: 0 };
    function wind(gx, gz, t) {
      var s = gx * 0.55 + gz * 0.83, q = gx * 0.83 - gz * 0.55;
      var g = sstep(0.3, 0.78, noise(s * 0.07 + t * 0.42) * 0.75 + noise(q * 0.05 + 11) * 0.35);
      var w = 0.18 + g * 0.82 + (noise(s * 0.4 + t * 2.2) - 0.5) * 0.18;
      return (windOn ? w : w * 0.3) + beat.pulse * 0.45;
    }

    /* ── the sky: a deck of cloud in perspective, lit from behind ──── */
    function paintSky(g) {
      var Q = 3, lw = Math.ceil(W / Q), lh = Math.ceil((HZ + 6) / Q), lo = canvas(lw, lh), lg = lo.getContext('2d'), img = lg.createImageData(lw, lh), D = img.data;
      var R = Math.max(W, H), sx0 = SUN.x, sy0 = SUN.y;
      // cloud density where this pixel's ray meets a flat deck of cloud: big
      // soft shapes overhead, thin streaks down by the horizon
      function deck(x, y) {
        var up = Math.max(2, HZ - y), u = (x - W / 2) / up * 0.75 + 10, v = F / up * 0.45;
        var wx = fbm(u * 0.5 + 3.1, v * 0.5) - 0.5, wy = fbm(u * 0.5 - 4.7, v * 0.5 + 2.3) - 0.5;
        return fbm(u + wx * 1.3, v + wy * 1.3);
      }
      for (var py = 0; py < lh; py++) {
        var y = py * Q + Q / 2, t = clamp(y / HZ, 0, 1);
        var base = t < 0.55 ? mix3(P.zen, P.mid, sstep(0, 0.55, t)) : mix3(P.mid, P.hor, sstep(0.55, 1, t));
        var fade = sstep(3, 70 * S, HZ - y), step = Math.min(7, (HZ - y) * 0.12 + 1);
        for (var px = 0; px < lw; px++) {
          var x = px * Q + Q / 2;
          var ds = Math.hypot(x - sx0, (y - sy0) * 1.25) / R;
          var gl = Math.exp(-ds * 6) * 0.42 + Math.exp(-ds * 22) * 0.5;
          var c0 = base[0] + P.glow[0] * gl, c1 = base[1] + P.glow[1] * gl, c2 = base[2] + P.glow[2] * gl;
          var cov = 0;
          if (fade > 0) { var d = deck(x, y); cov = sstep(P.cloudLo, P.cloudLo + 0.2, d) * fade; }
          if (cov > 0.002) {
            var ux = sx0 - x, uy = sy0 - y, ul = Math.hypot(ux, uy) + 1e-3;
            var d2 = deck(x + ux / ul * step, y + uy / ul * step);
            var lit = clamp(0.5 + (d - d2) * 9, 0, 1), near = Math.exp(-ds * 4.5);
            var cc = mix3(P.cloudDark, P.cloudLit, clamp(lit * 0.6 + near * 0.5 + t * 0.15 - 0.1, 0, 1));
            var edge = cov * (1 - cov) * 4 * near;      // thin edges near the sun glow
            cc[0] += P.glow[0] * edge * 0.6; cc[1] += P.glow[1] * edge * 0.6; cc[2] += P.glow[2] * edge * 0.6;
            var a = cov * (0.8 - near * 0.25);
            c0 += (cc[0] - c0) * a; c1 += (cc[1] - c1) * a; c2 += (cc[2] - c2) * a;
          }
          var j = (py * lw + px) * 4;
          D[j] = c0; D[j + 1] = c1; D[j + 2] = c2; D[j + 3] = 255;
        }
      }
      lg.putImageData(img, 0, 0);
      g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
      g.drawImage(lo, 0, 0, lw * Q, lh * Q);
      // the sun, a little flattened by the thick air low down
      var sr = 14 * S, sg = g.createRadialGradient(sx0, sy0, 0, sx0, sy0, sr * 1.7);
      sg.addColorStop(0, rgb(P.sunCore)); sg.addColorStop(0.55, rgb(P.sunCore, 0.98)); sg.addColorStop(0.62, rgb(P.glow, 0.75)); sg.addColorStop(1, rgb(P.glow, 0));
      g.save(); g.translate(sx0, sy0); g.scale(1, 0.93); g.translate(-sx0, -sy0);
      g.fillStyle = sg; g.beginPath(); g.arc(sx0, sy0, sr * 1.7, 0, TAU); g.fill(); g.restore();
    }

    /* ── the far country: hills, hedges and a farm, lost in the glare ─ */
    // a line of trees standing on baseY(x): rounded crowns that touch and part
    function treeLine(g, baseY, hMin, hMax, col, presence, seed) {
      var r = seeded(seed), n = Math.ceil(W) + 2, tops = new Float32Array(n), x, xx;
      for (x = 0; x < n; x++) tops[x] = baseY(x) + 1;
      x = -hMax;
      while (x < W + hMax) {
        if (r() > presence) { x += (12 + r() * 70) * S; continue; }
        var cw = hMax * (0.16 + r() * 0.34), ch = hMin + r() * (hMax - hMin), cx = x + cw;
        if (r() < 0.06) { ch *= 1.3; cw *= 0.6; }             // now and then a tall poplar
        for (xx = Math.max(0, Math.floor(cx - cw)); xx <= Math.min(n - 1, Math.ceil(cx + cw)); xx++) {
          var d = (xx - cx) / cw, prof = Math.sqrt(Math.max(0, 1 - d * d));
          var leafy = (noise(xx * 0.32 / S + seed * 13) - 0.5) * 0.24 + (noise(xx * 1.4 / S + seed) - 0.5) * 0.09;
          var h = ch * (0.28 + 0.72 * prof) + leafy * ch * prof;
          tops[xx] = Math.min(tops[xx], baseY(xx) - h);
        }
        x += cw * (0.6 + r() * 1.1);
      }
      g.fillStyle = rgb(col); g.beginPath(); g.moveTo(0, baseY(0) + 3);
      for (x = 0; x < n; x++) g.lineTo(x, tops[x]);
      g.lineTo(n, baseY(n) + 3); g.closePath(); g.fill();
      // backlit leaves: a bright fringe along the tops, strongest under the sun
      g.lineWidth = Math.max(1, 1.3 * S);
      for (x = 0; x < n - 1; x += 24) {
        var near = Math.exp(-Math.abs(x + 12 - SUN.x) / (W * 0.22));
        g.strokeStyle = rgb(P.rim, 0.12 + near * 0.55);
        g.beginPath(); g.moveTo(x, tops[x]);
        for (xx = x + 1; xx <= Math.min(n - 1, x + 24); xx++) g.lineTo(xx, tops[xx]);
        g.stroke();
      }
      return tops;
    }
    function paintCountry(g) {
      var R = Math.max(W, H);
      var ranges = [
        { top: 0.09, vary: 0.07, freq: 1.2, seed: 3.3, haze: 0.66 },
        { top: 0.055, vary: 0.045, freq: 2.1, seed: 7.7, haze: 0.48 },
        { top: 0.026, vary: 0.022, freq: 3.3, seed: 12.1, haze: 0.32 }
      ];
      var last = null;
      ranges.forEach(function (rg, idx) {
        var col = mix3(P.land, P.hor, rg.haze);
        var ridge = function (x) { return HZ - HZ * Math.max(0.004, rg.top + rg.vary * (fbm(x / R * rg.freq + rg.seed, rg.seed * 0.7) - 0.45) * 2); };
        g.fillStyle = rgb(col); g.beginPath(); g.moveTo(-2, HZ + 4);
        for (var x = -2; x <= W + 4; x += 3) g.lineTo(x, ridge(x));
        g.lineTo(W + 4, HZ + 4); g.closePath(); g.fill();
        // hedges along the fields on the nearer slopes
        if (idx > 0) treeLine(g, function (x) { return ridge(x) + (idx === 2 ? 3 : 2) * S; }, 2 * S * idx, 5 * S * idx, mix3(P.hedge, P.hor, rg.haze * 0.8), 0.55, 40 + idx);
        last = ridge;
      });
      // a farm at the far end of the field: a barn and a silo
      var fx = W * (W < H ? 0.08 : 0.1), fb = HZ + 3 * S, k = F / 420, col = mix3(P.hedge, P.hor, 0.32);
      var bw = 14 * k, bh = 6 * k, rh = 4.2 * k;
      g.fillStyle = rgb(col); g.beginPath();
      g.moveTo(fx, fb); g.lineTo(fx, fb - bh); g.lineTo(fx + bw * 0.16, fb - bh - rh * 0.7); g.lineTo(fx + bw * 0.5, fb - bh - rh);
      g.lineTo(fx + bw * 0.84, fb - bh - rh * 0.7); g.lineTo(fx + bw, fb - bh); g.lineTo(fx + bw, fb); g.closePath(); g.fill();
      var sxx = fx + bw + 2.5 * k, sw = 4.2 * k, sh = 15 * k;
      g.fillRect(sxx, fb - sh, sw, sh); g.beginPath(); g.arc(sxx + sw / 2, fb - sh, sw / 2, Math.PI, TAU); g.fill();
      g.strokeStyle = rgb(P.rim, 0.45); g.lineWidth = Math.max(0.8, S);
      g.beginPath(); g.moveTo(fx + bw * 0.5, fb - bh - rh); g.lineTo(fx + bw * 0.84, fb - bh - rh * 0.7); g.lineTo(fx + bw, fb - bh); g.stroke();
      g.beginPath(); g.arc(sxx + sw / 2, fb - sh, sw / 2, Math.PI * 1.25, TAU); g.stroke();
      // the tree line at the end of the field
      treeLine(g, function (x) { return HZ + F * HC / 420; }, 10 * k, 16 * k, mix3(P.hedge, P.hor, 0.26), 0.7, 77);
      // air thick with light down at the horizon
      var hz = g.createLinearGradient(0, HZ - HZ * 0.16, 0, HZ + 6);
      hz.addColorStop(0, rgb(P.hor, 0)); hz.addColorStop(1, rgb(P.hor, 0.38));
      g.fillStyle = hz; g.fillRect(0, HZ - HZ * 0.16, W, HZ * 0.16 + 6);
      var sgl = g.createRadialGradient(SUN.x, HZ, 0, SUN.x, HZ, W * 0.45);
      sgl.addColorStop(0, rgb(P.glow, 0.45)); sgl.addColorStop(1, rgb(P.glow, 0));
      g.save(); g.translate(SUN.x, HZ); g.scale(1, 0.25); g.translate(-SUN.x, -HZ);
      g.fillStyle = sgl; g.fillRect(SUN.x - W * 0.45, HZ - W * 0.45, W * 0.9, W * 0.9); g.restore();
    }

    /* ── the standing crop beyond the cut, made once per size ───────── */
    var G_EDGE = 26, FAR_END = 420;
    var bandL = null, bandTop = 0, bandBot = 0, wallTop = 0;
    function buildBand() {
      bandTop = Math.floor(HZ + F * (HC - 0.85) / FAR_END);
      wallTop = HZ + F * (HC - 0.85) / G_EDGE;
      bandBot = Math.ceil(gy2(G_EDGE)) + 2;
      var bh = bandBot - bandTop;
      bandL = canvas(W * DPR, bh * DPR); var g = bandL.getContext('2d');
      // the far crop seen from above, a pixel at a time: rows of heads close by,
      // a haze of gold further off
      var lw = Math.ceil(W), sh = Math.ceil(wallTop - bandTop) + 2, sc = canvas(lw, sh), sg = sc.getContext('2d'), img = sg.createImageData(lw, sh), D = img.data;
      for (var py = 0; py < sh; py++) {
        var y = bandTop + py + 0.5, gz = F * (HC - 0.85) / Math.max(0.3, y - HZ), fp = gz / F;
        var tFar = clamp((gz - G_EDGE) / (FAR_END - G_EDGE), 0, 1), rowFade = 1 - sstep(0.02, 0.08, fp), spFade = 1 - sstep(0.03, 0.12, fp);
        for (var px = 0; px < lw; px++) {
          var gx = (px + 0.5 - W / 2) * fp;
          var n1 = fbm(gx * 0.07, gz * 0.05), n2 = noise2(gx * 1.1, gz * 0.4) * rowFade, sp = hash2(px, py * 7 + 3) * spFade;
          var c = mix3(P.wheatDark, P.wheat, clamp(0.3 + n1 * 0.6 + (n2 - 0.5) * 0.4 * rowFade, 0, 1));
          var glow = Math.exp(-Math.abs(px - SUN.x) / (W * 0.3)) * (0.3 + 0.5 * (1 - py / sh));
          c = mix3(c, P.wheatLit, clamp(glow * 0.7 + (sp > 0.8 ? 0.4 : 0), 0, 1));
          c = mix3(c, P.hor, tFar * 0.6);
          var j = (py * lw + px) * 4; D[j] = c[0]; D[j + 1] = c[1]; D[j + 2] = c[2]; D[j + 3] = 255;
        }
      }
      sg.putImageData(img, 0, 0);
      g.imageSmoothingEnabled = true; g.drawImage(sc, 0, 0, lw * DPR, sh * DPR);
      g.scale(DPR, DPR); g.translate(0, -bandTop);
      // the cut edge: a wall of stalks in their own shade, heads glowing on top
      var wg = g.createLinearGradient(0, wallTop - 2, 0, bandBot);
      wg.addColorStop(0, rgb(P.wheat)); wg.addColorStop(0.3, rgb(mix3(P.wheatDark, P.shade, 0.3))); wg.addColorStop(1, rgb(mix3(P.groundDark, P.shade, 0.45)));
      g.fillStyle = wg; g.fillRect(0, wallTop - 1, W, bandBot - wallTop + 1);
      var r = seeded(91);
      for (var row = 0; row < 8; row++) {
        var gzr = G_EDGE + 1.6 - row * 0.2, k = F / gzr, yb = gy2(gzr), half = W / 2 / k + 1, st = [];
        for (var gx2 = -half; gx2 < half; gx2 += 0.045 * (0.5 + r())) st.push([W / 2 + gx2 * k, 0.85 * (0.88 + r() * 0.24) * k, (r() - 0.5) * 0.3]);
        g.strokeStyle = rgb(mix3(P.stem, P.shade, 0.5 - row * 0.04), 0.9); g.lineWidth = Math.max(0.7, 0.007 * k); g.beginPath();
        st.forEach(function (s) { g.moveTo(s[0], yb); g.lineTo(s[0] + s[2] * s[1] * 0.3, yb - s[1]); });
        g.stroke();
        // each head: a body in its own shade with a lit upper edge
        for (var pass = 0; pass < 2; pass++) {
          g.fillStyle = pass ? rgb(P.wheatLit, 0.9) : rgb(mix3(P.wheat, P.wheatDark, 0.35 - row * 0.03)); g.beginPath();
          for (var i = 0; i < st.length; i++) {
            var s = st[i], x1 = s[0] + s[2] * s[1] * 0.3, y1 = yb - s[1], hl = 0.085 * k, ew = Math.max(0.6, 0.014 * k) * (pass ? 0.5 : 1), a = s[2] * 0.6 - Math.PI / 2;
            var cx = x1 + Math.cos(a) * hl * 0.5, cy = y1 + Math.sin(a) * hl * 0.5 - (pass ? ew * 0.7 : 0);
            g.moveTo(cx + Math.cos(a) * hl * 0.5, cy + Math.sin(a) * hl * 0.5); g.ellipse(cx, cy, hl * 0.5, ew, a, 0, TAU);
          }
          g.fill();
        }
        if (row > 4) {
          g.strokeStyle = rgb(P.wheatLit, 0.45); g.lineWidth = 0.6; g.beginPath();
          for (i = 0; i < st.length; i += 2) { s = st[i]; x1 = s[0] + s[2] * s[1] * 0.3; y1 = yb - s[1] - 0.08 * k; g.moveTo(x1, y1); g.lineTo(x1 + s[2] * 5, y1 - 0.07 * k); }
          g.stroke();
        }
      }
    }
    // the crop sways from the top: the far surface barely, the cut edge a little
    var sheenC = null, sheenG = null, sheenI = null;
    function drawBand(g, t) {
      var bh = bandBot - bandTop, split = Math.max(1, Math.floor(wallTop - bandTop - 3));
      g.drawImage(bandL, 0, 0, bandL.width, split * DPR, 0, bandTop, W, split);
      var w0 = wind(0, G_EDGE, t);
      for (var y = split; y < bh; y += 2) {
        var hgt = clamp((bandBot - 2 - (bandTop + y)) / Math.max(1, bandBot - wallTop), 0, 1);
        var off = (w0 - 0.35) * hgt * hgt * 3.5 * S;
        g.drawImage(bandL, 0, y * DPR, bandL.width, Math.min(2, bh - y) * DPR, off, bandTop + y, W, Math.min(2, bh - y));
      }
      // gusts show as waves of light running over the heads
      var sw = Math.ceil(W / 8), shh = Math.max(2, Math.ceil(bh / 3));
      if (!sheenC || sheenC.width !== sw || sheenC.height !== shh) { sheenC = canvas(sw, shh); sheenG = sheenC.getContext('2d'); sheenI = sheenG.createImageData(sw, shh); }
      var D = sheenI.data;
      for (var py = 0; py < shh; py++) {
        var yy = bandTop + py * 3 + 1.5, gz = yy < wallTop ? F * (HC - 0.85) / Math.max(0.3, yy - HZ) : G_EDGE + 0.4;
        var amp = yy < wallTop ? 1 : 0.6;
        for (var px = 0; px < sw; px++) {
          var gx = (px * 8 + 4 - W / 2) * gz / F, v = 128 + (wind(gx, gz, t) - 0.5) * 150 * amp;
          var j = (py * sw + px) * 4; D[j] = D[j + 1] = D[j + 2] = v; D[j + 3] = 255;
        }
      }
      sheenG.putImageData(sheenI, 0, 0);
      g.save(); g.globalCompositeOperation = 'soft-light'; g.globalAlpha = 0.85;
      g.drawImage(sheenC, 0, bandTop, W, shh * 3); g.restore();
    }

    /* ── the stubble field, made once per size ──────────────────────── */
    var groundL = null, groundTop = 0;
    function buildGround() {
      groundTop = Math.floor(gy2(G_EDGE)) - 2;
      var gh = H - groundTop;
      groundL = canvas(W * DPR, gh * DPR); var g = groundL.getContext('2d');
      var Q = 2, lw = Math.ceil(W / Q), lh = Math.ceil(gh / Q), lo = canvas(lw, lh), lg = lo.getContext('2d'), img = lg.createImageData(lw, lh), D = img.data;
      var ca = Math.cos(0.28), sa = Math.sin(0.28);     // the harvester's passes run at a slant
      for (var py = 0; py < lh; py++) {
        var y = groundTop + py * Q + Q / 2, gz = gzOf(y), fp = gz / F * Q;
        var rowFade = 1 - sstep(0.025, 0.07, fp), fineFade = 1 - sstep(0.04, 0.15, fp);
        for (var px = 0; px < lw; px++) {
          var x = px * Q + Q / 2, gx = (x - W / 2) * gz / F;
          var u = gx * ca - gz * sa, w2 = gx * sa + gz * ca, pass = ((u % 6.5) + 6.5) % 6.5;
          var windrow = sstep(1, 0, Math.abs(pass - 5.1) / 0.9) * (0.55 + 0.45 * noise2(w2 * 0.7, u * 0.7));
          var track = sstep(1, 0, Math.abs(pass - 1.7) / 0.22) + sstep(1, 0, Math.abs(pass - 3.4) / 0.22);
          var rows = (0.5 + 0.5 * Math.cos(u * TAU / 0.17)) * rowFade;
          var n1 = fbm(gx * 0.25, gz * 0.25), n2 = noise2(gx * 3.1, gz * 3.1) * fineFade;
          var v = clamp(0.28 + n1 * 0.5 + (n2 - 0.5) * 0.3 * fineFade + rows * 0.12 - track * 0.1, 0, 1);
          var c = mix3(P.groundDark, P.ground, v);
          c = mix3(c, P.straw, clamp(windrow * 0.5 + rows * 0.08, 0, 1));
          var sheen = Math.exp(-Math.abs(x - SUN.x) / (W * 0.4)) * (1 - (y - groundTop) / gh);
          c = mix3(c, P.wheatLit, sheen * 0.32);
          c = mix3(c, P.hor, clamp((gz - 12) / 50, 0, 0.22));
          var j = (py * lw + px) * 4; D[j] = c[0]; D[j + 1] = c[1]; D[j + 2] = c[2]; D[j + 3] = 255;
        }
      }
      lg.putImageData(img, 0, 0);
      g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
      g.drawImage(lo, 0, 0, lw * Q * DPR, lh * Q * DPR);
      g.scale(DPR, DPR); g.translate(0, -groundTop);
      // the standing crop's shade falls towards you over the first few metres
      var y0 = gy2(G_EDGE), y1 = gy2(G_EDGE - 7), sg = g.createLinearGradient(0, y0, 0, y1);
      sg.addColorStop(0, rgb(P.shade, 0.42)); sg.addColorStop(1, rgb(P.shade, 0));
      g.fillStyle = sg; g.fillRect(0, groundTop, W, y1 - groundTop);
      shadows(g);
      stubble(g);
    }
    // cut stalks standing in rows, each with a lit tip and a long thin shadow,
    // and loose straw lying about
    function stubble(g) {
      var r = seeded(73), sl = 1 / Math.tan(SUN.elev), sdx = -SUN.dir[0], sdz = -SUN.dir[2], sdl = Math.hypot(sdx, sdz) || 1;
      sdx /= sdl; sdz /= sdl;
      var yEnd = gy2(19);
      for (var y = H + 3; y > yEnd; y -= 1) {
        var gz = gzOf(y), k = F / gz, area = W * gz * gz * gz / (F * F * HC);
        var n = Math.round(Math.min(26, area * 240) * (1 - sstep(9, 19, gz) * 0.85));
        if (n <= 0) continue;
        var sh = new Path2D(), st = new Path2D(), tp = new Path2D();
        for (var i = 0; i < n; i++) {
          var x = r() * W, hm = 0.06 + r() * 0.1, hs = hm * k, lean = (r() - 0.5) * 0.5 * hs, yy = y + r();
          var L = hm * sl * 0.6;
          sh.moveTo(x, yy); sh.lineTo(x + sdx * L * k, yy - sdz * L * k * HC / gz);
          st.moveTo(x, yy); st.lineTo(x + lean, yy - hs);
          tp.moveTo(x + lean * 0.75, yy - hs * 0.75); tp.lineTo(x + lean, yy - hs);
        }
        var lw = Math.max(0.5, 0.006 * k);
        g.lineWidth = lw; g.strokeStyle = rgb(P.shade, 0.22); g.stroke(sh);
        g.strokeStyle = rgb(mix3(P.stem, P.groundDark, 0.35), 0.85); g.stroke(st);
        g.strokeStyle = rgb(P.wheatLit, 0.8); g.stroke(tp);
      }
      // loose straw lying flat, mostly along the passes
      var straw = new Path2D(), lit = new Path2D();
      for (var j = 0; j < 2600; j++) {
        var yv = gy2(4.5) - Math.pow(r(), 1.8) * (gy2(4.5) - gy2(22)), gzs = gzOf(yv), ks = F / gzs;
        var xs = r() * W, ang = 1.3 + (r() - 0.5) * 1.2, Ls = (0.08 + r() * 0.2) * ks;
        var dx = Math.cos(ang) * Ls, dy = -Math.sin(ang) * Ls * HC / gzs;
        var pth = r() < 0.4 ? lit : straw; pth.moveTo(xs, yv); pth.lineTo(xs + dx, yv + dy);
      }
      g.lineWidth = Math.max(0.6, 1.1 * S); g.strokeStyle = rgb(P.straw, 0.55); g.stroke(straw);
      g.strokeStyle = rgb(P.wheatLit, 0.7); g.stroke(lit);
    }

    /* ── what stands in the field: bales, a fence, the scarecrow, an oak ── */
    var bales = [], posts = [], scare = null, tree = null, perches = [];
    function X(frac, gz) { return gxOf(W * frac, gz); }
    function layout() {
      var portrait = H > W, r = seeded(5);
      scare = portrait ? { gx: X(0.27, 10.5), gz: 10.5, shake: 0 } : { gx: X(0.25, 11.5), gz: 11.5, shake: 0 };
      var BL = portrait
        ? [[0.8, 14, 0.5], [0.52, 23, -0.2]]
        : [[0.6, 14, 0.55], [0.8, 18.5, -0.35], [0.43, 22.5, 0.15], [0.07, 18, 1.1], [0.95, 12.2, 0.75]];
      bales = BL.map(function (b) { return { gx: X(b[0], b[1]), gz: b[1], ang: b[2], R: 0.75, w: 1.2 }; });
      posts = [];
      var ax = X(portrait ? -0.3 : -0.14, 6), bx = X(portrait ? 0.24 : 0.34, 90);
      for (var gz = 6; gz < 90; gz += 3.2) {
        var t = (gz - 6) / 84;
        posts.push({ gx: ax + (bx - ax) * t + (r() - 0.5) * 0.15, gz: gz, h: 1.12 + (r() - 0.5) * 0.16, lean: (r() - 0.5) * 0.09 });
      }
      tree = portrait ? { gx: X(0.78, 62), gz: 62, h: 9 } : { gx: X(0.84, 52), gz: 52, h: 10 };
      perches = [];
      posts.forEach(function (p) { if (p.gz < 40 && Math.abs(proj(p.gx, 0, p.gz)[0] - W / 2) < W * 0.48) perches.push({ gx: p.gx + p.lean * p.h, gy: p.h, gz: p.gz, kind: 'post', baseZ: p.gz }); });
      bales.forEach(function (b) {
        var a = [Math.cos(b.ang), Math.sin(b.ang)];
        [-0.28, 0.28].forEach(function (s) { perches.push({ gx: b.gx + a[0] * s, gy: 1.5, gz: b.gz + a[1] * s, kind: 'bale', baseZ: b.gz }); });
      });
      perches.push({ gx: scare.gx, gy: 1.925, gz: scare.gz, kind: 'scare', baseZ: scare.gz });
      perches.push({ gx: scare.gx - 0.68, gy: 1.5, gz: scare.gz, kind: 'scare', baseZ: scare.gz });
      perches.push({ gx: scare.gx + 0.68, gy: 1.52, gz: scare.gz, kind: 'scare', baseZ: scare.gz });
      perches = perches.filter(function (p) { var s = proj(p.gx, p.gy, p.gz); return s[0] > 10 && s[0] < W - 10; });
    }
    function groundSpot(nearX, nearZ) {
      for (var tries = 0; tries < 30; tries++) {
        var gz = nearZ ? clamp(nearZ + rnd(-1.6, 1.6), 7, 23.5) : rnd(7, 23.5), half = W * 0.44 * gz / F;
        var gx = nearX !== undefined ? clamp(nearX + rnd(-1.8, 1.8), -half, half) : rnd(-half, half), ok = true;
        for (var i = 0; i < bales.length; i++) if (Math.hypot(gx - bales[i].gx, gz - bales[i].gz) < 1.4) ok = false;
        if (Math.hypot(gx - scare.gx, gz - scare.gz) < 0.7) ok = false;
        if (ok) return { gx: gx, gz: gz };
      }
      return { gx: 0, gz: 15 };
    }
    // the edge of a shape that faces the low sun gets a thin halo of light
    function rimOff(x, y, px) { var dx = SUN.x - x, dy = SUN.y - y, d = Math.hypot(dx, dy) || 1; return [dx / d * px, dy / d * px]; }
    function hull(pts) {
      pts = pts.slice().sort(function (a, b) { return a[0] - b[0] || a[1] - b[1]; });
      var cr = function (o, a, b) { return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]); }, lo = [], up = [], i;
      for (i = 0; i < pts.length; i++) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], pts[i]) <= 0) lo.pop(); lo.push(pts[i]); }
      for (i = pts.length - 1; i >= 0; i--) { while (up.length >= 2 && cr(up[up.length - 2], up[up.length - 1], pts[i]) <= 0) up.pop(); up.push(pts[i]); }
      up.pop(); lo.pop(); return lo.concat(up);
    }
    function poly(g, pts) { g.beginPath(); for (var i = 0; i < pts.length; i++) i ? g.lineTo(pts[i][0], pts[i][1]) : g.moveTo(pts[i][0], pts[i][1]); g.closePath(); }
    function shadowPt(x, y, z) { var t = y / SUN.dir[1]; return proj(x - SUN.dir[0] * t, 0, Math.max(2.2, z - SUN.dir[2] * t)); }

    /* round bales, each painted once into its own picture */
    function makeBale(b) {
      b.a = [Math.cos(b.ang), 0, Math.sin(b.ang)]; b.n = [-Math.sin(b.ang), 0, Math.cos(b.ang)];
      var r = seeded(Math.round(b.gz * 100 + b.ang * 10)), k = F / b.gz;
      var P3 = function (s, th, rad) { var c = Math.cos(th); return [b.gx + b.a[0] * s + rad * c * b.n[0], b.R + rad * Math.sin(th), b.gz + b.a[2] * s + rad * c * b.n[2]]; };
      var S2 = function (p) { return proj(p[0], p[1], p[2]); };
      var pts = [], fe = 1, i;
      for (var e = -1; e <= 1; e += 2) for (i = 0; i < 48; i++) pts.push(S2(P3(e * b.w / 2, i / 48 * TAU, b.R)));
      var fc = P3(b.w / 2, 0, 0); if ((0 - fc[0]) * b.a[0] + (0 - fc[2]) * b.a[2] < 0) fe = -1;      // which end faces you
      var hl = hull(pts), mnx = 1e9, mny = 1e9, mxx = -1e9, mxy = -1e9;
      hl.forEach(function (p) { mnx = Math.min(mnx, p[0]); mny = Math.min(mny, p[1]); mxx = Math.max(mxx, p[0]); mxy = Math.max(mxy, p[1]); });
      var pad = 8 * S; mnx -= pad; mny -= pad; mxx += pad; mxy += pad;
      var cw = mxx - mnx, ch = mxy - mny, c = canvas(cw * DPR, ch * DPR), g = c.getContext('2d');
      g.scale(DPR, DPR); g.translate(-mnx, -mny);
      var ro = rimOff((mnx + mxx) / 2, (mny + mxy) / 2, 1.6 * S);
      g.save(); g.translate(ro[0], ro[1]); poly(g, hl); g.fillStyle = rgb(P.rim, 0.75); g.fill(); g.restore();
      // the rolled side, in its own shade but lit along the top
      var top = S2(P3(0, Math.PI / 2, b.R)), bot = S2(P3(0, -Math.PI / 2, b.R)), sg = g.createLinearGradient(0, top[1], 0, bot[1]);
      sg.addColorStop(0, rgb(mix3(P.bale, P.wheatLit, 0.3))); sg.addColorStop(0.35, rgb(P.bale)); sg.addColorStop(1, rgb(P.baleDark));
      poly(g, hl); g.fillStyle = sg; g.fill();
      g.save(); poly(g, hl); g.clip();
      g.lineWidth = Math.max(0.6, 0.012 * k); g.lineCap = 'round';
      var lit = new Path2D(), dark = new Path2D(), mid = new Path2D();
      for (i = 0; i < 1100; i++) {
        var th = r() * TAU, s = (r() - 0.5) * b.w, m = [Math.cos(th) * b.n[0], Math.sin(th), Math.cos(th) * b.n[2]], p = P3(s, th, b.R);
        if (m[0] * (0 - p[0]) + m[1] * (HC - p[1]) + m[2] * (0 - p[2]) < 0) continue;
        var q = P3(s + (r() - 0.5) * 0.05, th + 0.08 + r() * 0.16, b.R), a1 = S2(p), a2 = S2(q);
        var lt = m[0] * SUN.dir[0] + m[1] * SUN.dir[1] + m[2] * SUN.dir[2];
        var pth = lt > 0.15 ? lit : (r() < 0.5 ? dark : mid);
        pth.moveTo(a1[0], a1[1]); pth.lineTo(a2[0], a2[1]);
      }
      g.strokeStyle = rgb(P.baleDark, 0.55); g.stroke(dark);
      g.strokeStyle = rgb(mix3(P.bale, P.straw, 0.4), 0.5); g.stroke(mid);
      g.strokeStyle = rgb(P.wheatLit, 0.7); g.stroke(lit);
      g.restore();
      // the end that faces you: the roll's spiral, in shade
      var face = []; for (i = 0; i < 48; i++) face.push(S2(P3(fe * b.w / 2, i / 48 * TAU, b.R)));
      poly(g, face); g.fillStyle = rgb(mix3(P.baleDark, P.bale, 0.4)); g.fill();
      g.save(); poly(g, face); g.clip();
      for (var ring = 1; ring < 18; ring++) {
        var rad = b.R * ring / 18;
        g.beginPath();
        for (i = 0; i <= 40; i++) { var th2 = i / 40 * TAU, wob = (noise(i * 0.7 + ring * 3.1) - 0.5) * 0.035, sp = S2(P3(fe * b.w / 2, th2, rad + wob)); i ? g.lineTo(sp[0], sp[1]) : g.moveTo(sp[0], sp[1]); }
        g.lineWidth = Math.max(0.6, 0.016 * k); g.strokeStyle = ring % 2 ? rgb(P.baleDark, 0.5) : rgb(mix3(P.bale, P.straw, 0.3), 0.45); g.stroke();
      }
      var cg = S2(P3(fe * b.w / 2, 0, 0)), core = g.createRadialGradient(cg[0], cg[1], 0, cg[0], cg[1], b.R * 0.4 * k);
      core.addColorStop(0, rgb(P.baleDark, 0.55)); core.addColorStop(1, rgb(P.baleDark, 0));
      g.fillStyle = core; g.fillRect(cg[0] - k, cg[1] - k, 2 * k, 2 * k);
      g.restore();
      g.lineWidth = Math.max(0.8, 0.02 * k); g.strokeStyle = rgb(P.rim, 0.55); g.beginPath();
      for (i = 6; i <= 18; i++) { var e2 = S2(P3(fe * b.w / 2, i / 24 * TAU * 0.5 + Math.PI * 0.25, b.R)); i > 6 ? g.lineTo(e2[0], e2[1]) : g.moveTo(e2[0], e2[1]); }
      g.stroke();
      // loose wisps on top catching the light
      g.strokeStyle = rgb(P.wheatLit, 0.8); g.lineWidth = Math.max(0.5, 0.008 * k); g.beginPath();
      for (i = 0; i < 40; i++) {
        var tw = P3((r() - 0.5) * b.w, Math.PI * (0.25 + r() * 0.5), b.R), tp = S2(tw), ln = (0.04 + r() * 0.08) * k, an = -Math.PI / 2 + (r() - 0.5) * 1.6;
        g.moveTo(tp[0], tp[1]); g.quadraticCurveTo(tp[0] + Math.cos(an) * ln * 0.5, tp[1] + Math.sin(an) * ln * 0.6, tp[0] + Math.cos(an) * ln, tp[1] + Math.sin(an) * ln * 0.5);
      }
      g.stroke();
      b.img = c; b.ox = mnx; b.oy = mny; b.cw = cw; b.ch = ch;
    }

    /* fence posts with sagging wire, drawn as they come */
    function drawPost(g, i) {
      var p = posts[i], nx = posts[i + 1], a = proj(p.gx, 0, p.gz), tp = proj(p.gx + p.lean * p.h, p.h, p.gz), k = a[2], w = Math.max(1.2, 0.11 * k);
      if (nx) {
        [0.42, 0.74, 1.02].forEach(function (hw) {
          var s0 = proj(p.gx + p.lean * hw, hw, p.gz), s1 = proj(nx.gx + nx.lean * hw, hw, nx.gz), md = proj((p.gx + nx.gx) / 2, hw - 0.07, (p.gz + nx.gz) / 2);
          var cx = 2 * md[0] - (s0[0] + s1[0]) / 2, cy = 2 * md[1] - (s0[1] + s1[1]) / 2;
          g.beginPath(); g.moveTo(s0[0], s0[1]); g.quadraticCurveTo(cx, cy, s1[0], s1[1]);
          g.lineWidth = Math.max(0.6, 0.008 * k); g.strokeStyle = 'rgba(28,20,16,0.75)'; g.stroke();
          g.lineWidth = Math.max(0.4, 0.004 * k); g.strokeStyle = rgb(P.rim, 0.4); g.stroke();
        });
      }
      var ro = rimOff(tp[0], tp[1], Math.max(0.8, 0.012 * k));
      var q = [[a[0] - w / 2, a[1]], [tp[0] - w / 2, tp[1]], [tp[0] + w / 2, tp[1] - w * 0.15], [a[0] + w / 2, a[1]]];
      g.save(); g.translate(ro[0], ro[1]); poly(g, q); g.fillStyle = rgb(P.rim, 0.7); g.fill(); g.restore();
      poly(g, q); g.fillStyle = rgb(P.wood); g.fill();
      g.strokeStyle = 'rgba(0,0,0,0.25)'; g.lineWidth = Math.max(0.5, w * 0.12); g.beginPath();
      g.moveTo(a[0] + w * 0.1, a[1] - (a[1] - tp[1]) * 0.1); g.lineTo(tp[0] + w * 0.05, tp[1] + (a[1] - tp[1]) * 0.15); g.stroke();
    }

    /* the old oak, bare now, where the crows like to sit */
    function paintTree(g) {
      var k = F / tree.gz, bx = W / 2 + tree.gx * k, by = gy2(tree.gz), r = seeded(41), segs = [], perchPts = [];
      // a gnarled limb in a few kinked pieces, levelling off as it reaches out
      function limb(x, y, ang, len, wd, d) {
        var n = d > 3 ? 4 : 2, px = x, py = y, a = ang;
        for (var i = 0; i < n; i++) {
          a += (r() - 0.5) * (d > 4 ? 0.36 : 0.6);
          if (d < 6) a += (a > -Math.PI / 2 ? 1 : -1) * 0.045 * (6 - d) / 2;
          var nx = px + Math.cos(a) * len / n, ny = py + Math.sin(a) * len / n;
          segs.push([px, py, nx, ny, wd * (1 - 0.28 * i / n), wd * (1 - 0.28 * (i + 1) / n)]);
          px = nx; py = ny;
        }
        if (d >= 2 && d <= 4 && Math.abs(Math.sin(a)) < 0.7 && wd > 1.4 && r() < 0.7) perchPts.push([px, py]);
        if (d === 0) {
          // a last spray of twigs
          for (var tw = 0; tw < 3; tw++) { var ta = a + (r() - 0.5) * 1.4, tl = len * (0.4 + r() * 0.4); segs.push([px, py, px + Math.cos(ta) * tl, py + Math.sin(ta) * tl, wd * 0.5, wd * 0.3]); }
          return;
        }
        var spread = 0.45 + r() * 0.35;
        limb(px, py, a - spread * (0.6 + r() * 0.6), len * (0.66 + r() * 0.14), wd * (0.6 + r() * 0.1), d - 1);
        limb(px, py, a + spread * (0.6 + r() * 0.6), len * (0.66 + r() * 0.14), wd * (0.6 + r() * 0.1), d - 1);
        if (d > 3 && r() < 0.35) limb(px, py, a + (r() - 0.5) * 0.4, len * 0.55, wd * 0.5, d - 2);
      }
      // a short heavy trunk, then four great limbs reaching wide
      var th = tree.h * k, tx = bx + (r() - 0.5) * 0.1 * th, ty = by - th * 0.34;
      segs.push([bx, by + 0.5 * k, (bx + tx) / 2 + 0.03 * th, (by + ty) / 2, 1.25 * k, 1.05 * k]);
      segs.push([(bx + tx) / 2 + 0.03 * th, (by + ty) / 2, tx, ty, 1.05 * k, 0.9 * k]);
      [-0.95, -0.4, 0.3, 0.85].forEach(function (o) { limb(tx, ty, -Math.PI / 2 + o + (r() - 0.5) * 0.15, th * (0.32 + r() * 0.08), 0.5 * k, 6); });
      var col = mix3(P.tree, P.hor, 0.16), ro = rimOff(bx, by - th * 0.6, Math.max(0.8, 1.1 * S));
      g.lineCap = 'round'; g.lineJoin = 'round';
      function strokeAll(colr, minW) { g.strokeStyle = colr; segs.forEach(function (s) { if (s[4] < minW) return; g.lineWidth = (s[4] + s[5]) / 2; g.beginPath(); g.moveTo(s[0], s[1]); g.lineTo(s[2], s[3]); g.stroke(); }); }
      g.save(); g.translate(ro[0], ro[1]); strokeAll(rgb(P.rim, 0.5), 1.4); g.restore();
      strokeAll(rgb(col), 1.4);
      // twigs too fine to stroke one by one, fading with their thickness
      [[0.7, 1.4, 0.9], [0.35, 0.7, 0.65], [0, 0.35, 0.4]].forEach(function (band) {
        var p2 = new Path2D();
        segs.forEach(function (s) { if (s[4] >= band[0] && s[4] < band[1]) { p2.moveTo(s[0], s[1]); p2.lineTo(s[2], s[3]); } });
        g.lineWidth = Math.max(0.5, band[1] * 0.85); g.strokeStyle = rgb(mix3(col, P.hor, 0.1), band[2]); g.stroke(p2);
      });
      perchPts.forEach(function (p) { perches.push({ gx: gxOf(p[0], tree.gz), gy: HC - (p[1] - HZ) / k, gz: tree.gz, kind: 'tree', baseZ: tree.gz }); });
    }



    /* ── the scarecrow: an old coat on a cross, a sack head, a battered hat ── */
    // the coat's outline in metres (y up), its tattered hem lifting with the wind
    function coatOutline(t, w) {
      var pts = [[-0.12, 1.575], [-0.3, 1.55], [-0.42, 1.525], [-0.55, 1.5], [-0.66, 1.515], [-0.69, 1.44], [-0.66, 1.355], [-0.53, 1.345], [-0.42, 1.3], [-0.41, 1.15], [-0.38, 0.95], [-0.36, 0.8]];
      for (var i = 0; i <= 8; i++) {
        var u = i / 8, x = lerp(-0.34, 0.35, u), yb = i % 2 ? 0.63 + (i % 3) * 0.03 : 0.75;
        var fl = (Math.sin(t * 3.1 + i * 1.7) * 0.025 + Math.sin(t * 5.3 + i) * 0.012) * (0.4 + w) + w * 0.04;
        pts.push([x + fl * (0.8 - yb) * 4, yb + Math.abs(fl) * 0.5]);
      }
      pts.push([0.36, 0.8], [0.39, 0.96], [0.41, 1.15], [0.42, 1.31], [0.53, 1.355], [0.66, 1.37], [0.69, 1.45], [0.66, 1.535], [0.55, 1.515], [0.42, 1.535], [0.3, 1.555], [0.12, 1.575]);
      return pts;
    }
    function hatPath(g) {
      // a wide felt brim gone floppy at the ends, and a dented crown
      g.moveTo(-0.31, 1.745); g.quadraticCurveTo(-0.16, 1.8, 0.0, 1.805); g.quadraticCurveTo(0.18, 1.81, 0.32, 1.765);
      g.lineTo(0.31, 1.75); g.quadraticCurveTo(0.15, 1.785, 0.0, 1.783); g.quadraticCurveTo(-0.17, 1.78, -0.3, 1.725); g.closePath();
      g.moveTo(-0.13, 1.785); g.bezierCurveTo(-0.145, 1.88, -0.085, 1.94, 0.0, 1.922); g.bezierCurveTo(0.07, 1.945, 0.135, 1.9, 0.138, 1.79); g.closePath();
    }
    function makeStraw() {
      var r = seeded(29), out = [];
      function tuft(x, y, n, dirx, diry, len) {
        for (var i = 0; i < n; i++) out.push([x + (r() - 0.5) * 0.03, y + (r() - 0.5) * 0.1, dirx * (0.6 + r() * 0.8) * len + (r() - 0.5) * 0.04, diry * len + (r() - 0.5) * 0.08, r()]);
      }
      tuft(-0.64, 1.44, 16, -1, -0.35, 0.11); tuft(0.64, 1.45, 16, 1, -0.3, 0.11);
      tuft(0, 1.53, 12, 0, 0.4, 0.07); tuft(-0.2, 0.7, 7, 0.1, -1, 0.09); tuft(0.18, 0.68, 7, -0.1, -1, 0.09);
      tuft(-0.1, 1.76, 6, -1, -0.6, 0.06); tuft(0.12, 1.77, 6, 1, -0.6, 0.06);
      return out;
    }
    var straw = [];
    function drawScarecrow(g, t) {
      var s = scare, b = proj(s.gx, 0, s.gz), k = b[2], w = clamp(wind(s.gx, s.gz, t), 0, 1.4);
      var sway = (w - 0.4) * 0.02 + s.shake * 0.08 * Math.sin(t * 24);
      var ro = rimOff(b[0], b[1] - 1.5 * k, 1.6 * S), coat = coatOutline(t, w);
      var coatC = P.mist ? [70, 70, 80] : [44, 38, 42], sack = mix3([150, 116, 74], P.shade, 0.35), hat = mix3([46, 36, 30], P.shade, 0.2), wood = P.wood, rag = mix3([150, 46, 36], P.shade, 0.3);
      g.save(); g.translate(b[0], b[1]); g.scale(k, -k); g.rotate(sway);
      g.lineJoin = 'round'; g.lineCap = 'round';
      function ribbons(col) {
        [[-0.5, 1.45], [0.47, 1.47]].forEach(function (a, j) {
          g.beginPath(); g.moveTo(a[0], a[1]);
          for (var i = 1; i <= 6; i++) g.lineTo(a[0] + i * 0.045 * (0.3 + w) * -1 + Math.sin(t * 7 - i * 0.9 + j * 2) * 0.02 * i / 6 * (0.5 + w), a[1] - i * 0.05 * (1 - 0.55 * Math.min(1, w)));
          g.lineWidth = 0.032; g.strokeStyle = col; g.stroke();
        });
      }
      function pieces(rim) {
        var c = function (v) { return rim ? rgb(P.rim, 0.72) : rgb(v); };
        g.fillStyle = c(wood); g.fillRect(-0.04, 0, 0.08, 1.84);
        g.save(); g.translate(0, 1.47); g.rotate(0.02); g.fillRect(-0.74, -0.03, 1.48, 0.06); g.restore();
        ribbons(c(rag));
        poly(g, coat); g.fillStyle = c(coatC); g.fill();
        g.beginPath(); g.ellipse(0, 1.67, 0.125, 0.14, 0, 0, TAU); g.fillStyle = c(sack); g.fill();
        g.beginPath(); hatPath(g); g.fillStyle = c(hat); g.fill();
      }
      g.save(); g.translate(ro[0] / k, -ro[1] / k); pieces(true); g.restore();
      pieces(false);
      // a patch, folds and buttons on the coat
      g.save(); poly(g, coat); g.clip();
      g.fillStyle = rgb(mix3(coatC, [126, 92, 60], 0.45)); g.save(); g.translate(0.15, 1.06); g.rotate(-0.1); g.fillRect(-0.065, -0.07, 0.13, 0.14); g.restore();
      g.strokeStyle = 'rgba(0,0,0,0.3)'; g.lineWidth = 0.014;
      g.beginPath(); g.moveTo(-0.16, 1.5); g.quadraticCurveTo(-0.2, 1.1, -0.17, 0.7); g.moveTo(0.11, 1.48); g.quadraticCurveTo(0.16, 1.1, 0.15, 0.72); g.moveTo(-0.5, 1.5); g.lineTo(-0.52, 1.38); g.stroke();
      g.beginPath(); g.moveTo(-0.11, 1.57); g.lineTo(0.01, 1.3); g.lineTo(0.12, 1.57); g.strokeStyle = 'rgba(0,0,0,0.4)'; g.lineWidth = 0.018; g.stroke();
      g.strokeStyle = 'rgba(0,0,0,0.35)'; g.lineWidth = 0.01; g.beginPath(); g.moveTo(-0.3, 0.98); g.lineTo(-0.14, 0.97); g.lineTo(-0.15, 0.9); g.stroke();
      g.fillStyle = 'rgba(10,8,8,0.6)'; [1.38, 1.22, 1.06].forEach(function (y) { g.beginPath(); g.arc(0.02, y, 0.012, 0, TAU); g.fill(); });
      g.strokeStyle = rgb(P.rim, 0.35); g.lineWidth = 0.012; g.beginPath(); g.moveTo(-0.62, 1.51); g.lineTo(-0.36, 1.52); g.lineTo(-0.1, 1.56); g.moveTo(0.1, 1.56); g.lineTo(0.36, 1.53); g.lineTo(0.63, 1.53); g.stroke();
      g.restore();
      // straw at the cuffs, the collar and the hem, glowing where the sun comes through
      g.lineWidth = 0.008;
      for (var pass = 0; pass < 2; pass++) {
        g.strokeStyle = pass ? rgb(P.wheatLit, 0.85) : rgb(P.straw, 0.8); g.beginPath();
        for (var i = 0; i < straw.length; i++) {
          var st = straw[i]; if ((st[4] > 0.55) !== !!pass) continue;
          var fx = st[2] - w * 0.03 * (st[3] < 0 ? 1 : 0.5) + Math.sin(t * 6 + i) * 0.006 * (0.5 + w);
          g.moveTo(st[0], st[1]); g.quadraticCurveTo(st[0] + fx * 0.5, st[1] + st[3] * 0.6, st[0] + fx, st[1] + st[3]);
        }
        g.stroke();
      }
      // the sack face: a twine at the neck, stitched eyes and mouth
      g.strokeStyle = 'rgba(30,20,12,0.55)'; g.lineWidth = 0.01; g.beginPath();
      g.moveTo(-0.07, 1.545); g.lineTo(0.07, 1.545);
      [[-0.045, 1.69], [0.045, 1.69]].forEach(function (e) { g.moveTo(e[0] - 0.016, e[1] - 0.016); g.lineTo(e[0] + 0.016, e[1] + 0.016); g.moveTo(e[0] - 0.016, e[1] + 0.016); g.lineTo(e[0] + 0.016, e[1] - 0.016); });
      g.moveTo(-0.05, 1.62); g.quadraticCurveTo(0, 1.6, 0.05, 1.62);
      for (var m = -0.04; m <= 0.041; m += 0.02) { g.moveTo(m, 1.6); g.lineTo(m, 1.63); }
      g.stroke();
      g.strokeStyle = rgb(P.rim, 0.45); g.lineWidth = 0.012; g.beginPath(); g.moveTo(-0.3, 1.745); g.quadraticCurveTo(-0.16, 1.8, 0, 1.805); g.quadraticCurveTo(0.18, 1.81, 0.32, 1.765); g.stroke();
      g.beginPath(); g.moveTo(-0.13, 1.8); g.bezierCurveTo(-0.14, 1.88, -0.085, 1.94, 0, 1.922); g.stroke();
      g.fillStyle = 'rgba(0,0,0,0.35)'; g.fillRect(-0.132, 1.79, 0.268, 0.032);
      g.restore();
    }
    // the scarecrow's hit area on screen, for a tap
    function onScarecrow(x, y) {
      var b = proj(scare.gx, 0, scare.gz), k = b[2];
      return x > b[0] - 0.75 * k && x < b[0] + 0.75 * k && y < b[1] && y > b[1] - 2.05 * k;
    }

    /* ── long shadows, laid down on the stubble once ─────────────────── */
    function shadows(g) {
      g.save(); g.lineCap = 'round'; g.lineJoin = 'round';
      var col = rgb(P.shade, 0.36);
      g.fillStyle = col; g.strokeStyle = col;
      bales.forEach(function (b) {
        var a = [Math.cos(b.ang), 0, Math.sin(b.ang)], n = [-Math.sin(b.ang), 0, Math.cos(b.ang)], pts = [];
        for (var i = 0; i < 32; i++) for (var e = -1; e <= 1; e += 2) {
          var th = i / 32 * TAU, px = b.gx + a[0] * e * b.w / 2 + b.R * Math.cos(th) * n[0], py = b.R + b.R * Math.sin(th), pz = b.gz + a[2] * e * b.w / 2 + b.R * Math.cos(th) * n[2];
          var sp = shadowPt(px, py, pz); pts.push([sp[0], sp[1]]);
        }
        g.fillStyle = col; poly(g, hull(pts)); g.fill();
        var c = proj(b.gx, 0, b.gz), k = c[2];
        g.fillStyle = rgb(P.shade, 0.5); g.beginPath(); g.ellipse(c[0], c[1], (b.w * 0.45 + 0.35) * k, 0.1 * k, 0, 0, TAU); g.fill();
      });
      posts.forEach(function (p) {
        if (p.gz >= G_EDGE) return;
        var a = proj(p.gx, 0, p.gz), e = shadowPt(p.gx + p.lean * p.h, p.h, p.gz);
        g.lineWidth = Math.max(1, 0.1 * a[2]); g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(e[0], e[1]); g.stroke();
      });
      // the scarecrow's own shape, stretched out towards you
      var s = scare, L = function (lx, ly) { var q = shadowPt(s.gx + lx, ly, s.gz); return [q[0], q[1]]; };
      var km = proj(s.gx, 0, s.gz - 3)[2];
      g.lineWidth = 0.08 * km; g.beginPath(); var p0 = L(0, 0), p1 = L(0, 1.84); g.moveTo(p0[0], p0[1]); g.lineTo(p1[0], p1[1]); g.stroke();
      g.lineWidth = 0.06 * km; g.beginPath(); p0 = L(-0.74, 1.46); p1 = L(0.74, 1.49); g.moveTo(p0[0], p0[1]); g.lineTo(p1[0], p1[1]); g.stroke();
      poly(g, coatOutline(0, 0.4).map(function (p) { return L(p[0], p[1]); })); g.fill();
      var head = []; for (var i = 0; i < 14; i++) head.push(L(Math.cos(i / 14 * TAU) * 0.125, 1.67 + Math.sin(i / 14 * TAU) * 0.14)); poly(g, head); g.fill();
      poly(g, [L(-0.31, 1.745), L(0, 1.805), L(0.32, 1.765), L(0.31, 1.75), L(0, 1.783), L(-0.3, 1.725)]); g.fill();
      poly(g, [L(-0.13, 1.785), L(-0.11, 1.9), L(0, 1.922), L(0.12, 1.9), L(0.138, 1.79)]); g.fill();
      var bs = proj(s.gx, 0, s.gz); g.fillStyle = rgb(P.shade, 0.5); g.beginPath(); g.ellipse(bs[0], bs[1], 0.12 * bs[2], 0.03 * bs[2], 0, 0, TAU); g.fill();
      g.restore();
    }

    /* ── drawing a crow ───────────────────────────────────────────────
       On the ground: a side view in centimetres, feet at the origin, each
       part turning about its own joint. In the air: a light 3D model whose
       wings beat about the body's axis, seen from wherever the bird is. */
    var BLACK = '#100e14', LEG = '#1c1a1f';
    function ell(g, cx, cy, rx, ry, rot) { g.moveTo(cx + Math.cos(rot) * rx, cy + Math.sin(rot) * rx); g.ellipse(cx, cy, rx, ry, rot, 0, TAU); }
    function standBody(g, c) {
      g.beginPath();
      g.save(); g.translate(0, -8.5 + c.bob); g.rotate(c.pitchA); g.translate(0, 8.5);
      ell(g, -0.5, -15.2, 12.6, 7.3, -0.2);
      g.save(); g.translate(-10, -13.4); g.rotate(0.38 + c.tailA);
      g.moveTo(0.5, -2.6); g.lineTo(-14.8, -1.9); g.quadraticCurveTo(-16.6, 0.2, -14.8, 2.3); g.lineTo(0.5, 2.7); g.closePath();
      g.restore();
      g.save(); g.translate(8, -18.5); g.rotate(c.headA); g.translate(-8, 18.5);
      g.moveTo(3.6, -21.6); g.quadraticCurveTo(7.4, -27.2, 11.2, -29.1); g.lineTo(15.6, -22.6); g.quadraticCurveTo(13.6, -16.4, 9.2, -12.2); g.closePath();
      ell(g, 12.6, -24.8, 5.5, 4.7, -0.08);
      if (c.puff > 0.05) ell(g, 13.2, -20.6, 3.2 * c.puff + 0.5, 2.4 * c.puff + 0.5, 0.5);
      g.moveTo(16.4, -27.4); g.quadraticCurveTo(20.6, -27.4, 23.2, -24.5); g.lineTo(17, -24.2); g.closePath();
      g.save(); g.translate(17, -24.2); g.rotate(c.open * 0.55);
      g.moveTo(0, 0); g.lineTo(5.8, 0.15); g.quadraticCurveTo(2.5, 1.3, -0.6, 1.6); g.closePath();
      g.restore();
      g.restore();
      g.restore();
    }
    function standLegs(g, c) {
      g.strokeStyle = LEG; g.lineCap = 'round';
      for (var i = 0; i < 2; i++) {
        var hx = i ? 1.6 : -0.8, fx = c.feet[i * 2], lift = c.feet[i * 2 + 1];
        g.lineWidth = 1.2; g.beginPath(); g.moveTo(hx, -8.4 + c.bob * 0.5); g.lineTo(fx, -lift - 0.4); g.stroke();
        g.lineWidth = 0.75; g.beginPath();
        g.moveTo(fx, -lift); g.lineTo(fx + 3.2, -lift + 0.2); g.moveTo(fx, -lift); g.lineTo(fx + 2.5, -lift - 0.6); g.moveTo(fx, -lift); g.lineTo(fx - 2.3, -lift + 0.1);
        g.stroke();
      }
    }
    // a wing lifted from the side: on landing, folding away, or for a hop
    function openWing(g, c) {
      var th = 1.35 * c.wingOpen, sw = Math.sin(th), fo = 1 - c.wingOpen;
      g.save(); g.translate(0, -8.5 + c.bob); g.rotate(c.pitchA); g.translate(0, 8.5);
      g.beginPath();
      for (var i = 0; i < WING.length; i++) {
        var z = WING[i][1], zz = Math.min(z, 21) + Math.max(0, z - 21) * (1 - fo * 0.6), xx = WING[i][0] - (z > 21 ? (z - 21) * fo * 0.5 : 0);
        var X = 5 + xx * 0.95, Y = -19 - zz * sw;
        i ? g.lineTo(X, Y) : g.moveTo(X, Y);
      }
      g.closePath(); g.restore();
    }
    function drawStanding(g, c, x, y, kc) {
      var sx = c.face * c.fs * kc, ro = rimOff(x, y - 18 * kc, 1.3 * S);
      // a long faint shadow towards you on open ground
      if (c.mode === 'ground') {
        var sp = shadowPt(c.gx, 0.32, c.gz);
        g.fillStyle = rgb(P.shade, 0.3); g.beginPath();
        g.ellipse((x + sp[0]) / 2, (y + sp[1]) / 2 + 1, Math.max(2, Math.hypot(sp[0] - x, sp[1] - y) / 2 + 6 * kc), 5 * kc, Math.atan2(sp[1] - y, sp[0] - x), 0, TAU); g.fill();
      }
      g.save(); g.translate(x, y); g.scale(sx, kc);
      standLegs(g, c);
      g.save(); g.translate(ro[0] / sx, ro[1] / kc); standBody(g, c); g.fillStyle = rgb(P.rim, 0.8); g.fill(); if (c.wingOpen > 0.02) { openWing(g, c); g.fill(); } g.restore();
      standBody(g, c); g.fillStyle = BLACK; g.fill();
      if (c.wingOpen > 0.02) { openWing(g, c); g.fillStyle = '#141119'; g.fill(); }
      // the folded wing, glossed blue-violet along the top
      g.save(); g.translate(0, -8.5 + c.bob); g.rotate(c.pitchA); g.translate(0, 8.5);
      var wg = g.createLinearGradient(0, -21, 0, -10);
      wg.addColorStop(0, '#2b2a40'); wg.addColorStop(0.45, '#17151f'); wg.addColorStop(1, '#0c0b10');
      g.fillStyle = wg; g.beginPath();
      var dr = c.droop * 2.2;
      g.moveTo(7.8, -19.6); g.quadraticCurveTo(-2, -21.6, -12, -16.5 + dr * 0.5); g.lineTo(-19.5, -11.6 + dr); g.lineTo(-18.6, -10.4 + dr);
      g.quadraticCurveTo(-8, -9.2 + dr, 2.5, -11.2 + dr * 0.4); g.quadraticCurveTo(7.6, -13.6, 7.8, -19.6); g.fill();
      g.strokeStyle = 'rgba(90,92,128,0.45)'; g.lineWidth = 0.4; g.beginPath();
      g.moveTo(-5, -14.6); g.lineTo(-18.8, -11.3 + dr); g.moveTo(-3, -12.4 + dr * 0.4); g.lineTo(-17.6, -10.6 + dr); g.moveTo(1, -18.6); g.quadraticCurveTo(-4, -17.2, -9, -15.4); g.stroke();
      // eye, bristles over the bill
      g.save(); g.translate(8, -18.5); g.rotate(c.headA); g.translate(-8, 18.5);
      g.fillStyle = '#21160f'; g.beginPath(); g.arc(14.3, -25.6, 0.95, 0, TAU); g.fill();
      g.fillStyle = 'rgba(255,240,220,0.75)'; g.beginPath(); g.arc(14.6, -25.9, 0.32, 0, TAU); g.fill();
      g.strokeStyle = '#0b0a0e'; g.lineWidth = 0.45; g.beginPath();
      for (var i = 0; i < 4; i++) { g.moveTo(15.4 + i * 0.5, -26.9 + i * 0.1); g.lineTo(17.6 + i * 0.6, -26.2 + i * 0.2); }
      g.stroke();
      g.restore(); g.restore(); g.restore();
    }

    // the wing laid flat, x forward and z out along the span, in centimetres
    var WING = [[6, 2.5], [7.5, 9], [5.5, 16], [3, 21], [1.5, 28], [-0.5, 35], [-1.8, 40.5],
      [-2.4, 44.3], [-3, 45.2], [-3.7, 44.4], [-5.4, 40.6], [-5.8, 44.6], [-6.4, 45.4], [-7.1, 44.6], [-8.8, 40.4],
      [-9.4, 43.6], [-10, 44.4], [-10.7, 43.5], [-12, 39.2], [-12.6, 41.4], [-13.2, 42.2], [-13.9, 41.3], [-14.6, 36.8],
      [-15.2, 38], [-15.8, 38.8], [-16.4, 37.6], [-16.8, 33], [-16.4, 26], [-15.2, 19], [-14.4, 12], [-12.4, 6.5], [-9, 2.5]];
    var TAIL = [[-10, 0.8, -2.4], [-23.6, 0, -5.4], [-25.6, -0.2, -2.9], [-26.1, -0.3, 0], [-25.6, -0.2, 2.9], [-23.6, 0, 5.4], [-10, 0.8, 2.4]];
    function frame3(yaw, pitch, bank) {
      var cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
      var f = [cp * cy, sp, cp * sy], r0 = [sy, 0, -cy], u0 = [-sp * cy, cp, -sp * sy], cb = Math.cos(bank), sb = Math.sin(bank);
      return [f, [u0[0] * cb - r0[0] * sb, u0[1] * cb - r0[1] * sb, u0[2] * cb - r0[2] * sb], [r0[0] * cb + u0[0] * sb, r0[1] * cb + u0[1] * sb, r0[2] * cb + u0[2] * sb]];
    }
    function drawFlying(g, c, x, y, kc) {
      var M = frame3(c.yaw, c.pitch, c.bank), f = M[0], u = M[1], rr = M[2];
      var P2 = function (lx, ly, lz) { return [x + (f[0] * lx + u[0] * ly + rr[0] * lz) * kc, y - (f[1] * lx + u[1] * ly + rr[1] * lz) * kc, f[2] * lx + u[2] * ly + rr[2] * lz]; };
      var th = c.wingA, thH = c.wingA + c.handLag, fold = c.fold, parts = [];
      [-1, 1].forEach(function (side) {
        var pts = [], dep = 0;
        for (var i = 0; i < WING.length; i++) {
          var wx = WING[i][0], z = WING[i][1], zA = Math.min(z, 21), zH = Math.max(0, z - 21) * (1 - fold * 0.5);
          if (z > 21) wx -= (z - 21) * fold * 0.45;
          var q = P2(wx, zA * Math.sin(th) + zH * Math.sin(thH), side * (zA * Math.cos(th) + zH * Math.cos(thH)));
          pts.push(q); dep += q[2];
        }
        parts.push({ d: dep / pts.length, wing: pts });
      });
      var far = parts[0].d > parts[1].d ? parts[0] : parts[1], near = far === parts[0] ? parts[1] : parts[0];
      var tc = Math.cos(c.tailA), ts = Math.sin(c.tailA), tail = TAIL.map(function (p) {
        var dx = p[0] + 10, dy = p[1] - 0.8;
        return P2(-10 + dx * tc + dy * ts, 0.8 - dx * ts + dy * tc, p[2] * c.spread);
      });
      var A = P2(-11, 0.6, 0), B = P2(0, 1, 0), C = P2(9, 1.4, 0), Hd = P2(14.6, 2.3, 0), b0 = P2(17.6, 3.4, 0), b1 = P2(17.6, 0.9, 0), bt = P2(23.6, 1.7 - c.open * 1.2, 0);
      function body(col) {
        g.fillStyle = col; g.strokeStyle = col; g.lineCap = 'round';
        poly(g, tail); g.fill();
        g.lineWidth = 8.8 * kc; g.beginPath(); g.moveTo(A[0], A[1]); g.lineTo(B[0], B[1]); g.stroke();
        g.lineWidth = 10.6 * kc; g.beginPath(); g.moveTo(B[0], B[1]); g.lineTo(C[0], C[1]); g.stroke();
        g.beginPath(); g.arc(Hd[0], Hd[1], 4.5 * kc, 0, TAU); g.fill();
        g.beginPath(); g.moveTo(b0[0], b0[1]); g.lineTo(bt[0], bt[1]); g.lineTo(b1[0], b1[1]); g.closePath(); g.fill();
        if (c.legs > 0.05) {
          g.lineWidth = 1.2 * kc;
          [-1.6, 1.6].forEach(function (lz) {
            var l0 = P2(2, -3.5, lz), l1 = P2(2 + 6 * c.legs, -3.5 - 9 * c.legs, lz * 1.3);
            g.beginPath(); g.moveTo(l0[0], l0[1]); g.lineTo(l1[0], l1[1]); g.stroke();
          });
        }
      }
      function wing(pw, col) { poly(g, pw.wing); g.fillStyle = col; g.fill(); }
      var ro = rimOff(x, y, 1.2 * S), rim = rgb(P.rim, 0.75);
      g.save(); g.translate(ro[0], ro[1]); wing(far, rim); body(rim); wing(near, rim); g.restore();
      wing(far, '#17141b'); body(BLACK); wing(near, BLACK);
      // light through the long flight feathers
      g.save(); poly(g, near.wing); g.clip();
      var tip = near.wing[12], root = near.wing[2], tg = g.createLinearGradient(root[0], root[1], tip[0], tip[1]);
      tg.addColorStop(0, 'rgba(60,40,30,0)'); tg.addColorStop(1, rgb(mix3(P.light, [60, 30, 20], 0.65), 0.45));
      g.fillStyle = tg; g.fillRect(Math.min(root[0], tip[0]) - 60 * kc, Math.min(root[1], tip[1]) - 60 * kc, Math.abs(tip[0] - root[0]) + 120 * kc, Math.abs(tip[1] - root[1]) + 120 * kc);
      g.restore();
    }

    /* ── how the crows live: forage, keep watch, flush, circle, come back ── */
    var crows = [], grain = null, bits = [];
    function Crow(i) {
      this.i = i; this.size = rnd(0.93, 1.07); this.bold = Math.random();
      this.mode = 'ground'; this.gx = 0; this.gy = 0; this.gz = 15; this.vx = 0; this.vy = 0; this.vz = 0;
      this.yaw = 0; this.face = 1; this.fs = 1; this.pitch = 0; this.bank = 0;
      this.act = 'look'; this.actT = 1; this.target = null; this.perch = null; this.dest = null; this.hurry = false;
      this.step = 0; this.peckT = 0; this.peckN = 0; this.cawT = 0; this.cawN = 0; this.lookA = 0; this.hopT = 0;
      this.pitchA = 0; this.headA = 0; this.tailA = 0; this.open = 0; this.puff = 0; this.droop = 0; this.bob = 0; this.wingOpen = 0;
      this.feet = [-1.8, 0, 2.2, 0];
      this.flap = rnd(0, TAU); this.amp = 1; this.wingA = 0; this.handLag = 0; this.fold = 0; this.spread = 1; this.legs = 0;
      this.alarm = 0; this.delay = 0; this.threat = null; this.orbit = rnd(0, TAU); this.landing = 0; this.cawFly = 0;
    }
    Crow.prototype.setAct = function (a) {
      this.act = a;
      if (a === 'look') this.actT = rnd(0.8, 2.8);
      if (a === 'peck') { this.peckN = 2 + Math.floor(Math.random() * 4); this.peckT = 0; }
      if (a === 'caw') { this.cawN = 2 + Math.floor(Math.random() * 3); this.cawT = 0; }
      if (a === 'hop') this.hopT = 0;
    };
    function freePerch(c) {
      var free = perches.filter(function (p) { return !p.taken && !(p.kind === 'scare' && scare.fear > 0); });
      return free.length ? free[Math.floor(Math.random() * free.length)] : null;
    }
    function grainSpot() { return { gx: grain.gx + rnd(-0.32, 0.32), gz: grain.gz + rnd(-0.28, 0.28) }; }
    function pickLanding(c) {
      if (grain && c.bold > 0.2 && Math.random() < 0.85) return grainSpot();
      if (Math.random() < 0.35) { var p = freePerch(c); if (p) { p.taken = c; return p; } }
      var down = crows.filter(function (o) { return o.mode === 'ground'; });
      if (down.length && Math.random() < 0.7) { var o = down[Math.floor(Math.random() * down.length)]; return groundSpot(o.gx, o.gz); }
      return groundSpot();
    }
    Crow.prototype.release = function () {
      if (this.perch && this.perch.taken === this) this.perch.taken = null;
      if (this.dest && this.dest.kind && this.dest.taken === this) this.dest.taken = null;
      this.perch = null; this.dest = null;
    };
    Crow.prototype.walkTo = function (s) { this.target = s; this.act = 'walk'; };
    Crow.prototype.takeOff = function (dest, threat) {
      var c = this, hx = 0, hz = 0, l;
      c.release();
      if (dest && dest.kind) dest.taken = c;
      c.dest = dest; c.mode = 'fly'; c.landing = 0; c.legs = 1; c.wingOpen = 0; c.act = 'fly';
      if (threat) {
        hx = c.gx - threat.gx; hz = c.gz - threat.gz; l = Math.hypot(hx, hz) || 1; hx /= l; hz /= l;
        c.alarm = rnd(4, 9); c.cawFly = 0.6;
        if (Math.random() < 0.3) bits.push({ kind: 'feather', gx: c.gx, gy: c.gy + 0.3, gz: c.gz, vx: rnd(-0.3, 0.3), vy: 0.4, vz: 0, rot: rnd(0, TAU), vr: rnd(-3, 3), life: 14 });
      } else if (dest) { hx = dest.gx - c.gx; hz = dest.gz - c.gz; l = Math.hypot(hx, hz) || 1; hx /= l; hz /= l; }
      c.vx = hx * 2.6; c.vz = hz * 2.6; c.vy = threat ? 3.4 : 2.4; c.amp = 1.25;
      c.yaw = Math.atan2(c.vz, c.vx); c.pitch = 0.3;
    };
    Crow.prototype.touchDown = function () {
      var c = this, D = c.dest;
      c.gx = D.gx; c.gz = D.gz; c.gy = D.gy || 0; c.vx = c.vy = c.vz = 0;
      c.mode = D.kind ? 'perch' : 'ground'; c.perch = D.kind ? D : null; c.dest = null;
      c.wingOpen = 1; c.landing = 0; c.legs = 0; c.alarm = 0;
      c.yaw = Math.cos(c.yaw) >= 0 ? rnd(-0.4, 0.4) : Math.PI + rnd(-0.4, 0.4);
      c.pitchA = 0.2; c.headA = -0.1; c.tailA = 0.2;
      c.setAct('look'); c.actT = rnd(0.5, 1.4);
    };
    Crow.prototype.next = function () {
      var c = this, r = Math.random();
      if (c.mode === 'perch') {
        if (grain && c.bold > 0.25 && r < 0.7) return c.takeOff(grainSpot());
        if (r < 0.28) return c.setAct('caw');
        if (r < 0.4) return c.takeOff(groundSpot());
        return c.setAct('look');
      }
      if (grain && c.bold > 0.2) {
        var d = Math.hypot(grain.gx - c.gx, grain.gz - c.gz);
        if (d > 6) return c.takeOff(grainSpot());
        if (d > 0.45) { c.hurry = d > 1.5; return c.walkTo(grainSpot()); }
        return c.setAct('peck');
      }
      c.hurry = false;
      if (r < 0.08) return c.setAct('caw');
      if (r < 0.11) { var p = freePerch(c); if (p) return c.takeOff(p); }
      if (r < 0.15) return c.setAct('hop');
      if (r < 0.7) {
        var a = rnd(0, TAU), dd = rnd(0.4, 1.6), half = W * 0.44, s = { gx: c.gx + Math.cos(a) * dd, gz: clamp(c.gz + Math.sin(a) * dd, 7, 23.5) };
        s.gx = clamp(s.gx, -half * s.gz / F, half * s.gz / F);
        for (var i = 0; i < bales.length; i++) if (Math.hypot(s.gx - bales[i].gx, s.gz - bales[i].gz) < 1.3) return c.setAct('peck');
        return c.walkTo(s);
      }
      return c.setAct('peck');
    };
    function nibble(c) {
      if (!grain || Math.hypot(grain.gx - c.gx, grain.gz - c.gz) > 0.5) return;
      grain.seeds.splice(0, 1 + (Math.random() < 0.5 ? 1 : 0));
      if (!grain.seeds.length) grain = null;
    }
    Crow.prototype.update = function (dt, t) {
      if (this.delay > 0) { this.delay -= dt; if (this.delay <= 0) this.takeOff(null, this.threat); }
      if (this.mode === 'fly') this.inAir(dt, t); else this.onGround(dt, t);
    };
    Crow.prototype.onGround = function (dt, t) {
      var c = this, pitchT = 0, headT = c.lookA, tailT = 0, openT = 0, puffT = 0, droopT = 0, walking = false;
      c.actT -= dt; c.wingOpen = Math.max(0, c.wingOpen - dt * 2.4); c.gy = c.perch ? c.perch.gy : 0;
      if (c.act === 'walk') {
        var dx = c.target.gx - c.gx, dz = c.target.gz - c.gz, d = Math.hypot(dx, dz);
        if (d < 0.03) c.setAct(Math.random() < 0.75 ? 'peck' : 'look');
        else {
          var mv = Math.min(d, (c.hurry ? 0.8 : 0.42) * dt);
          c.gx += dx / d * mv; c.gz += dz / d * mv; c.yaw = Math.atan2(dz, dx); c.step += mv / 0.26; walking = true;
          pitchT = 0.1; headT = 0.03 + Math.sin(c.step * TAU * 2) * 0.05;
        }
      } else if (c.act === 'hop') {
        // a two-footed skip with the wings half open
        c.hopT += dt; var u = c.hopT / 0.4, dir = Math.cos(c.yaw) >= 0 ? 1 : -1;
        c.gx += dir * 0.9 * dt; c.gy = Math.sin(Math.min(1, u) * Math.PI) * 0.12; c.wingOpen = Math.max(c.wingOpen, Math.sin(Math.min(1, u) * Math.PI) * 0.55);
        if (u >= 1) { c.gy = 0; c.setAct('look'); }
      }
      if (c.act === 'peck') {
        c.peckT += dt; var v = c.peckT / 0.42;
        if (v >= 1) { c.peckT = 0; v = 0; c.peckN--; nibble(c); if (c.peckN <= 0) c.setAct('look'); }
        var dip = v < 0.3 ? sstep(0, 0.3, v) : v < 0.45 ? 1 : 1 - sstep(0.45, 0.85, v);
        c.pitchA = 0.38 * dip; c.headA = 1.05 * dip; c.tailA = -0.25 * dip;
      } else {
        if (c.act === 'caw') {
          c.cawT += dt; var w = c.cawT / 0.46;
          if (w >= 1) { c.cawT = 0; w = 0; c.cawN--; if (c.cawN <= 0) c.setAct('look'); }
          var pump = Math.sin(Math.min(1, w / 0.6) * Math.PI);
          pitchT = 0.32 * pump; headT = -0.3 * pump; tailT = -0.4 * pump; openT = pump; puffT = pump; droopT = pump;
        } else if (c.act === 'look') {
          if (Math.random() < dt * 1.3) c.lookA = rnd(-0.4, 0.25);
          if (Math.random() < dt * 0.15) c.yaw = c.yaw + Math.PI + rnd(-0.5, 0.5);
          if (c.actT <= 0) c.next();
        }
        var e = Math.min(1, dt * 14);
        c.pitchA += (pitchT - c.pitchA) * e; c.headA += (headT - c.headA) * e; c.tailA += (tailT - c.tailA) * e;
      }
      c.open += (openT - c.open) * Math.min(1, dt * 22); c.puff += (puffT - c.puff) * Math.min(1, dt * 10); c.droop += (droopT - c.droop) * Math.min(1, dt * 10);
      if (walking) {
        for (var i = 0; i < 2; i++) {
          var p = (c.step + i * 0.5) % 1;
          if (p < 0.5) { c.feet[i * 2] = lerp(3.5, -3.5, p / 0.5); c.feet[i * 2 + 1] = 0; }
          else { var q = (p - 0.5) / 0.5; c.feet[i * 2] = lerp(-3.5, 3.5, q); c.feet[i * 2 + 1] = Math.sin(q * Math.PI) * 2.2; }
        }
        c.bob = -Math.abs(Math.sin(c.step * TAU)) * 0.7;
      } else {
        var k2 = Math.min(1, dt * 10);
        c.feet[0] += (-1.8 - c.feet[0]) * k2; c.feet[2] += (2.2 - c.feet[2]) * k2; c.feet[1] *= 1 - k2; c.feet[3] *= 1 - k2; c.bob *= 1 - k2;
      }
      if (beat.pulse > 0.8 && c.act !== 'peck') c.bob = -1.1;   // a little hop on a beat
      var cy = Math.cos(c.yaw); c.face = cy >= 0 ? 1 : -1; c.fs = 0.55 + 0.45 * Math.abs(cy);
    };
    function orbitR() { return Math.min(10, 0.7 * (W / 2) * 24 / F); }
    Crow.prototype.inAir = function (dt, t) {
      var c = this, T;
      if (c.alarm > 0) {
        // wheel over the field, calling, until the fright wears off
        c.alarm -= dt; c.orbit += dt * 0.7;
        var R = orbitR();
        T = { gx: Math.cos(c.orbit) * R, gy: 4.6 + Math.sin(c.orbit * 1.7 + c.i) * 1.4, gz: 25 + Math.sin(c.orbit) * R * 0.45 + Math.sin(c.i * 2.3) * 3 };
        c.landing = 0;
        if (c.alarm <= 0) c.dest = pickLanding(c);
      } else {
        if (!c.dest) c.dest = pickLanding(c);
        var D = c.dest, dy0 = (D.gy || 0) + 0.14, hd = Math.hypot(D.gx - c.gx, D.gz - c.gz);
        T = { gx: D.gx, gy: dy0 + (hd > 2.5 ? Math.min(3, hd * 0.22) + 0.5 : 0), gz: D.gz };
        var d3 = Math.hypot(D.gx - c.gx, dy0 - c.gy, D.gz - c.gz);
        c.landing = sstep(2.4, 0.7, d3);
        if (d3 < 0.08 || (d3 < 0.3 && Math.hypot(c.vx, c.vy, c.vz) < 0.6)) return c.touchDown();
      }
      var dx = T.gx - c.gx, dy = T.gy - c.gy, dz = T.gz - c.gz, d = Math.hypot(dx, dy, dz) || 1;
      var cruise = c.alarm > 0 ? 7.5 : 6, spd = c.landing > 0 ? clamp(d * 1.9, 0.35, cruise) : Math.min(cruise, Math.max(2.5, d * 1.2));
      var ax = (dx / d * spd - c.vx) * 2.4, ay = (dy / d * spd - c.vy) * 2.4, az = (dz / d * spd - c.vz) * 2.4;
      for (var i = 0; i < crows.length; i++) {
        var o = crows[i]; if (o === c || o.mode !== 'fly') continue;
        var ex = c.gx - o.gx, ey = c.gy - o.gy, ez = c.gz - o.gz, e2 = ex * ex + ey * ey + ez * ez;
        if (e2 < 2.6 && e2 > 1e-4) { var e = Math.sqrt(e2), push = (1.6 - e) * 4 / e; ax += ex * push; ay += ey * push; az += ez * push; }
      }
      var al = Math.hypot(ax, ay, az), amax = c.landing > 0 ? 14 : 9;
      if (al > amax) { ax *= amax / al; ay *= amax / al; az *= amax / al; }
      c.vx += ax * dt; c.vy += ay * dt; c.vz += az * dt;
      c.gx += c.vx * dt; c.gy += c.vy * dt; c.gz += c.vz * dt;
      if (c.gy < 0.05 && c.landing < 0.5) { c.gy = 0.05; c.vy = Math.max(0, c.vy); }
      c.gz = clamp(c.gz, 5.5, 90);
      var hs = Math.hypot(c.vx, c.vz), yaw = hs > 0.3 ? Math.atan2(c.vz, c.vx) : c.yaw;
      var dyaw = Math.atan2(Math.sin(yaw - c.yaw), Math.cos(yaw - c.yaw));
      c.yaw = yaw;
      c.bank += (clamp(-dyaw / Math.max(dt, 1e-3) * 0.3, -0.8, 0.8) - c.bank) * Math.min(1, dt * 4);
      c.pitch += (clamp(Math.atan2(c.vy, hs + 0.5) * 0.8, -0.5, 0.5) + c.landing * 0.75 - c.pitch) * Math.min(1, dt * 5);
      // the wingbeat: hard when climbing or slow, a glide on the way down, a flutter to land
      var climb = c.vy > 0.3 || hs < 3, ampT = c.landing > 0.5 ? 0.32 : c.vy < -1.4 ? 0.08 : climb ? 1.05 : 0.8, fq = c.landing > 0.5 ? 6 : climb ? 4.4 : 3.5;
      c.amp += (ampT - c.amp) * Math.min(1, dt * 3);
      c.flap += dt * TAU * fq;
      c.wingA = 0.12 + c.landing * 0.8 + c.amp * 0.85 * Math.sin(c.flap);
      c.handLag = 0.3 * c.amp * Math.sin(c.flap - 0.7) + c.landing * 0.25;
      c.fold = 0.5 * Math.max(0, Math.cos(c.flap)) * c.amp * (1 - c.landing);
      c.spread = 1 + c.landing * 0.45 + (climb ? 0.15 : 0);
      c.tailA = c.landing * 0.35 - clamp(c.vy * 0.05, -0.2, 0.2);
      c.legs += ((c.landing > 0.2 || c.gy < 0.8 ? 1 : 0) - c.legs) * Math.min(1, dt * 3);
      c.cawFly = Math.max(0, c.cawFly - dt);
      if (c.alarm > 0 && Math.random() < dt * 0.7) c.cawFly = 0.5;
      c.open = c.cawFly > 0 ? Math.abs(Math.sin(c.cawFly * 12)) : 0;
    };
    Crow.prototype.draw = function (g) {
      var c = this, s = proj(c.gx, c.gy, c.gz), kc = s[2] / 100 * c.size;
      if (c.mode === 'fly') {
        if (c.gy < 2.5) {
          var sp = shadowPt(c.gx, c.gy, c.gz);
          g.fillStyle = rgb(P.shade, 0.28 * (1 - c.gy / 2.5)); g.beginPath(); g.ellipse(sp[0], sp[1], 30 * kc, 6 * kc, 0, 0, TAU); g.fill();
        }
        drawFlying(g, c, s[0], s[1], kc);
      } else drawStanding(g, c, s[0], s[1], kc);
    };
    function scareAt(gx, gz, rad) {
      scare.fear = Math.max(scare.fear || 0, 0);
      crows.forEach(function (c) {
        if (c.mode === 'fly') { if (c.alarm <= 0) { if (c.dest && c.dest.kind && c.dest.taken === c) c.dest.taken = null; c.dest = null; c.alarm = rnd(3, 6); } return; }
        var d = Math.hypot(c.gx - gx, c.gz - gz), delay = -1;
        if (d < rad) delay = rnd(0, 0.15);
        else if (d < rad * 2.5) { if (Math.random() < 0.85) delay = rnd(0.25, 0.8); }
        else if (Math.random() < 0.45) delay = rnd(0.6, 1.8);
        if (delay >= 0 && !(c.delay > 0)) { c.delay = delay; c.threat = { gx: gx, gz: gz }; }
      });
    }
    function spawn() {
      perches.forEach(function (p) { p.taken = null; });
      var n = Math.round(clamp(W / 110, 7, 14));
      crows = []; grain = null; bits = [];
      for (var i = 0; i < n; i++) {
        var c = new Crow(i);
        if (Math.random() < 0.3) { var p = freePerch(c); if (p) { p.taken = c; c.mode = 'perch'; c.perch = p; c.gx = p.gx; c.gy = p.gy; c.gz = p.gz; } }
        if (c.mode !== 'perch') { var s = groundSpot(); c.gx = s.gx; c.gz = s.gz; }
        c.yaw = Math.random() < 0.5 ? rnd(-0.5, 0.5) : Math.PI + rnd(-0.5, 0.5);
        c.setAct(Math.random() < 0.5 ? 'peck' : 'look');
        crows.push(c);
      }
    }

    /* ── the uncut crop at your feet: big heads, soft with nearness ─── */
    var EARS = [], near = [];
    function softened(src) {
      var s = canvas(src.width / 5, src.height / 5), g = s.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(src, 0, 0, s.width, s.height);
      var o = canvas(src.width, src.height), g2 = o.getContext('2d'); g2.imageSmoothingQuality = 'high'; g2.drawImage(s, 0, 0, o.width, o.height); return o;
    }
    function buildEars() {
      EARS = [];
      for (var v = 0; v < 6; v++) {
        var r = seeded(57 + v * 13), c = canvas(84, 260), g = c.getContext('2d'), cx = 42, by = 250, L = 112 + r() * 16, n = 15 + Math.floor(r() * 4);
        var tint = mix3(P.wheat, v % 2 ? P.wheatDark : P.wheatLit, 0.12 + r() * 0.2), i, t, side, sf, x, y;
        var geo = function (i) { t = i / (n - 1); side = i % 2 ? 1 : -1; sf = 0.72 + 0.28 * Math.sin(Math.PI * Math.min(1, t * 1.1 + 0.05)); y = by - 6 - t * (L - 14); x = cx + side * 6 * sf; };
        // the awns first, a fan of bristles lit from behind
        g.lineCap = 'round'; g.strokeStyle = rgb(P.wheatLit, 0.78); g.lineWidth = 1.1;
        for (i = 0; i < n; i++) {
          geo(i);
          var a = side * (0.08 + 0.14 * t + r() * 0.05), len = (50 + 45 * t) * (0.85 + r() * 0.3);
          var x0 = x + Math.sin(side * 0.32) * 9 * sf, y0 = y - Math.cos(0.32) * 9 * sf;
          g.beginPath(); g.moveTo(x0, y0); g.quadraticCurveTo(x0 + Math.sin(a) * len * 0.5, y0 - Math.cos(a) * len * 0.5, x0 + Math.sin(a * 1.3) * len, y0 - Math.cos(a * 1.3) * len); g.stroke();
        }
        g.strokeStyle = rgb(mix3(tint, P.wheatDark, 0.5)); g.lineWidth = 2.4; g.beginPath(); g.moveTo(cx, by + 10); g.lineTo(cx, by - L + 8); g.stroke();
        // the grains in their husks, in two rows that take turns
        for (i = 0; i < n; i++) {
          geo(i);
          g.save(); g.translate(x, y); g.rotate(side * 0.32);
          g.fillStyle = rgb(tint); g.beginPath(); g.ellipse(0, -2, 6.2 * sf, 9.6 * sf, 0, 0, TAU); g.fill();
          g.strokeStyle = rgb(P.wheatLit, 0.9); g.lineWidth = 1.7; g.beginPath(); g.ellipse(0, -2, 6.2 * sf, 9.6 * sf, 0, Math.PI * 1.02, Math.PI * 1.98); g.stroke();
          g.strokeStyle = rgb(mix3(tint, P.wheatDark, 0.65), 0.55); g.lineWidth = 1; g.beginPath(); g.moveTo(side * -1, 6 * sf); g.lineTo(side * 0.5, -10 * sf); g.stroke();
          g.restore();
        }
        EARS.push({ c: c, b: softened(c), ax: cx, ay: by, L: L });
      }
    }
    function buildNear() {
      near = [];
      var r = seeded(63), hm = 0.82, rows = low ? 5 : 7;
      var yFar = H - 0.3 * (H - HZ), yNear = H - 0.03 * (H - HZ);
      var gzFar = F * (HC - hm) / (yFar - HZ), gzNear = F * (HC - hm) / (yNear - HZ);
      for (var i = 0; i < rows; i++) {
        var gz = lerp(gzFar, gzNear, i / (rows - 1)), k = F / gz, half = (W / 2 + 0.12 * k) / k, row = [];
        for (var gx = -half + r() * 0.05; gx < half; gx += 0.05 + r() * 0.06)
          row.push({ gx: gx, gz: gz + (r() - 0.5) * 0.06, h: hm * (0.86 + r() * 0.26), e: Math.floor(r() * EARS.length), lean: (r() - 0.5) * 0.14, ph: r() * TAU, fq: 0.7 + r() * 0.6, nod: 0.15 + r() * 0.3 });
        near.push({ blur: i >= rows - 3, gz: gz, s: row });
      }
    }
    function drawNear(g, t) {
      for (var ri = 0; ri < near.length; ri++) {
        var row = near[ri], blur = row.blur, k = F / row.gz, stems = new Path2D(), tops = [], i;
        for (i = 0; i < row.s.length; i++) {
          var s = row.s[i], kk = F / s.gz, bx = W / 2 + s.gx * kk, by = HZ + HC * kk;
          var w = wind(s.gx, s.gz, t), bend = s.lean + (w - 0.2) * 0.3 + Math.sin(t * TAU * s.fq * 0.5 + s.ph) * 0.035 * (0.5 + w);
          var hh = s.h * kk, tx = bx + Math.sin(bend) * hh, ty = by - Math.cos(bend) * hh, cx = bx + Math.sin(bend) * hh * 0.25, cy = by - hh * 0.55;
          if (ty > H + 60) continue;
          stems.moveTo(bx, by); stems.quadraticCurveTo(cx, cy, tx, ty);
          tops.push(tx, ty, Math.atan2(tx - cx, cy - ty) * 1.15 + s.nod * (bend >= 0 ? 1 : -1) * 0.45, s.e, kk);
        }
        g.lineWidth = Math.max(1, 0.0045 * k) * (blur ? 2.2 : 1); g.strokeStyle = blur ? rgb(P.stem, 0.5) : rgb(mix3(P.stem, P.shade, 0.15), 0.95);
        g.stroke(stems);
        for (i = 0; i < tops.length; i += 5) {
          var E = EARS[tops[i + 3]], sc = 0.085 * tops[i + 4] / E.L, a = tops[i + 2], ca = Math.cos(a) * sc * DPR, sa = Math.sin(a) * sc * DPR;
          g.setTransform(ca, sa, -sa, ca, DPR * tops[i], DPR * tops[i + 1]);
          g.drawImage(blur ? E.b : E.c, -E.ax, -E.ay);
        }
        g.setTransform(DPR, 0, 0, DPR, 0, 0);
      }
    }

    /* ── the air: chaff and gnats in the low sun, morning mist, bloom ── */
    var motes = [], gnats = [], mistL = null;
    function buildMotes() {
      motes = []; gnats = [];
      for (var i = 0; i < (low ? 40 : 80); i++) motes.push({ x: rnd(0, W), y: rnd(HZ * 0.55, H), z: rnd(0.3, 1), ph: rnd(0, TAU), sp: rnd(0.3, 1.2) });
      [[SUN.x - W * 0.07, HZ + (H - HZ) * 0.14], [SUN.x + W * 0.1, HZ + (H - HZ) * 0.06]].forEach(function (c) {
        var sw = { cx: c[0], cy: c[1], pts: [] };
        for (var j = 0; j < 34; j++) sw.pts.push({ x: rnd(-16, 16) * S, y: rnd(-12, 12) * S, vx: 0, vy: 0 });
        gnats.push(sw);
      });
    }
    function buildMist() {
      var mw = Math.ceil(W * 0.75), mh = Math.ceil(60 * S), c = canvas(mw, mh), g = c.getContext('2d'), img = g.createImageData(mw, mh), D = img.data;
      for (var y = 0; y < mh; y++) {
        var v = y / mh, prof = Math.exp(-Math.pow((v - 0.55) / 0.22, 2));
        for (var x = 0; x < mw; x++) {
          var u = x / mw, edge = Math.min(1, u * 6, (1 - u) * 6);
          var a = clamp(fbm(x * 0.01, y * 0.05 + 3) * 2.2 - 0.62, 0, 1) * prof * edge;
          var j = (y * mw + x) * 4; D[j] = 255; D[j + 1] = 248; D[j + 2] = 236; D[j + 3] = a * 255;
        }
      }
      g.putImageData(img, 0, 0); mistL = c;
    }
    function drawMist(g, t) {
      if (!mistL) return;
      var bw = W * 1.5, bh = 120 * S;
      [[HZ - bh * 0.5, 0.95, 4], [HZ - bh * 0.15, 0.8, 6], [groundTop - bh * 0.25, 0.55, 7]].forEach(function (m, i) {
        var off = ((t * m[2] * S) % bw);
        g.globalAlpha = m[1];
        g.drawImage(mistL, off - bw, m[0], bw, bh); g.drawImage(mistL, off, m[0], bw, bh);
      });
      g.globalAlpha = 1;
    }
    function drawLight(g, t, dt) {
      var R = Math.max(W, H);
      g.globalCompositeOperation = 'lighter';
      for (var i = 0; i < motes.length; i++) {
        var m = motes[i];
        m.x += (6 + 26 * m.z) * S * dt * (windOn ? 1 : 0.3); m.y += Math.sin(t * m.sp + m.ph) * 5 * S * dt;
        if (m.x > W + 4) { m.x = -4; m.y = rnd(HZ * 0.55, H); }
        var nr = Math.exp(-Math.hypot(m.x - SUN.x, m.y - SUN.y) / (R * 0.3)), a = (0.08 + 0.7 * nr) * (0.55 + 0.45 * Math.sin(t * 2.3 + m.ph));
        g.fillStyle = rgb(P.wheatLit, a); var sz = (1 + 1.6 * m.z) * Math.max(0.8, S); g.fillRect(m.x, m.y, sz, sz);
      }
      gnats.forEach(function (sw) {
        g.fillStyle = rgb(P.sunCore, 0.45);
        sw.pts.forEach(function (p) {
          p.vx += ((Math.random() - 0.5) * 900 - p.x * 6) * S * dt; p.vy += ((Math.random() - 0.5) * 900 - p.y * 8) * S * dt;
          p.vx *= 0.9; p.vy *= 0.9; p.x += p.vx * dt; p.y += p.vy * dt;
          g.fillRect(sw.cx + p.x, sw.cy + p.y + Math.sin(t * 0.7) * 6 * S, 1, 1);
        });
      });
      var bg = g.createRadialGradient(SUN.x, SUN.y, 0, SUN.x, SUN.y, R * 0.6);
      var bl = P.mist ? 0.6 : 1;
      bg.addColorStop(0, rgb(P.glow, 0.42 * bl)); bg.addColorStop(0.12, rgb(P.glow, 0.14 * bl)); bg.addColorStop(0.5, rgb(P.glow, 0.03 * bl)); bg.addColorStop(1, rgb(P.glow, 0));
      g.fillStyle = bg; g.fillRect(0, 0, W, H);
      g.globalCompositeOperation = 'source-over';
      var vg = g.createRadialGradient(W / 2, H * 0.48, Math.min(W, H) * 0.4, W / 2, H / 2, Math.hypot(W, H) * 0.62);
      vg.addColorStop(0, 'rgba(20,10,4,0)'); vg.addColorStop(1, 'rgba(20,10,4,0.42)');
      g.fillStyle = vg; g.fillRect(0, 0, W, H);
    }

    /* ── grain from your hand, straw from the scarecrow, a dropped feather ── */
    function dropGrain(gx, gz) {
      grain = { gx: gx, gz: gz, seeds: [] };
      for (var i = 0; i < 26; i++) { var a = rnd(0, TAU), d = Math.sqrt(Math.random()) * 0.3; grain.seeds.push([gx + Math.cos(a) * d, gz + Math.sin(a) * d * 0.8, rnd(0, 3)]); }
      for (i = 0; i < 14; i++) bits.push({ kind: 'seed', gx: gx + rnd(-0.1, 0.1), gy: rnd(1.0, 1.4), gz: gz + rnd(-0.1, 0.1), vx: rnd(-0.4, 0.4), vy: rnd(-0.5, 0.5), vz: rnd(-0.3, 0.3), rot: 0, vr: 0, life: 1.2 });
      crows.forEach(function (c) { if (c.mode !== 'fly' && c.bold > 0.2 && c.act === 'look') c.actT = Math.min(c.actT, rnd(0.2, 1.2)); });
    }
    function drawGrain(g) {
      if (!grain) return;
      g.fillStyle = rgb(P.wheatLit, 0.95);
      grain.seeds.forEach(function (s) { var p = proj(s[0], 0, s[1]), k = p[2]; g.beginPath(); g.ellipse(p[0], p[1], Math.max(0.9, 0.012 * k), Math.max(0.6, 0.006 * k), s[2], 0, TAU); g.fill(); });
    }
    function shakeScarecrow() {
      scare.shake = 1; scare.fear = 14;
      for (var i = 0; i < 26; i++) {
        var st = straw[Math.floor(Math.random() * straw.length)];
        bits.push({ kind: 'straw', gx: scare.gx + st[0], gy: st[1], gz: scare.gz + rnd(-0.1, 0.1), vx: rnd(-1.4, 1.4), vy: rnd(0.4, 2.2), vz: rnd(-0.6, 0.4), rot: rnd(0, TAU), vr: rnd(-7, 7), life: rnd(3, 6) });
      }
      scareAt(scare.gx, scare.gz, 40);
    }
    function updateBits(dt, t) {
      for (var i = bits.length - 1; i >= 0; i--) {
        var b = bits[i];
        if (b.gy > 0.005) {
          if (b.kind === 'feather') { b.vy += (-0.32 - b.vy) * dt * 2; b.vx += ((wind(b.gx, b.gz, t) - 0.3) * 0.9 - b.vx) * dt; b.gx += Math.sin(t * 3 + b.rot) * 0.25 * dt; }
          else if (b.kind === 'straw') { b.vy -= 4 * dt; b.vx += ((wind(b.gx, b.gz, t) - 0.3) * 1.5 - b.vx) * dt * 0.8; }
          else b.vy -= 9.8 * dt;
          b.gx += b.vx * dt; b.gy += b.vy * dt; b.gz += b.vz * dt; b.rot += b.vr * dt;
          if (b.gy <= 0.005) { b.gy = 0.005; b.vx = b.vy = b.vz = 0; b.vr = 0; }
        }
        b.life -= dt;
        if (b.life <= 0) bits.splice(i, 1);
      }
    }
    function drawBit(g, b) {
      var p = proj(b.gx, b.gy, b.gz), k = p[2], a = clamp(b.life, 0, 1);
      if (b.kind === 'feather') {
        g.save(); g.translate(p[0], p[1]); g.rotate(b.rot);
        g.fillStyle = 'rgba(16,14,20,' + a + ')'; g.beginPath(); g.ellipse(0, 0, Math.max(2, 0.09 * k), Math.max(0.8, 0.018 * k), 0, 0, TAU); g.fill();
        g.strokeStyle = rgb(P.rim, 0.5 * a); g.lineWidth = Math.max(0.5, 0.004 * k); g.beginPath(); g.moveTo(-0.1 * k, 0); g.lineTo(0.1 * k, 0); g.stroke();
        g.restore();
      } else if (b.kind === 'straw') {
        g.strokeStyle = rgb(P.wheatLit, a); g.lineWidth = Math.max(0.6, 0.006 * k); g.beginPath();
        g.moveTo(p[0], p[1]); g.lineTo(p[0] + Math.cos(b.rot) * 0.08 * k, p[1] + Math.sin(b.rot) * 0.08 * k * (b.gy > 0.01 ? 1 : 0.25)); g.stroke();
      } else { g.fillStyle = rgb(P.wheatLit, a); g.fillRect(p[0], p[1], Math.max(1, 0.01 * k), Math.max(1, 0.01 * k)); }
    }

    /* ── building and running the scene ─────────────────────────────── */
    var backL = null;
    function setSun() {
      SUN.x = W * P.sunX; SUN.y = HZ - HZ * P.sunH; SUN.az = Math.atan((SUN.x - W / 2) / F); SUN.elev = P.mist ? 0.36 : 0.32;
      SUN.dir = [Math.sin(SUN.az) * Math.cos(SUN.elev), Math.sin(SUN.elev), Math.cos(SUN.az) * Math.cos(SUN.elev)];
    }
    function buildBack(withPerches) {
      backL = canvas(W * DPR, Math.ceil(bandBot) * DPR); var g = backL.getContext('2d'); g.scale(DPR, DPR);
      paintSky(g); paintCountry(g);
      var keep = perches.slice(); paintTree(g); if (!withPerches) perches = keep;
      posts.forEach(function (p, i) { if (p.gz >= G_EDGE) drawPost(g, i); });
    }
    function buildLook(full) {
      P = PAL[palKey]; setSun();
      if (full) { layout(); straw = makeStraw(); }
      buildBand(); buildBack(full);
      bales.forEach(makeBale);
      buildGround(); buildEars();
      if (full) buildNear();
      buildMotes(); mistL = null; if (P.mist) buildMist();
    }
    function resize(w, h, dpr) {
      DPR = dpr; W = w; H = h; S = clamp(Math.min(W, H) / 900, 0.55, 1.5);
      HZ = Math.round(H * (H > W ? 0.48 : 0.45));
      F = Math.max(W, H * 1.2) * 0.9; HC = (H - HZ) * 4 / F;
      buildLook(true); spawn();
    }
    var pointer = { x: 0, y: 0, in: false, still: 0, lt: 0, dropped: false, cool: 0 };
    function frame(dt0, t0) {
      var dt = reduce ? dt0 * 0.6 : dt0, t = t0 * (reduce ? 0.6 : 1), g = ctx;
      // the music: each beat a gust through the crop, every fourth a crow calls
      if (beat.level > 0.55 && beat.armed) {
        beat.armed = false; beat.pulse = 1; beat.n++;
        if (beat.n % 4 === 0) { var cs = crows.filter(function (c) { return c.mode !== 'fly' && c.act === 'look'; }); if (cs.length) cs[Math.floor(Math.random() * cs.length)].setAct('caw'); }
      } else if (beat.level < 0.3) beat.armed = true;
      beat.pulse = Math.max(0, beat.pulse - dt * 2.6);
      scare.shake = Math.max(0, scare.shake - dt * 1.1); scare.fear = Math.max(0, (scare.fear || 0) - dt);
      pointer.cool = Math.max(0, pointer.cool - dt);
      // a hand held still over the stubble lets a little grain fall
      if (pointer.in && pointer.y > groundTop + 4 && pointer.y < gy2(6.8)) {
        pointer.still += dt;
        if (pointer.still > 1.4 && !pointer.dropped) { var gzp = gzOf(pointer.y); dropGrain(gxOf(pointer.x, gzp), gzp); pointer.dropped = true; }
      }
      for (var i = 0; i < crows.length; i++) crows[i].update(dt, t);
      updateBits(dt, t);

      g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 1; g.globalCompositeOperation = 'source-over';
      g.drawImage(backL, 0, 0);
      g.setTransform(DPR, 0, 0, DPR, 0, 0);
      drawBand(g, t);
      g.setTransform(1, 0, 0, 1, 0, 0); g.drawImage(groundL, 0, groundTop * DPR); g.setTransform(DPR, 0, 0, DPR, 0, 0);
      if (P.mist) drawMist(g, t);
      drawGrain(g);
      // everything that stands in the stubble, far to near
      var list = [];
      posts.forEach(function (p, j) { if (p.gz < G_EDGE) list.push({ z: p.gz, k: 0, i: j }); });
      bales.forEach(function (b) { list.push({ z: b.gz, k: 1, o: b }); });
      list.push({ z: scare.gz, k: 2 });
      crows.forEach(function (c) { list.push({ z: c.mode === 'perch' && c.perch ? c.perch.baseZ - 0.02 : c.gz, k: 3, o: c }); });
      bits.forEach(function (b) { list.push({ z: b.gz, k: 4, o: b }); });
      list.sort(function (a, b) { return b.z - a.z; });
      for (i = 0; i < list.length; i++) {
        var d = list[i];
        if (d.k === 0) drawPost(g, d.i);
        else if (d.k === 1) g.drawImage(d.o.img, d.o.ox, d.o.oy, d.o.cw, d.o.ch);
        else if (d.k === 2) drawScarecrow(g, t);
        else if (d.k === 3) d.o.draw(g);
        else drawBit(g, d.o);
      }
      drawNear(g, t);
      drawLight(g, t, dt);
    }


    /* ── hands on the field ─────────────────────────────────────────── */
    var pointer = { x: 0, y: 0, in: false, still: 0, lt: 0, dropped: false, cool: 0 };
    function onPointer(kind, x, y) {
      if (kind === 'leave') { pointer.in = false; return; }
      if (kind === 'up') return;
      var now = performance.now();
      if (kind === 'move') {
        var dtp = Math.max(8, now - (pointer.lt || now)) / 1000, moved = Math.hypot(x - pointer.x, y - pointer.y);
        var sp = pointer.in ? moved / dtp : 0;
        if (moved > 6 * S) { pointer.still = 0; pointer.dropped = false; }
        pointer.x = x; pointer.y = y; pointer.in = true; pointer.lt = now;
        // a quick sweep over the birds sends them up
        if (sp > 1500 * S && pointer.cool <= 0 && y > groundTop) {
          var gz = gzOf(y), gx = gxOf(x, gz), hit = crows.some(function (c) { if (c.mode === 'fly') return false; var s = proj(c.gx, c.gy, c.gz); return Math.hypot(s[0] - x, s[1] - y) < 130 * S; });
          if (hit) { scareAt(gx, gz, 2.6); pointer.cool = 0.6; }
        }
        return;
      }
      // down: the scarecrow shaken, or the birds near the tap sent up
      pointer.x = x; pointer.y = y; pointer.in = true; pointer.still = 0; pointer.dropped = false; pointer.lt = now;
      if (onScarecrow(x, y)) { shakeScarecrow(); return; }
      if (y > groundTop) { var gz2 = gzOf(y); scareAt(gxOf(x, gz2), gz2, 3.2); }
      crows.forEach(function (c) { if (c.mode === 'fly') return; var s = proj(c.gx, c.gy, c.gz); if (Math.hypot(s[0] - x, s[1] - 18 * S - y) < 70 * S) scareAt(c.gx, c.gz, 2); });
    }

    // the layers made for a size: given back when they are made again, and at the end
    function layers() { return [backL, bandL, groundL, mistL, sheenC].concat(bales.map(function (b) { return b.img; }), EARS.map(function (e) { return e.c; }), EARS.map(function (e) { return e.b; })); }
    var rebuildT = 0;
    resize(host.w, host.h, host.dpr);

    return {
      frame: frame,
      resize: function (w, h, dpr) {
        // drawn again a moment after the window stops changing size, the old layers stretched until then
        clearTimeout(rebuildT);
        rebuildT = setTimeout(function () { var old = layers(); resize(w, h, dpr); free.apply(null, old.filter(function (c) { return layers().indexOf(c) < 0; })); }, 200);
        if (host.later) host.later(260);   // a still picture (Lite) is drawn again once the new layers are made
      },
      pointer: onPointer,
      beat: function (level) { beat.level = level; },
      set: function (key, value) {
        if (key === 'look' && PAL[value] && value !== palKey) { var old = layers(); palKey = value; buildLook(false); free.apply(null, old.filter(function (c) { return layers().indexOf(c) < 0; })); if (host.later) host.later(30); }
        if (key === 'wind') windOn = !!value;
      },
      stop: function () { clearTimeout(rebuildT); free.apply(null, layers()); crows = []; bits = []; bales = []; posts = []; perches = []; EARS = []; near = []; backL = bandL = groundL = mistL = sheenC = null; },
    };
  },
};

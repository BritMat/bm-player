"""
The fox's friends (v3.67.0): a puppy, a kitten, a bunny and a panda, made
the way the geometric fox is (lowpoly.py), in the same polygon-art style.

Each animal is smooth shapes (a signed distance function), meshed by
marching cubes and cut down to a few hundred flat facets, the right half
modelled and the left its mirror. Each facet takes its colour from where it
lies, shifted a little at random. The eyes, glints, mouth and whiskers are
flat layers on the face. The chest under the head is the fox's, so every
animal sits the same way, turns at the neck the same way and is drawn and
played with by the same renderer (src/js/fox3d.js): the head (with the
chest), the nose (with the mouth and whiskers), each ear, each eye.

    python3 pets.py                    # writes ../../src/js/pets/<animal>-mesh.js for each
    python3 pets.py kitten             # one
    python3 pets.py --preview DIR      # pictures from the front and the side, to look at

Units as lowpoly.py: x to the right, y up, z towards the viewer, the
chest's flat base at y -2.08.
"""
import sys, os, json, math
import numpy as np
import lowpoly as L
from lowpoly import ellipsoid, capsule, smin, smax, sm, mix, length, mesh, simplify, mirrored, outward, surface_at, normal_at, disc

RNG = np.random.default_rng(11)
L.RNG = RNG

def jitter(col, amt=0.05):
    k = 1 + RNG.uniform(-amt, amt, len(col))[:, None]
    h = RNG.uniform(-0.02, 0.02, len(col))
    out = col * k; out[:, 0] += h; out[:, 2] -= h
    return np.clip(out, 0, 1)

C = lambda *v: np.array(v, float)
DARK = C(0.16, 0.10, 0.09); BLACK = C(0.07, 0.05, 0.05); WHITE = C(1, 1, 1)


def ear_local(p, b, up, fwd, ax, L_):
    q = p - b
    return np.sum(q * ax, -1), np.sum(q * up, -1), np.sum(q * fwd, -1)


class Pet:
    """What every animal shares: the chest, the eye hollows, the build. An animal changes the rest."""
    name = 'pet'
    HEAD_C = C(0, -0.08, 0); HEAD_R = C(1.10, 0.96, 0.92)
    EYE = C(0.47, -0.25)
    NOSE_TIP = C(0, -0.56, 1.25); NOSE_R = C(0.14, 0.10, 0.09)
    EAR_BASE = C(0.56, 0.54, -0.12); EAR_TIP = C(1.02, 1.56, -0.22)
    EAR_FWD = C(0.12, 0.12, 1.0)
    EYE_IRIS = (C(0.30, 0.17, 0.10), C(0.46, 0.28, 0.15))
    EYE_RING = BLACK
    EYE_SIZE = 1.0
    HEAD_TARGET = 340; EAR_TARGET = 60
    HAT = {'dy': -0.18, 'dz': -0.03}
    NECK_AT = [0, -1.05, -0.15]; SKIN = [-1.30, -0.95]
    MOUTH_W = 0.13; MOUTH_H = 0.28

    # ---- shapes
    def face(self, q):
        """The head without the chest: an animal's own."""
        return ellipsoid(q, self.HEAD_C, self.HEAD_R)

    def chest(self, q):
        c = ellipsoid(q, [0, -1.52, -0.10], [0.92, 0.64, 0.72])
        c = smin(c, ellipsoid(q, [0, -1.30, 0.36], [0.62, 0.46, 0.42]), 0.25)
        return smin(c, capsule(q, [0.22, -1.55, 0.55], [0.30, -1.92, 0.70], 0.20, 0.07), 0.12)

    def head_sdf(self, p):
        q = p.copy(); q[..., 0] = np.abs(p[..., 0])
        d = smin(self.face(q), self.chest(q), 0.30)
        d = smax(d, -2.08 - p[..., 1], 0.02)
        e = ellipsoid(q, [self.EYE[0], self.EYE[1], self.HEAD_R[2] - 0.06], [0.22 * self.EYE_SIZE, 0.24 * self.EYE_SIZE, 0.10])
        return smax(d, -e, 0.06)

    def ear_frame(self, side=1):
        b = self.EAR_BASE * [side, 1, 1]; t = self.EAR_TIP * [side, 1, 1]
        up = t - b; Ln = np.linalg.norm(up); up = up / Ln
        fwd = self.EAR_FWD * [side, 1, 1]; fwd = fwd - up * np.dot(fwd, up); fwd /= np.linalg.norm(fwd)
        return b, up, fwd, np.cross(up, fwd), Ln

    def ear_sdf(self, p, side=1):
        raise NotImplementedError

    def nose_sdf(self, p):
        q = p.copy(); q[..., 0] = np.abs(q[..., 0])
        return ellipsoid(q, self.NOSE_TIP + [0, 0.0, -0.06], self.NOSE_R)

    # ---- colour
    def head_colour(self, c, n): raise NotImplementedError
    def ear_colour(self, c, n, side): raise NotImplementedError
    def nose_colour(self, c, n):
        col = np.tile(self.NOSE_COL, (len(c), 1))
        return mix(col, self.NOSE_COL * 0.45 + 0.42, sm(0.55, 0.85, n[:, 1] * 0.75 + n[:, 2] * 0.45) * 0.8)
    NOSE_COL = DARK

    # ---- face details
    def eye_triangles(self, side):
        cx, cy = self.EYE[0] * side, self.EYE[1]
        Cn = np.array([cx, cy, surface_at(self.head_sdf, cx, cy) + 0.02])
        nrm = normal_at(self.head_sdf, Cn); nrm = nrm + np.array([0, 0, 1.4]); nrm /= np.linalg.norm(nrm)
        ux = np.cross([0, 1, 0], nrm); ux /= np.linalg.norm(ux); uy = np.cross(nrm, ux)
        k = self.EYE_SIZE
        at = lambda a, b, lift=0.0: Cn + ux * a * k + uy * b * k + nrm * lift
        tris = []
        tris += disc(at, 0, 0, 0.19, 0.21, 0.0, self.EYE_RING, 12)
        tris += disc(at, 0, -0.01, 0.16, 0.175, 0.004, self.EYE_IRIS[0], 10)
        tris += disc(at, 0, -0.06, 0.12, 0.09, 0.006, self.EYE_IRIS[1], 8)
        tris += disc(at, 0, -0.005, 0.095, 0.11, 0.008, BLACK, 8)
        tris += disc(at, -0.065, 0.08, 0.062, 0.062, 0.012, WHITE, 8, lit=0)
        tris += disc(at, 0.07, -0.08, 0.028, 0.028, 0.012, WHITE, 6, lit=0)
        return tris, Cn, nrm

    def on(self, x, y, lift=0.012):
        return np.array([x, y, surface_at(self.head_sdf, x, y) + lift])

    def stroke(self, tris, pts, w=0.016, col=DARK, lit=1, lift=0.012):
        P = [self.on(x, y, lift) for x, y in pts]
        for i in range(len(P) - 1):
            a, b = P[i], P[i + 1]; d = b - a; d /= np.linalg.norm(d)
            nrm = normal_at(self.head_sdf, (a + b) / 2); s = np.cross(nrm, d) * w
            q = [a - s, a + s, b + s, b - s]
            tris.append(([q[0], q[1], q[2]], col, lit)); tris.append(([q[0], q[2], q[3]], col, lit))

    def smile_triangles(self):
        """A small mouth under the nose: a short line down, then a curve each way, like a w."""
        tris = []
        y0 = self.NOSE_TIP[1] - self.NOSE_R[1] - 0.005
        y1 = y0 - 0.07
        self.stroke(tris, [(0, y0), (0, y1)])
        for s in (-1, 1):
            self.stroke(tris, [(0, y1), (0.035 * s, y1 - 0.037), (0.08 * s, y1 - 0.047), (0.125 * s, y1 - 0.030), (0.155 * s, y1)])
        return tris

    def extra_nose_triangles(self):
        """Flat details that move with the nose (whiskers)."""
        return []

    def spots(self):
        e = self.EYE; b, up, fwd, ax, Ln = self.ear_frame(1); mid = b + up * Ln * 0.5
        cheek_x = self.HEAD_R[0] * 0.87
        return [
            ['nose', 0, [0, round(float(self.NOSE_TIP[1]) - 0.02, 3), round(float(self.NOSE_TIP[2]) - 0.03, 3)], 0.26],
            ['eye', -1, [-float(e[0]), float(e[1]), 0.86], 0.30], ['eye', 1, [float(e[0]), float(e[1]), 0.86], 0.30],
            ['ear', -1, [round(-float(mid[0]), 3), round(float(mid[1]), 3), round(float(mid[2]), 3)], 0.46],
            ['ear', 1, [round(float(mid[0]), 3), round(float(mid[1]), 3), round(float(mid[2]), 3)], 0.46],
            ['head', 0, [0, 0.42, 0.62], 0.58],
            ['cheek', -1, [-round(cheek_x, 3), -0.56, 0.40], 0.42], ['cheek', 1, [round(cheek_x, 3), -0.56, 0.40], 0.42],
            ['chin', 0, [0, -0.92, 0.92], 0.26],
        ]

    # ---- build
    def build(self, stats=False):
        out = []
        def add(v, f, n, cols, part, lit=1):
            for k, t in enumerate(f): out.append((v[t[0]], v[t[1]], v[t[2]], n[k], cols[k], lit, part))
        def add_tris(tris, part, toward):
            for p, col, lit in tris:
                a, b, c = [np.array(x, float) for x in p]; nn = np.cross(b - a, c - a); l = np.linalg.norm(nn)
                if l < 1e-12: continue
                nn /= l
                if np.dot(nn, toward) < 0: b, c = c, b; nn = -nn
                out.append((a, b, c, nn, col, lit, part))
        v, f = mesh(self.head_sdf, [0, -2.12, -1.25], [1.65, 1.15, 1.55], 0.03)
        v, f = simplify(v, f, self.HEAD_TARGET, border=False)
        v, f = mirrored(v, f)
        f, n, cen = outward(v, f, self.head_sdf)
        add(v, f, n, jitter(self.head_colour(cen, n)), 0)
        v, f = mesh(self.nose_sdf, [0, self.NOSE_TIP[1] - 0.3, self.NOSE_TIP[2] - 0.35], [0.3, self.NOSE_TIP[1] + 0.25, self.NOSE_TIP[2] + 0.2], 0.01)
        v, f = simplify(v, f, 14, border=False)
        v, f = mirrored(v, f)
        f, n, cen = outward(v, f, self.nose_sdf)
        add(v, f, n, jitter(self.nose_colour(cen, n), 0.03), 1)
        add_tris(self.smile_triangles(), 1, np.array([0, -0.2, 1.0]))
        add_tris(self.extra_nose_triangles(), 1, np.array([0, 0, 1.0]))
        fn = lambda p: self.ear_sdf(p, 1)
        lo = np.minimum(self.EAR_BASE, self.EAR_TIP) - 0.7; hi = np.maximum(self.EAR_BASE, self.EAR_TIP) + 0.7
        v, f = mesh(fn, lo, hi, 0.025)
        v, f = simplify(v, f, self.EAR_TARGET, border=False)
        f, n, cen = outward(v, f, fn)
        cols = jitter(self.ear_colour(cen, n, 1))
        add(v, f, n, cols, 3)
        add(v * [-1, 1, 1], f[:, ::-1], n * [-1, 1, 1], cols, 2)
        eyes = {}
        for side, part in ((-1, 4), (1, 5)):
            tris, Cn, nrm = self.eye_triangles(side); eyes[side] = Cn; add_tris(tris, part, nrm)
        b, up, fwd, ax, Ln = self.ear_frame(-1)
        pivots = {'ear_l': np.round(b, 3).tolist(), 'ear_axis_l': np.round(ax, 3).tolist(), 'ear_up_l': np.round(up, 3).tolist(),
                  'eye_l': np.round(eyes[-1], 3).tolist(), 'nose': np.round(self.NOSE_TIP, 3).tolist()}
        top = self.NOSE_TIP[1] - self.NOSE_R[1] - 0.08
        mouth = {'top': [0, round(float(top), 3), round(float(surface_at(self.head_sdf, 0, top)) + 0.03, 3)], 'down': [0, -1, -0.45], 'h': self.MOUTH_H, 'w': self.MOUTH_W}
        pts = np.array([q for t in out for q in t[:3]])
        bounds = [round(float(pts[:, 0].min()), 2), round(float(pts[:, 0].max()), 2), round(float(pts[:, 1].min()), 2), round(float(pts[:, 1].max()), 2)]
        if stats: print(self.name, len(out), pivots, mouth, bounds)
        return out, pivots, mouth, bounds

    def export_js(self, path):
        tris, pivots, mouth, bounds = self.build()
        num = lambda x: '0' if abs(x) < 5e-4 else f'{float(x):.3f}'.rstrip('0').rstrip('.')
        rows = []
        for a, b, c, n, col, lit, part in tris:
            rgb = [int(round(float(v) * 255)) for v in np.clip(col, 0, 1)]
            rows.append('[' + ','.join(num(x) for x in [*a, *b, *c, *n]) + f',{rgb[0]},{rgb[1]},{rgb[2]},{lit},{part}]')
        js = (f'// Generated by tools/fox3d/pets.py ({self.name}). Do not edit by hand.\n'
              f'// {len(tris)} triangles: 9 position values, 3 normal values, red, green, blue (0 to 255), lit (0: flat colour), part.\n'
              f'export const NAME = {json.dumps(self.name)};\n'
              f'export const PARTS = {json.dumps(L.PARTS)};\n'
              f'export const PIVOTS = {json.dumps(pivots)};\n'
              f'export const SPOTS = {json.dumps(self.spots())};\n'
              f'export const MOUTH = {json.dumps(mouth)};\n'
              f'export const HAT = {json.dumps(self.HAT)};\n'
              f'export const NECK = {json.dumps(self.NECK_AT)};\n'
              f'export const SKIN = {json.dumps(self.SKIN)};\n'
              f'// left, right, bottom, top: where anywhere on the animal counts as touching it\n'
              f'export const BOUNDS = {json.dumps(bounds)};\n'
              'export const TRIANGLES = [\n' + ',\n'.join(rows) + '\n];\n')
        open(path, 'w').write(js)
        return f'{path}: {len(tris)} triangles, {len(js)} bytes'


def oval_ear(self, p, side, W, cL, hL, th, cup):
    """An ear as a flattened oval along its own length: floppy, long or round."""
    b, up, fwd, ax, Ln = self.ear_frame(side)
    u, v, w = ear_local(p, b, up, fwd, ax, Ln)
    un = np.clip(u / W, -1, 1)
    w2 = w + cup * (1 - un ** 2)
    q = np.stack([u, v, w2], -1)
    return ellipsoid(q, [0, cL * Ln, 0], [W, hL * Ln, th])


# ------------------------------------------------------------------ the puppy
class Puppy(Pet):
    """Golden with a cream blaze, muzzle and bib, soft floppy brown ears, a patch round one eye, a big nose."""
    name = 'puppy'
    HEAD_C = C(0, -0.06, 0); HEAD_R = C(1.12, 0.98, 0.94)
    EYE = C(0.46, -0.20)
    NOSE_TIP = C(0, -0.50, 1.33); NOSE_R = C(0.19, 0.13, 0.11)
    EAR_BASE = C(0.78, 0.50, -0.02); EAR_TIP = C(1.36, -0.66, 0.16)
    EAR_FWD = C(0.75, 0.15, 0.65)
    EYE_IRIS = (C(0.28, 0.16, 0.08), C(0.44, 0.27, 0.13))
    HAT = {'dy': -0.12, 'dz': -0.03}
    GOLD = C(0.93, 0.71, 0.42); GOLD_DK = C(0.82, 0.56, 0.30); GOLD_LT = C(0.97, 0.80, 0.55)
    CREAM = C(1.0, 0.95, 0.86); BROWN = C(0.52, 0.32, 0.20); BROWN_DK = C(0.40, 0.24, 0.15)

    def face(self, q):
        d = ellipsoid(q, self.HEAD_C, self.HEAD_R)
        d = smin(d, ellipsoid(q, [0, 0.14, 0.40], [0.68, 0.52, 0.48]), 0.35)       # a full forehead
        d = smin(d, ellipsoid(q, [0.62, -0.50, 0.32], [0.52, 0.46, 0.50]), 0.35)   # round cheeks
        d = smin(d, ellipsoid(q, [0, -0.62, 0.86], [0.48, 0.33, 0.46]), 0.24)       # a big soft muzzle
        d = smin(d, ellipsoid(q, [0.20, -0.74, 0.92], [0.24, 0.20, 0.26]), 0.10)    # the jowls
        return d

    def ear_sdf(self, p, side=1):
        return oval_ear(self, p, side, W=0.40, cL=0.50, hL=0.58, th=0.10, cup=-0.05)

    def head_colour(self, c, n):
        x, y, z = c[:, 0], c[:, 1], c[:, 2]; ax = np.abs(x)
        col = mix(np.tile(self.GOLD, (len(c), 1)), self.GOLD_DK, sm(0.55, 1.1, ax) * 0.55 + sm(0.2, -0.5, z) * 0.35)
        col = mix(col, self.GOLD_LT, sm(0.45, 0.0, ax) * sm(-0.3, 0.6, y) * sm(0.2, 0.8, z) * 0.6)
        blaze = sm(0.16 + 0.10 * sm(-0.1, -0.45, y), 0.06, ax) * sm(0.75, 0.55, y) * sm(0.3, 0.7, z)          # a white stripe down the forehead
        muzzle = sm(-0.36, -0.48, y - 0.10 * sm(0.0, 0.5, ax)) * sm(0.45, 0.72, z)
        chin = sm(-0.80, -0.90, y) * sm(-1.15, -1.0, y) * sm(0.1, 0.4, z) * sm(0.6, 0.35, ax)
        bib = sm(-0.95, -1.15, y) * sm(0.52, 0.32, ax + 0.18 * sm(-1.3, -2.0, y)) * sm(-0.05, 0.30, z)
        col = mix(col, self.CREAM, np.maximum.reduce([blaze, muzzle, chin, bib]))
        # a brown patch round its left eye (the viewer's right)
        dp = length((c - [0.48, -0.16, 0.80]) / [1.0, 0.85, 1.0])
        col = mix(col, self.BROWN, sm(0.36, 0.26, dp) * sm(0.15, 0.30, x) * 0.92)
        db = [length((c - [0.62 * s, -0.48, 0.74]) / [1.0, 0.7, 1.0]) for s in (-1, 1)]
        col = mix(col, C(0.99, 0.70, 0.62), sm(0.18, 0.07, np.minimum(*db)) * 0.40)
        return col

    def ear_colour(self, c, n, side):
        b, up, fwd, ax, Ln = self.ear_frame(side)
        v = np.sum((c - b) * up, -1) / Ln
        col = mix(np.tile(self.BROWN, (len(c), 1)), self.BROWN_DK, sm(0.3, 1.0, v) * 0.6)
        inside = sm(-0.1, -0.5, np.sum(n * ax, -1) * side)
        return mix(col, C(0.62, 0.42, 0.30), inside * 0.5)

    NOSE_COL = C(0.12, 0.08, 0.07)


# ------------------------------------------------------------------ the kitten
class Kitten(Pet):
    """A grey tabby: stripes on the forehead and cheeks, a white muzzle and bib, green eyes, a pink nose, whiskers."""
    name = 'kitten'
    HEAD_C = C(0, -0.08, 0); HEAD_R = C(1.14, 0.94, 0.90)
    EYE = C(0.47, -0.20); EYE_SIZE = 1.08
    NOSE_TIP = C(0, -0.50, 1.06); NOSE_R = C(0.095, 0.065, 0.06)
    EAR_BASE = C(0.60, 0.56, -0.10); EAR_TIP = C(0.94, 1.36, -0.16)
    EYE_IRIS = (C(0.33, 0.58, 0.22), C(0.55, 0.78, 0.30))
    GREY = C(0.66, 0.66, 0.70); GREY_DK = C(0.44, 0.44, 0.49); STRIPE = C(0.34, 0.34, 0.39)
    WHITE_F = C(0.98, 0.97, 0.95); PINK = C(0.97, 0.66, 0.70); EAR_IN = C(0.98, 0.80, 0.82)
    NOSE_COL = C(0.93, 0.55, 0.60)

    def face(self, q):
        d = ellipsoid(q, self.HEAD_C, self.HEAD_R)
        d = smin(d, ellipsoid(q, [0, 0.10, 0.40], [0.64, 0.50, 0.44]), 0.35)
        d = smin(d, ellipsoid(q, [0.70, -0.46, 0.22], [0.58, 0.46, 0.50]), 0.35)    # wide cat cheeks
        d = smin(d, capsule(q, [0.98, -0.44, 0.06], [1.32, -0.56, -0.02], 0.20, 0.07), 0.12)
        d = smin(d, ellipsoid(q, [0.15, -0.60, 0.80], [0.21, 0.16, 0.17]), 0.10)     # the whisker pads
        d = smin(d, ellipsoid(q, [0, -0.74, 0.74], [0.16, 0.10, 0.14]), 0.10)        # a small chin
        return d

    def ear_sdf(self, p, side=1):
        b, up, fwd, ax, Ln = self.ear_frame(side)
        u, v, w = ear_local(p, b, up, fwd, ax, Ln); v = v / Ln
        t1 = np.clip(1 - v, 0, 1)
        hw = 0.46 * t1 ** 0.85 + 0.02
        un = np.clip(u / np.maximum(hw, 1e-3), -1, 1)
        cup = 0.12 * (1 - un ** 2) * t1 ** 0.6
        th = 0.07 + 0.05 * t1
        d = smax(np.abs(u) - hw, np.abs(w + cup - 0.03) - th, 0.04)
        return smax(d, np.maximum(-v * Ln - 0.30, (v - 0.98) * Ln), 0.06)

    def head_colour(self, c, n):
        x, y, z = c[:, 0], c[:, 1], c[:, 2]; ax = np.abs(x)
        col = mix(np.tile(self.GREY, (len(c), 1)), self.GREY_DK, sm(0.55, 1.1, ax) * 0.5 + sm(0.2, -0.5, z) * 0.35)
        # tabby stripes: three down the forehead, two curving across each cheek
        fore = sm(-0.05, 0.25, y) * sm(0.2, 0.6, z)
        bands = 0.5 + 0.5 * np.cos(ax * 15.0 + 0.3 * y)
        col = mix(col, self.STRIPE, sm(0.62, 0.88, bands) * fore * sm(0.72, 0.4, ax) * 0.85)
        cheekb = 0.5 + 0.5 * np.cos((y + 0.25 * ax) * 18.0)
        col = mix(col, self.STRIPE, sm(0.7, 0.92, cheekb) * sm(0.62, 0.85, ax) * sm(-0.75, -0.25, y) * 0.75)
        muzzle = sm(-0.36, -0.46, y - 0.12 * sm(0.0, 0.4, ax)) * sm(0.55, 0.78, z) * sm(0.45, 0.30, ax)
        chin = sm(-0.66, -0.76, y) * sm(-1.15, -1.0, y) * sm(0.1, 0.4, z) * sm(0.55, 0.35, ax)
        bib = sm(-0.92, -1.12, y) * sm(0.50, 0.30, ax + 0.18 * sm(-1.3, -2.0, y)) * sm(-0.05, 0.30, z)
        col = mix(col, self.WHITE_F, np.maximum.reduce([muzzle, chin, bib]))
        db = [length((c - [0.68 * s, -0.46, 0.68]) / [1.0, 0.7, 1.0]) for s in (-1, 1)]
        col = mix(col, self.PINK, sm(0.17, 0.07, np.minimum(*db)) * 0.40)
        return col

    def ear_colour(self, c, n, side):
        b, up, fwd, ax, Ln = self.ear_frame(side)
        q = c - b; v = np.sum(q * up, -1) / Ln; u = np.sum(q * ax, -1)
        hw = 0.46 * np.clip(1 - v, 0, 1) ** 0.85 + 0.02; un = np.abs(u) / hw
        front = sm(-0.1, 0.3, np.sum(n * fwd, -1))
        back = mix(np.tile(self.GREY_DK, (len(c), 1)), self.STRIPE, sm(0.5, 0.85, v))
        inner = mix(np.tile(self.PINK, (len(c), 1)), self.EAR_IN, sm(0.35, 0.75, un))
        return mix(back, mix(inner, self.GREY, sm(0.80, 0.95, un)), front)

    def extra_nose_triangles(self):
        """Three whiskers each side, from the whisker pads outwards, thin and pale."""
        tris = []; col = C(0.97, 0.97, 0.98)
        for s in (-1, 1):
            for k, (dy, rise) in enumerate(((0.04, 0.10), (-0.02, 0.0), (-0.08, -0.10))):
                a = np.array([0.24 * s, -0.58 + dy, 0.0]); a[2] = surface_at(self.head_sdf, a[0], a[1]) + 0.02
                b = a + np.array([0.78 * s, rise, -0.14])
                d = b - a; d /= np.linalg.norm(d); side = np.cross([0, 0, 1], d) * 0.008
                q = [a - side, a + side, b + side * 0.4, b - side * 0.4]
                tris.append(([q[0], q[1], q[2]], col, 0)); tris.append(([q[0], q[2], q[3]], col, 0))
        return tris


# ------------------------------------------------------------------ the bunny
class Bunny(Pet):
    """A fawn bunny with a cream muzzle and belly, long upright ears, pink inside, a small pink nose."""
    name = 'bunny'
    HEAD_C = C(0, -0.10, 0); HEAD_R = C(1.04, 0.94, 0.90)
    EYE = C(0.46, -0.22)
    NOSE_TIP = C(0, -0.50, 1.04); NOSE_R = C(0.085, 0.06, 0.055)
    EAR_BASE = C(0.34, 0.66, -0.16); EAR_TIP = C(0.58, 2.02, -0.34)
    EAR_FWD = C(0.10, 0.10, 1.0)
    HAT = {'dy': -0.20, 'dz': -0.05}
    FAWN = C(0.83, 0.66, 0.52); FAWN_DK = C(0.70, 0.52, 0.40); FAWN_LT = C(0.90, 0.76, 0.63)
    CREAM = C(1.0, 0.96, 0.90); PINK = C(0.97, 0.68, 0.72); EAR_IN = C(0.98, 0.84, 0.84)
    NOSE_COL = C(0.92, 0.55, 0.62)
    EAR_TARGET = 80

    def face(self, q):
        d = ellipsoid(q, self.HEAD_C, self.HEAD_R)
        d = smin(d, ellipsoid(q, [0, 0.08, 0.38], [0.60, 0.50, 0.44]), 0.35)
        d = smin(d, ellipsoid(q, [0.64, -0.56, 0.24], [0.56, 0.48, 0.50]), 0.38)    # chubby cheeks, low
        d = smin(d, ellipsoid(q, [0.13, -0.60, 0.78], [0.20, 0.17, 0.17]), 0.10)    # the muzzle, in two
        return d

    def ear_sdf(self, p, side=1):
        return oval_ear(self, p, side, W=0.27, cL=0.52, hL=0.55, th=0.09, cup=0.10)

    def head_colour(self, c, n):
        x, y, z = c[:, 0], c[:, 1], c[:, 2]; ax = np.abs(x)
        col = mix(np.tile(self.FAWN, (len(c), 1)), self.FAWN_DK, sm(0.55, 1.05, ax) * 0.5 + sm(0.2, -0.5, z) * 0.35)
        col = mix(col, self.FAWN_LT, sm(0.45, 0.0, ax) * sm(-0.3, 0.6, y) * sm(0.2, 0.8, z) * 0.6)
        muzzle = sm(-0.38, -0.48, y - 0.10 * sm(0.0, 0.4, ax)) * sm(0.50, 0.74, z) * sm(0.50, 0.32, ax)
        chin = sm(-0.68, -0.78, y) * sm(-1.15, -1.0, y) * sm(0.1, 0.4, z) * sm(0.55, 0.35, ax)
        bib = sm(-0.92, -1.12, y) * sm(0.56, 0.34, ax + 0.18 * sm(-1.3, -2.0, y)) * sm(-0.05, 0.30, z)
        col = mix(col, self.CREAM, np.maximum.reduce([muzzle, chin, bib]))
        db = [length((c - [0.62 * s, -0.50, 0.70]) / [1.0, 0.7, 1.0]) for s in (-1, 1)]
        col = mix(col, self.PINK, sm(0.20, 0.08, np.minimum(*db)) * 0.50)
        return col

    def ear_colour(self, c, n, side):
        b, up, fwd, ax, Ln = self.ear_frame(side)
        q = c - b; v = np.sum(q * up, -1) / Ln; u = np.sum(q * ax, -1)
        prof = 0.27 * np.sqrt(np.clip(1 - ((v - 0.52) / 0.55) ** 2, 0, 1)) + 1e-3; un = np.abs(u) / prof
        front = sm(-0.1, 0.3, np.sum(n * fwd, -1))
        back = mix(np.tile(self.FAWN, (len(c), 1)), self.FAWN_DK, sm(0.6, 1.0, v) * 0.5)
        inner = mix(np.tile(self.PINK, (len(c), 1)), self.EAR_IN, sm(0.45, 0.85, un))
        return mix(back, mix(inner, self.FAWN, sm(0.85, 0.98, un)), front * sm(0.05, 0.18, v))


# ------------------------------------------------------------------ the panda
class Panda(Pet):
    """White with black round ears, black patches round the eyes, a black nose and black shoulders."""
    name = 'panda'
    HEAD_C = C(0, -0.08, 0); HEAD_R = C(1.16, 0.98, 0.94)
    EYE = C(0.46, -0.22)
    NOSE_TIP = C(0, -0.54, 1.22); NOSE_R = C(0.16, 0.10, 0.09)
    EAR_BASE = C(0.66, 0.66, -0.20); EAR_TIP = C(0.90, 1.24, -0.26)
    EAR_FWD = C(0.15, 0.2, 1.0)
    EYE_IRIS = (C(0.20, 0.13, 0.09), C(0.34, 0.22, 0.14))
    EYE_RING = C(0.03, 0.03, 0.035)
    WHITE_F = C(0.97, 0.97, 0.95); WHITE_SH = C(0.88, 0.89, 0.90); INK = C(0.13, 0.13, 0.15)

    def face(self, q):
        d = ellipsoid(q, self.HEAD_C, self.HEAD_R)
        d = smin(d, ellipsoid(q, [0, 0.12, 0.40], [0.68, 0.52, 0.46]), 0.35)
        d = smin(d, ellipsoid(q, [0.68, -0.50, 0.28], [0.58, 0.48, 0.52]), 0.38)
        d = smin(d, ellipsoid(q, [0, -0.64, 0.80], [0.42, 0.29, 0.42]), 0.22)
        return d

    def ear_sdf(self, p, side=1):
        return oval_ear(self, p, side, W=0.38, cL=0.50, hL=0.62, th=0.15, cup=0.04)

    def head_colour(self, c, n):
        x, y, z = c[:, 0], c[:, 1], c[:, 2]; ax = np.abs(x)
        col = mix(np.tile(self.WHITE_F, (len(c), 1)), self.WHITE_SH, sm(0.6, 1.15, ax) * 0.6 + sm(0.2, -0.5, z) * 0.4)
        # the patches: tilted ovals round the eyes, lower at the outside
        q = c - np.stack([np.sign(x) * self.EYE[0], np.full_like(x, self.EYE[1] - 0.02), np.full_like(x, 0.8)], -1)
        ang = -0.55 * np.sign(x)
        qx = q[:, 0] * np.cos(ang) - q[:, 1] * np.sin(ang); qy = q[:, 0] * np.sin(ang) + q[:, 1] * np.cos(ang)
        patch = np.sqrt((qx / 0.30) ** 2 + (qy / 0.21) ** 2 + (q[:, 2] / 0.6) ** 2)
        col = mix(col, self.INK, sm(1.05, 0.92, patch) * sm(0.2, 0.5, z))
        # black shoulders and arms, round the sides of the chest, the bib white
        sh = sm(-1.05, -1.30, y) * sm(0.32, 0.55, ax + 0.25 * sm(-1.4, -1.9, y)) * (1 - sm(0.45, 0.70, z) * sm(0.40, 0.20, ax))
        col = mix(col, self.INK, sh)
        return col

    def ear_colour(self, c, n, side):
        return np.tile(self.INK, (len(c), 1)) * (1 + 0.15 * np.clip(n[:, 1:2], 0, 1))

    NOSE_COL = C(0.10, 0.10, 0.11)


PETS = {p.name: p for p in (Puppy(), Kitten(), Bunny(), Panda())}


# ------------------------------------------------------------------ previews
def preview(tris, path, yaw=-0.24, pitch=0.08, size=420):
    """The renderer's light, drawn back to front: a picture to look at, not the app's."""
    from PIL import Image, ImageDraw
    KEY = np.array([-0.45, 0.55, 0.70]); KEY /= np.linalg.norm(KEY); FILL = np.array([0.7, 0.1, 0.6]); FILL /= np.linalg.norm(FILL)
    cy, sy, cp, sp = math.cos(yaw), math.sin(yaw), math.cos(pitch), math.sin(pitch)
    def rot(v):
        x, y, z = v[..., 0], v[..., 1], v[..., 2]
        x1 = x * cy + z * sy; z1 = -x * sy + z * cy
        return np.stack([x1, y * cp - z1 * sp, y * sp + z1 * cp], -1)
    img = Image.new('RGB', (size, size), (22, 26, 34)); d = ImageDraw.Draw(img)
    K = size / 5.0; ox, oy = size / 2, size / 2 - 0.12 * K
    items = []
    for a, b, c, n, col, lit, part in tris:
        P = rot(np.array([a, b, c])); N = rot(np.array(n))
        if N[2] <= 0 and lit: continue
        dd = max(N @ KEY, 0); ff = max(N @ FILL, 0)
        rgb = np.array(col) * (0.70 + 0.38 * dd + 0.10 * ff) + np.array([0.035, 0.018, 0]) * (1 - dd)
        if not lit: rgb = np.array(col)
        rgb = tuple(int(min(1, v) * 255) for v in rgb)
        items.append((P[:, 2].mean() + (0.02 if not lit or part in (1, 4, 5) else 0), [(ox + p[0] * K, oy - p[1] * K) for p in P], rgb))
    for _, pts, rgb in sorted(items, key=lambda t: t[0]): d.polygon(pts, fill=rgb)
    img.save(path)


if __name__ == '__main__':
    args = [a for a in sys.argv[1:] if not a.startswith('-')]
    here = os.path.dirname(os.path.abspath(__file__))
    if '--preview' in sys.argv:
        out = args.pop(0) if args else '/tmp/pets'
        os.makedirs(out, exist_ok=True)
        for name in (args or PETS):
            tris = PETS[name].build(stats=True)[0]
            preview(tris, os.path.join(out, name + '-front.png'))
            preview(tris, os.path.join(out, name + '-side.png'), yaw=-1.1)
        sys.exit(0)
    dest = os.path.normpath(os.path.join(here, '../../src/js/pets'))
    os.makedirs(dest, exist_ok=True)
    for name in (args or PETS):
        print(PETS[name].export_js(os.path.join(dest, name + '-mesh.js')))

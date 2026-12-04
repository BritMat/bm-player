"""
The geometric fox (v3.63.0): the design source for the welcome screen's fox.

A low-poly fox in the faceted "polygon art" style, made to be charming and
pettable rather than wild: a big round head, a short snout with a button
nose and a small smile, big shiny eyes, round fluffy cheeks, big soft ears
with rounded tips, and a small round chest with a fluffy bib. A few hundred
flat facets, each its own shade of warm orange, cream or pink.

How it is made: the fox is first modelled as smooth shapes (a signed
distance function: for each point, how far it is from the surface), turned
into a fine mesh by marching cubes, then simplified to a few hundred facets,
which keeps detail where the surface bends. Only the right half is modelled
and simplified; the left is its mirror, so the face is symmetrical. Each
facet takes its colour from where its centre lies, shifted a little at
random so neighbouring facets differ, the way the style looks. The eyes,
the glints and the little mouth are flat layers on the face.

It is drawn by the same renderer as the fox before it (src/js/fox3d.js):
the head (with the chest, which the renderer keeps still as the head turns
at the neck), the nose (with the mouth), each ear, each eye. Units: x to the
right, y up, z towards the viewer; the chest's flat base at y -2.08, the
neck's pivot under the head (NECK_AT). The file it writes also says where
the parts are for play, where the mouth opens, where the Snow hat sits and
where the neck bends.

    python3 lowpoly.py                 # writes ../../src/js/fox3d-mesh.js
    python3 lowpoly.py --stats         # counts only
    python3 lowpoly.py out.js --amber --no-blush   # other eyes, no blush, for comparing
"""
import sys, json, math
import numpy as np
from skimage import measure
import pyfqmr

RNG = np.random.default_rng(7)

# ---------------------------------------------------------------- shapes
def length(v): return np.sqrt(np.sum(v * v, axis=-1))
def ellipsoid(p, c, r):
    q = (p - np.array(c)) / np.array(r)
    k0 = length(q); k1 = length(q / np.array(r))
    return k0 * (k0 - 1.0) / np.maximum(k1, 1e-6)
def capsule(p, a, b, ra, rb):
    a = np.array(a, float); b = np.array(b, float); pa = p - a; ba = b - a
    h = np.clip(np.sum(pa * ba, -1) / np.dot(ba, ba), 0, 1)
    return length(pa - ba * h[..., None]) - (ra + (rb - ra) * h)
def smin(a, b, k):
    h = np.clip(0.5 + 0.5 * (b - a) / k, 0, 1)
    return b + (a - b) * h - k * h * (1 - h)
def smax(a, b, k): return -smin(-a, -b, k)
def taper(p, z0, z1, top, bot, hw, k, pw=0.85):
    """A snout along z: between z0 and z1 an elliptical cross-section whose top, bottom and half
    width go from the first value given to the second."""
    x, y, z = p[..., 0], p[..., 1], p[..., 2]
    t = np.clip((z - z0) / (z1 - z0), 0, 1)
    tp = top[0] + (top[1] - top[0]) * t; bt = bot[0] + (bot[1] - bot[0]) * t
    w = hw[0] + (hw[1] - hw[0]) * t ** pw
    yc = (tp + bt) / 2; hh = (tp - bt) / 2
    e = np.sqrt((x / w) ** 2 + ((y - yc) / hh) ** 2) - 1
    return smax(e * np.minimum(w, hh), np.maximum(z0 - z, z - z1), k)

# ---------------------------------------------------------------- meshing
def mesh(fn, lo, hi, step):
    lo = np.array(lo, float); hi = np.array(hi, float)
    n = np.ceil((hi - lo) / step).astype(int) + 1
    xs = [lo[i] + np.arange(n[i]) * step for i in range(3)]
    vol = fn(np.stack(np.meshgrid(*xs, indexing='ij'), -1))
    v, f, _, _ = measure.marching_cubes(vol, 0.0, spacing=(step, step, step))
    return v + lo, f

def simplify(v, f, target, border=True):
    s = pyfqmr.Simplify()
    s.setMesh(v.astype(np.float64), f.astype(np.int32))
    s.simplify_mesh(target_count=target, aggressiveness=7, preserve_border=border, verbose=False)
    v2, f2, _ = s.getMesh()
    return np.asarray(v2), np.asarray(f2)

def seam_to_zero(v, f):
    """After simplifying a half freely, its open edge (the seam) is put back on x = 0."""
    e = np.sort(np.vstack([f[:, [0, 1]], f[:, [1, 2]], f[:, [2, 0]]]), 1)
    u, cnt = np.unique(e, axis=0, return_counts=True)
    edge = np.unique(u[cnt == 1])
    v = v.copy(); v[edge, 0] = 0.0
    return v

def mirrored(v, f):
    """A right half (open along x = 0) and its mirror, joined along the seam."""
    v = seam_to_zero(v, f)
    vm = v * [-1, 1, 1]; fm = f[:, ::-1] + len(v)
    V = np.vstack([v, vm]); F = np.vstack([f, fm])
    # weld the seam's points to their twins
    key = {}
    remap = np.arange(len(V))
    for i, p in enumerate(V):
        if p[0] == 0.0:
            k = (round(p[1], 6), round(p[2], 6))
            if k in key: remap[i] = key[k]
            else: key[k] = i
    F = remap[F]
    F = F[(F[:, 0] != F[:, 1]) & (F[:, 1] != F[:, 2]) & (F[:, 0] != F[:, 2])]
    return V, F

def outward(v, f, fn):
    """Each triangle wound so its normal points out of the shape (checked against fn)."""
    a, b, c = v[f[:, 0]], v[f[:, 1]], v[f[:, 2]]
    n = np.cross(b - a, c - a); l = np.maximum(length(n), 1e-12); n = n / l[:, None]
    cen = (a + b + c) / 3
    out = fn(cen + n * 0.01) > fn(cen - n * 0.01)
    f = f.copy(); f[~out] = f[~out][:, ::-1]; n[~out] *= -1
    return f, n, cen

VARIANT = {'eyes': 'dark', 'blush': True}          # changed from the command line for previews

# Where things are. A big round head, a short snout, the chest under it.
HEAD_C = np.array([0.0, -0.08, 0.0]); HEAD_R = np.array([1.10, 0.96, 0.92])
EYE = np.array([0.47, -0.25])                  # the right eye's x and y; z is found on the surface
NOSE_TIP = np.array([0.0, -0.56, 1.25])
EAR_BASE = np.array([0.56, 0.54, -0.12]); EAR_TIP = np.array([1.02, 1.56, -0.22])

def blob(p, a, b, ra, rb=0.07):
    """A soft tuft: thick at a, rounded off at b."""
    return capsule(p, a, b, ra, rb)

def head_sdf(p):
    """The head with the chest under it, as one surface (the renderer turns the head at the neck)."""
    q = p.copy(); q[..., 0] = np.abs(p[..., 0])                               # symmetrical
    d = ellipsoid(q, HEAD_C, HEAD_R)                                          # the head: big and round
    d = smin(d, ellipsoid(q, [0, 0.12, 0.42], [0.66, 0.52, 0.46]), 0.35)       # a full forehead
    d = smin(d, ellipsoid(q, [0.70, -0.50, 0.28], [0.54, 0.46, 0.50]), 0.35)   # round cheeks
    for a, b, r in (([0.92, -0.42, 0.10], [1.34, -0.50, 0.00], 0.22),       # fluffy cheek tufts, rounded
                    ([0.86, -0.72, 0.16], [1.22, -0.92, 0.06], 0.22)):
        d = smin(d, blob(q, a, b, r), 0.12)
    d = smin(d, ellipsoid(q, [0, -0.66, 0.84], [0.38, 0.27, 0.42]), 0.20)       # a short snout
    # the chest: small and round, a fluffy bib in front, flat underneath
    c = ellipsoid(q, [0, -1.52, -0.10], [0.92, 0.64, 0.72])
    c = smin(c, ellipsoid(q, [0, -1.30, 0.36], [0.62, 0.46, 0.42]), 0.25)
    c = smin(c, blob(q, [0.22, -1.55, 0.55], [0.30, -1.92, 0.70], 0.20), 0.12)
    d = smin(d, c, 0.30)
    d = smax(d, -2.08 - p[..., 1], 0.02)
    # shallow round hollows where the eyes sit
    e = ellipsoid(q, [EYE[0], EYE[1], 0.86], [0.22, 0.24, 0.10])
    return smax(d, -e, 0.06)

def ear_frame(side=1):
    b = EAR_BASE * [side, 1, 1]; t = EAR_TIP * [side, 1, 1]
    up = t - b; L = np.linalg.norm(up); up = up / L
    fwd = np.array([0.12 * side, 0.12, 1.0]); fwd -= up * np.dot(fwd, up); fwd /= np.linalg.norm(fwd)
    return b, up, fwd, np.cross(up, fwd), L

def ear_sdf(p, side=1):
    """A big soft triangle with a rounded tip, cupped to the front."""
    b, up, fwd, ax, L = ear_frame(side)
    q = p - b
    v = np.sum(q * up, -1) / L; u = np.sum(q * ax, -1); w = np.sum(q * fwd, -1)
    t1 = np.clip(1 - v, 0, 1)
    hw = 0.50 * t1 ** 0.75 + 0.02
    un = np.clip(u / np.maximum(hw, 1e-3), -1, 1)
    cup = 0.14 * (1 - un ** 2) * t1 ** 0.6
    th = 0.07 + 0.05 * t1
    d = smax(np.abs(u) - hw, np.abs(w + cup - 0.03) - th, 0.05)
    return smax(d, np.maximum(-v * L - 0.32, (v - 0.97) * L), 0.10)          # a rounded tip

def nose_sdf(p):
    q = p.copy(); q[..., 0] = np.abs(q[..., 0])
    return ellipsoid(q, NOSE_TIP + [0, 0.0, -0.06], [0.14, 0.10, 0.09])       # a button

# ---------------------------------------------------------------- colour
ORANGE = np.array([0.97, 0.56, 0.21]); ORANGE_LT = np.array([1.0, 0.69, 0.36]); ORANGE_DK = np.array([0.91, 0.43, 0.14])
CREAM = np.array([1.0, 0.95, 0.88]); WHITE = np.array([1.0, 0.98, 0.95]); BLUSH = np.array([0.99, 0.72, 0.68])
EAR_IN = np.array([0.99, 0.86, 0.80]); EAR_PINK = np.array([0.96, 0.72, 0.70]); TIP = np.array([0.42, 0.25, 0.18])
DARK = np.array([0.16, 0.10, 0.09]); BLACK = np.array([0.07, 0.05, 0.05])
def sm(a, b, x): t = np.clip((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t)
def mix(a, b, t): t = np.asarray(t); t = t[:, None] if t.ndim == 1 else t; return a * (1 - t) + np.asarray(b) * t

def head_colour(c, n):
    x, y, z = c[:, 0], c[:, 1], c[:, 2]; ax = np.abs(x)
    col = mix(np.tile(ORANGE, (len(c), 1)), ORANGE_DK, sm(0.55, 1.05, ax) * 0.6 + sm(0.2, -0.5, z) * 0.35)
    col = mix(col, ORANGE_LT, sm(0.45, 0.0, ax) * sm(-0.3, 0.6, y) * sm(0.2, 0.8, z) * 0.7)     # the forehead, lighter
    # cream: the snout below an orange stripe down its top, the lower cheeks and their tufts, the chin, the bib
    stripe = sm(0.17, 0.08, ax) * sm(-0.60, -0.48, y)                     # orange down the snout to just above the nose
    snout = sm(-0.42, -0.54, y - 0.18 * sm(0.0, 0.45, ax)) * sm(0.45, 0.75, z) * (1 - stripe)
    cheek = sm(0.04, -0.08, y - (-0.55 - 0.08 * sm(0.5, 1.2, ax))) * sm(0.30, 0.50, ax) * sm(-0.35, 0.05, z) * sm(-1.22, -1.02, y)
    chin = sm(-0.78, -0.88, y) * sm(-1.15, -1.0, y) * sm(0.1, 0.4, z) * sm(0.55, 0.35, ax)
    bib = sm(-0.95, -1.15, y) * sm(0.48, 0.30, ax + 0.18 * sm(-1.3, -2.0, y)) * sm(-0.05, 0.30, z)
    w = np.maximum.reduce([snout, cheek, chin, bib])
    col = mix(col, CREAM, w)
    col = mix(col, WHITE, w * sm(-0.8, -1.4, y) * 0.5)
    if VARIANT['blush']:
        for s in (-1, 1):
            db = length((c - [0.66 * s, -0.50, 0.70]) / [1.0, 0.7, 1.0])
            col = mix(col, BLUSH, sm(0.20, 0.08, db) * 0.55)
    return col

def ear_colour(c, n, side):
    b, up, fwd, ax, L = ear_frame(side)
    q = c - b; v = np.sum(q * up, -1) / L; u = np.sum(q * ax, -1)
    hw = 0.50 * np.clip(1 - v, 0, 1) ** 0.75 + 0.02; un = np.abs(u) / hw
    front = sm(-0.1, 0.3, np.sum(n * fwd, -1))
    back = mix(np.tile(ORANGE_DK, (len(c), 1)), TIP, sm(0.55, 0.78, v))         # orange behind, soft brown tips
    inner = mix(np.tile(EAR_PINK, (len(c), 1)), EAR_IN, sm(0.35, 0.75, un))     # pink inside, cream fluff at the edges
    inner = mix(inner, EAR_IN, sm(0.22, 0.05, v))
    rim = sm(0.80, 0.95, un)
    col = mix(back, mix(inner, ORANGE, rim), front)
    return mix(col, TIP, sm(0.62, 0.80, v) * (1 - 0.5 * front))

def nose_colour(c, n):
    col = np.tile(DARK, (len(c), 1))
    return mix(col, np.array([0.48, 0.40, 0.38]), sm(0.55, 0.85, n[:, 1] * 0.75 + n[:, 2] * 0.45) * 0.8)   # the shine on top

def jitter(col, amt=0.05):
    """Neighbouring facets a little different: brighter or darker, a touch warmer or cooler."""
    k = 1 + RNG.uniform(-amt, amt, len(col))[:, None]
    h = RNG.uniform(-0.02, 0.02, len(col))
    out = col * k; out[:, 0] += h; out[:, 2] -= h
    return np.clip(out, 0, 1)

# ---------------------------------------------------------------- face details
def surface_at(fn, x, y, z0=1.8, z1=-0.5):
    zs = np.linspace(z0, z1, 5000)
    P = np.stack([np.full_like(zs, x), np.full_like(zs, y), zs], -1)
    i = int(np.argmax(fn(P) < 0)); return zs[i]

def normal_at(fn, p, e=0.01):
    g = np.array([(fn(np.array([p + d])) - fn(np.array([p - d])))[0] for d in np.eye(3) * e])
    return g / np.linalg.norm(g)

def disc(at, cx, cy, rx, ry, lift, col, n=10, lit=1):
    c = at(cx, cy, lift)
    pts = [at(cx + rx * math.cos(t), cy + ry * math.sin(t), lift) for t in np.linspace(0, 2 * math.pi, n + 1)[:-1]]
    return [([c, pts[i], pts[(i + 1) % n]], col, lit) for i in range(n)]

def eye_triangles(side):
    """A big shiny eye, flat layers on the face: a dark ring, the iris, the pupil and two glints."""
    cx, cy = EYE[0] * side, EYE[1]
    C = np.array([cx, cy, surface_at(head_sdf, cx, cy) + 0.02])
    nrm = normal_at(head_sdf, C); nrm = nrm + np.array([0, 0, 1.4]); nrm /= np.linalg.norm(nrm)
    ux = np.cross([0, 1, 0], nrm); ux /= np.linalg.norm(ux); uy = np.cross(nrm, ux)
    at = lambda a, b, lift=0.0: C + ux * a + uy * b + nrm * lift
    tris = []
    tris += disc(at, 0, 0, 0.19, 0.21, 0.0, BLACK, 12)
    if VARIANT['eyes'] == 'amber':
        tris += disc(at, 0, -0.01, 0.16, 0.175, 0.004, np.array([0.80, 0.45, 0.12]), 10)
        tris += disc(at, 0, -0.045, 0.13, 0.115, 0.006, np.array([0.95, 0.66, 0.22]), 8)
        tris += disc(at, 0, -0.005, 0.09, 0.105, 0.008, BLACK, 8)
    else:
        tris += disc(at, 0, -0.01, 0.16, 0.175, 0.004, np.array([0.30, 0.17, 0.10]), 10)
        tris += disc(at, 0, -0.06, 0.12, 0.09, 0.006, np.array([0.46, 0.28, 0.15]), 8)
        tris += disc(at, 0, -0.005, 0.095, 0.11, 0.008, BLACK, 8)
    # the glints: the light is from the upper left, so the same side on both eyes
    tris += disc(at, -0.065, 0.08, 0.062, 0.062, 0.012, np.array([1.0, 1.0, 1.0]), 8, lit=0)
    tris += disc(at, 0.07, -0.08, 0.028, 0.028, 0.012, np.array([1.0, 1.0, 1.0]), 6, lit=0)
    return tris, C, nrm

def smile_triangles():
    """A small mouth under the nose: a short line down from it, then a curve each way, like a w."""
    tris = []
    def on(x, y, lift=0.012):
        z = surface_at(head_sdf, x, y)
        return np.array([x, y, z + lift])
    def stroke(pts, w=0.016):
        P = [on(x, y) for x, y in pts]
        for i in range(len(P) - 1):
            a, b = P[i], P[i + 1]; d = b - a; d /= np.linalg.norm(d)
            nrm = normal_at(head_sdf, (a + b) / 2); side = np.cross(nrm, d) * w
            q = [a - side, a + side, b + side, b - side]
            tris.append(([q[0], q[1], q[2]], DARK, 1)); tris.append(([q[0], q[2], q[3]], DARK, 1))
    stroke([(0, -0.645), (0, -0.715)])
    for s in (-1, 1):
        stroke([(0, -0.715), (0.035 * s, -0.752), (0.08 * s, -0.762), (0.125 * s, -0.745), (0.155 * s, -0.715)])
    return tris

# ---------------------------------------------------------------- build
PARTS = ['head', 'nose', 'ear_l', 'ear_r', 'eye_l', 'eye_r']
SPOTS = [
    ['nose', 0, [0, -0.58, 1.22], 0.26], ['eye', -1, [-0.47, -0.25, 0.86], 0.30], ['eye', 1, [0.47, -0.25, 0.86], 0.30],
    ['ear', -1, [-0.80, 1.10, -0.16], 0.46], ['ear', 1, [0.80, 1.10, -0.16], 0.46], ['head', 0, [0, 0.42, 0.62], 0.58],
    ['cheek', -1, [-0.96, -0.56, 0.40], 0.42], ['cheek', 1, [0.96, -0.56, 0.40], 0.42], ['chin', 0, [0, -0.92, 0.92], 0.26],
]
MOUTH = {'top': [0, -0.71, None], 'down': [0, -1, -0.45], 'h': 0.28, 'w': 0.13}   # top's z: just in front of the snout, found below
HAT = {'dy': -0.18, 'dz': -0.03}               # the hat's place on this crown, from where fox3d.js builds it
# The head turns at the neck, low under the big head; the chest below SKIN[0] stays, the head above SKIN[1] turns.
NECK_AT = [0, -1.05, -0.15]
SKIN = [-1.30, -0.95]

def build(stats=False):
    out = []          # (p0, p1, p2, normal, colour, lit, part)
    def add(v, f, n, cols, part, lit=1):
        for k, t in enumerate(f):
            out.append((v[t[0]], v[t[1]], v[t[2]], n[k], cols[k], lit, part))
    def add_tris(tris, part, toward):
        for p, col, lit in tris:
            a, b, c = [np.array(x, float) for x in p]; nn = np.cross(b - a, c - a); l = np.linalg.norm(nn)
            if l < 1e-12: continue
            nn /= l
            if np.dot(nn, toward) < 0: b, c = c, b; nn = -nn
            out.append((a, b, c, nn, col, lit, part))
    # the head and chest: the right half, simplified, mirrored
    v, f = mesh(head_sdf, [0, -2.12, -1.10], [1.55, 1.05, 1.45], 0.03)
    v, f = simplify(v, f, 340, border=False)
    v, f = mirrored(v, f)
    f, n, cen = outward(v, f, head_sdf)
    add(v, f, n, jitter(head_colour(cen, n)), 0)
    counts = {'head': len(f)}
    # the nose, with the little mouth under it (they move together when it is booped)
    v, f = mesh(nose_sdf, [0, -0.75, 1.0], [0.25, -0.35, 1.45], 0.01)
    v, f = simplify(v, f, 14, border=False)
    v, f = mirrored(v, f)
    f, n, cen = outward(v, f, nose_sdf)
    add(v, f, n, jitter(nose_colour(cen, n), 0.03), 1)
    add_tris(smile_triangles(), 1, np.array([0, -0.2, 1.0]))
    counts['nose'] = sum(1 for t in out if t[6] == 1)
    # the ears: the right one, simplified, and its mirror
    fn = lambda p: ear_sdf(p, 1)
    lo = np.minimum(EAR_BASE, EAR_TIP) - 0.6; hi = np.maximum(EAR_BASE, EAR_TIP) + 0.6
    v, f = mesh(fn, lo, hi, 0.025)
    v, f = simplify(v, f, 60, border=False)
    f, n, cen = outward(v, f, fn)
    cols = jitter(ear_colour(cen, n, 1))
    add(v, f, n, cols, 3)
    add(v * [-1, 1, 1], f[:, ::-1], n * [-1, 1, 1], cols, 2)
    counts['ears'] = 2 * len(f)
    # the eyes
    eyes = {}
    for side, part in ((-1, 4), (1, 5)):
        tris, C, nrm = eye_triangles(side)
        eyes[side] = C
        add_tris(tris, part, nrm)
    counts['eyes'] = sum(1 for t in out if t[6] in (4, 5))
    counts['total'] = len(out)
    b, up, fwd, ax, L = ear_frame(-1)
    pivots = {'ear_l': np.round(b, 3).tolist(), 'ear_axis_l': np.round(ax, 3).tolist(), 'ear_up_l': np.round(up, 3).tolist(),
              'eye_l': np.round(eyes[-1], 3).tolist(), 'nose': np.round(NOSE_TIP, 3).tolist()}
    MOUTH['top'][2] = round(float(surface_at(head_sdf, 0, MOUTH['top'][1])) + 0.03, 3)
    if stats: print(counts, pivots, MOUTH)
    return out, pivots, counts

def export_js(path):
    tris, pivots, counts = build()
    rows = []
    num = lambda x: '0' if abs(x) < 5e-4 else f'{float(x):.3f}'.rstrip('0').rstrip('.')
    for a, b, c, n, col, lit, part in tris:
        rgb = [int(round(float(v) * 255)) for v in col]
        rows.append('[' + ','.join(num(x) for x in [*a, *b, *c, *n]) + f',{rgb[0]},{rgb[1]},{rgb[2]},{lit},{part}]')
    js = ('// Generated by tools/fox3d/lowpoly.py. Do not edit by hand.\n'
          f'// {len(tris)} triangles: 9 position values, 3 normal values, red, green, blue (0 to 255), lit (0: flat colour), part.\n'
          f'export const PARTS = {json.dumps(PARTS)};\n'
          f'export const PIVOTS = {json.dumps(pivots)};\n'
          f'// Where its parts are for play (hit), where its mouth opens, and where the Snow hat sits.\n'
          f'export const SPOTS = {json.dumps(SPOTS)};\n'
          f'export const MOUTH = {json.dumps(MOUTH)};\n'
          f'export const HAT = {json.dumps(HAT)};\n'
          f'export const NECK = {json.dumps(NECK_AT)};\n'
          f'export const SKIN = {json.dumps(SKIN)};\n'
          'export const TRIANGLES = [\n' + ',\n'.join(rows) + '\n];\n')
    open(path, 'w').write(js)
    return f'{path}: {len(tris)} triangles, {len(js)} bytes {counts}'

if __name__ == '__main__':
    args = [a for a in sys.argv[1:] if not a.startswith('-')]
    if '--amber' in sys.argv: VARIANT['eyes'] = 'amber'
    if '--no-blush' in sys.argv: VARIANT['blush'] = False
    if '--stats' in sys.argv: build(stats=True)
    else: print(export_js(args[0] if args else '../../src/js/fox3d-mesh.js'))

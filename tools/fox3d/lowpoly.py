"""
The geometric fox (v3.63.0): the design source for the welcome screen's fox.

A low-poly fox head in the faceted "polygon art" style: hundreds of flat
facets, small where the face has detail (eyes, muzzle, nose, ear edges) and
large where it is plain (the crown, the chest), each its own shade of orange,
cream or brown.

How it is made: the head is first modelled as smooth shapes (a signed
distance function: for each point, how far it is from the surface), turned
into a fine mesh by marching cubes, then simplified to a few hundred facets,
which keeps detail where the surface bends. Only the right half is modelled
and simplified; the left is its mirror, so the face is symmetrical, as such
pictures are. Each facet takes its colour from where its centre lies
(cheeks, eye patches, muzzle, bib, ears), shifted a little at random so
neighbouring facets differ, the way the style looks.

It is drawn by the same renderer as the fox before it (src/js/fox3d.js) and
keeps its parts and frame: the head (with the neck and chest, which the
renderer bends at the neck), the nose, each ear, each eye. Units: x to the
right, y up, z towards the viewer; the chest's flat base at y -2.08, the
neck's pivot at (0, -1.55, -0.1).

    python3 lowpoly.py                 # writes ../../src/js/fox3d-mesh.js
    python3 lowpoly.py --stats         # counts only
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

EYE = np.array([0.52, -0.20, 0.0])            # the right eye's x and y; z is found on the surface
NOSE_TIP = np.array([0.0, -1.18, 1.52])
NECK = np.array([0.0, -1.55, -0.10])
EAR_BASE = np.array([0.60, 0.64, -0.08]); EAR_TIP = np.array([1.12, 1.86, -0.14])
LIP = -1.42                                    # the mouth's line, under the nose

def tuft(p, a, b, ra):
    return capsule(p, a, b, ra, 0.015)

def head_sdf(p):
    """The head with its neck and chest, as one surface (the renderer bends it at the neck)."""
    x = np.abs(p[..., 0]); q = p.copy(); q[..., 0] = x     # symmetrical
    d = ellipsoid(q, [0, 0.20, -0.15], [1.00, 0.74, 0.86])                    # skull, broad and low
    d = smin(d, ellipsoid(q, [0, 0.02, 0.32], [0.74, 0.56, 0.56]), 0.30)       # forehead, sloping to the eyes
    d = smin(d, ellipsoid(q, [0.70, -0.62, 0.18], [0.60, 0.56, 0.52]), 0.30)   # cheeks
    # the cheek ruffs: tufts pointing out and down
    for a, b, r in (([0.86, -0.42, 0.02], [1.50, -0.52, -0.08], 0.24),
                    ([0.88, -0.72, 0.10], [1.48, -0.98, -0.02], 0.27),
                    ([0.76, -0.96, 0.20], [1.20, -1.40, 0.04], 0.25)):
        d = smin(d, tuft(q, a, b, r), 0.10)
    # the muzzle: long and narrow down to the nose; the jaw under it
    d = smin(d, taper(q, 0.25, 1.50, (-0.02, -1.04), (LIP - 0.10, LIP - 0.02), (0.56, 0.15), 0.10), 0.18)
    d = smin(d, taper(q, 0.25, 1.24, (LIP + 0.10, LIP + 0.02), (-1.86, -1.62), (0.46, 0.11), 0.08), 0.12)
    # the neck and the chest ruff, flat underneath
    d = smin(d, capsule(q, [0, -0.55, -0.35], [0, -1.65, -0.25], 0.70, 0.78), 0.30)
    c = ellipsoid(q, [0, -1.62, -0.12], [1.06, 0.62, 0.80])
    c = smin(c, ellipsoid(q, [0, -1.82, 0.22], [1.16, 0.44, 0.76]), 0.30)
    d = smin(d, c, 0.25)
    d = smax(d, -2.08 - p[..., 1], 0.02)
    # shallow almond hollows where the eyes sit
    e = ellipsoid(rot_z(q, -0.26, EYE + [0, 0, 0.78]), EYE + [0, 0, 0.80], [0.20, 0.10, 0.10])
    return smax(d, -e, 0.05)

def rot_z(p, ang, about):
    q = p - np.array(about); c, s = math.cos(ang), math.sin(ang)
    out = q.copy(); out[..., 0] = q[..., 0] * c - q[..., 1] * s; out[..., 1] = q[..., 0] * s + q[..., 1] * c
    return out + np.array(about)

def ear_frame(side=1):
    b = EAR_BASE * [side, 1, 1]; t = EAR_TIP * [side, 1, 1]
    up = t - b; L = np.linalg.norm(up); up = up / L
    fwd = np.array([0.18 * side, 0.12, 1.0]); fwd -= up * np.dot(fwd, up); fwd /= np.linalg.norm(fwd)
    return b, up, fwd, np.cross(up, fwd), L

def ear_sdf(p, side=1):
    """A big triangle, cupped to the front, a little thick at its base."""
    b, up, fwd, ax, L = ear_frame(side)
    q = p - b
    v = np.sum(q * up, -1) / L; u = np.sum(q * ax, -1); w = np.sum(q * fwd, -1)
    t1 = np.clip(1 - v, 0, 1)
    hw = 0.50 * t1 ** 0.9 + 0.01
    un = np.clip(u / np.maximum(hw, 1e-3), -1, 1)
    cup = 0.16 * (1 - un ** 2) * t1 ** 0.6
    th = 0.05 + 0.05 * t1
    d = smax(np.abs(u) - hw, np.abs(w + cup - 0.03) - th, 0.03)
    return smax(d, np.maximum(-v * L - 0.32, (v - 1) * L), 0.03)

def nose_sdf(p):
    q = p.copy(); q[..., 0] = np.abs(q[..., 0])
    d = ellipsoid(q, NOSE_TIP + [0, 0.0, -0.07], [0.17, 0.125, 0.12])
    return d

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

# ---------------------------------------------------------------- colour
ORANGE = np.array([0.93, 0.47, 0.15]); ORANGE_LT = np.array([0.97, 0.62, 0.27]); ORANGE_DK = np.array([0.78, 0.29, 0.08])
CREAM = np.array([0.98, 0.93, 0.85]); WHITE = np.array([0.99, 0.98, 0.96]); BROWN = np.array([0.36, 0.18, 0.09])
DARK = np.array([0.15, 0.10, 0.08]); BLACK = np.array([0.08, 0.06, 0.06])
def sm(a, b, x): t = np.clip((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t)
def mix(a, b, t): t = np.asarray(t); t = t[:, None] if t.ndim == 1 else t; return a * (1 - t) + np.asarray(b) * t

def head_colour(c, n):
    x, y, z = c[:, 0], c[:, 1], c[:, 2]; ax = np.abs(x)
    col = mix(np.tile(ORANGE, (len(c), 1)), ORANGE_DK, sm(0.35, 0.95, ax) * 0.8 + sm(0.3, -0.5, z) * 0.4)
    col = mix(col, ORANGE_LT, sm(0.30, 0.0, ax) * sm(-0.9, 0.5, y) * sm(0.2, 0.8, z) * 0.8)    # the bridge of the nose, the brow
    # cream: the muzzle's sides (below a line from the nose to under the eye), the lower cheeks and
    # their ruffs, the chin, and a bib down the front of the neck and chest; orange everywhere else
    muzzle = sm(0.06, -0.06, y - (-1.04 + 0.56 * sm(1.40, 0.55, z))) * sm(0.10, 0.18, ax) * sm(0.45, 0.65, z) * sm(0.75, 0.55, ax)
    cheek = sm(0.05, -0.08, y - (-0.60 - 0.14 * sm(0.6, 1.4, ax))) * sm(0.40, 0.60, ax) * sm(-1.50, -1.20, y) * sm(-0.30, 0.10, z)
    chin = sm(LIP + 0.02, LIP - 0.05, y) * sm(0.35, 0.60, z) * sm(0.60, 0.40, ax)
    bib = sm(-1.30, -1.50, y) * sm(0.62, 0.40, ax) * sm(0.05, 0.40, z)
    under = sm(NOSE_TIP[1] - 0.06, NOSE_TIP[1] - 0.14, y) * sm(0.9, 1.1, z)          # below the nose
    w = np.maximum.reduce([muzzle, cheek, chin, bib, under])
    col = mix(col, CREAM, w)
    col = mix(col, WHITE, w * sm(-0.9, -1.4, y) * 0.5)
    # the dark patch round each eye and the tear line down to the muzzle
    for s in (-1, 1):
        e = np.array([EYE[0] * s, EYE[1], 0.78])
        de = length((c - e) / [1.0, 1.5, 1.0])
        col = mix(col, BROWN, sm(0.30, 0.18, de) * 0.9)
        a = e + [-0.10 * s, -0.08, 0.10]; b = np.array([0.20 * s, -0.98, 1.22])
        ab = b - a; t = np.clip(np.sum((c - a) * ab, -1) / np.dot(ab, ab), 0, 1)
        dl = length(c - (a + ab * t[:, None]))
        col = mix(col, BROWN, sm(0.09, 0.04, dl) * 0.8)
    # the dark round the nose and the lip line
    # the chest's sides stay orange, the back of the neck darker
    col = mix(col, ORANGE_DK * 0.92, sm(-0.1, -0.6, z) * sm(-0.6, -1.4, y) * 0.4)
    return col

def ear_colour(c, n, side):
    b, up, fwd, ax, L = ear_frame(side)
    q = c - b; v = np.sum(q * up, -1) / L; u = np.sum(q * ax, -1)
    hw = 0.50 * np.clip(1 - v, 0, 1) ** 0.9 + 0.01; un = np.abs(u) / hw
    front = sm(-0.1, 0.3, np.sum(n * fwd, -1))
    back = mix(np.tile(DARK, (len(c), 1)), ORANGE_DK, sm(0.40, 0.05, v))          # black behind, orange at the root
    inner = mix(np.tile(BROWN * 0.8, (len(c), 1)), CREAM, sm(0.45, 0.85, un) * sm(0.85, 0.5, v))   # cream tufts at the edges
    inner = mix(inner, CREAM, sm(0.25, 0.05, v) * 0.9)
    rim = sm(0.82, 0.95, un)
    col = mix(back, mix(inner, ORANGE, rim), front)
    return mix(col, BLACK, sm(0.72, 0.84, v))

def nose_colour(c, n):
    col = np.tile(BLACK, (len(c), 1))
    return mix(col, np.array([0.42, 0.36, 0.34]), sm(0.55, 0.85, n[:, 1] * 0.7 + n[:, 2] * 0.5) * 0.8)   # the shine on top

def jitter(col, amt=0.10):
    """Neighbouring facets a little different: brighter or darker, a touch warmer or cooler."""
    k = 1 + RNG.uniform(-amt, amt, len(col))[:, None]
    h = RNG.uniform(-0.035, 0.035, len(col))
    out = col * k; out[:, 0] += h; out[:, 2] -= h
    return np.clip(out, 0, 1)

# ---------------------------------------------------------------- the eyes
def surface_at(fn, x, y, z0=1.6, z1=-0.5):
    zs = np.linspace(z0, z1, 4000)
    P = np.stack([np.full_like(zs, x), np.full_like(zs, y), zs], -1)
    i = int(np.argmax(fn(P) < 0)); return zs[i]

def eye_triangles(side):
    """A flat almond on the face: dark lids, an amber iris in facets, a slit pupil and a glint."""
    cx, cy = EYE[0] * side, EYE[1]
    cz = surface_at(head_sdf, cx, cy) + 0.035
    g = np.array([(head_sdf(np.array([[cx + e, cy, cz]])) - head_sdf(np.array([[cx - e, cy, cz]])))[0] for e in [0.01]] +
                 [(head_sdf(np.array([[cx, cy + 0.01, cz]])) - head_sdf(np.array([[cx, cy - 0.01, cz]])))[0]] +
                 [(head_sdf(np.array([[cx, cy, cz + 0.01]])) - head_sdf(np.array([[cx, cy, cz - 0.01]])))[0]])
    nrm = g / np.linalg.norm(g)
    nrm = (nrm + np.array([0, 0, 1.2])); nrm /= np.linalg.norm(nrm)          # turned towards the viewer
    ux = np.cross([0, 1, 0], nrm); ux /= np.linalg.norm(ux); uy = np.cross(nrm, ux)
    tilt = 0.26 * side                                                         # the outer corner higher
    ct, st = math.cos(tilt), math.sin(tilt)
    C = np.array([cx, cy, cz])
    def at(a, b, lift=0.0):
        a2, b2 = a * ct - b * st, a * st + b * ct
        return C + ux * a2 + uy * b2 + nrm * lift
    tris = []
    def poly(pts, col, lit=1):
        cen = np.mean(pts, 0)
        for i in range(len(pts)):
            tris.append(([cen, pts[i], pts[(i + 1) % len(pts)]], col, lit))
    # the almond: pointed at both corners, fuller on top
    W, H = 0.25, 0.145
    outline = [(W * math.cos(t), (H if math.sin(t) > 0 else H * 0.8) * math.sin(t) * (1 - 0.25 * abs(math.cos(t)))) for t in np.linspace(0, 2 * math.pi, 13)[:-1]]
    poly([at(a * side, b) for a, b in outline], DARK)
    R = 0.112
    iris = [at(R * math.cos(t) + 0.01 * side, R * math.sin(t) * 0.92 - 0.005, 0.004) for t in np.linspace(0, 2 * math.pi, 9)[:-1]]
    cen = at(0.01 * side, -0.005, 0.004)
    amber = [np.array([0.96, 0.66, 0.16]), np.array([0.99, 0.80, 0.33]), np.array([0.86, 0.50, 0.10]), np.array([0.93, 0.60, 0.14])]
    for i in range(len(iris)):
        tris.append(([cen, iris[i], iris[(i + 1) % len(iris)]], amber[i % 4], 1))
    # the pupil, a tall diamond; the glint, unlit
    pu = [at(0.01 * side + 0.046 * math.cos(t), -0.010 + 0.054 * math.sin(t), 0.008) for t in np.linspace(0, 2 * math.pi, 7)[:-1]]
    poly(pu, BLACK)
    gl = [at(0.07 * side, 0.06, 0.012), at(0.035 * side, 0.035, 0.012), at(0.075 * side, 0.02, 0.012)]
    tris.append((gl, np.array([1.0, 0.98, 0.94]), 0))
    # the upper lid over the top of the iris, so it looks calm rather than startled
    lid = [at(a * side, b, 0.016) for a, b in [(-W * 0.92, H * 0.10), (-W * 0.55, H * 0.80), (0, H * 1.0), (W * 0.55, H * 0.80), (W * 0.92, H * 0.10), (W * 0.45, H * 0.52), (0, H * 0.62), (-W * 0.45, H * 0.52)]]
    for i in range(4):
        a, b = lid[i], lid[i + 1]; c, d = lid[7 - i], lid[(8 - i) % 8] if i else lid[0]
        tris.append(([a, b, lid[7 - i]], DARK, 1)); tris.append(([a, lid[7 - i], lid[(8 - i) % 8]], DARK, 1))
    return tris, C, nrm

# ---------------------------------------------------------------- build
PARTS = ['head', 'nose', 'ear_l', 'ear_r', 'eye_l', 'eye_r']

def build(stats=False):
    out = []          # (p0, p1, p2, normal, colour, lit, part)
    def add(v, f, n, cols, part, lit=1):
        for k, t in enumerate(f):
            out.append((v[t[0]], v[t[1]], v[t[2]], n[k], cols[k], lit, part))
    # the head, neck and chest: the right half, simplified, mirrored
    v, f = mesh(head_sdf, [0, -2.12, -1.15], [1.60, 1.10, 1.75], 0.03)
    v, f = simplify(v, f, 480, border=False)
    v, f = mirrored(v, f)
    f, n, cen = outward(v, f, head_sdf)
    add(v, f, n, jitter(head_colour(cen, n)), 0)
    counts = {'head': len(f)}
    # the nose
    v, f = mesh(nose_sdf, [0, -1.45, 1.20], [0.35, -0.95, 1.75], 0.012)
    v, f = simplify(v, f, 16, border=False)
    v, f = mirrored(v, f)
    f, n, cen = outward(v, f, nose_sdf)
    add(v, f, n, jitter(nose_colour(cen, n), 0.04), 1)
    counts['nose'] = len(f)
    # the ears: the right one, simplified, and its mirror
    fn = lambda p: ear_sdf(p, 1)
    lo = np.minimum(EAR_BASE, EAR_TIP) - 0.6; hi = np.maximum(EAR_BASE, EAR_TIP) + 0.6
    v, f = mesh(fn, lo, hi, 0.025)
    v, f = simplify(v, f, 70, border=False)
    f, n, cen = outward(v, f, fn)
    cols = jitter(ear_colour(cen, n, 1))
    add(v, f, n, cols, 3)
    vm = v * [-1, 1, 1]; fm = f[:, ::-1]; nm = n * [-1, 1, 1]
    add(vm, fm, nm, cols, 2)
    counts['ears'] = 2 * len(f)
    # the eyes
    eyes = {}
    for side, part in ((-1, 4), (1, 5)):
        tris, C, nrm = eye_triangles(side)
        eyes[side] = C
        for p, col, lit in tris:
            a, b, c = p; nn = np.cross(b - a, c - a); l = np.linalg.norm(nn)
            if l < 1e-12: continue
            nn /= l
            if np.dot(nn, nrm) < 0: b, c = c, b; nn = -nn
            out.append((a, b, c, nn, col, lit, part))
    counts['eyes'] = sum(1 for t in out if t[6] in (4, 5))
    counts['total'] = len(out)
    b, up, fwd, ax, L = ear_frame(-1)
    pivots = {'ear_l': np.round(b, 3).tolist(), 'ear_axis_l': np.round(ax, 3).tolist(), 'ear_up_l': np.round(up, 3).tolist(),
              'eye_l': np.round(eyes[-1], 3).tolist(), 'nose': np.round(NOSE_TIP, 3).tolist()}
    if stats: print(counts, pivots)
    return out, pivots, counts

def export_js(path):
    tris, pivots, counts = build()
    rows = []
    for a, b, c, n, col, lit, part in tris:
        rgb = [int(round(float(v) * 255)) for v in col]
        rows.append('[' + ','.join(f'{float(x):.3f}'.rstrip('0').rstrip('.') if x != 0 else '0' for x in [*a, *b, *c, *n]) + f',{rgb[0]},{rgb[1]},{rgb[2]},{lit},{part}]')
    js = ('// Generated by tools/fox3d/lowpoly.py. Do not edit by hand.\n'
          f'// {len(tris)} triangles: 9 position values, 3 normal values, red, green, blue (0 to 255), lit (0: flat colour), part.\n'
          f'export const PARTS = {json.dumps(PARTS)};\n'
          f'export const PIVOTS = {json.dumps(pivots)};\n'
          'export const TRIANGLES = [\n' + ',\n'.join(rows) + '\n];\n')
    open(path, 'w').write(js)
    return f'{path}: {len(tris)} triangles, {len(js)} bytes {counts}'

if __name__ == '__main__':
    if '--stats' in sys.argv: build(stats=True)
    else: print(export_js(sys.argv[1] if len(sys.argv) > 1 and not sys.argv[1].startswith('-') else '../../src/js/fox3d-mesh.js'))

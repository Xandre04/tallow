"""The player's own body: jacket, work gloves, trousers and boots, seen when you look down, run, climb or fight.

    pip install numpy scipy scikit-image fast-simplification
    python blender/player_body.py            -> assets/models/player.glb

No Blender needed. Every part is a signed distance field, meshed with marching cubes, decimated, and given its normals
straight from the field, so the folds survive at a low triangle count. Bind pose: standing, arms hanging, palms in.
Body frame: +z ahead, +y up, +x its LEFT, metres; soles at y 0. Bones carry no rotation in the bind pose.
"""
import json, os, struct, sys
import numpy as np
from scipy.ndimage import map_coordinates
from skimage.measure import marching_cubes
import fast_simplification

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'assets', 'models', 'player.glb')

# ------------------------------------------------------------------ skeleton: name, parent, world position
SH = (0.185, 1.42, -0.012); ELB = 1.13; WR = 0.87
BONES = [('hips', None, (0, 0.95, 0)), ('spine', 'hips', (0, 1.06, 0)), ('chest', 'spine', (0, 1.24, 0)), ('head', 'chest', (0, 1.53, 0.0))]
for s, n in ((1, 'L'), (-1, 'R')):
    BONES += [('upper_' + n, 'chest', (s * SH[0], SH[1], SH[2])), ('fore_' + n, 'upper_' + n, (s * SH[0], ELB, SH[2])),
              ('hand_' + n, 'fore_' + n, (s * SH[0], WR, SH[2])), ('fingA_' + n, 'hand_' + n, (s * SH[0], WR - 0.093, SH[2])),
              ('fingB_' + n, 'fingA_' + n, (s * SH[0], WR - 0.136, SH[2])), ('thumb_' + n, 'hand_' + n, (s * SH[0], WR - 0.034, SH[2] + 0.03)),
              ('thigh_' + n, 'hips', (s * 0.095, 0.92, 0)), ('shin_' + n, 'thigh_' + n, (s * 0.095, 0.49, 0)),
              ('foot_' + n, 'shin_' + n, (s * 0.095, 0.08, 0)), ('toe_' + n, 'foot_' + n, (s * 0.095, 0.025, 0.115))]
IDX = {b[0]: i for i, b in enumerate(BONES)}

# ------------------------------------------------------------------ field helpers (P: n x 3)
_lat = np.random.default_rng(7).random((32, 32, 32)).astype(np.float32)
def noise(P, f, seed=0):
    q = (P * f + seed * 5.37) % 32
    return map_coordinates(_lat, q.T, order=1, mode='grid-wrap') * 2 - 1
def smin(a, b, k):
    h = np.clip(0.5 + 0.5 * (b - a) / k, 0, 1); return b + (a - b) * h - k * h * (1 - h)
def smax(a, b, k): return -smin(-a, -b, k)
def cone(P, a, b, ra, rb, sx=1.0, sz=1.0):
    """Capsule from a to b with radius ra -> rb; sx, sz squash it across."""
    a, b = np.asarray(a, float), np.asarray(b, float); d = b - a
    t = np.clip(((P - a) @ d) / (d @ d), 0, 1); q = P - (a + t[:, None] * d)
    return np.sqrt((q[:, 0] / sx) ** 2 + q[:, 1] ** 2 + (q[:, 2] / sz) ** 2) - (ra + (rb - ra) * t)
def rbox(P, c, h, r):
    q = np.abs(P - np.asarray(c)) - (np.asarray(h) - r)
    return np.linalg.norm(np.maximum(q, 0), axis=1) + np.minimum(q.max(1), 0) - r
def ell(P, c, r):
    r = np.asarray(r, float); q = P - np.asarray(c); k = np.linalg.norm(q / r, axis=1); return (k - 1) * r.min()
def sstep(a, b, x): t = np.clip((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t)
def bell(x, c, w): return np.exp(-((x - c) / w) ** 2)

def folds(P, y, at, spread, amp, pitch, seed, ax=0.0):
    """Cloth pushed together round a joint: slanted ridges that wander, strongest at `at`."""
    ang = np.arctan2(P[:, 2], P[:, 0])
    w = y + 0.011 * np.sin(ang + ax) + 0.010 * noise(P, 16, seed) + 0.004 * noise(P, 45, seed + 1)
    ridge = np.sin(w * 2 * np.pi / pitch); ridge = np.sign(ridge) * np.abs(ridge) ** 0.7
    return amp * ridge * bell(y, at, spread) * (0.55 + 0.45 * noise(P, 9, seed + 2))

# ------------------------------------------------------------------ the parts (left side; the right one is mirrored)
F_Z = [0.0335, 0.0115, -0.0105, -0.0315]; F_LEN = [0.086, 0.096, 0.090, 0.072]; F_R = [0.0126, 0.0129, 0.0125, 0.0114]
KN = WR - 0.093
def hand(P):
    x, y, z = SH[0], WR, SH[2]
    d = rbox(P, (x + 0.002, y - 0.052, z), (0.0165, 0.050, 0.046), 0.0155)
    d = smin(d, ell(P, (x - 0.012, y - 0.040, z + 0.030), (0.016, 0.034, 0.021)), 0.016)            # ball of the thumb
    d = smin(d, ell(P, (x - 0.011, y - 0.055, z - 0.027), (0.013, 0.036, 0.016)), 0.014)
    for fz, L, r in zip(F_Z, F_LEN, F_R):
        a = (x + 0.002, KN + 0.010, z + fz); m = (x - 0.004, KN - L * 0.50, z + fz * 1.09); e = (x - 0.016, KN - L, z + fz * 1.12)
        f = np.minimum(cone(P, a, m, r * 1.10, r * 1.0), cone(P, m, e, r * 1.0, r * 0.88))
        f = f - 0.0011 * bell(P[:, 1], KN - L * 0.50, 0.007)                                          # knuckle
        f = f + 0.0008 * np.sin(P[:, 1] * 900) * bell(P[:, 1], KN - L * 0.5, 0.012) * (P[:, 0] < x)     # leather creased inside the joint
        d = smin(d, f, 0.0045)
        d = smin(d, ell(P, (x + 0.013, KN + 0.004, z + fz), (0.008, 0.011, 0.0098)), 0.007)             # knuckles of the fist
    b0, b1, b2 = (x - 0.006, y - 0.028, z + 0.034), (x - 0.013, y - 0.066, z + 0.060), (x - 0.018, y - 0.098, z + 0.068)
    t = np.minimum(cone(P, b0, b1, 0.0150, 0.0132), cone(P, b1, b2, 0.0132, 0.0108)); d = smin(d, t, 0.010)
    d = d + 0.0009 * noise(P, 60, 3) + 0.0005 * noise(P, 150, 4)
    seam = np.abs(P[:, 0] - (x + 0.0165)); d = d + 0.0009 * bell(P[:, 1], KN + 0.030, 0.0022) * (P[:, 0] > x)   # stitched seams on the back
    for sz in (-0.011, 0.011): d = d + 0.0010 * bell(P[:, 2], z + sz, 0.0018) * (P[:, 0] > x) * sstep(KN + 0.012, KN + 0.02, P[:, 1]) * sstep(WR - 0.005, WR - 0.02, P[:, 1])
    cuff = cone(P, (x, y - 0.012, z), (x, y + 0.075, z), 0.0365, 0.0485)                             # gauntlet over the sleeve
    cuff = smax(cuff, np.abs(P[:, 1] - (y + 0.028)) - 0.042, 0.004)
    cuff = cuff - 0.0016 * bell(P[:, 1], y + 0.066, 0.004) + 0.0014 * bell(P[:, 1], y + 0.012, 0.003) + 0.0012 * noise(P, 28, 9)
    return smin(d, cuff, 0.010)
def sleeve(P):
    x, z = SH[0], SH[2]; y = P[:, 1]
    d = np.minimum(cone(P, (x - 0.012, 1.425, z), (x, ELB, z), 0.073, 0.054, 0.96, 1.04), cone(P, (x, ELB, z), (x, WR + 0.035, z), 0.054, 0.0415))
    d = smin(d, ell(P, (x, ELB - 0.005, z - 0.018), (0.047, 0.055, 0.045)), 0.03)
    d = d - folds(P, y, ELB + 0.01, 0.075, 0.0068, 0.036, 1, 0.8) - folds(P, y, WR + 0.085, 0.045, 0.0050, 0.026, 2) - folds(P, y, 1.36, 0.06, 0.0040, 0.05, 3)
    d = d - 0.0035 * noise(P, 11, 4) - 0.0012 * noise(P, 34, 5)
    d = d - 0.0022 * bell(P[:, 1], WR + 0.055, 0.010)
    return smax(d, (WR + 0.030) - y, 0.006)
def torso(P):
    x, y, z = P.T; ax = np.abs(x); Q = np.stack([ax, y, z], 1)
    prof_y = [0.80, 0.86, 0.95, 1.06, 1.18, 1.30, 1.39, 1.45, 1.50]
    rx = np.interp(y, prof_y, [0.170, 0.172, 0.166, 0.152, 0.163, 0.178, 0.172, 0.120, 0.070]); rz = np.interp(y, prof_y, [0.128, 0.130, 0.124, 0.112, 0.120, 0.127, 0.115, 0.090, 0.070])
    zz = z - np.interp(y, prof_y, [0.0, 0.0, 0.0, 0.004, 0.006, 0.002, -0.008, -0.012, -0.012])
    k = np.sqrt((x / rx) ** 2 + (zz / rz) ** 2 + 1e-9); d = (k - 1) * np.minimum(rx, rz) * 0.92
    d = smin(d, cone(Q, (0.03, 1.465, -0.012), (0.172, 1.432, -0.012), 0.052, 0.062), 0.05)              # shoulders
    d = smax(d, y - 1.50, 0.02); d = smax(d, 0.815 + 0.012 * np.sin(np.arctan2(z, x) * 3) - y, 0.012)
    col = np.abs(cone(P, (0, 1.455, -0.004), (0, 1.535, 0.004), 0.078, 0.086, 1.0, 1.02)) - 0.0075      # stand-up collar, open at the throat
    col = smax(col, np.abs(y - 1.50 + 0.10 * np.maximum(0, z)) - 0.040, 0.006); col = smax(col, z - 0.045 - ax * 0.55, 0.006); d = smin(d, col, 0.010)
    d = d - folds(P, y, 1.055, 0.075, 0.0070, 0.043, 6, 0.4) - folds(P, y, 0.90, 0.06, 0.004, 0.06, 7) - 0.004 * noise(P, 9, 8) - 0.0013 * noise(P, 30, 9)
    d = d - 0.0042 * bell(x, 0.0, 0.017) * (z > 0) + 0.0030 * bell(x, 0.018, 0.0022) * (z > 0)              # button placket
    for px, py in ((0.088, 1.29), (0.098, 0.955)):                                                         # patch pockets with flaps
        inside = np.maximum(np.abs(ax - px) - 0.046, np.abs(y - py) - 0.052); w = (z > 0) * sstep(0.004, -0.004, inside); d = d - 0.0045 * w
        d = d - 0.004 * (z > 0) * sstep(0.003, -0.003, np.maximum(np.abs(ax - px) - 0.049, np.abs(y - py - 0.043) - 0.014))
    d = d - 0.0065 * strap(P)
    return d
def strap(P):
    """Satchel strap from the right shoulder to the left hip, 0..1."""
    s = (P[:, 0] * 0.87 + (P[:, 1] - 1.17) * 0.50); return sstep(0.024, 0.019, np.abs(s))
def trousers(P):
    x0 = 0.095; y = P[:, 1]
    d = np.minimum(cone(P, (x0 - 0.004, 0.90, 0), (x0, 0.49, 0), 0.094, 0.066, 0.94, 1.0), cone(P, (x0, 0.49, 0), (x0, 0.17, -0.006), 0.066, 0.060))
    d = smin(d, ell(P, (x0, 0.68, -0.010), (0.078, 0.20, 0.084)), 0.03); d = smin(d, ell(P, (x0, 0.36, -0.024), (0.056, 0.13, 0.058)), 0.03)
    d = d - folds(P, y, 0.485, 0.085, 0.0075, 0.045, 11, 2.0) - folds(P, y, 0.225, 0.055, 0.0085, 0.034, 12, 1.0) - folds(P, y, 0.86, 0.06, 0.005, 0.05, 13)
    d = d - 0.004 * noise(P, 9, 14) - 0.0012 * noise(P, 32, 15) - 0.0022 * bell(P[:, 0], x0 + 0.075, 0.006) * bell(P[:, 2], 0, 0.02)
    return smax(d, 0.165 - y, 0.012)
def boot(P):
    x0 = 0.095; x, y, z = P.T
    d = cone(P, (x0, 0.215, -0.012), (x0, 0.085, -0.010), 0.058, 0.047)
    d = smin(d, ell(P, (x0, 0.060, -0.034), (0.043, 0.062, 0.050)), 0.02); d = smin(d, cone(P, (x0, 0.074, 0.02), (x0 + 0.002, 0.045, 0.125), 0.047, 0.038, 1.02, 1.0), 0.02)
    d = smin(d, ell(P, (x0 + 0.002, 0.044, 0.146), (0.0475, 0.042, 0.056)), 0.018)                           # toe cap
    d = smax(d, 0.018 - y, 0.004); d = smax(d, y - 0.215, 0.006)
    d = d - folds(P, y, 0.125, 0.022, 0.0032, 0.017, 21) - 0.0012 * noise(P, 26, 22) - 0.0028 * bell(y, 0.205, 0.007)
    d = d - 0.0022 * bell(z + (y - 0.06) * 0.25, 0.108, 0.0035)                                             # stitched edge of the cap
    for i in range(7):                                                                                      # laces
        t = i / 6; ly, lz = 0.082 + 0.115 * t, 0.066 - 0.028 * t - 0.012 * t * t
        d = np.minimum(d, cone(P, (x0 - 0.021, ly - 0.002, lz - 0.004 + 0.004 * t), (x0 + 0.021, ly + 0.004, lz - 0.004 + 0.004 * t), 0.0032, 0.0032))
    w = np.interp(z, [-0.09, -0.05, 0.02, 0.10, 0.16, 0.21], [0.026, 0.040, 0.037, 0.048, 0.042, 0.015])
    sole = np.maximum(np.maximum(np.abs(x - x0 - 0.002) - w, np.abs(z - 0.058) - 0.142), np.abs(y - 0.012) - 0.012)
    tread = 0.004 * (np.sin(z * 2 * np.pi / 0.022) > 0.2) * (y < 0.008); arch = 0.008 * bell(z, 0.035, 0.022) * (y < 0.012)
    return smin(d, sole + tread + arch, 0.004)
def head(P):
    x, y, z = P.T
    d = ell(P, (0, 1.665, -0.008), (0.108, 0.135, 0.128)); d = smin(d, cone(P, (0, 1.50, -0.02), (0, 1.60, -0.02), 0.095, 0.085), 0.05)
    d = smin(d, ell(P, (0, 1.70, -0.075), (0.08, 0.10, 0.09)), 0.04) - 0.004 * noise(P, 12, 31) - folds(P, y, 1.55, 0.05, 0.005, 0.04, 32)
    open_ = ell(P, (0, 1.645, 0.105), (0.066, 0.092, 0.075)); rim = np.abs(open_) - 0.006
    d = smin(smax(d, -open_, 0.012), smax(rim, d - 0.004, 0.004), 0.006)
    face = ell(P, (0, 1.640, 0.022), (0.066, 0.096, 0.074)); face = smin(face, ell(P, (0, 1.632, 0.092), (0.012, 0.022, 0.014)), 0.012)
    for s in (-1, 1): face = smax(face, -ell(P, (s * 0.026, 1.660, 0.096), (0.018, 0.012, 0.018)), 0.010)
    return np.minimum(d, face)

# ------------------------------------------------------------------ colour (linear)
def shade(P, base, seed, grime=0.35, dirt_y=None):
    c = np.repeat(np.asarray(base, float)[None], len(P), 0)
    m = 1 + grime * 0.6 * noise(P, 13, seed) + grime * 0.45 * noise(P, 48, seed + 1) + grime * 0.3 * noise(P, 140, seed + 2); c = c * m[:, None]
    if dirt_y is not None: k = (0.75 * sstep(dirt_y, dirt_y - 0.28, P[:, 1]) * (0.6 + 0.4 * noise(P, 20, seed + 3)))[:, None]; c = c * (1 - k) + np.array([0.060, 0.050, 0.038]) * k
    return np.clip(c, 0.002, 1)
def wax(P, c, amt, seed):
    """Splashes of the pale tallow this place is covered in."""
    k = (amt * sstep(0.50, 0.62, noise(P, 17, seed) + 0.25 * noise(P, 60, seed + 1)))[:, None]; return c * (1 - k) + np.array([0.33, 0.29, 0.20]) * k
JACKET, LEATHER, CLOTH, BOOT = (0.058, 0.064, 0.046), (0.150, 0.082, 0.038), (0.034, 0.037, 0.046), (0.032, 0.021, 0.014)
def c_hand(P):
    c = shade(P, LEATHER, 40, 0.5); worn = (0.45 * bell(P[:, 1], KN - 0.02, 0.05) * (0.5 + 0.5 * noise(P, 30, 44)))[:, None]; c = c * (1 - worn) + np.array([0.040, 0.026, 0.016]) * worn
    edge = sstep(WR + 0.052, WR + 0.058, P[:, 1])[:, None]; c = c * (1 - 0.6 * edge); return wax(P, c, 0.5, 45)
def c_sleeve(P): return wax(P, shade(P, JACKET, 50), 0.35, 55)
def c_torso(P):
    c = wax(P, shade(P, JACKET, 60), 0.25, 65); k = (strap(P) * 0.95)[:, None]; c = c * (1 - k) + shade(P, (0.075, 0.042, 0.022), 66) * k
    return c
def c_trousers(P): return wax(P, shade(P, CLOTH, 70, 0.4, 0.50), 0.4, 75)
def c_boot(P):
    c = shade(P, BOOT, 80, 0.5, 0.17); c[P[:, 1] < 0.024] *= 0.45; return wax(P, c, 0.45, 85)
def c_head(P):
    c = shade(P, JACKET, 90); f = (ell(P, (0, 1.640, 0.03), (0.070, 0.100, 0.082)) < 0.004) & (ell(P, (0, 1.645, 0.105), (0.066, 0.092, 0.075)) < 0.004); c[f] = shade(P[f], (0.30, 0.19, 0.14), 95, 0.12); return c

# ------------------------------------------------------------------ skin weights: list of (bone, weight array)
def w_arm(P, n):
    y = P[:, 1]; s = sstep(SH[1] + 0.055, SH[1] - 0.045, y); e = sstep(ELB + 0.045, ELB - 0.045, y); w = sstep(WR + 0.030, WR - 0.012, y)
    return [('chest', 1 - s), ('upper_' + n, s * (1 - e)), ('fore_' + n, s * e * (1 - w)), ('hand_' + n, s * e * w)]
def w_hand(P, n):
    x, y, z = P[:, 0], P[:, 1], P[:, 2] - SH[2]
    w = sstep(WR + 0.030, WR - 0.012, y); a = sstep(KN + 0.010, KN - 0.010, y); b = sstep(KN - 0.043 + 0.009, KN - 0.043 - 0.009, y)
    # the thumb runs down in front of the palm: everything ahead of a slanted line belongs to it
    line = 0.044 + np.clip((WR - 0.05) - y, -0.03, 0.05) * 0.21; th = sstep(line - 0.006, line + 0.004, z) * sstep(WR - 0.020, WR - 0.046, y); th = np.where(y < KN - 0.019, 0.0, th)
    return [('fore_' + n, 1 - w), ('hand_' + n, w * (1 - a) * (1 - th)), ('fingA_' + n, w * a * (1 - b) * (1 - th)), ('fingB_' + n, w * b * a * (1 - th)), ('thumb_' + n, w * th)]
def w_torso(P, n):
    y = P[:, 1]; a = sstep(0.98, 1.10, y); b = sstep(1.13, 1.29, y); return [('hips', 1 - a), ('spine', a * (1 - b)), ('chest', a * b)]
def w_leg(P, n):
    y = P[:, 1]; h = sstep(0.965, 0.84, y); k = sstep(0.545, 0.435, y); f = sstep(0.125, 0.075, y); return [('hips', 1 - h), ('thigh_' + n, h * (1 - k)), ('shin_' + n, h * k * (1 - f)), ('foot_' + n, h * k * f)]
def w_boot(P, n):
    y, z = P[:, 1], P[:, 2]; f = sstep(0.140, 0.080, y); f = np.maximum(f, sstep(0.05, 0.075, z)); t = sstep(0.100, 0.130, z); return [('shin_' + n, 1 - f), ('foot_' + n, f * (1 - t)), ('toe_' + n, f * t)]
def w_head(P, n): k = sstep(1.50, 1.58, P[:, 1]); return [('chest', 1 - k), ('head', k)]

# ------------------------------------------------------------------ meshing
def mesh(f, lo, hi, step, tris):
    ax = [np.arange(l, h + step, step) for l, h in zip(lo, hi)]
    shape = [len(a) for a in ax]; V = np.empty(shape, np.float32)
    for i, x in enumerate(ax[0]):
        Y, Z = np.meshgrid(ax[1], ax[2], indexing='ij'); V[i] = f(np.stack([np.full(Y.size, x), Y.ravel(), Z.ravel()], 1)).reshape(Y.shape)
    v, t, _, _ = marching_cubes(V, 0.0, spacing=(step,) * 3); v = v + np.asarray(lo)
    v, t = fast_simplification.simplify(v.astype(np.float32), t.astype(np.int32), target_count=tris, agg=3); v = v.astype(float)
    e = step * 0.6; g = np.stack([f(v + np.eye(3)[k] * e) - f(v - np.eye(3)[k] * e) for k in range(3)], 1)
    d = f(v); n = g / (np.linalg.norm(g, axis=1, keepdims=True) + 1e-9); v = v - n * np.clip(d, -step, step)[:, None] * 0.8                  # back onto the surface
    a, b, c = v[t[:, 0]], v[t[:, 1]], v[t[:, 2]]; fn = np.cross(b - a, c - a)
    if np.sum(fn * (n[t[:, 0]] + n[t[:, 1]] + n[t[:, 2]])) < 0: t = t[:, ::-1]
    return v, n, t

def build():
    parts = [  # field, box, step, triangles, colour, weights, mirrored, mesh
        (hand, (0.125, 0.66, -0.075), (0.250, 0.965, 0.085), 0.0017, 9000, c_hand, w_hand, True, 0),
        (sleeve, (0.075, 0.88, -0.115), (0.295, 1.53, 0.095), 0.0042, 2600, c_sleeve, w_arm, True, 0),
        (torso, (-0.27, 0.78, -0.17), (0.27, 1.56, 0.17), 0.0055, 4600, c_torso, w_torso, False, 0),
        (trousers, (-0.03, 0.14, -0.13), (0.225, 1.02, 0.13), 0.0050, 3000, c_trousers, w_leg, True, 0),
        (boot, (0.02, -0.006, -0.105), (0.170, 0.235, 0.215), 0.0028, 3000, c_boot, w_boot, True, 0),
        (head, (-0.15, 1.44, -0.20), (0.15, 1.84, 0.15), 0.0045, 2600, c_head, w_head, False, 1)]
    out = [[], []]
    for f, lo, hi, st, tr, col, wf, mir, which in parts:
        v, n, t = mesh(f, lo, hi, st, tr); c = col(v)
        for s, nm in (((1, 'L'), (-1, 'R')) if mir else ((1, 'L'),)):
            W = np.zeros((len(v), len(BONES)))
            for b, w in wf(v, nm): W[:, IDX[b]] += w
            k = np.argsort(-W, 1)[:, :4]; w4 = np.take_along_axis(W, k, 1); w4 /= w4.sum(1, keepdims=True)
            m = np.array([s, 1, 1]); out[which].append((v * m, n * m, t if s > 0 else t[:, ::-1], c, k, w4))
        print(f.__name__, len(v), 'verts', len(t), 'tris')
    res = []
    for o in out:
        off = 0; T = []
        for p in o: T.append(p[2] + off); off += len(p[0])
        res.append([np.concatenate([p[i] for p in o]) if i != 2 else np.concatenate(T) for i in range(6)])
    return res

# ------------------------------------------------------------------ glb
def write(meshes, path):
    buf = bytearray(); views, accs = [], []
    def acc(a, ct, ty, target=None, norm=False, mm=False):
        while len(buf) % 4: buf.append(0)
        views.append({'buffer': 0, 'byteOffset': len(buf), 'byteLength': a.nbytes, **({'target': target} if target else {})}); buf.extend(a.tobytes())
        d = {'bufferView': len(views) - 1, 'componentType': ct, 'count': len(a), 'type': ty}
        if norm: d['normalized'] = True
        if mm: d['min'] = a.min(0).tolist(); d['max'] = a.max(0).tolist()
        accs.append(d); return len(accs) - 1
    pos = {n: np.array(p, float) for n, _, p in BONES}
    nodes = [{'name': n, 'translation': (pos[n] - (pos[p] if p else 0)).tolist()} for n, p, _ in BONES]
    for n, p, _ in BONES:
        if p: nodes[IDX[p]].setdefault('children', []).append(IDX[n])
    ibm = np.tile(np.eye(4, dtype=np.float32), (len(BONES), 1, 1))
    for i, (n, _, p) in enumerate(BONES): ibm[i, 3, :3] = -np.array(p)            # column-major
    gm = []
    for name, (v, n, t, c, k, w) in zip(('PlayerBody', 'PlayerHead'), meshes):
        wb = np.round(w * 255).astype(int); wb[:, 0] += 255 - wb.sum(1)
        col = np.concatenate([np.round(np.clip(c, 0, 1) * 65535), np.full((len(c), 1), 65535)], 1).astype(np.uint16)
        at = {'POSITION': acc(v.astype(np.float32), 5126, 'VEC3', 34962, mm=True), 'NORMAL': acc(np.concatenate([np.round(n * 127), np.zeros((len(n), 1))], 1).astype(np.int8), 5120, 'VEC3', 34962, True),
              'COLOR_0': acc(col, 5123, 'VEC4', 34962, True), 'JOINTS_0': acc(k.astype(np.uint8), 5121, 'VEC4', 34962), 'WEIGHTS_0': acc(wb.astype(np.uint8), 5121, 'VEC4', 34962, True)}
        views[accs[at['NORMAL']]['bufferView']]['byteStride'] = 4
        ix = acc(t.reshape(-1).astype(np.uint16), 5123, 'SCALAR', 34963); gm.append({'name': name, 'primitives': [{'attributes': at, 'indices': ix, 'material': 0}]})
        assert len(v) < 65536
    ib = acc(ibm.reshape(-1, 16), 5126, 'MAT4'); nb = len(nodes)
    nodes += [{'name': m['name'], 'mesh': i, 'skin': 0} for i, m in enumerate(gm)]
    g = {'asset': {'version': '2.0', 'generator': 'blender/player_body.py'}, 'scene': 0, 'scenes': [{'nodes': [0] + list(range(nb, len(nodes)))}], 'nodes': nodes, 'meshes': gm,
         'materials': [{'name': 'clothes', 'pbrMetallicRoughness': {'metallicFactor': 0, 'roughnessFactor': 0.85}}],
         'skins': [{'joints': list(range(nb)), 'inverseBindMatrices': ib, 'skeleton': 0}], 'accessors': accs, 'bufferViews': views, 'buffers': [{'byteLength': len(buf)}]}
    while len(buf) % 4: buf.append(0)
    j = json.dumps(g, separators=(',', ':')).encode(); j += b' ' * (-len(j) % 4)
    with open(path, 'wb') as f:
        f.write(struct.pack('<4sII', b'glTF', 2, 28 + len(j) + len(buf))); f.write(struct.pack('<I4s', len(j), b'JSON')); f.write(j); f.write(struct.pack('<I4s', len(buf), b'BIN\0')); f.write(buf)
    print(path, os.path.getsize(path) // 1024, 'KB', sum(len(m[2]) for m in meshes), 'triangles')

if __name__ == '__main__': write(build(), sys.argv[1] if len(sys.argv) > 1 else OUT)

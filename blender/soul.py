# Builds the trapped souls (the night-shift workers of the "free the night shift" ending) and exports assets/models/soul.glb.
#   pip install bpy scikit-image scipy fast-simplification   then   python blender/soul.py
#   python blender/soul.py --render /tmp/soul.png     also renders the three of them (Cycles, CPU)
#
# Three people who were praying when the wax took them, and still are. Each is a whole gaunt human figure drowned in
# pale candle wax, and each has become a candle in a different way:
#   soul_0  kneels with palms together and head bowed; the candle grows out of the crown
#   soul_1  kneels with fingers locked and face thrown up, crying out; the wick stands in the open mouth
#   soul_2  has sunk to the waist and holds joined hands over the head; the fingertips burn. Others are under the surface
# Wax has run off them to the floor and set in columns, like bars.
#
# Pipeline (shared with tallow_man.py): wax_sdf.py primitives -> signed distance field -> marching cubes, painted per
# vertex -> decimated mesh -> colour and normal maps baked in Cycles -> glTF. Axes are three.js: y up, +z the way it
# faces, +x its left. The empties flame_0..2 mark the wick tips, where the game draws the flames.
import os, sys
import numpy as np
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE)
from wax_sdf import Sculpt, Grid, noise, noise_at, rot_xyz, V
import tallow_man as TM
from tallow_man import lin, sm, add_mesh

OUT = os.path.join(HERE, '..', 'assets', 'models', 'soul.glb')
SCALE = 1.12                                                       # a little over life-size: they have to read in the dark
TRIS, TEX = 15000, 1024

class Soul:
    def __init__(s, seed):
        s.S = Sculpt(seed); s.rng = s.S.rng; s.dark = []; s.skin = []; s.glow = []; s.flame = None
    def U(s, a, b): return float(s.rng.uniform(a, b))

    def moved(s, build, origin, rot=(0, 0, 0)):
        """Run `build` in local coordinates, then turn and place everything it made. Returns the point transform."""
        n = len(s.S.prims); marks = [len(L) for L in (s.dark, s.skin, s.glow)]; s.S.at((0, 0, 0), s.S.bone); build()
        M = rot_xyz(*rot); o = V(*origin); f = lambda p: (M @ np.asarray(p, np.float32).T).T + o
        for p in s.S.prims[n:]:
            p.a = f(p.a).astype(np.float32)
            if p.kind == 'cap': p.b = f(p.b).astype(np.float32)
            elif p.kind == 'ell': p.R = (M @ p.R).astype(np.float32)
        for L, m in zip((s.dark, s.skin, s.glow), marks): L[m:] = [(f(p), r, k) for p, r, k in L[m:]]
        return f

    # ------------------------------------------------------------------ anatomy
    def head(s, gape=0.0):
        """A gaunt human head, eyes shut tight. Origin: top of the neck. gape 0 (lips pressed) .. 1 (crying out)."""
        S = s.S; S.bone = 'head'; j = 0.036 * gape                       # how far the jaw has dropped
        S.ell((0, 0.115, -0.015), (0.073, 0.088, 0.092), k=0.03)
        S.ell((0, 0.125, 0.032), (0.06, 0.056, 0.048), k=0.025)
        S.ell((0, 0.055, 0.03), (0.05, 0.06, 0.048), k=0.025)
        S.ell((0, 0.02, -0.02), (0.047, 0.06, 0.055), k=0.03)
        for q in (1, -1):
            S.path([(0.009 * q, 0.1145, 0.080), (0.031 * q, 0.1095, 0.0765), (0.056 * q, 0.094, 0.053)], [0.0075, 0.0085, 0.0065], k=0.016)   # brow, drawn up in the middle
            S.path([(0.024 * q, 0.059, 0.071), (0.046 * q, 0.066, 0.058), (0.065 * q, 0.076, 0.02), (0.07 * q, 0.08, -0.01)], [0.0095, 0.0115, 0.0075, 0.006], k=0.016)
            S.ell((0.069 * q, 0.108, 0.034), (0.013, 0.026, 0.024), k=0.018, op='cut')
            S.ell((0.0305 * q, 0.087, 0.086), (0.0205, 0.0145, 0.021), rot=(0, 0.25 * q, -0.15 * q), k=0.009, op='cut')
            S.ball((0.030 * q, 0.0855, 0.0625), 0.0158, k=0.004)                                                      # the closed eye
            S.path([(0.0145 * q, 0.0835, 0.0755), (0.030 * q, 0.0785, 0.0785), (0.046 * q, 0.081, 0.066)], 0.0017, k=0.002, op='cut', mat='line')   # lashes squeezed together
            for y, z in ((0.0705, 0.0775), (0.064, 0.077)): S.path([(0.015 * q, y + 0.004, z), (0.030 * q, y - 0.001, z - 0.0005), (0.046 * q, y + 0.006, z - 0.013)], 0.0024, k=0.005)
            for i in range(3): S.path([(0.05 * q, 0.082 - i * 0.004, 0.061), (0.061 * q, 0.088 - i * 0.010, 0.044)], 0.0014, k=0.004, op='cut')
            S.ell((0.055 * q, 0.024 - j * 0.4, 0.045), (0.015, 0.030 + j * 0.4, 0.024), k=0.016, op='cut')                # hollow cheeks
            S.path([(0.0175 * q, 0.056, 0.084), (0.031 * q, 0.036, 0.077), (0.034 * q, 0.012 - j, 0.066)], [0.0022, 0.0032, 0.002], k=0.008, op='cut')
            S.ell((0.073 * q, 0.075, -0.012), (0.008, 0.027, 0.015), rot=(0.2, 0.3 * q, 0), k=0.006); S.ell((0.079 * q, 0.078, -0.005), (0.0055, 0.013, 0.007), k=0.005, op='cut')
            S.path([(0.062 * q, 0.062, -0.004), (0.0565 * q, 0.012 - j * 0.5, 0.006), (0.046 * q, -0.008 - j, 0.028), (0.022 * q, -0.024 - j, 0.060), (0, -0.0275 - j, 0.068)], [0.010, 0.0115, 0.0115, 0.0115, 0.0125], k=0.014)
            s.dark.append((V(0.030 * q, 0.092, 0.072), 0.021, 0.35))
        for i, y in enumerate((0.130, 0.140, 0.151)): S.path([(-0.034, y - 0.007, 0.071), (0, y, 0.0815), (0.034, y - 0.007, 0.071)], 0.0022, k=0.007, op='cut')    # pleading brow
        for q in (1, -1): S.path([(0.0045 * q, 0.117, 0.088), (0.0055 * q, 0.103, 0.0855)], 0.0018, k=0.004, op='cut')
        S.path([(0, 0.106, 0.081), (0, 0.083, 0.0935), (0, 0.0635, 0.103)], [0.0062, 0.0068, 0.0088], k=0.012)            # nose
        for q in (1, -1):
            S.ball((0.0105 * q, 0.0585, 0.0915), 0.0076, k=0.006); S.ell((0.0062 * q, 0.0535, 0.0975), (0.0032, 0.004, 0.0055), k=0.002, op='cut')
        S.path([(0, -0.03 - j, 0.02), (0, -0.02 - j, 0.05)], [0.026, 0.018], k=0.02); S.ell((0, -0.0225 - j, 0.0705), (0.016, 0.0125, 0.0115), k=0.010)
        S.ell((0, 0.028, 0.062), (0.028, 0.026, 0.024), k=0.018)                                                          # muzzle
        if gape < 0.1:
            S.path([(-0.024, 0.0215, 0.077), (0, 0.0255, 0.0885), (0.024, 0.0215, 0.077)], [0.0028, 0.0052, 0.0028], k=0.006); S.path([(-0.021, 0.0125, 0.0765), (0, 0.0105, 0.0865), (0.021, 0.0125, 0.0765)], [0.0028, 0.0058, 0.0028], k=0.006)
            S.path([(-0.027, 0.0145, 0.080), (-0.012, 0.0178, 0.0895), (0, 0.0168, 0.093), (0.012, 0.0178, 0.0895), (0.027, 0.0145, 0.080)], 0.0019, k=0.002, op='cut', mat='line')
        else:
            h = 0.014 + j * 0.62; c = 0.022 - j * 0.45
            S.ell((0, c, 0.06), (0.030, h + 0.012, 0.03), k=0.012); S.ell((0, c, 0.090), (0.0185, h * 1.12, 0.050), k=0.006, op='cut')
            a = np.linspace(0, 2 * np.pi, 13); S.path([(np.sin(t) * 0.0235, c + np.cos(t) * (h + 0.004), 0.0835 - abs(np.sin(t)) * 0.012 - 0.006 * (np.cos(t) < -0.3)) for t in a], 0.0026, k=0.014, smooth=2)
            for i in range(-3, 4): S.ell((i * 0.0058, c + h - 0.0035 - abs(i) * 0.0009, 0.0775 - abs(i) * 0.0022), (0.0027, 0.0062, 0.0026), k=0.0012, mat='tooth')
            s.dark.append((V(0, c, 0.055), 0.030, 1.0)); s.glow.append((V(0, c, 0.055), 0.04, 1.0))
        s.skin.append((V(0, 0.05, 0.07), 0.13, 1.0))

    def torso(s):
        """Hips at the origin, shoulders at y 0.43."""
        S = s.S; S.bone = 'torso'
        S.ell((0, 0.01, 0), (0.12, 0.09, 0.09), k=0.03); S.path([(0, 0, 0), (0, 0.15, -0.01), (0, 0.27, -0.01)], [0.095, 0.074, 0.085], k=0.04)
        S.ell((0, 0.32, -0.005), (0.128, 0.155, 0.09), k=0.03); S.path([(-0.165, 0.425, -0.01), (-0.08, 0.45, -0.02), (0.08, 0.45, -0.02), (0.165, 0.425, -0.01)], [0.04, 0.042, 0.042, 0.04], k=0.035)
        S.ell((0, 0.17, 0.092), (0.065, 0.075, 0.04), k=0.03, op='cut')                                                    # starved belly
        W = lambda y: np.sqrt(max(0.05, 1 - ((y - 0.32) / 0.18) ** 2))
        for q in (1, -1):
            for i in range(7):
                y0 = 0.215 + i * 0.031; P = [(q * np.sin(a) * 0.131 * W(y0), y0 + 0.02 - 0.05 * np.sin((np.pi - a) * 0.75), -0.005 + np.cos(a) * 0.094 * W(y0)) for a in np.linspace(2.7, 0.3, 7)]
                S.path(P, 0.0065, k=0.010)
            S.path([(0.012 * q, 0.437, 0.066), (0.08 * q, 0.452, 0.058), (0.16 * q, 0.452, 0.005)], [0.009, 0.0075, 0.010], k=0.012); S.ell((0.07 * q, 0.475, 0.025), (0.04, 0.02, 0.022), k=0.015, op='cut')
            S.path([(0.05 * q, 0.40, -0.085), (0.10 * q, 0.34, -0.09), (0.09 * q, 0.27, -0.085)], [0.013, 0.014, 0.008], k=0.02)
        for i in range(13): S.ball((0, 0.01 + i * 0.037, -0.083 - 0.018 * np.sin(i / 12 * 3.1)), 0.0125, k=0.012)

    def arm(s, q, sh, el, wr):
        S = s.S; S.bone = 'arm'; sh, el, wr = V(*sh), V(*el), V(*wr); m = lambda t: sh + (el - sh) * t; n = lambda t: el + (wr - el) * t; out = V(0.008 * q, 0, 0.004)
        S.ell(sh, (0.045, 0.045, 0.043), k=0.03)
        S.path([sh, m(0.35) + out, m(0.8), el], [0.036, 0.034, 0.0235, 0.024], k=0.02); S.ball(el + (el - (sh + wr) / 2) * 0.09, 0.019, k=0.015)
        S.path([el, n(0.3) + out, n(0.75), wr], [0.0255, 0.0275, 0.0185, 0.0165], k=0.015); S.path([n(0.25) - out, n(0.95) - out * 0.8], [0.008, 0.006], k=0.008)

    def hand(s, q, folded):
        """Wrist at the origin, fingers up +y, palm toward the other hand (the x = 0 plane)."""
        S = s.S; S.bone = 'hand'
        S.path([(0.021 * q, -0.02, 0), (0.0185 * q, 0.02, 0)], [0.0165, 0.017], k=0.01)
        S.ell((0.0145 * q, 0.052, 0.0), (0.0125, 0.05, 0.037), k=0.010)
        for f in range(4):
            z = (1.5 - f) * 0.0188; L = (0.074, 0.084, 0.079, 0.062)[f]; b = V(0.0135 * q, 0.092 - abs(f - 1.3) * 0.004, z)
            S.path([(0.021 * q, 0.03, z * 0.55), (0.0225 * q, 0.07, z * 0.9), b + V(0.006 * q, 0, 0)], [0.004, 0.0043, 0.007], k=0.006)
            if folded:                                                                                                    # fingers bent across the back of the other hand
                z2 = z + 0.0047 * q; S.path([b, (0.002 * q, 0.112, z2), (-0.021 * q, 0.103, z2), (-0.0315 * q, 0.074, z2), (-0.0290 * q, 0.054, z2)], [0.0094, 0.0092, 0.0088, 0.0082, 0.0074], k=0.003)
                S.ball((-0.023 * q, 0.1035, z2), 0.0096, k=0.003)
            else:
                t = b + V(-0.0045 * q, L, -z * 0.12); p = [b, b + (t - b) * 0.45 + V(0.002 * q, 0, 0), b + (t - b) * 0.75, t]
                S.path(p, [0.0096, 0.0084, 0.0080, 0.0066], k=0.003); S.ball(p[1], 0.0095, k=0.004); S.ball(p[2], 0.0086, k=0.004)
        S.path([(0.017 * q, 0.012, 0.022), (0.016 * q, 0.045, 0.044), (0.0115 * q, 0.072, 0.047), (0.0095 * q, 0.095, 0.040)], [0.0125, 0.0115, 0.0092, 0.0072], k=0.006)
        s.skin.append((V(0.01 * q, 0.08, 0), 0.13, 0.7))

    def legs(s, hip):
        S = s.S; S.bone = 'leg'
        for q in (1, -1):
            h = V(*hip) + V(0.075 * q, 0, 0); k = V(0.115 * q, 0.075, hip[2] + 0.17); f = V(0.09 * q, 0.05, hip[2] - 0.27)
            S.path([h, (h + k) / 2 + V(0.01 * q, 0, 0.012), k], [0.075, 0.066, 0.05], k=0.03); S.ball(k + V(0, 0.01, 0.018), 0.036, k=0.02)
            S.path([k, (k + f) / 2 + V(0, 0.012, 0), f], [0.045, 0.048, 0.03], k=0.025); S.path([f, f + V(0.004 * q, -0.012, -0.10)], [0.03, 0.022], k=0.02)

    # ------------------------------------------------------------------ wax
    def wick(s, p, d=(0, 1, 0), L=0.04):
        d = V(*d); d /= np.linalg.norm(d); p = V(*p); s.S.at((0, 0, 0), 'wick')
        s.S.path([p - d * 0.02, p + d * L * 0.5, p + d * L + V(0.004, 0, 0.003)], [0.0052, 0.0046, 0.0036], k=0.003, mat='wick'); s.flame = p + d * L; s.glow.append((p, 0.07, 1.0))

    def puddle(s, R=0.36, zc=-0.06, rim=0.022):
        s.S.at((0, 0, 0), 'floor'); s.S.ell((0, 0.0, zc), (R * 0.95, 0.035, R), k=0.03)
        for i in range(17):
            a = i / 17 * 6.283 + s.U(-0.15, 0.15); r = R * s.U(0.72, 1.06); s.S.ell((np.sin(a) * r, 0.0, zc + np.cos(a) * r), (s.U(0.06, 0.12), s.U(0.015, rim), s.U(0.06, 0.12)), k=0.035)

    def bars(s, pts, k=0.016):
        """Runs that reached the floor and set: thick at both ends, thin and beaded between."""
        s.S.at((0, 0, 0), 'bar')
        for (x, y, z, dx, dz, r) in pts:
            P = []; R = []; n = 7
            for i in range(n):
                t = i / (n - 1); P.append((x + dx * t ** 1.5 + s.U(-.003, .003), y * (1 - t) + 0.012 * t, z + dz * t ** 1.5 + s.U(-.003, .003))); R.append(r * (0.62 + 0.95 * (2 * t - 0.85) ** 2 * (1.25 if t > 0.5 else 0.9)) * s.U(0.9, 1.12))
            s.S.path(P, R, k=k); s.S.ell((x + dx, 0.01, z + dz), (r * 4, r * 1.6, r * 4), k=0.03)

    def skirt(s, y, rx, rz, zc, n=64, low=0.02, front=1.0, spread=1.45):
        """The apron and trousers, or what the wax made of them: heavy folds from the waist to the floor."""
        s.S.at((0, 0, 0), 'skirt')
        for i in range(n):
            a = i / n * 6.283 + s.U(-0.06, 0.06); c, q = np.cos(a), np.sin(a); L = s.U(0.8, 1.0) if c < 0.35 else s.U(0.35, 0.95) * front; y0 = y + s.U(-0.03, 0.13) * (1.2 - 0.6 * (c > 0.6)); y1 = max(low, y - (y - low) * L)
            w = 1 + (spread - 1) * (y - y1) / y; r = s.U(0.007, 0.012) if i % 3 else s.U(0.014, 0.021); top = 0.80 if y0 > y + 0.03 else 0.95
            s.S.path([(q * rx * top, y0, zc + c * rz * top), (q * rx * (1 + (w - 1) * 0.35), (y * 2 + y1) / 3, zc + c * rz * (1 + (w - 1) * 0.45)), (q * rx * (w + 1) / 2 * 1.02, (y + y1 * 2) / 3, zc + c * rz * (w * 0.75 + 0.25)), (q * rx * w, y1, zc + c * rz * w)],
                     [r * 1.1, r * 1.15, r * 0.9, r * (1.7 if y1 <= low + 0.03 else 0.9)], k=0.010)
            if y1 > low + 0.03: s.S.ball((q * rx * w, y1, zc + c * rz * w), r * 1.25, k=0.006)
        for i in range(34):                                                                                               # and over the thighs down to the knees
            q = 1 if i % 2 else -1; x = 0.095 + s.U(-0.062, 0.062); y0 = s.U(0.24, 0.42); y1 = max(0.03, y0 - s.U(0.08, 0.34)); r = s.U(0.005, 0.0115); f = lambda y: zc + 0.012 + np.interp(y, (0.04, 0.12, 0.44), (0.235, 0.215, 0.085)) - ((x - 0.1) / 0.07) ** 2 * 0.03
            s.S.path([(q * x, y, f(y)) for y in np.linspace(y0, y1, 4)], [r * 0.7, r, r * 0.9, r * 1.2], k=0.009)

    def shroud(s, T, n=40, L=(0.10, 0.42), gap=0.5):
        """Wax poured over the shoulders, set as a torn cape round the back and arms; open at the chest."""
        s.S.at((0, 0, 0), 'shroud')
        for i in range(n):
            a = gap + (i + s.U(0, 1)) / n * (6.283 - 2 * gap); c, q = np.cos(a), np.sin(a); ln = s.U(*L) * (0.75 if c > 0.2 else 1.1); r = s.U(0.0065, 0.0135)
            P = [T(V(q * 0.062, 0.50, -0.01 + c * 0.055)), T(V(q * 0.135, 0.474, -0.012 + c * 0.085)), T(V(q * 0.198, 0.425, -0.012 + c * 0.108))]; e = P[2] + V(q * 0.012, 0, c * 0.012)
            s.S.path(P + [e - V(0, ln * 0.5, 0), e - V(0, ln, 0)], [r, r * 1.15, r * 1.1, r * 0.75, r * 0.6], k=0.012); s.S.ball(e - V(0, ln, 0), r * 0.95, k=0.006)

    def runs(s, count, y0=0.25, L=(0.06, 0.3), r=(0.0028, 0.007), avoid=None, free_max=0.09, only=None):
        """Wax poured over the finished figure: starts on something facing up, follows the surface down, hangs free where it falls away."""
        S = s.S; hi = np.max([p.bounds(0)[1] for p in S.prims], 0); lo = np.min([p.bounds(0)[0] for p in S.prims], 0)
        g = Grid(lo - 0.03, hi + 0.03, 0.006).run(S.prims); S.at((0, 0, 0), 'run'); U = s.U; done = tries = 0
        src = [p for p in S.prims if p.op == 'add' and p.mat == 'wax' and p.bone in (only or ('torso', 'arm', 'head', 'hand'))]
        while done < count and tries < count * 40:
            tries += 1; q = src[s.rng.integers(len(src))]; a = q.a if q.a.ndim == 1 else q.a[s.rng.integers(len(q.a))]; d = V(U(-1, 1), U(0, 1.2), U(-1, 1)); p = a + d / np.linalg.norm(d) * 0.05
            for _ in range(8): p = p - g.normal(p[None])[0] * g.sample(p[None])[0]
            if abs(g.sample(p[None])[0]) > 0.004 or p[1] < y0 or (avoid and avoid(p)): continue
            P = [p.copy()]; ln = U(*L); rr = U(*r); free = 0; st = 0.013
            for _ in range(int(ln / st)):
                p = p + V(U(-1, 1) * 0.001, -st, U(-1, 1) * 0.001); dd = g.sample(p[None])[0]
                if dd < 0.012: p = p - g.normal(p[None])[0] * (dd - rr * 0.3)
                else: free += st
                if avoid and avoid(p): break
                P.append(p.copy())
                if free > free_max: break
            if len(P) < 4 or p[1] < 0.04: continue
            S.path(P, np.linspace(rr * 0.75, rr * 0.8, len(P)), k=0.008, smooth=1); S.ball(P[-1], rr * 1.4, k=0.006); done += 1

# ================================================================== THE THREE
def near(c, r): c = V(*c); return lambda p: np.linalg.norm(p - c) < r

def soul_0():
    """Palms together, head bowed over them, a candle standing in the skull."""
    s = Soul(1931); S = s.S; hip = (0, 0.47, -0.08); lean = 0.16
    s.puddle(); s.legs(hip); T = s.moved(s.torso, hip, (lean, 0, 0)); N = T(V(0, 0.55, 0.012)); hr = (0.52, 0.0, 0.05)
    S.at((0, 0, 0), 'torso'); S.path([T(V(0, 0.42, -0.02)), (T(V(0, 0.42, -0.02)) + N) / 2 + V(0, 0, -0.008), N + V(0, 0.03, 0)], [0.055, 0.044, 0.045], k=0.03)
    H = s.moved(lambda: s.head(0), N, hr); wr = V(0, 0.80, 0.245); M = (-0.20, 0, 0)
    for q in (1, -1):
        s.S.at((0, 0, 0), 'arm'); s.arm(q, T(V(0.17 * q, 0.42, 0)), (0.205 * q, 0.665, 0.13), wr + V(0.021 * q, -0.018, 0.0)); s.moved(lambda: s.hand(q, False), wr, M)
    # the candle: half melted into the crown, its wax down over the hair and neck
    S.at((0, 0, 0), 'head'); c0, c1 = H(V(0.004, 0.180, -0.03)), H(V(0.004, 0.180, -0.03)) + V(0.010, 0.066, -0.006)
    S.path([c0 - V(0, 0.03, 0), c0, (c0 + c1) / 2, c1], [0.048, 0.045, 0.043, 0.042], k=0.014); S.ball(c1, 0.0455, k=0.008)
    for a, h in ((0.4, 0.012), (1.5, 0.045), (2.3, 0.05), (3.2, 0.028), (4.6, 0.016), (5.5, 0.008)): S.path([c1 + V(np.sin(a) * 0.037, -0.01, np.cos(a) * 0.037), c1 + V(np.sin(a) * 0.036, h, np.cos(a) * 0.036)], [0.017, 0.007], k=0.016)
    S.ell(c1 + V(0, 0.034, 0), (0.034, 0.032, 0.034), k=0.006, op='cut'); s.wick(c1 + V(0, 0.004, 0), L=0.045)
    for i in range(15):                                                                                                   # and what ran off it
        a = s.U(0, 6.283); r = s.U(0.005, 0.009); w = V(np.sin(a), 0, np.cos(a)); S.path([c1 + w * 0.044 + V(0, 0.004, 0), c1 + w * 0.047 - V(0, 0.05, 0), c0 + w * 0.055 - V(0, 0.012, 0), c0 + w * 0.078 - V(0, s.U(0.02, 0.05), 0)], [r, r * 0.8, r, r * 1.3], k=0.008)
    for i in range(30):                                                                                                   # wax hair, parted round the face
        a = s.U(0.75, 5.53); r = s.U(0.005, 0.0095); low = s.U(-0.07, 0.05); P = [(np.sin(a) * w, y, -0.015 + np.cos(a) * w * 1.24) for y, w in ((0.195, 0.028), (0.165, 0.060), (0.115, 0.077), (max(low, 0.05), 0.074), (low, 0.066))]
        S.path([H(V(*p)) for p in P[:3]] + [H(V(*P[3])) + V(0, -0.004, 0), H(V(*P[4])) + V(0, -0.012, 0)], [r, r, r * 0.95, r * 0.8, r * 0.9], k=0.011)
    for x, l in ((0.018, 0.055), (-0.028, 0.075), (0.046, 0.09), (-0.05, 0.06)): S.path([H(V(x * 0.8, 0.185, 0.03)), H(V(x, 0.155, 0.066 - abs(x) * 0.3)), H(V(x, 0.155 - l, 0.083 - abs(x) * 0.42))], [0.007, 0.006, 0.0065], k=0.009)
    s.skirt(0.44, 0.125, 0.10, -0.07, front=0.75); s.shroud(T, gap=0.75)
    lips = H(V(0, 0.017, 0.09))                                                                                            # strings from the lips and nose to the hands: it cannot stop
    for x in (-0.012, 0.004, 0.015): S.path([lips + V(x, 0.002, -0.004), lips + V(x * 0.8, -0.045, 0.028), (x * 0.9, 0.90, 0.235)], [0.0042, 0.0018, 0.004], k=0.005)
    E = 0.205
    s.bars([(E, 0.655, 0.12, 0.03, 0.02, 0.015), (E - 0.03, 0.70, 0.16, 0.05, 0.05, 0.010), (-E, 0.655, 0.12, -0.035, 0.03, 0.016), (-E + 0.04, 0.71, 0.17, -0.02, 0.07, 0.009), (0.012, 0.79, 0.25, 0.02, 0.05, 0.012), (-0.02, 0.785, 0.245, -0.05, 0.03, 0.008),
            (0.185, 0.87, -0.05, 0.09, -0.10, 0.017), (-0.18, 0.87, -0.05, -0.10, -0.08, 0.015), (0.10, 0.80, -0.10, 0.06, -0.20, 0.020), (-0.09, 0.80, -0.10, -0.07, -0.19, 0.018), (0.0, 0.74, -0.12, 0.01, -0.22, 0.020)])
    fc = H(V(0, 0.06, 0.08)); s.runs(95, avoid=near(fc, 0.062)); s.runs(26, y0=0.6, L=(0.04, 0.12), only=('arm', 'hand'), avoid=near(fc, 0.062)); return s

def soul_1():
    """Fingers locked, thrown back, still crying out. The wick is down its throat."""
    s = Soul(77); S = s.S; hip = (0, 0.47, -0.05); lean = -0.10
    s.puddle(zc=-0.04); s.legs(hip); T = s.moved(s.torso, hip, (lean, 0.10, 0)); N = T(V(0, 0.55, 0.0)); hr = (-0.50, 0.12, -0.12)
    S.at((0, 0, 0), 'torso'); S.path([T(V(0, 0.42, -0.02)), (T(V(0, 0.42, -0.02)) + N) / 2 + V(0, 0, 0.012), N + V(0, 0.015, 0)], [0.055, 0.045, 0.046], k=0.03)
    for q in (1, -1): S.path([T(V(0.012 * q, 0.44, 0.055)), N + V(0.045 * q, 0.02, 0.005)], [0.009, 0.011], k=0.012)                    # neck strained
    S.ell((N + T(V(0, 0.44, 0.03))) / 2 + V(0, 0.01, 0.036), (0.012, 0.018, 0.011), k=0.01)
    H = s.moved(lambda: s.head(1.0), N, hr); wr = V(0.0, 0.815, 0.29); M = (0.22, 0, 0.0)
    for q in (1, -1):
        S.at((0, 0, 0), 'arm'); s.arm(q, T(V(0.17 * q, 0.42, 0)), (0.215 * q, 0.70, 0.13), wr + V(0.021 * q, -0.016, -0.006)); s.moved(lambda: s.hand(q, True), wr, M)
    S.at((0, 0, 0), 'head'); m = H(V(0, 0.006, 0.066)); d = H(V(0, 0.006, 0.166)) - m; S.path([m - d * 0.5, m - d * 0.05], [0.016, 0.0165], k=0.006); s.wick(m, d * 0.4 + V(0, 0.075, 0), L=0.06)
    for x, z0, l in ((0.0215, 0.079, 0.10), (-0.020, 0.081, 0.15), (0.004, 0.081, 0.08), (-0.009, 0.08, 0.12)):                             # the pool overflows down the chin
        a = H(V(x, -0.012, z0)); S.path([a, H(V(x * 1.35, -0.052, 0.080)), H(V(x * 1.35, -0.064, 0.05)) + V(0, -0.02, 0.012), H(V(x * 1.35, -0.064, 0.05)) + V(0, -l, 0.018)], [0.0055, 0.0065, 0.0048, 0.006], k=0.007)
    for q in (1, -1):                                                                                                    # wept wax, set on the cheeks
        for x, r in ((0.027, 0.0042), (0.038, 0.0052)): S.path([H(V(x * q, 0.079, 0.077)), H(V((x + 0.010) * q, 0.056, 0.069)), H(V((x + 0.024) * q, 0.036, 0.040)), H(V((x + 0.028) * q, 0.022, 0.008))], [r * 0.7, r, r, r * 1.3], k=0.006)
    for i in range(34):                                                                                                  # hair falls straight back off the head and sets in cords
        a = s.U(0.9, 5.38); r = s.U(0.006, 0.011); b = [H(V(np.sin(a) * w, y, -0.015 + np.cos(a) * w * 1.24)) for y, w in ((0.200, 0.02), (0.170, 0.058), (0.115, 0.078))]; e = b[2] + V(0, -s.U(0.05, 0.24), -0.012)
        S.path(b + [(b[2] + e) / 2 + V(0, 0, -0.012), e], [r * 0.9, r, r, r * 0.8, r * 0.7], k=0.011)
    s.skirt(0.44, 0.125, 0.10, -0.04, front=0.7); s.shroud(T, gap=0.8)
    s.bars([(0.215, 0.69, 0.12, 0.05, 0.03, 0.016), (0.17, 0.735, 0.18, 0.06, 0.07, 0.009), (-0.215, 0.69, 0.12, -0.03, 0.05, 0.015), (-0.15, 0.75, 0.2, -0.07, 0.05, 0.010), (0.015, 0.80, 0.28, 0.03, 0.03, 0.013), (-0.018, 0.80, 0.29, -0.03, 0.05, 0.009), (0.0, 0.81, 0.31, 0.0, 0.07, 0.007),
            (0.18, 0.88, -0.10, 0.11, -0.10, 0.018), (-0.18, 0.88, -0.12, -0.09, -0.12, 0.016), (0.075, 0.98, -0.14, 0.09, -0.20, 0.017), (-0.06, 1.0, -0.15, -0.06, -0.22, 0.019), (0.0, 0.92, -0.17, 0.02, -0.16, 0.022)])
    fc = H(V(0, 0.045, 0.08)); s.runs(95, avoid=near(fc, 0.074)); s.runs(26, y0=0.6, L=(0.04, 0.12), only=('arm', 'hand'), avoid=near(fc, 0.074)); return s

def soul_2():
    """Sunk to the waist, joined hands held up out of it, burning at the fingertips. Not alone in there."""
    s = Soul(405); S = s.S; hip = (0, 0.24, -0.03); lean = 0.05
    s.puddle(R=0.40, zc=0.0, rim=0.03); S.at((0, 0, 0), 'floor')
    S.ell((0, 0.05, -0.01), (0.33, 0.13, 0.31), k=0.06); S.ell((0.02, 0.16, -0.03), (0.235, 0.15, 0.20), k=0.06); S.ell((-0.02, 0.27, -0.03), (0.165, 0.09, 0.135), k=0.05)      # the heap
    for i in range(60):
        a = s.U(0, 6.283); q, c = np.sin(a), np.cos(a); r = s.U(0.008, 0.018); y0 = s.U(0.22, 0.38); f = lambda y: 0.115 + 0.23 * np.clip((0.40 - y) / 0.38, 0, 1) ** 1.25; y1 = s.U(0.015, 0.14)
        S.path([(q * f(y) * 1.03, y, -0.02 + c * f(y) * 0.95) for y in np.linspace(y0, y1, 5)], [r * 0.6, r, r, r * 0.9, r * 1.5], k=0.012)
    T = s.moved(s.torso, hip, (lean, -0.08, 0)); N = T(V(0, 0.55, 0.01)); hr = (-0.16, -0.06, 0.16)
    S.at((0, 0, 0), 'torso'); S.path([T(V(0, 0.42, -0.02)), (T(V(0, 0.42, -0.02)) + N) / 2, N + V(0, 0.02, 0)], [0.055, 0.044, 0.045], k=0.03)
    H = s.moved(lambda: s.head(0.62), N, hr); wr = V(0.0, 1.085, 0.085); M = (0.05, 0, 0)
    for q in (1, -1):
        sh = T(V(0.165 * q, 0.435, 0)); S.at((0, 0, 0), 'arm'); S.path([T(V(0.10 * q, 0.40, -0.02)), sh + V(0, 0.015, 0)], [0.05, 0.045], k=0.03)
        s.arm(q, sh, (0.205 * q, 0.895, 0.125), wr + V(0.022 * q, -0.018, 0)); s.moved(lambda: s.hand(q, False), wr, M)
    S.at((0, 0, 0), 'hand'); tip = wr + V(0, 0.172, 0.006); S.path([tip - V(0, 0.03, 0), tip], [0.018, 0.015], k=0.016); s.wick(tip + V(0, 0.004, 0), L=0.042)
    for i in range(16):                                                                                                  # the fingers are the candle: melt runs down over the knuckles and wrists
        a = s.U(0, 6.283); r = s.U(0.0045, 0.0085); L = s.U(0.05, 0.22); S.path([tip + V(np.sin(a) * 0.010, 0.0, np.cos(a) * 0.012), tip + V(np.sin(a) * 0.021, -0.045, np.cos(a) * 0.030), tip + V(np.sin(a) * 0.028, -0.045 - L * 0.5, np.cos(a) * 0.038), tip + V(np.sin(a) * 0.030, -0.045 - L, np.cos(a) * 0.036)], [r, r * 0.9, r * 0.8, r * 1.15], k=0.009)
    # a veil of wax over the head: it fell from the hands, and only the face still shows
    S.bone = 'head'; S.ell(H(V(0, 0.125, -0.03)), (0.083, 0.092, 0.095), rot=hr, k=0.02)
    for i in range(44):
        a = 0.62 + (i + s.U(0, 1)) / 44 * 5.04; r = s.U(0.0075, 0.0135); b = [H(V(np.sin(a) * w, y, -0.02 + np.cos(a) * w * 1.18)) for y, w in ((0.215, 0.03), (0.175, 0.068), (0.10, 0.088), (0.02, 0.092))]; f = 1.0 + 0.55 * s.U(0.6, 1)
        e = V(np.sin(a) * 0.092 * f * 1.25, N[1] - s.U(0.10, 0.30), N[2] - 0.02 + np.cos(a) * 0.092 * f); S.path(b + [e], [r, r, r, r * 1.05, r * 0.7], k=0.016)
    for x, l in ((0.03, 0.05), (-0.022, 0.07), (0.0, 0.035)): S.path([H(V(x * 0.8, 0.20, 0.02)), H(V(x, 0.165, 0.066)), H(V(x, 0.165 - l, 0.083 - abs(x) * 0.35))], [0.009, 0.0075, 0.007], k=0.010)
    s.bars([(0.205, 0.88, 0.12, 0.10, 0.10, 0.015), (-0.205, 0.88, 0.12, -0.10, 0.08, 0.016), (0.17, 0.93, 0.12, 0.05, 0.20, 0.009), (-0.16, 0.95, 0.12, -0.03, 0.22, 0.010), (0.12, 0.985, 0.10, 0.02, 0.24, 0.007), (0.18, 0.68, -0.05, 0.13, -0.10, 0.018), (-0.18, 0.68, -0.05, -0.14, -0.09, 0.017), (0.06, 0.62, -0.12, 0.05, -0.20, 0.022), (-0.07, 0.62, -0.12, -0.05, -0.20, 0.020)])
    # the others, under the surface
    TM.S, TM.DARK, TM.GLOW, TM.FLESH = S, s.dark, s.glow, s.skin
    TM.pressed_face(V(0.125, 0.20, 0.185), (0.45, 0.45, 0.9), 0.074, 'face', roll=-0.35, glow=0.25); TM.pressed_face(V(-0.205, 0.155, 0.135), (-0.85, 0.45, 0.7), 0.066, 'face', roll=0.4, glow=0.2)
    TM.pressed_hand(V(-0.04, 0.21, 0.215), (-0.1, 0.55, 1), 0.070, 'face', roll=0.25); TM.pressed_hand(V(0.285, 0.13, 0.02), (1, 0.5, 0.2), 0.064, 'face', roll=-0.3)
    TM.pressed_face(V(-0.09, 0.16, -0.225), (-0.3, 0.4, -1), 0.066, 'face', roll=0.3, glow=0.2)
    fc = H(V(0, 0.05, 0.08)); s.runs(80, y0=0.4, avoid=near(fc, 0.066)); s.runs(34, y0=0.72, L=(0.05, 0.16), only=('arm', 'hand'), avoid=near(fc, 0.066)); return s

# ================================================================== MESH + PAINT
def paint(s, g, P):
    n = g.normal(P); mix = lambda a, b, t: a + (b - a) * np.clip(t, 0, 1)[:, None]; N = lambda c, seed, st=1.0: noise_at(P, c, seed, st).astype(np.float32)
    ao = np.ones(len(P), np.float32)
    for d, w in ((0.005, 0.3), (0.013, 0.35), (0.034, 0.4)): ao -= w * np.clip(1 - g.sample(P + n * d) / d, 0, 1)
    ao = np.clip(ao, 0, 1); thin = 1 - np.clip(-g.sample(P - n * 0.016) / 0.015, 0, 1)
    c = np.tile(lin((0.86, 0.81, 0.70)), (len(P), 1)).astype(np.float32)                                                 # old church candles
    c = mix(c, lin((0.93, 0.90, 0.82)), sm(-0.2, 0.7, N(0.10, 11))); c = mix(c, lin((0.78, 0.69, 0.52)), sm(0.0, 0.8, N(0.07, 12, 1.8)) * 0.7)
    c = mix(c, lin((0.66, 0.56, 0.40)), sm(0.2, 0.8, N(0.012, 13, 9.0)) * 0.35)                                           # streaks
    c = mix(c, lin((0.97, 0.92, 0.80)), thin * 0.5); c = mix(c, lin((0.95, 0.92, 0.84)), sm(0.45, 1.0, n[:, 1]) * 0.35)      # light comes through where it is thin
    for p, r, k in s.skin: d = np.linalg.norm(P - p, axis=1); c = mix(c, lin((0.84, 0.76, 0.66)), sm(1.0, 0.45, d / r) * k * 0.45)   # skin, just under the wax
    v = np.abs(N(0.026, 15, 1.6) + 0.45 * N(0.011, 16)); c = mix(c, lin((0.58, 0.42, 0.38)), (1 - sm(0, 0.07, v)) * 0.3)
    c = mix(c, lin((0.56, 0.49, 0.38)), sm(0.10, 0.0, P[:, 1]) * 0.55); c = mix(c, lin((0.30, 0.25, 0.19)), sm(0.3, 0.9, N(0.05, 18)) * sm(0.35, 0.02, P[:, 1]) * 0.6)     # floor dirt
    c = c * (0.13 + 0.87 * ao ** 1.4)[:, None]; c = mix(c, c * lin((0.97, 0.84, 0.70)), 1 - ao)
    for p, r, k in s.dark: c = mix(c, lin((0.12, 0.035, 0.015)), sm(1, 0.45, np.linalg.norm(P - p, axis=1) / r) * k)
    for p in s.S.prims:
        lo, hi = p.bounds(0.004); i = np.nonzero(((P > lo) & (P < hi)).all(1))[0] if p.mat != 'wax' else ()
        if not len(i): continue
        d = p.dist(P[i, 0], P[i, 1], P[i, 2])
        if p.mat == 'line': c[i] = mix(c[i], lin((0.16, 0.05, 0.02)), sm(0.0022, 0.0004, d) * 0.85)
        elif p.mat == 'tooth': c[i] = mix(c[i], lin((0.72, 0.58, 0.36)), sm(0.0018, 0.0008, d))
        elif p.mat == 'wick': c[i] = mix(c[i], lin((0.035, 0.025, 0.02)), sm(0.0035, 0.0015, d))
    d = np.linalg.norm(P - s.flame, axis=1); c = mix(c, lin((1.0, 0.94, 0.80)), sm(0.10, 0.045, d) * 0.55 * (c.sum(1) > 0.05))    # molten round the wick
    return np.clip(c, 0, 1)

def build(i):
    s = (soul_0, soul_1, soul_2)[i](); lo = np.min([p.bounds(0)[0] for p in s.S.prims], 0); hi = np.max([p.bounds(0)[1] for p in s.S.prims], 0); lo[1] = -0.012
    g = Grid(lo - V(0.02, 0, 0.02), hi + 0.02, 0.0030).run(s.S.prims)
    fine = noise(g.ax, 0.05, 1, 2.0) * 0.0022 + noise(g.ax, 0.016, 2, 1.8) * 0.0008; g.D += fine
    g.D[:, 0, :] = np.maximum(g.D[:, 0, :], 0.001)                                                                        # close it under the floor
    v, f = g.mesh(); return v, f, paint(s, g, v), s.flame

def finish(H):
    import bpy, fast_simplification
    bpy.ops.wm.read_factory_settings(use_empty=True); sc = bpy.context.scene; sc.render.engine = 'CYCLES'; sc.cycles.samples = 2; sc.cycles.use_denoising = False; lows = []
    for i, (v, f, col, flame) in enumerate(H):
        high = add_mesh(bpy, 'high', v, f, (('Col', col),)); p, t = fast_simplification.simplify(v, f, target_count=TRIS, agg=4)
        ok = (t[:, 0] != t[:, 1]) & (t[:, 1] != t[:, 2]) & (t[:, 0] != t[:, 2]) & ~(p[t][:, :, 1] < -0.008).all(1); t = t[ok]; used = np.unique(t); ix = np.zeros(len(p), np.int32); ix[used] = np.arange(len(used)); p, t = p[used].astype(np.float32), ix[t]
        low = add_mesh(bpy, f'soul_{i}', p, t); me = low.data; bpy.ops.object.select_all(action='DESELECT'); bpy.context.view_layer.objects.active = low; low.select_set(True)
        bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT'); bpy.ops.uv.smart_project(angle_limit=np.radians(75), island_margin=0.0, scale_to_bounds=False, correct_aspect=False); bpy.ops.uv.select_all(action='SELECT'); bpy.ops.uv.average_islands_scale(); bpy.ops.object.mode_set(mode='OBJECT')
        c = p[t].mean(1); k = np.where(np.linalg.norm(c - FOCUS[i], axis=1) < 0.17, 2.0, np.where(c[:, 1] < 0.2, 0.7, 1.0))      # more texels for the face and hands
        uv = np.zeros(len(t) * 6, np.float32); L = me.uv_layers.active.data; L.foreach_get('uv', uv); L.foreach_set('uv', (uv.reshape(-1, 2) * np.repeat(k, 3)[:, None]).astype(np.float32).ravel())
        bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.uv.select_all(action='SELECT'); bpy.ops.uv.pack_islands(margin_method='FRACTION', margin=0.0018, rotate=True); bpy.ops.object.mode_set(mode='OBJECT')
        hm = bpy.data.materials.new('high'); hm.use_nodes = True; nt = hm.node_tree; nt.nodes.clear(); out = nt.nodes.new('ShaderNodeOutputMaterial'); em = nt.nodes.new('ShaderNodeEmission'); vc = nt.nodes.new('ShaderNodeVertexColor'); vc.layer_name = 'Col'; nt.links.new(vc.outputs[0], em.inputs[0]); df = nt.nodes.new('ShaderNodeBsdfDiffuse'); high.data.materials.append(hm)
        lm = bpy.data.materials.new(f'soul_{i}'); lm.use_nodes = True; me.materials.append(lm); LN = lm.node_tree; B = LN.nodes['Principled BSDF']; high.select_set(True)
        for name in ('color', 'normal'):
            im = bpy.data.images.new(f'soul_{i}_{name}', TEX, TEX); im.colorspace_settings.name = 'sRGB' if name == 'color' else 'Non-Color'; tn = LN.nodes.new('ShaderNodeTexImage'); tn.image = im; LN.nodes.active = tn
            nt.links.new((em if name == 'color' else df).outputs[0], out.inputs['Surface'])
            bpy.ops.object.bake(type='EMIT' if name == 'color' else 'NORMAL', use_selected_to_active=True, cage_extrusion=0.012, max_ray_distance=0.03, margin=4, use_clear=True, **({} if name == 'color' else {'normal_space': 'TANGENT'}))
            im.filepath_raw = f'/tmp/bl/soul_{i}_{name}.png'; im.file_format = 'PNG'; im.save(); im.pack()
            if name == 'color': LN.links.new(tn.outputs[0], B.inputs['Base Color'])
            else: nm = LN.nodes.new('ShaderNodeNormalMap'); LN.links.new(tn.outputs[0], nm.inputs['Color']); LN.links.new(nm.outputs[0], B.inputs['Normal'])
        B.inputs['Roughness'].default_value = 0.42; bpy.data.objects.remove(high); low.scale = (SCALE,) * 3; low.select_set(True); bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
        me.validate(); e = bpy.data.objects.new(f'flame_{i}', None); q = flame * SCALE; e.location = (q[0], -q[2], q[1]); sc.collection.objects.link(e); lows.append(low); print(low.name, 'tris', len(t), 'from', len(f), 'flame', np.round(q, 3))
    bpy.ops.export_scene.gltf(filepath=OUT, export_format='GLB', export_yup=True, export_normals=True, export_texcoords=True, export_image_format='JPEG', export_image_quality=82, export_animations=False, export_vertex_color='NONE')
    print('wrote', OUT, os.path.getsize(OUT) // 1024, 'KB')
    if '--render' in sys.argv: render(bpy, lows, H, sys.argv[sys.argv.index('--render') + 1])
FOCUS = np.array([(0, 1.03, 0.14), (0, 1.06, 0.06), (0, 0.86, 0.06)], np.float32)

def render(bpy, lows, H, path):
    """Three across, lit by their own flames and a dim cold fill."""
    from mathutils import Vector
    sc = bpy.context.scene; sc.world = bpy.data.worlds.new('w'); sc.world.use_nodes = True; sc.world.node_tree.nodes['Background'].inputs[0].default_value = (0.004, 0.005, 0.007, 1)
    def lamp(p, e, c, r): l = bpy.data.objects.new('l', bpy.data.lights.new('l', 'POINT')); l.data.energy = e; l.data.color = c; l.data.shadow_soft_size = r; l.location = p; sc.collection.objects.link(l)
    fm = bpy.data.materials.new('flame'); fm.use_nodes = True; b = fm.node_tree.nodes['Principled BSDF']; b.inputs['Emission Color'].default_value = (1, 0.55, 0.16, 1); b.inputs['Emission Strength'].default_value = 14
    for i, (o, h) in enumerate(zip(lows, H)):
        x = (i - 1) * 1.12; o.location.x += x; q = h[3] * SCALE; p = Vector((q[0] + x, -q[2], q[1])); B = o.data.materials[0].node_tree.nodes['Principled BSDF']; B.inputs['Subsurface Weight'].default_value = 0.35; B.inputs['Subsurface Radius'].default_value = (0.05, 0.018, 0.006); B.inputs['Subsurface Scale'].default_value = 1
        bpy.ops.mesh.primitive_uv_sphere_add(radius=0.014, location=p + Vector((0, 0, 0.03)), segments=16, ring_count=10); f = bpy.context.active_object; f.scale = (1, 1, 2.8); f.data.materials.append(fm); f.visible_shadow = False
        lamp(p + Vector((0, -0.02, 0.07)), 5, (1, 0.55, 0.22), 0.03)
    bpy.ops.mesh.primitive_plane_add(size=12); fl = bpy.data.materials.new('floor'); fl.use_nodes = True; fl.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value = (0.03, 0.025, 0.022, 1); bpy.context.active_object.data.materials.append(fl)
    lamp((1.8, -3.2, 2.0), 90, (1, 0.86, 0.68), 0.4); lamp((-2.6, 1.2, 2.2), 60, (0.45, 0.6, 0.9), 0.3)
    cam = bpy.data.objects.new('c', bpy.data.cameras.new('c')); sc.collection.objects.link(cam); sc.camera = cam; cam.location = (0, -4.4, 1.25); cam.rotation_euler = (Vector((0, 0, 0.74)) - cam.location).to_track_quat('-Z', 'Y').to_euler(); cam.data.lens = 43
    sc.cycles.samples = 32; sc.cycles.use_denoising = True; sc.render.resolution_x, sc.render.resolution_y = 1800, 1000; sc.render.filepath = path; sc.view_settings.view_transform = 'AgX'; sc.view_settings.look = 'AgX - Medium High Contrast'; bpy.ops.render.render(write_still=True)

if __name__ == '__main__':
    import time; from multiprocessing import get_context; t0 = time.time(); os.makedirs('/tmp/bl', exist_ok=True)
    with get_context('fork').Pool(3) as pool: H = pool.map(build, range(3), 1)
    print([len(h[1]) for h in H], f'{time.time() - t0:.0f}s'); finish(H); print(f'{time.time() - t0:.0f}s')

# Builds the Tallow Man in Blender and exports assets/models/tallow.glb: one continuous, smooth-skinned body.
#   pip install bpy scikit-image scipy fast-simplification   then   python blender/tallow_man.py
#   python blender/tallow_man.py --sculpt    only sculpt (writes /tmp/bl/high.npz, which preview.py --high can render)
#
# The figure: a starved, too-tall worker rendered down into his own candles. It has a real body under the wax:
# collarbones, a rib cage hanging open over a hollow belly with an ember in it, a spine that stands out like
# knuckles, hands far too long. The face is still a man's. One eye has no lid any more and stares; the other is
# sealed under a slumped brow with a light behind it. The jaw hangs from strings of cheek. Half-burnt candles have
# grown out of the scalp and shoulders, and their wax runs down over everything as hair, beard and torn sleeves.
#
# Pipeline: wax_sdf.py primitives -> signed distance field -> marching cubes (millions of triangles, painted per
# vertex) -> decimated game mesh with smooth bone weights -> colour / normal / surface maps baked in Cycles -> glTF.
# Axes are three.js: y up, +z the way it faces, +x its left. The rig numbers must match src/enemy/model.js.
# Empties named flame_<bone>_<n> mark the wick flames.
import os, sys
import numpy as np
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE)
from wax_sdf import Sculpt, Grid, noise, noise_at, V

OUT = os.path.join(HERE, '..', 'assets', 'models', 'tallow.glb')
TMP = os.path.join(__import__('tempfile').gettempdir(), 'bl'); os.makedirs(TMP, exist_ok=True)
CACHE = os.path.join(TMP, 'high.npz')

# ------------------------------------------------------------------ rig (bind pose: upright, arms straight down)
HIP_Y, THIGH, SHIN, UPPER, FORE, CHEST_LEN, NECK_LEN, SH_X, HIP_X = 1.5, 0.76, 0.72, 0.74, 0.74, 0.92, 0.36, 0.235, 0.1
HS = 1.24                                                          # the head is sculpted life-size, then enlarged: the face has to read across a dark room
JAW = (0.0, 0.092 * HS, 0.0)                                            # hinge, from the head bone
HIPS = V(0, HIP_Y, 0); CHEST = HIPS + V(0, 0.08, 0); NECK = CHEST + V(0, CHEST_LEN - 0.04, 0.03); HEAD = NECK + V(0, NECK_LEN, 0)
BONES = {'hips': (None, HIPS), 'chest': ('hips', CHEST), 'neck': ('chest', NECK), 'head': ('neck', HEAD), 'jaw': ('head', HEAD + V(*JAW))}
for s, n in ((1, 'P'), (-1, 'N')):
    sh = CHEST + V(SH_X * s, CHEST_LEN - 0.1, -0.01); th = HIPS + V(HIP_X * s, -0.02, 0)
    BONES['upperArm_' + n] = ('chest', sh); BONES['forearm_' + n] = ('upperArm_' + n, sh - V(0, UPPER, 0))
    BONES['hand_' + n] = ('forearm_' + n, sh - V(0, UPPER + FORE, 0))
    BONES['thigh_' + n] = ('hips', th); BONES['shin_' + n] = ('thigh_' + n, th - V(0, THIGH, 0))
def pos(b): return BONES[b][1]

S = Sculpt(1931); rng = S.rng
FLAMES = []                                                        # (bone, bone-local point)
GLOW = []                                                          # (point, radius, strength)
DARK = []                                                          # (point, radius, strength) -> sooty hollows
FLESH = []                                                         # (point, radius, strength) -> raw, redder skin
U = lambda a, b: float(rng.uniform(a, b))

def candle(bone, root, tip, r, wick=0.03, flame=True, lean=0.0):
    """A half-burnt candle fused into the body: stub, melted collar and rim, a wick with a flame."""
    a, b = V(*root), V(*tip); d = (b - a) / np.linalg.norm(b - a)
    S.path([a - d * 0.02, a, a + (b - a) * 0.5 + V(U(-1, 1), 0, U(-1, 1)) * 0.004, b], [r * 1.9, r * 1.5, r * 1.02, r], k=0.022)
    S.ball(b - d * 0.004, r * 1.12, k=0.006)                        # swollen rim
    S.ball(b + d * r * 1.05, r * 1.02, k=0.004, op='cut')           # the burnt-out cup
    b = b - d * r * 0.2; w = b + d * wick + V(U(-1, 1), 0, U(-1, 1)) * 0.006
    S.path([b - d * 0.012, b + d * wick * 0.5, w], [0.0034, 0.003, 0.0026], k=0.002, mat='wick')
    DARK.append((S.o + b, r * 1.5, 0.75)); GLOW.append((S.o + b - d * 0.004, r * 1.9, 0.3))
    if flame: FLAMES.append((bone, w + d * 0.012))
    for _ in range(3):                                              # wax spilt down its own side
        t = V(U(-1, 1), 0, U(-1, 1)); t = t - d * (t @ d); t /= np.linalg.norm(t) + 1e-6
        L = U(0.35, 1.0) * np.linalg.norm(b - a)
        S.path([b + t * r * 0.95, b + t * r * 1.08 - d * L * 0.5, b + t * r * 1.3 - d * L], [r * 0.22, r * 0.26, r * 0.4], k=0.006)

# ================================================================== HEAD
def head():
    S.at(HEAD, 'head')
    # --- skull and the big planes of the face
    S.ell((0, 0.215, -0.022), (0.079, 0.098, 0.103), k=0.03)
    S.ell((0, 0.236, 0.036), (0.066, 0.06, 0.05), k=0.03)           # forehead
    S.ell((0, 0.12, -0.03), (0.06, 0.07, 0.075), k=0.03)            # base of the skull
    S.ell((0, 0.105, 0.052), (0.04, 0.045, 0.043), k=0.025)         # maxilla
    for s in (1, -1):
        S.path([(0.012 * s, 0.181, 0.087), (0.04 * s, 0.189, 0.080), (0.068 * s, 0.174, 0.05)], [0.0075, 0.0095, 0.007], k=0.024)      # brow bone
        S.path([(0.028 * s, 0.123, 0.077), (0.052 * s, 0.13, 0.064), (0.069 * s, 0.138, 0.032), (0.073 * s, 0.142, -0.01)], [0.008, 0.0105, 0.0065, 0.005], k=0.022)  # cheekbone to ear
        S.ell((0.072 * s, 0.185, 0.03), (0.016, 0.03, 0.028), k=0.02, op='cut')      # sunken temples
        S.ell((0.079 * s, 0.135, -0.03), (0.009, 0.03, 0.017), rot=(0.2, 0.3 * s, 0), k=0.006)     # what is left of the ears
        S.ell((0.086 * s, 0.138, -0.022), (0.006, 0.014, 0.008), k=0.006, op='cut')
    # --- nose: burnt back to the bone. A short bridge, then the two open slots
    S.path([(0, 0.176, 0.092), (0.0005, 0.152, 0.104), (0.001, 0.136, 0.108)], [0.0055, 0.0056, 0.0062], k=0.02)
    for s in (1, -1):
        S.ell((0.0085 * s, 0.122, 0.0985), (0.0062, 0.0125, 0.014), rot=(0.25, 0, 0.2 * s), k=0.004, op='cut')
        S.path([(0.0155 * s, 0.131, 0.093), (0.0175 * s, 0.117, 0.09), (0.008 * s, 0.107, 0.095)], [0.0035, 0.004, 0.0035], k=0.006)
        DARK.append((S.o + V(0.008 * s, 0.121, 0.094), 0.013, 1.0))
    # --- sockets: deep
    S.ell((0.0335, 0.158, 0.088), (0.0215, 0.0195, 0.03), rot=(0, 0.25, -0.12), k=0.008, op='cut')
    S.ell((-0.034, 0.155, 0.088), (0.02, 0.019, 0.026), rot=(0, -0.25, 0.15), k=0.008, op='cut')
    DARK.append((S.o + V(0.034, 0.158, 0.078), 0.029, 0.95)); DARK.append((S.o + V(-0.034, 0.152, 0.078), 0.026, 0.95))
    # the eye that cannot close: a bare ball, thin wet rims, a bag of loose wax under it
    S.ball((0.0325, 0.157, 0.0715), 0.0152, k=0.0015, mat='eye')
    S.path([(0.0135, 0.155, 0.083), (0.023, 0.1705, 0.0885), (0.037, 0.173, 0.0855), (0.0505, 0.162, 0.073)], [0.0028, 0.0034, 0.0034, 0.003], k=0.005, mat='lid')
    S.path([(0.0135, 0.155, 0.083), (0.022, 0.1425, 0.087), (0.036, 0.139, 0.0845), (0.0505, 0.150, 0.074), (0.0505, 0.162, 0.073)], [0.0028, 0.003, 0.0034, 0.003, 0.003], k=0.005, mat='lid')
    for i, (y, z) in enumerate(((0.131, 0.0865), (0.123, 0.0845))):
        S.path([(0.016, y + 0.006, z + 0.001), (0.033, y - 0.002, z), (0.053, y + 0.009, z - 0.017)], 0.0026, k=0.006)
    # the other eye: the brow has run down over it and set; a slit is left, and something is lit behind it
    S.ell((-0.036, 0.166, 0.0795), (0.024, 0.017, 0.0135), rot=(0.25, -0.2, 0.25), k=0.012)
    for x, l, r in ((-0.021, 0.052, 0.0036), (-0.030, 0.075, 0.0046), (-0.040, 0.055, 0.0052), (-0.049, 0.09, 0.0046), (-0.058, 0.06, 0.004)):
        z0 = 0.093 - (abs(x) - 0.02) * 0.55
        S.path([(x, 0.172, z0 - 0.002), (x + 0.001, 0.172 - l * 0.5, z0 + 0.0015), (x - 0.001, 0.172 - l, z0 - 0.006)], [r * 0.8, r * 0.8, r * 1.3], k=0.007)
    S.path([(-0.024, 0.1445, 0.0905), (-0.034, 0.1425, 0.088), (-0.046, 0.147, 0.080)], [0.0025, 0.0036, 0.002], k=0.003, op='cut')
    GLOW.append((S.o + V(-0.034, 0.143, 0.083), 0.0125, 1.0))
    # --- old skin: forehead furrows, frown, folds from the nose, crow's feet
    for i, y in enumerate((0.206, 0.217, 0.229)):
        S.path([(-0.05, y - 0.006, 0.0745), (-0.02, y + U(-.002, .003), 0.0915), (0.012, y - 0.001, 0.0925), (0.05, y - 0.005, 0.0745)], 0.0026, k=0.009, op='cut')
    for s in (1, -1):
        for j in range(4): S.path([(0.057 * s, 0.157 - j * 0.006, 0.066), (0.071 * s, 0.163 - j * 0.013, 0.044)], 0.0014, k=0.005, op='cut')
        S.path([(0.0195 * s, 0.119, 0.092), (0.034 * s, 0.098, 0.084), (0.0415 * s, 0.062, 0.07), (0.041 * s, 0.03, 0.062)], [0.0025, 0.003, 0.003, 0.002], k=0.010, op='cut')
    # --- the mouth: a long hole. Hard palate, throat, then teeth
    S.ell((0, 0.02, 0.012), (0.04, 0.075, 0.042), k=0.02)           # back of the throat wall
    S.path([(0.0, 0.085, -0.01), (0, 0.0, -0.012), (0, -0.08, -0.02)], [0.042, 0.036, 0.034], k=0.03, bone='head')
    S.ell((0, 0.019, 0.078), (0.0305, 0.054, 0.05), k=0.008, op='cut')
    S.ell((0, 0.02, 0.042), (0.019, 0.032, 0.03), k=0.008, op='cut')
    DARK.append((S.o + V(0, 0.022, 0.045), 0.05, 1.0)); DARK.append((S.o + V(0, 0.0, 0.015), 0.062, 1.0)); GLOW.append((S.o + V(0, -0.022, 0.012), 0.034, 0.6))
    # cheeks: skin sucked in between cheekbone and jaw, already torn into strings at the front
    for s in (1, -1):
        S.path([(0.064 * s, 0.13, 0.02), (0.050 * s, 0.07, 0.012), (0.050 * s, -0.005, 0.012)], [0.009, 0.007, 0.009], k=0.02, bone='cheek')
        S.path([(0.054 * s, 0.12, 0.046), (0.0425 * s, 0.062, 0.034), (0.042 * s, -0.004, 0.034)], [0.0065, 0.005, 0.0075], k=0.016, bone='cheek')
        for j, (x0, z0, x1, z1, r) in enumerate(((0.046, 0.068, 0.039, 0.054, 0.0042), (0.039, 0.078, 0.034, 0.064, 0.0033), (0.052, 0.056, 0.045, 0.045, 0.0046))):
            S.path([(x0 * s, 0.108, z0), ((x0 * 0.89 + U(-.002, .002)) * s, 0.06, (z0 + z1) / 2 - 0.004), (x1 * s, -0.02, z1)], [r * 1.5, r * 0.62, r * 1.5], k=0.0065, bone='cheek')
    # upper lip: cracked, drawn right back off the gum
    S.path([(-0.0335, 0.066, 0.069), (-0.022, 0.083, 0.0865), (0, 0.0885, 0.0945), (0.022, 0.0835, 0.0865), (0.0345, 0.067, 0.069)], [0.0022, 0.0034, 0.0026, 0.0036, 0.002], k=0.012, mat='lip')
    S.path([(-0.028, 0.076, 0.067), (0, 0.081, 0.0835), (0.028, 0.076, 0.067)], [0.006, 0.0068, 0.006], k=0.006, mat='gum')
    for x in (-0.024, -0.009, 0.004, 0.017, 0.027): S.path([(x, 0.0915 - abs(x) * 0.25, 0.1 - abs(x) * 0.5), (x * 1.02, 0.078 - abs(x) * 0.3, 0.098 - abs(x) * 0.55)], [0.0008, 0.0022], k=0.003, op='cut')   # splits
    teeth(1)

    # --- lower jaw (own bone)
    S.at(HEAD + V(0, -0.014, 0), 'jaw')
    for s in (1, -1):
        S.path([(0.066 * s, 0.10, 0.0), (0.061 * s, 0.04, 0.004), (0.054 * s, -0.012, 0.018), (0.034 * s, -0.036, 0.055), (0.0, -0.047, 0.0755)], [0.009, 0.0105, 0.0125, 0.0125, 0.0135], k=0.014)
        S.path([(0.047 * s, 0.0, 0.03), (0.036 * s, -0.013, 0.055), (0, -0.0225, 0.0745)], [0.009, 0.009, 0.010], k=0.012)
        S.ell((0.03 * s, -0.045, 0.028), (0.013, 0.007, 0.03), rot=(0.4, 0, 0), k=0.01, op='cut')
    S.ell((0, -0.055, 0.076), (0.0155, 0.012, 0.0115), k=0.012)      # chin
    S.ell((0, -0.036, 0.035), (0.034, 0.012, 0.035), rot=(-0.35, 0, 0), k=0.014)                 # floor of the mouth
    S.path([(0, -0.03, 0.015), (0.002, -0.014, 0.036), (0.001, -0.011, 0.056), (-0.002, -0.016, 0.067)], [0.012, 0.0125, 0.011, 0.007], k=0.007, mat='tongue')
    S.path([(-0.034, 0.0, 0.06), (-0.021, -0.013, 0.077), (0, -0.0185, 0.086), (0.021, -0.013, 0.077), (0.034, 0.0, 0.06)], [0.002, 0.0036, 0.0028, 0.0034, 0.002], k=0.012, mat='lip')
    S.path([(-0.026, -0.007, 0.06), (0, -0.0125, 0.0765), (0.026, -0.007, 0.06)], [0.0058, 0.0064, 0.0058], k=0.005, mat='gum')
    teeth(-1)
    # beard: the jaw is still dripping
    for i in range(13):
        a = U(0.4, 1.35) * (1 if i % 2 else -1); x = np.sin(a) * 0.044; z = 0.03 + np.cos(a) * 0.045; y = -0.04 - 0.012 * np.cos(a)
        L = U(0.03, 0.10) * (1.5 if i % 5 == 0 else 1); r = U(0.0026, 0.005)
        S.path([(x, y + 0.012, z), (x * 1.02, y - L * 0.5, z + 0.002), (x * 1.0, y - L, z + 0.001)], [r * 1.5, r * 0.65, r * 0.75], k=0.006)
        S.ball((x, y - L, z + 0.001), r * 1.25, k=0.004)
    S.at(HEAD, 'jaw')
    # strings of wax between the teeth
    for (x0, x1, r) in ((-0.017, -0.02, 0.0019), (0.0095, 0.012, 0.0015), (0.021, 0.0235, 0.0021)):
        S.path([(x0, 0.072, 0.083 - abs(x0) * 0.5), ((x0 + x1) / 2, 0.03, 0.08 - abs(x0) * 0.5), (x1, -0.022, 0.077 - abs(x1) * 0.5)], [r * 1.9, r * 0.8, r * 1.8], k=0.004, bone='cheek')

    # --- candles in the scalp, tall ones at the back, and the wax that ran from them: forelocks, long wet hair behind
    S.bone = 'head'
    for (x, y, z, dx, dz, L, r, fl) in ((0.018, 0.305, 0.004, 0.10, 0.06, 0.042, 0.0185, 1), (-0.043, 0.29, 0.0, -0.28, 0.02, 0.066, 0.0105, 1), (0.054, 0.28, -0.012, 0.42, 0.0, 0.085, 0.012, 1),
                                       (-0.012, 0.304, -0.05, -0.12, -0.18, 0.13, 0.0165, 1), (0.034, 0.292, -0.07, 0.25, -0.35, 0.05, 0.0125, 1), (-0.062, 0.25, -0.05, -0.75, -0.15, 0.045, 0.0135, 1),
                                       (0.07, 0.235, -0.055, 0.85, -0.15, 0.03, 0.0115, 0), (-0.028, 0.27, -0.095, -0.2, -0.75, 0.085, 0.0105, 1)):
        d = V(dx, 1, dz); d /= np.linalg.norm(d); root = V(x, y, z)
        candle('head', root, root + d * L, r, wick=0.022, flame=bool(fl))
    for i in range(34):                                             # hair of wax: starts in the crown, clings, then hangs
        a = U(0.55, 2 * np.pi - 0.55); c, s_ = np.cos(a), np.sin(a)                      # a = 0 is the face
        front = max(0.0, c)
        P = []; n = 5; low = (0.215 - U(0, 0.07) if 0.75 < abs((a + np.pi) % (2 * np.pi) - np.pi) < 1.75 else 0.10) - U(0.0, 0.21) * (1 - front) * (abs(c) > 0.2)
        for j in range(n):
            t = j / (n - 1); y = 0.292 + (low - 0.292) * t
            yy = np.clip((y - 0.215) / 0.098, -1, 1); w = np.sqrt(max(0, 1 - yy * yy)) if y > 0.215 else 1.0
            w = max(w, 0.45); P.append((s_ * 0.0795 * w * (1.0 if y > 0.12 else 1.0 - (0.12 - y) * 0.9), y, -0.022 + c * 0.1 * w))
        r = U(0.0035, 0.0075); S.path(P, [r * 0.7, r, r * 0.9, r * 0.75, r * 0.95], k=0.010); S.ball(P[-1], r * 1.2, k=0.005)
    for (x, l, r) in ((0.012, 0.04, 0.0055), (0.026, 0.063, 0.005), (-0.012, 0.055, 0.0065), (0.051, 0.075, 0.006), (-0.052, 0.05, 0.006)):   # runs down the forehead
        z = 0.086 - max(0, abs(x) - 0.012) * 0.55
        S.path([(x * 0.85, 0.288, z - 0.035), (x, 0.262, z - 0.008), (x, 0.262 - l * 0.6, z + 0.0035), (x * 1.02, 0.262 - l, z + 0.004)], [r, r * 0.9, r * 0.8, r * 1.25], k=0.009)

def teeth(up):
    """Human teeth, too long because the gums have gone; crooked, some broken or missing."""
    for k in range(-6, 6):
        t = (k + 0.5) / 6; a = t * 1.2
        if (up > 0 and k in (3,)) or (up < 0 and k in (-4, 1)): continue
        w = 0.0043 if abs(k + 0.5) < 1 else 0.0036 if abs(k + 0.5) < 3 else 0.0044
        L = (0.0185 if up > 0 else 0.0145) * (1 - 0.3 * abs(t)) * U(0.8, 1.12)
        if up > 0 and abs(k + 0.5) == 2.5: L *= 1.25                # the canines
        if (up, k) in ((1, -1), (-1, -2)): L *= 0.55                 # broken
        x = np.sin(a) * 0.0285; z = 0.0525 + np.cos(a) * (0.0335 if up > 0 else 0.026)
        y0 = 0.0755 if up > 0 else -0.0095; tilt = U(-0.12, 0.12)
        S.ell((x + tilt * 0.004, y0 - up * L * 0.42, z), (w, L * 0.62, 0.0036), rot=(U(-0.12, 0.12), a, tilt), k=0.0012, mat='tooth')

# ================================================================== BODY
def torso():
    # --- pelvis: a bare basin
    S.at(HIPS, 'hips')
    S.ell((0, 0.0, -0.015), (0.1, 0.085, 0.066), k=0.03); S.ell((0, -0.06, -0.005), (0.06, 0.06, 0.055), k=0.03)
    for s in (1, -1):
        S.path([(0.03 * s, 0.1, -0.075), (0.095 * s, 0.115, -0.04), (0.128 * s, 0.075, 0.03), (0.105 * s, 0.02, 0.066)], [0.013, 0.0165, 0.0165, 0.011], k=0.022)
        S.ell((0.06 * s, 0.045, 0.066), (0.045, 0.05, 0.035), k=0.02, op='cut')
        S.ell((0.055 * s, -0.045, -0.055), (0.05, 0.06, 0.04), k=0.03)
    # --- trunk
    S.at(CHEST, 'chest')
    S.path([(0, -0.03, -0.045), (0, 0.2, -0.045), (0, 0.42, -0.04)], [0.062, 0.05, 0.075], k=0.04)
    S.ell((0, 0.575, -0.012), (0.142, 0.225, 0.1), k=0.03)                                        # rib cage
    S.ell((0, 0.735, -0.012), (0.142, 0.115, 0.092), k=0.04)                                       # upper chest
    S.ell((0, 0.79, -0.075), (0.135, 0.095, 0.072), rot=(0.35, 0, 0), k=0.04)                     # the hunch
    for s in (1, -1): S.path([(0.105 * s, 0.4, 0.0), (0.082 * s, 0.24, 0.0), (0.1 * s, 0.06, 0.0)], [0.03, 0.017, 0.022], k=0.03)   # flanks
    # the open belly: everything under the ribs has run out, the ember is still in there
    S.ell((0, 0.25, 0.075), (0.075, 0.16, 0.085), k=0.02, op='cut')
    S.ell((0, 0.38, 0.05), (0.07, 0.09, 0.075), rot=(-0.3, 0, 0), k=0.015, op='cut')
    GLOW.append((S.o + V(0, 0.4, 0.0), 0.085, 0.95)); GLOW.append((S.o + V(0, 0.24, -0.01), 0.075, 0.3))
    DARK.append((S.o + V(0, 0.26, 0.02), 0.13, 0.75))
    W = lambda y: np.sqrt(max(0.03, 1 - ((y - 0.575) / 0.245) ** 2))
    for s in (1, -1):
        for k in range(9):                                                                          # ribs
            y0 = 0.39 + k * 0.05; P = []
            if s < 0 and k == 3: continue                                                           # one is gone
            for j in range(9):
                a = np.radians(168 - j * 19.5); y = y0 + 0.035 - 0.09 * np.sin(j / 8 * 2.1) ** 1.3
                w = W(y); P.append((s * np.sin(a) * 0.147 * w, y, -0.012 + np.cos(a) * 0.107 * w))
            P.append((0.006 * s, P[-1][1] + 0.012, 0.099 * W(P[-1][1]) - 0.004))
            if s > 0 and k == 2: P = P[:6]                                                          # one is snapped
            S.path(P, np.linspace(0.0088, 0.006, len(P)), k=0.015)
            if k < 6: GLOW.append((S.o + V(P[4][0] * 0.97, P[4][1] - 0.025, P[4][2] + U(-0.03, 0.04)), U(0.03, 0.055), U(0.15, 0.6)))
        for k in range(8):                                                                          # hollows between them
            y0 = 0.365 + k * 0.05; P = []
            for j in range(2, 8):
                a = np.radians(168 - j * 19.5); y = y0 + 0.035 - 0.09 * np.sin(j / 8 * 2.1) ** 1.3; w = W(y); P.append((s * np.sin(a) * 0.15 * w, y, -0.012 + np.cos(a) * 0.108 * w))
            S.path(P, [0.004, 0.007, 0.0085, 0.0085, 0.007, 0.004], k=0.014, op='cut')
        S.path([(0.004 * s, 0.475, 0.092), (0.05 * s, 0.425, 0.082), (0.112 * s, 0.34, 0.03)], [0.011, 0.0105, 0.009], k=0.012)       # costal arch
        S.path([(0.012 * s, 0.835, 0.066), (0.075 * s, 0.852, 0.08), (0.15 * s, 0.868, 0.05), (0.225 * s, 0.862, 0.006)], [0.0125, 0.009, 0.009, 0.013], k=0.012)      # collarbone
        S.ell((0.085 * s, 0.888, 0.035), (0.05, 0.03, 0.026), k=0.018, op='cut')                     # the pit behind it
        S.path([(0.03 * s, 0.93, -0.05), (0.11 * s, 0.885, -0.055), (0.215 * s, 0.855, -0.03)], [0.028, 0.024, 0.017], k=0.03)       # trapezius
        S.ell((0.1 * s, 0.67, -0.115), (0.052, 0.085, 0.015), rot=(0.12, 0.35 * s, 0.22 * s), k=0.016)                                # shoulder blade
        S.path([(0.045 * s, 0.72, -0.135), (0.13 * s, 0.775, -0.12), (0.225 * s, 0.845, -0.045)], [0.008, 0.0105, 0.013], k=0.014)
        S.path([(0.035 * s, 0.73, 0.088), (0.11 * s, 0.745, 0.077), (0.205 * s, 0.79, 0.032)], [0.006, 0.0125, 0.02], k=0.05); S.ell((0.12 * s, 0.775, 0.02), (0.085, 0.055, 0.04), rot=(0, 0.3 * s, 0.15 * s), k=0.04)         # what is left of the chest muscle
        S.path([(0.125 * s, 0.5, -0.055), (0.155 * s, 0.63, -0.055), (0.205 * s, 0.775, -0.03)], [0.010, 0.019, 0.024], k=0.045)
        S.ell((0.2 * s, 0.825, -0.02), (0.05, 0.043, 0.042), k=0.04)
    S.path([(0, 0.825, 0.068), (0, 0.7, 0.094), (0, 0.55, 0.103), (0, 0.46, 0.096)], [0.016, 0.0105, 0.0115, 0.008], k=0.012)          # breastbone
    for i in range(17):                                                                             # spine
        y = -0.02 + i * 0.054; z = np.interp(y, [0, 0.2, 0.45, 0.65, 0.85], [-0.098, -0.09, -0.112, -0.137, -0.142])
        S.path([(0, y + 0.012, z + 0.018), (0.001, y, z - 0.004), (0.001, y - 0.01, z - 0.014)], [0.016, 0.0115, 0.006], k=0.011)
        for s in (1, -1): S.ball((0.02 * s, y + 0.004, z + 0.016), 0.0095, k=0.01)
    # what hangs in the open belly: ropes of wax from the ribs to the basin
    for i in range(11):
        x = U(-0.072, 0.072); x2 = x * 0.9 + U(-0.02, 0.02); z = 0.05 - abs(x) * 0.35 + U(-0.03, 0.02); r = U(0.004, 0.0085); yb = U(0.02, 0.09) if i % 3 else U(0.17, 0.24)
        S.path([(x, 0.4 - abs(x) * 0.8, z + 0.018), (x + U(-.012, .012), 0.28, z), (x2, yb, z + U(-0.01, 0.01))], [r * 1.7, r * 0.75, r * (1.6 if i % 3 else 1.1)], k=0.014)
    # --- candles on the hunch and shoulders
    for (x, y, z, dx, dz, L, r) in ((0.165, 0.885, -0.045, 0.3, -0.25, 0.095, 0.0165), (0.205, 0.87, -0.015, 0.55, -0.05, 0.06, 0.0135), (-0.17, 0.89, -0.05, -0.25, -0.3, 0.12, 0.0165),
                                  (-0.12, 0.885, -0.085, -0.15, -0.55, 0.075, 0.014), (0.075, 0.875, -0.115, 0.15, -0.7, 0.13, 0.017), (-0.045, 0.845, -0.14, -0.1, -0.95, 0.09, 0.0145), (0.11, 0.80, -0.13, 0.4, -1.0, 0.07, 0.013)):
        d = V(dx, 1, dz); d /= np.linalg.norm(d); candle('chest', (x, y, z), V(x, y, z) + d * L, r, wick=0.026)
    # --- neck: cords, windpipe, bones down the back
    S.at(NECK, 'neck')
    S.path([(0, -0.07, -0.03), (0, 0.1, -0.012), (0, 0.25, -0.012), (0, NECK_LEN + 0.03, -0.015)], [0.055, 0.0335, 0.031, 0.037], k=0.035)
    S.path([(0, -0.045, 0.033), (0, 0.08, 0.031), (0.001, 0.2, 0.029), (0.002, 0.3, 0.018)], [0.0145, 0.0135, 0.015, 0.013], k=0.012)
    S.ell((0, 0.195, 0.039), (0.0125, 0.017, 0.011), k=0.01)
    for i in range(7): S.path([(-0.013, 0.0 + i * 0.021, 0.044), (0, 0.0 + i * 0.021, 0.0495), (0.013, 0.0 + i * 0.021, 0.044)], 0.003, k=0.005, op='cut')
    for s in (1, -1):
        S.path([(0.008 * s, -0.045, 0.045), (0.022 * s, 0.07, 0.039), (0.04 * s, 0.2, 0.018), (0.052 * s, 0.345, -0.018)], [0.008, 0.0085, 0.0105, 0.012], k=0.010)
        S.path([(0.075 * s, -0.045, 0.02), (0.038 * s, 0.08, 0.008), (0.036 * s, 0.22, -0.01)], [0.008, 0.0065, 0.007], k=0.012)
        S.path([(0.085 * s, -0.03, -0.045), (0.032 * s, 0.13, -0.04), (0.03 * s, NECK_LEN - 0.02, -0.05)], [0.016, 0.0145, 0.015], k=0.022)
    for i in range(7):
        y = 0.0 + i * 0.047; S.path([(0, y + 0.006, -0.042), (0, y, -0.06)], [0.013, 0.0085], k=0.011)

def arms():
    for s, n in ((1, 'P'), (-1, 'N')):
        S.at(pos('upperArm_' + n), 'upperArm_' + n)
        S.path([(0, 0.0, 0), (0.004 * s, -0.3, 0), (0, -0.6, 0), (0, -UPPER, 0)], [0.03, 0.021, 0.0165, 0.021], k=0.025)
        S.ell((0.01 * s, -0.06, 0.0), (0.034, 0.115, 0.039), k=0.04)                                # withered shoulder
        S.path([(0.0, -0.13, 0.017), (0.002 * s, -0.32, 0.027), (0, -0.52, 0.018), (0.004 * s, -0.7, 0.014)], [0.012, 0.0215, 0.011, 0.005], k=0.018)
        S.path([(0.006 * s, -0.1, -0.017), (0.008 * s, -0.3, -0.025), (0.002 * s, -0.55, -0.018), (0, -0.71, -0.02)], [0.013, 0.0195, 0.009, 0.006], k=0.018)
        S.path([(0.03 * s, -0.09, 0.005), (0.022 * s, -0.25, 0.006)], [0.012, 0.006], k=0.02)
        S.path([(0.009, -UPPER + 0.09, 0), (0.021, -UPPER + 0.012, 0)], [0.008, 0.015], k=0.022); S.path([(-0.009, -UPPER + 0.08, 0), (-0.0215, -UPPER + 0.01, 0)], [0.008, 0.0155], k=0.022)
        S.at(pos('forearm_' + n), 'forearm_' + n)
        S.path([(0, 0.02, -0.012), (0, 0.0, -0.034), (0, -0.05, -0.022)], [0.014, 0.0165, 0.012], k=0.012)      # elbow point
        S.path([(0.014, 0.0, 0.0), (0.021, -0.3, 0.004), (0.02, -0.52, 0.004), (0.014, -FORE + 0.01, 0.0)], [0.015, 0.0115, 0.0105, 0.0135], k=0.008)     # two bare bones with
        S.path([(-0.014, 0.0, -0.006), (-0.021, -0.3, -0.006), (-0.02, -0.52, -0.004), (-0.014, -FORE + 0.01, -0.002)], [0.015, 0.0105, 0.0095, 0.0125], k=0.008)   # daylight between them
        S.path([(0.012, -0.02, 0.012), (0.014, -0.13, 0.014), (0.012, -0.3, 0.009)], [0.012, 0.0205, 0.005], k=0.014)
        S.path([(-0.013, -0.02, 0.004), (-0.017, -0.12, 0.004), (-0.014, -0.28, 0.0)], [0.012, 0.019, 0.005], k=0.014)
        S.path([(0.006, -0.2, 0.013), (0.008, -0.45, 0.012), (0.004, -FORE, 0.011)], [0.005, 0.0038, 0.004], k=0.006)       # tendons
        S.path([(-0.006, -0.2, -0.014), (-0.004, -0.5, -0.013), (0, -FORE, -0.011)], [0.005, 0.0038, 0.004], k=0.006)
        for i in range(5):                                                                          # torn sleeves: loose strings off the elbow and forearm
            y = -U(0.0, 0.45); x = U(-0.02, 0.02); z = -0.02 - U(0, 0.01); L = U(0.08, 0.22); r = U(0.0035, 0.006)
            S.path([(x, y, z), (x * 1.3, y - L * 0.3, z - 0.014), (x * 1.4, y - L, z - 0.017)], [r * 1.9, r * 0.8, r * 0.8], k=0.012); S.ball((x * 1.4, y - L, z - 0.017), r * 1.35, k=0.004)
        for bone, top, ln, cnt in (('upperArm_', -0.1, UPPER - 0.14, 13), ('forearm_', -0.05, FORE - 0.12, 12)):       # icicles on the underside: they point down once the arm is raised
            S.at(pos(bone + n), bone + n)
            for i in range(cnt):
                y = top - ln * (i + U(0, 1)) / cnt; x = U(-0.014, 0.014); L = U(0.025, 0.085); r = U(0.004, 0.0075)
                S.path([(x, y + 0.02, -0.012), (x * 1.1, y - L * 0.25, -0.03 - L * 0.35), (x * 1.2, y - L * 0.75, -0.032 - L * 0.62)], [r * 2.0, r, r * 0.45], k=0.018)
        hand(s, n)

def hand(s, n):
    S.at(pos('hand_' + n), 'hand_' + n)
    S.path([(0, 0.02, 0), (0, -0.03, 0)], [0.017, 0.018], k=0.014)
    S.ball((0.021, 0.004, -0.003), 0.0105, k=0.010); S.ball((-0.021, 0.004, -0.003), 0.0105, k=0.010)
    S.ell((0, -0.075, 0.004), (0.033, 0.058, 0.0105), k=0.014)
    S.ell((0, -0.08, 0.019), (0.016, 0.03, 0.009), k=0.012, op='cut')                                # hollow palm
    for f in range(4):
        x = (f - 1.5) * 0.0205 * s; ln = (0.92, 1.08, 1.12, 0.96)[f] if s > 0 else (0.96, 1.1, 1.05, 0.9)[f]
        kn = V(x * 1.18, -0.128 + abs(f - 1.4) * 0.006, -0.003)
        S.path([(x * 0.55, -0.01, -0.009), (x * 0.95, -0.075, -0.011), kn], [0.005, 0.0052, 0.0085], k=0.007)      # hand bones
        S.ball(kn + V(0, 0, -0.002), 0.0108, k=0.006)
        th = x * 3.4 + U(-0.05, 0.05); a = U(0.02, 0.16); j = kn; r = 0.0078
        for L, bend in ((0.112, U(0.18, 0.36)), (0.088, U(0.25, 0.5)), (0.062, U(0.1, 0.4))):
            d = V(np.sin(th) * np.cos(a), -np.cos(a) * np.cos(th), np.sin(a)); e = j + d * L * ln
            S.path([j, j + d * L * ln * 0.5 + V(0, 0, 0.0012), e], [r, r * 0.8, r * 0.88], k=0.005)
            S.ball(e, r * 1.17, k=0.005); j = e; r *= 0.86; a += bend
        d = V(np.sin(th) * np.cos(a), -np.cos(a), np.sin(a)); d2 = V(np.sin(th) * np.cos(a + 0.5), -np.cos(a + 0.5), np.sin(a + 0.5))
        c = 0.35 if (s < 0 and f == 2) else 1.0                                                     # one claw is broken off
        S.path([j - d * 0.004, j + d * 0.022 * c, j + d * 0.022 * c + d2 * 0.026 * c], [0.0058, 0.0044, 0.0009 if c == 1 else 0.003], k=0.002, mat='nail')
    # thumb
    j = V(-0.03 * s, -0.045, 0.008); S.path([(-0.012 * s, -0.012, 0.004), j], [0.012, 0.0115], k=0.012); th = -0.62 * s; a = 0.3
    for L, bend, r in ((0.075, 0.3, 0.0092), (0.06, 0.3, 0.0078)):
        d = V(np.sin(th) * np.cos(a), -np.cos(a) * np.cos(th), np.sin(a)); e = j + d * L; S.path([j, j + d * L * 0.5, e], [r, r * 0.82, r * 0.92], k=0.006); S.ball(e, r * 1.12, k=0.005); j = e; a += bend; th *= 0.6
    d = V(np.sin(th) * np.cos(a), -np.cos(a) * np.cos(th), np.sin(a)); S.path([j - d * 0.004, j + d * 0.02, j + d * 0.036 + V(0, 0, 0.006)], [0.006, 0.0045, 0.0009], k=0.002, mat='nail')
    for i in range(4):
        x = U(-0.02, 0.02); L = U(0.04, 0.12); S.path([(x, -0.06, -0.013), (x * 1.1, -0.06 - L * 0.5, -0.017), (x * 1.15, -0.06 - L, -0.018)], [0.0055, 0.0026, 0.0028], k=0.008); S.ball((x * 1.15, -0.06 - L, -0.018), 0.0042, k=0.003)

def legs():
    for s, n in ((1, 'P'), (-1, 'N')):
        S.at(pos('thigh_' + n), 'thigh_' + n)
        S.path([(0, 0.02, 0), (0, -0.2, 0), (0, -0.55, 0), (0, -THIGH, 0)], [0.044, 0.035, 0.026, 0.03], k=0.03)
        S.ball((0.034 * s, 0.0, -0.005), 0.028, k=0.025)                                            # the hip bone
        S.path([(0.004 * s, -0.04, 0.03), (0.008 * s, -0.27, 0.036), (0.002 * s, -0.55, 0.022), (0, -0.7, 0.028)], [0.02, 0.0285, 0.012, 0.008], k=0.024)
        S.path([(0.026 * s, -0.06, 0.008), (0.028 * s, -0.35, 0.01), (0.018 * s, -0.68, 0.012)], [0.014, 0.017, 0.007], k=0.016)
        S.path([(-0.022 * s, -0.04, -0.004), (-0.023 * s, -0.25, -0.002), (-0.018 * s, -0.68, 0.0)], [0.017, 0.015, 0.0075], k=0.016)
        S.path([(0.004 * s, -0.08, -0.03), (0.0, -0.35, -0.032), (0.014 * s, -0.72, -0.026)], [0.024, 0.023, 0.007], k=0.024)
        S.path([(0.012, -THIGH + 0.12, 0), (0.022, -THIGH + 0.014, -0.004)], [0.012, 0.02], k=0.024); S.path([(-0.012, -THIGH + 0.12, 0), (-0.022, -THIGH + 0.014, -0.004)], [0.012, 0.02], k=0.024)
        S.at(pos('shin_' + n), 'shin_' + n)
        S.ell((0, 0.004, 0.036), (0.0195, 0.027, 0.012), k=0.018)                                    # kneecap
        S.path([(0, 0.01, -0.004), (0, -0.05, 0.0), (0, -0.4, 0.0), (0, -SHIN + 0.05, -0.006)], [0.03, 0.027, 0.0165, 0.017], k=0.018)
        S.path([(0, -0.045, 0.03), (0.002 * s, -0.25, 0.021), (0.002 * s, -SHIN + 0.09, 0.012)], [0.011, 0.0085, 0.008], k=0.009)      # shin bone, right under the skin
        S.path([(0.012 * s, -0.03, -0.024), (0.010 * s, -0.17, -0.034), (0.002, -0.36, -0.022), (0, -SHIN + 0.07, -0.03)], [0.012, 0.022, 0.008, 0.006], k=0.014)
        S.path([(-0.012 * s, -0.03, -0.022), (-0.013 * s, -0.2, -0.026), (0, -0.4, -0.018)], [0.011, 0.018, 0.006], k=0.014)
        for q in (1, -1): S.ball((0.0245 * q, -SHIN + 0.068, -0.004), 0.0145, k=0.012)                # ankles
        S.path([(0, -SHIN + 0.06, -0.03), (0, -SHIN + 0.022, -0.045)], [0.016, 0.0225], k=0.016)      # heel
        S.path([(0, -SHIN + 0.055, 0.005), (0.002 * s, -SHIN + 0.034, 0.075), (0.004 * s, -SHIN + 0.015, 0.135)], [0.023, 0.02, 0.0155], k=0.02)
        for f in range(5):                                                                          # long splayed foot
            q = (f - 2) * s; x = 0.0165 * q; zt = 0.15 - abs(f - 1.3) * 0.006
            S.path([(x * 0.5, -SHIN + 0.05, 0.03), (x * 0.95, -SHIN + 0.033, 0.09), (x * 1.15, -SHIN + 0.016, zt)], [0.006, 0.0062, 0.0105], k=0.009)
            L = 0.07 - f * 0.005 if s > 0 else 0.066 - abs(f - 1) * 0.005
            S.path([(x * 1.15, -SHIN + 0.016, zt), (x * 1.35, -SHIN + 0.027, zt + L * 0.5), (x * 1.5, -SHIN + 0.011, zt + L)], [0.0098, 0.0078, 0.0085], k=0.006)
            S.path([(x * 1.5, -SHIN + 0.014, zt + L), (x * 1.58, -SHIN + 0.013, zt + L + 0.018), (x * 1.62, -SHIN + 0.004, zt + L + 0.031)], [0.0062, 0.0046, 0.001], k=0.002, mat='nail')
        for i in range(9):                                                                          # the wax it stands in
            a = U(0, 6.28); S.ell((np.cos(a) * 0.034, -SHIN + 0.007, 0.04 + np.sin(a) * 0.09), (U(.018, .034), U(.006, .012), U(.02, .035)), k=0.02)

def pressed_face(c, nrm, sc, bone, roll=0.0, glow=0.5):
    """One of the others: a screaming face pushing out of the wax from inside. About 2.4 x sc tall."""
    S.at(c, bone); n = V(*nrm); n /= np.linalg.norm(n); r = np.cross(V(0, 1, 0), n); r /= np.linalg.norm(r); u = np.cross(n, r)
    r, u = r * np.cos(roll) + u * np.sin(roll), u * np.cos(roll) - r * np.sin(roll); M = np.stack([r, u, n], 1).astype(np.float32)
    p = lambda a, b, d: M @ (V(a, b, d) * sc)
    E = lambda q, rad, k=0.2, op='add': S.ell(p(*q), np.array(rad) * sc, rot=M, k=k * sc, op=op)
    T = lambda pts, rad, k=0.15, op='add': S.path([p(*q) for q in pts], np.array(rad) * sc, k=k * sc, op=op)
    E((0, 0.05, -0.15), (0.72, 1.12, 0.42), k=0.5)
    T([(-0.5, 0.42, 0.12), (-0.2, 0.46, 0.27), (0.2, 0.46, 0.27), (0.5, 0.42, 0.12)], [0.09, 0.11, 0.11, 0.09], k=0.2)
    T([(0, 0.45, 0.25), (0, 0.08, 0.42), (0, 0.02, 0.36)], [0.07, 0.1, 0.1], k=0.12)
    for q in (1, -1):
        E((0.27 * q, 0.24, 0.28), (0.19, 0.14, 0.2), k=0.1, op='cut'); T([(0.2 * q, 0.02, 0.24), (0.5 * q, 0.08, 0.08)], [0.1, 0.09], k=0.2)
        T([(0.3 * q, -0.12, 0.2), (0.33 * q, -0.45, 0.14), (0.2 * q, -0.85, 0.1)], [0.06, 0.05, 0.07], k=0.12)
        DARK.append((S.o + p(0.27 * q, 0.24, 0.16), 0.22 * sc, 0.9))
    E((0, -0.45, 0.24), (0.21, 0.33, 0.3), k=0.1, op='cut'); T([(-0.22, -0.35, 0.21), (0, -0.12, 0.29), (0.22, -0.35, 0.21), (0.2, -0.6, 0.17), (0, -0.78, 0.22), (-0.2, -0.6, 0.17), (-0.22, -0.35, 0.21)], [0.055] * 7, k=0.08)
    DARK.append((S.o + p(0, -0.45, 0.1), 0.3 * sc, 1.0)); GLOW.append((S.o + p(0, -0.45, -0.02), 0.24 * sc, glow)); FLESH.append((S.o + p(0, 0, 0.2), 1.1 * sc, 0.5))

def pressed_hand(c, nrm, sc, bone, roll=0.0):
    """A hand flat against the inside of the wax."""
    S.at(c, bone); n = V(*nrm); n /= np.linalg.norm(n); r = np.cross(V(0, 1, 0), n); r /= np.linalg.norm(r); u = np.cross(n, r)
    r, u = r * np.cos(roll) + u * np.sin(roll), u * np.cos(roll) - r * np.sin(roll); M = np.stack([r, u, n], 1).astype(np.float32)
    S.ell(M @ (V(0, 0, 0) * sc), V(0.42, 0.48, 0.15) * sc, rot=M, k=0.2 * sc)
    for f in range(5):
        a = (f - 1.5) * 0.24 if f < 4 else -1.15; L = (0.78, 0.95, 0.92, 0.72, 0.6)[f]; b = V((f - 1.5) * 0.24, 0.38, 0.05) if f < 4 else V(-0.36, -0.1, 0.04); d = V(np.sin(a), np.cos(a), 0)
        S.path([M @ (b * sc), M @ ((b + d * L * 0.5 + V(0, 0, 0.09)) * sc), M @ ((b + d * L) * sc)], np.array([0.11, 0.1, 0.085]) * sc, k=0.12 * sc)

def others():
    pressed_face(CHEST + V(-0.085, 0.655, -0.118), (-0.35, 0.15, -1), 0.05, 'chest', roll=0.2)          # on its back
    pressed_face(CHEST + V(0.125, 0.8, 0.045), (0.75, 0.35, 0.8), 0.033, 'chest', roll=-0.35, glow=0.4)  # at the shoulder
    pressed_face(pos('thigh_N') + V(-0.03, -0.3, 0.022), (-0.75, 0, 0.8), 0.036, 'thigh_N', roll=0.15)
    pressed_hand(CHEST + V(-0.115, 0.52, 0.055), (-0.85, 0, 0.6), 0.05, 'chest', roll=0.5)
    pressed_hand(CHEST + V(0.06, 0.55, -0.112), (0.3, 0, -1), 0.052, 'chest', roll=-0.4)
    pressed_hand(pos('thigh_P') + V(0.02, -0.2, 0.042), (0.4, 0, 1), 0.05, 'thigh_P', roll=0.3)

def skirt():
    """The apron it worked in, or what the wax made of it: torn runs hanging from the basin."""
    S.at(HIPS, 'hips')
    for i in range(54):
        a = i / 54 * 6.283 + U(-0.08, 0.08); x, z = np.sin(a) * 0.112, np.cos(a) * 0.068 + 0.002
        L = U(0.16, 0.42) * (1.35 if np.cos(a) > 0.3 else 1.2 if np.cos(a) < -0.4 else 0.85) * (0.5 if i % 4 == 0 else 1); r = U(0.0055, 0.0105); y0 = 0.05 + U(-0.02, 0.03)
        if abs(np.sin(a)) > 0.72: L = U(0.04, 0.1)                                                   # short at the sides: the thighs move there
        S.path([(x * 0.98, y0, z), (x * 1.1, y0 - L * 0.35, z * 1.3), (x * 1.13 + U(-.01, .01), y0 - L * 0.7, z * 1.42), (x * 1.12, y0 - L, z * 1.4)], [r * 1.5, r * 1.1, r * 0.7, r * 0.75], k=0.013)
        S.ball((x * 1.12, y0 - L, z * 1.4), r * 1.15, k=0.006)

def mantle():
    """Years of candle wax off the hunch and shoulders, set into a ragged cape. The spine is left bare."""
    S.at(CHEST, 'chest')
    for i in range(76):
        u = (i + 0.5) / 76 * 2 - 1 + U(-0.01, 0.01); au = abs(u); sg = 1 if u > 0 else -1
        if au < 0.13: continue
        a = au * 1.06                                                                                # 0 = down the spine; it stops short of the arms, so they swing free of it
        x0 = 0.262 * np.sin(a) * sg; z0 = -0.125 * np.cos(a) - 0.012 - 0.03 * (au < 0.7)
        y0 = 0.885 - 0.045 * au ** 2; L = U(0.22, 0.62) * (1.25 - 0.55 * au) * (0.45 if i % 5 == 0 else 1)
        if -0.52 < u < -0.2: L = min(L, U(0.1, 0.16))                                                # the face in its back looks out here
        r = U(0.0075, 0.0145); w = 1.0 + 0.05 * U(0, 1)
        P = [(x0 * 0.72, y0 + 0.008, z0 * 0.72), (x0 * 1.0, y0 - 0.055, z0 * 1.12), (x0 * w * 1.02, y0 - 0.055 - L * 0.45, z0 * 1.18 - 0.004), (x0 * w * 0.98, y0 - 0.055 - L, z0 * 1.12 - 0.012)]
        S.path(P, [r * 1.3, r * 1.25, r * 0.85, r * 0.55], k=0.019); S.ball(P[-1], r * 0.85, k=0.007)

def runs(coarse, count):
    """Wax that ran down the finished body: pick a spot, follow the surface downward, hang free where it falls away."""
    ps = [p for p in S.prims if p.op == 'add' and p.kind != 'ell' and p.mat == 'wax']
    S.at((0, 0, 0), 'chest'); done = 0; tries = 0
    while done < count and tries < count * 30:
        tries += 1; q = ps[rng.integers(len(ps))]; a = q.a if q.kind == 'cap' else q.a[rng.integers(len(q.a))]
        if q.bone in ('cheek', 'jaw', 'head') or 'hand' in q.bone or a[1] < 0.25: continue
        d = V(U(-1, 1), U(-0.2, 0.6), U(-1, 1)); p = a + d / np.linalg.norm(d) * 0.05
        for _ in range(8): p = p - coarse.normal(p[None])[0] * coarse.sample(p[None])[0]
        if abs(coarse.sample(p[None])[0]) > 0.004: continue
        P = [p.copy()]; L = U(0.07, 0.34); r = U(0.0028, 0.0068); free = 0; st = 0.014
        for _ in range(int(L / st)):
            p = p + V(U(-1, 1) * 0.0012, -st, U(-1, 1) * 0.0012); dd = coarse.sample(p[None])[0]
            if dd < 0.012: p = p - coarse.normal(p[None])[0] * (dd - r * 0.35)
            else: free += st
            P.append(p.copy())
            if free > 0.075: break
        if p[1] < 0.06: continue
        R = np.linspace(r * 0.7, r * 0.85, len(P)); S.path(P, R, k=0.008, bone=q.bone, smooth=1); S.ball(P[-1], r * 1.35, k=0.006, bone=q.bone); done += 1

def big_head():
    n = len(S.prims), len(DARK), len(GLOW), len(FLAMES); head(); up = lambda p: HEAD + (p - HEAD) * HS
    for p in S.prims[n[0]:]:
        p.a = up(p.a).astype(np.float32); p.k *= HS
        if p.kind == 'cap': p.b = up(p.b).astype(np.float32); p.ra *= HS; p.rb *= HS
        elif p.kind == 'path': p.ra = (p.ra * HS).astype(np.float32)
        else: p.b = p.b * HS
    for L, i in ((DARK, n[1]), (GLOW, n[2])): L[i:] = [(up(p), r * HS, s) for p, r, s in L[i:]]
    FLAMES[n[3]:] = [(b, q * HS) for b, q in FLAMES[n[3]:]]
    for y, r in ((0.27, 0.075), (0.18, 0.07), (0.1, 0.06)): DARK.append((NECK + V(0, y, 0.03), r, 0.8))      # the throat stays in the shadow of the jaw

def sculpt():
    torso(); arms(); legs(); others(); mantle(); skirt(); big_head()
    coarse = Grid((-0.4, -0.02, -0.3), (0.4, 2.62, 0.3), 0.007).run([p for p in S.prims if p.bone not in ('head', 'jaw', 'cheek')])
    runs(coarse, 150)

# ================================================================== MESH + PAINT
CUT = float(HEAD[1]) - 0.24                                         # the head is meshed finer above this plane, the hands below their wrists
def chunk(name):
    w = pos('hand_P')[1] - 0.0
    if name == 'body': g = Grid((-0.4, -0.02, -0.3), (0.4, CUT + 0.045, 0.32), 0.0028)
    elif name == 'head': g = Grid((-0.175, CUT - 0.045, -0.235), (0.175, HEAD[1] + 0.56, 0.23), 0.0017)
    else: c = pos(name); g = Grid((c[0] - 0.13, w - 0.52, -0.1), (c[0] + 0.13, w + 0.045, 0.28), 0.0016)
    # the arms hang close to the ribs, cape and thighs: below the shoulder they are kept apart by a thin slot, or the
    # wax would fuse and stretch into sheets when they move
    group = lambda p: 'arm' if p.bone.startswith(('upperArm', 'forearm', 'hand')) else 'leg' if p.bone.startswith(('thigh', 'shin')) else 'rest'
    def apart(D, name_, top, bottom):
        A = Grid(g.lo, g.lo + (g.n - 1) * g.res, g.res); A.n = g.n; A.ax = g.ax; A.D = np.full(g.n, 0.08, np.float32); A = A.run([p for p in S.prims if group(p) == name_ and not (p.bone.startswith('hand') and p.bounds(0)[1][1] < w)]).D
        k = 0.035; h = np.maximum(k - np.abs(D - A), 0) / k; m = np.minimum(D, A); j = m - h * h * k * 0.25
        return j + (np.maximum(m, 0.004 - np.abs(D - A) * 0.5) - j) * sm(top, bottom, g.ax[1][None, :, None])
    if name == 'head': g.run(S.prims)
    elif name != 'body': g.run([p for p in S.prims if group(p) == 'arm'])                            # the hands hang against the thighs: never mix them
    else:
        g.run([p for p in S.prims if group(p) == 'rest'])
        g.D = apart(g.D, 'leg', HIPS[1] - 0.09, HIPS[1] - 0.16); g.D = apart(g.D, 'arm', pos('upperArm_P')[1] - 0.045, pos('upperArm_P')[1] - 0.12)
    amp = 0.55 if name in ('head', 'hand_P', 'hand_N') else 1.0                                    # hand-made unevenness
    g.D += noise(g.ax, 0.05, 1, 2.0) * 0.0024 * amp + noise(g.ax, 0.017, 2, 1.8) * 0.0011 * amp + noise(g.ax, 0.0065, 3, 2.2) * 0.00042
    v, f = g.mesh(); arm = np.abs(v[:, 0]) > pos('hand_P')[0] - 0.075; y = v[:, 1]                  # each piece keeps its side of the cut
    keep = (y < CUT + 0.003) & ~(arm & (y < w - 0.003)) if name == 'body' else y > CUT - 0.003 if name == 'head' else y < w + 0.003
    f = f[keep[f].all(1)]; used = np.unique(f); idx = np.zeros(len(v), np.int32); idx[used] = np.arange(len(used)); f = idx[f]; v = v[used]
    return v, f, *paint(g, v)

def lin(c): c = np.asarray(c, dtype=np.float32); return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)
def sm(a, b, x): t = np.clip((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t)

def paint(g, P):
    """Per-vertex colour (linear), roughness and ember glow of the detailed mesh."""
    n = g.normal(P); mix = lambda a, b, t: a + (b - a) * t[:, None]
    ao = np.ones(len(P), dtype=np.float32)
    for d, w in ((0.004, 0.3), (0.011, 0.35), (0.028, 0.4)): ao -= w * np.clip(1 - g.sample(P + n * d) / d, 0, 1)     # occlusion from the field itself
    ridge = np.clip(-g.sample(P - n * 0.0045) / 0.0045, 0, 1.0); thin = 1 - np.clip(-g.sample(P - n * 0.012) / 0.011, 0, 1)
    N = lambda cell, seed, st=1.0: noise_at(P, cell, seed, st).astype(np.float32)
    c = np.tile(lin((0.66, 0.585, 0.44)), (len(P), 1)).astype(np.float32)
    c = mix(c, lin((0.72, 0.65, 0.53)), sm(-0.1, 0.7, N(0.11, 11)))                                 # pale fat
    c = mix(c, lin((0.53, 0.40, 0.21)), sm(0.05, 0.8, N(0.075, 12, 1.7)) * 0.75)                    # rancid yellow
    c = mix(c, lin((0.37, 0.36, 0.30)), sm(0.1, 0.8, N(0.06, 13)) * 0.7)                            # dead grey
    c = mix(c, lin((0.42, 0.20, 0.17)), sm(0.25, 0.85, N(0.045, 14)) * 0.55)                        # bruises
    v1 = np.abs(N(0.028, 15, 1.6) + 0.45 * N(0.012, 16)); c = mix(c, lin((0.30, 0.15, 0.17)), (1 - sm(0.0, 0.075, v1)) * 0.55)      # veins under the skin
    c = mix(c, lin((0.24, 0.17, 0.10)), sm(0.25, 0.75, N(0.011, 17, 9.0) + 0.25 * N(0.05, 18)) * 0.5)      # grime that ran down
    c = mix(c, lin((0.80, 0.66, 0.42)), thin * 0.35)
    rough = 0.56 + 0.2 * N(0.02, 19) + 0.1 * N(0.006, 20)
    glow = np.zeros(len(P), dtype=np.float32); shine = np.zeros(len(P), dtype=np.float32)
    for (p, r, s) in FLESH: d = np.linalg.norm(P - p, axis=1); c = mix(c, lin((0.52, 0.34, 0.27)), sm(1, 0.3, d / r) * s)
    hd = (P - HEAD) / HS; face = sm(0.0, 0.05, hd[:, 2]) * sm(-0.09, 0.0, hd[:, 1]) * sm(0.27, 0.22, hd[:, 1])
    c = mix(c, lin((0.63, 0.52, 0.42)), face * 0.55)                                                  # the face is still skin
    for q in ((0.034, 0.158, 0.085), (-0.036, 0.155, 0.085)): c = mix(c, lin((0.27, 0.12, 0.11)), sm(0.042, 0.018, np.linalg.norm(hd - V(*q), axis=1)) * 0.8)
    c = mix(c, lin((0.36, 0.17, 0.13)), sm(0.022, 0.006, np.abs(np.hypot(hd[:, 0] / 0.033, (hd[:, 1] - 0.02) / 0.065) - 1) * 0.045) * face * 0.6)
    for (p, r, s) in DARK: d = np.linalg.norm(P - p, axis=1); c = mix(c, lin((0.055, 0.025, 0.018)), sm(1, 0.45, d / r) * s)
    for p in S.prims:                                                                               # soot around and under every wick
        if p.mat == 'wick':
            a = p.a[0]; q = P - a; d = np.linalg.norm(q, axis=1); c = mix(c, lin((0.05, 0.04, 0.032)), sm(0.034, 0.008, d) * 0.92)
            h = np.hypot(q[:, 0], q[:, 2]); c = mix(c, lin((0.09, 0.07, 0.05)), sm(0.02, 0.004, h) * sm(-0.16, -0.02, q[:, 1]) * (q[:, 1] < 0) * 0.55)
    grime = sm(0.95, 0.35, P[:, 1]) * 0.55 + sm(1.05, 0.5, P[:, 1]) * (np.abs(P[:, 0]) > 0.19) * 0.45                    # burnt black toward the hands and feet
    c = mix(c, lin((0.13, 0.095, 0.07)), np.clip(grime * (1.25 + 0.7 * N(0.04, 23, 2.5)), 0, 0.9))
    c = mix(c, lin((0.15, 0.11, 0.08)), sm(0.0, 0.7, N(0.07, 24, 3.0)) * 0.7)                       # smoke
    c = c * (0.16 + 0.84 * np.clip(ao, 0, 1) ** 1.35)[:, None]; c = mix(c, c * lin((0.85, 0.55, 0.42)), 1 - np.clip(ao, 0, 1))
    c = c * (0.86 + 0.3 * sm(0.75, 0.2, ridge))[:, None]
    for (p, r, s) in GLOW: d = np.linalg.norm(P - p, axis=1); glow = np.maximum(glow, s * sm(1, 0.25, d / r))
    glow *= (0.35 + 0.65 * sm(-0.35, 0.5, N(0.018, 21) + 0.5 * N(0.007, 22))) * (0.25 + 0.75 * sm(0.98, 0.6, ao))      # it smoulders in the hollows
    best = np.full(len(P), 0.0016 if g.res < 0.002 else 0.0022, dtype=np.float32)
    for p in S.prims:                                                                               # teeth, eye, gums, claws, wicks
        if p.mat == 'wax' or p.op != 'add': continue
        lo, hi = p.bounds(0.003); i = np.nonzero(((P > lo) & (P < hi)).all(1))[0]
        if not len(i): continue
        q = P[i]; d = p.dist(q[:, 0], q[:, 1], q[:, 2]); w = d < best[i]; i = i[w]; q = q[w]; best[i] = d[w]
        o = np.clip(ao[i], 0, 1)[:, None] * 0.7 + 0.3; nz = N_(q)
        if p.mat == 'eye':
            e = q - p.a; e /= np.linalg.norm(e, axis=1, keepdims=True); look = V(-0.1, -0.06, 1); look /= np.linalg.norm(look); a = np.arccos(np.clip(e @ look, -1, 1))
            k = np.tile(lin((0.86, 0.83, 0.74)), (len(q), 1)); k = mix(k, lin((0.62, 0.20, 0.13)), sm(0.55, 1.25, a) * 0.8)
            ve = np.abs(noise_at(q, 0.0032, 31)); k = mix(k, lin((0.55, 0.08, 0.06)), (1 - sm(0, 0.14, ve)) * sm(0.45, 0.8, a) * 0.8)
            k = mix(k, lin((0.60, 0.61, 0.55)), sm(0.47, 0.40, a)); k = mix(k, lin((0.16, 0.15, 0.13)), sm(0.07, 0.0, np.abs(a - 0.44)) * 0.75); k = mix(k, lin((0.0, 0.0, 0.0)), sm(0.155, 0.12, a))
            c[i] = k * (o * 0.4 + 0.6); rough[i] = 0.06; glow[i] = 0; shine[i] = (0.35 + 0.65 * sm(0.62, 0.4, a)) * (1 - sm(0.16, 0.12, a)) * sm(1.35, 0.9, a)
        elif p.mat == 'tooth': c[i] = mix(np.tile(lin((0.72, 0.62, 0.42)), (len(q), 1)), lin((0.24, 0.13, 0.06)), sm(-0.3, 0.8, nz) * 0.7) * o; rough[i] = 0.2; glow[i] *= 0.2
        elif p.mat == 'gum': c[i] = lin((0.27, 0.075, 0.06)) * o; rough[i] = 0.18
        elif p.mat == 'tongue': c[i] = lin((0.20, 0.065, 0.055)) * o; rough[i] = 0.16; glow[i] *= 0.3
        elif p.mat == 'lip': c[i] = mix(c[i], lin((0.25, 0.115, 0.095)) * o, 0.35 + 0.5 * sm(-0.4, 0.5, nz)); rough[i] = 0.3
        elif p.mat == 'lid': c[i] = mix(c[i], lin((0.27, 0.085, 0.065)), np.full(len(q), 0.8)) * o; rough[i] = 0.18
        elif p.mat == 'nail': c[i] = lin((0.085, 0.06, 0.042)) * o; rough[i] = 0.24; glow[i] = 0
        elif p.mat == 'wick': c[i] = lin((0.03, 0.025, 0.022)); rough[i] = 0.9; tip = np.linalg.norm(q - p.a[-1], axis=1); glow[i] = sm(0.012, 0.003, tip)
    return np.clip(c, 0, 1), np.clip(rough, 0.05, 1), np.clip(glow, 0, 1), shine
def N_(q): return noise_at(q, 0.006, 33, 1.5)

def high():
    from multiprocessing import get_context
    sculpt()
    if sys.platform == 'win32': return {k: chunk(k) for k in CHUNKS}                  # no fork on Windows: one piece at a time
    with get_context('fork').Pool(4) as pool: return dict(zip(CHUNKS, pool.map(chunk, CHUNKS, 1)))
CHUNKS = ['body', 'head', 'hand_P', 'hand_N']

if __name__ == '__main__' and '--none' not in sys.argv:
    import time; t0 = time.time(); H = high()
    print({k: len(v[1]) for k, v in H.items()}, f'{time.time() - t0:.0f}s')
    if '--sculpt' in sys.argv:
        os.makedirs(os.path.dirname(CACHE), exist_ok=True)
        np.savez(CACHE, **{f'{k}_{i}': a for k, v in H.items() for i, a in enumerate(v)}); sys.exit()

# ================================================================== GAME MESH
TRIS = {'body': 20000, 'head': 13500, 'hand_P': 2600, 'hand_N': 2600}
NEAR = {}                                                           # a vertex may only follow its bone and that bone's neighbours
for b, (par, _) in BONES.items(): NEAR.setdefault(b, {b}); par and (NEAR[b].add(par), NEAR.setdefault(par, {par}).add(b))

def weights(P, piece):
    """Smooth skin weights from the primitives themselves: how close each vertex is to the wax of each bone."""
    names = list(BONES); D = np.full((len(P), len(names)), 9.0, dtype=np.float32); cheek = np.full(len(P), 9.0, dtype=np.float32)
    for p in S.prims:
        if p.op != 'add': continue
        d = p.dist(P[:, 0], P[:, 1], P[:, 2])
        if p.bone == 'cheek': cheek = np.minimum(cheek, d)
        else: j = names.index(p.bone); D[:, j] = np.minimum(D[:, j], d)
    for j, b in enumerate(names):                                                                   # the thigh is not the hand, however close they hang
        arm = b.startswith(('upperArm', 'forearm', 'hand'))
        if b.startswith('hand'): D[(piece == 'body') & (np.abs(P[:, 0]) < 0.16), j] = 9
        if not arm: D[np.char.startswith(piece, 'hand'), j] = 9
    own = D.argmin(1); W = np.zeros_like(D)
    for j, b in enumerate(names):
        i = np.nonzero(own == j)[0]; nb = [names.index(x) for x in NEAR[b]]
        tau = 0.006 if b in ('jaw',) else 0.02
        w = np.exp(-(D[np.ix_(i, nb)] - D[i, j][:, None]) / tau)
        for q, o in enumerate(nb):                                                                   # a limb only pulls on the trunk right around its joint
            limb = names[o] if names[o][:5] in ('upper', 'thigh') else b if b[:5] in ('upper', 'thigh') else None
            if o != j and limb: w[:, q] *= sm(0.17, 0.08, np.linalg.norm(P[i] - pos(limb), axis=1))
        W[np.ix_(i, nb)] = w
    # limbs: blend along the bone around each joint, so elbows and knees fold instead of tearing
    for up, lo in [('upperArm', 'forearm'), ('forearm', 'hand'), ('thigh', 'shin')]:
        for n in 'PN':
            a, b = names.index(f'{up}_{n}'), names.index(f'{lo}_{n}'); i = np.nonzero((own == a) | (own == b))[0]; r = 0.022 if lo == 'hand' else 0.045
            t = sm(r, -r, P[i, 1] - BONES[f'{lo}_{n}'][1][1]); far = (np.abs(P[i, 1] - BONES[f'{lo}_{n}'][1][1]) < 0.2)
            k = i[far]; W[k] = 0; W[k, a] = 1 - t[far]; W[k, b] = t[far]
    # cheeks and the strings in the mouth stretch between skull and jaw
    h, j = names.index('head'), names.index('jaw'); i = np.nonzero(cheek < D.min(1) + 0.0005)[0]
    t = sm(0.115 * HS, 0.0, P[i, 1] - HEAD[1]); W[i] = 0; W[i, h] = 1 - t; W[i, j] = t
    W[W < 0.03] = 0
    k = np.argsort(-W, axis=1)[:, 4:]; np.put_along_axis(W, k, 0, axis=1)
    return names, W / W.sum(1, keepdims=True)

def to_b(P): return np.stack([P[:, 0], -P[:, 2], P[:, 1]], 1).astype(np.float32)          # three.js -> Blender

def add_mesh(bpy, name, P, F, attrs=()):
    me = bpy.data.meshes.new(name); me.vertices.add(len(P)); me.vertices.foreach_set('co', to_b(P).ravel())
    me.loops.add(F.size); me.loops.foreach_set('vertex_index', F.ravel().astype(np.int32)); me.polygons.add(len(F)); me.polygons.foreach_set('loop_start', np.arange(0, F.size, 3, dtype=np.int32))
    me.update(); me.polygons.foreach_set('use_smooth', np.ones(len(F), bool))
    for n, d in attrs:
        ca = me.color_attributes.new(n, 'FLOAT_COLOR', 'POINT'); ca.data.foreach_set('color', np.hstack([d, np.ones((len(P), 1))]).astype(np.float32).ravel())
    ob = bpy.data.objects.new(name, me); bpy.context.scene.collection.objects.link(ob); return ob

def finish(H, size=2048):
    import bpy, fast_simplification
    from mathutils import Vector
    bpy.ops.wm.read_factory_settings(use_empty=True); sc = bpy.context.scene
    highs = [add_mesh(bpy, 'high_' + k, v[0], v[1], (('Col', v[2]), ('Surf', np.stack([v[5], v[3], v[4]], 1)))) for k, v in H.items()]
    # --- low: decimate each piece, one mesh
    Ps, Fs, head_f, piece, o = [], [], [], [], 0
    for k, v in H.items():
        p, f = fast_simplification.simplify(v[0], v[1], target_count=TRIS[k], agg=4); Ps.append(p); piece += [k] * len(p); Fs.append(f + o); head_f += [{'body': 1.0, 'head': 2.0}.get(k, 1.25)] * len(f); o += len(p)
    P, F, head_f = np.vstack(Ps).astype(np.float32), np.vstack(Fs).astype(np.int32), np.array(head_f)
    ok = (F[:, 0] != F[:, 1]) & (F[:, 1] != F[:, 2]) & (F[:, 0] != F[:, 2]); u = np.zeros(len(F), bool); u[np.unique(np.sort(F, axis=1), axis=0, return_index=True)[1]] = True; F, head_f = F[ok & u], head_f[ok & u]
    piece = np.array(piece); low = add_mesh(bpy, 'TallowMan', P, F); me = low.data
    # --- UVs: more texels for the face and hands
    bpy.context.view_layer.objects.active = low; low.select_set(True)
    bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.smart_project(angle_limit=np.radians(72), island_margin=0.0, scale_to_bounds=False, correct_aspect=False); bpy.ops.uv.select_all(action='SELECT'); bpy.ops.uv.average_islands_scale(); bpy.ops.object.mode_set(mode='OBJECT')
    uv = np.zeros(len(F) * 6, np.float32); L = me.uv_layers.active.data; L.foreach_get('uv', uv); uv = uv.reshape(-1, 2) * np.repeat(head_f, 3)[:, None]; L.foreach_set('uv', uv.astype(np.float32).ravel())
    bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.uv.select_all(action='SELECT'); bpy.ops.uv.pack_islands(margin_method='FRACTION', margin=0.0012, rotate=True); bpy.ops.object.mode_set(mode='OBJECT')
    # --- bake
    sc.render.engine = 'CYCLES'; sc.cycles.samples = 4; sc.cycles.use_denoising = False
    hm = bpy.data.materials.new('high'); hm.use_nodes = True; nt = hm.node_tree; nt.nodes.clear(); N, K = nt.nodes, nt.links
    out = N.new('ShaderNodeOutputMaterial'); em = N.new('ShaderNodeEmission'); vc = N.new('ShaderNodeVertexColor'); K.new(vc.outputs[0], em.inputs[0])
    bs = N.new('ShaderNodeBsdfDiffuse'); co = N.new('ShaderNodeTexCoord'); prev = None
    for scale, st, det in ((900, 0.10, 2), (260, 0.16, 3)):                                          # pores and fine creases too small for the sculpt
        t = N.new('ShaderNodeTexNoise'); t.inputs['Scale'].default_value = scale; t.inputs['Detail'].default_value = det; K.new(co.outputs['Object'], t.inputs['Vector'])
        b = N.new('ShaderNodeBump'); b.inputs['Strength'].default_value = st; b.inputs['Distance'].default_value = 0.0012; K.new(t.outputs[0], b.inputs['Height'])
        if prev: K.new(prev.outputs[0], b.inputs['Normal'])
        prev = b
    K.new(prev.outputs[0], bs.inputs['Normal'])
    for h in highs: h.data.materials.append(hm)
    lm = bpy.data.materials.new('wax'); lm.use_nodes = True; me.materials.append(lm); LN = lm.node_tree; tn = LN.nodes.new('ShaderNodeTexImage'); LN.nodes.active = tn
    imgs = {}
    bpy.ops.object.select_all(action='DESELECT')
    for h in highs: h.select_set(True)
    low.select_set(True); bpy.context.view_layer.objects.active = low
    for name, attr in (('color', 'Col'), ('surface', 'Surf'), ('normal', None)):
        im = bpy.data.images.new('tallow_' + name, size, size, float_buffer=False); im.colorspace_settings.name = 'sRGB' if name == 'color' else 'Non-Color'; tn.image = im; imgs[name] = im
        if attr: vc.layer_name = attr
        K.new((em if attr else bs).outputs[0], out.inputs['Surface'])
        bpy.ops.object.bake(type='EMIT' if attr else 'NORMAL', use_selected_to_active=True, cage_extrusion=0.006, max_ray_distance=0.016, margin=5, use_clear=True, **({} if attr else {'normal_space': 'TANGENT'}))
        im.filepath_raw = os.path.join(TMP, f'tallow_{name}.png'); im.file_format = 'PNG'; im.save(); im.pack()
    # --- material the exporter understands. Surface map: R eyeshine, G roughness, B ember glow (rides in the metalness slot; model.js reads it)
    B = LN.nodes['Principled BSDF']; LN.nodes.remove(tn); tex = {}
    for k, im in imgs.items(): tex[k] = LN.nodes.new('ShaderNodeTexImage'); tex[k].image = im
    LN.links.new(tex['color'].outputs[0], B.inputs['Base Color']); sep = LN.nodes.new('ShaderNodeSeparateColor'); LN.links.new(tex['surface'].outputs[0], sep.inputs[0])
    LN.links.new(sep.outputs[1], B.inputs['Roughness']); LN.links.new(sep.outputs[2], B.inputs['Metallic']); nm = LN.nodes.new('ShaderNodeNormalMap'); LN.links.new(tex['normal'].outputs[0], nm.inputs['Color']); LN.links.new(nm.outputs[0], B.inputs['Normal'])
    for h in highs: bpy.data.objects.remove(h)
    # --- rig
    names, W = weights(P, piece); arm = bpy.data.armatures.new('rig'); ao = bpy.data.objects.new('rig', arm); sc.collection.objects.link(ao)
    bpy.context.view_layer.objects.active = ao; bpy.ops.object.mode_set(mode='EDIT'); eb = {}
    for b, (par, q) in BONES.items():
        e = arm.edit_bones.new(b); e.head = Vector((q[0], -q[2], q[1])); e.tail = e.head + Vector((0, 0, 0.1)); eb[b] = e
        if par: e.parent = eb[par]
    bpy.ops.object.mode_set(mode='OBJECT')
    for j, b in enumerate(names):
        g = low.vertex_groups.new(name=b)
        for i in np.nonzero(W[:, j])[0]: g.add([int(i)], float(W[i, j]), 'REPLACE')
    low.parent = ao; low.modifiers.new('rig', 'ARMATURE').object = ao
    for i, (b, q) in enumerate(FLAMES): e = bpy.data.objects.new(f'flame_{b}_{i}', None); q = BONES[b][1] + q; e.location = (q[0], -q[2], q[1]); sc.collection.objects.link(e)
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    bpy.ops.export_scene.gltf(filepath=OUT, export_format='GLB', export_yup=True, export_normals=True, export_texcoords=True, export_image_format='JPEG', export_image_quality=80, export_skins=True, export_animations=False, export_vertex_color='NONE')
    print('tris', len(F), 'verts', len(P), 'flames', len(FLAMES), 'wrote', OUT, os.path.getsize(OUT) // 1024, 'KB')

if __name__ == '__main__' and '--none' not in sys.argv: finish(H); print(f'{time.time() - t0:.0f}s')

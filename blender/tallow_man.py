# Builds the Tallow Man in Blender and exports assets/models/tallow.glb: one continuous, smooth-skinned body.
#   pip install bpy scikit-image scipy fast-simplification   then   python blender/tallow_man.py
#
# The figure: a starved, too-tall worker rendered down into his own candles. It has a real body under the wax:
# collarbones, a rib cage hanging open over a hollow belly with an ember in it, a spine that stands out like
# knuckles, hands far too long. The face is still a man's. One eye has no lid any more and stares; the other is
# sealed under a slumped brow with a light behind it. The jaw hangs from strings of cheek. Half-burnt candles have
# grown out of the scalp and shoulders, and their wax runs down over everything as hair, beard and torn sleeves.
#
# Pipeline: wax_sdf.py primitives -> signed distance field -> marching cubes -> decimated game mesh with smooth bone
# weights. Every texel is then walked onto the field itself, which gives its normal, colour and surface -> glTF.
# Axes are three.js: y up, +z the way it faces, +x its left. The rig numbers must match src/enemy/model.js.
# Empties named flame_<bone>_<n> mark the wick flames.
import os, sys, tempfile
import numpy as np
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE)
from wax_sdf import Sculpt, Grid, noise, noise_at, V

OUT = os.path.join(HERE, '..', 'assets', 'models', 'tallow.glb')

# ------------------------------------------------------------------ rig (bind pose: upright, arms straight down)
HIP_Y, THIGH, SHIN, UPPER, FORE, CHEST_LEN, NECK_LEN, SH_X, HIP_X = 1.5, 0.76, 0.72, 0.74, 0.74, 0.92, 0.36, 0.235, 0.1
ANKLE = 0.06                                                       # ankle joint above the sole
HS = 1.24                                                          # the head is sculpted life-size, then enlarged: the face has to read across a dark room
JAW = (0.0, 0.092 * HS, 0.0)                                            # hinge, from the head bone
HIPS = V(0, HIP_Y, 0); CHEST = HIPS + V(0, 0.08, 0); NECK = CHEST + V(0, CHEST_LEN - 0.04, 0.03); HEAD = NECK + V(0, NECK_LEN, 0)
BONES = {'hips': (None, HIPS), 'chest': ('hips', CHEST), 'neck': ('chest', NECK), 'head': ('neck', HEAD), 'jaw': ('head', HEAD + V(*JAW))}
for s, n in ((1, 'P'), (-1, 'N')):
    sh = CHEST + V(SH_X * s, CHEST_LEN - 0.1, -0.01); th = HIPS + V(HIP_X * s, -0.02, 0)
    BONES['upperArm_' + n] = ('chest', sh); BONES['forearm_' + n] = ('upperArm_' + n, sh - V(0, UPPER, 0))
    BONES['hand_' + n] = ('forearm_' + n, sh - V(0, UPPER + FORE, 0))
    BONES['thigh_' + n] = ('hips', th); BONES['shin_' + n] = ('thigh_' + n, th - V(0, THIGH, 0))
    BONES['foot_' + n] = ('shin_' + n, th - V(0, THIGH + SHIN - ANKLE, 0))
def pos(b): return BONES[b][1]

S = Sculpt(1931); rng = S.rng
FLAMES = []                                                        # (bone, bone-local point)
CANDLE, GLOW = [], []                                                          # (point, radius, strength)
DARK = []                                                          # (point, radius, strength) -> sooty hollows
EYE = V(0.0335, 0.1485, 0.0685); EYE_R = 0.0205; BALL = V(0.0006, -0.0012, 0.0008)      # sunk in the socket of the skull                     # head-local, life-size
FLESH = []                                                         # (point, radius, strength) -> raw, redder skin
PARTS = ('eye', 'wick', 'lost', 'rim', 'cup', 'tooth')              # clean meshes of their own, not part of the wax grid
NOSE = []                                                          # middle of the hole in the skull, for the paint
ROT = []                                                           # (point, radii, depth, bare bone at the heart? -1 = all flesh gone, down to the skull) -> open wounds, see decay()
U = lambda a, b: float(rng.uniform(a, b))
_z = np.load(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'skull.npz'))                # a real skull (BodyParts3D scan, see CREDITS.md) as distances, metres
SK_LO, SK_CELL = _z['lo'], float(_z['res'])
def _far(q):
    """The file only keeps distances up to 6 mm; carry on from there."""
    from scipy.ndimage import distance_transform_edt as edt
    return (np.where(np.abs(q) < 24, q * 0.00025, np.where(q > 0, 0.006 + edt(q >= 24) * SK_CELL, -0.006 - edt(q <= -24) * SK_CELL))).astype(np.float32)
SKULL = {k: _far(_z[k].astype(np.int16)) for k in ('cranium', 'whole')}
def melt(x, y, z):
    """Where a point of the melted head sits in the scan: the bone has run downward, most on the side of the open eye."""
    s = sm(-0.012, 0.045, x); y = y + s * sm(0.24, 0.14, y) * (0.011 + 0.0035 * np.sin(x * 210 + z * 60)) - 0.004 * np.sin(z * 70 + 1) * sm(0.15, 0.10, y)
    z = z + 0.004 * s * sm(0.16, 0.09, y)
    return x / 1.06, np.where(y > 0.157, (y - 0.157) / 1.2, (y - 0.157) / 1.62), z - 0.002
def wound(p, r, depth, bone=0.0): ROT.append((S.o + V(*p), V(*r), depth, bone))

def candle(bone, root, tip, r, wick=0.03, flame=True, lean=0.0):
    """A half-burnt candle fused into the body: stub, melted collar and rim, a wick with a flame."""
    a, b = V(*root), V(*tip); d = (b - a) / np.linalg.norm(b - a)
    S.path([a - d * 0.02, a, a + (b - a) * 0.5 + V(U(-1, 1), 0, U(-1, 1)) * 0.0012, b - d * r * 1.1, b - d * r * 0.8], [r * 1.9, r * 1.5, r * 1.04, r * 0.99, r * 0.80], k=0.022)
    S.path([a, b], r, mat='cup', smooth=1)                          # its upper half, lip and pool of wax: see cup()
    b = b - d * r * 0.2; w = b + d * wick * 0.7 + V(0, wick * 0.3, 0) + V(U(-1, 1), 0, U(-1, 1)) * 0.004
    S.path([b - d * 0.012, b + d * wick * 0.5, w], [0.0034, 0.003, 0.0024], k=0.002, mat='wick'); S.prims[-1].lit = 1.0 if flame else 0.5
    DARK.append((S.o + b, r * 1.25, 0.6)); CANDLE.append((S.o + b + d * 0.004, r * 1.5 + 0.044, 0.52 * bool(flame)))
    if flame: FLAMES.append((bone, w))
    for _ in range(3):                                              # wax spilt down its own side
        t = V(U(-1, 1), 0, U(-1, 1)); t = t - d * (t @ d); t /= np.linalg.norm(t) + 1e-6
        L = U(0.35, 1.0) * np.linalg.norm(b - a)
        S.path([b + t * r * 0.92 - d * r * 1.5, b + t * r * 1.10 - d * max(L * 0.6, r * 2.0), b + t * r * 1.3 - d * max(L, r * 2.4)], [r * 0.20, r * 0.28, r * 0.4], k=0.006)

# ================================================================== HEAD
def head():
    S.at(HEAD, 'head')
    # --- where the face has rotted open
    wound((0.044, 0.182, 0.070), (0.046, 0.072, 0.060), 0.03, -1)            # the whole side with the open eye is down to the skull
    wound((0.058, 0.112, 0.045), (0.027, 0.034, 0.050), 0.03, -1)            # cheekbone, and the hollow under it
    wound((0.000, 0.130, 0.100), (0.021, 0.027, 0.040), 0.03, -1)            # the nose is gone
    wound((-0.062, 0.112, 0.050), (0.020, 0.026, 0.034), 0.03, -1)           # the other cheekbone
    wound((0.052, -0.018, 0.052), (0.024, 0.026, 0.034), 0.0040)             # the hinge of the jaw
    wound((0.074, 0.165, 0.010), (0.022, 0.034, 0.030), 0.0036)
    wound((-0.030, 0.262, 0.050), (0.018, 0.022, 0.030), 0.0026)
    wound((-0.020, -0.066, 0.075), (0.020, 0.015, 0.022), 0.0030)
    # --- skull and the big planes of the face
    S.ell((0, 0.215, -0.022), (0.079, 0.098, 0.103), k=0.03)
    S.ell((0, 0.236, 0.036), (0.066, 0.06, 0.05), k=0.03)           # forehead
    S.ell((0, 0.12, -0.03), (0.06, 0.07, 0.075), k=0.03)            # base of the skull
    S.ell((0, 0.105, 0.052), (0.04, 0.045, 0.043), k=0.025)         # maxilla
    for s in (1, -1):
        S.path([(0.012 * s, 0.181, 0.087), (0.04 * s, 0.189, 0.080), (0.068 * s, 0.174, 0.05)], [0.0075, 0.0095, 0.007], k=0.024)      # brow bone
        S.path([(0.028 * s, 0.123, 0.077), (0.052 * s, 0.13, 0.064), (0.069 * s, 0.138, 0.032), (0.073 * s, 0.142, -0.01)], [0.008, 0.0105, 0.0065, 0.005], k=0.022)  # cheekbone to ear
        S.ell((0.061 * s, 0.172, 0.055), (0.0075, 0.012, 0.010), k=0.026)
        S.ell((0.072 * s, 0.185, 0.03), (0.016, 0.03, 0.028), k=0.02, op='cut')      # sunken temples
        S.ell((0.079 * s, 0.135, -0.03), (0.009, 0.03, 0.017), rot=(0.2, 0.3 * s, 0), k=0.006)     # what is left of the ears
        S.ell((0.086 * s, 0.138, -0.022), (0.006, 0.014, 0.008), k=0.006, op='cut')
    # --- nose: burnt back to the bone. A short bridge, then the two open slots
    S.path([(0, 0.176, 0.092), (0.0005, 0.156, 0.102), (0.001, 0.144, 0.103)], [0.0055, 0.0052, 0.0044], k=0.018)
    for s in (1, -1):
        S.ell((0.0085 * s, 0.122, 0.0985), (0.0070, 0.0150, 0.016), rot=(0.25, 0, 0.2 * s), k=0.004, op='cut')
        S.path([(0.0155 * s, 0.131, 0.093), (0.0175 * s, 0.117, 0.09), (0.008 * s, 0.107, 0.095)], [0.0035, 0.004, 0.0035], k=0.006)
        DARK.append((S.o + V(0.008 * s, 0.121, 0.094), 0.013, 1.0))
    # --- sockets: deep
    S.ell((-0.034, 0.155, 0.088), (0.02, 0.019, 0.026), rot=(0, -0.25, 0.15), k=0.008, op='cut')
    DARK.append((S.o + V(-0.034, 0.152, 0.078), 0.026, 0.95))
    S.ball(EYE + BALL, EYE_R, k=0.0015, mat='eye')
    S.ell((-0.034, 0.152, 0.063), (0.026, 0.026, 0.018), k=0.008)
    # the other eye: the brow has run down over it and set; a slit is left, and something is lit behind it
    S.ell((-0.036, 0.166, 0.0795), (0.024, 0.017, 0.0135), rot=(0.25, -0.2, 0.25), k=0.012)
    for x, l, r in ((-0.021, 0.052, 0.0036), (-0.030, 0.075, 0.0046), (-0.040, 0.055, 0.0052), (-0.049, 0.09, 0.0046), (-0.058, 0.06, 0.004)):
        z0 = 0.093 - (abs(x) - 0.02) * 0.55
        S.path([(x, 0.172, z0 - 0.002), (x + 0.001, 0.172 - l * 0.5, z0 + 0.0015), (x - 0.001, 0.172 - l, z0 - 0.006)], [r * 0.8, r * 0.8, r * 1.3], k=0.007)
    S.path([(-0.024, 0.1445, 0.0905), (-0.034, 0.1425, 0.088), (-0.046, 0.147, 0.080)], [0.0022, 0.0036, 0.0018], k=0.006, op='cut')
    GLOW.append((S.o + V(-0.034, 0.1435, 0.079), 0.0125, 0.50))
    # --- old skin: forehead furrows, frown, folds from the nose, crow's feet
    for y, x0, x1, dp in ((0.2055, -0.047, 0.03, 0.8), (0.2165, -0.03, 0.052, 0.9), (0.2275, -0.05, 0.036, 0.7)):
        xs = np.linspace(x0, x1, 7); ph = U(0, 6); P = [on_front(x, y + 0.0022 * np.sin(x * 95 + ph) - 0.9 * x * x, 0.0012) for x in xs]
        S.path(P, np.array([0.2, 0.75, 1, 1, 0.9, 0.7, 0.2]) * 0.0015 * dp, k=0.010, op='cut')
    for s in (1, -1):
        S.path([(0.0195 * s, 0.119, 0.092), (0.034 * s, 0.098, 0.084), (0.0415 * s, 0.062, 0.07), (0.041 * s, 0.03, 0.062)], [0.0025, 0.003, 0.003, 0.002], k=0.010, op='cut')
    # --- the mouth: a long hole. Hard palate, throat, then teeth
    S.ell((0, 0.02, 0.012), (0.04, 0.075, 0.042), k=0.02)           # back of the throat wall
    S.path([(0.0, 0.085, -0.01), (0, 0.0, -0.012), (0, -0.08, -0.02)], [0.042, 0.036, 0.034], k=0.03, bone='head')
    S.ell((0, 0.019, 0.078), (0.0305, 0.054, 0.05), k=0.008, op='cut', mat='throat')
    S.path([(0, 0.03, 0.05), (0, 0.022, 0.018), (0, -0.012, -0.010), (0, -0.075, -0.02)], [0.0265, 0.0245, 0.0205, 0.015], k=0.022, op='cut', mat='throat')
    GLOW.append((S.o + V(0, -0.055, -0.012), 0.032, 0.75))
    for i, z in enumerate((0.071, 0.062, 0.053, 0.044)):            # ridges of the palate
        w_ = 0.021 - 0.001 * i; S.path([(-w_, 0.0555, z - 0.004), (-w_ * 0.5, 0.0685 - i * 0.0022, z + 0.001), (0, 0.0712 - i * 0.0026, z - 0.001), (w_ * 0.5, 0.0685 - i * 0.0022, z + 0.001), (w_, 0.0555, z - 0.004)], [0.0014, 0.0026, 0.0022, 0.0026, 0.0014], k=0.010, mat='throat')
    for y, z, rr in ((0.012, 0.004, 0.0215), (0.0, -0.002, 0.0195), (-0.013, -0.007, 0.018), (-0.027, -0.011, 0.0165)):        # rings down the gullet
        S.path([(rr * np.cos(f), y + 0.5 * rr * np.sin(f), z - 0.55 * rr * np.sin(f) - 0.003) for f in np.linspace(0, 2 * np.pi, 11)], 0.0022 + 0.0016 * np.sin(np.arange(11) * 2.1 + y * 400), k=0.020, mat='throat')
    for s in (1, -1): S.path([(0.0215 * s, -0.008, 0.032), (0.0225 * s, 0.022, 0.031), (0.015 * s, 0.045, 0.027), (0, 0.053, 0.025)], [0.0062, 0.0048, 0.0052, 0.0050], k=0.014, mat='throat')      # the arch
    S.path([(0, 0.054, 0.0255), (0.0008, 0.042, 0.027), (0.0012, 0.032, 0.0285)], [0.0042, 0.0034, 0.0048], k=0.004, mat='throat')                                                     # and what hangs from it
    for x, z0, y1, x1 in ((0.017, 0.052, -0.030, 0.0215),):                                          # threads of spit and tallow
        S.path([(x, 0.066, z0), ((x + x1) / 2, (0.066 + y1) / 2, z0 - 0.002), (x1, y1, z0 - 0.004)], [0.0026, 0.0016, 0.0022], k=0.003, bone='cheek')
    # cheeks: skin sucked in between cheekbone and jaw, already torn into strings at the front
    for s in (1, -1):
        S.path([(0.064 * s, 0.13, 0.02), (0.050 * s, 0.07, 0.012), (0.050 * s, -0.005, 0.012)], [0.009, 0.007, 0.009], k=0.02, bone='cheek')
        S.path([(0.054 * s, 0.12, 0.046), (0.0425 * s, 0.062, 0.034), (0.042 * s, -0.004, 0.034)], [0.0065, 0.005, 0.0075], k=0.016, bone='cheek')
        for j, (x0, z0, x1, z1, r) in enumerate(((0.046, 0.068, 0.039, 0.054, 0.0042), (0.039, 0.078, 0.034, 0.064, 0.0033), (0.052, 0.056, 0.045, 0.045, 0.0046))):
            S.path([(x0 * s, 0.108, z0), ((x0 * 0.89 + U(-.002, .002)) * s, 0.06, (z0 + z1) / 2 - 0.004), (x1 * s, -0.02, z1)], [r * 1.5, r * 0.62, r * 1.5], k=0.0065, bone='cheek')
    for s in (1, -1):                                               # and wax run down over the corner of the jaw, so the face has no edge
        FLESH.append((S.o + V(0.06 * s, 0.05, 0.01), 0.075, 0.7))
        for z, y0, y1, r in ((0.034, 0.128, 0.004, 0.0052), (0.014, 0.142, -0.022, 0.0070), (-0.006, 0.150, 0.03, 0.0056), (-0.022, 0.13, -0.01, 0.0064)):
            S.path([(0.071 * s, y0, z), (0.0685 * s, (y0 * 2 + y1) / 3, z + U(-0.003, 0.004)), (0.0655 * s, (y0 + y1 * 2) / 3, z + U(-0.002, 0.006)), (0.0635 * s, y1, z + 0.004)], [r * 0.8, r * 0.95, r * 0.85, r * 1.35], k=0.009, bone='cheek')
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
    S.path([(0, -0.034, 0.012), (0.003, -0.009, 0.030), (0.004, 0.000, 0.048), (0.001, -0.0065, 0.066)], [0.013, 0.0165, 0.0150, 0.0085], k=0.007, mat='tongue')
    S.path([(0.003, -0.001, 0.03), (0.0042, 0.0075, 0.049), (0.0015, -0.0005, 0.067)], [0.002, 0.0024, 0.0014], k=0.005, op='cut')      # its groove
    for i in range(16): S.ball((U(-0.009, 0.013), 0.004 - U(0, 0.006), U(0.026, 0.06)), U(0.0012, 0.0022), k=0.003, mat='tongue')
    S.path([(-0.034, 0.0, 0.06), (-0.021, -0.013, 0.077), (0, -0.0185, 0.086), (0.021, -0.013, 0.077), (0.034, 0.0, 0.06)], [0.0016, 0.0036, 0.0018, 0.0038, 0.0014], k=0.013, mat='lip')
    for x, l, q in ((-0.027, 0.030, 0.0034), (-0.012, 0.018, 0.0028), (0.006, 0.034, 0.0038), (0.022, 0.022, 0.0032)):                          # wax set over the lip
        z = 0.087 - abs(x) * 0.62; S.path([(x, -0.006 + abs(x) * 0.25, z - 0.006), (x * 1.01, -0.0165 + abs(x) * 0.3, z + 0.003), (x * 1.02, -0.02 - l * 0.6, z - 0.002), (x, -0.02 - l, z - 0.006)], [q, q * 0.95, q * 0.85, q * 1.2], k=0.007)
    S.path([(-0.026, -0.007, 0.06), (0, -0.0125, 0.0765), (0.026, -0.007, 0.06)], [0.0058, 0.0064, 0.0058], k=0.005, mat='gum')
    S.path([(-0.031, -0.008, 0.063), (-0.018, -0.0165, 0.0775), (0, -0.0195, 0.0835), (0.018, -0.0165, 0.0775), (0.031, -0.008, 0.063)], 0.0046, k=0.006, mat='gum')      # raw right up to the lip
    teeth(-1)
    # beard: the jaw is still dripping
    for i in range(13):
        a = U(0.4, 1.35) * (1 if i % 2 else -1); x = np.sin(a) * 0.044; z = 0.03 + np.cos(a) * 0.045; y = -0.04 - 0.012 * np.cos(a)
        L = U(0.03, 0.10) * (1.5 if i % 5 == 0 else 1); r = U(0.0026, 0.005)
        S.path([(x, y + 0.012, z), (x * 1.02, y - L * 0.5, z + 0.002), (x * 1.0, y - L, z + 0.001)], [r * 1.5, r * 0.65, r * 0.75], k=0.006)
        S.ball((x, y - L, z + 0.001), r * 1.25, k=0.004)
    S.at(HEAD, 'jaw')
    # strings of wax between the teeth
    for (x0, x1, r) in ((-0.017, -0.02, 0.0019), (0.0095, 0.012, 0.0021), (0.021, 0.0235, 0.0021)):
        S.path([(x0, 0.072, 0.083 - abs(x0) * 0.5), ((x0 + x1) / 2, 0.03, 0.08 - abs(x0) * 0.5), (x1, -0.022, 0.077 - abs(x1) * 0.5)], [r * 1.9, r * 0.95, r * 1.8], k=0.004, bone='cheek')

    # --- candles in the scalp, tall ones at the back, and the wax that ran from them: forelocks, long wet hair behind
    S.bone = 'head'
    for (x, y, z, dx, dz, L, r, fl) in ((0.018, 0.305, 0.004, 0.10, 0.06, 0.036, 0.0215, 1), (-0.043, 0.29, 0.0, -0.34, 0.02, 0.10, 0.0145, 1), (0.054, 0.28, -0.012, 0.46, 0.0, 0.058, 0.0165, 1),
                                       (-0.012, 0.304, -0.05, -0.10, -0.12, 0.15, 0.021, 1), (0.034, 0.292, -0.07, 0.30, -0.35, 0.105, 0.0150, 1), (-0.062, 0.25, -0.05, -0.75, -0.10, 0.062, 0.0170, 1),
                                       (0.07, 0.235, -0.055, 0.60, -0.10, 0.026, 0.0140, 0), (-0.028, 0.27, -0.095, -0.2, -0.75, 0.085, 0.0105, 1)):
        d = V(dx, 1, dz); d /= np.linalg.norm(d); root = V(x, y, z)
        candle('head', root, root + d * L, r, wick=0.022, flame=bool(fl))
    for i in range(40):                                             # hair of wax: starts in the crown, clings, then hangs
        a = U(0.55, 2 * np.pi - 0.55); c, s_ = np.cos(a), np.sin(a)                      # a = 0 is the face
        front = max(0.0, c)
        P = []; n = 5; low = (0.215 - U(0, 0.07) if 0.75 < abs((a + np.pi) % (2 * np.pi) - np.pi) < 1.75 else 0.10) - U(0.0, 0.21) * (1 - front) * (abs(c) > 0.2)
        for j in range(n):
            t = j / (n - 1); y = 0.292 + (low - 0.292) * t
            yy = np.clip((y - 0.215) / 0.098, -1, 1); w = np.sqrt(max(0, 1 - yy * yy)) if y > 0.215 else 1.0
            w = max(w, 0.45); P.append((s_ * 0.0795 * w * (1.0 if y > 0.12 else 1.0 - (0.12 - y) * 0.9), y, -0.022 + c * 0.1 * w))
        r = U(0.0035, 0.0075); S.path(P, [r * 0.7, r, r * 0.9, r * 0.75, r * 0.95], k=0.014); S.ell(P[-1], (r * 1.2, r * 1.7, r * 1.2), k=0.006)
    for (x, y0, l, r, dr) in ((0.013, 0.286, 0.066, 0.0052, 0.003), (0.028, 0.279, 0.082, 0.0046, -0.004), (-0.013, 0.288, 0.052, 0.0062, -0.004), (-0.028, 0.281, 0.078, 0.0050, -0.002), (-0.043, 0.272, 0.10, 0.0060, -0.004),
                              (0.05, 0.268, 0.074, 0.0056, 0.012), (0.003, 0.28, 0.03, 0.0036, 0.0), (0.0615, 0.20, 0.10, 0.0046, 0.0), (-0.058, 0.215, 0.12, 0.0056, 0.002), (0.045, 0.125, 0.06, 0.0036, -0.002), (-0.018, 0.105, 0.03, 0.003, 0.0)):
        face_run(x, y0, l, r, dr)
    S.late = True; melted(); S.late = False

def melted():
    """What comes after the rot: the skull itself, the eye sinking into its socket, and everything that runs off them."""
    S.at(HEAD, 'head'); S.vol(SKULL['cranium'], SK_LO, SK_CELL, (0, 0, 0), 1.0, ((-0.09, 0.074, -0.13), (0.09, 0.33, 0.112)), warp=melt, k=0.003); bone = S.prims[-1]
    def on(x, y, out=0.0):                                          # the front of the bone at (x, y)
        z = np.linspace(0.115, -0.02, 136).astype(np.float32); d = bone.dist(np.full_like(z, x) + S.o[0], np.full_like(z, y) + S.o[1], z + S.o[2]); i = int(np.argmax(d < 0.0004)); return V(x, y, (z[i] if d[i] < 0.0004 else 0.045) + out)
    look = LOOK / np.linalg.norm(LOOK); ex = np.cross(V(0, 1, 0), look); ex /= np.linalg.norm(ex); ey = np.cross(look, ex); C = EYE + BALL
    at = lambda f, a, h=0.0: C + (look * np.cos(a) + (ex * np.cos(f) + ey * np.sin(f)) * np.sin(a)) * (EYE_R + h) - V(0, 1, 0) * sag(np.sin(f) * np.sin(a)) * EYE_R
    def lids(f): return 0.79 + 0.135 * np.cos(2 * f) + 0.06 * np.cos(f + 0.9) - 0.03 * np.sin(f) + 0.014 * np.sin(5 * f + 1) + 0.008 * np.sin(9 * f + 2)      # the opening: wide, heavy above, dragged down at the outer corner
    # the bed it lies in: raw, wet, uneven, closing over the edge of the ball all round
    F = np.linspace(0, 2 * np.pi, 19); S.path([at(f, 1.62, 0.0010) for f in F], 0.0070, k=0.006, mat='meat')
    S.path([at(f, 1.36 + 0.09 * np.sin(f * 3 + 1), 0.0006) for f in F], 0.0030 + 0.0009 * np.sin(np.arange(19) * 1.9), k=0.006, mat='meat')
    S.ell(EYE + V(0.0005, 0.0265, -0.0035), (0.019, 0.0065, 0.0085), k=0.010, mat='meat')
    # flesh and wax off the forehead slide down over the top of it and set there, one sheet with torn ends
    for x0, y0, f, a1, q in ((0.010, 0.192, 2.50, 1.05, 0.0030), (0.014, 0.252, 2.10, 0.80, 0.0034), (0.026, 0.199, 1.80, 1.00, 0.0038), (0.034, 0.258, 1.48, 0.66, 0.0038), (0.042, 0.197, 1.14, 0.92, 0.0036), (0.056, 0.244, 0.80, 0.84, 0.0034), (0.058, 0.180, 0.40, 1.12, 0.0028)):
        rim = at(f, 1.42, 0.0022); up = [on(x0 + (rim[0] - x0) * u, y0 + (rim[1] - y0) * u, w) for u, w in ((0, -0.0022), (0.4, 0.0), (0.75, 0.0006))]
        S.path([*up, rim, at(f, (1.42 + max(a1, lids(f) + 0.16)) / 2, 0.0012), at(f, max(a1, lids(f) + 0.16), -0.0004)], [q * 0.8, q * 0.85, q * 0.95, q * 1.1, q * 0.9, q * 0.5], k=0.0085)
    # below, the socket has let go: a stretched pouch, raw inside, hanging in strings
    G_ = np.linspace(-3.05, -0.10, 12); S.path([at(f, 1.13 + 0.07 * np.sin(f * 4), 0.0010) for f in G_], 0.0034 + 0.0009 * np.sin(np.arange(12) * 2.3), k=0.0055, mat='meat'); S.path([at(f, 1.34, 0.0026) for f in G_], 0.0052, k=0.007, mat='meat')
    for f, y1, q, m in ((-2.95, 0.118, 0.0036, 'wax'), (-2.50, 0.098, 0.0032, 'meat'), (-2.10, 0.106, 0.0040, 'wax'), (-1.10, 0.092, 0.0040, 'wax'), (-0.75, 0.084, 0.0034, 'meat'), (-0.35, 0.106, 0.0038, 'wax')):
        a = at(f, 1.12, 0.0022); o = at(f, 1.36, 0.0050); c = on(a[0] * 0.97 + 0.001, y1, 0.0016); c[2] = max(c[2], o[2] - 0.020); S.path([a, o, (o + c) / 2 + V(0, 0, 0.0026), c], [q * 0.8, q * 1.15, q * 0.75, q * 0.95], k=0.0060, mat=m); S.ell(c, (q * 1.1, q * 1.6, q * 1.1), k=0.005, mat=m)
    # and the eye itself is running over the edge
    for f, a0, y1, q in ((-1.85, 0.74, 0.092, 0.0035), (-1.38, 0.86, 0.108, 0.0026)):
        o = at(f, 1.22, 0.0072); c = on_front(o[0] + 0.001, y1, 0.0010); m = on_front(o[0], (o[1] + y1) / 2, 0.0012); m[2] = max(m[2], (o[2] + c[2]) / 2); S.path([at(f, a0, -0.0018), at(f, 1.04, 0.0034), o, m, c], [q * 1.2, q * 1.15, q, q * 0.68, q], k=0.0045, mat='goo'); S.ell(c, (q * 1.2, q * 1.7, q * 1.2), k=0.004, mat='goo')
    S.ell((-0.017, 0.146, 0.077), (0.0075, 0.0105, 0.008), k=0.006)      # no gap between the sealed eye and the bridge of the nose
    # what is left of the lids: a raw, swollen edge that lies on the ball all the way round
    F = np.arange(56) / 56 * 2 * np.pi; edge = lids(F); q = 0.0012 + 0.0003 * np.sin(F * 3 + 0.7) + 0.0002 * np.sin(F * 7) + 0.0004 * np.sin(F).clip(0)
    for off, r0, k in ((0.17, 0.0015, 0.006), (0.34, 0.0016, 0.015)): S.path([at(f, a + off, 0.0002) for f, a in zip([*F, F[0]], [*edge, edge[0]])], [*(q * 1.2 + r0), q[0] * 1.2 + r0], k=k, mat='lid', smooth=1)
    S.path([at(f, a + 0.045, 0.0004) for f, a in zip([*F, F[0]], [*edge, edge[0]])], [*q, q[0]], mat='rim', smooth=1)
    # the nose: a pear-shaped hole in the bone, black inside, with what is left of the partition standing in it
    for s in (1, -1): S.path([(0.0052 * s, 0.137, 0.088), (0.0090 * s, 0.122, 0.086), (0.0098 * s, 0.111, 0.084)], [0.0042, 0.0074, 0.0082], k=0.003, op='cut'); S.path([(0.006 * s, 0.128, 0.074), (0.0085 * s, 0.114, 0.070)], [0.0070, 0.0092], k=0.004, op='cut')
    S.path([(0.0004, 0.140, 0.086), (0.0016, 0.124, 0.083), (0.0006, 0.106, 0.081)], [0.0018, 0.0010, 0.0022], k=0.003, mat='bone')
    NOSE[:] = [V(0, 0.119, 0.0)]
    S.ell(on(0.0130, 0.187, -0.0030) + V(0.0085, -0.001, -0.001), (0.0085, 0.0090, 0.0050), k=0.004, mat='bone')      # closes a nerve hole that would show the empty inside
    # the bone drips too: brow, rim, cheekbone, the edge of the nose
    for x, y0, L, q in ((0.062, 0.176, 0.034, 0.0036), (0.066, 0.150, 0.052, 0.0042), (0.060, 0.128, 0.050, 0.0046), (0.052, 0.120, 0.034, 0.0040), (0.043, 0.112, 0.026, 0.0034), (0.069, 0.132, 0.066, 0.0040), (0.015, 0.128, 0.026, 0.0028), (-0.013, 0.130, 0.022, 0.0026), (0.006, 0.146, 0.018, 0.0024), (-0.060, 0.120, 0.038, 0.0038)):
        a = on(x, y0, -0.001); S.path([a, a + V(0.0005, -L * 0.35, 0.0022), a + V(0, -L * 0.7, 0.0008), a + V(0, -L, -0.001)], [q * 1.5, q * 0.95, q * 0.62, q * 0.9], k=0.009, mat='bone'); S.ell(a + V(0, -L, -0.001), (q * 1.05, q * 1.5, q * 1.05), k=0.004, mat='bone')

def sag(h):
    """How far the ball has slumped (in radii) at height h (-1 bottom .. 1 top)."""
    return 0.26 * np.clip(0.35 - h, 0, 2) ** 1.6

def depth(P, prims=None):
    """The surface so far, sampled at a few points (same blending as Grid)."""
    P = np.atleast_2d(np.asarray(P, np.float32)); D = np.full(len(P), 0.08, np.float32)
    for p in S.prims if prims is None else prims:
        lo, hi = p.bounds(p.k + 0.012); i = np.nonzero(((P > lo) & (P < hi)).all(1))[0]
        if not len(i): continue
        d = p.dist(P[i, 0], P[i, 1], P[i, 2]); k = max(p.k, 1e-5)
        if p.op == 'add': h = np.maximum(k - np.abs(D[i] - d), 0) / k; D[i] = np.minimum(D[i], d) - h * h * k * 0.25
        else: h = np.maximum(k - np.abs(D[i] + d), 0) / k; D[i] = np.maximum(D[i], -d) + h * h * k * 0.25
    return D

def on_front(x, y, out=0.0):
    """The point of the face straight ahead of (x, y), head-local, pushed `out` in front of the skin."""
    z = np.linspace(0.14, -0.03, 171); d = depth(np.stack([np.full_like(z, x), np.full_like(z, y), z], 1) + S.o); i = int(np.argmax(d < 0))
    return V(x, y, (z[i] if d[i] < 0 else 0.0) + out)

def face_run(x, y0, L, r, drift=0.0, bulb=1.5):
    """Wax that ran down the face and set: wide and flat where it starts, a heavy bead at the end."""
    n = max(4, int(L / 0.011)); P = [on_front(x + drift * (i / n) + 0.0012 * np.sin(i * 1.7 + x * 300), y0 - L * i / n, -r * 0.25) for i in range(n + 1)]
    for i in range(1, n + 1):                                       # it bridges small hollows instead of diving into them
        P[i][2] = max(P[i][2], P[i - 1][2] - 0.0065)
    t = np.linspace(0, 1, n + 1); S.path(P, r * (0.75 + 0.3 * np.sin(t * 9 + x * 200) * 0.4 + 0.15 * t), k=0.011); S.ell(P[-1] + V(0, 0.001, 0.0006), (r * bulb * 0.95, r * bulb * 1.45, r * bulb * 0.9), k=0.012)

def teeth(up):
    """Human teeth, too long because the gums have gone; crooked, some broken or missing."""
    for k in range(-6, 6):
        t = (k + 0.5) / 6; a = t * 1.2
        if (up > 0 and k in (3,)) or (up < 0 and k in (-4, 1)): continue
        w = 0.0031 if abs(k + 0.5) < 1 else 0.0025 if abs(k + 0.5) < 3 else 0.0030
        L = (0.0185 if up > 0 else 0.0145) * (1 - 0.3 * abs(t)) * U(0.72, 1.15)
        if up > 0 and abs(k + 0.5) == 2.5: L *= 1.25                # the canines
        if (up, k) in ((1, -1), (-1, -2)): L *= 0.55                 # broken
        x = np.sin(a) * 0.0285; z = 0.0525 + np.cos(a) * (0.0335 if up > 0 else 0.026)
        y0 = 0.0755 if up > 0 else -0.0095; tilt = U(-0.12, 0.12)
        S.ell((x + tilt * 0.004, y0 - up * L * 0.42, z), (w, L * 0.62, 0.0036), rot=(U(-0.12, 0.12), a, tilt), k=0.0012, mat='tooth')
        S.ell((x + tilt * 0.001, y0 + up * 0.0022, z), (w * 1.6, 0.0068 + 0.0016 * abs(np.sin(k * 2.3)), 0.0062), rot=(0, a, 0), k=0.0035, mat='gum')      # its socket of gum

# ================================================================== BODY
def torso():
    # --- pelvis: a bare basin
    S.at(HIPS, 'hips')
    S.ell((0, 0.0, -0.015), (0.1, 0.085, 0.066), k=0.03); S.ell((0, -0.06, -0.005), (0.06, 0.06, 0.055), k=0.03)
    for s in (1, -1):
        S.path([(0.03 * s, 0.1, -0.075), (0.095 * s, 0.115, -0.04), (0.128 * s, 0.075, 0.03), (0.105 * s, 0.02, 0.066)], [0.013, 0.0165, 0.0165, 0.011], k=0.022)
        S.ell((0.06 * s, 0.045, 0.066), (0.045, 0.05, 0.035), k=0.02, op='cut')
        S.ell((0.055 * s, -0.045, -0.055), (0.05, 0.06, 0.04), k=0.03)
    wound((-0.10, 0.06, 0.04), (0.045, 0.05, 0.05), 0.0060, 0.55)              # hip bone
    # --- trunk
    S.at(CHEST, 'chest')
    wound((0.115, 0.735, 0.070), (0.075, 0.055, 0.060), 0.0065)               # torn chest muscle
    wound((-0.105, 0.53, 0.060), (0.070, 0.085, 0.070), 0.0050, 0.75)         # flayed ribs
    wound((-0.205, 0.80, 0.030), (0.050, 0.060, 0.050), 0.0065)               # shoulder
    wound((0.120, 0.50, -0.040), (0.060, 0.080, 0.070), 0.0055, 0.6)
    wound((0.095, 0.68, -0.125), (0.060, 0.080, 0.045), 0.0060, 0.55)         # shoulder blade
    wound((-0.050, 0.45, -0.110), (0.060, 0.090, 0.050), 0.0060)
    wound((0.0, 0.25, 0.010), (0.100, 0.135, 0.070), 0.0010)                  # what is left in the belly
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
        S.path([(0.012 * s, 0.835, 0.066), (0.075 * s, 0.852, 0.08), (0.15 * s, 0.868, 0.05), (0.225 * s, 0.862, 0.006)], [0.0145, 0.0095, 0.0095, 0.016], k=0.024)      # collarbone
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
    for (x, y, z, dx, dz, L, r) in ((0.165, 0.885, -0.045, 0.3, -0.25, 0.095, 0.0165), (0.205, 0.87, -0.015, 0.55, -0.05, 0.06, 0.0135), (-0.17, 0.89, -0.05, -0.25, -0.3, 0.09, 0.0180),
                                  (-0.12, 0.885, -0.085, -0.15, -0.55, 0.075, 0.014), (0.075, 0.875, -0.115, 0.15, -0.7, 0.13, 0.017), (-0.045, 0.845, -0.14, -0.1, -0.75, 0.135, 0.0165), (0.11, 0.80, -0.13, 0.45, -0.75, 0.115, 0.015)):
        d = V(dx, 1, dz); d /= np.linalg.norm(d); candle('chest', (x, y, z), V(x, y, z) + d * L, r, wick=0.026)
    # --- neck: cords, windpipe, bones down the back
    S.at(NECK, 'neck')
    wound((-0.030, 0.15, 0.022), (0.026, 0.060, 0.034), 0.0035); wound((0.045, -0.01, 0.030), (0.036, 0.034, 0.034), 0.0040)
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
        if s > 0: wound((0.010, -0.36, 0.020), (0.036, 0.125, 0.034), 0.0050)
        else: wound((-0.010, -0.60, 0.008), (0.034, 0.075, 0.040), 0.0040, 0.5); wound((0, -0.22, -0.02), (0.034, 0.06, 0.03), 0.0045)
        S.path([(0, 0.0, 0), (0.004 * s, -0.3, 0), (0, -0.6, 0), (0, -UPPER, 0)], [0.03, 0.0195, 0.0145, 0.021], k=0.025)
        S.ell((0.01 * s, -0.06, 0.0), (0.034, 0.115, 0.039), k=0.04)                                # withered shoulder
        S.path([(0.0, -0.13, 0.017), (0.002 * s, -0.32, 0.027), (0, -0.52, 0.018), (0.004 * s, -0.7, 0.014)], [0.012, 0.0215, 0.011, 0.005], k=0.018)
        S.path([(0.006 * s, -0.1, -0.017), (0.008 * s, -0.3, -0.025), (0.002 * s, -0.55, -0.018), (0, -0.71, -0.02)], [0.013, 0.0195, 0.009, 0.006], k=0.018)
        S.path([(0.03 * s, -0.09, 0.005), (0.022 * s, -0.25, 0.006)], [0.012, 0.006], k=0.02)
        S.path([(0.009, -UPPER + 0.09, 0), (0.021, -UPPER + 0.012, 0)], [0.008, 0.0185], k=0.022); S.path([(-0.009, -UPPER + 0.08, 0), (-0.0235, -UPPER + 0.01, 0)], [0.008, 0.019], k=0.022)
        S.path([(0.031 * s, -0.17, 0.016), (0.027 * s, -0.30, 0.022), (0.021 * s, -0.45, 0.017)], [0.003, 0.0085, 0.003], k=0.016, op='cut')      # the hollow where the muscle was
        S.at(pos('forearm_' + n), 'forearm_' + n)
        if s > 0: wound((0.0, -0.02, -0.024), (0.040, 0.050, 0.030), 0.0040, 0.6); wound((0.0, -0.50, 0.010), (0.034, 0.080, 0.028), 0.0024, 0.6)
        else: wound((0.0, -0.22, 0.008), (0.044, 0.170, 0.034), 0.0042, 0.62)
        S.path([(0, 0.02, -0.012), (0, 0.0, -0.034), (0, -0.05, -0.022)], [0.016, 0.0205, 0.012], k=0.012)      # elbow point
        S.path([(0.014, 0.0, 0.0), (0.021, -0.3, 0.004), (0.02, -0.52, 0.004), (0.014, -FORE + 0.01, 0.0)], [0.015, 0.0115, 0.0105, 0.0135], k=0.008)     # two bare bones with
        S.path([(-0.014, 0.0, -0.006), (-0.021, -0.3, -0.006), (-0.02, -0.52, -0.004), (-0.014, -FORE + 0.01, -0.002)], [0.015, 0.0105, 0.0095, 0.0125], k=0.008)   # daylight between them
        S.path([(0.012, -0.02, 0.012), (0.014, -0.13, 0.014), (0.012, -0.3, 0.009)], [0.012, 0.0205, 0.005], k=0.014)
        S.path([(-0.013, -0.02, 0.004), (-0.017, -0.12, 0.004), (-0.014, -0.28, 0.0)], [0.012, 0.019, 0.005], k=0.014)
        S.path([(0.006, -0.2, 0.013), (0.008, -0.45, 0.012), (0.004, -FORE, 0.011)], [0.005, 0.0038, 0.004], k=0.006)       # tendons
        S.path([(-0.006, -0.2, -0.014), (-0.004, -0.5, -0.013), (0, -FORE, -0.011)], [0.005, 0.0038, 0.004], k=0.006)
        for i in range(4):                                                                          # torn sleeves: loose strings off the elbow and forearm
            y = -U(0.0, 0.45); x = U(-0.02, 0.02); z = -0.02 - U(0, 0.01); L = U(0.12, 0.33); r = U(0.0075, 0.0125)
            S.path([(x, y, z), (x * 1.3, y - L * 0.3, z - 0.014), (x * 1.4, y - L, z - 0.017)], [r * 1.9, r * 0.8, r * 0.8], k=0.012); S.ball((x * 1.4, y - L, z - 0.017), r * 1.35, k=0.004)
        for bone, top, ln, cnt in (('upperArm_', -0.1, UPPER - 0.16, 6), ('forearm_', -0.05, FORE - 0.16, 6)):       # icicles on the underside: they point down once the arm is raised
            S.at(pos(bone + n), bone + n)
            for i in range(cnt):
                y = top - ln * (i + U(0, 1)) / cnt; x = U(-0.014, 0.014); L = U(0.03, 0.08) if i % 3 else U(0.11, 0.17); r = U(0.0060, 0.0105)
                e = (x * 1.25, y - L * 0.95, -0.030 - L * 0.30); S.path([(x, y + 0.035, -0.010), (x * 1.05, y, -0.022), (x * 1.15, y - L * 0.45, -0.029 - L * 0.16), e], [r * 1.7, r * 1.45, r * 0.72, r * 0.8], k=0.02); S.ell(e, (r * 1.15, r * 1.7, r * 1.15), k=0.006)
        hand(s, n)

def hand(s, n):
    S.at(pos('hand_' + n), 'hand_' + n)
    if s < 0: wound((0.0, -0.095, -0.013), (0.034, 0.046, 0.014), 0.0016, 0.7)                     # knuckles through the skin
    else: wound((0.004, -0.060, -0.013), (0.022, 0.034, 0.014), 0.0016); wound((0.036, -0.21, 0.0), (0.020, 0.045, 0.030), 0.0014, 0.75)
    S.path([(0, 0.02, 0), (0, -0.03, 0)], [0.017, 0.018], k=0.014)
    S.ball((0.021, 0.004, -0.003), 0.0105, k=0.010); S.ball((-0.021, 0.004, -0.003), 0.0105, k=0.010)
    S.ell((0, -0.075, 0.004), (0.033, 0.058, 0.0105), k=0.014)
    S.ell((-0.017 * s, -0.052, 0.0105), (0.0125, 0.028, 0.0085), k=0.012); S.ell((0.020 * s, -0.062, 0.0095), (0.0090, 0.036, 0.0070), k=0.012)      # the pads
    S.path([(-0.020 * s, -0.086, 0.017), (0.002 * s, -0.078, 0.0165), (0.026 * s, -0.090, 0.015)], 0.0016, k=0.005, op='cut'); S.path([(-0.024 * s, -0.100, 0.015), (0.004 * s, -0.099, 0.0155), (0.026 * s, -0.106, 0.013)], 0.0014, k=0.005, op='cut')
    S.ell((0.003 * s, -0.074, 0.0205), (0.010, 0.026, 0.0075), k=0.016, op='cut')                                # hollow palm
    for f in range(4):
        x = (f - 1.5) * 0.0205 * s; ln = (0.92, 1.08, 1.12, 0.96)[f] if s > 0 else (0.96, 1.1, 1.05, 0.9)[f]
        kn = V(x * 1.32, -0.128 + abs(f - 1.4) * 0.006, -0.003)
        S.path([(x * 0.55, -0.01, -0.009), (x * 0.95, -0.075, -0.011), kn], [0.005, 0.0052, 0.0085], k=0.007)      # hand bones
        S.ball(kn + V(0, 0, -0.002), 0.0108, k=0.006)
        th = (-0.34, -0.12, 0.085, 0.27)[f] * s; a = (0.11, 0.17, 0.05, 0.14)[f if s > 0 else 3 - f]; j = kn; r = 0.0078
        for L, bend in ((0.112, U(0.18, 0.30)), (0.088, U(0.22, 0.36)), (0.062, U(0.08, 0.2))):
            d = V(np.sin(th) * np.cos(a), -np.cos(a) * np.cos(th), np.sin(a)); e = j + d * L * ln
            S.path([j, j + d * L * ln * 0.3 + V(0, 0, -0.0016), j + d * L * ln * 0.68 + V(0, 0, -0.0006), e], [r, r * 0.84, r * 0.76, r * 0.9], k=0.005)
            S.ell(e + V(0, 0.001, -0.0022), (r * 1.02, r * 1.35, r * 0.98), k=0.007); j = e; r *= 0.86; a += bend
        d = V(np.sin(th) * np.cos(a), -np.cos(a), np.sin(a)); d2 = V(np.sin(th) * np.cos(a + 0.5), -np.cos(a + 0.5), np.sin(a + 0.5))
        c = 0.35 if (s < 0 and f == 2) else 1.0                                                     # one claw is broken off
        S.path([j - d * 0.004, j + d * 0.022 * c, j + d * 0.022 * c + d2 * 0.026 * c], [0.0058, 0.0044, 0.0009 if c == 1 else 0.003], k=0.002, mat='nail')
    K = [V((f - 1.5) * 0.0205 * s * 1.32, -0.128 + abs(f - 1.4) * 0.006, -0.003) for f in range(4)]
    S.ell((0, -0.112, -0.003), (0.043, 0.022, 0.0090), k=0.012)
    for f in range(3): S.path([K[f] + V(0, -0.010, 0), (K[f] + K[f + 1]) / 2 + V(0, -0.002 - 0.006 * (f == 1), 0), K[f + 1] + V(0, -0.010, 0)], [0.0062, 0.0036, 0.0062], k=0.009)      # skin of wax between the fingers
    for f, L in ((0, 0.10), (2, 0.15), (3, 0.075)): S.path([(K[f][0] * 0.5, -0.02, -0.013), K[f] + V(0, 0.01, -0.012), K[f] + V(np.sin((-0.34, -0.12, 0.085, 0.27)[f] * s) * L, -L, -0.0075 + L * 0.14)], [0.0058, 0.0044, 0.0030], k=0.008)      # runs down the back of it
    # thumb
    j = V(-0.03 * s, -0.045, 0.008); S.path([(-0.012 * s, -0.012, 0.004), j], [0.012, 0.0115], k=0.012); th = -0.62 * s; a = 0.3
    for L, bend, r in ((0.075, 0.3, 0.0092), (0.06, 0.3, 0.0078)):
        d = V(np.sin(th) * np.cos(a), -np.cos(a) * np.cos(th), np.sin(a)); e = j + d * L; S.path([j, j + d * L * 0.5, e], [r, r * 0.82, r * 0.92], k=0.006); S.ball(e, r * 1.12, k=0.005); j = e; a += bend; th *= 0.6
    d = V(np.sin(th) * np.cos(a), -np.cos(a) * np.cos(th), np.sin(a)); S.path([j - d * 0.004, j + d * 0.02, j + d * 0.036 + V(0, 0, 0.006)], [0.006, 0.0045, 0.0009], k=0.002, mat='nail')
    for i in range(4):
        x = U(-0.02, 0.02); L = U(0.03, 0.055); S.path([(x, -0.06, -0.013), (x * 1.1, -0.06 - L * 0.5, -0.017), (x * 1.15, -0.06 - L, -0.018)], [0.0055, 0.0026, 0.0028], k=0.008); S.ball((x * 1.15, -0.06 - L, -0.018), 0.0042, k=0.003)

def legs():
    for s, n in ((1, 'P'), (-1, 'N')):
        S.at(pos('thigh_' + n), 'thigh_' + n)
        if s < 0: wound((0.0, -0.34, 0.030), (0.046, 0.140, 0.038), 0.0060)
        else: wound((0.020, -0.55, 0.010), (0.034, 0.085, 0.036), 0.0050); wound((0, -0.25, -0.04), (0.04, 0.08, 0.03), 0.0055)
        S.path([(0, 0.02, 0), (0, -0.2, 0), (0, -0.55, 0), (0, -THIGH, 0)], [0.044, 0.035, 0.026, 0.03], k=0.03)
        S.ball((0.034 * s, 0.0, -0.005), 0.028, k=0.025)                                            # the hip bone
        S.path([(0.004 * s, -0.04, 0.03), (0.008 * s, -0.27, 0.036), (0.002 * s, -0.55, 0.022), (0, -0.7, 0.028)], [0.02, 0.0285, 0.012, 0.008], k=0.024)
        S.path([(0.026 * s, -0.06, 0.008), (0.028 * s, -0.35, 0.01), (0.018 * s, -0.68, 0.012)], [0.014, 0.017, 0.007], k=0.016)
        S.path([(-0.022 * s, -0.04, -0.004), (-0.023 * s, -0.25, -0.002), (-0.018 * s, -0.68, 0.0)], [0.017, 0.015, 0.0075], k=0.016)
        S.path([(0.004 * s, -0.08, -0.03), (0.0, -0.35, -0.032), (0.014 * s, -0.72, -0.026)], [0.024, 0.023, 0.007], k=0.024)
        S.path([(0.012, -THIGH + 0.12, 0), (0.022, -THIGH + 0.014, -0.004)], [0.012, 0.02], k=0.024); S.path([(-0.012, -THIGH + 0.12, 0), (-0.022, -THIGH + 0.014, -0.004)], [0.012, 0.02], k=0.024)
        S.at(pos('shin_' + n), 'shin_' + n)
        if s > 0: wound((0.0, -0.24, 0.020), (0.032, 0.140, 0.026), 0.0042, 0.66)                   # shin bone
        else: wound((0.0, 0.0, 0.040), (0.034, 0.040, 0.024), 0.0036, 0.68); wound((0.006, -0.24, -0.034), (0.030, 0.085, 0.028), 0.0050)
        S.ell((0, 0.004, 0.036), (0.0195, 0.027, 0.012), k=0.018); S.ell((0, -0.004, -0.012), (0.036, 0.040, 0.030), k=0.03)                                    # kneecap, and the joint filled in behind it
        S.path([(0, 0.01, -0.004), (0, -0.05, 0.0), (0, -0.4, 0.0), (0, -SHIN + 0.05, -0.006)], [0.03, 0.027, 0.0165, 0.017], k=0.018)
        S.path([(0, -0.045, 0.03), (0.002 * s, -0.25, 0.021), (0.002 * s, -SHIN + 0.09, 0.012)], [0.011, 0.0085, 0.008], k=0.009)      # shin bone, right under the skin
        S.path([(0.012 * s, -0.03, -0.024), (0.010 * s, -0.17, -0.034), (0.002, -0.36, -0.022), (0, -SHIN + 0.07, -0.03)], [0.012, 0.022, 0.008, 0.006], k=0.014)
        S.path([(-0.012 * s, -0.03, -0.022), (-0.013 * s, -0.2, -0.026), (0, -0.4, -0.018)], [0.011, 0.018, 0.006], k=0.014)
        S.path([(0.004 * s, -0.42, -0.02), (0.002, -SHIN + 0.11, -0.026), (0, -SHIN + 0.045, -0.042)], [0.006, 0.0080, 0.0135], k=0.013)      # heel cord
        for q in (1, -1): S.ball((0.0215 * q, -SHIN + ANKLE + 0.012 + 0.004 * q * s, -0.004), 0.0135, k=0.014)                # ankles
        S.bone = 'foot_' + n                                                                                             # everything below turns on the ankle and stands flat
        S.ball((0, -SHIN + ANKLE, -0.002), 0.024, k=0.014)
        S.path([(0, -SHIN + 0.05, -0.014), (0, -SHIN + 0.022, -0.031)], [0.020, 0.0172], k=0.024)         # heel
        S.path([(0, -SHIN + 0.058, 0.004), (0.003 * s, -SHIN + 0.044, 0.055), (0.004 * s, -SHIN + 0.022, 0.12)], [0.024, 0.0205, 0.015], k=0.02)      # high bony instep
        S.ell((0, -SHIN + 0.040, 0.022), (0.031, 0.026, 0.046), k=0.024)                                  # no gaps under the arch
        S.path([(-0.012 * s, -SHIN + 0.02, 0.0), (-0.016 * s, -SHIN + 0.026, 0.06), (-0.018 * s, -SHIN + 0.016, 0.13)], [0.014, 0.0095, 0.013], k=0.018)
        S.path([(0.014 * s, -SHIN + 0.016, -0.01), (0.021 * s, -SHIN + 0.013, 0.06), (0.024 * s, -SHIN + 0.013, 0.12)], [0.014, 0.0115, 0.0105], k=0.018)
        for f in range(5):                                                                          # long splayed toes; f = 0 is the big one
            q = (f - 2) * s; x = 0.0165 * q; zt = 0.15 - abs(f - 1.3) * 0.006 - (0.012 if f == 4 else 0); b = 1.3 if f == 0 else 1.0
            S.path([(x * 0.4, -SHIN + 0.062, 0.02), (x * 0.8, -SHIN + 0.047, 0.075), (x * 1.15, -SHIN + 0.0165 * min(b, 1.15), zt)], [0.0042, 0.0045, 0.0098 * b], k=0.008)     # cords over the instep
            L = 0.074 - f * 0.006 if s > 0 else 0.07 - abs(f - 1) * 0.006
            S.path([(x * 1.15, -SHIN + 0.0165, zt), (x * 1.38, -SHIN + 0.029, zt + L * 0.48), (x * 1.55, -SHIN + 0.0115, zt + L)], [0.0098 * b, 0.0074 * b, 0.0086 * b], k=0.006)
            S.ball((x * 1.38, -SHIN + 0.029, zt + L * 0.48), 0.0084 * b, k=0.006)
            S.path([(x * 1.55, -SHIN + 0.0155, zt + L), (x * 1.62, -SHIN + 0.0155, zt + L + 0.018), (x * 1.66, -SHIN + 0.0045, zt + L + 0.033)], [0.0064 * b, 0.0046 * b, 0.001], k=0.002, mat='nail')
        for i in range(10):                                                                         # the wax it stands in
            a = U(0, 6.28); S.ell((np.cos(a) * 0.032, -SHIN + 0.010, 0.047 + np.sin(a) * 0.062), (U(.018, .028), U(.0095, .0115), U(.022, .034)), k=0.026)
        S.bone = 'shin_' + n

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

def lost_skull(c, nrm, scale, bone, roll=0.0, k=0.009, out=0.070):
    """One of the others, down to the bone and half sunk in the wax."""
    S.at(c, bone); n = V(*nrm); n /= np.linalg.norm(n); r = np.cross(V(0, 1, 0), n); r /= np.linalg.norm(r); u = np.cross(n, r)
    r, u = r * np.cos(roll) + u * np.sin(roll), u * np.cos(roll) - r * np.sin(roll)
    q = np.linspace(0.20, -0.10, 151)[:, None]; hit = float(q[np.argmax(depth(S.o + n * q) < 0), 0]); S.o = (S.o + n * (hit + (out - 0.090) * scale)).astype(np.float32)      # sits on the surface, `out` of it showing
    S.vol(SKULL['whole'], SK_LO, SK_CELL, (0, 0, 0), scale, ((-0.084, -0.096, -0.03), (0.084, 0.134, 0.098)), R=np.stack([r, u, n], 1).astype(np.float32), k=k, mat='lost')
    vol = S.prims[-1]; dd = np.linspace(0.13, -0.05, 91)
    def face(a, b):                                                 # how far out the bone is at (a, b)
        w = S.o + (r * a + u * b)[None] * scale + n * (dd[:, None] * scale); h = vol.dist(*w.T.astype(np.float32)) < 0; return dd[np.argmax(h)] if h.any() else -0.02
    for x, y, L in ((-0.05, 0.10, 0.085), (0.035, 0.115, 0.105), (0.062, 0.06, 0.085), (-0.066, 0.05, 0.080)):       # wax has run over its forehead and cheeks
        q = 0.0085 * scale + 0.0014; P = [(r * x * 0.9 + u * (y + 0.035) + n * -0.035) * scale]; last = 0.0
        for m, s_ in enumerate(np.linspace(0, 1, 6)): b_ = y - L * s_; z_ = face(x * 1.03, b_); z_ = z_ if m == 0 else max(z_, last - 0.012); last = z_; P.append((r * x * (1 + 0.05 * s_) + u * b_ + n * z_) * scale + n * q * (0.35 + 0.15 * s_))
        S.path(P, [q * 2.0, q * 1.5, q * 1.15, q * 0.95, q * 0.8, q * 0.75, q * 0.8], k=0.010); S.ell(P[-1] - u * q * 0.4, (q * 1.05, q * 1.5, q * 1.0), k=0.005)

def others():
    pressed_face(CHEST + V(-0.085, 0.655, -0.118), (-0.35, 0.15, -1), 0.05, 'chest', roll=0.2)          # on its back
    pressed_face(CHEST + V(0.128, 0.795, 0.072), (0.55, 0.15, 1.0), 0.043, 'chest', roll=-0.3, glow=0.25)  # at the shoulder
    pressed_hand(CHEST + V(-0.115, 0.52, 0.055), (-0.85, 0, 0.6), 0.05, 'chest', roll=0.5)
    pressed_hand(CHEST + V(0.06, 0.55, -0.112), (0.3, 0, -1), 0.052, 'chest', roll=-0.4)
    pressed_hand(pos('thigh_P') + V(0.02, -0.2, 0.042), (0.4, 0, 1), 0.05, 'thigh_P', roll=0.3)

def lost():
    """The skulls lie on top of the cape and the apron."""
    lost_skull(CHEST + V(-0.105, 0.665, 0.0), (-0.40, 0.0, 1.0), 0.80, 'chest', roll=0.30, out=0.092)
    lost_skull(CHEST + V(0.085, 0.690, -0.05), (0.30, 0.15, -1.0), 0.92, 'chest', roll=-0.35)
    lost_skull(HIPS + V(0.028, 0.010, 0.0), (0.15, -0.05, 1.0), 0.76, 'hips', roll=-0.28)
    lost_skull(pos('thigh_N') + V(-0.022, -0.27, 0.012), (-0.70, 0, 0.8), 0.56, 'thigh_N', roll=0.25, k=0.007)

def skirt():
    """The apron it worked in, or what the wax made of it: torn runs hanging from the basin."""
    S.at(HIPS, 'hips')
    for i in range(42):
        a = i / 42 * 6.283 + U(-0.08, 0.08); x, z = np.sin(a) * 0.112, np.cos(a) * 0.068 + 0.002
        L = U(0.14, 0.45) * (1.35 if np.cos(a) > 0.3 else 1.2 if np.cos(a) < -0.4 else 0.85) * (0.5 if i % 4 == 0 else 1); r = U(0.0075, 0.0145); y0 = 0.05 + U(-0.02, 0.03)
        if abs(np.sin(a)) > 0.72: L = U(0.04, 0.1)                                                   # short at the sides: the thighs move there
        S.path([(x * 0.98, y0, z), (x * 1.1, y0 - L * 0.35, z * 1.3), (x * 1.13 + U(-.01, .01), y0 - L * 0.7, z * 1.42), (x * 1.12, y0 - L, z * 1.4)], [r * 1.5, r * 1.1, r * 0.7, r * 0.75], k=0.013)
        S.ball((x * 1.12, y0 - L, z * 1.4), r * 1.15, k=0.006)

def mantle():
    """Years of candle wax off the hunch and shoulders, set into a ragged cape. The spine is left bare."""
    S.at(CHEST, 'chest')
    for i in range(58):
        u = (i + 0.5) / 58 * 2 - 1 + U(-0.01, 0.01); au = abs(u); sg = 1 if u > 0 else -1
        if au < 0.13: continue
        a = au * 1.06                                                                                # 0 = down the spine; it stops short of the arms, so they swing free of it
        x0 = 0.262 * np.sin(a) * sg; z0 = -0.125 * np.cos(a) - 0.012 - 0.03 * (au < 0.7)
        y0 = 0.885 - 0.045 * au ** 2; L = U(0.16, 0.52) * (1.25 - 0.55 * au) * (0.45 if i % 5 == 0 else 1.55 if i % 9 == 4 else 1)
        if -0.52 < u < -0.2: L = min(L, U(0.1, 0.16))                                                # the face in its back looks out here
        r = U(0.0095, 0.0190); w = 1.0 + 0.05 * U(0, 1)
        P = [(x0 * 0.72, y0 + 0.008, z0 * 0.72), (x0 * 1.0, y0 - 0.055, z0 * 1.08), (x0 * w * 0.95, y0 - 0.055 - L * 0.45, z0 * 1.03 - 0.004), (x0 * w * 0.84, y0 - 0.055 - L, z0 * 0.90 - 0.006)]
        S.path(P, [r * 1.3, r * 1.15, r * 0.7, r * 0.42], k=0.012); S.ball(P[-1], r * 0.72, k=0.007)

def group(p): return 'arm' if p.bone.startswith(('upperArm', 'forearm', 'hand')) else 'leg' if p.bone.startswith(('thigh', 'shin', 'foot')) else 'rest'

def runs(fields, count):
    """Wax that ran down the finished body: pick a spot, follow the surface downward, hang free where it falls away."""
    ps = [p for p in S.prims if p.op == 'add' and p.kind != 'ell' and p.mat == 'wax']
    S.at((0, 0, 0), 'chest'); done = 0; tries = 0
    while done < count and tries < count * 30:
        tries += 1; q = ps[rng.integers(len(ps))]; a = q.a if q.kind == 'cap' else q.a[rng.integers(len(q.a))]
        if q.bone in ('cheek', 'jaw', 'head') or 'hand' in q.bone or 'foot' in q.bone or a[1] < 0.25: continue
        coarse = fields[group(q)]
        d = V(U(-1, 1), U(-0.2, 0.6), U(-1, 1)); p = a + d / np.linalg.norm(d) * 0.05
        for _ in range(8): p = p - coarse.normal(p[None])[0] * coarse.sample(p[None])[0]
        if abs(coarse.sample(p[None])[0]) > 0.004: continue
        P = [p.copy()]; L = U(0.07, 0.34); r = U(0.0036, 0.0090); free = 0; st = 0.014
        for _ in range(int(L / st)):
            p = p + V(U(-1, 1) * 0.0012, -st, U(-1, 1) * 0.0012); dd = coarse.sample(p[None])[0]
            if dd < 0.012: p = p - coarse.normal(p[None])[0] * (dd - r * 0.35)
            else: free += st
            P.append(p.copy())
            if free > 0.075: break
        if p[1] < 0.27: continue
        if group(q) != 'rest' and min(np.abs(fields[k].sample(np.array(P))).min() for k in ('arm', 'leg') if k != group(q)) < 0.012: continue      # not where the hand rests on the thigh
        R = np.linspace(r * 0.7, r * 0.85, len(P)); S.path(P, R, k=0.008, bone=q.bone, smooth=1); S.ball(P[-1], r * 1.35, k=0.006, bone=q.bone); done += 1

def big_head():
    n = len(S.prims), len(DARK), len(GLOW), len(FLAMES), len(CANDLE), len(ROT); head(); up = lambda p: HEAD + (p - HEAD) * HS
    for p in S.prims[n[0]:]:
        p.a = up(p.a).astype(np.float32); p.k *= HS
        if p.kind == 'cap': p.b = up(p.b).astype(np.float32); p.ra *= HS; p.rb *= HS
        elif p.kind == 'path': p.ra = (p.ra * HS).astype(np.float32)
        else: p.b = p.b * HS
    for L, i in ((DARK, n[1]), (GLOW, n[2]), (CANDLE, n[4])): L[i:] = [(up(p), r * HS, s) for p, r, s in L[i:]]
    ROT[n[5]:] = [(up(p), r * HS, d * HS, b) for p, r, d, b in ROT[n[5]:]]
    FLAMES[n[3]:] = [(b, q * HS) for b, q in FLAMES[n[3]:]]
    for y, r in ((0.27, 0.075), (0.18, 0.07), (0.1, 0.06)): DARK.append((NECK + V(0, y, 0.03), r, 0.8))      # the throat stays in the shadow of the jaw

def sculpt():
    torso(); arms(); legs(); others(); mantle(); skirt(); lost(); big_head()
    fields = {k: Grid((-0.4, -0.02, -0.3), (0.4, 2.62, 0.3), 0.007).run([p for p in S.prims if p.bone not in ('head', 'jaw', 'cheek') and group(p) == k]) for k in ('arm', 'leg', 'rest')}
    runs(fields, 150)

# ================================================================== MESH + PAINT
CUT = float(HEAD[1]) - 0.24                                         # the head is meshed finer above this plane, the hands below their wrists
def decay(P):
    """Rot, the same for sculpt and paint: how far the surface sinks, wound, halo, bare bone, torn edge, muscle fibre, small ulcers."""
    n = len(P); z = lambda: np.zeros(n, np.float32); sink, wd, halo, bone, edge = z(), z(), z(), z(), z()
    clean = np.ones(n, np.float32)                                      # the candles themselves stay clean wax
    for p, r_, s in CANDLE: clean = np.minimum(clean, sm(0.55, 1.0, np.linalg.norm(P - p, axis=1) / r_))
    fibre = noise_at(P, 0.0042, 53, 9.0).astype(np.float32); soft = 0.30 * noise_at(P, 0.016, 51).astype(np.float32); ragged = soft + 0.13 * noise_at(P, 0.0055, 52).astype(np.float32)
    for p, r_, depth, b in ROT:
        i = np.nonzero((np.abs(P[:, 1] - p[1]) < 2.1 * r_[1]) & (np.abs(P[:, 0] - p[0]) < 2.1 * r_[0]))[0]
        if not len(i): continue
        d = np.linalg.norm((P[i] - p) / r_, axis=1) + (ragged[i] if b >= 0 else 0.75 * soft[i]); c = clean[i]; m = sm(1.0, 0.86, d) * c; e = sm(1.24, 1.04, d) * sm(0.90, 1.0, d) * c
        bb = sm(b, b - 0.12, d) * c if b > 0 else 0 * d
        if b < 0: bb = 0 * d; m = m * sm(1.0, 0.90, d)
        sink[i] = np.maximum(sink[i], m * (depth + 0.0011 * fibre[i] * (1 - bb))) - e * 0.0016            # the skin curls up round the hole
        wd[i] = np.maximum(wd[i], m); edge[i] = np.maximum(edge[i], e); halo[i] = np.maximum(halo[i], (sm(1.75, 0.95, d) if b >= 0 else 0.75 * sm(1.22, 0.98, d)) * c); bone[i] = np.maximum(bone[i], bb)
    x = noise_at(P, 0.015, 54); zone = sm(-0.05, 0.45, noise_at(P, 0.11, 55)) * clean * (1 - wd)
    pox = (sm(0.62, 0.76, x) * zone).astype(np.float32); sink += pox * 0.0017 - (sm(0.42, 0.60, x) * zone * (1 - pox)) * 0.0008
    return sink, wd, halo, bone, edge, fibre, pox

def chunk(name):
    w = pos('hand_P')[1] - 0.0
    if name == 'body': g = Grid((-0.4, -0.02, -0.3), (0.4, CUT + 0.045, 0.32), 0.0028)
    elif name == 'head': g = Grid((-0.25, CUT - 0.045, -0.235), (0.25, HEAD[1] + 0.6, 0.23), 0.0013)
    else: c = pos(name); g = Grid((c[0] - 0.13, w - 0.52, -0.1), (c[0] + 0.13, w + 0.045, 0.28), 0.0016)
    # the arms hang close to the ribs, cape and thighs: below the shoulder they are kept apart by a thin slot, or the
    # wax would fuse and stretch into sheets when they move
    def apart(D, name_, top, bottom):
        A = Grid(g.lo, g.lo + (g.n - 1) * g.res, g.res); A.n = g.n; A.ax = g.ax; A.D = np.full(g.n, 0.08, np.float32); A = A.run([p for p in solid if group(p) == name_ and not (p.bone.startswith('hand') and p.bounds(0)[1][1] < w)]).D
        k = 0.035; h = np.maximum(k - np.abs(D - A), 0) / k; m = np.minimum(D, A); j = m - h * h * k * 0.25
        return j + (np.maximum(m, 0.004 - np.abs(D - A) * 0.5) - j) * sm(top, bottom, g.ax[1][None, :, None])
    solid = [p for p in S.prims if p.mat not in PARTS]                                      # those are added as clean meshes
    late = [p for p in solid if p.late]; solid = [p for p in solid if not p.late]
    if name == 'head': g.run(solid)
    elif name != 'body': g.run([p for p in solid if group(p) == 'arm'])                            # the hands hang against the thighs: never mix them
    else:
        g.run([p for p in solid if group(p) == 'rest'])
        g.D = apart(g.D, 'leg', HIPS[1] - 0.09, HIPS[1] - 0.16); g.D = apart(g.D, 'arm', pos('upperArm_P')[1] - 0.045, pos('upperArm_P')[1] - 0.12)
    amp = 0.55 if name in ('head', 'hand_P', 'hand_N') else 1.0                                    # hand-made unevenness
    g.D += noise(g.ax, 0.05, 1, 2.0) * 0.0024 * amp + noise(g.ax, 0.017, 2, 1.8) * 0.0011 * amp + noise(g.ax, 0.0065, 3, 2.2) * 0.00042
    deep = np.abs(g.D) < 0.0095
    for p, r_, _, b in ROT:
        if b < 0: i0, i1 = (np.clip(((p + q * 1.5 * r_ - g.lo) / g.res).astype(int), 0, g.n) for q in (-1, 1)); deep[tuple(slice(a, c) for a, c in zip(i0, i1))] |= True
    near = np.nonzero(deep); pts = np.stack([g.ax[a][near[a]] for a in range(3)], 1)
    for q in np.array_split(np.arange(len(pts)), max(1, len(pts) // 400000)): g.D[near[0][q], near[1][q], near[2][q]] += decay(pts[q])[0]
    if name == 'head': g.run(late)
    if name == 'body': g.D = np.maximum(g.D, 0.001 - g.ax[1][None, :, None])                       # flat soles: nothing below the floor
    v, f = g.mesh(); arm = np.abs(v[:, 0]) > pos('hand_P')[0] - 0.075; y = v[:, 1]                  # each piece keeps its side of the cut
    keep = (y < CUT + 0.003) & ~(arm & (y < w - 0.003)) if name == 'body' else y > CUT - 0.003 if name == 'head' else y < w + 0.003
    from scipy.sparse import coo_matrix; from scipy.sparse.csgraph import connected_components
    lab = connected_components(coo_matrix((np.ones(len(f) * 2), (f[:, :2].T.ravel(), f[:, 1:].T.ravel())), shape=(len(v), len(v))), directed=False)[1]; top = np.full(lab.max() + 1, -9.0); np.maximum.at(top, lab, v[:, 1])
    keep &= (np.bincount(lab)[lab] > 260) | ((top[lab] > CUT) & (name == 'body'))                       # nothing floats; but drips cut through at the neck keep their ends
    f = f[keep[f].all(1)]; used = np.unique(f); idx = np.zeros(len(v), np.int32); idx[used] = np.arange(len(used)); f = idx[f]; v = v[used]
    np.save(f'{TMP}/{name}.npy', g.D); return name, v, f, (g.lo, g.res, g.n, g.ax)

def field(name, head):
    g = Grid.__new__(Grid); g.lo, g.res, g.n, g.ax = head; g.D = np.load(f'{TMP}/{name}.npy', mmap_mode='r'); return g

def texels(job):
    """Colour, surface and world normal of the points of one map tile: slide each onto the sculpt, then look at it there."""
    name, head, P, n0 = job
    if name in CHUNKS:
        g = field(name, head); Q = P.copy()
        for _ in range(5): Q -= g.normal(Q) * np.clip(g.sample(Q), -0.004, 0.004)[:, None]
        far = np.linalg.norm(Q - P, axis=1) > 0.012; Q[far] = P[far]
        n = g.normal(Q, g.res * 1.1); n[far] = n0[far]
        for cell, amt in ((0.0011, 0.05), (0.0034, 0.075)):                                         # pores and fine creases, too small for the sculpt
            e = cell * 0.4; b = np.stack([noise_at(Q + V(*(e * (k == a) for k in range(3))), cell, 41) - noise_at(Q - V(*(e * (k == a) for k in range(3))), cell, 41) for a in range(3)], 1); n -= amt * (b - n * (b * n).sum(1, keepdims=True))
        out = paint(g, Q)
    else:                                                                                           # the eye and the wicks are baked from finer copies of themselves
        from scipy.spatial import cKDTree
        k, v, f, _ = next(e for e in extras(True) if e[0] == name); a, b, c = v[f[:, 0]], v[f[:, 1]], v[f[:, 2]]; fn = np.cross(b - a, c - a); vn = np.zeros_like(v)
        for q in range(3): np.add.at(vn, f[:, q], fn)
        d, i = cKDTree(v).query(P, k=4); w = 1 / (d + 1e-6); w = (w / w.sum(1, keepdims=True))[..., None]; Q = (v[i] * w).sum(1).astype(np.float32); n = (vn[i] / (np.linalg.norm(vn[i], axis=2, keepdims=True) + 1e-12) * w).sum(1)
        part = [p for p in S.prims if p.mat == name.rstrip('0123456789')][int(name.lstrip('abcdefghijklmnopqrstuvwxyz') or 0)]
        n *= np.sign((n * n0).sum(1).mean()); out = paint(field('head' if part.bone in ('head', 'jaw', 'cheek') else 'body', head), Q, part)
    return n / (np.linalg.norm(n, axis=1, keepdims=True) + 1e-9), *out

def tube(P, r, sides):
    """Open-bottomed tube along P with a pointed end."""
    P = np.asarray(P, np.float32); n = len(P); v, f = [], []
    for i in range(n):
        d = P[min(i + 1, n - 1)] - P[max(i - 1, 0)]; d = d / np.linalg.norm(d); a = np.cross(d, V(0.3, 0.1, 1)); a /= np.linalg.norm(a); b = np.cross(d, a)
        v += [P[i] + (a * np.cos(t) + b * np.sin(t)) * r[i] for t in np.arange(sides) / sides * 2 * np.pi]
        if i: f += [t for j in range(sides) for q, w in [((i - 1) * sides, i * sides)] for t in ((q + j, q + (j + 1) % sides, w + j), (q + (j + 1) % sides, w + (j + 1) % sides, w + j))]
    v.append(P[-1] + (P[-1] - P[-2]) / np.linalg.norm(P[-1] - P[-2]) * r[-1]); f += [((n - 1) * sides + j, (n - 1) * sides + (j + 1) % sides, len(v) - 1) for j in range(sides)]
    return np.array(v, np.float32), np.array(f, np.int32)

def eyeball(rings, sides):
    """The front of the bare eye, with the cornea standing a little proud. Poles along the way it looks."""
    c = HEAD + (EYE + BALL) * HS; look = LOOK / np.linalg.norm(LOOK); a = np.cross(V(0, 1, 0), look); a /= np.linalg.norm(a); b = np.cross(look, a); v = [c + look * EYE_R * HS * 1.075]; f = []
    for i in range(1, rings + 1):
        t = i / rings * 1.75; R = EYE_R * HS * (1 + 0.075 * np.exp(-(t / 0.42) ** 4))
        v += [c + (look * np.cos(t) + (a * np.cos(q) + b * np.sin(q)) * np.sin(t)) * R for q in np.arange(sides) / sides * 2 * np.pi]
        for j in range(sides):
            k = (j + 1) % sides; w = 1 + (i - 1) * sides
            f += [(0, w + j, w + k)] if i == 1 else [(w - sides + j, w + j, w + k), (w - sides + j, w + k, w - sides + k)]
    v = np.array(v, np.float32); v[:, 1] -= sag((v[:, 1] - c[1]) / (EYE_R * HS)) * EYE_R * HS; return v, np.array(f, np.int32)
LOOK = V(-0.1, -0.06, 1)                                            # it looks slightly down, at you

def grid_faces(rows, cols, closed=False):
    """Quads of a tube of `rows` rings with `cols` points each, as triangles."""
    f = []
    for i in range(rows if closed else rows - 1):
        w, u = i * cols, (i + 1) % rows * cols
        for j in range(cols): k = (j + 1) % cols; f += [(w + j, w + k, u + j), (w + k, u + k, u + j)]
    return np.array(f, np.int32)

def cup(p, seed, rings, sides):
    """The upper half of a candle: worn shaft, soft uneven lip, and the hollow the flame has melted."""
    from scipy.interpolate import PchipInterpolator
    a, b = p.a[0], p.a[-1]; r = float(p.ra[0]); L = np.linalg.norm(b - a); d = (b - a) / L; x = np.cross(d, V(0.3, 0.1, 1)); x /= np.linalg.norm(x); y = np.cross(d, x); s = np.random.default_rng(seed).uniform(0, 6.28, 6)
    prof = np.array([(L - 2.0 * r, 0.80), (L - 1.95 * r, 0.99), (L - 1.7 * r, 1.06), (L - 1.3 * r, 1.075), (L - 0.8 * r, 1.05), (L - 0.22 * r, 1.12), (L + 0.02 * r, 1.08), (L + 0.12 * r, 0.96), (L + 0.03 * r, 0.83), (L - 0.22 * r, 0.71), (L - 0.40 * r, 0.42), (L - 0.44 * r, 0.02)])
    u = np.linspace(0, 1, len(prof)); g = PchipInterpolator(u, prof)(np.linspace(0, 1, rings)); f = np.arange(sides) / sides * 2 * np.pi; v = []
    for h, q in g:
        lip = sm(L - 1.0 * r, L, h) * min(1, q / 0.7); low = sm(L - 0.8 * r, L - 1.7 * r, h); wob = 1 + 0.035 * np.sin(2 * f + s[0]) + 0.022 * np.sin(5 * f + s[1] + h / r * 0.5) + 0.03 * np.sin(f + s[2] + h / r * 0.8)
        hh = h + lip * r * (0.17 * np.sin(f + s[3]) + 0.08 * np.sin(2 * f + s[4]) + 0.045 * np.sin(5 * f + s[5])) + low * r * (0.42 * np.sin(3 * f + s[1]) + 0.30 * np.sin(5 * f + s[3]) + 0.25 * np.sin(2 * f + s[5]))      # below, what spilt over has set in tongues
        v.append(a + d * hh[:, None] + (x * np.cos(f)[:, None] + y * np.sin(f)[:, None]) * (q * r * wob)[:, None])
    return np.vstack(v).astype(np.float32), grid_faces(rings, sides)

def tooth(p, rings, sides):
    """One tooth: narrow at the gum, broad and flattened toward a worn edge."""
    up = 1 if p.bone == 'head' else -1; h = np.linspace(-1, 1, rings); f = np.arange(sides) / sides * 2 * np.pi; sharp = p.b[1] > 0.0135 * HS                       # h: -1 root .. 1 biting edge
    w = np.interp(h, [-1, -0.4, 0.2, 0.62, 0.88, 1], [0.70, 0.86, 1.0, 1.06, 1.0 if not sharp else 0.66, 0.84 if not sharp else 0.14]); z = np.interp(h, [-1, -0.2, 0.4, 0.88, 1], [0.8, 1.0, 0.86, 0.56, 0.36])
    c, s = np.cos(f), np.sin(f); c, s = np.sign(c) * np.abs(c) ** 0.8, np.sign(s) * np.abs(s) ** 0.8; v = np.stack([np.outer(w, c), np.repeat(-up * h[:, None], sides, 1), np.outer(z, s)], 2)
    v[:, :, 1] += -up * 0.10 * np.outer(sm(0.6, 1, h), np.sin(f * 1 + p.a[0] * 900)); v = v.reshape(-1, 3); tip = v[-sides:].mean(0) + (0, -up * 0.03, 0); k = (rings - 1) * sides
    return ((np.vstack([v, tip]) * p.b) @ p.R.T + p.a).astype(np.float32), np.vstack([grid_faces(rings, sides), [(k + q, k + (q + 1) % sides, k + sides) for q in range(sides)]]).astype(np.int32)

def lid(p, step, sides):
    """The raw edge round the eye: a closed tube."""
    P, r = p.a[:-1][::step], p.ra[:-1][::step]; m = len(P); c = P.mean(0); T = np.roll(P, -1, 0) - np.roll(P, 1, 0); T /= np.linalg.norm(T, axis=1, keepdims=True); a = np.cross(T, LOOK / np.linalg.norm(LOOK)); a /= np.linalg.norm(a, axis=1, keepdims=True); b = np.cross(T, a)
    f = np.arange(sides) / sides * 2 * np.pi; return (P[:, None] + (a[:, None] * np.cos(f)[:, None] + b[:, None] * np.sin(f)[:, None]) * r[:, None, None]).reshape(-1, 3).astype(np.float32), grid_faces(m, sides, True)

def outward(v, f):
    """Triangles wound so that they face out."""
    a, b, c = v[f[:, 0]], v[f[:, 1]], v[f[:, 2]]; return v, f if np.einsum('ij,ij->', a - v.mean(0), np.cross(b - a, c - a)) > 0 else f[:, ::-1]

_mesh = {}
def skull_mesh(p, fine):
    """A victim's skull as its own mesh: the shape the wax grid is too coarse for."""
    if 0 not in _mesh:
        from skimage.measure import marching_cubes; import fast_simplification
        lo, hi = (np.clip(((c - SK_LO) / SK_CELL).astype(int), 0, None) for c in p.rb); g = np.pad(SKULL['whole'][tuple(slice(a, b) for a, b in zip(lo, hi))], 1, constant_values=0.01)
        v, f, _, _ = marching_cubes(g, 0.00007); v = ((v - 1 + lo) * SK_CELL + SK_LO).astype(np.float32); f = f[:, ::-1].astype(np.int32)
        from scipy.sparse import coo_matrix; from scipy.sparse.csgraph import connected_components
        lab = connected_components(coo_matrix((np.ones(len(f) * 2), (f[:, :2].T.ravel(), f[:, 1:].T.ravel())), shape=(len(v), len(v))), directed=False)[1]; cc = np.bincount(lab); big = cc[lab] > 3000; f = f[big[f].all(1)]
        a, b, c = v[f[:, 0]], v[f[:, 1]], v[f[:, 2]]; f = f if np.einsum('ij,ij->', a - v.mean(0), np.cross(b - a, c - a)) > 0 else f[:, ::-1]
        from scipy.ndimage import gaussian_filter, binary_fill_holes, label
        s_ = gaussian_filter(np.where(binary_fill_holes(g < 0) & (g > 0), -0.001, g), 1.3); L_ = label(s_ < 0)[0]; s_ = np.where((L_ > 0) & (L_ != np.argmax(np.bincount(L_.ravel())[1:]) + 1), 0.001, s_)      # one simple shell for the game mesh
        v2, f2, _, _ = marching_cubes(s_, 0.00007); v2 = ((v2 - 1 + lo) * SK_CELL + SK_LO).astype(np.float32); f2 = f2.astype(np.int32); a, b, c = v2[f2[:, 0]], v2[f2[:, 1]], v2[f2[:, 2]]; f2 = f2 if np.einsum('ij,ij->', a - v2.mean(0), np.cross(b - a, c - a)) > 0 else f2[:, ::-1]
        keep = f2[(v2[f2][:, :, 2] > -0.012).all(1)]; full = v; v = v2; u = np.unique(keep); m = np.zeros(len(v), np.int32); m[u] = np.arange(len(u)); q, h = v[u] * 1000, m[keep]                        # in millimetres: the simplifier stalls on tiny triangles
        for n_ in (40000, 8000, 2400, 640, 640): q, h = (fast_simplification.simplify(q.astype(np.float32), h.astype(np.int32), target_count=n_, agg=5) if len(h) > n_ else (q, h))
        q = q / 1000
        for n_, (x, y) in enumerate(((full, f), (q, h))): u = np.unique(y); m = np.zeros(len(x), np.int32); m[u] = np.arange(len(u)); _mesh[n_] = (x[u].astype(np.float32), m[y].astype(np.int32))
    v, f = _mesh[0 if fine else 1]; return ((v * p.b) @ p.R.T + p.a).astype(np.float32), f

def extras(fine):
    """Parts too small and too clean for the wax: the eye, and every wick (mesh, bone). `fine` = for baking from."""
    yield 'eye', *(eyeball(60, 96) if fine else eyeball(16, 32)), 'head'
    for i, p in enumerate(q for q in S.prims if q.mat == 'lost'): yield f'lost{i}', *skull_mesh(p, fine), p.bone
    for i, p in enumerate(q for q in S.prims if q.mat == 'rim'): yield f'rim{i}', *outward(*lid(p, 1, 32 if fine else 7)), p.bone
    for i, p in enumerate(q for q in S.prims if q.mat == 'cup'): yield f'cup{i}', *outward(*(cup(p, i, 56, 96) if fine else cup(p, i, 13, 22))), p.bone
    for i, p in enumerate(q for q in S.prims if q.mat == 'tooth'): yield f'tooth{i}', *outward(*(tooth(p, 40, 40) if fine else tooth(p, 8, 10))), p.bone
    for i, p in enumerate(q for q in S.prims if q.mat == 'wick'): j = range(len(p.a)) if fine else [*range(0, len(p.a) - 1, 3), len(p.a) - 1]; yield f'wick{i}', *tube(p.a[j], p.ra[j], 16 if fine else 5), p.bone      # the tip stays where the flame is

def lin(c): c = np.asarray(c, dtype=np.float32); return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)
def sm(a, b, x): t = np.clip((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t)

def paint(g, P, only=None):
    """Per-vertex colour (linear), roughness, ember glow, eyeshine and thinness of the detailed mesh. only: the one part P belongs to."""
    at_ = P
    if only and only.mat in ('cup', 'rim'):                                                         # laid on the wax: takes the colour of the wax right under it, so no seam shows
        for _ in range(2): P = (P - g.normal(P) * np.clip(g.sample(P), -0.02, 0.02)[:, None]).astype(np.float32)
    n = g.normal(P); mix = lambda a, b, t: a + (b - a) * t[:, None]
    ao = np.ones(len(P), dtype=np.float32)
    for d, w in ((0.004, 0.3), (0.011, 0.35), (0.028, 0.4)): ao -= w * np.clip(1 - g.sample(P + n * d) / d, 0, 1)     # occlusion from the field itself
    if only: ao[:] = 1
    if only and only.mat == 'eye':                                                                  # it lies in its bed: dark and raw where the flesh touches it
        e = P - only.a; e /= np.linalg.norm(e, axis=1, keepdims=True) + 1e-9; touch = sm(0.0060, 0.0006, np.minimum(g.sample(P), next(p for p in S.prims if p.mat == 'rim').dist(P[:, 0], P[:, 1], P[:, 2])))
        for d, w in ((0.004, 0.22), (0.010, 0.30), (0.022, 0.34)): ao -= w * np.clip(1 - g.sample(P + e * d) / d, 0, 1)
    if only and only.mat == 'lost':
        own = lambda q: only.dist(q[:, 0], q[:, 1], q[:, 2]); e = np.stack([own(P + V(*(0.0012 * (k == a) for k in range(3)))) - own(P - V(*(0.0012 * (k == a) for k in range(3)))) for a in range(3)], 1); e /= np.linalg.norm(e, axis=1, keepdims=True) + 1e-9
        for d, w in ((0.003, 0.30), (0.008, 0.38), (0.018, 0.38)): ao -= w * np.clip(1 - np.minimum(own(P + e * d), g.sample(P + e * d)) / d, 0, 1)
    ridge = np.clip(-g.sample(P - n * 0.0045) / 0.0045, 0, 1.0); thin = 1 - np.clip(-g.sample(P - n * 0.012) / 0.011, 0, 1)
    N = lambda cell, seed, st=1.0: noise_at(P, cell, seed, st).astype(np.float32)
    c = np.tile(lin((0.78, 0.695, 0.48)), (len(P), 1)).astype(np.float32)
    c = mix(c, lin((0.76, 0.70, 0.56)), sm(-0.1, 0.7, N(0.11, 11)))                                 # pale fat
    c = mix(c, lin((0.53, 0.40, 0.21)), sm(0.05, 0.8, N(0.075, 12, 1.7)) * 0.75)                    # rancid yellow
    c = mix(c, lin((0.37, 0.36, 0.30)), sm(0.1, 0.8, N(0.06, 13)) * 0.7)                            # dead grey
    c = mix(c, lin((0.46, 0.25, 0.20)), sm(0.3, 0.9, N(0.045, 14)) * 0.45)                        # bruises
    v1 = np.abs(N(0.028, 15, 1.6) + 0.45 * N(0.012, 16)); c = mix(c, lin((0.30, 0.15, 0.17)), (1 - sm(0.0, 0.06, v1)) * 0.4 * sm(0.1, 0.7, N(0.09, 38)))      # veins under the skin
    c = mix(c, lin((0.24, 0.17, 0.10)), sm(0.25, 0.75, N(0.011, 17, 9.0) + 0.25 * N(0.05, 18)) * 0.44)      # grime that ran down
    c = mix(c, lin((0.90, 0.76, 0.50)), thin * 0.65); c = c * (1.0 + 0.3 * thin)[:, None]
    rough = 0.66 + 0.16 * N(0.03, 19) + 0.10 * N(0.008, 20) - 0.09 * sm(0.15, 0.8, N(0.045, 25, 3.0))      # dull, with greasier runs
    glow = np.zeros(len(P), dtype=np.float32); shine = np.zeros(len(P), dtype=np.float32)
    for (p, r, s) in FLESH: d = np.linalg.norm(P - p, axis=1); c = mix(c, lin((0.52, 0.34, 0.27)), sm(1, 0.3, d / r) * s)
    dead = None
    if not only:                                                                                    # dead skin wherever the wax has not run over it
        _, wd, halo, bone, edge, fibre, pox = dead = decay(P); lay = np.full(len(P), 9.0, np.float32)
        for p in S.prims:
            if p.late and p.mat in ('wax', 'lid'):
                m_ = 0.006 * (p.mat == 'lid'); lo, hi = p.bounds(0.006 + m_); i = np.nonzero(((P > lo) & (P < hi)).all(1))[0]
                if len(i): lay[i] = np.minimum(lay[i], p.dist(P[i, 0], P[i, 1], P[i, 2]) - m_)
        lay = sm(0.0012, 0.0052, lay); wd = wd * lay; bone = bone * lay; edge = edge * lay; halo = halo * (0.45 + 0.55 * lay); clean = np.ones(len(P), np.float32)
        for (p, r, s) in CANDLE: clean = np.minimum(clean, sm(0.5, 1.0, np.linalg.norm(P - p, axis=1) / r))
        skin = sm(-0.45, 0.15, N(0.13, 56) + 0.35 * N(0.03, 59)) * (1 - 0.75 * sm(0.3, 0.9, thin)) * clean
        k = np.tile(lin((0.57, 0.57, 0.40)), (len(P), 1)).astype(np.float32)
        k = mix(k, lin((0.41, 0.48, 0.27)), sm(-0.1, 0.55, N(0.07, 60)) * 0.85)                       # green
        k = mix(k, lin((0.48, 0.30, 0.34)), sm(0.05, 0.6, N(0.085, 61)) * 0.85)                       # livid, where the blood settled
        k = mix(k, lin((0.17, 0.18, 0.11)), sm(0.4, 0.9, N(0.05, 62) + 0.3 * N(0.012, 63)) * 0.8)     # black rot
        c = mix(c, k, skin * 0.86); rough += 0.13 * skin
        ve = np.abs(N(0.042, 57, 1.4) + 0.5 * N(0.017, 58) + 0.12 * N(0.006, 64)); c = mix(c, lin((0.115, 0.095, 0.10)), (1 - sm(0.01, 0.075, ve)) * 0.62 * skin * sm(-0.2, 0.4, N(0.12, 65)))      # dark veins, branching
    hd = (P - HEAD) / HS; face = sm(0.0, 0.05, hd[:, 2]) * sm(-0.09, 0.0, hd[:, 1]) * sm(0.27, 0.22, hd[:, 1])
    c = mix(c, lin((0.50, 0.46, 0.35)), face * 0.35)                                                  # the face is still skin
    for q in ((0.034, 0.158, 0.085), (-0.036, 0.155, 0.085)): c = mix(c, lin((0.27, 0.12, 0.11)), sm(0.042, 0.018, np.linalg.norm(hd - V(*q), axis=1)) * 0.8)
    c = mix(c, lin((0.36, 0.17, 0.13)), sm(0.022, 0.006, np.abs(np.hypot(hd[:, 0] / 0.033, (hd[:, 1] - 0.02) / 0.065) - 1) * 0.045) * face * 0.6)
    if dead:
        c = mix(c, lin((0.15, 0.085, 0.095)), halo * (1 - wd) * 0.72)                                  # bruised black round the hole
        c = mix(c, lin((0.55, 0.45, 0.24)), edge * 0.6 * sm(-0.3, 0.5, N(0.007, 66)))                  # torn edge: yellow fat
        k = mix(np.tile(lin((0.62, 0.11, 0.075)), (len(P), 1)).astype(np.float32), lin((0.33, 0.04, 0.035)), sm(0.15, -0.6, fibre)); k = mix(k, lin((0.56, 0.36, 0.25)), sm(0.45, 0.8, fibre) * 0.6)      # muscle and sinew
        k = mix(k, lin((0.14, 0.06, 0.04)), sm(0.2, 0.8, N(0.018, 67)) * 0.65); k = mix(k, lin((0.46, 0.42, 0.20)), sm(0.45, 0.85, N(0.012, 68)) * 0.55)                                            # dried black, and pus
        c = mix(c, k, wd * 0.95); rough += (0.40 + 0.22 * sm(0, 0.6, N(0.02, 69)) - rough) * wd
        k = mix(np.tile(lin((0.86, 0.77, 0.56)), (len(P), 1)).astype(np.float32), lin((0.30, 0.18, 0.10)), sm(0.1, 0.9, N(0.013, 70) + 0.3 * fibre) * 0.6)
        c = mix(c, k, bone * 0.92); rough += (0.6 - rough) * bone
        c = mix(c, lin((0.24, 0.06, 0.045)), pox * 0.85); rough += (0.42 - rough) * pox * 0.8
    h = P - (HEAD + V(0, 0.017, 0.022) * HS); inside = sm(1.12, 0.96, np.sqrt((h[:, 0] / (0.0345 * HS)) ** 2 + (h[:, 1] / (0.062 * HS)) ** 2 + (h[:, 2] / (0.052 * HS)) ** 2)) * sm(-0.012, 0.01, hd[:, 2] + 0.03)
    gut = np.array([(0, 0.03, 0.05), (0, 0.022, 0.018), (0, -0.012, -0.010), (0, -0.075, -0.02)]); gr = (0.030, 0.030, 0.027, 0.023)
    for a, b, ra, rb in zip(gut[:-1], gut[1:], gr[:-1], gr[1:]):                                       # the gullet, all the way down
        s_ = np.clip(((hd - a) @ (b - a)) / ((b - a) @ (b - a)), 0, 1); q = np.linalg.norm(hd - a - s_[:, None] * (b - a), axis=1); inside = np.maximum(inside, sm(1.12, 1.0, q / (ra + (rb - ra) * s_)))
    e_ = (hd - V(0, -0.017, 0.040)) / V(0.0355, 0.031, 0.0425); inside = np.maximum(inside, sm(1.15, 0.92, np.linalg.norm(e_, axis=1)) * (n[:, 1] > -0.2))      # and the floor of the mouth, up to the teeth
    box = sm(0.036, 0.031, np.abs(hd[:, 0])) * sm(-0.060, -0.052, hd[:, 1]) * sm(0.062, 0.055, hd[:, 1]) * sm(0.069, 0.063, hd[:, 2]) * sm(-0.045, -0.038, hd[:, 2])
    inside = np.maximum(inside, box * (((V(0, 0.0, 0.032) - hd) * n).sum(1) > 0) * (n[:, 1] > -0.35))              # every wall that looks into the mouth
    inside = np.maximum(inside, sm(0.029, 0.025, np.abs(hd[:, 0])) * sm(-0.050, -0.042, hd[:, 1]) * sm(0.034, 0.028, hd[:, 1]) * sm(0.062, 0.057, hd[:, 2]) * sm(-0.03, -0.022, hd[:, 2]))      # and the back of the tongue, which faces up
    i = np.nonzero(inside > 0.01)[0]
    if len(i) and not only: k_, r_ = raw(P[i]); c[i] = c[i] + (k_ - c[i]) * inside[i][:, None]; rough[i] += (r_ - rough[i]) * inside[i]
    for (p, r, s) in DARK: d = np.linalg.norm(P - p, axis=1); c = mix(c, lin((0.055, 0.025, 0.018)), sm(1, 0.45, d / r) * s)
    for p in S.prims:                                                                               # soot around and under every wick
        if p.mat == 'wick':
            a = p.a[0]; q = P - a; d = np.linalg.norm(q, axis=1); c = mix(c, lin((0.05, 0.04, 0.032)), sm(0.022, 0.006, d) * 0.85)
            h = np.hypot(q[:, 0], q[:, 2]); c = mix(c, lin((0.09, 0.07, 0.05)), sm(0.026, 0.004, h) * sm(-0.16, -0.02, q[:, 1]) * (q[:, 1] < 0) * 0.7)
    grime = sm(0.95, 0.35, P[:, 1]) * 0.42 + sm(1.05, 0.5, P[:, 1]) * sm(0.13, 0.19, np.abs(P[:, 0])) * 0.45                    # burnt black toward the hands and feet
    c = mix(c, lin((0.13, 0.095, 0.07)), np.clip(grime * (1.35 + 0.5 * N(0.05, 23, 1.8)), 0, 0.9) * 0.75)
    c = mix(c, lin((0.17, 0.125, 0.085)), sm(0.1, 0.8, N(0.07, 24, 1.6)) * 0.38)                       # smoke
    c = c * (0.10 + 0.90 * np.clip(ao, 0, 1) ** 2.0)[:, None]; c = mix(c, c * lin((0.80, 0.56, 0.42)), 1 - np.clip(ao, 0, 1))
    c = c * (0.86 + 0.3 * sm(0.75, 0.2, ridge))[:, None]
    for (p, r, s) in GLOW: d = np.linalg.norm(P - p, axis=1); glow = np.maximum(glow, s * sm(1, 0.25, d / r))
    glow *= (0.35 + 0.65 * sm(-0.35, 0.5, N(0.018, 21) + 0.5 * N(0.007, 22))) * (0.25 + 0.75 * sm(0.98, 0.6, ao))      # it smoulders in the hollows
    P = at_
    for (p, r, s) in CANDLE: glow = np.maximum(glow, s * np.clip(1 - np.linalg.norm(P - p, axis=1) / r, 0, 1) ** 0.8)
    edge = 0.0030 * (1 + 0.45 * N(0.005, 37)); best = np.full(len(P), 9.0, np.float32) if only else edge.copy(); base = c.copy(), rough.copy(), glow.copy(); cover = np.zeros(len(P), np.float32)
    for p in [only] if only else S.prims:                                                                               # teeth, eye, gums, claws, wicks
        if p.mat == 'wax' or (p.op != 'add' and p.mat != 'throat') or p.mat == 'cup' or (p.mat in PARTS and not only): continue
        lo, hi = p.bounds(9 if only else 0.003); i = np.nonzero(((P > lo) & (P < hi)).all(1))[0]
        if not len(i): continue
        q = P[i]; d = p.dist(q[:, 0], q[:, 1], q[:, 2]); d = np.abs(d) * 0.45 if p.op == 'cut' else (d - 0.0006) * 0.5 if p.kind == 'vol' else d - 0.0013 if p.mat == 'tooth' else d - 0.0055 if p.mat == 'lid' else d - 0.0035 if p.mat == 'meat' and p.late else d; w = d < best[i]; i = i[w]; q = q[w]; best[i] = d[w]; cover[i] = 1 if only else sm(1.0, 0.35, d[w] / edge[i])
        o = np.clip(ao[i], 0, 1)[:, None] * 0.7 + 0.3; nz = N_(q)
        if p.mat == 'eye':
            e = q - p.a; e /= np.linalg.norm(e, axis=1, keepdims=True); look = LOOK / np.linalg.norm(LOOK); a = np.arccos(np.clip(e @ look, -1, 1))
            top = 0.6 + 0.4 * sm(0.80, 0.25, e[:, 1]); k = mix(np.ones((len(q), 3), np.float32), np.array((0.50, 0.075, 0.06), np.float32), touch[i] * 0.85 if only else 0 * a)      # its colours are drawn by the shader (model.js); here only the shade it lies in and the raw rim
            c[i] = k * ((o * 0.85 + 0.15) * (0.30 + 0.70 * sm(1.35, 0.7, a)[:, None]) * top[:, None]); rough[i] = 0.40; glow[i] = 0; shine[i] = 0
        elif p.mat == 'rim':                                                                           # raw and swollen on the side of the ball, dried and waxy outside
            u = np.linalg.norm(q[:, None] - p.a[None, ::4], axis=2).argmin(1); out = ((q - p.a[::4][u]) * (p.a[::4][u] - p.a[:-1].mean(0))).sum(1); out /= np.linalg.norm(q - p.a[::4][u], axis=1) * np.linalg.norm(p.a[::4][u] - p.a[:-1].mean(0), axis=1) + 1e-9
            k = mix(np.tile(lin((0.40, 0.13, 0.10)), (len(q), 1)).astype(np.float32), lin((0.22, 0.05, 0.045)), sm(-0.3, 0.6, noise_at(q, 0.004, 91))); k = mix(k, lin((0.24, 0.07, 0.055)), sm(-0.2, 0.7, out + 0.5 * noise_at(q, 0.006, 92)) * 0.85); k = mix(k, lin((0.15, 0.06, 0.045)), sm(0.35, 0.8, noise_at(q, 0.0055, 93)) * 0.7)
            c[i] = k; rough[i] = 0.37 + 0.12 * sm(-0.2, 0.6, out); glow[i] = 0; thin[i] = 0
        elif p.mat == 'tooth': c[i] = mix(mix(np.tile(lin((0.68, 0.58, 0.37)), (len(q), 1)), lin((0.24, 0.13, 0.06)), sm(-0.35, 0.7, nz + 0.5 * noise_at(q, 0.0022, 95)) * 0.75), lin((0.16, 0.07, 0.04)), np.maximum(sm(0.064, 0.078, (q[:, 1] - HEAD[1]) / HS), sm(-0.013, -0.026, (q[:, 1] - HEAD[1]) / HS)) * 0.8) * o; rough[i] = 0.36 + 0.05 * nz; glow[i] *= 0.2
        elif p.mat == 'throat':                                                                      # raw and wet, going black down the gullet
            c[i], rough[i] = raw(q); c[i] = c[i] * o
        elif p.mat in ('bone', 'lost'):                                                                        # old bone: tallow-yellow, brown in the pits and seams, soot where it drips
            k = mix(np.tile(lin((0.93, 0.84, 0.62)), (len(q), 1)).astype(np.float32), lin((0.42, 0.28, 0.15)), sm(-0.2, 0.7, noise_at(q, 0.016, 81) + 0.5 * noise_at(q, 0.005, 82)) * 0.55)
            k = mix(k, lin((0.32, 0.07, 0.05)), sm(0.25, 0.8, noise_at(q, 0.022, 83, 2.0)) * 0.5); cr = np.abs(noise_at(q, 0.030, 84) + 0.35 * noise_at(q, 0.010, 85) + 0.12 * noise_at(q, 0.003, 88)); k = mix(k, lin((0.10, 0.055, 0.035)), (1 - sm(0.0, 0.035, cr)) * 0.75 * sm(-0.2, 0.3, noise_at(q, 0.05, 89)))      # blood soaked in, and cracks
            if p.mat == 'bone' or p.late:                                                              # it gets black fast inside the nose
                h = (q - HEAD) / HS - NOSE[0]; k = mix(k, lin((0.030, 0.010, 0.008)), sm(1.15, 0.85, np.hypot(h[:, 0] / 0.0185, h[:, 1] / 0.0255)) * sm(0.0880, 0.0800, h[:, 2]) * 0.96)
            c[i] = k * o; rough[i] = 0.58 + 0.10 * nz; glow[i] *= 0.4
        elif p.mat == 'meat': k = noise_at(q, 0.0032, 86, 3.0); c[i] = mix(mix(np.tile(lin((0.36, 0.135, 0.10)), (len(q), 1)), lin((0.13, 0.045, 0.038)), sm(0.45, -0.45, k + 0.7 * noise_at(q, 0.012, 90))), lin((0.55, 0.36, 0.24)), sm(0.45, 0.85, k) * 0.55) * o; rough[i] = 0.42 + 0.08 * k; glow[i] = 0
        elif p.mat == 'goo': c[i] = mix(np.tile(lin((0.52, 0.45, 0.29)), (len(q), 1)), lin((0.36, 0.09, 0.06)), sm(-0.25, 0.6, noise_at(q, 0.0045, 87, 3.0)) * 0.75) * (o * 0.6 + 0.4); rough[i] = 0.42
        elif p.mat == 'gum': c[i] = mix(np.tile(lin((0.20, 0.075, 0.055)), (len(q), 1)), lin((0.06, 0.035, 0.025)), sm(-0.7, 0.2, noise_at(q, 0.009, 71) + 0.4 * nz)) * o; rough[i] = 0.52      # receding, half black
        elif p.mat == 'tongue': c[i] = mix(np.tile(lin((0.42, 0.12, 0.10)), (len(q), 1)), lin((0.22, 0.05, 0.05)), sm(-0.3, 0.6, nz)) * (o * 0.6 + 0.4); rough[i] = 0.29; glow[i] *= 0.3
        elif p.mat == 'lip': c[i] = mix(c[i], lin((0.17, 0.05, 0.036)) * o, 0.66 * sm(-0.3, 0.4, nz) * sm(-0.55, 0.15, noise_at(q, 0.014, 43))); rough[i] = 0.42
        elif p.mat == 'lid': u = noise_at(q, 0.0075, 94, 1.5); c[i] = mix(mix(c[i], lin((0.33, 0.22, 0.17)), np.full(len(q), 0.45)), lin((0.20, 0.085, 0.085)), 0.15 + 0.60 * sm(-0.3, 0.5, u)) * (o * 0.6 + 0.4); rough[i] = 0.52      # bruised, thin skin
        elif p.mat == 'nail': tip = sm(0.012, 0.0, np.linalg.norm(q - p.a[-1], axis=1)); c[i] = mix(np.tile(lin((0.10, 0.07, 0.05)), (len(q), 1)), lin((0.30, 0.23, 0.16)), np.clip(tip * 0.6 + 0.25 * nz, 0, 1)) * o; rough[i] = 0.44 + 0.08 * nz; glow[i] = 0; thin[i] = 0
        elif p.mat == 'wick': c[i] = lin((0.03, 0.025, 0.022)); rough[i] = 0.9; tip = np.linalg.norm(q - p.a[-1], axis=1); glow[i] = sm(0.007, 0.001, tip) * p.lit * 0.55
    c = mix(base[0], c, cover); rough = base[1] + (rough - base[1]) * cover; glow = base[2] + (glow - base[2]) * cover
    return np.clip(c, 0, 1), np.clip(rough, 0.05, 1), np.clip(glow, 0, 1), np.where(shine > 0.02, 0.5 + 0.5 * shine, 0.45 * np.clip(thin, 0, 1) * (rough > 0.32)).astype(np.float32)
def raw(q):
    """The inside of the mouth: red and wet, going black down the gullet."""
    mix = lambda a, b, t: a + (b - a) * t[:, None]; h = (q - HEAD) / HS; deep = np.clip(sm(0.058, 0.004, h[:, 2]) + sm(0.0, -0.05, h[:, 1]) * sm(0.05, 0.02, h[:, 2]) * 0.6, 0, 1)
    b = noise_at(q, 0.009, 34); ve = np.abs(noise_at(q, 0.006, 35))
    k = mix(np.tile(lin((0.42, 0.10, 0.08)), (len(q), 1)), lin((0.30, 0.045, 0.05)), sm(-0.4, 0.6, b)); k = mix(k, lin((0.52, 0.25, 0.18)), sm(0.4, 0.9, noise_at(q, 0.005, 36)) * 0.35); k = mix(k, lin((0.14, 0.02, 0.03)), (1 - sm(0, 0.16, ve)) * 0.6)
    return mix(k, lin((0.03, 0.004, 0.004)), deep * 0.96), 0.22 + 0.1 * np.clip(b, 0, 1) + 0.44 * deep
def N_(q): return noise_at(q, 0.006, 33, 1.5)

CHUNKS = ['body', 'head', 'hand_P', 'hand_N']; TMP = os.path.join('/dev/shm' if os.path.isdir('/dev/shm') else tempfile.gettempdir(), 'tallow')

# ================================================================== GAME MESH
TRIS = {'body': 21000, 'head': 27500, 'hand_P': 3600, 'hand_N': 3600}
def magnify(P, back=False):
    """Blow the face up before decimating, so that it keeps more of the triangles; then shrink it back."""
    c = (HEAD + V(0.007, 0.115, 0.075) * HS).astype(np.float32); R, m = 0.1 * HS, 2.4; d = P - c; q = np.linalg.norm(d, axis=1, keepdims=True) + 1e-9
    n = np.where(q < R * m, q / m, R + q - R * m) if back else np.where(q < R, q * m, R * m + q - R)
    return (c + d / q * n).astype(np.float32)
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
    for up, lo in [('upperArm', 'forearm'), ('forearm', 'hand'), ('thigh', 'shin'), ('shin', 'foot')]:
        for n in 'PN':
            a, b = names.index(f'{up}_{n}'), names.index(f'{lo}_{n}'); i = np.nonzero((own == a) | (own == b))[0]; r = {'hand': 0.022, 'foot': 0.026, 'shin': 0.085, 'forearm': 0.062}[lo]
            t = sm(r, -r, P[i, 1] - BONES[f'{lo}_{n}'][1][1]); far = (np.abs(P[i, 1] - BONES[f'{lo}_{n}'][1][1]) < (0.09 if lo == 'foot' else 0.2))
            far |= np.where(own[i] == a, t > 0, (t < 1) | (lo in ('hand', 'foot')))                                                  # a drip that runs past the joint goes with what it lies on, and nothing hanging beside a finger may pull on it
            k = i[far]; W[k] = 0; W[k, a] = 1 - t[far]; W[k, b] = t[far]
    # cheeks and the strings in the mouth stretch between skull and jaw
    h, j = names.index('head'), names.index('jaw'); i = np.nonzero(cheek < D.min(1) + 0.0005)[0]
    t = sm(0.115 * HS, 0.0, P[i, 1] - HEAD[1]); W[i] = 0; W[i, h] = 1 - t; W[i, j] = t
    c, h = names.index('chest'), names.index('hips'); q = W[:, c] * sm(HIPS[1] + 0.06, HIPS[1] - 0.08, P[:, 1]); W[:, c] -= q; W[:, h] += q      # wax below the pelvis hangs from the pelvis, wherever it ran down from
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

def pack(path):
    """Store normals, tangents, UVs and weights as small integers (KHR_mesh_quantization): a third less to download."""
    import json, struct
    d = open(path, 'rb').read(); n = struct.unpack('<I', d[12:16])[0]; J = json.loads(d[20:20 + n]); B = d[28 + n:]; views = [B[v.get('byteOffset', 0):v.get('byteOffset', 0) + v['byteLength']] for v in J['bufferViews']]
    A = J['meshes'][0]['primitives'][0]['attributes']; kind = {'NORMAL': (np.int16, 5122, 4), 'TANGENT': (np.int16, 5122, 4), 'TEXCOORD_0': (np.uint16, 5123, 2), 'WEIGHTS_0': (np.uint8, 5121, 4)}
    for k, (ty, code, width) in kind.items():
        a = J['accessors'][A[k]]; v = np.frombuffer(views[a['bufferView']], np.float32).reshape(a['count'], -1); m = np.iinfo(ty).max; q = np.round(np.clip(v, -1, 1) * m).astype(np.int32)
        if k == 'WEIGHTS_0': q[np.arange(len(q)), q.argmax(1)] += 255 - q.sum(1)
        if q.shape[1] < width: q = np.hstack([q, np.zeros((len(q), width - q.shape[1]), np.int32)]); J['bufferViews'][a['bufferView']]['byteStride'] = width * ty().itemsize      # rows stay 4-byte aligned
        views[a['bufferView']] = q.astype(ty).tobytes(); a['componentType'] = code; a['normalized'] = True; a.pop('min', None); a.pop('max', None)
    out = b''
    for v, b in zip(J['bufferViews'], views): out += b'\0' * (-len(out) % 4); v['byteOffset'] = len(out); v['byteLength'] = len(b); out += b
    out += b'\0' * (-len(out) % 4); J['buffers'][0]['byteLength'] = len(out)
    for k in ('extensionsUsed', 'extensionsRequired'): J[k] = sorted(set(J.get(k, [])) | {'KHR_mesh_quantization'})
    j = json.dumps(J, separators=(',', ':')).encode(); j += b' ' * (-len(j) % 4)
    open(path, 'wb').write(struct.pack('<4sII', b'glTF', 2, 28 + len(j) + len(out)) + struct.pack('<I4s', len(j), b'JSON') + j + struct.pack('<I4s', len(out), b'BIN\0') + out)

def raster(luv, size):
    """Which triangle each texel belongs to, and where in it."""
    tri = np.full((size, size), -1, np.int32); bar = np.zeros((size, size, 3), np.float32)
    for q in range(len(luv)):                                                                          # which triangle each texel belongs to (with a rim, so edges are covered)
        A, B_, C_ = luv[q]; x0, y0 = np.maximum(np.floor(luv[q].min(0)).astype(int) - 1, 0); x1, y1 = np.minimum(np.ceil(luv[q].max(0)).astype(int) + 2, size)
        det = (B_[0] - A[0]) * (C_[1] - A[1]) - (C_[0] - A[0]) * (B_[1] - A[1])
        if abs(det) < 1e-9: continue
        X, Y = np.meshgrid(np.arange(x0, x1), np.arange(y0, y1)); u = ((X - A[0]) * (C_[1] - A[1]) - (C_[0] - A[0]) * (Y - A[1])) / det; w = ((B_[0] - A[0]) * (Y - A[1]) - (X - A[0]) * (B_[1] - A[1])) / det
        b = np.stack([1 - u - w, u, w], 2); inside = b.min(2) > -1e-4; near = (b.min(2) * abs(det) > -1.0 * np.linalg.norm(luv[q].max(0) - luv[q].min(0))) & (tri[y0:y1, x0:x1] < 0); m = inside | near
        tri[y0:y1, x0:x1][m] = q; bar[y0:y1, x0:x1][m] = b[m]
    return tri, bar

def finish(pool, H, size=2048):
    import bpy, fast_simplification
    from mathutils import Vector
    bpy.ops.wm.read_factory_settings(use_empty=True); sc = bpy.context.scene
    # --- low: decimate each piece, one mesh
    Ps, Fs, head_f, piece, o = [], [], [], [], 0
    low_extra = {k: (v, f, b) for k, v, f, b in extras(False)}
    for k in [*CHUNKS, *low_extra]:
        v = H.get(k)
        if k in low_extra: p, f, _ = low_extra[k]
        else:
            foot = lambda q, m: np.stack([q[:, 0], np.where(q[:, 1] < 0.14, 0.14 - (0.14 - q[:, 1]) * m, q[:, 1]), q[:, 2]], 1).astype(np.float32)      # the feet get more triangles too
            p, f = (magnify(v[0]) if k == 'head' else foot(v[0], 2.4) if k == 'body' else v[0]), v[1]
            for target in (len(f) // 4, TRIS[k] * 3, TRIS[k], TRIS[k]):                              # in steps: one long run stops short
                if len(f) > target * 1.01: p, f = fast_simplification.simplify(p, f, target_count=target, agg=4)
            if k == 'head': p = magnify(p, True)
            if k == 'body': p = foot(p, 1 / 2.4)
            m_ = p[f].mean(1); g_ = field(k, H[k][2]); flap = (np.abs(m_[:, 1] - CUT) < 0.03) & (np.abs(g_.sample(m_.astype(np.float32))) > 0.0055) & (k in ('head', 'body')); f = f[~flap]
            print(k, len(f), 'triangles', int(flap.sum()), 'flaps')
        Ps.append(p); piece += [k] * len(p); Fs.append(f + o); head_f += [{'body': 1.0, 'head': 2.0, 'eye': 3.0, 'rim0': 3.5}.get(k, 1.7 if k.startswith('lost') else 1.5 if k.startswith('cup') else 2.0 if k.startswith('tooth') else 1.25)] * len(f); o += len(p)
    P, F, head_f = np.vstack(Ps).astype(np.float32), np.vstack(Fs).astype(np.int32), np.array(head_f)
    ok = (F[:, 0] != F[:, 1]) & (F[:, 1] != F[:, 2]) & (F[:, 0] != F[:, 2]); u = np.zeros(len(F), bool); u[np.unique(np.sort(F, axis=1), axis=0, return_index=True)[1]] = True; F, head_f = F[ok & u], head_f[ok & u]
    piece = np.array(piece); low = add_mesh(bpy, 'TallowMan', P, F); me = low.data
    # --- UVs: more texels for the face and hands
    bpy.context.view_layer.objects.active = low; low.select_set(True)
    fold = np.ones(len(F), bool)
    for turn in range(6):                                                                            # a chart that folds over itself would share texels: cut the folded part off and lay it out again
        bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='DESELECT'); bpy.ops.object.mode_set(mode='OBJECT'); me.polygons.foreach_set('select', fold); me.update()
        bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_mode(type='FACE'); bpy.ops.uv.smart_project(angle_limit=np.radians((64, 64, 40, 40, 25, 25)[turn]), island_margin=0.0, scale_to_bounds=False, correct_aspect=False)
        bpy.ops.mesh.select_all(action='SELECT'); bpy.ops.uv.select_all(action='SELECT'); bpy.ops.uv.average_islands_scale(); bpy.ops.object.mode_set(mode='OBJECT')
        uv = np.zeros(len(F) * 6, np.float32); L = me.uv_layers.active.data; L.foreach_get('uv', uv); uv = uv.reshape(-1, 2) * np.repeat(head_f, 3)[:, None]; L.foreach_set('uv', uv.astype(np.float32).ravel())
        bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.uv.select_all(action='SELECT'); bpy.ops.uv.pack_islands(margin_method='FRACTION', margin=0.0022, rotate=True); bpy.ops.object.mode_set(mode='OBJECT')
        luv = np.zeros(len(F) * 6, np.float32); me.uv_layers.active.data.foreach_get('uv', luv); luv = luv.reshape(-1, 3, 2) * size - 0.5; tri, bar = raster(luv, size)
        fold = np.zeros(len(F), bool)
        for b in ((1, 1, 1), (4, 1, 1), (1, 4, 1), (1, 1, 4)):
            q = np.round(np.einsum('i,kij->kj', np.array(b) / sum(b), luv)).astype(int).clip(0, size - 1); o = tri[q[:, 1], q[:, 0]]; fold |= (o >= 0) & ~(F[o][:, :, None] == F[:, None, :]).any((1, 2))
        print('folded triangles', int(fold.sum()))
        if fold.sum() < 70: break
    # --- bake
    me.calc_tangents(); nl = len(me.loops)
    ln, lt, ls = np.zeros(nl * 3, np.float32), np.zeros(nl * 3, np.float32), np.zeros(nl, np.float32)
    me.loops.foreach_get('normal', ln); me.loops.foreach_get('tangent', lt); me.loops.foreach_get('bitangent_sign', ls); back = lambda a: np.stack([a[:, 0], a[:, 2], -a[:, 1]], 1)
    ln, lt, ls = back(ln.reshape(-1, 3)).reshape(-1, 3, 3), back(lt.reshape(-1, 3)).reshape(-1, 3, 3), ls.reshape(-1, 3)[:, 0]
    yy, xx = np.nonzero(tri >= 0); T = tri[yy, xx]; b = np.clip(bar[yy, xx], 0, 1); b /= b.sum(1, keepdims=True); mixv = lambda a: np.einsum('ij,ijk->ik', b, a)
    Pt = mixv(P[F[T]]).astype(np.float32); Nt = mixv(ln[T]); Tt = mixv(lt[T]); tp = piece[F[T, 0]]; jobs, idx = [], []
    for k in [*CHUNKS, *low_extra]:
        i = np.nonzero(tp == k)[0]
        for c in np.array_split(i, max(1, len(i) // 150000)):
            if len(c): jobs.append((k, H[k if k in H else 'head'][2], Pt[c], Nt[c].astype(np.float32))); idx.append(c)
    col, surf, nrm = np.zeros((len(T), 3), np.float32), np.zeros((len(T), 3), np.float32), np.zeros((len(T), 3), np.float32)
    for c, (n, c_, ro, gl, sh) in zip(idx, pool.imap(texels, jobs)): col[c] = c_; surf[c] = np.stack([sh, ro, gl], 1); nrm[c] = n
    Bt = np.cross(Nt, Tt) * ls[T][:, None]; ts = np.stack([(nrm * a).sum(1) / (np.linalg.norm(a, axis=1) + 1e-9) for a in (Tt, Bt, Nt)], 1); ts[:, 2] = np.maximum(ts[:, 2], 0.05); ts /= np.linalg.norm(ts, axis=1, keepdims=True)
    from PIL import Image; from scipy import ndimage
    fill = ndimage.distance_transform_edt(tri < 0, return_distances=False, return_indices=True); imgs = {}
    for name, a in (('color', np.where(col <= 0.0031308, col * 12.92, 1.055 * np.maximum(col, 1e-6) ** (1 / 2.4) - 0.055)), ('surface', surf), ('normal', ts * 0.5 + 0.5)):
        M = np.zeros((size, size, 3), np.float32); M[yy, xx] = a; M = M[tuple(fill)]; Image.fromarray((np.clip(M[::-1], 0, 1) * 255 + 0.5).astype(np.uint8)).save(f'{TMP}/{name}.png')
        im = bpy.data.images.load(f'{TMP}/{name}.png'); im.name = 'tallow_' + name; im.colorspace_settings.name = 'sRGB' if name == 'color' else 'Non-Color'; im.pack(); imgs[name] = im
    lm = bpy.data.materials.new('wax'); lm.use_nodes = True; me.materials.append(lm); LN = lm.node_tree
    # --- material the exporter understands. Surface map: R above half = eyeshine, below = how thin the wax is, G roughness, B ember glow (rides in the metalness slot; model.js reads it)
    B = LN.nodes['Principled BSDF']; tex = {}
    for k, im in imgs.items(): tex[k] = LN.nodes.new('ShaderNodeTexImage'); tex[k].image = im
    LN.links.new(tex['color'].outputs[0], B.inputs['Base Color']); sep = LN.nodes.new('ShaderNodeSeparateColor'); LN.links.new(tex['surface'].outputs[0], sep.inputs[0])
    LN.links.new(sep.outputs[1], B.inputs['Roughness']); LN.links.new(sep.outputs[2], B.inputs['Metallic']); nm = LN.nodes.new('ShaderNodeNormalMap'); LN.links.new(tex['normal'].outputs[0], nm.inputs['Color']); LN.links.new(nm.outputs[0], B.inputs['Normal'])
    # --- rig
    names, W = weights(P, piece)
    par = [names.index(BONES[b][0]) if BONES[b][0] else -1 for b in names]; hop = np.full((len(names),) * 2, 9); np.fill_diagonal(hop, 0)      # joints between two bones
    for _ in names:
        for a, q in enumerate(par):
            if q >= 0: hop[a] = np.minimum(hop[a], hop[q] + 1); hop[:, a] = np.minimum(hop[:, a], hop[:, q] + 1); hop[q] = np.minimum(hop[q], hop[a] + 1); hop[:, q] = np.minimum(hop[:, q], hop[:, a] + 1)
    top = W.argmax(1); web = np.maximum.reduce([hop[top[F[:, a]], top[F[:, b]]] for a, b in ((0, 1), (1, 2), (0, 2))]) > 2; print('webs between limbs', int(web.sum()), {(names[top[a]], names[top[b]]) for a, b, _ in F[web]} | {(names[top[a]], names[top[b]]) for _, a, b in F[web]})
    for k, (_, _, b) in low_extra.items(): W[piece == k] = 0; W[piece == k, names.index(b)] = 1
    arm = bpy.data.armatures.new('rig'); ao = bpy.data.objects.new('rig', arm); sc.collection.objects.link(ao)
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
    c = HEAD + (EYE + BALL) * HS
    for k, q in (('eye_center', c), ('eye_front', c + LOOK / np.linalg.norm(LOOK) * EYE_R * HS)): e = bpy.data.objects.new(k, None); e.location = (q[0], -q[2], q[1]); sc.collection.objects.link(e)      # where it is and where it looks, for the shader
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    bpy.ops.export_scene.gltf(filepath=OUT, export_format='GLB', export_yup=True, export_normals=True, export_tangents=True, export_texcoords=True, export_image_format='WEBP', export_image_quality=68, export_skins=True, export_animations=False, export_vertex_color='NONE')
    pack(OUT)
    print('tris', len(F), 'verts', len(P), 'flames', len(FLAMES), 'wrote', OUT, os.path.getsize(OUT) // 1024, 'KB')

if __name__ == '__main__' and '--none' not in sys.argv:
    import time; from contextlib import nullcontext; from multiprocessing import get_context; from types import SimpleNamespace; t0 = time.time(); os.makedirs(TMP, exist_ok=True); sculpt()
    with nullcontext(SimpleNamespace(imap=map, imap_unordered=map)) if sys.platform == 'win32' else get_context('fork').Pool(4) as pool:      # no fork on Windows: one piece at a time
        H = {k: a for k, *a in pool.imap_unordered(chunk, CHUNKS)}; print({k: len(v[1]) for k, v in H.items()}, f'{time.time() - t0:.0f}s'); finish(pool, H)
    print(f'{time.time() - t0:.0f}s')

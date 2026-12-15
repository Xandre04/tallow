# Builds the Tallow Man's body parts in Blender and exports assets/models/tallow.glb.
#   pip install bpy   then   python blender/tallow_man.py      (or: blender -b -P blender/tallow_man.py)
#
# Every part is modelled in its own bone's local frame (the rig lives in src/enemy/model.js), in three.js axes:
# y up, +z = the way it faces, +x = its left-hand side ("P" parts; "N" parts are mirrored copies).
# Blender is z-up, so a three.js point (x, y, z) is placed at Blender (x, -z, y); the glTF exporter converts back.
#
# Technique: each part is a cluster of metaballs (bones, ribs, sagging masses, drips) so everything fuses like
# soft wax; negative metaballs carve the eye pits, the gash of a mouth and the sunken belly. The metaballs are
# converted to a mesh, roughened with a noise displacement, decimated to a game budget and vertex-coloured in
# Python (wax tones, cavity darkening, soot, black voids). Wicks, teeth and claws are small real meshes joined on.
# Empties named flame_<part>_<n> mark where the game draws wick flames.
import bpy, bmesh, math, os, random
from mathutils import Vector, Quaternion, noise

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, '..', 'assets', 'models', 'tallow.glb')
random.seed(1931)
R = random.random

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
COL = scene.collection

def B(x, y, z):
    """three.js point -> Blender point."""
    return Vector((x, -z, y))

def lin(c):
    """sRGB 0..1 -> linear (glTF vertex colours are linear)."""
    return tuple((v / 12.92) if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4 for v in c)

WAX = lin((0.56, 0.52, 0.41)); WAX_GREY = lin((0.42, 0.41, 0.37)); WAX_YEL = lin((0.66, 0.58, 0.40))
SOOT = lin((0.16, 0.14, 0.11)); VOID = lin((0.03, 0.022, 0.015)); WICK = lin((0.05, 0.04, 0.03))
TOOTH = lin((0.72, 0.64, 0.46)); CLAW = lin((0.12, 0.1, 0.08))

# ------------------------------------------------------------------ metaball part builder
# A lone metaball's surface sits at ~0.575 x its radius (stiffness 2, threshold 0.6; measured). Radii in this file
# are the visible sizes, so elements get K x that radius, which also makes neighbours fuse like soft wax.
K = 1.74

class Part:
    def __init__(self, name, res=0.008, thresh=0.6):
        self.name = name
        self.mb = bpy.data.metaballs.new(name + '_mb')
        self.mb.resolution = res; self.mb.render_resolution = res; self.mb.threshold = thresh
        self.ob = bpy.data.objects.new(name + '_mbobj', self.mb)
        COL.objects.link(self.ob)
        self.extras = []        # (object, colour) joined after conversion
        self.voids = []         # (three-space point, radius) -> painted near-black
        self.soot = []          # three-space points -> sooty
        self.flames = []        # three-space points

    def ball(self, p, r, neg=False, stiff=2.0):
        e = self.mb.elements.new(); e.type = 'BALL'; e.co = B(*p); e.radius = r * K; e.use_negative = neg; e.stiffness = stiff
        return e

    def ell(self, p, rx, ry, rz, neg=False, stiff=2.0, rot=None):
        e = self.mb.elements.new(); e.type = 'ELLIPSOID'; e.co = B(*p)
        m = max(rx, ry, rz); e.radius = m * K
        e.size_x, e.size_y, e.size_z = rx / m, rz / m, ry / m      # blender axes: x, y(=-z3), z(=y3)
        e.use_negative = neg; e.stiffness = stiff
        if rot: e.rotation = rot
        return e

    def capsule(self, p0, p1, r, neg=False, stiff=2.0):
        a, b = B(*p0), B(*p1); d = b - a; L = d.length
        e = self.mb.elements.new(); e.type = 'CAPSULE'; e.co = (a + b) / 2; e.radius = r * K
        e.size_x = max(L / 2, 1e-4); e.use_negative = neg; e.stiffness = stiff
        e.rotation = Vector((1, 0, 0)).rotation_difference(d.normalized()) if L > 1e-6 else Quaternion()
        return e

    def chain(self, p0, p1, r0, r1, step=0.03, wobble=0.0, stiff=2.0):
        """Tapered lumpy limb: a run of balls from p0 to p1."""
        a, b = Vector(p0), Vector(p1); n = max(2, int((b - a).length / step))
        for i in range(n + 1):
            t = i / n; p = a.lerp(b, t)
            if wobble: p += Vector(((R() - .5) * wobble, 0, (R() - .5) * wobble))
            self.ball(tuple(p), r0 + (r1 - r0) * t * (0.9 + 0.2 * R()), stiff=stiff)

    def drip(self, p, length, r):
        """Run of wax hanging from p: a wobbling, thinning trickle ending in a heavy bead."""
        x, y, z = p
        n = max(3, int(length / 0.012))
        for i in range(n + 1):
            t = i / n
            self.ball((x + (R() - .5) * 0.004, y - length * t, z + (R() - .5) * 0.004), r * (1.0 - 0.45 * math.sin(t * math.pi)), stiff=1.6)
        self.ball((x, y - length, z + 0.002), r * 1.25, stiff=1.6)

    # real meshes -----------------------------------------------------
    def cone(self, p0, p1, r0, r1, colour, verts=6):
        a, b = B(*p0), B(*p1); d = b - a
        bpy.ops.mesh.primitive_cone_add(vertices=verts, radius1=r0, radius2=r1, depth=d.length, location=(a + b) / 2)
        ob = bpy.context.active_object
        ob.rotation_mode = 'QUATERNION'; ob.rotation_quaternion = Vector((0, 0, 1)).rotation_difference(d.normalized())
        self.extras.append((ob, colour))
        return ob

    def wick(self, root, direction, length, flame=True):
        d = Vector(direction).normalized(); tip = Vector(root) + d * length
        # slight bend: two segments
        mid = Vector(root) + d * (length * 0.55) + Vector(((R() - .5) * 0.03, 0, (R() - .5) * 0.03))
        self.cone(root, tuple(mid), 0.013, 0.009, WICK)
        self.cone(tuple(mid), tuple(tip), 0.009, 0.004, WICK)
        self.ball(root, 0.032)                      # wax collar where it sprouts
        self.soot.append(Vector(root))
        if flame: self.flames.append(tip + d * 0.02)

    # finishing -------------------------------------------------------
    def build(self, tris, disp=0.004, noise_scale=0.05, seed=0):
        bpy.ops.object.select_all(action='DESELECT')
        self.ob.select_set(True); bpy.context.view_layer.objects.active = self.ob
        bpy.ops.object.convert(target='MESH')
        ob = bpy.context.active_object; ob.name = self.name
        # roughen: lumpy, uneven wax
        tex = bpy.data.textures.new(self.name + '_n', 'CLOUDS'); tex.noise_scale = noise_scale; tex.noise_depth = 2
        m = ob.modifiers.new('disp', 'DISPLACE'); m.texture = tex; m.strength = disp; m.mid_level = 0.5
        sm = ob.modifiers.new('smooth', 'SMOOTH'); sm.factor = 0.5; sm.iterations = 2
        bpy.ops.object.modifier_apply(modifier='disp'); bpy.ops.object.modifier_apply(modifier='smooth')
        n = len(ob.data.polygons)
        tri_now = sum(len(p.vertices) - 2 for p in ob.data.polygons)
        if tri_now > tris:
            dm = ob.modifiers.new('dec', 'DECIMATE'); dm.ratio = tris / tri_now
            bpy.ops.object.modifier_apply(modifier='dec')
        self.paint_wax(ob, seed)
        # paint + join extras
        objs = [ob]
        for (x, colour) in self.extras:
            bpy.context.view_layer.objects.active = x
            bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
            self.paint_flat(x, colour); objs.append(x)
        bpy.ops.object.select_all(action='DESELECT')
        for o in objs: o.select_set(True)
        bpy.context.view_layer.objects.active = ob
        if len(objs) > 1: bpy.ops.object.join()
        ob = bpy.context.active_object; ob.name = self.name; ob.data.name = self.name
        bpy.ops.object.shade_smooth()
        for i, f in enumerate(self.flames):
            e = bpy.data.objects.new(f'flame_{self.name}_{i}', None); e.location = B(f.x, f.y, f.z); COL.objects.link(e)
        return ob

    def colour_layer(self, ob):
        me = ob.data
        if 'Col' not in me.color_attributes: me.color_attributes.new('Col', 'FLOAT_COLOR', 'POINT')
        me.color_attributes.active_color = me.color_attributes['Col']
        return me.color_attributes['Col']

    def paint_flat(self, ob, colour):
        ca = self.colour_layer(ob)
        for i in range(len(ob.data.vertices)): ca.data[i].color = (*colour, 1.0)

    def paint_wax(self, ob, seed):
        me = ob.data; ca = self.colour_layer(ob)
        bm = bmesh.new(); bm.from_mesh(me); bm.verts.ensure_lookup_table(); bm.normal_update()
        for v in bm.verts:
            co = v.co; p3 = Vector((co.x, co.z, -co.y))           # back to three.js space for the rules below
            t = noise.noise(co * 6 + Vector((seed, 0, 0))) * 0.5 + 0.5
            t2 = noise.noise(co * 22 + Vector((0, seed, 0))) * 0.5 + 0.5
            if t < 0.5: c = [a + (b - a) * (t * 2) for a, b in zip(WAX_GREY, WAX)]
            else: c = [a + (b - a) * ((t - .5) * 2) for a, b in zip(WAX, WAX_YEL)]
            c = [x * (0.85 + 0.3 * t2) for x in c]
            blot = noise.noise(co * 3.0 + Vector((0, 0, seed * 2))) * 0.5 + 0.5          # big grey-brown blotches
            if blot > 0.6: f = min(1.0, (blot - 0.6) * 3); c = [a * (1 - 0.45 * f) + b * 0.45 * f for a, b in zip(c, lin((0.3, 0.27, 0.22)))]
            streak = noise.noise(Vector((co.x * 40, co.y * 40, co.z * 2)) + Vector((seed, 0, 0)))   # vertical grime runs
            if streak > 0.35: c = [x * (1 - min(0.35, (streak - 0.35) * 1.2)) for x in c]
            # cavity: how far the neighbours sit "above" this vertex along its normal -> crevices darker
            if v.link_edges:
                cav = sum((e.other_vert(v).co - co).dot(v.normal) for e in v.link_edges) / len(v.link_edges)
                k = max(0.0, min(1.0, cav / 0.006))
                c = [x * (1 - 0.55 * k) for x in c]
                k2 = max(0.0, min(1.0, -cav / 0.006))
                c = [x * (1 + 0.15 * k2) for x in c]               # ridges catch a little more
            # underside darker (it hangs, it drips)
            c = [x * (0.75 + 0.25 * max(0.0, v.normal.z + 0.6) / 1.6) for x in c]
            for s in self.soot:
                d = (p3 - s).length
                if d < 0.08: f = (1 - d / 0.08) * 0.85; c = [a + (b - a) * f for a, b in zip(c, SOOT)]
                # soot runs down below each wick root
                dx = math.hypot(p3.x - s.x, p3.z - s.z); dy = s.y - p3.y
                if 0 < dy < 0.22 and dx < 0.03: f = (1 - dx / 0.03) * (1 - dy / 0.22) * 0.6; c = [a + (b - a) * f for a, b in zip(c, SOOT)]
            for (vp, vr) in self.voids:
                d = (p3 - Vector(vp)).length
                if d < vr: f = min(1.0, (1 - d / vr) * 1.6); c = [a + (b - a) * f for a, b in zip(c, VOID)]
            ca.data[v.index].color = (*c, 1.0)
        bm.free()


def mirror(ob, name):
    """Mirrored copy across x (three.js and Blender share the x axis)."""
    cp = ob.copy(); cp.data = ob.data.copy(); cp.name = name; cp.data.name = name; COL.objects.link(cp)
    cp.scale.x = -1
    bpy.ops.object.select_all(action='DESELECT'); cp.select_set(True); bpy.context.view_layer.objects.active = cp
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT'); bpy.ops.mesh.flip_normals()
    bpy.ops.object.mode_set(mode='OBJECT')
    return cp

# ================================================================== PARTS
# Rig numbers (must match src/enemy/model.js)
THIGH, SHIN, UPPER, FORE, CHEST_LEN, NECK_LEN = 0.66, 0.62, 0.68, 0.62, 0.86, 0.26

# ------------------------------------------------------------------ pelvis
p = Part('pelvis', res=0.008)
p.ell((0, 0.02, 0), 0.14, 0.12, 0.1)
for s in (1, -1):
    p.ball((0.12 * s, 0.04, 0.05), 0.045, stiff=3)                         # iliac crests jutting
    p.ell((0.1 * s, -0.05, -0.02), 0.07, 0.06, 0.07)
p.ball((0, 0.06, 0.1), 0.05, neg=True, stiff=1.5)                          # hollow under the belly
for i in range(10):
    a = R() * math.tau; rr = 0.13
    p.drip((math.sin(a) * rr, -0.04 - R() * 0.04, math.cos(a) * rr * 0.75), 0.08 + R() * 0.2, 0.016 + R() * 0.01)
p.build(1400, disp=0.009, seed=1)

# ------------------------------------------------------------------ chest: starved, hunched, wick-quilled
c = Part('chest', res=0.009)
c.ell((0, 0.17, 0.0), 0.085, 0.13, 0.07)                                   # pinched waist
c.ell((0, 0.53, -0.01), 0.18, 0.21, 0.115)                                 # rib cage
c.ell((0, 0.74, -0.06), 0.2, 0.12, 0.11)                                   # hunched shoulder mass
c.ell((0, 0.75, -0.11), 0.15, 0.13, 0.09)                                  # hump
c.ball((0, 0.24, 0.1), 0.07, neg=True, stiff=1.2)                          # sunken belly
c.ball((0, 0.42, 0.13), 0.04, neg=True, stiff=1.0)                         # hollow under the sternum
for y in [0.03 + i * 0.052 for i in range(17)]:                            # spine knuckles
    z = -0.07 - 0.07 * min(1.0, y / 0.6)
    c.ball((0, y, z), 0.026, stiff=3)
for s in (1, -1):
    for k, y in enumerate([0.36, 0.42, 0.48, 0.54, 0.6, 0.66]):             # ribs: arcs from spine to sternum
        w = 0.17 - abs(y - 0.52) * 0.35
        c.capsule((0.04 * s, y + 0.02, -0.1), (w * s, y - 0.01, -0.04), 0.013, stiff=3)
        c.capsule((w * s, y - 0.01, -0.04), (w * 0.9 * s, y - 0.03, 0.06), 0.013, stiff=3)
        c.capsule((w * 0.9 * s, y - 0.03, 0.06), (0.03 * s, y - 0.05, 0.11), 0.012, stiff=3)
    c.ell((0.1 * s, 0.64, -0.14), 0.07, 0.09, 0.025, rot=None)              # shoulder blades
    c.ball((0.23 * s, 0.78, -0.01), 0.07, stiff=2.5)                        # shoulder knobs
    c.capsule((0.02 * s, 0.83, 0.07), (0.2 * s, 0.82, 0.02), 0.016, stiff=3)  # collarbones
    c.ball((0.12 * s, 0.84, 0.05), 0.03, neg=True, stiff=1.0)              # hollows above the collarbones
# heavy runs of wax down the front and flanks, lopsided
for (x, y, z, l) in [(0.07, 0.66, 0.11, 0.24), (-0.05, 0.52, 0.12, 0.3), (0.16, 0.58, 0.07, 0.34), (-0.15, 0.72, 0.06, 0.2), (0.02, 0.3, 0.09, 0.22), (-0.11, 0.4, 0.09, 0.28)]:
    c.capsule((x, y, z), (x, y - l, z + 0.01), 0.02)
    c.ball((x, y - l, z + 0.01), 0.026)
for i in range(18):
    a = (R() - 0.5) * math.pi * 1.6 + (math.pi if i % 2 else 0); y = 0.15 + R() * 0.6
    rr = 0.14 + y * 0.07
    c.drip((math.sin(a) * rr, y, math.cos(a) * rr * 0.7), 0.04 + R() * 0.12, 0.012 + R() * 0.008)
# wicks: blackened quills out of the shoulders and back, leaning back and out
spots = []
for s in (1, -1):
    spots += [(0.17 * s, 0.86, -0.03, 0.4 * s, 0.32), (0.23 * s, 0.82, -0.08, 0.8 * s, 0.26), (0.1 * s, 0.88, -0.07, 0.2 * s, 0.42),
              (0.08 * s, 0.72, -0.16, 0.35 * s, 0.38), (0.14 * s, 0.57, -0.14, 0.65 * s, 0.3), (0.05 * s, 0.44, -0.12, 0.3 * s, 0.24),
              (0.19 * s, 0.68, -0.1, 0.9 * s, 0.22)]
spots += [(0.0, 0.8, -0.17, 0.0, 0.45), (0.02, 0.63, -0.16, 0.05, 0.34), (-0.01, 0.5, -0.14, -0.05, 0.26)]
for i, (x, y, z, out, L) in enumerate(spots):
    back = z < -0.1
    d = Vector((out * 0.55, 1.0, -0.9 if back else -0.35)) + Vector(((R() - .5) * 0.25, 0, (R() - .5) * 0.2))
    c.wick((x, y, z), tuple(d), L * (0.85 + R() * 0.4), flame=(i % 4 != 2))
c.build(6000, disp=0.012, noise_scale=0.05, seed=2)

# ------------------------------------------------------------------ neck: corded, stretched
n = Part('neck', res=0.006)
n.chain((0, -0.05, 0), (0, NECK_LEN + 0.02, 0.01), 0.05, 0.04, step=0.02)
for s in (1, -1):
    n.capsule((0.03 * s, -0.02, 0.035), (0.012 * s, NECK_LEN, 0.03), 0.014, stiff=3)   # tendons
n.capsule((0, -0.03, -0.04), (0, NECK_LEN - 0.02, -0.035), 0.016, stiff=3)
for i in range(5): n.drip(((R() - .5) * 0.06, 0.06 + R() * 0.14, 0.035), 0.05 + R() * 0.08, 0.011)
n.build(800, disp=0.003, seed=3)

# ------------------------------------------------------------------ head: long sagging skull, pits for eyes,
# a vertical gash of a mouth from chin to brow lined with small human teeth, a crown of burning wicks
h = Part('head', res=0.0055)
h.ell((0, 0.17, -0.01), 0.105, 0.17, 0.12)                                  # long skull
h.ell((0, 0.02, 0.04), 0.075, 0.1, 0.075)                                    # drooping jaw mass
h.ell((0, 0.235, 0.075), 0.1, 0.035, 0.055)                                   # heavy brow
h.ell((0.06, 0.05, 0.03), 0.05, 0.09, 0.05)                                   # melted slump down one cheek
h.drip((0.07, 0.0, 0.03), 0.16, 0.024)
for s in (1, -1):
    h.ell((0.075 * s, 0.11, 0.06), 0.03, 0.05, 0.03)                         # cheekbones
    pass
# no eyes: a scatter of small deep burn holes across the brow and temples, as if wicks once grew there
for (hx, hy, hz, hr) in [(0.055, 0.2, 0.105, 0.016), (-0.04, 0.22, 0.11, 0.013), (0.085, 0.16, 0.07, 0.012), (-0.08, 0.18, 0.075, 0.015), (0.02, 0.27, 0.09, 0.011), (-0.065, 0.26, 0.06, 0.01)]:
    h.ball((hx, hy, hz + 0.01), hr, neg=True, stiff=1.2)
    h.voids.append(((hx, hy, hz), hr * 2.4))
    h.drip((0.05 * s, 0.15, 0.118), 0.1 + R() * 0.05, 0.011)                   # wax tears
# mouth: a vertical gash from the chin to the brow, widest in the middle, wax lips curling out, crowded with
# small human teeth of uneven size (a few missing)
G0, G1 = -0.05, 0.16
for k in range(9):
    t = k / 8; y = G0 + (G1 - G0) * t; w = 0.008 + 0.022 * math.sin(t * math.pi)
    zf = 0.098 + 0.03 * t
    h.ball((0, y, zf), w, neg=True, stiff=1.0)
    if k < 8:                                                                           # lips: a curled wax rim
        t2 = (k + 1) / 8; y2 = G0 + (G1 - G0) * t2; w2 = 0.008 + 0.022 * math.sin(t2 * math.pi); z2 = 0.098 + 0.03 * t2
        for side in (1, -1):
            h.capsule((side * (w + 0.011), y, zf + 0.003), (side * (w2 + 0.011), y2, z2 + 0.003), 0.0075, stiff=2.2)
h.voids.append(((0, 0.06, 0.11), 0.07)); h.voids.append(((0, -0.02, 0.095), 0.05)); h.voids.append(((0, 0.13, 0.12), 0.04))
for side in (1, -1):
    for k in range(10):
        if R() < 0.15: continue                                                         # gaps
        t = (k + 0.5) / 10; y = G0 + 0.01 + (G1 - G0 - 0.02) * t; w = 0.008 + 0.022 * math.sin(t * math.pi)
        L = 0.4 + 0.6 * R(); zf = 0.098 + 0.03 * t
        root = (side * (w + 0.004), y, zf - 0.004); tip = (side * (w * (1 - L * 0.85)), y + (R() - .5) * 0.012, zf + 0.004)
        h.cone(root, tip, 0.0045 + 0.003 * R(), 0.0008, TOOTH, verts=5)
for i in range(5): h.drip(((R() - .5) * 0.1, -0.06 + R() * 0.02, 0.03 + R() * 0.04), 0.06 + R() * 0.12, 0.012)
# crown of wicks
for i, ang in enumerate([-0.9, -0.45, 0.0, 0.45, 0.9]):
    root = (math.sin(ang) * 0.06, 0.3 - abs(ang) * 0.03, -0.03 - abs(ang) * 0.02)
    h.wick(root, (math.sin(ang) * 0.6, 1.0, -0.55), 0.12 + R() * 0.08, flame=True)
h.build(4200, disp=0.0025, noise_scale=0.035, seed=4)

# ------------------------------------------------------------------ arms
ua = Part('upperArm_P', res=0.006)
ua.chain((0, 0.02, 0), (0, -UPPER, 0), 0.05, 0.034, step=0.025, wobble=0.006)
ua.ball((0, -UPPER, -0.01), 0.045, stiff=3)                                 # bony elbow
ua.capsule((0.02, -0.08, 0.02), (0.015, -0.5, 0.025), 0.016, stiff=3)       # stringy muscle
for i in range(4): ua.drip(((R() - .5) * 0.06, -0.12 - R() * 0.4, (R() - .5) * 0.06), 0.05 + R() * 0.12, 0.011)
ua_ob = ua.build(1000, disp=0.003, seed=5)
mirror(ua_ob, 'upperArm_N')

fa = Part('forearm_P', res=0.0055)
fa.chain((0, 0.0, 0), (0, -FORE, 0), 0.04, 0.024, step=0.022, wobble=0.005)
fa.capsule((0.015, -0.05, 0.0), (0.012, -FORE + 0.05, 0.01), 0.013, stiff=3)
fa.ball((0, -FORE, 0), 0.03, stiff=3)                                       # knobbly wrist
for i in range(3): fa.drip(((R() - .5) * 0.05, -0.1 - R() * 0.4, (R() - .5) * 0.05), 0.05 + R() * 0.1, 0.01)
fa_ob = fa.build(900, disp=0.0025, seed=7)
mirror(fa_ob, 'forearm_N')

hd = Part('hand_P', res=0.0035)
hd.ell((0, -0.06, 0), 0.042, 0.07, 0.02)
for f in range(5):
    thumb = f == 4
    fx = -0.042 if thumb else (f - 1.5) * 0.022
    L1 = 0.09 if thumb else 0.16 + (0.03 if f in (1, 2) else 0)
    L2 = 0.08 if thumb else 0.15 + (0.025 if f in (1, 2) else 0)
    spread = 0.6 if thumb else (f - 1.5) * 0.09
    bend1 = -0.35 if thumb else -0.2 - R() * 0.1
    bend2 = -0.55 - R() * 0.25
    base = Vector((fx, -0.04 if thumb else -0.12, 0.025 if thumb else 0.0))
    d1 = Vector((math.sin(spread) * 0.3, -1.0, -math.sin(bend1))).normalized()
    j1 = base + d1 * L1
    d2 = Vector((d1.x, d1.y * math.cos(bend2), d1.z - math.sin(bend2) * 0.9)).normalized()
    j2 = j1 + d2 * L2
    hd.chain(tuple(base), tuple(j1), 0.011, 0.009, step=0.01)
    hd.ball(tuple(j1), 0.011, stiff=3)                                         # knuckle
    hd.chain(tuple(j1), tuple(j2), 0.009, 0.005, step=0.009)
    hd.cone(tuple(j2), tuple(j2 + d2 * 0.035), 0.006, 0.0005, CLAW, verts=5)    # black claw
hd_ob = hd.build(1600, disp=0.0012, noise_scale=0.02, seed=9)
mirror(hd_ob, 'hand_N')

# ------------------------------------------------------------------ legs
th = Part('thigh_P', res=0.007)
th.chain((0, 0.02, 0), (0, -THIGH, 0), 0.066, 0.042, step=0.028, wobble=0.008)
th.ball((0, -THIGH, 0.02), 0.05, stiff=3)                                   # knee
for i in range(3): th.drip(((R() - .5) * 0.08, -0.1 - R() * 0.35, (R() - .5) * 0.08), 0.06 + R() * 0.14, 0.013)
th_ob = th.build(1000, disp=0.004, seed=11)
mirror(th_ob, 'thigh_N')

sh = Part('shin_P', res=0.0055)
sh.chain((0, 0.0, 0), (0, -SHIN + 0.02, 0), 0.044, 0.03, step=0.024, wobble=0.006)
sh.capsule((0, -0.04, 0.03), (0, -SHIN + 0.05, 0.03), 0.014, stiff=3)       # shin bone ridge
sh.ell((0, -SHIN + 0.005, 0.06), 0.048, 0.03, 0.1)                           # long fused club foot
sh.ell((0, -SHIN - 0.015, 0.16), 0.055, 0.022, 0.06)                          # wax puddling forward
for k in (-1, 0, 1):                                                         # three fused toes ending in claws
    a = Vector((0.022 * k, -SHIN - 0.01, 0.17)); b = a + Vector((0.012 * k, -0.01, 0.07))
    sh.capsule(tuple(a), tuple(b), 0.012, stiff=3)
    sh.cone(tuple(b), tuple(b + Vector((0.004 * k, -0.012, 0.035))), 0.007, 0.0008, CLAW, verts=5)
for i in range(3): sh.drip(((R() - .5) * 0.06, -0.1 - R() * 0.3, (R() - .5) * 0.06), 0.05 + R() * 0.1, 0.011)
sh_ob = sh.build(1300, disp=0.003, seed=13)
mirror(sh_ob, 'shin_N')

# ------------------------------------------------------------------ export
for o in list(COL.objects):
    if o.type == 'META': bpy.data.objects.remove(o)
for o in COL.objects:
    if o.type == 'MESH' and not o.data.materials:
        m = bpy.data.materials.get('wax') or bpy.data.materials.new('wax'); o.data.materials.append(m)
bpy.ops.object.select_all(action='SELECT')
os.makedirs(os.path.dirname(OUT), exist_ok=True)
bpy.ops.export_scene.gltf(filepath=OUT, export_format='GLB', use_selection=True, export_apply=True, export_yup=True,
                          export_materials='PLACEHOLDER', export_vertex_color='ACTIVE', export_all_vertex_colors=False,
                          export_active_vertex_color_when_no_material=True, export_normals=True, export_texcoords=False)
total = 0
for o in sorted(COL.objects, key=lambda o: o.name):
    if o.type == 'MESH':
        t = sum(len(p.vertices) - 2 for p in o.data.polygons); total += t
        print(f'{o.name:12s} {t:6d} tris')
print('total tris', total, '| flames', sum(1 for o in COL.objects if o.name.startswith('flame_')))
print('wrote', OUT, os.path.getsize(OUT), 'bytes')

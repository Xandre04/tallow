# Builds the Tallow Man's body parts in Blender and exports assets/models/tallow.glb.
#   pip install bpy   then   python blender/tallow_man.py      (or: blender -b -P blender/tallow_man.py)
#
# Every part is modelled in its own bone's local frame (the rig lives in src/enemy/model.js), in three.js axes:
# y up, +z = the way it faces, +x = its left-hand side. Left (+x, "P") and right (-x, "N") parts are built
# separately so the two sides differ.
# Blender is z-up, so a three.js point (x, y, z) is placed at Blender (x, -z, y); the glTF exporter converts back.
#
# The figure: a starved, too-tall man of rendered tallow, stooped, with arms that hang to the knees, a long corded
# neck and a crown of burning wicks. Its face is a real human face sinking into the wax: one side still a man's
# (brow, nose, cheek, a burnt-out eye socket), the other side slumped away to the charred wick "bones" beneath,
# and the jaw hanging far too low with strings of wax stretched across the open mouth. The faces and hands of the
# workers it was rendered from press out of its belly, back, arm and thigh. Its ribs are blackened wick showing
# through thin wax, and a dull ember glows inside it (eye sockets, mouth, the gaps between the ribs).
#
# Technique: each part is a cluster of metaballs (bones, ribs, sagging masses, drips, reliefs) so everything fuses
# like soft wax; negative metaballs carve sockets, mouths and rib gaps. The metaballs are converted to a mesh,
# roughened with a noise displacement, decimated to a game budget and vertex-coloured in Python (wax tones, cavity
# darkening, soot, charred wick lines, black voids). The vertex colour's ALPHA is an ember-glow mask that the game's
# shader turns into emission. Wicks, teeth and claws are small real meshes joined on.
# Empties named flame_<part>_<n> mark where the game draws wick flames.
import bpy, bmesh, math, os, random
from mathutils import Vector, Quaternion, Matrix, noise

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

def mix(a, b, f):
    return [x + (y - x) * f for x, y in zip(a, b)]

WAX = lin((0.5, 0.46, 0.36)); WAX_GREY = lin((0.36, 0.35, 0.31)); WAX_YEL = lin((0.6, 0.52, 0.34))
SKIN = lin((0.6, 0.5, 0.42))                      # the face that is still a face: a dead man's pinker grey
THIN = lin((0.74, 0.6, 0.38))                     # thin wax over the ember: warmer, lighter
SOOT = lin((0.16, 0.14, 0.11)); VOID = lin((0.03, 0.022, 0.015)); WICK = lin((0.05, 0.04, 0.03))
CHAR = lin((0.09, 0.07, 0.055))                   # charred wick-bone showing through
TOOTH = lin((0.7, 0.63, 0.47)); CLAW = lin((0.1, 0.085, 0.07))

# ------------------------------------------------------------------ metaball part builder
# A lone metaball's surface sits at ~0.575 x its radius (stiffness 2, threshold 0.6; measured). Radii in this file
# are the visible sizes, so elements get K x that radius, which also makes neighbours fuse like soft wax.
K = 1.74

class Frame:
    """Local frame on a body surface for reliefs: r (sideways), v (up), n (out of the surface)."""
    def __init__(self, c, n, up=(0, 1, 0), roll=0.0):
        self.c = Vector(c); n = Vector(n).normalized(); v = Vector(up)
        v = (v - n * v.dot(n)).normalized(); r = v.cross(n).normalized()
        if roll:
            q = Quaternion(n, roll); r = q @ r; v = q @ v
        self.r, self.v, self.n = r, v, n

    def p(self, a, b, c):
        return tuple(self.c + self.r * a + self.v * b + self.n * c)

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
        self.glows = []         # (point, radius, strength) -> ember glow (vertex alpha)
        self.chars = []         # (a, b, radius) segments -> charred wick colour
        self.thins = []         # (point, radius) -> thin warm wax, faint glow
        self.skins = []         # (point, radius) -> the human face's tone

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

    def ellf(self, f, a, b, c, ra, rb, rc, neg=False, stiff=2.0):
        """Ellipsoid in a Frame: centre (a, b, c), radii along r, v, n."""
        cols = [B(*f.r), B(*(-f.n)), B(*f.v)]                       # element local x, y(=-z3), z(=y3)
        M = Matrix((cols[0], cols[1], cols[2])).transposed()
        e = self.mb.elements.new(); e.type = 'ELLIPSOID'; e.co = B(*f.p(a, b, c))
        m = max(ra, rb, rc); e.radius = m * K
        e.size_x, e.size_y, e.size_z = ra / m, rc / m, rb / m
        e.rotation = M.to_quaternion(); e.use_negative = neg; e.stiffness = stiff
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

    def lumps(self, p0, p1, n, r0, r1, spread):
        """Melted bulges and sagging gobbets of wax stuck along a limb, mostly on its back and sides."""
        a, b = Vector(p0), Vector(p1)
        for i in range(n):
            t = R(); p = a.lerp(b, t); ang = R() * math.tau
            off = Vector((math.cos(ang) * spread, -R() * 0.02, math.sin(ang) * spread * 0.8 - 0.3 * spread))
            r = r0 + (r1 - r0) * R()
            self.ell(tuple(p + off), r, r * (1.4 + 1.2 * R()), r)
            if R() < 0.5: self.drip(tuple(p + off - Vector((0, r * 0.8, 0))), 0.03 + R() * 0.08, r * 0.35)

    def strand(self, p0, p1, r, sag=0.0):
        """A string of wax stretched between two points, thinnest in the middle, sagging."""
        a, b = Vector(p0), Vector(p1); n = max(3, int((b - a).length / 0.008))
        for i in range(n + 1):
            t = i / n; p = a.lerp(b, t) + Vector((0, -sag * math.sin(t * math.pi), 0))
            self.ball(tuple(p), r * (1.0 - 0.6 * math.sin(t * math.pi)), stiff=1.6)

    # ---- reliefs: the people it was made from ----
    def face(self, f, s, scream=1.0, glow=0.35):
        """A human face pressing out of the wax, in Frame f, about 2.6*s tall. Open mouth, empty eyes."""
        self.ellf(f, 0, 0, -0.1 * s, 0.5 * s, 0.68 * s, 0.32 * s)                  # the face pushing through
        self.capsule(f.p(-0.3 * s, 0.25 * s, 0.14 * s), f.p(0.3 * s, 0.25 * s, 0.14 * s), 0.09 * s, stiff=2.5)   # brow
        for sd in (1, -1):
            self.ball(f.p(sd * 0.19 * s, 0.1 * s, 0.17 * s), 0.1 * s, neg=True, stiff=1.4)   # sockets
            self.voids.append((f.p(sd * 0.19 * s, 0.1 * s, 0.12 * s), 0.12 * s))
            self.ball(f.p(sd * 0.24 * s, -0.08 * s, 0.12 * s), 0.1 * s)                       # cheekbones
        self.capsule(f.p(0, 0.15 * s, 0.17 * s), f.p(0, -0.1 * s, 0.25 * s), 0.055 * s, stiff=2.5)   # nose
        self.ball(f.p(0, -0.12 * s, 0.24 * s), 0.07 * s)
        self.ellf(f, 0, -0.36 * s, 0.14 * s, 0.13 * s, 0.13 * s + 0.08 * s * scream, 0.16 * s, neg=True, stiff=1.3)   # mouth
        self.ellf(f, 0, -0.36 * s, 0.08 * s, 0.2 * s, 0.17 * s + 0.08 * s * scream, 0.1 * s, stiff=2.2)               # lips
        self.ball(f.p(0, -0.62 * s - 0.06 * s * scream, 0.05 * s), 0.12 * s)                                                # chin
        self.voids.append((f.p(0, -0.36 * s, 0.1 * s), 0.16 * s))
        self.glows.append((f.p(0, -0.36 * s, 0.06 * s), 0.16 * s, glow))
        self.skins.append((f.p(0, 0, 0.1 * s), 0.7 * s))

    def hand_relief(self, f, s, spread=0.25):
        """A hand pressed flat against the wax from the inside: palm and splayed fingers."""
        self.ellf(f, 0, 0, 0.0, 0.42 * s, 0.5 * s, 0.14 * s)
        for k in range(4):
            a = (k - 1.5) * spread; base = Vector((math.sin(a) * 0.5 * s + (k - 1.5) * 0.1 * s, 0.45 * s, 0.05 * s))
            d = Vector((math.sin(a), math.cos(a), 0)); L = (0.75 + (0.15 if k in (1, 2) else 0)) * s
            tip = base + d * L + Vector((0, 0, -0.05 * s))
            self.capsule(f.p(*base), f.p(*tip), 0.075 * s, stiff=2.6)
            self.ball(f.p(*(base + d * L * 0.5 + Vector((0, 0, 0.02 * s)))), 0.085 * s, stiff=3)
        self.capsule(f.p(-0.35 * s, -0.1 * s, 0.03 * s), f.p(-0.75 * s, 0.25 * s, -0.02 * s), 0.08 * s, stiff=2.6)  # thumb
        self.skins.append((f.p(0, 0.3 * s, 0.05 * s), 0.9 * s))

    # real meshes -----------------------------------------------------
    def cone(self, p0, p1, r0, r1, colour, verts=6):
        a, b = B(*p0), B(*p1); d = b - a
        bpy.ops.mesh.primitive_cone_add(vertices=verts, radius1=r0, radius2=r1, depth=d.length, location=(a + b) / 2)
        ob = bpy.context.active_object
        ob.rotation_mode = 'QUATERNION'; ob.rotation_quaternion = Vector((0, 0, 1)).rotation_difference(d.normalized())
        self.extras.append((ob, colour))
        return ob

    def wick(self, root, direction, length, flame=True, r=0.013):
        d = Vector(direction).normalized(); tip = Vector(root) + d * length
        mid = Vector(root) + d * (length * 0.55) + Vector(((R() - .5) * 0.03, 0, (R() - .5) * 0.03))
        self.cone(root, tuple(mid), r, r * 0.7, WICK)
        self.cone(tuple(mid), tuple(tip), r * 0.7, r * 0.3, WICK)
        self.ball(root, r * 2.4)                      # wax collar where it sprouts
        self.soot.append(Vector(root))
        if flame: self.flames.append(tip + d * 0.02)

    # finishing -------------------------------------------------------
    def build(self, tris, disp=0.004, noise_scale=0.05, seed=0):
        bpy.ops.object.select_all(action='DESELECT')
        self.ob.select_set(True); bpy.context.view_layer.objects.active = self.ob
        bpy.ops.object.convert(target='MESH')
        ob = bpy.context.active_object; ob.name = self.name
        tex = bpy.data.textures.new(self.name + '_n', 'CLOUDS'); tex.noise_scale = noise_scale; tex.noise_depth = 2
        m = ob.modifiers.new('disp', 'DISPLACE'); m.texture = tex; m.strength = disp; m.mid_level = 0.5
        sm = ob.modifiers.new('smooth', 'SMOOTH'); sm.factor = 0.5; sm.iterations = 2
        bpy.ops.object.modifier_apply(modifier='disp'); bpy.ops.object.modifier_apply(modifier='smooth')
        tri_now = sum(len(p.vertices) - 2 for p in ob.data.polygons)
        if tri_now > tris:
            dm = ob.modifiers.new('dec', 'DECIMATE'); dm.ratio = tris / tri_now
            bpy.ops.object.modifier_apply(modifier='dec')
        self.paint_wax(ob, seed)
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
        for i in range(len(ob.data.vertices)): ca.data[i].color = (*colour, 0.0)

    def paint_wax(self, ob, seed):
        me = ob.data; ca = self.colour_layer(ob)
        bm = bmesh.new(); bm.from_mesh(me); bm.verts.ensure_lookup_table(); bm.normal_update()
        for v in bm.verts:
            co = v.co; p3 = Vector((co.x, co.z, -co.y))           # back to three.js space for the rules below
            t = noise.noise(co * 6 + Vector((seed, 0, 0))) * 0.5 + 0.5
            t2 = noise.noise(co * 22 + Vector((0, seed, 0))) * 0.5 + 0.5
            if t < 0.5: c = mix(WAX_GREY, WAX, t * 2)
            else: c = mix(WAX, WAX_YEL, (t - .5) * 2)
            c = [x * (0.85 + 0.3 * t2) for x in c]
            glow = 0.0
            for (sp, sr) in self.skins:
                d = (p3 - Vector(sp)).length
                if d < sr: c = mix(c, [x * (0.85 + 0.3 * t2) for x in SKIN], (1 - d / sr) * 0.7)
            blot = noise.noise(co * 3.0 + Vector((0, 0, seed * 2))) * 0.5 + 0.5          # big grey-brown blotches
            if blot > 0.5: f = min(1.0, (blot - 0.5) * 3); c = mix(c, lin((0.2, 0.17, 0.13)), 0.7 * f)
            streak = noise.noise(Vector((co.x * 40, co.y * 40, co.z * 2)) + Vector((seed, 0, 0)))   # vertical grime runs
            if streak > 0.3: c = [x * (1 - min(0.5, (streak - 0.3) * 1.5)) for x in c]
            for (tp, tr) in self.thins:                                   # thin wax over the ember inside
                d = (p3 - Vector(tp)).length
                if d < tr: f = 1 - d / tr; c = mix(c, THIN, 0.6 * f); glow = max(glow, 0.22 * f)
            if v.link_edges:                                              # cavity darkening, ridges a touch lighter
                cav = sum((e.other_vert(v).co - co).dot(v.normal) for e in v.link_edges) / len(v.link_edges)
                k = max(0.0, min(1.0, cav / 0.006))
                c = [x * (1 - 0.7 * k) for x in c]
                k2 = max(0.0, min(1.0, -cav / 0.006))
                c = [x * (1 + 0.15 * k2) for x in c]
            c = [x * (0.75 + 0.25 * max(0.0, v.normal.z + 0.6) / 1.6) for x in c]   # underside darker
            for s in self.soot:
                d = (p3 - s).length
                if d < 0.08: f = (1 - d / 0.08) * 0.85; c = mix(c, SOOT, f)
                dx = math.hypot(p3.x - s.x, p3.z - s.z); dy = s.y - p3.y
                if 0 < dy < 0.22 and dx < 0.03: f = (1 - dx / 0.03) * (1 - dy / 0.22) * 0.6; c = mix(c, SOOT, f)
            for (a, b, r) in self.chars:                                  # wick-bone lines
                a, b = Vector(a), Vector(b); ab = b - a
                t = max(0.0, min(1.0, (p3 - a).dot(ab) / max(ab.length_squared, 1e-9)))
                d = (p3 - (a + ab * t)).length
                if d < r: f = min(1.0, (1 - d / r) * 2.0); c = mix(c, CHAR, f * 0.92); glow *= 1 - f
            for (vp, vr) in self.voids:
                d = (p3 - Vector(vp)).length
                if d < vr: f = min(1.0, (1 - d / vr) * 1.6); c = mix(c, VOID, f)
            for (gp, gr, gs) in self.glows:
                d = (p3 - Vector(gp)).length
                if d < gr: glow = max(glow, gs * min(1.0, (1 - d / gr) * 1.5))
            ca.data[v.index].color = (*c, min(1.0, glow))
        bm.free()


# ================================================================== PARTS
# Rig numbers (must match src/enemy/model.js)
THIGH, SHIN, UPPER, FORE, CHEST_LEN, NECK_LEN = 0.76, 0.72, 0.8, 0.76, 0.92, 0.46
SH_X = 0.2

def side_name(base, s): return base + ('_P' if s > 0 else '_N')

# ------------------------------------------------------------------ pelvis: narrow, bony, sagging
p = Part('pelvis', res=0.008)
p.ell((0, 0.02, 0), 0.105, 0.11, 0.085)
for s in (1, -1):
    p.ball((0.105 * s, 0.06, 0.04), 0.04, stiff=3)                          # iliac crests jutting
    p.ell((0.085 * s, -0.05, -0.015), 0.06, 0.06, 0.065)
p.ball((0, 0.07, 0.09), 0.05, neg=True, stiff=1.5)                          # hollow under the belly
p.hand_relief(Frame((-0.08, 0.0, 0.07), (-0.6, -0.2, 0.8), up=(0.3, 1, 0), roll=0.5), 0.075)   # a hand clawing out of the hip
for i in range(12):
    a = R() * math.tau; rr = 0.11
    p.drip((math.sin(a) * rr, -0.04 - R() * 0.04, math.cos(a) * rr * 0.75), 0.08 + R() * 0.22, 0.014 + R() * 0.01)
p.build(1300, disp=0.008, seed=1)

# ------------------------------------------------------------------ chest: starved, hunched; wick ribs under thin wax
c = Part('chest', res=0.0075)
c.ell((0, 0.17, -0.01), 0.07, 0.14, 0.055)                                  # pinched waist
c.ell((0, 0.53, -0.02), 0.145, 0.21, 0.1)                                   # narrow rib cage
c.ell((0, 0.76, -0.06), 0.15, 0.11, 0.1)                                    # shoulder mass
c.ell((0, 0.78, -0.12), 0.13, 0.13, 0.085)                                  # hump
c.ball((0, 0.25, 0.08), 0.065, neg=True, stiff=1.2)                         # sunken belly
c.ball((0, 0.41, 0.11), 0.035, neg=True, stiff=1.0)                         # hollow under the sternum
c.capsule((0, 0.43, 0.095), (0, 0.78, 0.085), 0.016, stiff=3)               # sternum
for y in [0.03 + i * 0.05 for i in range(19)]:                              # spine knuckles, sharp
    z = -0.06 - 0.09 * min(1.0, y / 0.65)
    c.ball((0, y, z), 0.024, stiff=3.2)
    c.chars.append(((0, y, z - 0.02), (0, y, z - 0.02), 0.012))
RIBS = [0.37, 0.43, 0.49, 0.55, 0.61, 0.67, 0.73]
for s in (1, -1):
    for k, y in enumerate(RIBS):                                            # ribs of wick: arcs from spine to sternum
        w = 0.142 - abs(y - 0.53) * 0.28
        pts = [(0.03 * s, y + 0.02, -0.11), (w * s, y - 0.01, -0.05), (w * 0.95 * s, y - 0.04, 0.04), (0.03 * s, y - 0.07, 0.1)]
        for a, b in zip(pts, pts[1:]):
            c.capsule(a, b, 0.011, stiff=3)
            c.chars.append((a, b, 0.02))
        if k < len(RIBS) - 1:                                               # gaps where the wax has gone thin / through
            g = (w * 0.98 * s, y - 0.045, 0.0)
            if (k + (s > 0)) % 2 == 0:
                c.ball(g, 0.017, neg=True, stiff=1.4)
                c.voids.append((g, 0.03)); c.glows.append((g, 0.045, 0.85))
            else:
                c.thins.append((Vector((g[0] * 1.05, g[1], 0.02)), 0.06))
    c.ell((0.09 * s, 0.66, -0.135), 0.06, 0.09, 0.022)                      # shoulder blades
    c.ball((0.12 * s, 0.6, -0.15), 0.02, stiff=3)                           # their points
    c.ball((SH_X * s, 0.81, -0.01), 0.05, stiff=2.6)                        # shoulder knobs
    c.ball((SH_X * s + 0.02 * s, 0.84, 0.0), 0.022, stiff=3.5)              # the bone end poking through
    c.capsule((0.03 * s, 0.9, -0.03), (0.17 * s, 0.84, -0.02), 0.04)        # sloping trapezius
    c.capsule((0.02 * s, 0.87, 0.06), (0.18 * s, 0.82, 0.02), 0.013, stiff=3)  # collarbones
    c.ball((0.1 * s, 0.87, 0.05), 0.026, neg=True, stiff=1.0)
# the ember inside, showing faintly through the thin wax below the ribs
c.thins.append((Vector((0, 0.32, 0.08)), 0.09)); c.thins.append((Vector((0.05, 0.47, 0.11)), 0.07))
# a face pressing out of the belly, mouth wide; a hand on the left flank; another face on the back
c.face(Frame((0.0, 0.25, 0.075), (0, -0.1, 1)), 0.05, scream=1.0, glow=0.5)
c.hand_relief(Frame((0.12, 0.42, 0.06), (0.85, 0, 0.5), up=(0.2, 1, 0), roll=-0.4), 0.06)
c.face(Frame((-0.04, 0.5, -0.12), (-0.2, 0.1, -1)), 0.048, scream=0.6, glow=0.3)
c.hand_relief(Frame((0.07, 0.3, -0.07), (0.4, -0.1, -1), roll=0.6), 0.055)
# heavy runs of wax down the front and flanks, lopsided
for (x, y, z, l) in [(0.07, 0.7, 0.09, 0.24), (-0.06, 0.6, 0.1, 0.32), (0.13, 0.62, 0.06, 0.36), (-0.13, 0.76, 0.05, 0.2), (-0.09, 0.4, 0.08, 0.3)]:
    c.capsule((x, y, z), (x, y - l, z + 0.01), 0.016)
    c.ball((x, y - l, z + 0.01), 0.022)
for i in range(18):
    a = (R() - 0.5) * math.pi * 1.6 + (math.pi if i % 2 else 0); y = 0.15 + R() * 0.62
    rr = 0.12 + y * 0.05
    c.drip((math.sin(a) * rr, y, math.cos(a) * rr * 0.7), 0.04 + R() * 0.14, 0.011 + R() * 0.007)
# wicks: blackened quills out of the shoulders and back, leaning back and out
spots = []
for s in (1, -1):
    spots += [(0.15 * s, 0.9, -0.04, 0.4 * s, 0.34), (0.2 * s, 0.85, -0.09, 0.8 * s, 0.26), (0.08 * s, 0.92, -0.08, 0.2 * s, 0.44),
              (0.07 * s, 0.76, -0.17, 0.35 * s, 0.38), (0.11 * s, 0.6, -0.15, 0.65 * s, 0.28)]
spots += [(0.0, 0.84, -0.18, 0.0, 0.48), (0.02, 0.66, -0.17, 0.05, 0.34), (-0.01, 0.5, -0.15, -0.05, 0.26)]
for i, (x, y, z, out, L) in enumerate(spots):
    back = z < -0.1
    d = Vector((out * 0.55, 1.0, -0.9 if back else -0.35)) + Vector(((R() - .5) * 0.25, 0, (R() - .5) * 0.2))
    c.wick((x, y, z), tuple(d), L * (0.85 + R() * 0.4), flame=(i % 4 != 2))
c.build(7000, disp=0.009, noise_scale=0.045, seed=2)

# ------------------------------------------------------------------ neck: too long, corded, vertebrae showing
n = Part('neck', res=0.0055)
n.chain((0, -0.06, 0), (0, NECK_LEN, 0.01), 0.042, 0.034, step=0.02)
for s in (1, -1):
    n.capsule((0.03 * s, -0.03, 0.03), (0.01 * s, NECK_LEN, 0.028), 0.012, stiff=3)     # tendons
for i in range(9):                                                                      # vertebrae knuckling out the back
    y = -0.02 + i * NECK_LEN / 8
    n.ball((0, y, -0.035), 0.02, stiff=3.2)
    n.chars.append(((0, y, -0.055), (0, y, -0.055), 0.012))
n.capsule((0, 0.12, 0.038), (0, 0.2, 0.042), 0.016, stiff=2.5)                          # an adam's apple
for i in range(6): n.drip(((R() - .5) * 0.06, 0.06 + R() * 0.3, 0.03), 0.05 + R() * 0.1, 0.009)
# the top of the throat is only ever seen through the hanging mouth: dark, with the ember far down
n.voids.append(((0, NECK_LEN + 0.01, 0.035), 0.075)); n.glows.append(((0, NECK_LEN - 0.01, 0.04), 0.075, 1.0))
n.build(1100, disp=0.0025, seed=3)

# ------------------------------------------------------------------ head: a man's face sinking into the wax
h = Part('head', res=0.0042)
# skull (spans ~0.05..0.38 above the head bone; melt.js splits it open in the second form)
h.ell((0, 0.25, -0.035), 0.09, 0.125, 0.11)                                 # cranium
h.ell((0.05, 0.27, -0.09), 0.06, 0.09, 0.05)                                # wax sliding off the back of the skull
h.drip((0.07, 0.2, -0.1), 0.2, 0.016); h.drip((0.03, 0.18, -0.13), 0.14, 0.012); h.drip((-0.05, 0.2, -0.11), 0.1, 0.01)
for (bx, by, bz, br) in [(0.06, 0.3, 0.04, 0.011), (-0.07, 0.29, 0.0, 0.009), (0.075, 0.22, -0.05, 0.01), (-0.02, 0.33, -0.08, 0.009)]:
    h.ball((bx, by, bz), br, neg=True, stiff=1.2); h.voids.append(((bx, by, bz), br * 2.2))   # old burn holes
h.ell((0, 0.27, 0.05), 0.083, 0.075, 0.06)                                  # forehead
for s in (1, -1):                                                           # brows: two heavy arcs over the sockets
    h.capsule((0.012 * s, 0.208, 0.106), (0.045 * s, 0.214, 0.1), 0.012, stiff=2.2)
    h.capsule((0.045 * s, 0.214, 0.1), (0.068 * s, 0.2, 0.08), 0.01, stiff=2.2)
for s in (1, -1):
    h.ball((0.05 * s, 0.155, 0.09), 0.022, stiff=2.6)                       # cheekbones
    h.ball((0.08 * s, 0.17, 0.02), 0.03)                                    # temples / sides
    h.ell((0.095 * s, 0.16, -0.02), 0.012, 0.03, 0.018)                     # melted ears
h.ell((0, 0.1, 0.085), 0.05, 0.03, 0.035)                                   # upper jaw, under the nose
h.capsule((0, 0.19, 0.114), (0.003, 0.142, 0.132), 0.0075, stiff=2.8)     # nose bridge
h.ball((0.003, 0.136, 0.13), 0.013, stiff=2.4)                              # nose tip
h.ball((0.05, 0.115, 0.095), 0.016, neg=True, stiff=1.2)                    # the hollow, starved cheek
for s in (1, -1): h.ball((0.014 * s, 0.13, 0.12), 0.011)                    # nostrils' wings
h.ball((0, 0.123, 0.137), 0.006, neg=True, stiff=1.0)
# eyes: burnt out. The left socket deep and empty with an ember at the back, the right one dragged down by the melt
h.ball((0.034, 0.183, 0.108), 0.021, neg=True, stiff=1.3)
h.voids.append(((0.034, 0.183, 0.1), 0.03)); h.glows.append(((0.034, 0.183, 0.09), 0.015, 0.9))
h.ell((-0.036, 0.165, 0.104), 0.02, 0.036, 0.02, neg=True, stiff=1.3)
h.voids.append(((-0.036, 0.165, 0.098), 0.04)); h.glows.append(((-0.036, 0.16, 0.088), 0.016, 0.8))
h.skins.append(((0.03, 0.17, 0.1), 0.09))
for (x, l) in ((0.034, 0.12), (-0.04, 0.2), (0.045, 0.07)):                 # tears of wax from the sockets
    h.drip((x, 0.165, 0.118), l, 0.007)
# the right side of the face has slumped: cheek, eyelid and lip sliding down onto the hanging jaw,
# the charred wick of the cheekbone and jaw left bare above it
h.ell((-0.06, 0.07, 0.075), 0.036, 0.07, 0.03)
h.ell((-0.065, 0.0, 0.07), 0.03, 0.05, 0.028)
h.ball((-0.055, 0.14, 0.1), 0.022, neg=True, stiff=1.2)
for (a, b) in [((-0.03, 0.15, 0.105), (-0.085, 0.15, 0.05)), ((-0.085, 0.15, 0.05), (-0.085, 0.07, 0.035)),
               ((-0.085, 0.07, 0.035), (-0.06, -0.08, 0.06))]:
    h.capsule(a, b, 0.0065, stiff=3)
    h.chars.append((a, b, 0.012))
h.drip((-0.07, -0.03, 0.07), 0.2, 0.014); h.drip((-0.05, 0.02, 0.085), 0.14, 0.009)
# the mouth: hangs open far too far. Upper lip and teeth under the nose, the lower jaw dropped and skewed,
# strings of wax stretched between them, the throat behind dark with an ember far down
UT, LT = 0.083, -0.07                                                       # upper / lower tooth lines
h.ell((0, (UT + LT) / 2 - 0.005, 0.07), 0.034, 0.088, 0.05, neg=True, stiff=1.2)
h.voids.append(((0, (UT + LT) / 2, 0.075), 0.08)); h.voids.append(((0, UT - 0.02, 0.09), 0.04))
h.glows.append(((0, (UT + LT) / 2 - 0.01, 0.03), 0.05, 0.7))
h.ell((0, (UT + LT) / 2 - 0.012, 0.008), 0.048, 0.09, 0.04)               # back of the throat (dark), behind the gape
h.voids.append(((0, (UT + LT) / 2 - 0.01, 0.0), 0.07))
for s in (1, -1): h.capsule((0.0, UT + 0.012, 0.115), (0.034 * s, UT + 0.004, 0.103), 0.0075, stiff=2.2)   # upper lip, drawn back
for s in (1, -1):                                                            # the jaw: long stretched rami
    h.capsule((0.07 * s, 0.13, 0.02), (0.05 * s, LT - 0.005, 0.06), 0.009, stiff=3)
    h.capsule((0.05 * s, LT - 0.005, 0.06), (0.014 * s, LT - 0.03, 0.095), 0.011, stiff=2.8)
    for k in range(3):                                                       # cheek skin stretched into strings
        x0 = (0.045 + 0.012 * k) * s; h.strand((x0, 0.1 - 0.005 * k, 0.088 - 0.012 * k), (x0 * 0.95, LT + 0.012, 0.078 - 0.01 * k), 0.0055 - 0.001 * k)
h.ball((0.0, LT - 0.035, 0.095), 0.02, stiff=2.4)                           # chin
h.capsule((-0.03, LT - 0.006, 0.1), (0.03, LT - 0.006, 0.1), 0.008, stiff=2.4)       # lower lip
for (x0, x1, r) in ((-0.012, -0.018, 0.004), (0.018, 0.014, 0.0035), (0.003, 0.006, 0.003)):   # strings across the mouth
    h.strand((x0, UT, 0.1), (x1, LT + 0.006, 0.095), r, sag=0.0)
for s in (1, -1):                                                            # teeth: small, human, uneven
    for k in range(5):
        if R() < 0.12: continue
        t = (k + 0.5) / 5; x = s * 0.006 + s * t * 0.032; z = 0.108 - t * t * 0.03
        L = 0.012 + 0.008 * R()
        h.cone((x, UT + 0.004, z), (x * 0.97, UT - L, z + 0.002), 0.0055 - 0.001 * t, 0.002, TOOTH, verts=5)
        if R() < 0.85:
            L2 = 0.01 + 0.008 * R()
            h.cone((x * 1.05, LT - 0.002, z - 0.004), (x, LT + L2, z - 0.002), 0.005 - 0.001 * t, 0.0018, TOOTH, verts=5)
for i in range(4): h.drip(((R() - .5) * 0.08, LT - 0.04, 0.06 + R() * 0.03), 0.06 + R() * 0.12, 0.009)
# crown of wicks: seven, burning, leaning out of the top of the skull
for i, ang in enumerate([-1.15, -0.75, -0.38, 0.0, 0.38, 0.75, 1.15]):
    root = (math.sin(ang) * 0.065, 0.36 - abs(ang) * 0.045, -0.03 - abs(ang) * 0.02 + 0.02 * math.cos(ang))
    h.wick(root, (math.sin(ang) * 0.75, 1.0, -0.4 + 0.1 * R()), 0.13 + R() * 0.1 + (0.05 if i == 3 else 0), flame=True, r=0.011)
h.build(5600, disp=0.0028, noise_scale=0.025, seed=4)

# ------------------------------------------------------------------ arms: too long, hanging past the knees
for s in (1, -1):
    ua = Part(side_name('upperArm', s), res=0.0055)
    ua.chain((0, 0.02, 0), (0, -UPPER, 0), 0.042, 0.028, step=0.025, wobble=0.005)
    ua.ball((0, -UPPER, -0.012), 0.036, stiff=3)                            # bony elbow
    ua.ball((0, -UPPER + 0.01, -0.035), 0.022, stiff=3.5)                   # its point
    ua.lumps((0, -0.05, 0), (0, -UPPER + 0.12, 0), 8, 0.016, 0.03, 0.034)
    ua.capsule((0.015 * s, -0.08, 0.018), (0.012 * s, -0.6, 0.02), 0.013, stiff=3)   # stringy muscle
    if s > 0: ua.face(Frame((0.032, -0.32, 0.01), (1, 0, 0.25)), 0.036, scream=0.8, glow=0.35)
    else: ua.hand_relief(Frame((-0.03, -0.4, -0.01), (-1, 0, -0.2), roll=0.3), 0.045)
    for i in range(5): ua.drip(((R() - .5) * 0.05, -0.12 - R() * 0.5, (R() - .5) * 0.05), 0.05 + R() * 0.14, 0.009)
    ua.build(1000, disp=0.0025, seed=5 + s)

    fa = Part(side_name('forearm', s), res=0.005)
    fa.chain((0, 0.0, 0), (0, -FORE, 0), 0.034, 0.02, step=0.022, wobble=0.004)
    fa.capsule((0.012 * s, -0.05, 0.0), (0.01 * s, -FORE + 0.05, 0.008), 0.011, stiff=3)
    fa.capsule((-0.012 * s, -0.04, -0.01), (-0.008 * s, -FORE + 0.06, -0.006), 0.009, stiff=3)
    fa.ball((0, -FORE, 0), 0.026, stiff=3)                                  # knobbly wrist
    fa.lumps((0, -0.05, 0), (0, -FORE + 0.1, 0), 6, 0.012, 0.022, 0.026)
    for i in range(4): fa.drip(((R() - .5) * 0.04, -0.1 - R() * 0.5, (R() - .5) * 0.04), 0.05 + R() * 0.12, 0.008)
    fa.build(850, disp=0.002, seed=7 + s)

    # hands: narrow palm, very long three-jointed fingers ending in long black claws, wax hanging off the tips
    hd = Part(side_name('hand', s), res=0.0032)
    hd.ell((0, -0.065, 0), 0.036, 0.075, 0.017)
    for f in range(5):
        thumb = f == 4
        fx = (-0.036 if thumb else (f - 1.5) * 0.019) * s
        Ls = [0.08, 0.07] if thumb else [0.12, 0.1, 0.08] if f in (1, 2) else [0.1, 0.085, 0.07]
        spread = (0.55 if thumb else (f - 1.5) * 0.1) * s
        base = Vector((fx, -0.04 if thumb else -0.13, 0.02 if thumb else 0.0))
        d = Vector((math.sin(spread) * 0.3, -1.0, 0.0)).normalized(); j = base; r = 0.009
        for si, L in enumerate(Ls):
            bend = (-0.25 if thumb else -0.12 - R() * 0.1) if si == 0 else -0.3 - R() * 0.25
            d = (Quaternion(Vector((1, 0, 0)), bend) @ d).normalized()       # curl toward the palm (+z)
            j2 = j + d * L
            hd.chain(tuple(j), tuple(j2), r, r * 0.85, step=0.009)
            hd.ball(tuple(j2), r * 1.1, stiff=3)                                # knuckle
            j = j2; r *= 0.82
        tip = j + d * 0.06
        hd.cone(tuple(j), tuple(tip), 0.006, 0.0006, CLAW, verts=5)          # long black claw
        if not thumb and R() < 0.6: hd.drip(tuple(j + Vector((0, -0.004, -0.004))), 0.03 + R() * 0.05, 0.004)
    hd.build(1500, disp=0.001, noise_scale=0.02, seed=9 + s)

# ------------------------------------------------------------------ legs: long and thin
for s in (1, -1):
    th = Part(side_name('thigh', s), res=0.0065)
    th.chain((0, 0.02, 0), (0, -THIGH, 0), 0.056, 0.034, step=0.028, wobble=0.007)
    th.ball((0, -THIGH, 0.022), 0.042, stiff=3)                             # knee
    th.capsule((0, -0.1, 0.03), (0, -THIGH + 0.08, 0.028), 0.016, stiff=3)
    th.lumps((0, -0.05, 0), (0, -THIGH + 0.12, 0), 9, 0.02, 0.038, 0.048)
    th.ball((0, -THIGH - 0.005, 0.05), 0.026, stiff=3.5)                    # kneecap
    if s > 0: th.hand_relief(Frame((0.03, -0.3, 0.04), (0.6, 0, 0.8), roll=0.2), 0.05)
    else: th.face(Frame((-0.035, -0.38, 0.02), (-0.8, 0, 0.6)), 0.04, scream=1.0, glow=0.4)
    for i in range(4): th.drip(((R() - .5) * 0.07, -0.1 - R() * 0.45, (R() - .5) * 0.07), 0.06 + R() * 0.16, 0.011)
    th.build(1050, disp=0.0035, seed=11 + s)

    sh = Part(side_name('shin', s), res=0.0055)
    sh.chain((0, 0.0, 0), (0, -SHIN + 0.02, 0), 0.036, 0.024, step=0.024, wobble=0.005)
    sh.capsule((0, -0.04, 0.026), (0, -SHIN + 0.05, 0.024), 0.011, stiff=3)  # shin bone ridge
    sh.lumps((0, -0.06, 0), (0, -SHIN + 0.15, 0), 5, 0.013, 0.024, 0.028)
    sh.ell((0, -SHIN + 0.005, 0.05), 0.038, 0.028, 0.09)                     # long bony foot
    sh.ell((0, -SHIN - 0.014, 0.15), 0.048, 0.02, 0.06)                      # wax puddling forward
    for k in (-1, 0, 1):                                                     # fused toes ending in claws
        a = Vector((0.02 * k, -SHIN - 0.008, 0.16)); b = a + Vector((0.012 * k, -0.01, 0.08))
        sh.capsule(tuple(a), tuple(b), 0.01, stiff=3)
        sh.cone(tuple(b), tuple(b + Vector((0.004 * k, -0.012, 0.045))), 0.006, 0.0006, CLAW, verts=5)
    for i in range(3): sh.drip(((R() - .5) * 0.05, -0.1 - R() * 0.4, (R() - .5) * 0.05), 0.05 + R() * 0.12, 0.009)
    sh.build(1200, disp=0.0025, seed=13 + s)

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

# Builds a trapped soul (the wax effigies of the "free the night shift" ending) and exports assets/models/soul.glb.
#   pip install bpy   then   python blender/soul.py            (or: blender -b -P blender/soul.py)
#   python blender/soul.py --render /tmp/soul.png              (also renders a Cycles preview, CPU)
#
# A standing figure made entirely of melting amber candle wax: the head is the burnt-down top of a candle, a hollow
# cup with a ragged raised rim (two horn-like points) and a wick in the middle; long drips run down the body; the
# arms hang with dripping fingers; the legs melt into a puddle on the floor; the left hand grips a tall dripping
# wax spear. Modelled in three.js axes (y up, +z = the way it faces, +x = its left), like blender/tallow_man.py.
#
# Technique: metaballs (so every part fuses like soft wax) -> mesh -> noise displacement -> decimate -> vertex
# colours painted in Python. Two meshes: soul_body (with the puddle and the wick) and soul_staff (the game can
# leave the staff out). An empty named flame_0 marks the wick tip, where the game draws the flame.
import bpy, bmesh, math, os, random, sys
from mathutils import Vector, Quaternion, noise

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, '..', 'assets', 'models', 'soul.glb')
RENDER = sys.argv[sys.argv.index('--render') + 1] if '--render' in sys.argv else None
random.seed(1931)
R = random.random

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
COL = scene.collection

def B(x, y, z):
    """three.js point -> Blender point."""
    return Vector((x, -z, y))

def lin(c):
    return tuple((v / 12.92) if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4 for v in c)

def mix(a, b, t):
    t = max(0.0, min(1.0, t)); return [x + (y - x) * t for x, y in zip(a, b)]

DEEP = lin((0.40, 0.13, 0.02)); AMBER = lin((0.80, 0.36, 0.07)); HONEY = lin((0.96, 0.58, 0.17))
MOLTEN = lin((1.0, 0.80, 0.42)); POOL = lin((0.50, 0.20, 0.05)); WICK = lin((0.04, 0.03, 0.02)); SOOT = lin((0.22, 0.1, 0.04))

K = 1.74   # metaball radius factor: a lone ball's surface sits at ~0.575 x its radius (see tallow_man.py)

class Part:
    def __init__(self, name, res=0.012):
        self.name = name
        self.mb = bpy.data.metaballs.new(name + '_mb')
        self.mb.resolution = res; self.mb.render_resolution = res; self.mb.threshold = 0.6
        self.ob = bpy.data.objects.new(name + '_mbobj', self.mb); COL.objects.link(self.ob)
        self.extras = []

    def ball(self, p, r, neg=False, stiff=2.0):
        e = self.mb.elements.new(); e.type = 'BALL'; e.co = B(*p); e.radius = r * K; e.use_negative = neg; e.stiffness = stiff
        return e

    def ell(self, p, rx, ry, rz, neg=False, stiff=2.0, rot=None):
        e = self.mb.elements.new(); e.type = 'ELLIPSOID'; e.co = B(*p)
        m = max(rx, ry, rz); e.radius = m * K
        e.size_x, e.size_y, e.size_z = rx / m, rz / m, ry / m
        e.use_negative = neg; e.stiffness = stiff
        if rot: e.rotation = rot
        return e

    def capsule(self, p0, p1, r, stiff=2.0):
        a, b = B(*p0), B(*p1); d = b - a; L = d.length
        e = self.mb.elements.new(); e.type = 'CAPSULE'; e.co = (a + b) / 2; e.radius = r * K
        e.size_x = max(L / 2, 1e-4); e.stiffness = stiff
        e.rotation = Vector((1, 0, 0)).rotation_difference(d.normalized()) if L > 1e-6 else Quaternion()
        return e

    def limb(self, pts, r0, r1, step=0.03, wobble=0.0):
        """Lumpy tapered run of balls along a polyline."""
        pts = [Vector(p) for p in pts]
        L = sum((pts[i + 1] - pts[i]).length for i in range(len(pts) - 1)); n = max(2, int(L / step)); acc = 0
        for i in range(len(pts) - 1):
            a, b = pts[i], pts[i + 1]; seg = (b - a).length; m = max(1, int(seg / step))
            for j in range(m + (1 if i == len(pts) - 2 else 0)):
                t = j / m; p = a.lerp(b, t); tt = (acc + seg * t) / L
                if wobble: p += Vector(((R() - .5) * wobble, (R() - .5) * wobble * 0.5, (R() - .5) * wobble))
                self.ball(tuple(p), (r0 + (r1 - r0) * tt) * (0.88 + 0.24 * R()))
            acc += seg

    def drip(self, p, length, r, lean=(0, 0), stiff=1.7):
        """A hanging run of wax: thins in the middle, ends in a heavy bead."""
        x, y, z = p; n = max(3, int(length / (r * 0.9)))
        for i in range(n + 1):
            t = i / n
            self.ball((x + lean[0] * t + (R() - .5) * r * 0.3, y - length * t, z + lean[1] * t + (R() - .5) * r * 0.3),
                      r * (1.0 - 0.3 * t - 0.25 * math.sin(t * math.pi)), stiff=stiff)
        self.ball((x + lean[0], y - length - r * 0.3, z + lean[1]), r * 0.95, stiff=stiff)

    def cone(self, p0, p1, r0, r1, colour, verts=6):
        a, b = B(*p0), B(*p1); d = b - a
        bpy.ops.mesh.primitive_cone_add(vertices=verts, radius1=r0, radius2=r1, depth=d.length, location=(a + b) / 2)
        ob = bpy.context.active_object
        ob.rotation_mode = 'QUATERNION'; ob.rotation_quaternion = Vector((0, 0, 1)).rotation_difference(d.normalized())
        self.extras.append((ob, colour))

    def build(self, tris, painter, disp=0.006, noise_scale=0.06, floor_cut=True):
        bpy.ops.object.select_all(action='DESELECT')
        self.ob.select_set(True); bpy.context.view_layer.objects.active = self.ob
        bpy.ops.object.convert(target='MESH')
        ob = bpy.context.active_object; ob.name = self.name
        tex = bpy.data.textures.new(self.name + '_n', 'CLOUDS'); tex.noise_scale = noise_scale; tex.noise_depth = 2
        m = ob.modifiers.new('disp', 'DISPLACE'); m.texture = tex; m.strength = disp; m.mid_level = 0.5
        sm = ob.modifiers.new('smooth', 'SMOOTH'); sm.factor = 0.5; sm.iterations = 2
        bpy.ops.object.modifier_apply(modifier='disp'); bpy.ops.object.modifier_apply(modifier='smooth')
        if floor_cut:   # nothing below the floor is ever seen
            bm = bmesh.new(); bm.from_mesh(ob.data)
            bmesh.ops.delete(bm, geom=[v for v in bm.verts if v.co.z < -0.012], context='VERTS')
            bm.to_mesh(ob.data); bm.free()
        tri_now = sum(len(p.vertices) - 2 for p in ob.data.polygons)
        if tri_now > tris:
            dm = ob.modifiers.new('dec', 'DECIMATE'); dm.ratio = tris / tri_now
            bpy.ops.object.modifier_apply(modifier='dec')
        bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT'); bpy.ops.mesh.quads_convert_to_tris()
        bpy.ops.object.mode_set(mode='OBJECT')
        painter(ob)
        objs = [ob]
        for (x, colour) in self.extras:
            bpy.context.view_layer.objects.active = x
            bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
            ca = colour_layer(x)
            for i in range(len(x.data.vertices)): ca.data[i].color = (*colour, 1.0)
            objs.append(x)
        bpy.ops.object.select_all(action='DESELECT')
        for o in objs: o.select_set(True)
        bpy.context.view_layer.objects.active = ob
        if len(objs) > 1: bpy.ops.object.join()
        ob = bpy.context.active_object; ob.name = self.name; ob.data.name = self.name
        bpy.ops.object.shade_smooth()
        return ob

def colour_layer(ob):
    me = ob.data
    if 'Col' not in me.color_attributes: me.color_attributes.new('Col', 'FLOAT_COLOR', 'POINT')
    me.color_attributes.active_color = me.color_attributes['Col']
    return me.color_attributes['Col']

def wax_painter(seed, wick=None, cup=None):
    """Amber wax: blotchy tone, vertical run streaks, darker crevices and undersides, glazed tops, bright molten
    pool in the cup, dark sooty wick root, a darker set puddle on the floor."""
    def paint(ob):
        me = ob.data; ca = colour_layer(ob)
        bm = bmesh.new(); bm.from_mesh(me); bm.verts.ensure_lookup_table(); bm.normal_update()
        for v in bm.verts:
            co = v.co; p = Vector((co.x, co.z, -co.y))        # three.js space
            n = v.normal; up = n.z
            t = noise.noise(co * 5 + Vector((seed, 0, 0))) * 0.5 + 0.5
            c = mix(AMBER, HONEY, (t - 0.45) * 2.2) if t > 0.45 else mix(DEEP, AMBER, 0.45 + t * 1.2)
            streak = noise.noise(Vector((co.x * 34, co.y * 34, co.z * 1.6)) + Vector((0, seed, 0)))
            c = [x * (0.65 + 0.55 * (streak * 0.5 + 0.5)) for x in c]
            if v.link_edges:
                cav = sum((e.other_vert(v).co - co).dot(n) for e in v.link_edges) / len(v.link_edges)
                c = mix(c, DEEP, max(0.0, min(1.0, cav / 0.006)) * 0.85)
                c = [x * (1 + 0.25 * max(0.0, min(1.0, -cav / 0.008))) for x in c]
            c = mix(c, DEEP, max(0.0, -up) * 0.35)               # undersides
            c = mix(c, HONEY, max(0.0, up) * 0.35)               # glazed tops
            if p.y < 0.06:                                       # puddle: set, darker, glossy edges
                c = mix(c, POOL, (0.06 - p.y) / 0.06 * 0.6)
            if cup:
                cx, cy, cr = cup
                d = math.hypot(p.x - cx, p.z);
                if p.y > cy - 0.02 and d < cr and up > 0.3: c = mix(c, MOLTEN, (1 - d / cr) * 0.9 + 0.1)
            if wick:
                d = (p - Vector(wick)).length
                if d < 0.05: c = mix(c, SOOT, (1 - d / 0.05) * 0.8)
            ca.data[v.index].color = (*c, 1.0)
        bm.free()
    return paint

# ================================================================== BODY
H_RIM = 1.6          # cup rim (between the horns)
body = Part('soul_body', res=0.0135)
# cup / head: the burnt-down top of a fat candle, wider than the shoulders
for i in range(26):                                      # ragged rim
    a = i / 26 * math.tau; rr = 0.27 + (R() - .5) * 0.025
    body.ball((math.sin(a) * rr, H_RIM - 0.02 + (R() - .5) * 0.03, math.cos(a) * rr * 0.78), 0.06 + R() * 0.015)
body.ell((0, 1.42, 0), 0.31, 0.17, 0.25)                 # candle body under the cup
body.ell((0, 1.5, 0), 0.32, 0.1, 0.26)
body.ell((0, H_RIM + 0.09, 0), 0.25, 0.12, 0.19, neg=True, stiff=2.5)   # hollow of the cup
body.ell((0, H_RIM + 0.0, 0), 0.19, 0.05, 0.14, neg=True, stiff=1.5)
# horns: the two last standing walls of the candle, curving slightly in
for s in (1, -1):
    body.limb([(0.28 * s, H_RIM - 0.02, 0.0), (0.29 * s, H_RIM + 0.08, 0.0), (0.27 * s, H_RIM + 0.16, -0.01), (0.235 * s, H_RIM + 0.22, -0.01)],
              0.058, 0.01, step=0.016)
body.limb([(0.05, H_RIM, -0.2), (0.03, H_RIM + 0.06, -0.19)], 0.04, 0.025, step=0.02)   # small broken lip at the back
# wick: a short black stub with a molten collar
body.ball((0, H_RIM - 0.03, 0), 0.03)
body.cone((0, H_RIM - 0.03, 0), (0.008, H_RIM + 0.06, 0.004), 0.011, 0.005, WICK, verts=6)
WICK_TIP = Vector((0.008, H_RIM + 0.07, 0.004))
# torso: slumped column, narrower at the waist, hips
body.ell((0, 1.22, 0), 0.25, 0.17, 0.18)
body.ell((0, 1.1, 0.0), 0.2, 0.12, 0.15)
body.ell((0, 1.0, 0.0), 0.21, 0.08, 0.14)
body.ell((0, 0.9, 0.0), 0.055, 0.06, 0.08, neg=True, stiff=1.2)   # gap between the legs
for s in (1, -1): body.ell((0.24 * s, 1.36, 0), 0.09, 0.08, 0.09)                    # shoulders under the cup
# arms. right (x<0): hangs, fingers dripping. left (x>0): reaches out to the staff
body.limb([(-0.29, 1.36, 0), (-0.335, 1.06, 0.0), (-0.345, 0.8, 0.03)], 0.056, 0.04, step=0.022, wobble=0.01)
body.ball((-0.345, 1.06, 0.0), 0.05)                                               # elbow
body.ell((-0.35, 0.75, 0.035), 0.035, 0.06, 0.045)                                 # hand
for k in range(4):                                                                 # long dripping fingers, curled in a little
    fz = 0.0 + k * 0.02
    body.limb([(-0.36, 0.72, fz), (-0.365, 0.65, fz + 0.01), (-0.35, 0.58 - R() * 0.04, fz + 0.02)], 0.012, 0.007, step=0.01)
body.limb([(-0.32, 0.74, 0.07), (-0.3, 0.68, 0.09)], 0.013, 0.009, step=0.01)       # thumb
STAFF_X, STAFF_Z = 0.6, 0.04
body.limb([(0.28, 1.36, 0), (0.42, 1.24, 0.01), (0.53, 1.16, 0.03)], 0.058, 0.045, step=0.022, wobble=0.012)
body.ell((STAFF_X - 0.015, 1.15, STAFF_Z), 0.05, 0.065, 0.05)                      # fist around the shaft
for k in range(4):
    body.capsule((STAFF_X - 0.03, 1.19 - k * 0.025, STAFF_Z + 0.03), (STAFF_X + 0.02, 1.19 - k * 0.025, STAFF_Z + 0.035), 0.016)
# legs: two thick columns, slightly apart, melting into the puddle
for s, lean in ((-1, -0.025), (1, 0.03)):
    x0 = 0.115 * s
    body.limb([(x0, 1.0, 0), (x0 + lean * 0.5, 0.5, 0.01), (x0 + lean, 0.12, 0.02)], 0.066, 0.08, step=0.028, wobble=0.015)
    body.ell((x0 + lean, 0.06, 0.03), 0.1, 0.07, 0.11)                             # ankle slumping out
    for k in range(5):                                                             # sagging lumps of wax on the legs
        y = 0.15 + R() * 0.75; a = R() * math.tau
        body.ell((x0 + lean * (1.0 - y) / 0.88 + math.sin(a) * 0.045, y, 0.01 + math.cos(a) * 0.04), 0.05, 0.05 + R() * 0.04, 0.05, stiff=1.6)
body.ell((0.02, 0.0, 0.05), 0.46, 0.035, 0.32)                                     # the puddle
for i in range(9):                                                                 # lobes of the puddle
    a = R() * math.tau; d = 0.25 + R() * 0.2
    body.ell((math.sin(a) * d + 0.02, 0.0, math.cos(a) * d * 0.7 + 0.05), 0.08 + R() * 0.08, 0.025, 0.07 + R() * 0.06)
# drips: overflow from the cup rim down the whole body
for i in range(34):
    a = (i / 34) * math.tau + (R() - .5) * 0.15; rr = 0.3 + R() * 0.02
    x, z = math.sin(a) * rr, math.cos(a) * rr * 0.8
    L = 0.1 + R() ** 1.5 * 0.5
    body.drip((x, H_RIM - 0.08, z), L, 0.017 + R() * 0.01, lean=(-x * 0.15, -z * 0.1))
def torso_r(y):
    """Half-widths (x, z) of the torso at height y, to lay runs of wax on its surface."""
    prof = [(0.96, 0.2, 0.13), (1.1, 0.19, 0.145), (1.22, 0.24, 0.17), (1.42, 0.3, 0.24), (1.6, 0.31, 0.25)]
    for (y0, a0, b0), (y1, a1, b1) in zip(prof, prof[1:]):
        if y <= y1:
            t = max(0.0, (y - y0) / (y1 - y0)); return a0 + (a1 - a0) * t, b0 + (b1 - b0) * t
    return prof[-1][1:]
def run(a, y0, length, r):
    """A run of wax hugging the torso from y0 down."""
    n = max(3, int(length / (r * 0.9)))
    for i in range(n + 1):
        t = i / n; y = y0 - length * t; rx, rz = torso_r(y)
        rr = r * (1.0 - 0.3 * t - 0.2 * math.sin(t * math.pi))
        body.ball((math.sin(a) * (rx + rr * 0.3), y, math.cos(a) * (rz + rr * 0.3)), rr, stiff=1.7)
    body.ball((math.sin(a) * (rx + r * 0.4), y0 - length - r * 0.3, math.cos(a) * (rz + r * 0.4)), r * 0.95, stiff=1.7)
for i in range(56):                                                                # a curtain of runs down the torso
    a = i / 56 * math.tau + (R() - .5) * 0.1
    run(a, 1.42 - R() * 0.1, 0.1 + R() ** 0.8 * 0.4, 0.012 + R() * 0.012)
for i in range(10):
    a = (R() - .5) * 2.4 + (math.pi if i % 3 == 0 else 0)
    run(a, 1.2 - R() * 0.1, 0.1 + R() * 0.15, 0.018 + R() * 0.01)
for i in range(36):                                                                # down the legs to the floor
    s = -1 if i % 2 else 1; a = R() * math.tau
    y = 0.3 + R() * 0.7; rl = 0.074 + (1.0 - y) * 0.016
    x, z = 0.115 * s + math.sin(a) * rl, math.cos(a) * rl
    body.drip((x, y, z), y - 0.05, 0.013 + R() * 0.01, lean=(math.sin(a) * 0.016, math.cos(a) * 0.016), stiff=2.6)
for (p0, n) in (((-0.33, 1.25, 0.0), 8), ((0.42, 1.24, 0.01), 9)):                 # arms
    for i in range(n):
        x = p0[0] + (R() - .5) * 0.12 * (0.3 if p0[0] < 0 else 1); y = p0[1] - R() * (0.4 if p0[0] < 0 else 0.05)
        body.drip((x, y, p0[2] + (R() - .5) * 0.08), 0.06 + R() * 0.2, 0.014 + R() * 0.006)
body_ob = body.build(10500, wax_painter(3, wick=(0, H_RIM - 0.03, 0), cup=(0, H_RIM - 0.06, 0.2)), disp=0.008, noise_scale=0.07)

# ================================================================== STAFF
staff = Part('soul_staff', res=0.009)
pts = [(STAFF_X + (R() - .5) * 0.012, y, STAFF_Z + (R() - .5) * 0.012) for y in (0.0, 0.4, 0.8, 1.2, 1.55)]
staff.limb(pts, 0.026, 0.022, step=0.022, wobble=0.006)
staff.ell((STAFF_X, 0.0, STAFF_Z), 0.09, 0.025, 0.08)                              # little puddle at its foot
staff.ell((STAFF_X + 0.03, 0.0, STAFF_Z + 0.04), 0.05, 0.02, 0.05)
for i in range(16):                                                                # spear head: a flat blade, widest low,
    t = i / 15; y = 1.6 + t * 0.66                                                 # tapering to a point, ragged edges
    w = 0.062 * (1 - t) ** 0.8 * min(1.0, t * 5 + 0.35) + 0.008
    staff.ell((STAFF_X + (R() - .5) * 0.02, y, STAFF_Z), w * (0.7 + 0.6 * R()), 0.045, 0.016, stiff=3)
staff.ball((STAFF_X, 1.6, STAFF_Z), 0.035)                                         # collar under the blade
for i in range(12):                                                                # drips off the blade and shaft
    y = 1.4 + R() * 0.55; s = 1 if R() < 0.5 else -1
    off = 0.055 * (1 - (y - 1.6) / 0.7) if y > 1.6 else 0.018
    staff.drip((STAFF_X + s * off, y, STAFF_Z + (R() - .5) * 0.02), 0.04 + R() * 0.16, 0.009 + R() * 0.005)
for i in range(6):
    y = 0.15 + R() * 0.9
    staff.drip((STAFF_X + (R() - .5) * 0.03, y, STAFF_Z + 0.015), 0.05 + R() * 0.2, 0.01 + R() * 0.004)
staff_ob = staff.build(2400, wax_painter(7), disp=0.003, noise_scale=0.03)

e = bpy.data.objects.new('flame_0', None); e.location = B(*WICK_TIP); COL.objects.link(e)

# ------------------------------------------------------------------ export
for o in list(COL.objects):
    if o.type == 'META': bpy.data.objects.remove(o)
for o in (body_ob, staff_ob):
    o.data.materials.append(bpy.data.materials.get('wax') or bpy.data.materials.new('wax'))
bpy.ops.object.select_all(action='SELECT')
os.makedirs(os.path.dirname(OUT), exist_ok=True)
bpy.ops.export_scene.gltf(filepath=OUT, export_format='GLB', use_selection=True, export_apply=True, export_yup=True,
                          export_materials='PLACEHOLDER', export_vertex_color='ACTIVE', export_all_vertex_colors=False,
                          export_active_vertex_color_when_no_material=True, export_normals=True, export_texcoords=False)
total = 0
for o in (body_ob, staff_ob):
    t = sum(len(p.vertices) - 2 for p in o.data.polygons); total += t; print(f'{o.name:12s} {t:6d} tris')
print('total tris', total)
print('wrote', OUT, os.path.getsize(OUT), 'bytes')

# ------------------------------------------------------------------ preview (Cycles)
if RENDER:
    mat = bpy.data.materials['wax']; mat.use_nodes = True
    nt = mat.node_tree; bsdf = nt.nodes['Principled BSDF']
    attr = nt.nodes.new('ShaderNodeVertexColor'); attr.layer_name = 'Col'
    nt.links.new(attr.outputs['Color'], bsdf.inputs['Base Color']); bsdf.inputs['Roughness'].default_value = 0.35
    for k, v in (('Subsurface Weight', 0.4), ('Subsurface Radius', (0.05, 0.03, 0.01)), ('Subsurface Scale', 0.4),
                 ('Emission Strength', 0.12)):
        try: bsdf.inputs[k].default_value = v
        except Exception: pass
    try: nt.links.new(attr.outputs['Color'], bsdf.inputs['Emission Color'])
    except Exception: pass
    # flame: emissive teardrop above the wick + the warm light it casts
    bpy.ops.mesh.primitive_uv_sphere_add(segments=16, ring_count=10, radius=1, location=B(WICK_TIP.x, WICK_TIP.y + 0.13, WICK_TIP.z))
    fl = bpy.context.active_object; fl.scale = (0.04, 0.04, 0.15)
    fm = bpy.data.materials.new('flame'); fm.use_nodes = True; fn = fm.node_tree
    for n in list(fn.nodes):
        if n.type != 'OUTPUT_MATERIAL': fn.nodes.remove(n)
    em = fn.nodes.new('ShaderNodeEmission'); em.inputs['Color'].default_value = (1.0, 0.78, 0.4, 1); em.inputs['Strength'].default_value = 12
    fn.links.new(em.outputs[0], fn.nodes['Material Output'].inputs['Surface']); fl.data.materials.append(fm)
    fl.visible_shadow = False
    def light(p, e, c, r=0.05):
        l = bpy.data.objects.new('l', bpy.data.lights.new('l', 'POINT')); l.data.energy = e; l.data.color = c; l.data.shadow_soft_size = r
        l.location = B(*p); COL.objects.link(l)
    light((WICK_TIP.x, WICK_TIP.y + 0.16, WICK_TIP.z), 30, (1, 0.62, 0.28))
    light((0.0, 1.0, 1.4), 18, (1, 0.55, 0.25), 0.3)          # warm fill, as if the wax glowed from within
    light((-0.8, 1.8, -1.0), 25, (0.6, 0.6, 0.7), 0.5)          # faint cold rim from behind
    bpy.ops.mesh.primitive_plane_add(size=8, location=(0, 0, -0.001))
    fm2 = bpy.data.materials.new('floor'); fm2.use_nodes = True
    fm2.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value = (0.02, 0.018, 0.016, 1)
    bpy.context.active_object.data.materials.append(fm2)
    w = bpy.data.worlds.new('w'); w.use_nodes = True; w.node_tree.nodes['Background'].inputs[0].default_value = (0.006, 0.006, 0.005, 1)
    scene.world = w
    cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam')); COL.objects.link(cam)
    view = sys.argv[sys.argv.index('--view') + 1] if '--view' in sys.argv else 'front'
    cam.location = B(*{'front': (0.1, 1.2, 4.6), 'threeq': (2.6, 1.6, 3.6), 'side': (4.6, 1.2, 0.0)}[view])
    d = B(0.12, 1.12, 0) - cam.location; cam.rotation_euler = d.to_track_quat('-Z', 'Y').to_euler(); cam.data.lens = 50
    scene.camera = cam
    scene.render.engine = 'CYCLES'; scene.cycles.device = 'CPU'; scene.cycles.samples = 48
    try: scene.cycles.use_denoising = True
    except Exception: pass
    scene.render.resolution_x, scene.render.resolution_y = 500, 750
    scene.render.filepath = RENDER; scene.view_settings.view_transform = 'Filmic' if 'Filmic' in [i.name for i in scene.view_settings.bl_rna.properties['view_transform'].enum_items] else 'AgX'
    bpy.ops.render.render(write_still=True)
    print('rendered', RENDER)

# Builds the TALLOW locker (body + door) in Blender and exports assets/models/locker.glb.
# Run headless:  python -c "import bpy" available ->  python blender/locker.py   (pip package `bpy`), or
#                blender -b -P blender/locker.py
# Frame (after glTF's Y-up conversion, i.e. three.js space): one locker centred on x = 0, front opening at z = 0,
# back at z = -0.8, floor y = 0, height 2.12.  Door: hinge line at x = 0, door spans x 0..0.94, y 0.1..2.04, z ~ 0.
# In Blender coordinates that is: x = x, y = -z(three), z = y(three).
import bpy, bmesh, math, os, sys

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'assets', 'models', 'locker.glb')

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene

def cube(name, x, y3, z3, sx, sy, sz, rot_x=0.0, bevel=0.006, segs=1):
    """Box centred at three.js (x, y3, z3) with size (sx, sy, sz) in three.js axes."""
    me = bpy.data.meshes.new(name)
    ob = bpy.data.objects.new(name, me)
    scene.collection.objects.link(ob)
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bm.to_mesh(me); bm.free()
    ob.scale = (sx, sz, sy)                 # blender (x, y, z) = three (x, z, y)
    ob.location = (x, -z3, y3)
    ob.rotation_euler = (rot_x, 0, 0)
    if bevel > 0:
        m = ob.modifiers.new('bevel', 'BEVEL'); m.width = bevel; m.segments = segs; m.limit_method = 'ANGLE'
    return ob

def cyl(name, x, y3, z3, r, depth, axis='z', verts=10):
    bpy.ops.mesh.primitive_cylinder_add(vertices=verts, radius=r, depth=depth, location=(x, -z3, y3))
    ob = bpy.context.active_object; ob.name = name
    if axis == 'x': ob.rotation_euler = (0, math.pi / 2, 0)
    elif axis == 'y3': ob.rotation_euler = (0, 0, 0)      # three y = blender z (default cylinder axis)
    elif axis == 'z3': ob.rotation_euler = (math.pi / 2, 0, 0)
    return ob

def finish(objs, name):
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs: o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    for o in objs:
        bpy.context.view_layer.objects.active = o
        for m in list(o.modifiers): bpy.ops.object.modifier_apply(modifier=m.name)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.join()
    ob = bpy.context.active_object; ob.name = name; ob.data.name = name
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    # UVs: cube projection at 1 UV unit per metre, so the tiling procedural locker texture keeps its scale
    bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.cube_project(cube_size=1.0, correct_aspect=True, scale_to_bounds=False)
    bpy.ops.mesh.remove_doubles(threshold=0.0005)
    bpy.ops.object.mode_set(mode='OBJECT')
    bpy.ops.object.shade_auto_smooth(angle=math.radians(35))
    return ob

# ------------------------------------------------------------------ body
D, H, T = 0.8, 2.12, 0.03
parts = []
parts.append(cube('back', 0, H / 2, -D + T / 2, 1.0, H, T))
for sx in (-0.5 + T / 2, 0.5 - T / 2):
    parts.append(cube('side', sx, H / 2, -D / 2, T, H, D))
    # pressed stiffening ribs on the outside of each side panel
    for ry in (0.55, 1.15, 1.75):
        parts.append(cube('rib', sx + (0.012 if sx > 0 else -0.012), ry, -D / 2, 0.012, 0.035, D - 0.12, bevel=0.004))
    # side vent louvers near the top
    for i in range(5):
        parts.append(cube('svent', sx + (0.01 if sx > 0 else -0.01), 1.9 + i * 0.035, -D / 2, 0.01, 0.012, 0.22, rot_x=0, bevel=0.002))
parts.append(cube('top', 0, H - T / 2, -D / 2, 1.0, T, D))
parts.append(cube('cap', 0, H + 0.01, -D / 2 + 0.01, 1.0, 0.02, D + 0.04, bevel=0.008, segs=2))   # rolled top lip (exactly 1 m: neighbours' caps must not overlap)
parts.append(cube('plinth', 0, 0.05, -D / 2, 1.0, 0.1, D))
parts.append(cube('kick', 0, 0.05, -0.03, 0.98, 0.1, 0.02, bevel=0.004))
parts.append(cube('shelf', 0, 1.85, -D + 0.12, 0.92, 0.02, 0.22))
parts.append(cube('shelflip', 0, 1.835, -D + 0.235, 0.92, 0.05, 0.01, bevel=0.003))
parts.append(cube('header', 0, 2.08, -0.012, 1.0, 0.07, 0.024))
for sx in (-0.48, 0.48):  # door jambs
    parts.append(cube('jamb', sx, 1.0525, -0.012, 0.04, 1.985, 0.024))  # stops under the header (no coplanar overlap)
# coat hooks
for hx in (-0.2, 0.2):
    parts.append(cube('hook', hx, 1.72, -D + 0.06, 0.015, 0.015, 0.08, bevel=0.003))
body = finish(parts, 'LockerBody')

# ------------------------------------------------------------------ door (hinge at x = 0)
W, Td = 0.94, 0.022
dp = []
dp.append(cube('stileL', 0.06, 1.07, 0, 0.12, 1.94, Td, bevel=0))
dp.append(cube('stileR', W - 0.06, 1.07, 0, 0.12, 1.94, Td, bevel=0))
dp.append(cube('railB', W / 2, 0.19, 0, W - 0.24, 0.18, Td, bevel=0))
dp.append(cube('railM', W / 2, 0.98, 0, W - 0.24, 0.98, Td, bevel=0))           # middle panel 0.49..1.47
dp.append(cube('railT', W / 2, 1.94, 0, W - 0.24, 0.2, Td, bevel=0))
# recessed panel border on the middle panel (raised frame)
for (x, y, sx, sy) in ((W / 2, 1.43, W - 0.3, 0.02), (W / 2, 0.53, W - 0.3, 0.02), (0.15, 0.98, 0.02, 0.88), (W - 0.15, 0.98, 0.02, 0.88)):  # verticals stop short of the horizontals
    dp.append(cube('trim', x, y, 0.014, sx, sy, 0.008, bevel=0.003))
# eye-level louvers: angled slats, gaps ~3 cm, you can see out through them
for i in range(6):
    dp.append(cube('louver', W / 2, 1.505 + i * 0.052, 0.004, W - 0.24, 0.006, 0.045, rot_x=math.radians(-38), bevel=0.002))
# lower vent louvers
for i in range(4):
    dp.append(cube('lvent', W / 2, 0.32 + i * 0.045, 0.004, W - 0.3, 0.005, 0.035, rot_x=math.radians(-38), bevel=0.0015))
# lever handle + escutcheon
dp.append(cube('escutcheon', W - 0.11, 1.1, 0.016, 0.05, 0.16, 0.01, bevel=0.003))
h = cyl('handle', W - 0.11, 1.1, 0.04, 0.009, 0.05, axis='z3', verts=8); dp.append(h)
dp.append(cube('lever', W - 0.15, 1.1, 0.064, 0.09, 0.018, 0.012, bevel=0.004))
# hasp
dp.append(cube('hasp', W - 0.11, 1.26, 0.017, 0.03, 0.06, 0.012, bevel=0.003))
# number plate
dp.append(cube('plate', W / 2, 1.88, 0.014, 0.12, 0.05, 0.006, bevel=0.002))
# hinge knuckles on the hinge edge
for hy in (0.35, 1.07, 1.8):
    k = cyl('knuckle', 0.0, hy, 0.0, 0.012, 0.1, axis='y3', verts=8); dp.append(k)
door = finish(dp, 'LockerDoor')

for ob in (body, door):
    mat = bpy.data.materials.new('locker_metal'); mat.use_nodes = True
    ob.data.materials.append(mat)

bpy.ops.object.select_all(action='SELECT')
os.makedirs(os.path.dirname(OUT), exist_ok=True)
bpy.ops.export_scene.gltf(filepath=OUT, export_format='GLB', use_selection=True, export_apply=True,
                          export_materials='PLACEHOLDER', export_yup=True, export_draco_mesh_compression_enable=False)
for ob in (body, door):
    print(ob.name, 'tris', sum(len(p.vertices) - 2 for p in ob.data.polygons))
print('wrote', OUT, os.path.getsize(OUT), 'bytes')

# Hero render of the Tallow Man for the README banner (Cycles, CPU). Dev tool only.
#   python blender/hero.py /tmp/hero.png
import bpy, math, os, sys
from mathutils import Vector
HERE = os.path.dirname(os.path.abspath(__file__))
out = sys.argv[-1] if sys.argv[-1].endswith('.png') else '/tmp/hero.png'
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=os.path.join(HERE, '..', 'assets', 'models', 'tallow.glb'))
B = lambda x, y, z: Vector((x, -z, y))
rest = {'pelvis': (0, 1.27, 0), 'chest': (0, 1.35, 0), 'neck': (0, 2.17, 0.03), 'head': (0, 2.43, 0.03)}
for s, k in ((1, 'P'), (-1, 'N')):
    rest['upperArm_' + k] = (0.24 * s, 2.11, -0.01); rest['forearm_' + k] = (0.24 * s, 1.43, -0.01); rest['hand_' + k] = (0.24 * s, 0.81, -0.01)
    rest['thigh_' + k] = (0.11 * s, 1.25, 0); rest['shin_' + k] = (0.11 * s, 0.59, 0)
mat = bpy.data.materials.new('wax'); mat.use_nodes = True
nt = mat.node_tree; bsdf = nt.nodes['Principled BSDF']
attr = nt.nodes.new('ShaderNodeVertexColor'); attr.layer_name = 'Col'
nt.links.new(attr.outputs['Color'], bsdf.inputs['Base Color']); bsdf.inputs['Roughness'].default_value = 0.45
for k, v in (('Subsurface Weight', 0.35), ('Subsurface Radius', (0.03, 0.015, 0.006))):
    try: bsdf.inputs[k].default_value = v
    except Exception: pass
fl = bpy.data.materials.new('flame'); fl.use_nodes = True
fb = fl.node_tree.nodes['Principled BSDF']; fb.inputs['Emission Color'].default_value = (1, 0.55, 0.15, 1); fb.inputs['Emission Strength'].default_value = 60
parent_of = {}
for o in list(bpy.context.scene.objects):
    base = o.name.split('.')[0]
    if o.type == 'MESH' and base in rest:
        o.location = o.location + B(*rest[base]); o.data.materials.clear(); o.data.materials.append(mat)
    elif o.name.startswith('flame_'):
        part = o.name.split('_')[1]
        p = o.location + B(*rest[part])
        bpy.ops.mesh.primitive_uv_sphere_add(radius=0.012, location=p, segments=8, ring_count=6)
        s = bpy.context.active_object; s.scale = (1, 1, 2.2); s.data.materials.append(fl)
        l = bpy.data.objects.new('fl', bpy.data.lights.new('fl', 'POINT')); l.data.energy = 1.2; l.data.color = (1, 0.6, 0.25); l.data.shadow_soft_size = 0.01
        l.location = p + Vector((0, 0, 0.02)); bpy.context.scene.collection.objects.link(l)
cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam')); bpy.context.scene.collection.objects.link(cam)
cam.location = B(0.32, 1.98, 1.15); t = B(0.0, 2.3, 0.05)
cam.rotation_euler = (t - cam.location).to_track_quat('-Z', 'Y').to_euler(); cam.data.lens = 40
bpy.context.scene.camera = cam
for (p, e, c, sz) in (((0.1, 2.05, 0.55), 22, (1, 0.62, 0.3), 0.04), ((-0.6, 1.7, 0.9), 25, (1, 0.5, 0.2), 0.1), ((-0.8, 3.0, -1.2), 220, (0.35, 0.5, 0.8), 0.3)):
    l = bpy.data.objects.new('l', bpy.data.lights.new('l', 'POINT')); l.data.energy = e; l.data.color = c; l.data.shadow_soft_size = sz; l.location = B(*p)
    bpy.context.scene.collection.objects.link(l)
w = bpy.data.worlds.new('w'); w.use_nodes = True; w.node_tree.nodes['Background'].inputs[0].default_value = (0.0, 0.0, 0.0, 1)
sc = bpy.context.scene; sc.world = w; sc.render.engine = 'CYCLES'; sc.cycles.device = 'CPU'; sc.cycles.samples = 64
sc.render.resolution_x, sc.render.resolution_y = 900, 900; sc.render.filepath = out; sc.view_settings.view_transform = 'AgX'
sc.view_settings.look = 'AgX - Punchy'; sc.view_settings.exposure = 0.6
bpy.ops.render.render(write_still=True)
print('rendered', out)

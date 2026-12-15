# Preview render of assets/models/tallow.glb assembled in its rest pose (Cycles, CPU). Dev tool only.
#   python blender/preview.py [out.png] [view: front|side|face|back]
import bpy, math, os, sys
from mathutils import Vector
HERE = os.path.dirname(os.path.abspath(__file__))
out = sys.argv[-2] if len(sys.argv) > 2 and sys.argv[-2].endswith('.png') else '/tmp/bl/preview.png'
view = sys.argv[-1] if sys.argv[-1] in ('front', 'side', 'face', 'back', 'threeq') else 'front'
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=os.path.join(HERE, '..', 'assets', 'models', 'tallow.glb'))
B = lambda x, y, z: Vector((x, -z, y))
rest = {'pelvis': (0, 1.27, 0), 'chest': (0, 1.35, 0), 'neck': (0, 2.17, 0.03), 'head': (0, 2.43, 0.03)}
for s, k in ((1, 'P'), (-1, 'N')):
    rest['upperArm_' + k] = (0.24 * s, 2.11, -0.01); rest['forearm_' + k] = (0.24 * s, 1.43, -0.01); rest['hand_' + k] = (0.24 * s, 0.81, -0.01)
    rest['thigh_' + k] = (0.11 * s, 1.25, 0); rest['shin_' + k] = (0.11 * s, 0.59, 0)
mat = bpy.data.materials.new('vc'); mat.use_nodes = True
nt = mat.node_tree; bsdf = nt.nodes['Principled BSDF']
attr = nt.nodes.new('ShaderNodeVertexColor'); attr.layer_name = 'Col'
nt.links.new(attr.outputs['Color'], bsdf.inputs['Base Color']); bsdf.inputs['Roughness'].default_value = 0.5
try:
    bsdf.inputs['Subsurface Weight'].default_value = 0.15; bsdf.inputs['Subsurface Radius'].default_value = (0.02, 0.012, 0.006)
except Exception: pass
for o in list(bpy.context.scene.objects):
    base = o.name.split('.')[0]
    if o.type == 'MESH' and base in rest:
        o.location = o.location + B(*rest[base])
        o.data.materials.clear(); o.data.materials.append(mat)
        if o.data.color_attributes: o.data.color_attributes.active_color = o.data.color_attributes[0]; attr.layer_name = o.data.color_attributes[0].name
    elif o.type == 'MESH': print('unplaced', o.name)
cam_pos = {'front': (0.0, 1.9, 3.2), 'side': (3.2, 1.9, 0.0), 'back': (0, 2.0, -3.2), 'face': (0.0, 2.55, 0.85), 'threeq': (1.7, 2.3, 2.4)}[view]
target = (0, 2.5, 0.03) if view == 'face' else (0, 1.45, 0)
cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam')); bpy.context.scene.collection.objects.link(cam)
cam.location = B(*cam_pos); d = B(*target) - cam.location; cam.rotation_euler = d.to_track_quat('-Z', 'Y').to_euler()
cam.data.lens = 35 if view != 'face' else 45
bpy.context.scene.camera = cam
for (p, e, c) in (((1.5, 3.2, 2.5), 300, (1, 0.85, 0.6)), ((-2, 1.5, 1.0), 120, (0.6, 0.7, 1.0)), ((0, 2.5, -2.5), 200, (1, 0.6, 0.3))):
    l = bpy.data.objects.new('l', bpy.data.lights.new('l', 'POINT')); l.data.energy = e; l.data.color = c; l.location = B(*p)
    bpy.context.scene.collection.objects.link(l)
w = bpy.data.worlds.new('w'); w.use_nodes = True; w.node_tree.nodes['Background'].inputs[0].default_value = (0.01, 0.01, 0.012, 1)
bpy.context.scene.world = w
sc = bpy.context.scene; sc.render.engine = 'CYCLES'; sc.cycles.device = 'CPU'; sc.cycles.samples = 24
sc.render.resolution_x, sc.render.resolution_y = (520, 760) if view != 'face' else (600, 600)
sc.render.filepath = out; sc.view_settings.view_transform = 'Standard'
bpy.ops.render.render(write_still=True)
print('rendered', out)

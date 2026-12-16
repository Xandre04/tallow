# Preview render of assets/models/tallow.glb assembled on its rig (Cycles, CPU). Dev tool only.
#   python blender/preview.py [out.png] [view: front|side|face|back|threeq] [pose: rest|stalk]
# The rig numbers mirror src/enemy/model.js; 'stalk' is roughly the game's idle stoop.
import bpy, math, os, sys
from mathutils import Vector, Matrix, Euler
HERE = os.path.dirname(os.path.abspath(__file__))
args = [a for a in sys.argv if not a.endswith('.py')]
out = next((a for a in args if a.endswith('.png')), '/tmp/bl/preview.png')
view = next((a for a in args if a in ('front', 'side', 'face', 'back', 'threeq')), 'front')
pose = next((a for a in args if a in ('rest', 'stalk')), 'rest')
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=os.path.join(HERE, '..', 'assets', 'models', 'tallow.glb'))
C = Matrix(((1, 0, 0), (0, 0, -1), (0, 1, 0)))          # three.js -> Blender
B = lambda x, y, z: C @ Vector((x, y, z))
HIP_Y, THIGH, SHIN, UPPER, FORE, CHEST_LEN, NECK_LEN, SH_X = 1.5, 0.76, 0.72, 0.8, 0.76, 0.92, 0.46, 0.2
# bone: (parent, offset in parent (three.js), rotation xyz for 'stalk')
bones = {'pelvis': (None, (0, HIP_Y - 0.06, 0), (0, 0, 0)), 'chest': ('pelvis', (0, 0.08, 0), (0.62, 0, 0.07)),
         'neck': ('chest', (0, CHEST_LEN - 0.04, 0.03), (0.7, 0, 0)), 'head': ('neck', (0, NECK_LEN, 0), (-0.95, 0.1, 0.3))}
for s, k in ((1, 'P'), (-1, 'N')):
    bones['upperArm_' + k] = ('chest', (SH_X * s, CHEST_LEN - 0.1, -0.01), (-0.55, 0, 0.08 * s)); bones['forearm_' + k] = ('upperArm_' + k, (0, -UPPER, 0), (-0.2, 0, 0))
    bones['hand_' + k] = ('forearm_' + k, (0, -FORE, 0), (-0.15, 0, 0))
    bones['thigh_' + k] = ('pelvis', (0.09 * s, -0.02, 0), (-0.15, 0, 0.03 * s)); bones['shin_' + k] = ('thigh_' + k, (0, -THIGH, 0), (0.24, 0, 0))
emp = {}
for name, (par, off, rot) in bones.items():
    e = bpy.data.objects.new('b_' + name, None); bpy.context.scene.collection.objects.link(e)
    if par: e.parent = emp[par]
    e.location = B(*off)
    if pose == 'stalk': e.rotation_mode = 'QUATERNION'; e.rotation_quaternion = (C @ Euler(rot, 'XYZ').to_matrix() @ C.transposed()).to_quaternion()
    emp[name] = e
mat = bpy.data.materials.new('vc'); mat.use_nodes = True
nt = mat.node_tree; bsdf = nt.nodes['Principled BSDF']
attr = nt.nodes.new('ShaderNodeVertexColor'); attr.layer_name = 'Col'
nt.links.new(attr.outputs['Color'], bsdf.inputs['Base Color']); bsdf.inputs['Roughness'].default_value = 0.5
try:
    bsdf.inputs['Subsurface Weight'].default_value = 0.15; bsdf.inputs['Subsurface Radius'].default_value = (0.02, 0.012, 0.006)
    bsdf.inputs['Emission Color'].default_value = (1.0, 0.35, 0.06, 1)
    mul = nt.nodes.new('ShaderNodeMath'); mul.operation = 'MULTIPLY'; mul.inputs[1].default_value = 4.0
    nt.links.new(attr.outputs['Alpha'], mul.inputs[0]); nt.links.new(mul.outputs[0], bsdf.inputs['Emission Strength'])
except Exception as ex: print('material', ex)
for o in list(bpy.context.scene.objects):
    base = o.name.split('.')[0]
    if o.type == 'MESH' and base in bones:
        o.parent = emp[base]; o.matrix_parent_inverse = Matrix.Identity(4); o.location = (0, 0, 0)
        o.data.materials.clear(); o.data.materials.append(mat)
        if o.data.color_attributes: attr.layer_name = o.data.color_attributes[0].name
    elif o.type == 'MESH': print('unplaced', o.name)
top = 2.6 if pose == 'stalk' else 3.0
cam_pos = {'front': (0.0, 1.7, 4.2), 'side': (4.2, 1.7, 0.3), 'back': (0, 1.9, -4.0), 'face': (0.0, top - 0.25, 1.2), 'threeq': (2.4, 2.0, 3.2)}[view]
headw = emp['head']; bpy.context.view_layer.update()
hp = headw.matrix_world.translation; hp3 = (hp.x, hp.z, -hp.y)
target = (hp3[0], hp3[1] + 0.12, hp3[2]) if view == 'face' else (0, 1.5, 0.2)
if view == 'face':   # straight at the face, along the head's own forward axis
    mw = headw.matrix_world; fwd = mw.to_3x3() @ B(0.25, 0.1, 1).normalized(); ctr = mw @ B(0, 0.15, 0.05)
    cp = ctr + fwd * 0.85; cam_pos = (cp.x, cp.z, -cp.y); target = (ctr.x, ctr.z, -ctr.y)
cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam')); bpy.context.scene.collection.objects.link(cam)
cam.location = B(*cam_pos); d = B(*target) - cam.location; cam.rotation_euler = d.to_track_quat('-Z', 'Y').to_euler()
cam.data.lens = 35 if view != 'face' else 50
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

# Cycles renders of assets/models/tallow.glb, posed on its rig, for look-dev and the README. Dev tool only.
#   python blender/preview.py out.png [view: body|side|back|face|hero] [pose: rest|stalk] [size, e.g. 900x1200]
# The poses mirror src/enemy/model.js (three.js axes: y up, +z the way it faces).
import bpy, math, os, re, sys
from mathutils import Vector, Matrix, Euler
HERE = os.path.dirname(os.path.abspath(__file__)); args = sys.argv[1:]
pick = lambda opts, d: next((a for a in args if a in opts), d)
out = next((a for a in args if a.endswith('.png')), '/tmp/bl/preview.png'); view = pick(('body', 'side', 'back', 'face', 'hero'), 'body'); pose = pick(('rest', 'stalk'), 'stalk')
W, H = map(int, next((a for a in args if re.fullmatch(r'\d+x\d+', a)), '700x1000').split('x'))
bpy.ops.wm.read_factory_settings(use_empty=True); sc = bpy.context.scene
bpy.ops.import_scene.gltf(filepath=os.path.join(HERE, '..', 'assets', 'models', 'tallow.glb'))
C = Matrix(((1, 0, 0, 0), (0, 0, -1, 0), (0, 1, 0, 0), (0, 0, 0, 1))); B = lambda x, y, z: C @ Vector((x, y, z))
ROT = {'chest': (0.55, 0, 0.05), 'neck': (0.45, 0, 0), 'head': (-0.78, 0.05, 0.2), 'jaw': (0.08, 0, 0.03), 'upperArm_P': (-0.62, 0, 0.1), 'upperArm_N': (-0.5, 0, -0.08), 'forearm_P': (-0.35, 0, 0), 'forearm_N': (-0.15, 0, 0),
       'hand_P': (-0.3, 0, 0), 'hand_N': (-0.15, 0, 0), 'thigh_P': (-0.2, 0, 0.04), 'thigh_N': (-0.08, 0, -0.06), 'shin_P': (0.3, 0, 0), 'shin_N': (0.2, 0, 0)} if pose == 'stalk' else {}
rig = next(o for o in sc.objects if o.type == 'ARMATURE'); D = {}                    # D: bind space -> posed space, per bone
def walk(b, parent):
    p = rig.matrix_world @ b.head_local; r = C @ Euler(ROT.get(b.name, (0, 0, 0)), 'XYZ').to_matrix().to_4x4() @ C.inverted()
    D[b.name] = parent @ Matrix.Translation(p) @ r @ Matrix.Translation(-p)
    for c in b.children: walk(c, D[b.name])
for b in rig.data.bones:
    if not b.parent: walk(b, Matrix.Identity(4))
flames = [(o.name.split('_', 1)[1].rsplit('_', 1)[0], o.matrix_world.translation.copy()) for o in sc.objects if o.name.startswith('flame_')]
rest = {b.name: rig.matrix_world @ b.matrix_local for b in rig.data.bones}
for name in D: rig.pose.bones[name].matrix = rig.matrix_world.inverted() @ D[name] @ rest[name]; bpy.context.view_layer.update()
# material: the ember rides in the metalness slot, the eyeshine in red
body = next(o for o in sc.objects if o.type == 'MESH' and len(o.data.vertices) > 1000); mat = body.data.materials[0]; nt = mat.node_tree; bs = next(n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED')
ember = bs.inputs['Metallic'].links[0].from_socket; nt.links.remove(bs.inputs['Metallic'].links[0]); bs.inputs['Metallic'].default_value = 0
bs.inputs['Subsurface Weight'].default_value = 0.2; bs.inputs['Subsurface Radius'].default_value = (0.02, 0.009, 0.004); bs.inputs['Emission Color'].default_value = (1, 0.27, 0.04, 1)
m = nt.nodes.new('ShaderNodeMath'); m.operation = 'POWER'; m.inputs[1].default_value = 2; k = nt.nodes.new('ShaderNodeMath'); k.operation = 'MULTIPLY'; k.inputs[1].default_value = 7
nt.links.new(ember, m.inputs[0]); nt.links.new(m.outputs[0], k.inputs[0]); nt.links.new(k.outputs[0], bs.inputs['Emission Strength'])
fm = bpy.data.materials.new('flame'); fm.use_nodes = True; fb = fm.node_tree.nodes['Principled BSDF']; fb.inputs['Emission Color'].default_value = (1, 0.5, 0.13, 1); fb.inputs['Emission Strength'].default_value = 22
def lamp(p, e, c, size=0.02):
    l = bpy.data.objects.new('l', bpy.data.lights.new('l', 'POINT')); l.data.energy = e; l.data.color = c; l.data.shadow_soft_size = size; l.location = p; sc.collection.objects.link(l)
for bone, p in flames:
    p = D[bone] @ p
    bpy.ops.mesh.primitive_uv_sphere_add(radius=0.0085, location=p + Vector((0, 0, 0.012)), segments=12, ring_count=8); s = bpy.context.active_object; s.scale = (1, 1, 2.6); s.data.materials.append(fm); s.visible_shadow = False
    lamp(p + Vector((0, 0, 0.03)), 0.5, (1, 0.52, 0.2))
head = D['head'] @ (rest['head'].translation + B(0, 0.12, 0.05)); fwd = (D['head'].to_3x3() @ B(0, 0, 1).to_3d()).normalized()
cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam')); sc.collection.objects.link(cam); sc.camera = cam
P = {'body': (B(0.5, 1.2, 4.9), B(0.02, 1.4, 0.25), 42), 'side': (B(4.2, 1.5, 0.9), B(0, 1.4, 0.3), 42), 'back': (B(-1.6, 1.9, -3.8), B(0, 1.4, 0.2), 42),
     'face': (head + fwd * 1.25 + B(0.16, -0.05, 0), head + B(0, 0.05, 0), 50), 'hero': (head + B(0.3, -0.45, 1.6), head + B(-0.02, -0.1, -0.05), 46)}[view]
cam.location = P[0]; cam.rotation_euler = (P[1] - P[0]).to_track_quat('-Z', 'Y').to_euler(); cam.data.lens = P[2]
d = (P[0] - P[1]).length; side = (P[1] - P[0]).cross(Vector((0, 0, 1))).normalized(); dim = 0.3 if view == 'hero' else 1
lamp(P[0] + side * d * 0.55 + Vector((0, 0, -d * 0.12)), 38 * d * d * dim, (1, 0.86, 0.66), 0.05 * d); lamp(P[1] - (P[0] - P[1]) * 0.5 - side * d * 0.55 + Vector((0, 0, d * 0.4)), 22 * d * d * dim, (0.45, 0.6, 0.85), 0.1)
sc.world = bpy.data.worlds.new('w'); sc.world.use_nodes = True; sc.world.node_tree.nodes['Background'].inputs[0].default_value = (0, 0, 0, 1)
sc.render.engine = 'CYCLES'; sc.cycles.device = 'CPU'; sc.cycles.samples = 40; sc.cycles.use_denoising = True; sc.render.resolution_x, sc.render.resolution_y = W, H
sc.render.filepath = out; sc.view_settings.view_transform = 'AgX'; sc.view_settings.look = 'AgX - Medium High Contrast'; sc.view_settings.exposure = 0.3
bpy.ops.render.render(write_still=True); print('rendered', out)

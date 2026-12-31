// Standing water: one mesh for all the flooded patches (POOLS in groundMap.js), and a planar reflection for it. The scene
// is drawn once more from a camera mirrored in the floor, at half size, but only while a patch is in view and near.
import * as THREE from 'three';
import { QUALITY } from '../core/settings.js';
import { POOLS } from './groundMap.js';
import { noiseTexture, surfaceTime } from '../render/surface.js';

const Y = 0.006, RANGE = 24, RINGS = 6;
const _p = new THREE.Vector3(), _d = new THREE.Vector3(), _u = new THREE.Vector3(), _m = new THREE.Matrix4(), _sph = new THREE.Sphere(), _fr = new THREE.Frustum();
const BIAS = new THREE.Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);

export class Water {
  constructor(game, ground) { this.game = game; this.ground = ground; this.live = false; this.ring = 0; }

  init(root) {
    const pos = [], idx = [];
    this.pools = POOLS.map(([name, blobs]) => {
      const x0 = Math.min(...blobs.map((b) => b[0] - b[2] * 1.3)), x1 = Math.max(...blobs.map((b) => b[0] + b[2] * 1.3));
      const z0 = Math.min(...blobs.map((b) => b[1] - b[2] * 1.3)), z1 = Math.max(...blobs.map((b) => b[1] + b[2] * 1.3)), n = pos.length / 3;
      pos.push(x0, Y, z0, x0, Y, z1, x1, Y, z1, x1, Y, z0); idx.push(n, n + 1, n + 2, n, n + 2, n + 3);
      return { name, blobs, x: (x0 + x1) / 2, z: (z0 + z1) / 2, r: Math.hypot(x1 - x0, z1 - z0) / 2 };
    });
    const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setIndex(idx);
    this.u = {
      uGround: { value: this.ground.texture }, uGroundSize: { value: this.ground.size }, uNoise: { value: noiseTexture() }, uTime: surfaceTime,
      uReflect: { value: null }, uMirror: { value: new THREE.Matrix4() }, uHas: { value: 0 },
      uRings: { value: Array.from({ length: RINGS }, () => new THREE.Vector4(0, 0, 99, 0)) }, uFog: { value: new THREE.Vector4() },
    };
    this.mesh = new THREE.Mesh(geo, new THREE.ShaderMaterial({
      uniforms: this.u, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      vertexShader: 'varying vec3 vP; void main() { vP = position; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }',
      fragmentShader: `
        uniform sampler2D uGround, uNoise, uReflect; uniform vec2 uGroundSize; uniform float uTime, uHas; uniform mat4 uMirror;
        uniform vec4 uRings[${RINGS}]; uniform vec4 uFog; varying vec3 vP;
        void main() {
          float depth = texture2D(uGround, vP.xz / uGroundSize).b * 0.6 + (texture2D(uNoise, vP.xz * 0.31).r - 0.5) * 0.05 - 0.02;
          if (depth <= 0.0) discard;
          vec3 V = cameraPosition - vP; float dist = length(V); V /= dist;
          vec2 s = (texture2D(uNoise, vP.xz * 0.23 + vec2(0.012, 0.007) * uTime).ba + texture2D(uNoise, vP.zx * 0.37 - vec2(0.009, 0.014) * uTime).ba - 1.0) * 0.10;
          for (int i = 0; i < ${RINGS}; i++) {                       // rings from your steps
            vec4 g = uRings[i]; vec2 q = vP.xz - g.xy; float r = length(q), w = r - g.z * 1.1;
            s += q / max(r, 0.05) * sin(w * 26.0) * exp(-w * w * 14.0) * exp(-g.z * 1.5) * g.w;
          }
          float still = smoothstep(0.0, 0.06, depth);
          vec3 N = normalize(vec3(-s.x, 1.0, -s.y));
          float F = 0.10 + 0.90 * pow(1.0 - max(dot(N, V), 0.0), 3.6);          // stronger than real water, so it reads in the dark
          vec4 m = uMirror * vec4(vP, 1.0);
          vec2 uv = m.xy / m.w + s * vec2(0.55, 0.9) * (1.0 / (1.0 + dist * 0.12));
          vec3 refl = mix(vec3(0.010, 0.012, 0.011), texture2D(uReflect, clamp(uv, 0.002, 0.998)).rgb, uHas);
          float edge = smoothstep(0.0, 0.03, depth), murk = 1.0 - exp(-depth * 4.0);
          float fog = exp(-uFog.w * uFog.w * dist * dist);
          float a = (F + (1.0 - F) * murk * 0.8) * edge;
          vec3 col = (refl * min(1.0, F * 1.3) + vec3(0.0022, 0.0030, 0.0024) * murk) * edge;
          gl_FragColor = vec4(mix(uFog.rgb * a, col, fog), a);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }` }));
    this.mesh.name = 'water'; this.mesh.frustumCulled = false; this.mesh.renderOrder = 1; root.add(this.mesh);
    this.cam = new THREE.PerspectiveCamera(); this.cam.matrixAutoUpdate = true;
    this.rt = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType });
    this.u.uReflect.value = this.rt.texture;
    const ev = this.game.events, splash = (x, z, k) => { if (this.ground.depthAt(x, z) > 0.03) this.u.uRings.value[this.ring = (this.ring + 1) % RINGS].set(x, z, 0, k); };
    ev.on('footstep', ({ x, z, kind }) => splash(x, z, kind === 'sprint' ? 0.3 : kind === 'crouch' ? 0.07 : 0.17));
    ev.on('playerMove', ({ x, z, kind }) => { if (kind === 'land' || kind === 'slide') splash(x, z, 0.4); });
  }

  update(dt) {
    surfaceTime.value = (surfaceTime.value + dt) % 1000;
    for (const r of this.u.uRings.value) r.z = Math.min(99, r.z + dt);
  }

  /** Is any patch near, on screen and not behind a wall? */
  inView() {
    const { camera, grid } = this.game;
    camera.updateWorldMatrix(true, false); _p.setFromMatrixPosition(camera.matrixWorld);
    _fr.setFromProjectionMatrix(_m.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse.copy(camera.matrixWorld).invert()));
    return this.pools.some((w) => {
      if (Math.hypot(w.x - _p.x, w.z - _p.z) > RANGE + w.r) return false;
      return w.blobs.some(([x, z, r]) => _fr.intersectsSphere(_sph.set(_d.set(x, 0, z), r * 1.2)) && [[0, 0], [r, 0], [-r, 0], [0, r], [0, -r]].some(([a, b]) => grid.hasLineOfSight(_p.x, _p.z, x + a, z + b)));
    });
  }

  /** Draw the mirrored view. Called by the scene pass before the main draw (Medium and High). */
  reflect(renderer, scene, w, h) {
    const q = QUALITY[this.game.settings.quality] || QUALITY.medium, cam = this.cam, main = this.game.camera, f = scene.fog;
    if (f) this.u.uFog.value.set(f.color.r, f.color.g, f.color.b, f.density);
    this.live = !!q.reflection && this.inView();
    this.u.uHas.value = this.live ? 1 : 0;
    if (!this.live) return false;
    this.rt.setSize(Math.max(2, Math.round(w * q.reflection)), Math.max(2, Math.round(h * q.reflection)));
    // mirror position, direction and up vector in the plane y = Y
    cam.position.set(_p.x, 2 * Y - _p.y, _p.z);
    _d.set(0, 0, -1).transformDirection(main.matrixWorld); _u.set(0, 1, 0).transformDirection(main.matrixWorld);
    cam.up.set(_u.x, -_u.y, _u.z); cam.lookAt(_d.set(_d.x, -_d.y, _d.z).add(cam.position));
    cam.fov = main.fov; cam.aspect = main.aspect; cam.near = 0.1; cam.far = 32; cam.updateProjectionMatrix(); cam.updateMatrixWorld();
    this.u.uMirror.value.copy(BIAS).multiply(cam.projectionMatrix).multiply(cam.matrixWorldInverse);
    const body = this.game.player?.body?.root, was = body?.visible;
    this.mesh.visible = false; if (body) body.visible = false; // your own hands would hang in mid-air down there
    renderer.setRenderTarget(this.rt); renderer.clear(); renderer.render(scene, cam);
    this.mesh.visible = true; if (body) body.visible = was;
    return true;
  }
}

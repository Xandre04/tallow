// The Tallow Man: the sculpted, textured, smooth-skinned body from assets/models/tallow.glb (blender/tallow_man.py)
// and its procedural animation. One skinned mesh (15 bones) + 2 Points objects for the wick flames.
// If the file cannot be loaded, a simple procedural wax figure on the same rig stands in for it.
import * as THREE from 'three';

// ------------------------------------------------------------------ noise
function hash3(x, y, z) {
  let h = (x * 374761393 + y * 668265263 + z * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}
function vnoise(x, y, z) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const xf = x - xi, yf = y - yi, zf = z - zi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf), w = zf * zf * (3 - 2 * zf);
  const l = (a, b, t) => a + (b - a) * t;
  const c = (dx, dy, dz) => hash3(xi + dx, yi + dy, zi + dz);
  return l(l(l(c(0, 0, 0), c(1, 0, 0), u), l(c(0, 1, 0), c(1, 1, 0), u), v),
    l(l(c(0, 0, 1), c(1, 0, 1), u), l(c(0, 1, 1), c(1, 1, 1), u), v), w) * 2 - 1;
}
function fbm(x, y, z) { return vnoise(x, y, z) * 0.6 + vnoise(x * 2.1, y * 2.1, z * 2.1) * 0.3 + vnoise(x * 4.3, y * 4.3, z * 4.3) * 0.1; }

// seeded rng so the figure is identical every run
function mulberry(a) { return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

// ------------------------------------------------------------------ colours
const WAX = new THREE.Color(0xb3a782), WAX_GREY = new THREE.Color(0x8d897a), WAX_YEL = new THREE.Color(0xcdb983);
const SOOT = new THREE.Color(0x2a241c), WICK = new THREE.Color(0x0c0a08);
const _c = new THREE.Color(), _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _v = new THREE.Vector3(), _s = new THREE.Vector3();

/** Tag a geometry with a flat colour + a "kind" (0 wax, 1 wick) used by the displacement pass. */
function paint(geo, color, kind = 0) {
  const n = geo.attributes.position.count;
  const col = new Float32Array(n * 3), k = new Float32Array(n);
  for (let i = 0; i < n; i++) { col[i * 3] = color.r; col[i * 3 + 1] = color.g; col[i * 3 + 2] = color.b; k[i] = kind; }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.setAttribute('kind', new THREE.BufferAttribute(k, 1));
  geo.setAttribute('glow', new THREE.BufferAttribute(new Float32Array(n), 1));
  return geo;
}
function place(geo, x, y, z, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) {
  _e.set(rx, ry, rz); _q.setFromEuler(_e);
  _m.compose(_v.set(x, y, z), _q, _s.set(sx, sy, sz));
  geo.applyMatrix4(_m);
  return geo;
}
/** Merge indexed geometries with position/normal/color/kind. */
function merge(list) {
  let nv = 0, ni = 0;
  for (const g of list) { nv += g.attributes.position.count; ni += g.index ? g.index.count : g.attributes.position.count; }
  const pos = new Float32Array(nv * 3), nor = new Float32Array(nv * 3), col = new Float32Array(nv * 3), kind = new Float32Array(nv), glow = new Float32Array(nv);
  const idx = new Uint32Array(ni);
  let vo = 0, io = 0;
  for (const g of list) {
    const c = g.attributes.position.count;
    pos.set(g.attributes.position.array, vo * 3); nor.set(g.attributes.normal.array, vo * 3);
    col.set(g.attributes.color.array, vo * 3); kind.set(g.attributes.kind.array, vo);
    if (g.attributes.glow) glow.set(g.attributes.glow.array, vo);
    if (g.index) { const a = g.index.array; for (let i = 0; i < a.length; i++) idx[io++] = a[i] + vo; }
    else for (let i = 0; i < c; i++) idx[io++] = i + vo;
    vo += c; g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  out.setAttribute('kind', new THREE.BufferAttribute(kind, 1));
  out.setAttribute('glow', new THREE.BufferAttribute(glow, 1));
  out.setIndex(new THREE.BufferAttribute(idx, 1));
  return out;
}

/** Melt pass: displace wax vertices along the normal with fbm, sag them, tint by noise, darken crevices. */
function melt(geo, { amp = 0.01, freq = 9, seed = 0, sag = 0, soot = null } = {}) {
  const p = geo.attributes.position, n = geo.attributes.normal, col = geo.attributes.color, k = geo.attributes.kind;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const isWax = k.getX(i) < 0.5;
    const big = fbm(x * freq * 0.35 + seed, y * freq * 0.35, z * freq * 0.35);
    const fine = fbm(x * freq + 11 + seed, y * freq * 0.6, z * freq);
    let d = (big * 0.6 + fine * 0.4) * amp * (isWax ? 1 : 0.25);
    p.setXYZ(i, x + n.getX(i) * d, y + n.getY(i) * d - (isWax ? sag * Math.max(0, big) : 0), z + n.getZ(i) * d);
    if (isWax) {
      const t = vnoise(x * 3 + seed, y * 2.5, z * 3) * 0.5 + 0.5;
      _c.copy(t < 0.5 ? WAX_GREY : WAX).lerp(t < 0.5 ? WAX : WAX_YEL, (t < 0.5 ? t : t - 0.5) * 2);
      const r = col.getX(i), g2 = col.getY(i), b = col.getZ(i);
      _c.r *= r / WAX.r; _c.g *= g2 / WAX.g; _c.b *= b / WAX.b; // keep any pre-tint (drips are yellower)
      const shade = 0.72 + 0.28 * THREE.MathUtils.clamp(0.5 + d / amp, 0, 1);
      _c.multiplyScalar(shade);
      if (soot) {
        let m = 9;
        for (const s of soot) { const dd = Math.hypot(x - s.x, y - s.y, z - s.z); if (dd < m) m = dd; }
        if (m < 0.09) _c.lerp(SOOT, (1 - m / 0.09) * 0.85);
      }
      col.setXYZ(i, _c.r, _c.g, _c.b);
    }
  }
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

/** Tapered capsule-ish limb from y=0 down to y=-len. bulge adds a mid swelling (0 = none). */
function limb(len, r0, r1, { seg = 10, rings = 12, bulge = 0, knob = 0 } = {}) {
  const pts = [];
  pts.push(new THREE.Vector2(0.0001, r0 * 0.8));
  for (let i = 0; i <= rings; i++) {
    const t = i / rings;
    let r = r0 + (r1 - r0) * t + bulge * Math.sin(Math.PI * t) ;
    if (knob && t > 0.85) r += knob * Math.sin((t - 0.85) / 0.15 * Math.PI * 0.5);
    if (i === 0) r *= 0.85;
    pts.push(new THREE.Vector2(r, -len * t));
  }
  pts.push(new THREE.Vector2(r1 * 0.7, -len - r1 * 0.5));
  pts.push(new THREE.Vector2(0.0001, -len - r1 * 0.75));
  return new THREE.LatheGeometry(pts, seg);
}
/** Teardrop wax drip hanging from y=0 down to y=-len. */
function drip(len, r) {
  const pts = [new THREE.Vector2(0.0001, r * 0.3), new THREE.Vector2(r, 0), new THREE.Vector2(r * 0.55, -len * 0.45),
    new THREE.Vector2(r * 0.65, -len * 0.8), new THREE.Vector2(r * 0.8, -len * 0.92), new THREE.Vector2(0.0001, -len)];
  return new THREE.LatheGeometry(pts, 6);
}
function blob(r, sx = 1, sy = 1, sz = 1, ws = 10, hs = 8) { const g = new THREE.SphereGeometry(r, ws, hs); g.scale(sx, sy, sz); return g; }

// ------------------------------------------------------------------ material
function makeMaterial(maps = null) {
  const mat = new THREE.MeshStandardMaterial(maps ? {
    ...maps, color: 0xffffff, roughness: 1.0, metalness: 0.0, emissive: new THREE.Color(0x0a0703), emissiveIntensity: 1.0,
  } : {
    color: 0xffffff, vertexColors: true, roughness: 0.46, metalness: 0.0, // muted: pale wax read as bone-white under the flashlight
    emissive: new THREE.Color(0x1c1408), emissiveIntensity: 1.0,
  });
  const uniforms = { uRim: { value: new THREE.Color(0x4a3416) }, uRimK: { value: 0.35 }, uEmber: { value: new THREE.Color(5.0, 1.6, 0.25) }, uEmberK: { value: 1 }, uEyeK: { value: 0.3 }, uCandleK: { value: 0.05 } };
  mat.userData.uniforms = uniforms;
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uRim = uniforms.uRim; sh.uniforms.uRimK = uniforms.uRimK; sh.uniforms.uEmber = uniforms.uEmber; sh.uniforms.uEmberK = uniforms.uEmberK; sh.uniforms.uEyeK = uniforms.uEyeK; sh.uniforms.uCandleK = uniforms.uCandleK;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\n#ifndef USE_ROUGHNESSMAP\nattribute float glow;\n#endif\nvarying float vEmber;\nvarying float vCrown;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvCrown = smoothstep(2.1, 3.1, position.y);\n#ifndef USE_ROUGHNESSMAP\nvEmber = glow;\n#else\nvEmber = 0.0;\n#endif');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uRim;\nuniform float uRimK;\nuniform vec3 uEmber;\nuniform float uEmberK;\nuniform float uEyeK;\nuniform float uCandleK;\nvarying float vEmber;\nvarying float vCrown;')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        // waxy subsurface rim: thin edges glow faintly as if lit from within
        float tallowRim = pow(1.0 - saturate(dot(normal, normalize(vViewPosition))), 2.5);
        #ifdef USE_ROUGHNESSMAP
          float tallowEmber = texelRoughness.b;                      // surface map: R eyeshine, G roughness, B ember
          float tallowLit = 0.35 + diffuseColor.r * 2.0;             // soot does not glow at the edges
        #else
          float tallowEmber = vEmber, tallowLit = 0.6 + 0.4 * vColor.r * 2.0;
        #endif
        totalEmissiveRadiance += uRim * uRimK * tallowRim * tallowLit;
        // its own candles light the head and shoulders (bind-pose height; no extra light in the scene)
        float tallowUp = 0.55 + 0.45 * dot(normal, normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz));
        totalEmissiveRadiance += diffuseColor.rgb * vec3(1.0, 0.56, 0.24) * uCandleK * vCrown * tallowUp;
        // the ember inside it, seen in the open belly, the throat, behind the sealed eye and between the ribs
        totalEmissiveRadiance += uEmber * uEmberK * tallowEmber * tallowEmber;
        #ifdef USE_ROUGHNESSMAP
          totalEmissiveRadiance += vec3(0.95, 1.0, 0.82) * uEyeK * texelRoughness.r;   // the eye without a lid catches any light there is
        #endif`);
  };
  mat.customProgramCacheKey = () => 'tallow-wax';
  return mat;
}

function makeFlameMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uIntensity: { value: 1 }, uScale: { value: 400 } },
    vertexShader: `
      attribute float aPhase; attribute float aSize;
      uniform float uTime; uniform float uIntensity; uniform float uScale;
      varying float vFlick; varying float vFade;
      void main() {
        float f = 0.75 + 0.18 * sin(uTime * 13.0 + aPhase * 7.0) + 0.12 * sin(uTime * 31.0 + aPhase * 3.0) + 0.08 * sin(uTime * 5.3 + aPhase);
        vFlick = f;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        float dist = -mv.z;
        vFade = exp(-dist * 0.05);
        gl_PointSize = clamp(aSize * f * (0.85 + 0.25 * uIntensity) * uScale / max(dist, 0.05), 0.0, 96.0);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `
      uniform float uIntensity;
      varying float vFlick; varying float vFade;
      void main() {
        vec2 uv = gl_PointCoord * 2.0 - 1.0;
        uv.y = -uv.y;                      // +y up
        float v = uv.y;                    // -1 bottom .. 1 top
        float w = mix(0.42, 0.08, clamp((v + 0.6) / 1.6, 0.0, 1.0));
        float core = exp(-pow(uv.x / (w * 0.55), 2.0) - pow((v + 0.35) / 0.42, 2.0));
        float body = exp(-pow(uv.x / w, 2.0) - pow((v + 0.1) / 0.75, 2.0));
        float halo = exp(-dot(uv, uv) * 2.2) * 0.22;
        vec3 col = vec3(1.0, 0.95, 0.75) * core * 1.6 + vec3(1.0, 0.45, 0.1) * body * 0.9 + vec3(0.9, 0.3, 0.05) * halo;
        float a = (core + body + halo) * vFlick * uIntensity * vFade;
        if (a < 0.003) discard;
        gl_FragColor = vec4(col * vFlick * uIntensity * vFade, 1.0);
      }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  });
}

// ------------------------------------------------------------------ the sculpted body (assets/models/tallow.glb)
// Built by blender/tallow_man.py: one skinned mesh in bind pose (bones named as in RIG below), colour / normal / surface
// maps, and empties flame_<bone>_<n> marking the wick flames. Optional: without it the procedural figure is used.
let assetsPromise = null;
export function loadTallowAssets(url = './assets/models/tallow.glb', onProgress) {
  if (!assetsPromise) {
    assetsPromise = import('three/addons/loaders/GLTFLoader.js').then(({ GLTFLoader }) => new GLTFLoader().loadAsync(url, onProgress)).then((gltf) => {
      let mesh = null; const flames = {};
      gltf.scene.updateMatrixWorld(true);
      gltf.scene.traverse((o) => {
        if (o.isSkinnedMesh) mesh = o;
        const m = /^flame_(.+)_\d+$/.exec(o.name); if (m) (flames[m[1]] ||= []).push(new THREE.Vector3().setFromMatrixPosition(o.matrixWorld));
      });
      const { map, normalMap, roughnessMap } = mesh.material;
      for (const t of [map, normalMap, roughnessMap]) t.anisotropy = 4;
      return (TallowModel.assets = { geometry: mesh.geometry, bones: mesh.skeleton.bones.map((b) => b.name), maps: { map, normalMap, roughnessMap }, flames });
    }).catch((e) => { console.info('[tallow] sculpted model not loaded, using the procedural one.', e?.message || e); return null; });
  }
  return assetsPromise;
}

const kf = (rate, dt) => 1 - Math.exp(-rate * dt);
const tr = (t, f, a) => Math.sin(t * f) * a + Math.sin(t * f * 1.7 + 1.3) * a * 0.6; // tremble

// ------------------------------------------------------------------ the figure
// too tall (~2.9 m upright, ~2.7 m stooped), arms that hang past the knees, a long neck (blender/tallow_man.py matches)
const HIP_Y = 1.5, THIGH = 0.76, SHIN = 0.72, UPPER = 0.74, FORE = 0.74;
const CHEST_LEN = 0.92, STOOP = 0.62, NECK_LEN = 0.36, SH_X = 0.235, HIP_X = 0.1, JAW_Y = 0.114;

export class TallowModel {
  constructor() {
    this.rng = mulberry(1931);
    this.material = makeMaterial(TallowModel.assets?.maps);
    this.flameMat = makeFlameMaterial();
    this.root = new THREE.Group(); this.root.name = 'TallowMan';
    this.parts = [];
    this.phase = 0; this.time = 0;
    this.moveBlend = 0; this.armBlend = 0; this.sniffBlend = 0; this.alertBlend = 0; this.deathBlend = 0; this.reachBlend = 0;
    this.deathPose = { thigh: -1.05, knee: 1.95, hipY: 0.7, chest: 1.25, neck: 1.6, head: -2.5, tilt: 0.42, shX: -2.2, shZ: 0.12, elbow: -1.0, wrist: -0.5 };
    this.runBlend = 0; this.breathT = 0; this.jawT = 0;
    const ch = () => ({ hz: 0, hy: 0, hx: 0, ch: 0, sh: [0, 0], el: [0, 0], wr: [0, 0] });
    this.spasm = { t: 1.2, hold: 0, freeze: 0, tgt: ch(), cur: ch() };
    this.listen = { t: 0, side: 0, roll: 0 };
    this.build();
  }

  /** Bones in skeleton order, by the names used in tallow.glb. */
  boneTable() {
    const t = { hips: this.hips, chest: this.chest, neck: this.neck, head: this.head, jaw: this.jaw };
    for (const a of this.arms) { const n = a.side > 0 ? 'P' : 'N'; t['upperArm_' + n] = a.sh; t['forearm_' + n] = a.el; t['hand_' + n] = a.wr; }
    for (const l of this.legs) { const n = l.side > 0 ? 'P' : 'N'; t['thigh_' + n] = l.th; t['shin_' + n] = l.kn; }
    return t;
  }

  /** The sculpted body: its geometry is already in bind pose and weighted, only the bone order has to be mapped. */
  buildSculpt(A) {
    const table = this.boneTable(), names = Object.keys(table), map = A.bones.map((n) => names.indexOf(n));
    const geo = A.geometry.clone(), si = geo.attributes.skinIndex, n = si.count, out = new Uint16Array(n * 4);
    for (let i = 0; i < n; i++) for (let k = 0; k < 4; k++) out[i * 4 + k] = map[si.getComponent(i, k)];
    geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(out, 4));
    this.hips.updateMatrixWorld(true);
    const R = this.rng, at = new THREE.Vector3();
    const flames = (bone) => {
      const p = [], ph = [], sz = [];
      for (const v of A.flames[bone] || []) { at.copy(v).sub(_v.setFromMatrixPosition(table[bone].matrixWorld)); p.push(at.x, at.y, at.z); ph.push(R() * 10); sz.push(0.05 + R() * 0.03); }
      return p.length ? this.makeFlames(p, ph, sz, table[bone], bone === 'chest' ? 'flames' : 'flames-' + bone) : null;
    };
    this.flames = flames('chest'); this.headFlames = flames('head');
    this.flameCount = Object.values(A.flames).reduce((s, l) => s + l.length, 0);
    this.bindBody(geo, Object.values(table));
  }

  makeFlames(pts, phase, size, bone, name) {
    const fg = new THREE.BufferGeometry();
    fg.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    fg.setAttribute('aPhase', new THREE.Float32BufferAttribute(phase, 1));
    fg.setAttribute('aSize', new THREE.Float32BufferAttribute(size, 1));
    const f = new THREE.Points(fg, this.flameMat);
    f.frustumCulled = false; f.renderOrder = 2; f.name = name;
    bone.add(f);
    return f;
  }

  bindBody(geo, bones) {
    const body = new THREE.SkinnedMesh(geo, this.material);
    body.name = 'TallowBody'; body.castShadow = true; body.receiveShadow = false;
    body.add(this.hips);
    this.root.add(body);
    this.root.updateMatrixWorld(true);
    body.bind(new THREE.Skeleton(bones));
    // generous fixed bounds so culling stays right in every pose (crouched death pose included)
    body.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 1.3, 0.4), 2.6);
    this.body = body; this.parts = null;
    this.triangles = geo.index.count / 3;
  }

  /** Queue a part's geometry (in its bone's local space); all parts become one rigidly skinned mesh. */
  mesh(geo, bone, name) {
    this.parts.push({ geo, bone, name });
  }

  /** Procedural figure: merge every part into a single SkinnedMesh: each vertex is bound 100% to its bone. */
  finishSkin() {
    const bones = Object.values(this.boneTable());
    this.hips.updateMatrixWorld(true);
    const ids = [];
    for (const { geo, bone } of this.parts) { geo.applyMatrix4(bone.matrixWorld); ids.push([geo.attributes.position.count, bones.indexOf(bone)]); }
    const geo = merge(this.parts.map(p => p.geo));
    const n = geo.attributes.position.count, si = new Uint16Array(n * 4), sw = new Float32Array(n * 4);
    let o = 0;
    for (const [count, b] of ids) for (let i = 0; i < count; i++, o++) { si[o * 4] = b; sw[o * 4] = 1; }
    geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4));
    geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sw, 4));
    geo.deleteAttribute('kind');
    geo.computeBoundingSphere();
    this.bindBody(geo, bones);
  }

  build() {
    const R = this.rng;
    const root = this.root;
    // hierarchy ---------------------------------------------------------
    this.hips = new THREE.Bone(); this.hips.position.y = HIP_Y;
    this.chest = new THREE.Bone(); this.chest.position.set(0, 0.08, 0); this.hips.add(this.chest);
    this.neck = new THREE.Bone(); this.neck.position.set(0, CHEST_LEN - 0.04, 0.03); this.chest.add(this.neck);
    this.head = new THREE.Bone(); this.head.position.set(0, NECK_LEN, 0); this.neck.add(this.head);
    this.jaw = new THREE.Bone(); this.jaw.position.set(0, JAW_Y, 0); this.head.add(this.jaw);
    this.arms = [1, -1].map((side) => {
      const sh = new THREE.Bone(); sh.position.set(SH_X * side, CHEST_LEN - 0.1, -0.01); this.chest.add(sh);
      const el = new THREE.Bone(); el.position.y = -UPPER; sh.add(el);
      const wr = new THREE.Bone(); wr.position.y = -FORE; el.add(wr);
      return { side, sh, el, wr };
    });
    this.legs = [1, -1].map((side) => {
      const th = new THREE.Bone(); th.position.set(HIP_X * side, -0.02, 0); this.hips.add(th);
      const kn = new THREE.Bone(); kn.position.y = -THIGH; th.add(kn);
      return { side, th, kn };
    });

    if (TallowModel.assets) { this.buildSculpt(TallowModel.assets); return; }

    // pelvis --------------------------------------------------------------
    {
      const parts = [];
      const pel = paint(new THREE.LatheGeometry([new THREE.Vector2(0.0001, -0.12), new THREE.Vector2(0.1, -0.1), new THREE.Vector2(0.15, -0.02), new THREE.Vector2(0.14, 0.08), new THREE.Vector2(0.1, 0.14), new THREE.Vector2(0.0001, 0.15)], 12), WAX);
      place(pel, 0, 0, 0, 0, 0, 0, 1, 1, 0.72); parts.push(pel);
      // hip bones jutting
      for (const s of [1, -1]) parts.push(place(paint(blob(0.045, 1.2, 0.8, 1), WAX), 0.12 * s, 0.03, 0.04));
      // sagging wax skirt drips
      for (let i = 0; i < 9; i++) {
        const a = R() * Math.PI * 2, rr = 0.13;
        parts.push(place(paint(drip(0.08 + R() * 0.16, 0.018 + R() * 0.012), WAX_YEL), Math.sin(a) * rr, -0.06, Math.cos(a) * rr * 0.72));
      }
      this.mesh(melt(merge(parts), { amp: 0.012, freq: 10, seed: 1 }), this.hips, 'pelvis');
    }

    // chest (torso, ribs, spine, shoulder blades, wicks) ------------------
    const flamePts = [], flamePhase = [], flameSize = [];
    {
      const parts = [], soot = [];
      const prof = [[0.0001, -0.02], [0.1, 0.0], [0.095, 0.12], [0.11, 0.25], [0.15, 0.38], [0.18, 0.5], [0.19, 0.62], [0.2, 0.72], [0.23, 0.8], [0.17, 0.87], [0.06, 0.9], [0.0001, 0.905]];
      const torso = paint(new THREE.LatheGeometry(prof.map(([r, y]) => new THREE.Vector2(r, y)), 16), WAX);
      // flatten front-back, ribs as ridges on front/sides, hollow belly
      const p = torso.attributes.position;
      for (let i = 0; i < p.count; i++) {
        let x = p.getX(i), y = p.getY(i), z = p.getZ(i);
        const r = Math.hypot(x, z) || 1e-4, nx = x / r, nz = z / r;
        let dr = 0;
        if (y > 0.36 && y < 0.7 && nz > -0.3) dr += 0.012 * Math.pow(Math.max(0, Math.sin(y * 46)), 3) * (0.5 + 0.5 * Math.abs(nx));
        if (y > 0.08 && y < 0.34 && nz > 0.3) dr -= 0.02 * Math.sin((y - 0.08) / 0.26 * Math.PI) * nz; // sunken belly
        p.setXYZ(i, x + nx * dr, y, (z + nz * dr) * 0.66);
      }
      torso.computeVertexNormals();
      parts.push(torso);
      // spine knuckles + shoulder blades + collarbones
      for (let y = 0.06; y < 0.86; y += 0.055) parts.push(place(paint(blob(0.022, 1.3, 0.8, 1, 8, 6), WAX), 0, y, -0.66 * (0.1 + 0.09 * Math.min(1, y / 0.5)) - 0.008));
      for (const s of [1, -1]) {
        parts.push(place(paint(blob(0.085, 1, 1.25, 0.35), WAX), 0.1 * s, 0.66, -0.125, 0.25, 0, 0.3 * s));
        parts.push(place(paint(limb(0.2, 0.018, 0.015, { seg: 6, rings: 4 }), WAX), 0.02 * s, 0.84, 0.07, 0, 0, -1.45 * s));
        // shoulder knobs
        parts.push(place(paint(blob(0.07, 1, 0.9, 0.9), WAX), 0.23 * s, 0.79, -0.01));
      }
      // hunched upper back: a slumped mass of wax between the shoulder blades
      parts.push(place(paint(blob(0.15, 1.15, 1.0, 0.55), WAX), 0, 0.7, -0.07, 0.3, 0, 0));
      parts.push(place(paint(blob(0.1, 1.3, 0.8, 0.9), WAX_YEL), 0.15, 0.85, -0.02));
      // thick runs of wax flowing down the chest and flank, lopsided
      for (const [x, y, z, l] of [[0.07, 0.62, 0.11, 0.2], [-0.05, 0.5, 0.12, 0.26], [0.16, 0.55, 0.06, 0.3], [-0.15, 0.7, 0.05, 0.18], [0.02, 0.3, 0.09, 0.22]]) {
        parts.push(place(paint(blob(0.035, 1, l / 0.07, 0.7, 8, 10), WAX_YEL), x, y - l * 0.4, z));
      }
      // drips running down the belly and back
      for (let i = 0; i < 14; i++) {
        const a = (R() - 0.5) * Math.PI * 1.6 + (i % 2 ? Math.PI : 0), y = 0.2 + R() * 0.55;
        const rr = 0.13 + y * 0.08;
        parts.push(place(paint(drip(0.08 + R() * 0.18, 0.016 + R() * 0.014), WAX_YEL), Math.sin(a) * rr, y, Math.cos(a) * rr * 0.66));
      }
      // wicks: blackened spines sprouting from shoulders and back like quills
      const wickSpots = [];
      for (const s of [1, -1]) {
        wickSpots.push([0.17 * s, 0.86, -0.02, 0.35 * s, 0.24], [0.22 * s, 0.82, -0.07, 0.7 * s, 0.2], [0.1 * s, 0.87, -0.06, 0.15 * s, 0.3]);
        wickSpots.push([0.08 * s, 0.7, -0.14, 0.35 * s, 0.28], [0.13 * s, 0.55, -0.12, 0.6 * s, 0.22], [0.05 * s, 0.42, -0.11, 0.25 * s, 0.18]);
      }
      wickSpots.push([0.0, 0.78, -0.14, 0, 0.3], [0.02, 0.62, -0.14, 0.05, 0.25]);
      wickSpots.forEach(([x, y, z, roll, len], i) => {
        const back = z < -0.09;
        const pitch = back ? -0.75 - R() * 0.35 : -0.25 - R() * 0.3; // lean back
        const rz = -roll * 0.9 + (R() - 0.5) * 0.25;
        const L = len * (0.8 + R() * 0.45);
        const w = paint(limb(L, 0.014, 0.007, { seg: 5, rings: 4 }), WICK, 1);
        // limb grows down -y; flip to grow up from (x,y,z)
        place(w, 0, 0, 0, Math.PI, 0, 0);
        _e.set(pitch, 0, rz); _q.setFromEuler(_e);
        _m.compose(_v.set(x, y, z), _q, _s.set(1, 1, 1)); w.applyMatrix4(_m);
        const tip = new THREE.Vector3(0, L + 0.01, 0).applyQuaternion(_q).add(_v.set(x, y, z));
        parts.push(w);
        // wax collar where it sprouts
        parts.push(place(paint(blob(0.03, 1, 0.6, 1, 8, 6), WAX), x, y, z));
        soot.push(new THREE.Vector3(x, y, z));
        if (i % 5 !== 3) { flamePts.push(tip.x, tip.y + 0.025, tip.z); flamePhase.push(R() * 10); flameSize.push(0.055 + R() * 0.035); }
      });
      this.mesh(melt(merge(parts), { amp: 0.03, freq: 6, seed: 2, sag: 0.014, soot }), this.chest, 'chest');
    }

    // neck --------------------------------------------------------------
    {
      const nk = paint(limb(NECK_LEN + 0.04, 0.05, 0.042, { seg: 9, rings: 6 }), WAX);
      place(nk, 0, NECK_LEN, 0);
      const parts = [nk];
      for (let i = 0; i < 4; i++) parts.push(place(paint(drip(0.06 + R() * 0.08, 0.012), WAX_YEL), (R() - 0.5) * 0.06, 0.08 + R() * 0.1, 0.03 + R() * 0.01));
      this.mesh(melt(merge(parts), { amp: 0.008, freq: 14, seed: 3 }), this.neck, 'neck');
    }

    // head: featureless elongated egg, faintly hollowed face, melting chin --------
    {
      const prof = [];
      for (let i = 0; i <= 14; i++) {
        const t = i / 14, a = -Math.PI / 2 + t * Math.PI; // bottom -> top
        const y = Math.sin(a) * 0.185 + 0.14;
        let r = Math.cos(a) * 0.118 * (1 + 0.15 * Math.sin(t * Math.PI));
        if (t < 0.25) r *= 0.75 + t;  // narrow, sagging jaw
        prof.push(new THREE.Vector2(Math.max(r, 0.0001), y));
      }
      const hd = paint(new THREE.LatheGeometry(prof, 24), WAX);
      const p = hd.attributes.position, hc = hd.attributes.color;
      for (let i = 0; i < p.count; i++) {
        const x = p.getX(i), y = p.getY(i); let z = p.getZ(i);
        // hollow, faceless front: a shallow smooth basin where a face should be, shadowed, with a
        // seam of soot running down its middle as if the face had been pinched shut while soft
        const fy = (y - 0.14) / 0.09, fx = x / 0.075;
        if (z > 0) {
          const q = Math.max(0, 1 - fx * fx - fy * fy); z -= 0.05 * q * Math.sqrt(q);
          const seam = Math.exp(-Math.pow(x / 0.02, 2)) * Math.max(0, 1 - Math.abs((y - 0.1) / 0.14));
          z -= 0.008 * seam;
          const dark = (1 - 0.55 * q) * (1 - 0.85 * seam);
          hc.setXYZ(i, WAX.r * dark, WAX.g * dark, WAX.b * dark);
        }
        // melted down one side: the left of the skull slumps toward the jaw
        const slump = Math.max(0, x / 0.1) * Math.max(0, 1 - Math.abs(y - 0.12) / 0.2);
        p.setXYZ(i, x * 0.95 + 0.012 * slump, y - 0.04 * slump, z * 1.1 + 0.01 * slump);
      }
      hd.computeVertexNormals();
      const parts = [hd];
      // chin drips and a brow ridge of melted wax overhanging the empty face
      for (let i = 0; i < 5; i++) parts.push(place(paint(drip(0.07 + R() * 0.13, 0.014 + R() * 0.01), WAX_YEL), (R() - 0.5) * 0.12, -0.0 + R() * 0.03, 0.04 + R() * 0.03));
      parts.push(place(paint(blob(0.09, 1.1, 0.3, 0.5), WAX), 0, 0.235, 0.065, -0.3, 0, 0));
      // runs of wax where eyes would have been
      for (const s of [1, -1]) parts.push(place(paint(drip(0.12 + R() * 0.05, 0.014), WAX_YEL), 0.035 * s, 0.17, 0.07));
      // a slumped lump of jaw wax hanging off one side
      parts.push(place(paint(blob(0.05, 0.9, 1.5, 0.8), WAX_YEL), 0.06, -0.01, 0.02));
      parts.push(place(paint(drip(0.16, 0.025), WAX_YEL), 0.065, -0.02, 0.02));
      // a burnt-out wick on the crown
      const w = paint(limb(0.09, 0.012, 0.006, { seg: 5, rings: 3 }), WICK, 1);
      place(w, 0, 0, 0, Math.PI, 0, 0); place(w, 0.01, 0.29, -0.02, -0.4, 0, 0.2);
      parts.push(w);
      this.mesh(melt(merge(parts), { amp: 0.016, freq: 9, seed: 4, sag: 0.012 }), this.head, 'head');
    }

    // arms --------------------------------------------------------------
    for (const arm of this.arms) {
      const s = arm.side;
      const up = [paint(limb(UPPER, 0.048, 0.036, { bulge: 0.006, knob: 0.014 }), WAX)];
      for (let i = 0; i < 4; i++) up.push(place(paint(drip(0.06 + R() * 0.12, 0.012 + R() * 0.008), WAX_YEL), (R() - 0.5) * 0.06, -0.15 - R() * 0.4, (R() - 0.5) * 0.06));
      this.mesh(melt(merge(up), { amp: 0.016, freq: 9, seed: 5 + s }), arm.sh, 'upperArm_' + (s > 0 ? 'P' : 'N'));
      const fo = [paint(limb(FORE, 0.04, 0.026, { bulge: 0.005 }), WAX)];
      for (let i = 0; i < 3; i++) fo.push(place(paint(drip(0.05 + R() * 0.1, 0.01 + R() * 0.006), WAX_YEL), (R() - 0.5) * 0.05, -0.1 - R() * 0.4, (R() - 0.5) * 0.05));
      this.mesh(melt(merge(fo), { amp: 0.013, freq: 10, seed: 7 + s }), arm.el, 'forearm_' + (s > 0 ? 'P' : 'N'));
      // hand: narrow palm + five long jointed fingers, curled a little
      const hand = [place(paint(blob(0.05, 0.8, 1.4, 0.45), WAX), 0, -0.06, 0)];
      for (let f = 0; f < 5; f++) {
        const thumb = f === 4;
        const fx = thumb ? -0.04 * s : (f - 1.5) * 0.022 * s, L1 = thumb ? 0.08 : 0.12 + (f === 1 || f === 2 ? 0.025 : 0), L2 = thumb ? 0.07 : 0.11 + (f === 1 || f === 2 ? 0.02 : 0);
        const spread = thumb ? 0.6 * s : (f - 1.5) * 0.08 * s;
        const bend1 = thumb ? -0.35 : -0.15 - R() * 0.12, bend2 = -0.35 - R() * 0.25;
        const seg1 = paint(limb(L1, 0.011, 0.009, { seg: 6, rings: 4, knob: 0.003 }), WAX);
        const seg2 = paint(limb(L2, 0.009, 0.004, { seg: 6, rings: 4 }), WAX);
        // second segment hangs from end of first, bent forward (+z)
        place(seg2, 0, 0, 0, bend2, 0, 0); place(seg2, 0, -L1, 0);
        const fg = merge([seg1, seg2]);
        place(fg, fx, thumb ? -0.04 : -0.12, thumb ? 0.025 : 0, bend1, 0, spread);
        hand.push(fg);
      }
      this.mesh(melt(merge(hand), { amp: 0.005, freq: 20, seed: 9 + s }), arm.wr, 'hand_' + (s > 0 ? 'P' : 'N'));
    }

    // legs --------------------------------------------------------------
    for (const leg of this.legs) {
      const s = leg.side;
      const th = [paint(limb(THIGH, 0.068, 0.045, { bulge: 0.004, knob: 0.018 }), WAX)];
      for (let i = 0; i < 3; i++) th.push(place(paint(drip(0.06 + R() * 0.14, 0.014 + R() * 0.008), WAX_YEL), (R() - 0.5) * 0.08, -0.1 - R() * 0.35, (R() - 0.5) * 0.08));
      this.mesh(melt(merge(th), { amp: 0.02, freq: 8, seed: 11 + s }), leg.th, 'thigh_' + (s > 0 ? 'P' : 'N'));
      const sh = [paint(limb(SHIN, 0.045, 0.032, { bulge: 0.004 }), WAX)];
      // foot: a long melted club, toes fused, puddling forward
      sh.push(place(paint(blob(0.06, 0.8, 0.45, 2.0), WAX), 0, -SHIN - 0.0, 0.06));
      sh.push(place(paint(blob(0.05, 1.1, 0.35, 1.0), WAX_YEL), 0, -SHIN - 0.025, 0.16));
      for (let i = 0; i < 3; i++) sh.push(place(paint(drip(0.05 + R() * 0.1, 0.012), WAX_YEL), (R() - 0.5) * 0.06, -0.1 - R() * 0.3, (R() - 0.5) * 0.06));
      this.mesh(melt(merge(sh), { amp: 0.016, freq: 9, seed: 13 + s }), leg.kn, 'shin_' + (s > 0 ? 'P' : 'N'));
    }

    // flames -------------------------------------------------------------
    this.flames = this.makeFlames(flamePts, flamePhase, flameSize, this.chest, 'flames');
    this.flameCount = flamePts.length / 3;
    this.finishSkin();
  }

  setPixelScale(heightPx, fovDeg) {
    // point size in px for a 1 m sprite at 1 m distance
    this.flameMat.uniforms.uScale.value = heightPx / (2 * Math.tan(THREE.MathUtils.degToRad(fovDeg) / 2));
  }

  /**
   * a: { speed m/s, sniff bool, armsUp 0..1, alert 0..1, reach bool, death 0..1, frozen }
   * Walking it stalks (high, careful steps that snap forward and hang, arms swinging late and limp, head held
   * still and forward like a heron's); in a chase it drops onto its long arms and lopes, claws raking the floor
   * ahead of it, face up. Standing it breathes (an irregular, shuddering swell of the wax), twitches (a joint snaps
   * to a new angle and holds), sometimes freezes mid-motion and then jumps on, and when it listens it cocks its
   * head far over and holds it there, then snaps it to the other side.
   */
  update(dt, a) {
    this.time += dt;
    const t = this.time, lerp = THREE.MathUtils.lerp, R = this.rng;
    const speed = a.speed || 0;
    this.moveBlend += (Math.min(1, speed / 1.4) - this.moveBlend) * kf(6, dt);
    const runT = (a.alert || 0) > 0.75 ? THREE.MathUtils.smoothstep(speed, 1.6, 3.0) : 0;
    this.runBlend += (runT - this.runBlend) * kf(runT > this.runBlend ? 5 : 2.5, dt);
    this.armBlend += ((a.armsUp || 0) - this.armBlend) * kf(a.armsUp ? 4 : 2, dt);
    this.sniffBlend += ((a.sniff ? 1 : 0) - this.sniffBlend) * kf(3, dt);
    this.alertBlend += ((a.alert || 0) - this.alertBlend) * kf(2, dt);
    this.reachBlend += ((a.reach ? 1 : 0) - this.reachBlend) * kf(6, dt);
    this.deathBlend += ((a.death || 0) - this.deathBlend) * kf(14, dt);
    const mv = this.moveBlend, run = this.runBlend, arm = this.armBlend, sn = this.sniffBlend, al = this.alertBlend, D = this.deathBlend, re = this.reachBlend;
    const stalk = mv * (1 - run), rear = arm * (1 - run);
    const agit = Math.max(al, sn);

    // gait: long stalking strides; in the lope a longer cycle. The stalk's steps snap forward then hang.
    const stride = lerp(2.1, 2.9, run);
    const warp = 1 + 0.65 * stalk * Math.sin(this.phase * 2 - 0.6);
    this.phase += speed * dt * (Math.PI * 2 / stride) * Math.max(0.2, warp);
    const ph = this.phase;
    // the right leg drags (shorter, late swing); its step dips the whole body
    const phL = ph, phR = ph + Math.PI + 0.35 * Math.sin(ph) * (1 - run);
    const sL = Math.sin(phL), sR = Math.sin(phR);
    const ampL = lerp(0.52, 0.7, run), ampR = lerp(0.34, 0.66, run);
    const crouch = 0.1 + 0.12 * sn + 0.5 * run + 0.06 * rear;
    const lift = lerp(1.2, 0.9, run);                                   // high, careful knee lift when stalking
    const L = this.legs[0], Rr = this.legs[1];
    L.th.rotation.x = -ampL * mv * sL - crouch;
    L.kn.rotation.x = crouch * 1.7 + lift * mv * Math.max(0, Math.cos(phL));
    Rr.th.rotation.x = -ampR * mv * sR - crouch;
    Rr.kn.rotation.x = crouch * 1.7 + lift * 0.6 * mv * Math.max(0, Math.cos(phR));
    L.th.rotation.z = 0.04; Rr.th.rotation.z = -0.07 - 0.05 * stalk; // knock-kneed drag
    const lurch = Math.pow(Math.max(0, Math.sin(phR - 0.4)), 6) * stalk;
    const drop = THIGH * (1 - Math.cos(crouch)) + SHIN * (1 - Math.cos(crouch * 0.7));
    this.hips.position.y = HIP_Y - 0.03 - drop - 0.045 * mv * Math.abs(Math.cos(ph)) - 0.07 * lurch + 0.05 * run * Math.sin(ph * 2);
    this.hips.rotation.z = 0.06 * mv * Math.sin(ph) * (1 - run) - 0.05 * lurch;
    this.hips.rotation.y = 0.08 * mv * Math.sin(ph);

    // spasms: one joint at a time snaps to a new angle, holds, and slowly lets go
    const S = this.spasm;
    S.t -= dt;
    if (S.t <= 0 && D < 0.01) {
      S.t = (agit > 0.4 ? 0.3 : 0.7) + R() * (agit > 0.4 ? 1.1 : 2.6);
      const k = Math.floor(R() * 7), sd = R() < 0.5 ? 0 : 1, sg = R() < 0.5 ? -1 : 1;
      if (k <= 1) { S.tgt.hz = sg * (0.35 + 0.45 * R()); S.tgt.hy = (R() - 0.5) * 0.9; S.tgt.hx = (R() - 0.5) * 0.4; }
      else if (k === 2) S.tgt.sh[sd] = 0.25 + 0.3 * R();
      else if (k === 3) S.tgt.el[sd] = -(0.35 + 0.5 * R());
      else if (k === 4) S.tgt.wr[sd] = -(0.5 + 0.5 * R());
      else if (k === 5) S.tgt.ch = sg * (0.08 + 0.12 * R());
      else if (run < 0.2) S.freeze = 0.25 + R() * 0.7;                     // stops dead, then jumps on
      S.hold = 0.12 + R() * 0.5;
    }
    S.hold -= dt;
    const snap = kf(30, dt), rel = S.hold > 0 ? 0 : kf(1.3, dt);
    for (const k of ['hz', 'hy', 'hx', 'ch']) { S.tgt[k] *= 1 - rel; S.cur[k] += (S.tgt[k] - S.cur[k]) * snap; }
    for (const k of ['sh', 'el', 'wr']) for (let i = 0; i < 2; i++) { S.tgt[k][i] *= 1 - rel; S.cur[k][i] += (S.tgt[k][i] - S.cur[k][i]) * snap; }
    const C = S.cur;
    if (S.freeze > 0) S.freeze -= dt;
    const frozen = S.freeze > 0 && D < 0.01;

    // breathing: a slow swell of the ribs, a held beat, a shuddering let-out, a pause. Faster when agitated.
    this.breathT += dt / lerp(4.2, 1.7, agit);
    const bp = this.breathT % 1, sm = (x) => x * x * (3 - 2 * x);
    const breath = bp < 0.42 ? sm(bp / 0.42) : bp < 0.58 ? 1 : bp < 0.82 ? (1 - sm((bp - 0.58) / 0.24)) * (1 + 0.12 * Math.sin(t * 43)) : 0;

    // torso: stooped, folding forward into the lope, rearing up when it threatens
    const stoop = STOOP + 0.25 * sn + 0.12 * lurch + 0.62 * run + 0.05 * mv * al - 0.12 * rear + 0.035 * breath;
    this.chest.rotation.x = stoop + 0.07 * run * Math.sin(ph * 2 + 0.5);
    this.chest.rotation.z = 0.07 * (1 - run) - 0.04 * stalk * Math.sin(ph) + 0.08 * lurch + C.ch;
    this.chest.rotation.y = -0.1 * stalk * Math.sin(ph) + 0.14 * run * Math.sin(ph);
    const bx = 1 + 0.045 * breath, by = 1 - 0.01 * breath, bz = 1 + 0.06 * breath;
    this.chest.scale.set(bx, by, bz);
    this.neck.scale.set(1 / bx, 1 / by, 1 / bz);                         // only the ribs swell

    // head: the neck juts forward like a vulture's; the head is cocked back up so the face looks ahead.
    // Listening: the head lowers and tips far over to one side, holds, then snaps to the other.
    const ls = this.listen;
    ls.t -= dt;
    if (ls.t <= 0) { ls.t = 0.9 + R() * 2.2; ls.side = sn > 0.3 ? -Math.sign(ls.roll || 1) * (0.55 + 0.35 * R()) : 0; }
    ls.roll += (ls.side - ls.roll) * kf(sn > 0.3 ? 16 : 3, dt);
    const look = lerp(lerp(0.28, 0.6, sn), -0.08, run) - 0.1 * rear;          // world pitch of the face (+ = down)
    if (!frozen) {
      const nx = lerp(0.5 + 0.2 * sn - 0.1 * rear, -0.25, run);
      this.neck.rotation.x = nx + C.hx * 0.4;
      this.neck.rotation.y = sn * Math.sin(t * 0.6) * 0.2;
      this.head.rotation.x = look - stoop - nx + C.hx * 0.6 + sn * (Math.sin(t * 2.2) > 0.4 ? Math.sin(t * 24) * 0.05 : 0);
      this.head.rotation.y = C.hy + sn * Math.sin(t * 0.37) * 0.25;
      this.head.rotation.z = lerp(0.22 + 0.08 * Math.sin(t * 0.7), 0, sn) + ls.roll + C.hz + 0.015 * Math.sin(t * 31) * agit;
    }

    // jaw: hangs slack and shivers with the breath; all but shut while it listens, teeth ticking; torn wide in the
    // chase and over a victim (0 = as sculpted, already a wide scream; negative closes it)
    const tick = sn > 0.3 && Math.sin(t * 1.7) > 0.3 ? 0.05 * Math.abs(Math.sin(t * 26)) : 0;
    const jaw = lerp(lerp(-0.14 + 0.08 * breath, -0.42, sn), 0.12 + 0.05 * Math.sin(t * 37), Math.max(run, rear * al)) + tick + (S.hold > 0 ? 0.1 * Math.abs(C.hz) : 0);
    if (!frozen) this.jawT += (jaw - this.jawT) * kf(run > 0.3 ? 14 : 7, dt);
    this.jaw.rotation.x = lerp(this.jawT, 0.3 + tr(t, 33, 0.03), D);
    this.jaw.rotation.z = 0.05 * Math.sin(t * 0.9) * (1 - run) + 0.08 * D * Math.sin(t * 2.3);

    // arms: hanging past the knees and swinging late and limp; in the lope they reach out ahead and rake the
    // floor in turn; rearing, they lift out wide; at a locker they reach for the door
    for (const am of this.arms) {
      const s = am.side, i = s > 0 ? 0 : 1;
      const lag = Math.sin(ph + (s > 0 ? Math.PI : 0) - 1.0);
      const hang = 0.2 * stalk * lag + 0.03 * Math.sin(t * 1.3 + s * 2) + 0.05 * sn;
      const gp = ph + (s > 0 ? 0 : 2.4);
      const gal = 0.6 + 0.6 * Math.sin(gp);
      const up = 1.75 + 0.1 * Math.sin(t * 1.9 + s) + 0.04 * Math.sin(t * 11 + s * 2);
      let wa = lerp(hang, gal, run); wa = lerp(wa, up, rear); wa = lerp(wa, 1.25, re);
      if (frozen && i === 0) continue;                                      // one arm hangs in the air while it is stopped
      am.sh.rotation.x = -stoop - wa - C.sh[i] * 0.3;
      am.sh.rotation.z = s * (0.06 + 0.5 * rear + 0.1 * run + 0.04 * sn + C.sh[i]);
      am.el.rotation.x = -0.12 - 0.1 * stalk * Math.max(0, lag) - 0.5 * run * Math.max(0, Math.cos(gp)) - 0.35 * rear - 0.55 * re + C.el[i];
      am.wr.rotation.x = -0.12 - 0.35 * rear - 0.3 * run * Math.max(0, -Math.sin(gp)) + 0.05 * Math.sin(t * 2.3 + s) + C.wr[i];
      am.wr.rotation.z = -s * 0.15 * rear;
    }

    // death: it has crawled over the fallen player: deep crouch, torso thrown forward, the long neck hanging down
    // so the face hangs right in front of the camera, both claws reaching past the view. Trembling.
    if (D > 0.001) {
      const P = this.deathPose;
      for (const lg of this.legs) { lg.th.rotation.x = lerp(lg.th.rotation.x, P.thigh, D); lg.kn.rotation.x = lerp(lg.kn.rotation.x, P.knee, D); lg.th.rotation.z = lerp(lg.th.rotation.z, 0.35 * lg.side, D); }
      this.hips.position.y = lerp(this.hips.position.y, P.hipY, D);
      this.hips.rotation.z = lerp(this.hips.rotation.z, 0, D); this.hips.rotation.y = lerp(this.hips.rotation.y, 0, D);
      this.chest.rotation.x = lerp(this.chest.rotation.x, P.chest + tr(t, 23, 0.012), D);
      this.chest.rotation.z = lerp(this.chest.rotation.z, 0.06, D);
      this.chest.rotation.y = lerp(this.chest.rotation.y, 0, D);
      this.neck.rotation.x = lerp(this.neck.rotation.x, P.neck, D);
      this.neck.rotation.y = lerp(this.neck.rotation.y, 0, D);
      // the head jerks between two cocked angles, like it is trying to understand what it caught
      const jerk = Math.sin(t * 3.1) > 0.6 ? 0.35 : 0;
      this.head.rotation.x = lerp(this.head.rotation.x, P.head + tr(t, 31, 0.025), D);
      this.head.rotation.y = lerp(this.head.rotation.y, 0.05 + tr(t, 19, 0.03), D);
      this.head.rotation.z = lerp(this.head.rotation.z, P.tilt - jerk + tr(t, 27, 0.03), D);
      for (const am of this.arms) {
        const s = am.side;
        am.sh.rotation.x = lerp(am.sh.rotation.x, P.shX + tr(t, 17 + s, 0.03), D);
        am.sh.rotation.z = lerp(am.sh.rotation.z, s * P.shZ, D);
        am.sh.rotation.y = lerp(0, -s * 0.2, D);
        am.el.rotation.x = lerp(am.el.rotation.x, P.elbow, D);
        am.wr.rotation.x = lerp(am.wr.rotation.x, P.wrist + tr(t, 29 + s, 0.06), D);
        am.wr.rotation.z = lerp(am.wr.rotation.z, -s * 0.3, D);
      }
    } else for (const am of this.arms) am.sh.rotation.y = 0;
    // close to a flashlight the pale wax blows out; darken it during the death frame
    this.material.color.setScalar(this.material.map ? 0.3 * (1 - 0.1 * D) : 0.32 * (1 - 0.45 * D)); // muted wax; darker still in the death frame so the flashlight does not wash it out

    // flames flare when agitated; the ember inside smoulders, flickers and brightens with them
    const fu = this.flameMat.uniforms;
    fu.uTime.value = t;
    fu.uIntensity.value = 0.85 + 0.35 * al + 0.7 * D;
    const mu = this.material.userData.uniforms;
    mu.uCandleK.value = (0.3 + 0.2 * al + 1.6 * D) * (0.9 + 0.07 * Math.sin(t * 11.3) + 0.05 * Math.sin(t * 23.9));
    mu.uEyeK.value = 0.22 + 0.4 * al + 0.3 * D;
    mu.uRimK.value = 0.3 + 0.2 * al + 0.5 * D;
    mu.uEmberK.value = (this.material.map ? 1.9 : 1) * (0.55 + 0.45 * al + 0.8 * D + 0.25 * breath) * (0.82 + 0.1 * Math.sin(t * 7.3) + 0.08 * Math.sin(t * 17.1 + 1.3));
  }
}

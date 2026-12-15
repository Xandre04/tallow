// The Tallow Man: procedural mesh (rigid hierarchy of melted-wax parts sharing one material) and its
// procedural animation. One rigidly skinned mesh (14 bones) + 1 Points object for the wick flames = 2 draw calls (+1 shadow).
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
  const pos = new Float32Array(nv * 3), nor = new Float32Array(nv * 3), col = new Float32Array(nv * 3), kind = new Float32Array(nv);
  const idx = new Uint32Array(ni);
  let vo = 0, io = 0;
  for (const g of list) {
    const c = g.attributes.position.count;
    pos.set(g.attributes.position.array, vo * 3); nor.set(g.attributes.normal.array, vo * 3);
    col.set(g.attributes.color.array, vo * 3); kind.set(g.attributes.kind.array, vo);
    if (g.index) { const a = g.index.array; for (let i = 0; i < a.length; i++) idx[io++] = a[i] + vo; }
    else for (let i = 0; i < c; i++) idx[io++] = i + vo;
    vo += c; g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  out.setAttribute('kind', new THREE.BufferAttribute(kind, 1));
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
function makeMaterial() {
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff, vertexColors: true, roughness: 0.62, metalness: 0.0, // muted: pale wax read as bone-white under the flashlight
    emissive: new THREE.Color(0x1c1408), emissiveIntensity: 1.0,
  });
  const uniforms = { uRim: { value: new THREE.Color(0x4a3416) }, uRimK: { value: 0.35 } };
  mat.userData.uniforms = uniforms;
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uRim = uniforms.uRim; sh.uniforms.uRimK = uniforms.uRimK;
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uRim;\nuniform float uRimK;')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        // waxy subsurface rim: thin edges glow faintly as if lit from within
        float tallowRim = pow(1.0 - saturate(dot(normal, normalize(vViewPosition))), 2.5);
        totalEmissiveRadiance += uRim * uRimK * tallowRim * (0.6 + 0.4 * vColor.r * 2.0);`);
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

// ------------------------------------------------------------------ Blender-sculpted parts (assets/models/tallow.glb)
// Built by blender/tallow_man.py: one mesh per body part in its bone's local frame, plus empties marking wick flames.
// Optional: without the file the procedural parts below are used.
let assetsPromise = null;
export function loadTallowAssets(url = './assets/models/tallow.glb') {
  if (!assetsPromise) {
    assetsPromise = import('three/addons/loaders/GLTFLoader.js').then(({ GLTFLoader }) => new GLTFLoader().loadAsync(url)).then((gltf) => {
      const parts = {}, flames = {};
      gltf.scene.updateMatrixWorld(true);
      gltf.scene.traverse((o) => {
        if (o.isMesh) { const g = o.geometry.clone(); g.applyMatrix4(o.matrixWorld); parts[o.name] = g; }
        else { const m = /^flame_(.+)_\d+$/.exec(o.name); if (m) (flames[m[1]] ||= []).push(new THREE.Vector3().setFromMatrixPosition(o.matrixWorld)); }
      });
      return (TallowModel.assets = { parts, flames });
    }).catch((e) => { console.info('[tallow] sculpted model not loaded, using the procedural one.', e?.message || e); return null; });
  }
  return assetsPromise;
}
/** Bring a glTF part to the attribute layout merge() expects: position, normal, color (rgb), kind; indexed. */
function prepAsset(src) {
  const g = new THREE.BufferGeometry(), n = src.attributes.position.count;
  g.setAttribute('position', src.attributes.position.clone());
  if (src.attributes.normal) g.setAttribute('normal', src.attributes.normal.clone());
  const col = new Float32Array(n * 3), c = src.attributes.color;
  for (let i = 0; i < n; i++) { col[i * 3] = c ? c.getX(i) : 1; col[i * 3 + 1] = c ? c.getY(i) : 1; col[i * 3 + 2] = c ? c.getZ(i) : 1; }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setAttribute('kind', new THREE.BufferAttribute(new Float32Array(n), 1));
  if (src.index) g.setIndex(src.index.clone());
  if (!g.attributes.normal) g.computeVertexNormals();
  return g;
}

const kf = (rate, dt) => 1 - Math.exp(-rate * dt);
const tr = (t, f, a) => Math.sin(t * f) * a + Math.sin(t * f * 1.7 + 1.3) * a * 0.6; // tremble

// ------------------------------------------------------------------ the figure
const HIP_Y = 1.27, THIGH = 0.66, SHIN = 0.62, UPPER = 0.68, FORE = 0.62;
const CHEST_LEN = 0.86, STOOP = 0.5, NECK_LEN = 0.26;

export class TallowModel {
  constructor() {
    this.rng = mulberry(1931);
    this.material = makeMaterial();
    this.flameMat = makeFlameMaterial();
    this.root = new THREE.Group(); this.root.name = 'TallowMan';
    this.parts = [];
    this.phase = 0; this.time = 0;
    this.moveBlend = 0; this.armBlend = 0; this.sniffBlend = 0; this.alertBlend = 0; this.deathBlend = 0; this.reachBlend = 0;
    this.deathPose = { thigh: -1.05, knee: 1.95, hipY: 0.75, chest: 1.4, neck: 0.9, head: -1.7, tilt: 0.7, shX: -2.3, shZ: 0.12, elbow: -1.0, wrist: -0.5 };
    this.twitch = { t: 1.5, z: 0, y: 0, x: 0, tz: 0, ty: 0, tx: 0, hold: 0 };
    this.build();
  }

  /** Queue a part's geometry (in its bone's local space); all parts become one rigidly skinned mesh. */
  mesh(geo, bone, name) {
    const sculpt = TallowModel.assets?.parts?.[name];
    if (sculpt) { geo.dispose(); geo = prepAsset(sculpt); }
    this.parts.push({ geo, bone, name });
  }

  /** Merge every part into a single SkinnedMesh (1 draw call + 1 shadow call): each vertex is bound 100% to its bone. */
  finishSkin() {
    const bones = [this.hips, this.chest, this.neck, this.head];
    for (const a of this.arms) bones.push(a.sh, a.el, a.wr);
    for (const l of this.legs) bones.push(l.th, l.kn);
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
    const body = new THREE.SkinnedMesh(geo, this.material);
    body.name = 'TallowBody'; body.castShadow = true; body.receiveShadow = false;
    body.add(this.hips);
    this.root.add(body);
    this.root.updateMatrixWorld(true);
    body.bind(new THREE.Skeleton(bones));
    // generous fixed bounds so culling stays right in every pose (crouched death pose included)
    body.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 1.1, 0.3), 2.2);
    this.body = body; this.parts = null;
    this.triangles = geo.index.count / 3;
  }

  build() {
    const R = this.rng;
    const root = this.root;
    // hierarchy ---------------------------------------------------------
    this.hips = new THREE.Bone(); this.hips.position.y = HIP_Y;
    this.chest = new THREE.Bone(); this.chest.position.set(0, 0.08, 0); this.hips.add(this.chest);
    this.neck = new THREE.Bone(); this.neck.position.set(0, CHEST_LEN - 0.04, 0.03); this.chest.add(this.neck);
    this.head = new THREE.Bone(); this.head.position.set(0, NECK_LEN, 0); this.neck.add(this.head);
    this.arms = [1, -1].map((side) => {
      const sh = new THREE.Bone(); sh.position.set(0.24 * side, CHEST_LEN - 0.1, -0.01); this.chest.add(sh);
      const el = new THREE.Bone(); el.position.y = -UPPER; sh.add(el);
      const wr = new THREE.Bone(); wr.position.y = -FORE; el.add(wr);
      return { side, sh, el, wr };
    });
    this.legs = [1, -1].map((side) => {
      const th = new THREE.Bone(); th.position.set(0.11 * side, -0.02, 0); this.hips.add(th);
      const kn = new THREE.Bone(); kn.position.y = -THIGH; th.add(kn);
      return { side, th, kn };
    });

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
    const AF = TallowModel.assets?.parts?.chest ? TallowModel.assets.flames : null;
    const makeFlames = (pts, phase, size, bone, name) => {
      const fg = new THREE.BufferGeometry();
      fg.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
      fg.setAttribute('aPhase', new THREE.Float32BufferAttribute(phase, 1));
      fg.setAttribute('aSize', new THREE.Float32BufferAttribute(size, 1));
      const f = new THREE.Points(fg, this.flameMat);
      f.frustumCulled = false; f.renderOrder = 2; f.name = name;
      bone.add(f);
      return f;
    };
    const fromAsset = (list) => { const p = [], ph = [], sz = []; for (const v of list || []) { p.push(v.x, v.y, v.z); ph.push(R() * 10); sz.push(0.05 + R() * 0.035); } return [p, ph, sz]; };
    if (AF) {
      this.flames = makeFlames(...fromAsset(AF.chest), this.chest, 'flames');
      if (AF.head?.length) this.headFlames = makeFlames(...fromAsset(AF.head), this.head, 'flames-head');
      this.flameCount = (AF.chest?.length || 0) + (AF.head?.length || 0);
    } else {
      this.flames = makeFlames(flamePts, flamePhase, flameSize, this.chest, 'flames');
      this.flameCount = flamePts.length / 3;
    }
    this.finishSkin();
  }

  setPixelScale(heightPx, fovDeg) {
    // point size in px for a 1 m sprite at 1 m distance
    this.flameMat.uniforms.uScale.value = heightPx / (2 * Math.tan(THREE.MathUtils.degToRad(fovDeg) / 2));
  }

  /**
   * a: { speed m/s, sniff bool, armsUp 0..1, alert 0..1, reach bool, death 0..1, frozen }
   */
  update(dt, a) {
    this.time += dt;
    const t = this.time;
    const speed = a.speed || 0;
    this.moveBlend += (Math.min(1, speed / 1.4) - this.moveBlend) * kf(6, dt);
    this.armBlend += ((a.armsUp || 0) - this.armBlend) * kf(a.armsUp ? 4 : 2, dt);
    this.sniffBlend += ((a.sniff ? 1 : 0) - this.sniffBlend) * kf(3, dt);
    this.alertBlend += ((a.alert || 0) - this.alertBlend) * kf(2, dt);
    this.reachBlend += ((a.reach ? 1 : 0) - this.reachBlend) * kf(6, dt);
    this.deathBlend += ((a.death || 0) - this.deathBlend) * kf(14, dt);
    const mv = this.moveBlend, arm = this.armBlend, sn = this.sniffBlend, al = this.alertBlend, D = this.deathBlend, re = this.reachBlend;

    // gait phase: long legs, ~1.9 m per cycle
    this.phase += speed * dt * (Math.PI * 2 / 1.9);
    const ph = this.phase;
    // lurch: the right leg drags (shorter, late swing); the step on it dips the whole body
    const phL = ph, phR = ph + Math.PI + 0.35 * Math.sin(ph);
    const sL = Math.sin(phL), sR = Math.sin(phR);
    const ampL = 0.5, ampR = 0.32;
    const crouch = 0.12 + 0.1 * sn;
    const L = this.legs[0], Rr = this.legs[1];
    L.th.rotation.x = -ampL * mv * sL - crouch;
    L.kn.rotation.x = crouch * 1.6 + 0.85 * mv * Math.max(0, Math.cos(phL));
    Rr.th.rotation.x = -ampR * mv * sR - crouch;
    Rr.kn.rotation.x = crouch * 1.6 + 0.55 * mv * Math.max(0, Math.cos(phR));
    L.th.rotation.z = 0.04; Rr.th.rotation.z = -0.07 - 0.05 * mv; // knock-kneed drag
    const lurch = Math.pow(Math.max(0, Math.sin(phR - 0.4)), 6) * mv;
    this.hips.position.y = HIP_Y - 0.03 - crouch * 0.12 - 0.045 * mv * Math.abs(Math.cos(ph)) - 0.06 * lurch;
    this.hips.rotation.z = 0.06 * mv * Math.sin(ph) - 0.05 * lurch;
    this.hips.rotation.y = 0.08 * mv * Math.sin(ph);
    // torso: stooped, deeper when sniffing, lurches forward on the dragging step, breathing
    const breathe = Math.sin(t * 1.3) * 0.015;
    const stoop = STOOP + 0.3 * sn + 0.12 * lurch + 0.1 * mv * al + breathe;
    this.chest.rotation.x = stoop;
    this.chest.rotation.z = 0.07 - 0.04 * mv * Math.sin(ph) + 0.08 * lurch;
    this.chest.rotation.y = -0.1 * mv * Math.sin(ph);

    // head: hanging forward, constant unsettling tilt, sudden twitches
    const tw = this.twitch;
    tw.t -= dt;
    if (tw.t <= 0) {
      const R = this.rng;
      const agitated = Math.max(al, sn);
      tw.t = (agitated > 0.4 ? 0.35 : 1.0) + R() * (agitated > 0.4 ? 1.0 : 2.6);
      tw.tz = (R() - 0.5) * (0.6 + 0.6 * agitated); tw.ty = (R() - 0.5) * (0.7 + 0.5 * agitated); tw.tx = (R() - 0.5) * 0.35;
      tw.hold = 0.15 + R() * 0.5;
    }
    tw.hold -= dt;
    const snap = tw.hold > 0 ? kf(28, dt) : kf(1.5, dt);
    if (tw.hold <= 0) { tw.tz *= 1 - kf(1.2, dt); tw.ty *= 1 - kf(1.2, dt); tw.tx *= 1 - kf(1.2, dt); }
    tw.z += (tw.tz - tw.z) * snap; tw.y += (tw.ty - tw.y) * snap; tw.x += (tw.tx - tw.x) * snap;
    const sniffJerk = sn * (Math.sin(t * 2.2) > 0.3 ? Math.sin(t * 22) * 0.06 : 0);
    const sweep = sn * Math.sin(t * 1.1) * 0.7;
    this.neck.rotation.x = 0.62 + 0.3 * sn - 0.2 * arm + tw.x * 0.5;
    this.neck.rotation.y = sweep * 0.5;
    this.head.rotation.x = -0.62 + 0.15 * sn + sniffJerk + tw.x * 0.5 - 0.15 * arm;
    this.head.rotation.y = tw.y + sweep * 0.6;
    this.head.rotation.z = 0.32 + tw.z + 0.1 * Math.sin(t * 0.7);

    // arms: dangling sway when walking, rising toward the prey when chasing, reaching for a locker door
    for (const am of this.arms) {
      const s = am.side, swing = Math.sin(ph + (s > 0 ? Math.PI : 0));
      const dangle = 0.28 * mv * swing + 0.03 * Math.sin(t * 1.7 + s);
      const reachPose = -1.35 + 0.18 * Math.sin(ph * 1 + s) * mv + 0.05 * Math.sin(t * 9 + s * 2);
      let shx = -stoop + THREE.MathUtils.lerp(dangle + 0.05, reachPose + stoop * 0.6, arm);
      shx = THREE.MathUtils.lerp(shx, -1.1 - (s > 0 ? 0.2 : 0), re);
      am.sh.rotation.x = shx;
      am.sh.rotation.z = s * (0.1 + 0.12 * arm + 0.04 * sn);
      am.el.rotation.x = -0.15 - 0.1 * mv * Math.max(0, swing) - 0.25 * arm;
      am.wr.rotation.x = -0.1 - 0.25 * arm + 0.05 * Math.sin(t * 2.3 + s);
      am.wr.rotation.z = -s * 0.15 * arm;
    }

    // death: it has crawled over the fallen player: deep crouch, torso thrown forward, neck hanging down,
    // the empty face turned toward the camera, both claws reaching past the view. Trembling.
    if (D > 0.001) {
      const lerp = THREE.MathUtils.lerp, P = this.deathPose;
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
    this.material.color.setScalar(0.5 * (1 - 0.55 * D)); // muted wax; darker still in the death frame so the flashlight does not wash it out

    // flames flare when agitated
    const fu = this.flameMat.uniforms;
    fu.uTime.value = t;
    fu.uIntensity.value = 0.85 + 0.35 * al + 0.7 * D;
    this.material.userData.uniforms.uRimK.value = 0.3 + 0.2 * al + 0.5 * D;
  }
}

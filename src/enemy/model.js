// The Tallow Man: the sculpted, textured, smooth-skinned body from assets/models/tallow.glb (blender/tallow_man.py)
// and its procedural animation. One skinned mesh (17 bones) + 2 Points objects for the wick flames.
// If the file cannot be loaded, a simple procedural wax figure on the same rig stands in for it.
import * as THREE from 'three';
import { Gait, Spring, solveLimb } from './gait.js';
import { detailTexture, markEye, surfaceVertexPars, surfaceVertex, surfacePars, surfaceFragment } from './surface.js';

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
  const uniforms = { uRim: { value: new THREE.Color(0x4a3416) }, uRimK: { value: 0.35 }, uEmber: { value: new THREE.Color(5.0, 1.6, 0.25) }, uEmberK: { value: 1 }, uEyeK: { value: 0.3 }, uCandleK: { value: 0.09 }, uDetail: { value: maps ? detailTexture() : null }, uEyeLook: { value: new THREE.Vector3(0, 0, 1) } };
  mat.userData.uniforms = uniforms;
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\n#ifndef USE_ROUGHNESSMAP\nattribute float glow;\n#endif\nvarying float vEmber;\nvarying float vCrown;' + (maps ? surfaceVertexPars : ''))
      .replace('#include <skinnormal_vertex>', '#include <skinnormal_vertex>' + (maps ? surfaceVertex : ''))
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvCrown = smoothstep(2.1, 3.1, position.y);\n#ifndef USE_ROUGHNESSMAP\nvEmber = glow;\n#else\nvEmber = 0.0;\n#endif');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uRim;\nuniform float uRimK;\nuniform vec3 uEmber;\nuniform float uEmberK;\nuniform float uEyeK;\nuniform float uCandleK;\nvarying float vEmber;\nvarying float vCrown;' + (maps ? surfacePars : ''))
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>' + (maps ? surfaceFragment : ''))
      .replace('#include <lights_physical_pars_fragment>', `#include <lights_physical_pars_fragment>
        #ifdef USE_ROUGHNESSMAP
        // Light sinks into wax and comes out again further on, red furthest: small dents fill with light, the edge of the
        // shadow glows, and thin drips let light through. Wet parts (low roughness: mouth, eye) are left as they are.
        float tallowThin = 0.0, tallowWax = 0.0, tallowBeam = 0.0; vec3 tallowSoftN = vec3(0.0, 0.0, 1.0);
        void RE_Direct_Tallow(const in IncidentLight L, const in vec3 P, const in vec3 N, const in vec3 V, const in vec3 cN, const in PhysicalMaterial m, inout ReflectedLight r) {
          tallowBeam += max(L.color.r, L.color.g) * smoothstep(-0.2, 0.3, dot(tallowSoftN, L.direction));
          float soft = dot(tallowSoftN, L.direction), sharp = saturate(dot(N, L.direction));
          IncidentLight l = L; l.color *= smoothstep(-0.05, 0.2, soft);      // fine relief may not catch a light that is behind the wax
          RE_Direct_Physical(l, P, N, V, cN, m, r); sharp *= smoothstep(-0.05, 0.2, soft);
          vec3 wrap = vec3(0.46, 0.25, 0.13) + vec3(0.40, 0.22, 0.12) * tallowThin;
          vec3 through = max((vec3(soft) + wrap) / (1.0 + wrap), 0.0); through *= mix(through, vec3(1.0), 0.4);
          vec3 lit = mix(vec3(sharp), through, vec3(0.72, 0.5, 0.36));
          vec3 back = vec3(1.0, 0.42, 0.16) * tallowThin * tallowThin * 0.7 * pow(saturate(dot(V, -normalize(L.direction + N * 0.35))), 3.0);
          r.directDiffuse += L.color * m.diffuseContribution * RECIPROCAL_PI * (lit - sharp + back) * tallowWax;
          // the greasy bloom of cold tallow: a broad, soft sheen that ignores the fine relief
          float bloom = saturate(dot(normalize(mix(tallowSoftN, N, 0.35)), normalize(L.direction + V))); bloom *= bloom; bloom *= bloom; bloom *= bloom;
          r.directDiffuse += L.color * vec3(1.0, 0.86, 0.66) * (0.020 * bloom + 0.022 * bloom * bloom * bloom) * smoothstep(0.0, 0.3, soft) * tallowWax * smoothstep(0.01, 0.06, m.diffuseContribution.r);
        }
        #undef RE_Direct
        #define RE_Direct RE_Direct_Tallow
        #endif`)
      .replace('#include <lights_fragment_begin>', `
        #ifdef USE_ROUGHNESSMAP
          tallowThin = saturate(texelRoughness.r / 0.45) * step(texelRoughness.r, 0.47); tallowWax = smoothstep(0.3, 0.45, texelRoughness.g);
          tallowSoftN = nonPerturbedNormal;
        #endif
        #include <lights_fragment_begin>`)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        #ifdef USE_ROUGHNESSMAP
          // soot and the bottom of the throat swallow light: no grey sheen on black
          float tallowSheen = mix(1.0, 0.03 + 0.97 * smoothstep(0.004, 0.05, diffuseColor.r), smoothstep(0.3, 0.4, texelRoughness.g));
          reflectedLight.directSpecular *= tallowSheen * mix(1.0, 0.85, tallowWax); reflectedLight.directSpecular /= 1.0 + mix(2.5, 3.6, tallowWax) * max(reflectedLight.directSpecular.r, reflectedLight.directSpecular.b); reflectedLight.indirectSpecular *= tallowSheen;
          // no light reaches the mouth from behind the skull (the lights cast no shadow in there): no bright outline on the tongue
          reflectedLight.directSpecular *= 1.0 - 0.95 * (1.0 - tallowWax) * step(0.12, texelRoughness.g) * smoothstep(0.55, 0.9, 1.0 - saturate(dot(tallowSoftN, normalize(vViewPosition))));
          // the eye of the player adapts to the beam as a whole, not to each spot of it: strong light is eased off by how much
          // of it arrives, so hollows, pores and colours keep their contrast and he never turns to pale clay
          reflectedLight.directDiffuse *= mix(vec3(1.0), vec3(0.98, 0.97, 0.98), tallowWax) / sqrt(1.0 + pow(tallowBeam / 6.5, 2.0));
          reflectedLight.directSpecular *= 1.0 / sqrt(1.0 + pow(tallowBeam / 30.0, 2.0));
        #endif`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        // waxy subsurface rim: thin edges glow faintly as if lit from within
        float tallowRim = pow(1.0 - saturate(dot(normal, normalize(vViewPosition))), 2.5);
        #ifdef USE_ROUGHNESSMAP
          float tallowEmber = texelRoughness.b;                      // surface map: R eyeshine (upper half) or thinness (lower), G roughness, B ember
          float tallowLit = (1.0 - tallowEye) * min(0.04 + diffuseColor.r * 3.2, 1.3) * mix(0.1, 1.0, tallowWax);             // neither soot nor the wet mouth glows at the edges
        #else
          float tallowEmber = vEmber, tallowLit = 0.6 + 0.4 * vColor.r * 2.0;
        #endif
        totalEmissiveRadiance += uRim * uRimK * tallowRim * tallowLit;
        // its own candles light the head and shoulders (bind-pose height; no extra light in the scene)
        float tallowUp = 0.55 + 0.45 * dot(normal, normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz));
        totalEmissiveRadiance += diffuseColor.rgb * vec3(1.0, 0.56, 0.24) * uCandleK * vCrown * tallowUp;
        #ifdef USE_ROUGHNESSMAP
          // wax around a flame lets it through, yellow at the lip and deep orange lower down. On soot it is a coal: a black
          // crust that has split, bright only in the cracks (belly, throat, behind the sealed eye, between the ribs)
          float tallowPale = smoothstep(0.035, 0.11, max(diffuseColor.r, diffuseColor.g) / max(diffuse.r, 1e-3)), tallowFace = 0.62 + 0.38 * saturate(dot(normal, normalize(vViewPosition)));
          totalEmissiveRadiance += mix(vec3(0.80, 0.130, 0.008), vec3(1.0, 0.45, 0.075), smoothstep(0.10, 0.50, tallowEmber)) * 2.1 * uEmberK * pow(tallowEmber, 1.4) * tallowFace * tallowPale * (0.8 + 0.4 * tallowMott);
          vec3 tallowS; float tallowC = tallowDetail(vec3(9.0), vec3(0.2, 0.2, 0.6), tallowS).a, tallowCrack = 1.0 - smoothstep(0.02, 0.11, abs(tallowC - 0.5));
          float tallowHot = tallowEmber * tallowEmber * (0.10 + 0.35 * smoothstep(0.4, 0.75, tallowMott) + 1.1 * tallowCrack);
          totalEmissiveRadiance += uEmber * uEmberK * tallowHot * vec3(1.0, 0.45 + 0.8 * tallowHot, 0.15 + 0.9 * tallowHot) * (1.0 - tallowPale);
        #else
          totalEmissiveRadiance += uEmber * uEmberK * tallowEmber * tallowEmber * vec3(1.0, 0.72 + 0.5 * tallowEmber, 0.4 + 0.8 * tallowEmber);
        #endif
        #ifdef USE_ROUGHNESSMAP
          totalEmissiveRadiance += (diffuseColor.rgb / max(diffuse.r, 1e-3) * vec3(0.95, 1.0, 0.72) * uEyeK * 0.75) * tallowEye;   // the eye without a lid catches any light there is
        #endif`);
  };
  mat.customProgramCacheKey = () => (maps ? 'tallow-wax-sculpt' : 'tallow-wax');
  return mat;
}

function makeFlameMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uIntensity: { value: 1 }, uScale: { value: 400 } },
    vertexShader: `
      attribute float aPhase; attribute float aSize;
      uniform float uTime; uniform float uIntensity; uniform float uScale;
      varying float vFlick; varying float vFade; varying float vSway;
      void main() {
        vSway = 0.10 * sin(uTime * 4.1 + aPhase * 5.0) + 0.05 * sin(uTime * 9.7 + aPhase);
        float f = 0.75 + 0.18 * sin(uTime * 13.0 + aPhase * 7.0) + 0.12 * sin(uTime * 31.0 + aPhase * 3.0) + 0.08 * sin(uTime * 5.3 + aPhase);
        vFlick = f;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        float dist = -mv.z;
        vFade = exp(-dist * 0.05);
        gl_PointSize = clamp(aSize * f * (0.85 + 0.25 * uIntensity) * uScale / max(dist, 0.05), 0.0, 700.0);
        mv.y += 0.19 * gl_PointSize * dist / uScale;   // the flame stands on the end of its wick, whichever way the candle leans
        mv.z += 0.006;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `
      uniform float uIntensity;
      varying float vFlick; varying float vFade; varying float vSway;
      void main() {
        vec2 uv = gl_PointCoord * 2.0 - 1.0;
        uv.y = -uv.y;                                          // +y up
        float t = (uv.y + 0.62) / 1.42;                        // 0 = foot of the flame, just under the end of the wick .. 1 = tip
        float x = uv.x - vSway * max(t, 0.0) * max(t, 0.0), k = clamp(t, 0.0, 1.0);
        float w = 0.40 * pow(k, 0.55) * pow(1.0 - k, 0.85) + 0.012;                          // a teardrop drawn out to a point
        float inside = 1.0 - smoothstep(0.45, 1.0, abs(x) / w), on = smoothstep(-0.02, 0.08, t) * smoothstep(1.02, 0.80, t);
        float body = inside * on;
        float dark = (1.0 - smoothstep(0.0, 0.55, abs(x) / w)) * (1.0 - smoothstep(0.10, 0.34, t));      // round the wick it barely shines
        float white = smoothstep(0.16, 0.42, t) * (1.0 - 0.45 * smoothstep(0.6, 1.0, t)) * (1.0 - smoothstep(0.35, 0.95, abs(x) / w));
        vec2 h = vec2(uv.x, uv.y + 0.08); float halo = exp(-dot(h, h) * 3.4) * 0.16;
        vec3 col = mix(vec3(1.0, 0.36, 0.06), vec3(1.0, 0.82, 0.48), white) * body * (0.35 + 1.55 * white) * (1.0 - 0.75 * dark)
          + vec3(0.05, 0.13, 0.45) * body * (1.0 - smoothstep(0.02, 0.24, t)) + vec3(0.9, 0.34, 0.07) * halo;
        float edge = 1.0 - smoothstep(0.6, 1.0, length(uv));   // gone before the sprite's square border
        float a = (body + halo) * edge * vFlick * uIntensity * vFade;
        if (a < 0.003) discard;
        gl_FragColor = vec4(col * edge * vFlick * uIntensity * vFade, 1.0);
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
      let mesh = null; const flames = {}, eye = {};
      gltf.scene.updateMatrixWorld(true);
      gltf.scene.traverse((o) => {
        if (o.isSkinnedMesh) mesh = o;
        const m = /^flame_(.+)_\d+$/.exec(o.name); if (m) (flames[m[1]] ||= []).push(new THREE.Vector3().setFromMatrixPosition(o.matrixWorld));
        if (o.name === 'eye_center' || o.name === 'eye_front') eye[o.name] = new THREE.Vector3().setFromMatrixPosition(o.matrixWorld);
      });
      const { map, normalMap, roughnessMap } = mesh.material;
      for (const t of [map, normalMap, roughnessMap]) t.anisotropy = 4;
      const look = markEye(mesh.geometry, eye.eye_center, eye.eye_front);
      return (TallowModel.assets = { look, geometry: mesh.geometry, bones: mesh.skeleton.bones.map((b) => b.name), maps: { map, normalMap, roughnessMap }, flames });
    }).catch((e) => { console.info('[tallow] sculpted model not loaded, using the procedural one.', e?.message || e); return null; });
  }
  return assetsPromise;
}

const kf = (rate, dt) => 1 - Math.exp(-rate * dt);
const tr = (t, f, a) => Math.sin(t * f) * a + Math.sin(t * f * 1.7 + 1.3) * a * 0.6; // tremble

// ------------------------------------------------------------------ the figure
// too tall (~2.9 m upright, ~2.7 m stooped), arms that hang past the knees, a long neck (blender/tallow_man.py matches)
const HIP_Y = 1.5, THIGH = 0.76, SHIN = 0.72, UPPER = 0.74, FORE = 0.74;
const HAND_LEN = 0.41, WRIST_Y = 0.125; // hand length, and wrist height with the hand laid on the floor
const ANKLE = 0.06, CALF = SHIN - ANKLE;            // ankle joint above the sole
const LEG_MAX = (THIGH + CALF) * 0.985;
const CHEST_LEN = 0.92, STOOP = 0.62, NECK_LEN = 0.36, SH_X = 0.235, HIP_X = 0.1, JAW_Y = 0.114;

export class TallowModel {
  constructor() {
    this.rng = mulberry(1931);
    this.material = makeMaterial(TallowModel.assets?.maps); if (TallowModel.assets) this.material.userData.uniforms.uEyeLook.value.copy(TallowModel.assets.look);
    this.flameMat = makeFlameMaterial();
    this.root = new THREE.Group(); this.root.name = 'TallowMan';
    this.parts = [];
    this.time = 0;
    this.gait = new Gait(); this.hipY = 1.33; this.turnBlend = 0; this.lungeBlend = 0; this.lastVz = 0;
    this.leanS = new Spring(1.1, 0.45); this.rollS = new Spring(3.2, 0.5); this.leadS = new Spring(1.8, 0.6);
    this.armS = [new Spring(1.25, 0.4), new Spring(1.1, 0.4)]; this.foreS = [new Spring(1.5, 0.35), new Spring(1.35, 0.35)];
    this._motion = { vx: 0, vz: 0, turn: 0 }; this._gaitPose = { run: 0, crouch: 0, hands: 0 }; this._limb = { a: 0, b: 0, k: 0 };
    this._v = new THREE.Vector3(); this._hipsInv = new THREE.Matrix4(); this._chestInv = new THREE.Matrix4(); this._chestM = new THREE.Matrix4();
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
    for (const l of this.legs) { const n = l.side > 0 ? 'P' : 'N'; t['thigh_' + n] = l.th; t['shin_' + n] = l.kn; t['foot_' + n] = l.ft; }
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
      for (const v of A.flames[bone] || []) { at.copy(v).sub(_v.setFromMatrixPosition(table[bone].matrixWorld)); p.push(at.x, at.y, at.z); ph.push(R() * 10); sz.push(0.062 + R() * 0.034); }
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
      const ft = new THREE.Bone(); ft.position.y = -CALF; kn.add(ft);
      return { side, th, kn, ft };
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

  /** An arm hanging lower than the floor: bend the elbow and lay the hand down instead of letting it sink in. */
  keepHandUp(am, upper, fore) {
    const v = this._v, out = this._limb, reach = HAND_LEN * am.sh.scale.y * am.el.scale.y;
    for (let pass = 0; pass < 2; pass++) {
      am.sh.updateMatrix(); am.el.updateMatrix();
      v.copy(am.wr.position).applyMatrix4(am.el.matrix).applyMatrix4(am.sh.matrix).applyMatrix4(this._chestM);
      if (v.y > reach) return;
      const lift = WRIST_Y - v.y;
      if (lift > 0.002) {
        v.y += lift; v.applyMatrix4(this._chestInv).sub(am.sh.position);
        solveLimb(v.x, v.y, v.z, upper, fore, -1, out);
        am.sh.rotation.x = out.a; am.sh.rotation.z = out.b; am.el.rotation.x = out.k;
      }
      // tip the fingers forward just enough to clear the floor
      const arm = this.chest.rotation.x + am.sh.rotation.x + am.el.rotation.x;
      const most = -Math.acos(THREE.MathUtils.clamp(Math.max(v.y, lift > 0 ? WRIST_Y : v.y) / reach, 0, 1));
      am.wr.rotation.x = Math.min(am.wr.rotation.x, Math.max(-1.6, most - arm));
      if (lift <= 0.002) return;
    }
  }

  setPixelScale(heightPx, fovDeg) {
    // point size in px for a 1 m sprite at 1 m distance
    this.flameMat.uniforms.uScale.value = heightPx / (2 * Math.tan(THREE.MathUtils.degToRad(fovDeg) / 2));
  }

  /**
   * a: { speed m/s, sniff bool, armsUp 0..1, alert 0..1, reach bool, death 0..1, frozen,
   *      vx, vz (ground velocity in its own frame; default straight ahead at `speed`), turn rad/s, lunge 0..1 }
   * Feet, and on all fours the hands, are planted on the floor by gait.js and the body is carried over them.
   * Walking it stalks: the left foot is picked up high and placed, the right one drags and the body sinks onto it,
   * arms swinging late and limp, head held still like a heron's. In a chase it drops onto its long arms and
   * scrambles on all fours, face up; close enough to grab, it rears off the floor and claws with one arm after the
   * other. Standing it breathes, shifts its weight, twitches, and steps round when it turns. Listening, it sinks
   * down onto its hands and cocks its head far over, then snaps it to the other side.
   */
  update(dt, a) {
    this.time += dt;
    const t = this.time, lerp = THREE.MathUtils.lerp, clamp = THREE.MathUtils.clamp, R = this.rng;
    const speed = a.speed || 0;
    this.moveBlend += (Math.min(1, speed / 1.4) - this.moveBlend) * kf(6, dt);
    const runT = (a.alert || 0) > 0.75 ? THREE.MathUtils.smoothstep(speed, 1.6, 3.0) : 0;
    this.runBlend += (runT - this.runBlend) * kf(runT > this.runBlend ? 5 : 3, dt);
    this.armBlend += ((a.armsUp || 0) - this.armBlend) * kf(a.armsUp ? 4 : 2, dt);
    this.sniffBlend += ((a.sniff ? 1 : 0) - this.sniffBlend) * kf(3, dt);
    this.alertBlend += ((a.alert || 0) - this.alertBlend) * kf(2, dt);
    this.reachBlend += ((a.reach ? 1 : 0) - this.reachBlend) * kf(6, dt);
    this.lungeBlend += ((a.lunge || 0) - this.lungeBlend) * kf(a.lunge ? 11 : 4, dt);
    this.deathBlend += ((a.death || 0) - this.deathBlend) * kf(14, dt);
    const mv = this.moveBlend, run = this.runBlend, arm = this.armBlend, sn = this.sniffBlend, al = this.alertBlend, D = this.deathBlend, re = this.reachBlend;
    const lu = this.lungeBlend * run;
    const stalk = mv * (1 - run), rear = arm * (1 - run), still = 1 - mv;
    const agit = Math.max(al, sn);

    // steps
    const turn = clamp(a.turn || 0, -6, 6);
    this.turnBlend += (turn - this.turnBlend) * kf(7, dt);
    const tn = this.turnBlend;
    const crawl = run * (1 - lu), prop = sn * still * (1 - re);            // hands on the floor: running on them, or leaning while it listens
    const g = this.gait, mo = this._motion, gp = this._gaitPose;
    mo.vx = a.vx ?? 0; mo.vz = a.vz ?? speed; mo.turn = turn;
    gp.run = run; gp.crouch = Math.max(sn, rear); gp.hands = Math.max(crawl, prop);
    g.update(dt, mo, gp);
    const bounce = g.bounce() * mv, sway = g.sway() * mv, swing = g.swing() * mv;
    const limp = Math.max(0, -sway) * stalk;                               // weight sinking onto the bad right leg

    // spasms: one joint at a time snaps to a new angle, holds, and slowly lets go
    const S = this.spasm;
    S.t -= dt;
    if (S.t <= 0 && D < 0.01) {
      S.t = (agit > 0.4 ? 0.5 : 0.9) + R() * (agit > 0.4 ? 1.6 : 2.8);
      const k = Math.floor(R() * 7), sd = R() < 0.5 ? 0 : 1, sg = R() < 0.5 ? -1 : 1;
      if (k <= 1) { S.tgt.hz = sg * (0.3 + 0.4 * R()); S.tgt.hy = (R() - 0.5) * 0.8; S.tgt.hx = (R() - 0.5) * 0.35; }
      else if (k === 2) S.tgt.sh[sd] = 0.2 + 0.25 * R();
      else if (k === 3) S.tgt.el[sd] = -(0.3 + 0.5 * R());
      else if (k === 4) S.tgt.wr[sd] = -(0.4 + 0.5 * R());
      else if (k === 5) S.tgt.ch = sg * (0.06 + 0.1 * R());
      else if (mv < 0.1) S.freeze = 0.25 + R() * 0.7;                      // standing, it stops dead, then goes on
      S.hold = 0.12 + R() * 0.5;
    }
    S.hold -= dt;
    const snap = kf(24, dt), rel = S.hold > 0 ? 0 : kf(1.6, dt);
    for (const k of ['hz', 'hy', 'hx', 'ch']) { S.tgt[k] *= 1 - rel; S.cur[k] += (S.tgt[k] - S.cur[k]) * snap; }
    for (const k of ['sh', 'el', 'wr']) for (let i = 0; i < 2; i++) { S.tgt[k][i] *= 1 - rel; S.cur[k][i] += (S.tgt[k][i] - S.cur[k][i]) * snap; }
    const C = S.cur;
    if (S.freeze > 0) S.freeze -= dt;
    const frozen = S.freeze > 0 && mv < 0.3 && D < 0.01;

    // breathing: a slow swell of the ribs, a held beat, a shuddering let-out, a pause. Faster when agitated.
    this.breathT += dt / lerp(4.2, 1.7, agit);
    const bp = this.breathT % 1, sm = (x) => x * x * (3 - 2 * x);
    const breath = bp < 0.42 ? sm(bp / 0.42) : bp < 0.58 ? 1 : bp < 0.82 ? (1 - sm((bp - 0.58) / 0.24)) * (1 + 0.12 * Math.sin(t * 43)) : 0;

    // hips: over the feet, dropping onto each one; a leap between steps in the chase
    const shift = still * (1 - run) * (0.055 * Math.sin(t * 0.43) + 0.02 * Math.sin(t * 1.1));
    const tug = re * Math.pow(Math.max(0, Math.sin(t * 6.5)), 3);          // hauling at a locker door
    this.hips.position.x = 0.055 * sway * (1 - 0.6 * run) + shift;
    this.hips.position.z = 0.02 * still * Math.sin(t * 0.31) - 0.08 * tug;
    let hy = lerp(1.33, 1.2, run) + 0.02 * breath * still - 0.27 * sn * still - 0.03 * sn * mv - 0.05 * rear - 0.05 * re + 0.06 * lu
      + bounce * lerp(0.03, -0.075, run) - 0.055 * limp;
    for (const f of g.feet) if (f.u < 0) {                                  // never higher than a planted leg can reach
      const dx = f.x - this.hips.position.x - f.side * HIP_X, dz = f.z - this.hips.position.z;
      hy = Math.min(hy, 0.02 + ANKLE + Math.sqrt(Math.max(0.5, LEG_MAX * LEG_MAX - dx * dx - dz * dz)));
    }
    this.hipY += (hy - this.hipY) * kf(22, dt || 1);
    this.hips.position.y = this.hipY;
    this.hips.rotation.z = -0.05 * sway * (1 - run) + 0.07 * limp - 0.6 * shift - 0.035 * tn * run;
    this.hips.rotation.y = -0.13 * swing * (1 - 0.3 * run);

    // torso: stooped, folding forward onto the arms in the chase, rearing up when it threatens; the shoulders turn
    // against the hips, lean into a turn and trail behind a start or a stop
    const pull = this.leanS.update(clamp((mo.vz - this.lastVz) / Math.max(dt, 1 / 120), -8, 8) * 0.014, dt);
    this.lastVz = mo.vz;
    const stoop = STOOP + 0.33 * sn + 0.08 * limp + 0.66 * run - 0.3 * lu + 0.05 * mv * al - 0.12 * rear + 0.035 * breath + 0.2 * re - 0.22 * tug + pull;
    this.chest.rotation.x = stoop - 0.03 * bounce * (1 - run) + 0.1 * run * Math.cos((g.cycle - 0.12) * Math.PI * 4);
    this.chest.rotation.z = 0.07 * (1 - run) + 0.03 * sway * (1 - run) - 0.09 * limp + 0.8 * shift - 0.05 * tn * (0.4 + 0.6 * run) + C.ch;
    this.chest.rotation.y = 0.24 * swing * (1 - 0.35 * run) + 0.06 * tn * (1 - run) + sn * still * 0.22 * Math.sin(t * 0.55) + 0.3 * lu * Math.sin(t * 8.5);
    const bx = 1 + 0.045 * breath, by = 1 - 0.01 * breath, bz = 1 + 0.06 * breath;
    this.chest.scale.set(bx, by, bz);
    this.neck.scale.set(1 / bx, 1 / by, 1 / bz);                         // only the ribs swell

    // legs: reach for where the feet are planted
    const v = this._v, out = this._limb;
    this.hips.updateMatrix(); this.chest.updateMatrix();
    this._hipsInv.copy(this.hips.matrix).invert();
    this._chestM.multiplyMatrices(this.hips.matrix, this.chest.matrix); this._chestInv.copy(this._chestM).invert();
    this.legs.forEach((leg, i) => {
      const f = g.feet[i];
      // the sole lies flat while it carries weight, peels off the floor from the heel as the leg trails behind,
      // hangs from the ankle in the air and comes down heel first
      const air = f.u < 0 ? 0 : Math.sin(Math.PI * Math.min(1, f.u)), sm3 = THREE.MathUtils.smoothstep;
      const back = f.z - this.hips.position.z, tip = 0.85 * sm3(-back, 0.12, 0.62) * (0.6 + 0.4 * mv) - 0.09 * sm3(back, 0.38, 0.66) + 0.45 * air * (1 - 0.5 * sm3(f.u, 0.5, 1));
      const ball = tip > 0 ? 0.14 + 0.08 * sm3(tip, 0.25, 0.6) : -0.05, st = Math.sin(tip), ct = Math.cos(tip);        // it turns on the ball of the foot, or on the heel
      v.set(f.x, f.y + ANKLE * ct + ball * st, f.z + ball * (1 - ct) + ANKLE * st).applyMatrix4(this._hipsInv).sub(leg.th.position);
      solveLimb(v.x, v.y, v.z, THIGH, CALF, 1, out);
      leg.th.rotation.set(out.a, 0, out.b); leg.kn.rotation.x = out.k;
      leg.ft.rotation.x = clamp(tip - out.a - out.k, lerp(-1.35, -0.3, sm3(air, 0.1, 0.7)), 0.9); leg.ft.rotation.z = -out.b - this.hips.rotation.z; leg.ft.rotation.y = 0; leg.ft.rotateY(f.t);
    });

    // head: the neck juts forward like a vulture's; the head is cocked back up so the face looks ahead, turns into
    // a corner before the body does, and takes no part in the bobbing.
    // Listening: the head lowers and tips far over to one side, holds, then snaps to the other.
    const ls = this.listen;
    ls.t -= dt;
    if (ls.t <= 0) { ls.t = 1.1 + R() * 2.2; ls.side = sn > 0.3 ? -Math.sign(ls.roll || 1) * (0.55 + 0.35 * R()) : 0; }
    ls.roll = this.rollS.update(ls.side, dt);
    const lead = this.leadS.update(clamp(tn * 0.22, -0.6, 0.6), dt);
    const look = lerp(lerp(0.28, 0.5, sn), -0.08 + 0.3 * lu, run) - 0.1 * rear;          // world pitch of the face (+ = down)
    if (!frozen) {
      const nx = lerp(0.5 + 0.15 * sn - 0.1 * rear, -0.25 + 0.2 * lu, run);
      this.neck.rotation.x = nx + C.hx * 0.4;
      this.neck.rotation.y = sn * Math.sin(t * 0.6) * 0.2 + 0.4 * lead - 0.5 * this.chest.rotation.y;
      this.head.rotation.x = look - this.chest.rotation.x - nx + C.hx * 0.6 + sn * (Math.sin(t * 2.2) > 0.4 ? Math.sin(t * 24) * 0.04 : 0);
      this.head.rotation.y = C.hy + sn * Math.sin(t * 0.37) * 0.25 + 0.6 * lead - 0.5 * this.chest.rotation.y;
      this.head.rotation.z = lerp(0.22 + 0.08 * Math.sin(t * 0.7), 0, sn) * (1 - 0.7 * run) + ls.roll + C.hz + 0.012 * Math.sin(t * 31) * agit;
    }

    // jaw: hangs slack and shivers with the breath; all but shut while it listens, teeth ticking; torn wide in the
    // chase and over a victim (0 = as sculpted, already a wide scream; negative closes it)
    const tick = sn > 0.3 && Math.sin(t * 1.7) > 0.3 ? 0.05 * Math.abs(Math.sin(t * 26)) : 0;
    const jaw = lerp(lerp(-0.14 + 0.08 * breath, -0.42, sn), 0.06 - 0.1 * bounce * run + 0.12 * lu + 0.03 * Math.sin(t * 37), Math.max(run, rear * al)) + tick + (S.hold > 0 ? 0.1 * Math.abs(C.hz) : 0);
    if (!frozen) this.jawT += (jaw - this.jawT) * kf(run > 0.3 ? 14 : 7, dt);
    this.jaw.rotation.x = lerp(this.jawT, 0.3 + tr(t, 33, 0.03), D);
    this.jaw.rotation.z = 0.05 * Math.sin(t * 0.9) * (1 - run) + 0.08 * D * Math.sin(t * 2.3);

    // arms: hanging past the knees, dragged along late and limp; in the chase the hands run on the floor; rearing,
    // they lift out wide; at a locker they haul at the door; close to its prey they claw, one after the other
    this.arms.forEach((am, i) => {
      const s = am.side;
      const hang = this.armS[i].update(-0.21 * s * swing * (1 - run) - 1.2 * pull + 0.03 * Math.sin(t * 1.3 + s * 2), dt);
      const late = this.foreS[i].update(hang * 1.5, dt);
      const up = 1.75 + 0.1 * Math.sin(t * 1.9 + s) + 0.04 * Math.sin(t * 11 + s * 2);
      const claw = Math.sin(t * 8.5 + (s > 0 ? 0 : Math.PI)), hit = Math.max(0, claw);
      let wa = lerp(hang, 0.6, run); wa = lerp(wa, up, rear); wa = lerp(wa, 1.3 - 0.25 * tug, re); wa = lerp(wa, 1.2 + 0.4 * claw, lu);
      if (frozen && i === 0) return;                                        // one arm hangs in the air while it is stopped
      let shx = -this.chest.rotation.x - wa - C.sh[i] * 0.3;
      let shz = s * (0.07 + 0.5 * rear + 0.05 * run + 0.04 * sn + 0.12 * lu * hit + C.sh[i]) - (this.chest.rotation.z + this.hips.rotation.z) * 0.7 * (1 - rear);
      let elx = Math.min(-0.04, -0.13 - Math.max(-0.1, late - hang) * 0.8 - 0.35 * rear - 0.45 * re - 0.35 * tug - 0.3 * lu - 0.5 * lu * hit + C.el[i]);
      let wrx = -0.12 - 0.35 * rear - 0.4 * lu * hit + 0.05 * Math.sin(t * 2.3 + s) + (late - hang) * 0.8 + C.wr[i];
      // hands on the floor: running in the chase, one ahead of the other while it listens
      const w = sm(clamp(Math.max(crawl, prop), 0, 1)) * (1 - D);
      const upper = UPPER * am.sh.scale.y, fore = FORE * am.sh.scale.y * am.el.scale.y; // longer in the second form
      if (w > 0.001) {
        const h = g.hands[i], air = h.u < 0 ? 0 : Math.sin(Math.PI * Math.min(1, h.u));
        v.set(h.x, h.y + WRIST_Y, h.z).applyMatrix4(this._chestInv).sub(am.sh.position);
        solveLimb(v.x, v.y, v.z, upper, fore, -1, out);
        const flat = clamp(-1.08 + 0.7 * air - this.chest.rotation.x - out.a - out.k, -1.5, 0.7);
        const near = shx + Math.atan2(Math.sin(out.a - shx), Math.cos(out.a - shx));
        shx = lerp(shx, near, w); shz = lerp(shz, out.b, w); elx = lerp(elx, out.k, w); wrx = lerp(wrx, flat, w);
      }
      am.sh.rotation.x = shx; am.sh.rotation.z = shz; am.el.rotation.x = elx; am.wr.rotation.x = wrx;
      am.wr.rotation.z = -s * 0.15 * rear;
      if (D < 0.5) this.keepHandUp(am, upper, fore);
    });

    // death: it has crawled over the fallen player: deep crouch, torso thrown forward, the long neck hanging down
    // so the face hangs right in front of the camera, both claws reaching past the view. Trembling.
    if (D > 0.001) {
      const P = this.deathPose;
      for (const lg of this.legs) { lg.th.rotation.x = lerp(lg.th.rotation.x, P.thigh, D); lg.kn.rotation.x = lerp(lg.kn.rotation.x, P.knee, D); lg.th.rotation.z = lerp(lg.th.rotation.z, 0.35 * lg.side, D); lg.ft.rotation.x = lerp(lg.ft.rotation.x, 0.55 - P.thigh - P.knee, D); }
      this.hips.position.y = lerp(this.hips.position.y, P.hipY, D);
      this.hips.position.x *= 1 - D; this.hips.position.z *= 1 - D;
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
    mu.uEyeK.value = 0.2 + 0.2 * al + 0.3 * D;
    mu.uRimK.value = 0.3 + 0.2 * al + 0.5 * D;
    mu.uEmberK.value = (this.material.map ? 1.9 : 1) * (0.55 + 0.45 * al + 0.8 * D + 0.25 * breath) * (0.82 + 0.1 * Math.sin(t * 7.3) + 0.08 * Math.sin(t * 17.1 + 1.3));
  }
}

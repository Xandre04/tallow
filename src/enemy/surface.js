// Close-up surface of the Tallow Man, added to his wax material (model.js): pores and grain finer than his 2K maps can
// hold, and his bare eye, which is drawn here instead of painted so that it stays sharp at any distance.
import * as THREE from 'three';

/** A small tiling texture: RG slope of the relief, B pores and nicks, A soft mottling. */
let detail = null;
export function detailTexture() {
  if (detail) return detail;
  const N = 256, h = new Float32Array(N * N), pore = new Float32Array(N * N), mott = new Float32Array(N * N);
  let s = 77; const R = () => { s = Math.imul(s ^ (s >>> 15), 0x2c1b3c6d) + 0x9e3779b9 | 0; return ((s ^ (s >>> 13)) >>> 0) / 4294967296; };
  const layer = (out, cells, amp) => {                        // smooth noise that wraps round
    const g = Float32Array.from({ length: cells * cells }, R), k = cells / N;
    for (let y = 0; y < N; y++) {
      const fy = y * k, y0 = fy | 0, v = (fy - y0) ** 2 * (3 - 2 * (fy - y0)), a = y0 * cells, b = ((y0 + 1) % cells) * cells;
      for (let x = 0; x < N; x++) {
        const fx = x * k, x0 = fx | 0, u = (fx - x0) ** 2 * (3 - 2 * (fx - x0)), x1 = (x0 + 1) % cells;
        out[y * N + x] += amp * ((g[a + x0] * (1 - u) + g[a + x1] * u) * (1 - v) + (g[b + x0] * (1 - u) + g[b + x1] * u) * v - 0.5);
      }
    }
  };
  for (const [c, a] of [[6, 1], [13, 0.6], [29, 0.32], [61, 0.16]]) layer(mott, c, a);
  for (const [c, a] of [[17, 0.8], [41, 0.6], [97, 0.35]]) layer(h, c, a);
  for (let i = 0; i < 90; i++) {                             // pores: many tiny ones, a few big
    const cx = R() * N, cy = R() * N, r = 1.3 + 4.2 * R() ** 4, d = 0.5 + 0.5 * R(), q = Math.ceil(r + 1), st = 0.7 + 0.6 * R();
    for (let y = -q; y <= q; y++) for (let x = -q; x <= q; x++) {
      const j = ((Math.round(cy) + y + N) % N) * N + ((Math.round(cx) + x + N) % N), f = Math.max(0, 1 - Math.hypot(x * st, y / st) / r) * d;
      pore[j] = Math.max(pore[j], f);
    }
  }
  const px = new Uint8Array(N * N * 4), at = (x, y) => { const j = ((y + N) % N) * N + ((x + N) % N); return h[j] - 1.5 * pore[j]; };
  const b8 = (v) => Math.max(0, Math.min(255, Math.round(v * 255)));
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const j = y * N + x;
    px[j * 4] = b8(0.5 + (at(x + 1, y) - at(x - 1, y)) * 0.8); px[j * 4 + 1] = b8(0.5 + (at(x, y + 1) - at(x, y - 1)) * 0.8);
    px[j * 4 + 2] = b8(pore[j] * 1.4); px[j * 4 + 3] = b8(0.5 + mott[j] * 0.75);
  }
  detail = new THREE.DataTexture(px, N, N, THREE.RGBAFormat);
  detail.wrapS = detail.wrapT = THREE.RepeatWrapping; detail.magFilter = THREE.LinearFilter; detail.minFilter = THREE.LinearMipmapLinearFilter;
  detail.generateMipmaps = true; detail.anisotropy = 4; detail.needsUpdate = true;
  return detail;
}

/** How far the eyeball has slumped (in radii) at height h: the same curve as sag() in blender/tallow_man.py. */
const sag = (h) => 0.26 * Math.max(0, 0.35 - h) ** 1.6;

/** Marks the vertices of the eye: aEye = direction from its middle (round again, before it slumped) and 1, or zeros. */
export function markEye(geo, center, front) {
  const p = geo.attributes.position, n = p.count, out = new Float32Array(n * 4), R = center.distanceTo(front), look = front.clone().sub(center).divideScalar(R), e = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    e.fromBufferAttribute(p, i).sub(center).divideScalar(R);
    if (e.lengthSq() > 2.6) continue;
    let h = e.y; for (let k = 0; k < 24; k++) h = e.y + sag(h);
    e.y = h; const r = e.length(), t = Math.acos(Math.max(-1, Math.min(1, e.dot(look) / r)));
    if (Math.abs(r - (1 + 0.075 * Math.exp(-((t / 0.42) ** 4)))) > 0.004 || t > 1.8) continue;
    out[i * 4] = e.x / r; out[i * 4 + 1] = e.y / r; out[i * 4 + 2] = e.z / r; out[i * 4 + 3] = 1;
  }
  geo.setAttribute('aEye', new THREE.BufferAttribute(out, 4));
  return look;
}

export const surfaceVertexPars = `
  attribute vec4 aEye; varying vec4 vEye; varying vec3 vBind; varying vec3 vBindN; varying mat3 vToView;`;
/** After skinnormal_vertex: skinMatrix is known. */
export const surfaceVertex = `
  vEye = aEye; vBind = position; vBindN = normal;
  #ifdef USE_SKINNING
    vToView = normalMatrix * mat3(skinMatrix);
  #else
    vToView = normalMatrix;
  #endif`;

export const surfacePars = `
  uniform sampler2D uDetail; uniform vec3 uEyeLook;
  varying vec4 vEye; varying vec3 vBind; varying vec3 vBindN; varying mat3 vToView;
  vec3 tallowEyeColor = vec3(0.0); float tallowEye = 0.0, tallowMott = 0.5, tallowMoist = 0.0;
  // the detail texture from three sides, in the pose he was sculpted in, so it sticks to him when he moves
  vec4 tallowDetail(vec3 s, vec3 w, out vec3 slope) {
    vec3 p = vBind * s; vec4 x = texture2D(uDetail, p.zy), y = texture2D(uDetail, p.xz + 0.37), z = texture2D(uDetail, p.xy + 0.71);
    vec3 a = vec3(0.0, x.g - 0.5, x.r - 0.5) * w.x + vec3(y.r - 0.5, 0.0, y.g - 0.5) * w.y + vec3(z.r - 0.5, z.g - 0.5, 0.0) * w.z;
    slope = a * 2.0; return x * w.x + y * w.y + z * w.z;
  }
  float tallowNoise(vec2 p, float lod) { return textureLod(uDetail, p, lod).a; }
  // d: direction from the middle of the eye, v: toward the camera, both in the sculpted pose
  vec3 tallowEyeball(vec3 d, vec3 v, out float moist, out vec2 bump) {
    vec3 ax = normalize(cross(vec3(0.0, 1.0, 0.0), uEyeLook)), ay = cross(uEyeLook, ax);
    vec2 p = vec2(dot(d, ax), dot(d, ay)); float front = dot(d, uEyeLook), a = acos(clamp(front, -1.0, 1.0));
    float px = max(length(dFdx(p)), length(dFdy(p))), lod = log2(max(1.0, px * 256.0));
    float n1 = tallowNoise(p * 0.55 + 0.2, lod - 0.9), n2 = tallowNoise(p * 1.7 + 0.6, lod + 0.7), n3 = tallowNoise(p * 4.3, lod + 2.1);
    // the white: old ivory, dirty yellow in patches, inflamed toward the back
    vec3 c = mix(vec3(0.37, 0.325, 0.225), vec3(0.25, 0.175, 0.075), smoothstep(0.40, 0.66, n1) * 0.85);
    c = mix(c, vec3(0.27, 0.075, 0.045), smoothstep(0.55, 1.20, a + (n2 - 0.5) * 0.5) * 0.75);
    // vessels: they wander in from the back and thin out before the iris
    vec2 q = p + 0.16 * vec2(n1 - 0.5, n2 - 0.5);
    float v1 = abs(tallowNoise(q * 0.62 + 0.13, lod - 0.7) - 0.5), v2 = abs(tallowNoise(q * 1.25 + 0.47, lod + 0.3) - 0.5), reach = smoothstep(0.46, 1.0, a + (n1 - 0.5) * 0.5);
    float thick = 0.020 + 0.040 * reach + px * 0.3;
    c = mix(c, vec3(0.27, 0.030, 0.022), (1.0 - smoothstep(thick * 0.35, thick, v1)) * reach * 0.9);
    c = mix(c, vec3(0.34, 0.060, 0.040), (1.0 - smoothstep(thick * 0.3, thick * 0.9, v2)) * reach * 0.6);
    // it has not blinked for years: a brown, dried-out band where the lids would not have met
    float dry = smoothstep(0.30, 0.05, abs(p.y + 0.05 + (n1 - 0.5) * 0.25)) * smoothstep(0.50, 0.72, a);
    c = mix(c, vec3(0.13, 0.055, 0.025), dry * (0.35 + 0.5 * n2));
    // the iris lies a little way behind the cornea, so it shifts as you move past it
    vec3 w = vec3(dot(v, ax), dot(v, ay), dot(v, uEyeLook)); vec2 i = p - w.xy / max(w.z, 0.35) * 0.085 * smoothstep(0.50, 0.30, a);
    float r = length(i) * (1.0 + 0.05 * (n1 - 0.5)), f = atan(i.y, i.x) / 6.2831853, R0 = 0.435, k = r / R0;
    float s1 = tallowNoise(vec2(f * 7.0 + (n2 - 0.5) * 0.10, k * 0.16), lod + 1.0), s2 = tallowNoise(vec2(f * 17.0 + (n1 - 0.5) * 0.2, k * 0.34 + 0.5), lod + 2.0);
    float fibre = smoothstep(0.30, 0.70, s1 * 0.6 + s2 * 0.4), wave = 0.60 + 0.10 * (s1 - 0.5);
    vec3 iris = mix(vec3(0.030, 0.034, 0.030), vec3(0.185, 0.190, 0.155), fibre * (0.55 + 0.45 * smoothstep(1.0, 0.55, k)));
    iris = mix(iris, vec3(0.17, 0.105, 0.042) * (0.4 + fibre), smoothstep(wave + 0.10, wave - 0.10, k) * 0.7);      // rusty inner ring
    iris *= 1.0 - 0.65 * smoothstep(0.80, 1.0, k);
    float hole = 0.40 + 0.05 * (s1 - 0.5) + 0.03 * sin(f * 12.566 + 1.0); iris = mix(iris, vec3(0.004), smoothstep(hole + 0.045 + px, hole - 0.025, k));
    // milk in the cornea, thickest low down, with the pupil still showing through
    float milk = clamp(0.42 + 0.70 * smoothstep(0.34, 0.66, n1 * 0.55 + n2 * 0.45 - p.y * 0.30), 0.0, 1.0) * (0.72 + 0.45 * (n3 - 0.2));
    iris = mix(iris, vec3(0.285, 0.288, 0.240), milk * (0.80 - 0.34 * smoothstep(0.55, 0.30, k)));
    float rim = smoothstep(R0 + 0.055, R0 - 0.035, r + (n2 - 0.5) * 0.05); c *= 1.0 - 0.50 * smoothstep(R0 + 0.11, R0, r) * (1.0 - rim);
    c = mix(c, iris, rim);
    // still wet along the lower edge and in patches; elsewhere a skin has dried on it
    moist = clamp(smoothstep(0.40, 0.62, n2 * 0.6 + n1 * 0.4) * 0.75 + smoothstep(-0.25, -0.65, p.y), 0.0, 1.0) * (1.0 - 0.8 * dry);
    bump = (textureLod(uDetail, p * 1.9, lod + 0.9).rg - 0.5) * mix(0.40, 0.05, moist);
    return c * (0.85 + 0.3 * n3);
  }`;

/** After normal_fragment_maps: changes diffuseColor, roughnessFactor and normal. */
export const surfaceFragment = `
  {
    float wet = 1.0 - smoothstep(0.30, 0.42, texelRoughness.g); tallowEye = smoothstep(0.6, 0.9, vEye.w);
    vec3 w = pow(abs(normalize(vBindN)), vec3(4.0)); w /= w.x + w.y + w.z;
    vec3 g1, g2; vec4 fine = tallowDetail(vec3(24.0), w, g1), broad = tallowDetail(vec3(5.6, 3.4, 5.6), w, g2);      // the broad one is drawn out downward, the way wax runs tallowMott = fine.a * 0.65 + broad.a * 0.35;
    float lit = max(diffuseColor.r, diffuseColor.g) / max(diffuse.r, 1e-3), skin = (1.0 - wet) * (1.0 - tallowEye), burning = smoothstep(0.10, 0.30, texelRoughness.b) * smoothstep(0.12, 0.3, lit);
    float relief = skin * (1.0 - 0.6 * burning), grain = skin * (1.0 - 0.75 * burning) * (1.0 - 0.7 * smoothstep(0.15, 0.40, texelRoughness.r)), pitted = smoothstep(0.46, 0.66, broad.a);      // thin runs of wax are smooth
    normal = normalize(normal - (vToView * (g1 * (0.10 + 0.32 * pitted * grain) + g2 * 0.50 * relief)) * (1.0 - tallowEye) * faceDirection);
    diffuseColor.rgb *= mix(1.0, 0.70 + 0.60 * tallowMott, 0.85 * grain + 0.35 * wet);
    diffuseColor.rgb *= mix(vec3(1.0), vec3(0.42, 0.33, 0.27), clamp(fine.b * 0.35 + broad.b * 0.6, 0.0, 1.0) * grain * (0.15 + 0.85 * pitted));
    diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.10, 0.96, 0.74), smoothstep(0.45, 0.7, broad.a) * grain);
    diffuseColor.rgb *= mix(vec3(1.0), vec3(1.30, 1.10, 0.84), skin * smoothstep(0.12, 0.42, texelRoughness.r) * step(texelRoughness.r, 0.47));      // light gets through where the wax is thin
    roughnessFactor = clamp(roughnessFactor + (tallowMott - 0.5) * mix(0.45, 0.22, wet) + 0.25 * fine.b * grain, 0.12, 1.0);
    if (tallowEye > 0.0) {
      vec3 toCam = normalize(normalize(vViewPosition) * vToView), d = normalize(vEye.xyz); vec2 bump;
      tallowEyeColor = tallowEyeball(d, toCam, tallowMoist, bump);
      diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * tallowEyeColor, tallowEye);
      roughnessFactor = mix(roughnessFactor, mix(0.55, 0.33, tallowMoist), tallowEye);
      normal = normalize(mix(normal, normalize(normal - normalize(vToView[0]) * bump.x - normalize(vToView[1]) * bump.y), tallowEye));
    }
  }`;

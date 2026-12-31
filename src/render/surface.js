// Shared surface shading, added to the stock MeshStandardMaterial through onBeforeCompile (no extra geometry or lights):
//   groundDetail      three sizes of floor noise, grit over the seams between floor types, damp banks, caustics under water
//   lightThroughWax   wax and cloth glow when a light is behind them
//   rimLight          a thin warm edge on a character, on the side its lights are on
import * as THREE from 'three';
import { makeRng } from '../world/util.js';
import { noiseField } from '../world/textures.js';

export const surfaceTime = { value: 0 }; // seconds, wrapped; advanced by Water.update

const dataTexture = (data, size) => {
  const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true; t.anisotropy = 4; t.needsUpdate = true; return t;
};
let _noise = null, _caustic = null;
/** Tileable: R broad fBm, G grain, BA slope of a mid-size fBm (0.5 = flat). Mipmaps make every size fade out cleanly far away. */
export function noiseTexture() {
  if (_noise) return _noise;
  const N = 256, a = noiseField(N, 4, 5, 501), g = noiseField(N, 128, 1, 502), b = noiseField(N, 8, 4, 503), d = new Uint8Array(N * N * 4);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const i = y * N + x, sx = b[y * N + (x + 1) % N] - b[y * N + (x + N - 1) % N], sy = b[((y + 1) % N) * N + x] - b[((y + N - 1) % N) * N + x];
    d[i * 4] = a[i] * 255; d[i * 4 + 1] = g[i] * 255;
    d[i * 4 + 2] = Math.max(0, Math.min(255, 128 + sx * 900)); d[i * 4 + 3] = Math.max(0, Math.min(255, 128 + sy * 900));
  }
  return (_noise = dataTexture(d, N));
}
/** Tileable web of bright lines (distance to the border between cells); two of these sliding over each other make caustics. */
export function causticTexture() {
  if (_caustic) return _caustic;
  const N = 256, C = 7, rng = makeRng(511), px = [], d = new Uint8Array(N * N * 4);
  for (let i = 0; i < C * C; i++) px.push([rng(), rng()]);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    // bend the grid a little so the cells don't look like cells
    const u = x / N * C + 0.22 * Math.sin(y / N * Math.PI * 4), v = y / N * C + 0.22 * Math.sin(x / N * Math.PI * 4 + 1);
    const cx = Math.floor(u), cy = Math.floor(v); let f1 = 9, f2 = 9;
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
      const p = px[((cy + j + C) % C) * C + ((cx + i + C) % C)], q = Math.hypot(cx + i + p[0] - u, cy + j + p[1] - v);
      if (q < f1) { f2 = f1; f1 = q; } else if (q < f2) f2 = q;
    }
    const o = (y * N + x) * 4; d[o] = d[o + 1] = d[o + 2] = 255 * Math.pow(Math.max(0, 1 - (f2 - f1) * 1.5), 2.2); d[o + 3] = 255;
  }
  return (_caustic = dataTexture(d, N));
}

/** Add another shader edit to a material, after whatever it already has. */
function extend(mat, key, edit) {
  const prev = mat.onBeforeCompile, prevKey = mat.customProgramCacheKey ? mat.customProgramCacheKey.call(mat) : '';
  mat.onBeforeCompile = function (sh, renderer) { prev?.call(this, sh, renderer); edit(sh); };
  mat.customProgramCacheKey = () => prevKey + '+' + key;
  mat.needsUpdate = true;
}

/** Floors. `ground` is the GroundMap (R seam between floor types, G nearness to a wall, B water depth). */
export function groundDetail(mat, ground) {
  extend(mat, 'ground', (sh) => {
    Object.assign(sh.uniforms, { uGround: { value: ground.texture }, uGroundSize: { value: ground.size }, uNoise: { value: noiseTexture() }, uCaustic: { value: causticTexture() }, uTime: surfaceTime });
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vGround;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGround = (modelMatrix * vec4(position, 1.0)).xz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec2 vGround; uniform sampler2D uGround, uNoise, uCaustic; uniform vec2 uGroundSize; uniform float uTime;
        float gDirt, gWet, gDepth, gGrain; vec2 gSlope;`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        {
          vec4 gm = texture2D(uGround, vGround / uGroundSize);
          float patches = texture2D(uNoise, vGround * 0.055).r, patches2 = texture2D(uNoise, vGround.yx * 0.021 + 0.37).r;  // metres
          vec4 bumps = texture2D(uNoise, vGround * 0.31);                                                                    // hand-sized
          vec4 grains = texture2D(uNoise, vGround.yx * 2.3);                                                                 // grit
          gGrain = grains.g;
          gSlope = (bumps.ba - 0.5) * 0.34 + (grains.ba - 0.5) * 0.22;
          // grit gathers along the walls and over the straight line between two floor types, with a ragged edge
          float ragged = (bumps.r - 0.5) * 1.5 + (patches - 0.5) * 0.9 + (gGrain - 0.5) * 0.35;
          gDirt = max(smoothstep(0.42, 0.72, gm.r + ragged), 0.75 * smoothstep(0.45, 1.0, gm.g + ragged * 0.8));
          diffuseColor.rgb *= 0.74 + 0.76 * mix(patches, patches2, 0.4);
          diffuseColor.rgb *= 0.9 + 0.2 * gGrain;
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.085, 0.071, 0.054) * (0.5 + gGrain) * vColor.r, gDirt * 0.85);
          // standing water: the bank is damp, the bed goes darker with depth
          gDepth = max(0.0, gm.b * 0.6 + (bumps.r - 0.5) * 0.05 * step(0.004, gm.b) - 0.02);
          gWet = smoothstep(0.0, 0.035, gm.b * 0.6 + (bumps.r - 0.5) * 0.09);
          diffuseColor.rgb *= 1.0 - 0.4 * gWet;
        }`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        roughnessFactor = mix(roughnessFactor * (0.86 + 0.28 * gGrain), 0.96, gDirt * 0.9);
        roughnessFactor = mix(roughnessFactor, 0.2, gWet * (1.0 - smoothstep(0.0, 0.04, gDepth)));`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        normal = normalize(normal - (viewMatrix * vec4(gSlope.x, 0.0, gSlope.y, 0.0)).xyz * (1.0 + gDirt) * (1.0 - 0.7 * gWet));`)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        if (gDepth > 0.0) {
          vec2 cp = vGround * 0.42 + gSlope * 0.1;
          float web = min(texture2D(uCaustic, cp + vec2(0.021, 0.013) * uTime).r, texture2D(uCaustic, cp * 1.27 + vec2(-0.017, 0.019) * uTime + 0.4).r);
          reflectedLight.directDiffuse *= 1.0 + smoothstep(0.0, 0.05, gDepth) * exp(-gDepth * 5.0) * (web * 9.0 - 0.2);
          reflectedLight.directSpecular *= 1.0 - smoothstep(0.0, 0.03, gDepth); // the surface does the shining, not the bed
        }`);
  });
}

/** Put `body` (GLSL) after every direct light a material receives. Knows L (light), N, V, m (material), r (result). */
function perLight(sh, name, base, body) {
  sh.fragmentShader = sh.fragmentShader.replace('void main() {', `
    void ${name}(const in IncidentLight L, const in vec3 P, const in vec3 N, const in vec3 V, const in vec3 cN, const in PhysicalMaterial m, inout ReflectedLight r) {
      ${base}(L, P, N, V, cN, m, r);
      ${body}
    }
    #undef RE_Direct
    #define RE_Direct ${name}
    void main() {`);
}

export function lightThroughWax(mat, tint = [1.0, 0.5, 0.2], k = 0.55) {
  const v = (a) => `vec3(${a.map((x) => x.toFixed(3)).join(', ')})`;
  extend(mat, 'through' + tint + k, (sh) => perLight(sh, 'RE_Direct_Through', 'RE_Direct_Physical', `
      float nl = dot(N, L.direction);
      float wrap = max(0.0, (nl + 0.4) / 1.4) - max(0.0, nl);                                   // light creeps round the edge of the shadow
      float back = pow(saturate(dot(V, -normalize(L.direction + N * 0.35))), 3.0) * saturate(0.35 - nl);  // looking toward the light through it
      vec3 e = L.color / (1.0 + 0.12 * max(L.color.r, L.color.g));
      r.directDiffuse += e * m.diffuseContribution * RECIPROCAL_PI * (${v(tint)} * (wrap * 0.7 + back * ${(k * 4).toFixed(3)}));`));
}

/** `base` is the direct-light function the material already uses, as GLSL preprocessor lines defining RIM_BASE, and RIM_N (the normal to use). */
export function rimLight(mat, k = 1, base = '#define RIM_BASE RE_Direct_Physical\n#define RIM_N N') {
  extend(mat, 'rim' + k, (sh) => {
    perLight(sh, 'RE_Direct_Rim', 'RIM_BASE', `
      float edge = pow(1.0 - saturate(dot(RIM_N, V)), 4.0);
      vec3 e = L.color * smoothstep(-0.15, 0.75, dot(RIM_N, L.direction)) * smoothstep(0.75, 0.1, dot(V, L.direction)); // not from the torch in your own hand
      e /= 1.0 + 1.5 * max(e.r, max(e.g, e.b)); // thin, and never burns out
      rimSum += e * vec3(1.0, 0.68, 0.38) * edge * ${k.toFixed(3)};`);
    sh.fragmentShader = sh.fragmentShader.replace('void RE_Direct_Rim(', base + '\n    vec3 rimSum = vec3(0.0);\n    void RE_Direct_Rim(')
      .replace('#include <opaque_fragment>', 'outgoingLight += rimSum;\n#include <opaque_fragment>'); // past the materials\' own highlight limits
  });
}

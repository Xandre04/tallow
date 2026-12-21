// Wax-melt shader on the Tallow Man (feature: it softens under hot lamps) plus the phase-2 look (split head,
// permanent dripping, warmer wax). One onBeforeCompile extension chained onto the model's existing wax patch;
// everything is uniform-driven so the program never recompiles.
//   uMelt  0..1  heat from a nearby lit ceiling lamp (eased in/out by MeltFX)
//   uPhase 0..1  second form (EnemyPhase ramps it during the transformation)
import * as THREE from 'three';

const HEAT_RANGE = 4.2;     // horizontal metres from a lamp where it starts to soften
const RISE = 1.1, FALL = 0.22; // per-second easing toward the target heat (fast in, slow back)

/** Extend the Tallow Man material. Must run before the first compile. Returns the shared uniforms. */
export function patchTallowMaterial(mat, body, headBone) {
  const headIdx = body.skeleton.bones.indexOf(headBone);
  // head bone position at bind (bones carry no rotation at bind time): the skull spans ~0.12..0.4 m above it
  const hp = new THREE.Vector3().setFromMatrixPosition(new THREE.Matrix4().copy(body.skeleton.boneInverses[headIdx]).invert());
  const u = {
    uMelt: { value: 0 }, uPhase: { value: 0 }, uTMTime: { value: 0 },
    // x: head centre x, y: head bottom, z: head top, w: head bone index
    uTMHead: { value: new THREE.Vector4(hp.x, hp.y + 0.12, hp.y + 0.4, headIdx) },
  };
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (sh, renderer) => {
    prev?.call(mat, sh, renderer);
    Object.assign(sh.uniforms, u);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
        uniform float uMelt; uniform float uPhase; uniform float uTMTime; uniform vec4 uTMHead;
        varying float vTMHot; varying float vTMSide; varying float vTMOpen;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        // second form: the mouth gash tears open up through the crown (bind space, so it follows the head bone)
        float tmHead = dot(skinWeight, 1.0 - step(0.5, abs(skinIndex - uTMHead.w)));
        float tmHy = clamp((position.y - uTMHead.y) / max(uTMHead.z - uTMHead.y, 0.01), 0.0, 1.0);
        float tmSide = position.x - uTMHead.x;
        float tmOpen = uPhase * tmHead * smoothstep(0.0, 1.0, tmHy);
        float tmSg = tmSide >= 0.0 ? 1.0 : -1.0;
        transformed.x += tmSg * tmOpen * 0.075;
        transformed.y -= tmOpen * abs(tmSide) * 0.3;
        // triangles that straddle the cut get stretched across the gap; interpolating the signed side across them
        // marks their middle, which the fragment shader turns into a dark molten crack
        vTMSide = tmSg * tmOpen; vTMOpen = tmOpen;`)
      .replace('#include <skinning_vertex>', `#include <skinning_vertex>
        // softening wax: sag + drips that slowly stretch and snap, in posed space so they hang downward
        float tmN = sin(position.x * 23.0 + position.z * 17.0 + 1.3) * sin(position.z * 19.0 - position.x * 11.0 + position.y * 7.0);
        float tmHot = uMelt + uPhase * 0.45;
        float tmAbove = smoothstep(0.08, 0.5, transformed.y);
        float tmDrip = pow(max(tmN, 0.0), 3.0);
        float tmCyc = fract(uTMTime * 0.22 + tmN * 2.7);
        transformed.y -= tmHot * tmAbove * (0.018 + clamp(-objectNormal.y, 0.0, 1.0) * tmDrip * 0.11 * (0.35 + tmCyc));
        transformed.xz += objectNormal.xz * tmHot * tmAbove * 0.012 * tmN;
        vTMHot = tmHot * (0.5 + 0.5 * tmDrip);`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform float uMelt; uniform float uPhase; varying float vTMHot; varying float vTMSide; varying float vTMOpen;`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        float tmC = vTMOpen > 0.02 ? abs(vTMSide) / vTMOpen : 1.0;      // 0 in the middle of the gap .. 1 at its torn edge
        float tmCrack = 1.0 - smoothstep(0.7, 0.98, tmC);                 // charred walls
        float tmPulse = 0.5 + 0.5 * sin(vTMOpen * 63.0 + sin(vTMOpen * 27.0 + tmC * 9.0) * 2.0);
        float tmHeat = pow(1.0 - smoothstep(0.0, 0.62, tmC + 0.22 * tmPulse), 2.0) * step(0.02, vTMOpen); // fire deep inside
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.006, 0.004, 0.003), tmCrack);
        diffuseColor.rgb *= mix(vec3(1.0), vec3(1.08, 0.97, 0.8), uPhase);`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        roughnessFactor = mix(roughnessFactor, 0.2, clamp(uMelt * 0.85 + uPhase * 0.3, 0.0, 1.0));`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        totalEmissiveRadiance += vec3(0.32, 0.12, 0.025) * vTMHot * 0.5 + vec3(5.0, 1.3, 0.16) * tmHeat;`);
  };
  mat.customProgramCacheKey = () => 'tallow-wax-melt';
  mat.needsUpdate = true;
  return u;
}

/** Heat from lit lamps → uMelt. Cheap: lamp scan 5x per second, easing every frame. */
export class MeltFX {
  constructor(game, uniforms) {
    this.game = game; this.u = uniforms;
    this.heat = 0; this.target = 0; this.scan = 0;
  }

  update(dt, pos) {
    this.u.uTMTime.value += dt;
    this.scan -= dt;
    if (this.scan <= 0) {
      this.scan = 0.2;
      const w = this.game.world, lamps = w?.lamps || [];
      let best = 0;
      if (!(w?.lampSys?.blackout > 0)) {
        for (let i = 0; i < lamps.length; i++) {
          const l = lamps[i]; if (l.pattern === 'dead') continue;
          const dx = l.x - pos.x, dz = l.z - pos.z, d2 = dx * dx + dz * dz;
          if (d2 > HEAT_RANGE * HEAT_RANGE) continue;
          const h = 1 - Math.max(0, Math.sqrt(d2) - 0.8) / (HEAT_RANGE - 0.8);
          if (h > best) best = h;
        }
      }
      this.target = best * best * (3 - 2 * best);
    }
    const rate = this.target > this.heat ? RISE : FALL;
    this.heat += (this.target - this.heat) * (1 - Math.exp(-rate * dt * 3));
    this.u.uMelt.value = this.heat;
  }
}

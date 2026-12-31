// three's soft shadow filter takes 5 samples in a small disc, which is grainy once the blur is wide. Same filter, 12 samples.
import * as THREE from 'three';
export function softerShadows() {
  const C = THREE.ShaderChunk, src = C.shadowmap_pars_fragment;
  const re = /shadow = \(\s*(?:texture\( shadowMap, vec3\( shadowCoord\.xy \+ vogelDiskSample\( \d, 5, phi \) \* radius, shadowCoord\.z \) \)\s*\+?\s*){5}\) \* 0\.2;/;
  if (!re.test(src)) { console.info('[tallow] shadow filter not found, using the stock one'); return; }
  C.shadowmap_pars_fragment = src.replace(re, 'shadow = 0.0; for (int i = 0; i < 12; i++) shadow += texture(shadowMap, vec3(shadowCoord.xy + vogelDiskSample(i, 12, phi) * radius, shadowCoord.z)); shadow /= 12.0;');
}

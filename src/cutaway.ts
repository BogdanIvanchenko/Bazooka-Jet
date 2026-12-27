import * as THREE from 'three';
import { GROUND_MIN } from './sculpt';

/**
 * While the player is in a tunnel, everything above `y` in a cone from the camera to
 * the player, where it is `r` metres wide to each side, isn't drawn, so the tunnel can be seen from above. With `cap`
 * one doesn't see on through the inside of what is cut open: it is filled with darkness.
 */
export const cut = { at: { value: new THREE.Vector3() }, y: { value: 0 }, r: { value: 0 }, cap: { value: 0 } };

// what is lit or laid over the picture later knows it by its alpha, see water.ts
const DARK = 'gl_FragColor = vec4(0.004, 0.0035, 0.003, -1.0);';

/** Below all ground, for when one looks down into it. */
export const bedrock = new THREE.Mesh(new THREE.PlaneGeometry(800, 800).rotateX(-Math.PI / 2).translate(0, GROUND_MIN - 2, 0), new THREE.MeshBasicMaterial());
bedrock.material.onBeforeCompile = (s) => {
  s.fragmentShader = s.fragmentShader.replace('#include <dithering_fragment>', DARK);
};
bedrock.visible = false;

/** Makes a material take part. `key` must differ between materials with different shaders. `solid`: it is the outside of something massive. */
export function cutaway<T extends THREE.Material>(mat: T, key: string, by: Pick<typeof cut, 'at' | 'y' | 'r'> = cut, solid = false): T {
  const own = mat.onBeforeCompile;
  if (solid) {
    mat.side = THREE.DoubleSide;
    mat.shadowSide = THREE.BackSide;
  }
  mat.onBeforeCompile = (s, r) => {
    own.call(mat, s, r);
    Object.assign(s.uniforms, { uCutAt: by.at, uCutY: by.y, uCutR: by.r, uCutCap: cut.cap });
    s.vertexShader = `varying vec3 vCut;\n${s.vertexShader}`
      .replace('#include <project_vertex>', `#include <project_vertex>
        vec4 cutAt = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          cutAt = instanceMatrix * cutAt;
        #endif
        vCut = (modelMatrix * cutAt).xyz;`);
    s.fragmentShader = `varying vec3 vCut; uniform vec3 uCutAt; uniform float uCutY, uCutR, uCutCap;\n${s.fragmentShader}`
      .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
        ${solid ? 'if (!gl_FrontFacing && uCutCap < 0.5) discard;' : ''}
        if (uCutR > 0.0 && vCut.y > uCutY) {
          vec3 q = vCut - uCutAt, d = normalize(cameraPosition - uCutAt);
          float grain = fract(sin(dot(floor(gl_FragCoord.xy / 2.0), vec2(12.9898, 78.233))) * 43758.5453);
          float along = max(dot(q, d), 0.0);
          if (length(q - d * along) < uCutR * (1.0 - along / distance(cameraPosition, uCutAt)) * (1.0 - 0.2 * grain)) discard;
        }`);
    if (solid) s.fragmentShader = s.fragmentShader.replace('#include <dithering_fragment>', `#include <dithering_fragment>\n if (!gl_FrontFacing) ${key === 'ground' ? DARK : 'gl_FragColor = vec4(diffuse * 0.12, -1.0);'}`);
  };
  mat.customProgramCacheKey = () => `cutaway-${key}`;
  return mat;
}

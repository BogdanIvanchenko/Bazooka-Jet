import * as THREE from 'three';

/**
 * While the player is in a tunnel, everything above `y` and within `r` metres of the line
 * from the camera to the player isn't drawn, so the tunnel can be seen from above.
 */
export const cut = { at: { value: new THREE.Vector3() }, y: { value: 0 }, r: { value: 0 } };

/** Makes a material take part. `key` must differ between materials with different shaders. */
export function cutaway<T extends THREE.Material>(mat: T, key: string, by = cut): T {
  const own = mat.onBeforeCompile;
  mat.onBeforeCompile = (s, r) => {
    own.call(mat, s, r);
    Object.assign(s.uniforms, { uCutAt: by.at, uCutY: by.y, uCutR: by.r });
    s.vertexShader = `varying vec3 vCut;\n${s.vertexShader}`
      .replace('#include <project_vertex>', `#include <project_vertex>
        vec4 cutAt = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          cutAt = instanceMatrix * cutAt;
        #endif
        vCut = (modelMatrix * cutAt).xyz;`);
    s.fragmentShader = `varying vec3 vCut; uniform vec3 uCutAt; uniform float uCutY, uCutR;\n${s.fragmentShader}`
      .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
        if (uCutR > 0.0 && vCut.y > uCutY) {
          vec3 q = vCut - uCutAt, d = normalize(cameraPosition - uCutAt);
          float grain = fract(sin(dot(floor(gl_FragCoord.xy / 2.0), vec2(12.9898, 78.233))) * 43758.5453);
          if (length(q - d * dot(q, d)) < uCutR * (1.0 - 0.2 * grain)) discard;
        }`);
  };
  mat.customProgramCacheKey = () => `cutaway-${key}`;
  return mat;
}

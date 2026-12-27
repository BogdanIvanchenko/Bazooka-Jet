import * as THREE from 'three';

/** Parts shared by the full-screen passes (post.ts, water.ts). */
const VERT = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';

/** Position of what is drawn at a pixel, as the camera sees it. Of the matrix only what isn't 0 is used. */
export const DEPTH = /* glsl */ `
  uniform sampler2D tDepth; uniform mat4 uInv;
  vec3 viewPos(vec2 uv) {
    vec3 p = vec3(uv, textureLod(tDepth, uv, 0.0).r) * 2.0 - 1.0;
    return vec3(p.xy * vec2(uInv[0][0], uInv[1][1]), -1.0) / (uInv[2][3] * p.z + uInv[3][3]);
  }`;

/** Normal of what is drawn at a pixel: from the flatter side of the neighbours, so edges stay clean. Needs uPx, the size of a pixel. */
export const NORMAL = /* glsl */ `
  vec3 normalAt(vec2 uv, vec3 P) {
    vec3 l = P - viewPos(uv - vec2(uPx.x, 0.0)), r = viewPos(uv + vec2(uPx.x, 0.0)) - P;
    vec3 d = P - viewPos(uv - vec2(0.0, uPx.y)), u = viewPos(uv + vec2(0.0, uPx.y)) - P;
    return normalize(cross(abs(l.z) < abs(r.z) ? l : r, abs(d.z) < abs(u.z) ? d : u));
  }`;

export const NOISE = /* glsl */ `
  float hash(vec3 p) {
    p = fract(p * vec3(0.1031, 0.1030, 0.0973));
    p += dot(p, p.yxz + 33.33);
    return fract((p.x + p.y) * p.z);
  }
  float noise(vec3 p) {
    vec3 i = floor(p), f = p - i;
    f = f * f * (3.0 - 2.0 * f);
    vec2 o = vec2(0.0, 1.0);
    return mix(
      mix(mix(hash(i), hash(i + o.yxx), f.x), mix(hash(i + o.xyx), hash(i + o.yyx), f.x), f.y),
      mix(mix(hash(i + o.xxy), hash(i + o.yxy), f.x), mix(hash(i + o.xyy), hash(i + o.yyy), f.x), f.y), f.z);
  }`;

export function pass(fragmentShader: string, uniforms: Record<string, THREE.IUniform>): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader, uniforms, depthTest: false, depthWrite: false, toneMapped: false });
}

import * as THREE from 'three';
import { bounced } from './light';
import { DEPTH, NORMAL, pass } from './pass';

const REACH = 7; // how far light bounces, metres

/**
 * Bounced light: what is lit throws its light, in its own colour, on what is around it. Worked out
 * from the picture: rays from each pixel look for other surfaces in it, so only what is on the
 * screen gives light. A few rays per frame are averaged over many frames. The result goes into the
 * materials when the next frame is drawn (see light.ts), which also makes light bounce repeatedly.
 */
export class Bounce {
  private readonly targets = [0, 1, 2, 3].map(() => new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false }));
  private frame = 0;
  private fresh = true; // there is no earlier frame to average with

  private readonly shared = { tDepth: { value: null as THREE.Texture | null }, uInv: { value: new THREE.Matrix4() }, uPx: { value: new THREE.Vector2() } };
  private readonly rayMat = pass(/* glsl */ `
    varying vec2 vUv; uniform sampler2D tMap; uniform mat4 uProj; uniform vec2 uPx; uniform float uFrame;
    ${DEPTH}
    ${NORMAL}
    float noise(float k) { return fract(52.9829189 * fract(dot(gl_FragCoord.xy + 5.588238 * mod(uFrame + k * 23.0, 64.0), vec2(0.06711056, 0.00583715)))); }
    void main() {
      vec3 P = viewPos(vUv);
      gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0);
      if (textureLod(tDepth, vUv, 0.0).r >= 1.0) return;
      vec3 N = normalAt(vUv, P), sum = vec3(0.0);
      P += N * (0.02 + 0.002 * -P.z);
      vec3 T = normalize(cross(N, abs(N.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0))), B = cross(N, T);
      for (int i = 0; i < 3; i++) {
        // more rays straight up than flat, as the surface takes the light
        float a = 6.2831853 * noise(float(i)), h = fract(noise(float(i) + 7.0) + float(i) / 3.0), j = noise(float(i) + 13.0);
        vec3 D = (T * cos(a) + B * sin(a)) * sqrt(h) + N * sqrt(1.0 - h);
        float before = 0.0;
        for (int s = 0; s < 14; s++) {
          float k = (float(s) + 0.3 + 0.7 * j) / 14.0, t = ${REACH.toFixed(1)} * k * k;
          vec3 q = P + D * t;
          vec4 c = uProj * vec4(q, 1.0);
          vec2 uv = c.xy / c.w * 0.5 + 0.5;
          if (c.w <= 0.0 || uv.x <= 0.0 || uv.y <= 0.0 || uv.x >= 1.0 || uv.y >= 1.0) break;
          float behind = viewPos(uv).z - q.z;
          if (behind > 0.02 && behind < 0.25 + (t - before) * 1.5) {
            // hit; its back gives nothing
            if (dot(normalAt(uv, viewPos(uv)), D) < 0.0) {
              vec4 c = textureLod(tMap, uv, 0.0);
              vec3 l = max(c.rgb * c.a, vec3(0.0));
              l *= min(1.0, 1.5 / max(max(l.r, max(l.g, l.b)), 1e-4)); // lamps light by themselves; they'd only make noise here
              sum += l * (1.0 - k * k);
            }
            break;
          }
          before = t;
        }
      }
      gl_FragColor.rgb = sum / 3.0;
    }`, { ...this.shared, tMap: { value: null }, uProj: { value: null }, uFrame: { value: 0 } });
  private readonly blurMat = pass(/* glsl */ `
    varying vec2 vUv; uniform sampler2D tMap; uniform vec2 uStep, uPx;
    ${DEPTH}
    ${NORMAL}
    void main() {
      vec3 P = viewPos(vUv), N = normalAt(vUv, P), sum = textureLod(tMap, vUv, 0.0).rgb;
      float w = 1.0;
      for (int i = -5; i <= 5; i++) {
        if (i == 0) continue;
        vec2 p = vUv + uStep * float(i);
        // only pixels on the same surface
        float k = exp(-float(i * i) / 14.0) * max(0.0, 1.0 - abs(dot(viewPos(p) - P, N)) / (0.05 + 0.004 * -P.z));
        sum += textureLod(tMap, p, 0.0).rgb * k; w += k;
      }
      gl_FragColor = vec4(sum / w, 1.0);
    }`, { ...this.shared, tMap: { value: null }, uStep: { value: new THREE.Vector2() } });
  /** Averages with the earlier frames, at the same place in the world. Alpha is the distance from the camera. */
  private readonly keepMat = pass(/* glsl */ `
    varying vec2 vUv; uniform sampler2D tMap, tOld; uniform mat4 uWorld, uOldView; uniform float uNew;
    ${DEPTH}
    void main() {
      vec3 V = viewPos(vUv), c = textureLod(tMap, vUv, 0.0).rgb;
      vec4 q = uOldView * uWorld * vec4(V, 1.0);
      vec2 uv = q.xy / q.w * 0.5 + 0.5;
      float k = uNew;
      if (q.w <= 0.0 || uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) k = 1.0;
      vec4 old = textureLod(tOld, uv, 0.0);
      if (abs(old.a - q.w) > 0.03 * q.w + 0.05) k = 1.0;
      if (k < 1.0) c = mix(old.rgb, c, k);
      gl_FragColor = vec4(c, -V.z);
    }`, { tDepth: this.shared.tDepth, uInv: this.shared.uInv, tMap: { value: null }, tOld: { value: null }, uWorld: { value: null }, uOldView: bounced.uBounceView, uNew: { value: 1 } });

  resize(w: number, h: number) {
    for (const t of this.targets) t.setSize(Math.max(1, Math.ceil(w / 2)), Math.max(1, Math.ceil(h / 2)));
    this.fresh = true;
  }

  off() {
    bounced.uBounceK.value = 0;
    bounced.uBounce.value = null;
    this.fresh = true;
  }

  /** Call after the scene is drawn to `from`. */
  update(run: (m: THREE.ShaderMaterial, to: THREE.WebGLRenderTarget) => void, from: THREE.WebGLRenderTarget, camera: THREE.PerspectiveCamera, strength: number) {
    const [a, b, x, y] = this.targets, s = this.shared, [old, next] = this.frame % 2 ? [x, y] : [y, x];
    this.frame++;
    s.tDepth.value = from.depthTexture;
    s.uInv.value.copy(camera.projectionMatrixInverse);
    s.uPx.value.set(1 / from.width, 1 / from.height);
    const r = this.rayMat.uniforms, v = this.blurMat.uniforms, k = this.keepMat.uniforms;
    r.tMap.value = from.texture;
    r.uProj.value = camera.projectionMatrix;
    r.uFrame.value = this.frame % 64;
    run(this.rayMat, a);
    v.tMap.value = a.texture;
    v.uStep.value.set(1.5 / a.width, 0);
    run(this.blurMat, b);
    v.tMap.value = b.texture;
    v.uStep.value.set(0, 1.5 / a.height);
    run(this.blurMat, a);
    k.tMap.value = a.texture;
    k.tOld.value = old.texture;
    k.uWorld.value = camera.matrixWorld;
    k.uNew.value = this.fresh ? 1 : 0.05;
    run(this.keepMat, next);
    this.fresh = false;
    bounced.uBounce.value = next.texture;
    bounced.uBounceView.value.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    bounced.uBouncePx.value.set(1 / next.width, 1 / next.height);
    bounced.uBounceK.value = strength;
  }
}

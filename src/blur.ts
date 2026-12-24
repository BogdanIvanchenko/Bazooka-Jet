import * as THREE from 'three';
import { DEPTH, pass } from './pass';

const LARGEST = 0.016; // radius of the blur at full strength, of the picture's height
const RAMP = 7; // from sharp to fully blurred, metres

/** What stays sharp: everything near the line between these points, seen from above. */
export interface Sharp {
  from: THREE.Vector3;
  to: THREE.Vector3;
}

/** Distance blur, as of a camera close to a small model. */
export class Blur {
  private readonly targets = [0, 1].map(() => new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false }));
  readonly out = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false });
  private readonly shared = {
    tDepth: { value: null as THREE.Texture | null }, uInv: { value: new THREE.Matrix4() }, uWorld: { value: new THREE.Matrix4() },
    uFrom: { value: new THREE.Vector2() }, uTo: { value: new THREE.Vector2() }, uNear: { value: 0 },
  };
  private static readonly AMOUNT = /* glsl */ `
    uniform mat4 uWorld; uniform vec2 uFrom, uTo; uniform float uNear;
    /** How blurred a pixel is, 0-1. */
    float amount(vec2 uv) {
      if (textureLod(tDepth, uv, 0.0).r >= 1.0) return 1.0;
      vec2 p = (uWorld * vec4(viewPos(uv), 1.0)).xz - uFrom, d = uTo - uFrom;
      return smoothstep(0.0, ${RAMP.toFixed(1)}, length(p - d * clamp(dot(p, d) / max(dot(d, d), 1e-4), 0.0, 1.0)) - uNear);
    }`;
  /** Half the size; alpha is how blurred the pixel is. */
  private readonly smallMat = pass(/* glsl */ `
    varying vec2 vUv; uniform sampler2D tMap; uniform vec2 uPx;
    ${DEPTH}
    ${Blur.AMOUNT}
    void main() {
      vec4 sum = vec4(0.0);
      for (int i = 0; i < 4; i++) {
        vec3 c = textureLod(tMap, vUv + (vec2(i & 1, i >> 1) - 0.5) * uPx, 0.0).rgb;
        sum += vec4(c, 1.0) / (1.0 + max(c.r, max(c.g, c.b))); // single bright pixels must not flicker
      }
      gl_FragColor = vec4(sum.rgb / sum.a, amount(vUv));
    }`, { ...this.shared, tMap: { value: null }, uPx: { value: new THREE.Vector2() } });
  private readonly discMat = pass(/* glsl */ `
    varying vec2 vUv; uniform sampler2D tMap; uniform vec2 uRadius;
    void main() {
      vec4 c = textureLod(tMap, vUv, 0.0), sum = vec4(c.rgb, 1.0);
      gl_FragColor = c;
      if (c.a < 0.01) return;
      for (int i = 0; i < 40; i++) {
        float r = sqrt((float(i) + 0.5) / 40.0) * c.a, t = float(i) * 2.3999632;
        vec4 s = textureLod(tMap, vUv + vec2(cos(t), sin(t)) * r * uRadius, 0.0);
        float k = smoothstep(0.0, 0.15, s.a - r * 0.7 + 0.1); // sharp things don't smear into what is blurred
        sum += vec4(s.rgb, 1.0) * k;
      }
      gl_FragColor.rgb = sum.rgb / sum.a;
    }`, { tMap: { value: null }, uRadius: { value: new THREE.Vector2() } });
  private readonly mixMat = pass(/* glsl */ `
    varying vec2 vUv; uniform sampler2D tMap, tSoft; uniform vec2 uPx;
    ${DEPTH}
    ${Blur.AMOUNT}
    void main() {
      vec3 soft = vec3(0.0);
      for (int i = 0; i < 4; i++) soft += textureLod(tSoft, vUv + (vec2(i & 1, i >> 1) - 0.5) * 2.0 * uPx, 0.0).rgb * 0.25;
      gl_FragColor = vec4(mix(textureLod(tMap, vUv, 0.0).rgb, soft, smoothstep(0.02, 0.2, amount(vUv))), 1.0);
    }`, { ...this.shared, tMap: { value: null }, tSoft: { value: null }, uPx: { value: new THREE.Vector2() } });

  resize(w: number, h: number) {
    this.out.setSize(w, h);
    for (const t of this.targets) t.setSize(Math.max(1, Math.ceil(w / 2)), Math.max(1, Math.ceil(h / 2)));
  }

  /** Blurs `from` into `out`. */
  update(run: (m: THREE.ShaderMaterial, to: THREE.WebGLRenderTarget) => void, from: THREE.WebGLRenderTarget, depth: THREE.Texture | null, camera: THREE.PerspectiveCamera, strength: number, near: number, sharp: Sharp) {
    const [a, b] = this.targets, s = this.shared, small = this.smallMat.uniforms, disc = this.discMat.uniforms, mix = this.mixMat.uniforms;
    s.tDepth.value = depth;
    s.uInv.value.copy(camera.projectionMatrixInverse);
    s.uWorld.value.copy(camera.matrixWorld);
    s.uFrom.value.set(sharp.from.x, sharp.from.z);
    s.uTo.value.set(sharp.to.x, sharp.to.z);
    s.uNear.value = near;
    small.tMap.value = from.texture;
    small.uPx.value.set(1 / from.width, 1 / from.height);
    run(this.smallMat, a);
    disc.tMap.value = a.texture;
    disc.uRadius.value.set((LARGEST * strength * from.height) / from.width, LARGEST * strength);
    run(this.discMat, b);
    mix.tMap.value = from.texture;
    mix.tSoft.value = b.texture;
    mix.uPx.value.set(1 / from.width, 1 / from.height);
    run(this.mixMat, this.out);
  }
}

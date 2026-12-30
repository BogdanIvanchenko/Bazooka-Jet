import * as THREE from 'three';
import { MINE } from './config';
import { pass } from './pass';

const SIDE = 512; // of the grain texture
const FINE = 1.6; // its texels per pixel of a picture 1080 pixels high, for grain of size 1

/** Random numbers around 0.5, a little softened, so that the grain has round spots and no squares. It repeats at its edges. */
function grainTexture(): THREE.DataTexture {
  const n = SIDE * SIDE, data = new Uint8Array(n * 4), kernel = [0.06, 0.24, 0.4, 0.24, 0.06], m = SIDE - 1;
  for (let c = 0; c < 4; c++) {
    const a = new Float32Array(n), b = new Float32Array(n);
    for (let i = 0; i < n; i++) a[i] = Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(2 * Math.PI * Math.random());
    for (let y = 0; y < SIDE; y++) for (let x = 0; x < SIDE; x++) for (let k = 0; k < 5; k++) b[y * SIDE + x] += kernel[k] * a[y * SIDE + ((x + k - 2) & m)];
    a.fill(0);
    for (let y = 0; y < SIDE; y++) for (let x = 0; x < SIDE; x++) for (let k = 0; k < 5; k++) a[y * SIDE + x] += kernel[k] * b[((y + k - 2) & m) * SIDE + x];
    const spread = Math.sqrt(a.reduce((s, v) => s + v * v, 0) / n);
    for (let i = 0; i < n; i++) data[i * 4 + c] = Math.min(255, Math.max(0, Math.round(127.5 + (a[i] / spread) * 32))); // so 1/8 is the usual deviation
  }
  const t = new THREE.DataTexture(data, SIDE, SIDE);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

/**
 * Makes the finished picture look like film: a lens and a film that aren't perfectly sharp, so the
 * hard edges of voxels get softer, and grain that changes 24 times a second. Both are measured on
 * the height of the picture, so they look the same on every display and at every quality.
 */
export class Film {
  /** The finished picture without it. */
  readonly from = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false });
  private beat = -1;

  readonly mat = pass(/* glsl */ `
    varying vec2 vUv; uniform sampler2D tMap, tGrain; uniform vec2 uReach, uA, uB; uniform float uGrain, uScale;
    // squared is near enough to real light: bright sides win a little at an edge, as on film
    vec3 get(float x, float y) { vec3 c = textureLod(tMap, vUv + vec2(x, y) * uReach, 0.0).rgb; return c * c; }
    void main() {
      vec3 c;
      if (uReach.x > 0.0) {
        // a soft disc: the middle and two rings
        c = get(0.0, 0.0) * 0.18
          + (get(1.0, 0.0) + get(0.5, 0.866) + get(-0.5, 0.866) + get(-1.0, 0.0) + get(-0.5, -0.866) + get(0.5, -0.866)) * 0.1
          + (get(1.732, 1.0) + get(0.0, 2.0) + get(-1.732, 1.0) + get(-1.732, -1.0) + get(0.0, -2.0) + get(1.732, -1.0)) * 0.0366667;
        c = sqrt(c);
      } else c = textureLod(tMap, vUv, 0.0).rgb;
      if (uGrain > 0.0) {
        // two layers of different size, so no pattern repeats
        vec2 p = gl_FragCoord.xy * uScale;
        vec4 n = (textureLod(tGrain, p + uA, 0.0) + textureLod(tGrain, p.yx * 0.83 + uB, 0.0) - 1.0) * 5.657;
        float l = clamp(dot(c, vec3(0.2126, 0.7152, 0.0722)), 0.0, 1.0);
        // most in the middle tones: black stays black, and white clean
        c += mix(n.aaa, n.rgb, 0.3) * uGrain * sqrt(4.0 * l * (1.0 - l));
      }
      c += (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5) / 255.0; // no steps in dark gradients
      gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
    }`, {
    tMap: { value: this.from.texture }, tGrain: { value: null }, uReach: { value: new THREE.Vector2() }, uGrain: { value: 0 }, uScale: { value: 1 },
    uA: { value: new THREE.Vector2() }, uB: { value: new THREE.Vector2() },
  });

  /** Whether there is anything to do. */
  get on() {
    const { film } = MINE;
    return film.on === 'on' && (film.soft > 0 || film.grain > 0);
  }

  /** Before the picture is drawn into `from`. */
  prepare(w: number, h: number, now: number) {
    const { film } = MINE, u = this.mat.uniforms, k = h / 1080;
    this.from.setSize(w, h);
    const reach = (film.soft / 100) * 2 * k; // pixels, of the inner ring
    u.uReach.value.set(reach / w, reach / h);
    u.uGrain.value = (film.grain / 100) * 0.07;
    if (!film.grain) return;
    u.tGrain.value ??= grainTexture();
    u.uScale.value = FINE / (Math.max(film.size / 100, 0.1) * k * SIDE);
    const beat = Math.floor((now / 1000) * 24);
    if (beat === this.beat) return;
    this.beat = beat;
    for (const v of [u.uA.value, u.uB.value]) v.set(Math.random(), Math.random());
  }
}

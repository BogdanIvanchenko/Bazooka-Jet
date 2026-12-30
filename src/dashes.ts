import * as THREE from 'three';
import { SHARP_MARK } from './motion';

/**
 * Short dashes laid along a polyline, drawn as thin quads (WebGL lines are
 * always 1 px). Used for the line of fire, the grenade arc and its blast-radius ring.
 */
export class Dashes {
  /** How large a pixel is on the screen one metre away: lines never get thinner than one. */
  static pixel = 0;
  readonly mesh: THREE.Mesh;
  readonly material: THREE.MeshBasicMaterial;
  private readonly geo = new THREE.BufferGeometry();
  private readonly arr: Float32Array;
  private readonly alpha: Float32Array;
  private readonly cum: number[] = [];
  private readonly a = new THREE.Vector3();
  private readonly b = new THREE.Vector3();
  private readonly dir = new THREE.Vector3();
  private readonly side = new THREE.Vector3();
  private readonly tmp = new THREE.Vector3();

  constructor(
    private readonly max: number,
    color: number,
    opacity: number,
    private readonly width: number,
    private readonly dash: number,
    private readonly gap: number,
  ) {
    this.arr = new Float32Array(max * 12);
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.arr, 3).setUsage(THREE.DynamicDrawUsage));
    this.alpha = new Float32Array(max * 16).fill(1);
    this.geo.setAttribute('color', new THREE.BufferAttribute(this.alpha, 4).setUsage(THREE.DynamicDrawUsage));
    const idx: number[] = [];
    for (let i = 0; i < max; i++) idx.push(i * 4, i * 4 + 1, i * 4 + 2, i * 4 + 2, i * 4 + 1, i * 4 + 3);
    this.geo.setIndex(idx);
    this.material = new THREE.MeshBasicMaterial({ color, vertexColors: true, transparent: true, opacity, depthTest: false, depthWrite: false, side: THREE.DoubleSide, ...SHARP_MARK });
    this.mesh = new THREE.Mesh(this.geo, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 998;
  }

  /** The dashes face `eye`. The further they are from `fade.from`, the more transparent they are; `least` is what stays of them at `fade.far` metres and beyond. */
  set(pts: THREE.Vector3[], eye: THREE.Vector3, fade: { from: THREE.Vector3; far: number; least: number }) {
    const cum = this.cum;
    cum.length = 0;
    cum.push(0);
    for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + pts[i].distanceTo(pts[i - 1]));
    const total = cum[cum.length - 1];
    let seg = 1;
    const at = (L: number, out: THREE.Vector3) => {
      while (seg < pts.length - 1 && cum[seg] < L) seg++;
      const l0 = cum[seg - 1], l1 = cum[seg];
      return out.lerpVectors(pts[seg - 1], pts[seg], l1 > l0 ? (L - l0) / (l1 - l0) : 0);
    };
    let n = 0;
    const seen = (p: THREE.Vector3) => 1 - (1 - fade.least) * THREE.MathUtils.smoothstep(p.distanceTo(fade.from), 0, fade.far);
    for (let L = 0; L < total && n < this.max; L += this.dash + this.gap, n++) {
      at(L, this.a);
      at(Math.min(total, L + this.dash), this.b);
      this.dir.subVectors(this.b, this.a);
      this.side.crossVectors(this.dir, this.tmp.subVectors(eye, this.a));
      this.side.normalize().multiplyScalar(Math.max(this.width, this.tmp.length() * Dashes.pixel) / 2);
      const { a, b, side } = this;
      this.arr.set([a.x - side.x, a.y - side.y, a.z - side.z, a.x + side.x, a.y + side.y, a.z + side.z,
                    b.x - side.x, b.y - side.y, b.z - side.z, b.x + side.x, b.y + side.y, b.z + side.z], n * 12);
      const from = seen(a), to = seen(b);
      for (let k = 0; k < 4; k++) this.alpha[n * 16 + k * 4 + 3] = k < 2 ? from : to;
    }
    this.geo.setDrawRange(0, n * 6);
    this.geo.attributes.color.needsUpdate = true;
    (this.geo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
  }
}

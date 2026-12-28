import * as THREE from 'three';
import type { VoxelGrid } from './voxel';

/** Wires between poles, as thin three-sided tubes. One that has lost a pole swings down from the other, comes off and stays on the ground for a while. */

type P3 = number[];
const PARTS = 8, RADIUS = 0.014, INDICES = PARTS * 18;
const mat = new THREE.MeshLambertMaterial({ color: 0x141416 });

/** Where a wire hangs that is tied at two places: x, y, z of its joints. */
function hanging(a: P3, b: P3): Float64Array {
  const len = Math.hypot(b[0] - a[0], b[2] - a[2]) || 1, sag = Math.min(1.2, 0.0035 * len * len + 0.01 * len), out = new Float64Array(3 * (PARTS + 1));
  for (let i = 0; i <= PARTS; i++) {
    const t = i / PARTS;
    out.set([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t - 4 * sag * t * (1 - t), a[2] + (b[2] - a[2]) * t], 3 * i);
  }
  return out;
}

/** Lays the surface of a wire along its joints. */
function lay(p: Float64Array, pos: Float32Array, nor: Float32Array, at: number, r: number) {
  for (let i = 0; i <= PARTS; i++) {
    const a = 3 * Math.max(0, i - 1), b = 3 * Math.min(PARTS, i + 1);
    let x = p[b] - p[a], y = p[b + 1] - p[a + 1], z = p[b + 2] - p[a + 2];
    const len = Math.hypot(x, y, z) || 1, flat = Math.hypot(x, z);
    [x, y, z] = [x / len, y / len, z / len];
    // two directions across it
    const s = flat > 1e-4 * len ? [(-z * len) / flat, 0, (x * len) / flat] : [1, 0, 0], u = [y * s[2] - z * s[1], z * s[0] - x * s[2], x * s[1] - y * s[0]], up = u[1] < 0 ? -1 : 1;
    for (let c = 0; c < 3; c++) {
      const w = (c * 2 * Math.PI) / 3, k = at + 3 * (3 * i + c);
      for (let j = 0; j < 3; j++) {
        nor[k + j] = Math.cos(w) * s[j] + Math.sin(w) * u[j] * up;
        pos[k + j] = p[3 * i + j] + nor[k + j] * r;
      }
    }
  }
}

function tubes(n: number): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry(), size = 9 * (PARTS + 1) * n, ind: number[] = [];
  for (let k = 0; k < n; k++) for (let i = 0; i < PARTS; i++) for (let c = 0; c < 3; c++) {
    const at = 3 * ((PARTS + 1) * k + i), q = at + c, r = at + ((c + 1) % 3);
    ind.push(q, r, q + 3, r, r + 3, q + 3);
  }
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(size), 3));
  g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(size), 3));
  g.setIndex(ind);
  return g;
}

/** A wire that lost what held one of its ends. */
export interface Loose {
  joints: Float64Array;
  end: 0 | 1; // the one that came off
}

/** All wires from one pole to the next. */
export class Span {
  readonly mesh: THREE.Mesh;
  private left: number;
  private readonly gone: boolean[] = [];

  constructor(private readonly from: P3[], private readonly to: P3[]) {
    const g = tubes(from.length), pos = g.getAttribute('position').array as Float32Array, nor = g.getAttribute('normal').array as Float32Array;
    from.forEach((a, k) => lay(hanging(a, to[k]), pos, nor, 9 * (PARTS + 1) * k, RADIUS));
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.castShadow = true;
    this.mesh.userData.own = true;
    this.left = from.length;
  }

  /** Wire k comes off at one end. Null if it is down already. */
  drop(k: number, end: 0 | 1): Loose | null {
    if (this.gone[k]) return null;
    this.gone[k] = true;
    const index = this.mesh.geometry.index!;
    (index.array as Uint16Array).fill(0, INDICES * k, INDICES * (k + 1));
    index.needsUpdate = true;
    if (!--this.left) this.mesh.visible = false;
    return { joints: hanging(this.from[k], this.to[k]), end };
  }
}

const FALL = {
  gravity: 9.8,
  step: 1 / 90, // s
  holds: 0.45, // s until the other end comes off too
  time: 5, // s, then it is gone
  thin: 0.7, // s of these in which it gets thinner
  most: 40, // at once; older ones vanish
};
interface Falling {
  mesh: THREE.Mesh;
  now: Float64Array;
  was: Float64Array;
  long: Float64Array; // of its parts
  end: 0 | 1;
  time: number;
  rest: number; // seconds that aren't worked out yet
  near: VoxelGrid[];
}

/** The wires that are coming down. Only for the eye. */
export class FallingWires {
  private readonly list: Falling[] = [];
  private readonly p = new THREE.Vector3();

  /** `near` finds what a wire could land on, `solid` says if a place is inside of that or the ground. */
  constructor(private readonly scene: THREE.Scene, private readonly near: (at: THREE.Vector3, reach: number) => VoxelGrid[], private readonly solid: (p: THREE.Vector3, near: VoxelGrid[]) => boolean) {}

  add({ joints: now, end }: Loose) {
    const long = Float64Array.from({ length: PARTS }, (_, i) => Math.hypot(now[3 * i + 3] - now[3 * i], now[3 * i + 4] - now[3 * i + 1], now[3 * i + 5] - now[3 * i + 2])), all = long.reduce((a, b) => a + b), m = 3 * (PARTS / 2);
    const mesh = new THREE.Mesh(tubes(1), mat), was = now.slice();
    mesh.frustumCulled = false;
    // the end that was hit flies off a little
    for (const [j, push] of [[0, 1.2], [1, 0], [2, 1.2]]) was[3 * (end ? PARTS : 0) + j] -= (Math.random() - 0.5) * 2 * push * FALL.step;
    this.list.push({ mesh, now, was, long, end, time: 0, rest: 0, near: this.near(this.p.set(now[m], now[m + 1], now[m + 2]), all) });
    this.show(this.list[this.list.length - 1]);
    this.scene.add(mesh);
    if (this.list.length > FALL.most) this.free(this.list.shift()!);
  }

  update(dt: number) {
    for (let i = this.list.length - 1; i >= 0; i--) {
      const f = this.list[i];
      f.time += dt;
      if (f.time > FALL.time) {
        this.list.splice(i, 1);
        this.free(f);
        continue;
      }
      for (f.rest += dt; f.rest >= FALL.step; f.rest -= FALL.step) this.step(f);
      this.show(f);
    }
  }

  private step({ now, was, long, end, time, near }: Falling) {
    const held = time < FALL.holds ? (end ? 0 : PARTS) : -1, g = FALL.gravity * FALL.step ** 2, { p } = this;
    for (let i = 0; i <= PARTS; i++) {
      if (i === held) continue;
      const k = 3 * i, [x, y, z] = [now[k], now[k + 1], now[k + 2]];
      now[k] += (x - was[k]) * 0.995;
      now[k + 1] += (y - was[k + 1]) * 0.995 - g;
      now[k + 2] += (z - was[k + 2]) * 0.995;
      was[k] = x;
      was[k + 1] = y;
      was[k + 2] = z;
    }
    for (let round = 0; round < 6; round++) for (let i = 0; i < PARTS; i++) {
      const a = 3 * i, b = a + 3, x = now[b] - now[a], y = now[b + 1] - now[a + 1], z = now[b + 2] - now[a + 2], d = Math.hypot(x, y, z) || 1, off = (d - long[i]) / d, s = i === held ? 0 : i + 1 === held ? 1 : 0.5;
      now[a] += x * off * s;
      now[a + 1] += y * off * s;
      now[a + 2] += z * off * s;
      now[b] -= x * off * (1 - s);
      now[b + 1] -= y * off * (1 - s);
      now[b + 2] -= z * off * (1 - s);
    }
    for (let i = 0; i <= PARTS; i++) {
      const k = 3 * i;
      if (i === held || !this.solid(p.set(now[k], now[k + 1] - RADIUS, now[k + 2]), near)) continue;
      // it stays where it was before it touched something
      if (!this.solid(p.set(was[k], was[k + 1] - RADIUS, was[k + 2]), near)) for (let j = 0; j < 3; j++) now[k + j] = was[k + j];
      else {
        now[k + 1] += 0.01;
        for (let j = 0; j < 3; j++) was[k + j] = now[k + j];
      }
    }
  }

  private show({ mesh, now, time }: Falling) {
    const pos = mesh.geometry.getAttribute('position'), nor = mesh.geometry.getAttribute('normal');
    lay(now, pos.array as Float32Array, nor.array as Float32Array, 0, RADIUS * Math.min(1, (FALL.time - time) / FALL.thin));
    pos.needsUpdate = nor.needsUpdate = true;
  }

  private free({ mesh }: Falling) {
    this.scene.remove(mesh);
    mesh.geometry.dispose();
  }

  clear() {
    for (const f of this.list.splice(0)) this.free(f);
  }
}

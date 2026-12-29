import * as THREE from 'three';
import { fading } from './cutaway';
import type { VoxelPiece } from './piece';
import { LOOK } from './quality';
import { AO_CURVE, FACES, LINEAR, sheet } from './voxel';

/**
 * Simpler versions of trees, houses and vehicles that are far away: made of voxels that are two and four
 * times as large. Only what is drawn changes. Bullets, players and everything else always meet the real voxels.
 */

const TIME = 2; // milliseconds per frame for making them
const CALM = 700; // ms after the last hit until they are made again. It is drawn in full until then
const FADE = 350; // ms from one version to another
const SLOTS = 10; // so many can fade at once
const BACK = 1.2; // so much closer it must be to get its details back, so that it doesn't go to and fro

/** What is needed of a box of voxels. */
interface Fine {
  cells: Uint32Array;
  nx: number;
  ny: number;
  nz: number;
  voxel: number;
  color(x: number, y: number, z: number): number;
  airy: boolean; // twigs and leaves, not walls and sheets that must stay closed
}

// memory that is used again for each
let solid = new Uint8Array(0), sums = new Float32Array(0), counts = new Uint8Array(0);

/** Makes both versions of one, bit by bit. */
class Maker {
  private y = 0;
  private readonly seen: Uint8Array[]; // what one sees of the whole from the front, the side and above
  private few: { X: number; Y: number; Z: number; full: Uint8Array; sum: Float32Array } | null = null; // four times as large
  readonly made: THREE.BufferGeometry[] = []; // voxels twice, then four times as large
  private readonly w: number;
  private readonly area: number;
  private readonly cx: number;
  private readonly cy: number;
  private readonly cz: number;

  constructor(private readonly f: Fine) {
    const { cells, nx, ny, nz } = f, w = (this.w = nx + 2), area = (this.area = w * (nz + 2)), size = area * (ny + 2);
    [this.cx, this.cy, this.cz] = [nx, ny, nz].map((n) => Math.ceil(n / 2));
    if (solid.length < size) solid = new Uint8Array(size);
    else solid.fill(0, 0, size);
    for (let y = 0, i = 0; y < ny; y++) for (let z = 0; z < nz; z++) for (let x = 0, to = 1 + w * (z + 1) + area * (y + 1); x < nx; x++, i++, to++) if (cells[i]) solid[to] = 1;
    this.seen = [new Uint8Array(nx * ny), new Uint8Array(nz * ny), new Uint8Array(nx * nz)];
    const n = this.cx * this.cy * this.cz;
    if (counts.length < n) {
      counts = new Uint8Array(n);
      sums = new Float32Array(24 * n);
    } else {
      counts.fill(0, 0, n);
      sums.fill(0, 0, 24 * n);
    }
  }

  /** Goes on until then (performance.now()), or a little longer. True once all is made. */
  work(until: number): boolean {
    const { cx, cy, cz, made } = this;
    if (!this.look(until)) return false;
    if (!this.few) this.join();
    else if (!made.length) made.push(this.mesh(2, counts, sums, cx, cy, cz));
    else {
      const { X, Y, Z, full, sum } = this.few;
      made.push(this.mesh(4, full, sum, X, Y, Z));
    }
    return made.length === 2;
  }

  /** True once all voxels were looked at. */
  private look(until: number): boolean {
    const { f: { nx, ny, nz, color }, w, area, cx, cz, seen: [ahead, beside, above] } = this, step = [1, area, w];
    const front = FACES.map(({ n }) => n[0] + n[1] * area + n[2] * w), around = FACES.map(({ n }) => [0, 1, 2].filter((a) => !n[a]).map((a) => step[a]));
    for (; this.y < ny; this.y++) {
      if (performance.now() > until) return false;
      const { y } = this;
      for (let z = 0; z < nz; z++) for (let x = 0, at = 1 + w * (z + 1) + area * (y + 1); x < nx; x++, at++) {
        if (!solid[at]) continue;
        const c = (x >> 1) + cx * ((z >> 1) + cz * (y >> 1));
        counts[c]++;
        ahead[x + nx * y] = beside[z + nz * y] = above[x + nx * z] = 1;
        let r = -1, g = 0, b = 0;
        for (let k = 0; k < 6; k++) {
          const o = at + front[k];
          if (solid[o]) continue;
          if (r < 0) {
            const v = color(x, y, z);
            r = LINEAR[(v >> 16) & 255];
            g = LINEAR[(v >> 8) & 255];
            b = LINEAR[v & 255];
          }
          // as dark as its corners are on average, see surface()
          const [p, q] = around[k], s1 = solid[o - p], s2 = solid[o + p], t1 = solid[o - q], t2 = solid[o + q];
          const dark = (AO_CURVE[s1 && t1 ? 0 : 3 - s1 - t1 - solid[o - p - q]] + AO_CURVE[s2 && t1 ? 0 : 3 - s2 - t1 - solid[o + p - q]] + AO_CURVE[s1 && t2 ? 0 : 3 - s1 - t2 - solid[o - p + q]] + AO_CURVE[s2 && t2 ? 0 : 3 - s2 - t2 - solid[o + p + q]]) / 4;
          const i = 24 * c + 4 * k;
          sums[i] += r * dark;
          sums[i + 1] += g * dark;
          sums[i + 2] += b * dark;
          sums[i + 3]++;
        }
      }
    }
    return true;
  }

  private join() {
    const { cx, cy, cz } = this, n = cx * cy * cz, [X, Y, Z] = [cx, cy, cz].map((k) => Math.ceil(k / 2)), few = new Uint8Array(X * Y * Z), sum = new Float32Array(24 * few.length);
    for (let c = 0; c < n; c++) {
      if (!counts[c]) continue;
      const x = c % cx, z = Math.floor(c / cx) % cz, y = Math.floor(c / (cx * cz)), to = (x >> 1) + X * ((z >> 1) + Z * (y >> 1));
      few[to] += counts[c];
      for (let k = 0; k < 24; k++) sum[24 * to + k] += sums[24 * c + k];
    }
    this.few = { X, Y, Z, full: few, sum };
  }

  /**
   * How full a large voxel must be to be there: such that one sees as much of the whole from the sides and from above as before.
   * So neither do fences and twigs vanish, nor do crowns get fat. Walls that are one voxel thin and slanted stay closed.
   */
  private least(k: number, full: Uint8Array, X: number, Y: number, Z: number): number {
    const most = this.f.airy ? k ** 3 / 2 : k ** 2 / 2, views = [new Uint8Array(X * Y), new Uint8Array(Z * Y), new Uint8Array(X * Z)], want = [0, 0, 0];
    for (let y = 0, c = 0; y < Y; y++) for (let z = 0; z < Z; z++) for (let x = 0; x < X; x++, c++) {
      const v = full[c];
      if (!v) continue;
      if (v > views[0][x + X * y]) views[0][x + X * y] = v;
      if (v > views[1][z + Z * y]) views[1][z + Z * y] = v;
      if (v > views[2][x + X * z]) views[2][x + X * z] = v;
    }
    this.seen.forEach((s, i) => {
      for (const v of s) want[i] += v;
    });
    let best = 1, off = Infinity;
    for (let t = 1; t <= most; t++) {
      let d = 0;
      views.forEach((v, i) => {
        let sees = 0;
        for (const q of v) if (q >= t) sees++;
        d += Math.abs(sees * k * k - want[i]);
      });
      if (d < off) [best, off] = [t, d];
    }
    return best;
  }

  private mesh(k: number, full: Uint8Array, sum: Float32Array, X: number, Y: number, Z: number): THREE.BufferGeometry {
    const { f: { nx, ny, nz, voxel } } = this, least = this.least(k, full, X, Y, Z), size = [nx, ny, nz], step = [1, X * Z, X];
    const there = (x: number, y: number, z: number) => x >= 0 && y >= 0 && z >= 0 && x < X && y < Y && z < Z && full[x + X * (z + Z * y)] >= least;
    let last = [0.1, 0.1, 0.1];
    sheet.clear();
    for (let y = 0, c = 0; y < Y; y++) for (let z = 0; z < Z; z++) for (let x = 0; x < X; x++, c++) {
      if (full[c] < least) continue;
      sheet.room(6);
      for (let f = 0; f < 6; f++) {
        const { n, c: corners } = FACES[f], a = x + n[0], b = y + n[1], d = z + n[2];
        if (there(a, b, d)) continue;
        // its colour is that of all sides that look the same way here, and in what was left out in front of it
        let r = 0, g = 0, l = 0, m = 0;
        const add = (i: number) => {
          r += sum[i];
          g += sum[i + 1];
          l += sum[i + 2];
          m += sum[i + 3];
        };
        add(24 * c + 4 * f);
        if (a >= 0 && b >= 0 && d >= 0 && a < X && b < Y && d < Z) add(24 * (c + n[0] * step[0] + n[1] * step[1] + n[2] * step[2]) + 4 * f);
        if (!m) for (let q = 0; q < 6; q++) add(24 * c + 4 * q);
        if (m) last = [r / m, g / m, l / m];
        const { pos, nor, col, glow, ind } = sheet, v = sheet.count, at = [x, y, z];
        for (let j = 0; j < 4; j++) {
          glow[v + j] = 0;
          for (let e = 0; e < 3; e++) {
            pos[3 * (v + j) + e] = Math.min(size[e], (at[e] + corners[j][e]) * k) * voxel;
            nor[3 * (v + j) + e] = n[e];
            col[3 * (v + j) + e] = last[e];
          }
        }
        ind.set([v, v + 1, v + 2, v, v + 2, v + 3], 1.5 * v);
        sheet.count += 4;
      }
    }
    return sheet.geometry(false);
  }
}

interface Item {
  p: VoxelPiece;
  base: THREE.Material;
  level: number; // what is drawn: 0 all voxels, 1 and 2 the simpler ones
  made: THREE.BufferGeometry[] | null; // these, once there are any
  own: boolean; // nobody else uses them
  as: number; // how many voxels were gone in them
  seen: number; // how many when it was looked at last
  far: THREE.Mesh | null; // draws them
  old: THREE.Mesh | null; // while it changes from one of these to the other
  slot: Slot | null;
  from: number;
  since: number; // ms: when it began to change to another version, or was hit
}
interface Slot {
  come: { value: number };
  go: { value: number };
  mats: Map<THREE.Material, [THREE.Material, THREE.Material]>;
  used: boolean;
}

export class Details {
  /** Off: everything is drawn in full, to compare. */
  on = true;
  private readonly items: Item[] = [];
  private readonly slots: Slot[] = Array.from({ length: SLOTS }, () => ({ come: { value: 1 }, go: { value: -1 }, mats: new Map(), used: false }));
  private job: { i: Item; maker: Maker; changes: number } | null = null;
  private readonly view = new THREE.Frustum();
  private readonly m = new THREE.Matrix4();

  /** `fresh`: it may be about to move or change again, so it is drawn in full for a moment. */
  add(p: VoxelPiece, fresh = false) {
    this.items.push({ p, base: p.mesh!.material as THREE.Material, level: 0, made: null, own: false, as: 0, seen: 0, far: null, old: null, slot: null, from: 0, since: fresh ? performance.now() : -CALM });
  }
  /** All of it is drawn again. */
  remove(p: VoxelPiece) {
    const at = this.items.findIndex((i) => i.p === p);
    if (at < 0) return;
    const [i] = this.items.splice(at, 1);
    this.show(i, 0, 0, false);
    this.end(i);
    if (i.own) for (const g of i.made!) g.dispose();
    if (this.job?.i === i) this.job = null;
  }

  /** Materials that things fade with, for the graphics card to get ready for. */
  sample(base: THREE.Material): THREE.Material {
    return this.fade(this.slots[0], base)[0];
  }

  clear() {
    for (const i of this.items) {
      this.end(i);
      if (i.own) for (const g of i.made!) g.dispose();
    }
    this.items.length = 0;
    this.job = null;
  }

  private one = 1; // pixels of a metre that is one metre away
  /** From how many metres on things with voxels of this size are drawn simpler. */
  reach(voxel: number): number {
    return this.on ? (voxel * this.one) / LOOK.far : Infinity;
  }

  /** Call every frame before drawing. `lines`: height of the picture in pixels. `busy` tells which ones aren't drawn as they are now yet. */
  update(camera: THREE.PerspectiveCamera, lines: number, busy: ReadonlySet<VoxelPiece>) {
    const now = performance.now(), eye = camera.position, one = (this.one = lines / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))));
    this.view.setFromProjectionMatrix(this.m.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    let next: Item | null = null, nearest = Infinity;
    for (const i of this.items) {
      const { p } = i;
      if (p.changes !== i.as && i.seen !== p.changes) {
        // it was hit: all of it is drawn until the simpler ones look like that too
        this.show(i, 0, now, false);
        i.seen = p.changes;
        i.since = now;
      }
      if (!p.alive) {
        this.show(i, 0, now, false);
        continue;
      }
      if (i.slot) {
        const t = (now - i.since) / FADE;
        if (t >= 1) this.end(i);
        else {
          i.slot.come.value = t;
          i.slot.go.value = t - 1;
          continue;
        }
      }
      const px = (p.cell.x * one) / Math.max(1, p.box.distanceToPoint(eye)), want = this.on ? this.wish(px, i.level) : 0;
      if (want && (!i.made || i.as !== p.changes)) {
        if (busy.has(p) || p.wait === Infinity || now - i.since < CALM) continue;
        const known = p.changes ? null : p.simple;
        if (known) this.give(i, known, false, 0);
        else if (1 / px < nearest && !this.job) [next, nearest] = [i, 1 / px];
        continue;
      }
      if (want !== i.level) this.show(i, want, now, this.view.intersectsBox(p.box));
    }
    if (next) this.job = { i: next, maker: new Maker(next.p.fine()), changes: next.p.changes };
    else if (this.job) this.work(now);
  }

  /** Makes the simpler versions of everything ahead of time, until then (performance.now()). True once all are there. */
  prepare(until: number): boolean {
    for (const i of this.items) {
      const { p } = i;
      if (i.made || p.changes || !p.alive || p.wait === Infinity) continue;
      if (performance.now() > until) return false;
      if (!p.simple) {
        const maker = new Maker(p.fine());
        while (!maker.work(Infinity));
        p.simple = maker.made.map((g) => p.dress(g));
      }
      this.give(i, p.simple, false, 0);
    }
    return true;
  }

  private wish(px: number, level: number): number {
    const far = LOOK.far, two = far / 2;
    if (level === 2) return px < two * BACK ? 2 : px < far * BACK ? 1 : 0;
    return px < two ? 2 : px < (level ? far * BACK : far) ? 1 : 0;
  }

  private work(now: number) {
    const { i, maker, changes } = this.job!;
    if (i.p.changes !== changes || !i.p.alive) return void (this.job = null);
    if (!maker.work(now + TIME)) return;
    const made = maker.made.map((g) => i.p.dress(g));
    if (!changes) i.p.simple = made;
    this.give(i, made, changes > 0, changes);
    this.job = null;
  }

  private give(i: Item, made: THREE.BufferGeometry[], own: boolean, changes: number) {
    if (i.own) for (const g of i.made!) g.dispose();
    Object.assign(i, { made, own, as: changes, seen: changes });
  }

  /** Draws another version from now on; `soft`: one fades into the other. */
  private show(i: Item, level: number, now: number, soft: boolean) {
    if (i.level === level && !i.slot) return;
    const slot = soft ? this.slots.find((s) => !s.used) : null;
    if (soft && !slot) return; // the next time
    this.end(i);
    if (i.level === level) return;
    const fine = i.p.mesh!, before = i.level ? i.far! : fine;
    let after = fine;
    if (level) {
      after = new THREE.Mesh(i.made![level - 1], i.base);
      after.position.copy(fine.position);
      after.castShadow = after.receiveShadow = true;
      after.customDepthMaterial = fine.customDepthMaterial;
      fine.parent!.add(after);
    }
    i.from = i.level;
    i.level = level;
    i.old = i.from ? before : null;
    i.far = level ? after : null;
    after.visible = i.p.alive;
    if (!slot) return this.end(i);
    slot.used = true;
    i.slot = slot;
    i.since = now;
    slot.come.value = 0;
    slot.go.value = -1;
    const [come, go] = this.fade(slot, i.base);
    this.paint(after, come);
    this.paint(before, go);
    after.castShadow = false;
  }

  /** Only one version is there from now on. */
  private end(i: Item) {
    const fine = i.p.mesh!;
    if (i.slot) {
      i.slot.used = false;
      i.slot = null;
      this.paint(fine, i.base);
      if (i.far) this.paint(i.far, i.base);
      (i.far ?? fine).castShadow = true;
    }
    i.old?.removeFromParent();
    i.old = null;
    fine.visible = !i.level && i.p.alive;
  }

  private paint(m: THREE.Mesh, mat: THREE.Material) {
    m.material = mat;
    for (const c of m.children) (c as THREE.Mesh).material = mat;
  }

  private fade(s: Slot, base: THREE.Material) {
    let m = s.mats.get(base);
    if (!m) s.mats.set(base, (m = [fading(base, s.come), fading(base, s.go)]));
    return m;
  }
}

import type * as THREE from 'three';
import { GLASS } from './model';
import { charred } from './vehicles';
import { AO_CURVE, FACES, LINEAR, sheet } from './voxel';

/** Makes the simpler versions of things that are far away, see detail.ts. Other processor cores do this too, so nothing here needs the page. */

/** What is needed of a box of voxels. */
export interface Fine {
  cells: Uint32Array;
  nx: number;
  ny: number;
  nz: number;
  voxel: number;
  burnt: number | null; // of a vehicle that burnt out: its number
  airy: boolean; // twigs and leaves, not walls and sheets that must stay closed
}

// memory that is used again for each
let solid = new Uint8Array(0), sums = new Float32Array(0), counts = new Uint8Array(0);

/** Makes both versions of one, bit by bit. */
export class Maker {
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
      sums = new Float32Array(30 * n);
    } else {
      counts.fill(0, 0, n);
      sums.fill(0, 0, 30 * n);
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
    const { f: { cells, nx, ny, nz, burnt }, w, area, cx, cz, seen: [ahead, beside, above] } = this, step = [1, area, w];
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
            const own = cells[x + nx * (z + nz * y)] & 0xffffff, v = burnt === null ? own : charred(own, x, y, z, burnt);
            r = LINEAR[(v >> 16) & 255];
            g = LINEAR[(v >> 8) & 255];
            b = LINEAR[v & 255];
          }
          // as dark as its corners are on average, see surface()
          const [p, q] = around[k], s1 = solid[o - p], s2 = solid[o + p], t1 = solid[o - q], t2 = solid[o + q];
          const dark = (AO_CURVE[s1 && t1 ? 0 : 3 - s1 - t1 - solid[o - p - q]] + AO_CURVE[s2 && t1 ? 0 : 3 - s2 - t1 - solid[o + p - q]] + AO_CURVE[s1 && t2 ? 0 : 3 - s1 - t2 - solid[o - p + q]] + AO_CURVE[s2 && t2 ? 0 : 3 - s2 - t2 - solid[o + p + q]]) / 4;
          const i = 30 * c + 5 * k;
          sums[i] += r * dark;
          sums[i + 1] += g * dark;
          sums[i + 2] += b * dark;
          sums[i + 3]++;
          if (cells[x + nx * (z + nz * y)] & GLASS) sums[i + 4]++;
        }
      }
    }
    return true;
  }

  private join() {
    const { cx, cy, cz } = this, n = cx * cy * cz, [X, Y, Z] = [cx, cy, cz].map((k) => Math.ceil(k / 2)), few = new Uint8Array(X * Y * Z), sum = new Float32Array(30 * few.length);
    for (let c = 0; c < n; c++) {
      if (!counts[c]) continue;
      const x = c % cx, z = Math.floor(c / cx) % cz, y = Math.floor(c / (cx * cz)), to = (x >> 1) + X * ((z >> 1) + Z * (y >> 1));
      few[to] += counts[c];
      for (let k = 0; k < 30; k++) sum[30 * to + k] += sums[30 * c + k];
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
        let r = 0, g = 0, l = 0, m = 0, glass = 0;
        const add = (i: number) => {
          r += sum[i];
          g += sum[i + 1];
          l += sum[i + 2];
          m += sum[i + 3];
          glass += sum[i + 4];
        };
        add(30 * c + 5 * f);
        if (a >= 0 && b >= 0 && d >= 0 && a < X && b < Y && d < Z) add(30 * (c + n[0] * step[0] + n[1] * step[1] + n[2] * step[2]) + 5 * f);
        if (!m) for (let q = 0; q < 6; q++) add(30 * c + 5 * q);
        if (m) last = [r / m, g / m, l / m];
        const { pos, nor, col, glow } = sheet, v = sheet.count, at = [x, y, z];
        for (let j = 0; j < 4; j++) {
          glow[v + j] = 0;
          for (let e = 0; e < 3; e++) {
            pos[3 * (v + j) + e] = Math.min(size[e], (at[e] + corners[j][e]) * k) * voxel;
            nor[4 * (v + j) + e] = n[e] * 127;
            col[4 * (v + j) + e] = last[e] * 65535 + 0.5;
          }
          nor[4 * (v + j) + 3] = 0;
          col[4 * (v + j) + 3] = 2 * glass > m ? 0 : 65535; // see `pane` in voxel.ts
        }
        sheet.count += 4;
      }
    }
    return sheet.geometry(false);
  }
}

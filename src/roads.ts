import * as THREE from 'three';
import { sampleCurve, type Pt } from './curve';
import { tone, rgbOf } from './model';
import type { PathDef } from './paths';
import { VoxelPiece } from './piece';
import type { Terrain } from './terrain';
import { LINEAR, hash3, sheet, type RemovedVoxel } from './voxel';

/** A road along the smooth curve through its points. */
export interface RoadDef {
  points: Pt[];
  lanes: number;
  lane: number; // width of one, metres
  depth: number; // how thick the tarmac is
  walk: number; // width of the pavement on both sides; 0 = none
  color: string; // tarmac
  color2: string; // pavement
  mark: string; // the lines
  joint: number; // metres between the thin lines across the pavement; 0 = none
  res: number; // voxels per metre, the same for all roads of a level
}
export const ROAD = { lanes: [1, 6], lane: [2, 5], depth: [0.125, 1], walk: [0, 4], joint: [0, 10], points: 80, most: 60 } as const;
export const ROAD_RES = [8, 12, 16, 24]; // voxels per metre: never fewer than of the ground
export const ROAD_CELLS = 2.5e6; // voxels on top of all roads together, more would take too long
export const defaultRoad = (): Omit<RoadDef, 'points'> => ({ lanes: 2, lane: 3, depth: 0.25, walk: 1.5, color: '#3a3c40', color2: '#8f8d86', mark: '#e6e2d4', joint: 3, res: 16 });
/** Width of all of it, metres. */
export const roadWidth = (r: Pick<RoadDef, 'lanes' | 'lane' | 'walk'>) => r.lanes * r.lane + 2 * r.walk;

/** About how many voxels there are on top of these roads, if a metre has `res` of them. */
export const roadCells = (roads: RoadDef[], res: number) => roads.reduce((n, r) => n + r.points.reduce((l, p, i) => l + (i ? Math.hypot(p[0] - r.points[i - 1][0], p[1] - r.points[i - 1][1]) : 0), 0) * roadWidth(r), 0) * res * res;

const chunkOf = (res: number) => (res === 8 ? 64 : 96); // voxels
const TAR = 1, MARK = 2, WALK = 3, KERB = 4, JOINT = 5; // on the pavement: from 3
const LINE = 0.064, CURB = 0.19; // metres: half the width of a line on the tarmac, and the kerbstones

/** What makes room for a road: the ground is levelled along it, and runs out softly beside it. */
export function roadPaths(roads: RoadDef[]): PathDef[] {
  return roads.map((r) => {
    const core = roadWidth(r) / 2 + 0.6, outer = core + 1.6;
    return { points: r.points, w: core + outer, h: 0, soft: (outer - core) / (outer + core) };
  });
}

type Raster = Map<number, number>; // place → kind
const W = 8192; // more than the voxels across any level
const key = (x: number, z: number) => x + W / 2 + W * (z + W / 2);
const rasters = new Map<string, Raster>();
/** What is where, seen from above, without its height. */
function raster(r: RoadDef, res: number): Raster {
  const V = 1 / res, k = JSON.stringify([r.points, r.lanes, r.lane, r.walk, r.joint, res]);
  let out = rasters.get(k);
  if (out) return out;
  const line = sampleCurve(r.points, 0.5), half = (r.lanes * r.lane) / 2, all = roadWidth(r) / 2, R = all + V;
  const xs = line.map((p) => p[0]), zs = line.map((p) => p[1]), low = (v: number[]) => Math.floor((Math.min(...v) - R) * res), high = (v: number[]) => Math.ceil((Math.max(...v) + R) * res);
  const x0 = low(xs), z0 = low(zs), wd = high(xs) - x0 + 1, near = new Float64Array(wd * (high(zs) - z0 + 1)).fill(Infinity), side = new Float64Array(near.length), way = new Float64Array(near.length); // for each place: how far off the middle, on which side, how far along
  // cut off straight at both ends
  const behind = ([ax, az]: Pt, [bx, bz]: Pt) => (x: number, z: number) => Math.hypot(x - ax, z - az) <= R && (x - ax) * (bx - ax) + (z - az) * (bz - az) < 0;
  const last = line.length - 1, before = behind(line[0], line[1]), after = behind(line[last], line[last - 1]);
  let u0 = 0;
  for (let i = 1; i < line.length; i++) {
    const [ax, az] = line[i - 1], [bx, bz] = line[i], len = Math.hypot(bx - ax, bz - az);
    if (len < 1e-6) continue;
    const dx = (bx - ax) / len, dz = (bz - az) / len, lo = (p: number, q: number) => Math.floor((Math.min(p, q) - R) * res), hi = (p: number, q: number) => Math.ceil((Math.max(p, q) + R) * res);
    const x1 = hi(ax, bx), z1 = hi(az, bz);
    for (let z = lo(az, bz); z <= z1; z++) for (let x = lo(ax, bx); x <= x1; x++) {
      const px = (x + 0.5) * V - ax, pz = (z + 0.5) * V - az, along = px * dx + pz * dz;
      const t = Math.min(len, Math.max(0, along)), ex = px - t * dx, ez = pz - t * dz, d = Math.sqrt(ex * ex + ez * ez), o = x - x0 + wd * (z - z0);
      if (d > all || d >= near[o] || (u0 < R && before(px + ax, pz + az)) || (i > last - 2 * R - 2 && after(px + ax, pz + az))) continue;
      near[o] = d;
      side[o] = d * Math.sign(px * dz - pz * dx || 1);
      way[o] = u0 + t;
    }
    u0 += len;
  }
  out = new Map();
  const wide = Math.max(V * 0.51, LINE), solid = r.lanes >= 4 && r.lanes % 2 === 0;
  for (let o = 0; o < near.length; o++) {
    if (near[o] === Infinity) continue;
    const q = key(x0 + (o % wd), z0 + Math.floor(o / wd)), s = side[o], u = way[o], a = Math.abs(s);
    if (a > half) {
      out.set(q, a < half + CURB ? KERB : r.joint && Math.abs(((u + r.joint / 2) % r.joint) - r.joint / 2) < V * 0.51 ? JOINT : WALK);
      continue;
    }
    let mark = Math.abs(a - (half - 0.25)) < wide; // along both sides
    if (solid && Math.abs(a - 0.16) < wide) mark = true; // two lines in the middle
    for (let k = 1; k < r.lanes && !mark; k++) if (!(solid && k * 2 === r.lanes)) mark = Math.abs(s + half - k * r.lane) < wide && u % 4.5 < 2;
    out.set(q, mark ? MARK : TAR);
  }
  if (rasters.size > 80) rasters.clear();
  rasters.set(k, out);
  return out;
}

/** All roads of a level. */
export class RoadBed {
  /** Place → height of its top in voxels, and kind and road number (kind + 8 · number). */
  readonly top = new Map<number, number>();
  readonly what = new Map<number, number>();
  private readonly floor = new Map<number, number>(); // place → height of the ground dug for it, voxels

  /** Voxels per metre. */
  readonly res: number;

  constructor(readonly roads: RoadDef[]) {
    this.res = Math.max(...roads.map((r) => r.res));
  }

  /** Lays them on the ground: n × n columns with the exact heights `fine`. Digs into `h`. */
  lay(h: Float32Array, fine: Float32Array, hollow: (i: number) => boolean, half: number, res: number, n: number) {
    const all = this.res, V = 1 / all, kerb = Math.round(all / 8);
    const at = (x: number, z: number) => fine[Math.min(n - 1, Math.max(0, x)) + n * Math.min(n - 1, Math.max(0, z))];
    const height = (x: number, z: number) => {
      const a = ((x + 0.5) * V + half) * res - 0.5, b = ((z + 0.5) * V + half) * res - 0.5, i = Math.floor(a), j = Math.floor(b), p = a - i, q = b - j;
      return (at(i, j) * (1 - p) + at(i + 1, j) * p) * (1 - q) + (at(i, j + 1) * (1 - p) + at(i + 1, j + 1) * p) * q;
    };
    const cols = new Map<number, { low: number; count: number; deep: number }>(), most = Math.floor(half * all);
    // how many voxels of a road have their middle in a column of the ground
    const across = Array.from({ length: n }, (_, i) => Math.ceil(((i + 1) / res - half) * all - 0.5) - Math.ceil((i / res - half) * all - 0.5)), full = (i: number) => across[i % n] * across[Math.floor(i / n)];
    this.roads.forEach((r, no) => {
      for (const [q, kind] of raster(r, all)) {
        const x = (q % W) - W / 2, z = Math.floor(q / W) - W / 2;
        if (x < -most || z < -most || x >= most || z >= most) continue;
        const i = Math.floor(((x + 0.5) * V + half) * res) + n * Math.floor(((z + 0.5) * V + half) * res);
        if (hollow(i)) continue;
        const old = this.what.get(q);
        if (old !== undefined) { // a crossing: tarmac goes first, and has no lines
          const o = old & 7;
          if (kind >= WALK && o >= WALK) {
            if (o === KERB && kind !== KERB) this.what.set(q, kind + 8 * no);
            continue;
          }
          if (kind >= WALK) continue;
          this.what.set(q, (o < WALK ? TAR : kind) + 8 * no);
          this.top.set(q, Math.round(height(x, z) * all));
          const c = cols.get(i)!;
          c.deep = Math.max(c.deep, r.depth);
          continue;
        }
        const y = Math.round(height(x, z) * all), c = cols.get(i);
        this.what.set(q, kind + 8 * no);
        this.top.set(q, y + (kind >= WALK ? kerb : 0));
        if (c) {
          c.low = Math.min(c.low, y);
          c.count++;
          c.deep = Math.max(c.deep, r.depth);
        } else cols.set(i, { low: y, count: 1, deep: r.depth });
      }
    });
    // where the road covers a column of the ground only in part, that stays just below the top of the road
    for (const [i, c] of cols) h[i] = Math.min(h[i], Math.floor((c.low * V - (c.count >= full(i) ? c.deep : 0.01)) * res + 1e-6) / res);
    for (const q of this.top.keys()) {
      const x = (q % W) - W / 2, z = Math.floor(q / W) - W / 2;
      this.floor.set(q, h[Math.floor(((x + 0.5) * V + half) * res) + n * Math.floor(((z + 0.5) * V + half) * res)] * all);
    }
  }

  /** Height of the road at a place, undamaged, or −Infinity where there is none. */
  at(x: number, z: number): number {
    const y = this.top.get(key(Math.floor(x * this.res), Math.floor(z * this.res)));
    return y === undefined ? -Infinity : y / this.res;
  }

  private colour(what: number, x: number, y: number, z: number, top: number): number {
    const r = this.roads[what >> 3], k = what & 7, s = 8 / this.res, n = hash3(Math.floor(x * s) >> 2, Math.floor(y * s), Math.floor(z * s) >> 1, 5); // stones as large whatever the voxels
    if (y < top - 1) return tone(k >= WALK ? rgbOf(r.color2) : rgbOf(r.color), 0.7 + 0.1 * Math.round(n * 2));
    if (k === MARK) return hash3(x, 1, z, 6) < 0.05 ? tone(rgbOf(r.color), 1.2) : tone(rgbOf(r.mark), n < 0.4 ? 0.9 : 1);
    if (k === KERB) return tone(rgbOf(r.color2), 1.22);
    if (k >= WALK) return tone(rgbOf(r.color2), k === JOINT ? 0.74 : 0.99);
    return tone(rgbOf(r.color), 0.94 + 0.05 * Math.round(n * 2.4));
  }

  pieces(): RoadPiece[] {
    const V = 1 / this.res, CHUNK = chunkOf(this.res), chunks = new Map<number, number[]>();
    for (const q of this.top.keys()) {
      const x = (q % W) - W / 2, z = Math.floor(q / W) - W / 2, c = Math.floor(x / CHUNK) + 64 + 128 * (Math.floor(z / CHUNK) + 64), list = chunks.get(c);
      if (list) list.push(q);
      else chunks.set(c, [q]);
    }
    return [...chunks].map(([c, list]) => {
      const x0 = ((c % 128) - 64) * CHUNK, z0 = (Math.floor(c / 128) - 64) * CHUNK;
      let lo = Infinity, hi = -Infinity;
      for (const q of list) {
        lo = Math.min(lo, Math.floor(this.floor.get(q)! + 1e-6));
        hi = Math.max(hi, this.top.get(q)!);
      }
      const ny = Math.max(1, hi - lo), cells = new Uint32Array(CHUNK * CHUNK * ny);
      for (const q of list) {
        const x = (q % W) - W / 2, z = Math.floor(q / W) - W / 2, top = this.top.get(q)!, what = this.what.get(q)!;
        for (let y = Math.min(top - 1, Math.floor(this.floor.get(q)! + 1e-6)); y < top; y++) if (y >= lo) cells[x - x0 + CHUNK * (z - z0 + CHUNK * (y - lo))] = this.colour(what, x, y, z, top);
      }
      return new RoadPiece(cells, { nx: CHUNK, ny, nz: CHUNK, cells }, new THREE.Vector3(x0 * V, lo * V, z0 * V), V, { road: this.what.get(list[0])! >> 3 }, null);
    });
  }
}

/** At most 8 × 8 m of the roads. */
export class RoadPiece extends VoxelPiece {
  protected whole = true;

  /** Sides of the same colour next to each other are drawn as one. */
  geometry(): THREE.BufferGeometry {
    const { nx, ny, nz, cells } = this, s = this.cell.x, area = nx * nz;
    sheet.clear();
    /** One side: from corner a to b, c and d. */
    const quad = (ax: number, ay: number, az: number, bx: number, by: number, bz: number, cx: number, cy: number, cz: number, dx: number, dy: number, dz: number, n0: number, n1: number, n2: number, rgb: number, shade: number) => {
      sheet.room(1);
      const { pos, nor, col, ind } = sheet, v = sheet.count, r = LINEAR[(rgb >> 16) & 255] * shade, g = LINEAR[(rgb >> 8) & 255] * shade, b = LINEAR[rgb & 255] * shade;
      let i = 3 * v;
      pos[i] = ax * s;
      pos[i + 1] = ay * s;
      pos[i + 2] = az * s;
      pos[i + 3] = bx * s;
      pos[i + 4] = by * s;
      pos[i + 5] = bz * s;
      pos[i + 6] = cx * s;
      pos[i + 7] = cy * s;
      pos[i + 8] = cz * s;
      pos[i + 9] = dx * s;
      pos[i + 10] = dy * s;
      pos[i + 11] = dz * s;
      for (const end = i + 12; i < end; i += 3) {
        nor[i] = n0;
        nor[i + 1] = n1;
        nor[i + 2] = n2;
        col[i] = r;
        col[i + 1] = g;
        col[i + 2] = b;
      }
      i = 1.5 * v;
      ind[i] = ind[i + 3] = v;
      ind[i + 1] = v + 1;
      ind[i + 2] = ind[i + 4] = v + 2;
      ind[i + 5] = v + 3;
      sheet.count += 4;
    };
    for (let y = 0; y < ny; y++) for (let z = 0; z < nz; z++) for (let x = 0; x < nx; ) {
      const row = nx * (z + nz * y), up = y < ny - 1 ? area : 0, rgb = cells[row + x] & 0xffffff;
      if (!cells[row + x] || (up && cells[row + x + up])) {
        x++;
        continue;
      }
      const from = x;
      while (x < nx && cells[row + x] && !(up && cells[row + x + up]) && (cells[row + x] & 0xffffff) === rgb) x++;
      quad(from, y + 1, z + 1, x, y + 1, z + 1, x, y + 1, z, from, y + 1, z, 0, 1, 0, rgb, 1);
    }
    for (let y = 0; y < ny; y++) for (const d of [-1, 1]) {
      for (let z = 0; z < nz; z++) for (let x = 0; x < nx; ) {
        const row = nx * (z + nz * y), by = z + d >= 0 && z + d < nz ? d * nx : 0, rgb = cells[row + x] & 0xffffff;
        if (!cells[row + x] || (by && cells[row + x + by])) {
          x++;
          continue;
        }
        const from = x, f = z + Number(d > 0);
        while (x < nx && cells[row + x] && !(by && cells[row + x + by]) && (cells[row + x] & 0xffffff) === rgb) x++;
        if (d > 0) quad(from, y, f, x, y, f, x, y + 1, f, from, y + 1, f, 0, 0, d, rgb, 0.9);
        else quad(x, y, f, from, y, f, from, y + 1, f, x, y + 1, f, 0, 0, d, rgb, 0.9);
      }
      for (let x = 0; x < nx; x++) for (let z = 0; z < nz; ) {
        const row = x + area * y, by = x + d >= 0 && x + d < nx ? d : 0, rgb = cells[row + nx * z] & 0xffffff;
        if (!cells[row + nx * z] || (by && cells[row + nx * z + by])) {
          z++;
          continue;
        }
        const from = z, f = x + Number(d > 0);
        while (z < nz && cells[row + nx * z] && !(by && cells[row + nx * z + by]) && (cells[row + nx * z] & 0xffffff) === rgb) z++;
        if (d > 0) quad(f, y, z, f, y, from, f, y + 1, from, f, y + 1, z, d, 0, 0, rgb, 0.9);
        else quad(f, y, from, f, y, z, f, y + 1, z, f, y + 1, from, d, 0, 0, rgb, 0.9);
      }
    }
    return sheet.geometry(false);
  }

  /** Every column lies on the ground below it. */
  settle(terrain: Terrain, out: RemovedVoxel[]) {
    this.shaken = false;
    const { nx, ny, nz, cells, origin: o } = this, V = this.cell.x, p = new THREE.Vector3();
    this.alive = false;
    for (let z = 0; z < nz; z++) for (let x = 0; x < nx; x++) {
      let low = 0;
      while (low < ny && !cells[x + nx * (z + nz * low)]) low++;
      if (low === ny) continue;
      if (terrain.solid(p.set(o.x + (x + 0.5) * V, o.y + low * V - 0.06, o.z + (z + 0.5) * V))) {
        this.alive = true;
        // the rest of a column that was shot through higher up
        let y = low;
        while (y < ny && this.filled(x, y, z)) y++;
        for (; y < ny; y++) this.loosen(x, y, z, out);
      } else for (let y = low; y < ny; y++) this.loosen(x, y, z, out);
    }
  }
  private loosen(x: number, y: number, z: number, out: RemovedVoxel[]) {
    if (!this.filled(x, y, z)) return;
    out.push(this.removedAt(x, y, z));
    this.empty(x, y, z);
  }
}

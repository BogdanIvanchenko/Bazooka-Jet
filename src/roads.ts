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

const NONE = -32768; // no road here
/** A square of the roads, with a number for every place in it. */
class Tile {
  /** What it looks like, once it was asked for. */
  made: { cells: Uint32Array; ny: number; lo: number; road: number; geo: THREE.BufferGeometry | null } | null = null;
  constructor(readonly size: number, readonly x0: number, readonly z0: number, readonly top = new Int16Array(size * size).fill(NONE), readonly what = new Uint16Array(size * size), readonly floor = new Int16Array(size * size)) {}
  /** The same roads at other heights. */
  copy(): Tile {
    return new Tile(this.size, this.x0, this.z0, this.top.slice(), this.what, this.floor.slice());
  }
}
/** The columns of the ground below roads: their numbers, the lowest place of the road (voxels), how deep it goes, how many voxels of it there are and how high the ground dug for it is. */
interface Bed { at: Int32Array; low: Float64Array; deep: Float64Array; full: Uint8Array; dug: Float32Array }

/** All roads of a level. */
export class RoadBed {
  /** By place: height of the top in voxels, kind and road number (kind + 8 · number), and height of the ground dug for it. */
  private readonly tiles = new Map<number, Tile>();
  private readonly size: number;
  private bed: Bed | null = null;
  private fine: Float32Array | null = null; // the ground it was laid on

  /** Voxels per metre. */
  readonly res: number;

  constructor(readonly roads: RoadDef[]) {
    this.res = Math.max(...roads.map((r) => r.res));
    this.size = chunkOf(this.res);
  }

  private tile(x: number, z: number): Tile | undefined {
    return this.tiles.get(Math.floor(x / this.size) + 64 + 128 * (Math.floor(z / this.size) + 64));
  }

  /**
   * Lays them on the ground: n × n columns with the exact heights `fine`. Digs into `h`.
   * `before`: the same roads on ground that was different in some places. Only what is on those is worked out.
   */
  lay(h: Float32Array, fine: Float32Array, hollow: (i: number) => boolean, half: number, res: number, n: number, before: RoadBed | null = null) {
    const all = this.res, V = 1 / all, kerb = Math.round(all / 8);
    const at = (x: number, z: number) => fine[Math.min(n - 1, Math.max(0, x)) + n * Math.min(n - 1, Math.max(0, z))];
    const height = (x: number, z: number) => {
      const a = ((x + 0.5) * V + half) * res - 0.5, b = ((z + 0.5) * V + half) * res - 0.5, i = Math.floor(a), j = Math.floor(b), p = a - i, q = b - j;
      return (at(i, j) * (1 - p) + at(i + 1, j) * p) * (1 - q) + (at(i, j + 1) * (1 - p) + at(i + 1, j + 1) * p) * q;
    };
    const most = Math.floor(half * all), S = this.size, column = (x: number) => Math.floor(((x + 0.5) * V + half) * res);
    const old = before?.bed && before.fine?.length === fine.length ? before : null;
    // the voxels whose middle is in each row of columns: from, to
    const from = new Int32Array(n + 1).fill(most);
    for (let x = most - 1; x >= -most; x--) from[column(x)] = x;
    for (let i = n - 1; i >= 0; i--) from[i] = Math.min(from[i], from[i + 1]);
    /** All places of the road in a column of the ground. */
    const each = (i: number, run: (t: Tile, o: number, x: number, z: number) => void, write: boolean) => {
      const a = i % n, b = Math.floor(i / n);
      for (let z = from[b]; z < from[b + 1]; z++) for (let x = from[a]; x < from[a + 1]; x++) {
        let t = this.tile(x, z);
        if (!t) continue;
        const o = x - t.x0 + S * (z - t.z0);
        if (t.top[o] === NONE) continue;
        if (write && old && t === old.tile(x, z)) this.tiles.set(Math.floor(x / S) + 64 + 128 * (Math.floor(z / S) + 64), (t = t.copy()));
        run(t, o, x, z);
      }
    };
    let bed: Bed;
    if (old) {
      for (const [k, t] of old.tiles) this.tiles.set(k, t);
      bed = { ...old.bed!, low: old.bed!.low.slice(), dug: old.bed!.dug.slice() };
      const was = old.fine!, other = (i: number) => {
        const a = i % n, b = Math.floor(i / n);
        for (let z = Math.max(0, b - 1); z <= Math.min(n - 1, b + 1); z++) for (let x = Math.max(0, a - 1); x <= Math.min(n - 1, a + 1); x++) if (fine[x + n * z] !== was[x + n * z]) return true;
        return false;
      };
      bed.at.forEach((i, k) => {
        if (!other(i)) return;
        let low = Infinity, same = true;
        const top = (t: Tile, o: number, y: number) => y + ((t.what[o] & 7) >= WALK ? kerb : 0);
        each(i, (t, o, x, z) => {
          const y = Math.round(height(x, z) * all);
          low = Math.min(low, y);
          if (t.top[o] !== top(t, o, y)) same = false;
        }, false);
        bed.low[k] = low;
        if (!same) each(i, (t, o, x, z) => (t.top[o] = top(t, o, Math.round(height(x, z) * all))), true);
      });
    } else {
      const cols = new Map<number, { low: number; count: number; deep: number }>();
      // how many voxels of a road have their middle in a column of the ground
      const across = Array.from({ length: n }, (_, i) => Math.ceil(((i + 1) / res - half) * all - 0.5) - Math.ceil((i / res - half) * all - 0.5)), full = (i: number) => across[i % n] * across[Math.floor(i / n)];
      this.roads.forEach((r, no) => {
        for (const [q, kind] of raster(r, all)) {
          const x = (q % W) - W / 2, z = Math.floor(q / W) - W / 2;
          if (x < -most || z < -most || x >= most || z >= most) continue;
          const i = column(x) + n * column(z);
          if (hollow(i)) continue;
          let t = this.tile(x, z);
          if (!t) {
            const a = Math.floor(x / S), b = Math.floor(z / S);
            this.tiles.set(a + 64 + 128 * (b + 64), (t = new Tile(S, a * S, b * S)));
          }
          const o = x - t.x0 + S * (z - t.z0);
          if (t.top[o] !== NONE) { // a crossing: tarmac goes first, and has no lines
            const was = t.what[o] & 7;
            if (kind >= WALK && was >= WALK) {
              if (was === KERB && kind !== KERB) t.what[o] = kind + 8 * no;
              continue;
            }
            if (kind >= WALK) continue;
            t.what[o] = (was < WALK ? TAR : kind) + 8 * no;
            t.top[o] = Math.round(height(x, z) * all);
            const c = cols.get(i)!;
            c.deep = Math.max(c.deep, r.depth);
            continue;
          }
          const y = Math.round(height(x, z) * all), c = cols.get(i);
          t.what[o] = kind + 8 * no;
          t.top[o] = y + (kind >= WALK ? kerb : 0);
          if (c) {
            c.low = Math.min(c.low, y);
            c.count++;
            c.deep = Math.max(c.deep, r.depth);
          } else cols.set(i, { low: y, count: 1, deep: r.depth });
        }
      });
      const list = [...cols];
      bed = { at: Int32Array.from(list, ([i]) => i), low: Float64Array.from(list, ([, c]) => c.low), deep: Float64Array.from(list, ([, c]) => c.deep), full: Uint8Array.from(list, ([i, c]) => Number(c.count >= full(i))), dug: new Float32Array(list.length).fill(NaN) };
    }
    bed.at.forEach((i, k) => {
      // where the road covers a column of the ground only in part, that stays just below the top of the road
      h[i] = Math.min(h[i], Math.floor((bed.low[k] * V - (bed.full[k] ? bed.deep[k] : 0.01)) * res + 1e-6) / res);
      if (h[i] === bed.dug[k]) return;
      bed.dug[k] = h[i];
      const y = Math.floor(h[i] * all + 1e-6);
      each(i, (t, o) => (t.floor[o] = y), true);
    });
    this.bed = bed;
    this.fine = fine;
  }

  /** Height of the road at a place, undamaged, or −Infinity where there is none. */
  at(x: number, z: number): number {
    const a = Math.floor(x * this.res), b = Math.floor(z * this.res), t = this.tile(a, b), y = t ? t.top[a - t.x0 + this.size * (b - t.z0)] : NONE;
    return y === NONE ? -Infinity : y / this.res;
  }

  private colour(what: number, x: number, y: number, z: number, top: number): number {
    const r = this.roads[what >> 3], k = what & 7, s = 8 / this.res, n = hash3(Math.floor(x * s) >> 2, Math.floor(y * s), Math.floor(z * s) >> 1, 5); // stones as large whatever the voxels
    if (y < top - 1) return tone(k >= WALK ? rgbOf(r.color2) : rgbOf(r.color), 0.7 + 0.1 * Math.round(n * 2));
    if (k === MARK) return hash3(x, 1, z, 6) < 0.05 ? tone(rgbOf(r.color), 1.2) : tone(rgbOf(r.mark), n < 0.4 ? 0.9 : 1);
    if (k === KERB) return tone(rgbOf(r.color2), 1.22);
    if (k >= WALK) return tone(rgbOf(r.color2), k === JOINT ? 0.74 : 0.99);
    return tone(rgbOf(r.color), 0.94 + 0.05 * Math.round(n * 2.4));
  }

  private make(t: Tile): NonNullable<Tile['made']> {
    const S = this.size, { top, what, floor, x0, z0 } = t;
    let lo = Infinity, hi = -Infinity, road = -1;
    for (let o = 0; o < top.length; o++) {
      if (top[o] === NONE) continue;
      if (road < 0) road = what[o] >> 3;
      lo = Math.min(lo, floor[o]);
      hi = Math.max(hi, top[o]);
    }
    const ny = Math.max(1, hi - lo), cells = new Uint32Array(S * S * ny);
    for (let o = 0; o < top.length; o++) {
      if (top[o] === NONE) continue;
      const x = o % S, z = Math.floor(o / S);
      for (let y = Math.max(lo, Math.min(top[o] - 1, floor[o])); y < top[o]; y++) cells[x + S * (z + S * (y - lo))] = this.colour(what[o], x0 + x, y, z0 + z, top[o]);
    }
    return { cells, ny, lo, road, geo: null };
  }

  /** `keep`: meshes are remembered, and shared by all who ask for them. */
  pieces(keep: boolean): { piece: RoadPiece; geo: THREE.BufferGeometry }[] {
    const V = 1 / this.res, S = this.size;
    return [...this.tiles.values()].map((t) => {
      const m = t.made ?? this.make(t), { cells, ny } = m, piece = new RoadPiece(cells, { nx: S, ny, nz: S, cells }, new THREE.Vector3(t.x0 * V, m.lo * V, t.z0 * V), V, { road: m.road }, null), geo = m.geo ?? piece.geometry();
      if (keep) {
        m.geo = geo;
        t.made = m;
      }
      return { piece, geo };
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
      const { pos, nor, col } = sheet, v = sheet.count, k = shade * 65535, r = LINEAR[(rgb >> 16) & 255] * k + 0.5, g = LINEAR[(rgb >> 8) & 255] * k + 0.5, b = LINEAR[rgb & 255] * k + 0.5;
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
      i = 4 * v;
      for (const end = i + 16; i < end; i += 4) {
        nor[i] = n0 * 127;
        nor[i + 1] = n1 * 127;
        nor[i + 2] = n2 * 127;
        nor[i + 3] = 0;
        col[i] = r;
        col[i + 1] = g;
        col[i + 2] = b;
        col[i + 3] = 65535;
      }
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

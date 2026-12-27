import * as THREE from 'three';
import { sampleCurve, type Pt } from './curve';
import { tone, rgbOf } from './model';
import type { PathDef } from './paths';
import { VoxelPiece } from './piece';
import type { Terrain } from './terrain';
import { hash3, type RemovedVoxel } from './voxel';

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
}
export const ROAD = { lanes: [1, 6], lane: [2, 5], depth: [0.125, 1], walk: [0, 4], points: 80, most: 60 } as const;
export const defaultRoad = (): Omit<RoadDef, 'points'> => ({ lanes: 2, lane: 3, depth: 0.25, walk: 1.5, color: '#3a3c40', color2: '#8f8d86', mark: '#e6e2d4' });
/** Width of all of it, metres. */
export const roadWidth = (r: Pick<RoadDef, 'lanes' | 'lane' | 'walk'>) => r.lanes * r.lane + 2 * r.walk;

export const ROAD_RES = 8; // voxels per metre
const V = 1 / ROAD_RES, CHUNK = 64; // voxels
const TAR = 1, MARK = 2, WALK = 3, KERB = 4;

/** What makes room for a road: the ground is levelled along it, and runs out softly beside it. */
export function roadPaths(roads: RoadDef[]): PathDef[] {
  return roads.map((r) => {
    const core = roadWidth(r) / 2 + 0.6, outer = core + 1.6;
    return { points: r.points, w: core + outer, h: 0, soft: (outer - core) / (outer + core) };
  });
}

type Raster = Map<number, number>; // place → kind
const W = 4096; // more than the voxels across any level
const key = (x: number, z: number) => x + W / 2 + W * (z + W / 2);
const rasters = new Map<string, Raster>();
/** What is where, seen from above, without its height. */
function raster(r: RoadDef): Raster {
  const k = JSON.stringify([r.points, r.lanes, r.lane, r.walk]);
  let out = rasters.get(k);
  if (out) return out;
  const line = sampleCurve(r.points, 0.5), half = (r.lanes * r.lane) / 2, all = roadWidth(r) / 2, R = all + V;
  const best = new Map<number, { d: number; s: number; u: number }>();
  let u0 = 0;
  for (let i = 1; i < line.length; i++) {
    const [ax, az] = line[i - 1], [bx, bz] = line[i], len = Math.hypot(bx - ax, bz - az);
    if (len < 1e-6) continue;
    const dx = (bx - ax) / len, dz = (bz - az) / len, lo = (p: number, q: number) => Math.floor((Math.min(p, q) - R) * ROAD_RES), hi = (p: number, q: number) => Math.ceil((Math.max(p, q) + R) * ROAD_RES);
    for (let z = lo(az, bz); z <= hi(az, bz); z++) for (let x = lo(ax, bx); x <= hi(ax, bx); x++) {
      const px = (x + 0.5) * V - ax, pz = (z + 0.5) * V - az, along = px * dx + pz * dz;
      if ((i === 1 && along < 0) || (i === line.length - 1 && along > len)) continue; // cut off straight at both ends
      const t = Math.min(len, Math.max(0, along)), d = Math.hypot(px - t * dx, pz - t * dz);
      if (d > all) continue;
      const q = key(x, z), b = best.get(q);
      if (!b || d < b.d) best.set(q, { d, s: d * Math.sign(px * dz - pz * dx || 1), u: u0 + t });
    }
    u0 += len;
  }
  out = new Map();
  const wide = V * 0.51, solid = r.lanes >= 4 && r.lanes % 2 === 0;
  for (const [q, { s, u }] of best) {
    const a = Math.abs(s);
    if (a > half) {
      out.set(q, a < half + V * 1.5 ? KERB : WALK);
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

  constructor(readonly roads: RoadDef[]) {}

  /** Lays them on the ground: n × n columns with the exact heights `fine`. Digs into `h`. */
  lay(h: Float32Array, fine: Float32Array, hollow: (i: number) => boolean, half: number, res: number, n: number) {
    const at = (x: number, z: number) => fine[Math.min(n - 1, Math.max(0, x)) + n * Math.min(n - 1, Math.max(0, z))];
    const height = (x: number, z: number) => {
      const a = ((x + 0.5) * V + half) * res - 0.5, b = ((z + 0.5) * V + half) * res - 0.5, i = Math.floor(a), j = Math.floor(b), p = a - i, q = b - j;
      return (at(i, j) * (1 - p) + at(i + 1, j) * p) * (1 - q) + (at(i, j + 1) * (1 - p) + at(i + 1, j + 1) * p) * q;
    };
    const cols = new Map<number, { low: number; count: number; deep: number }>(), full = Math.max(1, Math.round((ROAD_RES / res) ** 2)), most = Math.floor(half * ROAD_RES);
    this.roads.forEach((r, no) => {
      for (const [q, kind] of raster(r)) {
        const x = (q % W) - W / 2, z = Math.floor(q / W) - W / 2;
        if (x < -most || z < -most || x >= most || z >= most) continue;
        const i = Math.floor(((x + 0.5) * V + half) * res) + n * Math.floor(((z + 0.5) * V + half) * res);
        if (hollow(i)) continue;
        const old = this.what.get(q);
        if (old !== undefined) { // a crossing: tarmac goes first, and has no lines
          const o = old & 7;
          if (kind >= WALK && o >= WALK) {
            if (o === KERB && kind === WALK) this.what.set(q, kind + 8 * no);
            continue;
          }
          if (kind >= WALK) continue;
          this.what.set(q, (o < WALK ? TAR : kind) + 8 * no);
          this.top.set(q, Math.round(height(x, z) * ROAD_RES));
          const c = cols.get(i)!;
          c.deep = Math.max(c.deep, r.depth);
          continue;
        }
        const y = Math.round(height(x, z) * ROAD_RES), c = cols.get(i);
        this.what.set(q, kind + 8 * no);
        this.top.set(q, y + Number(kind >= WALK));
        if (c) {
          c.low = Math.min(c.low, y);
          c.count++;
          c.deep = Math.max(c.deep, r.depth);
        } else cols.set(i, { low: y, count: 1, deep: r.depth });
      }
    });
    // where the road covers a column of the ground only in part, that stays just below the top of the road
    for (const [i, c] of cols) h[i] = Math.min(h[i], Math.floor((c.low * V - (c.count >= full ? c.deep : 0.01)) * res + 1e-6) / res);
    for (const q of this.top.keys()) {
      const x = (q % W) - W / 2, z = Math.floor(q / W) - W / 2;
      this.floor.set(q, h[Math.floor(((x + 0.5) * V + half) * res) + n * Math.floor(((z + 0.5) * V + half) * res)] * ROAD_RES);
    }
  }

  /** Height of the road at a place, undamaged, or −Infinity where there is none. */
  at(x: number, z: number): number {
    const y = this.top.get(key(Math.floor(x * ROAD_RES), Math.floor(z * ROAD_RES)));
    return y === undefined ? -Infinity : y * V;
  }

  private colour(what: number, x: number, y: number, z: number, top: number): number {
    const r = this.roads[what >> 3], k = what & 7, n = hash3(x >> 2, y, z >> 1, 5);
    if (y < top - 1) return tone(k >= WALK ? rgbOf(r.color2) : rgbOf(r.color), 0.7 + 0.1 * Math.round(n * 2));
    if (k === MARK) return hash3(x, 1, z, 6) < 0.05 ? tone(rgbOf(r.color), 1.2) : tone(rgbOf(r.mark), n < 0.4 ? 0.9 : 1);
    if (k === KERB) return tone(rgbOf(r.color2), 1.22);
    if (k === WALK) return tone(rgbOf(r.color2), x % 8 === 0 || z % 8 === 0 ? 0.78 : 0.94 + 0.05 * Math.round(hash3(x >> 3, 2, z >> 3, 7) * 2));
    return tone(rgbOf(r.color), 0.94 + 0.05 * Math.round(n * 2.4));
  }

  pieces(): RoadPiece[] {
    const chunks = new Map<number, number[]>();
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

/** 8 × 8 m of the roads. */
export class RoadPiece extends VoxelPiece {
  protected whole = true;

  /** Sides of the same colour next to each other are drawn as one. */
  geometry(): THREE.BufferGeometry {
    const { nx, ny, nz } = this, s = V, pos: number[] = [], nor: number[] = [], col: number[] = [], ind: number[] = [], c = new THREE.Color();
    const quad = (p: number[], n: [number, number, number], rgb: number, shade: number) => {
      const v = pos.length / 3;
      c.setHex(rgb);
      for (let i = 0; i < 12; i += 3) {
        pos.push(p[i] * s, p[i + 1] * s, p[i + 2] * s);
        nor.push(...n);
        col.push(c.r * shade, c.g * shade, c.b * shade);
      }
      ind.push(v, v + 1, v + 2, v, v + 2, v + 3);
    };
    for (let y = 0; y < ny; y++) for (let z = 0; z < nz; z++) for (let x = 0; x < nx; ) {
      if (!this.filled(x, y, z) || this.solid(x, y + 1, z)) {
        x++;
        continue;
      }
      const from = x, rgb = this.colorAt(x, y, z);
      while (x < nx && this.filled(x, y, z) && !this.solid(x, y + 1, z) && this.colorAt(x, y, z) === rgb) x++;
      quad([from, y + 1, z + 1, x, y + 1, z + 1, x, y + 1, z, from, y + 1, z], [0, 1, 0], rgb, 1);
    }
    for (let y = 0; y < ny; y++) for (const d of [-1, 1]) {
      for (let z = 0; z < nz; z++) for (let x = 0; x < nx; ) {
        const open = (i: number) => this.filled(i, y, z) && !this.solid(i, y, z + d);
        if (!open(x)) {
          x++;
          continue;
        }
        const from = x, rgb = this.colorAt(x, y, z), f = z + Number(d > 0);
        while (x < nx && open(x) && this.colorAt(x, y, z) === rgb) x++;
        quad(d > 0 ? [from, y, f, x, y, f, x, y + 1, f, from, y + 1, f] : [x, y, f, from, y, f, from, y + 1, f, x, y + 1, f], [0, 0, d], rgb, 0.9);
      }
      for (let x = 0; x < nx; x++) for (let z = 0; z < nz; ) {
        const open = (i: number) => this.filled(x, y, i) && !this.solid(x + d, y, i);
        if (!open(z)) {
          z++;
          continue;
        }
        const from = z, rgb = this.colorAt(x, y, z), f = x + Number(d > 0);
        while (z < nz && open(z) && this.colorAt(x, y, z) === rgb) z++;
        quad(d > 0 ? [f, y, z, f, y, from, f, y + 1, from, f, y + 1, z] : [f, y, from, f, y, z, f, y + 1, z, f, y + 1, from], [d, 0, 0], rgb, 0.9);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    geo.setIndex(ind);
    geo.computeBoundingSphere();
    return geo;
  }

  /** Every column lies on the ground below it. */
  settle(terrain: Terrain, out: RemovedVoxel[]) {
    this.shaken = false;
    const { nx, ny, nz, cells, origin: o } = this, p = new THREE.Vector3();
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

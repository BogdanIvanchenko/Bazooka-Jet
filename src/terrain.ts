import * as THREE from 'three';
import type { AreaDef, TerrainDef } from './leveldata';
import { decodeAir, decodeCalm } from './bake';
import { addBridges } from './bridges';
import { addGap, fillGap, holeGaps, openColumn, roundLimit, sameGaps, type Gaps, type RoundDef } from './caves';
import { cutaway } from './cutaway';
import { GROUNDS, STONES, layGround, layTurf, stoneAt } from './ground';
import { PAINT, paintColor, paintNoise, paintUniforms, type TextureDef } from './paint';
import { hash3, type RemovedVoxel } from './voxel';
import { layPaths } from './paths';
import { RoadBed, roadPaths } from './roads';
import { softness } from './config';
import { bounced } from './light';
import { COAT, noCoat, type Coat } from './coat';
import { GROUND_MAX, GROUND_MIN, Sculpt, brushWeight, type Brush } from './sculpt';

/**
 * Ground this far below the baseline and deeper can't be shot away; only the editor digs there. It also looks like
 * rock, except where an area has a texture of its own. Metres.
 */
export const ROCK_DEPTH = 1.5;
const ROCK = { ...GROUNDS.Rocks, seed: 0 };
const NO_SKIN = 1e6;
const CARVE_NEAR = 3; // this close to a tunnel, blasts cut out pockets instead of making the ground sink, metres
const DEEP_BLAST = ROCK_DEPTH + 0.1; // a blast with more ground than this above it went off in a hole someone drilled, not in a pit
const DIG_SQUASH = 0.5; // craters are this much flatter than the blast that made them

/** Which cells an area covers, and how much of its height each one gets (0–1). */
export interface Mask {
  x0: number;
  z0: number;
  w: number;
  d: number;
  f: Float32Array;
}

/**
 * The ground: a square grid of columns, `res` per metre. Every area adds its
 * height to the columns inside its outline, so areas can be stacked. The sculpted
 * heights come on top and the sum is rounded to whole voxels. Without either it is
 * the flat floor at y = 0.
 *
 * Paths form the ground after that, and bridges add ground in the air on top of all.
 *
 * Holes and bridges make columns hollow: `h` is always the topmost surface, and `caves` lists the
 * closed gaps below it. Nothing floats: ground that a hole cuts off completely is gone.
 */
export class Terrain {
  readonly half: number;
  readonly cell: number;
  readonly n: number;
  /** Fire digs down to this height, a whole number of voxels. Jumps reach out of such holes, see holeDepth(). */
  readonly hard: number;
  readonly h: Float32Array;
  flat: boolean;
  /** Painted colour of every column (RGB, and how much of it), if there is any. */
  paint: Uint8Array<ArrayBuffer> | null = null;
  /** How much of that comes from the textures of areas, if any have one. */
  own: Uint8Array<ArrayBuffer> | null = null;
  /** Grass on the ground, see layTurf(), and for every column the height of the ground there or beside it, whatever is lower, and that under a bridge. */
  turf: { paint: Uint8Array<ArrayBuffer>; tops: Uint16Array<ArrayBuffer> } | null = null;
  private readonly caves = new Map<number, Gaps>();
  /** If a bridge has a texture, four numbers for every column: `own` (0–1), its colour (0xrrggbb), and from what height up it has it. */
  skin: Float32Array<ArrayBuffer> | null = null;
  /** Columns with a bridge over them. */
  private readonly bridged = new Set<number>();
  /** Works out the height of one column again, as long as nothing but the sculpting changed; NaN if there is a baked bridge. */
  private laid = new Float32Array(0); // before paths and bridges, not rounded
  private plain = new Float32Array(0); // without sculpting
  private before: Terrain | null = null; // until grow()
  private overAir: number[] = []; // columns with baked bridges
  private relay: ((i: number) => number) | null = null;
  /** Where something else forms the ground after the sculpting: x from–to, z from–to. */
  private busy: number[][] = [];
  /** The roads on it. The ground is dug out for them. */
  road: RoadBed | null = null;
  /** Damage, once there is any. */
  private damage: {
    base: Float32Array;
    floor: Float32Array;
    loss: Int32Array;
    caves: Map<number, Gaps>; // before the damage
    near: Uint8Array | null; // columns where blasts cut out pockets …
    cuts: Map<number, Gaps>; // … and what they took
  } | null = null;
  /** Voxels of cut-off ground on their way down, for whoever draws them. */
  readonly fallen: RemovedVoxel[] = [];
  /** Paint on it, if there is any: gives debris its colour. */
  coat: Coat | null = null;
  private readonly suspects = new Set<number>(); // columns damaged since the last collapse()
  private keep: Uint8Array | null = null; // how many standing objects hold each cell

  /** `exact` leaves the heights unrounded. `before`: the same ground when only the sculpting outside of `rect` was as it is now. */
  constructor(arena: number, readonly def: Pick<TerrainDef, 'res' | 'areas'> & Partial<TerrainDef>, sculpt: Sculpt | null, exact = false, before?: { from: Terrain; rect: number[] }) {
    this.half = arena / 2;
    this.cell = 1 / def.res;
    this.hard = Math.ceil(-ROCK_DEPTH * def.res) / def.res;
    this.n = Math.ceil(arena * def.res - 1e-6);
    this.h = new Float32Array(this.n * this.n);
    const layer = def.ground ? layGround(def.ground, this.half, def.res, this.n) : null;
    if (layer) this.paint = layer.paint;
    const old = before && before.from.laid.length === this.h.length ? before.from : null;
    if (old) { // areas and paths are the same
      this.before = old;
      this.paint = old.paint;
      this.own = old.own;
    } else for (const a of def.areas) {
      if (!a.h && !a.tex) continue;
      const m = this.mask(a);
      if (a.tex) this.layPaint(a.tex, m);
      if (!a.h) continue;
      for (let z = 0; z < m.d; z++)
        for (let x = 0; x < m.w; x++) this.h[m.x0 + x + this.n * (m.z0 + z)] += a.h * m.f[x + m.w * z];
    }
    const limit = (v: number) => Math.min(GROUND_MAX, Math.max(GROUND_MIN, v));
    const c = this.cell, extra = sculpt;
    // sculpting has its own grid: on another one it can't quite undo cliffs and relief, so ground made flat is looked up
    const coarse = extra && def.res !== Sculpt.RES && def.areas.length ? Terrain.areaHeights(def.areas) : null;
    const calm = def.calm && layer ? decodeCalm(def.calm) : null, air = decodeAir(def.air ?? ''), all = new Map<number, Gaps>();
    // the edges of baked bridges are cliffs: no in-betweens there
    const sharp = new Set<number>(), N = Sculpt.ARENA * Sculpt.RES;
    for (const i of air.keys()) for (const o of [0, 1, -1, N, -N, N + 1, N - 1, 1 - N, -1 - N]) sharp.add(i + o);
    const round = (v: number) => (exact ? v : Math.round(v * def.res) / def.res), fine = old ? old.laid : new Float32Array(this.h.length), plain = old ? old.plain : this.h.slice();
    this.laid = fine;
    this.plain = plain;
    let at = 0, near = false;
    const height = (i: number) => {
      let v = limit(plain[i]);
      const x = ((i % this.n) + 0.5) * c - this.half, z = (Math.floor(i / this.n) + 0.5) * c - this.half;
      at = sharp.size ? Sculpt.near(x, z) : 0;
      near = sharp.has(at);
      if (extra && !extra.empty) v = coarse && extra.flatAt(x, z, coarse) ? 0 : limit(v + (near ? extra.get(at) : extra.at(x, z)));
      if (layer) v = limit(v + layer.rise[i] * (calm ? 1 - (near ? calm.get(at) : calm.at(x, z)) : 1));
      return v;
    };
    this.relay = (i) => {
      const v = height(i);
      return near && air.has(at) ? NaN : v;
    };
    if (old) {
      const [x0, x1, z0, z1] = before!.rect.map((v) => this.clampIndex(v));
      for (let z = z0; z <= z1; z++) for (let i = x0 + this.n * z; i <= x1 + this.n * z; i++) fine[i] = height(i);
      const { h } = this, { res } = def;
      for (let i = 0; i < fine.length; i++) h[i] = Math.round(fine[i] * res) / res;
      this.overAir = old.overAir;
      for (const i of this.overAir) {
        height(i);
        all.set(i, air.get(at)!.slice());
      }
    } else
    for (let i = 0; i < this.h.length; i++) {
      const v = height(i);
      this.h[i] = round(v);
      fine[i] = v;
      if (!near || !air.has(at)) continue;
      this.overAir.push(i);
      all.set(i, air.get(at)!.slice());
    }
    if (def.paths?.length || def.roads?.length) {
      const paths = [...(def.paths ?? []), ...roadPaths(def.roads ?? [])], fine = this.laid.slice(), masks = layPaths(paths, fine, all, this.half, def.res, this.n, limit);
      if (!old) paths.forEach((p, i) => p.tex && this.layPaint({ ...p.tex, relief: 0 }, masks[i]));
      for (const m of masks) m.f.forEach((f, o) => {
        const i = m.x0 + (o % m.w) + this.n * (m.z0 + Math.floor(o / m.w));
        if (f) this.h[i] = round(fine[i]);
      });
      if (def.roads?.length) (this.road = new RoadBed(def.roads)).lay(this.h, fine, (i) => all.has(i), this.half, def.res, this.n, old?.road);
    }
    const keepOff = (a: number[], b: number[], r: number, bend = 0.3) => {
      const e = r + 1 + bend * Math.hypot(b[0] - a[0], b[1] - a[1]);
      this.busy.push([Math.min(a[0], b[0]) - e, Math.max(a[0], b[0]) + e, Math.min(a[1], b[1]) - e, Math.max(a[1], b[1]) + e]);
    };
    for (const p of [...(def.paths ?? []), ...roadPaths(def.roads ?? [])]) p.points.forEach((q, i) => keepOff(p.points[Math.max(0, i - 1)], q, p.w));
    for (const p of def.holes ?? []) p.points.forEach((q, i) => keepOff([p.points[Math.max(0, i - 1)][0], p.points[Math.max(0, i - 1)][2]], [q[0], q[2]], p.r * 1.5));
    for (const b of def.bridges ?? []) keepOff([b.a[0], b.a[2]], [b.b[0], b.b[2]], b.w * 1.6, 0);
    for (const r of def.rounds ?? []) keepOff([r[0], r[2]], [r[0], r[2]], r[3]);
    this.flat = !this.h.some((v) => v);
    for (const [i, g] of all) {
      // whole voxels, of which some stay above every gap that has ground above it
      const out: Gaps = [];
      for (let k = 0; k < g.length; k += 2) {
        const over = k + 2 < g.length ? g[k + 2] : this.h[i], thick = over - g[k + 1], from = Math.round(g[k] * def.res) / def.res;
        const to = thick <= 0 ? Math.round(g[k + 1] * def.res) / def.res : Math.min(Math.floor(g[k + 1] * def.res + 0.002) / def.res, Math.round(over * def.res) / def.res - (thick > 0.6 * c ? 2 : 1) * c);
        addGap(out, from, to);
      }
      if (out.length) all.set(i, out);
      else all.delete(i);
    }
    if (!def.holes?.length && !def.bridges?.length && !all.size) return;
    this.skin = null;
    addBridges(def.bridges ?? [], this.h, this.half, def.res, this.n, limit, all, def.bridges?.some((b) => b.tex) ? (d, i, from) => this.laySkin(d.tex, i, from) : undefined);
    if (def.bridges?.length || all.size) this.flat = false;
    for (const i of all.keys()) this.bridged.add(i);
    for (const [i, gaps] of holeGaps(def.holes ?? [], this.half, def.res, this.n, this.h)) {
      const g = all.get(i);
      if (g) for (let k = 0; k < gaps.length; k += 2) addGap(g, gaps[k], gaps[k + 1]);
      else all.set(i, gaps);
    }
    for (const [i, gaps] of all) this.setColumn(i, this.h[i], gaps);
    if (def.rounds?.length) this.round(def.rounds);
    this.dropLoose([...this.caves.keys()]);
    this.suspects.clear();
  }

  /** The same ground, which stays as it is when resculpt() changes this one. */
  frozen(): Terrain {
    return Object.assign(Object.create(Terrain.prototype) as Terrain, this, { h: this.h.slice() });
  }

  /**
   * Brings a rectangle in line with the sculpting, much faster than making all of the ground again.
   * Returns the columns it covers, or null (and changes nothing) where a tunnel, bridge or path is in the way.
   */
  resculpt([ax, bx, az, bz]: number[]): [number, number, number, number] | null {
    if (!this.relay || this.damage || this.busy.some((b) => b[0] < bx && b[1] > ax && b[2] < bz && b[3] > az)) return null;
    const { n, h } = this, x0 = this.clampIndex(ax), x1 = this.clampIndex(bx), z0 = this.clampIndex(az), z1 = this.clampIndex(bz), w = x1 - x0 + 1;
    const now = new Float32Array(w * (z1 - z0 + 1)), { res } = this.def;
    for (let z = z0, o = 0; z <= z1; z++)
      for (let x = x0; x <= x1; x++, o++) {
        const i = x + n * z;
        if (this.caves.size && this.caves.has(i)) return null;
        now[o] = this.relay(i);
        if (Number.isNaN(now[o])) return null;
      }
    for (let z = z0; z <= z1; z++) this.laid.set(now.subarray(w * (z - z0), w * (z - z0 + 1)), x0 + n * z);
    for (let o = 0; o < now.length; o++) now[o] = Math.round(now[o] * res) / res;
    for (let z = z0; z <= z1; z++) h.set(now.subarray(w * (z - z0), w * (z - z0 + 1)), x0 + n * z);
    if (this.flat && now.some((v) => v)) this.flat = false;
    if (this.turf) this.edges(this.turf.tops, Math.max(0, x0 - 1), Math.min(n - 1, x1 + 1), Math.max(0, z0 - 1), Math.min(n - 1, z1 + 1));
    return [x0, x1, z0, z1];
  }

  /** Heights for `turf.tops`, but not those under bridges. */
  private edges(tops: Uint16Array, x0: number, x1: number, z0: number, z1: number) {
    const { h, n } = this, { res } = this.def, low = 2 * GROUND_MIN * res, half = Array.from({ length: (2 * GROUND_MAX * res) - low }, (_, i) => THREE.DataUtils.toHalfFloat((i + low) / res));
    for (let z = z0; z <= z1; z++)
      for (let x = x0, i = x0 + n * z; x <= x1; x++, i++) {
        // so that it also grows down the sides of steps
        const v = Math.min(h[i], x ? h[i - 1] : 99, x < n - 1 ? h[i + 1] : 99, z ? h[i - n] : 99, z < n - 1 ? h[i + n] : 99);
        tops[2 * i] = half[Math.round(v * res) - low];
      }
  }

  /** Lets grass grow on the ground as it is now. */
  grow() {
    const g = this.def.ground;
    if (!g?.turf) return;
    const { n, h, before } = this, none = THREE.DataUtils.toHalfFloat(-1000), old = before?.turf && before.h.length === h.length ? before : null;
    this.before = null;
    const tops = old ? old.turf!.tops : new Uint16Array(h.length * 2).fill(none);
    if (old) { // only what is different
      let x0 = n, x1 = -1, z0 = n, z1 = -1;
      for (let z = 0, i = 0; z < n; z++) for (let x = 0; x < n; x++, i++) if (h[i] !== old.h[i]) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (z < z0) z0 = z;
        z1 = z;
      }
      if (x1 >= 0) this.edges(tops, Math.max(0, x0 - 1), Math.min(n - 1, x1 + 1), Math.max(0, z0 - 1), Math.min(n - 1, z1 + 1));
      for (const i of old.bridged) tops[2 * i + 1] = none;
    } else this.edges(tops, 0, n - 1, 0, n - 1);
    for (const i of this.bridged) {
      const c = this.caves.get(i);
      if (c) tops[2 * i + 1] = THREE.DataUtils.toHalfFloat(c[c.length - 2]);
    }
    this.turf = { paint: old ? old.turf!.paint : layTurf(g, this.half, this.def.res, n), tops };
  }

  /** Colour of the grass or buried stone in a voxel at height y, or -1. The shader of the ground does the same. */
  private turfAt(i: number, y: number): number {
    const g = this.def.ground, t = this.turf;
    if (g?.stoneDeep && y < -g.stoneDeep && !(this.own && this.own[i] > 127)) return stoneAt(g, ((i % this.n) + 0.5) * this.cell - this.half, y, (Math.floor(i / this.n) + 0.5) * this.cell - this.half, this.cell);
    if (!g || !t || !t.paint[4 * i + 3] || y < -Math.max(g.turf, 0.6 * this.cell) || (this.own && this.own[i] > 127)) return -1;
    const thick = Math.max(g.turf, 0.6 * this.cell);
    const [deep, under] = [0, 1].map((k) => THREE.DataUtils.fromHalfFloat(t.tops[2 * i + k]) - y);
    if (deep >= thick && !(under > 0 && under < thick)) return -1;
    if (g.turfTop - g.turfFade * (1 - t.paint[4 * i + 3] / 255) ** 2 - y < 0.1 * g.turfFade) return -1;
    return (t.paint[4 * i] << 16) | (t.paint[4 * i + 1] << 8) | t.paint[4 * i + 2];
  }

  /**
   * Evens out the ground in space, for the edges of holes: a voxel stays (or appears) if more than
   * half of the voxels around it are ground. How far around depends on all the spots
   * there together, so strokes blend. Works in tiles, all of them on the ground as it was.
   */
  private round(spots: RoundDef[]) {
    const { n, cell: c, half } = this, size = Math.max(16, Math.round(8 / c));
    const tiles = new Map<number, RoundDef[]>(), across = Math.ceil(n / size);
    for (const s of spots) {
      const at = (v: number) => Math.floor(this.clampIndex(v) / size);
      for (let tz = at(s[2] - s[3]); tz <= at(s[2] + s[3]); tz++)
        for (let tx = at(s[0] - s[3]); tx <= at(s[0] + s[3]); tx++) {
          const k = tx + across * tz, list = tiles.get(k);
          if (list) list.push(s);
          else tiles.set(k, [s]);
        }
    }
    const done: [number, number, Gaps | null][] = [];
    for (const [k, list] of tiles) {
      const x0 = (k % across) * size, z0 = Math.floor(k / across) * size;
      const w = Math.min(size, n - x0), d = Math.min(size, n - z0);
      const y0 = Math.floor(Math.min(...list.map((s) => s[1] - s[3])) / c), t = Math.ceil(Math.max(...list.map((s) => s[1] + s[3])) / c) - y0;
      // how far around each voxel to look, in voxels
      const reach = new Float32Array(w * d * t);
      let pad = 0;
      for (const [sx, sy, sz, r, softness, amount] of list) {
        const b: Brush = { mode: 'smooth', radius: r, softness };
        const lo = (v: number, from: number) => Math.max(0, Math.floor((v - r) / c) - from), hi = (v: number, from: number, m: number) => Math.min(m - 1, Math.ceil((v + r) / c) - from);
        for (let z = lo(sz + half, z0); z <= hi(sz + half, z0, d); z++)
          for (let x = lo(sx + half, x0); x <= hi(sx + half, x0, w); x++) {
            const flat = Math.hypot((x0 + x + 0.5) * c - half - sx, (z0 + z + 0.5) * c - half - sz);
            if (flat >= r) continue;
            for (let y = lo(sy, y0); y <= hi(sy, y0, t); y++) {
              const most = roundLimit(r) / c, i = x + w * (z + d * y);
              const v = (amount / c) * brushWeight(b, Math.hypot(flat, (y0 + y + 0.5) * c - sy));
              if (!v) continue;
              if (reach[i] < most) reach[i] = most - (most - reach[i]) * (1 - v / most);
              if (reach[i] > pad) pad = reach[i];
            }
          }
      }
      pad = Math.ceil(pad);
      if (!pad) continue;
      // running sums of the ground in the tile and around it
      const W = w + 2 * pad + 1, D = d + 2 * pad + 1, H = t + 2 * pad + 1, sum = new Int32Array(W * D * H);
      for (let z = 1; z < D; z++)
        for (let x = 1; x < W; x++) {
          const i = Math.min(n - 1, Math.max(0, x0 + x - 1 - pad)) + n * Math.min(n - 1, Math.max(0, z0 + z - 1 - pad));
          const h = this.h[i], g = this.caves.get(i), o = x + W * z, layer = W * D;
          let column = 0; // of this column alone
          for (let y = 1; y < H; y++) {
            if (this.solidIn(h, g, (y0 + y - 0.5 - pad) * c)) column++;
            const q = o + layer * y;
            sum[q] = column + sum[q - 1] + sum[q - W] - sum[q - W - 1];
          }
        }
      const part = (x: number, y: number, z: number, m: number, l: number, k: number) => {
        const ax = x + pad - m, bx = x + pad + m + 1, az = (z + pad - k) * W, bz = (z + pad + k + 1) * W, ay = (y + pad - l) * W * D, by = (y + pad + l + 1) * W * D;
        return (sum[bx + bz + by] - sum[ax + bz + by] - sum[bx + az + by] + sum[ax + az + by] - sum[bx + bz + ay] + sum[ax + bz + ay] + sum[bx + az + ay] - sum[ax + az + ay]) / ((2 * m + 1) * (2 * l + 1) * (2 * k + 1));
      };
      // three crossed boxes are nearly a ball
      const share = (x: number, y: number, z: number, m: number) => {
        const k = Math.round(m * 0.65);
        return (part(x, y, z, m, k, k) + part(x, y, z, k, m, k) + part(x, y, z, k, k, m)) / 3;
      };
      for (let z = 0; z < d; z++)
        for (let x = 0; x < w; x++) {
          const i = x0 + x + n * (z0 + z), g = this.caves.get(i);
          let top = this.h[i], gaps: Gaps | null = null; // copies, once something changes
          for (let y = 0; y < t; y++) {
            const v = reach[x + w * (z + d * y)];
            if (v < 0.5) continue;
            const m = Math.floor(v), f = v - m, mid = (y0 + y + 0.5) * c, was = this.solidIn(this.h[i], g, mid);
            const v1 = share(x, y, z, m) * (1 - f) + (f ? share(x, y, z, m + 1) * f : 0), now = v1 > 0.5;
            if (now === was || Math.abs(v1 - 0.5) < 0.035) continue; // slopes keep their steps
            gaps ??= g ? g.slice() : [];
            const from = (y0 + y) * c, to = from + c;
            if (!now) addGap(gaps, from, to);
            else {
              if (from >= top) {
                if (from > top) addGap(gaps, top, from);
                top = to;
              } else gaps = fillGap(gaps, from, to);
            }
          }
          if (gaps) done.push([i, top, gaps]);
        }
    }
    for (const [i, top, gaps] of done) {
      this.h[i] = top;
      this.setColumn(i, top, gaps!);
      this.flat = false;
    }
  }

  private static patterns = new Map<string, Float32Array>();
  private static lastAreas: { key: string; h: Float32Array } | null = null;

  /** Heights the areas alone give, on the grid of the sculpting. */
  static areaHeights(areas: AreaDef[]): Float32Array {
    const key = JSON.stringify(areas);
    if (Terrain.lastAreas?.key !== key) Terrain.lastAreas = { key, h: new Terrain(Sculpt.ARENA, { res: Sculpt.RES, areas }, null, true).h };
    return Terrain.lastAreas.h;
  }

  /** Gives a column of a bridge its colour, but not the ground under it. */
  private laySkin(t: TextureDef | undefined, i: number, from: number) {
    const { n, cell: c } = this;
    if (!this.skin) {
      this.skin = new Float32Array(4 * n * n);
      for (let k = 0; k < n * n; k++) {
        this.skin[4 * k] = this.own ? this.own[k] / 255 : 0;
        this.skin[4 * k + 2] = NO_SKIN;
      }
    }
    this.skin[4 * i + 2] = t ? from : NO_SKIN;
    if (!t) return;
    const rgb = paintColor(t, paintNoise(t, ((i % n) + 0.5) * c - this.half, 0, (Math.floor(i / n) + 0.5) * c - this.half, { x: c, y: c, z: c }));
    const p = this.paint, under = p && p[4 * i + 3] > 127 ? [p[4 * i], p[4 * i + 1], p[4 * i + 2]] : [74, 77, 83];
    this.skin[4 * i + 1] = under.reduce((sum, u, k) => sum * 256 + Math.round(u + (((rgb >> (16 - 8 * k)) & 255) - u) * t.blend), 0);
  }

  /** Lays a texture on the ground: its colours, and its relief. Fades out in single voxels where the area does. */
  private layPaint(t: TextureDef, m: Mask) {
    const n = this.n, c = this.cell, cell = { x: c, y: c, z: c };
    const key = [this.half, this.def.res, m.x0, m.z0, m.w, m.d, t.size, t.grain, t.seed].join('/');
    let noise = Terrain.patterns.get(key);
    if (!noise) {
      if (Terrain.patterns.size > 60) Terrain.patterns.clear();
      Terrain.patterns.set(key, (noise = new Float32Array(m.w * m.d)));
      for (let z = 0; z < m.d; z++) for (let x = 0; x < m.w; x++) noise[x + m.w * z] = paintNoise(t, (m.x0 + x + 0.5) * c - this.half, 0, (m.z0 + z + 0.5) * c - this.half, cell);
    }
    if (!this.own) this.paint = this.paint ? this.paint.slice() : new Uint8Array(n * n * 4); // the material's is shared
    this.own ??= new Uint8Array(n * n);
    for (let z = 0; z < m.d; z++)
      for (let x = 0; x < m.w; x++) {
        const f = m.f[x + m.w * z], v = noise[x + m.w * z], i = m.x0 + x + n * (m.z0 + z);
        if (!f) continue;
        this.h[i] += (v - 0.5) * t.relief * f;
        const k = t.blend * Math.min(1, Math.max(0, f * 2.2 - hash3(m.x0 + x, 3, m.z0 + z, t.seed)));
        if (k <= 0) continue;
        const rgb = paintColor(t, v), p = this.paint!, old = p[4 * i + 3] / 255, now = k + old * (1 - k);
        const mix = (o: number, v: number) => Math.round((v * k + p[4 * i + o] * old * (1 - k)) / now);
        p[4 * i] = mix(0, rgb >> 16);
        p[4 * i + 1] = mix(1, (rgb >> 8) & 255);
        p[4 * i + 2] = mix(2, rgb & 255);
        p[4 * i + 3] = Math.round(now * 255);
        this.own[i] = Math.max(this.own[i], Math.round(k * 255));
      }
  }

  /** Adds the heights from–to that are ground at a place. */
  runs(x: number, z: number, out: number[]) {
    const i = this.cellAt(x, z), c = i < 0 ? undefined : this.caves.get(i);
    out.push(-Infinity, ...(c ?? []), i < 0 ? 0 : this.h[i]);
  }

  /** True if there are tunnels or caves. */
  get hollow(): boolean {
    return this.caves.size > 0;
  }

  /** Looks the same as another ground with the same grid? */
  same(t: Terrain): boolean {
    if (this.caves.size !== t.caves.size || this.h.some((v, i) => v !== t.h[i])) return false;
    for (const [i, c] of this.caves) if (!sameGaps(c, t.caves.get(i))) return false;
    return true;
  }

  /** A column of height `top` without the gaps; true if that changed it. */
  private setColumn(i: number, top: number, gaps: Gaps): boolean {
    const { h, caves } = openColumn(top, gaps), old = this.caves.get(i);
    if (h === this.h[i] && sameGaps(caves ?? undefined, old)) return false;
    this.h[i] = h;
    this.mark(i);
    if (caves) this.caves.set(i, caves);
    else this.caves.delete(i);
    this.flat = false;
    return true;
  }

  private cellAt(x: number, z: number): number {
    const ix = this.index(x), iz = this.index(z);
    return ix < 0 || iz < 0 || ix >= this.n || iz >= this.n ? -1 : ix + this.n * iz;
  }

  /** Calls f for every column a circle touches. */
  private around(x: number, z: number, r: number, f: (i: number) => void) {
    const c = this.cell;
    for (let iz = this.clampIndex(z - r); iz <= this.clampIndex(z + r); iz++) {
      const z0 = iz * c - this.half, dz = z - Math.min(z0 + c, Math.max(z0, z));
      for (let ix = this.clampIndex(x - r); ix <= this.clampIndex(x + r); ix++) {
        const x0 = ix * c - this.half, dx = x - Math.min(x0 + c, Math.max(x0, x));
        if (dx * dx + dz * dz < r * r) f(ix + this.n * iz);
      }
    }
  }

  private solidIn(h: number, c: Gaps | undefined, y: number): boolean {
    if (y >= h) return false;
    if (c) for (let k = 0; k < c.length; k += 2) if (y >= c[k] && y < c[k + 1]) return false;
    return true;
  }

  /** Is this point inside the ground? */
  solid(p: { x: number; y: number; z: number }): boolean {
    const i = this.cellAt(p.x, p.z);
    return i < 0 ? p.y < 0 : this.solidIn(this.h[i], this.caves.get(i), p.y);
  }

  /** Ground below a point: the floor of the tunnel it is in, else the same as `at`. */
  under(x: number, z: number, y: number): number {
    const i = this.caves.size ? this.cellAt(x, z) : -1, c = this.caves.get(i);
    if (!c) return this.at(x, z);
    let top = this.h[i];
    for (let k = c.length - 2; k >= 0; k -= 2) {
      // a point that is just inside the ceiling still belongs to the tunnel
      if (y >= Math.min(c[k + 1] + 0.3, (c[k + 1] + top) / 2)) break;
      top = c[k];
    }
    return top;
  }

  /** Height of the floor an object of a level stands on. */
  floorOf(d: { x: number; z: number; y?: number }): number {
    return d.y === undefined ? this.top(d.x, d.z) : this.under(d.x, d.z, d.y + 0.5);
  }

  /** Height of the ground, or of the road on it, before any damage to that. */
  top(x: number, z: number): number {
    return Math.max(this.at(x, z), this.road?.at(x, z) ?? -Infinity);
  }
  /** Does something stand on solid ground, or on a road that still lies on it? */
  holds(x: number, y: number, z: number): boolean {
    if (this.solid({ x, y: y - 0.05, z })) return true;
    const i = this.road && this.road.at(x, z) > y - 0.2 ? this.cellAt(x, z) : -1;
    return i >= 0 && this.h[i] === (this.damage?.base[i] ?? this.h[i]);
  }

  /** Is there a tunnel or cave below this point? */
  hollowAt(x: number, z: number): boolean {
    return this.caves.has(this.cellAt(x, z));
  }

  /** Is a bridge or a rock hanging over this point, or right beside it? */
  bridgeOver(x: number, z: number): boolean {
    const c = this.cell;
    return this.bridged.size > 0 && [[0, 0], [c, 0], [-c, 0], [0, c], [0, -c]].some(([ox, oz]) => this.bridged.has(this.cellAt(x + ox, z + oz)));
  }

  /** Does a bridge stand between these two points? */
  bridgeBetween(a: THREE.Vector3, b: THREE.Vector3): boolean {
    if (!this.bridged.size) return false;
    const n = Math.ceil(a.distanceTo(b) / 0.2), p = new THREE.Vector3();
    for (let i = 0; i <= n; i++) if (this.bridged.has(this.cellAt(p.lerpVectors(a, b, i / n).x, p.z)) && this.solid(p)) return true;
    return false;
  }

  /** The same ground with the tunnels cut open from above and the hills around them sloped back, to look into them. */
  opened(): Terrain {
    if (!this.caves.size) return this;
    const t = new Terrain(this.half * 2, { res: this.def.res, areas: [] }, null);
    t.h.set(this.h);
    t.paint = this.paint;
    t.skin = this.skin;
    t.coat = this.coat;
    t.flat = false;
    // highest the ground may stay: a rim of 1 m, then rising 1 m every 2 m away from the tunnel
    const n = this.n, cap = new Float32Array(n * n).fill(Infinity);
    for (const [i, c] of this.caves) cap[i] = c[c.length - 2] + 1;
    const from = (i: number, x: number, z: number, dx: number, dz: number) => {
      if (x + dx < 0 || x + dx >= n || z + dz < 0 || z + dz >= n) return;
      cap[i] = Math.min(cap[i], cap[i + dx + n * dz] + Math.hypot(dx, dz) * this.cell * 0.5);
    };
    for (const s of [-1, 1])
      for (let k = 0; k < n * n; k++) {
        const i = s < 0 ? k : n * n - 1 - k, x = i % n, z = Math.floor(i / n);
        from(i, x, z, s, 0);
        for (const dx of [-1, 0, 1]) from(i, x, z, dx, s);
      }
    for (let i = 0; i < cap.length; i++) if (cap[i] < t.h[i]) t.h[i] = Math.round(cap[i] * this.def.res) / this.def.res;
    for (const [i, c] of this.caves) t.h[i] = c[c.length - 2];
    return t;
  }

  /** Lowest ceiling over a circle, for a body whose middle is at height y; Infinity under the open sky. */
  ceiling(x: number, z: number, r: number, y: number): number {
    let best = Infinity;
    if (this.caves.size) this.around(x, z, r, (i) => {
      const c = this.caves.get(i);
      if (c) for (let k = 0; k < c.length; k += 2) if (y >= c[k] && y < c[k + 1]) best = Math.min(best, c[k + 1]);
    });
    return best;
  }

  /** Is there ground between the heights y0 and y1 under a circle? */
  blocks(x: number, z: number, r: number, y0: number, y1: number): boolean {
    if (!this.caves.size) return this.highest(x, z, r) > y0;
    let hit = false;
    this.around(x, z, r, (i) => {
      if (hit || this.h[i] <= y0) return;
      const c = this.caves.get(i);
      let free = false;
      if (c) for (let k = 0; k < c.length; k += 2) if (c[k] <= y0 + 1e-6 && c[k + 1] >= y1 - 1e-6) free = true;
      hit = !free;
    });
    return hit;
  }

  /** Lowest tunnel floor and highest ceiling in a rectangle, or null without tunnels. */
  caveRange(minX: number, maxX: number, minZ: number, maxZ: number): [number, number] | null {
    if (!this.caves.size) return null;
    let lo = Infinity, hi = -Infinity;
    const e = 1e-4;
    for (let z = this.clampIndex(minZ + e); z <= this.clampIndex(maxZ - e); z++)
      for (let x = this.clampIndex(minX + e); x <= this.clampIndex(maxX - e); x++) {
        const c = this.caves.get(x + this.n * z);
        if (!c) continue;
        lo = Math.min(lo, c[0]);
        hi = Math.max(hi, c[c.length - 1]);
      }
    return lo < Infinity ? [lo, hi] : null;
  }

  private broke: [number, number, number, number] | null = null; // columns that changed in play
  /** The columns that changed since the meshes were last brought in line, see GroundMesh.follow(). */
  readonly changes = new Set<number>();
  private mark(i: number) {
    this.changes.add(i);
    this.suspects.add(i);
    const x = i % this.n, z = Math.floor(i / this.n), b = this.broke;
    if (!b) this.broke = [x, x, z, z];
    else this.broke = [Math.min(b[0], x), Math.max(b[1], x), Math.min(b[2], z), Math.max(b[3], z)];
  }
  /** Where the ground broke since the last call (metres: x from–to, z from–to), or null. */
  takeBroken(): number[] | null {
    const b = this.broke, at = (v: number) => v * this.cell - this.half;
    this.broke = null;
    return b && [at(b[0]), at(b[1] + 1), at(b[2]), at(b[3] + 1)];
  }

  /** After damage, once per frame: lets cut-off ground fall. */
  collapse() {
    if (this.suspects.size) this.dropLoose([...this.suspects]);
    this.suspects.clear();
  }

  /**
   * Removes ground that hangs in the air: parts above a gap that no neighbour connects to the
   * ground below. Like the damage itself, the result doesn't depend on the order of the hits.
   * Only what is in these columns or touches them can have come loose.
   */
  private dropLoose(columns: Iterable<number>) {
    const { caves, h, n } = this;
    if (!caves.size) return;
    /** Part k of a column (0 = the ground below all gaps): from, to. */
    const from = (c: Gaps, k: number) => c[2 * k - 1];
    const to = (i: number, c: Gaps | undefined, k: number) => (c && 2 * k < c.length ? c[2 * k] : h[i]);
    const near = [0, 0, 0, 0]; // neighbours of the cell given to look(), -1 outside
    const look = (i: number) => {
      const x = i % n;
      near[0] = x ? i - 1 : -1;
      near[1] = x < n - 1 ? i + 1 : -1;
      near[2] = i >= n ? i - n : -1;
      near[3] = i < n * (n - 1) ? i + n : -1;
    };
    const PARTS = 1024, held = new Map<number, boolean>(); // what is known: column * PARTS + part
    const lost = new Map<number, number[]>();
    /** Walks from part to part until one rests on the ground. */
    const check = (i: number) => {
      const own = caves.get(i);
      if (own) for (let k = 1; k <= own.length / 2; k++) {
        if (held.has(i * PARTS + k)) continue;
        const group = [i * PARTS + k], seen = new Set(group);
        let safe = false;
        for (let q = 0; q < group.length && !safe; q++) {
          const at = Math.floor(group[q] / PARTS), part = group[q] % PARTS, c = caves.get(at)!, lo = from(c, part), hi = to(at, c, part);
          safe = !!this.keep?.[at];
          look(at);
          for (const j of near) {
            if (j < 0 || safe) continue;
            const d = caves.get(j);
            if (lo < to(j, d, 0)) safe = true;
            else if (d) for (let m = 1; m <= d.length / 2; m++) {
              const key = j * PARTS + m;
              if (seen.has(key) || from(d, m) >= hi || to(j, d, m) <= lo) continue;
              if (held.get(key)) safe = true;
              seen.add(key);
              group.push(key);
            }
          }
        }
        for (const key of group) {
          held.set(key, safe);
          if (safe) continue;
          const at = Math.floor(key / PARTS), parts = lost.get(at);
          if (parts) parts.push(key % PARTS);
          else lost.set(at, [key % PARTS]);
        }
      }
    };
    for (const i of columns) {
      check(i);
      look(i);
      for (const j of [...near]) if (j >= 0) check(j);
    }
    for (const [i, parts] of lost) {
      const c = caves.get(i)!, gaps = c.slice();
      for (const k of parts) {
        const a = from(c, k), b = to(i, c, k);
        addGap(gaps, a, b);
        if (!this.damage) continue;
        let cuts = this.damage.cuts.get(i);
        if (!cuts) this.damage.cuts.set(i, (cuts = []));
        addGap(cuts, a, b);
        this.crumbs(i, this.fallen, (y) => y > a && y < b);
      }
      this.setColumn(i, h[i], gaps);
    }
  }

  /** What the ground is like to walk on, at height y of its surface. */
  feel(x: number, z: number, y: number): 'grass' | 'sand' | 'snow' | 'rock' | 'hard' {
    const i = this.cellAt(x, z);
    if (i < 0) return 'hard';
    y -= this.cell / 2;
    const skin = this.skin && y > this.skin[4 * i + 2] ? this.skin[4 * i + 1] : -1, coated = this.coat?.colorAt(x, y, z) ?? -1, p = this.paint;
    let c = coated >= 0 ? coated : skin;
    if (c < 0 && y < -ROCK_DEPTH - 0.001 && !(this.own && this.own[i] > 127)) return 'rock';
    if (c < 0) c = this.turfAt(i, y);
    if (c < 0 && p && p[4 * i + 3] > 127) c = (p[4 * i] << 16) | (p[4 * i + 1] << 8) | p[4 * i + 2];
    if (c < 0) return 'hard'; // the metal floor
    // by its colour, as that is all there is: green and brown are grass and soil, grey is rock, and what is light is snow, or sand if it is yellowish
    const [R, G, B] = [c >> 16, (c >> 8) & 255, c & 255], most = Math.max(R, G, B);
    if (G > R * 1.04 && G > B * 1.15) return 'grass';
    if (most - Math.min(R, G, B) < 0.17 * most && most < 175) return 'rock';
    const light = 0.3 * R + 0.59 * G + 0.11 * B;
    if (light > 138) return B >= R ? 'snow' : 'sand';
    return light > 115 && G > 0.72 * R && B < 0.85 * G ? 'sand' : 'grass'; // wet or dark sand: soil is darker, and that of Mars is redder
  }

  /** Loose voxels for the parts of a column that `gone` picks. */
  private crumbs(i: number, out: RemovedVoxel[], gone: (y: number) => boolean, top = this.h[i], low = -Infinity) {
    const c = this.cell, x = ((i % this.n) + 0.5) * c - this.half, z = (Math.floor(i / this.n) + 0.5) * c - this.half;
    const base = this.damage?.base[i] ?? top;
    for (let y = top - c / 2; y > Math.max(low, GROUND_MIN - 1); y -= c) {
      if (!gone(y)) continue;
      const shade = 0.8 + 0.4 * Math.random();
      const skin = this.skin && y > this.skin[4 * i + 2] ? this.skin[4 * i + 1] : -1;
      const coated = this.coat?.colorAt(x, y, z) ?? -1;
      const deep = coated >= 0 ? coated : skin >= 0 ? skin : y < -ROCK_DEPTH - 0.001 && !(this.own && this.own[i] > 127) ? paintColor(ROCK, Math.random()) : this.turfAt(i, y);
      const p = this.paint, own = deep >= 0 ? [deep >> 16, (deep >> 8) & 255, deep & 255] : p && p[4 * i + 3] > 127 ? [p[4 * i], p[4 * i + 1], p[4 * i + 2]] : null;
      const [R, G, B] = own ?? (y > base - c ? [74, 77, 83] : [96, 84, 70]);
      for (let e = 0; e < 2; e++)
        out.push({
          x: x + (Math.random() - 0.5) * c, y, z: z + (Math.random() - 0.5) * c,
          color: (Math.round(R * shade) << 16) | (Math.round(G * shade) << 8) | Math.round(B * shade),
        });
    }
  }

  private index(v: number): number {
    return Math.floor((v + this.half) / this.cell);
  }
  private clampIndex(v: number): number {
    return Math.min(this.n - 1, Math.max(0, this.index(v)));
  }

  /** Ground height at a point (0 outside the arena). */
  at(x: number, z: number): number {
    if (this.flat) return 0;
    const ix = this.index(x), iz = this.index(z);
    return ix < 0 || iz < 0 || ix >= this.n || iz >= this.n ? 0 : this.h[ix + this.n * iz];
  }

  /** Lowest and highest ground in a rectangle. */
  range(minX: number, maxX: number, minZ: number, maxZ: number): [number, number] {
    if (this.flat) return [0, 0];
    let lo = Infinity, hi = -Infinity;
    const e = 1e-4; // a rectangle that only touches a cell doesn't cover it
    for (let z = this.clampIndex(minZ + e); z <= this.clampIndex(maxZ - e); z++)
      for (let x = this.clampIndex(minX + e); x <= this.clampIndex(maxX - e); x++) {
        const v = this.h[x + this.n * z];
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
    return [lo, hi];
  }

  /** Highest surface under a circle that is no higher than `limit` (tunnel floors count), or -Infinity. */
  highest(x: number, z: number, r: number, limit = Infinity): number {
    if (this.flat) return limit >= 0 ? 0 : -Infinity;
    let best = -Infinity;
    const c = this.cell;
    for (let iz = this.clampIndex(z - r); iz <= this.clampIndex(z + r); iz++) {
      const z0 = iz * c - this.half, dz = z - Math.min(z0 + c, Math.max(z0, z));
      for (let ix = this.clampIndex(x - r); ix <= this.clampIndex(x + r); ix++) {
        let v = this.h[ix + this.n * iz];
        if (v > limit && this.caves.size) {
          const g = this.caves.get(ix + this.n * iz);
          if (g) for (let k = g.length - 2; k >= 0 && v > limit; k -= 2) v = g[k];
        }
        if (v <= best || v > limit) continue;
        const x0 = ix * c - this.half, dx = x - Math.min(x0 + c, Math.max(x0, x));
        if (dx * dx + dz * dz < r * r) best = v;
      }
    }
    return best;
  }

  /** Distance along a ray to the ground (top or side of a column), or Infinity. */
  raycast(o: THREE.Vector3, d: THREE.Vector3, max: number): number {
    const plane = d.y < 0 ? Math.max(0, -o.y / d.y) : Infinity; // the floor outside the grid, y = 0
    if (this.flat) return plane <= max ? plane : Infinity;
    let t0 = 0, t1 = max;
    for (const [p, v] of [[o.x, d.x], [o.z, d.z]]) {
      if (Math.abs(v) < 1e-9) {
        if (Math.abs(p) >= this.half) return plane <= max ? plane : Infinity;
        continue;
      }
      const a = (-this.half - p) / v, b = (this.half - p) / v;
      t0 = Math.max(t0, Math.min(a, b));
      t1 = Math.min(t1, Math.max(a, b));
    }
    if (t0 >= t1 || plane < t0) return plane <= max ? plane : Infinity;
    // walk the columns under the ray
    const c = this.cell;
    let x = this.clampIndex(o.x + d.x * (t0 + 1e-6)), z = this.clampIndex(o.z + d.z * (t0 + 1e-6));
    const sx = d.x > 0 ? 1 : -1, sz = d.z > 0 ? 1 : -1;
    const dx = Math.abs(d.x) < 1e-9 ? Infinity : c / Math.abs(d.x), dz = Math.abs(d.z) < 1e-9 ? Infinity : c / Math.abs(d.z);
    let nx = dx === Infinity ? Infinity : ((x + (sx > 0 ? 1 : 0)) * c - this.half - o.x) / d.x;
    let nz = dz === Infinity ? Infinity : ((z + (sz > 0 ? 1 : 0)) * c - this.half - o.z) / d.z;
    let t = t0;
    while (t < t1) {
      const h = this.h[x + this.n * z];
      const end = Math.min(nx, nz, t1);
      const gaps = this.caves.size ? this.caves.get(x + this.n * z) : undefined;
      const y = o.y + d.y * t;
      if (gaps && y < h - 1e-5) {
        let k = 0;
        while (k < gaps.length && (y < gaps[k] - 1e-5 || y > gaps[k + 1] + 1e-5)) k += 2;
        if (k === gaps.length) return t; // side of a column
        const y1 = o.y + d.y * end;
        if (d.y < 0 && y1 <= gaps[k]) return Math.max(t, (gaps[k] - o.y) / d.y); // floor of a tunnel
        if (d.y > 0 && y1 >= gaps[k + 1]) return Math.max(t, (gaps[k + 1] - o.y) / d.y); // its ceiling
      } else if (y < h - 1e-5) return t; // side of a column
      else if (d.y < 0 && o.y + d.y * end <= h) return Math.max(t, (h - o.y) / d.y); // its top
      t = end;
      if (nx < nz) {
        x += sx;
        nx += dx;
      } else {
        z += sz;
        nz += dz;
      }
      if (x < 0 || z < 0 || x >= this.n || z >= this.n) break;
    }
    return t1 < max && plane <= max ? Math.max(plane, t1) : Infinity;
  }

  // ---------- damage ----------

  /**
   * Breaks ground. Bullets (`drill`) cut out only what they reach, so they bore holes and the ground above stays up.
   * After a blast the columns over it sink by the height of what it took out, so cliffs crumble and drilled holes cave in.
   * Only close to a tunnel of the level or deep inside a hill does it cut out a pocket, else the hill above would get lower.
   *
   * Nothing below `hard` breaks. Every column only remembers the deepest crater bottom (`floor`), the total height
   * blown out of it (`loss`) and what was cut out (`cuts`), so the result doesn't depend on the order of the hits.
   */
  dig(c: THREE.Vector3, radius: number, seed: number, out?: RemovedVoxel[], drill = false): boolean {
    const n = this.n;
    const d = (this.damage ??= {
      base: this.h.slice(), floor: new Float32Array(n * n).fill(Infinity), loss: new Int32Array(n * n),
      caves: new Map(this.caves), near: this.nearCaves(), cuts: new Map(),
    });
    const least = 1.25 * this.cell, r = Math.max(radius, least); // at least one voxel deep
    // bridges have a health of their own; at a high one, few weak shots break anything
    const soft = this.bridged.size ? softness('bridge') : 1, wish = radius * soft, r2 = Math.max(wish, least);
    const holds = soft < 1 && wish < least && hash3(1, 2, 3, seed) > (wish / Math.min(radius, least)) ** 3;
    const reach = Math.max(r, r2) * 1.2;
    if (c.y + reach <= this.hard || Math.abs(c.x) > this.half + reach || Math.abs(c.z) > this.half + reach) return false;
    let changed = false;
    const inside = drill || d.base[this.clampIndex(c.x) + n * this.clampIndex(c.z)] > c.y + DEEP_BLAST;
    for (let iz = this.clampIndex(c.z - reach); iz <= this.clampIndex(c.z + reach); iz++)
      for (let ix = this.clampIndex(c.x - reach); ix <= this.clampIndex(c.x + reach); ix++) {
        const rim = 0.8 + 0.4 * hash3(ix, iz, 0, seed), lim = r * rim;
        const x = (ix + 0.5) * this.cell - this.half, z = (iz + 0.5) * this.cell - this.half;
        const i = ix + n * iz, off = (x - c.x) ** 2 + (z - c.z) ** 2, under = soft !== 1 && this.bridged.has(i) ? d.caves.get(i)?.at(-1) : undefined;
        if (under !== undefined) {
          // the bridge and the ground below it, each with its own size of hole
          const k1 = lim * lim - off, k2 = holds ? 0 : (r2 * rim) ** 2 - off, t1 = Math.sqrt(Math.max(0, k1)), t2 = Math.sqrt(Math.max(0, k2));
          const low = Math.max(this.hard, c.y - t1 * DIG_SQUASH), high = Math.min(under, c.y + t1), from = Math.max(under, c.y - t2 * DIG_SQUASH), to = c.y + t2;
          if (!(k1 > 0 && high > low) && !(k2 > 0 && to > from)) continue;
          const before = this.h[i], gaps = this.caves.get(i);
          let cuts = d.cuts.get(i);
          if (!cuts) d.cuts.set(i, (cuts = []));
          if (k1 > 0 && high > low) addGap(cuts, low, high);
          if (k2 > 0 && to > from) addGap(cuts, from, to);
          if (!this.settle(i)) continue;
          changed = true;
          if (out) this.crumbs(i, out, (y) => this.solidIn(before, gaps, y) && !this.solidIn(this.h[i], this.caves.get(i), y), before, c.y - reach);
          continue;
        }
        const k = lim * lim - off;
        if (k <= 0) continue;
        const tall = Math.sqrt(k), took = Math.min(2 * tall, c.y + tall - this.hard); // height of what breaks
        if (took <= 0) continue;
        const before = this.h[i], gaps = this.caves.get(i);
        if (c.y - tall > d.base[i]) continue; // went off above it
        if (inside || d.near?.[i]) {
          let cuts = d.cuts.get(i);
          if (!cuts) d.cuts.set(i, (cuts = []));
          addGap(cuts, Math.max(this.hard, c.y - tall * DIG_SQUASH), c.y + tall);
          if (!this.settle(i)) continue;
          changed = true;
          if (out) this.crumbs(i, out, (y) => this.solidIn(before, gaps, y) && !this.solidIn(this.h[i], this.caves.get(i), y), before, c.y - reach);
          continue;
        }
        d.floor[i] = Math.min(d.floor[i], c.y - tall * DIG_SQUASH);
        d.loss[i] += Math.round(took * 1000); // whole millimetres add up the same in any order
        if (!this.settle(i)) continue;
        changed = true;
        if (out) this.crumbs(i, out, (y) => this.solidIn(before, gaps, y), before, this.h[i]);
      }
    return changed;
  }

  /**
   * How far below the rim of a hole that was shot into the ground a body at height `feet` is, 0 if in
   * none. Open sides count, so the foot of a cliff that crumbled is no hole, and neither is a pit of the level itself.
   */
  holeDepth(x: number, z: number, feet: number): number {
    const d = this.damage, i = this.cellAt(x, z);
    if (!d || i < 0) return 0;
    if (d.near?.[i]) {
      // the floor that was there: that of the tunnel, or the top
      const floors = (d.caves.get(i) ?? []).filter((_, k) => k % 2 === 0);
      return Math.max(0, (floors.find((y) => y >= feet - 0.01) ?? d.base[i]) - feet);
    }
    const roof = this.ceiling(x, z, 0.01, feet + 0.01);
    let rim = Math.min(d.base[i], roof);
    for (let k = 0; k < 16 && rim > feet; k++) {
      const dx = Math.cos((k * Math.PI) / 8) * this.cell, dz = Math.sin((k * Math.PI) / 8) * this.cell;
      let top = feet;
      for (let s = 1; s * this.cell < 12 && top < rim; s++) {
        const j = this.cellAt(x + dx * s, z + dz * s);
        if (j < 0) break;
        top = Math.max(top, roof < Infinity ? this.under(x + dx * s, z + dz * s, roof - 0.01) : this.h[j]);
      }
      rim = Math.min(rim, top);
    }
    return Math.max(0, rim - feet);
  }

  /** Columns within CARVE_NEAR of a tunnel. */
  private nearCaves(): Uint8Array | null {
    if (!this.caves.size) return null;
    const n = this.n, r = Math.round(CARVE_NEAR / this.cell);
    const row = new Uint8Array(n * n), out = new Uint8Array(n * n);
    for (const i of this.caves.keys()) {
      const x = i % n;
      row.fill(1, i - Math.min(r, x), i + Math.min(r, n - 1 - x) + 1);
    }
    for (let x = 0; x < n; x++)
      for (let z = 0, until = -1; z < n; z++) {
        for (let k = z === 0 ? 0 : z + r; k <= Math.min(n - 1, z + r); k++) if (row[x + n * k]) until = k + r;
        if (z <= until) out[x + n * z] = 1;
      }
    return out;
  }

  /** Recomputes a damaged column; true if its height changed. */
  private settle(i: number): boolean {
    const d = this.damage!;
    const b = d.base[i];
    let v = b;
    if (d.floor[i] < b && !this.keep?.[i]) {
      v = Math.max(d.floor[i], b - d.loss[i] / 1000, this.hard);
      v = Math.min(b, Math.round(v * this.def.res) / this.def.res);
    }
    const caves = d.caves.get(i), cuts = d.cuts.get(i);
    if (caves || cuts) {
      const gaps = caves?.slice() ?? [], { res } = this.def;
      if (cuts && !this.keep?.[i]) for (let k = 0; k < cuts.length; k += 2) addGap(gaps, Math.round(cuts[k] * res) / res, Math.round(cuts[k + 1] * res) / res);
      return this.setColumn(i, v, gaps);
    }
    if (v === this.h[i]) return false;
    this.h[i] = v;
    this.mark(i);
    this.flat = false;
    return true;
  }

  /** An object starts (+1) or stops (-1) standing here. The ground under it holds while it does. */
  hold(box: THREE.Box3, by: 1 | -1) {
    this.keep ??= new Uint8Array(this.n * this.n);
    const e = 1e-4;
    for (let z = this.clampIndex(box.min.z + e); z <= this.clampIndex(box.max.z - e); z++)
      for (let x = this.clampIndex(box.min.x + e); x <= this.clampIndex(box.max.x - e); x++) {
        const i = x + this.n * z;
        this.keep[i] += by;
        if (!this.damage) continue;
        this.settle(i);
        if (by < 0) this.suspects.add(i);
      }
  }

  /** Undoes all damage and forgets the objects. */
  restore() {
    if (this.damage) {
      this.h.set(this.damage.base);
      this.caves.clear();
      for (const [i, c] of this.damage.caves) this.caves.set(i, c);
      this.flat = !this.caves.size && this.h.every((v) => v === 0);
    }
    this.damage = this.keep = null;
    this.fallen.length = 0;
    this.broke = null;
    this.changes.clear();
    this.suspects.clear();
  }

  // ---------- areas ----------

  private static cache = new Map<string, Mask>();

  mask(a: Omit<AreaDef, 'h'>): Mask {
    const key = `${this.half}/${this.def.res}/${a.x}/${a.z}/${a.slope}/${a.points.join()}`;
    let m = Terrain.cache.get(key);
    if (!m) {
      if (Terrain.cache.size > 200) Terrain.cache.clear();
      Terrain.cache.set(key, (m = this.buildMask(a)));
    }
    return m;
  }

  /** The ground a sculpting brush at (x, z) reaches. */
  brushMask(b: Brush, x: number, z: number): Mask {
    const x0 = this.clampIndex(x - b.radius), z0 = this.clampIndex(z - b.radius);
    const w = this.clampIndex(x + b.radius) - x0 + 1, d = this.clampIndex(z + b.radius) - z0 + 1;
    const f = new Float32Array(w * d), at = (i: number) => (i + 0.5) * this.cell - this.half;
    for (let k = 0; k < d; k++) for (let i = 0; i < w; i++) f[i + w * k] = brushWeight(b, Math.hypot(at(x0 + i) - x, at(z0 + k) - z));
    return { x0, z0, w, d, f };
  }

  private buildMask(a: Omit<AreaDef, 'h'>): Mask {
    const pts = a.points.map(([x, z]) => [x + a.x, z + a.z]);
    const c = this.cell, half = this.half;
    const xs = pts.map((p) => p[0]), zs = pts.map((p) => p[1]);
    const x0 = Math.max(0, this.index(Math.min(...xs))), z0 = Math.max(0, this.index(Math.min(...zs)));
    const w = Math.max(0, Math.min(this.n - 1, this.index(Math.max(...xs))) - x0 + 1);
    const d = Math.max(0, Math.min(this.n - 1, this.index(Math.max(...zs))) - z0 + 1);
    const f = new Float32Array(w * d);
    for (let iz = 0; iz < d; iz++) {
      // scan line through the cell centres; non-zero winding, so crossing loops stay filled
      const z = (z0 + iz + 0.5) * c - half;
      const cross: [number, number][] = [];
      pts.forEach(([ax, az], i) => {
        const [bx, bz] = pts[(i + 1) % pts.length];
        if (az <= z !== bz <= z) cross.push([ax + ((z - az) / (bz - az)) * (bx - ax), bz > az ? 1 : -1]);
      });
      cross.sort((p, q) => p[0] - q[0]);
      let k = 0, wind = 0;
      for (let ix = 0; ix < w; ix++) {
        const x = (x0 + ix + 0.5) * c - half;
        while (k < cross.length && cross[k][0] <= x) wind += cross[k++][1];
        if (wind) f[ix + w * iz] = a.slope > 0 ? smooth(Math.min(1, edgeDistance(pts, x, z) / a.slope)) : 1;
      }
    }
    // round off the creases where the falloffs of different edges meet
    if (a.slope > 0) blurInside(f, w, d, Math.round((a.slope * 0.2) / c));
    return { x0, z0, w, d, f };
  }

  // ---------- meshes ----------

  /** Part of the ground: tops merged into big rectangles, plus the cliffs between cells; with `rim` also those towards the floor around the arena. */
  geometry(cx0: number, cx1: number, cz0: number, cz1: number, rim = false): THREE.BufferGeometry {
    const q = new Quads();
    const { n, h, half, cell } = this;
    const edge = (i: number) => Math.min(half, i * cell - half);
    const w = cx1 - cx0;
    const done = new Uint8Array(w * (cz1 - cz0));
    for (let z = cz0; z < cz1; z++)
      for (let x = cx0; x < cx1; x++) {
        const at = (a: number, b: number) => a - cx0 + w * (b - cz0);
        if (done[at(x, z)]) continue;
        const y = h[x + n * z];
        let x1 = x + 1;
        while (x1 < cx1 && !done[at(x1, z)] && h[x1 + n * z] === y) x1++;
        let z1 = z + 1;
        grow: for (; z1 < cz1; z1++) for (let k = x; k < x1; k++) if (done[at(k, z1)] || h[k + n * z1] !== y) break grow;
        for (let k = z; k < z1; k++) done.fill(1, at(x, k), at(x1, k));
        q.top(edge(x), edge(x1), edge(z), edge(z1), y);
      }
    for (const alongZ of [true, false]) {
      const [i0, i1, k0, k1] = alongZ ? [cx0, cx1, cz0, cz1] : [cz0, cz1, cx0, cx1];
      for (let i = rim ? i0 : Math.max(1, i0); i < i1 + Number(rim && i1 === n); i++) {
        // cliffs on grid line i, merged while both sides keep their height
        const cell = (i: number, k: number) => (i < 0 || i >= n ? -1 : alongZ ? i + n * k : k + n * i); // -1: outside
        const low = (k: number) => h[cell(i - 1, k)] ?? 0;
        const high = (k: number) => h[cell(i, k)] ?? 0;
        for (let k = k0; k < k1; ) {
          if (this.caves.size) {
            const p = cell(i - 1, k), o = cell(i, k);
            const c = this.caves.get(p), e = this.caves.get(o);
            if (c || e) {
              hollowSide(low(k), c, high(k), e, (y0, y1) => q.side(alongZ, edge(i), edge(k), edge(k + 1), y0, y1, 1));
              hollowSide(high(k), e, low(k), c, (y0, y1) => q.side(alongZ, edge(i), edge(k), edge(k + 1), y0, y1, -1));
              k++;
              continue;
            }
          }
          const a = low(k), b = high(k), from = k;
          do k++;
          while (k < k1 && low(k) === a && high(k) === b && !(this.caves.size && (this.caves.has(cell(i - 1, k)) || this.caves.has(cell(i, k)))));
          if (a !== b) q.side(alongZ, edge(i), edge(from), edge(k), Math.min(a, b), Math.max(a, b), a > b ? 1 : -1);
        }
      }
    }
    if (this.caves.size)
      for (let z = cz0; z < cz1; z++)
        for (let x = cx0; x < cx1; ) {
          const c = this.caves.get(x + n * z), from = x++;
          if (!c) continue;
          while (x < cx1 && sameGaps(c, this.caves.get(x + n * z))) x++;
          for (let k = 0; k < c.length; k += 2) {
            q.top(edge(from), edge(x), edge(z), edge(z + 1), c[k]);
            q.bottom(edge(from), edge(x), edge(z), edge(z + 1), c[k + 1]);
          }
        }
    return q.build();
  }

  /** The cells whose gaps differ from an earlier state. */
  changedCaves(old: ReadonlyMap<number, Gaps>): number[] {
    const out: number[] = [];
    for (const [i, c] of this.caves) if (!sameGaps(c, old.get(i))) out.push(i);
    for (const i of old.keys()) if (!this.caves.has(i)) out.push(i);
    return out;
  }
  get gaps(): ReadonlyMap<number, Gaps> {
    return this.caves;
  }

  /** Square sheet of cell tops with a texture stretched over it (scorch marks). */
  drape(cx: number, y: number, cz: number, size: number, lift: number, under = (a: number, b: number, h: number) => this.under(a, b, h)): THREE.BufferGeometry {
    const q = new Quads();
    const uv: number[] = [];
    const lo = (c: number) => this.clampIndex(c - size), hi = (c: number) => this.clampIndex(c + size);
    for (let z = lo(cz); z <= hi(cz); z++)
      for (let x = lo(cx); x <= hi(cx); x++) {
        const a = Math.max(cx - size, x * this.cell - this.half), b = Math.min(cx + size, (x + 1) * this.cell - this.half);
        const c = Math.max(cz - size, z * this.cell - this.half), d = Math.min(cz + size, (z + 1) * this.cell - this.half);
        if (b <= a || d <= c) continue;
        q.top(a, b, c, d, under((x + 0.5) * this.cell - this.half, (z + 0.5) * this.cell - this.half, y + 0.3) + lift);
        const U = (v: number) => (v - cx + size) / (2 * size), V = (v: number) => (v - cz + size) / (2 * size);
        uv.push(U(a), V(c), U(a), V(d), U(b), V(d), U(b), V(c));
      }
    return q.build().setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  }

  /** Thin sheet lying on the ground over an area (editor highlight), fainter where the area has less effect. */
  patch(m: Mask, lift: number): THREE.BufferGeometry {
    const q = new Quads();
    const shade: number[] = [];
    const { cell, half, n } = this;
    for (let z = 0; z < m.d; z++)
      for (let x = 0; x < m.w; ) {
        if (!m.f[x + m.w * z]) {
          x++;
          continue;
        }
        const level = (i: number) => Math.ceil(m.f[i + m.w * z] * 12);
        const from = x, y = this.h[m.x0 + x + n * (m.z0 + z)], k = level(x);
        while (x < m.w && level(x) === k && this.h[m.x0 + x + n * (m.z0 + z)] === y) x++;
        const z0 = (m.z0 + z) * cell - half;
        q.top((m.x0 + from) * cell - half, (m.x0 + x) * cell - half, z0, z0 + cell, y + lift);
        for (let i = 0; i < 4; i++) shade.push(1, 1, 1, 0.15 + (0.85 * k) / 12);
      }
    return q.build().setAttribute('color', new THREE.Float32BufferAttribute(shade, 4));
  }
}

const TILE = 64; // cells per side
const PIECE = 32; // where the ground breaks, tiles are drawn in pieces of this size, which are quicker to build again

/** The meshes of the ground. Only tiles whose heights changed are built again. */
export class GroundMesh {
  readonly group = new THREE.Group();
  private tiles: THREE.Mesh[] = [];
  private readonly pieces = new Map<number, THREE.Mesh[]>(); // of the tiles that were hit, instead of those
  private built = new Float32Array(0);
  private builtCaves: Map<number, Gaps> = new Map();
  private layout = '';

  constructor(private readonly mat: THREE.Material) {}

  private add(g: THREE.BufferGeometry): THREE.Mesh {
    const m = new THREE.Mesh(g, this.mat);
    m.receiveShadow = m.castShadow = true;
    this.group.add(m);
    return m;
  }

  private changed({ n, h }: Terrain, a: number, b: number): boolean {
    const old = this.built, x0 = Math.max(0, a * TILE - 1), x1 = Math.min(n, (a + 1) * TILE), z1 = Math.min(n, (b + 1) * TILE);
    for (let z = Math.max(0, b * TILE - 1); z < z1; z++) for (let k = x0 + n * z; k < x1 + n * z; k++) if (old[k] !== h[k]) return true;
    return false;
  }
  private renew(t: Terrain, a: number, b: number, rim: boolean) {
    const i = a + Math.ceil(t.n / TILE) * b, m = this.tiles[i];
    for (const p of this.pieces.get(i) ?? []) {
      this.group.remove(p);
      p.geometry.dispose();
    }
    this.pieces.delete(i);
    m.geometry.dispose();
    m.geometry = t.geometry(a * TILE, Math.min(t.n, (a + 1) * TILE), b * TILE, Math.min(t.n, (b + 1) * TILE), rim);
  }

  /** In play: only what `t.changes` lists. */
  follow(t: Terrain, rim: boolean) {
    const { n } = t, across = Math.ceil(n / TILE), parts = TILE / PIECE, wide = across * parts, old = new Set<number>();
    for (const i of t.changes) {
      const x = i % n, z = Math.floor(i / n), a = Math.floor(x / PIECE), b = Math.floor(z / PIECE), c = t.gaps.get(i);
      old.add(a + wide * b);
      // a piece also draws the cliffs towards the cells before it
      if (x % PIECE === PIECE - 1 && x + 1 < n) old.add(a + 1 + wide * b);
      if (z % PIECE === PIECE - 1 && z + 1 < n) old.add(a + wide * (b + 1));
      this.built[i] = t.h[i];
      if (c) this.builtCaves.set(i, c);
      else this.builtCaves.delete(i);
    }
    t.changes.clear();
    const build = (a: number, b: number) =>
      a * PIECE >= n || b * PIECE >= n ? new THREE.BufferGeometry() : t.geometry(a * PIECE, Math.min(n, (a + 1) * PIECE), b * PIECE, Math.min(n, (b + 1) * PIECE), rim);
    for (const i of old) {
      const a = i % wide, b = Math.floor(i / wide), ta = Math.floor(a / parts), tb = Math.floor(b / parts), tile = ta + across * tb, all = this.pieces.get(tile);
      if (all) {
        const m = all[(a % parts) + parts * (b % parts)];
        m.geometry.dispose();
        m.geometry = build(a, b);
        continue;
      }
      // the first hit here
      this.pieces.set(tile, Array.from({ length: parts * parts }, (_, k) => this.add(build(ta * parts + (k % parts), tb * parts + Math.floor(k / parts)))));
      this.tiles[tile].geometry.dispose();
      this.tiles[tile].geometry = new THREE.BufferGeometry();
    }
  }

  /** With `rim`, the arena has no walls around it and the floor goes on. `part`: only these columns changed (x from–to, z from–to), and no tunnels. */
  sync(t: Terrain, rim: boolean, part?: [number, number, number, number]) {
    const { n, h, half } = t;
    const layout = `${half}/${n}/${rim}`, fresh = layout !== this.layout;
    const across = Math.ceil(n / TILE);
    t.changes.clear();
    if (part && !fresh) {
      const [x0, x1, z0, z1] = part, last = (v: number) => Math.min(across - 1, Math.floor((v + 1) / TILE)); // a tile also draws the cliffs towards the cells before it
      for (let b = Math.floor(z0 / TILE); b <= last(z1); b++)
        for (let a = Math.floor(x0 / TILE); a <= last(x1); a++) if (this.changed(t, a, b)) this.renew(t, a, b, rim);
      for (let z = z0; z <= z1; z++) this.built.set(h.subarray(x0 + n * z, x1 + 1 + n * z), x0 + n * z);
      return;
    }
    if (fresh) {
      for (const m of this.group.children) (m as THREE.Mesh).geometry.dispose();
      this.group.clear();
      this.pieces.clear();
      this.layout = layout;
      this.tiles = Array.from({ length: across * across }, () => this.add(new THREE.BufferGeometry()));
      // floor under and behind the outer walls
      const q = new Quads(), out = half + (rim ? 150 : 4);
      q.top(-out, out, -out, -half, 0);
      q.top(-out, out, half, out, 0);
      q.top(-out, -half, -half, half, 0);
      q.top(half, out, -half, half, 0);
      this.add(q.build()).castShadow = false;
    }
    const caves = new Set<number>(); // tiles with changed tunnels, and those that draw the sides towards them
    if (!fresh)
      for (const i of t.changedCaves(this.builtCaves)) {
        const x = i % n, z = Math.floor(i / n), tile = (a: number, b: number) => caves.add(Math.floor(a / TILE) + across * Math.floor(b / TILE));
        tile(x, z);
        if (x + 1 < n) tile(x + 1, z);
        if (z + 1 < n) tile(x, z + 1);
      }
    this.tiles.forEach((_, i) => {
      if (fresh || caves.has(i) || this.changed(t, i % across, Math.floor(i / across))) this.renew(t, i % across, Math.floor(i / across), rim);
    });
    this.built = h.slice();
    this.builtCaves = new Map(t.gaps);
  }
}

/** Heights where column a has ground and its neighbour b has none. */
function hollowSide(ha: number, a: Gaps | undefined, hb: number, b: Gaps | undefined, face: (y0: number, y1: number) => void) {
  const parts = (h: number, c: Gaps = []) => [-Infinity, ...c, h];
  const air = [...(b ?? []), hb, Infinity], ground = parts(ha, a);
  for (let i = 0; i < ground.length; i += 2)
    for (let k = 0; k < air.length; k += 2) {
      const y0 = Math.max(ground[i], air[k]), y1 = Math.min(ground[i + 1], air[k + 1]);
      if (y1 > y0) face(y0, y1);
    }
}

const smooth = (t: number) => t * t * (3 - 2 * t);

/** Box blur (two passes) that keeps the outline and the peak of the mask. */
function blurInside(f: Float32Array, w: number, d: number, r: number) {
  if (r < 1) return;
  const inside = f.map((v) => (v > 0 ? 1 : 0));
  const peak = f.reduce((m, v) => Math.max(m, v), 0);
  const line = new Float32Array(Math.max(w, d));
  const run = (start: number, step: number, n: number) => {
    let sum = 0;
    for (let i = 0; i < Math.min(r, n); i++) sum += f[start + i * step];
    for (let i = 0; i < n; i++) {
      if (i + r < n) sum += f[start + (i + r) * step];
      if (i - r - 1 >= 0) sum -= f[start + (i - r - 1) * step];
      line[i] = sum / (2 * r + 1);
    }
    for (let i = 0; i < n; i++) f[start + i * step] = line[i];
  };
  for (let pass = 0; pass < 2; pass++) {
    for (let z = 0; z < d; z++) run(z * w, 1, w);
    for (let x = 0; x < w; x++) run(x, w, d);
  }
  let top = 0;
  for (let i = 0; i < f.length; i++) {
    f[i] = inside[i] ? Math.max(1e-4, f[i]) : 0; // still part of the area, however low
    top = Math.max(top, f[i]);
  }
  if (top) for (let i = 0; i < f.length; i++) f[i] *= peak / top;
}

/** Distance from a point to the nearest edge of a closed outline. */
export function edgeDistance(pts: number[][], x: number, z: number): number {
  let best = Infinity;
  for (let i = 0; i < pts.length; i++) {
    const [ax, az] = pts[i], [bx, bz] = pts[(i + 1) % pts.length];
    const vx = bx - ax, vz = bz - az;
    const len = vx * vx + vz * vz;
    const t = len ? Math.min(1, Math.max(0, ((x - ax) * vx + (z - az) * vz) / len)) : 0;
    best = Math.min(best, (ax + vx * t - x) ** 2 + (az + vz * t - z) ** 2);
  }
  return Math.sqrt(best);
}

export class Quads {
  private readonly pos: number[] = [];
  private readonly nor: number[] = [];

  top(x0: number, x1: number, z0: number, z1: number, y: number) {
    if (x1 <= x0 || z1 <= z0) return;
    this.pos.push(x0, y, z0, x0, y, z1, x1, y, z1, x1, y, z0);
    for (let i = 0; i < 4; i++) this.nor.push(0, 1, 0);
  }
  /** The same, seen from below. */
  bottom(x0: number, x1: number, z0: number, z1: number, y: number) {
    if (x1 <= x0 || z1 <= z0) return;
    this.pos.push(x0, y, z0, x1, y, z0, x1, y, z1, x0, y, z1);
    for (let i = 0; i < 4; i++) this.nor.push(0, -1, 0);
  }
  /** Vertical face on x = at (alongZ) or z = at, from a to b along the other axis; `sign` is where it looks. */
  side(alongZ: boolean, at: number, a: number, b: number, y0: number, y1: number, sign: number) {
    if (alongZ !== sign > 0) [a, b] = [b, a]; // keeps the front face outside
    const p = (u: number, y: number) => (alongZ ? [at, y, u] : [u, y, at]);
    this.pos.push(...p(a, y0), ...p(a, y1), ...p(b, y1), ...p(b, y0));
    for (let i = 0; i < 4; i++) this.nor.push(alongZ ? sign : 0, 0, alongZ ? 0 : sign);
  }
  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    const idx: number[] = [];
    for (let v = 0; v < this.pos.length / 3; v += 4) idx.push(v, v + 1, v + 2, v, v + 2, v + 3);
    g.setIndex(idx);
    return g;
  }
}

/**
 * Ground material. The texture, hazard stripe, lamp pools and editor grid are all
 * drawn from the world position, so they follow the terrain; raised and dug
 * ground also shows its voxels.
 */
export function groundMaterial(map: THREE.Texture) {
  const uniforms = { uHalf: { value: 22 }, uCell: { value: 0.25 }, uGrid: { value: 0 }, uPaint: { value: null as THREE.Texture | null }, uPainted: { value: 0 }, uPlain: { value: 0 }, uTurf: { value: null as THREE.Texture | null }, uTops: { value: null as THREE.Texture | null }, uTurfK: { value: new THREE.Vector3() }, uStones: { value: new THREE.Vector4() }, uStoneColor: { value: new THREE.Color() }, uOwn: { value: null as THREE.Texture | null }, uSkin: { value: 0 }, uCoat: { value: noCoat() }, uCoated: { value: 0 }, uRock: { value: ROCK.colors.map((c) => new THREE.Color(c)) }, ...paintUniforms() };
  const mat = new THREE.MeshLambertMaterial({ map });
  mat.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, uniforms, bounced);
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vP; varying vec3 vN; uniform float uHalf;')
      .replace('#include <uv_vertex>', `#include <uv_vertex>
        vP = position; vN = normal;
        vec2 gUv = abs(normal.y) > 0.5 ? position.xz : vec2(position.x + position.z, position.y);
        vMapUv = (gUv + uHalf + 4.0) * uHalf / (2.0 * uHalf + 8.0);`);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vP; varying vec3 vN; uniform float uHalf, uCell, uGrid;
        uniform sampler2D uPaint; uniform int uPainted, uPlain; // cells per side; without lamp pools
        ${PAINT}
        ${COAT}
        ${STONES}
        uniform sampler2D uTurf, uTops; uniform vec3 uTurfK; // grass: how deep, up to where, over how much it fades
        uniform sampler2D uOwn; uniform int uSkin; uniform vec3 uRock[${ROCK.colors.length}];
        float gridLine(vec2 p) {
          vec2 d = abs(fract(p - 0.5) - 0.5) / max(fwidth(p), 1e-5);
          return 1.0 - min(min(d.x, d.y), 1.0);
        }`)
      .replace('#include <map_fragment>', `#include <map_fragment>
        if (vN.y < 0.5 || abs(vP.y) > 0.01) {
          vec3 c = floor((vP - vN * uCell * 0.5 + vec3(uHalf, 0.0, uHalf)) / uCell + 0.001);
          float r = fract(sin(dot(c, vec3(12.9898, 78.233, 37.719))) * 43758.5453);
          vec3 tint = vN.y < 0.5 ? vec3(3.4, 2.9, 2.4) : vec3(clamp(1.35 + vP.y * 0.12, 0.6, 2.2));
          diffuseColor.rgb *= tint * (0.82 + 0.36 * r);
        }
        if (uPaintN > 0 && max(abs(vP.x), abs(vP.z)) >= uHalf + 0.001) {
          // the ground goes on around the arena
          vec2 k = (floor((vP.xz + uHalf) / uCell) + 0.5) * uCell - uHalf;
          diffuseColor.rgb = mix(diffuseColor.rgb, paintAt(vec3(k.x, 0.0, k.y), vec3(uCell)), uPaintK.w);
        }
        if (uPainted > 0 && (vN.y > -0.5 || uPlain > 0) && max(abs(vP.x), abs(vP.z)) < uHalf + 0.001) {
          vec3 c = floor((vP - vN * uCell * 0.5 + vec3(uHalf, 0.0, uHalf)) / uCell + 0.001);
          ivec2 last = ivec2(uPainted - 1);
          vec4 p = texelFetch(uPaint, clamp(ivec2(c.xz), ivec2(0), last), 0);
          if (vN.y < 0.5) {
            // cliffs show the pattern of the ground behind them
            vec4 q = texelFetch(uPaint, clamp(ivec2(c.xz - vN.xz * abs(mod(c.y, 16.0) - 8.0)), ivec2(0), last), 0);
            if (q.a > 0.3) p.rgb = q.rgb;
            p.rgb *= 0.88;
          }
          diffuseColor.rgb = mix(diffuseColor.rgb, p.rgb, p.a);
          float y = (c.y + 0.5) * uCell;
          vec4 stone = stoneAt((c + 0.5) * uCell - vec3(uHalf, 0.0, uHalf), uCell);
          if (stone.a > 0.0) diffuseColor.rgb = mix(diffuseColor.rgb, stone.rgb * (vN.y < 0.5 ? 0.88 : 1.0), 1.0 - texelFetch(uOwn, clamp(ivec2(c.xz), ivec2(0), last), 0).r);
          if (uTurfK.x > 0.0 && y > -max(uTurfK.x, 0.6 * uCell) && y < uTurfK.y) {
            ivec2 at = clamp(ivec2(c.xz), ivec2(0), last);
            vec4 t = texelFetch(uTurf, at, 0);
            vec2 deep = texelFetch(uTops, at, 0).rg - y;
            float thick = max(uTurfK.x, 0.6 * uCell);
            if (t.a > 0.0 && (deep.x < thick || (deep.y > 0.0 && deep.y < thick))) {
              float k = clamp((uTurfK.y - uTurfK.z * (1.0 - t.a) * (1.0 - t.a) - y) / (0.2 * uTurfK.z), 0.0, 1.0) * (1.0 - texelFetch(uOwn, at, 0).r);
              diffuseColor.rgb = mix(diffuseColor.rgb, t.rgb * (vN.y < 0.5 ? 0.88 : 1.0), k);
            }
          }
        }
        if (vP.y < ${(-ROCK_DEPTH + 0.01).toFixed(2)}) {
          // deep down it is rock
          vec3 c = floor((vP - vN * uCell * 0.5 + vec3(uHalf, 0.0, uHalf)) / uCell + 0.001), at = (c + 0.5) * uCell;
          if (at.y < ${(-ROCK_DEPTH - 0.001).toFixed(3)}) {
            vec3 q = at / ${ROCK.size.toFixed(2)};
            float n = paintPatch(q) * 0.65 + paintPatch(q * 2.7 + 5.3) * 0.35;
            float v = clamp(0.5 + (n - 0.5) * ${(2.2 * (1 - ROCK.grain)).toFixed(3)} + (paintHash(ivec3(c), 17) - 0.5) * ${ROCK.grain.toFixed(3)}, 0.0, 0.9999) * ${ROCK.colors.length}.0 - 0.5;
            int k = int(floor(v));
            vec3 rock = mix(uRock[max(0, k)], uRock[min(${ROCK.colors.length - 1}, k + 1)], clamp((v - float(k) - 0.5) / ${ROCK.soft.toFixed(2)} + 0.5, 0.0, 1.0));
            float own = uPainted > 0 ? texelFetch(uOwn, clamp(ivec2(c.xz), ivec2(0), ivec2(uPainted - 1)), 0).r : 0.0;
            diffuseColor.rgb = mix(rock * (vN.y < 0.5 ? 0.88 : 1.0), diffuseColor.rgb, own);
          }
        }
        if (uSkin > 0 && max(abs(vP.x), abs(vP.z)) < uHalf + 0.001) {
          // bridges with a texture, whose sides show the pattern of the top behind them
          vec3 c = floor((vP - vN * uCell * 0.5 + vec3(uHalf, 0.0, uHalf)) / uCell + 0.001);
          ivec2 last = ivec2(int(uHalf * 2.0 / uCell + 0.5) - 1);
          float y = (c.y + 0.5) * uCell;
          vec4 s = texelFetch(uOwn, clamp(ivec2(c.xz), ivec2(0), last), 0);
          if (y > s.b) {
            if (vN.y < 0.5) {
              vec4 q = texelFetch(uOwn, clamp(ivec2(c.xz - vN.xz * abs(mod(c.y, 16.0) - 8.0)), ivec2(0), last), 0);
              if (q.b < ${NO_SKIN.toFixed(1)}) s.g = q.g;
            }
            vec3 rgb = vec3(floor(s.g / 65536.0), mod(floor(s.g / 256.0), 256.0), mod(s.g, 256.0)) / 255.0;
            rgb = mix(rgb / 12.92, pow((rgb + 0.055) / 1.055, vec3(2.4)), step(0.04045, rgb));
            diffuseColor.rgb = rgb * (vN.y < 0.5 ? 0.88 : 1.0);
          }
        }
        if (uCoated > 0 && max(abs(vP.x), abs(vP.z)) < uHalf + 0.001) {
          vec3 c = floor((vP - vN * uCell * 0.5 + vec3(uHalf, 0.0, uHalf)) / uCell + 0.001);
          diffuseColor.rgb = coated(diffuseColor.rgb, (c + 0.5) * uCell - vec3(uHalf, 0.0, uHalf), vec3(uCell), vN.y < 0.5 ? 0.88 : 1.0);
        }`)
      .replace('#include <opaque_fragment>', `#include <opaque_fragment>
        if (vN.y > 0.5) {
          vec2 a = abs(vP.xz);
          float m = max(a.x, a.y);
          if (m > uHalf - 0.85 && m < uHalf - 0.6) gl_FragColor.rgb = vec3(0.1441, 0.0908, 0.0060) * uSun[2].w;
          vec2 q = abs(a - uHalf * 0.54545);
          if (uPlain == 0 && min(length(q), length(a)) < 3.2) gl_FragColor.rgb = mix(gl_FragColor.rgb, vec3(0.0423, 0.1441, 0.2159) * uSun[2].w, 0.08);
          if (uGrid > 0.0 && m < uHalf) {
            gl_FragColor.rgb = mix(gl_FragColor.rgb, vec3(0.4), 0.09 * gridLine(vP.xz / uGrid));
            gl_FragColor.rgb = mix(gl_FragColor.rgb, vec3(1.0, 0.32, 0.05), 0.12 * (1.0 - min(min(a.x / fwidth(vP.x), a.y / fwidth(vP.z)), 1.0)));
          }
        }`);
  };
  return { mat: cutaway(mat, 'ground', undefined, true), uniforms };
}

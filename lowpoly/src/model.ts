import * as THREE from 'three';
import type { Shape } from './scatter';

/** In the cells of a model: there is a voxel, and it is glass, which breaks as a whole pane. */
export const FULL = 0x1000000;
export const GLASS = 0x4000000;
/** Glass that one sees through, and how bright a voxel glows by itself (1–7): in models of one's own. */
export const CLEAR = 0x40000000;
const GLOW = 0x8000000;
export const glowBits = (level: number) => GLOW * level;
export const glowOf = (cell: number) => (cell >>> 27) & 7;
/** How much light of its own colour it gives, by those levels. */
export const GLOWS = [0, 0.25, 0.45, 0.7, 1, 1.4, 2, 3];

/** Voxels of a house, vehicle or pole. The place it stands on is at (x, y, z), metres from its corner. */
export interface Model extends Shape {
  x: number;
  y: number;
  z: number;
  voxel: number;
}

/** Colour of a cell: a voxel there, `shade` times as bright. */
export function tone(rgb: number, shade = 1): number {
  const c = (n: number) => Math.min(255, Math.max(0, Math.round(((rgb >> n) & 255) * shade)));
  return FULL | (c(16) << 16) | (c(8) << 8) | c(0);
}
export const rgbOf = (hex: string) => parseInt(hex.slice(1), 16);
export function blend(a: number, b: number, t: number): number {
  const c = (n: number) => Math.round(((a >> n) & 255) * (1 - t) + ((b >> n) & 255) * t);
  return (c(16) << 16) | (c(8) << 8) | c(0);
}

type Paint = number | ((x: number, y: number, z: number) => number);

/** A box of voxels to build in. */
export class Blocks {
  readonly cells: Uint32Array;
  constructor(readonly nx: number, readonly ny: number, readonly nz: number) {
    this.cells = new Uint32Array(nx * ny * nz);
  }
  inside(x: number, y: number, z: number) {
    return x >= 0 && y >= 0 && z >= 0 && x < this.nx && y < this.ny && z < this.nz;
  }
  get(x: number, y: number, z: number): number {
    return this.inside(x, y, z) ? this.cells[x + this.nx * (z + this.nz * y)] : 0;
  }
  set(x: number, y: number, z: number, c: number) {
    if (this.inside(x, y, z)) this.cells[x + this.nx * (z + this.nz * y)] = c;
  }
  /** Fills up to, but not including, the second corner. */
  box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, c: Paint) {
    for (let y = y0; y < y1; y++) for (let z = z0; z < z1; z++) for (let x = x0; x < x1; x++) this.set(x, y, z, typeof c === 'number' ? c : c(x, y, z));
  }
}

/** Turns a model by quarters, the same way as a positive three.js Y rotation. */
export function quarter(m: Model, turns: number): Model {
  let q = m;
  for (let k = 0; k < ((turns % 4) + 4) % 4; k++) {
    // x → −z, z → x
    const { nx, ny, nz, cells, voxel: v } = q, out = new Uint32Array(cells.length);
    for (let y = 0; y < ny; y++) for (let z = 0; z < nz; z++) for (let x = 0; x < nx; x++) out[z + nz * (nx - 1 - x + nx * y)] = cells[x + nx * (z + nz * y)];
    q = { cells: out, nx: nz, ny, nz: nx, voxel: v, x: q.z, y: q.y, z: nx * v - q.x };
  }
  return q;
}

/** Cuts off the empty layers around a model. */
export function crop(m: Model): Model {
  const { nx, ny, nz, cells, voxel: v } = m, lo = [nx, ny, nz], hi = [-1, -1, -1];
  for (let y = 0; y < ny; y++) for (let z = 0; z < nz; z++) for (let x = 0; x < nx; x++) if (cells[x + nx * (z + nz * y)]) {
    const p = [x, y, z];
    for (let a = 0; a < 3; a++) {
      lo[a] = Math.min(lo[a], p[a]);
      hi[a] = Math.max(hi[a], p[a]);
    }
  }
  if (hi[0] < 0) return m;
  const [a, b, c] = [0, 1, 2].map((k) => hi[k] - lo[k] + 1), out = new Uint32Array(a * b * c);
  for (let y = 0; y < b; y++) for (let z = 0; z < c; z++) for (let x = 0; x < a; x++) out[x + a * (z + c * y)] = cells[x + lo[0] + nx * (z + lo[2] + nz * (y + lo[1]))];
  return { cells: out, nx: a, ny: b, nz: c, voxel: v, x: m.x - lo[0] * v, y: m.y - lo[1] * v, z: m.z - lo[2] * v };
}

/** The last models that were made, by what they were made from. */
export class Shelf<T extends { geo: THREE.BufferGeometry; glass?: THREE.BufferGeometry | null }> {
  private readonly all = new Map<string, T>();
  constructor(private readonly most: number) {}
  get(key: string, make: () => T): T {
    let m = this.all.get(key);
    if (m) this.all.delete(key); // to the end: it was used last
    else {
      m = make();
      this.room();
    }
    this.all.set(key, m);
    return m;
  }

  private readonly coming = new Map<string, Promise<void>>();
  /** Has it made ahead of time, unless it is there. Until then `get` still makes it at once. */
  soon(key: string, make: () => Promise<T>): Promise<void> | undefined {
    const had = this.all.get(key);
    if (had) { // it stays longer
      this.all.delete(key);
      this.all.set(key, had);
      return;
    }
    let p = this.coming.get(key);
    if (!p && this.coming.size < this.most) this.coming.set(key, (p = make().then((m) => {
      if (this.all.has(key)) return;
      this.room();
      this.all.set(key, m);
    }).finally(() => this.coming.delete(key))));
    return p;
  }
  /** Lets go of the one that wasn't used for the longest time, if there are too many. */
  private room() {
    if (this.all.size < this.most) return;
    const [k, old] = this.all.entries().next().value!;
    old.glass?.dispose();
    old.geo.dispose(); // what is still drawn comes back by itself
    this.all.delete(k);
  }
}

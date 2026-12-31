import * as THREE from 'three';

export interface RemovedVoxel {
  x: number;
  y: number;
  z: number;
  color: number; // 0xRRGGBB
}

export interface GridHit {
  t: number; // world distance along the ray
  point: THREE.Vector3;
  normal: THREE.Vector3;
}

/** Cheap deterministic hash → [0, 1). */
export function hash3(x: number, y: number, z: number, seed = 0): number {
  let h = (x * 374761393 + y * 668265263 + z * 2147483647 + seed * 144665) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

// Face definitions for the culled mesher: normal, the 4 corners (CCW seen from
// outside) and, for each corner, the two in-plane axes used for ambient occlusion.
export const FACES = [
  { n: [1, 0, 0], c: [[1, 0, 0], [1, 1, 0], [1, 1, 1], [1, 0, 1]] },
  { n: [-1, 0, 0], c: [[0, 0, 1], [0, 1, 1], [0, 1, 0], [0, 0, 0]] },
  { n: [0, 1, 0], c: [[0, 1, 1], [1, 1, 1], [1, 1, 0], [0, 1, 0]] },
  { n: [0, -1, 0], c: [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]] },
  { n: [0, 0, 1], c: [[1, 0, 1], [1, 1, 1], [0, 1, 1], [0, 0, 1]] },
  { n: [0, 0, -1], c: [[0, 0, 0], [0, 1, 0], [1, 1, 0], [1, 0, 0]] },
] as const;

export const AO_CURVE = [0.52, 0.7, 0.85, 1.0];

/** sRGB byte → linear */
export const LINEAR = Array.from({ length: 256 }, (_, v) => new THREE.Color(v).b);

/** All meshes of voxels are lists of sides with four corners each, so they share one list of what the triangles are made of. */
let short: THREE.BufferAttribute | null = null, long: THREE.BufferAttribute | null = null;
function sides(into: Uint16Array | Uint32Array) {
  for (let i = 0, v = 0; i < into.length; i += 6, v += 4) {
    into[i] = into[i + 3] = v;
    into[i + 1] = v + 1;
    into[i + 2] = into[i + 4] = v + 2;
    into[i + 5] = v + 3;
  }
  return into;
}
function indexOf(n: number): THREE.BufferAttribute {
  if (n <= 16384) return (short ??= new THREE.BufferAttribute(sides(new Uint16Array(6 * 16384)), 1));
  if (!long || long.count < 6 * n) long = new THREE.BufferAttribute(sides(new Uint32Array(6 * Math.max(65536, 2 ** Math.ceil(Math.log2(n))))), 1);
  return long;
}

/** A mesh of voxels. In `userData`: `blocks`, which sides are in which block (block, first side, how many), and `outer`, how many of them come first that one sees from far away. */
export class VoxelGeometry extends THREE.BufferGeometry {
  private own = false;
  constructor(readonly sides = 0) {
    super();
    this.setIndex(indexOf(sides));
    this.setDrawRange(0, 6 * sides);
  }
  /** From now on some of its sides can be left out. */
  private split(): THREE.BufferAttribute {
    if (!this.own) {
      this.own = true;
      this.setIndex(new THREE.BufferAttribute((this.index!.array as Uint32Array).slice(0, 6 * this.sides), 1).setUsage(THREE.DynamicDrawUsage) as THREE.BufferAttribute);
    }
    return this.index!;
  }
  /** Leaves out so many sides from one on. */
  drop(from: number, n: number) {
    if (!n) return;
    const index = this.split();
    (index.array as Uint32Array).fill(0, 6 * from, 6 * (from + n));
    index.addUpdateRange(6 * from, 6 * n);
    index.needsUpdate = true;
  }
  dispose() {
    // the graphics card keeps the shared list for the others
    const { index } = this;
    if (!this.own) this.index = null;
    super.dispose();
    this.index = index;
  }
}

/** Collects the sides of voxels in memory that is used again and again, as meshes are made while one plays. */
export class Sheet {
  pos = new Float32Array(3 << 12);
  nor = new Int8Array(4 << 12); // −127 to 127. Graphics cards want four numbers
  col = new Uint16Array(4 << 12); // 0 to 65535, the same
  glow = new Float32Array(1 << 12);
  count = 0; // corners so far

  clear() {
    this.count = 0;
  }
  /** Makes room for `n` more sides. */
  room(n: number) {
    const need = this.count + 4 * n;
    if (need <= this.glow.length) return;
    const size = Math.max(need, 2 * this.glow.length), more = <T extends Float32Array | Int8Array | Uint16Array>(a: T, k: number): T => {
      const b = new (a.constructor as new (n: number) => T)(k * size);
      b.set(a);
      return b;
    };
    this.pos = more(this.pos, 3);
    this.nor = more(this.nor, 4);
    this.col = more(this.col, 4);
    this.glow = more(this.glow, 1);
  }
  /** Adds all that another one collected. */
  append(o: Sheet) {
    const { count: n } = this, m = o.count;
    this.room(m / 4);
    this.pos.set(o.pos.subarray(0, 3 * m), 3 * n);
    this.nor.set(o.nor.subarray(0, 4 * m), 4 * n);
    this.col.set(o.col.subarray(0, 4 * m), 4 * n);
    this.glow.set(o.glow.subarray(0, m), n);
    this.count += m;
  }
  /** What was collected, as a mesh. */
  geometry(glows: boolean): VoxelGeometry {
    const n = this.count, geo = new VoxelGeometry(n / 4), p = this.pos.slice(0, 3 * n);
    geo.setAttribute('position', new THREE.BufferAttribute(p, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(this.nor.slice(0, 4 * n), 4, true));
    geo.setAttribute('color', new THREE.BufferAttribute(this.col.slice(0, 4 * n), 4, true));
    if (glows) geo.setAttribute('glow', new THREE.BufferAttribute(this.glow.slice(0, n), 1));
    // like computeBoundingSphere()
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity], c = new THREE.Vector3();
    for (let k = 0; k < 3; k++) for (let i = k; i < p.length; i += 3) {
      if (p[i] < lo[k]) lo[k] = p[i];
      if (p[i] > hi[k]) hi[k] = p[i];
    }
    if (n) c.set((lo[0] + hi[0]) * 0.5, (lo[1] + hi[1]) * 0.5, (lo[2] + hi[2]) * 0.5);
    let most = 0;
    for (let i = 0; i < p.length; i += 3) most = Math.max(most, (c.x - p[i]) ** 2 + (c.y - p[i + 1]) ** 2 + (c.z - p[i + 2]) ** 2);
    geo.boundingSphere = new THREE.Sphere(c, Math.sqrt(most));
    return geo;
  }
}
export const sheet = new Sheet();
const rest = new Sheet(); // sides that go behind the others

const B = 16; // voxels: the size of the blocks that are made again on their own, so no side reaches from one into another
const OVER = 0.0005; // metres that joined sides are larger, as tiny gaps would show next to the corners of others along their edges
/** What each voxel of a block shows on each of its six sides, 0 for nothing: its colour, how dark the four corners are, and marks. */
const looks = new Float64Array(6 * B * B * B), some = new Uint16Array(6 * B);
const SHADES = 2 ** 24, SHINES = 2 ** 32, INSIDE = 2 ** 33, PANE = 2 ** 34;
/** The two axes along each side, the corner that is at their low or high ends, and for every way its corners can be dark whether that stays the same along the first and the second. */
const PLANES = FACES.map(({ n, c }) => {
  const axis = n.findIndex((k) => k !== 0), [u, v] = [0, 1, 2].filter((a) => a !== axis), at = (a: number, b: number) => c.findIndex((q) => q[u] === a && q[v] === b);
  const [ll, hl, lh, hh] = [at(0, 0), at(1, 0), at(0, 1), at(1, 1)], shade = (code: number, k: number) => (code >> (2 * k)) & 3;
  return {
    axis, u, v,
    along: Uint8Array.from({ length: 256 }, (_, q) => Number(shade(q, ll) === shade(q, hl) && shade(q, lh) === shade(q, hh))),
    across: Uint8Array.from({ length: 256 }, (_, q) => Number(shade(q, ll) === shade(q, lh) && shade(q, hl) === shade(q, hh))),
  };
});
/** What `surface` is making, for its parts. */
const now = { x0: 0, x1: 0, w: 0, all: new Uint8Array(0), front: new Int32Array(6), beside: new Int32Array(48), ahead: [0], glass: false, linear: false, glassy: false, kind: 1, cell: [1, 1, 1], low: [0, 0, 0] };
const at3 = [0, 0, 0];
/** Ambient occlusion: two bits per corner, from the 3 voxels that touch it in the layer in front of the side. */
function shades(all: Uint8Array, beside: Int32Array, o: number, e: number): number {
  let code = 0;
  for (let k = 0; k < 4; k++, e += 2) {
    const s1 = beside[e], s2 = beside[e + 1], a = all[o + s1] ? 1 : 0, d = all[o + s2] ? 1 : 0;
    code |= (a && d ? 0 : 3 - (a + d + (all[o + s1 + s2] ? 1 : 0))) << (2 * k);
  }
  return code;
}
/** How many sides next to each other look like that. */
function wideness(at: number, i: number, look: number): number {
  let n = 1;
  while (i + n < B && looks[at + n] === look) n++;
  return n;
}
/** … and how many such rows there are. */
function highness(at: number, j: number, wide: number, look: number): number {
  for (let n = 1; j + n < B; n++) for (let k = 0; k < wide; k++) if (looks[at + k + B * n] !== look) return n;
  return B - j;
}
let mask = new Uint8Array(0); // what is where, for `surface`: 0 nothing, 1 a voxel, 2 one that one sees through

/** A box of voxels in the world: rays, craters and collisions, whatever the storage. */
export abstract class VoxelGrid {
  readonly origin: THREE.Vector3; // world position of the grid's (0,0,0) corner
  readonly box: THREE.Box3;
  alive = true;

  constructor(
    readonly nx: number,
    readonly ny: number,
    readonly nz: number,
    origin: THREE.Vector3,
    /** World size of one voxel, metres. */
    readonly cell: THREE.Vector3,
  ) {
    this.origin = origin.clone();
    this.box = new THREE.Box3(origin.clone(), new THREE.Vector3(nx, ny, nz).multiply(cell).add(origin));
  }

  /** The box around its voxels where the grid is, which is somewhere else for one that moves. */
  protected get bounds(): THREE.Box3 {
    return this.box;
  }

  /** Adds the heights from–to that are filled at a place in the world. */
  runs(px: number, pz: number, out: number[]) {
    const { origin: o, cell: s } = this, x = Math.floor((px - o.x) / s.x), z = Math.floor((pz - o.z) / s.z);
    if (!this.alive || x < 0 || z < 0 || x >= this.nx || z >= this.nz) return;
    for (let y = 0; y < this.ny; ) {
      const from = y;
      while (y < this.ny && this.filled(x, y, z)) y++;
      if (y > from) out.push(o.y + from * s.y, o.y + y * s.y);
      else y++;
    }
  }

  /** Is there a voxel? The position must be inside the grid. */
  abstract filled(x: number, y: number, z: number): boolean;
  /** 0xRRGGBB of a voxel that is there. */
  abstract colorAt(x: number, y: number, z: number): number;
  protected abstract empty(x: number, y: number, z: number): void;
  /** Are there voxels that one sees through, and is this one of them? They have a mesh of their own. */
  protected glassy = false;
  protected clear(_x: number, _y: number, _z: number): boolean {
    return false;
  }
  /** Is it glass one can't see through? It mirrors: its corners have no alpha. */
  protected pane(_x: number, _y: number, _z: number): boolean {
    return false;
  }
  /** All voxels in one list, x + nx * (z + nz * y), 0 where there is none. Null if they are kept in another way. */
  protected get list(): Uint32Array | null {
    return null;
  }
  /** Places without a voxel that one only sees from close by, 1 for each: what faces them can be left out from far away. */
  protected indoors: Uint8Array | null = null;
  /** How much light of its own colour each voxel gives. Null if none does. */
  protected shine: ((x: number, y: number, z: number) => number) | null = null;

  /** May this voxel be shot away now? */
  protected yields(_x: number, _y: number, _z: number): boolean {
    return true;
  }

  solid(x: number, y: number, z: number): boolean {
    return x >= 0 && y >= 0 && z >= 0 && x < this.nx && y < this.ny && z < this.nz && this.filled(x, y, z);
  }

  protected removedAt(x: number, y: number, z: number): RemovedVoxel {
    const o = this.origin, s = this.cell;
    return { x: o.x + (x + 0.5) * s.x, y: o.y + (y + 0.5) * s.y, z: o.z + (z + 0.5) * s.z, color: this.colorAt(x, y, z) };
  }

  /**
   * Mesh of the voxels in a range of the grid (face culling + per-vertex AO), relative to
   * the origin. `linear` matches the colours of plain materials. Sides next to each other that look the same are one.
   */
  protected surface(x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, linear = false, glass = false): VoxelGeometry {
    const { nx, ny, nz, cell: s, glassy, shine, list } = this;
    x1 = Math.max(x0, Math.min(x1, nx));
    y1 = Math.max(y0, Math.min(y1, ny));
    z1 = Math.max(z0, Math.min(z1, nz));
    // the range and one voxel around it
    const w = x1 - x0 + 2, area = w * (z1 - z0 + 2), size = area * (y1 - y0 + 2);
    if (mask.length < size) mask = new Uint8Array(size);
    else mask.fill(0, 0, size);
    const all = mask, xa = Math.max(0, x0 - 1), xb = Math.min(nx, x1 + 1);
    for (let y = Math.max(0, y0 - 1); y < Math.min(ny, y1 + 1); y++) for (let z = Math.max(0, z0 - 1); z < Math.min(nz, z1 + 1); z++) {
      const to = 1 - x0 + w * (z - z0 + 1) + area * (y - y0 + 1), from = nx * (z + nz * y);
      if (list) {
        for (let x = xa; x < xb; x++) if (list[from + x]) all[to + x] = 1;
      } else for (let x = xa; x < xb; x++) if (this.filled(x, y, z)) all[to + x] = 1;
      if (glassy) for (let x = xa; x < xb; x++) if (all[to + x] && this.clear(x, y, z)) all[to + x] = 2;
    }
    // where the neighbours are in the mask: in front of each side, and next to that at its corners
    const front = new Int32Array(6), beside = new Int32Array(6 * 4 * 2), step = [1, area, w];
    FACES.forEach(({ n, c }, f) => {
      const { axis } = PLANES[f];
      front[f] = n[axis] * step[axis];
      c.forEach((at, k) => {
        [0, 1, 2].filter((a) => a !== axis).forEach((a, i) => (beside[8 * f + 2 * k + i] = (at[a] * 2 - 1) * step[a]));
      });
    });
    const ahead = FACES.map(({ n }) => n[0] + nx * (n[2] + nz * n[1])); // in `indoors`
    const blocks: number[] = [], later: number[] = [];
    Object.assign(now, { x0, x1, w, all, front, beside, ahead, glass, linear, glassy: !!glassy, kind: glass ? 2 : 1, cell: [s.x, s.y, s.z] });
    sheet.clear();
    rest.clear();
    for (let c0 = Math.floor(z0 / B) * B; c0 < z1; c0 += B) for (let b0 = Math.floor(y0 / B) * B; b0 < y1; b0 += B) for (let a0 = Math.floor(x0 / B) * B; a0 < x1; a0 += B) {
      const from = sheet.count, back = rest.count;
      let any = false;
      for (let y = Math.max(y0, b0); y < Math.min(y1, b0 + B); y++) for (let z = Math.max(z0, c0); z < Math.min(z1, c0 + B); z++) {
        any = this.survey(a0, b0, c0, y, z, 1 - x0 + w * (z - z0 + 1) + area * (y - y0 + 1)) || any;
      }
      if (!any) continue;
      now.low = [a0, b0, c0];
      for (let f = 0; f < 6; f++) for (let layer = 0; layer < B; layer++) if (some[B * f + layer]) this.merge(f, layer);
      const no = (a0 >> 4) + 64 * ((b0 >> 4) + 64 * (c0 >> 4));
      if (sheet.count > from) blocks.push(no, from / 4, (sheet.count - from) / 4);
      if (rest.count > back) later.push(no, back / 4, (rest.count - back) / 4);
    }
    const outer = sheet.count / 4;
    if (rest.count) sheet.append(rest);
    for (let i = 0; i < later.length; i += 3) blocks.push(later[i], later[i + 1] + outer, later[i + 2]);
    const geo = sheet.geometry(!!shine);
    geo.userData.blocks = Uint32Array.from(blocks);
    if (rest.count) geo.userData.outer = outer;
    return geo;
  }

  // The parts of `surface` that do the work. They are small functions on purpose: browsers keep starting over with making a long one fast, which took ten times as long.

  /** Notes how the sides of a row of voxels in a block look. `row`: where it is in the mask. False if there are none. */
  private survey(a0: number, b0: number, c0: number, y: number, z: number, row: number): boolean {
    const { all, front, glassy, glass, kind } = now, end = Math.min(now.x1, a0 + B);
    let any = false;
    for (let x = Math.max(now.x0, a0); x < end; x++) {
      const at = row + x;
      if (glassy ? all[at] !== kind : !all[at]) continue;
      let open = 0;
      for (let f = 0; f < 6; f++) {
        const next = all[at + front[f]];
        if (!next || (!glass && next !== 1)) open |= 1 << f;
      }
      if (!open) continue;
      any = true;
      this.record(x, y, z, a0, b0, c0, at, open);
    }
    return any;
  }
  /** The same for one voxel, of which the sides in `open` can be seen. */
  private record(x: number, y: number, z: number, a0: number, b0: number, c0: number, at: number, open: number) {
    const { nx, ny, nz, shine, indoors } = this, { all, front, ahead } = now, color = this.colorAt(x, y, z) & 0xffffff, own = shine ? shine(x, y, z) : 0, pane = this.pane(x, y, z) ? PANE : 0;
    const room = indoors && x > 0 && y > 0 && z > 0 && x < nx - 1 && y < ny - 1 && z < nz - 1 ? indoors : null, a = x - a0, b = y - b0, c = z - c0;
    for (let f = 0; f < 6; f++) {
      if (!(open & (1 << f))) continue;
      const o = at + front[f], code = own ? 255 : shades(all, now.beside, o, 8 * f), deep = room && !all[o] && room[x + nx * (z + nz * y) + ahead[f]];
      // by side, layer, and place in it
      const { axis, u, v } = PLANES[f], layer = axis === 0 ? a : axis === 1 ? b : c;
      looks[B * B * (B * f + layer) + (u === 0 ? a : u === 1 ? b : c) + B * (v === 0 ? a : v === 1 ? b : c)] = 1 + color + SHADES * code + (own ? SHINES : 0) + (deep ? INSIDE : 0) + pane;
      some[B * f + layer]++;
    }
  }
  /** Makes one layer of sides that look the same way in a block, as few as possible. */
  private merge(f: number, layer: number) {
    const base = B * B * (B * f + layer), { along, across } = PLANES[f];
    let left = some[B * f + layer];
    some[B * f + layer] = 0;
    for (let q = 0; left > 0; q++) {
      const look = looks[base + q];
      if (!look) continue;
      const i = q % B, code = Math.floor((look - 1) / SHADES) & 255, bright = look > SHINES && (Math.floor((look - 1) / SHINES) & 1) === 1;
      const wide = !bright && along[code] ? wideness(base + q, i, look) : 1, high = !bright && across[code] ? highness(base + q, (q - i) / B, wide, look) : 1;
      for (let r = 0; r < high; r++) for (let k = 0; k < wide; k++) looks[base + q + B * r + k] = 0;
      left -= wide * high;
      this.side(f, layer, i, (q - i) / B, wide, high, look, code, bright);
    }
  }
  /** Adds a side to what is collected. */
  private side(f: number, layer: number, i: number, j: number, wide: number, high: number, look: number, code: number, bright: boolean) {
    const { n, c } = FACES[f], { axis, u, v } = PLANES[f], { low, cell, linear } = now, marks = Math.floor((look - 1) / INSIDE), to = marks & 1 ? rest : sheet;
    const rgb = (look - 1) % SHADES, R = (rgb >> 16) & 255, G = (rgb >> 8) & 255, L = rgb & 255;
    const r = (linear ? LINEAR[R] : R / 255) * 65535, g = (linear ? LINEAR[G] : G / 255) * 65535, b = (linear ? LINEAR[L] : L / 255) * 65535;
    at3[axis] = low[axis] + layer;
    at3[u] = low[u] + i;
    at3[v] = low[v] + j;
    const own = bright ? this.shine!(at3[0], at3[1], at3[2]) : 0, over = wide * high > 1 ? OVER : 0;
    to.room(1);
    const { pos, nor, col, glow } = to, first = to.count;
    // the diagonal goes where the shades run smoothly
    const turn = AO_CURVE[code & 3] + AO_CURVE[(code >> 4) & 3] > AO_CURVE[(code >> 2) & 3] + AO_CURVE[(code >> 6) & 3] ? 0 : 1;
    for (let k = 0; k < 4; k++) {
      const m = (k + turn) & 3, corner = c[m], p = 3 * (first + k), h = 4 * (first + k), d = AO_CURVE[(code >> (2 * m)) & 3];
      pos[p + axis] = (at3[axis] + corner[axis]) * cell[axis];
      pos[p + u] = (at3[u] + corner[u] * wide) * cell[u] + (corner[u] * 2 - 1) * over;
      pos[p + v] = (at3[v] + corner[v] * high) * cell[v] + (corner[v] * 2 - 1) * over;
      nor[h] = n[0] * 127;
      nor[h + 1] = n[1] * 127;
      nor[h + 2] = n[2] * 127;
      nor[h + 3] = 0;
      col[h] = r * d + 0.5;
      col[h + 1] = g * d + 0.5;
      col[h + 2] = b * d + 0.5;
      col[h + 3] = marks & 2 ? 0 : 65535;
      glow[first + k] = own;
    }
    to.count += 4;
  }

  /**
   * Voxel DDA (Amanatides & Woo). `dir` must be normalised.
   * Returns the first solid voxel along the ray within maxDist.
   */
  raycast(origin: THREE.Vector3, dir: THREE.Vector3, maxDist: number): GridHit | null {
    if (!this.alive) return null;
    // position and direction in voxels; t stays in world units
    const s = this.cell;
    const ox = (origin.x - this.origin.x) / s.x;
    const oy = (origin.y - this.origin.y) / s.y;
    const oz = (origin.z - this.origin.z) / s.z;
    // slab test against the grid box
    let t0 = 0, t1 = maxDist;
    const o = [ox, oy, oz], d = [dir.x / s.x, dir.y / s.y, dir.z / s.z], n = [this.nx, this.ny, this.nz];
    let enterAxis = -1;
    for (let a = 0; a < 3; a++) {
      if (Math.abs(d[a]) < 1e-9) {
        if (o[a] < 0 || o[a] > n[a]) return null;
        continue;
      }
      let ta = (0 - o[a]) / d[a];
      let tb = (n[a] - o[a]) / d[a];
      if (ta > tb) [ta, tb] = [tb, ta];
      if (ta > t0) { t0 = ta; enterAxis = a; }
      if (tb < t1) t1 = tb;
      if (t0 > t1) return null;
    }
    const eps = 1e-6;
    const px = ox + d[0] * (t0 + eps), py = oy + d[1] * (t0 + eps), pz = oz + d[2] * (t0 + eps);
    let x = Math.min(this.nx - 1, Math.max(0, Math.floor(px)));
    let y = Math.min(this.ny - 1, Math.max(0, Math.floor(py)));
    let z = Math.min(this.nz - 1, Math.max(0, Math.floor(pz)));
    const stepX = d[0] > 0 ? 1 : -1, stepY = d[1] > 0 ? 1 : -1, stepZ = d[2] > 0 ? 1 : -1;
    const tdX = Math.abs(1 / d[0]), tdY = Math.abs(1 / d[1]), tdZ = Math.abs(1 / d[2]);
    let tmX = d[0] !== 0 ? ((stepX > 0 ? x + 1 : x) - ox) / d[0] : Infinity;
    let tmY = d[1] !== 0 ? ((stepY > 0 ? y + 1 : y) - oy) / d[1] : Infinity;
    let tmZ = d[2] !== 0 ? ((stepZ > 0 ? z + 1 : z) - oz) / d[2] : Infinity;
    let t = t0;
    let axis = enterAxis;
    for (let guard = 0; guard < 8192; guard++) {
      if (this.filled(x, y, z)) {
        const normal = new THREE.Vector3();
        if (axis === 0) normal.x = -stepX;
        else if (axis === 1) normal.y = -stepY;
        else if (axis === 2) normal.z = -stepZ;
        else normal.copy(dir).negate();
        return { t, point: origin.clone().addScaledVector(dir, t), normal };
      }
      if (tmX < tmY && tmX < tmZ) {
        x += stepX; t = tmX; tmX += tdX; axis = 0;
        if (x < 0 || x >= this.nx) break;
      } else if (tmY < tmZ) {
        y += stepY; t = tmY; tmY += tdY; axis = 1;
        if (y < 0 || y >= this.ny) break;
      } else {
        z += stepZ; t = tmZ; tmZ += tdZ; axis = 2;
        if (z < 0 || z >= this.nz) break;
      }
      if (t > t1) break;
    }
    return null;
  }

  /**
   * Removes voxels inside a jagged sphere. Pure function of (center, radius, seed),
   * so craters commute: every co-op client ends with the same grid whatever
   * order impacts arrive in.
   */
  carve(center: THREE.Vector3, radius: number, seed: number, out?: RemovedVoxel[]): number {
    if (!this.alive) return 0;
    const s = this.cell;
    const cx = center.x - this.origin.x, cy = center.y - this.origin.y, cz = center.z - this.origin.z;
    const rr = radius * 1.2;
    const x0 = Math.max(0, Math.floor((cx - rr) / s.x)), x1 = Math.min(this.nx - 1, Math.ceil((cx + rr) / s.x));
    const y0 = Math.max(0, Math.floor((cy - rr) / s.y)), y1 = Math.min(this.ny - 1, Math.ceil((cy + rr) / s.y));
    const z0 = Math.max(0, Math.floor((cz - rr) / s.z)), z1 = Math.min(this.nz - 1, Math.ceil((cz + rr) / s.z));
    if (x0 > x1 || y0 > y1 || z0 > z1) return 0;
    const most = rr * rr, sure = (radius * 0.8) ** 2; // closer than that all go
    let removed = 0;
    for (let y = y0; y <= y1; y++) {
      const dy = (y + 0.5) * s.y - cy;
      for (let z = z0; z <= z1; z++) {
        const dz = (z + 0.5) * s.z - cz;
        if (dy * dy + dz * dz > most * 1.001) continue; // the whole row is too far away
        for (let x = x0; x <= x1; x++) {
          const dx = (x + 0.5) * s.x - cx, off = dx * dx + dy * dy + dz * dz;
          if (off > most || !this.filled(x, y, z) || !this.yields(x, y, z)) continue;
          if (off > sure) {
            const lim = radius * (0.8 + 0.4 * hash3(x, y, z, seed));
            if (off > lim * lim) continue;
          }
          out?.push(this.removedAt(x, y, z));
          this.empty(x, y, z);
          removed++;
        }
      }
    }
    return removed;
  }

  /** Does a horizontal circle (the player) overlap any solid voxel column? */
  blocksCircle(px: number, pz: number, radius: number, yMin: number, yMax: number): boolean {
    if (!this.alive) return false;
    const b = this.bounds;
    if (px + radius < b.min.x || px - radius > b.max.x || pz + radius < b.min.z || pz - radius > b.max.z) return false;
    const s = this.cell;
    const x0 = Math.max(0, Math.floor((px - radius - this.origin.x) / s.x));
    const x1 = Math.min(this.nx - 1, Math.floor((px + radius - this.origin.x) / s.x));
    const z0 = Math.max(0, Math.floor((pz - radius - this.origin.z) / s.z));
    const z1 = Math.min(this.nz - 1, Math.floor((pz + radius - this.origin.z) / s.z));
    const y0 = Math.max(0, Math.floor((yMin - this.origin.y) / s.y + 0.001)); // a step exactly as high as yMin is no obstacle
    const y1 = Math.min(this.ny - 1, Math.floor((yMax - this.origin.y) / s.y));
    for (let z = z0; z <= z1; z++)
      for (let x = x0; x <= x1; x++) {
        // closest point of this voxel cell to the circle centre
        const cx = Math.max(this.origin.x + x * s.x, Math.min(px, this.origin.x + (x + 1) * s.x));
        const cz = Math.max(this.origin.z + z * s.z, Math.min(pz, this.origin.z + (z + 1) * s.z));
        if ((cx - px) ** 2 + (cz - pz) ** 2 > radius * radius) continue;
        for (let y = y0; y <= y1; y++) if (this.filled(x, y, z)) return true;
      }
    return false;
  }

  /**
   * Highest voxel top under a circle that is not above `maxY` (something to
   * stand on), or -Infinity. Lets players land on targets and fall when the
   * voxels under them are shot away.
   */
  supportUnder(px: number, pz: number, radius: number, maxY: number): number {
    if (!this.alive) return -Infinity;
    const b = this.bounds;
    if (px + radius < b.min.x || px - radius > b.max.x || pz + radius < b.min.z || pz - radius > b.max.z) return -Infinity;
    const s = this.cell;
    const x0 = Math.max(0, Math.floor((px - radius - this.origin.x) / s.x));
    const x1 = Math.min(this.nx - 1, Math.floor((px + radius - this.origin.x) / s.x));
    const z0 = Math.max(0, Math.floor((pz - radius - this.origin.z) / s.z));
    const z1 = Math.min(this.nz - 1, Math.floor((pz + radius - this.origin.z) / s.z));
    const yTop = Math.min(this.ny - 1, Math.floor((maxY - this.origin.y) / s.y + 0.001) - 1);
    let best = -Infinity;
    for (let z = z0; z <= z1; z++)
      for (let x = x0; x <= x1; x++) {
        const cx = Math.max(this.origin.x + x * s.x, Math.min(px, this.origin.x + (x + 1) * s.x));
        const cz = Math.max(this.origin.z + z * s.z, Math.min(pz, this.origin.z + (z + 1) * s.z));
        if ((cx - px) ** 2 + (cz - pz) ** 2 > radius * radius) continue;
        for (let y = yTop; y >= 0; y--)
          if (this.filled(x, y, z)) {
            best = Math.max(best, this.origin.y + (y + 1) * s.y);
            break;
          }
      }
    return best;
  }
}

/**
 * One destructible object: a small dense voxel grid with its own mesh.
 * At 12 voxels per metre grids are small (≤ ~21×33×21), so a face-culled rebuild
 * costs about a millisecond; it is only done on frames where the object was damaged.
 */
export class VoxelTarget extends VoxelGrid {
  readonly id: number;
  readonly colors: Uint32Array; // 0 = empty, else 0xRRGGBB | 0x1000000 flag
  readonly initialCount: number;
  count: number;
  /** Health points left. */
  hp: number;
  dirty = true;
  readonly mesh: THREE.Mesh;
  readonly center: THREE.Vector3;
  readonly name: string;

  constructor(
    id: number,
    name: string,
    nx: number,
    ny: number,
    nz: number,
    origin: THREE.Vector3,
    colors: Uint32Array,
    material: THREE.Material,
    /** World size of one voxel, metres. */
    voxel: number,
    readonly maxHp: number,
  ) {
    super(nx, ny, nz, origin, new THREE.Vector3(voxel, voxel, voxel));
    this.id = id;
    this.name = name;
    this.colors = colors;
    let c = 0;
    for (let i = 0; i < colors.length; i++) if (colors[i]) c++;
    this.initialCount = c;
    this.count = c;
    this.hp = maxHp;
    this.center = this.box.getCenter(new THREE.Vector3());
    this.mesh = new THREE.Mesh(new THREE.BufferGeometry(), material);
    this.mesh.position.copy(origin);
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    this.mesh.userData.target = this;
  }

  get integrity(): number {
    return Math.max(0, this.hp / this.maxHp);
  }

  get shouldExplode(): boolean {
    return this.alive && (this.hp <= 0 || this.count < this.initialCount * 0.05);
  }

  /** Takes health, and as large a part of its voxels around c. Like the craters, hits add up the same in any order. */
  hurt(c: THREE.Vector3, damage: number, seed: number, out?: RemovedVoxel[]) {
    if (!this.alive) return;
    this.hp -= damage;
    let r = Math.cbrt(0.29 * this.initialCount * Math.min(1, damage / this.maxHp)) * this.cell.x;
    const least = this.cell.x * 0.8;
    if (r < least) { // too little for a voxel each time: only now and then
      if (hash3(seed, 1, 2) > (r / least) ** 3) return;
      r = least;
    }
    this.carve(c, this.box.distanceToPoint(c) + r, seed, out);
  }

  idx(x: number, y: number, z: number): number {
    return x + this.nx * (z + this.nz * y);
  }

  protected get list() {
    return this.colors;
  }
  filled(x: number, y: number, z: number): boolean {
    return this.colors[this.idx(x, y, z)] !== 0;
  }
  colorAt(x: number, y: number, z: number): number {
    return this.colors[this.idx(x, y, z)] & 0xffffff;
  }
  protected empty(x: number, y: number, z: number) {
    this.colors[this.idx(x, y, z)] = 0;
    this.count--;
    this.dirty = true;
  }

  rebuild(): void {
    this.dirty = false;
    this.mesh.geometry.dispose();
    this.mesh.geometry = this.surface(0, this.nx, 0, this.ny, 0, this.nz);
  }

  /** Empties the grid; returns the voxels that were left (for debris). */
  shatter(out?: RemovedVoxel[]): void {
    if (out)
      for (let y = 0; y < this.ny; y++)
        for (let z = 0; z < this.nz; z++)
          for (let x = 0; x < this.nx; x++) if (this.filled(x, y, z)) out.push(this.removedAt(x, y, z));
    this.colors.fill(0);
    this.count = 0;
    this.alive = false;
    this.mesh.visible = false;
  }
}

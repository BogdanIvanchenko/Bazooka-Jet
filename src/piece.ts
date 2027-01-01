import * as THREE from 'three';
import type { Shape } from './scatter';
import { CLEAR, GLASS, GLOWS, glowOf } from './model';
import type { Terrain } from './terrain';
import type { Seat } from './joined';
import type { Fine } from './simpler';
import { VoxelGeometry, VoxelGrid, type RemovedVoxel } from './voxel';

let spare = new Uint32Array(0);
/** Room for `n` numbers, which the next one who asks gets too. */
function scratch(n: number): Uint32Array {
  if (spare.length < n) spare = new Uint32Array(n);
  return spare;
}

/** Which voxels hang together: each has the number of its lump, from 1. */
export function lumps(cells: Uint32Array, nx: number, ny: number, nz: number): { of: Uint32Array; sizes: number[] } {
  const of = new Uint32Array(cells.length), sizes = [0], area = nx * nz, top = area * (ny - 1), queue = scratch(cells.length);
  for (let i = 0; i < cells.length; i++) {
    if (!cells[i] || of[i]) continue;
    const no = sizes.length;
    let n = 1;
    queue[0] = i;
    of[i] = no;
    for (let q = 0; q < n; q++) {
      const j = queue[q], x = j % nx, z = ((j / nx) | 0) % nz;
      if (x && cells[j - 1] && !of[j - 1]) of[(queue[n++] = j - 1)] = no;
      if (x < nx - 1 && cells[j + 1] && !of[j + 1]) of[(queue[n++] = j + 1)] = no;
      if (z && cells[j - nx] && !of[j - nx]) of[(queue[n++] = j - nx)] = no;
      if (z < nz - 1 && cells[j + nx] && !of[j + nx]) of[(queue[n++] = j + nx)] = no;
      if (j >= area && cells[j - area] && !of[j - area]) of[(queue[n++] = j - area)] = no;
      if (j < top && cells[j + area] && !of[j + area]) of[(queue[n++] = j + area)] = no;
    }
    sizes.push(n);
  }
  return { of, sizes };
}

const simple = new WeakMap<Uint32Array, THREE.BufferGeometry[]>();
/** The simpler versions of a model were made elsewhere. */
export const knowSimple = (cells: Uint32Array, made: THREE.BufferGeometry[]) => void simple.set(cells, made);

/** What a piece belongs to: its number in one of the lists of the level. */
export type Origin = { patch?: number; line?: number; tree?: number; house?: number; vehicle?: number; road?: number; pole?: number; craft?: number };

/** A rock, or a piece of a drawn wall. It shares its model until it is damaged. */
export class VoxelPiece extends VoxelGrid {
  mesh: THREE.Mesh | null = null;
  seat: Seat | null = null; // it is drawn as a part of a larger mesh
  no = 0; // which one of the level it is
  looked = 0; // the last ray that came by
  /** Where it reports when something happened to it. */
  woken: Set<VoxelPiece> | null = null;
  private old = false;
  /** Voxels of it are gone, and nobody looked at that yet. */
  get dirty(): boolean {
    return this.old;
  }
  set dirty(on: boolean) {
    this.old = on;
    if (on) this.woken?.add(this);
  }
  changes = 0; // goes up with every voxel that is lost
  private shook = false;
  /** The ground near it broke. */
  get shaken(): boolean {
    return this.shook;
  }
  set shaken(on: boolean) {
    this.shook = on;
    if (on) this.woken?.add(this);
  }
  through = false; // characters walk through it
  wait = 0; // seconds of performance.now(): it isn't worked out again before then
  rush = false; // its mesh can't wait until there is time for it
  protected rooted = 1; // so many of the lowest layers hold up what is on them, or
  protected lies: ((i: number) => boolean) | null = null; // … all voxels that it says yes to
  protected whole = false; // it is always made again as one mesh
  /** Voxels with this mark break along with the ones next to them. */
  protected brittle = 0;
  private cracked: number[] = [];
  /** While it is set, only voxels that it says yes to can be shot away. */
  mask: ((i: number) => boolean) | null = null;
  /** The part of it that one sees through; a child of the mesh. */
  glass: THREE.Mesh | null = null;
  cracks = false; // that mesh isn't up to date
  private own = false;
  private anew = false;
  /** Of large ones only the blocks of voxels that were hit are made again: as meshes of their own, while they are left out of the first one. */
  private readonly hit = new Set<number>();
  private parts: Map<number, THREE.Mesh> | null = null;

  constructor(protected cells: Uint32Array, s: Shape, at: THREE.Vector3, voxel: number, readonly from: Origin, readonly slot: { mesh: THREE.InstancedMesh; i: number } | null) {
    super(s.nx, s.ny, s.nz, at, new THREE.Vector3(voxel, voxel, voxel));
  }

  /** For models of one's own: they may have glass, and voxels that glow. */
  special(): this {
    let all = 0;
    for (const c of this.cells) all |= c;
    this.glassy = !!(all & CLEAR);
    if (this.glassy) this.brittle = CLEAR;
    if (glowOf(all)) this.shine = (x, y, z) => GLOWS[glowOf(this.cells[this.idx(x, y, z)])];
    return this;
  }
  get glows(): boolean {
    return !!this.shine;
  }
  /** Is it glass, one sees through or not? */
  isGlass(x: number, y: number, z: number): boolean {
    return (this.cells[this.idx(x, y, z)] & (GLASS | CLEAR)) !== 0;
  }
  protected clear(x: number, y: number, z: number): boolean {
    return (this.cells[this.idx(x, y, z)] & CLEAR) !== 0;
  }
  protected pane(x: number, y: number, z: number): boolean {
    return (this.cells[this.idx(x, y, z)] & GLASS) !== 0;
  }
  /** Mesh of what one sees through, or null. */
  glassGeometry(x0 = 0, x1 = this.nx, y0 = 0, y1 = this.ny, z0 = 0, z1 = this.nz): THREE.BufferGeometry | null {
    return this.glassy ? this.surface(x0, x1, y0, y1, z0, z1, true, true) : null;
  }

  /** A place in the world as the grid sees it: only another one if it moves. */
  rest(p: THREE.Vector3): THREE.Vector3 {
    return p;
  }
  world(p: THREE.Vector3): THREE.Vector3 {
    return p;
  }
  /** How far a place is from the box around it, metres. */
  gap(p: THREE.Vector3): number {
    return this.bounds.distanceToPoint(this.rest(p));
  }
  /** The numbers of the voxels right at a place. */
  *around(p: THREE.Vector3): Generator<number> {
    if (!this.alive || this.gap(p) > 0.1) return;
    const { origin: o, cell: s } = this, q = this.rest(p), x = Math.floor((q.x - o.x) / s.x), y = Math.floor((q.y - o.y) / s.y), z = Math.floor((q.z - o.z) / s.z);
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let c = -1; c <= 1; c++) if (this.solid(x + a, y + b, z + c)) yield this.idx(x + a, y + b, z + c);
  }
  /** Is there glass at a place, or a thin bar between two panes? */
  glazed(p: THREE.Vector3): boolean {
    const { origin: o, cell: s } = this, q = this.rest(p), x = Math.floor((q.x - o.x) / s.x), y = Math.floor((q.y - o.y) / s.y), z = Math.floor((q.z - o.z) / s.z);
    return this.solid(x, y, z) && (this.isGlass(x, y, z) || this.bar(x, y, z));
  }
  private bar(x: number, y: number, z: number): boolean {
    const far = Math.ceil(0.12 / this.cell.x), side = (a: number, b: number, c: number) => {
      for (let k = 1; k <= far; k++) if (this.solid(x + a * k, y + b * k, z + c * k) && this.isGlass(x + a * k, y + b * k, z + c * k)) return true;
      return false;
    };
    return [[1, 0, 0], [0, 1, 0], [0, 0, 1]].some(([a, b, c]) => side(a, b, c) && side(-a, -b, -c));
  }
  /** Something flies through its glass: the panes that are less than `r` metres away break as a whole, with the bars between them there. */
  smash(p: THREE.Vector3, r: number, out?: RemovedVoxel[]): boolean {
    const { origin: o, cell: s, nx, ny, nz } = this, q = this.rest(p), n = Math.ceil(r / s.x), [X, Y, Z] = [(q.x - o.x) / s.x, (q.y - o.y) / s.y, (q.z - o.z) / s.z].map(Math.floor);
    const gone = new Set<number>();
    for (let y = Y - n; y <= Y + n; y++) for (let z = Z - n; z <= Z + n; z++) for (let x = X - n; x <= X + n; x++) {
      if (!this.solid(x, y, z) || Math.hypot(o.x + (x + 0.5) * s.x - q.x, o.y + (y + 0.5) * s.y - q.y, o.z + (z + 0.5) * s.z - q.z) > r) continue;
      if (this.isGlass(x, y, z) || this.bar(x, y, z)) gone.add(this.idx(x, y, z));
    }
    for (const i of gone) { // (it grows on the way)
      const x = i % nx, z = Math.floor(i / nx) % nz, y = Math.floor(i / (nx * nz));
      if (!this.isGlass(x, y, z)) continue;
      for (const [a, b, c] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) {
        const u = x + a, v = y + b, w = z + c;
        if (u >= 0 && v >= 0 && w >= 0 && u < nx && v < ny && w < nz && this.solid(u, v, w) && this.isGlass(u, v, w)) gone.add(this.idx(u, v, w));
      }
    }
    if (gone.size) this.release((i) => gone.has(i), out);
    return gone.size > 0;
  }
  /** Lets go of all voxels that `goes` says yes to. */
  release(goes: (i: number) => boolean, out?: RemovedVoxel[]) {
    const { nx, nz } = this;
    for (let i = 0; i < this.cells.length; i++) {
      if (!this.cells[i] || !goes(i)) continue;
      const x = i % nx, z = Math.floor(i / nx) % nz, y = Math.floor(i / (nx * nz));
      out?.push(this.removedAt(x, y, z));
      this.empty(x, y, z);
    }
  }

  protected idx(x: number, y: number, z: number): number {
    return x + this.nx * (z + this.nz * y);
  }
  protected get list() {
    return this.cells;
  }
  filled(x: number, y: number, z: number): boolean {
    return this.cells[this.idx(x, y, z)] !== 0;
  }
  has(i: number): boolean {
    return this.cells[i] !== 0;
  }
  colorAt(x: number, y: number, z: number): number {
    return this.cells[this.idx(x, y, z)] & 0xffffff;
  }
  protected empty(x: number, y: number, z: number) {
    this.touch(x, y, z);
    const i = this.idx(x, y, z);
    if (this.cells[i] & this.brittle) this.cracked.push(i);
    this.cells[i] = 0;
  }
  /** This voxel is about to change. */
  private touch(x: number, y: number, z: number) {
    if (!this.own) {
      this.cells = this.cells.slice();
      this.own = true;
    }
    this.dirty = true;
    this.changes++;
    // the voxels next to it show now, or are lit differently
    const far = (k: number) => (k + 1) & 14; // 0 for those at the edge of their block
    if (far(x) && far(y) && far(z)) return void this.hit.add(this.block(x, y, z));
    for (let q = 0; q < 8; q++) this.hit.add(this.block(q & 1 ? Math.min(this.nx - 1, x + 1) : Math.max(0, x - 1), q & 2 ? Math.min(this.ny - 1, y + 1) : Math.max(0, y - 1), q & 4 ? Math.min(this.nz - 1, z + 1) : Math.max(0, z - 1)));
  }
  /** Puts voxels where there are none. */
  fill(cells: number[], colors: number[]) {
    const { nx, nz } = this;
    cells.forEach((i, k) => {
      if (this.cells[i]) return;
      const x = i % nx, z = Math.floor(i / nx) % nz, y = Math.floor(i / (nx * nz));
      this.touch(x, y, z);
      this.cells[i] = colors[k];
    });
  }
  protected yields(x: number, y: number, z: number): boolean {
    return !this.mask || this.mask(this.idx(x, y, z));
  }
  carve(c: THREE.Vector3, r: number, seed: number, out?: RemovedVoxel[]): number {
    // glass gives way even where walls hardly do
    const n = super.carve(c, this.brittle ? Math.max(r, this.cell.x * 0.8) : r, seed, out), { nx, ny, nz } = this;
    for (let i = this.cracked.pop(); i !== undefined; i = this.cracked.pop()) {
      const x = i % nx, z = Math.floor(i / nx) % nz, y = Math.floor(i / (nx * nz));
      for (const [a, b, d] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) {
        const X = x + a, Y = y + b, Z = z + d;
        if (X < 0 || Y < 0 || Z < 0 || X >= nx || Y >= ny || Z >= nz || !(this.cells[this.idx(X, Y, Z)] & this.brittle) || !this.yields(X, Y, Z)) continue;
        out?.push(this.removedAt(X, Y, Z));
        this.empty(X, Y, Z);
      }
    }
    return n;
  }
  private block(x: number, y: number, z: number): number {
    return (x >> 4) + 64 * ((y >> 4) + 64 * (z >> 4));
  }

  blocksCircle(px: number, pz: number, radius: number, yMin: number, yMax: number): boolean {
    return !this.through && super.blocksCircle(px, pz, radius, yMin, yMax);
  }
  supportUnder(px: number, pz: number, radius: number, maxY: number): number {
    return this.through ? -Infinity : super.supportUnder(px, pz, radius, maxY);
  }

  geometry(x0 = 0, x1 = this.nx, y0 = 0, y1 = this.ny, z0 = 0, z1 = this.nz): THREE.BufferGeometry {
    return this.surface(x0, x1, y0, y1, z0, z1, true);
  }

  /** Its voxels, for simpler.ts. */
  fine(): Fine {
    return { cells: this.cells, nx: this.nx, ny: this.ny, nz: this.nz, voxel: this.cell.x, burnt: null, airy: this.airy };
  }
  indoors: Uint8Array | null = null;
  protected airy = false;
  /** What a mesh of it needs besides places and colours. */
  dress(g: THREE.BufferGeometry): THREE.BufferGeometry {
    return g;
  }
  /** Its simpler versions as long as it is whole. All of the same model share them. */
  get simple(): THREE.BufferGeometry[] | null {
    return simple.get(this.cells) ?? null;
  }
  set simple(g: THREE.BufferGeometry[]) {
    simple.set(this.cells, g);
  }

  /** Not all blocks that were hit are drawn as they are now. */
  get behind(): boolean {
    return this.hit.size > 0;
  }
  /** Brings the mesh in line with the voxels, as far as it gets `until` then (performance.now()). False if it has to be made anew as a whole. */
  patch(until = Infinity): boolean {
    const m = this.mesh;
    if (!m || this.anew || this.whole || this.cells.length < 8000) {
      if (m && this.anew) this.join(m);
      this.anew = false;
      this.hit.clear();
      return false;
    }
    if (!this.parts) {
      // the same corners, but some sides of it will be left out
      const all = m.geometry as VoxelGeometry, g = m.userData.own ? all : new VoxelGeometry(all.sides);
      if (g !== all) {
        for (const [name, a] of Object.entries(all.attributes)) g.setAttribute(name, a);
        g.boundingSphere = all.boundingSphere!.clone();
        g.userData = all.userData;
      }
      this.parts = new Map();
      m.geometry = g;
    }
    const fresh = new Set<number>();
    for (const b of this.hit) {
      const x = 16 * (b & 63), y = 16 * ((b >> 6) & 63), z = 16 * (b >> 12), geo = this.geometry(x, x + 16, y, y + 16, z, z + 16), old = this.parts.get(b);
      this.hit.delete(b);
      if (old) {
        old.geometry.dispose();
        old.geometry = geo;
      } else {
        fresh.add(b);
        const part = new THREE.Mesh(geo, m.material);
        part.castShadow = part.receiveShadow = true;
        part.customDepthMaterial = m.customDepthMaterial;
        m.add(part);
        this.parts.set(b, part);
      }
      if (performance.now() > until) break;
    }
    if (fresh.size) {
      const g = m.geometry as VoxelGeometry, { blocks } = g.userData as { blocks: Uint32Array };
      for (let i = 0; i < blocks.length; i += 3) if (fresh.has(blocks[i])) g.drop(blocks[i + 1], blocks[i + 2]);
    }
    return true;
  }

  /** All of its voxels may have changed. */
  protected redraw() {
    this.own = this.dirty = this.anew = true;
    this.changes++;
  }
  /** One mesh again, whose geometry is about to be replaced. */
  private join(m: THREE.Mesh) {
    const parts = [...(this.parts?.values() ?? [])];
    this.freeBlocks();
    m.remove(...parts);
    m.userData.own = false;
  }

  /** Lets go of meshes that no other one shares. */
  free() {
    if (this.glass?.userData.own) this.glass.geometry.dispose();
    this.glass = null;
    this.freeBlocks();
  }
  private freeBlocks() {
    if (!this.mesh || !this.parts) return;
    const g = this.mesh.geometry;
    if (!this.mesh.userData.own) for (const name of Object.keys(g.attributes)) g.deleteAttribute(name); // others use them too
    g.dispose();
    for (const p of this.parts.values()) p.geometry.dispose();
    this.parts = null;
  }

  /** Lets go of what is no longer connected to its bottom, or of all of it if the ground below is gone. */
  settle(terrain: Terrain, out: RemovedVoxel[]) {
    if (this.shaken && !this.held(terrain)) this.drop(null, out);
    this.shaken = false;
    if (!this.dirty) return;
    const { nx, ny, nz, cells } = this, area = nx * nz, top = area * (ny - 1), seen = new Uint8Array(cells.length), queue = scratch(cells.length);
    let n = 0;
    const { lies } = this;
    for (let i = 0; i < (lies ? ny : Math.min(ny, this.rooted)) * area; i++) if (cells[i] && (!lies || lies(i))) seen[(queue[n++] = i)] = 1;
    while (n) {
      const i = queue[--n], x = i % nx, z = ((i / nx) | 0) % nz;
      if (x && cells[i - 1] && !seen[i - 1]) seen[(queue[n++] = i - 1)] = 1;
      if (x < nx - 1 && cells[i + 1] && !seen[i + 1]) seen[(queue[n++] = i + 1)] = 1;
      if (z && cells[i - nx] && !seen[i - nx]) seen[(queue[n++] = i - nx)] = 1;
      if (z < nz - 1 && cells[i + nx] && !seen[i + nx]) seen[(queue[n++] = i + nx)] = 1;
      if (i >= area && cells[i - area] && !seen[i - area]) seen[(queue[n++] = i - area)] = 1;
      if (i < top && cells[i + area] && !seen[i + area]) seen[(queue[n++] = i + area)] = 1;
    }
    this.drop(seen, out);
    this.cracked.length = 0;
    this.alive = seen.includes(1);
  }

  protected held(t: Terrain): boolean {
    const { origin: o, cell: s } = this, p = new THREE.Vector3(0, o.y + s.y / 2, 0);
    for (let z = 0; z < this.nz; z += 2) for (let x = 0; x < this.nx; x += 2) {
      if (this.filled(x, 0, z) && (t.solid(p.set(o.x + (x + 0.5) * s.x, p.y, o.z + (z + 0.5) * s.z)) || t.holds(p.x, o.y, p.z))) return true;
    }
    return false;
  }

  protected drop(keep: Uint8Array | null, out: RemovedVoxel[]) {
    const { nx, nz } = this, n = this.cells.length;
    for (let i = 0; i < n; i++) {
      if (!this.cells[i] || (keep && keep[i])) continue;
      const x = i % nx, z = Math.floor(i / nx) % nz, y = Math.floor(i / (nx * nz));
      out.push(this.removedAt(x, y, z));
      this.empty(x, y, z);
    }
  }
}

/** Mesh of a whole model. `hidden`: places that one only sees from close by, see hidden.ts. */
export function meshOf(s: Shape & { voxel: number }, hidden: Uint8Array | null = null) {
  const p = new VoxelPiece(s.cells, s, new THREE.Vector3(), s.voxel, {}, null);
  p.indoors = hidden;
  return p.geometry();
}

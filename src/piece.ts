import * as THREE from 'three';
import type { Shape } from './scatter';
import { CLEAR, GLOWS, glowOf } from './model';
import type { Terrain } from './terrain';
import { VoxelGrid, type RemovedVoxel } from './voxel';

/** Which voxels hang together: each has the number of its lump, from 1. */
export function lumps(cells: Uint32Array, nx: number, ny: number, nz: number): { of: Uint32Array; sizes: number[] } {
  const of = new Uint32Array(cells.length), sizes = [0], area = nx * nz, queue: number[] = [];
  for (let i = 0; i < cells.length; i++) {
    if (!cells[i] || of[i]) continue;
    const no = sizes.length, visit = (k: number) => {
      if (!cells[k] || of[k]) return;
      of[k] = no;
      queue.push(k);
    };
    queue.length = 0;
    visit(i);
    for (let q = 0; q < queue.length; q++) {
      const j = queue[q], x = j % nx, z = Math.floor(j / nx) % nz;
      if (x) visit(j - 1);
      if (x < nx - 1) visit(j + 1);
      if (z) visit(j - nx);
      if (z < nz - 1) visit(j + nx);
      if (j >= area) visit(j - area);
      if (j < area * (ny - 1)) visit(j + area);
    }
    sizes.push(queue.length);
  }
  return { of, sizes };
}

/** What a piece belongs to: its number in one of the lists of the level. */
export type Origin = { patch?: number; line?: number; tree?: number; house?: number; vehicle?: number; road?: number; pole?: number; craft?: number };

/** A rock, or a piece of a drawn wall. It shares its model until it is damaged. */
export class VoxelPiece extends VoxelGrid {
  mesh: THREE.Mesh | null = null;
  dirty = false;
  changes = 0; // goes up with every voxel that is lost
  shaken = false; // the ground near it broke
  through = false; // characters walk through it
  wait = 0; // seconds of performance.now(): it isn't worked out again before then
  protected rooted = 1; // so many of the lowest layers hold up what is on them
  protected whole = false; // it is always made again as one mesh
  /** Voxels with this mark break along with the ones next to them. */
  protected brittle = 0;
  private cracked: number[] = [];
  /** While it is set, only voxels that it says yes to can be shot away. */
  mask: ((i: number) => boolean) | null = null;
  /** The part of it that one sees through; a child of the mesh. */
  glass: THREE.Mesh | null = null;
  private own = false;
  private anew = false;
  /** Of large ones only the blocks of voxels that were hit are made again: as meshes of their own, while they are left out of the first one. */
  private readonly hit = new Set<number>();
  private parts: Map<number, THREE.Mesh> | null = null;
  private quads = new Uint32Array(0); // the block of every side of a voxel in the first mesh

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
  protected clear(x: number, y: number, z: number): boolean {
    return (this.cells[this.idx(x, y, z)] & CLEAR) !== 0;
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
    if (!this.own) {
      this.cells = this.cells.slice();
      this.own = true;
    }
    const i = this.idx(x, y, z);
    if (this.cells[i] & this.brittle) this.cracked.push(i);
    this.cells[i] = 0;
    this.dirty = true;
    this.changes++;
    // the voxels next to it show now, or are lit differently
    for (let q = 0; q < 8; q++) this.hit.add(this.block(q & 1 ? Math.min(this.nx - 1, x + 1) : Math.max(0, x - 1), q & 2 ? Math.min(this.ny - 1, y + 1) : Math.max(0, y - 1), q & 4 ? Math.min(this.nz - 1, z + 1) : Math.max(0, z - 1)));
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

  /** Brings the mesh in line with the voxels. False if it has to be made anew as a whole. */
  patch(): boolean {
    const m = this.mesh;
    if (!m || this.anew || this.whole || this.cells.length < 8000) {
      if (m && this.anew) this.join(m);
      this.anew = false;
      this.hit.clear();
      return false;
    }
    if (!this.parts) {
      // the same vertices, but an index of its own
      const all = m.geometry, g = m.userData.own ? all : new THREE.BufferGeometry(), p = all.getAttribute('position').array, n = all.getAttribute('normal').array, c = this.cell;
      for (const [name, a] of Object.entries(all.attributes)) g.setAttribute(name, a);
      const index = all.index!.clone();
      index.setUsage(THREE.DynamicDrawUsage);
      g.setIndex(index);
      g.boundingSphere = all.boundingSphere!.clone();
      this.quads = new Uint32Array(index.count / 6);
      for (let q = 0; q < this.quads.length; q++) {
        const at = [0, 1, 2].map((k) => {
          const i = 12 * q + k, s = c.getComponent(k); // the middle of the four corners, half a voxel inwards
          return Math.floor((p[i] + p[i + 3] + p[i + 6] + p[i + 9]) / (4 * s) - n[i] * 0.5);
        });
        this.quads[q] = this.block(at[0], at[1], at[2]);
      }
      this.parts = new Map();
      m.geometry = g;
    }
    const index = m.geometry.index!, fresh = [...this.hit].filter((b) => !this.parts!.has(b));
    if (fresh.length) {
      const gone = new Set(fresh);
      for (let q = 0; q < this.quads.length; q++) if (gone.has(this.quads[q])) (index.array as Uint32Array).fill(0, 6 * q, 6 * q + 6);
      index.needsUpdate = true;
    }
    for (const b of this.hit) {
      const x = 16 * (b & 63), y = 16 * ((b >> 6) & 63), z = 16 * (b >> 12), geo = this.geometry(x, x + 16, y, y + 16, z, z + 16), old = this.parts.get(b);
      if (old) {
        old.geometry.dispose();
        old.geometry = geo;
        continue;
      }
      const part = new THREE.Mesh(geo, m.material);
      part.castShadow = part.receiveShadow = true;
      part.customDepthMaterial = m.customDepthMaterial;
      m.add(part);
      this.parts.set(b, part);
    }
    this.hit.clear();
    return true;
  }

  /** All of its voxels may have changed. */
  protected redraw() {
    this.own = this.dirty = this.anew = true;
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
    const { nx, ny, nz, cells } = this, seen = new Uint8Array(cells.length), queue: number[] = [];
    const visit = (i: number) => {
      if (!cells[i] || seen[i]) return;
      seen[i] = 1;
      queue.push(i);
    };
    for (let i = 0; i < Math.min(ny, this.rooted) * nx * nz; i++) visit(i);
    for (let i = queue.pop(); i !== undefined; i = queue.pop()) {
      const x = i % nx, z = Math.floor(i / nx) % nz, y = Math.floor(i / (nx * nz));
      if (x) visit(i - 1);
      if (x < nx - 1) visit(i + 1);
      if (z) visit(i - nx);
      if (z < nz - 1) visit(i + nx);
      if (y) visit(i - nx * nz);
      if (y < ny - 1) visit(i + nx * nz);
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
    this.release((i) => !keep?.[i], out);
  }
}

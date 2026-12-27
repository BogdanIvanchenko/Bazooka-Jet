import * as THREE from 'three';
import { BARE, BLADES, GrassMotion, type Tuft, type Walker } from './grass';
import { CONFIG } from './config';
import type { Felled } from './felling';
import type { LevelData } from './leveldata';
import type { Beam } from './light';
import { SCENERY, lineCurve, patchSpots, rockShape, wallPieces, type PatchDef, type Shape, type Spot } from './scatter';
import type { Terrain } from './terrain';
import type { Shedding } from './leaves';
import { SOFT, addSway, treeMat, treeShadow, treeShape, type TreeDef, type TreeLook, type TreeShape } from './tree';
import { VoxelGrid, hash3, type RemovedVoxel } from './voxel';

/** What the scenery is made from, and what it keeps clear of. */
export type SceneryDef = Pick<LevelData, 'patches' | 'lines' | 'designs' | 'objectRes' | 'water'> & {
  trees: { x: number; z: number; trunk: number }[]; // with all their settings, unless
  drawTrees?: false; // … the editor draws them itself
  walls: { x: number; z: number; sx: number; sz: number }[];
  targets: { x: number; z: number }[];
  spawns: { x: number; z: number }[];
};

const TILE = 4; // metres
const ROCKS = 10; // different rocks per patch and size

/** A rock, or a piece of a drawn wall. It shares its model until it is damaged. */
export class VoxelPiece extends VoxelGrid {
  mesh: THREE.Mesh | null = null;
  dirty = false;
  shaken = false; // the ground near it broke
  private own = false;
  /** Of large ones only the blocks of voxels that were hit are made again: as meshes of their own, while they are left out of the first one. */
  private readonly hit = new Set<number>();
  private parts: Map<number, THREE.Mesh> | null = null;
  private quads = new Uint32Array(0); // the block of every side of a voxel in the first mesh

  constructor(protected cells: Uint32Array, s: Shape, at: THREE.Vector3, voxel: number, readonly from: { patch?: number; line?: number; tree?: number }, readonly slot: { mesh: THREE.InstancedMesh; i: number } | null) {
    super(s.nx, s.ny, s.nz, at, new THREE.Vector3(voxel, voxel, voxel));
  }

  private idx(x: number, y: number, z: number): number {
    return x + this.nx * (z + this.nz * y);
  }
  filled(x: number, y: number, z: number): boolean {
    return this.cells[this.idx(x, y, z)] !== 0;
  }
  colorAt(x: number, y: number, z: number): number {
    return this.cells[this.idx(x, y, z)] & 0xffffff;
  }
  protected empty(x: number, y: number, z: number) {
    if (!this.own) {
      this.cells = this.cells.slice();
      this.own = true;
    }
    this.cells[this.idx(x, y, z)] = 0;
    this.dirty = true;
    // the voxels next to it show now, or are lit differently
    for (let q = 0; q < 8; q++) this.hit.add(this.block(q & 1 ? Math.min(this.nx - 1, x + 1) : Math.max(0, x - 1), q & 2 ? Math.min(this.ny - 1, y + 1) : Math.max(0, y - 1), q & 4 ? Math.min(this.nz - 1, z + 1) : Math.max(0, z - 1)));
  }
  private block(x: number, y: number, z: number): number {
    return (x >> 4) + 64 * ((y >> 4) + 64 * (z >> 4));
  }

  geometry(x0 = 0, x1 = this.nx, y0 = 0, y1 = this.ny, z0 = 0, z1 = this.nz): THREE.BufferGeometry {
    return this.surface(x0, x1, y0, y1, z0, z1, true);
  }

  /** Brings the mesh in line with the voxels. False if it has to be made anew as a whole. */
  patch(): boolean {
    const m = this.mesh;
    if (!m || this.cells.length < 8000) {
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

  /** Lets go of meshes that no other one shares. */
  free() {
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
    for (let i = 0; i < nx * nz; i++) visit(i);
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
    this.alive = seen.includes(1);
  }

  protected held(t: Terrain): boolean {
    const { origin: o, cell: s } = this, p = new THREE.Vector3(0, o.y + s.y / 2, 0);
    for (let z = 0; z < this.nz; z += 2) for (let x = 0; x < this.nx; x += 2) {
      if (this.filled(x, 0, z) && t.solid(p.set(o.x + (x + 0.5) * s.x, p.y, o.z + (z + 0.5) * s.z))) return true;
    }
    return false;
  }

  private drop(keep: Uint8Array | null, out: RemovedVoxel[]) {
    for (let y = 0; y < this.ny; y++) for (let z = 0; z < this.nz; z++) for (let x = 0; x < this.nx; x++) {
      if (!this.filled(x, y, z) || keep?.[this.idx(x, y, z)]) continue;
      out.push(this.removedAt(x, y, z));
      this.empty(x, y, z);
    }
  }
}

const REMESH = 0.12; // seconds between two updates of a tree that is shot at, as it takes a while

const BLOW = 0.6; // metres: hits on a trunk this close to each other add up
const middles = new WeakMap<Uint32Array, Float32Array>();
/** Where the middle of the trunk is in each layer of voxels: x, z. */
function trunkOf(s: TreeShape): Float32Array {
  let m = middles.get(s.cells);
  if (m) return m;
  middles.set(s.cells, (m = new Float32Array(s.ny * 2).fill(NaN)));
  for (let y = 0; y < s.ny; y++) {
    let sx = 0, sz = 0, n = 0;
    for (let z = 0; z < s.nz; z++) for (let x = 0; x < s.nx; x++) {
      const c = s.cells[x + s.nx * (z + s.nz * y)];
      if (!c || c & SOFT) continue;
      sx += x;
      sz += z;
      n++;
    }
    if (n) m.set([sx / n, sz / n], y * 2);
  }
  return m;
}

/** A tree. Only its trunk stops players. */
export class TreePiece extends VoxelPiece {
  private hard = false; // only the trunk counts now
  private spare = 0; // what a hole leaves alone: 1 the trunk, 2 only its core
  private readonly blows: [y: number, damage: number][] = []; // on the trunk
  private struck = new THREE.Vector3(); // where the last blow came from
  /** Parts that have just come off, until the scenery takes them. The tree is still drawn whole until they are `ready` to fall. */
  readonly felled: Felled[] = [];
  wait = 0;
  look: TreeLook | null = null; // for its falling leaves

  constructor(private readonly shape: TreeShape, private readonly sway: number, at: THREE.Vector3, tree: number) {
    super(shape.cells, shape, at, shape.voxel, { tree }, null);
  }
  filled(x: number, y: number, z: number): boolean {
    const c = this.cells[x + this.nx * (z + this.nz * y)];
    return c !== 0 && !(this.hard && c & SOFT) && !(this.spare && !(c & SOFT) && (this.spare === 1 || this.core(x, y, z)));
  }
  isWood(x: number, y: number, z: number): boolean {
    return this.trunk(() => this.solid(x, y, z));
  }
  private core(x: number, y: number, z: number): boolean {
    const m = trunkOf(this.shape);
    return Math.abs(x - m[y * 2]) < 1.6 && Math.abs(z - m[y * 2 + 1]) < 1.6;
  }

  /** A hit of a size that says how strong it is, which makes holes of radius `hole`. Leaves and branches go at once, the trunk only gives way after enough of them. */
  strike(c: THREE.Vector3, r: number, hole: number, seed: number, out?: RemovedVoxel[]) {
    const { origin: o, nx, ny, nz } = this, v = this.cell.x, blast = hole > 1, full = Math.max(1.6 * v, 0.35 * hole), reach = blast ? hole : full;
    let near = Infinity, high = 0;
    const lo = (p: number, q: number) => Math.max(0, Math.floor((p - reach - q) / v)), hi = (p: number, q: number, n: number) => Math.min(n - 1, Math.floor((p + reach - q) / v));
    for (let y = lo(c.y, o.y); y <= hi(c.y, o.y, ny); y++) for (let z = lo(c.z, o.z); z <= hi(c.z, o.z, nz); z++) for (let x = lo(c.x, o.x); x <= hi(c.x, o.x, nx); x++) {
      const k = this.cells[x + nx * (z + nz * y)];
      if (!k || k & SOFT) continue;
      const d = Math.hypot(o.x + (x + 0.5) * v - c.x, o.y + (y + 0.5) * v - c.y, o.z + (z + 0.5) * v - c.z);
      if (d >= near) continue;
      near = d;
      high = y;
    }
    this.spare = 1;
    this.carve(c, hole, seed, out);
    this.spare = 0;
    if (near > reach) return;
    this.spare = 2;
    this.carve(c, blast ? hole : hole / 2, seed, out);
    this.spare = 0;
    // the damage a bullet with holes of this size does
    this.blows.push([high * v, 10 * (r / 0.4) ** 3 * (near <= full ? 1 : 1 - near / hole)]);
    this.struck.copy(c);
    const sum = this.blows.reduce((n, [y, d]) => n + (Math.abs(y - high * v) < BLOW ? d : 0), 0), thick = THREE.MathUtils.clamp((this.look?.trunk ?? 0.4) / 0.4, 0.4, 3);
    if (sum >= CONFIG.objects.tree.trunk * thick) this.break(high, seed, out);
  }

  /** The trunk breaks in a layer: all that hangs on it above falls. */
  private break(layer: number, seed: number, out?: RemovedVoxel[]) {
    const { cells, nx, ny, nz } = this, v = this.cell.x, area = nx * nz, half = Math.max(1, Math.round(0.1 / v)), y = Math.max(Math.ceil(this.shape.y / v) + half, layer);
    this.wait = 0; // is drawn at once, unless something falls
    this.blows.length = 0;
    for (let i = (y - half) * area; i < Math.min(ny, y + half + 1) * area; i++) {
      if (!cells[i] || cells[i] & SOFT) continue;
      const x = i % nx, z = Math.floor(i / nx) % nz, h = Math.floor(i / area);
      // splinters stay on both sides
      if (h !== y && hash3(x, h, z, seed) < 0.45) continue;
      out?.push(this.removedAt(x, h, z));
      this.empty(x, h, z);
    }
    // branches and leaves go with the part of the trunk that is closer along the wood
    const side = new Uint8Array(cells.length), queue: number[] = [];
    let tall = 0;
    for (let i = 0; i < cells.length; i++) if (this.cells[i] && !(this.cells[i] & SOFT)) {
      const h = Math.floor(i / area);
      side[i] = h > y ? 2 : 1;
      if (h > y) tall = h - y;
      queue.push(i);
    }
    if (tall * v < 0.4) return; // only crumbs
    for (let q = 0; q < queue.length; q++) {
      const i = queue[q], x = i % nx, z = Math.floor(i / nx) % nz, h = Math.floor(i / area), go = (j: number) => {
        if (!this.cells[j] || side[j]) return;
        side[j] = side[i];
        queue.push(j);
      };
      if (x) go(i - 1);
      if (x < nx - 1) go(i + 1);
      if (z) go(i - nx);
      if (z < nz - 1) go(i + nx);
      if (h) go(i - area);
      if (h < ny - 1) go(i + area);
    }
    this.fell((i) => side[i] === 2, y, seed);
  }

  /** Takes a part out of the tree and lets it fall away from the last hit. */
  private fell(goes: (i: number) => boolean, y: number, seed: number) {
    const { nx, nz, shape, origin: o } = this, v = this.cell.x, cells = new Uint32Array(this.cells.length);
    let mx = 0, mz = 0, n = 0;
    for (let i = 0; i < cells.length; i++) if (this.cells[i] && goes(i)) {
      cells[i] = this.cells[i];
      const x = i % nx, z = Math.floor(i / nx) % nz;
      mx += x;
      mz += z;
      n++;
      this.empty(x, Math.floor(i / (nx * nz)), z);
    }
    if (!n) return;
    const m = trunkOf(shape), at = new THREE.Vector3(o.x + ((Number.isNaN(m[y * 2]) ? mx / n : m[y * 2]) + 0.5) * v, o.y + (y + 0.5) * v, o.z + ((Number.isNaN(m[y * 2 + 1]) ? mz / n : m[y * 2 + 1]) + 0.5) * v);
    const dir = at.clone().sub(this.struck).setY(0), a = hash3(1, 2, 3, seed) * 2 * Math.PI;
    if (dir.length() < 0.03) dir.set(Math.cos(a), 0, Math.sin(a));
    dir.normalize();
    // and to the side where its crown is heavier
    dir.add(new THREE.Vector3(o.x + (mx / n) * v - at.x, 0, o.z + (mz / n) * v - at.z).multiplyScalar(0.5));
    if (dir.length() < 0.1) dir.set(Math.cos(a), 0, Math.sin(a));
    this.felled.push({ shape: { ...shape, cells }, origin: o.clone(), sway: this.sway, at, dir: dir.normalize(), ready: () => (this.wait = 0) });
    this.wait = Infinity;
  }

  settle(terrain: Terrain, out: RemovedVoxel[]) {
    // the ground below is gone: it falls as a whole
    if (this.shaken && !this.held(terrain)) this.fell(() => true, Math.ceil(this.shape.y / this.cell.x), 1);
    this.shaken = false;
    if (this.wait !== Infinity) super.settle(terrain, out);
  }
  private trunk<T>(run: () => T): T {
    this.hard = true;
    const v = run();
    this.hard = false;
    return v;
  }
  blocksCircle(...a: [number, number, number, number, number]): boolean {
    return this.trunk(() => super.blocksCircle(...a));
  }
  supportUnder(...a: [number, number, number, number]): number {
    return this.trunk(() => super.supportUnder(...a));
  }
  /** What leaves can still come off. */
  sheds(look: TreeLook): Shedding {
    return { look, cells: this.cells, nx: this.nx, ny: this.ny, nz: this.nz, voxel: this.cell.x, origin: this.origin };
  }
  geometry(...range: number[]): THREE.BufferGeometry {
    return addSway(super.geometry(...range), this.shape, this.sway);
  }
}

const trees = new Map<string, { shape: TreeShape; geo: THREE.BufferGeometry }>();
/** The model of a tree, made once. */
export function treeModel(t: TreeLook) {
  const { type, h, w, trunk, bare, leaves, branches, forks, rise, bend, sway, voxel, leaf, leaf2, bark, bark2, seed, turn } = t, key = [type, h, w, trunk, bare, leaves, branches, forks, rise, bend, sway, voxel, leaf, leaf2, bark, bark2, seed, turn].join('/');
  let m = trees.get(key);
  if (m) trees.delete(key); // to the end: it was used last
  else {
    const shape = treeShape(t);
    m = { shape, geo: new TreePiece(shape, sway, new THREE.Vector3(), 0).geometry() };
    // what is still drawn comes back by itself
    if (trees.size > 170) for (const [k, old] of trees) {
      old.geo.dispose();
      trees.delete(k);
      break;
    }
  }
  trees.set(key, m);
  return { key, ...m };
}
/** Height the foot of a tree is at: on the ground, but not in the air next to a cliff. */
export const treeFoot = (floor: number, low: number) => Math.min(floor, low + 0.3);

const models = new Map<string, { shape: Shape; geo: THREE.BufferGeometry }>();
/** The model of a rock, made once. */
function rockModel(p: PatchDef, s: Spot, res: number) {
  const size = Math.max(0.15, Math.round(s.size * 10) / 10), kind = s.id % ROCKS, key = [kind, size, res, p.color, p.color2].join('/');
  let m = models.get(key);
  if (!m) {
    const shape = rockShape(kind, size, res, p.color, p.color2), one = new VoxelPiece(shape.cells, shape, new THREE.Vector3(), 1 / res, {}, null);
    m = { shape, geo: one.geometry() };
    models.set(key, m);
  }
  return { key, ...m };
}
const wallGeos = new WeakMap<Uint32Array, THREE.BufferGeometry>();

const HANG = 0.35; // metres the ground under a blade of grass may be higher or lower than under the middle of its tuft

const NONE = new THREE.Matrix4().makeScale(0, 0, 0);

/** Everything that was painted or drawn on the ground: rocks, grass and walls. Grass is only for the eye. */
export class Scenery {
  readonly pieces: VoxelPiece[] = [];
  /** How much there would be without the limits. */
  wanted = { rocks: 0, grass: 0, wall: 0 };
  /** Parts of trees that start to fall, for felling.ts. */
  readonly felled: Felled[] = [];
  /** The trees among the pieces. */
  readonly trees: TreePiece[] = [];
  /** Parts of trees that rays go through, as they aren't drawn. */
  hidden: ((p: THREE.Vector3) => boolean) | null = null;
  readonly count = { rocks: 0, grass: 0, wall: 0 };
  version = 0;
  private readonly group = new THREE.Group();
  private readonly tiles = new Map<number, VoxelPiece[]>();
  private readonly tufts = new Map<number, Tuft[]>();
  private readonly fields: THREE.InstancedMesh[] = []; // of grass
  private readonly motion = new GrassMotion();
  private readonly grassMat = this.motion.mat;
  private reach = 0; // of characters in the grass, the longest
  private sea = -Infinity; // level of the water, which grass doesn't grow in

  constructor(scene: THREE.Scene, readonly mat: THREE.Material) {
    scene.add(this.group);
  }

  private static tile = (x: number, z: number) => Math.floor(x / TILE) + 512 + 1024 * (Math.floor(z / TILE) + 512);

  /** The pieces that may be within r metres of a place. */
  near(x: number, z: number, r: number): VoxelPiece[] {
    if (!this.pieces.length) return this.pieces;
    if (Math.floor((x - r) / TILE) === Math.floor((x + r) / TILE) && Math.floor((z - r) / TILE) === Math.floor((z + r) / TILE)) return this.tiles.get(Scenery.tile(x, z)) ?? [];
    const out = new Set<VoxelPiece>();
    for (let b = Math.floor((z - r) / TILE); b <= Math.floor((z + r) / TILE); b++)
      for (let a = Math.floor((x - r) / TILE); a <= Math.floor((x + r) / TILE); a++) for (const p of this.tiles.get(a + 512 + 1024 * (b + 512)) ?? []) out.add(p);
    return [...out];
  }

  build(d: SceneryDef, terrain: Terrain) {
    this.clear();
    this.version++;
    const res = d.objectRes, v = 1 / res, half = terrain.half, taken = new Set<number>();
    this.sea = d.water?.level ?? -Infinity;
    const put = (p: VoxelPiece) => {
      this.pieces.push(p);
      for (let b = Math.floor(p.box.min.z / TILE); b <= Math.floor(p.box.max.z / TILE); b++)
        for (let a = Math.floor(p.box.min.x / TILE); a <= Math.floor(p.box.max.x / TILE); a++) {
          const k = a + 512 + 1024 * (b + 512), list = this.tiles.get(k);
          if (list) list.push(p);
          else this.tiles.set(k, [p]);
        }
    };
    const along = d.lines.map((l) => ({ t: d.designs[l.design].t / 2, pts: lineCurve(l, 0.4) }));
    along.forEach(({ pts }, i) => {
      this.wanted.wall += pts.length * 0.4;
      if (this.wanted.wall > SCENERY.wall) return;
      this.count.wall = this.wanted.wall;
      for (const w of wallPieces(i, d.lines[i], d.designs[d.lines[i].design], res, (x, z) => terrain.at(x, z), taken)) {
        const p = new VoxelPiece(w.cells, w, new THREE.Vector3(w.x * v, w.y * v, w.z * v), v, { line: i }, null);
        let geo = wallGeos.get(w.cells);
        if (!geo) wallGeos.set(w.cells, (geo = p.geometry()));
        this.show(p, geo);
        put(p);
      }
    });
    if (d.drawTrees !== false) (d.trees as TreeDef[]).forEach((t, i) => {
      const { shape, geo } = treeModel(t), floor = terrain.floorOf(t), r = t.trunk / 2;
      const y = floor < terrain.at(t.x, t.z) ? floor : treeFoot(floor, terrain.range(t.x - r, t.x + r, t.z - r, t.z + r)[0]);
      const p = new TreePiece(shape, t.sway, new THREE.Vector3(t.x - shape.x, y - shape.y, t.z - shape.z), i);
      p.look = t;
      this.show(p, geo, treeMat);
      p.mesh!.customDepthMaterial = treeShadow;
      this.trees.push(p);
      put(p);
    });
    /** Is there room for something r metres around? */
    const free = (x: number, z: number, r: number) =>
      !d.walls.some((w) => Math.abs(x - w.x) < w.sx / 2 + r && Math.abs(z - w.z) < w.sz / 2 + r)
      && !d.targets.some((t) => Math.hypot(x - t.x, z - t.z) < 0.7 + r)
      && !d.trees.some((t) => Math.hypot(x - t.x, z - t.z) < t.trunk * 0.7 + r)
      && !along.some(({ t, pts }) => pts.some((q) => Math.abs(q[0] - x) < t + r + 0.2 && Math.hypot(q[0] - x, q[1] - z) < t + r));
    const rocks = new Map<string, { geo: THREE.BufferGeometry; shape: Shape; at: { p: THREE.Vector3; patch: number }[] }>();
    d.patches.forEach((p, patch) => {
      if (p.kind !== 'rock') return;
      for (const s of patchSpots(p, half)) {
        const r = s.size * 0.4;
        if (!free(s.x, s.z, r) || d.spawns.some((q) => Math.hypot(q.x - s.x, q.z - s.z) < s.size / 2 + 0.7)) continue;
        if (++this.wanted.rocks > SCENERY.rocks) continue;
        this.count.rocks++;
        const { key, shape, geo } = rockModel(p, s, res), [low] = terrain.range(s.x - r, s.x + r, s.z - r, s.z + r);
        let m = rocks.get(key);
        if (!m) rocks.set(key, (m = { geo, shape, at: [] }));
        m.at.push({ patch, p: new THREE.Vector3(s.x - (shape.nx * v) / 2, low - Math.max(v, s.size * 0.12), s.z - (shape.nz * v) / 2) });
      }
    });
    const M = new THREE.Matrix4();
    for (const { geo, shape, at } of rocks.values()) {
      const mesh = new THREE.InstancedMesh(geo, this.mat, at.length);
      mesh.castShadow = mesh.receiveShadow = true;
      at.forEach(({ p, patch }, i) => {
        mesh.setMatrixAt(i, M.makeTranslation(p.x, p.y, p.z));
        put(new VoxelPiece(shape.cells, shape, p, v, { patch }, { mesh, i }));
      });
      mesh.computeBoundingSphere();
      this.group.add(mesh);
    }
    // grass, in meshes of 8 × 8 m so that only what is in view is drawn
    const fields = new Map<number, { p: PatchDef; s: Spot; y: number; patch: number }[]>();
    const field = (x: number, z: number) => Math.floor(x / 8) + 64 + 128 * (Math.floor(z / 8) + 64);
    d.patches.forEach((p, patch) => {
      if (p.kind !== 'grass') return;
      for (const s of patchSpots(p, half)) {
        const y = terrain.at(s.x, s.z);
        if ((d.water && d.water.level > y + 0.1) || !free(s.x, s.z, 0) || this.near(s.x, s.z, 0).some((q) => q.solid(...this.cellOf(q, s.x, y + v / 2, s.z)))) continue;
        if (++this.wanted.grass > SCENERY.grass) continue;
        this.count.grass++;
        const k = field(s.x, s.z), list = fields.get(k);
        if (list) list.push({ p, s, y, patch });
        else fields.set(k, [{ p, s, y, patch }]);
      }
    });
    const q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), at = new THREE.Vector3(), size = new THREE.Vector3(), a = new THREE.Color(), b = new THREE.Color();
    for (const list of fields.values()) {
      list.sort((a, b) => hash3(a.s.id, 2, 2) - hash3(b.s.id, 2, 2)); // mixed up, see field()
      const mesh = this.motion.field(list.length), sway = new Float32Array(list.length), thick = new Float32Array(list.length);
      list.forEach(({ p, s, y, patch }, i) => {
        const wide = 0.6 + 0.8 * Math.min(1.5, s.size);
        mesh.setMatrixAt(i, M.compose(at.set(s.x, y - 0.02, s.z), q.setFromAxisAngle(up, (s.id % 628) / 100), size.set(wide, s.size, wide)));
        mesh.setColorAt(i, a.set(p.color).lerp(b.set(p.color2), hash3(s.id, 1, 1)));
        sway[i] = p.sway;
        thick[i] = p.wide / wide;
        this.reach = Math.max(this.reach, p.reach);
        const k = Scenery.tile(s.x, s.z), t = { x: s.x, y, z: s.z, size: s.size, def: p, mesh, i, patch }, near = this.tufts.get(k);
        if (near) near.push(t);
        else this.tufts.set(k, [t]);
        this.root(t, terrain);
      });
      mesh.geometry.setAttribute('aSway', new THREE.InstancedBufferAttribute(sway, 1));
      mesh.geometry.setAttribute('aThick', new THREE.InstancedBufferAttribute(thick, 1));
      mesh.computeBoundingSphere();
      mesh.boundingSphere!.radius += 1; // it leans out of it
      this.fields.push(mesh);
      this.group.add(mesh);
    }
  }

  /** Puts each blade of a tuft on the ground below it. Those over an edge, a cliff or water are left out. */
  private root(t: Tuft, terrain: Terrain) {
    const foot = t.mesh.geometry.getAttribute('aFoot') as THREE.InstancedBufferAttribute, m = t.mesh.instanceMatrix.array, o = 16 * t.i, e = Math.min(0.1, t.def.wide / 2);
    BLADES.forEach(([bx, bz], b) => {
      const x = t.x + m[o] * bx + m[o + 8] * bz, z = t.z + m[o + 2] * bx + m[o + 10] * bz, [low, high] = terrain.range(x - e, x + e, z - e, z + e);
      const grows = low >= t.y - HANG && high <= t.y + HANG && low > this.sea - 0.1;
      foot.array[4 * t.i + b] = grows ? low - t.y : BARE;
    });
    foot.needsUpdate = true;
  }

  /** The ground broke in a rectangle: blades that stood on it are gone. */
  uproot([x0, x1, z0, z1]: number[], terrain: Terrain) {
    for (const t of this.tuftsNear((x0 + x1) / 2, (z0 + z1) / 2, Math.hypot(x1 - x0, z1 - z0) / 2 + 0.5)) if (t.x > x0 - 0.5 && t.x < x1 + 0.5 && t.z > z0 - 0.5 && t.z < z1 + 0.5) {
      const m = t.mesh.instanceMatrix.array, gone = !m[16 * t.i + 5];
      if (gone) continue;
      if (terrain.at(t.x, t.z) < t.y - HANG) {
        t.mesh.setMatrixAt(t.i, NONE);
        t.mesh.instanceMatrix.needsUpdate = true;
      } else this.root(t, terrain);
    }
  }

  /** The ground changed in a rectangle: grass goes along with it. True if there are other things, which have to be built again. */
  reground([x0, x1, z0, z1]: number[], terrain: Terrain): boolean {
    const p = new THREE.Vector3();
    for (const t of this.tuftsNear((x0 + x1) / 2, (z0 + z1) / 2, Math.hypot(x1 - x0, z1 - z0) / 2 + 0.5)) {
      const y = terrain.at(t.x, t.z);
      if (y === t.y) {
        this.root(t, terrain);
        continue;
      }
      t.y = y;
      t.mesh.instanceMatrix.array[16 * t.i + 13] = y - 0.02;
      t.mesh.instanceMatrix.needsUpdate = true;
      this.root(t, terrain);
      const s = t.mesh.boundingSphere!;
      s.radius = Math.max(s.radius, s.center.distanceTo(p.set(t.x, y, t.z)) + 2);
    }
    return this.pieces.some((q) => q.box.min.x < x1 && q.box.max.x > x0 && q.box.min.z < z1 && q.box.max.z > z0);
  }

  private cellOf(q: VoxelPiece, x: number, y: number, z: number): [number, number, number] {
    const { origin: o, cell: s } = q;
    return [Math.floor((x - o.x) / s.x), Math.floor((y - o.y) / s.y), Math.floor((z - o.z) / s.z)];
  }

  private show(p: VoxelPiece, geo: THREE.BufferGeometry, mat = this.mat) {
    p.mesh = new THREE.Mesh(geo, mat);
    p.mesh.position.copy(p.origin);
    p.mesh.castShadow = p.mesh.receiveShadow = true;
    this.group.add(p.mesh);
  }

  /** Something broke around c: holes of radius `hole` in rocks and walls, and `inTree` in trees. `ground` says that the ground did too. */
  damage(c: THREE.Vector3, r: number, hole: number, inTree: number, seed: number, ground: boolean, out?: RemovedVoxel[]) {
    for (const p of this.near(c.x, c.z, Math.max(r, hole, inTree) * 1.3)) {
      const h = p instanceof TreePiece ? inTree : hole;
      if (!p.alive || p.box.distanceToPoint(c) > Math.max(r, h) * 1.25) continue;
      if (p instanceof TreePiece) {
        p.strike(c, r, h, seed, out);
        this.felled.push(...p.felled.splice(0));
      }
      else p.carve(c, h, seed, out);
      if (ground) p.shaken = true;
    }
    for (const t of this.tuftsNear(c.x, c.z, r)) {
      if ((t.x - c.x) ** 2 + (t.y - c.y) ** 2 + (t.z - c.z) ** 2 > r * r) continue;
      t.mesh.setMatrixAt(t.i, NONE);
      t.mesh.instanceMatrix.needsUpdate = true;
    }
  }

  /** Once per frame: lets loose pieces fall and brings the meshes in line. */
  settle(terrain: Terrain, out: RemovedVoxel[]) {
    const now = performance.now() / 1000;
    for (const p of this.pieces) {
      if (!p.alive || !(p.dirty || p.shaken)) continue;
      if (p instanceof TreePiece) {
        if (now < p.wait) continue;
        p.wait = now + REMESH;
      }
      p.settle(terrain, out);
      if (p instanceof TreePiece) {
        this.felled.push(...p.felled.splice(0));
        if (p.wait === Infinity) continue;
      }
      if (!p.dirty) continue;
      p.dirty = false;
      if (p.patch()) {
        p.mesh!.visible = p.alive;
        continue;
      }
      if (p.slot && !p.mesh) { // from now on it is drawn on its own
        p.slot.mesh.setMatrixAt(p.slot.i, NONE);
        p.slot.mesh.instanceMatrix.needsUpdate = true;
      }
      if (!p.mesh) this.show(p, p.geometry());
      else {
        if (p.mesh.userData.own) p.mesh.geometry.dispose();
        p.mesh.geometry = p.geometry();
      }
      p.mesh!.userData.own = true;
      p.mesh!.visible = p.alive;
    }
  }

  raycast(o: THREE.Vector3, d: THREE.Vector3, max: number): { t: number; piece: VoxelPiece } | null {
    let t = max, piece: VoxelPiece | null = null;
    for (const p of this.pieces) {
      let hit = p.raycast(o, d, t);
      if (this.hidden && p instanceof TreePiece) for (let k = 0; hit && this.hidden(hit.point) && k < 200; k++) {
        const from: number = hit.t + p.cell.x / 2;
        hit = from < t ? p.raycast(o.clone().addScaledVector(d, from), d, t - from) : null;
        if (hit) hit.t += from;
      }
      if (!hit || hit.t >= t) continue;
      t = hit.t;
      piece = p;
    }
    return piece && { t, piece };
  }

  /** Moves the grass; call every frame. `wind` is null without weather. */
  moveGrass(dt: number, wind: THREE.Vector3 | null, walkers: Walker[]) {
    this.motion.update(dt, wind, walkers, (x, z) => this.tuftsNear(x, z, this.reach));
  }

  /** Call before drawing: `share` (0–1) of the grass in the beam of a flashlight casts shadows. */
  shadeGrass(beam: Beam | null, share: number) {
    this.motion.shade(beam, share, this.fields);
  }

  /** At least those within r metres. */
  private *tuftsNear(x: number, z: number, r: number): Generator<Tuft> {
    for (let b = Math.floor((z - r) / TILE); b <= Math.floor((z + r) / TILE); b++)
      for (let a = Math.floor((x - r) / TILE); a <= Math.floor((x + r) / TILE); a++) yield* this.tufts.get(a + 512 + 1024 * (b + 512)) ?? [];
  }

  /** Number of the patch whose grass is at a place on the ground, or −1. */
  grassAt(p: THREE.Vector3): number {
    let best = -1, d = 0.3;
    for (const t of this.tufts.get(Scenery.tile(p.x, p.z)) ?? []) {
      const q = Math.hypot(t.x - p.x, t.y - p.y, t.z - p.z);
      if (q < d) {
        d = q;
        best = t.patch;
      }
    }
    return best;
  }

  /** Not drawn while the ground is cut open. */
  set shown(on: boolean) {
    this.group.visible = on;
  }

  clear() {
    for (const p of this.pieces) p.free();
    for (const m of this.group.children as THREE.Mesh[]) {
      if (m.userData.own || (m instanceof THREE.InstancedMesh && m.material === this.grassMat)) m.geometry.dispose();
      if (m instanceof THREE.InstancedMesh) m.dispose();
    }
    this.group.clear();
    this.pieces.length = 0;
    this.trees.length = this.felled.length = 0;
    this.tiles.clear();
    this.fields.length = 0;
    this.tufts.clear();
    this.motion.clear();
    this.reach = 0;
    this.wanted = { rocks: 0, grass: 0, wall: 0 };
    Object.assign(this.count, this.wanted);
  }
}

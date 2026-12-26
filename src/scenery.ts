import * as THREE from 'three';
import { cutaway } from './cutaway';
import type { LevelData } from './leveldata';
import { SCENERY, lineCurve, patchSpots, rockShape, wallPieces, type PatchDef, type Shape, type Spot } from './scatter';
import type { Terrain } from './terrain';
import { VoxelGrid, hash3, type RemovedVoxel } from './voxel';

/** What the scenery is made from, and what it keeps clear of. */
export type SceneryDef = Pick<LevelData, 'patches' | 'lines' | 'designs' | 'objectRes' | 'water'> & {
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

  constructor(private cells: Uint32Array, s: Shape, at: THREE.Vector3, voxel: number, readonly from: { patch?: number; line?: number }, readonly slot: { mesh: THREE.InstancedMesh; i: number } | null) {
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
  }

  geometry(): THREE.BufferGeometry {
    return this.surface(0, this.nx, 0, this.ny, 0, this.nz, true);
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
    this.alive = this.cells.some((c) => c !== 0);
  }

  private held(t: Terrain): boolean {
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

/** Four blades of grass, 1 m high. */
function tuft(): THREE.BufferGeometry {
  const pos: number[] = [], nor: number[] = [], col: number[] = [], ind: number[] = [], W = 0.035;
  [[-0.09, -0.05, 1], [0.07, -0.08, 0.75], [0.1, 0.07, 0.9], [-0.05, 0.09, 0.62]].forEach(([x, z, h], b) => {
    // two boxes on top of each other, the upper one moved a little
    for (const [y0, y1, off, w] of [[0, h * 0.55, 0, W], [h * 0.55, h, 0.03, W * 0.75]]) {
      const ox = x + off * Math.cos(b * 2), oz = z + off * Math.sin(b * 2);
      const face = (p: number[][], n: number[]) => {
        const v = pos.length / 3;
        for (const [a, y, c] of p) {
          pos.push(ox + a * w, y, oz + c * w);
          nor.push(n[0] * 0.5, 0.86, n[2] * 0.5); // mostly lit like the ground
          const k = 0.45 + 0.65 * y;
          col.push(k, k, k);
        }
        ind.push(v, v + 1, v + 2, v, v + 2, v + 3);
      };
      face([[1, y0, 1], [1, y0, -1], [1, y1, -1], [1, y1, 1]], [1, 0, 0]);
      face([[-1, y0, -1], [-1, y0, 1], [-1, y1, 1], [-1, y1, -1]], [-1, 0, 0]);
      face([[-1, y0, 1], [1, y0, 1], [1, y1, 1], [-1, y1, 1]], [0, 0, 1]);
      face([[1, y0, -1], [-1, y0, -1], [-1, y1, -1], [1, y1, -1]], [0, 0, -1]);
      face([[-1, y1, 1], [1, y1, 1], [1, y1, -1], [-1, y1, -1]], [0, 1, 0]);
    }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(ind);
  return g;
}

interface Tuft {
  x: number;
  y: number;
  z: number;
  mesh: THREE.InstancedMesh;
  i: number;
  patch: number;
}
const NONE = new THREE.Matrix4().makeScale(0, 0, 0);

/** Everything that was painted or drawn on the ground: rocks, grass and walls. Grass is only for the eye. */
export class Scenery {
  readonly pieces: VoxelPiece[] = [];
  /** How much there would be without the limits. */
  wanted = { rocks: 0, grass: 0, wall: 0 };
  readonly count = { rocks: 0, grass: 0, wall: 0 };
  version = 0;
  private readonly group = new THREE.Group();
  private readonly tiles = new Map<number, VoxelPiece[]>();
  private readonly tufts = new Map<number, Tuft[]>();
  private readonly tuftGeo = tuft();
  private readonly time = { value: 0 };
  private readonly grassMat: THREE.MeshLambertMaterial;

  constructor(scene: THREE.Scene, private readonly mat: THREE.Material) {
    scene.add(this.group);
    this.grassMat = new THREE.MeshLambertMaterial({ vertexColors: true });
    this.grassMat.onBeforeCompile = (s) => {
      s.uniforms.uTime = this.time;
      s.vertexShader = `uniform float uTime; attribute float aSway;\n${s.vertexShader}`.replace('#include <begin_vertex>', `#include <begin_vertex>
        vec3 root = instanceMatrix[3].xyz;
        float wind = sin(uTime * 1.7 + root.x * 0.6 + root.z * 0.4) + 0.5 * sin(uTime * 4.1 + root.x * 1.9 - root.z * 1.3);
        transformed.xz += vec2(0.8, 0.5) * wind * aSway * 0.22 * position.y * position.y;`);
    };
    cutaway(this.grassMat, 'grass');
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
    /** Is there room for something r metres around? */
    const free = (x: number, z: number, r: number) =>
      !d.walls.some((w) => Math.abs(x - w.x) < w.sx / 2 + r && Math.abs(z - w.z) < w.sz / 2 + r)
      && !d.targets.some((t) => Math.hypot(x - t.x, z - t.z) < 0.7 + r)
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
      const geo = this.tuftGeo.clone(), sway = new Float32Array(list.length), mesh = new THREE.InstancedMesh(geo, this.grassMat, list.length);
      list.forEach(({ p, s, y, patch }, i) => {
        const wide = 0.6 + 0.8 * Math.min(1.5, s.size);
        mesh.setMatrixAt(i, M.compose(at.set(s.x, y - 0.02, s.z), q.setFromAxisAngle(up, (s.id % 628) / 100), size.set(wide, s.size, wide)));
        mesh.setColorAt(i, a.set(p.color).lerp(b.set(p.color2), hash3(s.id, 1, 1)));
        sway[i] = p.sway;
        const k = Scenery.tile(s.x, s.z), t = { x: s.x, y, z: s.z, mesh, i, patch }, near = this.tufts.get(k);
        if (near) near.push(t);
        else this.tufts.set(k, [t]);
      });
      geo.setAttribute('aSway', new THREE.InstancedBufferAttribute(sway, 1));
      mesh.receiveShadow = true;
      mesh.computeBoundingSphere();
      mesh.onBeforeRender = () => void (this.time.value = (performance.now() / 1000) % 3600);
      this.group.add(mesh);
    }
  }

  private cellOf(q: VoxelPiece, x: number, y: number, z: number): [number, number, number] {
    const { origin: o, cell: s } = q;
    return [Math.floor((x - o.x) / s.x), Math.floor((y - o.y) / s.y), Math.floor((z - o.z) / s.z)];
  }

  private show(p: VoxelPiece, geo: THREE.BufferGeometry) {
    p.mesh = new THREE.Mesh(geo, this.mat);
    p.mesh.position.copy(p.origin);
    p.mesh.castShadow = p.mesh.receiveShadow = true;
    this.group.add(p.mesh);
  }

  /** Something broke around c. `ground` says that the ground did too. */
  damage(c: THREE.Vector3, r: number, hole: number, seed: number, ground: boolean, out?: RemovedVoxel[]) {
    for (const p of this.near(c.x, c.z, Math.max(r, hole) * 1.3)) {
      if (!p.alive || p.box.distanceToPoint(c) > Math.max(r, hole) * 1.25) continue;
      p.carve(c, hole, seed, out);
      if (ground) p.shaken = true;
    }
    for (let b = Math.floor((c.z - r) / TILE); b <= Math.floor((c.z + r) / TILE); b++)
      for (let a = Math.floor((c.x - r) / TILE); a <= Math.floor((c.x + r) / TILE); a++) for (const t of this.tufts.get(a + 512 + 1024 * (b + 512)) ?? []) {
        if ((t.x - c.x) ** 2 + (t.y - c.y) ** 2 + (t.z - c.z) ** 2 > r * r) continue;
        t.mesh.setMatrixAt(t.i, NONE);
        t.mesh.instanceMatrix.needsUpdate = true;
      }
  }

  /** Once per frame: lets loose pieces fall and brings the meshes in line. */
  settle(terrain: Terrain, out: RemovedVoxel[]) {
    for (const p of this.pieces) {
      if (!p.alive || !(p.dirty || p.shaken)) continue;
      p.settle(terrain, out);
      if (!p.dirty) continue;
      p.dirty = false;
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
      const hit = p.raycast(o, d, t);
      if (!hit || hit.t >= t) continue;
      t = hit.t;
      piece = p;
    }
    return piece && { t, piece };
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
    for (const m of this.group.children as THREE.Mesh[]) {
      if (m.userData.own || (m instanceof THREE.InstancedMesh && m.material === this.grassMat)) m.geometry.dispose();
      if (m instanceof THREE.InstancedMesh) m.dispose();
    }
    this.group.clear();
    this.pieces.length = 0;
    this.tiles.clear();
    this.tufts.clear();
    this.wanted = { rocks: 0, grass: 0, wall: 0 };
    Object.assign(this.count, this.wanted);
  }
}

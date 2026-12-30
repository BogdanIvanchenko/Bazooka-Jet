import * as THREE from 'three';
import type { Effects } from './effects';
import type { Level } from './level';
import { PolePiece } from './placed';
import { TreePiece } from './scenery';
import type { SoundKind } from './synth';
import { SOFT, treeMat, treeShadow, type TreeShape } from './tree';
import type { VoxelGrid } from './voxel';
import { FallingWires } from './wires';

/** What something that falls could hit, up to `reach` metres away. */
const closeTo = (level: Level, at: THREE.Vector3, reach: number): VoxelGrid[] =>
  [...level.walls, ...level.targets, ...level.scenery.near(at.x, at.z, reach)].filter((g) => g.alive && g.box.distanceToPoint(at) < reach + 0.5);
/** Is a place inside of these, or of the ground? */
function isIn(level: Level, near: VoxelGrid[], p: THREE.Vector3): boolean {
  if (level.terrain.solid(p)) return true;
  for (const s of level.solids) if (p.x > s.minX && p.x < s.maxX && p.z > s.minZ && p.z < s.maxZ && p.y > s.bottom && p.y < s.height) return true;
  for (const g of near) {
    if (!g.alive || !g.box.containsPoint(p)) continue;
    const { origin: o, cell: c } = g, x = Math.floor((p.x - o.x) / c.x), y = Math.floor((p.y - o.y) / c.y), z = Math.floor((p.z - o.z) / c.z);
    if (g instanceof TreePiece ? g.isWood(x, y, z) : g.solid(x, y, z)) return true;
  }
  return false;
}

/** The part of a tree above the place where its trunk broke. */
export interface Felled {
  shape: TreeShape; // with the cells that fall
  origin: THREE.Vector3; // of its grid
  sway: number;
  at: THREE.Vector3; // where it broke
  dir: THREE.Vector3; // the way it falls
  ready: () => void; // call when it can be drawn on its own: then it vanishes from the tree
}

const FALL = {
  gravity: 9.8,
  push: 0.16, // radians per second it starts with
  chunk: 12, // voxels: the size of the blocks it breaks into
  most: 2000, // voxels that fly around per tree; of larger trees some are left out, and the others are bigger
  loose: 1.4, // radians from which on it slips off its stump
  build: 3, // ms a frame for making the blocks, so that the game doesn't stutter
  time: 7, // s, then what is left breaks anyway
};
const UP = new THREE.Vector3(0, 1, 0);

interface Chunk {
  mesh: THREE.Mesh;
  at: number[]; // x, y, z of its voxels from the place where the trunk broke
  color: number[];
  probes: number[]; // some of them, which feel for the ground
  wood: boolean;
}

/** Makes a sound at a place; bigger ones are deeper. */
type Heard = (kind: SoundKind, at: THREE.Vector3, size: number) => void;
/** How big a part of a tree sounds: 1 is about 0.3 m³ of wood. */
function sizeOf({ shape: { cells, voxel } }: Felled): number {
  let n = 0;
  for (const c of cells) if (c && !(c & SOFT)) n++;
  return Math.min(1.7, Math.cbrt((n * voxel ** 3) / 0.3));
}

/** One falling tree. It tips over the edge of its stump and breaks block by block where it touches something. */
class Fall {
  private readonly group = new THREE.Group();
  private readonly chunks: Chunk[] = [];
  private readonly axis: THREE.Vector3;
  private readonly centre = new THREE.Vector3(); // of its mass
  private angle = 0;
  private spin = FALL.push;
  private drop = 0; // speed downwards, once it is off its stump
  private off = false;
  private time = 0;
  private readonly step: number;
  private readonly cube: number; // of the voxels that fly around
  private readonly near: VoxelGrid[];
  private readonly todo: (() => void)[] = []; // blocks to make, before it falls
  private waits = true;
  private landed = false;
  private quiet = 0; // s until the next piece is heard

  constructor(private readonly scene: THREE.Scene, private readonly level: Level, private readonly effects: Effects, private readonly f: Felled, private readonly heard: Heard, private readonly size: number) {
    const { shape: s, origin, at, dir } = f, v = s.voxel, piece = new TreePiece(s, f.sway, origin, -1), blocks = new Map<number, number[]>(), n = FALL.chunk;
    this.axis = new THREE.Vector3().crossVectors(UP, dir).normalize();
    const reach = Math.hypot(s.nx, s.ny, s.nz) * v;
    let count = 0;
    for (let i = 0; i < s.cells.length; i++) {
      if (!s.cells[i]) continue;
      const x = i % s.nx, z = Math.floor(i / s.nx) % s.nz, y = Math.floor(i / (s.nx * s.nz)), k = Math.floor(x / n) + 64 * (Math.floor(y / n) + 64 * Math.floor(z / n)), list = blocks.get(k);
      if (list) list.push(i);
      else blocks.set(k, [i]);
      count++;
    }
    const from = origin.clone().sub(at);
    for (const [k, list] of blocks) this.todo.push(() => {
      const x0 = (k % 64) * n, y0 = (Math.floor(k / 64) % 64) * n, z0 = Math.floor(k / 4096) * n;
      const mesh = new THREE.Mesh(piece.geometry(x0, x0 + n, y0, y0 + n, z0, z0 + n), treeMat), c: Chunk = { mesh, at: [], color: [], probes: [], wood: false };
      mesh.customDepthMaterial = treeShadow;
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.position.copy(from);
      this.group.add(mesh);
      for (const i of list) {
        const x = from.x + ((i % s.nx) + 0.5) * v, z = from.z + ((Math.floor(i / s.nx) % s.nz) + 0.5) * v, y = from.y + (Math.floor(i / (s.nx * s.nz)) + 0.5) * v, wood = !(s.cells[i] & SOFT);
        c.at.push(x, y, z);
        c.color.push(s.cells[i] & 0xffffff);
        c.wood ||= wood;
        this.centre.add(new THREE.Vector3(x, y, z));
      }
      const every = Math.max(1, Math.floor(list.length / 12));
      for (let i = 0; i < list.length; i += every) c.probes.push(i * 3);
      this.chunks.push(c);
    });
    this.step = Math.max(1, count / FALL.most);
    this.cube = v * Math.min(1.8, Math.cbrt(this.step)) * 0.95;
    // what it could hit
    this.near = closeTo(level, at, reach);
    this.group.position.copy(at);
    this.todo.push(() => this.centre.divideScalar(count || 1));
  }

  private solid(p: THREE.Vector3): boolean {
    return isIn(this.level, this.near, p);
  }

  private shatter(c: Chunk) {
    const { group, effects, spin, axis, step } = this, p = new THREE.Vector3(), v = new THREE.Vector3(), mid = new THREE.Vector3(), n = c.color.length;
    const rnd = (r: number) => (Math.random() - 0.5) * 2 * r;
    for (let k = Math.random() * step; k < n; k += step) {
      const i = Math.floor(k) * 3;
      p.set(c.at[i], c.at[i + 1], c.at[i + 2]).applyQuaternion(group.quaternion);
      v.crossVectors(axis, p).multiplyScalar(spin * 0.4);
      p.add(group.position);
      effects.chip(p, v.x + rnd(1.3), Math.abs(v.y) * 0.25 - this.drop * 0.3 + Math.random() * 1.6, v.z + rnd(1.3), c.color[i / 3], this.cube);
    }
    for (let i = 0; i < c.at.length; i += 3) mid.add(p.set(c.at[i], c.at[i + 1], c.at[i + 2]));
    mid.divideScalar(n).applyQuaternion(group.quaternion).add(group.position);
    effects.dustBurst(mid, UP.clone().multiplyScalar(0.25), c.wood ? 8 : 3, 2.2, 0x8a7f6a, 0.09);
    if (c.wood) {
      effects.thud(mid, 0.12);
      if (this.quiet <= 0) {
        // the first piece is the trunk or a large branch that hits the ground, then the others follow
        this.heard(this.landed || this.size < 0.45 ? 'log' : 'crash', mid, this.landed ? 0.8 + 0.6 * Math.random() : this.size);
        this.quiet = this.landed ? 0.09 + 0.12 * Math.random() : 0.18;
        this.landed = true;
      }
    }
    group.remove(c.mesh);
    c.mesh.geometry.dispose();
  }

  /** False when nothing of it is left. */
  update(dt: number): boolean {
    if (this.todo.length) {
      for (const t = performance.now(); this.todo.length && performance.now() - t < FALL.build; ) this.todo.shift()!();
      if (!this.todo.length) this.f.ready();
      return true;
    }
    if (this.waits) {
      // now the tree is drawn without it
      this.waits = false;
      this.scene.add(this.group);
    }
    this.time += dt;
    this.quiet -= dt;
    const { group, axis, centre, chunks } = this, c = centre.clone().applyQuaternion(group.quaternion), far = Math.max(0.4, centre.length());
    if (this.off) {
      this.drop += FALL.gravity * dt;
      group.position.y -= this.drop * dt;
    } else {
      this.spin += (FALL.gravity * Math.max(0.04, c.dot(this.f.dir) / far) * dt) / (1.33 * far);
      this.off = this.angle > FALL.loose;
    }
    this.angle += this.spin * dt;
    group.quaternion.setFromAxisAngle(axis, this.angle);
    const p = new THREE.Vector3(), all = this.time > FALL.time;
    if (this.angle > 0.1 || all) for (let i = chunks.length - 1; i >= 0; i--) {
      const b = chunks[i], enough = b.probes.length < 6 ? 1 : 2;
      let felt = 0;
      for (const k of b.probes) {
        if (this.solid(p.set(b.at[k], b.at[k + 1], b.at[k + 2]).applyQuaternion(group.quaternion).add(group.position)) && ++felt >= enough) break;
      }
      if (felt < enough && !all) continue;
      this.shatter(b);
      chunks.splice(i, 1);
      this.spin *= b.wood ? 0.96 : 0.99; // the crown softens the fall
      // without its trunk the rest has nothing to hang on
      if (b.wood && this.angle > 0.8) this.off = true;
    }
    if (!chunks.length) this.free();
    return chunks.length > 0;
  }

  free() {
    for (const c of this.chunks) c.mesh.geometry.dispose();
    this.chunks.length = 0;
    this.scene.remove(this.group);
  }
}

/** The trees that are falling, and the wires. Only for the eye: that the part is gone from the level is settled when the trunk breaks. */
export class Felling {
  private readonly falls: Fall[] = [];
  private readonly next: Felled[] = [];

  private readonly wires: FallingWires;

  constructor(private readonly scene: THREE.Scene, private readonly level: Level, private readonly effects: Effects, private readonly heard: Heard) {
    // not on poles: they hang right at them
    this.wires = new FallingWires(scene, (at, reach) => closeTo(level, at, reach).filter((g) => !(g instanceof PolePiece)), (p, near) => isIn(level, near, p));
  }

  update(dt: number) {
    for (const w of this.level.scenery.loose.splice(0)) this.wires.add(w);
    this.wires.update(dt);
    // one per frame, and not in the one in which it broke: there is enough to do then
    const f = this.next.shift(), size = f ? sizeOf(f) : 0;
    if (f) this.falls.push(new Fall(this.scene, this.level, this.effects, f, this.heard, size));
    if (f && size > 0.05) this.heard(size < 0.45 ? 'twig' : 'crack', f.at, size < 0.45 ? 1.4 : size);
    for (const at of this.level.scenery.snaps.splice(0)) this.heard('twig', at, 0.6 + 0.6 * Math.random());
    this.next.push(...this.level.scenery.felled.splice(0));
    for (let i = this.falls.length - 1; i >= 0; i--) if (!this.falls[i].update(dt)) this.falls.splice(i, 1);
  }

  clear() {
    for (const f of [...this.next.splice(0), ...this.level.scenery.felled.splice(0)]) f.ready();
    for (const f of this.falls.splice(0)) f.free();
    this.level.scenery.loose.length = this.level.scenery.snaps.length = 0;
    this.wires.clear();
  }
}

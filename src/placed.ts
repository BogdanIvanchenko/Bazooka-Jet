import * as THREE from 'three';
import { CRAFT, copies, craftKey, craftModel, roots, type CraftDef, type CraftSpot, type Crafted } from './craft';
import { HOUSE, houseModel, houseVoxel, type HouseDef } from './houses';
import type { Felled } from './felling';
import { GLASS, Shelf, blend, glowOf, tone, type Model } from './model';
import { VoxelPiece, type Origin } from './piece';
import { poleKey, poleModel, type PoleDef } from './poles';
import type { Terrain } from './terrain';
import { vehicleModel, vehicleReach, type VehicleDef } from './vehicles';
import { hash3, type RemovedVoxel } from './voxel';

/** Things that are hurt as a whole, and what weapons call them: numbers above those of the targets. */
const VEHICLE_ID = 10000, POLE_ID = 20000, CRAFT_ID = 30000;

interface Made { shape: Model; geo: THREE.BufferGeometry }
const make = (shape: Model): Made => ({ shape, geo: new VoxelPiece(shape.cells, shape, new THREE.Vector3(), shape.voxel, {}, null).geometry() });
const houses = new Shelf<Made>(40), vehicles = new Shelf<Made>(90), poles = new Shelf<Made>(120), crafts = new Shelf<MadeCraft>(150);

/** Its floor is above the highest ground below it, and its foundation goes down to the lowest. */
export function houseSpot(h: HouseDef, t: Terrain): { base: number; deep: number; rough: number } {
  const [w, d] = h.rot % 2 ? [h.d, h.w] : [h.w, h.d], [low, high] = t.range(h.x - w / 2, h.x + w / 2, h.z - d / 2, h.z + d / 2), floor = t.floorOf(h);
  if (h.y !== undefined && floor < t.at(h.x, h.z)) return { base: floor, deep: 0, rough: 0 };
  return { base: high, deep: Math.min(HOUSE.deep, Math.ceil((high - low) / 0.25 - 0.01) * 0.25), rough: high - low };
}
export function madeHouse(h: HouseDef, deep: number): Made {
  return houses.get([h.type, h.w, h.d, h.h, h.rooms, h.color, h.color2, h.color3, houseVoxel(h), h.seed, h.rot, deep].join('/'), () => make(houseModel(h, deep)));
}
export const madeVehicle = (l: VehicleDef): Made => vehicles.get([l.type, l.color, l.color2, l.color3, l.voxel, l.turn].join('/'), () => make(vehicleModel(l)));
export const madePole = (p: PoleDef, turn: number): Made => poles.get(poleKey(p, turn), () => make(poleModel(p, turn)));

const NOTHING: Model = { cells: new Uint32Array(1), nx: 1, ny: 1, nz: 1, voxel: 0.05, x: 0.025, y: 0, z: 0.025 };
/** Light that a glowing part of a model gives: where it is from the corner of the model, and some of the voxels it comes from. */
export interface CraftLight { x: number; y: number; z: number; color: string; power: number; range: number; cells: number[] }
interface MadeCraft extends Made { glass: THREE.BufferGeometry | null; glows: boolean; lights: CraftLight[] }
/** A model that was built in the model editor. */
export const madeCraft = (d: CraftDef, turn: number): MadeCraft => crafts.get(`${craftKey(d)}/${turn}`, () => {
  const m = craftModel(d, turn, d.voxel, true), shape = m ?? NOTHING, p = new VoxelPiece(shape.cells, shape, new THREE.Vector3(), shape.voxel, {}, null).special();
  return { shape, geo: p.geometry(), glass: p.glassGeometry(), glows: p.glows, lights: m?.owner ? craftLights(d, turn, m, m.owner) : [] };
});

function craftLights(d: CraftDef, turn: number, m: Crafted, owner: Uint8Array): CraftLight[] {
  const out: CraftLight[] = [], v = m.voxel;
  d.parts.forEach((p, no) => {
    if (p.mat !== 'glow' || !p.light || p.off || out.length >= CRAFT.lights) return;
    // one for each of its copies, as long as there aren't too many
    const all = copies(p, turn, v).slice(0, CRAFT.lights - out.length).map((c) => ({ x: c.at[0] + m.x, y: c.at[1] - m.low, z: c.at[2] + m.z, sum: [0, 0, 0], cells: [] as number[] }));
    for (let i = 0; i < owner.length; i++) {
      if (owner[i] !== no || !glowOf(m.cells[i])) continue;
      const x = ((i % m.nx) + 0.5) * v, z = ((Math.floor(i / m.nx) % m.nz) + 0.5) * v, y = (Math.floor(i / (m.nx * m.nz)) + 0.5) * v;
      let best = all[0], away = Infinity;
      for (const c of all) {
        const q = (c.x - x) ** 2 + (c.y - y) ** 2 + (c.z - z) ** 2;
        if (q < away) [best, away] = [c, q];
      }
      best.cells.push(i);
      best.sum[0] += x;
      best.sum[1] += y;
      best.sum[2] += z;
    }
    for (const { sum, cells: c } of all) if (c.length) out.push({ x: sum[0] / c.length, y: sum[1] / c.length, z: sum[2] / c.length, color: p.color, power: 0.15 * p.glow, range: p.light, cells: c.filter((_, i) => i % Math.ceil(c.length / 40) === 0) });
  });
  return out;
}

const corner = (m: Model, x: number, y: number, z: number) => new THREE.Vector3(x - m.x, y - m.y, z - m.z);

/** Is there room for something r metres around, beside a house or vehicle? */
export function clearOfHouse(h: HouseDef, x: number, z: number, r: number): boolean {
  const [w, d] = h.rot % 2 ? [h.d, h.w] : [h.w, h.d];
  return Math.abs(x - h.x) > w / 2 + r + 0.1 || Math.abs(z - h.z) > d / 2 + r + 0.1;
}
export function clearOfVehicle(v: VehicleDef, x: number, z: number, r: number): boolean {
  const [rx, , rz] = vehicleReach(v.type), a = (v.turn * Math.PI) / 180, dx = x - v.x, dz = z - v.z;
  return Math.abs(dx * Math.cos(a) - dz * Math.sin(a)) > rx + r || Math.abs(dx * Math.sin(a) + dz * Math.cos(a)) > rz + r;
}

export function clearOfCraft(d: CraftDef, s: CraftSpot, x: number, z: number, r: number): boolean {
  const { shape: m } = madeCraft(d, s.turn), v = m.voxel, dx = x - s.x + m.x, dz = z - s.z + m.z;
  return dx < -r || dz < -r || dx > m.nx * v + r || dz > m.nz * v + r;
}

/** What a model stands on: the ground, or the floor of the house around it. */
export function craftFloor(s: Pick<CraftSpot, 'x' | 'z' | 'y'>, houses: HouseDef[], t: Terrain): number {
  const floor = t.floorOf(s);
  for (const h of houses) {
    const [w, d] = h.rot % 2 ? [h.d, h.w] : [h.w, h.d];
    if (Math.abs(s.x - h.x) > w / 2 || Math.abs(s.z - h.z) > d / 2) continue;
    const { base } = houseSpot(h, t);
    if (Math.abs(base - floor) < HOUSE.deep + 1) return base + houseVoxel(h);
  }
  return floor;
}

/** A house. It breaks bit by bit, but a pane of glass breaks as a whole. */
export class HousePiece extends VoxelPiece {
  protected brittle = GLASS;
  /** The layer of voxels that is its floor. */
  readonly level: number;

  constructor(readonly def: HouseDef, m: Model, at: THREE.Vector3, i: number) {
    super(m.cells, m, at, m.voxel, { house: i }, null);
    this.level = Math.round(m.y / m.voxel);
  }
  /** How much larger or smaller holes are than in something of 75 HP per m³. */
  get soft() {
    return Math.cbrt(75 / this.def.hp);
  }
}

/** Something with health of its own. */
export abstract class Fragile extends VoxelPiece {
  hp: number;
  constructor(readonly id: number, readonly maxHp: number, m: Model, at: THREE.Vector3, from: Origin) {
    super(m.cells, m, at, m.voxel, from, null);
    this.hp = maxHp;
  }
  /** How far a blast is away from it. */
  away(c: THREE.Vector3): number {
    return this.box.distanceToPoint(c);
  }
  /** Is there something of it right at a place? */
  touches(p: THREE.Vector3): boolean {
    if (!this.alive || this.box.distanceToPoint(p) > 0.1) return false;
    const { origin: o, cell: s } = this, x = Math.floor((p.x - o.x) / s.x), y = Math.floor((p.y - o.y) / s.y), z = Math.floor((p.z - o.z) / s.z);
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let c = -1; c <= 1; c++) if (this.solid(x + a, y + b, z + c)) return true;
    return false;
  }
  protected dent(c: THREE.Vector3, damage: number, count: number, seed: number, out?: RemovedVoxel[]) {
    const v = this.cell.x, least = v * 0.8;
    let r = Math.cbrt(count * Math.min(1.5, damage / this.maxHp)) * v;
    if (r < least) { // too little for a voxel each time: only now and then
      if (hash3(seed, 1, 2) > (r / least) ** 3) return;
      r = least;
    }
    this.carve(c, Math.min(1.6, this.box.distanceToPoint(c) + r), seed, out);
  }
  abstract hurt(c: THREE.Vector3, damage: number, seed: number, out?: RemovedVoxel[]): void;
}

/** A vehicle. When its health is gone it burns out, and its wreck stays. */
export class VehiclePiece extends Fragile {
  burnt = false;
  private readonly size: number; // voxels it has
  private readonly foot: number[] = []; // those it stands on

  constructor(readonly def: VehicleDef, m: Model, at: THREE.Vector3, i: number) {
    super(VEHICLE_ID + i, def.hp, m, at, { vehicle: i });
    let n = 0;
    for (const c of m.cells) if (c) n++;
    this.size = n;
    for (let k = 0; k < m.nx * m.nz; k++) if (m.cells[k]) this.foot.push(k);
  }
  get shouldExplode(): boolean {
    return this.alive && !this.burnt && this.hp <= 0;
  }
  get centre(): THREE.Vector3 {
    return new THREE.Vector3(this.def.x, Math.min(this.origin.y + 0.7, this.box.max.y), this.def.z);
  }
  hurt(c: THREE.Vector3, damage: number, seed: number, out?: RemovedVoxel[]) {
    if (!this.alive) return;
    this.hp -= damage;
    this.dent(c, damage, 0.03 * this.size, seed, out);
  }

  /** Only a black, rusty wreck is left, without its windows. */
  burn(out?: RemovedVoxel[]) {
    this.burnt = true;
    const { nx, nz } = this, cells = this.cells.slice(), seed = this.id;
    for (let i = 0; i < cells.length; i++) {
      const c = cells[i];
      if (!c) continue;
      const x = i % nx, z = Math.floor(i / nx) % nz, y = Math.floor(i / (nx * nz)), soft = (s: number) => hash3((x + hash3(y >> 1, z >> 1, 7, seed) * s) >> s, (y + hash3(x >> 1, z >> 1, 8, seed) * s) >> s, (z + hash3(x >> 1, y >> 1, 9, seed) * s) >> s, seed + s), rust = Math.min(1, Math.max(0, (0.45 * soft(3) + 0.3 * soft(1) + 0.25 * hash3(x, y, z, seed + 9) - 0.42) * 3.2));
      if (c & GLASS || hash3(x, y, z, seed) < 0.03) {
        out?.push(this.removedAt(x, y, z));
        cells[i] = 0;
      } else cells[i] = tone(blend(c & 0xffffff, blend(0x1b1a1d, 0x40302a, rust), 0.94), 0.75 + 0.4 * hash3(x, y, z, 3));
    }
    this.cells = cells;
    this.redraw();
  }

  /** The largest part of it stays, as long as there is ground below its wheels. */
  settle(terrain: Terrain, out: RemovedVoxel[]) {
    const { nx, ny, nz, cells, origin: o, cell: s } = this;
    if (this.shaken && !this.foot.some((k) => terrain.holds(o.x + ((k % nx) + 0.5) * s.x, o.y, o.z + (Math.floor(k / nx) + 0.5) * s.z))) this.drop(null, out);
    this.shaken = false;
    if (!this.dirty) return;
    const part = new Uint8Array(cells.length), step = [1, -1, nx, -nx, nx * nz, -nx * nz];
    let best = 0, most = 0, no = 0;
    for (let i = 0; i < cells.length; i++) {
      if (!cells[i] || part[i]) continue;
      if (no === 254) break;
      no++;
      const queue = [i];
      part[i] = no;
      for (let q = 0; q < queue.length; q++) {
        const j = queue[q], x = j % nx, z = Math.floor(j / nx) % nz, y = Math.floor(j / (nx * nz)), ok = [x < nx - 1, x > 0, z < nz - 1, z > 0, y < ny - 1, y > 0];
        for (let a = 0; a < 6; a++) {
          const k = j + step[a];
          if (!ok[a] || !cells[k] || part[k]) continue;
          part[k] = no;
          queue.push(k);
        }
      }
      if (queue.length > most) {
        most = queue.length;
        best = no;
      }
    }
    for (let i = 0; i < part.length; i++) part[i] = Number(part[i] === best);
    if (best) this.drop(part, out);
    this.alive = most > 0;
  }
}

/** One pole. It breaks where it was hit last, and the upper part falls. */
export class PolePiece extends Fragile {
  broken = false;
  readonly felled: Felled[] = [];
  /** What goes with it: its wires, and the light. */
  onBreak: () => void = () => {};

  constructor(readonly def: PoleDef, private readonly model: Model, readonly foot: THREE.Vector3, line: number, i: number) {
    super(POLE_ID + i, def.hp, model, corner(model, foot.x, foot.y, foot.z), { pole: line });
  }
  away(c: THREE.Vector3): number {
    const y = Math.min(this.foot.y + this.def.h, Math.max(this.foot.y, c.y));
    return Math.max(0, Math.hypot(c.x - this.foot.x, c.y - y, c.z - this.foot.z) - this.def.thick / 2);
  }
  hurt(c: THREE.Vector3, damage: number, seed: number, out?: RemovedVoxel[]) {
    if (!this.alive) return;
    this.hp -= damage;
    if (this.hp > 0 || this.broken) this.dent(c, damage, 5, seed, out);
    else this.break(Math.min(this.foot.y + this.def.h * 0.9, Math.max(this.foot.y + 0.15, c.y)), c, seed);
  }

  private break(y: number, from: THREE.Vector3, seed: number) {
    this.broken = true;
    this.onBreak();
    const { nx, nz, origin: o } = this, v = this.cell.x, area = nx * nz, layer = Math.max(1, Math.floor((y - o.y) / v)), cells = new Uint32Array(this.cells.length);
    let n = 0;
    for (let i = layer * area; i < cells.length; i++) if (this.cells[i]) {
      // it splinters where it breaks
      const x = i % nx, z = Math.floor(i / nx) % nz, h = Math.floor(i / area);
      if (h < layer + 2 && hash3(x, h, z, seed) < 0.4) continue;
      cells[i] = this.cells[i] & 0x1ffffff;
      n++;
      this.empty(x, h, z);
    }
    if (!n) return;
    const dir = new THREE.Vector3(this.foot.x - from.x, 0, this.foot.z - from.z), a = hash3(1, 2, 3, seed) * 2 * Math.PI;
    if (dir.length() < 0.03) dir.set(Math.cos(a), 0, Math.sin(a));
    this.wait = Infinity; // it is still drawn whole until the other part is ready
    this.felled.push({ shape: { ...this.model, cells }, origin: o.clone(), sway: 0, at: new THREE.Vector3(this.foot.x, o.y + layer * v, this.foot.z), dir: dir.normalize(), ready: () => (this.wait = 0) });
  }

  settle(terrain: Terrain, out: RemovedVoxel[]) {
    if (this.shaken && !this.broken && !this.held(terrain)) this.break(this.foot.y + 0.1, this.foot.clone().add(new THREE.Vector3(0.1, 0, 0)), this.id);
    if (this.wait !== Infinity) super.settle(terrain, out);
  }
}

/** Does the lowest layer of a piece stand on another one? */
export function restsOn(p: VoxelPiece, q: VoxelPiece): boolean {
  const { origin: o, cell: s } = p, { origin: a, cell: b } = q;
  if (!q.alive || p.box.min.x > q.box.max.x || p.box.max.x < q.box.min.x || p.box.min.z > q.box.max.z || p.box.max.z < q.box.min.z || o.y > q.box.max.y + 0.15 || o.y < q.box.min.y) return false;
  for (let z = 0; z < p.nz; z++) for (let x = 0; x < p.nx; x++) {
    if (!p.filled(x, 0, z)) continue;
    const X = Math.floor((o.x + (x + 0.5) * s.x - a.x) / b.x), Z = Math.floor((o.z + (z + 0.5) * s.z - a.z) / b.z);
    for (const d of [0.02, 0.1]) if (q.solid(X, Math.floor((o.y - d - a.y) / b.y), Z)) return true;
  }
  return false;
}

/** A model of one's own that breaks bit by bit, or not at all. */
export class CraftBlock extends VoxelPiece {
  constructor(readonly def: CraftDef, m: Model, at: THREE.Vector3, i: number, public lifted: boolean) {
    super(m.cells, m, at, m.voxel, { craft: i }, null);
    this.through = def.pass;
    this.rooted = roots(m);
    this.special();
  }
  /** How much larger or smaller holes are than in something of 75 HP per m³. */
  get soft() {
    return this.def.breaks === 'never' ? 0 : Math.cbrt(75 / this.def.hp);
  }
  settle(terrain: Terrain, out: RemovedVoxel[]) {
    if (this.def.breaks === 'never') this.shaken = false;
    else super.settle(terrain, out);
  }
  protected held(t: Terrain) {
    return this.lifted || super.held(t);
  }
}

/** A model of one's own with health: it falls apart or explodes when that is gone. */
export class CraftPiece extends Fragile {
  private readonly size: number; // voxels it has

  constructor(readonly def: CraftDef, m: Model, at: THREE.Vector3, i: number, public lifted: boolean) {
    super(CRAFT_ID + i, def.hp, m, at, { craft: i });
    this.through = def.pass;
    this.rooted = roots(m);
    this.special();
    let n = 0;
    for (const c of m.cells) if (c) n++;
    this.size = n;
  }
  get shouldExplode(): boolean {
    return this.alive && this.hp <= 0;
  }
  get centre(): THREE.Vector3 {
    return this.box.getCenter(new THREE.Vector3());
  }
  hurt(c: THREE.Vector3, damage: number, seed: number, out?: RemovedVoxel[]) {
    if (!this.alive) return;
    this.hp -= damage;
    this.dent(c, damage, 0.05 * this.size, seed, out);
  }
  protected held(t: Terrain) {
    return this.lifted || super.held(t);
  }
  /** Nothing of it stays. */
  shatter(out?: RemovedVoxel[]) {
    const { nx, ny, nz } = this;
    if (out) for (let y = 0; y < ny; y++) for (let z = 0; z < nz; z++) for (let x = 0; x < nx; x++) if (this.filled(x, y, z)) out.push(this.removedAt(x, y, z));
    this.alive = false;
    if (this.mesh) this.mesh.visible = false;
  }
}

/** Where the corner of a model is that stands in a level. */
export const craftCorner = (d: CraftDef, s: CraftSpot, t: Terrain, houses: HouseDef[]) => corner(madeCraft(d, s.turn).shape, s.x, craftFloor(s, houses, t) + s.up, s.z);
export function placeCraft(d: CraftDef, s: CraftSpot, i: number, t: Terrain, houses: HouseDef[]): CraftBlock | CraftPiece {
  const { shape } = madeCraft(d, s.turn), floor = craftFloor(s, houses, t), at = corner(shape, s.x, floor + s.up, s.z), lifted = floor + s.up > t.floorOf(s) + 0.05; // what is on a table or a floor doesn't need the ground
  return d.breaks === 'falls' || d.breaks === 'explodes' ? new CraftPiece(d, shape, at, i, lifted) : new CraftBlock(d, shape, at, i, lifted);
}

export function placeHouse(h: HouseDef, i: number, t: Terrain): { piece: HousePiece; geo: THREE.BufferGeometry } {
  const { base, deep } = houseSpot(h, t), { shape, geo } = madeHouse(h, deep);
  return { piece: new HousePiece(h, shape, corner(shape, h.x, base, h.z), i), geo };
}
export function placeVehicle(d: VehicleDef, i: number, t: Terrain): { piece: VehiclePiece; geo: THREE.BufferGeometry } {
  const { shape, geo } = madeVehicle(d);
  return { piece: new VehiclePiece(d, shape, corner(shape, d.x, t.floorOf(d), d.z), i), geo };
}

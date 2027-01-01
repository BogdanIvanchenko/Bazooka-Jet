import * as THREE from 'three';
import { CRAFT, copies, craftKey, craftModel, groupsOf, roots, shareTouch, unitsOf, type CraftDef, type CraftSpot, type CraftUnit, type Crafted } from './craft';
import { hiddenIn } from './hidden';
import { slabsOf, type Slab } from './rubble';
import { bearing, HOUSE, houseModel, houseVoxel, type HouseDef, type Bearing } from './houses';
import type { Felled } from './felling';
import { unpack, type ModelJob } from './jobs';
import { GLASS, Shelf, glowOf, type Model } from './model';
import { Drive, poseOf, sweptBox } from './moves';
import { VoxelPiece, knowSimple, lumps, meshOf, type Origin } from './piece';
import { poleKey, poleModel, type PoleDef } from './poles';
import type { Terrain } from './terrain';
import { crew } from './pool';
import { charred, vehicleModel, vehicleReach, type VehicleDef } from './vehicles';
import { hash3, type GridHit, type RemovedVoxel } from './voxel';

/** Things that are hurt as a whole, and what weapons call them: numbers above those of the targets. */
const VEHICLE_ID = 10000, POLE_ID = 20000, CRAFT_ID = 30000, PART_ID = 100000;

interface Made { shape: Model; geo: THREE.BufferGeometry }
const make = (shape: Model): Made => ({ shape, geo: meshOf(shape) });
/** The same by another processor core, with the simpler versions. */
async function makeElsewhere(job: ModelJob): Promise<Made> {
  const { shape, mesh, simple } = await crew.run(job);
  if (simple.length) knowSimple(shape.cells, simple.map(unpack));
  return { shape, geo: unpack(mesh) };
}
const houses = new Shelf<Made>(HOUSE.most + 10), vehicles = new Shelf<Made>(90), poles = new Shelf<Made>(120), crafts = new Shelf<MadeCraft>(150);

/** Its floor is above the highest ground below it, and its foundation goes down to the lowest. */
export function houseSpot(h: HouseDef, t: Terrain): { base: number; deep: number; rough: number } {
  const [w, d] = h.rot % 2 ? [h.d, h.w] : [h.w, h.d], [low, high] = t.range(h.x - w / 2, h.x + w / 2, h.z - d / 2, h.z + d / 2), floor = t.floorOf(h);
  if (h.y !== undefined && floor < t.at(h.x, h.z)) return { base: floor, deep: 0, rough: 0 };
  return { base: high, deep: Math.min(HOUSE.deep, Math.ceil((high - low) / 0.25 - 0.01) * 0.25), rough: high - low };
}
const houseKey = (h: HouseDef, deep: number) => [h.type, h.w, h.d, h.h, h.rooms, h.color, h.color2, h.color3, houseVoxel(h), h.seed, h.rot, h.ruin ?? 0, deep].join('/');
const vehicleKey = (l: VehicleDef) => [l.type, l.color, l.color2, l.color3, l.voxel, l.turn, l.ruin ?? 0, l.ruin ? l.ruinSeed : 0].join('/');
export const madeHouse = (h: HouseDef, deep: number): Made => houses.get(houseKey(h, deep), () => {
  const shape = houseModel(h, deep);
  return { shape, geo: meshOf(shape, hiddenIn(shape)) };
});
export const madeVehicle = (l: VehicleDef): Made => vehicles.get(vehicleKey(l), () => make(vehicleModel(l)));
export const madePole = (p: PoleDef, turn: number): Made => poles.get(poleKey(p, turn), () => make(poleModel(p, turn)));
/** The same ahead of time, see ahead.ts. */
export const houseSoon = (h: HouseDef, t: Terrain) => {
  const { deep } = houseSpot(h, t);
  return houses.soon(houseKey(h, deep), () => makeElsewhere({ do: 'house', def: h, deep }));
};
export const vehicleSoon = (l: VehicleDef) => vehicles.soon(vehicleKey(l), () => makeElsewhere({ do: 'vehicle', def: l }));
export const poleSoon = (p: PoleDef, turn: number) => poles.soon(poleKey(p, turn), () => makeElsewhere({ do: 'pole', def: p, turn }));

const NOTHING: Model = { cells: new Uint32Array(1), nx: 1, ny: 1, nz: 1, voxel: 0.05, x: 0.025, y: 0, z: 0.025 };
/** Light that a glowing part of a model gives: where it is from the corner of the model, and some of the voxels it comes from. */
export interface CraftLight { x: number; y: number; z: number; color: string; power: number; range: number; cells: number[] }
/** Something of a model that stays together: what stands still, or what one of its movements takes along. */
export interface MadeGroup extends Made {
  group: number; // number of the movement, 0 for what stands still
  glass: THREE.BufferGeometry | null;
  glows: boolean;
  lights: CraftLight[];
  unit: Uint16Array | null; // which part with health of its own each voxel belongs to
  boxes: Map<number, THREE.Box3>; // … and where those are, seen from the corner
  holds: number[]; // voxels of what carries it that it hangs on
}
interface MadeCraft extends MadeGroup {
  whole: Model; // all of it, before anything moves
  units: CraftUnit[];
  lift: number; // the lowest voxel stands on the ground: so far below that is the height 0 of the model
  movers: MadeGroup[];
}
/** A model that was built in the model editor. */
export const madeCraft = (d: CraftDef, turn: number): MadeCraft => crafts.get(`${craftKey(d)}/${turn}`, () => {
  const groups = groupsOf(d), touch = shareTouch(d, groups), lights: number[] = [], models = groups.map((g, i) => craftModel(d, turn, d.voxel, true, groups.length > 1 ? g : null, touch[i])).map((m, i) => ({ m, g: groups[i] }));
  const some = models.flatMap(({ m }) => m ?? []), lift = Math.max(0, some.reduce((low, m) => Math.min(low, m.low), Infinity)), high = Number.isFinite(lift) ? lift : 0;
  const made = (m: Crafted | null | undefined, group: number): MadeGroup => {
    const shape: Model = m ? { cells: m.cells, nx: m.nx, ny: m.ny, nz: m.nz, voxel: m.voxel, x: m.x, y: high - m.low, z: m.z } : NOTHING, p = new VoxelPiece(shape.cells, shape, new THREE.Vector3(), shape.voxel, {}, null).special(), own = m?.owner ? craftLights(d, turn, m, m.owner, lights.length) : [];
    lights.push(...own.map(() => 0));
    return { group, shape, geo: p.geometry(), glass: p.glassGeometry(), glows: p.glows, lights: own, unit: m?.unit ?? null, boxes: m?.unit ? unitBoxes(m, m.unit) : new Map(), holds: [] };
  };
  const body = made(models.find((q) => !q.g)?.m, 0), movers = models.filter((q) => q.g && q.m).map((q) => made(q.m, q.g));
  for (const q of movers) {
    const def = d.moves[q.group - 1], on = def.on ? movers.find((o) => o.group === def.on) : body;
    if (on) q.holds = contact(q.shape, on.shape, def.kind === 'slide' ? null : axisOf(d, q.group, turn), high);
  }
  return { ...body, whole: (movers.length && craftModel(d, turn)) || body.shape, units: unitsOf(d), lift: high, movers };
});

/** A place on the axis of a movement and its direction, in a model turned by `turn` degrees. */
function axisOf(d: CraftDef, no: number, turn: number): THREE.Ray {
  const m = d.moves[no - 1], a = THREE.MathUtils.degToRad(turn), up = new THREE.Vector3(0, 1, 0);
  return new THREE.Ray(new THREE.Vector3(...m.at).applyAxisAngle(up, a), new THREE.Vector3().setComponent(m.axis, 1).applyAxisAngle(up, a));
}
const awayFrom = (r: THREE.Ray, p: THREE.Vector3) => p.clone().sub(r.origin).cross(r.direction).length();

function unitBoxes(m: Model, unit: Uint16Array): Map<number, THREE.Box3> {
  const out = new Map<number, THREE.Box3>(), p = new THREE.Vector3();
  for (let i = 0, y = 0; y < m.ny; y++) for (let z = 0; z < m.nz; z++) for (let x = 0; x < m.nx; x++, i++) {
    if (!m.cells[i] || !unit[i]) continue;
    let b = out.get(unit[i]);
    if (!b) out.set(unit[i], (b = new THREE.Box3()));
    b.expandByPoint(p.set(x, y, z)).expandByPoint(p.set(x + 1, y + 1, z + 1));
  }
  for (const b of out.values()) {
    b.min.multiplyScalar(m.voxel);
    b.max.multiplyScalar(m.voxel);
  }
  return out;
}

/** The voxels of `on` that `m` touches: for something that turns, only those closest to its axis. */
function contact(m: Model, on: Model, axis: THREE.Ray | null, lift: number): number[] {
  const hit = new Map<number, number>(), p = new THREE.Vector3(), v = m.voxel, w = on.voxel;
  let least = Infinity;
  for (let i = 0, y = 0; y < m.ny; y++) for (let z = 0; z < m.nz; z++) for (let x = 0; x < m.nx; x++, i++) {
    if (!m.cells[i]) continue;
    const X = Math.floor(((x + 0.5) * v - m.x + on.x) / w), Y = Math.floor(((y + 0.5) * v - m.y + on.y) / w), Z = Math.floor(((z + 0.5) * v - m.z + on.z) / w);
    for (let c = Math.max(0, Z - 1); c <= Math.min(on.nz - 1, Z + 1); c++) for (let b = Math.max(0, Y - 1); b <= Math.min(on.ny - 1, Y + 1); b++) for (let a = Math.max(0, X - 1); a <= Math.min(on.nx - 1, X + 1); a++) {
      const k = a + on.nx * (c + on.nz * b);
      if (!on.cells[k] || hit.has(k)) continue;
      const far = axis ? awayFrom(axis, p.set((a + 0.5) * w - on.x, (b + 0.5) * w - on.y + lift, (c + 0.5) * w - on.z)) : 0;
      hit.set(k, far);
      least = Math.min(least, far);
    }
  }
  return [...hit].filter(([, far]) => far <= least + 3 * w).map(([k]) => k);
}

function craftLights(d: CraftDef, turn: number, m: Crafted, owner: Uint8Array, had: number): CraftLight[] {
  const out: CraftLight[] = [], v = m.voxel;
  d.parts.forEach((p, no) => {
    if (p.mat !== 'glow' || !p.light || p.off || had + out.length >= CRAFT.lights) return;
    // one for each of its copies, as long as there aren't too many
    const all = copies(p, turn, v).slice(0, CRAFT.lights - had - out.length).map((c) => ({ x: c.mid[0] + m.x, y: c.mid[1] - m.low, z: c.mid[2] + m.z, sum: [0, 0, 0], cells: [] as number[] }));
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
/** The same for vehicles and models, asked thousands of times: what doesn't change is worked out first. */
export function clearOfVehicle(v: VehicleDef): (x: number, z: number, r: number) => boolean {
  const [rx, , rz] = vehicleReach(v.type), a = (v.turn * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  return (x, z, r) => {
    const dx = x - v.x, dz = z - v.z;
    return Math.abs(dx * c - dz * s) > rx + r || Math.abs(dx * s + dz * c) > rz + r;
  };
}

export function clearOfCraft(d: CraftDef, s: CraftSpot): (x: number, z: number, r: number) => boolean {
  const { whole: m } = madeCraft(d, s.turn), v = m.voxel, x0 = s.x - m.x, z0 = s.z - m.z, x1 = x0 + m.nx * v, z1 = z0 + m.nz * v;
  return (x, z, r) => x < x0 - r || z < z0 - r || x > x1 + r || z > z1 + r;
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

/** An outer wall of a house no longer carries the roof when so much of its length is cut through, at whatever height. */
const CUT = 0.9;

/** A house. It breaks bit by bit, but a pane of glass breaks as a whole. Its roof comes down when two outer walls next to each other are cut through. */
export class HousePiece extends VoxelPiece {
  protected brittle = GLASS;
  /** The layer of voxels that is its floor. */
  readonly level: number;

  private bears: Bearing | null = null;

  constructor(readonly def: HouseDef, private readonly model: Model, at: THREE.Vector3, i: number) {
    super(model.cells, model, at, model.voxel, { house: i }, null);
    this.level = Math.round(model.y / model.voxel);
  }
  /** How much larger or smaller holes are than in something of 75 HP per m³. */
  get soft() {
    return Math.cbrt(75 / this.def.hp);
  }

  private fallen = false; // the roof
  /** Big pieces of the roof that fall into the house, until scenery.ts takes them. */
  readonly slabs: Generator<Slab>[] = [];

  settle(terrain: Terrain, out: RemovedVoxel[]) {
    const falls = this.gives, was = falls ? this.cells.slice() : null;
    if (this.dirty) this.unroof(out);
    super.settle(terrain, out); // and what is not connected to the ground any more
    if (!was) return;
    this.fallen = true;
    this.slabs.push(slabsOf(this, was, this.cells.slice(), this.bears!.inside, this.def.seed));
  }

  /** Is the roof about to fall? */
  get gives(): boolean {
    return this.dirty && !this.fallen && this.cuts().down.includes(true);
  }
  /** How high each column of each wall is cut through, or −1, and which walls don't carry any more. */
  private cuts() {
    const { walls } = (this.bears ??= bearing(this.def, this.model));
    const cuts = walls.map((w) => w.map((column) => column.findIndex((layer) => layer.every((i) => !this.has(i)))));
    const cut = cuts.map((w) => w.length > 0 && w.filter((k) => k >= 0).length >= w.length * CUT), down = cut.map((c, s) => c && (cut[(s + 1) % 4] || cut[(s + 3) % 4]));
    return { cuts, down };
  }

  /**
   * Lets the roof fall if two walls next to each other are cut through, and what is left of them above the cuts.
   * It only ever depends on which voxels are gone, so that all players get the same in whatever order the shots arrive.
   */
  private unroof(out: RemovedVoxel[]) {
    const { cuts, down } = this.cuts(), { walls, roof } = this.bears!;
    if (!down.includes(true)) return;
    const hangs = new Set<number>();
    walls.forEach((w, s) => down[s] && w.forEach((column, u) => cuts[s][u] >= 0 && column.slice(cuts[s][u]).forEach((layer) => layer.forEach((i) => hangs.add(i)))));
    this.release((i) => roof(i) || hangs.has(i), out);
  }
}

/** Takes about `n` voxels around c away from some pieces; the closest is `gap` metres from there. */
function dent(from: VoxelPiece[], c: THREE.Vector3, gap: number, n: number, seed: number, out?: RemovedVoxel[]) {
  const v = from[0].cell.x, least = v * 0.8;
  let r = Math.cbrt(n) * v;
  if (r < least) { // too little for a voxel each time: only now and then
    if (hash3(seed, 1, 2) > (r / least) ** 3) return;
    r = least;
  }
  for (const p of from) p.carve(c, Math.min(1.6, gap + r), seed, out);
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
    return this.gap(c);
  }
  /** Is there something of it right at a place? */
  touches(p: THREE.Vector3): boolean {
    return !this.around(p).next().done;
  }
  /** Takes away some voxels around c, out of `count`. */
  protected dent(c: THREE.Vector3, damage: number, count: number, seed: number, out?: RemovedVoxel[]) {
    dent([this], c, this.gap(c), count * Math.min(1.5, damage / this.maxHp), seed, out);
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
    const { nx, nz } = this, cells = this.cells.slice(), seed = this.id;
    for (let i = 0; i < cells.length; i++) {
      if (!cells[i]) continue;
      const x = i % nx, z = Math.floor(i / nx) % nz, y = Math.floor(i / (nx * nz));
      if (!(cells[i] & GLASS) && hash3(x, y, z, seed) >= 0.03) continue;
      out?.push(this.removedAt(x, y, z));
      cells[i] = 0;
    }
    this.burnt = true;
    this.cells = cells;
    this.redraw();
  }
  /** What burnt is only worked out where one sees it. */
  colorAt(x: number, y: number, z: number): number {
    const c = super.colorAt(x, y, z);
    return this.burnt ? charred(c, x, y, z, this.id) : c;
  }
  fine() {
    return { ...super.fine(), burnt: this.burnt ? this.id : null };
  }

  /** The largest part of it stays, as long as there is ground below its wheels. */
  settle(terrain: Terrain, out: RemovedVoxel[]) {
    const { nx, ny, nz, cells, origin: o, cell: s } = this;
    if (this.shaken && !this.foot.some((k) => terrain.holds(o.x + ((k % nx) + 0.5) * s.x, o.y, o.z + (Math.floor(k / nx) + 0.5) * s.z))) this.drop(null, out);
    this.shaken = false;
    if (!this.dirty) return;
    const { of, sizes } = lumps(cells, nx, ny, nz), best = sizes.indexOf(Math.max(...sizes));
    if (best) this.release((i) => of[i] !== best, out);
    this.alive = best > 0;
  }
}

/** One pole. It breaks where it was hit last, and the upper part falls. */
export class PolePiece extends Fragile {
  broken = false;
  readonly felled: Felled[] = [];
  /** Its wires and its light, with the voxels that hold them; found once it is hit. */
  private hung: { at: number[]; room: number; share: number; by: number[] | null; lost: () => void }[] = [];

  constructor(readonly def: PoleDef, private readonly model: Model, readonly foot: THREE.Vector3, line: number, i: number) {
    super(POLE_ID + i, def.hp, model, corner(model, foot.x, foot.y, foot.z), { pole: line });
  }
  /**
   * Something hangs at a place on it, from the voxels that are closest to there, and those up to `room` metres farther away.
   * `lost` is called once less than `share` (0–1) of them are left.
   */
  hang(at: number[], room: number, share: number, lost: () => void) {
    this.hung.push({ at, room, share, by: null, lost });
  }
  private holders(at: number[], room: number): number[] {
    const { nx, ny, nz, cells } = this.model, { origin: o } = this, v = this.cell.x, n = Math.ceil((0.4 + room) / v), found: [number, number][] = [], [cx, cy, cz] = [at[0] - o.x, at[1] - o.y, at[2] - o.z].map((q) => Math.floor(q / v));
    for (let y = Math.max(0, cy - n); y <= Math.min(ny - 1, cy + n); y++) for (let z = Math.max(0, cz - n); z <= Math.min(nz - 1, cz + n); z++) for (let x = Math.max(0, cx - n); x <= Math.min(nx - 1, cx + n); x++) {
      const i = this.idx(x, y, z);
      if (cells[i]) found.push([Math.hypot(o.x + (x + 0.5) * v - at[0], o.y + (y + 0.5) * v - at[1], o.z + (z + 0.5) * v - at[2]), i]);
    }
    const near = Math.min(...found.map(([d]) => d));
    return found.filter(([d]) => d <= near + room).map(([, i]) => i);
  }
  /** Lets go of what has nothing to hang on any more. */
  private letGo() {
    this.hung = this.hung.filter((h) => {
      if (!this.broken) {
        h.by ??= this.holders(h.at, h.room);
        if (h.by.filter((i) => this.has(i)).length >= Math.max(1, h.by.length * h.share)) return true;
      }
      h.lost();
      return false;
    });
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
    this.letGo();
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
    this.felled.push({ wood: n, shape: { ...this.model, cells }, origin: o.clone(), sway: 0, at: new THREE.Vector3(this.foot.x, o.y + layer * v, this.foot.z), dir: dir.normalize(), ready: () => {
      this.wait = 0;
      this.rush = true;
    } });
  }

  settle(terrain: Terrain, out: RemovedVoxel[]) {
    if (this.shaken && !this.broken && !this.held(terrain)) this.break(this.foot.y + 0.1, this.foot.clone().add(new THREE.Vector3(0.1, 0, 0)), this.id);
    if (this.wait === Infinity) return;
    super.settle(terrain, out);
    this.letGo();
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

/** A part of a model that moves all the time. Its voxels stay in a grid that is where it was built; only places are turned back and forth. */
export class MoverPiece extends VoxelPiece {
  readonly now = new THREE.Matrix4(); // from where it was built to where it is
  private readonly last = new THREE.Matrix4(); // … and back from where it was drawn before
  private readonly back = new THREE.Matrix4();
  private readonly frame: THREE.Box3;
  private level = true; // it still stands upright
  private readonly foot: THREE.Matrix4;
  private readonly unfoot: THREE.Matrix4;
  private readonly lamps: { box: { x: number; y: number; z: number }; at: THREE.Vector3 }[] = [];
  private first: Uint32Array | null = null; // the lumps it had when it was whole

  /** `base` is where the middle of the model is at height 0. */
  constructor(readonly def: CraftDef, readonly made: MadeGroup, private readonly on: VoxelPiece, private readonly base: THREE.Vector3, lift: number, private readonly turn: number, i: number, readonly drive: Drive) {
    super(made.shape.cells, made.shape, corner(made.shape, base.x, base.y + lift, base.z), made.shape.voxel, { craft: i }, null);
    this.through = def.pass;
    this.special();
    this.frame = this.box.clone();
    this.foot = new THREE.Matrix4().makeTranslation(base);
    this.unfoot = new THREE.Matrix4().makeTranslation(base.clone().negate());
    this.box.copy(sweptBox(def.moves, made.group, turn, this.frame.clone().translate(base.clone().negate()))).translate(base);
  }
  /** Like CraftBlock. Those with health are hurt together with the rest. */
  get soft() {
    return this.def.breaks === 'bits' ? Math.cbrt(75 / this.def.hp) : 0;
  }
  carry(box: { x: number; y: number; z: number }) {
    this.lamps.push({ box, at: new THREE.Vector3(box.x, box.y, box.z) });
  }

  /** Goes to where it is at a time in seconds. */
  pose(secs: number) {
    poseOf(this.def.moves, this.made.group, secs, this.turn, this.now, this.drive).premultiply(this.foot).multiply(this.unfoot);
    this.back.copy(this.now).invert();
    this.level = Math.abs(this.now.elements[5] - 1) < 1e-9;
  }
  /** The same for what one sees of it. */
  show(secs: number) {
    this.last.copy(this.back);
    this.pose(secs);
    if (this.mesh) {
      this.mesh.matrixAutoUpdate = false;
      this.mesh.matrix.copy(this.now).multiply(place.makeTranslation(this.origin));
      this.mesh.matrixWorldNeedsUpdate = true;
    }
    for (const { box, at } of this.lamps) Object.assign(box, xyz(spot.copy(at).applyMatrix4(this.now)));
  }

  /** Where something is taken that was on it when it was drawn before. */
  along(p: THREE.Vector3): THREE.Vector3 {
    return p.clone().applyMatrix4(this.last).applyMatrix4(this.now);
  }
  /** How high it was then under someone's feet. */
  stoodAt(p: THREE.Vector3, r: number): number {
    const q = this.along(p); // now there
    return this.supportUnder(q.x, q.z, r, q.y + 0.06) + p.y - q.y;
  }

  protected get bounds() {
    return this.frame ?? this.box;
  }
  rest(p: THREE.Vector3) {
    return p.clone().applyMatrix4(this.back);
  }
  world(p: THREE.Vector3) {
    return p.clone().applyMatrix4(this.now);
  }
  /** The box around it where it was built. */
  get built(): THREE.Box3 {
    return this.frame;
  }
  protected removedAt(x: number, y: number, z: number): RemovedVoxel {
    const v = super.removedAt(x, y, z);
    return Object.assign(v, xyz(spot.set(v.x, v.y, v.z).applyMatrix4(this.now)));
  }
  runs() { /* water and rain take no notice of it */ }
  raycast(o: THREE.Vector3, d: THREE.Vector3, max: number): GridHit | null {
    const hit = super.raycast(this.rest(o), d.clone().transformDirection(this.back), max);
    if (hit) {
      hit.point.applyMatrix4(this.now);
      hit.normal.transformDirection(this.now);
    }
    return hit;
  }
  carve(c: THREE.Vector3, r: number, seed: number, out?: RemovedVoxel[]): number {
    return super.carve(this.rest(c), r, seed, out);
  }

  /** How high the first of its voxels is that one meets below a place, or above it. */
  private *meets(x: number, z: number, r: number, from: number, to: number): Generator<number> {
    const o = new THREE.Vector3(), d = new THREE.Vector3(0, Math.sign(to - from), 0).transformDirection(this.back);
    for (const [k, n] of [[0, 1], [0.5, 6], [1, 12]]) for (let i = 0; i < n; i++) {
      const a = (2 * Math.PI * i) / n, hit = super.raycast(o.set(x + r * k * Math.cos(a), from, z + r * k * Math.sin(a)).applyMatrix4(this.back), d, Math.abs(to - from));
      if (hit) yield hit.t;
    }
  }
  blocksCircle(x: number, z: number, r: number, low: number, high: number): boolean {
    const b = this.box;
    if (this.through || !this.alive || x + r < b.min.x || x - r > b.max.x || z + r < b.min.z || z - r > b.max.z || low > b.max.y || high < b.min.y) return false;
    if (!this.level) return !this.meets(x, z, r, low, high).next().done;
    const p = this.rest(spot.set(x, low, z));
    return super.blocksCircle(p.x, p.z, r, p.y, p.y + high - low);
  }
  supportUnder(x: number, z: number, r: number, most: number): number {
    const b = this.box;
    if (this.through || !this.alive || x + r < b.min.x || x - r > b.max.x || z + r < b.min.z || z - r > b.max.z || most < b.min.y) return -Infinity;
    if (this.level) {
      const p = this.rest(spot.set(x, most, z));
      return super.supportUnder(p.x, p.z, r, p.y) + most - p.y;
    }
    let best = -Infinity;
    for (const t of this.meets(x, z, r, most, b.min.y - 0.1)) if (t > 0) best = Math.max(best, most - t); // at 0 it is higher than that
    return best;
  }

  /** Did it lose what it hangs on? */
  private get loose(): boolean {
    const { holds } = this.made;
    return holds.length ? !this.on.alive || !holds.some((i) => this.on.has(i)) : !this.on.alive;
  }
  private seen = 0;
  /** Call before settle(): looks whether something happened to what carries it. */
  watch() {
    const key = this.on.alive ? this.on.changes : -1;
    if (key === this.seen) return;
    this.seen = key;
    if (this.loose) this.shaken = true;
  }
  /** What hung together keeps doing so only on the side of its axis, or if it slides, where most of it is. */
  settle(_: Terrain, out: RemovedVoxel[]) {
    if (this.shaken && this.loose) this.drop(null, out);
    this.shaken = false;
    if (!this.dirty) return;
    const { nx, ny, nz, cells } = this, v = this.cell.x, at = this.origin.clone().sub(this.base), first = (this.first ??= lumps(this.made.shape.cells, nx, ny, nz).of), { of, sizes } = lumps(cells, nx, ny, nz), stays = new Set<number>(), axis = this.def.moves[this.made.group - 1].kind === 'slide' ? null : axisOf(this.def, this.made.group, this.turn), best = new Map<number, number>();
    if (axis) {
      const far = (i: number) => awayFrom(axis, spot.set((i % nx) + 0.5, Math.floor(i / (nx * nz)) + 0.5, (Math.floor(i / nx) % nz) + 0.5).multiplyScalar(v).add(at));
      for (let i = 0; i < first.length; i++) if (first[i]) best.set(first[i], Math.min(best.get(first[i]) ?? Infinity, far(i)));
      for (let i = 0; i < of.length; i++) if (of[i] && !stays.has(of[i]) && far(i) <= best.get(first[i])! + 1.5 * v) stays.add(of[i]);
    } else {
      for (let i = 0; i < of.length; i++) if (of[i] && sizes[of[i]] > (sizes[best.get(first[i]) ?? 0] ?? 0)) best.set(first[i], of[i]);
      for (const no of best.values()) stays.add(no);
    }
    this.release((i) => !stays.has(of[i]), out);
    this.alive = stays.size > 0;
  }
}
const place = new THREE.Matrix4(), spot = new THREE.Vector3(), xyz = ({ x, y, z }: THREE.Vector3) => ({ x, y, z });

/** A part of a model with health of its own. When that is gone all of it falls off, or it explodes. */
export class CraftPart {
  hp: number;
  private gone = false;
  private left = true;
  private seen = 0;
  readonly id: number;
  constructor(readonly def: CraftUnit, private readonly whole: CraftDef, readonly piece: VoxelPiece, made: MadeGroup, private readonly unit: Uint16Array, private readonly no: number, i: number) {
    this.id = PART_ID + 1000 * i + no;
    this.hp = def.hp;
    this.box = made.boxes.get(no)!.clone().translate(piece.origin);
    for (const u of unit) if (u === no) this.size++;
  }
  private readonly box: THREE.Box3; // where it was built
  get extent(): THREE.Box3 {
    return this.box;
  }
  private size = 0;
  private readonly mine = (i: number) => this.unit[i] === this.no;

  /** Is there anything left of it? */
  get alive(): boolean {
    if (this.gone || !this.piece.alive) return false;
    if (this.seen !== this.piece.changes) {
      this.seen = this.piece.changes;
      this.left = this.unit.some((u, i) => u === this.no && this.piece.has(i));
    }
    return this.left;
  }
  get shouldExplode(): boolean {
    return !this.gone && this.hp <= 0;
  }
  get centre(): THREE.Vector3 {
    return this.piece.world(this.box.getCenter(new THREE.Vector3()));
  }
  away(c: THREE.Vector3): number {
    return this.box.distanceToPoint(this.piece.rest(c));
  }
  touches(p: THREE.Vector3): boolean {
    if (!this.gone) for (const i of this.piece.around(p)) if (this.mine(i)) return true;
    return false;
  }
  hurt(c: THREE.Vector3, damage: number, seed: number, out?: RemovedVoxel[]) {
    if (this.gone) return;
    this.hp -= damage;
    if (this.whole.breaks === 'bits' || !this.piece.alive) return; // that makes its own holes
    this.piece.mask = this.mine;
    dent([this.piece], c, this.away(c), 0.1 * this.size * Math.min(1.5, damage / this.def.hp), seed, out);
    this.piece.mask = null;
  }
  /** Nothing of it stays. */
  shatter(out?: RemovedVoxel[]) {
    this.gone = true;
    if (this.piece.alive) this.piece.release(this.mine, out);
  }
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
    if (this.def.breaks !== 'never' || this.dirty) super.settle(terrain, out); // a part of it can fall off even then
  }
  protected held(t: Terrain) {
    return this.lifted || super.held(t);
  }
}

/** A model of one's own with health: it falls apart or explodes when that is gone. */
export class CraftPiece extends Fragile {
  private readonly size: number; // voxels it has
  /** What of it moves. */
  readonly movers: MoverPiece[] = [];

  constructor(readonly def: CraftDef, m: Model, at: THREE.Vector3, i: number, public lifted: boolean, all: Model[]) {
    super(CRAFT_ID + i, def.hp, m, at, { craft: i });
    this.through = def.pass;
    this.rooted = roots(m);
    this.special();
    let n = 0;
    for (const { cells } of [m, ...all]) for (const c of cells) if (c) n++;
    this.size = n;
  }
  get shouldExplode(): boolean {
    return !this.over && this.hp <= 0;
  }
  private over = false;
  /** The box around it before anything moves. */
  get extent(): THREE.Box3 {
    return this.movers.reduce((b, p) => b.union(p.built), this.box.clone());
  }
  get centre(): THREE.Vector3 {
    return this.extent.getCenter(new THREE.Vector3());
  }
  away(c: THREE.Vector3): number {
    return Math.min(...[this, ...this.movers].filter((p) => p.alive).map((p) => p.gap(c)));
  }
  touches(p: THREE.Vector3): boolean {
    return super.touches(p) || this.movers.some((m) => !m.around(p).next().done);
  }
  hurt(c: THREE.Vector3, damage: number, seed: number, out?: RemovedVoxel[]) {
    if (this.over) return;
    this.hp -= damage;
    dent([this, ...this.movers], c, this.away(c), 0.05 * this.size * Math.min(1.5, damage / this.maxHp), seed, out);
  }
  protected held(t: Terrain) {
    return this.lifted || super.held(t);
  }
  /** Nothing of it stays. */
  shatter(out?: RemovedVoxel[]) {
    this.over = true;
    for (const p of [this, ...this.movers]) {
      if (p.alive) p.release(() => true, out);
      p.alive = false;
      if (p.mesh) p.mesh.visible = false;
    }
  }
}

/** Where the corner of a model is that stands in a level. */
export const craftCorner = (d: CraftDef, s: CraftSpot, t: Terrain, houses: HouseDef[]) => corner(madeCraft(d, s.turn).shape, s.x, craftFloor(s, houses, t) + s.up, s.z);
export function placeCraft(d: CraftDef, s: CraftSpot, i: number, t: Terrain, houses: HouseDef[]): { piece: CraftBlock | CraftPiece; movers: MoverPiece[]; parts: CraftPart[] } {
  const made = madeCraft(d, s.turn), { shape } = made, floor = craftFloor(s, houses, t), at = corner(shape, s.x, floor + s.up, s.z), lifted = floor + s.up > t.floorOf(s) + 0.05; // what is on a table or a floor doesn't need the ground
  const piece = d.breaks === 'falls' || d.breaks === 'explodes' ? new CraftPiece(d, shape, at, i, lifted, made.movers.map((q) => q.shape)) : new CraftBlock(d, shape, at, i, lifted);
  const base = new THREE.Vector3(s.x, floor + s.up - made.lift, s.z), movers: MoverPiece[] = [], drive = new Drive(d.moves, s.still);
  for (const q of made.movers) { // those that carry others come first
    const { on } = d.moves[q.group - 1];
    movers.push(new MoverPiece(d, q, movers.find((o) => o.made.group === on) ?? piece, base, made.lift, s.turn, i, drive));
  }
  if (piece instanceof CraftPiece) piece.movers.push(...movers);
  const parts = [made, ...made.movers].flatMap((g, k) => [...g.boxes.keys()].map((no) => new CraftPart(made.units[no - 1], d, k ? movers[k - 1] : piece, g, g.unit!, no, i)));
  return { piece, movers, parts };
}

export function placeHouse(h: HouseDef, i: number, t: Terrain): { piece: HousePiece; geo: THREE.BufferGeometry } {
  const { base, deep } = houseSpot(h, t), { shape, geo } = madeHouse(h, deep);
  return { piece: new HousePiece(h, shape, corner(shape, h.x, base, h.z), i), geo };
}
export function placeVehicle(d: VehicleDef, i: number, t: Terrain): { piece: VehiclePiece; geo: THREE.BufferGeometry } {
  const { shape, geo } = madeVehicle(d);
  return { piece: new VehiclePiece(d, shape, corner(shape, d.x, t.floorOf(d), d.z), i), geo };
}

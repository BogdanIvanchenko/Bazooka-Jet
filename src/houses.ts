import { Blocks, GLASS, blend, quarter, rgbOf, tone, type Model } from './model';
import type { Inside } from './rubble';
import { ruinHouse } from './ruin';
import { hash3 } from './voxel';

export const HOUSE_TYPES = ['bungalow', 'spanish', 'homestead', 'factory'] as const;
export type HouseType = (typeof HOUSE_TYPES)[number];
export const HOUSE_NAMES: Record<HouseType, string> = { bungalow: 'Bungalow', spanish: 'Spanish house', homestead: 'Homestead', factory: 'Prefab house' };

/** How a house looks. The same settings always give the same house. */
export interface HouseLook {
  type: HouseType;
  w: number; // width of the front, metres
  d: number; // depth, with its porch
  h: number; // height of its walls
  rooms: number;
  color: string; // walls
  color2: string; // trim: frames, posts, shutters
  color3: string; // roof
  voxel: number; // size of the voxels, metres
  seed: number; // other rooms
  rot: number; // quarter turns; at 0 the front looks towards +z
  ruin?: number; // it is abandoned, and so much of it is broken, 0–1; see ruin.ts
}
/** (x, z) is its middle. */
export interface HouseDef extends HouseLook {
  x: number;
  z: number;
  y?: number;
  hp: number; // damage a cubic metre of it takes
}

export const HOUSE = { w: [5, 20], d: [5, 20], h: [2.6, 6], rooms: [1, 8], hp: [5, 2000], voxels: [0.1, 0.125, 0.167], seeds: 999, most: 80, deep: 3 } as const;
const START: Record<HouseType, Pick<HouseDef, 'w' | 'd' | 'h' | 'rooms' | 'color' | 'color2' | 'color3'>> = {
  bungalow: { w: 10, d: 11, h: 2.8, rooms: 5, color: '#7f8a68', color2: '#ece4d0', color3: '#5b4a40' },
  spanish: { w: 11, d: 10, h: 3, rooms: 5, color: '#efe5d3', color2: '#6b4429', color3: '#b4573a' },
  homestead: { w: 9, d: 9, h: 3, rooms: 4, color: '#e6e3da', color2: '#3d5648', color3: '#5a5e63' },
  factory: { w: 12, d: 8, h: 3.2, rooms: 4, color: '#98a1a6', color2: '#24272b', color3: '#5f676d' },
};
export const defaultHouse = (type: HouseType, seed = 1): Omit<HouseDef, 'x' | 'z'> => ({ type, ...START[type], hp: 75, voxel: 0.125, seed, rot: 0 });

/** The voxels of big houses are larger, so that shooting at them stays quick. */
export const houseVoxel = (l: Pick<HouseLook, 'w' | 'd' | 'h' | 'voxel'>) => Math.max(l.voxel, Math.cbrt((l.w * l.d * (l.h + 3)) / 1100000));

type RoomKind = 'living' | 'kitchen' | 'bed' | 'bath' | 'dining' | 'study' | 'laundry' | 'studio';
const ROOMS: RoomKind[][] = [['studio'], ['living', 'bed'], ['living', 'kitchen', 'bed'], ['living', 'kitchen', 'bed', 'bath']];
const MORE: RoomKind[] = ['living', 'kitchen', 'bed', 'bath', 'bed', 'dining', 'study', 'laundry'];
const SHARE: Record<RoomKind, number> = { studio: 1, living: 1.7, kitchen: 1.1, bed: 1.25, bath: 0.75, dining: 1, study: 0.95, laundry: 0.7 };

/** Cells from–to. */
interface Rect {
  x0: number;
  x1: number;
  z0: number;
  z1: number;
}
interface Room extends Rect {
  kind: RoomKind;
}
/** An opening in the wall between two rooms, or to the outside: `at` is the wall, a–b the opening along it. */
interface Way {
  axis: 'x' | 'z'; // the wall runs along the other one
  at: number;
  a: number;
  b: number;
}

/** Divides a rectangle into rooms. Null if they don't fit. */
function divide(r: Rect, kinds: RoomKind[], least: number, flip: boolean): { rooms: Room[]; walls: { axis: 'x' | 'z'; at: number; a: Room[]; b: Room[] }[] } | null {
  const W = r.x1 - r.x0, D = r.z1 - r.z0;
  if (W < least || D < least) return null;
  if (kinds.length === 1) return { rooms: [{ ...r, kind: kinds[0] }], walls: [] };
  const k = Math.ceil(kinds.length / 2), A = kinds.slice(0, k), B = kinds.slice(k), sum = (l: RoomKind[]) => l.reduce((n, q) => n + SHARE[q], 0), share = sum(A) / (sum(A) + sum(B));
  for (const axis of W >= D ? (['x', 'z'] as const) : (['z', 'x'] as const)) {
    const long = axis === 'x' ? W : D, cut = Math.round((long - 1) * share);
    if (cut < least || long - 1 - cut < least) continue;
    // the first rooms are at the front
    const first = axis === 'x' && !flip, at = axis === 'x' ? r.x0 + (first ? cut : long - 1 - cut) : r.z0 + long - 1 - cut;
    const low = axis === 'x' ? { ...r, x1: at } : { ...r, z1: at }, high = axis === 'x' ? { ...r, x0: at + 1 } : { ...r, z0: at + 1 };
    const a = divide(first ? low : high, A, least, flip), b = divide(first ? high : low, B, least, !flip);
    if (a && b) return { rooms: [...a.rooms, ...b.rooms], walls: [...a.walls, ...b.walls, { axis, at, a: a.rooms, b: b.rooms }] };
  }
  return null;
}

const WOOD = 0x7a5433, DARK_WOOD = 0x54382a, STONE = 0x83817a, BRICK = 0x8c4a35, PLASTER = 0xe4d9c4, CONCRETE = 0x9a9a96, STEEL = 0xb9bec2, WHITE = 0xecebe6, PANE = 0x3a5468;

/** Is what is put in front of a wall in the way of its window? */
interface Piece {
  a: number; // along the wall, metres
  b: number; // away from it
  tall?: boolean; // hides windows
  /** `put` takes voxels: along the wall, up, away from it. */
  draw(put: (u: number, y: number, v: number, c: number) => void, A: number, B: number, U: (m: number) => number): void;
}
type Put = Parameters<Piece['draw']>[0];
const slab = (put: Put, u0: number, u1: number, y0: number, y1: number, v0: number, v1: number, c: number | ((u: number, y: number, v: number) => number)) => {
  for (let y = y0; y < Math.max(y0 + 1, y1); y++) for (let v = v0; v < Math.max(v0 + 1, v1); v++) for (let u = u0; u < Math.max(u0 + 1, u1); u++) put(u, y, v, typeof c === 'number' ? tone(c) : c(u, y, v));
};
const chair = (put: Put, u: number, v: number, s: number, U: (m: number) => number, back: number, c: number) => {
  slab(put, u, u + s, U(0.35), U(0.35) + 1, v, v + s, c);
  for (const [a, b] of [[0, 0], [s - 1, 0], [0, s - 1], [s - 1, s - 1]]) slab(put, u + a, u + a + 1, 0, U(0.35), v + b, v + b + 1, blend(c, 0, 0.3));
  if (back === 0) slab(put, u, u + s, U(0.35), U(0.85), v, v + 1, c);
  if (back === 1) slab(put, u, u + s, U(0.35), U(0.85), v + s - 1, v + s, c);
};
const FABRIC = [0x4f6d7a, 0x8a4b3c, 0x6b7a4f, 0x8c7a5c, 0x5b5470, 0xa8743f];
const table = (c: number): Piece['draw'] => (put, A, B, U) => {
  slab(put, 0, A, U(0.7), U(0.7) + 1, 0, B, c);
  for (const [u, v] of [[0, 0], [A - 1, 0], [0, B - 1], [A - 1, B - 1]]) slab(put, u, u + 1, 0, U(0.7), v, v + 1, blend(c, 0, 0.25));
};
function furniture(cloth: number): Record<string, Piece> {
  return {
    sofa: { a: 1.9, b: 0.85, draw(put, A, B, U) {
      slab(put, 0, A, 0, U(0.4), 0, B, (u) => tone(cloth, u === A >> 1 ? 0.8 : 1));
      slab(put, 0, A, U(0.4), U(0.85), 0, Math.max(1, U(0.22)), tone(cloth, 0.9) & 0xffffff);
      for (const u of [0, A - 2]) slab(put, u, u + 2, 0, U(0.6), 0, B, tone(cloth, 0.85) & 0xffffff);
    } },
    tv: { a: 1.5, b: 0.4, draw(put, A, B, U) {
      slab(put, 0, A, 0, U(0.45), 0, B, (u) => tone(WOOD, u % 4 === 3 ? 0.75 : 1));
      slab(put, 1, A - 1, U(0.55), U(1.2), 0, 1, (u, y) => tone(u === 1 || u === A - 2 || y === U(0.55) || y === U(1.2) - 1 ? 0x15171a : 0x24384a));
      slab(put, A >> 1, (A >> 1) + 1, U(0.45), U(0.55), 0, 1, 0x15171a);
    } },
    shelf: { a: 1.1, b: 0.3, tall: true, draw(put, A, B, U) {
      const top = U(1.9), each = Math.max(3, U(0.38));
      slab(put, 0, A, 0, top, 0, B, (u, y, v) => (u === 0 || u === A - 1 || y % each === 0 || y === top - 1 || v < B - 1 ? tone(DARK_WOOD) : tone(FABRIC[Math.floor(hash3(u, y / each | 0, 3) * 6)], 0.8 + 0.4 * hash3(u, y, 5))));
    } },
    counter: { a: 2, b: 0.6, draw(put, A, B, U) {
      const top = U(0.9), sink = U(0.5);
      slab(put, 0, A, 0, top - 1, 0, B, (u, _, v) => tone(v === B - 1 && u % U(0.5) === 0 ? 0xa8a294 : 0xd8d2c2));
      slab(put, 0, A, top - 1, top, 0, B, (u, _, v) => tone(u > 1 && u < 2 + sink && v > 0 && v < B - 1 ? 0x8f979c : 0x4b4a48));
      slab(put, 1 + (sink >> 1), 2 + (sink >> 1), top, top + 2, 0, 1, STEEL);
      slab(put, 0, A, U(1.55), U(2.05), 0, Math.max(1, U(0.3)), (u) => tone(0xd8d2c2, u % U(0.5) === 0 ? 0.8 : 1));
    }, tall: true },
    stove: { a: 0.6, b: 0.6, draw(put, A, B, U) {
      const top = U(0.9);
      slab(put, 0, A, 0, top, 0, B, (u, y, v) => tone(y === top - 1 ? ((u === 1 || u === A - 2) && (v === 1 || v === B - 2) ? 0xb0401f : 0x202225) : v === B - 1 && y > 1 && y < top - 2 && u > 0 && u < A - 1 ? 0x202225 : 0xc9ccce));
    } },
    fridge: { a: 0.7, b: 0.7, tall: true, draw(put, A, B, U) {
      slab(put, 0, A, 0, U(1.8), 0, B, (u, y, v) => tone(v === B - 1 && (y === U(1.15) || (u === 1 && Math.abs(y - U(1.15)) < 3)) ? 0x7c8388 : 0xdfe3e5));
    } },
    table: { a: 1.1, b: 0.7, draw: table(WOOD) },
    bed: { a: 1.4, b: 2, draw(put, A, B, U) {
      slab(put, 0, A, 0, U(0.25), 0, B, DARK_WOOD);
      slab(put, 0, A, U(0.25), U(0.5), 0, B, (_u, _y, v) => (v < U(0.55) ? tone(WHITE) : tone(cloth, v % 4 === 0 ? 0.88 : 1)));
      slab(put, 1, A - 1, U(0.5), U(0.5) + 1, 1, U(0.45), (u) => (u === A >> 1 ? 0 : tone(0xffffff)));
      slab(put, 0, A, 0, U(0.95), 0, 1, DARK_WOOD);
    } },
    night: { a: 0.45, b: 0.4, draw(put, A, B, U) {
      slab(put, 0, A, 0, U(0.5), 0, B, WOOD);
      slab(put, A >> 1, (A >> 1) + 1, U(0.5), U(0.7), B >> 1, (B >> 1) + 1, 0x333333);
      slab(put, (A >> 1) - 1, (A >> 1) + 2, U(0.7), U(0.92), (B >> 1) - 1, (B >> 1) + 2, 0xf3dfa8);
    } },
    wardrobe: { a: 1.2, b: 0.55, tall: true, draw(put, A, B, U) {
      slab(put, 0, A, 0, U(2), 0, B, (u, y, v) => tone(v === B - 1 && Math.abs(u - (A - 1) / 2) > 0.6 && Math.abs(u - (A - 1) / 2) < 1.7 && y === U(1) ? 0xd8c27a : WOOD, v === B - 1 && u === A >> 1 ? 0.7 : 0.95));
    } },
    tub: { a: 1.6, b: 0.75, draw(put, A, B, U) {
      slab(put, 0, A, 0, U(0.55), 0, B, (u, y, v) => (y > 1 && u > 0 && u < A - 1 && v > 0 && v < B - 1 ? (y < U(0.55) - 1 ? tone(0x8fc4d2) : 0) : tone(WHITE)));
      slab(put, 0, 1, U(0.55), U(0.8), B >> 1, (B >> 1) + 1, STEEL);
    } },
    toilet: { a: 0.45, b: 0.65, draw(put, A, B, U) {
      slab(put, 0, A, 0, U(0.4), 0, B, (u, _, v) => (v === B - 1 && (u === 0 || u === A - 1) ? 0 : tone(WHITE)));
      slab(put, 0, A, U(0.4), U(0.8), 0, Math.max(1, U(0.2)), WHITE);
    } },
    basin: { a: 0.6, b: 0.45, draw(put, A, B, U) {
      slab(put, 1, A - 1, 0, U(0.7), 0, B - 1, 0xb9b3a4);
      slab(put, 0, A, U(0.7), U(0.85), 0, B, (u, y, v) => tone(y === U(0.85) - 1 && u > 0 && u < A - 1 && v > 0 && v < B - 1 ? 0x8fb4c0 : WHITE));
      slab(put, 0, A, U(1.2), U(1.8), 0, 1, 0x9fc0cc);
    } },
    desk: { a: 1.3, b: 0.6, draw(put, A, B, U) {
      table(WOOD)(put, A, B, U);
      slab(put, 1, 1 + U(0.55), U(0.8), U(1.15), 1, 2, 0x1c2733);
      slab(put, U(0.3), U(0.3) + 1, U(0.7) + 1, U(0.8), 1, 2, 0x1c1c1e);
    } },
    washer: { a: 0.65, b: 0.6, draw(put, A, B, U) {
      const c = (A - 1) / 2, m = U(0.45);
      slab(put, 0, A, 0, U(0.88), 0, B, (u, y, v) => tone(v === B - 1 && Math.hypot(u - c, y - m) < U(0.2) ? 0x33424c : WHITE));
    } },
  };
}
/** What stands in each room, the most important first. A `*` one stands in the middle. */
const FITTING: Record<RoomKind, string[]> = {
  studio: ['bed', 'counter', 'stove', 'fridge', 'sofa', 'wardrobe'],
  living: ['sofa', 'tv', 'shelf', '*low'],
  kitchen: ['counter', 'stove', 'fridge', '*table'],
  bed: ['bed', 'wardrobe', 'night'],
  bath: ['tub', 'toilet', 'basin'],
  dining: ['*table', 'shelf'],
  study: ['desk', 'shelf', 'sofa'],
  laundry: ['washer', 'washer', 'shelf'],
};

/** Outer walls: 0 front (+z), 1 back, 2 left (−x), 3 right. */
type Side = 0 | 1 | 2 | 3;

/** The measures of a house that is not turned, in voxels. Its outer walls stand from x0 to x1 and from z0 to zb, and are T thick; its porch ends at z1. */
function measures(l: HouseLook) {
  const v = houseVoxel(l), U = (m: number) => Math.max(1, Math.round(m / v)), { type } = l, W = U(l.w), D = U(l.d);
  const eave = U(type === 'bungalow' ? 0.7 : type === 'spanish' ? 0.25 : type === 'homestead' ? 0.35 : 0.4), slope = type === 'bungalow' ? 0.42 : type === 'homestead' ? 0.95 : 0.1;
  const porch = type === 'factory' ? 0 : Math.min(U(type === 'bungalow' ? 2 : 1.7), Math.round(D * 0.3)), side = eave + U(0.75), x0 = side, z0 = eave + U(0.3), z1 = z0 + D;
  return { v, U, W, D, H0: U(l.h), eave, slope, porch, side, x0, x1: x0 + W, z0, z1, zb: z1 - porch, T: Math.max(1, Math.round(0.2 / v)) };
}

/** What carries the roof of a house, as numbers of voxels in its model. */
export interface Bearing {
  /** The outer walls in turn, so that each stands next to the one before and after it. Each is a list of columns from the floor up; a column has the voxels of every layer, from outside to inside. */
  walls: number[][][][];
  /** Does this voxel belong to the roof? */
  roof(i: number): boolean;
  inside: Inside;
}
/** `m` is the model of this house, whole. */
export function bearing(l: HouseLook, m: Model): Bearing {
  const { v, H0, eave, slope, x0, x1, z0, zb, T } = measures(l), { nx, nz, cells } = m, turns = ((l.rot % 4) + 4) % 4, F = Math.round(m.y / v) + 1, H = F + H0;
  const [wide, long] = turns % 2 ? [nz, nx] : [nx, nz]; // before it was turned
  const at = (x: number, y: number, z: number) => { // turned like quarter() does it
    for (let k = 0, a = wide, b = long; k < turns; k++, [a, b] = [b, a]) [x, z] = [z, a - 1 - x];
    return x + nx * (z + nz * y);
  };
  const wall = (from: number, to: number, place: (u: number, d: number) => [number, number]) => {
    const all: number[][][] = [];
    for (let u = from; u < to; u++) {
      const column = Array.from({ length: H0 }, (_, k) => Array.from({ length: T }, (_, d) => {
        const [x, z] = place(u, d);
        return at(x, F + k, z);
      }));
      if (column.every((layer) => layer.some((i) => cells[i]))) all.push(column); // where the door is nothing carries the roof
    }
    return all;
  };
  const inside = new Uint8Array(nx * nz), inner = new Uint8Array(nx * nz), low = H - Math.ceil(slope * eave) - 2; // the eaves hang lower than the walls are high
  for (let z = z0; z < zb; z++) for (let x = x0; x < x1; x++) inside[at(x, 0, z)] = 1;
  for (let z = z0 + T; z < zb - T; z++) for (let x = x0 + T; x < x1 - T; x++) inner[at(x, 0, z)] = 1;
  return {
    inside: { floor: F, top: H, inner },
    walls: [wall(x0, x1, (u, d) => [u, zb - 1 - d]), wall(z0, zb, (u, d) => [x1 - 1 - d, u]), wall(x0, x1, (u, d) => [u, z0 + d]), wall(z0, zb, (u, d) => [x0 + d, u])],
    roof: (i) => Math.floor(i / (nx * nz)) >= (inside[i % (nx * nz)] ? H : low),
  };
}

/** Builds a house on ground that is up to `deep` metres lower than its highest place. */
export function houseModel(l: HouseLook, deep = 0): Model {
  const { v, U, W, D, H0, eave, slope, porch, side, x0, x1, z0, z1, zb, T } = measures(l), { type } = l, wall = rgbOf(l.color), trim = rgbOf(l.color2), roofC = rgbOf(l.color3), seed = l.seed;
  const riser = Math.max(1, Math.floor(0.25 / v + 0.01)), steps = deep > 0 ? Math.ceil((U(deep) + 1) / riser) - 1 : 0; // no step may be higher than characters walk up, see STEP
  const tread = U(0.3), front = Math.max(eave, steps * tread) + U(0.3), g = deep > 0 ? U(deep) + U(0.25) : U(0.25);
  const F = g + 1, H = F + H0; // the floor, and the top of the walls
  const half = (type === 'homestead' ? D - porch : D) / 2, rise = Math.ceil(type === 'factory' ? slope * D : type === 'spanish' ? U(1.3) : slope * half);
  const b = new Blocks(W + 2 * side, H + rise + U(1.3), D + eave + U(0.3) + front);

  // ---------- colours of the walls ----------
  const outside = (u: number, y: number): number => {
    const n = 0.96 + 0.08 * hash3(u, y, 1, 4);
    if (type === 'bungalow') return tone(wall, ((y - F) % 2 ? 1 : 0.86) * n);
    if (type === 'spanish') return tone(wall, 0.93 + 0.09 * hash3(u >> 2, y >> 2, 2, 4) * n);
    if (type === 'homestead') return tone(wall, (u % 3 ? 1 : 0.85) * n);
    return tone(wall, u % 2 ? 1 : 0.8);
  };
  const inner = (y: number) => tone(type === 'factory' ? 0xd9dad6 : PLASTER, y === F ? 0.7 : 1);
  const base = (x: number, y: number, z: number) => {
    const n = 0.85 + 0.25 * hash3((x + z) >> 2, y >> 1, 7, 4);
    return type === 'bungalow' ? brick(x + z, y) : tone(type === 'homestead' ? STONE : type === 'spanish' ? blend(wall, STONE, 0.4) : CONCRETE, type === 'factory' ? 1 : n);
  };
  function brick(u: number, y: number): number {
    const row = y >> 1, k = u + (row & 1) * 2;
    return tone(k % 4 === 0 ? 0x9a8f82 : blend(BRICK, 0xa9674a, hash3(k >> 2, row, 1, 9)), 0.92 + 0.12 * hash3(u, y, 6));
  }
  /** A place on an outer wall: u along it, `d` voxels in from its face (−1 stands out). */
  const spot = (s: Side, u: number, d: number): [number, number] => (s === 0 ? [u, zb - 1 - d] : s === 1 ? [u, z0 + d] : s === 2 ? [x0 + d, u] : [x1 - 1 - d, u]);
  const on = (s: Side, u: number, y: number, d: number, c: number) => {
    const [x, z] = spot(s, u, d);
    b.set(x, y, z, c);
  };

  // ---------- foundation and floor ----------
  const edge = Math.max(2, U(0.25));
  b.box(x0, 0, z0, x1, g, z1, (x, y, z) => (x < x0 + edge || x >= x1 - edge || z < z0 + edge || z >= z1 - edge || (z >= zb - edge && z < zb) ? base(x, y, z) : 0));
  b.box(x0, g, z0, x1, F, z1, (x, _, z) => (z >= zb && type !== 'spanish' && type !== 'factory' ? tone(type === 'bungalow' ? 0x8d8d88 : WOOD, x % 2 ? 1 : 0.88) : tone(type === 'spanish' ? 0xb06a4a : CONCRETE, (x >> 2) + (z >> 2) & 1 ? 1 : 0.9)));

  // ---------- rooms ----------
  const least = Math.max(U(1.9), 6), all: Rect = { x0: x0 + T, x1: x1 - T, z0: z0 + T, z1: zb - T };
  let plan: ReturnType<typeof divide> = null;
  for (let n = Math.min(8, Math.max(1, Math.round(l.rooms))); n > 0 && !plan; n--) plan = divide(all, ROOMS[n - 1] ?? MORE.slice(0, n), n === 1 ? 1 : least, seed % 2 === 1);
  const rooms = plan!.rooms, wide = Math.max(U(1), Math.ceil(0.85 / v)), high = Math.min(H0 - 1, U(2.15));
  // walls, solid at first
  for (const s of [0, 1, 2, 3] as Side[]) for (let u = s < 2 ? x0 : z0; u < (s < 2 ? x1 : zb); u++) for (let y = F; y < H; y++) for (let d = 0; d < T; d++) on(s, u, y, d, d === T - 1 && T > 1 ? inner(y) : outside(u, y));
  // the inner layer of one wall must not show at the end of another
  for (const x of [x0, x1 - 1]) b.box(x, F, z0, x + 1, H, zb, (_, y, z) => outside(z, y));
  for (const z of [z0, zb - 1]) b.box(x0, F, z, x1, H, z + 1, (x, y) => outside(x, y));
  const ways: Way[] = [];
  for (const w of plan!.walls) {
    const lo = (r: Room) => (w.axis === 'x' ? r.z0 : r.x0), hi = (r: Room) => (w.axis === 'x' ? r.z1 : r.x1), at = (r: Room) => (w.axis === 'x' ? r.x0 === w.at + 1 || r.x1 === w.at : r.z0 === w.at + 1 || r.z1 === w.at);
    const from = Math.min(...w.a.filter(at).map(lo)), to = Math.max(...w.a.filter(at).map(hi));
    for (let u = from; u < to; u++) for (let y = F; y < H; y++) b.set(w.axis === 'x' ? w.at : u, y, w.axis === 'x' ? u : w.at, inner(y));
    // a doorway where two of the rooms are next to each other, rather not through the bath
    let best: Way | null = null, score = -Infinity;
    for (const p of w.a) for (const q of w.b) {
      if (!at(p) || !at(q)) continue;
      const a = Math.max(lo(p), lo(q)), e = Math.min(hi(p), hi(q));
      if (e - a < wide + 1) continue;
      const good = Math.min(e - a, U(3)) - ['bath', 'laundry'].reduce((n, k) => n + (p.kind === k || q.kind === k ? U(2) : 0), 0) + (p.kind === 'living' || q.kind === 'living' ? U(1) : 0);
      if (good <= score) continue;
      score = good;
      const room = e - a - wide, off = Math.min(room - 1, Math.max(1, Math.round(room * (hash3(w.at, a, 1, seed) < 0.5 ? 0.2 : 0.8))));
      best = { axis: w.axis, at: w.at, a: a + off, b: a + off + wide };
    }
    if (best) ways.push(best);
  }
  for (const w of ways) for (let u = w.a - 1; u <= w.b; u++) for (let y = F; y <= F + high; y++) {
    const gap = u >= w.a && u < w.b && y < F + high, x = w.axis === 'x' ? w.at : u, z = w.axis === 'x' ? u : w.at;
    if (b.get(x, y, z)) b.set(x, y, z, gap ? 0 : tone(type === 'factory' ? trim : DARK_WOOD));
  }

  // ---------- front door and windows ----------
  const home = rooms[0], cx = (x0 + x1) >> 1, dw = wide + 1, doorC = Math.round(Math.min(home.x1 - dw / 2 - 2, Math.max(home.x0 + dw / 2 + 2, cx))), da = doorC - (dw >> 1), db = da + dw;
  const arched = type === 'spanish', glass = (u: number, y: number) => GLASS | tone(PANE, 0.85 + 0.35 * hash3((u + y) >> 2, 1, 1, seed));
  const round = (u: number, a: number, e: number, y: number, top: number) => { // inside of an arch whose highest place is `top`
    const r = (e - a) / 2, x = u + 0.5 - (a + e) / 2, k = y + 0.5 - (top - r * 0.75);
    return k <= 0 || (x / r) ** 2 + (k / (r * 0.75)) ** 2 <= 1;
  };
  const doorTop = Math.min(H - 1, F + high + (arched ? 2 : 0));
  for (let u = da - 1; u <= db; u++) for (let y = F; y <= doorTop; y++) {
    const gap = u >= da && u < db && y < doorTop && (!arched || round(u, da, db, y, doorTop));
    for (let d = 0; d < T; d++) if (gap) on(0, u, y, d, 0);
    if (!gap && (!arched || (u >= da - 1 && round(u, da - 1, db + 1, y, doorTop + 1)))) on(0, u, y, 0, tone(type === 'factory' ? 0xd9772b : trim));
  }
  // it stands open, against the wall
  const leaf = da - home.x0 >= home.x1 - db ? -1 : 1;
  for (let k = 0; k < dw - 1; k++) for (let y = F; y < doorTop - 1; y++) if ((leaf < 0 ? da - 1 - k : db + k) >= home.x0 && db + k < (leaf < 0 ? Infinity : home.x1)) b.set(leaf < 0 ? da - 1 - k : db + k, y, zb - T - 1, tone(type === 'factory' ? 0xd9772b : type === 'bungalow' ? 0x7c3b2c : type === 'spanish' ? DARK_WOOD : trim, k === dw - 3 && y === F + U(1) ? 1.6 : k % 3 === 0 ? 0.85 : 1));

  const panes: { s: Side; a: number; b: number; low: number; top: number }[] = [];
  const window = (s: Side, a: number, e: number, sill: number, head: number) => {
    const deepIn = T - 1 > 0 ? 1 : 0, top = Math.min(H - 2, F + head), low = F + sill;
    panes.push({ s, a, b: e, low, top });
    const across = type === 'factory' ? U(0.75) : Math.max(3, Math.round((e - a) / (e - a > U(1.3) ? 3 : 2))), rows = type === 'factory' ? U(0.8) : (top - low) >> 1;
    for (let u = a - 1; u <= e; u++) for (let y = low - 1; y <= top; y++) {
      const gap = u >= a && u < e && y >= low && y < top && (!arched || round(u, a, e, y, top));
      if (!gap) {
        if (!arched || round(u, a - 1, e + 1, y, top + 1)) on(s, u, y, 0, tone(trim));
        continue;
      }
      for (let d = 0; d < T; d++) on(s, u, y, d, 0);
      const bar = (u > a && (u - a) % across === 0 && u < e - 1) || (y > low && (y - low) % rows === 0 && y < top - 1);
      on(s, u, y, deepIn, bar ? tone(trim, 0.95) : glass(u, y));
    }
    if (type !== 'factory') for (let u = a - 1; u <= e; u++) on(s, u, low - 1, -1, tone(arched ? roofC : trim, 1.05));
    if (type === 'homestead' && !(s === 0 && (Math.abs(a - db) < U(0.6) || Math.abs(e - da) < U(0.6)))) for (const [f, t] of [[a - 1 - U(0.35), a - 1], [e + 1, e + 1 + U(0.35)]]) for (let u = f; u < t; u++) for (let y = low; y < top; y++) if (u > (s < 2 ? x0 : z0) && u < (s < 2 ? x1 : zb) - 1) on(s, u, y, -1, tone(trim, y % 2 ? 0.85 : 1.1));
  };
  for (const r of rooms) {
    const small = r.kind === 'bath' || r.kind === 'laundry', sill = type === 'factory' && !small ? U(0.4) : small ? U(1.4) : U(0.9), head = Math.min(H0 - 2, U(type === 'factory' ? 2.6 : 2.1));
    const spans: [Side, number, number][] = [];
    if (r.z1 === zb - T) {
      if (r === home) spans.push([0, r.x0, da - 2], [0, db + 2, r.x1]);
      else spans.push([0, r.x0, r.x1]);
    }
    if (r.z0 === z0 + T) spans.push([1, r.x0, r.x1]);
    if (r.x0 === x0 + T) spans.push([2, r.z0, r.z1]);
    if (r.x1 === x1 - T) spans.push([3, r.z0, r.z1]);
    for (const [s, a, e] of spans) {
      const long = e - a, w = Math.min(U(small ? 0.6 : type === 'factory' ? 3 : r.kind === 'living' ? 1.7 : 1.2), long - U(0.5));
      if (w < U(0.45)) continue;
      const n = type !== 'factory' && !small && long > U(4.4) ? 2 : 1;
      for (let k = 0; k < n; k++) {
        const mid = a + Math.round((long * (k + 0.5)) / n) - (w >> 1);
        window(s, mid, mid + w, sill, head);
      }
    }
  }
  // the corners
  if (type === 'bungalow' || type === 'homestead') for (const x of [x0, x1 - 1]) for (const z of [z0, zb - 1]) b.box(x, F, z, x + 1, H, z + 1, tone(trim));

  // ---------- floors and furniture ----------
  for (const r of rooms) {
    const wet = r.kind === 'bath' || r.kind === 'kitchen' || r.kind === 'laundry';
    b.box(r.x0, g, r.z0, r.x1, F, r.z1, (x, _, z) => wet ? tone((x >> 2) + (z >> 2) & 1 ? 0xd9d6cc : 0x8f9a9c) : tone(type === 'factory' ? 0xa8a49a : type === 'spanish' ? 0xa9603f : 0x94683f, type === 'factory' ? 0.97 + 0.05 * hash3(x, z, 2) : (x % 3 === 0 ? 0.82 : 1) * (0.92 + 0.14 * hash3(x / 3 | 0, z >> 4, 1))));
  }
  furnish();
  function furnish() {
    rooms.forEach((r, n) => {
      const w = r.x1 - r.x0, d = r.z1 - r.z0, taken = new Uint8Array(w * d), cloth = FABRIC[Math.floor(hash3(n, 5, 1, seed) * FABRIC.length)], stock = furniture(cloth), doors: [number, number][] = [];
      stock.low = { a: 0.9, b: 0.5, draw: (put, A, B, U) => slab(put, 0, A, 0, U(0.4), 0, B, (u, y, q) => (y === U(0.4) - 1 || ((u === 0 || u === A - 1) && (q === 0 || q === B - 1)) ? tone(WOOD) : 0)) };
      const clear = Math.max(wide, U(0.9)), mine: Way[] = [...ways, ...(r === home ? [{ axis: 'z' as const, at: zb - T, a: da - 1, b: db }] : [])];
      for (const q of mine) {
        const beside = q.axis === 'x' ? (q.at === r.x1 ? 1 : q.at + 1 === r.x0 ? -1 : 0) : q.at === r.z1 ? 1 : q.at + 1 === r.z0 ? -1 : 0, lo = q.axis === 'x' ? r.z0 : r.x0, hi = q.axis === 'x' ? r.z1 : r.x1;
        if (!beside || q.a < lo || q.b > hi) continue;
        for (let k = 0; k < clear; k++) for (let u = q.a; u < q.b; u++) {
          const o = q.axis === 'x' ? (beside > 0 ? w - 1 - k : k) : u - r.x0, p = q.axis === 'x' ? u - r.z0 : beside > 0 ? d - 1 - k : k;
          if (o >= 0 && p >= 0 && o < w && p < d) taken[o + w * p] = 2;
        }
        const k = Math.min(U(0.5), (q.axis === 'x' ? w : d) - 1), mid = (q.a + q.b) >> 1;
        doors.push(q.axis === 'x' ? [beside > 0 ? w - 1 - k : k, mid - r.z0] : [mid - r.x0, beside > 0 ? d - 1 - k : k]);
      }
      if (r === home) for (let k = 0; k < dw - 1; k++) {
        const o = (leaf < 0 ? da - 1 - k : db + k) - r.x0;
        if (o >= 0 && o < w) taken[o + w * (d - 1)] = 1;
      }
      /** Can players still get from door to door? */
      const passes = () => {
        const near = Math.ceil(0.4 / v), rim = Math.floor(0.4 / v), seen = new Uint8Array(w * d), open = (x: number, z: number) => {
          if (taken[x + w * z] !== 2 && (x < rim || z < rim || x >= w - rim || z >= d - rim)) return false;
          for (let q = Math.max(0, z - near); q <= Math.min(d - 1, z + near); q++) for (let o = Math.max(0, x - near); o <= Math.min(w - 1, x + near); o++) if (taken[o + w * q] === 1) return false;
          return true;
        };
        const queue = doors.slice(0, 1);
        if (!queue.length) return true;
        seen[queue[0][0] + w * queue[0][1]] = 1;
        for (let i = 0; i < queue.length; i++) for (const [o, q] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const x = queue[i][0] + o, z = queue[i][1] + q;
          if (x < 0 || z < 0 || x >= w || z >= d || seen[x + w * z] || !open(x, z)) continue;
          seen[x + w * z] = 1;
          queue.push([x, z]);
        }
        if (!doors.every(([x, z]) => seen[x + w * z])) return false;
        // and to nearly every place where there is room to stand
        let lost = 0;
        for (let z = rim; z < d - rim; z++) for (let x = rim; x < w - rim; x++) if (!seen[x + w * z] && open(x, z)) lost++;
        return lost < queue.length * 0.12;
      };
      const place = (p: Piece, s: Side, off: number, away: number): boolean => {
        const A = U(p.a), B = U(p.b), at = (u: number, q: number): [number, number] => (s === 0 ? [off + u, d - 1 - away - q] : s === 1 ? [off + u, away + q] : s === 2 ? [away + q, off + u] : [w - 1 - away - q, off + u]);
        if (off < 0 || away < 0 || off + A > (s < 2 ? w : d) || away + B > (s < 2 ? d : w)) return false;
        const cells: number[] = [];
        for (let q = 0; q < B; q++) for (let u = 0; u < A; u++) {
          const [x, z] = at(u, q), k = x + w * z;
          if (taken[k]) return false;
          cells.push(k);
        }
        for (const k of cells) taken[k] = 1;
        if (!passes()) {
          for (const k of cells) taken[k] = 0;
          return false;
        }
        p.draw((u, y, q, c) => {
          const [x, z] = at(u, q);
          if (x >= 0 && z >= 0 && x < w && z < d && y < H0 - 1) b.set(r.x0 + x, F + y, r.z0 + z, c);
        }, A, B, U);
        return true;
      };
      FITTING[r.kind].forEach((name, i) => {
        if (name[0] === '*') {
          const p = stock[name.slice(1)], s: Side = w >= d ? 1 : 2, A = U(p.a), B = U(p.b), off = ((s === 1 ? w : d) - A) >> 1, away = ((s === 1 ? d : w) - B) >> 1;
          if (Math.min(w, d) < U(name === '*low' ? 2.2 : 2.6) || !place(p, s, off, away) || name === '*low') return;
          // and its chairs
          const c = Math.max(3, U(0.4));
          for (const [q, back] of [[-c, 0], [B, 1]]) for (const u of A >= 2 * c + 3 ? [1, A - 1 - c] : [(A - c) >> 1]) place({ a: c * v, b: c * v, draw: (put) => chair(put, 0, 0, c, U, back, DARK_WOOD) }, s, off + u, away + q);
          return;
        }
        const p = stock[name], A = U(p.a), turn = Math.floor(hash3(n, i, 2, seed) * 4);
        for (let k = 0; k < 4; k++) {
          const s = ([1, 2, 0, 3] as Side[])[(k + turn) % 4], long = (s < 2 ? w : d) - A, mid = long >> 1;
          for (let o = 0; o <= long; o++) {
            // from the corners inwards; a sofa and a screen from the middle outwards
            const off = name === 'sofa' || name === 'tv' || name === 'bed' ? mid + (o & 1 ? -1 : 1) * ((o + 1) >> 1) : o & 1 ? long - (o >> 1) : o >> 1;
            const from = (s < 2 ? r.x0 : r.z0) + off;
            if (p.tall && panes.some((q) => q.s === s && from < q.b && from + A > q.a && (s === 0 ? r.z1 === zb - T : s === 1 ? r.z0 === z0 + T : s === 2 ? r.x0 === x0 + T : r.x1 === x1 - T))) continue;
            if (place(p, s, off, 0)) return;
          }
        }
      });
    });
  }

  // ---------- roof ----------
  const shingle = (x: number, along: number, y: number) => {
    if (type === 'spanish') return tone(roofC, [0.78, 1.08, 1][((x % 3) + 3) % 3] * (Math.floor(along) % 4 === 0 ? 0.88 : 1) * (0.92 + 0.16 * hash3(x / 3 | 0, Math.floor(along / 4), 3)));
    if (type === 'homestead') return tone(roofC, x % 4 === 0 ? 1.18 : 0.98); // sheet metal with seams
    const row = Math.floor(along / 2);
    return tone(roofC, (0.82 + 0.3 * hash3((x + (row & 1) * 2) >> 2, row, 5)) * (y & 1 ? 1 : 0.97));
  };
  /** A roof with its ridge along x, over z from–to; returns its underside at a z. */
  const gable = (from: number, to: number, over: number) => {
    const mid = (from + to) / 2, span = (to - from) / 2, thick = slope > 0.7 ? 3 : 2, under = (z: number) => Math.floor(H + slope * (span - Math.abs(z + 0.5 - mid)));
    for (let z = from - over; z < to + over; z++) for (let x = x0 - over; x < x1 + over; x++) for (let k = 0; k < thick; k++) {
      const rim = x === x0 - over || x === x1 + over - 1;
      b.set(x, under(z) + k, z, rim ? tone(trim) : k === thick - 1 ? shingle(x, Math.abs(z + 0.5 - mid), k) : tone(WOOD, 0.8));
    }
    for (let z = from; z < to; z++) for (const x of [x0, x1 - 1]) for (let y = H; y < under(z); y++) if (z < zb || z >= z1 - 2 || y > H) b.set(x, y, z, outside(z, y));
    return under;
  };
  const chimney = (z: number, top: number, c: (u: number, y: number) => number) => {
    const d = U(0.9), t = U(0.55);
    b.box(x0 - t, 0, z, x0, top, z + d, (x, y, q) => c(x + q, y));
    b.box(x0 - t - 1, top - 2, z - 1, x0 + 1, top, z + d + 1, tone(type === 'spanish' ? roofC : 0x77736c));
    b.box(x0 - t + 1, top - 1, z + 1, x0 - 1, top, z + d - 1, tone(0x1b1a19));
  };
  const fire = Math.round((home.z0 + home.z1) / 2);

  if (type === 'bungalow') {
    const under = gable(z0, z1, eave), mid = (z0 + z1) / 2, ridge = under(Math.floor(mid));
    // the front wall reaches up to it, and a beam carries it at the front
    for (let x = x0; x < x1; x++) for (let y = H; y < under(zb - 1); y++) for (let d = 0; d < T; d++) b.set(x, y, zb - 1 - d, outside(x, y));
    b.box(x0, H - 2, z1 - U(0.3), x1, H, z1, tone(trim));
    for (const x of [x0, x1 - 2]) b.box(x, H - 2, zb, x + 2, H, z1, tone(trim));
    // rafter tails, and brackets at the sides
    for (let x = x0 - eave + 1; x < x1 + eave; x += U(0.6)) for (let k = 0; k < eave - 1; k++) {
      b.set(x, under(z1 + k) - 1, z1 + k, tone(trim, 0.9));
      b.set(x, under(z0 - 1 - k) - 1, z0 - 1 - k, tone(trim, 0.9));
    }
    for (const z of [z0 + 1, Math.floor(mid), z1 - 3]) for (let k = 0; k < eave - 1; k++) for (const [x, y] of [[x0 - 1 - k, k], [x1 + k, k]]) for (let q = 0; q < 2; q++) {
      b.set(x, under(z) - 1, z + q, tone(trim, 0.9));
      if (k < 4) b.set(k === 0 || x < x0 ? x0 - 1 - k : x1 + k, under(z) - 5 + y, z + q, tone(trim, 0.9));
    }
    // a dormer
    const dz = Math.floor(mid + (z1 - mid) * 0.62), dh = under(dz) + U(0.95), r = Math.min(U(1.5), Math.floor(W * 0.28));
    if (ridge - H > U(1.4)) for (let z = dz; z > mid; z--) for (let x = cx - r - 2; x < cx + r + 2; x++) {
      const y = dh + Math.floor(0.42 * (r - Math.abs(x + 0.5 - cx))), body = Math.abs(x + 0.5 - cx) < r, wallAt = z === dz || Math.abs(x + 0.5 - cx) > r - 1;
      if (z === dz && Math.abs(x + 0.5 - cx) < r) for (let q = 1; q <= 2; q++) for (let k = 0; k < 2; k++) if (y + k > under(z + q) + 1) b.set(x, y + k, z + q, k ? shingle(x, z, 1) : tone(trim));
      for (let q = under(z) + 1; q < y; q++) if (body && wallAt) {
        const pane = z === dz && q > under(z) + U(0.25) && q < dh - 1 && Math.abs(x + 0.5 - cx) < r - 2;
        b.set(x, q, z, pane ? (Math.round(x - cx + r) % U(0.8) === 0 ? tone(trim) : glass(x, q)) : z === dz && q > under(z) + 1 && q <= dh ? tone(trim) : outside(x, q));
      } else if (body && q <= under(z) + 1) b.set(x, q, z, 0);
      for (let k = 0; k < 2; k++) if (y + k > under(z) + 1) b.set(x, y + k, z, shingle(z, Math.abs(x + 0.5 - cx), 1));
    }
    chimney(fire - U(0.45), ridge + U(0.8), brick);
    // the porch: tapered posts on brick piers, and a low wall between them
    const p = U(0.5), at = [x0, doorC - U(1.1) - p, doorC + U(1.1), x1 - p].filter((x, i, a) => x >= x0 && x <= x1 - p && (i === 0 || i === 3 || (x > x0 + p + 2 && x < x1 - 2 * p - 2)) && (i !== 0 || a[1] >= x0));
    const zp = z1 - p;
    b.box(x0, F, z1 - U(0.25), x1, F + U(0.6), z1, (x, y) => (Math.abs(x - doorC) < U(1.1) ? 0 : y === F + U(0.6) - 1 ? tone(trim) : outside(x, y)));
    for (const x of [x0, x1 - U(0.25)]) b.box(x, F, zb, x + U(0.25), F + U(0.6), z1, (_, y, z) => (y === F + U(0.6) - 1 ? tone(trim) : outside(z, y)));
    for (const x of at) {
      b.box(x, F, zp, x + p, F + U(0.95), z1, (o, y, z) => brick(o + z, y));
      b.box(x, F + U(0.95), zp, x + p, F + U(0.95) + 1, z1, tone(0x9a958a));
      for (let y = F + U(0.95) + 1; y < H - 2; y++) {
        const k = (y - F - U(0.95)) / Math.max(1, H - F - U(0.95)) < 0.45 ? 0 : 1;
        b.box(x + k, y, zp + k, x + p - k, y + 1, z1 - k, tone(trim, 0.98));
      }
    }
  } else if (type === 'homestead') {
    const under = gable(z0, zb, eave), ridge = under(Math.floor((z0 + zb) / 2));
    // a small window under the roof on both sides
    const mz = Math.floor((z0 + zb) / 2), w = U(0.4), y0 = H + U(0.5);
    if (ridge - H > U(2)) for (const s of [2, 3] as Side[]) for (let u = mz - w - 1; u <= mz + w; u++) for (let y = y0 - 1; y <= y0 + U(0.9); y++) on(s, u, y, 0, u === mz - w - 1 || u === mz + w || y === y0 - 1 || y === y0 + U(0.9) || u === mz ? tone(trim) : glass(u, y));
    chimney(Math.max(z0 + 2, fire - U(1.2)), ridge + U(0.7), (u, y) => tone(blend(STONE, 0x5f5c55, hash3((u + (y >> 2)) >> 2, y >> 2, 8)), 0.9 + 0.2 * hash3(u, y, 2)));
    // the porch with its own roof
    const low = F + Math.min(U(2.3), H0 - 3), up = Math.min(H - 1, low + Math.round(porch * 0.25));
    for (let z = zb; z < z1 + U(0.3); z++) {
      const y = Math.round(up + ((low - up) * (z - zb)) / porch);
      b.box(x0 - 2, y, z, x1 + 2, y + 2, z + 1, (x, q) => (q === y ? tone(WOOD, 0.85) : shingle(x, z, 1)));
    }
    b.box(x0, low - 1, z1 - 2, x1, low, z1, tone(trim));
    const n = Math.max(2, Math.round((W * v) / 2.4)), rail = U(0.9);
    for (let k = 0; k <= n; k++) {
      const x = Math.min(x1 - 2, Math.round(x0 + (W * k) / n));
      if (Math.abs(x + 1 - doorC) > U(0.8)) b.box(x, F, z1 - 2, x + 2, low, z1, tone(trim, 1.1));
    }
    for (let x = x0; x < x1; x++) if (Math.abs(x + 0.5 - doorC) > U(0.8)) for (let y = F; y <= F + rail; y++) if (y === F + rail || y === F + 1 || x % 2 === 0) b.set(x, y, z1 - 1, tone(wall, 0.95));
    for (const x of [x0, x1 - 1]) for (let z = zb; z < z1; z++) for (let y = F; y <= F + rail; y++) if (y === F + rail || y === F + 1 || z % 2 === 0) b.set(x, y, z, tone(wall, 0.95));
  } else if (type === 'spanish') {
    // flat, behind a parapet that rises in the middle of the front
    b.box(x0, H, z0, x1, H + 2, zb, (x, y, z) => tone(0xa89c8a, 0.92 + 0.12 * hash3(x, z, y)));
    const crown = (u: number) => Math.round(U(0.65) * Math.max(0, Math.cos(Math.min(1, Math.abs(u - cx) / U(2.2)) * Math.PI) * 0.5 + 0.5));
    for (const s of [1, 2, 3, 0] as Side[]) for (let u = s < 2 ? x0 : z0; u < (s < 2 ? x1 : zb); u++) {
      const top = H + U(0.55) + (s === 0 ? crown(u) : 0);
      for (let d = 0; d < Math.max(2, T); d++) {
        for (let y = H; y < top; y++) on(s, u, y, d, outside(u, y));
        on(s, u, top, d, tone(roofC, u % 3 ? 1.05 : 0.8));
      }
      on(s, u, top, -1, tone(roofC, u % 3 ? 0.95 : 0.75));
    }
    for (let x = x0 + U(0.6); x < x1 - U(0.4); x += U(1.1)) for (let q = 0; q < 2; q++) for (const [z, dir] of [[z0 - 1, -1]] as const) b.set(x, H - 2, z + dir * q, tone(DARK_WOOD));
    chimney(fire - U(0.45), H + U(1.5), (u, y) => outside(u, y));
    // the arcade, with a tiled roof
    const low = F + Math.min(U(2.8), H0 - 1), up = Math.min(H + U(0.5), low + Math.round(porch * 0.36)), pier = Math.max(3, U(0.45));
    for (const s of [0, 1, 2]) {
      const long = s === 0 ? W : porch, n = Math.max(1, Math.floor((long - pier) / U(s ? 1.4 : 1.9))), each = (long - pier) / n;
      const from = Math.round(s === 0 ? x0 : zb), first = s === 0 ? doorC - (Math.floor((doorC - from - pier / 2) / each) + 0.5) * each : from + pier / 2;
      for (let u = from; u < from + long; u++) for (let y = F; y < low; y++) {
        const k = (((u + 0.5 - first) % each) + each) % each, a = pier / 2, i = Math.floor((u + 0.5 - first) / each), whole = first + i * each >= from - 1 && first + (i + 1) * each <= from + long + 1;
        const gap = whole && k > a && k < each - a && y < low - U(0.3) && round(0, a - k, each - a - k, y, low - U(0.3));
        for (let d = 0; d < Math.max(2, T); d++) if (!gap) {
          if (s === 0) b.set(u, y, z1 - 1 - d, outside(u, y));
          else b.set(s === 1 ? x0 + d : x1 - 1 - d, y, u, outside(u, y));
        }
      }
    }
    for (let z = zb; z < z1 + 2; z++) {
      const y = Math.round(up + ((low - up) * (z - zb)) / porch);
      b.box(x0 - 1, y, z, x1 + 1, y + 2, z + 1, (x, q) => (q === y ? tone(DARK_WOOD) : shingle(x, z, 1)));
      for (const x of [x0, x1 - 1]) for (let q = low; q < y; q++) b.set(x, q, z, outside(z, q));
    }
  } else {
    // one slope down to the back, and a strip of windows below it at the front
    const under = (z: number) => Math.floor(H + slope * (z - z0)), t = 2;
    for (let z = z0 - eave; z < z1 + eave; z++) for (let x = x0 - eave; x < x1 + eave; x++) for (let k = 0; k < t; k++) b.set(x, under(z) + k, z, x === x0 - eave || x === x1 + eave - 1 || z === z1 + eave - 1 || z === z0 - eave ? tone(trim) : tone(roofC, x % 3 ? 1 : 0.82));
    for (let z = z0; z < z1; z++) for (const x of [x0, x1 - 1]) for (let y = H; y < under(z); y++) b.set(x, y, z, outside(z, y));
    for (let x = x0; x < x1; x++) for (let y = H; y < under(z1 - 1); y++) {
      const pane = under(z1 - 1) - H >= 4 && y > H && y < under(z1 - 1) - 1 && (x - x0) % U(0.8) !== 0 && x > x0 && x < x1 - 1;
      b.set(x, y, z1 - 1, pane ? glass(x, y) : tone(trim));
    }
    // the steel frame shows
    const n = Math.max(2, Math.round((W * v) / 3.2)), m = Math.max(2, Math.round((D * v) / 3.2));
    const post = (s: Side, u: number) => {
      const clearOf = (q: { s: Side; a: number; b: number }) => q.s !== s || u + 2 < q.a - 1 || u > q.b;
      const free = panes.every(clearOf) && !(s === 0 && u + 2 >= da - 1 && u <= db);
      for (let y = 0; y < (s === 0 ? under(z1 - 1) : s === 1 ? H : under(u)); y++) for (let q = 0; q < 2; q++) if (free || y >= H - 1) on(s, u + q, y, -1, tone(trim));
    };
    for (let k = 0; k <= n; k++) for (const s of [0, 1] as Side[]) post(s, Math.min(x1 - 2, Math.round(x0 + (W * k) / n)));
    for (let k = 0; k <= m; k++) for (const s of [2, 3] as Side[]) post(s, Math.min(z1 - 2, Math.round(z0 + (D * k) / m)));
    for (const s of [0, 1, 2, 3] as Side[]) for (let u = s < 2 ? x0 : z0; u < (s < 2 ? x1 : z1); u++) on(s, u, H - 1, -1, tone(trim));
    b.box(x0, F + U(0.12), z0, x1, F + U(0.12) + 1, z1, (x, y, z) => { const c = b.get(x, y, z); return c && (x === x0 || x === x1 - 1 || z === z0 || z === z1 - 1) ? tone(0xd9772b) : c; });
    // a canopy, solar panels and a vent
    const y = F + Math.min(U(2.55), H0 - 2);
    b.box(da - U(0.4), y, z1, db + U(0.4), y + 1, z1 + U(1), tone(0xd9772b));
    for (const x of [da - U(0.4), db + U(0.4) - 1]) b.box(x, 0, z1 + U(1) - 1, x + 1, y, z1 + U(1), tone(trim));
    for (let k = 0; k < 3; k++) for (let z = z0 + U(1); z < z0 + U(1) + U(1.6) && z < z1 - U(1); z++) for (let x = x0 + U(0.8) + k * U(1.25); x < x0 + U(0.8) + k * U(1.25) + U(1.05) && x < x1 - 2; x++) b.set(x, under(z) + t, z, tone((x - x0) % 4 === 0 || (z - z0) % 4 === 0 ? 0x7d8fa0 : 0x1d2f4d));
    const vx = x1 - U(2.2), vz = Math.round((z0 + z1) / 2);
    b.box(vx, under(vz), vz, vx + U(1), under(vz) + t + U(0.6), vz + U(0.8), (_, q, z) => tone(z === vz + U(0.8) - 1 && q % 2 ? 0x4a5055 : 0xc3c8ca));
  }
  // steps down to lower ground
  const sw = U(type === 'factory' ? 0.75 : 0.9);
  for (let k = 1; k <= Math.max(steps, 0); k++) b.box(doorC - sw, 0, z1 + (k - 1) * tread, doorC + sw, Math.max(1, F - k * riser), z1 + k * tread, (x, y, z) => base(x, y, z));

  if (l.ruin) ruinHouse(b, { ruin: l.ruin, seed, v, U, type, wall, roof: roofC, g, F, H, T, x0, x1, z0, z1, zb, doorC, rooms, panes, spot });

  return quarter({ cells: b.cells, nx: b.nx, ny: b.ny, nz: b.nz, voxel: v, x: ((x0 + x1) / 2) * v, y: g * v, z: ((z0 + z1) / 2) * v }, l.rot);
}

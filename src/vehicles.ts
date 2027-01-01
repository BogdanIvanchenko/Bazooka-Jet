import { Blocks, FULL, GLASS, blend, crop, rgbOf, tone, type Model } from './model';
import { lumps } from './piece';
import { weather } from './ruin';
import { hash3 } from './voxel';

export const VEHICLE_TYPES = ['sedan', 'limousine', 'coupe', 'pickup', 'suv', 'motorcycle', 'tractor'] as const;
export type VehicleType = (typeof VEHICLE_TYPES)[number];
export const VEHICLE_NAMES: Record<VehicleType, string> = { sedan: 'Executive sedan', limousine: 'Classic limousine', coupe: 'Pony coupe', pickup: 'Pickup truck', suv: 'Family SUV', motorcycle: 'Motorcycle', tractor: 'Tractor' };

/** Colour of a voxel of a vehicle that burnt out, by its number. */
export function charred(c: number, x: number, y: number, z: number, seed: number): number {
  // patches of rust, with frayed edges
  const X = hash3(y >> 1, z >> 1, 7, seed), Y = hash3(x >> 1, z >> 1, 8, seed), Z = hash3(x >> 1, y >> 1, 9, seed);
  const large = hash3((x + X * 3) >> 3, (y + Y * 3) >> 3, (z + Z * 3) >> 3, seed + 3), small = hash3((x + X) >> 1, (y + Y) >> 1, (z + Z) >> 1, seed + 1);
  const rust = Math.min(1, Math.max(0, (0.45 * large + 0.3 * small + 0.25 * hash3(x, y, z, seed + 9) - 0.42) * 3.2));
  return tone(blend(c, blend(0x1b1a1d, 0x40302a, rust), 0.94), 0.75 + 0.4 * hash3(x, y, z, 3)) & 0xffffff;
}

/** How a vehicle looks. */
export interface VehicleLook {
  type: VehicleType;
  color: string; // paint
  color2: string; // seats and what is inside
  color3: string; // rims, bumpers and trim
  voxel: number; // metres
  turn: number; // degrees; at 0 it looks towards +z
  ruin?: number; // it was left to rust, and so much of it is broken, 0–1
  ruinSeed?: number; // what of it
}
/** (x, z) is its middle. */
export interface VehicleDef extends VehicleLook {
  x: number;
  z: number;
  y?: number;
  hp: number;
  boom: boolean; // it explodes when its health is gone; else it only burns out
}

export const VEHICLE = { hp: [10, 5000], voxels: [0.04, 0.05, 0.0625, 0.08], most: 60 } as const;
const START: Record<VehicleType, Pick<VehicleDef, 'color' | 'color2' | 'color3' | 'hp'>> = {
  sedan: { color: '#2f4a63', color2: '#a98d6c', color3: '#c3c7ca', hp: 400 },
  limousine: { color: '#2b2d35', color2: '#7d7466', color3: '#d4d6d8', hp: 500 },
  coupe: { color: '#a3231f', color2: '#26262a', color3: '#d4d6d8', hp: 350 },
  pickup: { color: '#3c5f8f', color2: '#4b4a48', color3: '#a9adb0', hp: 600 },
  suv: { color: '#e4e5e3', color2: '#5a4c40', color3: '#a9adb0', hp: 600 },
  motorcycle: { color: '#b8321f', color2: '#201f1f', color3: '#c3c7ca', hp: 120 },
  tractor: { color: '#2f7a35', color2: '#2a2a2a', color3: '#e0b32b', hp: 700 },
};
export const defaultVehicle = (type: VehicleType): Omit<VehicleDef, 'x' | 'z'> => ({ type, ...START[type], boom: true, voxel: type === 'motorcycle' ? 0.04 : 0.05, turn: 0 });

const TYRE = 0x1a1a1c, DARK = 0x17181a, PANE = 0x2c3d49, LAMP = 0xf4f3e6, RED = 0xb3161b, AMBER = 0xe08a1e, GRILLE = 0x202327;

/** Height along the length, at z from the back to the front; straight lines in between. */
type Line = [z: number, y: number][];
function along(l: Line, z: number): number {
  if (z <= l[0][0]) return l[0][1];
  for (let i = 1; i < l.length; i++) if (z <= l[i][0]) return l[i - 1][1] + ((l[i][1] - l[i - 1][1]) * (z - l[i - 1][0])) / (l[i][0] - l[i - 1][0]);
  return l[l.length - 1][1];
}

/** The body of a car. Metres; z = 0 is its middle, and the front is at +z. */
interface Car {
  long: number;
  wide: number;
  sill: number; // height of its underside
  belt: Line; // top of the lower body: boot, sides, bonnet
  roof: Line; // of the cabin; it only exists between the first and the last point
  posts: number[]; // z of the posts between the side windows, half way up the glass
  seats: number[]; // z of the rows
  wheel: { r: number; back: number; front: number; rim: number };
  round: number; // how much the ends are rounded, seen from above
  tuck: number; // how much narrower the roof is on each side
  doors: number[]; // z of the gaps
  bed?: [number, number]; // open loading space from–to
}
const CARS: Record<Exclude<VehicleType, 'motorcycle' | 'tractor'>, Car> = {
  // long and low, with a long bonnet and a short, sloping boot
  sedan: { long: 4.96, wide: 1.88, sill: 0.2, belt: [[-2.48, 0.86], [-2.3, 1.0], [-1.4, 1.02], [0.75, 0.97], [1.1, 0.94], [2.1, 0.82], [2.48, 0.68]], roof: [[-2.0, 1.03], [-1.15, 1.35], [-0.5, 1.44], [0.05, 1.43], [1.15, 0.96]], posts: [-1.42, -0.32], seats: [-0.95, 0.05], wheel: { r: 0.35, back: -1.5, front: 1.56, rim: 0.7 }, round: 0.3, tuck: 0.2, doors: [-1.18, -0.3, 0.78] },
  // upright and formal: three clear boxes
  limousine: { long: 5.3, wide: 1.93, sill: 0.22, belt: [[-2.65, 0.9], [-2.6, 1.02], [-1.6, 1.05], [0.85, 1.02], [1.05, 1.02], [2.45, 0.95], [2.62, 0.88]], roof: [[-1.95, 1.06], [-1.45, 1.44], [-0.9, 1.5], [0.2, 1.5], [0.95, 1.03]], posts: [-1.4, -0.35], seats: [-1.05, 0.1], wheel: { r: 0.35, back: -1.62, front: 1.6, rim: 0.66 }, round: 0.16, tuck: 0.15, doors: [-1.32, -0.33, 0.82] },
  // a long bonnet, a short deck, and a roof that runs down to it
  coupe: { long: 4.61, wide: 1.73, sill: 0.22, belt: [[-2.3, 0.82], [-2.25, 0.93], [-1.5, 0.94], [-0.9, 0.9], [0.5, 0.87], [2.1, 0.84], [2.3, 0.74]], roof: [[-1.72, 0.94], [-0.75, 1.27], [-0.35, 1.3], [0.05, 1.28], [0.62, 0.88]], posts: [-0.78], seats: [-0.8, -0.05], wheel: { r: 0.33, back: -1.37, front: 1.37, rim: 0.62 }, round: 0.12, tuck: 0.2, doors: [-0.62, 0.55] },
  pickup: { long: 5.9, wide: 2.03, sill: 0.42, belt: [[-2.95, 1.36], [-0.95, 1.36], [0.95, 1.32], [1.15, 1.34], [2.6, 1.26], [2.9, 1.12]], roof: [[-0.98, 1.36], [-0.86, 1.9], [-0.3, 1.96], [0.45, 1.95], [1.2, 1.33]], posts: [-0.8, 0.02], seats: [-0.45, 0.4], wheel: { r: 0.42, back: -1.82, front: 1.86, rim: 0.62 }, round: 0.12, tuck: 0.17, doors: [-0.72, 0.05, 1.0], bed: [-2.82, -1.05] },
  suv: { long: 5.29, wide: 2.03, sill: 0.38, belt: [[-2.6, 1.2], [-2.5, 1.27], [0.9, 1.24], [1.1, 1.25], [2.35, 1.16], [2.62, 1.02]], roof: [[-2.56, 1.26], [-2.36, 1.82], [-1.9, 1.89], [0.3, 1.88], [1.2, 1.24]], posts: [-1.62, -0.55, 0.18], seats: [-1.6, -0.75, 0.25], wheel: { r: 0.41, back: -1.5, front: 1.6, rim: 0.64 }, round: 0.16, tuck: 0.16, doors: [-1.2, -0.28, 0.92] },
};

/** Colour of a place in a vehicle, metres from its middle on the ground; 0 = nothing. `v` is the size of a voxel. */
type Sample = (x: number, y: number, z: number, v: number) => number;

function wheelAt(dy: number, dz: number, out: number, r: number, rim: number, metal: number, spokes: number): number {
  const d = Math.hypot(dy, dz);
  if (d > r) return 0;
  if (d > r * rim) return tone(TYRE, d > r * 0.92 ? 1.25 : 1);
  if (out > 0.07) return d < r * 0.9 ? tone(DARK) : 0;
  const a = (Math.atan2(dy, dz) / (2 * Math.PI)) * spokes, k = Math.abs(a - Math.round(a));
  return d > r * (rim - 0.14) || d < r * 0.2 || k < 0.24 ? tone(metal) : tone(DARK, 1.4);
}

function carSample(type: keyof typeof CARS, l: VehicleLook): Sample {
  const c = CARS[type], paint = rgbOf(l.color), cloth = rgbOf(l.color2), metal = rgbOf(l.color3), H = c.long / 2, W = c.wide / 2, { wheel: w, roof } = c, back = roof[0][0], front = roof[roof.length - 1][0], floor = c.sill + 0.12;
  /** Half the width of the body. */
  const side = (y: number, z: number) => {
    const end = Math.max(0, (Math.abs(z) - (H - 0.75)) / 0.75), low = Math.max(0, (c.sill + 0.22 - y) / 0.22), top = Math.max(0, y - (c.sill + 0.5));
    return W * (1 - c.round * end ** 2.2) - 0.05 * low - 0.06 * top;
  };
  const lower = (x: number, y: number, z: number) => {
    // rounded towards the bumpers
    const nose = H - 0.07 * Math.max(0, (y - 0.62) / 0.4) - 0.08 * Math.max(0, (c.sill + 0.16 - y) / 0.16);
    if (Math.abs(z) > nose || y < c.sill + (Math.abs(z) > H - 0.5 ? 0.04 : 0) || y > along(c.belt, z)) return false;
    return Math.abs(x) <= side(y, z);
  };
  const cabin = (x: number, y: number, z: number) => {
    if (z < back || z > front) return false;
    const top = along(roof, z), belt = along(c.belt, z);
    if (y > top || y <= belt - 0.05) return false;
    const high = (y - belt) / Math.max(0.1, 1.42 - 0.9);
    return Math.abs(x) <= side(belt, z) - 0.03 - c.tuck * Math.min(1.1, high);
  };
  const rows = (x: number, y: number, z: number): number => {
    for (const s of c.seats) {
      const base = floor + 0.25, first = s === c.seats[c.seats.length - 1], split = first ? Math.abs(x) > 0.12 && Math.abs(x) < W - 0.25 : Math.abs(x) < W - 0.25;
      if (!split) continue;
      if (z > s - 0.1 && z < s + 0.42 && y < base) return tone(cloth, y < base - 0.1 ? 0.7 : 1);
      if (z > s - 0.22 && z <= s - 0.08 && y < base + 0.5) return tone(cloth, 0.92);
      if (z > s - 0.2 && z <= s - 0.1 && y < base + 0.68 && Math.abs(Math.abs(x) - 0.42) < 0.13) return tone(cloth, 0.8);
    }
    return 0;
  };
  return (x, y, z, v) => {
    const ax = Math.abs(x);
    // wheels
    for (const at of [w.back, w.front]) {
      const dz = z - at, dy = y - w.r, d = Math.hypot(dy, dz), out = W - 0.02 - ax;
      if (out >= -v / 2 && out < 0.25) {
        const t = wheelAt(dy, dz, out, w.r, w.rim, metal, type === 'coupe' ? 5 : type === 'limousine' ? 10 : type === 'sedan' ? 5 : 6);
        if (t) return t;
      }
      if (Math.abs(dy) < 0.05 && Math.abs(dz) < 0.05 && ax < W - 0.2) return tone(DARK); // axle, as far as the wheels: they hang on it
      if (d < w.r + 0.07 && ax > W - 0.32) return 0;
      if (d < w.r + 0.12 && ax > W - 0.32 - v * 1.2 && lower(x, y, z) && (ax < W - 0.32 || type === 'pickup' || type === 'suv')) return tone(DARK, 1.3);
    }

    const inLow = lower(x, y, z), inTop = !inLow && cabin(x, y, z);
    if (!inLow && !inTop) return extra(x, y, z, v);
    // ---------- cabin ----------
    if (inTop) {
      const t = v * 1.15, skin = !cabin(x - t, y, z) || !cabin(x + t, y, z) || !(cabin(x, y + t, z)) || !(cabin(x, y, z - t) || lower(x, y, z - t)) || !(cabin(x, y, z + t) || lower(x, y, z + t));
      if (!skin) return rows(x, y, z) || wheelOf(x, y, z, v);
      const top = along(roof, z), belt = along(c.belt, z), slopes = Math.abs(along(roof, z + 0.04) - along(roof, z - 0.04)) > 0.024;
      const sideways = !cabin(x - t, y, z) || !cabin(x + t, y, z), high = (y - belt) / Math.max(0.06, top - belt);
      if (type === 'suv' && y > top - v && ax > 0.55 && ax < 0.62 && !slopes) return tone(metal);
      // the roof, and its edge above the side windows
      if (!slopes && y > top - Math.max(0.075, v * 1.4)) return tone(paint, 1.03);
      const lean = z + (z < -0.2 ? -0.12 : 0.1) * (0.5 - high);
      if (sideways && c.posts.some((p, i) => Math.abs(lean - p) < (i === 0 ? (type === 'coupe' ? 0.13 : 0.08) : 0.045))) return i0(lean) ? tone(paint) : tone(DARK);
      // frames of the windscreen and the rear window
      if (slopes && sideways) return tone(paint);
      if (y > top - v * 1.2 && !slopes) return tone(paint);
      if (y < belt + v * 0.9 && sideways) return tone(type === 'limousine' || type === 'sedan' ? metal : DARK);
      return GLASS | tone(PANE, 0.9 + 0.3 * hash3(Math.round((z + y) / 0.14), 1, x > 0 ? 1 : 2));
    }
    // ---------- lower body ----------
    if (c.bed && z > c.bed[0] && z < c.bed[1] && ax < W - 0.13 && y > c.sill + 0.42 && !(Math.abs(z - w.back) < 0.42 && ax > W - 0.32 && y < c.sill + 0.72)) return 0;
    if (z > back + 0.15 && z < front - 0.3 && (!c.bed || z > c.bed[1] + 0.05) && ax < side(y, z) - 0.09 && y > floor) {
      if (z > front - 0.62 && y > floor + 0.3) return tone(DARK, z > front - 0.62 + v ? 1.2 : 2);
      return rows(x, y, z) || wheelOf(x, y, z, v);
    }
    const face = (dx: number, dy: number, dz: number) => !lower(x + dx, y + dy, z + dz);
    const corner = ax > side(y, z) - v * 1.2; // the lights reach around the rounded ends
    if (face(0, 0, v) || (corner && z > H - 0.3)) {
      const f = nose(type, ax, y, x);
      if (f) return f < 0 ? tone(paint, 0.55) : f;
    }
    if ((face(0, 0, -v) && z < 0) || (corner && z < 0.3 - H)) {
      const f = tail(type, ax, y);
      if (f) return f;
    }
    if (y < c.sill + (type === 'pickup' || type === 'suv' ? 0.12 : 0.07)) return tone(type === 'limousine' ? metal : DARK, type === 'limousine' ? 0.9 : 1.4);
    if (ax > side(y, z) - v * 1.1) {
      // gaps of the doors, handles, trim
      const belt = along(c.belt, z);
      if (z < c.doors[c.doors.length - 1] + v && z > c.doors[0] - v && y > c.sill + 0.1) {
        if (c.doors.some((p) => Math.abs(z - p) < v * 0.51)) return tone(paint, 0.45);
        if (y > belt - 0.17 && y < belt - 0.17 + v * 1.01) for (let i = 1; i < c.doors.length; i++) if (z > c.doors[i - 1] + 0.05 && z < c.doors[i - 1] + 0.22) return tone(metal);
      }
      if (type === 'limousine' && Math.abs(y - 0.62) < v * 0.51 && Math.abs(z) < H - 0.3) return tone(metal);
      if (type === 'coupe') {
        // the scooped line along the side
        const line = 0.72 - 0.03 * Math.max(0, z), s = z > -1.0 && z < 1.0;
        if (s && Math.abs(y - line) < v * 0.51) return tone(paint, 1.25);
        if (z > -0.92 && z < -0.72 && y > 0.52 && y < line) return tone(DARK);
        if (s && y < line && y > line - 0.14) return tone(paint, 0.82);
      }
      if (type === 'sedan' && Math.abs(y - 0.34) < v * 0.51 && z > c.doors[0] && z < c.doors[c.doors.length - 1]) return tone(metal);
    }
    if (face(0, v, 0)) {
      if (z > front + 0.02 && z < front + 0.1 && ax < W - 0.3) return tone(DARK, 1.2); // below the windscreen
      if (type === 'coupe' && z > 0.95 && z < 1.4 && ax < 0.2) return tone(paint, 0.75); // scoop
      if (z > front + 0.12 && Math.abs(ax - (W - 0.26)) < v * 0.51 && type !== 'coupe') return tone(paint, 0.72); // the bonnet
      if (z < back - 0.05 && !c.bed && type !== 'suv' && Math.abs(z - (back - 0.1)) < v * 0.6) return tone(paint, 0.6);
    }
    return tone(paint, 0.985 + 0.03 * hash3(Math.round(x / v), Math.round(y / v), Math.round(z / v)));

    function i0(q: number): boolean {
      return Math.abs(q - c.posts[0]) < 0.15;
    }
  };

  /** Steering wheel and lever of the driver, on the left. */
  function wheelOf(x: number, y: number, z: number, v: number): number {
    const dz = z - (front - 0.72), dy = y - (floor + 0.52), d = Math.hypot(x - 0.42, dy);
    return Math.abs(dz + dy * 0.4) < v * 0.6 && d < 0.19 && d > 0.19 - v * 1.3 ? tone(DARK) : 0;
  }
  /** Mirrors and other things that stand out. */
  function extra(x: number, y: number, z: number, v: number): number {
    const ax = Math.abs(x), belt = along(c.belt, front - 0.42), s = side(belt, front - 0.42);
    const big = type === 'pickup' || type === 'suv' ? 1.35 : 1;
    if (ax > s - 0.12 && ax < s + 0.17 * big && y > belt - 0.01 && y < belt + 0.14 * big && Math.abs(z - (front - 0.42)) < 0.07) return ax < s + 0.03 && y > belt + 0.05 ? 0 : z < front - 0.42 - 0.03 ? tone(0x8fa6b2) : tone(type === 'coupe' || type === 'limousine' ? metal : paint, 0.95);
    if (type === 'coupe' || type === 'limousine') { // bumpers of metal
      if (y > 0.36 && y < 0.5 && Math.abs(z) > H - 0.3 && Math.abs(z) < H + 0.06 && ax < side(0.45, Math.min(Math.abs(z), H - 0.02)) + 0.03) return tone(metal);
    }
    if (type === 'pickup' && y > 0.44 && y < 0.62 && Math.abs(z) > H - 0.1 && Math.abs(z) < H + 0.08 && ax < W - 0.12) return tone(metal);
    if (type === 'suv' && y > 1.89 && y < 1.89 + v * 1.1 && Math.abs(ax - 0.6) < v * 0.6 && z > -1.9 && z < 0.2) return tone(DARK, 1.5);
    if (y > c.sill - 0.06 && y < c.sill + 0.02 && z < -H + 0.35 && z > -H - 0.02 && Math.abs(ax - 0.55) < 0.05) return tone(metal, 0.7); // exhaust
    return 0;
  }

  function nose(t: typeof type, ax: number, y: number, x: number): number {
    const plate = Math.abs(x) < 0.24;
    if (t === 'sedan') {
      if (ax > 0.5 && ax < 0.9 && y > 0.6 && y < 0.72) return tone(Math.abs(y - 0.66) < 0.026 ? 0xffffff : LAMP, Math.abs(y - 0.66) < 0.026 ? 1 : 0.82);
      if (ax < 0.45 && y > 0.42 && y < 0.72) return tone(ax > 0.41 || y > 0.69 || y < 0.45 ? metal : Math.round(ax / 0.05) % 2 ? GRILLE : metal, 1);
      if (y > 0.25 && y < 0.36 && ax < 0.8) return tone(DARK);
      return 0;
    }
    if (t === 'limousine') {
      if (ax > 0.52 && ax < 0.86 && y > 0.6 && y < 0.82) return tone(ax > 0.8 ? AMBER : Math.abs(ax - 0.69) < 0.02 ? metal : LAMP);
      if (ax < 0.46 && y > 0.56 && y < 0.86) return tone(y > 0.82 || ax > 0.42 || Math.round(y / 0.05) % 2 ? metal : GRILLE);
      return plate && y > 0.36 && y < 0.48 ? tone(0xe8e8e0) : 0;
    }
    if (t === 'coupe') {
      if (Math.hypot(ax - 0.68, y - 0.66) < 0.105) return tone(LAMP);
      if (Math.hypot(ax - 0.68, y - 0.66) < 0.145) return tone(metal);
      if (ax < 0.5 && y > 0.54 && y < 0.77) return tone(ax > 0.46 || y > 0.74 || y < 0.57 || (Math.abs(y - 0.655) < 0.025 && ax < 0.42) || ax < 0.05 ? metal : GRILLE);
      return y < 0.34 && y > 0.26 ? tone(DARK) : 0;
    }
    if (t === 'pickup') {
      if (ax > 0.66 && y > 0.78 && y < 1.08) return tone(ax > 0.9 ? AMBER : Math.abs(y - 0.93) < 0.026 ? metal : LAMP);
      if (ax < 0.64 && y > 0.7 && y < 1.12) return tone(y > 1.07 || y < 0.75 || ax > 0.59 || Math.abs(y - 0.92) < 0.05 ? metal : GRILLE);
      return y < 0.68 ? tone(DARK, 1.3) : 0;
    }
    if (ax > 0.62 && y > 0.8 && y < 0.98) return tone(ax > 0.88 ? AMBER : LAMP);
    if (ax < 0.6 && y > 0.6 && y < 1.0) return tone(ax > 0.55 || y > 0.95 ? metal : Math.round(y / 0.05) % 2 ? GRILLE : metal, 0.95);
    if (y > 0.42 && y < 0.56 && ax < 0.85) return ax > 0.68 ? tone(LAMP) : tone(DARK);
    return 0;
  }

  function tail(t: typeof type, ax: number, y: number): number {
    if (ax < 0.25 && y > (t === 'pickup' ? 0.66 : t === 'suv' ? 0.75 : 0.5) && y < (t === 'pickup' ? 0.78 : t === 'suv' ? 0.87 : 0.62)) return tone(0xe8e8e0);
    if (t === 'sedan') return (ax > 0.62 && y > 0.68 && y < 0.88) || (ax > 0.35 && y > 0.8 && y < 0.88) ? tone(RED, ax > 0.8 ? 1.25 : 1) : y > 0.24 && y < 0.36 ? tone(DARK) : 0;
    if (t === 'limousine') return ax > 0.42 && ax < 0.88 && y > 0.68 && y < 0.84 ? tone(ax > 0.76 ? AMBER : RED) : ax < 0.42 && Math.abs(y - 0.76) < 0.03 ? tone(metal) : 0;
    if (t === 'coupe') return ax > 0.42 && ax < 0.76 && y > 0.56 && y < 0.78 ? (Math.round((ax - 0.42) / 0.057) % 2 ? tone(RED, 1.15) : tone(metal, 0.6)) : 0;
    if (t === 'pickup') return ax > 0.82 && y > 0.85 && y < 1.28 ? tone(y > 1.0 && y < 1.08 ? 0xf0f0ec : RED) : Math.abs(ax - 0.78) < 0.026 || Math.abs(y - 0.8) < 0.026 ? tone(paint, 0.55) : Math.abs(y - 1.2) < 0.04 && ax < 0.14 ? tone(DARK) : 0;
    return ax > 0.78 && y > 0.78 && y < 1.24 ? tone(y > 0.86 && y < 0.94 ? 0xf0f0ec : RED) : Math.abs(ax - 0.74) < 0.026 ? tone(paint, 0.6) : y < 0.52 ? tone(DARK, 1.3) : 0;
  }
}

/** Is a place within `r` of the line from a to b? */
function rod(x: number, y: number, z: number, a: [number, number, number], b: [number, number, number], r: number): boolean {
  const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], p = [x - a[0], y - a[1], z - a[2]], t = Math.min(1, Math.max(0, (p[0] * d[0] + p[1] * d[1] + p[2] * d[2]) / (d[0] ** 2 + d[1] ** 2 + d[2] ** 2)));
  return Math.hypot(p[0] - d[0] * t, p[1] - d[1] * t, p[2] - d[2] * t) < r;
}
const oval = (x: number, y: number, z: number, cy: number, cz: number, rx: number, ry: number, rz: number) => (x / rx) ** 2 + ((y - cy) / ry) ** 2 + ((z - cz) / rz) ** 2 < 1;

function bikeSample(l: VehicleLook): Sample {
  const paint = rgbOf(l.color), seat = rgbOf(l.color2), metal = rgbOf(l.color3), r = 0.32, F = 0.74, B = -0.68;
  return (x, y, z, v) => {
    const ax = Math.abs(x), t = Math.max(0.03, v * 0.72);
    for (const at of [B, F]) {
      const d = Math.hypot(y - r, z - at);
      if (ax < (at === B ? 0.09 : 0.065) && d < r) {
        if (d > r - 0.1) return tone(TYRE, d > r - 0.03 ? 1.3 : 1);
        if (d > r - 0.14) return tone(metal);
        const a = (Math.atan2(y - r, z - at) / (2 * Math.PI)) * 7;
        if (ax < 0.03 + v / 2 && (d < 0.07 || Math.abs(a - Math.round(a)) < 0.16)) return tone(metal, 0.9);
        if (ax > 0.03 && ax < 0.03 + v * 1.2 && d < 0.13) return tone(metal, 0.65); // brake
      }
      // mudguards
      if (ax < 0.085 && d > r + 0.02 && d < r + 0.02 + Math.max(0.035, v) && y > r + (at === F ? 0.16 : 0.1) && (at === F || z < B + 0.12)) return tone(paint);
    }
    // fork, handlebar, lamp and mirrors
    if (ax > 0.06 && rod(ax, y, z, [0.09, r, F], [0.09, 0.98, 0.42], t)) return tone(metal);
    if (rod(ax, y, z, [0, 1.0, 0.42], [0.3, 1.05, 0.36], t) || rod(ax, y, z, [0.3, 1.05, 0.36], [0.4, 1.02, 0.24], t)) return tone(ax > 0.3 ? DARK : metal);
    if (rod(ax, y, z, [0.3, 1.05, 0.36], [0.34, 1.2, 0.34], v * 0.55)) return tone(DARK);
    if (Math.abs(ax - 0.36) < 0.07 && y > 1.17 && y < 1.26 && Math.abs(z - 0.34) < v * 0.8) return tone(z < 0.34 ? 0x8fa6b2 : DARK);
    if (Math.hypot(ax, y - 0.88) < 0.1 && z > 0.44 && z < 0.6) return z > 0.6 - v ? tone(LAMP) : tone(metal);
    // tank, seat, tail
    if (oval(x, y, z, 0.8, 0.14, 0.16, 0.15, 0.31) && y > 0.68) return tone(ax > 0.13 && Math.abs(y - 0.8) < 0.03 ? metal : paint);
    if (ax < 0.13 - 0.03 * Math.max(0, (z + 0.2) / 0.3) && z > -0.72 && z < -0.1 && y > 0.68 && y < 0.76 + 0.07 * Math.max(0, Math.min(1, (-0.36 - z) / 0.08))) return tone(seat, y > 0.74 ? 1.3 : 1);
    if (ax < 0.09 && z >= -0.86 && z < -0.66 && y > 0.66 && y < 0.78) return tone(z < -0.86 + v ? RED : paint);
    // frame, engine, exhaust
    if (rod(ax, y, z, [0.07, r, B], [0.09, 0.42, -0.12], t) || rod(ax, y, z, [0.1, 0.4, B + 0.02], [0.11, 0.72, -0.42], t)) return tone(ax > 0.08 && y > 0.45 ? metal : DARK, 1.2);
    if (rod(x, y, z, [0, 0.94, 0.4], [0, 0.5, 0.26], t) || rod(x, y, z, [0, 0.5, 0.26], [0, 0.3, 0.12], t)) return tone(DARK, 1.5);
    if (ax < 0.14 && y > 0.26 && y < 0.48 && z > -0.26 && z < 0.2) return tone(ax > 0.14 - v && Math.hypot(y - 0.37, z + 0.1) < 0.08 ? metal : 0x55595d);
    if (ax < 0.12 && y >= 0.48 && y < 0.68 && z > -0.22 && z < 0.16) return tone(Math.round(y / v) % 2 ? 0x7d8286 : 0x3a3d40);
    if (rod(ax, y, z, [0.12, 0.52, 0.17], [0.16, 0.27, 0.12], t) || rod(ax, y, z, [0.16, 0.27, 0.12], [0.18, 0.3, -0.3], t) || rod(ax, y, z, [0.18, 0.3, -0.3], [0.19, 0.4, -0.9], t * 1.5)) return tone(metal, 1.05);
    if (rod(x, y, z, [0.1, 0.28, -0.12], [0.24, 0.0, -0.16], v * 0.6)) return tone(DARK, 1.4); // stand
    return 0;
  };
}

function tractorSample(l: VehicleLook): Sample {
  const paint = rgbOf(l.color), seat = rgbOf(l.color2), rims = rgbOf(l.color3), R = 0.82, r = 0.46, B = -0.85, F = 1.2;
  return (x, y, z, v) => {
    const ax = Math.abs(x);
    // big wheels at the back, small ones at the front, with lugs
    for (const [at, rad, a0, a1] of [[B, R, 0.56, 0.98], [F, r, 0.56, 0.82]] as const) {
      const d = Math.hypot(y - rad, z - at);
      if (ax < a0 || ax > a1 || d > rad) continue;
      const a = (Math.atan2(y - rad, z - at) / (2 * Math.PI)) * (rad === R ? 20 : 14) + ((ax - a0) / (a1 - a0)) * 0.9;
      if (d > rad - 0.05 && a - Math.floor(a) > 0.52) return 0;
      if (d > rad * 0.6) return tone(TYRE, d > rad - 0.07 ? 1.25 : 1);
      if (ax > a1 - 0.14 && d < rad * 0.5 && d > rad * 0.2) return tone(rims, 0.85);
      return ax > a1 - 0.08 && d < rad * 0.5 ? 0 : tone(rims);
    }
    if (ax <= 0.6 && (Math.hypot(y - R, z - B) < 0.12 || (ax > 0.2 && Math.hypot(y - r, z - F) < 0.08))) return tone(DARK, 1.4);
    // mudguards
    const g = Math.hypot(y - R, z - B);
    if (ax > 0.5 && ax < 0.98 && g > R + 0.05 && g < R + 0.05 + Math.max(0.06, v * 1.2) && y > R + 0.25 && z < B + 0.75) return tone(paint);
    if (ax > 0.5 && ax < 0.5 + v * 1.2 && g < R + 0.1 && y > R + 0.1) return tone(paint, 0.9);
    // bonnet with its grille
    const h = 1.42 - 0.05 * Math.max(0, z - 0.3);
    if (z > 0.12 && z < 1.72 && ax < 0.33 - 0.06 * Math.max(0, (y - h + 0.12) / 0.12) && y > 0.72 && y < h) {
      if (z > 1.72 - v * 1.1) return tone(ax > 0.17 && ax < 0.29 && y > 1.16 && y < 1.28 ? LAMP : y > 0.8 && y < 1.33 && ax < 0.28 ? (Math.round(y / v) % 2 ? GRILLE : 0x4a4d50) : paint);
      if (ax > 0.33 - v * 1.2 && z > 0.5 && z < 1.35 && y > 0.9 && y < 1.12) return tone(Math.round(z / v) % 3 ? DARK : paint, 1.2);
      return tone(ax > 0.33 - v * 1.2 && Math.abs(y - 1.22) < v * 0.6 ? rims : paint);
    }
    // engine and frame
    if (ax < 0.2 && y > 0.42 && y <= 0.74 && z > -1.35 && z < 1.65) return tone(0x3c4043, 1 + 0.15 * (Math.round(z / 0.1) % 2));
    if (ax < 0.27 && y > 0.5 && y < 0.72 && z > 0.3 && z < 0.9) return tone(0x55595d);
    if (Math.hypot(x - 0.2, z - 0.95) < 0.045 && y >= h - 0.06 && y < 2.15) return tone(y > 1.55 && y < 1.95 ? 0x6b6f72 : DARK, 1.3); // exhaust pipe
    if (ax < 0.36 && y > 0.45 && y < 0.62 && z > 1.65 && z < 1.85) return tone(DARK, 1.6); // weight
    if (ax < 0.05 && y > 0.45 && y < 0.55 && z < -1.3 && z > -1.75) return tone(metalOf(), 0.8); // hitch
    // cab: floor, seat, wheel, posts, glass and roof
    const C0 = -1.3, C1 = 0.14, wide = 0.6;
    if (z > C0 && z < C1 && ax < wide && y > 0.74 && y < 0.74 + Math.max(0.07, v * 1.1)) return tone(DARK, 1.5);
    if (y >= 0.8 && y < 2.42 && z > C0 && z < C1 && ax < wide) {
      const lean = 0.04 * ((y - 0.8) / 1.6), skinX = ax > wide - lean - v * 1.1, back = z < C0 + v * 1.1, front = z > C1 - v * 1.1;
      if (ax > wide - lean) return 0;
      const post = (skinX && (back || front)) || (skinX && Math.abs(z - (C0 + 0.55)) < v * 0.8) || y > 2.36;
      if (skinX || back || front) return post ? tone(paint, 0.9) : y < 1.0 && (back || front || z < C0 + 0.55) ? tone(paint) : GLASS | tone(PANE, 0.95 + 0.25 * hash3(Math.round((z + y + x) / 0.2), 2, 2));
      if (ax < 0.24 && z > -0.98 && z < -0.5 && y < 1.22) return y > 1.08 ? tone(seat, 1.5) : ax < 0.12 ? tone(DARK) : 0;
      if (ax < 0.23 && z > -1.08 && z <= -0.96 && y < 1.72 && y > 1.1) return tone(seat, 1.7);
      if (Math.abs(z + 0.22 + (y - 1.38) * 0.5) < v * 0.6 && Math.abs(Math.hypot(x, y - 1.38) - 0.2) < v * 0.7) return tone(DARK);
      if (ax < 0.05 && rod(x, y, z, [0, 0.8, 0.02], [0, 1.38, -0.22], v)) return tone(DARK, 1.6);
      return 0;
    }
    if (y >= 2.42 && y < 2.56 && z > C0 - 0.1 && z < C1 + 0.12 && ax < wide + 0.06 - 0.12 * Math.max(0, (y - 2.5) / 0.06)) return tone(z > C1 + 0.12 - v * 1.1 && ax > 0.3 && ax < 0.45 && y < 2.52 ? LAMP : paint, 1.05);
    if (Math.hypot(ax - 0.42, z + 1.1) < 0.06 && y >= 2.56 && y < 2.68 && x > 0) return tone(AMBER);
    // steps
    if (ax > 0.42 && ax < 0.66 && z > -0.02 && z < 0.2 && (Math.abs(y - 0.45) < v * 0.6 || Math.abs(y - 0.68) < v * 0.6)) return tone(DARK, 1.6);
    if (ax > 0.42 && ax < 0.42 + v * 1.2 && z > -0.02 && z < 0.2 && y > 0.4 && y < 0.78) return tone(DARK, 1.4);
    return 0;
  };
  function metalOf() {
    return blend(rims, 0x808488, 0.8);
  }
}

/** How far a vehicle reaches from its middle, metres: half its width, its height, half its length. */
export const vehicleReach = (type: VehicleType): [x: number, y: number, z: number] =>
  type === 'motorcycle' ? [0.46, 1.3, 1.12] : type === 'tractor' ? [1.02, 2.72, 1.9] : [CARS[type].wide / 2 + 0.24, along(CARS[type].roof, 0) + 0.14, CARS[type].long / 2 + 0.12];

/** Ties what touches nothing to the largest part, the shortest way: when a vehicle is hit, all that is loose falls off. */
function tie({ cells, nx, ny, nz }: Blocks) {
  const { of, sizes } = lumps(cells, nx, ny, nz), best = sizes.indexOf(Math.max(...sizes)), area = nx * nz, tied = new Set([0, best]);
  if (sizes.length < 3) return;
  const from = new Int32Array(cells.length).fill(-1), queue: number[] = [];
  for (let i = 0; i < cells.length; i++) if (of[i] === best) {
    from[i] = i;
    queue.push(i);
  }
  for (let q = 0; q < queue.length && tied.size < sizes.length; q++) {
    const i = queue[q], x = i % nx, z = Math.floor(i / nx) % nz, y = Math.floor(i / area);
    for (const j of [x ? i - 1 : -1, x < nx - 1 ? i + 1 : -1, z ? i - nx : -1, z < nz - 1 ? i + nx : -1, y ? i - area : -1, y < ny - 1 ? i + area : -1]) {
      if (j < 0 || from[j] >= 0) continue;
      from[j] = i;
      queue.push(j);
      if (tied.has(of[j])) continue;
      tied.add(of[j]);
      for (let k = i; !cells[k]; k = from[k]) cells[k] = cells[j] & ~GLASS;
    }
  }
}

/** The same vehicle after years of rust: on flat tyres, with parts of it gone. */
function ruined(l: VehicleLook, whole: Sample, k: number): Sample {
  const seed = (l.ruinSeed ?? 1) * 13 + VEHICLE_TYPES.indexOf(l.type), rnd = (n: number) => hash3(n, 3, 29, seed), c = l.type === 'motorcycle' || l.type === 'tractor' ? null : CARS[l.type];
  const W = c ? c.wide / 2 : 0, H = c ? c.long / 2 : 0, sides = [-1, 1];
  // one wheel may be gone, and it leans to that corner
  const wheel = c && rnd(1) < 0.25 + 0.6 * k ? { x: sides[Math.floor(rnd(2) * 2)], z: rnd(3) < 0.5 ? c.wheel.back : c.wheel.front } : null;
  const roll = wheel ? 0.03 * wheel.x : c ? 0.03 * (rnd(4) - 0.5) : 0, pitch = wheel ? 0.016 * Math.sign(wheel.z) : c ? 0.012 * (rnd(5) - 0.5) : 0, sink = 0.05 + 0.03 * rnd(6) + Math.abs(roll) * W + Math.abs(pitch) * (c ? c.wheel.front : 0);
  // doors, the bonnet, and lights
  const doors = c ? sides.flatMap((x, a) => c.doors.slice(1).flatMap((to, i) => (rnd(10 + 4 * a + i) < 0.1 + 0.45 * k ? [{ x, from: c.doors[i] + 0.03, to: to - 0.03 }] : []))) : [];
  const front = c ? c.roof[c.roof.length - 1][0] : 0, bonnet = c && rnd(20) < 0.15 + 0.5 * k, lamps = sides.map((_, i) => rnd(22 + i) < 0.3 + 0.6 * k), lit = tone(LAMP) & 0xffffff;
  return (x, y0, z, v) => {
    const y = y0 + sink + roll * x + pitch * z, ax = Math.abs(x);
    if (c) {
      if (wheel && x * wheel.x > W - 0.3 && Math.hypot(y - c.wheel.r, z - wheel.z) < c.wheel.r + 0.02) return 0;
      const belt = along(c.belt, z);
      if (ax > W - 0.24 && y > c.sill + 0.13 && y < belt + 0.02 && doors.some((d) => d.x * x > 0 && z > d.from && z < d.to)) return 0;
      if (bonnet && z > front + 0.14 && z < H - 0.24 && ax < W - 0.24 && y < belt + 0.03) {
        const deep = belt - y, block = hash3(Math.floor(x / 0.17) + 9, 1, Math.floor(z / 0.21) + 9, seed);
        if (deep < 0.1 + 0.16 * block) return 0;
        if (deep < 0.34) return weather(tone(blend(0x34373a, 0x6a6e70, hash3(Math.floor(x / 0.17) + 9, 2, Math.floor(z / 0.21) + 9, seed)), 0.8), x, y, z, k, seed, 0, false);
      }
    }
    let now = whole(x, y, z, v);
    if (!now) return 0;
    if ((now & 0xffffff) === lit && lamps[x > 0 ? 1 : 0]) now = tone(DARK);
    return weather(now, x, y, z, k, seed, Math.max(0, 1 - y0 / 0.5), y0 > 0.5 && !whole(x, y + v, z, v));
  };
}

/** Builds a vehicle, turned to any side. */
export function vehicleModel(l: VehicleLook): Model {
  const v = l.voxel, [rx, ry, rz] = vehicleReach(l.type), a = (l.turn * Math.PI) / 180, cos = Math.cos(a), sin = Math.sin(a);
  const hx = Math.ceil((Math.abs(cos) * rx + Math.abs(sin) * rz) / v), hz = Math.ceil((Math.abs(sin) * rx + Math.abs(cos) * rz) / v), ny = Math.ceil(ry / v), b = new Blocks(2 * hx, ny, 2 * hz);
  const whole = l.type === 'motorcycle' ? bikeSample(l) : l.type === 'tractor' ? tractorSample(l) : carSample(l.type, l), at = l.ruin ? ruined(l, whole, l.ruin) : whole;
  for (let y = 0; y < ny; y++) for (let z = 0; z < 2 * hz; z++) for (let x = 0; x < 2 * hx; x++) {
    const X = (x + 0.5 - hx) * v, Z = (z + 0.5 - hz) * v, lx = X * cos - Z * sin, lz = X * sin + Z * cos;
    if (Math.abs(lx) > rx || Math.abs(lz) > rz) continue;
    const c = at(lx, (y + 0.5) * v, lz, v);
    if (c) b.set(x, y, z, c | FULL);
  }
  if (l.ruin) { // crumbs of what broke
    const { of, sizes } = lumps(b.cells, b.nx, ny, b.nz), least = 0.006 / v ** 2;
    for (let i = 0; i < of.length; i++) if (b.cells[i] && sizes[of[i]] < least) b.cells[i] = 0;
  }
  tie(b);
  return crop({ cells: b.cells, nx: b.nx, ny, nz: b.nz, voxel: v, x: hx * v, y: 0, z: hz * v });
}

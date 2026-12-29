import { sampleCurve, type Pt } from './curve';
import { Blocks, FULL, crop, rgbOf, tone, type Model } from './model';

/** A row of poles along the smooth curve through its points, with wires from one to the next. */
export interface PoleDef {
  points: Pt[];
  gap: number; // metres from one to the next
  h: number;
  thick: number; // at the foot, metres
  wires: number;
  lamp: boolean;
  left: boolean; // side the lamps are on, along the way it was drawn
  light: string;
  power: number;
  range: number; // metres the light reaches
  color: string;
  hp: number; // of each pole
}
export const POLE = { gap: [3, 40], h: [3, 14], thick: [0.08, 0.5], wires: [0, 4], power: [0.1, 4], range: [3, 30], hp: [5, 5000], points: 80, most: 40, all: 240 } as const;
export const defaultPole = (): Omit<PoleDef, 'points'> => ({ gap: 12, h: 7, thick: 0.2, wires: 2, lamp: true, left: false, light: '#ffd9a0', power: 1.4, range: 13, color: '#2b2e33', hp: 150 });

/** Metres: shorter rows have only one pole. */
export const LONE = 1.2;
const TURN = 15; // degrees: poles come in 24 directions
/** Where the poles of a row stand, and how each is turned: the wires run along +z at 0. A very short row is a single pole. */
export function poleSpots(p: PoleDef): { x: number; z: number; turn: number }[] {
  const line = sampleCurve(p.points, 0.25), long = (line.length - 1) * 0.25, n = long < LONE ? 0 : Math.max(1, Math.round(long / p.gap));
  return Array.from({ length: n + 1 }, (_, k) => {
    const i = n && Math.round((k * (line.length - 1)) / n), a = line[Math.max(0, i - 2)], b = line[Math.min(line.length - 1, i + 2)];
    return { x: line[i][0], z: line[i][1], turn: ((Math.round((Math.atan2(b[0] - a[0], b[1] - a[1]) * 180) / Math.PI / TURN) * TURN) + 360) % 360 };
  });
}

const armOf = (p: PoleDef) => Math.min(3, Math.max(0.9, p.h * 0.28));
/** A place on a pole turned by `turn`: `side` metres to the side of the wires. */
const turned = (side: number, along: number, turn: number): [number, number] => {
  const a = (turn * Math.PI) / 180;
  return [side * Math.cos(a) + along * Math.sin(a), along * Math.cos(a) - side * Math.sin(a)];
};
/** Where the lamp hangs, from the foot of the pole. */
export function lampSpot(p: PoleDef, turn: number): [x: number, y: number, z: number] {
  const long = armOf(p) + 0.25, [x, z] = turned(p.left ? long : -long, 0, turn);
  return [x, p.h - 0.36 + 0.2 * armOf(p), z];
}
/** Where the wires are tied, from the foot of the pole. */
export function wireSpots(p: PoleDef, turn: number): [number, number, number][] {
  const wide = 0.42 * Math.max(0, p.wires - 1);
  return Array.from({ length: p.wires }, (_, i) => {
    const [x, z] = turned(p.wires < 2 ? 0 : -wide / 2 + i * 0.42, 0, turn);
    return [x, p.wires < 2 ? p.h + 0.06 : p.h - 0.62, z];
  });
}

/** The size of the voxels: small enough for thin poles. */
const voxelOf = (p: PoleDef) => (p.h > 9 && p.thick > 0.14 ? 0.0625 : 0.05);
export const poleKey = (p: PoleDef, turn: number) => [p.h, p.thick, p.wires > 1 ? p.wires : 0, p.lamp, p.left, p.color, turn].join('/');

export function poleModel(p: PoleDef, turn: number): Model {
  const v = voxelOf(p), arm = p.lamp ? armOf(p) : 0, wide = p.wires > 1 ? 0.21 * (p.wires - 1) + 0.12 : 0, R = Math.max(arm + 0.75, wide, p.thick) + v, half = Math.ceil(R / v), tall = p.h + 0.2 * arm + 0.3, ny = Math.ceil(tall / v), under = Math.ceil(0.5 / v);
  const b = new Blocks(2 * half, ny + under, 2 * half), paint = rgbOf(p.color), a = (turn * Math.PI) / 180, cos = Math.cos(a), sin = Math.sin(a);
  for (let y = 0; y < ny + under; y++) for (let z = 0; z < 2 * half; z++) for (let x = 0; x < 2 * half; x++) {
    const X = (x + 0.5 - half) * v, Z = (z + 0.5 - half) * v, h = (y + 0.5 - under) * v, side = (X * cos - Z * sin) * (p.left ? 1 : -1), along = X * sin + Z * cos;
    if (Math.abs(along) > Math.max(0.3, p.thick)) continue;
    const c = at(side, h, along);
    if (c) b.set(x, y, z, c | FULL);
  }
  return crop({ cells: b.cells, nx: b.nx, ny: b.ny, nz: b.nz, voxel: v, x: half * v, y: under * v, z: half * v });

  function at(s: number, h: number, u: number): number {
    // slim, and thinner towards the top, on a wider foot
    const r = Math.max(v * 0.75, (p.thick / 2) * (1 - 0.5 * Math.max(0, h / p.h))), d = Math.hypot(s, u);
    if (h < p.h && d < r) return tone(paint, h > p.h - 0.12 ? 1.25 : 1);
    if (h < 0.55 && h > -0.5 && d < r + Math.max(v, 0.045)) return tone(paint, 1.2);
    if (wide && Math.abs(s) < wide && Math.abs(u) < Math.max(v, 0.05) && Math.abs(h - (p.h - 0.75)) < Math.max(v * 0.8, 0.05)) return tone(paint, 1.15);
    if (wide && h > p.h - 0.72 && h < p.h - 0.6 && Math.abs(u) < v) for (let i = 0; i < p.wires; i++) if (Math.abs(s - (i - (p.wires - 1) / 2) * 0.42) < v * 0.8) return tone(0xb9b2a2);
    if (!p.lamp) return 0;
    // the arm leaves the pole below its top, rises and bends outwards until it is level
    const t = s / arm, rise = p.h - 0.22 + arm * 0.2 * Math.sin((Math.min(1, Math.max(0, t)) * Math.PI) / 2) - (t > 0.75 ? 0.05 * (t - 0.75) : 0);
    if (s > 0 && t < 1.02 && Math.abs(u) < v * 0.9 && Math.abs(h - rise) < Math.max(v * 0.9, 0.04)) return tone(paint);
    // the flat head
    const q = (s - arm + 0.12) / 0.78, top = p.h - 0.22 + arm * 0.2;
    if (q > 0 && q < 1 && Math.abs(u) < 0.15 * Math.min(1, 0.45 + 2.2 * q, 0.4 + 3 * (1 - q)) && h > top - 0.05 && h < top + 0.09 - 0.05 * Math.abs(q - 0.4)) return h < top - 0.05 + v * 1.01 && q > 0.25 && q < 0.92 ? tone(0xfff1d0) : tone(0x9a9ea2);
    return 0;
  }
}

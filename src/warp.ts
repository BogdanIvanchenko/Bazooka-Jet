import { hash3 } from './voxel';

/** How a part of a model is bent out of shape, before it is turned and put in its place. */
export interface WarpDef {
  along: 0 | 1 | 2; // the axis that its length is measured along; its lower end stays where it is
  bend: number; // degrees from one end to the other
  way: number; // which way it bends, degrees around that axis
  twist: number; // degrees from one end to the other
  taper: number; // −1–1: how much narrower its far end gets, or if it is negative its near one
  rough: number; // how far noise moves its surface in and out, metres
  grain: number; // size of the bumps, metres
  seed: number;
}
export const WARP = { bend: [-360, 360], way: [0, 360], twist: [-1440, 1440], taper: [-1, 1], rough: [0, 2], grain: [0.02, 5], seed: [1, 999] } as const;
export const newWarp = (): WarpDef => ({ along: 1, bend: 0, way: 0, twist: 0, taper: 0, rough: 0, grain: 0.25, seed: 1 });
/** Is it bent, twisted or tapered? */
export const bent = (w: WarpDef) => !!(w.bend || w.twist || w.taper);

const { min, max, abs, cos, sin, hypot, atan2, PI } = Math;
const RAD = PI / 180;

export interface Warp {
  /** Where a place of the straight shape ends up. */
  to(x: number, y: number, z: number): [number, number, number];
  /** The other way round; the result is in `out`. */
  back(x: number, y: number, z: number): void;
  out: [number, number, number];
}

/** For a shape that reaches `half` metres from its middle along each axis. */
export function warpOf(w: WarpDef, half: number[]): Warp {
  const T = w.along, U = (T + 2) % 3, V = (T + 1) % 3, h = half[T], long = 2 * h, twist = w.twist * RAD, B = abs(w.bend) * RAD, R = long / max(B, 1e-9), way = w.way * RAD + (w.bend < 0 ? PI : 0);
  const cw = cos(way), sw = sin(way), cB = cos(B), sB = sin(B), ea = R - R * cB, ey = R * sB, cut = (B - 2 * PI) / 2;
  const narrow = (s: number) => max(0.001, w.taper >= 0 ? 1 - w.taper * s : 1 + w.taper * (1 - s)), out: [number, number, number] = [0, 0, 0], q = [0, 0, 0];
  return {
    out,
    to(x, y, z) {
      q[0] = x;
      q[1] = y;
      q[2] = z;
      let u = q[U], v = q[V], t = q[T] + h;
      const s = min(1, max(0, t / long)), k = narrow(s), ca = cos(twist * s), sa = sin(twist * s);
      [u, v] = [(u * ca + v * sa) * k, (v * ca - u * sa) * k];
      if (B) {
        const a = u * cw + v * sw, b = v * cw - u * sw, o = min(B, max(0, t / R)), over = t - o * R; // how far beyond an end
        const A = R - (R - a) * cos(o) + over * sin(o);
        t = (R - a) * sin(o) + over * cos(o);
        u = A * cw - b * sw;
        v = b * cw + A * sw;
      }
      const r: [number, number, number] = [0, 0, 0];
      r[U] = u;
      r[V] = v;
      r[T] = t - h;
      return r;
    },
    back(x, y, z) {
      q[0] = x;
      q[1] = y;
      q[2] = z;
      let u = q[U], v = q[V], t = q[T] + h;
      if (B) {
        let a = u * cw + v * sw;
        const b = v * cw - u * sw;
        let o = atan2(t, R - a);
        if (o < cut) o += 2 * PI;
        if (o >= B) {
          const da = a - ea, dt = t - ey;
          t = long + da * sB + dt * cB;
          a = da * cB - dt * sB;
        } else if (o > 0) {
          a = R - hypot(R - a, t);
          t = o * R;
        }
        u = a * cw - b * sw;
        v = b * cw + a * sw;
      }
      const s = min(1, max(0, t / long)), k = 1 / narrow(s), ca = cos(twist * s), sa = sin(twist * s);
      out[U] = (u * ca - v * sa) * k;
      out[V] = (v * ca + u * sa) * k;
      out[T] = t - h;
    },
  };
}

/** The box around a bent shape, seen from the middle of the straight one: from, to. `round`: it is as wide as a circle around its length. */
export function warpBox(w: WarpDef, half: number[], round: boolean): [number[], number[]] {
  const grown = half.map((h) => h + w.rough);
  if (!bent(w)) return [grown.map((h) => -h), grown];
  const { to } = warpOf(w, half), T = w.along, U = (T + 2) % 3, V = (T + 1) % 3, lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity], N = 64, p = [0, 0, 0];
  const rim = round ? Array.from({ length: 24 }, (_, i) => [cos((i * PI) / 12) * 1.01, sin((i * PI) / 12) * 1.01]) : [[1, 1], [1, -1], [-1, 1], [-1, -1]];
  for (let i = 0; i <= N; i++) for (const [a, b] of rim) {
    p[T] = grown[T] * ((2 * i) / N - 1);
    p[U] = a * grown[U];
    p[V] = b * grown[V];
    const q = to(p[0], p[1], p[2]);
    for (let k = 0; k < 3; k++) {
      lo[k] = min(lo[k], q[k]);
      hi[k] = max(hi[k], q[k]);
    }
  }
  return [lo, hi];
}

const smooth = (t: number) => t * t * (3 - 2 * t);
function lump(x: number, y: number, z: number, seed: number): number {
  const X = Math.floor(x), Y = Math.floor(y), Z = Math.floor(z), a = smooth(x - X), b = smooth(y - Y), c = smooth(z - Z);
  const row = (j: number, k: number) => hash3(X, Y + j, Z + k, seed) * (1 - a) + hash3(X + 1, Y + j, Z + k, seed) * a;
  return (row(0, 0) * (1 - b) + row(1, 0) * b) * (1 - c) + (row(0, 1) * (1 - b) + row(1, 1) * b) * c;
}
/** Smooth bumps, −1–1. */
export const bumps = (x: number, y: number, z: number, seed: number) => 2 * (0.7 * lump(x, y, z, seed) + 0.3 * lump(2.1 * x, 2.1 * y, 2.1 * z, seed + 31)) - 1;

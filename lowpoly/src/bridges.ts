import { addGap, fillGap, type Gaps } from './caves';
import type { TextureDef } from './paint';
import { hash3 } from './voxel';

/**
 * Ground added in the air. A bridge runs from a to b; a rock sticks out at a and gets thinner
 * towards b. Both points are [x, height of its top, z].
 */
export interface BridgeDef {
  a: [number, number, number];
  b: [number, number, number];
  w: number; // width, metres
  t: number; // thickness
  arch: number; // how much higher the middle is; below 0 it hangs down
  soft: number; // 0–1: how far, and how much, it widens where it meets the ground
  rough: number; // 0–1
  rock: boolean;
  seed: number;
  tex?: TextureDef;
}

const smooth = (t: number) => t * t * (3 - 2 * t);

/** Smooth noise from -1 to 1 over a plane, with bumps about 1.3 m and 0.6 m wide. */
function bumps(x: number, z: number, layer: number, seed: number): number {
  let sum = 0;
  for (const [size, part] of [[1.3, 0.65], [0.6, 0.35]]) {
    const u = x / size, v = z / size, i = Math.floor(u), k = Math.floor(v), a = smooth(u - i), b = smooth(v - k);
    const at = (p: number, q: number) => hash3(i + p, layer, k + q, seed);
    sum += part * ((at(0, 0) * (1 - a) + at(1, 0) * a) * (1 - b) + (at(0, 1) * (1 - a) + at(1, 1) * a) * b);
  }
  return sum * 2 - 1;
}

/** Bottom and top of a bridge at a place, or null beside it. */
export function bridgeAt(d: BridgeDef, x: number, z: number): [number, number] | null {
  const { a, b } = d, dx = b[0] - a[0], dz = b[2] - a[2], len = Math.hypot(dx, dz);
  const u = len ? Math.min(1, Math.max(0, ((x - a[0]) * dx + (z - a[2]) * dz) / (len * len))) : 0;
  const off = Math.hypot(x - a[0] - dx * u, z - a[2] - dz * u);
  if (off > d.w * 1.6) return null;
  // towards an end that meets the ground it grows, like the foot of an arch
  const far = Math.min(8, len * (d.rock ? 0.7 : 0.5)) * d.soft, end = len * (d.rock ? u : Math.min(u, 1 - u));
  const foot = far ? d.soft * Math.max(0, 1 - end / far) ** 2 : 0;
  const thin = d.rock ? 0.12 + 0.88 * (1 - u) ** 0.7 : 1;
  const half = (d.w / 2) * thin * (1 + 0.8 * foot) * (1 + 0.4 * d.rough * bumps(x, z, 1, d.seed));
  if (off >= half) return null;
  const q = off / half, middle = a[1] + (b[1] - a[1]) * u + d.arch * 4 * u * (1 - u);
  const calm = Math.min(1, end / 1.5); // level with the ground at the ends
  const top = middle - d.t * thin * 0.3 * Math.max(0, (q - 0.55) / 0.45) ** 2 + 0.35 * d.rough * calm * bumps(x, z, 2, d.seed);
  const thick = d.t * thin * (1 + 2 * foot) * (0.15 + 0.85 * Math.sqrt(1 - q * q)) * (1 + 0.6 * d.rough * bumps(x, z, 3, d.seed));
  return [Math.min(middle, top) - thick, top];
}

/** `each` hears of every column whose surface is a bridge now, and from where up. Puts bridges on a square grid of n × n columns with the heights h, `res` per metre. Adds the air left under them to `all`. */
export function addBridges(bridges: BridgeDef[], h: Float32Array, half: number, res: number, n: number, limit: (y: number) => number, all = new Map<number, Gaps>(), each?: (d: BridgeDef, column: number, from: number) => void): Map<number, Gaps> {
  const index = (v: number) => Math.min(n - 1, Math.max(0, Math.floor((v + half) * res)));
  for (const d of bridges) {
    const r = d.w * 1.6;
    for (let iz = index(Math.min(d.a[2], d.b[2]) - r); iz <= index(Math.max(d.a[2], d.b[2]) + r); iz++)
      for (let ix = index(Math.min(d.a[0], d.b[0]) - r); ix <= index(Math.max(d.a[0], d.b[0]) + r); ix++) {
        const at = bridgeAt(d, (ix + 0.5) / res - half, (iz + 0.5) / res - half);
        if (!at) continue;
        const hi = Math.round(limit(at[1]) * res) / res, i = ix + n * iz;
        // thin ones still need whole voxels, that also hold together where they rise in steps
        const lo = Math.min(Math.floor(limit(at[0]) * res) / res, hi - (at[1] - at[0] > d.t / 2 ? 2 : 1) / res);
        if (hi >= h[i]) each?.(d, i, lo);
        let gaps = all.get(i) ?? [];
        if (hi > h[i]) {
          if (lo > h[i]) addGap(gaps, h[i], lo);
          h[i] = hi;
        }
        gaps = fillGap(gaps, lo, hi);
        if (gaps.length) all.set(i, gaps);
        else all.delete(i);
      }
  }
  return all;
}

/** Does a ball touch the bridge? */
export function nearBridge(d: BridgeDef, x: number, y: number, z: number, r: number): boolean {
  for (const [ox, oz] of [[0, 0], [r / 2, 0], [-r / 2, 0], [0, r / 2], [0, -r / 2]]) {
    const at = bridgeAt(d, x + ox, z + oz);
    if (at && y > at[0] - r && y < at[1] + r) return true;
  }
  return false;
}

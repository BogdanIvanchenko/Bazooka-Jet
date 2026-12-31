import type { Gaps } from './caves';
import { even, sampleCurve, type Pt } from './curve';
import type { TextureDef } from './paint';

/**
 * A path on the ground, along the smooth curve through its points. Across it is level; along the way
 * it follows the ground, without its bumps.
 */
export interface PathDef {
  points: Pt[];
  w: number; // width, metres
  h: number; // above the ground; below 0 it is dug in
  soft: number; // 0–1: 0 = steep sides, 1 = they rise all the way from the middle
  tex?: TextureDef;
}
export const PATH = { w: [0.5, 12], h: [-3, 3], points: 80, most: 200 } as const;

const ease = (t: number) => t * t * (3 - 2 * t);
const STEP = 0.2;

/** How much of the ground around a path is formed by it: for every column of a grid, 0–1. */
export interface PathMask {
  x0: number;
  z0: number;
  w: number;
  d: number;
  f: Float32Array;
}

/** What a path was worked out from last, and what came of it: around it, how far off its middle every column is, and how high it wants that to be. */
interface Known { bed: number[]; near: Float32Array; nearest: Uint16Array; sum: Float32Array; part: Float32Array }
const known = new Map<string, Known>();

/**
 * Forms the ground: n × n columns of height h, `res` per metre. Columns with a gap (under a bridge) have
 * two surfaces; a path uses the one it comes along on. Returns what each path covers.
 */
export function layPaths(paths: PathDef[], h: Float32Array, gaps: Map<number, Gaps>, half: number, res: number, n: number, limit: (y: number) => number): PathMask[] {
  const base = h.slice(), under = new Map([...gaps].map(([i, g]) => [i, g.slice()]));
  const index = (v: number) => Math.min(n - 1, Math.max(0, Math.floor((v + half) * res)));
  /** The surface nearest to a height: −1 = the top, else the gap whose floor it is. */
  const level = (top: Float32Array, all: Map<number, Gaps>, i: number, y: number): number => {
    const g = all.get(i);
    let best = -1, d = Math.abs(top[i] - y);
    if (g) for (let k = 0; k < g.length; k += 2) if (Math.abs(g[k] - y) < d) {
      d = Math.abs(g[k] - y);
      best = k;
    }
    return best;
  };
  return paths.map((p) => {
    const line = sampleCurve(p.points, STEP), core = (p.w / 2) * (1 - p.soft), outer = (p.w / 2) * (1 + p.soft), reach = outer + 2 / res;
    let y = NaN;
    const over = new Uint8Array(line.length); // where it is on a bridge
    let bed = line.map(([x, z], i) => {
      const a = line[Math.max(0, i - 1)], b = line[Math.min(line.length - 1, i + 1)], len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      const nx = (-(b[1] - a[1]) / len) * p.w * 0.2, nz = ((b[0] - a[0]) / len) * p.w * 0.2;
      const height = (k: number, from: number) => {
        const c = index(x + nx * k) + n * index(z + nz * k), at = Number.isNaN(from) ? -1 : level(base, under, c, from);
        if (!k) over[i] = Number(at < 0 && under.has(c));
        return at < 0 ? base[c] : under.get(c)![at];
      };
      // beside a bridge the ground is far below; that doesn't count
      y = height(0, y);
      let sum = 0, count = 0;
      for (let k = -2; k <= 2; k++) {
        const v = height(k, y);
        if (over[i] && Math.abs(v - y) > 0.75) continue;
        sum += v;
        count++;
      }
      return sum / count;
    });
    for (let k = 0; k < 2; k++) bed = even(bed, Math.round(Math.max(1.5, p.w * 0.7) / STEP));
    const xs = line.map((q) => q[0]), zs = line.map((q) => q[1]);
    const x0 = index(Math.min(...xs) - reach), z0 = index(Math.min(...zs) - reach), w = index(Math.max(...xs) + reach) - x0 + 1, d = index(Math.max(...zs) + reach) - z0 + 1;
    const key = JSON.stringify([p.points, p.w, p.soft, half, res, n]), f = new Float32Array(w * d);
    let now = known.get(key);
    if (!now || now.bed.some((v, i) => v !== bed[i])) {
      const near = new Float32Array(w * d).fill(Infinity), nearest = new Uint16Array(w * d), sum = new Float32Array(w * d), part = new Float32Array(w * d);
      line.forEach(([x, z], i) => {
        const ax = index(x - reach), bx = index(x + reach), bz = index(z + reach);
        for (let iz = index(z - reach); iz <= bz; iz++)
          for (let ix = ax; ix <= bx; ix++) {
            const dx = (ix + 0.5) / res - half - x, dz = (iz + 0.5) / res - half - z, q = dx * dx + dz * dz;
            if (q >= reach * reach) continue;
            const o = ix - x0 + w * (iz - z0), e = 1 - q / (reach * reach), k = e * e * e; // the nearest places count most
            if (q < near[o]) {
              near[o] = q;
              nearest[o] = i;
            }
            sum[o] += bed[i] * k;
            part[o] += k;
          }
      });
      if (known.size > PATH.most + 60) known.clear();
      known.set(key, (now = { bed, near, nearest, sum, part }));
    }
    const { near, nearest, sum, part } = now;
    for (let o = 0; o < near.length; o++) {
      const away = Math.sqrt(near[o]);
      if (away >= outer || !part[o]) continue;
      const k = away <= core ? 1 : ease((outer - away) / (outer - core)), flat = sum[o] / part[o];
      const i = x0 + (o % w) + n * (z0 + Math.floor(o / w)), at = level(h, gaps, i, flat);
      if (at < 0) {
        if (over[nearest[o]] && !gaps.has(i) && h[i] < flat - 0.75) continue; // beside the bridge
        h[i] = limit(h[i] + (flat + p.h - h[i]) * k);
        f[o] = k;
        continue;
      }
      const g = gaps.get(i)!;
      g[at] = limit(g[at] + (flat + p.h - g[at]) * k);
      if (g[at] >= g[at + 1]) g.splice(at, 2);
      if (!g.length) gaps.delete(i);
    }
    return { x0, z0, w, d, f };
  });
}

/** The outline of a path, for painting what it leaves behind when it is baked. */
export function pathOutline(p: PathDef): Pt[] {
  const len = sampleCurve(p.points, 1).length, line = sampleCurve(p.points, Math.max(0.5, len / 170)), r = p.w / 2;
  const side = (s: number) => line.map(([x, z], i): Pt => {
    const a = line[Math.max(0, i - 1)], b = line[Math.min(line.length - 1, i + 1)], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    return [x - ((b[1] - a[1]) / l) * r * s, z + ((b[0] - a[0]) / l) * r * s];
  });
  const cap = (i: number, k: number): Pt[] => {
    const [x, z] = line[i], q = line[k], a = Math.atan2(z - q[1], x - q[0]);
    return [-2, -1, 0, 1, 2].map((t): Pt => [x + Math.cos(a - t * 0.5) * r, z + Math.sin(a - t * 0.5) * r]);
  };
  const m = line.length;
  return [...side(1), ...cap(m - 1, m - 2), ...side(-1).reverse(), ...cap(0, 1)];
}

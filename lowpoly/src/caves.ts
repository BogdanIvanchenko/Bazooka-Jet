/**
 * A hole bored with the editor: a ball that moved along `points`. Every point is
 * [x, height of the hole's floor, z]. The ball is cut off flat at the bottom, so
 * players can walk through.
 */
export interface HoleDef {
  r: number;
  points: [number, number, number][];
  soft?: number; // 0–1: how much it widens where it comes out of the ground
}

/**
 * A spot at a hole where the ground was smoothed: x, y, z and radius of the brush, its softness
 * (0–1), and how far around itself the ground is evened out, metres.
 */
export type RoundDef = [x: number, y: number, z: number, r: number, softness: number, reach: number];

/** Most a brush of this radius evens out. */
export const roundLimit = (r: number) => Math.min(1.5, r * 0.6);

/** Does a ball touch the hole? */
export function nearHole(h: HoleDef, x: number, y: number, z: number, r: number): boolean {
  const reach = h.r + r;
  return h.points.some((b, i) => {
    const a = h.points[Math.max(0, i - 1)], d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const p = [x - a[0], y - a[1] - HOLE_RISE * h.r, z - a[2]], len = d[0] ** 2 + d[1] ** 2 + d[2] ** 2;
    const t = len ? Math.min(1, Math.max(0, (p[0] * d[0] + p[1] * d[1] + p[2] * d[2]) / len)) : 0;
    return Math.hypot(p[0] - d[0] * t, p[1] - d[1] * t, p[2] - d[2] * t) < reach;
  });
}

/** The middle of the ball is this far above the floor of the hole, in radii. */
export const HOLE_RISE = 0.6;

/** Heights without ground in a column, ascending: from, to, from, to… They never touch each other. */
export type Gaps = number[];

/** Adds the gap lo–hi, merged with the ones it touches. */
export function addGap(g: Gaps, lo: number, hi: number) {
  if (hi <= lo) return;
  let a = 0;
  while (a < g.length && g[a + 1] < lo) a += 2;
  let b = a;
  while (b < g.length && g[b] <= hi) {
    lo = Math.min(lo, g[b]);
    hi = Math.max(hi, g[b + 1]);
    b += 2;
  }
  g.splice(a, b - a, lo, hi);
}

/** Takes gaps out of a column of height `top`: the new top, and the gaps still closed above. */
export function openColumn(top: number, gaps: Gaps): { h: number; caves: Gaps | null } {
  let h = top, k = gaps.length - 2;
  for (; k >= 0 && gaps[k + 1] >= h; k -= 2) h = Math.min(h, gaps[k]);
  return { h, caves: k >= 0 ? gaps.slice(0, k + 2) : null };
}

/** Gaps without the heights from–to. */
export function fillGap(g: Gaps, from: number, to: number): Gaps {
  const out: Gaps = [];
  for (let k = 0; k < g.length; k += 2) {
    if (g[k] < from) out.push(g[k], Math.min(g[k + 1], from));
    if (g[k + 1] > to) out.push(Math.max(g[k], to), g[k + 1]);
  }
  return out;
}

export const sameGaps = (a?: Gaps, b?: Gaps) => a === b || (!!a && !!b && a.length === b.length && a.every((v, i) => v === b[i]));

interface Raster {
  key: string;
  done: number; // points already drawn; more may be added while the hole is being bored
  cols: Map<number, Gaps>;
}
const cache = new WeakMap<HoleDef, Raster>();

/** What the holes take out of a square grid of n × n columns with the heights h, `res` per metre. */
export function holeGaps(holes: HoleDef[], half: number, res: number, n: number, h: Float32Array): Map<number, Gaps> {
  const all = new Map<number, Gaps>();
  const take = (i: number, from: number, to: number) => {
    const g = all.get(i);
    if (g) addGap(g, from, to);
    else all.set(i, [from, to]);
  };
  for (const hole of holes) {
    const key = `${half}/${res}`;
    let r = cache.get(hole);
    if (!r || r.key !== key || r.done > hole.points.length) cache.set(hole, (r = { key, done: 0, cols: new Map() }));
    for (; r.done < hole.points.length; r.done++) bore(r.cols, hole, r.done, half, res, n);
    for (const [i, gaps] of r.cols) {
      const g = all.get(i);
      if (!g) all.set(i, gaps.slice());
      else for (let k = 0; k < gaps.length; k += 2) addGap(g, gaps[k], gaps[k + 1]);
    }
    if (hole.soft) flare(hole, hole.soft, half, res, n, h, take);
  }
  return all;
}

/** Rounds the edges off where a hole comes out of the ground: it widens there like a trumpet. */
function flare({ r, points }: HoleDef, soft: number, half: number, res: number, n: number, h: Float32Array, take: (i: number, from: number, to: number) => void) {
  const step = Math.min(0.25, 1 / res), path: { x: number; y: number; z: number; dx: number; dz: number; real: boolean }[] = [];
  const line = (a: number[], b: number[], real: boolean) => {
    const len = Math.hypot(b[0] - a[0], b[2] - a[2]), m = Math.ceil(len / step);
    for (let i = 0; i < m; i++) path.push({ x: a[0] + ((b[0] - a[0]) * i) / m, y: a[1] + ((b[1] - a[1]) * i) / m, z: a[2] + ((b[2] - a[2]) * i) / m, dx: (b[0] - a[0]) / len, dz: (b[2] - a[2]) / len, real });
  };
  // a bit further than both ends, to see if the hole starts right at the edge of a hill
  const past = (a: number[], b: number[]) => {
    const len = Math.hypot(b[0] - a[0], b[2] - a[2]) || 1;
    return [b[0] + ((b[0] - a[0]) / len) * r * 1.5, b[1], b[2] + ((b[2] - a[2]) / len) * r * 1.5];
  };
  const last = points.length - 1;
  if (last < 1) return;
  line(past(points[1], points[0]), points[0], false);
  for (let i = 0; i < last; i++) line(points[i], points[i + 1], true);
  line(points[last], past(points[last - 1], points[last]), false);
  const index = (v: number) => Math.floor((v + half) * res);
  const covered = path.map((p) => {
    const ix = index(p.x), iz = index(p.z);
    return ix >= 0 && iz >= 0 && ix < n && iz < n && h[ix + n * iz] > p.y + (1 + HOLE_RISE) * r;
  });
  const wide = soft * r, deep = wide * 1.5;
  // steps to the nearest mouth, from both sides
  const away = new Float32Array(path.length).fill(Infinity);
  for (let i = 1; i < path.length; i++) away[i] = covered[i] !== covered[i - 1] ? 0 : away[i - 1] + step;
  for (let i = path.length - 2; i >= 0; i--) away[i] = Math.min(away[i], covered[i] !== covered[i + 1] ? 0 : away[i + 1] + step);
  path.forEach((p, i) => {
    if (away[i] > (covered[i] ? deep : 2 * r + wide)) return;
    const more = covered[i] ? wide * (1 - Math.sqrt(1 - (1 - away[i] / deep) ** 2)) : wide, R = r + more, y = p.y + HOLE_RISE * R;
    if (more < 0.5 / res) return;
    for (let iz = Math.max(0, index(p.z - R)); iz <= Math.min(n - 1, index(p.z + R)); iz++)
      for (let ix = Math.max(0, index(p.x - R)); ix <= Math.min(n - 1, index(p.x + R)); ix++) {
        const ox = (ix + 0.5) / res - half - p.x, oz = (iz + 0.5) / res - half - p.z, side = Math.abs(ox * p.dz - oz * p.dx);
        if (side >= R || Math.abs(ox * p.dx + oz * p.dz) > step + 0.1 * side) continue; // only a slice, so that it doesn't bulge
        const tall = Math.sqrt(R * R - side * side), from = Math.round(Math.max(p.y, y - tall) * res) / res, to = Math.round((y + tall) * res) / res;
        if (to > from) take(ix + n * iz, from, to);
      }
  });
}

/** Moves the ball from the point before `to` to `to`. */
function bore(cols: Map<number, Gaps>, hole: HoleDef, to: number, half: number, res: number, n: number) {
  const { r, points } = hole;
  const b = points[to], a = points[Math.max(0, to - 1)];
  const first = (v: number) => Math.max(0, Math.floor((v - r + half) * res));
  const last = (v: number) => Math.min(n - 1, Math.floor((v + r + half) * res));
  const x0 = first(Math.min(a[0], b[0])), x1 = last(Math.max(a[0], b[0]));
  const z0 = first(Math.min(a[2], b[2])), z1 = last(Math.max(a[2], b[2]));
  const w = x1 - x0 + 1;
  if (w <= 0 || z1 < z0) return;
  const lo = new Float32Array(w * (z1 - z0 + 1)).fill(Infinity), hi = new Float32Array(lo.length).fill(-Infinity);
  const steps = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) / Math.min(0.25, 1 / res)));
  for (let s = 0; s <= steps; s++) {
    const t = s / steps;
    const x = a[0] + (b[0] - a[0]) * t, floor = a[1] + (b[1] - a[1]) * t, z = a[2] + (b[2] - a[2]) * t;
    const y = floor + HOLE_RISE * r;
    for (let iz = first(z); iz <= last(z); iz++)
      for (let ix = first(x); ix <= last(x); ix++) {
        const k = r * r - ((ix + 0.5) / res - half - x) ** 2 - ((iz + 0.5) / res - half - z) ** 2;
        if (k <= 0) continue;
        const i = ix - x0 + w * (iz - z0), tall = Math.sqrt(k);
        lo[i] = Math.min(lo[i], Math.max(floor, y - tall));
        hi[i] = Math.max(hi[i], y + tall);
      }
  }
  for (let i = 0; i < lo.length; i++) {
    if (hi[i] === -Infinity) continue;
    const from = Math.round(lo[i] * res) / res, top = Math.round(hi[i] * res) / res;
    if (top <= from) continue;
    const c = x0 + (i % w) + n * (z0 + Math.floor(i / w));
    const g = cols.get(c);
    if (g) addGap(g, from, top);
    else cols.set(c, [from, top]);
  }
}

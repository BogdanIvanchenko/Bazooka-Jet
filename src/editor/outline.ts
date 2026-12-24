import { edgeDistance } from '../terrain';

export type Pt = [number, number];

/**
 * Turns a hand-drawn loop into a clean outline: details smaller than `tolerance`
 * metres are dropped (Douglas–Peucker), then the corners are rounded (Chaikin).
 * With tolerance 0 the loop is kept as drawn.
 */
export function smoothLoop(raw: Pt[], tolerance: number): Pt[] {
  let pts = raw.filter((p, i) => i === 0 || Math.hypot(p[0] - raw[i - 1][0], p[1] - raw[i - 1][1]) > 0.02);
  if (pts.length < 3) return [];
  // split the loop at the point farthest from its start, simplify both halves
  let far = 0;
  pts.forEach((p, i) => {
    if (dist(p, pts[0]) > dist(pts[far], pts[0])) far = i;
  });
  const eps = Math.max(tolerance, 0.03);
  pts = [...simplify(pts.slice(0, far + 1), eps).slice(0, -1), ...simplify([...pts.slice(far), pts[0]], eps).slice(0, -1)];
  if (pts.length < 3) return [];
  if (tolerance > 0)
    for (let k = 0; k < 2; k++)
      pts = pts.flatMap((p, i): Pt[] => {
        const q = pts[(i + 1) % pts.length];
        return [mix(p, q, 0.25), mix(p, q, 0.75)];
      });
  while (pts.length > 400) pts = pts.filter((_, i) => i % 2 === 0); // file limit
  return pts;
}

const dist = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const mix = (a: Pt, b: Pt, t: number): Pt => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

function simplify(pts: Pt[], eps: number): Pt[] {
  if (pts.length < 3) return pts;
  const a = pts[0], b = pts[pts.length - 1];
  const len = dist(a, b);
  let worst = 0, at = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    const p = pts[i];
    const d = len < 1e-6 ? dist(p, a) : Math.abs((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])) / len;
    if (d > worst) {
      worst = d;
      at = i;
    }
  }
  if (worst <= eps) return [a, b];
  return [...simplify(pts.slice(0, at + 1), eps).slice(0, -1), ...simplify(pts.slice(at), eps)];
}

/** Same filling rule as the terrain: everything the outline goes around is inside. */
export function insideLoop(pts: Pt[], x: number, z: number): boolean {
  let wind = 0;
  pts.forEach(([ax, az], i) => {
    const [bx, bz] = pts[(i + 1) % pts.length];
    if (az <= z !== bz <= z && ax + ((z - az) / (bz - az)) * (bx - ax) <= x) wind += bz > az ? 1 : -1;
  });
  return wind !== 0;
}

/** Distance from the outline to the point deepest inside it, roughly: the widest possible slope. */
export function loopDepth(pts: Pt[]): number {
  const xs = pts.map((p) => p[0]), zs = pts.map((p) => p[1]);
  const x0 = Math.min(...xs), z0 = Math.min(...zs), w = Math.max(...xs) - x0, d = Math.max(...zs) - z0;
  const N = 24;
  let best = 0;
  for (let i = 1; i < N; i++)
    for (let k = 1; k < N; k++) {
      const x = x0 + (w * i) / N, z = z0 + (d * k) / N;
      if (insideLoop(pts, x, z)) best = Math.max(best, edgeDistance(pts, x, z));
    }
  return best;
}

export function loopArea(pts: Pt[]): number {
  let s = 0;
  pts.forEach((p, i) => {
    const q = pts[(i + 1) % pts.length];
    s += p[0] * q[1] - q[0] * p[1];
  });
  return Math.abs(s) / 2;
}

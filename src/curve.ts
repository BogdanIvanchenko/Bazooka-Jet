/** A point on the ground: x, z. */
export type Pt = [number, number];

const dist = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** Drops points that are less than `eps` away from the line through the others (Douglas–Peucker). */
export function simplify(pts: Pt[], eps: number): Pt[] {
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

/** Points along a line of points, `step` apart; the last one is always the end. */
function spread(pts: Pt[], step: number): Pt[] {
  const out: Pt[] = [pts[0]];
  let left = step;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i], len = dist(a, b);
    let at = left;
    for (; at < len; at += step) out.push([a[0] + ((b[0] - a[0]) * at) / len, a[1] + ((b[1] - a[1]) * at) / len]);
    left = at - len;
  }
  const end = pts[pts.length - 1];
  if (dist(out[out.length - 1], end) > step * 0.3 || out.length === 1) out.push(end);
  else out[out.length - 1] = end;
  return out;
}

/** Averages r values each way. Towards the ends it looks less far, so the ends stay. */
export function even(v: number[], r: number): number[] {
  const sums = [0];
  for (const x of v) sums.push(sums[sums.length - 1] + x);
  return v.map((_, i) => {
    const k = Math.min(r, i, v.length - 1 - i);
    return (sums[i + k + 1] - sums[i - k]) / (2 * k + 1);
  });
}

/** The few points a hand-drawn line needs to be drawn as a smooth curve, without its jitter. */
export function curvePoints(raw: Pt[], most: number, eps = 0.3): Pt[] {
  const pts = spread(raw, 0.2);
  let xs = pts.map((p) => p[0]), zs = pts.map((p) => p[1]);
  for (let k = 0; k < 3; k++) {
    xs = even(xs, 4);
    zs = even(zs, 4);
  }
  const smooth = xs.map((x, i): Pt => [x, zs[i]]);
  let out = simplify(smooth, eps);
  while (out.length > Math.max(2, most)) out = simplify(smooth, (eps *= 1.5));
  return out;
}

/**
 * Even steps along the curve through the points: cubic Bézier curves whose handles are chosen so that
 * they run into each other without a corner.
 */
export function sampleCurve(points: Pt[], step: number): Pt[] {
  if (points.length < 2) return points.slice();
  return spread(bends(points, step), step);
}

/** The same for a closed curve; the first point isn't repeated at the end. */
export function loopCurve(points: Pt[], step: number): Pt[] {
  const n = points.length;
  if (n < 3) return points.slice();
  const at = (i: number) => points[((i % n) + n) % n], all = Array.from({ length: n + 5 }, (_, i) => at(i - 2));
  return spread(bends(all, step, 2, n + 2), step).slice(0, -1);
}

/** Many points on the curve, from point number `from` to number `to`. */
function bends(points: Pt[], step: number, from = 0, to = points.length - 1): Pt[] {
  const n = points.length, len = points.map((p, i) => (i ? Math.max(1e-6, dist(points[i - 1], p)) : 0));
  const way = points.map((_, i): Pt => {
    const slope = (k: number): Pt => [(points[k][0] - points[k - 1][0]) / len[k], (points[k][1] - points[k - 1][1]) / len[k]];
    if (i === 0 || i === n - 1) {
      const s = slope(i || 1);
      return s;
    }
    const a = slope(i), b = slope(i + 1), q = len[i] + len[i + 1];
    return [(a[0] * len[i + 1] + b[0] * len[i]) / q, (a[1] * len[i + 1] + b[1] * len[i]) / q];
  });
  const fine: Pt[] = [points[from]];
  for (let i = from + 1; i <= to; i++) {
    const a = points[i - 1], b = points[i], L = len[i] / 3, m = Math.max(2, Math.ceil(len[i] / Math.min(0.1, step / 2)));
    const c: Pt = [a[0] + way[i - 1][0] * L, a[1] + way[i - 1][1] * L], d: Pt = [b[0] - way[i][0] * L, b[1] - way[i][1] * L];
    for (let k = 1; k <= m; k++) {
      const t = k / m, u = 1 - t, p = u * u * u, q = 3 * u * u * t, r = 3 * u * t * t, s = t * t * t;
      fine.push([a[0] * p + c[0] * q + d[0] * r + b[0] * s, a[1] * p + c[1] * q + d[1] * r + b[1] * s]);
    }
  }
  return fine;
}

/** Distance from a point to a line of points, and the number of the nearest one. */
export function toLine(pts: Pt[], x: number, z: number): [dist: number, at: number] {
  let best = Infinity, at = 0;
  pts.forEach((p, i) => {
    const d = Math.hypot(p[0] - x, p[1] - z);
    if (d < best) {
      best = d;
      at = i;
    }
  });
  return [best, at];
}

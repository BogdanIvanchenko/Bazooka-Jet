import { bends, loopCurve, simplify, type Pt } from './curve';

/** What an area of grass or rocks is made of: closed curves (one inside of another is a hole), brush strokes and what was erased. */
interface Parts {
  loops: Pt[][]; // points of closed curves
  strokes: Pt[][]; // sampled densely
  r: number; // of the strokes
  cuts: [x: number, z: number, r: number][];
  exact?: boolean; // the curves stay close to what was painted, with more points if need be
}

/** Is a point inside? `curves` are sampled loops. */
export function inside(curves: Pt[][], x: number, z: number): boolean {
  let odd = false;
  for (const c of curves)
    for (let i = 0, k = c.length - 1; i < c.length; k = i++) {
      const a = c[i], b = c[k];
      if (a[1] > z !== b[1] > z && x < a[0] + ((z - a[1]) / (b[1] - a[1])) * (b[0] - a[0])) odd = !odd;
    }
  return odd;
}

/** Distance from (x, z) to the line a–b. */
export function toSegment(a: Pt, b: Pt, x: number, z: number): number {
  const dx = b[0] - a[0], dz = b[1] - a[1], len = dx * dx + dz * dz, t = len ? Math.min(1, Math.max(0, ((x - a[0]) * dx + (z - a[1]) * dz) / len)) : 0;
  return Math.hypot(x - a[0] - dx * t, z - a[1] - dz * t);
}

/**
 * The outline of all parts together, as closed curves through few points. Points of the old curves
 * stay where they are, as long as they are still on the outline.
 */
export function outline({ loops, strokes, r, cuts, exact }: Parts): Pt[][] {
  const fine = Math.min(r, ...cuts.map((c) => c[2])), old = loops.map((l) => loopCurve(l, 0.1));
  const reach = (pts: Pt[], k: number) => pts.flatMap(([x, z]) => [[x - k, z - k], [x + k, z + k]]);
  const all = [...old.flatMap((c) => reach(c, 0)), ...strokes.flatMap((s) => reach(s, r))];
  if (!all.length) return [];
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (const [x, z] of all) {
    x0 = Math.min(x0, x);
    x1 = Math.max(x1, x);
    z0 = Math.min(z0, z);
    z1 = Math.max(z1, z);
  }
  // how far inside (above 0) or outside every point of a grid is, up to B
  const g = Math.max(Math.min(0.15, Math.max(0.06, fine / 4)), Math.sqrt(((x1 - x0) * (z1 - z0)) / 1e6)), B = 3 * g;
  x0 -= B;
  z0 -= B;
  const w = Math.ceil((x1 + B - x0) / g) + 1, d = Math.ceil((z1 + B - z0) / g) + 1, f = new Float32Array(w * d).fill(-B);
  const around = (a: Pt, b: Pt, k: number, each: (i: number, x: number, z: number) => void) => {
    const lo = (v: number, from: number) => Math.max(0, Math.ceil((v - k - from) / g)), hi = (v: number, from: number, n: number) => Math.min(n - 1, Math.floor((v + k - from) / g));
    for (let j = lo(Math.min(a[1], b[1]), z0); j <= hi(Math.max(a[1], b[1]), z0, d); j++)
      for (let i = lo(Math.min(a[0], b[0]), x0); i <= hi(Math.max(a[0], b[0]), x0, w); i++) each(i + w * j, x0 + i * g, z0 + j * g);
  };
  if (old.length) {
    for (let j = 0; j < d; j++) {
      const z = z0 + j * g, cross: number[] = [];
      for (const c of old) for (let i = 0, k = c.length - 1; i < c.length; k = i++) if (c[i][1] > z !== c[k][1] > z) cross.push(c[i][0] + ((z - c[i][1]) / (c[k][1] - c[i][1])) * (c[k][0] - c[i][0]));
      cross.sort((a, b) => a - b);
      for (let q = 0; q + 1 < cross.length; q += 2) for (let i = Math.ceil((cross[q] - x0) / g); i <= Math.floor((cross[q + 1] - x0) / g); i++) f[i + w * j] = B;
    }
    for (const c of old) for (let i = 0, k = c.length - 1; i < c.length; k = i++) around(c[i], c[k], B, (o, x, z) => {
      const away = toSegment(c[i], c[k], x, z);
      if (away < Math.abs(f[o])) f[o] = f[o] > 0 ? Math.max(away, 1e-6) : -away;
    });
  }
  for (const s of strokes) s.forEach((b, i) => {
    const a = s[Math.max(0, i - 1)];
    around(a, b, r + B, (o, x, z) => (f[o] = Math.max(f[o], Math.min(B, r - toSegment(a, b, x, z)))));
  });
  for (const [x, z, k] of cuts) around([x, z], [x, z], k + B, (o, px, pz) => (f[o] = Math.min(f[o], Math.max(-B, Math.hypot(px - x, pz - z) - k))));

  // the line where it is 0: from every edge of the grid that it crosses to the next one
  const next = new Map<number, number>(), at = new Map<number, Pt>();
  for (let j = 0; j < d - 1; j++)
    for (let i = 0; i < w - 1; i++) {
      const o = i + w * j, corners = [o, o + 1, o + 1 + w, o + w], into = corners.map((c) => f[c] > 0);
      if (into[0] === into[1] && into[1] === into[2] && into[2] === into[3]) continue;
      const edges = [2 * o, 2 * (o + 1) + 1, 2 * (o + w), 2 * o + 1];
      for (let e = 0; e < 4; e++) {
        const a = corners[e], b = corners[(e + 1) % 4];
        if (into[e] === into[(e + 1) % 4]) continue;
        if (!at.has(edges[e])) {
          const t = f[a] / (f[a] - f[b]), p = (c: number): Pt => [x0 + (c % w) * g, z0 + Math.floor(c / w) * g], [ax, az] = p(a), [bx, bz] = p(b);
          at.set(edges[e], [ax + (bx - ax) * t, az + (bz - az) * t]);
        }
        if (!into[e]) continue;
        let back = e;
        do back = (back + 3) % 4;
        while (into[back] === into[(back + 1) % 4]);
        next.set(edges[e], edges[back]);
      }
    }
  const out: Pt[][] = [], eps = Math.min(0.5, Math.max(0.06, fine * 0.3));
  while (next.size) {
    const line: Pt[] = [];
    for (let e = next.keys().next().value; e !== undefined; ) {
      line.push(at.get(e)!);
      const to = next.get(e);
      next.delete(e);
      e = to !== undefined && next.has(to) ? to : undefined;
    }
    const area = line.reduce((s, p, i) => s + p[0] * line[(i + 1) % line.length][1] - p[1] * line[(i + 1) % line.length][0], 0) / 2;
    if (line.length > 5 && Math.abs(area) > 0.08) {
      const loop = few(line, loops, old, g, eps);
      out.push(exact ? closer(line, loop, Math.max(0.1, g)) : loop);
    }
  }
  return out;
}

/** Few points of a closed line, among them those of the old curves that it still goes through. */
function few(line: Pt[], loops: Pt[][], old: Pt[][], g: number, eps: number): Pt[] {
  const n = line.length, near = 0.7 * g, away = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const kept: { i: number; p: Pt; loop: number; node: number }[] = [];
  loops.forEach((l, loop) => l.forEach((p, node) => {
    let i = 0;
    for (let k = 1; k < n; k++) if (away(line[k], p) < away(line[i], p)) i = k;
    if (away(line[i], p) < near && !kept.some((q) => q.i === i)) kept.push({ i, p, loop, node });
  }));
  if (!kept.length) kept.push({ i: 0, p: line[0], loop: -1, node: 0 });
  kept.sort((a, b) => a.i - b.i);
  const same = line.map((p) => old.some((c) => c.some((q) => Math.abs(q[0] - p[0]) < g && away(q, p) < near + 0.05)));
  for (let e = eps; ; e *= 1.5) {
    const out: Pt[] = [];
    kept.forEach((a, k) => {
      const b = kept[(k + 1) % kept.length], run: Pt[] = [a.p], size = a.loop < 0 ? 0 : loops[a.loop].length, step = Math.abs(a.node - b.node);
      let untouched = a !== b && a.loop === b.loop && (step === 1 || step === size - 1);
      for (let i = (a.i + 1) % n; i !== b.i; i = (i + 1) % n) {
        run.push(line[i]);
        untouched &&= same[i];
      }
      run.push(b.p);
      out.push(...(untouched ? [a.p] : simplify(run, e).slice(0, -1)));
    });
    if (out.length < 3) return [0, 1, 2, 3].map((k) => line[Math.floor((k * n) / 4)]);
    if (out.length <= Math.max(150, kept.length)) return out;
  }
}

/** Adds points to a loop where its curve is more than `most` metres away from the line it was made of. */
function closer(line: Pt[], loop: Pt[], most: number): Pt[] {
  const n = line.length, away = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  let out = loop.map((p) => {
    let i = 0;
    for (let k = 1; k < n; k++) if (away(line[k], p) < away(line[i], p)) i = k;
    return { p, i };
  });
  for (let round = 0; round < 10 && out.length < 150; round++) {
    const more: { after: number; i: number; off: number }[] = [], m = out.length, at = (k: number) => out[(k + m) % m];
    for (let k = 0; k < m; k++) {
      const a = at(k), b = at(k + 1), run = (b.i - a.i + n) % n, curve = bends([at(k - 1).p, a.p, b.p, at(k + 2).p], 0.4, 1, 2), step = Math.max(1, Math.floor(run / 40));
      const worst = { after: k, i: -1, off: most };
      for (let q = step; q < run; q += step) {
        const i = (a.i + q) % n, [x, z] = line[i];
        if (away(line[i], a.p) < 0.25 || away(line[i], b.p) < 0.25) continue;
        let off = Infinity;
        for (let c = 1; c < curve.length; c++) off = Math.min(off, toSegment(curve[c - 1], curve[c], x, z));
        if (off > worst.off) Object.assign(worst, { i, off });
      }
      if (worst.i >= 0) more.push(worst);
    }
    if (!more.length) break;
    const add = new Map(more.sort((a, b) => b.off - a.off).slice(0, 150 - m).map((q) => [q.after, q.i]));
    out = out.flatMap((q, k) => (add.has(k) ? [q, { p: line[add.get(k)!], i: add.get(k)! }] : [q]));
  }
  return out.map((q) => q.p);
}

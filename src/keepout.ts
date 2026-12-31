import type { Pt } from './curve';
import { patchEdges, settlePatch, strokeCurve, type PatchDef } from './scatter';
import type { Mask, Terrain } from './terrain';

/** What of the painted things players can't enter. */
export const barsOf = (all: PatchDef[]) => all.filter((p) => p.kind === 'bar');

type Rows = Map<number, [Pt, Pt][]>; // the edges that go through each metre from north to south

/** Zones that players can't walk, jump, climb or be thrown into, at any height. */
export class KeepOut {
  private readonly zones: { rows: Rows; x0: number; x1: number }[] = [];

  constructor(patches: PatchDef[]) {
    for (const bar of barsOf(patches)) {
      const p = bar.strokes.length || bar.cuts.length ? structuredClone(bar) : bar;
      settlePatch(p);
      const rows: Rows = new Map(), edges = patchEdges(p);
      let x0 = Infinity, x1 = -Infinity;
      for (const c of edges) c.forEach((b, i) => {
        const a = c[(i || c.length) - 1];
        x0 = Math.min(x0, b[0]);
        x1 = Math.max(x1, b[0]);
        for (let k = Math.floor(Math.min(a[1], b[1])); k <= Math.floor(Math.max(a[1], b[1])); k++) {
          const row = rows.get(k);
          if (row) row.push([a, b]);
          else rows.set(k, [[a, b]]);
        }
      });
      if (rows.size) this.zones.push({ rows, x0, x1 });
    }
  }

  get empty() {
    return !this.zones.length;
  }

  at(x: number, z: number): boolean {
    return this.zones.some(({ rows, x0, x1 }) => {
      if (x < x0 || x > x1) return false;
      let odd = false;
      for (const [a, b] of rows.get(Math.floor(z)) ?? []) if (a[1] > z !== b[1] > z && x < a[0] + ((z - a[1]) / (b[1] - a[1])) * (b[0] - a[0])) odd = !odd;
      return odd;
    });
  }
}

/** The cells of the ground they cover, for the editor: also while one is being painted. */
export function barMask(t: Terrain, patches: PatchDef[]): Mask {
  const { n, cell, half } = t, f = new Float32Array(n * n);
  const mid = (i: number) => (i + 0.5) * cell - half, low = (v: number) => Math.max(0, Math.ceil((v + half) / cell - 0.5)), high = (v: number) => Math.min(n - 1, Math.floor((v + half) / cell - 0.5));
  for (const p of barsOf(patches)) {
    const on = new Set<number>();
    const dab = (x: number, z: number, r: number, put: boolean) => {
      for (let k = low(z - r); k <= high(z + r); k++) for (let i = low(x - r); i <= high(x + r); i++) {
        if (Math.hypot(mid(i) - x, mid(k) - z) > r) continue;
        if (put) on.add(i + n * k);
        else on.delete(i + n * k);
      }
    };
    const cross = new Map<number, number[]>();
    for (const c of patchEdges(p)) c.forEach((b, i) => {
      const a = c[(i || c.length) - 1];
      for (let k = low(Math.min(a[1], b[1])); k <= high(Math.max(a[1], b[1])); k++) {
        const z = mid(k);
        if (a[1] > z === b[1] > z) continue;
        const x = a[0] + ((z - a[1]) / (b[1] - a[1])) * (b[0] - a[0]), row = cross.get(k);
        if (row) row.push(x);
        else cross.set(k, [x]);
      }
    });
    for (const [k, xs] of cross) {
      xs.sort((a, b) => a - b);
      for (let q = 0; q + 1 < xs.length; q += 2) for (let i = low(xs[q]); i <= high(xs[q + 1]); i++) on.add(i + n * k);
    }
    for (const s of p.strokes) for (const [x, z] of strokeCurve(p, s)) dab(x, z, p.r, true);
    for (const [x, z, r] of p.cuts) dab(x, z, r, false);
    for (const i of on) f[i] = 1;
  }
  return { x0: 0, z0: 0, w: n, d: n, f };
}

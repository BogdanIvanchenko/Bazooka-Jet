import { bridgeAt, type BridgeDef } from './bridges';
import { addGap, fillGap, type Gaps } from './caves';
import { layGround, type GroundDef } from './ground';
import { layPaths, type PathDef } from './paths';
import { CORNER, GROUND_MAX, GROUND_MIN, Sculpt } from './sculpt';

/**
 * Paths and bridges can become part of the sculpted ground. What is under a baked bridge is kept as
 * `air`: gaps in the columns of the sculpting. Where something was baked, the bumps of the
 * ground's material are left out (`calm`, 0–1), as they were on the path or bridge.
 */
const N = Sculpt.ARENA * Sculpt.RES;
const FIRST = CORNER * Sculpt.RES; // files count columns from there, see CORNER
const KEEP = 4;
const COARSE = 64;

/** Gaps as stored in a level: base64 of int16: column (two numbers), how many gaps, their heights in millimetres,
 * or in units of 5 mm where one is too high for that (then the number of gaps is COARSE more). */
export function encodeAir(air: Map<number, Gaps>): string {
  const v: number[] = [];
  for (const [i, g] of [...air].sort((a, b) => a[0] - b[0])) {
    const q: number[] = [];
    for (let k = 0; k < g.length; k += 2) {
      const lo = Math.round(g[k] * 1000), hi = Math.round(g[k + 1] * 1000);
      if (hi - lo < 20) continue; // as good as closed
      if (q.length && lo - q[q.length - 1] < 20) q[q.length - 1] = hi;
      else q.push(lo, hi);
    }
    const high = q.length > 0 && q[q.length - 1] > 32767;
    if (q.length) v.push((i % N) - FIRST, Math.floor(i / N) - FIRST, q.length / 2 + (high ? COARSE : 0), ...(high ? q.map((y) => Math.round(y / 5)) : q));
  }
  let s = '';
  for (const q of v) s += String.fromCharCode(q & 255, (q >> 8) & 255);
  return btoa(s);
}

const known = new Map<string, Map<number, Gaps>>();
/** Throws if it is damaged. Don't change what it returns. */
export function decodeAir(s: string): Map<number, Gaps> {
  let out = known.get(s);
  if (out) return out;
  const bytes = atob(s), at = (k: number) => ((bytes.charCodeAt(2 * k) | (bytes.charCodeAt(2 * k + 1) << 8)) << 16) >> 16, m = bytes.length / 2;
  out = new Map();
  for (let k = 0; k < m; ) {
    const x = at(k) + FIRST, z = at(k + 1) + FIRST, high = at(k + 2) >= COARSE, n = at(k + 2) - (high ? COARSE : 0), g: Gaps = [];
    if (!(x >= 0 && z >= 0 && x < N && z < N && n > 0 && n < 20 && k + 3 + 2 * n <= m)) throw new Error('terrain.air is damaged');
    for (let j = 0; j < 2 * n; j++) {
      const y = at(k + 3 + j) / (high ? 200 : 1000);
      if (y < 2 * GROUND_MIN || y > GROUND_MAX || (j && y <= g[j - 1])) throw new Error('terrain.air is damaged');
      g.push(y);
    }
    out.set(x + N * z, g);
    k += 3 + 2 * n;
  }
  if (known.size >= KEEP) known.delete(known.keys().next().value!);
  known.set(s, out);
  return out;
}

const calms = new WeakMap<object, Sculpt>();
export function decodeCalm(def: Record<string, string>): Sculpt {
  let s = calms.get(def);
  if (!s) calms.set(def, (s = Sculpt.decode(def)));
  return s;
}

/** The ground that things are baked into. `area` is what the ground areas give, see Terrain.areaHeights(). */
export interface Bakeable {
  area: Float32Array;
  sculpt: Sculpt;
  calm?: Record<string, string>;
  air?: string;
  ground: GroundDef | null;
}

const limit = (y: number) => Math.min(GROUND_MAX, Math.max(GROUND_MIN, y));

/** Makes paths or bridges part of the sculpting. Returns the new `calm` and `air`. */
export function bake(g: Bakeable, paths: PathDef[], bridges: BridgeDef[]): { calm: Record<string, string>; air: string } {
  const half = Sculpt.ARENA / 2, res = Sculpt.RES, { sculpt } = g, calm = g.calm ? Sculpt.decode(g.calm) : new Sculpt();
  const rise = g.ground ? layGround(g.ground, half, res, N).rise : null;
  const bumps = (i: number) => (rise ? rise[i] * (1 - calm.get(i)) : 0);
  const h = g.area.map((a, i) => limit(limit(a + sculpt.get(i)) + bumps(i)));
  const air = new Map([...decodeAir(g.air ?? '')].map(([i, q]) => [i, q.slice()]));
  const top = new Map<number, number>(); // columns with a new surface, and how much of it is new
  for (const m of layPaths(paths, h, air, half, res, N, limit))
    m.f.forEach((f, o) => {
      const i = m.x0 + (o % m.w) + N * (m.z0 + Math.floor(o / m.w));
      if (f) top.set(i, Math.max(f, top.get(i) ?? 0));
    });
  const index = (v: number) => Math.min(N - 1, Math.max(0, Math.floor((v + half) * res)));
  for (const d of bridges) {
    const r = d.w * 1.6;
    for (let iz = index(Math.min(d.a[2], d.b[2]) - r); iz <= index(Math.max(d.a[2], d.b[2]) + r); iz++)
      for (let ix = index(Math.min(d.a[0], d.b[0]) - r); ix <= index(Math.max(d.a[0], d.b[0]) + r); ix++) {
        const at = bridgeAt(d, (ix + 0.5) / res - half, (iz + 0.5) / res - half);
        if (!at) continue;
        const i = ix + N * iz, hi = limit(at[1]), lo = Math.min(limit(at[0]), hi - (at[1] - at[0] > d.t / 2 ? 2 : 1) / res);
        let q = air.get(i) ?? [];
        if (hi > h[i]) {
          if (lo > h[i]) addGap(q, h[i], lo);
          h[i] = hi;
          top.set(i, 1);
        }
        q = fillGap(q, lo, hi);
        if (q.length) air.set(i, q);
        else air.delete(i);
      }
  }
  for (const [i, f] of top) {
    calm.set(i, Math.max(calm.get(i), f));
    sculpt.set(i, h[i] - bumps(i) - g.area[i]);
  }
  sculpt.settle();
  calm.settle();
  return { calm: calm.encode(), air: encodeAir(air) };
}

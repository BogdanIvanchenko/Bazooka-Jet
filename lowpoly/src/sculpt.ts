/** Lowest and highest the ground can get, metres. */
export const GROUND_MIN = -10, GROUND_MAX = 36;

export type BrushMode = 'raise' | 'lower' | 'smooth' | 'flat';
export interface Brush {
  mode: BrushMode;
  radius: number;
  softness: number; // 0 = same strength up to the edge, 1 = fades from the middle
}
/** What a stroke of the flat brush has to know: the ground before it, and how strongly it was touched where. */
export interface FlatStroke {
  from: Float32Array;
  most: Float32Array;
  plate?: number; // a flat circle: its height now. It cuts off what is above, or fills up a pit
  up?: boolean; // it started in a pit
}
/** Sculpted heights as stored in a level: tile "x,z" → base64 of 16×16 heights in millimetres (int16, or int24 where one doesn't fit). */
export type SculptDef = Record<string, string>;

const STEP = 0.25; // metres between samples, whatever the voxel size
const HALF = 152; // covers the largest arena
const N = (2 * HALF) / STEP;
const TILE = 16;
const TILES = N / TILE;
/** Levels were 80 m wide at most, and files still count from the corner of that. How far it is from the corner here, metres. */
export const CORNER = HALF - 40;
const FIRST = CORNER / STEP / TILE; // the same in tiles
const LIMIT = GROUND_MAX - GROUND_MIN;
let versions = 0;

const smooth = (t: number) => t * t * (3 - 2 * t);
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Strength of a brush (0–1) at a distance from its middle. */
export function brushWeight(b: Brush, dist: number): number {
  const d = dist / b.radius;
  if (d >= 1) return 0;
  return d <= 1 - b.softness ? 1 : smooth((1 - d) / b.softness);
}

/** Hand-sculpted heights, added on top of the ground areas. */
export class Sculpt {
  /** The grid `area` heights must be given on: a terrain with this arena size and resolution. */
  static readonly ARENA = 2 * HALF;
  static readonly RES = 1 / STEP;

  private readonly v = new Float32Array(N * N);
  empty = true;
  /** What changed since takeTouched(): x from–to, z from–to in metres. Null if that is unknown. */
  private touched: number[] | null = null;
  private stroke: number[] | null = null; // the same since settle()
  /** Changes with every edit and is unique to this object. */
  version = ++versions;

  static decode(def: SculptDef): Sculpt {
    const s = new Sculpt();
    for (const [key, data] of Object.entries(def)) {
      const m = /^(-?\d{1,2}),(-?\d{1,2})$/.exec(key);
      const tx = Number(m?.[1]) + FIRST, tz = Number(m?.[2]) + FIRST;
      if (!m || tx < 0 || tz < 0 || tx >= TILES || tz >= TILES) throw new Error(`terrain.sculpt has an unknown tile “${key.slice(0, 20)}”`);
      let bytes = '';
      try {
        bytes = atob(data);
      } catch {
        // reported below
      }
      const wide = bytes.length === TILE * TILE * 3;
      if (!wide && bytes.length !== TILE * TILE * 2) throw new Error(`terrain.sculpt tile ${key} is damaged`);
      for (let i = 0; i < TILE * TILE; i++) {
        const mm = wide ? ((bytes.charCodeAt(3 * i) | (bytes.charCodeAt(3 * i + 1) << 8) | (bytes.charCodeAt(3 * i + 2) << 16)) << 8) >> 8 : ((bytes.charCodeAt(2 * i) | (bytes.charCodeAt(2 * i + 1) << 8)) << 16) >> 16;
        s.v[tx * TILE + (i % TILE) + N * (tz * TILE + Math.floor(i / TILE))] = clamp(mm / 1000, -LIMIT, LIMIT);
      }
      s.empty = false;
    }
    return s;
  }

  encode(): SculptDef {
    const out: SculptDef = {};
    if (this.empty) return out;
    for (let tz = 0; tz < TILES; tz++)
      for (let tx = 0; tx < TILES; tx++) {
        let bytes = '', more = '', used = false, wide = false;
        for (let i = 0; i < TILE * TILE; i++) {
          const mm = Math.round(this.v[tx * TILE + (i % TILE) + N * (tz * TILE + Math.floor(i / TILE))] * 1000);
          if (mm) used = true;
          if (mm > 32767 || mm < -32768) wide = true;
          bytes += String.fromCharCode(mm & 255, (mm >> 8) & 255);
          more += String.fromCharCode(mm & 255, (mm >> 8) & 255, (mm >> 16) & 255);
        }
        if (used) out[`${tx - FIRST},${tz - FIRST}`] = btoa(wide ? more : bytes);
      }
    return out;
  }

  /** One sample, and changing it; call settle() afterwards. */
  get(i: number): number {
    return this.v[i];
  }
  set(i: number, v: number) {
    this.v[i] = v;
  }

  takeTouched(): number[] | null {
    const t = this.touched;
    this.touched = null;
    return t;
  }
  private touch(r: number[]) {
    const add = (a: number[] | null) => (a ? [Math.min(a[0], r[0]), Math.max(a[1], r[1]), Math.min(a[2], r[2]), Math.max(a[3], r[3])] : r);
    this.touched = add(this.touched);
    this.stroke = add(this.stroke);
  }

  /** The sample nearest to a point. */
  static near(x: number, z: number): number {
    const at = (v: number) => clamp(Math.floor((v + HALF) / STEP), 0, N - 1);
    return at(x) + N * at(z);
  }

  /** Rounds to what gets stored, so the ground on screen is exactly the saved one. */
  settle() {
    let empty = true;
    for (let i = 0; i < this.v.length; i++) {
      if (!this.v[i]) continue;
      this.v[i] = Math.round(this.v[i] * 1000) / 1000;
      if (this.v[i]) empty = false;
    }
    this.empty = empty;
    this.touched = this.stroke; // rounding changes all of it a little
    this.stroke = null;
    this.version = ++versions;
  }

  /** Sculpted height at a point, interpolated between samples. */
  at(x: number, z: number): number {
    const u = clamp((x + HALF) / STEP - 0.5, 0, N - 1.001), w = clamp((z + HALF) / STEP - 0.5, 0, N - 1.001);
    const i = Math.floor(u), k = Math.floor(w), a = u - i, b = w - k, o = i + N * k, v = this.v;
    return (v[o] * (1 - a) + v[o + 1] * a) * (1 - b) + (v[o + N] * (1 - a) + v[o + N + 1] * a) * b;
  }

  /** Whether the sculpting takes the ground around a point to height 0; `area` as for apply(). */
  flatAt(x: number, z: number, area: Float32Array): boolean {
    const i = Math.floor(clamp((x + HALF) / STEP - 0.5, 0, N - 1.001)), o = i + N * Math.floor(clamp((z + HALF) / STEP - 0.5, 0, N - 1.001)), v = this.v;
    const flat = (q: number) => Math.abs(area[q] + v[q]) < 0.002; // stored in millimetres
    return !!(v[o] || v[o + 1] || v[o + N] || v[o + N + 1]) && flat(o) && flat(o + 1) && flat(o + N) && flat(o + N + 1);
  }

  startFlat(area: Float32Array): FlatStroke {
    return { from: area.map((h, i) => h + this.v[i]), most: new Float32Array(N * N) };
  }

  /**
   * One dab of the brush at (x, z). `amount` is metres for raise, lower and flat, and 0–1 for
   * smooth. `area` holds the heights the ground areas give, because smoothing and the
   * height limits are about the ground as a whole. `half` is half the arena size. Flat takes the
   * ground to height 0, from above and below. Where the brush is weaker it stops on the way, so
   * soft edges become a slope however long the stroke lasts. With a plate, that is what goes to height 0,
   * and the ground under it is level all the time. `takes` can leave samples out.
   */
  apply(b: Brush, x: number, z: number, amount: number, area: Float32Array, half: number, stroke?: FlatStroke, takes?: (i: number, h: number) => boolean) {
    const lo = Math.max(0, Math.floor((HALF - half) / STEP) - 1), hi = N - 1 - lo; // the arena and a sample around it
    const first = (c: number) => Math.max(lo, Math.floor((c - b.radius + HALF) / STEP));
    const last = (c: number) => Math.min(hi, Math.ceil((c + b.radius + HALF) / STEP));
    const x0 = first(x), x1 = last(x), z0 = first(z), z1 = last(z);
    if (x1 < x0 || z1 < z0) return;
    const edge = b.radius + 2 * STEP; // heights between samples change as well
    this.touch([x - edge, x + edge, z - edge, z + edge]);
    const goal = b.mode === 'smooth' ? this.blurred(x0, x1, z0, z1, Math.max(1, Math.round(b.radius)), area, lo, hi, takes) : null;
    const step = b.mode === 'lower' ? -amount : amount;
    for (let k = z0; k <= z1; k++)
      for (let i = x0; i <= x1; i++) {
        const w = brushWeight(b, Math.hypot((i + 0.5) * STEP - HALF - x, (k + 0.5) * STEP - HALF - z));
        if (!w) continue;
        const o = i + N * k, now = area[o] + this.v[o];
        if (takes && !takes(o, now)) continue;
        if (stroke) {
          const most = (stroke.most[o] = Math.max(stroke.most[o], w)), from = stroke.from[o], { plate } = stroke;
          const goal = !plate ? 0 : stroke.up ? Math.max(from, plate) : Math.min(from, plate), to = from + (goal - from) * most;
          const most1 = plate === undefined ? amount : 4 * amount; // the ground has to catch up with a plate
          this.v[o] = now + clamp(to - now, -most1, most1) - area[o];
          continue;
        }
        const next = goal ? now + (goal[i - x0 + (x1 - x0 + 1) * (k - z0)] - now) * amount * w : now + step * w;
        this.v[o] = clamp(next, GROUND_MIN, GROUND_MAX) - area[o];
      }
    this.empty = false;
    this.version = ++versions;
  }

  /** Whole-ground heights of a rectangle of samples, averaged over r samples each way (twice). */
  private blurred(x0: number, x1: number, z0: number, z1: number, r: number, area: Float32Array, lo: number, hi: number, takes?: (i: number, h: number) => boolean): Float32Array {
    const px = Math.max(lo, x0 - 2 * r), pz = Math.max(lo, z0 - 2 * r);
    const w = Math.min(hi, x1 + 2 * r) - px + 1, d = Math.min(hi, z1 + 2 * r) - pz + 1;
    const f = new Float32Array(w * d), part = takes ? new Float32Array(w * d) : null; // how much of each value is known
    for (let k = 0; k < d; k++) for (let i = 0; i < w; i++) {
      const o = px + i + N * (pz + k), h = area[o] + this.v[o], use = !takes || takes(o, h);
      if (use) f[i + w * k] = h;
      if (use && part) part[i + w * k] = 1;
    }
    this.average(f, w, d, r);
    if (part) {
      this.average(part, w, d, r);
      for (let i = 0; i < f.length; i++) f[i] /= part[i] || 1;
    }
    const out = new Float32Array((x1 - x0 + 1) * (z1 - z0 + 1));
    let o = 0;
    for (let k = z0; k <= z1; k++) for (let i = x0; i <= x1; i++) out[o++] = f[i - px + w * (k - pz)];
    return out;
  }

  private average(f: Float32Array, w: number, d: number, r: number) {
    const sums = new Float64Array(Math.max(w, d) + 1);
    const run = (start: number, step: number, n: number) => {
      for (let i = 0; i < n; i++) sums[i + 1] = sums[i] + f[start + i * step];
      for (let i = 0; i < n; i++) {
        const a = Math.max(0, i - r), b = Math.min(n, i + r + 1);
        f[start + i * step] = (sums[b] - sums[a]) / (b - a);
      }
    };
    for (let pass = 0; pass < 2; pass++) {
      for (let k = 0; k < d; k++) run(k * w, 1, w);
      for (let i = 0; i < w; i++) run(i, w, d);
    }
  }
}

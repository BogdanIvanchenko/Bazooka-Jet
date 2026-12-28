import * as THREE from 'three';
import { FULL, rgbOf, tone, type Model } from './model';
import { hash3 } from './voxel';

/** Models that players build themselves: simple shapes that are joined, cut and repeated, and then turned into voxels. */
export const PART_KINDS = ['box', 'sphere', 'cylinder', 'cone', 'capsule', 'ring', 'wedge'] as const;
export type PartKind = (typeof PART_KINDS)[number];
export const PART_NAMES: Record<PartKind, string> = { box: 'Box', sphere: 'Sphere', cylinder: 'Cylinder', cone: 'Cone', capsule: 'Capsule', ring: 'Ring', wedge: 'Wedge' };

/** What a part does with all that comes before it in the list. */
export const PART_OPS = ['add', 'cut', 'keep', 'paint'] as const;
export type PartOp = (typeof PART_OPS)[number];

export interface PartDef {
  kind: PartKind;
  name: string;
  op: PartOp;
  at: [number, number, number]; // its middle, metres; the model stands on y = 0
  turn: [number, number, number]; // degrees around x, y and z
  size: [number, number, number]; // width, height and depth, metres
  round: number; // radius of its edges, metres
  soft: number; // how far it melts into the others, metres
  wall: number; // 0 is solid, else it is hollow with walls this thick, metres
  top: number; // of a cone: how wide its top is, compared to its bottom
  count: [number, number, number]; // copies in a row along x, y and z, with itself
  gap: [number, number, number]; // from one copy to the next, metres
  mirror: [boolean, boolean]; // copied to the other side of the middle, along x and z
  color: string;
  off?: true; // left out for now
}

/** What happens to it when it is shot. */
export const CRAFT_BREAKS = ['bits', 'falls', 'explodes', 'never'] as const;
export type CraftBreaks = (typeof CRAFT_BREAKS)[number];

/** Never changed once it is in use: an edited one is a new object. */
export interface CraftDef {
  id: string; // stays the same when it is edited
  name: string;
  voxel: number; // metres
  grain: number; // 0–1, how much the brightness of the voxels differs
  breaks: CraftBreaks;
  hp: number;
  pass: boolean; // players go through it
  parts: PartDef[];
}
/** One that stands in a level. */
export interface CraftSpot {
  model: string;
  x: number;
  z: number;
  turn: number; // degrees
  up: number; // above the ground, or the floor of a house, metres
  y?: number;
}

export const CRAFT = {
  parts: 100, copies: 40, all: 400, // of one part, and of one part along all directions
  at: 15, size: [0.02, 20], round: 5, soft: 2, wall: 2, gap: 10, hp: [5, 5000],
  voxels: [0.02, 0.025, 0.04, 0.05, 0.0625, 0.08, 0.1, 0.125, 0.167],
  up: [-5, 30], models: 60, most: 200, cells: 1200000,
} as const;

export const newCraft = (name = 'New model'): CraftDef => ({ id: Math.random().toString(36).slice(2, 10).padEnd(8, '0'), name, voxel: 0.05, grain: 0.15, breaks: 'bits', hp: 75, pass: false, parts: [] });
/** Ten voxels large, so that it fits between them. */
export const newPartDef = (kind: PartKind, voxel = 0.05, color = '#9aa3ad'): PartDef => {
  const mm = (n: number) => Math.round(n * voxel * 1000) / 1000, size: PartDef['size'] = kind === 'ring' ? [mm(12), mm(4), mm(12)] : kind === 'capsule' ? [mm(6), mm(14), mm(6)] : [mm(10), mm(10), mm(10)];
  return {
  kind, name: PART_NAMES[kind], op: 'add', at: [0, size[1] / 2, 0], turn: [0, 0, 0], size, round: 0, soft: 0, wall: 0, top: 0,
  count: [1, 1, 1], gap: [mm(16), mm(16), mm(16)], mirror: [false, false], color,
  };
};

type Sdf = (x: number, y: number, z: number) => number;
const { max, min, abs, hypot, sqrt } = Math;

/** Roughly how far it is to an oval around the middle; exact for a circle. */
function oval(x: number, z: number, a: number, b: number): number {
  if (a === b) return sqrt(x * x + z * z) - a;
  const k = hypot(x / a, z / b), g = hypot(x / (a * a), z / (b * b));
  return g < 1e-9 ? -min(a, b) : (k * (k - 1)) / g;
}
/** Two distances that are at right angles, with an edge of radius r between them. */
const corner = (a: number, b: number, r: number) => min(max(a + r, b + r), 0) + hypot(max(a + r, 0), max(b + r, 0)) - r;

/** The largest radius that the edges of a part can have. */
export function roundest(p: Pick<PartDef, 'kind' | 'size'>): number {
  const [w, h, d] = p.size;
  if (p.kind === 'sphere' || p.kind === 'capsule' || p.kind === 'ring') return 0;
  if (p.kind === 'wedge') return min(w / 2, (h + d - hypot(h, d)) / 2) * 0.95;
  return min(w, h, d) / 2;
}

/** Distance to the surface of a part that isn't turned, from a place seen from its middle. Negative inside. */
export function partShape(p: PartDef, voxel = 0): Sdf {
  // nothing gets so thin that it falls between the voxels
  const w = max(p.size[0], voxel) / 2, h = max(p.size[1], voxel) / 2, d = max(p.size[2], voxel) / 2, r = min(p.round, roundest(p));
  const f = ((): Sdf => {
    switch (p.kind) {
      case 'box':
        return (x, y, z) => {
          const a = abs(x) - w + r, b = abs(y) - h + r, c = abs(z) - d + r;
          return min(max(a, b, c), 0) + hypot(max(a, 0), max(b, 0), max(c, 0)) - r;
        };
      case 'sphere':
        if (w === h && h === d) return (x, y, z) => hypot(x, y, z) - w;
        return (x, y, z) => {
          const k = hypot(x / w, y / h, z / d), g = hypot(x / (w * w), y / (h * h), z / (d * d));
          return g < 1e-9 ? -min(w, h, d) : (k * (k - 1)) / g;
        };
      case 'cylinder':
        return (x, y, z) => corner(oval(x, z, w, d), abs(y) - h, r);
      case 'cone': {
        const lean = 1 / hypot(1, (min(w, d) * (1 - p.top)) / (2 * h));
        return (x, y, z) => {
          const s = max(0.001, 1 + (p.top - 1) * min(1, max(0, (y + h) / (2 * h))));
          return corner(oval(x, z, w * s, d * s) * lean, abs(y) - h, r);
        };
      }
      case 'capsule': {
        const a = min(w, h), k = w / d, s = min(1, 1 / k), long = h - a; // pressed flat if it isn't round
        return (x, y, z) => (hypot(x, max(0, abs(y) - long), z * k) - w) * s;
      }
      case 'ring': {
        const t = min(h, w / 2, d / 2), k = w / d, s = min(1, 1 / k);
        return (x, y, z) => hypot((hypot(x, z * k) - (w - t)) * s, y) - t;
      }
      case 'wedge': { // from low in front to high at the back
        const long = hypot(h, d), ny = d / long, nz = h / long, inner = (2 * h + 2 * d - 2 * long) / 2, s = 1 - r / max(inner, 1e-6);
        // the middle of the circle inside the triangle: it shrinks towards that before it is rounded
        const oy = -h + inner, oz = -d + inner, A = [oy + (-h - oy) * s, oz + (-d - oz) * s], B = [oy + (-h - oy) * s, oz + (d - oz) * s], C = [oy + (h - oy) * s, oz + (-d - oz) * s];
        const side = (y: number, z: number, a: number[], b: number[]) => {
          const ey = b[0] - a[0], ez = b[1] - a[1], q = min(1, max(0, ((y - a[0]) * ey + (z - a[1]) * ez) / (ey * ey + ez * ez || 1)));
          return hypot(y - a[0] - ey * q, z - a[1] - ez * q);
        };
        return (x, y, z) => {
          const out = max(A[0] - y, A[1] - z, (y - B[0]) * ny + (z - B[1]) * nz), flat = out <= 0 ? out : min(side(y, z, A, B), side(y, z, B, C), side(y, z, C, A)), a = abs(x) - w + r;
          return min(max(flat, a), 0) + hypot(max(flat, 0), max(a, 0)) - r;
        };
      }
    }
  })();
  const t = max(p.wall, voxel);
  return p.wall > 0 ? (x, y, z) => {
    const q = f(x, y, z);
    return max(q, -q - t);
  } : f;
}

/** One copy of a part: `a` turns a place in the model, seen from `at`, into one seen from the part. */
export interface Copy {
  a: number[]; // 3 × 3, row by row
  at: [number, number, number];
  half: [number, number, number]; // of the box around it, along the axes of the model
}

/** Where a part and its copies are, with the whole model turned by `turn` degrees. */
export function copies(p: PartDef, turn = 0, voxel = 0): Copy[] {
  const out: Copy[] = [], e = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(...p.turn.map((v) => (v * Math.PI) / 180) as [number, number, number])).elements;
  const q = ((turn % 360) + 360) % 360, cos = q % 90 ? Math.cos((q * Math.PI) / 180) : [1, 0, -1, 0][q / 90], sin = q % 90 ? Math.sin((q * Math.PI) / 180) : [0, 1, 0, -1][q / 90];
  const half = p.size.map((s) => max(s, voxel) / 2);
  let n = 0;
  for (let k = 0; k < p.count[2]; k++) for (let j = 0; j < p.count[1]; j++) for (let i = 0; i < p.count[0]; i++) {
    if (n++ >= CRAFT.all) return out;
    const [cx, cy, cz] = [p.at[0] + i * p.gap[0], p.at[1] + j * p.gap[1], p.at[2] + k * p.gap[2]];
    for (const sx of p.mirror[0] ? [1, -1] : [1]) for (const sz of p.mirror[1] ? [1, -1] : [1]) {
      const a = new Array<number>(9);
      for (let r = 0; r < 3; r++) {
        const x = e[4 * r] * sx, z = e[4 * r + 2] * sz;
        a[3 * r] = x * cos + z * sin;
        a[3 * r + 1] = e[4 * r + 1];
        a[3 * r + 2] = z * cos - x * sin;
      }
      const x = cx * sx, z = cz * sz;
      out.push({ a, at: [x * cos + z * sin, cy, z * cos - x * sin], half: [0, 1, 2].map((c) => abs(a[c]) * half[0] + abs(a[3 + c]) * half[1] + abs(a[6 + c]) * half[2]) as [number, number, number] });
    }
  }
  return out;
}

export interface Crafted extends Model {
  count: number; // voxels
  /** Which part each voxel comes from, if that was asked for. */
  owner: Uint8Array | null;
  /** How high its lowest voxel is above y = 0. */
  low: number;
}

const FAR = 1e3;
/** Joins two distances; `k` is how far they melt into each other. */
const melt = (a: number, b: number, k: number) => {
  if (k <= 0) return min(a, b);
  const t = max(0, k - abs(a - b)) / k;
  return min(a, b) - (t * t * k) / 4;
};

/** The voxels of a model. Null if there is nothing of it. */
export function craftModel(def: CraftDef, turn = 0, voxel = def.voxel, owners = false): Crafted | null {
  const parts = def.parts.map((p, i) => ({ p, i })).filter(({ p }) => !p.off), melts = parts.reduce((m, { p }) => max(m, p.soft), 0);
  let v = voxel, lo = [0, 0, 0], n = [0, 0, 0];
  for (let k = 0; k < 6; k++) {
    const a = [Infinity, Infinity, Infinity], b = [-Infinity, -Infinity, -Infinity];
    for (const { p } of parts) if (p.op === 'add') for (const c of copies(p, turn, v)) for (let q = 0; q < 3; q++) {
      a[q] = min(a[q], c.at[q] - c.half[q] - melts / 4);
      b[q] = max(b[q], c.at[q] + c.half[q] + melts / 4);
    }
    if (a[0] === Infinity) return null;
    lo = a.map((q) => Math.floor(q / v + 1e-4));
    n = b.map((q, i) => max(1, Math.ceil(q / v - 1e-4) - lo[i]));
    const all = n[0] * n[1] * n[2];
    if (all <= CRAFT.cells) break;
    v *= Math.cbrt(all / CRAFT.cells) * 1.01; // a big one gets larger voxels, so that shooting at it stays quick
  }
  const [nx, ny, nz] = n, size = nx * ny * nz, far = new Float32Array(size).fill(FAR), own = new Uint8Array(size), margin = melts + 2 * v;
  /** Calls f with every cell near a copy, and how far it is from it. */
  const walk = (p: PartDef, reach: number, f: (i: number, d: number) => void) => {
    const shape = partShape(p, v);
    for (const { a, at, half } of copies(p, turn, v)) {
      const [x0, y0, z0] = [0, 1, 2].map((q) => max(0, Math.floor((at[q] - half[q] - reach) / v) - lo[q])), [x1, y1, z1] = [0, 1, 2].map((q) => min(n[q] - 1, Math.ceil((at[q] + half[q] + reach) / v) - lo[q]));
      for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) {
        const Y = (lo[1] + y + 0.5) * v - at[1], Z = (lo[2] + z + 0.5) * v - at[2];
        for (let x = x0; x <= x1; x++) {
          const X = (lo[0] + x + 0.5) * v - at[0];
          f(x + nx * (z + nz * y), shape(a[0] * X + a[1] * Y + a[2] * Z, a[3] * X + a[4] * Y + a[5] * Z, a[6] * X + a[7] * Y + a[8] * Z));
        }
      }
    }
  };
  for (const { p, i: no } of parts) {
    if (p.op === 'add') walk(p, margin, (i, d) => {
      if (d < far[i] || d <= EDGE) own[i] = no; // where parts overlap, the later one shows
      far[i] = melt(far[i], d, p.soft);
    });
    else if (p.op === 'cut') walk(p, margin, (i, d) => (far[i] = -melt(-far[i], d, p.soft)));
    else if (p.op === 'paint') walk(p, v, (i, d) => d <= EDGE && (own[i] = no));
    else {
      const all = new Float32Array(size).fill(FAR);
      walk(p, margin, (i, d) => (all[i] = min(all[i], d)));
      for (let i = 0; i < size; i++) far[i] = -melt(-far[i], -all[i], p.soft);
    }
  }
  const a = [nx, ny, nz], b = [-1, -1, -1];
  let count = 0;
  for (let i = 0, y = 0; y < ny; y++) for (let z = 0; z < nz; z++) for (let x = 0; x < nx; x++, i++) {
    if (far[i] > EDGE) continue;
    count++;
    if (x < a[0]) a[0] = x;
    if (x > b[0]) b[0] = x;
    if (y < a[1]) a[1] = y;
    b[1] = y;
    if (z < a[2]) a[2] = z;
    if (z > b[2]) b[2] = z;
  }
  if (!count) return null;
  const [mx, my, mz] = [0, 1, 2].map((q) => b[q] - a[q] + 1), cells = new Uint32Array(mx * my * mz), owner = owners ? new Uint8Array(cells.length) : null, colors = def.parts.map((p) => rgbOf(p.color));
  for (let i = 0, y = 0; y < my; y++) for (let z = 0; z < mz; z++) for (let x = 0; x < mx; x++, i++) {
    const j = x + a[0] + nx * (z + a[2] + nz * (y + a[1]));
    if (far[j] > EDGE) continue;
    cells[i] = FULL | tone(colors[own[j]], 1 + def.grain * (hash3(x, y, z, 5) - 0.5));
    if (owner) owner[i] = own[j];
  }
  const low = (lo[1] + a[1]) * v;
  return { cells, owner, count, low, nx: mx, ny: my, nz: mz, voxel: v, x: -(lo[0] + a[0]) * v, y: max(0, -low), z: -(lo[2] + a[2]) * v };
}
/** The middle of a voxel may be this far outside a shape, so that rounding errors don't matter. */
const EDGE = 1e-4;

/** So many of the lowest layers stand on the ground or in it. */
export const roots = (m: Model) => Math.round(m.y / m.voxel) + 1;

/** How many voxels nothing connects to those on the ground: they fall when the model is hit. */
export function looseVoxels(m: Model): number {
  const { cells, nx, ny, nz } = m;
  const seen = new Uint8Array(cells.length), queue: number[] = [], area = nx * nz;
  const visit = (i: number) => {
    if (cells[i] && !seen[i]) {
      seen[i] = 1;
      queue.push(i);
    }
  };
  for (let i = 0; i < Math.min(ny, roots(m)) * area; i++) visit(i);
  for (let i = queue.pop(); i !== undefined; i = queue.pop()) {
    const x = i % nx, z = Math.floor(i / nx) % nz;
    if (x) visit(i - 1);
    if (x < nx - 1) visit(i + 1);
    if (z) visit(i - nx);
    if (z < nz - 1) visit(i + nx);
    if (i >= area) visit(i - area);
    if (i < area * (ny - 1)) visit(i + area);
  }
  let n = 0;
  for (let i = 0; i < cells.length; i++) if (cells[i] && !seen[i]) n++;
  return n;
}

const keys = new WeakMap<CraftDef, string>();
/** Tells models apart that look different. */
export function craftKey(d: CraftDef): string {
  let k = keys.get(d);
  if (k === undefined) keys.set(d, (k = JSON.stringify([d.voxel, d.grain, d.parts])));
  return k;
}

/** Checks untrusted JSON; throws an Error that says what is wrong. */
export function parseCraft(raw: unknown, at = 'model'): CraftDef {
  const obj = (v: unknown, what: string) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new Error(`${what} is not an object`);
    return v as Record<string, unknown>;
  };
  const num = (v: unknown, what: string, lo: number, hi: number) => {
    if (typeof v !== 'number' || !Number.isFinite(v) || v < lo || v > hi) throw new Error(`${what} must be a number between ${lo} and ${hi}`);
    return v;
  };
  const three = (v: unknown, what: string, lo: number, hi: number) => {
    if (!Array.isArray(v) || v.length !== 3) throw new Error(`${what} must have 3 numbers`);
    return v.map((q) => num(q, what, lo, hi)) as [number, number, number];
  };
  const one = <T extends string>(v: unknown, what: string, of: readonly T[]) => {
    if (!of.includes(v as T)) throw new Error(`${what} “${String(v)}” is unknown`);
    return v as T;
  };
  const name = (v: unknown, or: string) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 32) : or);
  const d = obj(raw, at);
  if (d.id === undefined && d.parts === undefined) throw new Error('it is not a model file');
  if (typeof d.id !== 'string' || !/^[a-z0-9]{4,16}$/.test(d.id)) throw new Error(`${at}.id is damaged`);
  if (!Array.isArray(d.parts) || d.parts.length > CRAFT.parts) throw new Error(`${at}.parts is missing or has more than ${CRAFT.parts} entries`);
  return {
    id: d.id, name: name(d.name, 'Model'), voxel: num(d.voxel, `${at}.voxel`, CRAFT.voxels[0], CRAFT.voxels[CRAFT.voxels.length - 1]), grain: num(d.grain ?? 0, `${at}.grain`, 0, 1),
    breaks: one(d.breaks, `${at}.breaks`, CRAFT_BREAKS), hp: num(d.hp, `${at}.hp`, ...CRAFT.hp), pass: d.pass === true,
    parts: d.parts.map((q, i): PartDef => {
      const w = `${at}.parts[${i}]`, p = obj(q, w), kind = one(p.kind, `${w}.kind`, PART_KINDS), mirror = Array.isArray(p.mirror) ? p.mirror : [];
      if (typeof p.color !== 'string' || !/^#[0-9a-f]{6}$/i.test(p.color)) throw new Error(`${w}.color is not a colour`);
      return {
        kind, name: name(p.name, PART_NAMES[kind]), op: one(p.op, `${w}.op`, PART_OPS), at: three(p.at, `${w}.at`, -CRAFT.at, CRAFT.at), turn: three(p.turn, `${w}.turn`, -360, 360), size: three(p.size, `${w}.size`, ...CRAFT.size),
        round: num(p.round ?? 0, `${w}.round`, 0, CRAFT.round), soft: num(p.soft ?? 0, `${w}.soft`, 0, CRAFT.soft), wall: num(p.wall ?? 0, `${w}.wall`, 0, CRAFT.wall), top: num(p.top ?? 0, `${w}.top`, 0, 1),
        count: three(p.count ?? [1, 1, 1], `${w}.count`, 1, CRAFT.copies).map(Math.round) as [number, number, number], gap: three(p.gap ?? [1, 1, 1], `${w}.gap`, -CRAFT.gap, CRAFT.gap), mirror: [mirror[0] === true, mirror[1] === true], color: p.color, ...(p.off === true && { off: true as const }),
      };
    }),
  };
}

// ---------- samples to start from ----------

const part = (kind: PartKind, name: string, size: [number, number, number], at: [number, number, number], color: string, more: Partial<PartDef> = {}): PartDef => ({ ...newPartDef(kind), name, size, at, color, ...more });
/** Small models that show what the tools can do. */
export const CRAFT_SAMPLES: (() => CraftDef)[] = [
  () => ({
    ...newCraft('Table'), hp: 40, parts: [
      part('box', 'Top', [1.6, 0.1, 0.9], [0, 0.75, 0], '#8a5a34', { round: 0.03 }),
      part('box', 'Leg', [0.1, 0.7, 0.1], [0.7, 0.35, 0.35], '#6f4526', { mirror: [true, true] }),
      part('box', 'Rail', [1.4, 0.1, 0.05], [0, 0.65, 0.35], '#6f4526', { mirror: [false, true] }),
    ],
  }),
  () => ({
    ...newCraft('Concrete barrier'), hp: 200, parts: [
      part('wedge', 'Side', [2, 0.4, 0.35], [0, 0.2, 0.225], '#a9a59b', { mirror: [false, true] }),
      part('box', 'Wall', [2, 0.9, 0.2], [0, 0.45, 0], '#a9a59b', { round: 0.04 }),
      part('box', 'Slot', [0.35, 0.15, 1], [-0.5, 0.05, 0], '#808080', { op: 'cut', mirror: [true, false] }),
      part('box', 'Stripe', [0.15, 0.2, 0.4], [-0.75, 0.75, 0], '#d8a21c', { op: 'paint', count: [6, 1, 1], gap: [0.3, 1, 1] }),
    ],
  }),
  () => ({
    ...newCraft('Gas tank'), breaks: 'explodes', hp: 60, parts: [
      part('capsule', 'Tank', [0.7, 1.8, 0.7], [0, 0.65, 0], '#d9dcd8', { turn: [0, 0, 90] }),
      part('box', 'Foot', [0.15, 0.35, 0.6], [0.45, 0.175, 0], '#3a3f45', { mirror: [true, false] }),
      part('cylinder', 'Red band', [0.8, 0.15, 0.8], [0, 0.65, 0], '#b8321f', { op: 'paint', turn: [0, 0, 90] }),
      part('cylinder', 'Valve', [0.2, 0.2, 0.2], [0, 1.05, 0], '#3a3f45'),
      part('ring', 'Guard', [0.6, 0.1, 0.6], [0, 1.2, 0], '#3a3f45'),
      part('box', 'Post', [0.1, 0.25, 0.1], [0.25, 1.05, 0], '#3a3f45', { mirror: [true, false] }),
    ],
  }),
];

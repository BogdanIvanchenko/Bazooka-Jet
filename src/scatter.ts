import * as THREE from 'three';
import { loopCurve, sampleCurve, type Pt } from './curve';
import { inside, outline, toSegment } from './outline';
import { noise } from './paint';
import { hash3 } from './voxel';

/** Straight blades, blades that bend like a chain, or stacks of cubes; see tufts.ts. */
export const GRASS_LOOKS = ['blades', 'jointed', 'cubes'] as const;
export type GrassLook = (typeof GRASS_LOOKS)[number];
/** How thick their blades are at first, or how large the cubes, metres. */
export const LOOK_WIDE: Record<GrassLook, number> = { blades: 0.07, jointed: 0.055, cubes: 0.05 };
/** Ordinary grass, or a kind that grows in clumps; see species.ts. */
export const GRASS_SORTS = ['meadow', 'bluestem', 'reed', 'feather'] as const;
export type GrassSort = (typeof GRASS_SORTS)[number];
/** Rocks or grass painted on the ground, or a zone that players can't enter (`bar`, see keepout.ts). What grows where depends only on this and what stands in the way. */
export interface PatchDef {
  kind: 'rock' | 'grass' | 'bar';
  look?: GrassLook; // of grass; without one it has straight blades
  sort?: GrassSort; // of grass; without one it is ordinary
  loops?: Pt[][]; // where it grows: points of closed curves; one inside of another is a hole
  strokes: Pt[][]; // the ways of the brush that are not in `loops` yet
  r: number; // its radius, metres
  soft: number; // 0–1: how gradually it gets thinner towards the edge; at 1 over the distance r
  density: number; // per square metre
  size: number; // of the rocks across, or height of the grass, metres
  wide: number; // of the blades or cubes of grass, metres
  vary: number; // how much sizes differ, 0–1
  color: string;
  color2: string;
  color3?: string; // of the heads, for kinds that have them
  // how grass moves, see grass.ts
  sway: number; // in the wind, 0–1
  swirl: number; // how far the wind map turns the wind here, 0–1, see windmap.ts
  spot: number; // size of its spots, metres
  shift: number; // how fast they change, 1 is normal
  push: number; // how far characters push it aside, 0–1
  reach: number; // from how far away, metres
  wobble: number; // how long it swings afterwards, 0–1
  pace: number; // how fast, swings per second
  seed: number;
  cuts: [x: number, z: number, r: number][]; // erased again
}
/** A wall drawn along a curve. */
export interface LineDef {
  design: number; // number of the level's wall design
  points: Pt[];
  from?: number; // metres of its pattern that are left out, as it was cut off a longer wall there
}
/** How drawn walls look. A change shows on all walls of the design. */
export interface DesignDef {
  kind: 'brick' | 'stone' | 'wood';
  name: string;
  h: number;
  t: number; // thickness
  size: number; // length of the bricks, size of the stones, width of the planks
  color: string;
  color2: string;
  joint: string; // colour between them
  wear: number; // 0–1
}

export const PATCH = { r: [0.25, 10], rockDensity: [0.05, 3], grassDensity: [2, 80], rockSize: [0.2, 3], grassSize: [0.1, 1.5], wide: [0.01, 0.2], reach: [0.3, 2], pace: [0.5, 6], spot: [2, 60], shift: [0, 4] } as const;
/** How grass reacts to characters, unless it is set otherwise. */
export const REACT = { push: 0.7, reach: 0.8, wobble: 0.6, pace: 2.5 };
/** How the wind map moves grass, unless it is set otherwise. */
export const MAP = { swirl: 0.6, spot: 8, shift: 1 };
export const DESIGN = { h: [0.4, 6], t: [0.2, 2], size: [0.2, 2] } as const;
export const SCENERY = { patches: 100, strokes: 200, strokePoints: 400, loops: 300, loopPoints: 400, cuts: 1000, lines: 200, linePoints: 80, rocks: 800, grass: 80000, wall: 1500 } as const;

export const defaultPatch = (kind: PatchDef['kind']): Omit<PatchDef, 'strokes' | 'cuts' | 'seed'> => (kind === 'bar'
  ? { kind, r: 2, soft: 0, density: 1, size: 1, wide: 0.07, vary: 0, color: '#ff2d95', color2: '#ff2d95', sway: 0, ...MAP, ...REACT }
  : kind === 'rock'
  ? { kind, r: 2, soft: 0.5, density: 0.4, size: 0.8, wide: 0.07, vary: 0.6, color: '#4c4e54', color2: '#8a8d93', sway: 0, ...MAP, ...REACT }
  : { kind, r: 2, soft: 0.5, density: 8, size: 0.45, wide: 0.07, vary: 0.5, color: '#3f6128', color2: '#86a548', sway: 0.4, ...MAP, ...REACT });
/** What a kind of grass starts with. */
export const grassOf = (sort: GrassSort) => ({
  meadow: { density: 8, size: 0.45, vary: 0.5, color: '#3f6128', color2: '#86a548', color3: undefined, sway: 0.4, pace: 2.5 },
  bluestem: { density: 3.5, size: 1.3, vary: 0.35, color: '#5b6b35', color2: '#8f8f52', color3: '#45282a', sway: 0.35, pace: 2 },
  reed: { density: 6, size: 0.9, vary: 0.4, color: '#3c6424', color2: '#7f9c3c', color3: '#cfa468', sway: 0.4, pace: 2 },
  feather: { density: 5, size: 0.6, vary: 0.35, color: '#567c2b', color2: '#8fac4c', color3: '#dfd0b0', sway: 0.5, pace: 1.6 },
}[sort]);
/** How thick its blades are at first in one of the looks, metres. */
export const wideOf = (look: GrassLook = 'blades', sort: GrassSort = 'meadow') => ({
  meadow: LOOK_WIDE[look],
  bluestem: { blades: 0.03, jointed: 0.025, cubes: 0.05 }[look],
  reed: { blades: 0.03, jointed: 0.025, cubes: 0.05 }[look],
  feather: { blades: 0.015, jointed: 0.015, cubes: 0.04 }[look],
}[sort]);
export const defaultDesigns = (): DesignDef[] => [
  { kind: 'brick', name: 'Brick', h: 2.4, t: 0.5, size: 0.6, color: '#8a4632', color2: '#a9603f', joint: '#6e675e', wear: 0.2 },
  { kind: 'stone', name: 'Stone', h: 1.6, t: 0.7, size: 0.7, color: '#5d6067', color2: '#8d9096', joint: '#3c3a38', wear: 0.35 },
  { kind: 'wood', name: 'Wood', h: 2, t: 0.35, size: 0.35, color: '#5b3f27', color2: '#80603c', joint: '#2f2117', wear: 0.3 },
];

/** One rock or tuft. `id` is a whole number that tells it apart. */
export interface Spot {
  x: number;
  z: number;
  size: number;
  id: number;
}

const ease = (t: number) => t * t * (3 - 2 * t);
const spots = new WeakMap<PatchDef, { key: string; list: Spot[] }>();
export const patchKey = (p: PatchDef) => JSON.stringify([p.r, p.soft, p.density, p.size, p.vary, p.seed, p.loops, p.strokes, p.cuts.length, p.cuts.at(-1)]);

/** The way a brush stroke of a patch goes. */
export const strokeCurve = (p: PatchDef, s: Pt[]): Pt[] => (s.length > 1 ? sampleCurve(s, Math.min(0.5, Math.max(0.2, p.r / 4))) : s);

/** The edges of a patch, as closed lines. */
export const patchEdges = (p: PatchDef, step = 0.25): Pt[][] => (p.loops ?? []).map((l) => loopCurve(l, step));

/** Turns everything that was painted and erased into the edges of what is left. */
export function settlePatch(p: PatchDef) {
  if (!p.strokes.length && !p.cuts.length) return;
  p.loops = outline({ loops: p.loops ?? [], strokes: p.strokes.map((s) => strokeCurve(p, s)), r: p.r, cuts: p.cuts, exact: p.kind === 'bar' }).map((l) => l.map(([x, z]): Pt => [Math.round(x * 1000) / 1000, Math.round(z * 1000) / 1000]));
  p.strokes = [];
  p.cuts = [];
}

/** Is something of a patch within r metres? */
export function patchNear(p: PatchDef, x: number, z: number, r: number): boolean {
  const near = (s: Pt[], k: number) => s.some((q) => Math.hypot(q[0] - x, q[1] - z) < k), edges = patchEdges(p, Math.min(0.25, r));
  return edges.some((s) => near(s, r)) || inside(edges, x, z) || p.strokes.some((s) => near(strokeCurve(p, s), p.r + r));
}

/** Where everything of a patch is, `half` metres around the middle of the level at most. */
export function patchSpots(p: PatchDef, half: number): Spot[] {
  const key = `${half}/${patchKey(p)}`, known = spots.get(p);
  if (known?.key === key) return known.list;
  // one in every square of a grid, at a random place in it
  const step = 1 / Math.sqrt(p.density), near = new Map<number, number>(), W = 4096;
  const place = (ix: number, iz: number): Pt => [(ix + 0.08 + 0.84 * hash3(ix, 1, iz, p.seed)) * step, (iz + 0.08 + 0.84 * hash3(ix, 2, iz, p.seed)) * step];
  const thin = (k: number, v: number) => near.set(k, Math.min(v, near.get(k) ?? Infinity)); // 0 = full, 1 = none
  for (const s of p.strokes.map((q) => strokeCurve(p, q))) s.forEach((b, i) => {
    const a = s[Math.max(0, i - 1)], dx = b[0] - a[0], dz = b[1] - a[1], len = dx * dx + dz * dz, R = p.r + step;
    for (let iz = Math.floor((Math.min(a[1], b[1]) - R) / step); iz <= Math.floor((Math.max(a[1], b[1]) + R) / step); iz++)
      for (let ix = Math.floor((Math.min(a[0], b[0]) - R) / step); ix <= Math.floor((Math.max(a[0], b[0]) + R) / step); ix++) {
        const [x, z] = place(ix, iz), t = len ? Math.min(1, Math.max(0, ((x - a[0]) * dx + (z - a[1]) * dz) / len)) : 0;
        const d = Math.hypot(x - a[0] - dx * t, z - a[1] - dz * t);
        if (d >= p.r) continue;
        const k = ix + W / 2 + W * (iz + W / 2);
        thin(k, p.soft ? (d / p.r - 1 + p.soft) / p.soft : 0);
      }
  });
  if (p.loops?.length) {
    const rows = new Map<number, [Pt, Pt][]>(), edge = new Map<number, number>(), R = p.r * p.soft;
    let lo = Infinity, hi = -Infinity;
    for (const c of patchEdges(p, Math.min(0.3, Math.max(0.1, R)))) c.forEach((b, i) => {
      const a = c[(i || c.length) - 1], z0 = Math.min(a[1], b[1]), z1 = Math.max(a[1], b[1]);
      lo = Math.min(lo, b[0]);
      hi = Math.max(hi, b[0]);
      for (let iz = Math.floor(z0 / step); iz <= Math.floor(z1 / step); iz++) rows.get(iz)?.push([a, b]) ?? rows.set(iz, [[a, b]]);
      if (R) for (let iz = Math.floor((z0 - R) / step); iz <= Math.floor((z1 + R) / step); iz++)
        for (let ix = Math.floor((Math.min(a[0], b[0]) - R) / step); ix <= Math.floor((Math.max(a[0], b[0]) + R) / step); ix++) {
          const k = ix + W / 2 + W * (iz + W / 2);
          edge.set(k, Math.min(edge.get(k) ?? Infinity, toSegment(a, b, ...place(ix, iz))));
        }
    });
    for (const [iz, list] of rows)
      for (let ix = Math.floor(lo / step); ix <= Math.floor(hi / step); ix++) {
        const [x, z] = place(ix, iz);
        let odd = false;
        for (const [a, b] of list) if (a[1] > z !== b[1] > z && x < a[0] + ((z - a[1]) / (b[1] - a[1])) * (b[0] - a[0])) odd = !odd;
        const k = ix + W / 2 + W * (iz + W / 2);
        if (odd) thin(k, R ? 1 - (edge.get(k) ?? R) / R : 0);
      }
  }
  const list: Spot[] = [];
  for (const [k, d] of [...near].sort((a, b) => a[0] - b[0])) {
    const ix = (k % W) - W / 2, iz = Math.floor(k / W) - W / 2, [x, z] = place(ix, iz);
    if (Math.abs(x) > half - 0.2 || Math.abs(z) > half - 0.2) continue;
    if (d > 0 && hash3(ix, 3, iz, p.seed) < ease(Math.min(1, d))) continue;
    if (p.cuts.some((c) => (c[0] - x) ** 2 + (c[1] - z) ** 2 < c[2] ** 2)) continue;
    list.push({ x, z, size: p.size * (1 + p.vary * 0.8 * (2 * hash3(ix, 4, iz, p.seed) - 1)), id: Math.floor(hash3(ix, 5, iz, p.seed) * 1e6) });
  }
  spots.set(p, { key, list });
  return list;
}

/** A model of voxels, relative to its corner. `cells`: 0 = nothing, else 0x1RRGGBB. */
export interface Shape {
  nx: number;
  ny: number;
  nz: number;
  cells: Uint32Array;
}
const FULL = 0x1000000;
const ca = new THREE.Color(), cb = new THREE.Color();
const mix = (a: string, b: string, t: number, shade = 1) => FULL | ca.set(a).lerp(cb.set(b), Math.min(1, Math.max(0, t))).multiplyScalar(shade).getHex();

/** One of the shapes that rocks come in. */
export function rockShape(kind: number, size: number, res: number, color: string, color2: string): Shape {
  const h3 = (k: number) => hash3(kind, k, 7, 11), wide = 0.78 + 0.22 * h3(1), deep = 0.78 + 0.22 * h3(2), tall = 0.55 + 0.35 * h3(3);
  const n = (v: number) => Math.max(2, Math.round(v * size * res)), nx = n(wide), ny = n(tall), nz = n(deep), cells = new Uint32Array(nx * ny * nz);
  for (let y = 0; y < ny; y++) for (let z = 0; z < nz; z++) for (let x = 0; x < nx; x++) {
    const a = ((x + 0.5) / nx) * 2 - 1, c = ((z + 0.5) / nz) * 2 - 1, b = ((y + 0.5) / ny - 0.3) / 0.7;
    const bump = noise(a * 1.7 + 20, b * 1.7 + 20, c * 1.7 + 20, kind * 13 + 5), away = Math.cbrt(Math.abs(a) ** 3 + Math.abs(Math.max(0, b)) ** 3 + Math.abs(c) ** 3);
    if (away > 0.72 + 0.5 * (bump - 0.3)) continue;
    const v = noise(a * 3 + 9, b * 3 + 9, c * 3 + 9, kind + 40) * 0.6 + (y / ny) * 0.35 + (hash3(x, y, z, kind) - 0.5) * 0.35;
    cells[x + nx * (z + nz * y)] = mix(color, color2, v);
  }
  return { nx, ny, nz, cells };
}

/** A piece of a drawn wall in the world, on a grid of whole voxels. */
export interface WallPiece extends Shape {
  line: number;
  x: number; // of its corner, in voxels
  y: number;
  z: number;
}
const PIECE = 3; // metres of wall in one piece

/** Metres along a drawn wall, in steps of `step`. */
export const lineCurve = (l: LineDef, step: number): Pt[] => sampleCurve(l.points, step);

const built = new Map<string, WallPiece>();

/** Makes the voxels of a drawn wall. Where it crosses one that was there first (`taken`), that one stays. */
export function wallPieces(line: number, l: LineDef, d: DesignDef, res: number, ground: (x: number, z: number) => number, taken: Set<number>): WallPiece[] {
  const v = 1 / res, curve = lineCurve(l, v), half = Math.max(d.t, 2 * v) / 2, m = curve.length, off = Math.round((l.from ?? 0) * res), R = Math.ceil(half * res) + 1;
  // it follows the ground in whole voxels, without its smallest bumps
  const at = curve.map(([x, z]) => ground(x, z)), sums = [0];
  for (const y of at) sums.push(sums[sums.length - 1] + y);
  const blur = Math.round(0.4 * res), floor = at.map((_, i) => {
    const a = Math.max(0, i - blur), b = Math.min(m, i + blur + 1);
    return Math.round(((sums[b] - sums[a]) / (b - a)) * res);
  });
  // every column belongs to the nearest point of the curve
  const cols = new Map<number, { i: number; d: number; x: number; z: number }>(), W = 8192;
  curve.forEach(([px, pz], i) => {
    const cx = Math.floor(px * res), cz = Math.floor(pz * res);
    for (let z = cz - R; z <= cz + R; z++) for (let x = cx - R; x <= cx + R; x++) {
      const away = Math.hypot((x + 0.5) * v - px, (z + 0.5) * v - pz);
      if (away > half) continue;
      const k = x + W / 2 + W * (z + W / 2), c = cols.get(k);
      if (!c) cols.set(k, { i, d: away, x, z });
      else if (away < c.d) {
        c.i = i;
        c.d = away;
      }
    }
  });
  const count = Math.max(1, Math.round((m * v) / PIECE)), groups: { i: number; d: number; x: number; z: number }[][] = Array.from({ length: count }, () => []);
  for (const [k, c] of cols) {
    if (taken.has(k)) continue;
    taken.add(k);
    groups[Math.min(count - 1, Math.floor((c.i * count) / m))].push(c);
  }
  const look = JSON.stringify([off, d.kind, d.h, d.t, d.size, d.color, d.color2, d.joint, d.wear, res]);
  const out: WallPiece[] = [];
  for (const g of groups) {
    if (!g.length) continue;
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity, y0 = Infinity, y1 = -Infinity, sum = 0;
    for (const c of g) {
      x0 = Math.min(x0, c.x);
      x1 = Math.max(x1, c.x);
      z0 = Math.min(z0, c.z);
      z1 = Math.max(z1, c.z);
      y0 = Math.min(y0, floor[c.i], Math.round(ground((c.x + 0.5) * v, (c.z + 0.5) * v) * res));
      y1 = Math.max(y1, floor[c.i]);
      sum = (Math.imul(sum, 31) + c.x * 7 + c.z * 131 + c.i * 17 + floor[c.i] * 1009) | 0;
    }
    y0 -= Math.ceil(0.4 * res); // its foundation
    const key = `${look}/${x0}/${x1}/${z0}/${z1}/${y0}/${y1}/${g.length}/${sum}`;
    let p = built.get(key);
    if (!p) {
      const nx = x1 - x0 + 1, nz = z1 - z0 + 1, tall = Math.max(2, Math.round(d.h * res)), ny = y1 + tall - y0, cells = new Uint32Array(nx * ny * nz), skin = half - v;
      for (const c of g) for (let y = y0; y < floor[c.i] + tall; y++)
        cells[c.x - x0 + nx * (c.z - z0 + nz * (y - y0))] = wallVoxel(d, res, c.i + off, y - floor[c.i], tall, c.d > skin && half > 1.6 * v, hash3(c.x, y, c.z, 3));
      p = { line, nx, ny, nz, cells, x: x0, y: y0, z: z0 };
      if (built.size > 1500) built.clear();
      built.set(key, p);
    }
    out.push(p.line === line ? p : { ...p, line });
  }
  return out;
}

/** The voxel of a wall `i` voxels along it and `y` above the ground; 0 = none. `outer` ones are on a side. */
function wallVoxel(d: DesignDef, res: number, i: number, y: number, tall: number, outer: boolean, grain: number): number {
  if (y < 0) return mix(d.joint, d.joint, 0);
  const size = Math.max(3, Math.round(d.size * res)), s = i / res, h = y / res;
  let top = tall * (1 - d.wear * 0.45 * Math.max(0, noise(s * 0.7, 3, 8, 77) * 1.6 - 0.6)) - d.wear * 2.5 * hash3(i >> 1, 0, 0, 5);
  const chipped = outer && grain < d.wear * 0.05;
  const shade = 0.93 + 0.14 * grain;
  if (d.kind === 'brick') {
    const rows = Math.max(3, Math.round(size * 0.45)), row = Math.floor(y / rows), u = i + (row & 1 ? size >> 1 : 0);
    if (y >= top || chipped) return 0;
    if (u % size === 0 || y % rows === rows - 1) return outer ? 0 : mix(d.joint, d.joint, 0, shade);
    return mix(d.color, d.color2, hash3(Math.floor(u / size), row, 1, 9), shade);
  }
  if (d.kind === 'stone') {
    if (y >= top || chipped) return 0;
    // the nearest of points strewn over the wall is the stone it belongs to
    const a = s / d.size, b = h / (d.size * 0.7), ia = Math.floor(a), ib = Math.floor(b);
    let near = Infinity, next = Infinity, id = 0;
    for (let k = -1; k <= 1; k++) for (let j = -1; j <= 1; j++) {
      const q = Math.hypot(ia + j + 0.15 + 0.7 * hash3(ia + j, ib + k, 1, 21) - a, ib + k + 0.15 + 0.7 * hash3(ia + j, ib + k, 2, 21) - b);
      if (q < near) {
        next = near;
        near = q;
        id = hash3(ia + j, ib + k, 3, 21);
      } else if (q < next) next = q;
    }
    if (next - near < Math.max(0.12, 0.9 / (d.size * res))) return outer ? 0 : mix(d.joint, d.joint, 0, shade);
    return mix(d.color, d.color2, id * 0.8 + 0.2 * noise(s * 4, h * 4, 1, 4), shade);
  }
  const plank = Math.floor(i / size);
  top -= tall * (0.04 + 0.12 * d.wear) * hash3(plank, 1, 0, 31);
  if (y >= top) return 0;
  const rail = [0.28, 0.74].some((k) => Math.abs(y - k * tall) < Math.max(1, 0.07 * res));
  if (rail) return mix(d.color, d.color2, 0.9, 0.85 * shade);
  if (i % size === 0) return outer ? 0 : mix(d.joint, d.joint, 0, shade);
  if (chipped) return 0;
  return mix(d.color, d.color2, hash3(plank, 2, 0, 31) * 0.6 + 0.5 * noise((i % size) * 0.9 + plank * 7, h * 0.8, 2, 6) - 0.05, shade);
}

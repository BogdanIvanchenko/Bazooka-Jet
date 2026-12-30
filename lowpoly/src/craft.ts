import * as THREE from 'three';
import { CLEAR, glowBits, rgbOf, tone, type Model } from './model';
import { hash3 } from './voxel';
import { MOVES, MOVE_KINDS, newMover, type MoverDef } from './moves';
import { VOX, readVox, voxTag } from './vox';
import { WARP, bent, bumps, newWarp, warpBox, warpOf, type Warp, type WarpDef } from './warp';

/** Models that players build themselves: simple shapes that are joined, cut and repeated, and then turned into voxels. */
export const PART_KINDS = ['box', 'sphere', 'cylinder', 'cone', 'capsule', 'ring', 'wedge', 'extrude', 'lathe', 'sweep'] as const;
export type PartKind = (typeof PART_KINDS)[number] | 'voxels'; // the last from a file
export const PART_NAMES: Record<PartKind, string> = { box: 'Box', sphere: 'Sphere', cylinder: 'Cylinder', cone: 'Cone', capsule: 'Capsule', ring: 'Ring', wedge: 'Wedge', extrude: 'Extrude', lathe: 'Lathe', sweep: 'Sweep', voxels: 'Voxels' };
/** Shapes that are drawn: an outline that is made thick, half a profile that is spun round, a line that a pipe follows. */
export const isDrawn = (k: PartKind): k is 'extrude' | 'lathe' | 'sweep' => k === 'extrude' || k === 'lathe' || k === 'sweep';
export const PART_MATS = ['plain', 'glass', 'glow'] as const;
export type PartMat = (typeof PART_MATS)[number];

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
  circle: [number, number, number]; // copies in a circle around its place: how many, radius in metres, degrees
  axis: 0 | 1 | 2; // that the circle goes around
  color: string;
  mat: PartMat;
  glow: number; // 1–7, how bright it is if it glows
  light: number; // and how far it lights up what is around it, metres
  pts: number[][]; // of drawn shapes, from −1 to 1 within its size: x, y; x from the middle outwards, y; x, y, z
  smooth: boolean; // a curve goes through the points
  loop: boolean; // of a sweep: its end is joined to its start
  thick: number; // of a sweep, metres
  square: boolean; // of a sweep: it isn't round
  warp: WarpDef;
  mover: number; // the movement it takes part in: number in the list of the model, from 1. 0: it stays
  hp: number; // health of each of its copies, or 0: they are a part of the whole like any other
  gone: PartGone; // what happens when that is used up
  vox?: string; // the voxels of one from a file, see readVox. Colour, softness, rounding and bumps don't matter to it
  off?: true; // left out for now
}

export const PART_GONE = ['falls', 'explodes'] as const;
export type PartGone = (typeof PART_GONE)[number];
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
  moves: MoverDef[];
  dots?: string; // voxels that were changed by hand, see readTouch
}
/** One that stands in a level. */
export interface CraftSpot {
  model: string;
  x: number;
  z: number;
  turn: number; // degrees
  up: number; // above the ground, or the floor of a house, metres
  still?: true; // what moves of it waits for a rule
  y?: number;
}

export const CRAFT = {
  parts: 100, copies: 40, all: 400, // of one part, and of one part along all directions
  at: 15, size: [0.02, 20], round: 5, soft: 2, wall: 2, gap: 10, hp: [5, 5000],
  voxels: [0.02, 0.025, 0.04, 0.05, 0.0625, 0.08, 0.1, 0.125, 0.167],
  up: [-5, 30], models: 60, most: 200, cells: 1200000,
  pts: 40, thick: [0.02, 3], radius: 10, light: 12, lights: 8, dots: 30000, text: 600000, units: 900,
} as const;

export const newCraft = (name = 'New model'): CraftDef => ({ id: Math.random().toString(36).slice(2, 10).padEnd(8, '0'), name, voxel: 0.05, grain: 0.15, breaks: 'bits', hp: 75, pass: false, parts: [], moves: [] });
/** Ten voxels large, so that it fits between them. */
export const newPartDef = (kind: PartKind, voxel = 0.05, color = '#9aa3ad'): PartDef => {
  const mm = (n: number) => Math.round(n * voxel * 1000) / 1000, size: PartDef['size'] = kind === 'ring' ? [mm(12), mm(4), mm(12)] : kind === 'capsule' ? [mm(6), mm(14), mm(6)] : [mm(10), mm(10), mm(10)];
  return {
  kind, name: PART_NAMES[kind], op: 'add', at: [0, size[1] / 2, 0], turn: [0, 0, 0], size, round: 0, soft: 0, wall: 0, top: 0,
  count: [1, 1, 1], gap: [mm(16), mm(16), mm(16)], mirror: [false, false], circle: [1, mm(10), 360], axis: 1, color,
  mat: 'plain', glow: 4, light: 0, pts: [], smooth: false, loop: false, thick: mm(3), square: false, warp: { ...newWarp(), grain: Math.max(0.02, mm(6)) }, mover: 0, hp: 0, gone: 'falls',
  };
};

/** Walls have at least so many voxels: slanted ones would have gaps otherwise. Straight ones still are one voxel thick. */
const THIN = 1.45;
interface Sdf {
  (x: number, y: number, z: number): number;
  /** The same for places at most r metres from one, only quicker. Null if it is further away than that. */
  near?: (x: number, y: number, z: number, r: number) => Sdf | null;
}
const { max, min, abs, hypot, sqrt } = Math;

/** Roughly how far it is to an oval around the middle; exact for a circle. */
function oval(x: number, z: number, a: number, b: number): number {
  if (a === b) return sqrt(x * x + z * z) - a;
  const k = hypot(x / a, z / b), g = hypot(x / (a * a), z / (b * b));
  return g < 1e-9 ? -min(a, b) : (k * (k - 1)) / g;
}
/** Two distances that are at right angles, with an edge of radius r between them. */
const corner = (a: number, b: number, r: number) => min(max(a + r, b + r), 0) + hypot(max(a + r, 0), max(b + r, 0)) - r;

const CURVE = 6; // straight pieces between two points
/** The line through the points: straight from one to the next, or a curve. A closed one ends where it begins. */
export function lineOf(pts: number[][], closed: boolean, smooth: boolean): number[][] {
  const n = pts.length;
  if (!smooth || n < 3) return closed ? [...pts, pts[0]] : pts;
  const at = (i: number) => (closed ? pts[(i + n) % n] : i < 0 ? pts[0].map((v, k) => 2 * v - pts[1][k]) : i >= n ? pts[n - 1].map((v, k) => 2 * v - pts[n - 2][k]) : pts[i]), out: number[][] = [];
  for (let i = 0; i < (closed ? n : n - 1); i++) {
    const [a, b, c, d] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
    for (let j = 0; j < CURVE; j++) {
      const t = j / CURVE;
      out.push(b.map((v, k) => v + 0.5 * t * (c[k] - a[k] + t * (2 * a[k] - 5 * v + 4 * c[k] - d[k] + t * (3 * (v - c[k]) + d[k] - a[k])))));
    }
  }
  out.push(closed ? pts[0] : pts[n - 1]);
  return out;
}

/** Distance to the edge of a flat shape, negative inside. Only edges that `counts` says yes to are measured. */
function polygon(ring: number[][], counts: (i: number) => boolean = () => true): (x: number, y: number) => number {
  const n = ring.length - 1, e = new Float64Array(6 * n);
  for (let i = 0; i < n; i++) {
    const [ax, ay] = ring[i], ex = ring[i + 1][0] - ax, ey = ring[i + 1][1] - ay;
    e.set([ax, ay, ex, ey, 1 / (ex * ex + ey * ey || 1), Number(counts(i))], 6 * i);
  }
  return (x, y) => {
    let d = Infinity, inside = false;
    for (let i = 0; i < 6 * n; i += 6) {
      const px = x - e[i], py = y - e[i + 1], ex = e[i + 2], ey = e[i + 3];
      if (e[i + 5]) {
        const t = min(1, max(0, (px * ex + py * ey) * e[i + 4])), qx = px - ex * t, qy = py - ey * t, q = qx * qx + qy * qy;
        if (q < d) d = q;
      }
      if (py < 0 !== py < ey && px < (py * ex) / ey) inside = !inside;
    }
    return inside ? -sqrt(d) : sqrt(d);
  };
}

/** A pipe or bar along a line. Its ends are flat; if it is hollow, they are open. */
function pipe(line: number[][], loop: boolean, t: number, square: boolean, r: number, wall: number): Sdf {
  const pts = line.filter((p, i) => !i || hypot(...p.map((v, k) => v - line[i - 1][k])) > 1e-6), n = pts.length - 1;
  if (n < 1) return (x, y, z) => hypot(x, y, z) - t;
  const cross = (a: number[], b: number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], unit = (a: number[]) => {
    const l = hypot(...a);
    return l > 1e-6 ? a.map((v) => v / l) : null;
  };
  const dirs = Array.from({ length: n }, (_, i) => unit(pts[i + 1].map((v, k) => v - pts[i][k]))!);
  // one side of a square bar faces the way the whole line is flat
  const bend = dirs.map((d) => unit(cross(dirs[0], d).map((v) => (abs(v) < 1e-3 ? 0 : v)))).find((v) => v);
  let up = bend ?? unit(cross(dirs[0], abs(dirs[0][1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]))!;
  const e = new Float64Array(12 * n); // start, direction, length, side
  dirs.forEach((d, i) => {
    const s = up[0] * d[0] + up[1] * d[1] + up[2] * d[2];
    up = unit(up.map((v, k) => v - s * d[k])) ?? up;
    e.set([...pts[i], ...d, hypot(...pts[i + 1].map((v, k) => v - pts[i][k])), ...up], 12 * i);
  });
  const hollow = (q: number) => (wall > 0 ? max(q, -q - wall) : q);
  const make = (list: number[]): Sdf => (x, y, z) => {
    let q = Infinity, end = Infinity;
    for (const i of list) {
      const k = 12 * i, px = x - e[k], py = y - e[k + 1], pz = z - e[k + 2], dx = e[k + 3], dy = e[k + 4], dz = e[k + 5], long = e[k + 6], s = px * dx + py * dy + pz * dz;
      const out = loop ? 0 : i === 0 && s < 0 ? -s : i === n - 1 && s > long ? s - long : 0, c = out ? s : min(long, max(0, s));
      const ux = px - dx * c, uy = py - dy * c, uz = pz - dz * c;
      let g: number;
      if (square) {
        const v = abs(ux * e[k + 7] + uy * e[k + 8] + uz * e[k + 9]);
        g = corner(sqrt(max(0, ux * ux + uy * uy + uz * uz - v * v)) - t, v - t, r);
      } else g = sqrt(ux * ux + uy * uy + uz * uz) - t;
      if (out) end = min(end, corner(hollow(g), out, 0));
      else if (g < q) q = g;
    }
    return min(hollow(q), end);
  };
  const all = make(Array.from({ length: n }, (_, i) => i));
  all.near = (x, y, z, far) => {
    const reach = far + t * 1.5, list: number[] = [];
    for (let i = 0; i < n; i++) {
      const k = 12 * i, px = x - e[k], py = y - e[k + 1], pz = z - e[k + 2], c = min(e[k + 6], max(0, px * e[k + 3] + py * e[k + 4] + pz * e[k + 5]));
      if (hypot(px - e[k + 3] * c, py - e[k + 4] * c, pz - e[k + 5] * c) < reach) list.push(i);
    }
    return list.length ? make(list) : null;
  };
  return all;
}

/** Points in metres around the place of a part, from those it has. */
export function metres(p: PartDef): number[][] {
  const t = p.kind === 'sweep' ? p.thick / 2 : 0;
  return p.pts.map((q) => q.map((v, k) => v * max(0, p.size[k] / 2 - t)));
}
/** Gives a drawn part these points, in metres around its place, and the size that fits them. Its place moves along, so that they stay where they are. */
export function setPoints(p: PartDef, pts: number[][]) {
  if (p.kind === 'lathe') pts = pts.map(([x, y]) => [max(0, x), y]);
  const line = lineOf(pts, p.kind === 'extrude' || (p.kind === 'sweep' && p.loop), p.smooth), t = p.kind === 'sweep' ? p.thick / 2 : 0, mid = [0, 0, 0], half = [p.size[0] / 2, p.size[1] / 2, p.size[2] / 2];
  for (let k = 0; k < pts[0].length; k++) {
    const lo = min(...line.map((q) => q[k])), hi = max(...line.map((q) => q[k]));
    mid[k] = p.kind === 'lathe' && !k ? 0 : (lo + hi) / 2;
    half[k] = hi - mid[k];
    if (p.kind === 'lathe' && !k) half[2] *= half[0] > 0 && p.size[0] > 0 ? half[0] / (p.size[0] / 2) : 1;
  }
  const exact = (v: number) => Math.round(v * 1e5) / 1e5, q = new THREE.Vector3(...mid).applyEuler(new THREE.Euler(...p.turn.map((v) => (v * Math.PI) / 180) as [number, number, number]));
  p.pts = pts.map((a) => a.map((v, k) => (half[k] > 1e-6 ? exact(min(1, max(-1, (v - mid[k]) / half[k]))) : 0)));
  p.size = half.map((h) => min(CRAFT.size[1], max(CRAFT.size[0], exact(2 * (h + t))))) as PartDef['size'];
  p.at = p.at.map((v, k) => exact(v + q.getComponent(k))) as PartDef['at'];
}
/** After its size or thickness was changed: across a line that is flat, a sweep is as large as it is thick. */
export function tidyPart(p: PartDef) {
  if (p.kind !== 'sweep') return;
  p.thick = max(p.thick, CRAFT.thick[0]);
  for (let k = 0; k < 3; k++) p.size[k] = p.pts.every((q) => !q[k]) ? p.thick : max(p.size[k], p.thick);
}

/** The largest radius that the edges of a part can have. */
export function roundest(p: Pick<PartDef, 'kind' | 'size' | 'square' | 'thick'>): number {
  const [w, h, d] = p.size;
  if (p.kind === 'voxels' || p.kind === 'sphere' || p.kind === 'capsule' || p.kind === 'ring' || p.kind === 'lathe') return 0;
  if (p.kind === 'sweep') return p.square ? p.thick / 2 : 0;
  if (p.kind === 'wedge') return min(w / 2, (h + d - hypot(h, d)) / 2) * 0.95;
  return min(w, h, d) / 2;
}

/** Half of its size, straight. Nothing gets so thin that it falls between the voxels. */
const halfOf = (p: PartDef, voxel: number) => p.size.map((s) => max(s, bent(p.warp) ? THIN * voxel : voxel) / 2);
/** The same bend for places of a part that isn't turned, or null if it is straight. */
export const partWarp = (p: PartDef, voxel = 0): Warp | null => (bent(p.warp) ? warpOf(p.warp, halfOf(p, voxel)) : null);

/** Distance to the surface of a part that isn't turned, from a place seen from its middle. Negative inside. */
export function partShape(p: PartDef, voxel = 0): Sdf {
  if (p.kind === 'voxels') return voxShape(p, voxel);
  const [w, h, d] = halfOf(p, voxel), r = min(p.round, roundest(p));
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
      case 'extrude': {
        const q = polygon(lineOf(p.pts, true, p.smooth).map(([x, y]) => [x * w, y * h]));
        return (x, y, z) => corner(q(x, y), abs(z) - d, r);
      }
      case 'lathe': {
        const line = lineOf(p.pts, false, p.smooth).map(([x, y]) => [max(0, x) * w, y * h]), n = line.length, k = w / d, s = min(1, 1 / k);
        // a hollow one is open where its line doesn't begin or end in the middle
        const q = polygon([...line, [0, line[n - 1][1]], [0, line[0][1]], line[0]], (i) => i < n - 1 || (i !== n && !p.wall));
        return (x, y, z) => q(hypot(x, z * k), y) * s;
      }
      case 'sweep': {
        const t = max(p.thick, voxel) / 2, half = [w, h, d].map((v) => max(0, v - t));
        return pipe(lineOf(p.pts, p.loop, p.smooth).map((a) => a.map((v, k) => v * half[k])), p.loop, t, p.square, min(r, t), p.wall && max(p.wall, THIN * voxel));
      }
    }
  })();
  const t = max(p.wall, THIN * voxel), hollow = p.wall > 0 && p.kind !== 'sweep', all = bent(p.warp) || p.warp.rough ? bentShape(p, f, voxel, hollow ? t : 0) : f;
  return hollow ? (x, y, z) => {
    const q = all(x, y, z);
    return max(q, -q - t);
  } : all;
}

/** The cell of a part from a file that its shape met last. */
let met = 0;
/** For one from a file: each place looks up which voxel is there. */
function voxShape(p: PartDef, voxel: number): Sdf {
  const { n: [nx, ny, nz], at, cells } = readVox(p.vox!), [w, h, d] = halfOf(p, voxel), warp = partWarp(p, voxel), kx = nx / (2 * w), ky = ny / (2 * h), kz = nz / (2 * d);
  return (x, y, z) => {
    if (warp) {
      warp.back(x, y, z);
      [x, y, z] = warp.out;
    }
    const i = Math.floor((x + w) * kx), j = Math.floor((y + h) * ky), k = Math.floor((z + d) * kz), c = i < 0 || j < 0 || k < 0 || i >= nx || j >= ny || k >= nz ? 0 : at[i + nx * (k + nz * j)];
    if (!c) return FAR;
    met = cells[c - 1];
    return -FAR;
  };
}

/** A shape bent out of its form. `deep`: so far inside distances have to be right as well. */
function bentShape(p: PartDef, f: Sdf, voxel: number, deep: number): Sdf {
  const { rough, grain, seed } = p.warp, warp = partWarp(p, voxel), size = max(voxel, 0.02), e = size / 4, band = deep + p.soft + 2 * size, make = (g: Sdf): Sdf => {
    const at = (x: number, y: number, z: number) => {
      if (warp) {
        warp.back(x, y, z);
        [x, y, z] = warp.out;
      }
      const q = g(x, y, z);
      return rough && abs(q) < rough + band ? q - rough * bumps(x / grain, y / grain, z / grain, seed) : q;
    };
    return (x, y, z) => {
      const q = at(x, y, z);
      if (abs(q) > band) return q > 0 ? max(band, q / 2) : min(-band, q / 2);
      // it is squeezed or stretched here: by how much tells how far it really is
      const steep = hypot(at(x + e, y, z) - q, at(x, y + e, z) - q, at(x, y, z + e) - q) / e;
      return q / min(50, max(0.3, steep));
    };
  };
  const all = make(f);
  if (f.near) all.near = (x, y, z, far) => {
    let reach = far;
    if (warp) {
      warp.back(x, y, z);
      const c = [...warp.out];
      reach = 0;
      for (const [a, b, o] of AROUND) {
        warp.back(x + a * far, y + b * far, z + o * far);
        reach = max(reach, 1.4 * hypot(warp.out[0] - c[0], warp.out[1] - c[1], warp.out[2] - c[2]));
      }
      [x, y, z] = c;
    }
    const some = f.near!(x, y, z, reach + rough + e);
    return some && make(some);
  };
  return all;
}
const AROUND = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1], [0.58, 0.58, 0.58], [-0.58, 0.58, 0.58], [0.58, -0.58, 0.58], [0.58, 0.58, -0.58]];

/** One copy of a part: `a` turns a place in the model, seen from `at`, into one seen from the part. */
export interface Copy {
  a: number[]; // 3 × 3, row by row
  at: [number, number, number];
  mid: [number, number, number]; // of the box around it: beside `at` if it is bent
  half: [number, number, number]; // of that box, along the axes of the model
}

const ROUND: PartKind[] = ['sphere', 'cylinder', 'cone', 'capsule', 'ring', 'lathe'];
/** Where a part and its copies are, with the whole model turned by `turn` degrees. */
export function copies(p: PartDef, turn = 0, voxel = 0): Copy[] {
  const out: Copy[] = [], own = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(...p.turn.map((v) => (v * Math.PI) / 180) as [number, number, number]));
  const [many, radius, arc] = p.circle, round = Array.from({ length: many }, (_, i) => {
    const w = many > 1 ? (arc * Math.PI) / 180 / (arc % 360 ? many - 1 : many) * i : 0, m = new THREE.Matrix4().makeRotationAxis(new THREE.Vector3().setComponent(p.axis, 1), w);
    return { e: m.clone().multiply(own).elements, by: many > 1 ? new THREE.Vector3().setComponent(p.axis ? 0 : 1, radius).applyMatrix4(m) : new THREE.Vector3() };
  });
  const q = ((turn % 360) + 360) % 360, cos = q % 90 ? Math.cos((q * Math.PI) / 180) : [1, 0, -1, 0][q / 90], sin = q % 90 ? Math.sin((q * Math.PI) / 180) : [0, 1, 0, -1][q / 90];
  const [low, high] = warpBox(p.warp, halfOf(p, voxel), ROUND.includes(p.kind)), half = low.map((q, k) => (high[k] - q) / 2), off = low.map((q, k) => (high[k] + q) / 2);
  let n = 0;
  for (let k = 0; k < p.count[2]; k++) for (let j = 0; j < p.count[1]; j++) for (let i = 0; i < p.count[0]; i++) for (const { e, by } of round) {
    if (n++ >= CRAFT.all) return out;
    const [cx, cy, cz] = [p.at[0] + i * p.gap[0] + by.x, p.at[1] + j * p.gap[1] + by.y, p.at[2] + k * p.gap[2] + by.z];
    for (const sx of p.mirror[0] ? [1, -1] : [1]) for (const sz of p.mirror[1] ? [1, -1] : [1]) {
      const a = new Array<number>(9);
      for (let r = 0; r < 3; r++) {
        const x = e[4 * r] * sx, z = e[4 * r + 2] * sz;
        a[3 * r] = x * cos + z * sin;
        a[3 * r + 1] = e[4 * r + 1];
        a[3 * r + 2] = z * cos - x * sin;
      }
      const x = cx * sx, z = cz * sz, at: Copy['at'] = [x * cos + z * sin, cy, z * cos - x * sin];
      out.push({ a, at, mid: at.map((v, c) => v + a[c] * off[0] + a[3 + c] * off[1] + a[6 + c] * off[2]) as Copy['mid'], half: [0, 1, 2].map((c) => abs(a[c]) * half[0] + abs(a[3 + c]) * half[1] + abs(a[6 + c]) * half[2]) as [number, number, number] });
    }
  }
  return out;
}

/**
 * Voxels that were changed by hand, by their place in a model that isn't turned: 0 if it was taken away, else its cell.
 * With RECOLOUR it only changes one that is there anyway.
 */
export type Touch = Map<number, number>;
export const RECOLOUR = 0x2000000;
const WIDE = 2048; // voxels, with the middle of the model in the middle
export const touchAt = (x: number, y: number, z: number) => x + WIDE / 2 + WIDE * (y + WIDE / 2 + WIDE * (z + WIDE / 2));
export const touchSpot = (k: number): [number, number, number] => [(k % WIDE) - WIDE / 2, (Math.floor(k / WIDE) % WIDE) - WIDE / 2, Math.floor(k / WIDE / WIDE) - WIDE / 2];
export const touchFits = (x: number, y: number, z: number) => max(abs(x), abs(y), abs(z)) < WIDE / 2;

/** As text, for the level: runs of equal ones along x, each with the way from the end of the last one, its length and what it is. */
export function writeTouch(t: Touch): string {
  const keys = [...t.keys()].sort((p, q) => p - q), out: string[] = [];
  let end = 0, last = -1;
  for (let i = 0; i < keys.length; ) {
    const from = keys[i], v = t.get(from)!;
    let n = 1;
    while (keys[i + n] === from + n && t.get(from + n) === v) n++;
    out.push([(from - end).toString(36), n > 1 ? n.toString(36) : '', v === last ? '' : v.toString(36)].join(',').replace(/,+$/, ''));
    end = from + n;
    last = v;
    i += n;
  }
  return out.join(';');
}
const touches = new Map<string, Touch>();
const NONE: Touch = new Map();
/** Throws an Error if it is damaged. */
export function readTouch(text: string | undefined): Touch {
  if (!text) return NONE;
  let t = touches.get(text);
  if (t) return t;
  t = new Map();
  let end = 0, last = -1;
  const bad = () => new Error('the voxels changed by hand are damaged');
  if (text.length > CRAFT.text || !/^[0-9a-z,;]+$/.test(text)) throw bad();
  for (const run of text.split(';')) {
    const [by, n, v] = run.split(',').map((q) => (q ? parseInt(q, 36) : NaN)), from = end + by, many = Number.isNaN(n ?? NaN) ? 1 : n;
    if (!Number.isNaN(v ?? NaN)) last = v;
    if (!(from >= 0) || last < 0 || last >= 2 ** 31 || t.size + many > CRAFT.dots || from + many > WIDE ** 3) throw bad();
    for (let i = 0; i < many; i++) t.set(from + i, last);
    end = from + many;
  }
  if (touches.size > 40) touches.delete(touches.keys().next().value!);
  touches.set(text, t);
  return t;
}
/** The same for voxels of another size: each looks up which one was at its place. */
export function resizeTouch(t: Touch, from: number, to: number): Touch {
  if (!t.size) return t;
  const out: Touch = new Map(), k = to / from;
  for (const [q, v] of t) {
    const spot = touchSpot(q), a = spot.map((c) => Math.ceil(c / k - 0.5 - 1e-6)), b = spot.map((c) => Math.ceil((c + 1) / k - 0.5 - 1e-6));
    for (let z = a[2]; z < b[2]; z++) for (let y = a[1]; y < b[1]; y++) for (let x = a[0]; x < b[0]; x++) {
      if (touchFits(x, y, z)) out.set(touchAt(x, y, z), v);
      if (out.size >= CRAFT.dots) return out;
    }
  }
  return out;
}

export interface Crafted extends Model {
  count: number; // voxels
  /** Which part each voxel comes from, if that was asked for; `BY_HAND` for others. */
  owner: Uint8Array | null;
  /** Which part with health of its own each voxel belongs to: number in `unitsOf`, from 1. */
  unit: Uint16Array | null;
  /** How high its lowest voxel is above y = 0. */
  low: number;
}
export const BY_HAND = 255;
/** The voxels that the parts make, before any are changed by hand. */
export interface Shaped { cells: Uint32Array; owner: Uint8Array; unit: Uint16Array | null; lo: number[]; n: number[]; voxel: number }

const FAR = 1e3;
/** Joins two distances; `k` is how far they melt into each other. */
const melt = (a: number, b: number, k: number) => {
  if (k <= 0) return min(a, b);
  const t = max(0, k - abs(a - b)) / k;
  return min(a, b) - (t * t * k) / 4;
};
/** cos and sin, exact for quarters. */
function waysOf(turn: number): { cos: number; sin: number } {
  const q = ((turn % 360) + 360) % 360;
  return q % 90 ? { cos: Math.cos((q * Math.PI) / 180), sin: Math.sin((q * Math.PI) / 180) } : { cos: [1, 0, -1, 0][q / 90], sin: [0, 1, 0, -1][q / 90] };
}
const shine = (p: PartDef) => (p.mat === 'glass' ? CLEAR : p.mat === 'glow' ? glowBits(p.glow) : 0);

/** The box around a touch in a turned model, metres. */
function touchBox(t: Touch, turn: number, v: number, all: boolean): number[][] | null {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity], { cos, sin } = waysOf(turn), r = (abs(cos) + abs(sin)) / 2;
  for (const [k, c] of t) {
    if (!all && (!c || c & RECOLOUR)) continue;
    const [x, y, z] = touchSpot(k), X = (x + 0.5) * cos + (z + 0.5) * sin, Z = (z + 0.5) * cos - (x + 0.5) * sin;
    lo[0] = min(lo[0], X - r);
    hi[0] = max(hi[0], X + r);
    lo[1] = min(lo[1], y);
    hi[1] = max(hi[1], y + 1);
    lo[2] = min(lo[2], Z - r);
    hi[2] = max(hi[2], Z + r);
  }
  return lo[0] === Infinity ? null : [lo.map((q) => q * v), hi.map((q) => q * v)];
}

/** Parts with health of their own, each of their copies for itself. */
export interface CraftUnit { part: number; hp: number; gone: PartGone }
export function unitsOf(def: CraftDef): CraftUnit[] {
  return def.parts.flatMap((p, part) => (p.hp && p.op === 'add' && !p.off ? copies(p).map(() => ({ part, hp: p.hp, gone: p.gone })) : [])).slice(0, CRAFT.units);
}

/** The groups of parts that move together: 0 for those that stay, then the numbers of movements. */
export const groupsOf = (def: CraftDef) => [...new Set(def.parts.filter((p) => !p.off).map((p) => p.mover))].sort((a, b) => a - b);

/** The parts as voxels, or those of one group. `room` is a box that has to fit in as well. Null if there is nothing. */
export function shapeModel(def: CraftDef, turn = 0, voxel = def.voxel, room: number[][] | null = null, group: number | null = null): Shaped | null {
  const parts = def.parts.map((p, i) => ({ p, i })).filter(({ p }) => !p.off && (group === null || p.mover === group)), melts = parts.reduce((m, { p }) => max(m, p.soft), 0);
  let v = voxel, lo = [0, 0, 0], n = [0, 0, 0];
  for (let k = 0; k < 6; k++) {
    const a = room ? [...room[0]] : [Infinity, Infinity, Infinity], b = room ? [...room[1]] : [-Infinity, -Infinity, -Infinity];
    for (const { p } of parts) if (p.op === 'add') for (const c of copies(p, turn, v)) for (let q = 0; q < 3; q++) {
      a[q] = min(a[q], c.mid[q] - c.half[q] - melts / 4);
      b[q] = max(b[q], c.mid[q] + c.half[q] + melts / 4);
    }
    if (a[0] === Infinity) return null;
    lo = a.map((q) => Math.floor(q / v + 1e-4));
    n = b.map((q, i) => max(1, Math.ceil(q / v - 1e-4) - lo[i]));
    const all = n[0] * n[1] * n[2];
    if (all <= CRAFT.cells) break;
    v *= Math.cbrt(all / CRAFT.cells) * 1.01; // a big one gets larger voxels, so that shooting at it stays quick
  }
  const [nx, ny, nz] = n, size = nx * ny * nz, own = parts.some(({ p }) => p.kind === 'voxels') ? new Uint32Array(size) : null, margin = melts + 2 * v, units = unitsOf(def), first = def.parts.map((_, i) => units.findIndex((u) => u.part === i) + 1);
  /** Calls f with every cell near a copy, how far it is from it, and the number of the copy. */
  const walk = (p: PartDef, reach: number, f: (i: number, d: number, copy: number) => void) => {
    let no = -1;
    const whole = partShape(p, v), step = whole.near ? BLOCK : 1e9;
    for (const { a, at, mid, half } of copies(p, turn, v)) {
      no++;
      const [x0, y0, z0] = [0, 1, 2].map((q) => max(0, Math.floor((mid[q] - half[q] - reach) / v) - lo[q])), [x1, y1, z1] = [0, 1, 2].map((q) => min(n[q] - 1, Math.ceil((mid[q] + half[q] + reach) / v) - lo[q]));
      for (let by = y0; by <= y1; by += step) for (let bz = z0; bz <= z1; bz += step) for (let bx = x0; bx <= x1; bx += step) {
        let shape: Sdf | null = whole;
        if (whole.near) {
          const X = (lo[0] + bx + BLOCK / 2) * v - at[0], Y = (lo[1] + by + BLOCK / 2) * v - at[1], Z = (lo[2] + bz + BLOCK / 2) * v - at[2];
          shape = whole.near(a[0] * X + a[1] * Y + a[2] * Z, a[3] * X + a[4] * Y + a[5] * Z, a[6] * X + a[7] * Y + a[8] * Z, BLOCK * 0.87 * v + reach);
          if (!shape) continue;
        }
        for (let y = by; y <= min(y1, by + step - 1); y++) for (let z = bz; z <= min(z1, bz + step - 1); z++) {
          const Y = (lo[1] + y + 0.5) * v - at[1], Z = (lo[2] + z + 0.5) * v - at[2];
          for (let x = bx; x <= min(x1, bx + step - 1); x++) {
            const X = (lo[0] + x + 0.5) * v - at[0];
            f(x + nx * (z + nz * y), shape(a[0] * X + a[1] * Y + a[2] * Z, a[3] * X + a[4] * Y + a[5] * Z, a[6] * X + a[7] * Y + a[8] * Z), no);
          }
        }
      }
    }
  };
  const build = (group: typeof parts) => {
   const far = new Float32Array(size).fill(FAR), from = new Uint8Array(size), unit = units.length ? new Uint16Array(size) : null;
   for (const { p: q, i: no } of group) {
    const filed = q.kind === 'voxels', p = filed && q.soft ? { ...q, soft: 0 } : q;
    if (p.op === 'add') walk(p, margin, (i, d, copy) => {
      if (d < far[i] || d <= EDGE) { // where parts overlap, the later one shows
        from[i] = no;
        if (filed) own![i] = met;
        if (unit) unit[i] = first[no] && Math.min(units.length, first[no] + copy);
      }
      far[i] = melt(far[i], d, p.soft);
    });
    else if (p.op === 'cut') walk(p, margin, (i, d) => (far[i] = -melt(-far[i], d, p.soft)));
    else if (p.op === 'paint') walk(p, v, (i, d) => {
      if (d > EDGE) return;
      from[i] = no;
      if (filed) own![i] = met;
    });
    else {
      const all = new Float32Array(size).fill(FAR);
      walk(p, margin, (i, d) => (all[i] = min(all[i], d)));
      for (let i = 0; i < size; i++) far[i] = -melt(-far[i], -all[i], p.soft);
    }
   }
   return { far, from, unit };
  };
  // what moves on its own isn't cut or painted by the others
  const [{ far, from, unit }, ...more] = [...new Set(parts.map(({ p }) => p.mover))].map((g) => build(parts.filter(({ p }) => p.mover === g)));
  for (const q of more) for (let i = 0; i < size; i++) {
    if (q.far[i] > EDGE || (far[i] <= EDGE && from[i] > q.from[i])) continue;
    far[i] = q.far[i];
    from[i] = q.from[i];
    if (unit) unit[i] = q.unit![i];
  }
  const cells = new Uint32Array(size), colors = def.parts.map((p) => rgbOf(p.color)), extra = def.parts.map(shine);
  for (let i = 0, y = 0; y < ny; y++) for (let z = 0; z < nz; z++) for (let x = 0; x < nx; x++, i++) {
    if (far[i] > EDGE) continue;
    const no = from[i], filed = def.parts[no].kind === 'voxels', c = filed ? own![i] : colors[no];
    cells[i] = tone(c & 0xffffff, 1 + def.grain * (hash3(lo[0] + x, lo[1] + y, lo[2] + z, 5) - 0.5)) | (filed ? c & ~0xffffff : extra[no]);
  }
  return { cells, owner: from, unit, lo, n, voxel: v };
}
const BLOCK = 8;

/** The voxels of a model, or of one group of its parts. Null if there is nothing of it. */
export function craftModel(def: CraftDef, turn = 0, voxel = def.voxel, owners = false, group: number | null = null, touch = readTouch(def.dots)): Crafted | null {
  const shaped = shapeModel(def, turn, voxel, touchBox(touch, turn, def.voxel, false), group);
  return shaped && finishModel(def, shaped, touch, turn, owners);
}
/** Which group each voxel belongs to that was changed by hand: added ones move along with what they are on. */
export function shareTouch(def: CraftDef, groups: number[]): Touch[] {
  const touch = readTouch(def.dots), all = groups.map((): Touch => new Map());
  if (groups.length < 2 || !touch.size) return groups.map(() => touch);
  const made = groups.map((g) => shapeModel(def, 0, def.voxel, null, g)), added = new Set<number>(), queue: [number, number][] = [];
  for (const [k, c] of touch) if (!c || c & RECOLOUR) all.forEach((t) => t.set(k, c));
  else added.add(k);
  const there = (s: Shaped | null, x: number, y: number, z: number) => {
    if (!s) return false;
    const a = x - s.lo[0], b = y - s.lo[1], c = z - s.lo[2];
    return a >= 0 && b >= 0 && c >= 0 && a < s.n[0] && b < s.n[1] && c < s.n[2] && s.cells[a + s.n[0] * (c + s.n[2] * b)] !== 0;
  };
  const steps = [[0, 0, 0], [1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
  for (const k of added) {
    const [x, y, z] = touchSpot(k), g = made.findIndex((s) => steps.some(([a, b, c]) => there(s, x + a, y + b, z + c)));
    if (g >= 0) queue.push([k, g]);
  }
  for (let i = 0; i < queue.length; i++) {
    const [k, g] = queue[i];
    if (!added.delete(k)) continue;
    all[g].set(k, touch.get(k)!);
    const [x, y, z] = touchSpot(k);
    for (const [a, b, c] of steps) if (added.has(touchAt(x + a, y + b, z + c))) queue.push([touchAt(x + a, y + b, z + c), g]);
  }
  for (const k of added) all[0].set(k, touch.get(k)!);
  return all;
}
/** The same with room for the voxels from lo to hi. Null if that is too large. */
export function widen(s: Shaped | null, lo: number[], hi: number[], voxel: number): Shaped | null {
  const a = s ? s.lo.map((v, k) => min(v, lo[k])) : lo, b = s ? s.lo.map((v, k) => max(v + s.n[k] - 1, hi[k])) : hi, n = a.map((v, k) => b[k] - v + 1), size = n[0] * n[1] * n[2];
  if (size > CRAFT.cells) return null;
  const cells = new Uint32Array(size), owner = new Uint8Array(size), unit = s?.unit ? new Uint16Array(size) : null;
  if (s) for (let y = 0; y < s.n[1]; y++) for (let z = 0; z < s.n[2]; z++) {
    const i = s.n[0] * (z + s.n[2] * y), j = s.lo[0] - a[0] + n[0] * (z + s.lo[2] - a[2] + n[2] * (y + s.lo[1] - a[1]));
    cells.set(s.cells.subarray(i, i + s.n[0]), j);
    owner.set(s.owner.subarray(i, i + s.n[0]), j);
    unit?.set(s.unit!.subarray(i, i + s.n[0]), j);
  }
  return { cells, owner, unit, lo: a, n, voxel };
}
/** Room for all voxels that were added by hand to one that isn't turned. */
export const touchRoom = (def: CraftDef, touch: Touch) => touchBox(touch, 0, def.voxel, false);

/** Puts in what was changed by hand, and cuts off the empty layers around it. */
export function finishModel(def: CraftDef, s: Shaped, touch: Touch, turn = 0, owners = false): Crafted | null {
  const [nx, ny, nz] = s.n, { lo, voxel: v } = s;
  let { cells, owner: own, unit: units } = s;
  if (touch.size) {
    cells = cells.slice();
    own = own.slice();
    units = units && units.slice();
    const put = (x: number, y: number, z: number, c: number) => {
      if (x < 0 || y < 0 || z < 0 || x >= nx || y >= ny || z >= nz) return;
      const i = x + nx * (z + nz * y);
      if (c & RECOLOUR && !cells[i]) return;
      if (units && !cells[i]) units[i] = 0;
      cells[i] = c && (tone(c & 0xffffff, 1 + def.grain * (hash3(lo[0] + x, lo[1] + y, lo[2] + z, 5) - 0.5)) | (c & ~(0xffffff | RECOLOUR)));
      own[i] = BY_HAND;
    };
    const { cos, sin } = waysOf(turn), exact = abs(v - def.voxel) < 1e-9 && !(cos * sin);
    if (exact) for (const [k, c] of touch) {
      const [x, y, z] = touchSpot(k), X = x + 0.5, Z = z + 0.5;
      put(Math.floor(X * cos + Z * sin) - lo[0], y - lo[1], Math.floor(Z * cos - X * sin) - lo[2], c);
    } else {
      // each voxel looks up which one was at its place
      const [a, b] = touchBox(touch, turn, def.voxel, true)!.map((q, e) => q.map((w, i) => (e ? min(s.n[i] - 1, Math.ceil(w / v) - lo[i]) : max(0, Math.floor(w / v) - lo[i])))), k = v / def.voxel;
      for (let y = a[1]; y <= b[1]; y++) for (let z = a[2]; z <= b[2]; z++) for (let x = a[0]; x <= b[0]; x++) {
        const X = (lo[0] + x + 0.5) * k, Z = (lo[2] + z + 0.5) * k, c = touch.get(touchAt(Math.floor(X * cos - Z * sin), Math.floor((lo[1] + y + 0.5) * k), Math.floor(Z * cos + X * sin)));
        if (c !== undefined) put(x, y, z, c);
      }
    }
  }
  const a = [nx, ny, nz], b = [-1, -1, -1];
  let count = 0;
  for (let i = 0, y = 0; y < ny; y++) for (let z = 0; z < nz; z++) for (let x = 0; x < nx; x++, i++) {
    if (!cells[i]) continue;
    count++;
    if (x < a[0]) a[0] = x;
    if (x > b[0]) b[0] = x;
    if (y < a[1]) a[1] = y;
    b[1] = y;
    if (z < a[2]) a[2] = z;
    if (z > b[2]) b[2] = z;
  }
  if (!count) return null;
  const [mx, my, mz] = [0, 1, 2].map((q) => b[q] - a[q] + 1), out = new Uint32Array(mx * my * mz), owner = owners ? new Uint8Array(out.length) : null, unit = units && new Uint16Array(out.length);
  for (let i = 0, y = 0; y < my; y++) for (let z = 0; z < mz; z++) {
    const j = a[0] + nx * (z + a[2] + nz * (y + a[1]));
    out.set(cells.subarray(j, j + mx), i);
    owner?.set(own.subarray(j, j + mx), i);
    unit?.set(units!.subarray(j, j + mx), i);
    i += mx;
  }
  const low = (lo[1] + a[1]) * v;
  return { cells: out, owner, unit, count, low, nx: mx, ny: my, nz: mz, voxel: v, x: -(lo[0] + a[0]) * v, y: max(0, -low), z: -(lo[2] + a[2]) * v };
}
/** The middle of a voxel may be this far outside a shape, so that rounding errors don't matter. */
const EDGE = 1e-4;

/** So many of the lowest layers stand on the ground or in it. */
export const roots = (m: Model) => Math.round(m.y / m.voxel) + 1;

/** How many voxels nothing connects to those on the ground: they fall when the model is hit. Those that `skip` says yes to don't count. */
export function looseVoxels(m: Model, skip: ((i: number) => boolean) | null = null): number {
  const { nx, ny, nz } = m, cells = skip ? m.cells.map((c, i) => (c && !skip(i) ? c : 0)) : m.cells;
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
  if (k === undefined) keys.set(d, (k = JSON.stringify([d.voxel, d.grain, d.parts.map((p) => (p.vox ? { ...p, vox: voxTag(p.vox) } : p)), d.moves, d.dots ?? ''])));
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
  if (d.dots !== undefined && typeof d.dots !== 'string') throw new Error(`${at}.dots is damaged`);
  readTouch(d.dots);
  if (!Array.isArray(d.parts) || d.parts.length > CRAFT.parts) throw new Error(`${at}.parts is missing or has more than ${CRAFT.parts} entries`);
  let long = 0;
  const vox = (v: unknown, w: string) => {
    if (typeof v !== 'string' || (long += v.length) > VOX.text + 4000 * VOX.parts) throw new Error(`${w}.vox is missing or too long`);
    readVox(v);
    return v;
  };
  const moves = d.moves === undefined ? [] : d.moves;
  if (!Array.isArray(moves) || moves.length > MOVES.most) throw new Error(`${at}.moves has more than ${MOVES.most} entries`);
  return {
    id: d.id, name: name(d.name, 'Model'), voxel: num(d.voxel, `${at}.voxel`, CRAFT.voxels[0], CRAFT.voxels[CRAFT.voxels.length - 1]), grain: num(d.grain ?? 0, `${at}.grain`, 0, 1),
    breaks: one(d.breaks, `${at}.breaks`, CRAFT_BREAKS), hp: num(d.hp, `${at}.hp`, ...CRAFT.hp), pass: d.pass === true, ...(d.dots && { dots: d.dots }),
    moves: moves.map((q, i): MoverDef => {
      const w = `${at}.moves[${i}]`, m = obj(q, w), kind = one(m.kind, `${w}.kind`, MOVE_KINDS), [least, most] = kind === 'slide' ? MOVES.slide : MOVES.swing;
      return {
        name: name(m.name, `Movement ${i + 1}`), kind, axis: Math.round(num(m.axis ?? 1, `${w}.axis`, 0, 2)) as 0 | 1 | 2, at: three(m.at, `${w}.at`, ...MOVES.at), by: num(m.by, `${w}.by`, least, most),
        secs: num(m.secs, `${w}.secs`, ...MOVES.secs), hold: num(m.hold ?? 0, `${w}.hold`, ...MOVES.hold), both: m.both === true, phase: num(m.phase ?? 0, `${w}.phase`, ...MOVES.phase), on: Math.round(num(m.on ?? 0, `${w}.on`, 0, i)),
      };
    }),
    parts: d.parts.map((q, i): PartDef => {
      const w = `${at}.parts[${i}]`, p = obj(q, w), kind = one<PartKind>(p.kind, `${w}.kind`, [...PART_KINDS, 'voxels']), mirror = Array.isArray(p.mirror) ? p.mirror : [], ring = p.circle === undefined ? [1, 0.5, 360] : p.circle, deep = kind === 'sweep' ? 3 : 2;
      if (!Array.isArray(ring) || ring.length !== 3) throw new Error(`${w}.circle must have 3 numbers`);
      if (isDrawn(kind) && (!Array.isArray(p.pts) || p.pts.length < (kind === 'extrude' ? 3 : 2) || p.pts.length > CRAFT.pts)) throw new Error(`${w}.pts is missing, or has too few or too many points`);
      const pts = isDrawn(kind) ? (p.pts as unknown[]).map((q) => {
        if (!Array.isArray(q) || q.length !== deep) throw new Error(`${w}.pts must have ${deep} numbers each`);
        return q.map((v) => num(v, `${w}.pts`, -1, 1));
      }) : [];
      const wp = p.warp === undefined ? newWarp() : obj(p.warp, `${w}.warp`), wn = (k: keyof typeof WARP) => num(wp[k] ?? newWarp()[k], `${w}.warp.${k}`, WARP[k][0], WARP[k][1]);
      if (typeof p.color !== 'string' || !/^#[0-9a-f]{6}$/i.test(p.color)) throw new Error(`${w}.color is not a colour`);
      return {
        kind, ...(kind === 'voxels' && { vox: vox(p.vox, w) }), name: name(p.name, PART_NAMES[kind]), op: one(p.op, `${w}.op`, PART_OPS), at: three(p.at, `${w}.at`, -CRAFT.at, CRAFT.at), turn: three(p.turn, `${w}.turn`, -360, 360), size: three(p.size, `${w}.size`, ...CRAFT.size),
        round: num(p.round ?? 0, `${w}.round`, 0, CRAFT.round), soft: num(p.soft ?? 0, `${w}.soft`, 0, CRAFT.soft), wall: num(p.wall ?? 0, `${w}.wall`, 0, CRAFT.wall), top: num(p.top ?? 0, `${w}.top`, 0, 1),
        count: three(p.count ?? [1, 1, 1], `${w}.count`, 1, CRAFT.copies).map(Math.round) as [number, number, number], gap: three(p.gap ?? [1, 1, 1], `${w}.gap`, -CRAFT.gap, CRAFT.gap), mirror: [mirror[0] === true, mirror[1] === true], circle: [Math.round(num(ring[0], `${w}.circle`, 1, CRAFT.copies)), num(ring[1], `${w}.circle`, 0, CRAFT.radius), num(ring[2], `${w}.circle`, -360, 360)], axis: Math.round(num(p.axis ?? 1, `${w}.axis`, 0, 2)) as 0 | 1 | 2, color: p.color,
        mat: one(p.mat ?? 'plain', `${w}.mat`, PART_MATS), glow: Math.round(num(p.glow ?? 4, `${w}.glow`, 1, 7)), light: num(p.light ?? 0, `${w}.light`, 0, CRAFT.light),
        pts, smooth: p.smooth === true, loop: p.loop === true, thick: num(p.thick ?? 0.1, `${w}.thick`, ...CRAFT.thick), square: p.square === true,
        warp: { along: Math.round(num(wp.along ?? 1, `${w}.warp.along`, 0, 2)) as 0 | 1 | 2, bend: wn('bend'), way: wn('way'), twist: wn('twist'), taper: wn('taper'), rough: wn('rough'), grain: wn('grain'), seed: Math.round(wn('seed')) },
        mover: Math.round(num(p.mover ?? 0, `${w}.mover`, 0, moves.length)), hp: num(p.hp ?? 0, `${w}.hp`, 0, CRAFT.hp[1]), gone: one(p.gone ?? 'falls', `${w}.gone`, PART_GONE), ...(p.off === true && { off: true as const }),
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
  () => ({
    ...newCraft('Garden lamp'), voxel: 0.04, breaks: 'falls', hp: 60, parts: [
      part('lathe', 'Foot', [0.48, 1.6, 0.48], [0, 0.8, 0], '#4a525c', { pts: [[1, -1], [1, -0.9], [0.5, -0.75], [0.2, -0.6], [0.2, 0.9], [0.45, 1]] }),
      part('sweep', 'Arm', [0.68, 0.4, 0.08], [0.3, 1.76, 0], '#4a525c', { pts: [[-1, -1, 0], [-0.85, 0.4, 0], [0, 1, 0], [0.85, 0.6, 0], [1, 0, 0]], smooth: true, thick: 0.08 }),
      part('cylinder', 'Cap', [0.4, 0.08, 0.4], [0.6, 1.72, 0], '#4a525c'),
      part('lathe', 'Shade', [0.4, 0.4, 0.4], [0.6, 1.48, 0], '#a8d8e8', { pts: [[0.5, -1], [1, -0.4], [1, 1]], wall: 0.04, mat: 'glass' }),
      part('sphere', 'Bulb', [0.2, 0.24, 0.2], [0.6, 1.56, 0], '#ffd890', { mat: 'glow', glow: 5, light: 6 }),
      part('extrude', 'Leaves', [0.24, 0.4, 0.04], [0, 0.42, 0], '#5f8f45', { pts: [[-1, -1], [0.5, -0.3], [1, 1], [-0.3, 0.4]], smooth: true, circle: [4, 0.14, 360] }),
    ],
  }),
  () => ({
    ...newCraft('Windmill'), voxel: 0.0625, hp: 150, moves: [{ ...newMover('Sails', [0, 3, 0.8]), axis: 2, secs: 8 }], parts: [
      part('cylinder', 'Tower', [1.75, 3, 1.75], [0, 1.5, 0], '#e8e4da', { warp: { ...newWarp(), taper: 0.35 } }),
      part('cone', 'Roof', [1.5, 0.75, 1.5], [0, 3.35, 0], '#8a5a34'),
      part('box', 'Door', [0.5, 1, 0.5], [0, 0.5, 0.75], '#6f4526', { op: 'paint' }),
      part('cylinder', 'Axle', [0.25, 0.5, 0.25], [0, 3, 0.75], '#4a5059', { turn: [90, 0, 0], mover: 1 }),
      part('box', 'Sail', [1.5, 0.375, 0.0625], [0, 3, 0.95], '#c8965a', { circle: [4, 0.8, 360], axis: 2, mover: 1, hp: 40, warp: { ...newWarp(), along: 0, twist: 25 } }),
    ],
  }),
];

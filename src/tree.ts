import * as THREE from 'three';
import { CONFIG, onConfig } from './config';
import { cutaway, treeCut } from './cutaway';
import { needed } from './light';
import { AIR } from './grass';
import { JOLT, JOLTS } from './jolt';
import { noise } from './paint';
import type { Shape } from './scatter';
import { hash3 } from './voxel';

export const TREE_TYPES = ['oak', 'pine', 'birch', 'sakura', 'palm'] as const;
export type TreeType = (typeof TREE_TYPES)[number];
/** How a tree looks. The same settings always give the same tree. */
export interface TreeLook {
  type: TreeType;
  h: number; // height, metres
  w: number; // width of the crown
  trunk: number; // thickness of the trunk near the ground
  bare: number; // how much of the height has no leaves, 0–1
  leaves: number; // how dense they are, 0–1; 0 = none
  branches: number; // how many there are, 0–1
  forks: number; // how often they branch again, 1–4
  rise: number; // the way they grow: degrees up from level
  bend: number; // how crooked the trunk is, 0–1
  sway: number; // how much it moves in the wind, 0–1
  voxel: number; // size of the voxels, metres; big trees get bigger ones, see treeVoxel
  leaf: string;
  leaf2: string;
  bark: string;
  bark2: string;
  falls: boolean; // leaves come off and fall
  fallRate: number; // how many, per second
  fallSize: number; // how long they are, metres
  seed: number; // which of the trees with these settings
  turn: number; // degrees
}
/** (x, z) is where the trunk stands. */
export interface TreeDef extends TreeLook {
  x: number;
  z: number;
  y?: number;
}

export const TREE = { h: [1, 14], w: [0.5, 12], trunk: [0.1, 1.5], bare: [0, 0.9], forks: [1, 4], rise: [-40, 75], fallRate: [0.5, 20], fallSize: [0.03, 0.4], most: 300, seeds: 999, voxels: [0.0625, 0.08, 0.1, 0.125, 0.167, 0.25] } as const;
export const TREE_NAMES: Record<TreeType, string> = { oak: 'Oak', pine: 'Pine', birch: 'Birch', sakura: 'Sakura', palm: 'Palm' };
const START: Record<TreeType, Omit<TreeLook, 'type' | 'seed' | 'turn'>> = {
  oak: { h: 6, w: 5.6, trunk: 0.5, bare: 0.28, leaves: 0.6, branches: 0.5, forks: 3, rise: 25, bend: 0.4, sway: 0.5, voxel: 0.1, leaf: '#2b3b1a', leaf2: '#66743a', bark: '#3b3027', bark2: '#6a5a49', falls: false, fallRate: 3, fallSize: 0.16 },
  pine: { h: 7.5, w: 3.6, trunk: 0.3, bare: 0.14, leaves: 0.6, branches: 0.5, forks: 2, rise: -8, bend: 0.08, sway: 0.4, voxel: 0.1, leaf: '#22392a', leaf2: '#587a52', bark: '#3f2f26', bark2: '#74573f', falls: false, fallRate: 3, fallSize: 0.1 },
  birch: { h: 7, w: 3.4, trunk: 0.2, bare: 0.3, leaves: 0.5, branches: 0.5, forks: 3, rise: 45, bend: 0.3, sway: 0.7, voxel: 0.1, leaf: '#4b6326', leaf2: '#98a14a', bark: '#d8d4ca', bark2: '#2b2826', falls: false, fallRate: 3, fallSize: 0.13 },
  sakura: { h: 5, w: 6.4, trunk: 0.45, bare: 0.3, leaves: 0.75, branches: 0.6, forks: 3, rise: 20, bend: 0.55, sway: 0.5, voxel: 0.1, leaf: '#d9809f', leaf2: '#fbe0ea', bark: '#33241f', bark2: '#6d534b', falls: true, fallRate: 8, fallSize: 0.12 },
  palm: { h: 5.5, w: 4.8, trunk: 0.26, bare: 0, leaves: 0.6, branches: 0.5, forks: 3, rise: 30, bend: 0.5, sway: 0.7, voxel: 0.08, leaf: '#2c5122', leaf2: '#748a3c', bark: '#65533f', bark2: '#94815f', falls: false, fallRate: 1, fallSize: 0.25 },
};
export const defaultTree = (type: TreeType, seed = 1): TreeLook => ({ type, ...START[type], seed, turn: 0 });

/** Voxels of a tree are at least this big, so that shooting at large ones stays quick. */
export const treeVoxel = (t: TreeLook) => Math.max(t.voxel, Math.cbrt((t.h * t.w * t.w) / 330000));

/** In the colours of a tree: branches and leaves don't stop players, the trunk does. */
export const SOFT = 0x2000000;
const FULL = 0x1000000;
const ROOT = 0.4; // metres the trunk goes into the ground

/** A model of a tree. The middle of its trunk on the ground is at (x, y, z), metres from its corner. */
export interface TreeShape extends Shape {
  x: number;
  y: number;
  z: number;
  voxel: number;
}

type P3 = [number, number, number];
const ca = new THREE.Color(), cb = new THREE.Color();
const mix = (a: string, b: string, t: number, shade: number) => ca.set(a).lerp(cb.set(b), Math.min(1, Math.max(0, t))).multiplyScalar(shade).getHex();
const lerp = (a: P3, b: P3, t: number): P3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const OFF = 512, key = (x: number, y: number, z: number) => x + OFF + 1024 * (z + OFF) + 1048576 * (y + 64);

/** What tells the kinds apart, but for palms. Angles in radians. */
const GROWTH = {
  /** limbs: how many; per: branches on a metre of them; thick: of the limbs, of the trunk; crook: how they zigzag; leaves: how many, and how far from the twig, metres */
  oak: { limbs: [5, 14], per: 2.2, open: 0.85, thick: 0.4, crook: 0.95, leaves: 3.2, reach: 0.34, top: 0.72, thin: 0.42 },
  sakura: { limbs: [5, 12], per: 2.5, open: 0.8, thick: 0.5, crook: 0.75, leaves: 4, reach: 0.32, top: 0.6, thin: 0.5 },
  birch: { limbs: [9, 24], per: 2.4, open: 0.65, thick: 0.3, crook: 0.4, leaves: 2.4, reach: 0.26, top: 0.97, thin: 0.2 },
  pine: { limbs: [18, 80], per: 3.2, open: 0.95, thick: 0.17, crook: 0.18, leaves: 2.5, reach: 0.17, top: 0.985, thin: 0.12 },
} as const;

export function treeShape(t: TreeLook): TreeShape {
  const v = treeVoxel(t), cells = new Map<number, number>(), rnd = (k: number, n = 0) => hash3(k, n, 5, t.seed + 17);
  const put = (x: number, y: number, z: number, c: number) => cells.set(key(x, y, z), c | FULL);
  const cell = (p: P3): P3 => [Math.floor(p[0] / v), Math.floor(p[1] / v), Math.floor(p[2] / v)];
  /** Fills the voxels of a box whose middles `inside` accepts. */
  const fill = (lo: P3, hi: P3, paint: (x: number, y: number, z: number, i: number, j: number, k: number) => number | null) => {
    const [a, b] = [cell(lo), cell(hi)];
    for (let j = a[1]; j <= b[1]; j++) for (let k = a[2]; k <= b[2]; k++) for (let i = a[0]; i <= b[0]; i++) {
      const c = paint((i + 0.5) * v, (j + 0.5) * v, (k + 0.5) * v, i, j, k);
      if (c !== null) put(i, j, k, c);
    }
  };
  const bark = (x: number, y: number, z: number, at: P3, i: number, j: number, k: number) => {
    const a = Math.atan2(z - at[2], x - at[0]), grain = 0.92 + 0.16 * hash3(i, j, k, 2);
    if (t.type === 'birch') return mix(t.bark, t.bark2, noise(a * 1.1 + 9, y * 7, 4, t.seed) > 0.66 ? 1 : 0.08 * hash3(i, j, k, 3), grain);
    if (t.type === 'palm') return mix(t.bark, t.bark2, Math.floor(y / Math.max(0.2, 2 * v)) & 1 ? 0.85 : 0.15, grain);
    return mix(t.bark, t.bark2, noise(a * 2.2 + 9, y * 1.1 + 9, 4, t.seed) * 1.5 - 0.25, grain);
  };
  /** A round piece of wood from a to b. */
  const wood = (a: P3, b: P3, ra: number, rb: number, soft: boolean) => {
    const R = Math.max(ra, rb) + v, d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], len = d[0] ** 2 + d[1] ** 2 + d[2] ** 2 || 1;
    fill([Math.min(a[0], b[0]) - R, Math.min(a[1], b[1]) - (soft ? R : 0), Math.min(a[2], b[2]) - R], [Math.max(a[0], b[0]) + R, Math.max(a[1], b[1]) + (soft ? R : 0), Math.max(a[2], b[2]) + R], (x, y, z, i, j, k) => {
      const s = Math.min(1, Math.max(0, ((x - a[0]) * d[0] + (y - a[1]) * d[1] + (z - a[2]) * d[2]) / len)), at = lerp(a, b, s);
      if (Math.hypot(x - at[0], y - at[1], z - at[2]) > Math.max(ra + (rb - ra) * s, 0.72 * v)) return null;
      return bark(x, y, z, at, i, j, k) | (soft ? SOFT : 0);
    });
  };
  /** One voxel after the other from a to b, side to side, so that it holds together. */
  const line = (a: P3, b: P3, paint: (s: number, i: number, j: number, k: number) => number) => {
    const n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) / v * 3) + 1, now = cell(a);
    for (let q = 0; q <= n; q++) {
      const to = cell(lerp(a, b, q / n));
      for (const e of [0, 2, 1]) while (now[e] !== to[e]) {
        now[e] += Math.sign(to[e] - now[e]);
        put(...now, paint(q / n, ...now) | SOFT);
      }
      if (!q) put(...now, paint(0, ...now) | SOFT);
    }
  };
  const low = t.bare * t.h, crown = t.h - low, half = t.w / 2;
  let state = (t.seed + 1) * 7919;
  /** The next of a row of random numbers, 0–1. */
  const roll = () => {
    state = (state + 0x6d2b79f5) | 0;
    let q = Math.imul(state ^ (state >>> 15), 1 | state);
    q = (q + Math.imul(q ^ (q >>> 7), 61 | q)) ^ q;
    return ((q ^ (q >>> 14)) >>> 0) / 4294967296;
  };
  const leaf = (light: number, shade: number, i: number, j: number, k: number) => mix(t.leaf, t.leaf2, light + 0.4 * hash3(i, j, k, 9), shade * (0.88 + 0.2 * hash3(i, j, k, 8))) | SOFT;
  const twigWood = (i: number, j: number, k: number) => mix(t.bark, t.bark2, t.type === 'birch' ? 0.9 : 0.3 * hash3(i, j, k, 3), 0.85) | SOFT;
  /** Leaves grow on twigs from voxel to voxel, so that they hold together, with gaps between them. */
  const foliage = (twigs: P3[][], count: number, reach: number, down: number) => {
    const deep = Math.max(2, Math.round(reach / v)), total = twigs.reduce((n, q) => n + q.length, 0), mid = low + crown / 2, axis = cell(stem(mid));
    for (const twig of twigs) {
      const tint = 0.3 * roll(), grown: [number, number, number, number][] = twig.map(([x, y, z]) => [x, y, z, 0]);
      let left = Math.round((count * twig.length) / total + roll() - 0.5);
      for (let tries = left * 7; left > 0 && tries > 0; tries--) {
        const [x, y, z, far] = grown[Math.floor(roll() * grown.length)];
        if (far >= deep) continue;
        const way = roll(), side = Math.floor(roll() * 4);
        const i = x + (way > down ? [1, -1, 0, 0][side] : 0), k = z + (way > down ? [0, 0, 1, -1][side] : 0), j = y + (way > down ? 0 : way < down * 0.62 ? -1 : 1);
        if (cells.has(key(i, j, k))) continue;
        const near = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]].reduce((n, [a, b, c]) => n + Number(cells.has(key(i + a, j + b, k + c))), 0);
        if (near > (roll() < 0.4 ? 3 : 2)) continue;
        // dark inside the crown, light outside and on top
        const out = Math.min(1, Math.hypot(((i - axis[0]) * v) / half, ((j + 0.5) * v - mid) / (crown / 2), ((k - axis[2]) * v) / half)), high = ((j + 0.5) * v - low) / crown;
        const dark = t.type === 'sakura' ? 0.74 : 0.5; // light comes through blossoms
        put(i, j, k, leaf(tint + 0.3 * out * high, dark + (0.95 - dark) * out * out + (t.type === 'sakura' ? 0.12 : 0.2) * high, i, j, k));
        grown.push([i, j, k, far + 1]);
        left--;
      }
    }
  };

  // the trunk, a curve
  const spin = (t.turn * Math.PI) / 180, round = (a: number, r: number): [number, number] => [Math.cos(a - spin) * r, Math.sin(a - spin) * r];
  const [bx, bz] = round(rnd(1) * 6.28, t.bend * t.h);
  const stem = (y: number): P3 => {
    const s = Math.max(0, y / t.h), a = t.type === 'palm' ? 0.38 * s * s : 0.16 * Math.sin(s * 4.4) * (1 - 0.4 * s), b = t.type === 'palm' ? 0.1 * Math.sin(s * 3.1) : 0.09 * Math.sin(s * 6.5) * s;
    return [bx * a - bz * b, y, bz * a + bx * b];
  };
  const stand = (top: number, thin: number) => {
    const n = Math.max(6, Math.ceil(top / 0.3)), r = t.trunk / 2;
    const thick = (y: number) => r * (1 + (thin - 1) * Math.max(0, y / top)) * (1 + (t.type === 'palm' ? 0.35 : 0.55) * Math.exp(-Math.max(0, y) / (r * 1.6)));
    wood(stem(-ROOT), stem(0), thick(0), thick(0), false);
    for (let i = 0; i < n; i++) wood(stem((i / n) * top), stem(((i + 1) / n) * top), thick((i / n) * top), thick(((i + 1) / n) * top), false);
  };

  const UP = new THREE.Vector3(0, 1, 0), rise = (t.rise * Math.PI) / 180;
  if (t.type === 'palm') {
    const top = Math.max(t.h * 0.6, t.h - half * 0.35), c = stem(top), n = Math.round(7 + 26 * t.branches);
    if (t.leaves) for (let q = 0; q < n; q++) {
      // rings of fronds on top of each other; those of the lowest one are dry
      const ring = q % t.forks, up = t.forks > 1 ? 1 - ring / (t.forks - 1) : 0.5, dry = t.forks > 2 && up === 0 ? 0.7 : 0;
      const a = q * 2.4 + 0.5 * roll(), long = half * (0.95 + 0.25 * roll()) * (1 - 0.15 * dry), [dx, dz] = round(a, 1);
      const steps = Math.ceil(long / v), tint = 0.25 * roll();
      let angle = rise + (up - 0.5) * 1.5 + 0.2 * (roll() - 0.5), p: P3 = [...c];
      const fall = (1.5 + 0.7 * roll()) / steps, paint = (light: number, i: number, j: number, k: number) => (dry ? mix(t.bark, t.leaf2, 0.3 * hash3(i, j, k, 9) + 0.2, 0.85) | SOFT : leaf(light, 0.62 + 0.3 * up + 0.1 * tint, i, j, k));
      for (let i = 0; i < steps; i++) {
        const s = i / steps, e: P3 = [p[0] + dx * Math.cos(angle) * v, p[1] + Math.sin(angle) * v, p[2] + dz * Math.cos(angle) * v];
        angle -= fall * (0.4 + 1.2 * s) * (angle < -1.4 ? 0 : 1);
        const wide = half * 0.3 * Math.sin(Math.PI * Math.min(1, 0.12 + s * 0.88)) ** 0.8;
        // narrow leaflets on both sides, slanted outwards, hanging
        if (s > 0.12) for (const side of [-1, 1]) if ((i + (side > 0 ? 1 : 0)) % 2 === 0 && roll() < 0.35 + 0.75 * t.leaves) {
          const w = wide * (0.75 + 0.35 * roll());
          line(p, [p[0] - dz * side * w + dx * w * 0.7, p[1] - w * (0.35 + 0.6 * roll()), p[2] + dx * side * w + dz * w * 0.7], (u, x, y, z) => paint(tint + 0.35 * u, x, y, z));
        }
        line(p, e, (_u, x, y, z) => paint(0.55 + tint, x, y, z));
        p = e;
      }
    }
    stand(top + v, 0.62);
    if (t.leaves) for (let q = 0; q < 5; q++) { // coconuts
      const [x, z] = round(q * 1.3 + rnd(3), t.trunk * 0.4 + 0.8 * v), r = Math.max(0.1, 1.1 * v), p: P3 = [c[0] + x, top - r, c[2] + z];
      fill([p[0] - r, p[1] - r, p[2] - r], [p[0] + r, p[1] + r, p[2] + r], (a, b, d, i, j, k) => (Math.hypot(a - p[0], b - p[1], d - p[2]) > r ? null : mix('#3d2a1c', '#5c422c', hash3(i, j, k, 4), 1) | SOFT));
    }
    return dense(cells, v);
  }

  const kind = t.type, broad = kind === 'oak' || kind === 'sakura', g = GROWTH[kind], twigs: P3[][] = [], most = t.h - v;
  /** A branch with all that grows on it. */
  const branch = (from: P3, way: THREE.Vector3, len: number, r: number, level: number) => {
    const n = Math.max(2, Math.ceil(len / (3 * v))), roof = most - 0.16 * crown * roll(), d = way.clone(), pts: P3[] = [from], ways = [d.clone()], own: P3[] = [], crook = (g.crook * (0.4 + 1.2 * t.bend)) / Math.sqrt(n);
    for (let i = 0; i < n; i++) {
      const s = i / n, a = pts[i];
      d.x += crook * (roll() - 0.5) * 2;
      d.z += crook * (roll() - 0.5) * 2;
      d.y += crook * (roll() - 0.5) * 1.4 + (kind === 'oak' ? 0.3 : kind === 'sakura' ? (level > 1 ? -0.7 : 0.1) : kind === 'pine' ? (level > 1 ? -0.3 : s < 0.6 ? -0.45 : 0.9) : level > 1 ? -1.9 : -0.35) / n;
      d.normalize();
      const b: P3 = [a[0] + (d.x * len) / n, a[1] + ((d.y * len) / n) * (d.y > 0 ? Math.min(1, Math.max(0, roof - a[1]) / (0.1 * crown)) : 1), a[2] + (d.z * len) / n], ra = r * (1 - 0.8 * s), rb = r * (1 - 0.8 * (s + 1 / n));
      if (ra > 0.7 * v) wood(a, b, ra, rb, true);
      const bare = level < t.forks && s < 0.55;
      line(a, b, (_u, x, y, z) => {
        if (!bare && (level > 1 || s > 0.3)) own.push([x, y, z]);
        return ra > 0.7 * v ? bark((x + 0.5) * v, (y + 0.5) * v, (z + 0.5) * v, a, x, y, z) : twigWood(x, y, z);
      });
      pts.push(b);
      ways.push(d.clone());
    }
    if (own.length) twigs.push(own);
    if (level >= t.forks || len < 4 * v) return;
    const count = Math.max(2, Math.round(Math.min(len, 3) * g.per * (0.45 + 1.1 * t.branches) * (level > 1 ? 0.9 : 1)));
    for (let c = 0; c < count; c++) {
      const s = 0.22 + (0.74 * (c + roll())) / count, i = Math.min(n - 1, Math.floor(s * n)), w = ways[i + 1], turn = kind === 'pine' ? (c & 1 ? 1 : -1) * Math.PI / 2 + 0.3 * (roll() - 0.5) : c * 2.4 + roll();
      // sideways from this branch; those of a pine lie in one plane
      const flat = new THREE.Vector3().crossVectors(w, UP);
      if (flat.lengthSq() < 0.01) flat.set(1, 0, 0);
      const out = flat.normalize().applyAxisAngle(w, kind === 'pine' ? (turn > 0 ? 0 : Math.PI) + 0.25 * (roll() - 0.5) : turn), open = g.open * (0.8 + 0.4 * roll());
      const dir = w.clone().multiplyScalar(Math.cos(open)).addScaledVector(out, Math.sin(open)).normalize();
      branch(lerp(pts[i], pts[i + 1], s * n - i), dir, len * (0.62 - 0.36 * s) * (0.8 + 0.4 * roll()), r * (1 - 0.75 * s) * 0.6, level + 1);
    }
  };
  const [few, many] = g.limbs, size = Math.min(1.4, Math.max(0.6, crown / 5)), n = Math.max(3, Math.round((few + (many - few) * t.branches) * (broad ? 1 : size)));
  for (let q = 0; q < n; q++) {
    const s = (q + 0.5 * roll()) / n, y = low + crown * (kind === 'oak' ? 0.68 * s : kind === 'sakura' ? 0.5 * s : 0.95 * s), high = Math.min(1, Math.max(0, (y - low) / crown));
    // the higher, the steeper
    const up = broad ? rise + (1.35 - rise) * s ** 1.7 : kind === 'birch' ? rise + (1.3 - rise) * high ** 2.2 : rise + (0.8 - rise) * high ** 4, el = Math.max(-1.2, Math.min(1.5, up + 0.25 * (roll() - 0.5)));
    const wide = kind === 'sakura' ? 1 : kind === 'oak' ? 0.86 + 0.2 * Math.sin(Math.PI * s) : kind === 'birch' ? Math.sin(Math.PI * (0.22 + 0.7 * high)) ** 0.8 : (1 - high) ** 0.85 + 0.05;
    const len = Math.min((half * wide * (0.85 + 0.25 * roll())) / Math.max(0.35, Math.cos(el)), ((t.h - y) / Math.max(0.12, Math.sin(el))) * 0.97), [x, z] = round(q * 2.4 + 0.5 * roll(), Math.cos(el));
    branch(stem(y), new THREE.Vector3(x, Math.sin(el), z), Math.max(2 * v, len), t.trunk * g.thick * (1 - 0.6 * high), 1);
  }
  const top = low + crown * g.top;
  stand(top, g.thin);
  if (kind === 'pine') twigs.push(Array.from({ length: 6 }, (_, i) => cell(stem(top - i * v))));
  if (broad) for (let q = 0; q < 6; q++) { // its roots
    const a = q * 1.05 + 0.6 * roll(), r = t.trunk / 2, [x, z] = round(a, r * (2 + 0.9 * roll()));
    wood([0, r * 0.9, 0], [x, -0.05, z], r * 0.5, r * 0.18, false);
  }
  if (t.leaves) foliage(twigs, Math.min(17000, (g.leaves * 1.5 * t.leaves ** 1.2 * Math.PI * half * crown) / (v * v)), g.reach, broad ? 0.4 : kind === 'birch' ? 0.62 : 0.3);
  return dense(cells, v);
}

/** Only what holds together with the foot of the trunk. */
function dense(cells: Map<number, number>, v: number): TreeShape {
  const at = (k: number): P3 => [(k % 1024) - OFF, Math.floor(k / 1048576) - 64, (Math.floor(k / 1024) % 1024) - OFF];
  let foot = Infinity;
  for (const k of cells.keys()) foot = Math.min(foot, at(k)[1]);
  const seen = new Set<number>(), queue: number[] = [], lo: P3 = [Infinity, foot, Infinity], hi: P3 = [-Infinity, -Infinity, -Infinity];
  for (const k of cells.keys()) if (at(k)[1] === foot) {
    seen.add(k);
    queue.push(k);
  }
  for (let k = queue.pop(); k !== undefined; k = queue.pop()) {
    at(k).forEach((c, i) => {
      lo[i] = Math.min(lo[i], c);
      hi[i] = Math.max(hi[i], c);
    });
    for (const d of [1, 1024, 1048576]) for (const q of [k - d, k + d]) if (cells.has(q) && !seen.has(q)) {
      seen.add(q);
      queue.push(q);
    }
  }
  const nx = hi[0] - lo[0] + 1, ny = hi[1] - lo[1] + 1, nz = hi[2] - lo[2] + 1, out = new Uint32Array(nx * ny * nz);
  for (const k of seen) {
    const [x, y, z] = at(k);
    out[x - lo[0] + nx * (z - lo[2] + nz * (y - lo[1]))] = cells.get(k)!;
  }
  return { nx, ny, nz, cells: out, voxel: v, x: -lo[0] * v, y: -lo[1] * v, z: -lo[2] * v };
}

/** How strongly all trees answer to the wind. */
const wind = { value: 1 };
onConfig(() => (wind.value = CONFIG.objects.tree.wind / 100));

/**
 * Trees in the wind. `aSway.x` says how high up a vertex is: the whole tree leans and rocks.
 * `aSway.y` says how far out on the branches: these go up and down on their own, and the leaves flutter.
 */
function swaying<T extends THREE.Material>(mat: T): T {
  mat.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, { uBreeze: AIR.wind, uGust: AIR.phase, uTree: wind, ...JOLTS, ...needed });
    s.vertexShader = `${JOLT}uniform vec4 uBreeze; uniform float uGust, uTree; attribute vec2 aSway;\n${s.vertexShader}`.replace('#include <begin_vertex>', `#include <begin_vertex>
      vec2 root = modelMatrix[3].xz, dir = uBreeze.xy, across = vec2(-dir.y, dir.x), sway = aSway * uTree;
      float down = dot(root, dir), side = dot(root, across);
      float wave = sin(down * 0.6 + side * 0.15 - uGust) + 0.4 * sin(down * 1.3 + side * 1.9 - uGust * 2.2);
      transformed.xz += sway.x * (dir * (uBreeze.z * 0.45 + uBreeze.w * 0.95 * wave) + across * uBreeze.w * 0.4 * sin(side + down * 0.7 - uGust * 1.6));
      // gusts run through the crown
      vec2 at = position.xz + root;
      float gust = dot(at, dir) * 1.1 + dot(at, across) * 0.7 + position.y * 0.5, bough = sin(gust - uGust * 1.4) + 0.5 * sin(gust * 2.3 - uGust * 3.0);
      transformed.y += sway.y * uBreeze.w * 0.42 * bough;
      transformed.xz += sway.y * dir * (uBreeze.z * 0.12 + uBreeze.w * 0.4 * sin(gust * 1.3 - uGust * 2.0));
      transformed += sway.y * uBreeze.w * 0.14 * sin(position.yzx * 5.0 - uGust * 7.0);
      if (uJoltN > 0.0) {
        // an explosion: the whole tree leans away and swings back, the branches faster, and the leaves tremble
        vec3 P = position + modelMatrix[3].xyz, one = jolts(P, 0.7), many = jolts(P, 1.7);
        transformed.xz += aSway.x * 1.1 * one.xz;
        transformed += aSway.y * (0.9 * many + 0.35 * length(many) * sin(position.yzx * 7.0 + uJolt[0].w * 26.0));
      }`);
  };
  mat.customProgramCacheKey = () => 'tree-shadow';
  return mat;
}
export const treeMat = cutaway(swaying(new THREE.MeshLambertMaterial({ vertexColors: true })), 'tree', treeCut);
/** The same movement for a material that only says where trees are. */
export const treeDepth = <T extends THREE.Material>(mat: T): T => cutaway(swaying(mat), 'tree-depth', treeCut);
export const treeShadow = swaying(new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking }));

const bends = new WeakMap<TreeShape, { high: Float64Array; wide: Float64Array }>();
/** Tells the vertices of a tree how much they move. */
export function addSway(geo: THREE.BufferGeometry, s: TreeShape, sway: number): THREE.BufferGeometry {
  const p = geo.getAttribute('position').array, n = p.length / 3, out = new Float32Array(n * 2), v = s.voxel, big = Math.min(2, (s.ny * v - s.y) / 4), w = s.nx + 1;
  let m = bends.get(s);
  if (!m) bends.set(s, (m = { high: new Float64Array((s.ny + 1) * 2).fill(NaN), wide: new Float64Array(w * (s.nz + 1)).fill(NaN) }));
  const { high, wide } = m;
  for (let i = 0; i < n; i++) {
    // all corners are on the grid, so each height and distance is worked out only once
    const x = p[3 * i], y = p[3 * i + 1], z = p[3 * i + 2], h = 2 * Math.round(y / v), k = Math.round(x / v) + w * Math.round(z / v);
    if (Number.isNaN(high[h])) {
      const up = Math.max(0, (y - s.y) / (s.ny * v - s.y));
      high[h] = up ** 1.6;
      high[h + 1] = up ** 0.5;
    }
    if (Number.isNaN(wide[k])) wide[k] = Math.min(1, Math.hypot(x - s.x, z - s.z) / ((Math.max(s.nx, s.nz) * v) / 2)) ** 1.3;
    out[i * 2] = sway * high[h] * big;
    out[i * 2 + 1] = sway * high[h + 1] * wide[k] * big;
  }
  geo.setAttribute('aSway', new THREE.BufferAttribute(out, 2));
  return geo;
}

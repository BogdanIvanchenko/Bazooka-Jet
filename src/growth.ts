import * as THREE from 'three';
import { noise } from './paint';
import type { Shape } from './scatter';
import type { TreeLook } from './tree';
import { hash3 } from './voxel';

/** How trees grow. Other processor cores do this too, so nothing here needs the page; what trees are drawn with is in tree.ts. */

/** Voxels of a tree are at least this big, so that shooting at large ones stays quick. */
export const treeVoxel = (t: TreeLook) => Math.max(t.voxel, Math.cbrt((t.fallen ? (0.71 * t.h + t.w) ** 2 * (0.7 * t.w + 0.5) : t.h * t.w * t.w) / 330000));

/** In the colours of a tree: branches and leaves don't stop players, the trunk does. */
export const SOFT = 0x2000000;
const FULL = 0x1000000;
const ROOT = 0.4; // metres the trunk goes into the ground
const DEEP = 0.35; // … and the roots of a fallen one

/** A model of a tree. The middle of its trunk on the ground is at (x, y, z), metres from its corner. */
export interface TreeShape extends Shape {
  x: number;
  y: number;
  z: number;
  voxel: number;
  /** Of a fallen tree: the way its trunk points, which way is up from the ground it lies on, and how thick it is. */
  lying?: { way: P3; up: P3; r: number };
}

type P3 = [number, number, number];
const ca = new THREE.Color(), cb = new THREE.Color();
const mix = (a: string, b: string, t: number, shade: number) => ca.set(a).lerp(cb.set(b), Math.min(1, Math.max(0, t))).multiplyScalar(shade).getHex();
const lerp = (a: P3, b: P3, t: number): P3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const OFF = 512, key = (x: number, y: number, z: number) => x + OFF + 1024 * (z + OFF) + 1048576 * (y + OFF);

/** What tells the kinds with branches that fork apart. Angles in radians. */
const GROWTH = {
  /** limbs: how many; per: branches on a metre of them; thick: of the limbs, of the trunk; crook: how they zigzag; leaves: how many, and how far from the twig, metres */
  oak: { limbs: [5, 14], per: 2.2, open: 0.85, thick: 0.4, crook: 0.95, leaves: 3.2, reach: 0.34, top: 0.72, thin: 0.42 },
  sakura: { limbs: [5, 12], per: 2.5, open: 0.8, thick: 0.5, crook: 0.75, leaves: 4, reach: 0.32, top: 0.6, thin: 0.5 },
  birch: { limbs: [9, 24], per: 2.4, open: 0.65, thick: 0.3, crook: 0.4, leaves: 2.4, reach: 0.26, top: 0.97, thin: 0.2 },
  umbrella: { limbs: [3, 15], per: 2.6, open: 0.85, thick: 0.34, crook: 0.6, leaves: 3.1, reach: 0.22, top: 0.25, thin: 0.5 },
  pine: { limbs: [18, 80], per: 3.2, open: 0.95, thick: 0.17, crook: 0.18, leaves: 2.5, reach: 0.17, top: 0.985, thin: 0.12 },
} as const;

const PRESS = 0.35; // metres above the ground: closer than this, what is under a fallen tree is pressed flat
/** How the parts of a tree lie once it has fallen, on ground that rises by `slope` degrees the way it points. */
function layer(t: TreeLook, slope: number) {
  const a = (t.turn * Math.PI) / 180, b = (slope * Math.PI) / 180, side: P3 = [Math.cos(a), 0, -Math.sin(a)], way: P3 = [Math.sin(a) * Math.cos(b), Math.sin(b), Math.cos(a) * Math.cos(b)], up: P3 = [-Math.sin(a) * Math.sin(b), Math.cos(b), -Math.cos(a) * Math.sin(b)];
  const roll = hash3(1, 0, 5, t.seed + 17) * 6.28, c = Math.cos(roll), s = Math.sin(roll), flip = t.seed % 2 ? 1 : -1, r = t.trunk / 2;
  /** From the standing tree. It is bent sideways, and its crown holds it up a little. What is too low is pressed flat, unless it is `free`. */
  const lay = (p: P3, free = false): P3 => {
    const u = flip * (p[0] * c + p[2] * s), h = r + 0.06 * Math.max(0, p[1]) - p[0] * s + p[2] * c, n = free || h > PRESS ? h : PRESS * Math.exp((h - PRESS) / PRESS);
    return [0, 1, 2].map((k) => side[k] * u + way[k] * p[1] + up[k] * n) as P3;
  };
  const dot = (p: P3, q: P3) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
  return { lay, side, way, up, r, above: (p: P3) => dot(p, up), along: (p: P3) => dot(p, way), beside: (p: P3) => dot(p, side) };
}

export function treeShape(look: TreeLook, slope = 0): TreeShape {
  const t = look.bald ? { ...look, leaves: 0 } : look, down = t.fallen ? layer(t, slope) : null, lay = (p: P3): P3 => (down ? down.lay(p) : p);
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
    const grain = 0.92 + 0.16 * hash3(i, j, k, 2);
    let a = Math.atan2(z - at[2], x - at[0]);
    if (down) { // around the trunk, and along it
      const p: P3 = [x, y, z];
      a = Math.atan2(down.above(p) - down.above(at), down.beside(p) - down.beside(at));
      y = Math.max(0, down.along(p));
    }
    if (t.type === 'birch') return mix(t.bark, t.bark2, noise(a * 1.1 + 9, y * 7, 4, t.seed) > 0.66 ? 1 : 0.08 * hash3(i, j, k, 3), grain);
    if (t.type === 'palm') return mix(t.bark, t.bark2, Math.floor(y / Math.max(0.2, 2 * v)) & 1 ? 0.85 : 0.15, grain);
    return mix(t.bark, t.bark2, noise(a * 2.2 + 9, y * 1.1 + 9, 4, t.seed) * 1.5 - 0.25, grain);
  };
  /** A round piece of wood from a to b. */
  const wood = (from: P3, to: P3, ra: number, rb: number, soft: boolean, free = false) => {
    const [a, b] = free && down ? [down.lay(from, true), down.lay(to, true)] : [lay(from), lay(to)], round = soft || !!down;
    const R = Math.max(ra, rb) + v, d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], len = d[0] ** 2 + d[1] ** 2 + d[2] ** 2 || 1;
    fill([Math.min(a[0], b[0]) - R, Math.min(a[1], b[1]) - (round ? R : 0), Math.min(a[2], b[2]) - R], [Math.max(a[0], b[0]) + R, Math.max(a[1], b[1]) + (round ? R : 0), Math.max(a[2], b[2]) + R], (x, y, z, i, j, k) => {
      if (down && down.above([x, y, z]) < -DEEP) return null;
      const s = Math.min(1, Math.max(0, ((x - a[0]) * d[0] + (y - a[1]) * d[1] + (z - a[2]) * d[2]) / len)), at = lerp(a, b, s);
      if (Math.hypot(x - at[0], y - at[1], z - at[2]) > Math.max(ra + (rb - ra) * s, 0.72 * v)) return null;
      return bark(x, y, z, at, i, j, k) | (soft ? SOFT : 0);
    });
  };
  /** One voxel after the other from a to b, side to side, so that it holds together. */
  const line = (from: P3, to: P3, paint: (s: number, i: number, j: number, k: number) => number) => {
    const a = lay(from), b = lay(to);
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
  const foliage = (twigs: P3[][], count: number, reach: number, hang: number) => {
    const deep = Math.max(2, Math.round(reach / v)), total = twigs.reduce((n, q) => n + q.length, 0), mid = low + crown / 2, axis = cell(lay(stem(mid))), tall = down ? Math.max(1, half) : crown, mean = down ? (axis[1] + 0.5) * v : mid;
    for (const twig of twigs) {
      const tint = 0.3 * roll(), grown: [number, number, number, number][] = twig.map(([x, y, z]) => [x, y, z, 0]);
      let left = Math.round((count * twig.length) / total + roll() - 0.5);
      for (let tries = left * 7; left > 0 && tries > 0; tries--) {
        const [x, y, z, far] = grown[Math.floor(roll() * grown.length)];
        if (far >= deep) continue;
        const way = roll(), side = Math.floor(roll() * 4);
        const i = x + (way > hang ? [1, -1, 0, 0][side] : 0), k = z + (way > hang ? [0, 0, 1, -1][side] : 0), j = y + (way > hang ? 0 : way < hang * 0.62 ? -1 : 1);
        if (cells.has(key(i, j, k)) || (down && down.above([(i + 0.5) * v, (j + 0.5) * v, (k + 0.5) * v]) < 0)) continue;
        const near = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]].reduce((n, [a, b, c]) => n + Number(cells.has(key(i + a, j + b, k + c))), 0);
        if (near > (roll() < 0.4 ? 3 : 2)) continue;
        // dark inside the crown, light outside and on top
        const out = Math.min(1, Math.hypot(((i - axis[0]) * v) / half, ((j + 0.5) * v - mean) / (crown / 2), ((k - axis[2]) * v) / half)), high = down ? Math.min(1, Math.max(0, down.above([(i + 0.5) * v, (j + 0.5) * v, (k + 0.5) * v]) / tall)) : ((j + 0.5) * v - low) / crown;
        const dark = t.type === 'sakura' ? 0.74 : 0.5; // light comes through blossoms
        put(i, j, k, leaf(tint + 0.3 * out * high, dark + (0.95 - dark) * out * out + (t.type === 'sakura' ? 0.12 : 0.2) * high, i, j, k));
        grown.push([i, j, k, far + 1]);
        left--;
      }
    }
  };

  // the trunk, a curve
  const spin = down ? 0 : (t.turn * Math.PI) / 180, round = (a: number, r: number): [number, number] => [Math.cos(a - spin) * r, Math.sin(a - spin) * r];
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
    if (down) torn();
  };
  /** The roots of a fallen tree stand up out of the ground, with the soil between them. */
  const torn = () => {
    const r = t.trunk / 2, far = 0.15 + 2.4 * r;
    for (let q = 0; q < 13; q++) {
      const a = q * 2.4 + 0.5 * rnd(q, 40), long = far * (0.75 + 0.6 * rnd(q, 41)), [x, z] = round(a, long * 0.6), [X, Z] = round(a + 0.5 * (rnd(q, 42) - 0.5), long);
      const mid: P3 = [x, -0.08 - 0.2 * r * rnd(q, 43), z];
      wood([0, 0.5 * r, 0], mid, 0.42 * r, 0.24 * r, false, true);
      wood(mid, [X, mid[1] + (rnd(q, 44) - 0.6) * 0.5 * far, Z], 0.24 * r, 0.07 * r, false, true);
    }
    const c = down!.lay([0, -0.1, 0], true), R = far * 1.1;
    fill([c[0] - R, c[1] - R, c[2] - R], [c[0] + R, c[1] + R, c[2] + R], (x, y, z, i, j, k) => {
      const p: P3 = [x, y, z], out = Math.hypot(down!.above(p) - down!.above(c), down!.beside(p)) / (far * (0.55 + 0.5 * noise(x * 4 + 9, y * 4 + 9, z * 4 + 9, t.seed))), deep = down!.along(p) + 0.1;
      if (out > 1 || Math.abs(deep) > (0.06 + 0.3 * r + v / 2) * (1.15 - out * 0.6) || down!.above(p) < -DEEP || cells.has(key(i, j, k))) return null;
      return mix('#3a2a1c', '#6b4f34', hash3(i, j, k, 12), 0.85 + 0.25 * hash3(i >> 1, j >> 1, k >> 1, 13));
    });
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
      const [x, z] = round(q * 1.3 + rnd(3), t.trunk * 0.4 + 0.8 * v), r = Math.max(0.1, 1.1 * v), p = lay([c[0] + x, top - r, c[2] + z]);
      fill([p[0] - r, p[1] - r, p[2] - r], [p[0] + r, p[1] + r, p[2] + r], (a, b, d, i, j, k) => (Math.hypot(a - p[0], b - p[1], d - p[2]) > r ? null : mix('#3d2a1c', '#5c422c', hash3(i, j, k, 4), 1) | SOFT));
    }
    return shape();
  }

  if (t.type === 'silvergrass') {
    // rings of blades: those in the middle stand, those outside arch over and hang
    const n = t.leaves ? Math.round((40 + 420 * t.leaves) * Math.min(1, 0.5 + t.trunk / 2)) : 0, rings = t.forks, foot = t.trunk / 2;
    for (let q = 0; q < n; q++) {
      const u = rings > 1 ? ((q % rings) + roll()) / rings : roll(), a = q * 2.4 + 0.9 * roll(), dry = roll() < 0.3 * t.branches;
      const from = foot * Math.sqrt(u) * (0.7 + 0.3 * roll()), to = Math.max(from, half * (0.05 + 0.95 * u) * (0.7 + 0.3 * roll())), top = (t.h - v) * (1 - 0.38 * u * u) * (0.7 + 0.3 * roll());
      // it starts steeply, and the more it bends, the further its tip comes down again
      const steep = 1 + Math.max(0, t.rise + 40) / 150, over = 0.8 + t.bend * (0.1 + 0.8 * u) * (0.3 + roll()) + (dry ? 0.4 : 0), peak = Math.sin(Math.min(1, over) * Math.PI / 2), side = (roll() - 0.5) * 0.5 * to;
      const at = (s: number): P3 => {
        const r = from + (to - from) * s ** steep, [x, z] = round(a, r), [sx, sz] = round(a + Math.PI / 2, side * s * s);
        return [x + sx, (top * Math.sin((s * over * Math.PI) / 2)) / peak, z + sz];
      };
      const tint = 0.35 * roll(), steps = Math.max(6, Math.ceil(top / 0.14));
      const green = (i: number, j: number, k: number) => {
        const y = Math.max(0, ((j + 0.5) * v) / t.h), low = Math.min(1, Math.max(0, (t.bare + 0.12 - y) / 0.24));
        if (dry) return mix(t.leaf2, '#cdbd86', 0.5 + 0.5 * hash3(q, 1, 1, 9), 0.7 + 0.3 * y);
        if (hash3(i, j, k, 6) < low) return mix(t.bark, t.bark2, 0.25 * hash3(q, 2, 2, 9) + 0.9 * y / Math.max(0.1, t.bare), 0.65 + 0.35 * hash3(q, 3, 3, 9));
        return leaf(1.6 * tint + 0.5 * y, (0.5 + 0.5 * y) * (0.72 + 0.4 * hash3(q, 3, 3, 9)), q, j >> 2, 0);
      };
      const [fx, fz] = round(a, from);
      line([fx, -ROOT, fz], at(0), (_u, i, j, k) => green(i, j, k));
      for (let s = 0; s < steps; s++) line(at(s / steps), at((s + 1) / steps), (_u, i, j, k) => green(i, j, k));
    }
    // what is left of it without any blades
    if (!n) for (let q = 0; q < 30; q++) {
      const [x, z] = round(q * 2.4, foot * Math.sqrt(q / 30));
      line([x, -ROOT, z], [x, 0.08 + 0.12 * roll(), z], (_u, i, j, k) => mix(t.bark, t.bark2, hash3(i, j, k, 3), 0.8));
    }
    return dense(cells, v);
  }
  if (t.type === 'evergreen') {
    const fork = 2 + Math.round(2 * t.branches), each = Array.from({ length: t.forks }, (_, i) => fork ** i).reduce((a, b) => a + b); // with all that grow on it
    const shoots = Math.round(Math.min(1100 / each, (14 + 60 * t.branches) * Math.min(2.5, Math.max(0.5, half * half + 0.3 * t.h)))), needles: { p: P3; d: P3; s: number; tint: number }[] = [];
    /** A shoot that curves upwards; needles come later, so that they don't hide the wood. */
    const shoot = (from: P3, to: P3, level: number) => {
      const long = Math.hypot(to[0] - from[0], to[1] - from[1], to[2] - from[2]), n = Math.max(3, Math.ceil(long / (2.5 * v))), tint = 0.25 * roll(), off: P3 = [0, 1, 2].map(() => (roll() - 0.5) * 0.5 * t.bend * long) as P3;
      const at = (s: number): P3 => {
        const w = Math.sin(Math.PI * s), p = lerp(from, to, s);
        return [p[0] + off[0] * w, Math.max(0.5 * v, p[1] + 0.4 * off[1] * w - 0.12 * long * w), p[2] + off[2] * w];
      };
      for (let i = 0; i < n; i++) {
        const a = at(i / n), b = at((i + 1) / n), s = (i + 0.5) / n, l = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) || 1;
        line(a, b, (_u, x, y, z) => (t.leaves && s > (level > 1 ? 0.35 : 0.6) ? leaf(0.3 + 0.7 * s, 0.9, x, y, z) : mix(t.bark, t.bark2, 0.5 * s + 0.5 * hash3(x, y, z, 3), 0.8)));
        if (level > 1 || s > 0.25) needles.push({ p: lerp(a, b, 0.5), d: [(b[0] - a[0]) / l, (b[1] - a[1]) / l, (b[2] - a[2]) / l], s: level > 1 || s > 0.5 ? s : 0.3 * s, tint });
      }
      if (level < t.forks) for (let c = 0; c < fork; c++) {
        const s = 0.35 + (0.5 * (c + roll())) / fork, p = at(s), a = Math.atan2(to[2] - from[2], to[0] - from[0]) + (c & 1 ? 1 : -1) * (0.5 + 0.6 * roll()), r = long * (0.4 - 0.2 * s) * (0.7 + 0.5 * roll());
        shoot(p, [p[0] + Math.cos(a) * r * 0.8, Math.min(most, p[1] + r * (0.35 + 0.6 * roll())), p[2] + Math.sin(a) * r * 0.8], level + 1);
      }
    };
    const most = t.h - v, low = Math.sin(rise);
    for (let q = 0; q < shoots; q++) {
      // evenly over a dome; a few stick out of it
      const up = Math.min(1, low + (1 - low) * ((q + roll()) / shoots) ** 1.15), flat = Math.sqrt(Math.max(0, 1 - up * up)), tall = 0.66 + 0.12 * roll(), [x, z] = round(q * 2.4 + 0.5 * roll(), half * flat * (0.76 + 0.16 * roll()));
      const [fx, fz] = round(q * 2.4, t.trunk * 0.5 * roll());
      const end: P3 = [x, Math.max(t.bare * t.h * 0.5 + 2 * v, most * tall * Math.max(0.1, up ** 0.7)), z], tip = t.h * (roll() < 0.35 ? 0.22 + 0.12 * roll() : 0.12);
      shoot([fx, t.h * 0.12 * roll(), fz], end, 1);
      // its young tip stands up
      shoot(end, [x * (1 + (0.5 * tip) / half), Math.min(most, end[1] + tip), z * (1 + (0.5 * tip) / half)], 4);
    }
    if (t.leaves) for (const { p, d, s, tint } of needles) {
      if (p[1] < t.bare * t.h) continue;
      const out = Math.min(1, Math.hypot(p[0] / half, p[1] / t.h, p[2] / half)), many = Math.floor(Math.min(8 * t.leaves, 15000 / needles.length) + roll()), long = (1.5 + 1.5 * roll()) * Math.max(v, 0.035) * (1.25 - 0.75 * s);
      for (let c = 0; c < many; c++) {
        // all around the shoot, slanted towards its tip
        const w = new THREE.Vector3(roll() - 0.5, roll() - 0.5, roll() - 0.5).cross(new THREE.Vector3(...d)).normalize(), e: P3 = [p[0] + (w.x + 0.75 * d[0]) * long, Math.min(most, Math.max(0.5 * v, p[1] + (w.y + 0.75 * d[1]) * long)), p[2] + (w.z + 0.75 * d[2]) * long];
        line(p, e, (u, i, j, k) => leaf(tint + 0.55 * s * out + 0.25 * u, 0.4 + 0.45 * out * out + 0.2 * u, i, j, k));
      }
    }
    stand(t.h * 0.55, 0.4);
    return dense(cells, v);
  }

  const kind = t.type, umbrella = kind === 'umbrella', broad = kind === 'oak' || kind === 'sakura' || umbrella, g = GROWTH[kind], twigs: P3[][] = [], most = t.h - v;
  /** A branch with all that grows on it. */
  const branch = (from: P3, way: THREE.Vector3, len: number, r: number, level: number) => {
    const n = Math.max(2, Math.ceil(len / (3 * v))), roof = most - 0.16 * crown * roll(), d = way.clone(), pts: P3[] = [from], ways = [d.clone()], own: P3[] = [], crook = (g.crook * (0.4 + 1.2 * t.bend)) / Math.sqrt(n);
    for (let i = 0; i < n; i++) {
      const s = i / n, a = pts[i];
      d.x += crook * (roll() - 0.5) * 2;
      d.z += crook * (roll() - 0.5) * 2;
      d.y += crook * (roll() - 0.5) * 1.4 + (kind === 'oak' ? 0.3 : umbrella ? (level > 1 ? 0.1 : 0.5) : kind === 'sakura' ? (level > 1 ? -0.7 : 0.1) : kind === 'pine' ? (level > 1 ? -0.3 : s < 0.6 ? -0.45 : 0.9) : level > 1 ? -1.9 : -0.35) / n;
      d.normalize();
      const b: P3 = [a[0] + (d.x * len) / n, a[1] + ((d.y * len) / n) * (d.y > 0 ? Math.min(1, Math.max(0, roof - a[1]) / (0.1 * crown)) : 1), a[2] + (d.z * len) / n], ra = r * (1 - 0.8 * s), rb = r * (1 - 0.8 * (s + 1 / n));
      if (ra > 0.7 * v) wood(a, b, ra, rb, true);
      const bare = level < t.forks && s < 0.55;
      line(a, b, (_u, x, y, z) => {
        if (!bare && (level > 1 || s > 0.3) && (!umbrella || (y + 0.5) * v > low)) own.push([x, y, z]);
        return ra > 0.7 * v ? bark((x + 0.5) * v, (y + 0.5) * v, (z + 0.5) * v, lay(a), x, y, z) : twigWood(x, y, z);
      });
      pts.push(b);
      ways.push(d.clone());
    }
    if (own.length) twigs.push(own);
    if (level >= t.forks || len < 4 * v) return;
    const count = Math.max(2, Math.round(Math.min(len, 3) * g.per * (0.45 + 1.1 * t.branches) * (level > 1 ? 0.9 : 1)));
    for (let c = 0; c < count; c++) {
      const s = (umbrella && level === 1 ? 0.45 : 0.22) + ((umbrella && level === 1 ? 0.51 : 0.74) * (c + roll())) / count, i = Math.min(n - 1, Math.floor(s * n)), w = ways[i + 1], turn = kind === 'pine' ? (c & 1 ? 1 : -1) * Math.PI / 2 + 0.3 * (roll() - 0.5) : c * 2.4 + roll();
      // sideways from this branch; those of a pine lie in one plane
      const flat = new THREE.Vector3().crossVectors(w, UP);
      if (flat.lengthSq() < 0.01) flat.set(1, 0, 0);
      const out = flat.normalize().applyAxisAngle(w, kind === 'pine' ? (turn > 0 ? 0 : Math.PI) + 0.25 * (roll() - 0.5) : turn), open = g.open * (0.8 + 0.4 * roll());
      const dir = w.clone().multiplyScalar(Math.cos(open)).addScaledVector(out, Math.sin(open)).normalize(), at = lerp(pts[i], pts[i + 1], s * n - i);
      if (umbrella && at[1] < low + 0.15 * crown) dir.setY(Math.abs(dir.y) + 0.6).normalize(); // none hang out of the crown, bare
      branch(at, dir, len * (0.62 - 0.36 * s) * (0.8 + 0.4 * roll()), r * (1 - 0.75 * s) * 0.6, level + 1);
    }
  };
  const [few, many] = g.limbs, size = Math.min(1.4, Math.max(0.6, crown / 5)), n = Math.max(3, Math.round((few + (many - few) * t.branches) * (broad ? 1 : size)));
  if (umbrella) for (let q = 0; q < n; q++) {
    // stems from the foot up into the crown, those outside lean more
    const s = Math.sqrt((q + 0.5 + 0.4 * roll()) / n), from = stem((0.06 + 0.16 * roll()) * low + 0.5 * t.trunk), wide = Math.cos(rise) * 1.4, [x, z] = round(q * 2.4 + 0.5 * roll(), half * Math.min(0.88, wide * s));
    const way = new THREE.Vector3(x, low + crown * (0.75 - 0.5 * s * s) - from[1], z), len = way.length();
    branch(from, way.normalize(), Math.max(2 * v, len), t.trunk * g.thick * (0.8 + 0.3 * roll()), 1);
  } else for (let q = 0; q < n; q++) {
    const s = (q + 0.5 * roll()) / n, y = low + crown * (kind === 'oak' ? 0.68 * s : kind === 'sakura' ? 0.5 * s : 0.95 * s), high = Math.min(1, Math.max(0, (y - low) / crown));
    // the higher, the steeper
    const up = broad ? rise + (1.35 - rise) * s ** 1.7 : kind === 'birch' ? rise + (1.3 - rise) * high ** 2.2 : rise + (0.8 - rise) * high ** 4, el = Math.max(-1.2, Math.min(1.5, up + 0.25 * (roll() - 0.5)));
    const wide = kind === 'sakura' ? 1 : kind === 'oak' ? 0.86 + 0.2 * Math.sin(Math.PI * s) : kind === 'birch' ? Math.sin(Math.PI * (0.22 + 0.7 * high)) ** 0.8 : (1 - high) ** 0.85 + 0.05;
    const len = Math.min((half * wide * (0.85 + 0.25 * roll())) / Math.max(0.35, Math.cos(el)), ((t.h - y) / Math.max(0.12, Math.sin(el))) * 0.97), [x, z] = round(q * 2.4 + 0.5 * roll(), Math.cos(el));
    branch(stem(y), new THREE.Vector3(x, Math.sin(el), z), Math.max(2 * v, len), t.trunk * g.thick * (1 - 0.6 * high), 1);
  }
  const top = low + crown * g.top;
  stand(top, g.thin);
  if (kind === 'pine') twigs.push(Array.from({ length: 6 }, (_, i) => cell(lay(stem(top - i * v)))));
  if (broad && !down) for (let q = 0; q < 6; q++) { // its roots
    const a = q * 1.05 + 0.6 * roll(), r = t.trunk / 2, [x, z] = round(a, r * (2 + 0.9 * roll()));
    wood([0, r * 0.9, 0], [x, -0.05, z], r * 0.5, r * 0.18, false);
  }
  if (t.leaves) foliage(twigs, Math.min(17000, (g.leaves * 1.5 * t.leaves ** 1.2 * Math.PI * half * crown) / (v * v)), g.reach, broad ? 0.4 : kind === 'birch' ? 0.62 : 0.3);
  return shape();

  function shape(): TreeShape {
    const s = dense(cells, v, !!down);
    if (down) s.lying = { way: down.way, up: down.up, r: down.r };
    return s;
  }
}

/** Only what holds together with the foot of the trunk, or with all of it if it is `lying`. */
function dense(cells: Map<number, number>, v: number, lying = false): TreeShape {
  const at = (k: number): P3 => [(k % 1024) - OFF, Math.floor(k / 1048576) - OFF, (Math.floor(k / 1024) % 1024) - OFF];
  let foot = Infinity;
  for (const k of cells.keys()) foot = Math.min(foot, at(k)[1]);
  const seen = new Set<number>(), queue: number[] = [], lo: P3 = [Infinity, lying ? Infinity : foot, Infinity], hi: P3 = [-Infinity, -Infinity, -Infinity];
  for (const [k, c] of cells) if (lying ? !(c & SOFT) : at(k)[1] === foot) {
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

const middles = new WeakMap<Uint32Array, Float32Array>();
/** Where the middle of the trunk is in each layer of voxels: x, z. */
export function trunkOf(s: TreeShape): Float32Array {
  let m = middles.get(s.cells);
  if (m) return m;
  middles.set(s.cells, (m = new Float32Array(s.ny * 2).fill(NaN)));
  for (let y = 0; y < s.ny; y++) {
    let sx = 0, sz = 0, n = 0;
    for (let z = 0; z < s.nz; z++) for (let x = 0; x < s.nx; x++) {
      const c = s.cells[x + s.nx * (z + s.nz * y)];
      if (!c || c & SOFT) continue;
      sx += x;
      sz += z;
      n++;
    }
    if (n) m.set([sx / n, sz / n], y * 2);
  }
  return m;
}
/** It was worked out elsewhere, see jobs.ts. */
export const knowTrunk = (s: TreeShape, m: Float32Array) => void middles.set(s.cells, m);

const bends = new WeakMap<TreeShape, { high: Float64Array; wide: Float64Array }>();
/** Tells the vertices of a tree how much they move. */
export function addSway(geo: THREE.BufferGeometry, s: TreeShape, sway: number): THREE.BufferGeometry {
  const p = geo.getAttribute('position').array, n = p.length / 3, out = new Uint16Array(n * 2), v = s.voxel, big = Math.min(2, (s.ny * v - s.y) / 4), w = s.nx + 1;
  let m = bends.get(s);
  if (!m) bends.set(s, (m = { high: new Float64Array((s.ny + 1) * 2).fill(NaN), wide: new Float64Array(w * (s.nz + 1)).fill(NaN) }));
  const { high, wide } = m;
  if (s.lying) { // only what is far from its trunk moves, and not much
    const { way, r } = s.lying, still = THREE.DataUtils.toHalfFloat(0);
    for (let i = 0; i < n; i++) {
      const x = p[3 * i] - s.x, y = p[3 * i + 1] - s.y - r, z = p[3 * i + 2] - s.z, l = x * way[0] + y * way[1] + z * way[2], off = Math.hypot(x - l * way[0], y - l * way[1], z - l * way[2]) - r - 0.25;
      out[i * 2] = still;
      out[i * 2 + 1] = THREE.DataUtils.toHalfFloat(sway * 0.35 * Math.min(1, Math.max(0, off / 2.5)) ** 1.3);
    }
    geo.setAttribute('aSway', new THREE.Float16BufferAttribute(out, 2));
    return geo;
  }
  for (let i = 0; i < n; i++) {
    // all corners are on the grid, so each height and distance is worked out only once
    const x = p[3 * i], y = p[3 * i + 1], z = p[3 * i + 2], h = 2 * Math.round(y / v), k = Math.round(x / v) + w * Math.round(z / v);
    if (Number.isNaN(high[h])) {
      const up = Math.max(0, (y - s.y) / (s.ny * v - s.y));
      high[h] = up ** 1.6;
      high[h + 1] = up ** 0.5;
    }
    if (Number.isNaN(wide[k])) wide[k] = Math.min(1, Math.hypot(x - s.x, z - s.z) / ((Math.max(s.nx, s.nz) * v) / 2)) ** 1.3;
    out[i * 2] = THREE.DataUtils.toHalfFloat(sway * high[h] * big);
    out[i * 2 + 1] = THREE.DataUtils.toHalfFloat(sway * high[h + 1] * wide[k] * big);
  }
  geo.setAttribute('aSway', new THREE.Float16BufferAttribute(out, 2));
  return geo;
}

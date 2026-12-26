import * as THREE from 'three';
import { cut, cutaway } from './cutaway';
import { AIR } from './grass';
import { noise } from './paint';
import type { Shape } from './scatter';
import { hash3 } from './voxel';

export const TREE_TYPES = ['oak', 'pine', 'birch', 'palm'] as const;
export type TreeType = (typeof TREE_TYPES)[number];
/** How a tree looks. The same settings always give the same tree. */
export interface TreeLook {
  type: TreeType;
  h: number; // height, metres
  w: number; // width of the crown
  trunk: number; // thickness of the trunk near the ground
  bare: number; // how much of the height has no leaves, 0–1
  leaves: number; // how dense they are, 0–1; 0 = none
  bend: number; // how crooked the trunk is, 0–1
  sway: number; // how much it moves in the wind, 0–1
  voxel: number; // size of the voxels, metres; big trees get bigger ones, see treeVoxel
  leaf: string;
  leaf2: string;
  bark: string;
  bark2: string;
  seed: number; // which of the trees with these settings
  turn: number; // degrees
}
/** (x, z) is where the trunk stands. */
export interface TreeDef extends TreeLook {
  x: number;
  z: number;
  y?: number;
}

export const TREE = { h: [1, 14], w: [0.5, 12], trunk: [0.1, 1.5], bare: [0, 0.9], most: 150, seeds: 999, voxels: [0.08, 0.1, 0.125, 0.167, 0.25] } as const;
export const TREE_NAMES: Record<TreeType, string> = { oak: 'Oak', pine: 'Pine', birch: 'Birch', palm: 'Palm' };
const START: Record<TreeType, Omit<TreeLook, 'type' | 'seed' | 'turn'>> = {
  oak: { h: 5.5, w: 5, trunk: 0.55, bare: 0.35, leaves: 0.7, bend: 0.3, sway: 0.4, voxel: 0.125, leaf: '#35591f', leaf2: '#7c9c3a', bark: '#4a3524', bark2: '#73563a' },
  pine: { h: 6.5, w: 3.4, trunk: 0.36, bare: 0.16, leaves: 0.7, bend: 0.05, sway: 0.3, voxel: 0.125, leaf: '#1d4031', leaf2: '#4c7a50', bark: '#4b3022', bark2: '#7a5138' },
  birch: { h: 6, w: 3, trunk: 0.25, bare: 0.38, leaves: 0.55, bend: 0.25, sway: 0.6, voxel: 0.125, leaf: '#6f9a2e', leaf2: '#c3cf55', bark: '#e6e2d8', bark2: '#2e2b2a' },
  palm: { h: 5, w: 4.6, trunk: 0.3, bare: 0, leaves: 0.6, bend: 0.5, sway: 0.7, voxel: 0.1, leaf: '#3a7a2c', leaf2: '#92b648', bark: '#7b5f43', bark2: '#a98d68' },
};
export const defaultTree = (type: TreeType, seed = 1): TreeLook => ({ type, ...START[type], seed, turn: 0 });

/** Voxels of a tree are at least this big, so that shooting at large ones stays quick. */
export const treeVoxel = (t: TreeLook) => Math.max(t.voxel, Math.cbrt((t.h * t.w * t.w) / 130000));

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
  /** A clump of leaves. Its colour gets lighter towards the top of the tree and of itself. */
  const clump = (c: P3, r: number, tall: number, id: number) => {
    fill([c[0] - r, c[1] - tall, c[2] - r], [c[0] + r, c[1] + tall, c[2] + r], (x, y, z, i, j, k) => {
      const up = (y - c[1]) / tall, d = Math.hypot((x - c[0]) / r, up * (up < 0 ? 1.25 : 1), (z - c[2]) / r) + 0.5 * (noise(x * 1.9 + 40, y * 1.9 + 40, z * 1.9 + 40, t.seed + 3) - 0.5);
      if (d > 0.95 || (d > 0.62 && hash3(i, j, k, t.seed) < 0.55 * (1.1 - t.leaves))) return null;
      return leaf(0.3 * up + 0.35 * ((y - low) / crown) + 0.25 * rnd(id, 8), i, j, k) | SOFT;
    });
  };
  const leaf = (light: number, i: number, j: number, k: number) => mix(t.leaf, t.leaf2, light + 0.45 * hash3(i, j, k, 9), 0.92 + 0.16 * hash3(i, j, k, 8));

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

  if (t.type === 'pine') {
    const gap = Math.max(3 * v, Math.min(0.85, crown / 5)), n = Math.max(2, Math.round(crown / gap)), points = 7 + Math.floor(rnd(2) * 4);
    if (t.leaves) for (let q = 0; q < n; q++) {
      // cones on top of each other; the rim of each has points that hang down
      const s = q / n, y0 = low + s * crown, r = half * (1 - s) ** 0.85 * (0.9 + 0.2 * rnd(q, 3)) + 1.2 * v, tall = Math.min(t.h + v - y0, (crown / n) * (1.25 + 0.75 * t.leaves)), a0 = rnd(q, 4) * 6.28 - spin, c = stem(y0);
      fill([c[0] - r, y0 - 0.3 * r, c[2] - r], [c[0] + r, y0 + tall, c[2] + r], (x, y, z, i, j, k) => {
        const d = Math.hypot(x - c[0], z - c[2]), star = 0.8 + 0.2 * Math.cos((Math.atan2(z - c[2], x - c[0]) + a0) * points), wide = d / (r * star);
        const up = (y - y0 + 0.24 * r * wide * wide) / tall; // the branches hang
        if (up < 0 || up >= 1 || wide > (1 - up) ** 0.8 || (wide > (1 - up) ** 0.8 - 0.3 && hash3(i, j, k, t.seed) < 0.6 * (1.05 - t.leaves))) return null;
        return leaf(0.75 * wide * wide + 0.15 * s - 0.15, i, j, k) | SOFT;
      });
    }
    stand(t.h - (t.leaves ? Math.min(0.5, crown * 0.12) : 0), 0.2);
    if (t.leaves < 0.25) for (let q = 0; q < n * 4; q++) {
      const s = (q + rnd(q, 5)) / (n * 4), y = low + s * crown * 0.92, [x, z] = round(q * 2.4 + rnd(q, 6), half * (1 - s) * 0.85), c = stem(y);
      wood(c, [c[0] + x, y - 0.1 * half, c[2] + z], t.trunk * 0.12 * (1 - s), 0, true);
    }
  } else if (t.type === 'palm') {
    const top = Math.max(t.h * 0.6, t.h - half * 0.3), c = stem(top), n = Math.round(5 + 11 * t.leaves);
    if (t.leaves) for (let q = 0; q < n; q++) {
      const a = (q / n) * 6.283 + (rnd(q, 1) - 0.5) * 0.5, long = half * (0.85 + 0.25 * rnd(q, 2)), rise = 0.35 + 0.75 * rnd(q, 3), fall = 0.95 + 0.5 * rnd(q, 4) + 0.6 * (rise - 0.35);
      const [dx, dz] = round(a, 1), at = (s: number): P3 => [c[0] + dx * long * s * (1 - 0.12 * s), c[1] + long * (rise * s - fall * s * s), c[2] + dz * long * s * (1 - 0.12 * s)];
      const steps = Math.ceil(long / v), tint = 0.25 * rnd(q, 5);
      for (let i = 0; i < steps; i++) {
        const s = i / steps, p = at(s), e = at((i + 1) / steps);
        const wide = half * 0.3 * Math.sin(Math.PI * Math.min(1, 0.1 + s * 0.9)) ** 0.7;
        // leaflets on both sides, pointing outwards and down
        if (s > 0.08 && i % (t.leaves > 0.8 ? 3 : 2) !== 1) for (const side of [-1, 1])
          line(p, [p[0] - dz * side * wide + dx * wide * 0.5, p[1] - wide * 0.55, p[2] + dx * side * wide + dz * wide * 0.5], (u, x, y, z) => leaf(0.1 + tint + 0.35 * u, x, y, z));
        line(p, e, (_u, x, y, z) => leaf(0.4 + tint, x, y, z));
      }
    }
    stand(top + v, 0.62);
    if (t.leaves) for (let q = 0; q < 4; q++) { // coconuts
      const [x, z] = round(q * 1.7 + rnd(3), t.trunk * 0.4 + 0.8 * v), r = Math.max(0.12, 1.1 * v), p: P3 = [c[0] + x, top - r, c[2] + z];
      fill([p[0] - r, p[1] - r, p[2] - r], [p[0] + r, p[1] + r, p[2] + r], (a, b, d, i, j, k) => (Math.hypot(a - p[0], b - p[1], d - p[2]) > r ? null : mix('#4a2f1c', '#6e4a2c', hash3(i, j, k, 4), 1) | SOFT));
    }
  } else {
    const oak = t.type === 'oak', n = oak ? 15 : 17, ends: P3[] = [];
    const size = 0.75 + 0.35 * t.leaves;
    for (let q = 0; q < n; q++) {
      const s = (q + 0.5) / n, a = q * 2.4 + rnd(q, 1) * 1.1;
      let p: P3, r: number, tall: number;
      if (oak) {
        // clumps all over a ball
        const up = 1 - 1.75 * s, out = Math.sqrt(Math.max(0, 1 - up * up)) * 0.63 * (0.88 + 0.24 * rnd(q, 2)), [x, z] = round(a, out * half);
        const y = low + crown * (0.5 + 0.31 * up * (0.9 + 0.2 * rnd(q, 3))), c = stem(y);
        r = half * 0.44 * (0.85 + 0.35 * rnd(q, 4)) * size;
        tall = Math.min(crown * 0.24, r * 0.9) * (0.9 + 0.2 * rnd(q, 5));
        p = [c[0] + x, Math.min(y, t.h - tall * 0.9), c[2] + z];
      } else {
        // small ones around the trunk, most of them in the middle
        const y = low + crown * (0.1 + 0.82 * s), out = 0.68 * Math.sin(Math.PI * (0.16 + 0.78 * s)) ** 0.8 * (0.75 + 0.35 * rnd(q, 2)), [x, z] = round(a, out * half), c = stem(y);
        r = half * 0.42 * (0.8 + 0.4 * rnd(q, 4)) * size * (1.1 - 0.35 * s);
        tall = Math.min(crown * 0.16, r * 1.15);
        p = [c[0] + x, Math.min(y, t.h - tall * 0.9), c[2] + z];
      }
      ends.push(p);
      if (t.leaves) clump(p, Math.max(r, 1.6 * v), Math.max(tall, 1.6 * v), q);
    }
    if (t.leaves && oak) {
      const c = stem(low + crown * 0.52);
      clump(c, half * 0.6 * size, crown * 0.34, 99);
    }
    const top = oak ? low + crown * 0.62 : t.h - 0.08 * crown;
    ends.forEach((p, q) => {
      const from = oak ? Math.max(low * 0.8, Math.min(top, p[1] - 0.55 * Math.hypot(p[0], p[2]) - 0.1 * crown)) : Math.max(low * 0.9, Math.min(top, p[1] - 0.8 * Math.hypot(p[0], p[2])));
      const a = stem(from), mid = lerp(a, p, 0.5), r = t.trunk * (oak ? 0.21 : 0.15) * (0.8 + 0.4 * rnd(q, 7));
      mid[1] += 0.05 * crown;
      wood(a, mid, r, r * 0.7, true);
      wood(mid, p, r * 0.7, r * 0.3, true);
      if (t.leaves < 0.3) for (let e = 0; e < 3; e++) { // twigs show then
        const [x, z] = round(rnd(q * 3 + e, 9) * 6.28, half * 0.3);
        wood(lerp(mid, p, 0.3 + 0.35 * e), [p[0] + x, p[1] + crown * 0.1 * rnd(q, e), p[2] + z], r * 0.3, 0, true);
      }
    });
    stand(top, oak ? 0.5 : 0.25);
  }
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

/** Trees between the camera and the player are drawn with a hole in them, like `cut` does it for tunnels. */
export const treeCut = { at: cut.at, y: { value: 0 }, r: { value: 0 } };

/** Everything of a tree leans with the wind, more the higher it is: `aSway` says how much. */
function swaying<T extends THREE.Material>(mat: T): T {
  mat.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, { uBreeze: AIR.wind, uGust: AIR.phase });
    s.vertexShader = `uniform vec4 uBreeze; uniform float uGust; attribute float aSway;\n${s.vertexShader}`.replace('#include <begin_vertex>', `#include <begin_vertex>
      vec2 root = modelMatrix[3].xz, dir = uBreeze.xy;
      float down = dot(root, dir), side = dot(root, vec2(-dir.y, dir.x));
      float wave = sin(down * 0.6 + side * 0.15 - uGust) + 0.4 * sin(down * 1.3 + side * 1.9 - uGust * 2.2);
      transformed.xz += aSway * (dir * (uBreeze.z * 0.25 + uBreeze.w * 0.55 * wave) + vec2(-dir.y, dir.x) * uBreeze.w * 0.22 * sin(side + down * 0.7 - uGust * 1.6));
      transformed += aSway * uBreeze.w * 0.09 * sin(position.yzx * 2.7 - uGust * 5.0);`);
  };
  mat.customProgramCacheKey = () => 'tree-shadow';
  return mat;
}
export const treeMat = cutaway(swaying(new THREE.MeshLambertMaterial({ vertexColors: true })), 'tree', treeCut);
export const treeShadow = swaying(new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking }));

/** Tells the vertices of a tree how much they move. */
export function addSway(geo: THREE.BufferGeometry, s: TreeShape, sway: number): THREE.BufferGeometry {
  const p = geo.getAttribute('position'), out = new Float32Array(p.count), tall = s.ny * s.voxel - s.y;
  for (let i = 0; i < p.count; i++) out[i] = sway * Math.max(0, (p.getY(i) - s.y) / tall) ** 1.6 * Math.min(2, tall / 4);
  geo.setAttribute('aSway', new THREE.BufferAttribute(out, 1));
  return geo;
}

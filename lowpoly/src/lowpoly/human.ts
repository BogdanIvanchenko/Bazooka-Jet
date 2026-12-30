import * as THREE from 'three';
import { ARM_WAY, BONES, HAND_L, LENGTH, REST, type BoneName } from '../body';
import { Character } from '../character';
import { Builder, add, blend, clamp, cross, dot, hash, mix, noise, rgb, shade, smooth, sub, unit, type RGB, type V3 } from './shape';

/**
 * A man of 1.79 m, 7½ heads tall, out of flat faces. His cross-sections follow a real body: chest, waist, seat, the
 * muscles of arms and legs, jaw, brow and nose. He hangs on the same bones as the voxel man, so he moves the same way.
 */
const SKIN = rgb(0xc08e6c), RED = rgb(0xa8695a), HAIR = rgb(0x3a2a1d), SHIRT = rgb(0x5d6549), TROUSERS = rgb(0x6f664f), BOOT = rgb(0x3f3026), SOLE = rgb(0x211d1a), VEST = rgb(0x3c4034), STRAP = rgb(0x2d3029), GLOVE = rgb(0x4a4236), METAL = rgb(0x6a6a66);
enum Part { trunk, head, legL, legR, armL, armR }

/** A cross-section: height, middle ahead, half as wide, to the front and to the back, and how square it is. */
type Slice = [y: number, z: number, wide: number, front: number, back: number, square?: number];
function sliceAt(s: Slice[], y: number): Slice {
  let i = 1;
  while (i < s.length - 1 && y > s[i][0]) i++;
  const a = s[i - 1], b = s[i], t = clamp((y - a[0]) / (b[0] - a[0]), 0, 1);
  return [y, mix(a[1], b[1], t), mix(a[2], b[2], t), mix(a[3], b[3], t), mix(a[4], b[4], t), mix(a[5] ?? 2, b[5] ?? 2, t)];
}
/** The point of a slice in direction `a`: 0 is to his left, a quarter turn to the front. */
function onSlice([y, z, wide, front, back, square = 2]: Slice, a: number, out = 0, x = 0): V3 {
  const c = Math.cos(a), s = Math.sin(a), k = (Math.abs(c) ** square + Math.abs(s) ** square) ** (-1 / square);
  return [x + c * (k * wide + out), y, z + s * (k * (s > 0 ? front : back) + out)];
}
const round = (n: number, turn = 0) => Array.from({ length: n }, (_, i) => turn + (i / n) * 2 * Math.PI);
const FRONT = Math.PI / 2;
/** How close direction `a` is to `b`, 1 in the middle and 0 from `w` on. */
const toward = (a: number, b: number, w: number) => smooth(w, 0, Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b))));

const TRUNK: Slice[] = [
  [0.925, -0.004, 0.17, 0.108, 0.13, 2.3], [0.96, -0.004, 0.17, 0.11, 0.124, 2.3], [1.0, 0, 0.162, 0.108, 0.108, 2.3], [1.05, 0.002, 0.151, 0.106, 0.096, 2.3], [1.11, 0.003, 0.147, 0.105, 0.092, 2.3], [1.17, 0.002, 0.153, 0.109, 0.1, 2.3],
  [1.23, 0, 0.163, 0.116, 0.112, 2.3], [1.285, 0, 0.172, 0.124, 0.12, 2.3], [1.335, 0, 0.178, 0.127, 0.126, 2.3], [1.38, -0.003, 0.182, 0.118, 0.126, 2.3], [1.42, -0.008, 0.176, 0.1, 0.116, 2.2],
  [1.455, -0.013, 0.147, 0.078, 0.098, 2.1], [1.482, -0.014, 0.106, 0.064, 0.08, 2], [1.505, -0.012, 0.071, 0.058, 0.067, 2],
];
function chestAt(y: number, a: number, out = 0): V3 {
  const pecs = smooth(1.23, 1.33, y) * smooth(1.43, 1.36, y), blades = smooth(1.2, 1.32, y) * smooth(1.46, 1.38, y), spine = smooth(1.0, 1.1, y) * smooth(1.48, 1.4, y);
  const form = 0.011 * pecs * (toward(a, FRONT - 0.55, 0.6) + toward(a, FRONT + 0.55, 0.6)) - 0.008 * pecs * toward(a, FRONT, 0.3) + 0.009 * blades * (toward(a, -FRONT - 0.55, 0.6) + toward(a, -FRONT + 0.55, 0.6)) - 0.01 * spine * toward(a, -FRONT, 0.35);
  // cloth folds where the body bends
  const fold = 0.006 * smooth(1.2, 1.06, y) * noise(a * 2.2, y * 26, 5);
  return onSlice(sliceAt(TRUNK, y), a, out + form + fold);
}
const HEAD: Slice[] = [
  [1.548, 0.05, 0.018, 0.018, 0.03], [1.556, 0.045, 0.033, 0.036, 0.055, 2.3], [1.572, 0.028, 0.048, 0.061, 0.07, 2.3], [1.594, 0.012, 0.058, 0.079, 0.083, 2.3], [1.612, 0.006, 0.063, 0.087, 0.088, 2.3], [1.632, 0.003, 0.066, 0.09, 0.093, 2.2],
  [1.652, 0, 0.069, 0.091, 0.098, 2.2], [1.672, -0.002, 0.072, 0.091, 0.101, 2.2], [1.69, -0.003, 0.0735, 0.089, 0.103, 2.2], [1.708, -0.004, 0.0745, 0.094, 0.105, 2.2], [1.728, -0.006, 0.0755, 0.094, 0.106, 2.1],
  [1.748, -0.009, 0.0745, 0.088, 0.103, 2.1], [1.766, -0.012, 0.068, 0.075, 0.093], [1.779, -0.015, 0.054, 0.055, 0.073], [1.788, -0.016, 0.032, 0.03, 0.042],
];
function faceAt(y: number, a: number, out = 0): V3 {
  const near = (h: number, w: number) => smooth(w, 0, Math.abs(y - h)), both = (at: number, w: number) => toward(a, FRONT - at, w) + toward(a, FRONT + at, w);
  const form = -0.013 * near(1.689, 0.02) * both(0.42, 0.34) + 0.004 * near(1.71, 0.016) * both(0.4, 0.4) + 0.005 * near(1.66, 0.028) * both(0.78, 0.4) - 0.006 * near(1.625, 0.03) * both(0.75, 0.4) + 0.005 * near(1.606, 0.012) * toward(a, FRONT, 0.4) + 0.006 * near(1.563, 0.018) * toward(a, FRONT, 0.4);
  return onSlice(sliceAt(HEAD, y), a, out + form);
}
/** Legs in trousers, and the shafts of the boots: also where their middle is to the side. */
const LEG: [...Slice, number][] = [
  [0.95, -0.002, 0.082, 0.1, 0.112, 2.2, 0.086], [0.89, -0.002, 0.087, 0.1, 0.118, 2.2, 0.089], [0.83, 0, 0.089, 0.098, 0.106, 2.1, 0.092], [0.76, 0.003, 0.087, 0.095, 0.09, 2, 0.095], [0.69, 0.005, 0.081, 0.089, 0.08, 2, 0.097], [0.62, 0.006, 0.073, 0.08, 0.071, 2, 0.099],
  [0.565, 0.006, 0.066, 0.073, 0.063, 2.1, 0.1], [0.525, 0.008, 0.064, 0.073, 0.058, 2.2, 0.1], [0.485, 0.006, 0.062, 0.066, 0.06, 2.1, 0.101], [0.44, 0, 0.062, 0.058, 0.07, 2, 0.102], [0.38, -0.004, 0.064, 0.054, 0.08, 2, 0.103],
  [0.32, -0.006, 0.061, 0.052, 0.075, 2, 0.103], [0.265, -0.006, 0.058, 0.053, 0.066, 2, 0.103], [0.225, -0.006, 0.061, 0.057, 0.064, 2, 0.103], [0.2, -0.006, 0.053, 0.051, 0.056, 2, 0.103],
];

function weights(part: Part, p: V3): [BoneName, number][] {
  const [x, y, z] = p, s = part === Part.legL || part === Part.armL ? 'L' : 'R', chest = smooth(1.0, 1.16, y);
  if (part === Part.head) {
    const k = smooth(1.5, 1.575, y);
    return [['head', k], ['chest', 1 - k]];
  }
  if (part === Part.trunk) {
    // the shirt goes along with the shoulders
    const u = Math.abs(x), k = 0.55 * smooth(0.12, 0.19, u) * smooth(1.27, 1.36, y), side = x > 0 ? 'L' : 'R', leg = 0.4 * smooth(0.99, 0.92, y) * smooth(0.0, 0.1, u);
    return [[`arm${side}`, k], ['chest', chest * (1 - k)], ['hips', (1 - chest) * (1 - k) * (1 - leg)], [`thigh${side}`, (1 - chest) * leg]];
  }
  if (part === Part.legL || part === Part.legR) {
    const low = smooth(0.985, 0.83, y), knee = smooth(0.565, 0.455, y), foot = smooth(0.135, 0.075, y);
    return [['hips', 1 - low], [`thigh${s}`, low * (1 - knee)], [`shin${s}`, low * knee * (1 - foot)], [`foot${s}`, low * knee * foot]];
  }
  const u = Math.abs(x), w = ARM_WAY[0], past = ((u - REST.foreL[0]) * (w.arm.x + w.fore.x) + (y - REST.foreL[1]) * (w.arm.y + w.fore.y) + z * (w.arm.z + w.fore.z)) / 2, fore = smooth(-0.035, 0.035, past);
  const along = (u - REST.armL[0]) * w.arm.x + (y - REST.armL[1]) * w.arm.y, on = smooth(-0.07, 0.035, along);
  return [['chest', 1 - on], [`arm${s}`, on * (1 - fore)], [`fore${s}`, on * fore]];
}

function body(): THREE.BufferGeometry {
  const b = new Builder(), sides = 20, all = round(sides, Math.PI / sides);
  b.differ = 0.035;
  // ---------- shirt, belt and trousers ----------
  b.now = Part.trunk;
  const ring = (y: number, out = 0) => all.map((a) => chestAt(y, a, out));
  b.loft([0.965, 1.0, 1.035, 1.07, 1.11, 1.15, 1.19, 1.23, 1.265, 1.3, 1.335, 1.37, 1.4, 1.43, 1.455, 1.48, 1.5].map((y) => ring(y)), SHIRT, 0);
  const collar = round(14, Math.PI / 14);
  b.loft([[1.475, 0.082, 0.004], [1.502, 0.077, 0.002], [1.531, 0.07, -0.006], [1.525, 0.063, -0.006]].map(([y, r, lift]) => collar.map((a): V3 => [Math.cos(a) * r, y + lift - 0.022 * toward(a, FRONT, 1.2), -0.014 + Math.sin(a) * r * 0.98])), shade(SHIRT, 0.86), 0);
  b.loft([0.86, 0.885, 0.91, 0.94, 0.975, 1.0].map((y, i) => all.map((a) => {
    const q = onSlice(sliceAt(TRUNK, y), a, 0.002 - (i < 3 ? 0.012 * (3 - i) : 0));
    return [q[0], y, q[2] + (i < 4 ? -0.008 * toward(a, -FRONT + 0.6, 0.7) - 0.008 * toward(a, -FRONT - 0.6, 0.7) + 0.012 * toward(a, -FRONT, 0.25) : 0)] as V3;
  })), TROUSERS, 1);
  b.loft([[0.984, 0.004], [0.986, 0.01], [1.02, 0.01], [1.022, 0.004]].map(([y, o]) => ring(y, o)), STRAP, 0);
  b.box([0, 1.003, 0.123], [0.05, 0.036, 0.012], METAL, 0.004);
  // ---------- vest: a plate carrier with pouches ----------
  const cover = (from: number, to: number, y0: (a: number) => number, y1: (a: number) => number, out: number, color: RGB, n = 10, rows = 6) => {
    const grid = Array.from({ length: rows + 1 }, (_, j) => Array.from({ length: n + 1 }, (_, i) => {
      const a = mix(from, to, i / n);
      return { a, y: mix(y0(a), y1(a), j / rows) };
    }));
    const at = (j: number, i: number, o: number) => chestAt(grid[j][i].y, grid[j][i].a, o), inside: V3 = [0, 0, 0];
    for (let j = 0; j < rows; j++) for (let i = 0; i < n; i++) {
      const mid: V3 = [0, grid[j][i].y, 0];
      b.outer(at(j, i, out), at(j, i + 1, out), at(j + 1, i + 1, out), mid, color);
      b.outer(at(j, i, out), at(j + 1, i + 1, out), at(j + 1, i, out), mid, color);
    }
    // its edges
    const rim: [number, number][] = [...Array.from({ length: n + 1 }, (_, i): [number, number] => [0, i]), ...Array.from({ length: rows }, (_, j): [number, number] => [j + 1, n]), ...Array.from({ length: n }, (_, i): [number, number] => [rows, n - 1 - i]), ...Array.from({ length: rows - 1 }, (_, j): [number, number] => [rows - 1 - j, 0])];
    const c = rim.reduce((s, [j, i]) => add(s, at(j, i, out / 2), 1 / rim.length), inside);
    rim.forEach(([j, i], k) => {
      const [j2, i2] = rim[(k + 1) % rim.length];
      b.outer(at(j, i, out), at(j2, i2, out), at(j2, i2, 0), c, shade(color, 0.8));
      b.outer(at(j, i, out), at(j2, i2, 0), at(j, i, 0), c, shade(color, 0.8));
    });
  };
  const top = (at: number) => (a: number) => mix(1.425, 1.36, smooth(0.45, 0.95, Math.abs(a - at)));
  cover(FRONT - 0.98, FRONT + 0.98, () => 1.1, top(FRONT), 0.026, VEST);
  cover(-FRONT - 0.98, -FRONT + 0.98, () => 1.1, top(-FRONT), 0.028, VEST);
  for (const s of [0, Math.PI]) cover(s - 0.62, s + 0.62, () => 1.12, () => 1.23, 0.014, STRAP, 5, 2);
  for (const s of [-1, 1]) {
    // straps over the shoulders
    const way: V3[] = [[0.078 * s, 1.395, 0.128], [0.083 * s, 1.44, 0.092], [0.088 * s, 1.482, 0.03], [0.088 * s, 1.488, -0.03], [0.084 * s, 1.462, -0.088], [0.08 * s, 1.4, -0.142]];
    b.loft(way.map((p): V3[] => {
      const n = unit([0.25 * s, p[1] - 1.34, p[2] + 0.01]);
      return [add(add(p, [0.024, 0, 0]), n, 0.012), add(add(p, [-0.024, 0, 0]), n, 0.012), add(add(p, [-0.024, 0, 0]), n, -0.006), add(add(p, [0.024, 0, 0]), n, -0.006)];
    }), STRAP);
  }
  for (let i = -1; i < 2; i++) {
    const p = chestAt(1.165, FRONT - i * 0.52, 0.042), turn: V3 = [-0.02, i * 0.42, 0];
    b.box(p, [0.072, 0.115, 0.034], shade(VEST, 1.18), 0.009, turn);
    b.box(add(p, [i * 0.004, 0.042, 0.006]), [0.075, 0.04, 0.036], shade(VEST, 0.92), 0.008, turn);
  }
  b.box([0.085, 1.335, 0.158], [0.05, 0.085, 0.028], STRAP, 0.007, [-0.12, 0.3, 0]); // radio
  b.pipe([[0.1, 1.37, 0.155], [0.103, 1.47, 0.118]], [0.004, 0.003], 5, SOLE);
  b.box([-0.085, 1.345, 0.155], [0.06, 0.035, 0.012], shade(TROUSERS, 1.1), 0.004, [-0.12, -0.32, 0]);
  b.box([-0.158, 0.955, -0.05], [0.04, 0.11, 0.075], shade(VEST, 1.1), 0.01, [0, 0.35, 0.05]);
  b.box([0.09, 0.96, -0.135], [0.1, 0.08, 0.045], shade(VEST, 1.1), 0.011, [0, -0.25, 0]);

  // ---------- head ----------
  b.now = Part.head;
  const looks = round(24, FRONT), stubble = blend(SKIN, rgb(0x7c6353), 0.38);
  const tone = (p: V3): RGB => {
    const front = p[2] > 0.045;
    if (p[1] < 1.625 && p[2] > -0.02 && !(front && Math.abs(p[0]) < 0.024 && p[1] > 1.601)) return blend(stubble, SKIN, smooth(1.6, 1.63, p[1]));
    if (front && Math.abs(p[0]) < 0.026 && Math.abs(p[1] - 1.609) < 0.009) return blend(SKIN, RED, 0.6);
    return front && Math.abs(p[1] - 1.655) < 0.02 ? blend(SKIN, RED, 0.13) : SKIN;
  };
  b.loft([1.548, 1.556, 1.572, 1.588, 1.601, 1.609, 1.617, 1.634, 1.652, 1.668, 1.68, 1.69, 1.7, 1.711, 1.728, 1.748, 1.766, 1.779, 1.788].map((y) => looks.map((a) => faceAt(y, a))), tone);
  const neck = round(14, FRONT);
  b.loft([[1.45, -0.02, 0.07, 0.064], [1.5, -0.016, 0.059, 0.059], [1.54, -0.01, 0.056, 0.058], [1.585, -0.008, 0.057, 0.062], [1.62, -0.012, 0.056, 0.064]].map(([y, z, w, d]) => neck.map((a): V3 => [Math.cos(a) * w, y, z + Math.sin(a) * d + 0.006 * toward(a, FRONT, 0.4) * smooth(0.03, 0, Math.abs(y - 1.545))])), blend(SKIN, stubble, 0.25), 0);
  {
    // nose: bridge, tip and nostrils
    const f = (y: number, o = 0) => faceAt(y, FRONT, o)[2], bridge: V3 = [0, 1.7, f(1.7, 0.002)], tip: V3 = [0, 1.653, f(1.653, 0.024)], under: V3 = [0, 1.642, f(1.642, 0.004)];
    for (const s of [-1, 1]) {
      const high: V3 = [0.009 * s, 1.694, f(1.694, -0.003)], wing: V3 = [0.0165 * s, 1.647, f(1.647, -0.001)], ball: V3 = [0.007 * s, 1.655, f(1.655, 0.019)], in_: V3 = [0, 1.67, 0.06], c = blend(SKIN, RED, 0.16);
      b.outer(bridge, high, ball, in_, c);
      b.outer(bridge, ball, tip, in_, shade(c, 1.05));
      b.outer(high, wing, ball, in_, shade(c, 0.95));
      b.outer(ball, wing, under, in_, shade(c, 0.78));
      b.outer(tip, ball, under, in_, shade(c, 0.86));
      // eyes: white, iris, lids and brows
      const at = faceAt(1.69, FRONT - 0.4 * s, 0.0062), look = Math.atan2(at[0], at[2]) * 0.6, e = (dx: number, dy: number, o: number): V3 => [at[0] + dx * Math.cos(look), at[1] + dy, at[2] - dx * Math.sin(look) + o];
      const eye = (w: number, h: number, o: number, color: RGB) => {
        const p = [e(-w, 0, o - 0.002), e(-w * 0.4, h, o), e(w * 0.45, h * 0.95, o), e(w, 0.001, o - 0.003), e(w * 0.3, -h * 0.8, o), e(-w * 0.45, -h * 0.75, o)];
        for (let i = 1; i < 5; i++) b.outer(p[0], p[i], p[i + 1], [at[0], at[1], 0], color);
      };
      eye(0.0138, 0.0054, 0.001, rgb(0xd9d2c8));
      eye(0.0054, 0.0053, 0.0024, rgb(0x33261d));
      for (const [y, h, o, c2] of [[0.0072, 0.0026, 0.0052, shade(SKIN, 0.6)], [0.0205, 0.0036, 0.0135, HAIR]] as const)
        b.loft([-1, -0.3, 0.4, 1].map((k): V3[] => [e(k * 0.018, y + h - 0.003 * k * k, o - 0.004 * k * k), e(k * 0.018, y - h - 0.003 * k * k, o - 0.004 * k * k), e(k * 0.018, y - 0.003 * k * k, o - 0.012)]), c2);
      // ears
      const ear = (dy: number, dz: number, o: number): V3 => [(0.0725 + o * 1.35) * s, 1.673 + dy, -0.012 + dz];
      const rim: V3[] = [ear(-0.03, 0.006, 0.004), ear(-0.018, -0.012, 0.012), ear(0.006, -0.022, 0.018), ear(0.026, -0.016, 0.018), ear(0.031, 0.002, 0.011), ear(0.02, 0.012, 0.004), ear(-0.012, 0.012, 0.003)], bowl = ear(0.002, -0.002, 0.006), root = ear(0.002, 0.004, -0.012);
      rim.forEach((p, i) => {
        const q = rim[(i + 1) % rim.length];
        b.outer(p, q, bowl, root, blend(SKIN, RED, 0.35));
        b.outer(p, q, add(root, [0, (p[1] - 1.673) * 0.7, (p[2] + 0.012) * 0.7]), [0, 1.67, 0.12], blend(SKIN, RED, 0.2));
      });
    }
  }
  {
    // short hair: from its edge at the forehead, above the ears and in the neck to the top
    const edge = (a: number) => {
      const f = Math.abs(Math.atan2(Math.sin(a - FRONT), Math.cos(a - FRONT)));
      return f < 0.75 ? mix(1.744, 1.735, f / 0.75) : f < 1.2 ? mix(1.735, 1.69, smooth(0.75, 1.2, f)) : f < 1.75 ? mix(1.69, 1.707, smooth(1.2, 1.4, f)) : mix(1.703, 1.606, smooth(1.75, 2.3, f));
    };
    const rows = 8, strands = round(36, FRONT);
    b.differ = 0.13;
    b.loft(Array.from({ length: rows + 1 }, (_, j) => strands.map((a, i) => {
      const t = j / rows, y = mix(edge(a), 1.7905, 1 - (1 - t) ** 1.35), thick = j === 0 ? 0.0045 : mix(0.009, 0.02, smooth(1.66, 1.77, y)) * mix(0.75, 1.25, hash(i, j, 4)), p = faceAt(Math.min(y, 1.7875), a, thick);
      return [p[0] * 1.0, y + 0.017 * smooth(1.75, 1.79, y) + 0.004 * hash(i, j, 9), p[2]] as V3;
    })), HAIR, 2);
    b.differ = 0.035;
  }

  // ---------- legs and boots ----------
  for (const s of [1, -1]) {
    b.now = s > 0 ? Part.legL : Part.legR;
    const n = 16, dirs = round(n, Math.PI / n);
    const slices = LEG.map((l) => dirs.map((a, i) => {
      const [y, z, w, f, k, q, x] = l, fold = 0.007 * (smooth(0.12, 0, Math.abs(y - 0.5)) + smooth(0.1, 0, Math.abs(y - 0.25)) + smooth(0.09, 0, Math.abs(y - 0.86))) * (hash(i, Math.round(y * 100), s) - 0.35);
      const p = onSlice([y, z, w, f, k, q], a, fold, x);
      return [p[0] * s, y + 0.008 * (hash(i, Math.round(y * 200), 3) - 0.5), p[2]] as V3;
    }));
    b.loft(slices, TROUSERS, 2);
    // pocket on the thigh, pad on the knee
    b.box([0.183 * s, 0.7, 0.004], [0.03, 0.15, 0.115], shade(TROUSERS, 0.93), 0.01, [0, 0, -0.045 * s]);
    b.box([0.186 * s, 0.763, 0.004], [0.034, 0.045, 0.12], shade(TROUSERS, 1.06), 0.008, [0, 0, -0.045 * s]);
    const pad = [0.585, 0.565, 0.525, 0.485, 0.462].map((y, j) => Array.from({ length: 7 }, (_, i) => {
      const l = LEG[y > 0.55 ? 6 : y > 0.5 ? 7 : 8], a = FRONT + (i / 6 - 0.5) * 1.9 * (j % 4 ? 1 : 0.72), p = onSlice([y, l[1], l[2], l[3], l[4], 2.1], a, j % 4 && i % 6 ? 0.017 : 0.004, l[6]);
      return [p[0] * s, y, p[2]] as V3;
    }));
    for (let j = 1; j < pad.length; j++) for (let i = 1; i < 7; i++) {
      const c: V3 = [0.1 * s, 0.525, -0.02];
      b.outer(pad[j - 1][i - 1], pad[j - 1][i], pad[j][i], c, VEST);
      b.outer(pad[j - 1][i - 1], pad[j][i], pad[j][i - 1], c, VEST);
    }
    // the boot: its shaft, then slices from the heel to the toes
    b.loft([[0.235, 0.05, 0.048, 0.054], [0.19, 0.049, 0.05, 0.055], [0.15, 0.046, 0.054, 0.056], [0.115, 0.045, 0.066, 0.062], [0.085, 0.045, 0.078, 0.066]].map(([y, w, f, k]) => round(14, Math.PI / 14).map((a): V3 => {
      const p = onSlice([y, -0.006, w, f, k], a, 0, 0.103);
      return [p[0] * s, y, p[2]];
    })), BOOT, 1);
    const foot = (color: RGB, y0: number, slice: [z: number, wide: number, high: number][], out: number) => b.loft(slice.map(([z, w, h]): V3[] => {
      const x = (0.106 + 0.05 * Math.max(0, z)) * s, q = w + out;
      return [[x + q, y0, z], [x + q * 1.02, mix(y0, h, 0.45), z], [x + q * 0.72, mix(y0, h, 0.85), z], [x + q * 0.25, h, z], [x - q * 0.25, h, z], [x - q * 0.72, mix(y0, h, 0.85), z], [x - q * 1.02, mix(y0, h, 0.45), z], [x - q, y0, z]];
    }), color);
    foot(BOOT, 0.02, [[-0.077, 0.02, 0.075], [-0.066, 0.034, 0.1], [-0.04, 0.041, 0.115], [0.0, 0.041, 0.118], [0.04, 0.042, 0.108], [0.08, 0.046, 0.087], [0.12, 0.049, 0.07], [0.155, 0.046, 0.06], [0.18, 0.034, 0.049], [0.192, 0.018, 0.038]], 0);
    foot(SOLE, 0, [[-0.084, 0.02, 0.026], [-0.07, 0.036, 0.028], [-0.03, 0.041, 0.028], [0.03, 0.039, 0.024], [0.085, 0.047, 0.022], [0.13, 0.05, 0.022], [0.165, 0.045, 0.024], [0.19, 0.03, 0.026], [0.201, 0.014, 0.027]], 0.004);
    for (let i = 0; i < 4; i++) b.box([(0.107 + i * 0.002) * s, 0.124 - i * 0.0085, 0.054 + i * 0.022], [0.052, 0.006, 0.008], shade(TROUSERS, 0.75), 0.002, [0.45, 0, 0]);
  }

  // ---------- arms and hands ----------
  for (const [i, s] of [[0, 1], [1, -1]] as const) {
    b.now = i ? Part.armR : Part.armL;
    const shoulder = REST.armL as unknown as V3, elbow = REST.foreL as unknown as V3, w0 = unit(sub(elbow, shoulder)), w1 = unit(sub(HAND_L, elbow));
    const frame = (w: V3): [V3, V3] => {
      const v = unit(add([0, 0, 1], w, -w[2]));
      return [unit(cross(w, v)), v]; // to the outside or inside, to the front
    };
    const turnOut = (u: V3): V3 => (u[0] > 0 ? u : [-u[0], -u[1], -u[2]]), flip = (p: V3): V3 => [p[0] * s, p[1], p[2]];
    /** Along a bone: share of its length, radius outside, inside, to the front and back. */
    const arm = (from: V3, to: V3, w: V3, rows: number[][], n: number) => rows.map(([t, out, in_, front, back], j) => {
      const [u0, v] = frame(w), u = turnOut(u0), c = add(from, sub(to, from), t);
      return round(n, Math.PI / n).map((a, k) => {
        const x = Math.cos(a), y = Math.sin(a), f = 1 + (n === 14 ? 0.09 * (hash(k, j, 6) - 0.4) * smooth(0.3, 0.9, t) : 0);
        return flip(add(add(c, u, x * (x > 0 ? out : in_) * f), v, y * (y > 0 ? front : back) * f));
      });
    });
    // the sleeve goes over the muscle of the shoulder and is rolled up above the elbow
    b.loft(arm(shoulder, elbow, w0, [[-0.2, 0.03, 0.05, 0.034, 0.036], [-0.12, 0.052, 0.062, 0.055, 0.058], [0, 0.065, 0.066, 0.067, 0.068], [0.14, 0.069, 0.062, 0.068, 0.069], [0.3, 0.064, 0.056, 0.064, 0.064], [0.48, 0.056, 0.053, 0.063, 0.06], [0.64, 0.052, 0.051, 0.06, 0.056], [0.76, 0.051, 0.05, 0.056, 0.053]], 14), SHIRT, 1);
    b.loft(arm(shoulder, elbow, w0, [[0.73, 0.052, 0.05, 0.057, 0.054], [0.735, 0.06, 0.057, 0.064, 0.061], [0.85, 0.059, 0.056, 0.062, 0.06], [0.865, 0.048, 0.046, 0.05, 0.048]], 12), shade(SHIRT, 1.12), 0);
    // skin from there to the wrist, in one piece over the elbow
    b.loft([...arm(shoulder, elbow, w0, [[0.78, 0.044, 0.043, 0.047, 0.046], [0.92, 0.043, 0.042, 0.043, 0.047]], 12), ...arm(elbow, HAND_L, w1, [[0.03, 0.044, 0.043, 0.043, 0.047], [0.16, 0.046, 0.045, 0.049, 0.045], [0.32, 0.043, 0.042, 0.047, 0.042], [0.55, 0.035, 0.034, 0.04, 0.036], [0.78, 0.028, 0.027, 0.033, 0.03], [0.96, 0.0245, 0.0235, 0.031, 0.028]], 12)], SKIN, 0);
    // gloves; the palm looks towards the body, the fingers are closed around what he holds
    const [u0, v] = frame(w1), u = turnOut(u0), hand = (along: number, out: number, front: number): V3 => flip(add(add(add(HAND_L, w1, along), u, out), v, front));
    const oval = (along: number, thick: number, wide: number, mid = 0) => round(10, Math.PI / 10).map((a) => hand(along, Math.sign(Math.cos(a)) * Math.abs(Math.cos(a)) ** 0.8 * thick, mid + Math.sin(a) * wide));
    b.loft([oval(-0.03, 0.029, 0.034), oval(-0.022, 0.032, 0.037), oval(0.002, 0.029, 0.034), oval(0.022, 0.0185, 0.036, 0.002), oval(0.05, 0.017, 0.042, 0.002), oval(0.078, 0.0155, 0.043), oval(0.09, 0.011, 0.04)], GLOVE);
    const finger = (from: [number, number, number], bends: number[], long: number[], thick: number, drift: number) => {
      let [along, out, front] = from, a = 0;
      const at: V3[] = [hand(along - 0.012, out, front)];
      const size = [thick * 1.05];
      bends.forEach((by, k) => {
        a += by;
        at.push(hand(along, out, front));
        size.push(thick * (1.08 - 0.06 * k));
        along += Math.cos(a) * long[k];
        out -= Math.sin(a) * long[k];
        front += drift * long[k];
      });
      at.push(hand(along, out, front));
      size.push(thick * 0.72);
      b.pipe(at, size, 6, (p) => (dot(sub(p, at[at.length - 1]), sub(p, at[at.length - 1])) < 0.00035 ? SKIN : GLOVE));
    };
    [[0.086, 0.032, 0.95, 0.0098], [0.091, 0.0115, 1, 0.0102], [0.088, -0.009, 0.96, 0.0097], [0.081, -0.0285, 0.8, 0.0088]].forEach(([along, front, k, thick], j) => finger([along, 0.002, front], [0.75 + 0.06 * j, 1.15, 0.85], [0.043 * k, 0.027 * k, 0.022 * k], thick, 0));
    finger([0.024, -0.006, 0.034], [0.55, 0.35, 0.5], [0.036, 0.03, 0.024], 0.0115, 0.34);
  }

  const g = b.geometry(), count = b.pos.length / 3, index = new Uint8Array(4 * count), weight = new Float32Array(4 * count);
  for (let i = 0; i < count; i++) {
    const w = weights(b.part[i], b.pos.slice(3 * i, 3 * i + 3) as V3).filter(([, k]) => k > 0.001).slice(0, 4), sum = w.reduce((t, [, k]) => t + k, 0);
    w.forEach(([n, k], j) => {
      index[4 * i + j] = BONES.indexOf(n);
      weight[4 * i + j] = k / sum;
    });
  }
  g.setAttribute('skinIndex', new THREE.BufferAttribute(index, 4));
  g.setAttribute('skinWeight', new THREE.BufferAttribute(weight, 4));
  return g;
}

// ---------- weapons: the right hand holds them at 0, 0, 0; they point along +z ----------
const BLACK = rgb(0x24262a), GREY = rgb(0x3b3e43), TAN = rgb(0x6e6248), STEEL = rgb(0x55585c);
function rifle(): THREE.BufferGeometry {
  const b = new Builder(), t = Math.PI / 8;
  b.differ = 0.05;
  const tube = (z: [number, number][], y: number, n: number, c: RGB, turn = t) => b.pipe(z.map(([q]): V3 => [0, y, q]), z.map(([, r]) => r), n, c, 3, turn);
  b.plate([[-0.085, 0.032], [0.19, 0.032], [0.19, 0.074], [0.176, 0.084], [-0.075, 0.084], [-0.085, 0.074]], 0.0185, GREY, 0.005); // upper receiver
  b.plate([[-0.08, 0.034], [-0.082, 0.012], [-0.045, -0.004], [0.08, -0.004], [0.088, -0.034], [0.165, -0.026], [0.168, 0.034]], 0.0165, BLACK, 0.004); // lower, with the well of the magazine
  b.plate([[-0.036, 0.006], [0.012, 0.006], [0.004, -0.04], [-0.012, -0.098], [-0.054, -0.09], [-0.044, -0.045]], 0.0145, TAN, 0.006); // grip
  b.pipe([[0, -0.002, 0.012], [0, -0.034, 0.02], [0, -0.038, 0.05], [0, -0.03, 0.082]], [0.004, 0.0045, 0.0045, 0.004], 5, BLACK);
  b.pipe([[0, -0.002, 0.045], [0, -0.016, 0.047], [0, -0.026, 0.04]], [0.004, 0.0035, 0.003], 4, STEEL); // trigger
  tube([[0.186, 0.0225], [0.19, 0.0265], [0.45, 0.0255], [0.455, 0.021]], 0.052, 8, TAN); // handguard …
  for (let i = 0; i < 6; i++) for (const s of [1, -1]) b.box([0.0245 * s, 0.052, 0.225 + i * 0.038], [0.004, 0.012, 0.024], BLACK, 0.0015); // … with slots
  for (let i = 0; i < 22; i++) b.box([0, 0.0865, -0.062 + i * 0.0235], [0.019, 0.007, 0.0125], BLACK, 0.0015); // rail
  tube([[0.45, 0.0105], [0.585, 0.0092]], 0.05, 8, STEEL);
  tube([[0.578, 0.0125], [0.584, 0.0138], [0.632, 0.0138], [0.64, 0.0115]], 0.05, 8, BLACK);
  b.plate([[0.468, 0.055], [0.496, 0.055], [0.489, 0.09], [0.476, 0.09]], 0.006, BLACK, 0.002);
  tube([[-0.21, 0.014], [-0.08, 0.0155]], 0.055, 8, BLACK);
  b.plate([[-0.262, 0.077], [-0.135, 0.079], [-0.128, 0.04], [-0.18, 0.03], [-0.228, -0.04], [-0.262, -0.046]], 0.0165, TAN, 0.006); // stock
  b.plate([[-0.273, 0.078], [-0.262, 0.079], [-0.262, -0.048], [-0.273, -0.044]], 0.0175, BLACK, 0.003);
  // sight: body, ring and glass
  b.plate([[0.03, 0.088], [0.115, 0.088], [0.11, 0.104], [0.036, 0.104]], 0.013, BLACK, 0.003);
  b.pipe([[0, 0.121, 0.034], [0, 0.121, 0.04], [0, 0.121, 0.106], [0, 0.121, 0.112]], [0.0165, 0.02, 0.02, 0.0165], 10, BLACK, 0);
  for (const [z, c] of [[0.11, rgb(0x5a2f28)], [0.036, rgb(0x182024)]] as const) b.pipe([[0, 0.121, z - 0.001], [0, 0.121, z + 0.001]], [0.0168, 0.0168], 10, c);
  b.box([0.02, 0.121, 0.074], [0.012, 0.015, 0.015], GREY, 0.003);
  b.box([-0.0185, 0.056, 0.05], [0.003, 0.018, 0.055], BLACK, 0.001); // where the cases come out
  b.box([0.021, 0.076, -0.05], [0.014, 0.008, 0.02], STEEL, 0.002);
  return b.geometry();
}
function magazine(): THREE.BufferGeometry {
  const b = new Builder();
  b.plate([[0.096, 0.0], [0.158, 0.004], [0.162, -0.05], [0.176, -0.105], [0.194, -0.146], [0.136, -0.166], [0.116, -0.112], [0.1, -0.05]], 0.0115, GREY, 0.003);
  b.plate([[0.196, -0.143], [0.2, -0.154], [0.136, -0.175], [0.132, -0.164]], 0.0135, BLACK, 0.002);
  return b.geometry();
}
function lamp(): THREE.BufferGeometry {
  const b = new Builder();
  b.pipe([[0, 0, -0.1], [0, 0, -0.096], [0, 0, -0.036], [0, 0, -0.026], [0, 0, 0]], [0.01, 0.0125, 0.0125, 0.0165, 0.0175], 10, BLACK);
  b.box([0, 0.016, -0.06], [0.014, 0.014, 0.03], GREY, 0.003);
  return b.geometry();
}

let made: { body: THREE.BufferGeometry; rifle: THREE.BufferGeometry; mag: THREE.BufferGeometry; lamp: THREE.BufferGeometry } | null = null;
/** The character of the game with another body and another rifle. Everything he does comes from there. */
export function human(): Character {
  if (!made) {
    made = { body: body(), rifle: rifle(), mag: magazine(), lamp: lamp() };
    LENGTH.fore += 0.066; // he holds things in his palm, not at the wrist
  }
  const c = new Character(0xffffff), own = c as unknown as { guns: THREE.Mesh[]; mags: THREE.Mesh[]; lamp: THREE.Group }, mat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
  c.root.traverse((o) => {
    if (o instanceof THREE.SkinnedMesh) {
      o.geometry = made!.body;
      o.material = mat;
    }
  });
  own.guns[0].geometry = made.rifle;
  own.mags[0].geometry = made.mag;
  const [tube, glass] = own.lamp.children as THREE.Mesh[];
  tube.geometry = made.lamp;
  glass.scale.setScalar(0.5);
  for (const m of [own.guns[0], own.mags[0], tube]) m.material = mat;
  return c;
}
export const bodyTriangles = () => (made ? made.body.getAttribute('position').count / 3 : 0);

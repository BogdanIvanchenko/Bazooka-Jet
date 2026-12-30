import * as THREE from 'three';
import { blend, clamp, fbm, hash, mix, noise, random, rgb, smooth, type RGB } from './shape';

/**
 * The ground: 1024 × 1024 m, a point about every metre. The points are moved a little out of their
 * grid, so that the triangles look grown and not woven. What is drawn close by is exactly what one stands on.
 */
export const SIZE = 1024, HALF = SIZE / 2, SEA = 0;
const N = SIZE, W = N + 1, MOVED = 0.22;
/** Where the house stands, and the way from the lake past the start to it. */
export const HOUSE = { x: 24, z: -26 };
const PATH = [[-62, 58], [-40, 38], [-16, 20], [0, 4], [12, -12], [21, -20.4]];

export function pathAt(x: number, z: number): number {
  let d = Infinity;
  for (let i = 1; i < PATH.length; i++) {
    const [ax, az] = PATH[i - 1], [bx, bz] = PATH[i], vx = bx - ax, vz = bz - az, t = clamp(((x - ax) * vx + (z - az) * vz) / (vx * vx + vz * vz), 0, 1);
    d = Math.min(d, Math.hypot(x - ax - vx * t, z - az - vz * t));
  }
  return d + 0.7 * noise(x * 0.35, z * 0.35, 91);
}

/** Rain runs down, takes soil along and leaves it where it slows: that makes gullies, ridges and fans. */
function erode(h: Float32Array, w: number, drops: number) {
  const r = random(5);
  for (let k = 0; k < drops; k++) {
    let x = 2 + r() * (w - 5), y = 2 + r() * (w - 5), dx = 0, dy = 0, v = 1, water = 1, soil = 0;
    for (let s = 0; s < 40; s++) {
      const i = Math.floor(x), j = Math.floor(y), u = x - i, q = y - j, o = j * w + i;
      const a = h[o], b = h[o + 1], c = h[o + w], d = h[o + w + 1], gx = (b - a) * (1 - q) + (d - c) * q, gy = (c - a) * (1 - u) + (d - b) * u;
      const here = a * (1 - u) * (1 - q) + b * u * (1 - q) + c * (1 - u) * q + d * u * q;
      dx = dx * 0.08 - gx * 0.92;
      dy = dy * 0.08 - gy * 0.92;
      const l = Math.hypot(dx, dy);
      if (l < 1e-5) break;
      dx /= l;
      dy /= l;
      x += dx;
      y += dy;
      if (x < 2 || y < 2 || x > w - 4 || y > w - 4) break;
      const i2 = Math.floor(x), j2 = Math.floor(y), u2 = x - i2, q2 = y - j2, o2 = j2 * w + i2;
      const fall = h[o2] * (1 - u2) * (1 - q2) + h[o2 + 1] * u2 * (1 - q2) + h[o2 + w] * (1 - u2) * q2 + h[o2 + w + 1] * u2 * q2 - here;
      const can = Math.max(-fall, 0.02) * v * water * 3;
      const put = (n: number) => {
        h[o] += n * (1 - u) * (1 - q);
        h[o + 1] += n * u * (1 - q);
        h[o + w] += n * (1 - u) * q;
        h[o + w + 1] += n * u * q;
      };
      if (soil > can || fall > 0) {
        const n = fall > 0 ? Math.min(fall, soil) : (soil - can) * 0.3;
        soil -= n;
        put(n);
      } else {
        const n = Math.min((can - soil) * 0.25, -fall);
        soil += n;
        put(-n);
      }
      v = Math.sqrt(Math.max(0, v * v - fall * 0.6));
      water *= 0.97;
      if (here < SEA - 1) break;
    }
  }
}

function shapeOf(x: number, z: number): number {
  const wx = x + 45 * noise(x / 170, z / 170, 11), wz = z + 45 * noise(x / 170, z / 170, 12), r = Math.hypot(wx, wz) / HALF;
  let ridge = 0, a = 0.55, f = 1 / 260;
  for (let i = 0; i < 5; i++) {
    const n = 1 - Math.abs(noise(wx * f, wz * f, 20 + i));
    ridge += a * n * n;
    a *= 0.48;
    f *= 2.07;
  }
  const high = smooth(0.4, 1.02, r) * (0.75 + 0.35 * noise(x / 300, z / 300, 31));
  let h = 6.5 + 9 * fbm(x / 130, z / 130, 4, 1) * smooth(18, 90, Math.hypot(x, z)) + 1.6 * fbm(x / 28, z / 28, 3, 8) + high * (18 + 125 * ridge);
  const lake = Math.hypot((wx + 128) / 1.25, wz - 96) / 78;
  h = mix(h, Math.min(h, 1.4 - 9 * (1 - lake)), smooth(1.35, 0.85, lake));
  return h;
}

const up = new Float32Array(W * W), px = new Float32Array(W * W), pz = new Float32Array(W * W);

/** Works the ground out. It takes a second or two. */
export function makeLand() {
  const C = SIZE / 2 + 1, coarse = new Float32Array(C * C); // every 2 m
  for (let j = 0; j < C; j++) for (let i = 0; i < C; i++) coarse[j * C + i] = shapeOf(i * 2 - HALF, j * 2 - HALF);
  erode(coarse, C, 90000);
  const at = (i: number, j: number) => coarse[clamp(j, 0, C - 1) * C + clamp(i, 0, C - 1)];
  const cubic = (a: number, b: number, c: number, d: number, t: number) => b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));
  for (let j = 0; j < W; j++) for (let i = 0; i < W; i++) {
    const o = j * W + i, edge = i === 0 || j === 0 || i === N || j === N;
    const x = i - HALF + (edge ? 0 : (hash(i, j, 1) * 2 - 1) * MOVED), z = j - HALF + (edge ? 0 : (hash(i, j, 2) * 2 - 1) * MOVED);
    const u = (x + HALF) / 2, v = (z + HALF) / 2, a = Math.floor(u), b = Math.floor(v), rows = [-1, 0, 1, 2].map((k) => cubic(at(a - 1, b + k), at(a, b + k), at(a + 1, b + k), at(a + 2, b + k), u - a));
    let h = cubic(rows[0], rows[1], rows[2], rows[3], v - b);
    const steep = Math.hypot(at(a + 1, b) - at(a - 1, b), at(a, b + 1) - at(a, b - 1)) / 4;
    // rock breaks into ledges, soil is only a little uneven
    h += (0.09 + 1.5 * smooth(0.55, 1.1, steep)) * fbm(x / 3.1, z / 3.1, 2, 41);
    h -= 0.12 * smooth(1.7, 0.6, pathAt(x, z)) * smooth(0.2, 1, h);
    const house = Math.max(Math.abs(x - HOUSE.x) - 6, Math.abs(z - HOUSE.z) - 6);
    if (house < 9) h = mix(LEVEL.house ||= shapeOf(HOUSE.x, HOUSE.z), h, smooth(0, 9, house));
    px[o] = x;
    pz[o] = z;
    up[o] = h;
  }
}
/** Height the house stands on. */
export const LEVEL = { house: 0 };

/** Which way the square at (i, j) is cut in two: along the diagonal with the smaller difference in height. */
const falls = (o: number) => Math.abs(up[o] - up[o + W + 1]) < Math.abs(up[o + 1] - up[o + W]);
const found = { h: 0, nx: 0, ny: 1, nz: 0 };
function inTriangle(x: number, z: number, a: number, b: number, c: number): boolean {
  const ax = px[a], az = pz[a], ux = px[b] - ax, uz = pz[b] - az, vx = px[c] - ax, vz = pz[c] - az, d = ux * vz - uz * vx, qx = x - ax, qz = z - az;
  const s = (qx * vz - qz * vx) / d, t = (ux * qz - uz * qx) / d;
  if (s < -1e-5 || t < -1e-5 || s + t > 1.00001) return false;
  const uy = up[b] - up[a], vy = up[c] - up[a];
  found.h = up[a] + s * uy + t * vy;
  let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  const l = Math.hypot(nx, ny, nz) * (ny < 0 ? -1 : 1);
  found.nx = nx / l;
  found.ny = ny / l;
  found.nz = nz / l;
  return true;
}
function inSquare(x: number, z: number, i: number, j: number): boolean {
  if (i < 0 || j < 0 || i >= N || j >= N) return false;
  const o = j * W + i;
  return falls(o) ? inTriangle(x, z, o, o + W, o + W + 1) || inTriangle(x, z, o, o + W + 1, o + 1) : inTriangle(x, z, o, o + W, o + 1) || inTriangle(x, z, o + 1, o + W, o + W + 1);
}
/** Height of the ground, exactly as it is drawn close by. */
export function groundAt(x: number, z: number): number {
  x = clamp(x, -HALF + 0.01, HALF - 0.01);
  z = clamp(z, -HALF + 0.01, HALF - 0.01);
  const i = Math.floor(x + HALF), j = Math.floor(z + HALF);
  if (inSquare(x, z, i, j)) return found.h;
  for (let b = -1; b < 2; b++) for (let a = -1; a < 2; a++) if ((a || b) && inSquare(x, z, i + a, j + b)) return found.h;
  return up[j * W + i];
}
/** Likewise, with the way its surface looks. The result is used again by the next call. */
export function surfaceAt(x: number, z: number): Readonly<typeof found> {
  groundAt(x, z);
  return found;
}
/** Metres along a ray to the ground, or Infinity. */
export function rayGround(o: THREE.Vector3, d: THREE.Vector3, far: number): number {
  let t = 0, last = 0;
  while (t <= far) {
    const above = o.y + d.y * t - groundAt(o.x + d.x * t, o.z + d.z * t);
    if (above <= 0) {
      if (t === 0) return 0;
      let a = last, b = t;
      for (let k = 0; k < 12; k++) {
        const m = (a + b) / 2;
        if (o.y + d.y * m > groundAt(o.x + d.x * m, o.z + d.z * m)) a = m;
        else b = m;
      }
      return b;
    }
    last = t;
    if (t === far) break;
    t = Math.min(far, t + clamp(above * 0.4, 0.12, 6));
  }
  return Infinity;
}

const TONES = {
  grass: rgb(0x5f7440), lush: rgb(0x4c6636), dry: rgb(0x8e8a54), soil: rgb(0x7a6242), path: rgb(0x96805c), sand: rgb(0xb8a67c), mud: rgb(0x5f5a42),
  rock: rgb(0x827d74), dark: rgb(0x64615c), scree: rgb(0x958e80), snow: rgb(0xe9eef4),
};
/** What grows and lies at a place: its colour, and how much grass, 0–1. */
export function coverAt(x: number, z: number, h: number, ny: number): { color: RGB; grass: number } {
  const wide = fbm(x / 46, z / 46, 3, 61), fine = noise(x / 5, z / 5, 65), slope = Math.acos(clamp(ny, 0, 1));
  let color = blend(blend(TONES.grass, TONES.lush, smooth(-0.1, 0.35, wide)), TONES.dry, 0.75 * smooth(0.02, -0.32, wide + 0.08 * fine) + 0.4 * smooth(30, 75, h));
  let grass = 1;
  const cover = (c: RGB, k: number) => {
    color = blend(color, c, k);
    grass *= 1 - k;
  };
  cover(TONES.soil, smooth(0.42, 0.62, slope + 0.1 * fine));
  cover(TONES.path, 0.95 * smooth(1.5, 0.75, pathAt(x, z)));
  cover(TONES.scree, smooth(48, 78, h + 14 * wide + 4 * fine) * smooth(0.3, 0.5, slope));
  cover(blend(TONES.rock, TONES.dark, smooth(-0.3, 0.4, noise(x / 9, h / 4, 66))), smooth(0.66, 0.82, slope + 0.08 * fine));
  cover(TONES.sand, smooth(1.15, 0.55, h + 0.2 * fine));
  cover(TONES.mud, smooth(-0.1, -1.4, h));
  cover(TONES.snow, smooth(88, 104, h + 9 * wide + 3 * fine) * smooth(0.95, 0.7, slope));
  return { color, grass };
}

const PART = 64, STEPS = [1, 1, 2, 4, 8], REACH = [30, 95, 210, 430], LAST = 4;
interface Part { x: number; z: number; mesh: THREE.Mesh; made: (THREE.BufferGeometry | undefined)[]; level: number }
const tick = () => performance.now();
/** The ground in parts, each of them coarser the further away it is. */
export class Ground {
  readonly group = new THREE.Group();
  private readonly parts: Part[] = [];
  private work: { p: Part; want: number; run: Generator<void, THREE.BufferGeometry> } | null = null;
  constructor() {
    const material = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
    // the colours are stored as their roots, so that eight bits are enough for dark ones
    material.onBeforeCompile = (s) => (s.vertexShader = s.vertexShader.replace('#include <beginnormal_vertex>', 'vec3 objectNormal = vec3(0.0, 1.0, 0.0);').replace('#include <color_vertex>', '#include <color_vertex>\nvColor *= vColor;'));
    for (let j = 0; j < N / PART; j++) for (let i = 0; i < N / PART; i++) {
      const mesh = new THREE.Mesh(finish(this.make(i, j, LAST)), material);
      mesh.receiveShadow = true;
      this.group.add(mesh);
      this.parts.push({ x: (i + 0.5) * PART - HALF, z: (j + 0.5) * PART - HALF, mesh, made: [undefined, undefined, undefined, undefined, mesh.geometry], level: LAST });
    }
  }
  /** One part, row by row, so that the work can be spread over several pictures. Level 0 cuts each triangle into four. */
  private *make(pi: number, pj: number, level: number): Generator<void, THREE.BufferGeometry> {
    const s = STEPS[level], n = PART / s, pos: number[] = [], col: number[] = [];
    const point = (i: number, j: number) => (pj * PART + j * s) * W + pi * PART + i * s;
    type P = [number, number, number];
    const small = (a: P, b: P, c: P) => {
      const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2], ny = uz * vx - ux * vz, l = Math.hypot(uy * vz - uz * vy, ny, ux * vy - uy * vx);
      const x = (a[0] + b[0] + c[0]) / 3, z = (a[2] + b[2] + c[2]) / 3, { color } = coverAt(x, z, (a[1] + b[1] + c[1]) / 3, ny / l), k = 0.94 + 0.12 * hash(Math.round(x * 50), Math.round(z * 50), 7);
      for (const p of [a, b, c]) {
        pos.push(...p);
        col.push(color[0] * k, color[1] * k, color[2] * k);
      }
    };
    /** Between two points, moved a little: the same from both of its sides. */
    const half = (a: number, b: number): P => {
      const p = Math.min(a, b), q = Math.max(a, b), t = 0.5 + 0.24 * (hash(p, q, 8) - 0.5);
      return [px[p] + (px[q] - px[p]) * t, up[p] + (up[q] - up[p]) * t + 0.035 * (hash(p, q, 9) - 0.5), pz[p] + (pz[q] - pz[p]) * t];
    };
    const tri = (a: number, b: number, c: number) => {
      if (level === 0) {
        const [A, B, C] = [a, b, c].map((p): P => [px[p], up[p], pz[p]]), d = half(a, b), e = half(b, c), f = half(c, a);
        small(A, d, f);
        small(d, B, e);
        small(f, e, C);
        small(d, e, f);
        return;
      }
      const ux = px[b] - px[a], uy = up[b] - up[a], uz = pz[b] - pz[a], vx = px[c] - px[a], vy = up[c] - up[a], vz = pz[c] - pz[a];
      const ny = uz * vx - ux * vz, l = Math.hypot(uy * vz - uz * vy, ny, ux * vy - uy * vx);
      const x = (px[a] + px[b] + px[c]) / 3, h = (up[a] + up[b] + up[c]) / 3, z = (pz[a] + pz[b] + pz[c]) / 3, { color } = coverAt(x, z, h, ny / l), k = 0.95 + 0.1 * hash(a, b, c);
      for (const p of [a, b, c]) {
        pos.push(px[p], up[p], pz[p]);
        col.push(color[0] * k, color[1] * k, color[2] * k);
      }
    };
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      if (i % 16 === 0) yield;
      const a = point(i, j), b = point(i + 1, j), c = point(i + 1, j + 1), d = point(i, j + 1);
      if (Math.abs(up[a] - up[c]) < Math.abs(up[b] - up[d])) {
        tri(a, d, c);
        tri(a, c, b);
      } else {
        tri(a, d, b);
        tri(b, d, c);
      }
    }
    // an apron all around closes the gaps to coarser neighbours
    const deep = 0.6 + s * 0.9, hang = (a: number, b: number) => {
      const { color } = coverAt(px[a], pz[a], up[a], 0.95);
      for (const [p, y] of [[a, 0], [b, 0], [b, deep], [a, 0], [b, deep], [a, deep]]) {
        pos.push(px[p], up[p] - y, pz[p]);
        col.push(...color);
      }
    };
    for (let i = 0; i < n; i++) {
      hang(point(i + 1, 0), point(i, 0));
      hang(point(i, n), point(i + 1, n));
      hang(point(0, i), point(0, i + 1));
      hang(point(n, i + 1), point(n, i));
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(new Uint8Array(col.map((v) => clamp(Math.sqrt(v), 0, 1) * 255)), 3, true));
    g.computeBoundingSphere();
    return g;
  }
  /** Call for every picture. Makes finer or coarser parts for at most `ms` milliseconds, the closest first. */
  update(eye: THREE.Vector3, ms = 1.5) {
    const end = tick() + ms;
    do {
      if (!this.work) {
        let best = Infinity, next: { p: Part; want: number } | null = null;
        for (const p of this.parts) {
          const d = Math.hypot(Math.max(0, Math.abs(p.x - eye.x) - PART / 2), Math.max(0, Math.abs(p.z - eye.z) - PART / 2)), i = REACH.findIndex((r) => d < r), want = i < 0 ? LAST : i;
          if (p.level === want) continue;
          if (p.made[want]) this.show(p, want);
          else if (d < best) {
            best = d;
            next = { p, want };
          }
        }
        if (!next) return;
        this.work = { ...next, run: this.make((next.p.x + HALF) / PART - 0.5, (next.p.z + HALF) / PART - 0.5, next.want) };
      }
      const { p, want, run } = this.work, r = run.next();
      if (r.done) {
        p.made[want] = r.value;
        this.show(p, want);
        this.work = null;
      }
    } while (tick() < end);
  }
  private show(p: Part, level: number) {
    // the finest ones are large, and only a few are needed at a time
    if (p.level === 0) {
      p.made[0]?.dispose();
      p.made[0] = undefined;
    }
    p.mesh.geometry = p.made[level]!;
    p.level = level;
  }
}
function finish<T>(run: Generator<void, T>): T {
  for (;;) {
    const r = run.next();
    if (r.done) return r.value;
  }
}

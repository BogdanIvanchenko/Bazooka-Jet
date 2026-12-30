import { paintNoise, painted, type TextureDef } from './paint';
import { hash3 } from './voxel';

/** A voxel model before it is placed in the world. Colors: 0 = empty. */
export interface ShapeDef {
  name: string;
  nx: number;
  ny: number;
  nz: number;
  colors: Uint32Array;
}

/**
 * Painters work in "design units" (u) of 1/8 m, so shapes keep their real size
 * whatever the voxel resolution. x, y, z are voxel indices of the reference
 * resolution of 12 voxels per metre (S = 1.5 per design unit), for thin features
 * such as bands and frames: they keep their thickness at every resolution.
 */
const S = 1.5;
type Painter = (ux: number, uy: number, uz: number, x: number, y: number, z: number) => number; // 0 = empty

function jitter(color: number, x: number, y: number, z: number, amount = 0.12): number {
  const k = 1 - amount / 2 + hash3(x, y, z, 99) * amount;
  const r = Math.min(255, Math.round(((color >> 16) & 255) * k));
  const g = Math.min(255, Math.round(((color >> 8) & 255) * k));
  const b = Math.min(255, Math.round((color & 255) * k));
  // bit 24 marks "solid" so pure black still counts as a voxel
  return 0x1000000 | (r << 16) | (g << 8) | b;
}

/** w, h, d in design units. */
function build(name: string, w: number, h: number, d: number, paint: Painter, res: number): ShapeDef {
  const s = res / 8;
  const nx = Math.round(w * s), ny = Math.round(h * s), nz = Math.round(d * s);
  const ref = (i: number, n: number, units: number) => Math.floor(((i + 0.5) / n) * Math.round(units * S));
  const colors = new Uint32Array(nx * ny * nz);
  for (let y = 0; y < ny; y++)
    for (let z = 0; z < nz; z++)
      for (let x = 0; x < nx; x++) {
        const c = paint((x + 0.5) / s, (y + 0.5) / s, (z + 0.5) / s, ref(x, nx, w), ref(y, ny, h), ref(z, nz, d));
        if (c) colors[x + nx * (z + nz * y)] = jitter(c, x, y, z);
      }
  return { name, nx, ny, nz, colors };
}

const inR = (v: number, a: number, b: number) => v >= a && v < b;

/** Wooden supply crate with a darker frame and diagonal braces. */
function crate(res: number): ShapeDef {
  const n = 12, h = 11;
  const N = n * S, H = Math.round(h * S);
  return build('Supply crate', n, h, n, (ux, uy, uz, x, y, z) => {
    const ex = x < 2 || x >= N - 2, ey = y < 2 || y >= H - 2, ez = z < 2 || z >= N - 2;
    if (Number(ex) + Number(ey) + Number(ez) >= 2) return 0x4a3a20;
    if ((ex && Math.abs(uy - uz * (h / n)) < 0.8) || (ez && Math.abs(uy - ux * (h / n)) < 0.8)) return 0x5a4626;
    return y % 4 === 0 ? 0x7d6a3e : 0x948050;
  }, res);
}

/** Red fuel barrel with hazard band. */
function barrel(res: number): ShapeDef {
  const d = 12, h = 14, r = d / 2;
  const H = Math.round(h * S);
  return build('Fuel barrel', d, h, d, (ux, _uy, uz, _x, y) => {
    const dx = ux - r, dz = uz - r;
    const dist = Math.sqrt(dx * dx + dz * dz);
    if (dist > r) return 0;
    if (y === H - 1) return dist > r - 1 ? 0x3a3a3a : 0x6e6e6e;
    if (y === 5 || y === H - 6) return 0x2b2b2b;
    if (y >= 9 && y <= 11) return (Math.floor(Math.atan2(dz, dx) * 3) & 1) ? 0xe0b020 : 0x222222;
    return 0xb23a28;
  }, res);
}

/** Alien egg pod: spotted ellipsoid with glowing veins. */
function egg(res: number): ShapeDef {
  const rx = 6, ry = 8.5, rz = 6;
  return build('Alien egg', 12, 17, 12, (ux, uy, uz, x, y, z) => {
    const dx = (ux - rx) / rx;
    const dy = (uy - ry) / ry;
    const dz = (uz - rz) / rz;
    const w = 1 + 0.15 * -dy; // slightly wider at the bottom
    if (dx * dx * w + dy * dy + dz * dz * w > 1) return 0;
    const vein = Math.abs(Math.sin(ux * 0.9 + uy * 0.55) + Math.cos(uz * 0.8 - uy * 0.4)) < 0.16;
    if (vein) return 0xc8f040;
    return hash3(Math.floor(x / 3), Math.floor(y / 3), Math.floor(z / 3), 7) > 0.8 ? 0x2f4f1e : 0x5d8a3a;
  }, res);
}

/** Training robot dummy: legs, torso, arms, head with red visor. */
function robot(res: number): ShapeDef {
  return build('Robot dummy', 14, 20, 8, (ux, uy, uz) => {
    const front = uz >= 1 && uz < 1.5; // first voxel layer of torso / head
    // legs
    if (uy < 7 && inR(uz, 2, 6) && (inR(ux, 3, 6) || inR(ux, 8, 11))) return uy < 2 ? 0x3a3f48 : 0x8890a0;
    // torso
    if (inR(uy, 7, 15) && inR(ux, 2, 12) && inR(uz, 1, 7)) {
      if (inR(uy, 11, 12) && inR(ux, 4, 10) && front) return 0xf0a020; // chest stripe
      if (inR(uy, 13, 14) && inR(ux, 5, 9) && front) return 0x30e0ff; // status lights
      return uy < 8 ? 0x444a55 : 0x9aa2b2;
    }
    // arms
    if (inR(uy, 8, 15) && inR(uz, 2, 6) && (ux < 2 || ux >= 12)) return uy < 10 ? 0x444a55 : 0x8890a0;
    // head
    if (inR(uy, 15, 20) && inR(ux, 4, 10) && inR(uz, 1, 7)) {
      if (inR(uy, 17, 18) && front && inR(ux, 5, 9)) return 0xff3020; // visor
      return 0xaab2c2;
    }
    return 0;
  }, res);
}

/** Power generator: metal base, coil column and cyan lights. */
function generator(res: number): ShapeDef {
  const n = 14, h = 15;
  const N = Math.round(n * S);
  return build('Generator', n, h, n, (ux, uy, uz, x, y, z) => {
    if (uy < 4) {
      if (inR(uy, 3, 4) && (x === 0 || x === N - 1 || z === 0 || z === N - 1)) return 0x30e0ff;
      return 0x3a4250;
    }
    const dx = ux - n / 2, dz = uz - n / 2;
    const d = Math.sqrt(dx * dx + dz * dz);
    if (d < 4.2) return y % 4 === 0 ? 0xc07030 : 0x5a6270; // coil rings
    // four corner posts
    if ((ux < 2 || ux >= n - 2) && (uz < 2 || uz >= n - 2) && uy < h - 2) return y % 6 === 2 ? 0x30e0ff : 0x2e3440;
    if (inR(uy, h - 3, h - 2) && d < 6) return 0x3a4250;
    return 0;
  }, res);
}

/** Alien totem: stacked, tapering stone blocks with glowing eyes. */
function totem(res: number): ShapeDef {
  const n = 10;
  const N = Math.round(n * S);
  return build('Alien totem', n, 22, n, (ux, uy, _uz, x, _y, z) => {
    const tier = Math.floor(uy / 5);
    const inset = Math.round([0, 1, 0, 1, 2][Math.min(tier, 4)] * S);
    if (x < inset || x >= N - inset || z < inset || z >= N - inset) return 0;
    const rim = x === inset || x === N - inset - 1 || z === inset || z === N - inset - 1;
    if (inR(uy % 5, 4, 5) && rim) return 0x4a3e34;
    if ((inR(uy, 12, 13) || inR(uy, 17, 18)) && z === inset && (inR(ux, 3, 4) || inR(ux, 6, 7))) return 0xff8020; // eyes
    if (inR(uy, 7, 8) && z === inset && inR(ux, 3, 7)) return 0x9a40ff; // mouth
    return 0x7a6a5a;
  }, res);
}

const MAKERS = { crate, barrel, egg, robot, generator, totem };
export type TargetType = keyof typeof MAKERS;
export const TARGET_TYPES = Object.keys(MAKERS) as TargetType[];

const cache = new Map<string, ShapeDef>();

/**
 * The shape turned by `rot` × 90° (same direction as a positive three.js Y
 * rotation). Shared and cached: copy `colors` before carving it.
 */
export function targetShape(type: TargetType, rot = 0, res = 12): ShapeDef {
  const key = `${type}:${rot}:${res}`;
  let s = cache.get(key);
  if (!s) {
    if (rot === 0) s = MAKERS[type](res);
    else {
      s = turned(targetShape(type, rot - 1, res));
    }
    cache.set(key, s);
  }
  return s;
}

function turned(p: ShapeDef): ShapeDef {
  const colors = new Uint32Array(p.colors.length);
  for (let y = 0; y < p.ny; y++)
    for (let z = 0; z < p.nz; z++)
      for (let x = 0; x < p.nx; x++) {
        // (x, z) → (z, nx-1-x) in a grid that is nz wide and nx deep
        colors[z + p.nz * (p.nx - 1 - x + p.nx * y)] = p.colors[x + p.nx * (z + p.nz * y)];
      }
  return { name: p.name, nx: p.nz, ny: p.ny, nz: p.nx, colors };
}

const paintedCache = new Map<string, ShapeDef>();

/** A shape with a texture laid over it. Its relief takes voxels off where the noise is low. */
export function paintedShape(type: TargetType, rot: number, res: number, tex?: TextureDef): ShapeDef {
  if (!tex) return targetShape(type, rot, res);
  const key = `${type}:${rot}:${res}:${JSON.stringify(tex)}`;
  let s = paintedCache.get(key);
  if (s) return s;
  if (paintedCache.size > 80) paintedCache.clear();
  if (rot) s = turned(paintedShape(type, rot - 1, res, tex));
  else {
    const p = targetShape(type, 0, res), { nx, ny, nz } = p, colors = p.colors.slice(), v = 1 / res, cell = { x: v, y: v, z: v };
    const at = (x: number, y: number, z: number) => x + nx * (z + nz * y), noise = new Float32Array(colors.length);
    for (let y = 0; y < ny; y++) for (let z = 0; z < nz; z++) for (let x = 0; x < nx; x++) if (colors[at(x, y, z)]) noise[at(x, y, z)] = paintNoise(tex, (x + 0.5) * v, (y + 0.5) * v, (z + 0.5) * v, cell);
    const layers = Math.min(3, Math.round(tex.relief * res));
    for (let l = 1; l <= layers; l++) {
      const off: number[] = [], free = (x: number, y: number, z: number) => x < 0 || y < 0 || z < 0 || x >= nx || y >= ny || z >= nz || !colors[at(x, y, z)];
      for (let y = 1; y < ny; y++) for (let z = 0; z < nz; z++) for (let x = 0; x < nx; x++) {
        const i = at(x, y, z);
        if (colors[i] && noise[i] < 1 - l / (layers + 1) && (free(x - 1, y, z) || free(x + 1, y, z) || free(x, y + 1, z) || free(x, y, z - 1) || free(x, y, z + 1))) off.push(i);
      }
      for (const i of off) colors[i] = 0;
    }
    for (let i = 0; i < colors.length; i++) if (colors[i]) colors[i] = 0x1000000 | painted(tex, colors[i] & 0xffffff, noise[i]);
    s = { ...p, colors };
  }
  paintedCache.set(key, s);
  return s;
}

import * as THREE from 'three';
import { hash3 } from './voxel';

/**
 * Painted textures: noise per voxel, turned into 2–4 colours. The lowest noise gets the first
 * colour, the highest the last, and `relief` moves the surface the same way. Worked out here for
 * the ground, objects and debris, and by the shader for whole walls: keep both alike.
 */
export interface TextureDef {
  colors: string[]; // 2–4 of #rrggbb
  size: number; // width of the patches, metres
  grain: number; // 0 = smooth patches, 1 = every voxel on its own
  soft: number; // of the borders between colours, 0–1
  blend: number; // 0 = as it was, 1 = only this
  relief: number; // how much higher the highest spots are than the lowest, metres
  seed: number;
}
export const TEXTURE = { size: [0.2, 12], relief: [0, 2], seeds: 9999 } as const;

export const TEXTURES: Record<string, Omit<TextureDef, 'seed'>> = {
  Grass: { colors: ['#2f4a22', '#43662c', '#5c8238', '#7d9a45'], size: 2, grain: 0.4, soft: 0.3, blend: 0.95, relief: 0.25 },
  Dirt: { colors: ['#3a2a1e', '#523a28', '#6b4e36'], size: 1.5, grain: 0.45, soft: 0.3, blend: 0.95, relief: 0.25 },
  Sand: { colors: ['#a88a58', '#c4a56c', '#d9bf88'], size: 4, grain: 0.25, soft: 0.6, blend: 0.95, relief: 0.5 },
  Rock: { colors: ['#3b3d42', '#54575d', '#6f7278', '#8b8d90'], size: 1.2, grain: 0.3, soft: 0.1, blend: 0.95, relief: 0.5 },
  Snow: { colors: ['#b9c8dc', '#dde6f0', '#f4f7fa'], size: 3, grain: 0.2, soft: 0.7, blend: 1, relief: 0.25 },
  Moss: { colors: ['#4c4a42', '#3f5330', '#5d7a38'], size: 0.8, grain: 0.35, soft: 0.1, blend: 0.8, relief: 0 },
  Rust: { colors: ['#4b4f55', '#6e4630', '#a05a2c'], size: 1, grain: 0.4, soft: 0.2, blend: 0.85, relief: 0 },
  Lava: { colors: ['#1c1614', '#2c1d18', '#8a2c10', '#ff7a1a'], size: 2, grain: 0.15, soft: 0.2, blend: 1, relief: 0.5 },
};
export const defaultTexture = (): TextureDef => ({ ...TEXTURES.Grass, colors: [...TEXTURES.Grass.colors], seed: 1 });

const ease = (t: number) => t * t * (3 - 2 * t);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

export function noise(x: number, y: number, z: number, seed: number): number {
  const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z), u = ease(x - i), v = ease(y - j), w = ease(z - k);
  const h = (a: number, b: number, c: number) => hash3(i + a, j + b, k + c, seed);
  return lerp(lerp(lerp(h(0, 0, 0), h(1, 0, 0), u), lerp(h(0, 1, 0), h(1, 1, 0), u), v), lerp(lerp(h(0, 0, 1), h(1, 0, 1), u), lerp(h(0, 1, 1), h(1, 1, 1), u), v), w);
}

/** The noise at a voxel, 0–1. (x, y, z) is its middle, `cell` its size. */
export function paintNoise(t: TextureDef, x: number, y: number, z: number, cell: { x: number; y: number; z: number }): number {
  const s = 1 / t.size;
  const n = noise(x * s, y * s, z * s, t.seed) * 0.65 + noise(x * s * 2.7 + 5.3, y * s * 2.7 + 1.7, z * s * 2.7 + 9.1, t.seed) * 0.35;
  const g = hash3(Math.floor(x / cell.x), Math.floor(y / cell.y), Math.floor(z / cell.z), t.seed + 17);
  return Math.min(0.9999, Math.max(0, 0.5 + (n - 0.5) * 2.2 * (1 - t.grain) + (g - 0.5) * t.grain));
}

const STEPS = 256;
const tables = new Map<string, Uint32Array>();
/** Colour for every level of noise, 0xRRGGBB. */
function table(t: TextureDef): Uint32Array {
  const key = `${t.colors.join()}/${t.soft}`;
  let out = tables.get(key);
  if (out) return out;
  if (tables.size > 200) tables.clear();
  const list = t.colors.map((c) => new THREE.Color(c)), n = list.length, c = new THREE.Color();
  out = new Uint32Array(STEPS);
  for (let k = 0; k < STEPS; k++) {
    const u = ((k + 0.5) / STEPS) * n - 0.5, i = Math.floor(u), f = u - i;
    const m = t.soft > 0 ? Math.min(1, Math.max(0, (f - 0.5) / t.soft + 0.5)) : Number(f >= 0.5);
    out[k] = c.copy(list[Math.max(0, i)]).lerp(list[Math.min(n - 1, i + 1)], m).getHex();
  }
  tables.set(key, out);
  return out;
}
export const paintColor = (t: TextureDef, v: number): number => table(t)[Math.floor(v * STEPS)];

const a = new THREE.Color(), b = new THREE.Color();
/** Lays the texture over a colour. */
export function painted(t: TextureDef, under: number, v: number): number {
  if (t.blend >= 1) return paintColor(t, v);
  return a.set(under).lerp(b.set(paintColor(t, v)), t.blend).getHex();
}

export const paintUniforms = () => ({
  uPaintN: { value: 0 }, uPaintC: { value: [0, 1, 2, 3].map(() => new THREE.Color()) }, uPaintK: { value: new THREE.Vector4(1, 0, 0, 0) }, uPaintSeed: { value: 0 },
});
export type PaintUniforms = ReturnType<typeof paintUniforms>;
export function applyPaint(u: PaintUniforms, t: TextureDef | undefined) {
  u.uPaintN.value = t ? t.colors.length : 0;
  if (!t) return;
  t.colors.forEach((c, i) => u.uPaintC.value[i].set(c));
  u.uPaintK.value.set(t.size, t.grain, t.soft, t.blend);
  u.uPaintSeed.value = t.seed;
}

/** The same in the shader. */
export const PAINT = /* glsl */ `
  uniform int uPaintN, uPaintSeed; uniform vec3 uPaintC[4]; uniform vec4 uPaintK; // size, grain, softness, blend
  float paintHash(ivec3 p, int seed) {
    uint h = uint(p.x) * 374761393u + uint(p.y) * 668265263u + uint(p.z) * 2147483647u + uint(seed) * 144665u;
    h = (h ^ (h >> 13u)) * 1274126177u;
    return float((h ^ (h >> 16u)) >> 8u) / 16777216.0;
  }
  float paintPatch(vec3 p, int s) {
    ivec3 i = ivec3(floor(p)); vec3 f = fract(p); f = f * f * (3.0 - 2.0 * f); ivec2 o = ivec2(0, 1);
    return mix(
      mix(mix(paintHash(i, s), paintHash(i + o.yxx, s), f.x), mix(paintHash(i + o.xyx, s), paintHash(i + o.yyx, s), f.x), f.y),
      mix(mix(paintHash(i + o.xxy, s), paintHash(i + o.yxy, s), f.x), mix(paintHash(i + o.xyy, s), paintHash(i + o.yyy, s), f.x), f.y), f.z);
  }
  float paintPatch(vec3 p) { return paintPatch(p, uPaintSeed); }
  vec3 paintAt(vec3 p, vec3 cell) {
    vec3 q = p / uPaintK.x;
    float n = paintPatch(q) * 0.65 + paintPatch(q * 2.7 + vec3(5.3, 1.7, 9.1)) * 0.35;
    float v = clamp(0.5 + (n - 0.5) * 2.2 * (1.0 - uPaintK.y) + (paintHash(ivec3(floor(p / cell)), uPaintSeed + 17) - 0.5) * uPaintK.y, 0.0, 0.9999);
    float u = v * float(uPaintN) - 0.5, i = floor(u), f = u - i;
    float m = uPaintK.z > 0.0 ? clamp((f - 0.5) / uPaintK.z + 0.5, 0.0, 1.0) : step(0.5, f);
    return mix(uPaintC[max(0, int(i))], uPaintC[min(uPaintN - 1, int(i) + 1)], m);
  }`;

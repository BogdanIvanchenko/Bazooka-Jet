import * as THREE from 'three';
import { TEXTURES, noise, paintColor, paintNoise, type TextureDef } from './paint';
import { hash3 } from './voxel';

/** What the whole ground is made of: a texture, and what lies or is dug in it. Sizes in metres. */
export interface GroundDef extends TextureDef {
  dunes: number; // height of the ripples
  duneSize: number; // from one to the next
  stones: number; // how many, 0–1
  stoneSize: number;
  stoneColor: string;
  stoneDeep: number; // how far below y = 0 they are buried; 0 = they lie on the ground
  craters: number; // how many, 0–1
  craterSize: number;
  pools: number; // how many, 0–1
  poolSize: number;
  poolDepth: number;
  poolColor: string;
  turf: number; // grass on top: how deep it goes, below the surface and below y = 0; 0 = none
  turfTop: number; // none grows above this height
  turfFade: number; // over how many metres below that it thins out
  turfColor: string;
  turfColor2: string;
}
export const GROUND = { dunes: [0, 2], duneSize: [0.5, 15], stones: [0, 1], stoneSize: [0.3, 4], stoneDeep: [0, 1.4], craters: [0, 1], craterSize: [1, 14], pools: [0, 1], poolSize: [1, 12], poolDepth: [0, 2], turf: [0, 1], turfTop: [0.3, 8], turfFade: [0.1, 8] } as const;
export type GroundNumber = keyof typeof GROUND;

const plain = { dunes: 0, duneSize: 4, stones: 0, stoneSize: 1, stoneColor: '#6f6a64', stoneDeep: 0, craters: 0, craterSize: 5, pools: 0, poolSize: 5, poolDepth: 0.5, poolColor: '#2c3420', turf: 0, turfTop: 1.5, turfFade: 1.2, turfColor: '#31431f', turfColor2: '#6f8040' };
/** Ready-made materials. */
export const GROUNDS: Record<string, Omit<GroundDef, 'seed'>> = {
  Soil: { ...plain, colors: ['#33241a', '#4a3424', '#62462f', '#7a5a3d'], size: 1.6, grain: 0.5, soft: 0.3, blend: 1, relief: 0.35, stones: 0.12, stoneSize: 0.6, stoneColor: '#7a7066', stoneDeep: 0.5, turf: 0.3 },
  Sand: { ...plain, colors: ['#b08f5a', '#c9aa70', '#dbc18a', '#e8d3a2'], size: 5, grain: 0.2, soft: 0.7, blend: 1, relief: 0.2, dunes: 0.45, duneSize: 5 },
  Rocks: { ...plain, colors: ['#3a3b3f', '#505257', '#696c71', '#85888c'], size: 2.5, grain: 0.25, soft: 0.2, blend: 1, relief: 0.35, stones: 0.6, stoneSize: 2, stoneColor: '#8a8d93' },
  'Mars soil': { ...plain, colors: ['#5e2716', '#87391d', '#ab5228', '#c97443'], size: 3, grain: 0.3, soft: 0.4, blend: 1, relief: 0.12, dunes: 0.25, duneSize: 5, stones: 0.2, stoneSize: 0.8, stoneColor: '#6d3420', craters: 0.12, craterSize: 6 },
  'Moon soil': { ...plain, colors: ['#4c4d50', '#6b6c6f', '#88898b', '#a6a6a5'], size: 2.5, grain: 0.35, soft: 0.5, blend: 1, relief: 0.2, stones: 0.08, stoneSize: 0.7, stoneColor: '#8f9092', craters: 0.6, craterSize: 6 },
  Swamp: { ...plain, colors: ['#262818', '#363c20', '#4c552a', '#66703a'], size: 1.4, grain: 0.45, soft: 0.2, blend: 1, relief: 0.3, stones: 0.04, stoneSize: 0.7, stoneColor: '#4a5038', pools: 0.45, poolSize: 5, poolDepth: 0.6, poolColor: '#1c2416' },
};
// the same colours for a part of the ground, or for objects
for (const [name, g] of Object.entries(GROUNDS)) if (!['Soil', 'Sand', 'Rocks'].includes(name)) TEXTURES[name] = { colors: g.colors, size: g.size, grain: g.grain, soft: g.soft, blend: 0.95, relief: 0.25 };

export interface GroundLayer {
  rise: Float32Array; // metres
  paint: Uint8Array<ArrayBuffer>; // don't change it; RGB, and how much of it
  bare: Uint8Array; // 1 where stones and pools are
}

/** Colour of a buried stone in the voxel at a point, or -1. The shader has the same, see STONES: keep both alike. */
export function stoneAt(d: GroundDef, x: number, y: number, z: number, cell: number): number {
  if (!d.stones || !d.stoneDeep || y > -d.stoneDeep) return -1;
  // one at most in every cube of a grid, inside of it
  const s = d.stoneSize * 1.5, q = [x / s, (-d.stoneDeep - y) / s, z / s], [i, j, k] = q.map(Math.floor), h = (n: number) => hash3(i, j, k, d.seed + n);
  if (h(60) >= d.stones * 5) return -1;
  const r = 0.5 * d.stoneSize * (0.5 + 0.5 * h(61)), room = 1 - (2 * r) / s, v = hash3(Math.floor(x / cell), Math.floor(y / cell), Math.floor(z / cell), d.seed + 66);
  const away = Math.hypot(q[0] - i - 0.5 - (h(62) - 0.5) * room, q[1] - j - 0.5 - (h(63) - 0.5) * room, q[2] - k - 0.5 - (h(64) - 0.5) * room) * s;
  if (away > r * (0.8 + 0.4 * v)) return -1;
  return new THREE.Color(d.stoneColor).getHex();
}
export const STONES = /* glsl */ `
  uniform vec4 uStones; uniform vec3 uStoneColor; // size, how many, how deep, seed
  /** Colour of a buried stone at a point, and 1, or 0 where there is none. */
  vec4 stoneAt(vec3 p, float cell) {
    if (uStones.y <= 0.0 || uStones.z <= 0.0 || p.y > -uStones.z) return vec4(0.0);
    float s = uStones.x * 1.5; int seed = int(uStones.w);
    vec3 q = vec3(p.x, -uStones.z - p.y, p.z) / s; ivec3 i = ivec3(floor(q));
    if (paintHash(i, seed + 60) >= uStones.y * 5.0) return vec4(0.0);
    float r = 0.5 * uStones.x * (0.5 + 0.5 * paintHash(i, seed + 61)), v = paintHash(ivec3(floor(p / cell)), seed + 66);
    vec3 off = vec3(paintHash(i, seed + 62), paintHash(i, seed + 63), paintHash(i, seed + 64)) - 0.5;
    if (length(q - vec3(i) - 0.5 - off * (1.0 - 2.0 * r / s)) * s > r * (0.8 + 0.4 * v)) return vec4(0.0);
    return vec4(uStoneColor * (0.75 + 0.4 * paintHash(i, seed + 65)) * (0.9 + 0.2 * v), 1.0);
  }`;

/** The texture of the grass on top. */
export function turfTexture(d: GroundDef): TextureDef {
  const mid = new THREE.Color(d.turfColor).lerp(new THREE.Color(d.turfColor2), 0.45).getHexString();
  return { ...TEXTURES.Grass, colors: [d.turfColor, `#${mid}`, d.turfColor2], blend: 1, seed: d.seed + 5 };
}
let lastTurf: { key: string; v: Uint8Array<ArrayBuffer> } | null = null;
/** RGB of the grass for every column, and how early it ends uphill: 1 = first, 255 = last, 0 = no grass. */
export function layTurf(d: GroundDef, half: number, res: number, n: number): Uint8Array<ArrayBuffer> {
  const { bare } = layGround(d, half, res, n), key = JSON.stringify([d, half, res]);
  if (lastTurf?.key === key) return lastTurf.v;
  const t = turfTexture(d), c = 1 / res, cell = { x: c, y: c, z: c }, v = new Uint8Array(n * n * 4);
  for (let i = 0; i < n * n; i++) {
    if (bare[i]) continue;
    const x = ((i % n) + 0.5) * c - half, z = (Math.floor(i / n) + 0.5) * c - half, rgb = paintColor(t, paintNoise(t, x, 0, z, cell));
    v[4 * i] = rgb >> 16;
    v[4 * i + 1] = (rgb >> 8) & 255;
    v[4 * i + 2] = rgb & 255;
    v[4 * i + 3] = 1 + Math.round(254 * (0.55 * noise(x / 1.3, 21, z / 1.3, t.seed) + 0.45 * hash3(i % n, 22, Math.floor(i / n), t.seed)));
  }
  lastTurf = { key, v };
  return v;
}
let last: { key: string; layer: GroundLayer } | null = null;
let lastNoise: { key: string; v: Float32Array } | null = null;

/** Height and colour that a material gives every column of the ground. */
export function layGround(d: GroundDef, half: number, res: number, n: number): GroundLayer {
  const key = JSON.stringify([d, half, res]);
  if (last?.key === key) return last.layer;
  const c = 1 / res, cell = { x: c, y: c, z: c }, noiseKey = [half, res, d.size, d.grain, d.seed].join('/');
  if (lastNoise?.key !== noiseKey) {
    const v = new Float32Array(n * n);
    for (let z = 0; z < n; z++) for (let x = 0; x < n; x++) v[x + n * z] = paintNoise(d, (x + 0.5) * c - half, 0, (z + 0.5) * c - half, cell);
    lastNoise = { key: noiseKey, v };
  }
  const rise = new Float32Array(n * n), paint = new Uint8Array(n * n * 4), bare = new Uint8Array(n * n), s = d.seed;
  const turn = hash3(1, 2, 3, s) * Math.PI, tx = Math.cos(turn) / d.duneSize, tz = Math.sin(turn) / d.duneSize;
  const pool = new THREE.Color(d.poolColor).getHex(), stone = new THREE.Color(d.stoneColor).getHex();
  const shade = (rgb: number, k: number) => {
    const f = (v: number) => Math.min(255, Math.round(v * k));
    return (f(rgb >> 16) << 16) | (f((rgb >> 8) & 255) << 8) | f(rgb & 255);
  };
  /** Things strewn over the ground, one at most in every square of a grid. */
  const strewn = (x: number, z: number, step: number, share: number, salt: number, each: (away: number, r: number, id: number) => void, sx = x, sz = z) => {
    const i = Math.floor(sx / step), k = Math.floor(sz / step);
    for (let b = k - 1; b <= k + 1; b++)
      for (let q = i - 1; q <= i + 1; q++) {
        if (hash3(q, salt, b, s) >= share) continue;
        const size = hash3(q, salt + 1, b, s);
        each(Math.hypot((q + 0.2 + 0.6 * hash3(q, salt + 2, b, s)) * step - sx, (b + 0.2 + 0.6 * hash3(q, salt + 3, b, s)) * step - sz), size, q * 7 + b * 131);
      }
  };
  for (let iz = 0; iz < n; iz++)
    for (let ix = 0; ix < n; ix++) {
      const x = (ix + 0.5) * c - half, z = (iz + 0.5) * c - half, i = ix + n * iz;
      let v = lastNoise.v[i], h = (v - 0.5) * d.relief, rgb = -1;
      if (d.dunes) {
        // steep on one side
        const p = x * tx + z * tz + 0.9 * noise(x / d.duneSize / 1.7, 5, z / d.duneSize / 1.7, s), f = p - Math.floor(p), w = f < 0.7 ? f / 0.7 : (1 - f) / 0.3, e = w * w * (3 - 2 * w);
        h += (e - 0.5) * d.dunes;
        v += (e - 0.5) * 0.35;
      }
      if (d.craters) strewn(x, z, d.craterSize * 1.25, d.craters, 20, (away, size) => {
        const r = (d.craterSize / 2) * (0.35 + 0.65 * size * size), k = away / r;
        if (k < 1) {
          h -= r * 0.32 * (1 - k * k);
          v -= 0.3 * (1 - k * k * k);
        }
        const rim = Math.max(0, 1 - Math.abs(k - 1.08) / 0.32);
        h += r * 0.12 * rim;
        v += 0.25 * rim;
      });
      if (d.pools) {
        const p = noise(x / d.poolSize, 9, z / d.poolSize, s) * 0.8 + noise((x / d.poolSize) * 3.1, 11, (z / d.poolSize) * 3.1, s) * 0.2, in_ = 0.1 + 0.75 * d.pools - p;
        if (in_ > 0) {
          h -= Math.min(1, in_ * 9) * d.poolDepth;
          if (in_ > 0.02) rgb = hash3(ix, 4, iz, s) < 0.06 ? paintColor(d, 0.95) : shade(pool, 0.85 + 0.3 * v);
        }
      }
      if (d.stones && !d.stoneDeep) {
        const f = 1.8 / d.stoneSize, bend = d.stoneSize * 0.35, wx = x + (noise(x * f, 3, z * f, s) - 0.5) * bend, wz = z + (noise(x * f, 7, z * f, s) - 0.5) * bend;
        let top = 0, id = 0;
        strewn(x, z, d.stoneSize * 1.3, d.stones, 40, (away, size, q) => {
          const r = (d.stoneSize / 2) * (0.45 + 0.65 * size), full = r * 1.1 * (1 - (away / r) ** 3), t = r < 0.5 ? Math.min(0.25, full) : full; // small ones can be walked over
          if (away < r && t > top) [top, id] = [t, q];
        }, wx, wz);
        if (top > c * 0.35) {
          h += Math.max(top, c);
          rgb = shade(stone, (0.75 + 0.4 * hash3(id, 5, 5, s)) * (0.93 + 0.14 * hash3(ix, 6, iz, s)));
        }
      }
      // level at the edge, where the floor goes on or a wall stands
      rise[i] = h * Math.min(1, Math.max(0, (half - Math.max(Math.abs(x), Math.abs(z))) / 1.5));
      bare[i] = Number(rgb >= 0);
      if (rgb < 0) {
        // low spots, where grass often ends, would be one flat dark colour. Around the arena there is grass, so the shader needs nothing like it
        if (d.turf && v < 0.3) v += (1 - Math.max(0, v) / 0.3) * 0.75 * (0.6 * noise(x / 0.45, 13, z / 0.45, s) + 0.4 * hash3(ix, 14, iz, s));
        rgb = paintColor(d, Math.min(0.9999, Math.max(0, v)));
      }
      paint[4 * i] = rgb >> 16;
      paint[4 * i + 1] = (rgb >> 8) & 255;
      paint[4 * i + 2] = rgb & 255;
      paint[4 * i + 3] = 255; // whatever its `blend`: there is nothing below but the metal floor, which must not show
    }
  last = { key, layer: { rise, paint, bare } };
  return last.layer;
}

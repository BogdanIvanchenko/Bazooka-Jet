import * as THREE from 'three';
import { paintColor, paintNoise, type TextureDef } from './paint';
import { brushWeight, CORNER, GROUND_MAX, GROUND_MIN, type Brush } from './sculpt';
import { hash3 } from './voxel';

/**
 * Colours and textures painted on the terrain with a sphere. They belong to places in space, in
 * voxels of 25 cm whatever the ground's voxel size is. A voxel mixes up to three paints, in 16ths;
 * paint 0 is the ground as it is without any. Only blocks of 8³ voxels with paint in them are kept.
 * Everything is in one array of numbers, which is also the texture the ground's shader reads:
 *   which slot each block has | the paints | the slots, 512 voxels each.
 * A voxel: paint numbers in bits 0–5, 6–11 and 12–17, shares of the 2nd and 3rd in bits 18–22 and 23–27.
 */
export interface CoatDef {
  paints: (string | TextureDef | null)[]; // plain colours or textures; paint number i + 1. null: free
  at: Record<string, string>; // block, see nameOf() → its different voxels, and which is where; base64
}

const CELL = 0.25, B = 8, VOXELS = B ** 3;
const HALF = 152, NX = (2 * HALF) / CELL / B, NY = (GROUND_MAX - GROUND_MIN) / CELL / B; // blocks each way
const BLOCKS = NX * NY * NX;
const SIDE = 128, LAYER = SIDE * SIDE;
const PAINTS = 63, PAINT = 20; // numbers for each paint
const HEAD = Math.ceil((BLOCKS + (PAINTS + 1) * PAINT) / LAYER) * LAYER;
const MOST = 8192; // blocks: 256 layers is what every graphics card can do
const FULL = 16;

// A block's name in a file: its number in a level of 80 m, as they were at most, and outside of that where it is, counted from there.
const OLD = 40, FIRST = CORNER / CELL / B;
function nameOf(block: number): string {
  const x = (block % NX) - FIRST, y = Math.floor(block / NX) % NY, z = Math.floor(block / NX / NY) - FIRST;
  return x >= 0 && z >= 0 && x < OLD && z < OLD ? (x + OLD * (y + NY * z)).toString(36) : [x, y, z].join();
}
/** Its number here, or -1. */
function blockOf(name: string): number {
  const at = name.split(',').map(Number), old = parseInt(name, 36);
  const [x, y, z] = at.length === 3 ? at : [old % OLD, Math.floor(old / OLD) % NY, Math.floor(old / OLD / NY)], block = x + FIRST + NX * (y + NY * (z + FIRST));
  return block >= 0 && block < BLOCKS && nameOf(block) === name ? block : -1;
}

const share = (v: number, k: number) => (k === 1 ? (v >> 18) & 31 : k === 2 ? (v >> 23) & 31 : FULL - ((v >> 18) & 31) - ((v >> 23) & 31));
const paintOf = (v: number, k: number) => (v >> (6 * k)) & 63;

/** A voxel covered by `n` 16ths of a paint. If that makes four, the least one goes. `up` (0–1, random) decides what gets rounded up. */
function mix(v: number, id: number, n: number, up: number): number {
  if (n <= 0) return v;
  if (n >= FULL) return id;
  const ids = [id], w = [n], rest = FULL - n;
  let left = rest;
  let old = [0, 1, 2].map((k) => [paintOf(v, k), share(v, k)]).filter((q) => q[1] > 0);
  if (old.length === 3 && old.every((q) => q[0] !== id)) old = old.sort((a, b) => b[1] - a[1]).slice(0, 2);
  const sum = old.reduce((s, q) => s + q[1], 0);
  for (const [at, [i, s]] of old.entries()) {
    const part = at === old.length - 1 ? left : Math.min(left, Math.floor((s * rest) / sum + up));
    left -= part;
    let k = ids.indexOf(i);
    if (k < 0) k = ids.push(i) - 1, w.push(0);
    w[k] += part;
  }
  const by = ids.map((i, k) => [i, w[k]]).filter((q) => q[1] > 0).sort((a, b) => b[1] - a[1] || a[0] - b[0]);
  return by[0][0] | ((by[1]?.[0] ?? 0) << 6) | ((by[2]?.[0] ?? 0) << 12) | ((by[1]?.[1] ?? 0) << 18) | ((by[2]?.[1] ?? 0) << 23);
}

const plain = (c: string): TextureDef => ({ colors: [c], size: 1, grain: 1, soft: 0, blend: 1, relief: 0, seed: 0 });

interface Stroke {
  id: number;
  seed: number;
  before: Map<number, Uint32Array>;
  cover: Map<number, Float32Array>; // how strongly each voxel was touched
  buried: Map<number, boolean>; // blocks without air
}

export class Coat {
  private readonly paints: (string | TextureDef | null)[] = [];
  private data = new Uint32Array(HEAD + LAYER);
  private slots = 0; // in use, or used before
  private readonly free: number[] = [];
  private readonly blocks = new Map<number, number>(); // block → slot
  private readonly texts = new Map<number, string>(); // of the blocks that didn't change since
  private stroke: Stroke | null = null;
  private tex: THREE.DataArrayTexture | null = null;
  private readonly stale = new Set<number>(); // layers

  get empty(): boolean {
    return !this.blocks.size;
  }

  // ---------- painting ----------

  /** Starts a stroke with a colour, a texture, or null to bring back the ground's own look. False if there are too many different paints. */
  start(paint: string | TextureDef | null): boolean {
    let id = 0;
    if (paint) {
      const key = JSON.stringify(paint);
      let i = this.paints.findIndex((p) => p && JSON.stringify(p) === key);
      if (i < 0) i = this.paints.indexOf(null);
      if (i < 0) i = this.paints.length;
      if (i >= PAINTS) return false;
      this.setPaint(i, paint);
      id = i + 1;
    }
    this.stroke = { id, seed: Math.floor(Math.random() * 1e6), before: new Map(), cover: new Map(), buried: new Map() };
    return true;
  }

  /**
   * One dab of a sphere. `power` (0–1) is how much of the paint the middle gets in one stroke, however long it lasts.
   * Only solid voxels take paint, and none deeper than two blocks. `runs` tells what is solid at (x, z), `half` is half the arena.
   * False if there was no more room.
   */
  dab(b: Brush, x: number, y: number, z: number, power: number, half: number, cell: number, runs: (x: number, z: number, out: number[]) => void): boolean {
    const s = this.stroke;
    if (!s) return true;
    const r = b.radius, out: number[] = [], h = Math.min(half, HALF), low = (v: number) => Math.ceil((Math.max(-h, v - r) + HALF) / CELL - 0.5), high = (v: number) => Math.floor((Math.min(h, v + r) + HALF) / CELL - 0.5);
    const spots = cell < CELL ? [[-1, -1], [1, -1], [-1, 1], [1, 1]].map((o) => o.map((v) => (v * CELL) / 4)) : [[0, 0]];
    let room = true, last = -1, before: Uint32Array | undefined, cover: Float32Array | undefined;
    for (let k = low(z); k <= high(z); k++)
      for (let i = low(x); i <= high(x); i++) {
        const px = (i + 0.5) * CELL - HALF, pz = (k + 0.5) * CELL - HALF, flat = (px - x) ** 2 + (pz - z) ** 2;
        if (flat >= r * r) continue;
        const tall = Math.sqrt(r * r - flat);
        for (const [ox, oz] of spots) {
          out.length = 0;
          runs(px + ox, pz + oz, out);
          for (let q = 0; q < out.length; q += 2) {
            const j0 = Math.max(0, Math.ceil((y - tall - GROUND_MIN) / CELL - 0.5), Math.floor((out[q] - GROUND_MIN) / CELL + 0.01));
            const j1 = Math.min(NY * B - 1, Math.floor((y + tall - GROUND_MIN) / CELL - 0.5), Math.ceil((out[q + 1] - GROUND_MIN) / CELL - 0.01) - 1);
            for (let j = j0; j <= j1; j++) {
              const block = (i >> 3) + NX * ((j >> 3) + NY * (k >> 3)), v = (i & 7) + B * ((j & 7) + B * (k & 7));
              if (block !== last) {
                last = block;
                cover = undefined;
                if (this.deep(block, runs, s.buried)) continue;
                cover = s.cover.get(block);
                if (!cover) s.cover.set(block, (cover = new Float32Array(VOXELS)));
                before = s.before.get(block);
              }
              if (!cover) continue;
              const w = brushWeight(b, Math.sqrt(flat + ((j + 0.5) * CELL + GROUND_MIN - y) ** 2)) * power;
              if (w <= cover[v]) continue;
              cover[v] = w;
              // in steps, but not in rings: every voxel rounds differently
              const n = Math.floor(w * FULL + hash3(i, j, k, s.seed));
              if (!n || (!s.id && !this.blocks.has(block))) continue;
              const slot = this.slotOf(block);
              if (slot < 0) {
                room = false;
                continue;
              }
              if (!before) s.before.set(block, (before = this.data.slice(slot, slot + VOXELS)));
              const now = mix(before[v], s.id, n, hash3(i, j, k, s.seed + 1));
              if (this.data[slot + v] === now) continue;
              this.data[slot + v] = now;
              this.texts.delete(block);
              this.stale.add(Math.floor(slot / LAYER));
            }
          }
        }
      }
    return room;
  }

  /** Is this block deep in the ground, with no air in it or in one beside it? */
  private deep(block: number, runs: (x: number, z: number, out: number[]) => void, known: Map<number, boolean>): boolean {
    const x = block % NX, y = Math.floor(block / NX) % NY, z = Math.floor(block / NX / NY), out: number[] = [];
    const solid = (i: number, j: number, k: number): boolean => {
      if (i < 0 || k < 0 || j < 0 || i >= NX || k >= NX) return true;
      if (j >= NY) return false;
      const key = i + NX * (j + NY * k);
      let is = known.get(key);
      if (is !== undefined) return is;
      const y0 = j * B * CELL + GROUND_MIN + 0.01, y1 = y0 + B * CELL - 0.02;
      is = true;
      for (let c = 0; is && c < 16; c++) {
        out.length = 0;
        runs((i * B + (c % 4) * 2 + 1.5) * CELL - HALF, (k * B + (c >> 2) * 2 + 1.5) * CELL - HALF, out);
        let whole = false;
        for (let q = 0; q < out.length; q += 2) if (out[q] <= y0 && out[q + 1] >= y1) whole = true;
        is = whole;
      }
      known.set(key, is);
      return is;
    };
    for (let k = -1; k <= 1; k++) for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) if (!solid(x + i, y + j, z + k)) return false;
    return true;
  }

  /** Where the voxels of a block start; -1 if there is no room. */
  private slotOf(block: number): number {
    let slot = this.blocks.get(block);
    if (slot === undefined) {
      if (!this.free.length && this.slots >= MOST - HEAD / VOXELS) return -1;
      slot = this.free.pop() ?? this.slots++;
      const end = HEAD + (slot + 1) * VOXELS;
      if (end > this.data.length) {
        const more = new Uint32Array(Math.min(HEAD + (this.data.length - HEAD) * 2, MOST * VOXELS));
        more.set(this.data);
        this.data = more;
      }
      this.blocks.set(block, slot);
      this.data[block] = slot + 1;
      this.stale.add(Math.floor(block / LAYER));
    }
    return HEAD + slot * VOXELS;
  }

  /** Call when a stroke ends. True if it changed something. */
  settle(): boolean {
    const did = !!this.stroke?.before.size;
    this.stroke = null;
    const used = new Uint8Array(PAINTS + 1);
    for (const [block, slot] of this.blocks) {
      const o = HEAD + slot * VOXELS;
      let any = 0;
      for (let v = o; v < o + VOXELS; v++) {
        const q = this.data[v];
        if (!q) continue;
        any = 1;
        used[q & 63] = used[(q >> 6) & 63] = used[(q >> 12) & 63] = 1;
      }
      if (any) continue;
      this.blocks.delete(block);
      this.texts.delete(block);
      this.free.push(slot);
      this.data[block] = 0;
      this.stale.add(Math.floor(block / LAYER));
    }
    this.paints.forEach((_, i) => used[i + 1] || (this.paints[i] = null));
    while (this.paints.length && !this.paints[this.paints.length - 1]) this.paints.pop();
    return did;
  }

  private setPaint(i: number, paint: string | TextureDef) {
    this.paints[i] = paint;
    const t = typeof paint === 'string' ? plain(paint) : paint, o = BLOCKS + (i + 1) * PAINT, f = new Float32Array(this.data.buffer, o * 4, PAINT), c = new THREE.Color();
    t.colors.forEach((hex, k) => c.set(hex).toArray(f, 4 * k));
    f.set([t.size, t.grain, t.soft, t.blend], 16);
    // two whole numbers in the gaps between the colours
    this.data[o + 3] = t.colors.length;
    this.data[o + 7] = t.seed;
    this.stale.add(Math.floor(o / LAYER));
  }

  // ---------- looking ----------

  /** The colour at a point of the ground, for debris; -1 where nothing is painted. */
  colorAt(x: number, y: number, z: number): number {
    const at = [x + HALF, y - GROUND_MIN, z + HALF].map((v) => Math.floor(v / CELL + 0.001));
    if (at.some((v, k) => v < 0 || v >= B * (k === 1 ? NY : NX))) return -1;
    const [i, j, k] = at, slot = this.data[(i >> 3) + NX * ((j >> 3) + NY * (k >> 3))];
    if (!slot) return -1;
    const v = this.data[HEAD + (slot - 1) * VOXELS + (i & 7) + B * ((j & 7) + B * (k & 7))];
    let pick = Math.random() * FULL; // debris is many pieces: together they have the mixture
    for (let n = 2; n >= 0; n--) if ((pick -= share(v, n)) < 0) {
      const p = this.paints[paintOf(v, n) - 1];
      if (!p) return -1;
      const t = typeof p === 'string' ? plain(p) : p;
      return paintColor(t, paintNoise(t, x, y, z, { x: CELL, y: CELL, z: CELL }));
    }
    return -1;
  }

  /** The texture for the shader, up to date. */
  texture(): THREE.DataArrayTexture {
    if (this.tex && this.tex.image.data !== (this.data as unknown)) this.dispose();
    if (!this.tex) {
      this.tex = new THREE.DataArrayTexture(this.data as unknown as Uint8Array<ArrayBuffer>, SIDE, SIDE, this.data.length / LAYER);
      this.tex.format = THREE.RedIntegerFormat;
      this.tex.type = THREE.UnsignedIntType;
      this.tex.onUpdate = () => {
        this.sent = true;
      };
      this.tex.needsUpdate = true;
      this.sent = false;
    } else if (this.stale.size) {
      if (this.sent) for (const l of this.stale) this.tex.addLayerUpdate(l); // else all of it is still to be sent
      this.tex.needsUpdate = true;
    }
    this.stale.clear();
    return this.tex;
  }
  private sent = false;

  dispose() {
    this.tex?.dispose();
    this.tex = null;
  }

  // ---------- saving ----------

  encode(): CoatDef | undefined {
    if (this.empty) return undefined;
    const at: Record<string, string> = {};
    for (const block of [...this.blocks.keys()].sort((a, b) => a - b)) {
      let text = this.texts.get(block);
      if (text === undefined) this.texts.set(block, (text = pack(this.data, HEAD + this.blocks.get(block)! * VOXELS)));
      at[nameOf(block)] = text;
    }
    return { paints: structuredClone(this.paints), at };
  }

  /** Throws if it is damaged. The paints must have been checked. */
  static decode(def: CoatDef | undefined): Coat {
    const s = new Coat();
    if (!def) return s;
    if (def.paints.length > PAINTS) throw new Error(`terrain.coat has more than ${PAINTS} paints`);
    def.paints.forEach((p, i) => (p ? s.setPaint(i, structuredClone(p)) : (s.paints[i] = null)));
    for (const [key, text] of Object.entries(def.at)) {
      const block = blockOf(key);
      if (block < 0) throw new Error(`terrain.coat has an unknown block “${key.slice(0, 20)}”`);
      const o = s.slotOf(block);
      if (o < 0) throw new Error('terrain.coat is too large');
      if (!unpack(text, s.data, o, s.paints)) throw new Error(`terrain.coat block ${key} is damaged`);
      s.texts.set(block, text);
    }
    return s;
  }
}

const bitsFor = (n: number) => Math.ceil(Math.log2(n));

/** How many different voxels, these, and then for each voxel which it is, in as few bits as possible. */
function pack(data: Uint32Array, o: number): string {
  const kinds = new Map<number, number>(), which = new Uint16Array(VOXELS);
  for (let v = 0; v < VOXELS; v++) {
    const q = data[o + v];
    let k = kinds.get(q);
    if (k === undefined) kinds.set(q, (k = kinds.size));
    which[v] = k;
  }
  const bits = bitsFor(kinds.size);
  let out = String.fromCharCode(kinds.size & 255, kinds.size >> 8), hold = 0, held = 0;
  for (const q of kinds.keys()) out += String.fromCharCode(q & 255, (q >> 8) & 255, (q >> 16) & 255, (q >> 24) & 255);
  for (let v = 0; bits && v < VOXELS; v++) {
    hold |= which[v] << held;
    held += bits;
    while (held >= 8) {
      out += String.fromCharCode(hold & 255);
      hold >>>= 8;
      held -= 8;
    }
  }
  if (held) out += String.fromCharCode(hold & 255);
  return btoa(out);
}

function unpack(text: unknown, data: Uint32Array, o: number, paints: readonly unknown[]): boolean {
  let s = '';
  try {
    s = atob(text as string);
  } catch {
    return false;
  }
  const n = s.charCodeAt(0) | (s.charCodeAt(1) << 8), at = (i: number) => s.charCodeAt(i);
  if (!(n >= 1 && n <= VOXELS)) return false;
  const bits = bitsFor(n), start = 2 + 4 * n;
  if (s.length !== start + Math.ceil((bits * VOXELS) / 8)) return false;
  const kinds = new Uint32Array(n);
  for (let k = 0; k < n; k++) {
    const q = (kinds[k] = at(2 + 4 * k) | (at(3 + 4 * k) << 8) | (at(4 + 4 * k) << 16) | (at(5 + 4 * k) << 24));
    if (q >>> 28 || share(q, 0) < 0 || [0, 1, 2].some((i) => paintOf(q, i) && !paints[paintOf(q, i) - 1])) return false;
  }
  let hold = 0, held = 0, i = start;
  for (let v = 0; v < VOXELS; v++) {
    while (held < bits) {
      hold |= at(i++) << held;
      held += 8;
    }
    const k = hold & ((1 << bits) - 1);
    if (k >= n) return false;
    hold >>>= bits;
    held -= bits;
    data[o + v] = kinds[k];
  }
  return true;
}

/** For ground without any paint. */
export function noCoat(): THREE.DataArrayTexture {
  const t = new THREE.DataArrayTexture(new Uint32Array(1) as unknown as Uint8Array<ArrayBuffer>, 1, 1, 1);
  t.format = THREE.RedIntegerFormat;
  t.type = THREE.UnsignedIntType;
  t.needsUpdate = true;
  return t;
}

/** The same in the shader; needs PAINT. `coated` lays the paint at the voxel with this middle over a colour. */
export const COAT = /* glsl */ `
  uniform highp usampler2DArray uCoat; uniform int uCoated;
  uint coatAt(int o) { return texelFetch(uCoat, ivec3(o & ${SIDE - 1}, (o >> 7) & ${SIDE - 1}, o >> 14), 0).r; }
  vec4 coatFour(int o) { return uintBitsToFloat(uvec4(coatAt(o), coatAt(o + 1), coatAt(o + 2), coatAt(o + 3))); }
  vec3 coatRgb(int o) { return uintBitsToFloat(uvec3(coatAt(o), coatAt(o + 1), coatAt(o + 2))); }
  vec3 coatPaint(int id, vec3 under, vec3 p, vec3 cell) {
    int o = ${BLOCKS} + id * ${PAINT}, n = int(coatAt(o + 3)), seed = int(coatAt(o + 7));
    ivec3 at = ivec3(floor(p / cell));
    vec3 rgb = coatRgb(o) * (0.92 + 0.16 * paintHash(at, 7)); // a plain colour still shows its voxels
    if (n > 1) {
      vec4 k = coatFour(o + 16); // size, grain, softness, blend
      vec3 q = p / k.x;
      float v = paintPatch(q, seed) * 0.65 + paintPatch(q * 2.7 + vec3(5.3, 1.7, 9.1), seed) * 0.35;
      v = clamp(0.5 + (v - 0.5) * 2.2 * (1.0 - k.y) + (paintHash(at, seed + 17) - 0.5) * k.y, 0.0, 0.9999) * float(n) - 0.5;
      float i = floor(v), f = v - i, m = k.z > 0.0 ? clamp((f - 0.5) / k.z + 0.5, 0.0, 1.0) : step(0.5, f);
      rgb = mix(under, mix(coatRgb(o + 4 * max(0, int(i))), coatRgb(o + 4 * min(n - 1, int(i) + 1)), m), k.w);
    }
    return rgb;
  }
  vec3 coated(vec3 under, vec3 p, vec3 cell, float shade) {
    ivec3 v = ivec3(floor((p + vec3(${HALF}.0, ${-GROUND_MIN}.0, ${HALF}.0)) * ${1 / CELL}.0 + 0.001));
    if (any(lessThan(v, ivec3(0))) || any(greaterThanEqual(v, ivec3(${NX * B}, ${NY * B}, ${NX * B})))) return under;
    ivec3 b = v >> 3, l = v & 7;
    int slot = int(coatAt(b.x + ${NX} * (b.y + ${NY} * b.z)));
    if (slot == 0) return under;
    int q = int(coatAt(${HEAD} + (slot - 1) * ${VOXELS} + l.x + 8 * (l.y + 8 * l.z)));
    if (q == 0) return under;
    ivec3 w = ivec3(0, (q >> 18) & 31, (q >> 23) & 31);
    w.x = ${FULL} - w.y - w.z;
    vec3 sum = vec3(0.0);
    for (int i = 0; i < 3; i++) {
      if (w[i] == 0) continue;
      int id = (q >> (6 * i)) & 63;
      sum += float(w[i]) * (id == 0 ? under : coatPaint(id, under, p, cell) * shade);
    }
    return sum / ${FULL}.0;
  }`;

import { CLEAR, glowBits, rgbOf } from './model';

/** Voxels that were made in another program, kept as text in a part of a model: size; colours; how many in a row and which colour, as base64. */
export interface VoxGrid {
  n: [number, number, number];
  at: Uint8Array; // number of the colour, from 1, or 0 for none; x + nx · (z + nz · y)
  cells: number[]; // colours as cells of a model
}
export const VOX = { side: 512, cells: 4000000, text: 600000, parts: 32 } as const;

const enc = (b: Uint8Array) => {
  let s = '';
  for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192));
  return btoa(s);
};
/** `colors` are like #aabbcc, with g after it for glass or 1–7 for how bright it glows. */
function writeVox(n: number[], colors: string[], at: Uint8Array): string {
  const out: number[] = [];
  for (let i = 0; i < at.length; ) {
    let k = 1;
    while (k < 255 && i + k < at.length && at[i + k] === at[i]) k++;
    out.push(k, at[i]);
    i += k;
  }
  return `${n.join(',')};${colors.map((c) => c.slice(1)).join(',')};${enc(Uint8Array.from(out))}`;
}

const grids = new Map<string, VoxGrid>();
/** Throws an Error if it is damaged. */
export function readVox(text: string): VoxGrid {
  const tag = voxTag(text), have = grids.get(tag);
  if (have) return have;
  const bad = () => new Error('the voxels from a file are damaged'), [size, colors, runs] = text.split(';'), n = (size ?? '').split(',').map(Number);
  if (text.length > VOX.text + 4000 || n.length !== 3 || n.some((v) => !Number.isInteger(v) || v < 1 || v > VOX.side) || n[0] * n[1] * n[2] > VOX.cells) throw bad();
  const list = (colors ?? '').split(',');
  if (list.length > 255 || list.some((c) => !/^[0-9a-f]{6}[g1-7]?$/.test(c)) || !/^[A-Za-z0-9+/]+=*$/.test(runs ?? '')) throw bad();
  const at = new Uint8Array(n[0] * n[1] * n[2]);
  let raw: string, end = 0;
  try {
    raw = atob(runs);
  } catch {
    throw bad();
  }
  for (let i = 0; i + 1 < raw.length; i += 2) {
    const k = raw.charCodeAt(i), c = raw.charCodeAt(i + 1);
    if (c > list.length || end + k > at.length) throw bad();
    at.fill(c, end, end + k);
    end += k;
  }
  if (end !== at.length) throw bad();
  const g: VoxGrid = { n: n as VoxGrid['n'], at, cells: list.map((c) => rgbOf(`#${c.slice(0, 6)}`) | (c[6] === 'g' ? CLEAR : c[6] ? glowBits(Number(c[6])) : 0)) };
  if (grids.size > 60) grids.delete(grids.keys().next().value!);
  grids.set(tag, g);
  return g;
}

// These texts are long. Where models are compared or remembered, a short tag stands for them.
const tags = new Map<string, string>(), texts = new Map<string, string>();
export function voxTag(text: string): string {
  let t = tags.get(text);
  if (t === undefined) {
    let a = 0x811c9dc5, b = 0x9e3779b9;
    for (let i = 0; i < text.length; i++) {
      const c = text.charCodeAt(i);
      a = Math.imul(a ^ c, 0x01000193);
      b = Math.imul(b ^ c, 0x85ebca6b) ^ (b >>> 13);
    }
    t = `${(a >>> 0).toString(36)}.${(b >>> 0).toString(36)}.${text.length}`;
    tags.set(text, t);
    texts.set(t, text);
  }
  return t;
}
/** Like JSON.stringify, with tags. */
export const pack = (v: unknown) => JSON.stringify(v, (k, q: unknown) => (k === 'vox' && typeof q === 'string' ? voxTag(q) : q));
export const unpack = (s: string): unknown => JSON.parse(s, (k, q: unknown) => (k === 'vox' ? texts.get(q as string) : q));

// ---------- files of MagicaVoxel ----------

/** One object of a file. */
export interface VoxPart {
  name: string;
  lo: [number, number, number]; // its corner in voxels: the whole stands on 0, in the middle
  n: [number, number, number];
  vox: string;
  color: string; // the one it has most of
  glow: number; // 1–7 if some of it glows, else 0
}
type Way = { r: number[]; t: number[] }; // rows of a matrix, and what is added
const STILL: Way = { r: [1, 0, 0, 0, 1, 0, 0, 0, 1], t: [0, 0, 0] };
const times = ({ r, t }: Way, [x, y, z]: number[]) => [0, 1, 2].map((k) => r[3 * k] * x + r[3 * k + 1] * y + r[3 * k + 2] * z + t[k]);
const chain = (a: Way, b: Way): Way => ({ r: [0, 1, 2].flatMap((i) => [0, 1, 2].map((j) => a.r[3 * i] * b.r[j] + a.r[3 * i + 1] * b.r[3 + j] + a.r[3 * i + 2] * b.r[6 + j])), t: times(a, b.t) });

/** The colours of files that bring none: steps from white to black, then red, green, blue and grey ones. */
function plainColors(): number[] {
  const out: number[] = [], step = [255, 204, 153, 102, 51, 0], ramp = [238, 221, 187, 170, 136, 119, 85, 68, 34, 17];
  for (const r of step) for (const g of step) for (const b of step) out.push((r << 16) | (g << 8) | b);
  out.pop();
  for (const k of [0x10000, 0x100, 1, 0x10101]) for (const v of ramp) out.push(v * k);
  return out;
}

/** Reads a .vox file. Throws an Error that says what is wrong. */
export function parseVox(buf: ArrayBuffer): VoxPart[] {
  const d = new DataView(buf), text = (at: number, n: number) => String.fromCharCode(...new Uint8Array(buf, at, n));
  if (buf.byteLength < 20 || text(0, 4) !== 'VOX ') throw new Error('it is not a .vox file');
  let p = 8;
  const int = () => ((p += 4), d.getInt32(p - 4, true)), str = () => {
    const n = int();
    p += n;
    return new TextDecoder().decode(new Uint8Array(buf, p - n, n));
  }, dict = () => {
    const out: Record<string, string> = {};
    for (let n = int(); n > 0; n--) {
      const k = str();
      out[k] = str();
    }
    return out;
  };
  const models: { n: number[]; at: number; many: number }[] = [], ways = new Map<number, { name: string; hidden: boolean; layer: number; child: number; way: Way }>(), groups = new Map<number, number[]>(), shapes = new Map<number, number>(), layers = new Set<number>(), kinds = new Map<number, string>();
  let size = [0, 0, 0], palette = plainColors();
  try {
    while (p + 12 <= buf.byteLength) {
      const id = text(p, 4);
      p += 4;
      const own = int(), inside = int(), end = p + own;
      if (id === 'MAIN') {
        p = end;
        continue;
      }
      if (id === 'SIZE') size = [int(), int(), int()];
      else if (id === 'XYZI') {
        const many = int();
        if (p + 4 * many > buf.byteLength) throw new Error();
        models.push({ n: size, at: p, many });
      } else if (id === 'RGBA') palette = Array.from({ length: 255 }, (_, i) => d.getUint32(p + 4 * i) >>> 8);
      else if (id === 'nTRN') {
        const no = int(), a = dict(), child = int();
        int();
        const layer = int(), way: Way = { r: [...STILL.r], t: [0, 0, 0] };
        if (int() > 0) {
          const { _t, _r } = dict();
          if (_t) way.t = _t.split(' ').map(Number);
          if (_r) { // which column each row has its 1 in, and where it is −1
            const b = Number(_r), i = b & 3, j = (b >> 2) & 3;
            if (i > 2 || j > 2 || i === j) throw new Error();
            way.r = Array<number>(9).fill(0);
            [i, j, 3 - i - j].forEach((c, k) => (way.r[3 * k + c] = b & (16 << k) ? -1 : 1));
          }
        }
        ways.set(no, { name: a._name ?? '', hidden: a._hidden === '1', layer, child, way });
      } else if (id === 'nGRP') {
        const no = int();
        dict();
        groups.set(no, Array.from({ length: int() }, int));
      } else if (id === 'nSHP') {
        const no = int();
        dict();
        if (int() > 0) shapes.set(no, int());
      } else if (id === 'LAYR') {
        const no = int();
        if (dict()._hidden === '1') layers.add(no);
      } else if (id === 'MATL') {
        const no = int(), m = dict();
        if (m._type === '_glass') kinds.set(no, 'g');
        else if (m._type === '_emit' && Number(m._emit ?? m._weight ?? 0) > 0) kinds.set(no, String(Math.min(7, Math.max(1, Math.round(2 + 3 * Number(m._emit ?? m._weight) + Number(m._flux ?? 0))))));
      }
      p = end + inside;
    }
  } catch {
    throw new Error('the file is damaged');
  }
  // what stands where
  const all: { name: string; way: Way; model: (typeof models)[number] }[] = [];
  const visit = (no: number, way: Way, name: string, deep: number) => {
    const t = ways.get(no), s = shapes.get(no);
    if (deep > 60 || all.length > 5000) throw new Error('it has too many objects');
    if (t && !t.hidden && !layers.has(t.layer)) visit(t.child, chain(way, t.way), t.name || name, deep + 1);
    for (const g of groups.get(no) ?? []) visit(g, way, name, deep + 1);
    if (s !== undefined && models[s]?.many) all.push({ name, way, model: models[s] });
  };
  if (ways.size) visit(0, STILL, '', 0);
  else if (models[0]?.many) all.push({ name: '', way: STILL, model: models[0] });
  if (!all.length) throw new Error('there is nothing in it, or all of it is hidden');
  // its z is up; x, y and z become x, −z and y
  const spots = all.map(({ name, way, model: { n, at, many } }) => {
    const out = new Int32Array(4 * many), half = n.map((v) => Math.floor(v / 2) - 0.5), lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity], bytes = new Uint8Array(buf, at, 4 * many), { r, t } = way;
    for (let i = 0; i < 4 * many; i += 4) {
      const a = bytes[i] - half[0], b = bytes[i + 1] - half[1], c = bytes[i + 2] - half[2];
      const x = Math.floor(r[0] * a + r[1] * b + r[2] * c + t[0]), z = -1 - Math.floor(r[3] * a + r[4] * b + r[5] * c + t[1]), y = Math.floor(r[6] * a + r[7] * b + r[8] * c + t[2]);
      out[i] = x;
      out[i + 1] = y;
      out[i + 2] = z;
      out[i + 3] = bytes[i + 3];
      for (const [k, v] of [x, y, z].entries()) {
        if (v < lo[k]) lo[k] = v;
        if (v > hi[k]) hi[k] = v;
      }
    }
    return { name, out: [out], lo, hi };
  });
  const lo = [0, 1, 2].map((k) => Math.min(...spots.map((s) => s.lo[k]))), hi = [0, 1, 2].map((k) => Math.max(...spots.map((s) => s.hi[k]))), off = [Math.floor((lo[0] + hi[0] + 1) / 2), lo[1], Math.floor((lo[2] + hi[2] + 1) / 2)];
  const parts = spots.length > VOX.parts ? [{ name: '', out: spots.flatMap((s) => s.out), lo, hi }] : spots;
  let long = 0;
  return parts.map(({ name, out, lo, hi }, i): VoxPart => {
    const n = lo.map((v, k) => hi[k] - v + 1) as VoxPart['n'], cells = n[0] * n[1] * n[2];
    if (Math.max(...n) > VOX.side || cells > VOX.cells) throw new Error(`it is too large: ${n.join(' × ')} voxels`);
    const at = new Uint8Array(cells), used = new Map<number, number>(), sum: number[] = [];
    for (const o of out) for (let i = 0; i < o.length; i += 4) {
      const c = o[i + 3];
      if (!c) continue;
      if (!used.has(c)) used.set(c, used.size + 1);
      at[o[i] - lo[0] + n[0] * (o[i + 2] - lo[2] + n[2] * (o[i + 1] - lo[1]))] = used.get(c)!;
    }
    for (const c of at) sum[c] = (sum[c] ?? 0) + 1;
    const keys = [...used.keys()], hex = (c: number) => `#${(palette[c - 1] ?? 0).toString(16).padStart(6, '0')}`, most = (of: number[]) => of.reduce((a, b) => ((sum[used.get(b)!] ?? 0) > (sum[used.get(a)!] ?? 0) ? b : a)), shining = keys.filter((c) => /\d/.test(kinds.get(c) ?? '')), vox = writeVox(n, keys.map((c) => hex(c) + (kinds.get(c) ?? '')), at);
    long += vox.length;
    if (long > VOX.text) throw new Error('it has too many voxels of different colours. Split it into smaller files');
    return { name: name.trim().slice(0, 32) || (parts.length > 1 ? `Voxels ${i + 1}` : 'Voxels'), lo: lo.map((v, k) => v - off[k]) as VoxPart['lo'], n, vox, color: hex(most(shining.length ? shining : keys)), glow: Math.max(0, ...shining.map((c) => Number(kinds.get(c)))) };
  });
}

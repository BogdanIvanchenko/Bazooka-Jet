import * as THREE from 'three';

/**
 * All lamps of a level, for the shaders. The ground is divided into squares, and each has a list
 * of the lamps that reach it: so a pixel only works out these, and there can be as many as one likes.
 */

/** Numbers of four that the shaders get for each lamp: how it lights surfaces (4, see boxLight in light.ts), and the air (3). */
export const LAMP_PARTS = 7;
const WIDE = 8, SIDE = 64, ROW = 256; // texels of a lamp, squares along one side, width of the texture with the lists
const MOST = 64; // lamps in a list; of more only the strongest
const SPARE = 0.8; // metres a lamp may move until the lists are made anew; more for flashlights

const texture = (data: Float32Array<ArrayBuffer> | Uint32Array<ArrayBuffer>, w: number, h: number) => {
  const whole = data instanceof Uint32Array;
  const t = new THREE.DataTexture(data, w, h, whole ? THREE.RedIntegerFormat : THREE.RGBAFormat, whole ? THREE.UnsignedIntType : THREE.FloatType);
  t.needsUpdate = true;
  return t;
};
const lamps = texture(new Float32Array(WIDE * 64 * 4), WIDE, 64), lists = texture(new Uint32Array(ROW * 64), ROW, 64);
/** Corner of the squares, how many there are per metre, and the number of lamps that light the air: these come first. */
const area = new THREE.Vector4();

export const lampUniforms = { uLampData: { value: lamps }, uLampMap: { value: lists }, uLampArea: { value: area } };
export const LAMP_MAP = /* glsl */ `
  uniform highp sampler2D uLampData; uniform highp usampler2D uLampMap; uniform vec4 uLampArea;
  /** The lamps that reach p: where their list starts, and how many. */
  ivec2 lampsAt(vec2 p) {
    ivec2 c = ivec2(floor((p - uLampArea.xy) * uLampArea.z));
    if (min(c.x, c.y) < 0 || max(c.x, c.y) >= ${SIDE}) return ivec2(0);
    int i = c.y * ${SIDE} + c.x;
    uint v = texelFetch(uLampMap, ivec2(i % ${ROW}, i / ${ROW}), 0).r;
    return ivec2(int(v >> 8u), int(v & 255u));
  }
  int lampNo(int i) { return int(texelFetch(uLampMap, ivec2(i % ${ROW}, i / ${ROW}), 0).r); }
  vec4 lampData(int lamp, int part) { return texelFetch(uLampData, ivec2(part, lamp), 0); }`;

/** Makes room for more rows. */
function grow(t: THREE.DataTexture, rows: number) {
  let h = t.image.height;
  if (rows <= h) return;
  while (h < rows) h *= 2;
  const old = t.image.data as unknown as Float32Array, data = new (old.constructor as Float32ArrayConstructor)((old.length / t.image.height) * h);
  data.set(old);
  t.dispose(); // its size can't change
  t.image = { data: data as unknown as Uint8ClampedArray, width: t.image.width, height: h };
}

const starts = new Uint32Array(SIDE * SIDE + 1);
let found = new Uint32Array(1 << 14);

export class LampMap {
  private count = 0;
  private made: number[] = []; // x, z and reach of each when the lists were made
  private now: number[] = []; // the same for this frame, and how far it may move until they are made anew

  /** How many light the air. */
  get inAir() {
    return area.w;
  }

  clear() {
    this.count = area.w = 0;
    this.now = [];
  }

  /**
   * Adds a lamp. Those that light the air come first, with all their numbers; other ones only have those for surfaces.
   * One that casts shadows lights only the air here: the materials know it anyway. Keep the order, so that the lists can stay.
   */
  add(parts: number[], casts = false, moves = false) {
    const i = this.count++, air = parts.length === LAMP_PARTS * 4, k = air ? 20 : 0;
    grow(lamps, i + 1);
    const d = lamps.image.data as unknown as Float32Array;
    d.set(parts, i * WIDE * 4);
    if (casts) d[i * WIDE * 4 + 3] = 0;
    if (air) area.w = i + 1;
    this.now.push(parts[k], parts[k + 2], parts[k + 3], moves ? 3 : SPARE);
  }

  /** Call when all are there. */
  done() {
    const { made, now, count: n } = this;
    (lamps.image.data as unknown as Float32Array).fill(0, n * WIDE * 4);
    lamps.needsUpdate = true;
    let good = made.length === now.length;
    for (let i = 0; good && i < n * 4; i += 4) good = now[i + 2] ? made[i + 2] > 0 && Math.hypot(now[i] - made[i], now[i + 1] - made[i + 1]) + now[i + 2] <= made[i + 2] + made[i + 3] : !made[i + 2];
    if (good) return;
    this.made = now;
    this.sort(now, n);
  }

  /** Makes the lists. */
  private sort(at: number[], n: number) {
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
    for (let i = 0; i < n * 4; i += 4) {
      if (!at[i + 2]) continue;
      const r = at[i + 2] + at[i + 3];
      x0 = Math.min(x0, at[i] - r);
      z0 = Math.min(z0, at[i + 1] - r);
      x1 = Math.max(x1, at[i] + r);
      z1 = Math.max(z1, at[i + 1] + r);
    }
    const size = x1 > x0 ? Math.max(1, (x1 - x0) / SIDE, (z1 - z0) / SIDE) * 1.0001 : 1;
    if (x1 <= x0) x0 = z0 = 0;
    area.set(x0, z0, 1 / size, area.w);

    // first how many are in each list, then who
    const each = (go: (cell: number, lamp: number) => void) => {
      for (let i = 0; i < n; i++) {
        if (!at[i * 4 + 2]) continue;
        const x = (at[i * 4] - x0) / size, z = (at[i * 4 + 1] - z0) / size, r = (at[i * 4 + 2] + at[i * 4 + 3]) / size;
        for (let v = Math.max(0, Math.floor(z - r)); v <= Math.min(SIDE - 1, z + r); v++) {
          const b = Math.max(v - z, z - v - 1, 0), wide = Math.sqrt(Math.max(0, r * r - b * b));
          for (let u = Math.max(0, Math.floor(x - wide)), end = Math.min(SIDE - 1, x + wide); u <= end; u++) go(v * SIDE + u, i);
        }
      }
    };
    starts.fill(0);
    each((c) => starts[c + 1]++);
    for (let c = 0; c < SIDE * SIDE; c++) starts[c + 1] += starts[c];
    if (found.length < starts[SIDE * SIDE]) found = new Uint32Array(starts[SIDE * SIDE] * 2);
    const next = starts.slice();
    each((c, i) => (found[next[c]++] = i));

    grow(lists, Math.ceil((SIDE * SIDE + starts[SIDE * SIDE]) / ROW));
    const out = lists.image.data as unknown as Uint32Array;
    let to = SIDE * SIDE;
    for (let c = 0; c < SIDE * SIDE; c++) {
      let who = found.subarray(starts[c], starts[c + 1]);
      if (who.length > MOST) who = this.strongest(who, x0 + ((c % SIDE) + 0.5) * size, z0 + (Math.floor(c / SIDE) + 0.5) * size);
      out[c] = (to << 8) | who.length;
      out.set(who, to);
      to += who.length;
    }
    lists.needsUpdate = true;
  }

  /** Of these lamps, those that light the place most. */
  private strongest(who: Uint32Array<ArrayBuffer>, x: number, z: number): Uint32Array<ArrayBuffer> {
    const d = lamps.image.data as unknown as Float32Array;
    const power = (i: number) => {
      const o = i * WIDE * 4, wide = d[o + 15] > 0.5 ? d[o + 12] ** 2 : 4 * Math.hypot(d[o + 8], d[o + 9], d[o + 10]) * Math.hypot(d[o + 12], d[o + 13], d[o + 14]);
      return ((d[o + 4] + d[o + 5] + d[o + 6]) * wide) / ((d[o] - x) ** 2 + (d[o + 2] - z) ** 2 + 9);
    };
    return Uint32Array.from([...who].map((i) => [i, power(i)]).sort((p, q) => q[1] - p[1]).slice(0, MOST), ([i]) => i).sort();
  }
}

import type { GrassLook, GrassSort } from './scatter';
import { BLADES, LOOKS, Maker, SIDES, TONE, lit, toEye, type Look } from './tufts';
import { hash3 } from './voxel';

/**
 * Kinds of grass that grow in clumps: stalks that fork into dark spikes, stalks with golden plumes over green blades, and fine pale hair
 * that the wind combs to one side. Each comes in all looks. A clump is a list of strands; the looks only differ in what these are made of.
 */
interface Strand {
  b: number; // the blade of BLADES it grows at, whose ground it stands on
  x: number;
  z: number;
  h: number; // length, 1 is the height of the tuft
  turn: number; // which way it bends by itself, radians
  arc: number; // and how far
  thick: number;
  tint: [number, number]; // how much of the colour of the heads it has, at the ground and at the tip
  top?: 'spikes' | 'plume';
}
type Sort = Exclude<GrassSort, 'meadow'>;

/** `n` strands, evenly around the clump. */
function some(n: number, seed: number, out: number, h: [number, number], arc: [number, number], thick: number, tint: [number, number], top?: Strand['top']): Strand[] {
  return Array.from({ length: n }, (_, i) => {
    const r = (k: number) => hash3(i, k, seed, 7), b = i % 4, turn = i * 2.4 + r(1) * 0.8, [x, z] = BLADES[b];
    return { b, x: x + out * (r(2) - 0.5), z: z + out * (r(3) - 0.5), h: h[0] + (h[1] - h[0]) * (top ? [1, 0.45, 0.75, 0][b] : r(4)), turn, arc: arc[0] + (arc[1] - arc[0]) * r(5), thick, tint, top };
  });
}
/** What a clump has in its finest form (0) and in simpler ones, where fewer but thicker strands look alike. */
const CLUMPS: Record<Sort, (level: number) => Strand[]> = {
  bluestem: (l) => [...some(4, 1, 0.1, [0.6, 0.78], [0.1, 0.4], 0.55, [0.25, 0.6], 'spikes'), ...some([9, 5, 2][l], 2, 0.12, [0.3, 0.6], [0.8, 1.7], [0.8, 1.2, 2][l], [0, 0.3])],
  reed: (l) => [...some(4, 3, 0.12, [0.78, 1.02], [0.25, 0.8], 0.45, [0, 0.55], 'plume'), ...some([16, 9, 4][l], 4, 0.16, [0.45, 0.85], [0.7, 1.8], [0.8, 1.2, 2.1][l], [0, 0.12])],
  feather: (l) => [...some([30, 16, 8][l], 5, 0.16, [1.05, 1.65], [1.1, 2.1], [0.9, 1.3, 2][l], [0, 1]), ...some([6, 3, 1][l], 6, 0.2, [0.35, 0.6], [0.3, 0.9], [1.2, 1.6, 2.4][l], [0, 0])],
};
/** The spikes on a stalk: which way, how steep, how long. */
const spikes = (s: Strand, few = false) => [0, 1, 2, 3, 4].slice(0, few ? 3 : 4 + (s.b % 2)).map((i) => {
  const r = (k: number) => hash3(i, k, s.b, 19), a = s.turn + i * 2.3 + r(1) * 0.6, lean = i ? 0.38 + 0.34 * r(2) : 0.08;
  return { x: Math.cos(a) * Math.sin(lean), y: Math.cos(lean), z: Math.sin(a) * Math.sin(lean), long: 0.2 + 0.1 * r(3) };
});
/** How pale it is, `t` along the strand. */
const tinted = ([a, b]: [number, number], t: number) => a + (b - a) * Math.min(1, Math.max(0, (t - 0.12) / 0.7));
const plume = (f: number) => Math.sin(Math.PI * (0.12 + 0.8 * f) ** 0.75); // how wide it is along its length

const TRI = [0, 1, 2].map((k) => [Math.cos((k * 2 * Math.PI) / 3), Math.sin((k * 2 * Math.PI) / 3)]);
/** The sides of a bar with 4 or 3 sides, and its top; y is 0 or 1. */
const bar = (sides: number): [number[][], number[]][] => (sides === 4 ? SIDES : [
  ...[0, 1, 2].map((k): [number[][], number[]] => {
    const [px, pz] = TRI[k], [qx, qz] = TRI[(k + 1) % 3];
    return [[[qx, 0, qz], [px, 0, pz], [px, 1, pz], [qx, 1, qz]], [px + qx, 0, pz + qz]];
  }),
  [[2, 1, 0].map((k) => [TRI[k][0], 1, TRI[k][1]]), [0, 1, 0]],
]);

/**
 * Strands made of bars. aPart: how far along the strand, how light, how much of the colour of the heads, how far above that place;
 * aHead: which way the strand bends by itself and how far, and how far beside that place. The last ones are in heights of the tuft.
 */
function bars(sort: Sort, straight: boolean): Look {
  const m = new Maker(), edge = (sides: number) => (sides === 4 ? 0.5 : 0.62);
  /** A bar along the strand, from `t0` to `t1`. */
  const along = (s: Strand, t0: number, t1: number, w0: number, w1: number, sides: number, top: boolean, tint: (t: number) => number) => {
    for (const [p, n] of bar(sides)) {
      if (n[1] && !top) continue;
      for (const [a, y, c] of p) {
        const t = y ? t1 : t0, w = (y ? w1 : w0) * edge(sides);
        m.corner(s.b, [s.x, s.h, s.z], [a * w, c * w], lit(n), 1, [t, t, tint(t), 0], [s.turn, s.arc, 0, 0]);
      }
      m.face(p.length);
    }
  };
  /** A bar that stands off the strand at `t`: from `p` to `q`, beside and above it. */
  const off = (s: Strand, t: number, p: number[], q: number[], w0: number, w1: number, sides: number, top: boolean, tint: number) => {
    for (const [f, n] of bar(sides)) {
      if (n[1] && !top) continue;
      for (const [a, y, c] of f) {
        const e = y ? q : p, w = (y ? w1 : w0) * edge(sides);
        m.corner(s.b, [s.x, s.h, s.z], [a * w, c * w], lit(n), 1, [t, 1, tint, e[1]], [s.turn, s.arc, e[0], e[2]]);
      }
      m.face(f.length);
    }
  };
  const strand = (s: Strand, n: number, sides: number, stepped: boolean) => {
    const thin = (t: number) => s.thick * (s.top ? 1 - 0.3 * t : 1.05 - 0.75 * t);
    for (let k = 0; k < n; k++) {
      const mid = thin((k + 0.5) / n);
      along(s, k / n, (k + 1) / n, stepped ? mid : thin(k / n), stepped ? mid : thin((k + 1) / n), sides, stepped || k === n - 1, (t) => tinted(s.tint, t));
    }
  };
  const head = (s: Strand, level: number) => {
    if (s.top === 'spikes') for (const k of spikes(s, level === 2)) {
      const n = level || straight ? 1 : 4, at = (f: number) => [k.x * k.long * f, k.y * k.long * f, k.z * k.long * f];
      // joints of it are thicker at the top, like the seeds on it
      for (let i = 0; i < n; i++) off(s, 1, at(i / n), at((i + 1) / n), n > 1 ? 0.62 - 0.08 * i : 0.85, n > 1 ? 0.95 - 0.13 * i : 0.45, level ? 3 : 4, n > 1 || !level, 0.88 + 0.12 * (i % 2));
    }
    if (s.top === 'plume') {
      const from = 0.7, n = [0, 6, 2][level];
      // each piece opens upwards, so that its edge is jagged like one of seeds
      for (let i = 0; i < n; i++) {
        const w = (level === 2 ? 1.8 : 2) * plume((i + 0.5) / n);
        along(s, from + (i / n) * 0.3, from + ((i + 1) / n) * 0.3, w * (level === 2 ? 0.8 : 0.45), w * (level === 2 ? 0.9 : 1.1), 3, true, () => 0.82 + 0.18 * (i % 2));
      }
      // tufts of seeds all around
      if (!level) for (let i = 0, n = straight ? 9 : 17; i < n; i++) {
        const f = i / (n - 1), a = i * 2.4, r = 0.026 * plume(f), x = Math.cos(a) * r, z = Math.sin(a) * r;
        off(s, from + f * 0.29, [x * 0.4, 0, z * 0.4], [x * 1.5, 0.055, z * 1.5], 0.55, 0.75, 4, true, 0.82 + 0.18 * (i % 2));
      }
    }
  };
  // flat ones for shadows
  for (const s of CLUMPS[sort](1)) {
    const flat = (t0: number, t1: number, w0: number, w1: number) => {
      for (const [t, w] of [[t0, -w0], [t0, w0], [t1, w1], [t1, -w1]]) m.corner(s.b, [s.x, s.h, s.z], [0, w / 2], [0, 1, 0], 1, [t, t, 0, 0], [s.turn, s.arc, 0, 0]);
      m.face();
    };
    flat(0, 0.5, s.thick, s.thick * 0.8);
    flat(0.5, 1, s.thick * 0.8, s.top === 'plume' ? 2 : s.thick * 0.3);
    if (s.top === 'spikes') for (const k of spikes(s)) {
      for (const [f, w] of [[0, -0.4], [0, 0.4], [1, 0.3], [1, -0.3]]) m.corner(s.b, [s.x, s.h, s.z], [w, w], [0, 1, 0], 1, [1, 1, 1, k.y * k.long * f], [s.turn, s.arc, k.x * k.long * f, k.z * k.long * f]);
      m.face();
    }
  }
  const fine = sort === 'feather';
  for (const level of [0, 1, 2]) {
    m.next();
    for (const s of CLUMPS[sort](level)) {
      if (straight) strand(s, level === 2 ? 1 : 2, fine || level ? 3 : 4, false);
      else strand(s, (fine ? [7, 5, 3] : [5, 3, 2])[level], fine || level ? 3 : 4, !level && !fine);
      head(s, level);
    }
  }
  return {
    geo: m.done(4), from: m.from, wide: (p) => p.wide, steps: [0.012, 0.032], cubes: false, stout: 3, heads: true, uses: BOW, colour: COLOUR,
    normal: `
      float facing = aKind.z * 377.0 + aHead.x;
      objectNormal.xz = mat2(cos(facing), sin(facing), -sin(facing), cos(facing)) * objectNormal.xz;
      objectNormal = objectNormal * mat3(instanceMatrix); // it is in the world already`,
    bend: `${own(sort, straight)}
      float t = aPart.x, tone = aPart.y, headed = aPart.z, full = len / position.y, fat = mix(min(1.0 / covers, 3.0), 1.0, t * t * (1.0 - aPart.z));
      vec2 all = still + lean * ${LEAN[sort]};
      vec3 at = bow(all, len, t, ${STIFF(straight)});
      // what is beside the strand turns with it
      mat2 round = mat2(way0.x, way0.y, -way0.y, way0.x);
      vec2 beside = round * (aHead.zw * full + aWide * aKind.y * length(instanceMatrix[0].xyz) * min(1.0, 4.0 * grown) * fat), to = all / max(length(all), 1e-4);
      float tilt = bowed(all, t, ${STIFF(straight)}), fore = dot(beside, to), rise = aPart.w * full;
      push = at.xz + beside + to * (fore * (cos(tilt) - 1.0) + rise * sin(tilt));
      transformed.y = (at.y + rise * cos(tilt) - fore * sin(tilt)) / tall + foot;`,
  };
}

/** How much they give way to the wind. */
const LEAN: Record<Sort, string> = { bluestem: '0.8', reed: '1.0', feather: '1.2' };
/** Straight ones lean from the ground on, the others bend over more and more. */
const STIFF = (straight: boolean) => (straight ? 'vec2(0.42, 0.16)' : 'vec2(0.0, 1.0)');
const BOW = /* glsl */ `
float bowed(vec2 all, float t, vec2 stiff) { return clamp(length(all), 0.06, 2.4) * (stiff.x + stiff.y * t); }
/** Where a strand of this length is, \`t\` along it, if it bends this way and so far. It stays as long as it is. */
vec3 bow(vec2 all, float len, float t, vec2 stiff) {
  float arc = clamp(length(all), 0.06, 2.4), from = arc * stiff.x, more = arc * stiff.y;
  vec2 to = all / max(length(all), 1e-4) * len * (cos(from) - cos(from + more * t)) / more;
  return vec3(to.x, len * (sin(from + more * t) - sin(from)) / more, to.y);
}
`;
/** What a strand does by itself. The wind has combed the fine hair to one side for good. */
const own = (sort: Sort, straight: boolean) => `
      float own = fract(aKind.z * 91.7 + aHead.x * 3.7), turn = aKind.z * 377.0 + aHead.x, len = tall * position.y * grown;
      vec2 way0 = vec2(cos(turn), sin(turn)), way = way0;
      ${sort === 'feather' ? `way = aKind.x > 0.0 ? mat2(c, s, -s, c) * dir : vec2(0.85, 0.53);
      way = normalize(way + ${straight ? '0.5' : '0.38'} * way0);` : ''}
      vec2 still = way * aHead.y * (0.8 + 0.4 * own);`;
/** The heads have a colour of their own, and glow against the sun. */
const COLOUR = `
      int ink = int(aMap.w);
      vec3 pale = pow(vec3(float(ink >> 16), float((ink >> 8) & 255), float(ink & 255)) / 255.0, vec3(2.2)) * (0.8 + 0.35 * own);${TONE}
      float glow = 1.0 + 1.1 * uBack.w * pow(max(dot(normalize(instanceMatrix[3].xyz - uSeen.xyz), uBack.xyz), 0.0), 4.0);
      vColor.rgb = mix(vColor.rgb, pale * glow, headed);`;

/** Cubes on top of each other at most. Tall kinds get more, or else one couldn't tell their stalks apart. */
const LAYERS: Record<Sort, number> = { bluestem: 24, reed: 18, feather: 15 };
/**
 * Strands made of cubes on a grid. aPart: which cube along the strand, or -1 minus the length of a spike on its tip, or -3 minus the place in a plume;
 * then top or bottom of it and 2 for each cube it is higher up, size, colour; aHead: as above, but beside the strand in cubes.
 */
function stacks(sort: Sort): Look {
  const m = new Maker(), layers = LAYERS[sort];
  const cube = (s: Strand, x: number, up: number, size: number, tint: number, side = [0, 0]) => {
    for (const [p, n] of [SIDES[0], SIDES[2], SIDES[4]]) {
      for (const [a, y, c] of p) m.corner(s.b, [s.x, s.h, s.z], [a * 0.5, c * 0.5], lit(n), 1, [x, y + 2 * up, size, tint], [s.turn, s.arc, ...side]);
      m.face();
    }
  };
  const all = (list: Strand[], size: number) => list.forEach((s) => {
    const n = Math.ceil((layers * s.h) / size);
    for (let k = 0; k < n; k++) cube(s, k, 0, size, tinted(s.tint, (k + 0.5) / n));
    if (s.top === 'spikes' && size < 4) for (const q of spikes(s, size > 1)) {
      const many = Math.ceil((layers * q.long * q.y) / size);
      for (let k = 0; k < many; k++) cube(s, -1 - q.long, k, size, 0.85 + 0.15 * (k % 2), [Math.round(((k + 0.8) * q.x) / q.y * 1.5), Math.round(((k + 0.8) * q.z) / q.y * 1.5)]);
    }
    if (s.top === 'plume') for (const [f, wide] of size === 1 ? [[0.72, 1], [0.79, 2], [0.86, 2], [0.93, 1], [1, 0]] : size === 2 ? [[0.8, 0], [0.95, 0]] : [[0.92, 0]]) {
      cube(s, -3 - f, 0, size, 1);
      if (wide) for (const [i, o] of [[1, 0], [-1, 0], [0, 1], [0, -1]].entries()) if (wide > 1 || i % 2 === Math.round(f * 14) % 2) cube(s, -3 - f, 0, size, 0.8, o);
    }
  });
  const pick = (stalks: number, blades: number, level: number) => {
    const list = CLUMPS[sort](level);
    return [...list.filter((s) => s.top).slice(0, stalks), ...list.filter((s) => !s.top).slice(0, blades)];
  };
  const fine = sort === 'feather';
  for (const s of pick(4, fine ? 8 : 4, 1)) for (let k = 0; k < (layers * s.h) / 2; k++) {
    for (const [y, a] of [[0, -0.5], [0, 0.5], [1, 0.5], [1, -0.5]]) m.corner(s.b, [s.x, s.h, s.z], [a, a], [0, 1, 0], 1, [k, y, 2, 0], [s.turn, s.arc, 0, 0]);
    m.face();
  }
  m.next();
  all(pick(4, fine ? 11 : sort === 'reed' ? 7 : 4, 0), 1);
  m.next();
  all(pick(3, fine ? 5 : 2, 1), 2);
  m.next();
  all(pick(1, fine ? 2 : 1, 2), 4);
  return {
    geo: m.done(4), from: m.from, wide: (p) => Math.max(p.wide, (p.size * (1 + 0.4 * p.vary)) / layers), steps: [1.1, 2.5], cubes: true, heads: true, uses: BOW, normal: '',
    colour: `${COLOUR}
      vec2 aside = ${toEye('normal.xz')};
      transformedNormal = mat3(viewMatrix) * vec3(aside.x, normal.y, aside.y); // the cubes stand straight in the world
      vNormal = normalize(transformedNormal);`,
    bend: `${own(sort, false)}
      float grain = aKind.y * length(instanceMatrix[0].xyz), cube = grain * aPart.z, up = floor(aPart.y / 2.0), high = aPart.y - 2.0 * up, t = (aPart.x + 0.5) * cube / len;
      bool gone = aPart.x > 0.5 && t * len - 0.2 * cube > len;
      if (aPart.x < -2.5) t = -aPart.x - 3.0;
      else if (aPart.x < -0.5) {
        t = 1.0;
        gone = up > 0.5 && up * cube > (-aPart.x - 1.0) * tall;
      }
      t = clamp(t, 0.0, 1.0);
      float tone = aPart.x < -0.5 ? 1.0 : t, headed = aPart.w;
      // on a grid while nothing moves it. No two are quite alike, as faces in the same place would flicker
      vec3 at = bow(still, len, t, ${STIFF(false)}), blown = bow(still + lean * ${LEAN[sort]}, len, t, ${STIFF(false)}) - at;
      vec2 spot = root + base;
      float odd = fract(own * 7.3 + aPart.x * 0.37 + up * 0.61);
      push = (floor((spot + at.xz) / grain) + 0.5) * grain - spot + aHead.zw * cube + blown.xz + lean * 0.7 * up * cube;
      float y = (floor(at.y / cube) + 0.5 + up + (high - 0.5) * (0.9 + 0.1 * odd)) * cube - 0.4 * grain * own + blown.y;
      vec2 eye = uSeen.xz - spot - push;
      push += ${toEye('aWide')} * cube * (0.88 + 0.12 * odd);
      transformed.y = y / tall + foot;
      if (gone) transformed.y = -1e4;`,
  };
}

const made = new Map<string, Look>();
/** What a kind of grass is made of in one of the looks. */
export function lookOf(look: GrassLook = 'blades', sort: GrassSort = 'meadow'): Look {
  const key = `${sort}/${look}`;
  let l = made.get(key);
  if (!l) made.set(key, (l = sort === 'meadow' ? LOOKS[look]() : look === 'cubes' ? stacks(sort) : bars(sort, look === 'blades')));
  return l;
}

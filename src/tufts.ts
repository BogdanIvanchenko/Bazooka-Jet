import * as THREE from 'three';
import type { GrassLook, PatchDef } from './scatter';

/** Where the four blades of a tuft grow, for a tuft 1 m wide. */
export const BLADES = [[-0.09, -0.05, 1], [0.07, -0.08, 0.75], [0.1, 0.07, 0.9], [-0.05, 0.09, 0.62]]; // x, z, height
export const MOST = 1.45; // radians a tuft leans at most

const LAYERS = 14; // cubes on top of each other at most
/** Size of the cubes of cube grass, metres. Tall grass gets larger ones, else there would be too many. */
const cubeSize = (p: PatchDef) => Math.max(p.wide, (p.size * (1 + 0.4 * p.vary)) / LAYERS);

/**
 * Tufts in one of the looks. All forms of it are in `geo` one after the other: first what only shadow maps get, flat and simple, as there
 * are many and nobody sees their shape; then what is seen, simpler from one to the next. `from`: where their indices start, that of the
 * first one that is seen first. `aBlade` is the number of the blade, and 4 more for each form. `aWide` is the way from the middle of a
 * blade to a corner, for blades 1 m thick.
 */
export interface Look {
  geo: THREE.BufferGeometry;
  from: number[];
  /** How wide the blades or cubes are, metres. */
  wide(p: PatchDef): number;
  /** The next form is used from where something of this size, in metres, looks too small. For cubes: in sizes of a cube. */
  steps: number[];
  cubes: boolean; // they get larger with distance; else there are fewer blades, see THIN in grass.ts
  /** Shader: puts a corner where it belongs. It knows `lean`, `tall`, `grown`, `covers`, `blade` and `foot`. */
  bend: string;
  normal: string;
  colour: string; // it knows `tone` too
  uses?: string; // functions for these
  stout?: number; // its blades may get this many times as narrow as others before there are fewer
  heads?: boolean; // has a colour of its own for heads and is not shaded by `color`
}

export class Maker {
  private readonly pos: number[] = [];
  private readonly nor: number[] = [];
  private readonly col: number[] = [];
  private readonly wide: number[] = [];
  private readonly part: number[] = [];
  private readonly head: number[] = [];
  private readonly which: number[] = [];
  private readonly ind: number[] = [];
  readonly from: number[] = [];

  /** All that comes from now on is of the next form. */
  next() {
    this.from.push(this.ind.length);
  }
  corner(b: number, [x, y, z]: number[], [w, d]: number[], n: number[], shade = 1, part: number[] = [0, 0, 0], head: number[] = []) {
    this.pos.push(x, y, z);
    this.wide.push(w, d);
    this.nor.push(...n);
    this.col.push(shade, shade, shade);
    this.part.push(...part);
    this.head.push(...head);
    this.which.push(b + 4 * this.from.length);
  }
  /** The last `n` corners are a face. */
  face(n = 4) {
    const v = this.pos.length / 3 - n;
    for (let i = 2; i < n; i++) this.ind.push(v, v + i - 1, v + i);
  }
  done(parts: number): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry(), set = (name: string, list: number[], n: number) => g.setAttribute(name, new THREE.Float32BufferAttribute(list, n));
    set('position', this.pos, 3);
    set('normal', this.nor, 3);
    set('color', this.col, 3);
    set('aWide', this.wide, 2);
    set('aBlade', this.which, 1);
    if (parts) set('aPart', this.part, parts);
    if (this.head.length) set('aHead', this.head, 4);
    g.setIndex(this.ind);
    return g;
  }
}

/** The four sides and the top of a box; y is 0 or 1. */
export const SIDES: [number[][], number[]][] = [
  [[[1, 0, 1], [1, 0, -1], [1, 1, -1], [1, 1, 1]], [1, 0, 0]],
  [[[-1, 0, -1], [-1, 0, 1], [-1, 1, 1], [-1, 1, -1]], [-1, 0, 0]],
  [[[-1, 0, 1], [1, 0, 1], [1, 1, 1], [-1, 1, 1]], [0, 0, 1]],
  [[[1, 0, -1], [-1, 0, -1], [-1, 1, -1], [1, 1, -1]], [0, 0, -1]],
  [[[-1, 1, 1], [1, 1, 1], [1, 1, -1], [-1, 1, -1]], [0, 1, 0]],
];
export const lit = ([x, , z]: number[]) => [x * 0.5, 0.86, z * 0.5]; // mostly like the ground

/** Straight ones. */
function straight(): Look {
  const m = new Maker(), shade = (y: number) => 0.45 + 0.65 * y;
  BLADES.forEach(([x, z, h], b) => {
    const dx = Math.cos(b * 0.8) / 2, dz = Math.sin(b * 0.8) / 2, rows = [[0, 1], [h * 0.55, 1], [h, 0.7]];
    for (const i of [0, 1]) {
      for (const [k, s] of [[i, -1], [i, 1], [i + 1, 1], [i + 1, -1]]) m.corner(b, [x, rows[k][0], z], [s * rows[k][1] * dx, s * rows[k][1] * dz], [0, 1, 0]);
      m.face();
    }
  });
  m.next();
  // two boxes on top of each other, the upper one moved a little
  BLADES.forEach(([x, z, h], b) => {
    for (const [y0, y1, off, w] of [[0, h * 0.55, 0, 0.5], [h * 0.55, h, 0.03, 0.375]]) for (const [p, n] of SIDES) {
      for (const [a, t, c] of p) m.corner(b, [x + off * Math.cos(b * 2), t ? y1 : y0, z + off * Math.sin(b * 2)], [a * w, c * w], lit(n), shade(t ? y1 : y0));
      m.face();
    }
  });
  m.next();
  // one with three sides, which looks as wide and as bright as those boxes
  BLADES.forEach(([x, z, h], b) => {
    const at = [0, 1, 2].map((k) => [Math.cos(b * 2 + (k * 2 * Math.PI) / 3), Math.sin(b * 2 + (k * 2 * Math.PI) / 3)]);
    const add = (p: number[], y: number, n: number[]) => m.corner(b, [x + (y / h) * 0.02 * Math.cos(b * 2), y, z + (y / h) * 0.02 * Math.sin(b * 2)], [p[0] * 0.66, p[1] * 0.66], lit([n[0], 0, n[1]]), shade(y));
    for (let k = 0; k < 3; k++) {
      const p = at[k], q = at[(k + 1) % 3], n = [p[0] + q[0], p[1] + q[1]];
      add(q, 0, n);
      add(p, 0, n);
      add(p, h, n);
      add(q, h, n);
      m.face();
    }
    for (const k of [2, 1, 0]) add(at[k], h, [0, 0]);
    m.face(3);
  });
  return {
    geo: m.done(0), from: m.from, wide: (p) => p.wide, steps: [0.07], cubes: false, normal: '', colour: '',
    bend: `
      transformed.xz += aWide * aKind.y * min(1.0, 4.0 * grown) * mix(1.0 / covers, 1.0, position.y * position.y); // the tips stay narrow, or else one would see too much of their tops
      transformed.y *= grown;
      float angle = min(length(lean), ${MOST}) * transformed.y;
      // it bends over an arc, in the world; the tuft itself is turned and scaled
      push = lean / max(length(lean), 1e-4) * sin(angle) * tall * transformed.y;
      transformed.y = transformed.y * cos(angle) + foot;`,
  };
}

// what both of the others have: a blade has a way it bends by itself, by its own weight, and is dark at the ground and light at the tip
const OWN = `
      float own = fract(aKind.z * 91.7 + float(blade) * 0.37), turn = aKind.z * 377.0 + float(blade) * 2.4, len = tall * position.y * grown;
      vec2 way = vec2(cos(turn), sin(turn));`;
/** `tone`: 0 at the ground, 1 at the tip. Towards the sun, the light shines through. */
export const TONE = `
      vColor.rgb *= mix(vec3(0.34, 0.42, 0.38), vec3(1.08, 1.04, 0.8), tone);
      vColor.rgb *= 1.0 + 0.6 * uBack.w * tone * pow(max(dot(normalize(instanceMatrix[3].xyz - uSeen.xyz), uBack.xyz), 0.0), 4.0);`;

/** Blades of boxes that bend like a chain, more towards the tip. aPart: how far along the blade, how far the middle of its box is, thickness. */
function jointed(): Look {
  const m = new Maker(), thick = (t: number) => 0.525 - 0.375 * t;
  /** `n` boxes; `steps`: each has one thickness, else they get thinner evenly. */
  const boxes = (n: number, steps: boolean) => BLADES.forEach(([x, z, h], b) => {
    for (let k = 0; k < n; k++) for (const [p, nor] of SIDES) {
      if (nor[1] && !steps && k < n - 1) continue; // nothing to see of it
      for (const [a, y, c] of p) {
        const t = (k + y) / n, tm = (k + 0.5) / n, w = thick(steps ? tm : Math.min(t, 1 - 0.5 / 5));
        m.corner(b, [x, h, z], [a * w, c * w], lit(nor), 1, [t, steps ? tm : t, 0]);
      }
      m.face();
    }
  });
  BLADES.forEach(([x, z, h], b) => {
    for (let k = 0; k < 3; k++) {
      for (const [y, s] of [[0, -1], [0, 1], [1, 1], [1, -1]]) m.corner(b, [x, h, z], [0, s * thick((k + y) / 3)], [0, 1, 0], 1, [(k + y) / 3, 0, 0]);
      m.face();
    }
  });
  m.next();
  boxes(5, true);
  m.next();
  boxes(3, false);
  m.next();
  // two with three sides
  BLADES.forEach(([x, z, h], b) => {
    const at = [0, 1, 2].map((k) => [Math.cos((k * 2 * Math.PI) / 3), Math.sin((k * 2 * Math.PI) / 3)]);
    for (let k = 0; k < 2; k++) for (let i = 0; i < 3; i++) {
      const p = at[i], q = at[(i + 1) % 3], n = [p[0] + q[0], 0, p[1] + q[1]];
      for (const [s, y] of [[q, 0], [p, 0], [p, 1], [q, 1]] as [number[], number][]) {
        const t = (k + y) / 2, w = thick(t * 0.9) * 1.3;
        m.corner(b, [x, h, z], [s[0] * w, s[1] * w], lit(n), 1, [t, t, 0]);
      }
      m.face();
    }
  });
  return {
    geo: m.done(3), from: m.from, wide: (p) => p.wide, steps: [0.035, 0.07], cubes: false, colour: TONE,
    normal: `
      float facing = aKind.z * 377.0 + mod(aBlade + 0.5, 4.0) * 2.4 - mod(mod(aBlade + 0.5, 4.0), 1.0) * 2.4;
      objectNormal.xz = mat2(cos(facing), sin(facing), -sin(facing), cos(facing)) * objectNormal.xz;
      objectNormal = objectNormal * mat3(instanceMatrix); // it is in the world already`,
    bend: `${OWN}
      vec2 all = way * (0.5 + 1.2 * own) + lean * 1.2;
      float arc = clamp(length(all), 0.05, 2.3), t = aPart.x, tone = aPart.y;
      push = all / max(length(all), 1e-4) * len * (1.0 - cos(arc * t)) / arc; // along an arc, so it stays as long as it is
      push += mat2(way.x, way.y, -way.y, way.x) * aWide * aKind.y * length(instanceMatrix[0].xyz) * min(1.0, 4.0 * grown) * mix(1.0 / covers, 1.0, t * t);
      transformed.y = len * sin(arc * t) / arc / tall + foot;`,
  };
}

/** Shader: turned by quarters, so that what looks to +x and +z looks to the eye. */
export const toEye = (v: string) => `(eye.x > 0.0 ? (eye.y > 0.0 ? ${v} : vec2(${v}.y, -${v}.x)) : (eye.y > 0.0 ? vec2(-${v}.y, ${v}.x) : -${v}))`;

/** Stacks of cubes. Far away they are twice and four times as large, and there are fewer. They have only a top and two sides, which the shader turns to the eye. aPart: which layer, top or bottom of it, size. */
function cubes(): Look {
  const m = new Maker();
  const stack = (blades: number, size: number, flat = false) => BLADES.slice(0, blades).forEach(([x, z, h], b) => {
    for (let k = 0; k < (LAYERS * h) / size; k++) {
      if (flat) {
        for (const [y, s] of [[0, -1], [0, 1], [1, 1], [1, -1]]) m.corner(b, [x, h, z], [s * 0.5, s * 0.5], [0, 1, 0], 1, [k, y, size]);
        m.face();
      } else for (const [p, n] of [SIDES[0], SIDES[2], SIDES[4]]) {
        for (const [a, y, c] of p) m.corner(b, [x, h, z], [a * 0.5, c * 0.5], lit(n), 1, [k, y, size]);
        m.face();
      }
    }
  });
  stack(4, 2, true);
  m.next();
  stack(4, 1);
  m.next();
  stack(2, 2);
  m.next();
  stack(1, 4);
  return {
    geo: m.done(3), from: m.from, wide: cubeSize, steps: [1.35, 2.7], cubes: true, normal: '',
    colour: `${TONE}
      vec2 aside = ${toEye('normal.xz')};
      transformedNormal = mat3(viewMatrix) * vec3(aside.x, normal.y, aside.y); // the cubes stand straight in the world
      vNormal = normalize(transformedNormal);`,
    bend: `${OWN}
      float grain = aKind.y * length(instanceMatrix[0].xyz), cube = grain * aPart.z, arc = 0.35 + 0.75 * own, high = (aPart.x + 0.5) * cube;
      bool gone = aPart.x > 0.5 && high - 0.2 * cube > len * sin(arc) / arc;
      float t = asin(clamp(high * arc / len, 0.0, 1.0)) / arc, tone = clamp(high / len, 0.0, 1.0);
      // on a grid while nothing moves it. No two are quite alike, as faces in the same place would flicker
      vec2 spot = root + base, still = way * len * (1.0 - cos(arc * t)) / arc;
      push = (floor(spot / grain) + 0.5) * grain - spot + floor(still / cube + 0.5) * cube;
      high += (aPart.y - 0.5) * cube - 0.4 * grain * own;
      float angle = min(length(lean), ${MOST}) * min(1.0, (aPart.x + 0.5) * cube / len);
      push += lean / max(length(lean), 1e-4) * sin(angle) * max(high, 0.0);
      vec2 eye = uSeen.xz - spot - push;
      push += ${toEye('aWide')} * cube * (0.9 + 0.1 * own);
      transformed.y = high * cos(angle) / tall + foot;
      if (gone) transformed.y = -1e4;`,
  };
}

/** Ordinary grass in all looks; see species.ts for the other kinds. */
export const LOOKS: Record<GrassLook, () => Look> = { blades: straight, jointed, cubes };

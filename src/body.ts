import * as THREE from 'three';
import { hash3 } from './voxel';

/**
 * The shape of a character: a man of 1.78 m made of small voxels. He is described with soft round
 * shapes, cut into voxels once, and all characters share the result. The voxels hang on the bones
 * below, those at a joint on both of its sides, so the body stays in one piece when it bends.
 * He stands on y = 0 and looks along +z; his left side is +x.
 */
export const VOXEL = 0.022;

export type P3 = [number, number, number];
/** Where the joints are while he stands still with his arms a little out. */
export const REST = {
  hips: [0, 0.95, 0], chest: [0, 1.05, 0], head: [0, 1.55, 0],
  armL: [0.185, 1.43, 0], armR: [-0.185, 1.43, 0], foreL: [0.283, 1.168, 0], foreR: [-0.283, 1.168, 0],
  thighL: [0.1, 0.95, 0], thighR: [-0.1, 0.95, 0], shinL: [0.1, 0.51, 0], shinR: [-0.1, 0.51, 0], footL: [0.1, 0.09, 0], footR: [-0.1, 0.09, 0],
} as const satisfies Record<string, P3>;
export type BoneName = keyof typeof REST;
export const BONES = Object.keys(REST) as BoneName[];
export const HAND_L: P3 = [0.342, 0.915, 0.02]; // the wrists
const HAND_R: P3 = [-0.342, 0.915, 0.02];
const at = (n: BoneName) => new THREE.Vector3(...REST[n]);
export const LENGTH = {
  thigh: 0.44, shin: 0.42,
  arm: at('armL').distanceTo(at('foreL')), fore: at('foreL').distanceTo(new THREE.Vector3(...HAND_L)),
};
/** Which way the bones of the arms point in that pose. */
export const ARM_WAY = ([['armL', 'foreL', HAND_L], ['armR', 'foreR', HAND_R]] as const).map(([a, f, h]) => ({
  arm: at(f).sub(at(a)).normalize(), fore: new THREE.Vector3(...h).sub(at(f)).normalize(),
}));

// ---------- shapes: distance to the surface, less than 0 inside ----------
const clamp = THREE.MathUtils.clamp, mix = THREE.MathUtils.lerp;
const smooth = (a: number, b: number, v: number) => THREE.MathUtils.smoothstep(v, a, b);
/** Joins two shapes with a soft seam of width k. */
const join = (a: number, b: number, k: number) => {
  const h = clamp(0.5 + (0.5 * (b - a)) / k, 0, 1);
  return mix(b, a, h) - k * h * (1 - h);
};
const ball = (x: number, y: number, z: number, c: P3, r: P3) => {
  const a = (x - c[0]) / r[0], b = (y - c[1]) / r[1], d = (z - c[2]) / r[2];
  return (Math.sqrt(a * a + b * b + d * d) - 1) * Math.min(...r);
};
export const limb = (x: number, y: number, z: number, a: P3, b: P3, ra: number, rb: number) => {
  const vx = b[0] - a[0], vy = b[1] - a[1], vz = b[2] - a[2], t = clamp(((x - a[0]) * vx + (y - a[1]) * vy + (z - a[2]) * vz) / (vx * vx + vy * vy + vz * vz), 0, 1);
  return Math.hypot(x - a[0] - vx * t, y - a[1] - vy * t, z - a[2] - vz * t) - mix(ra, rb, t);
};
/** Slices of the trunk: height, half width, half depth, how far it is moved forward. */
const TRUNK = [
  [0.84, 0.06, 0.06, 0], [0.88, 0.14, 0.1, -0.005], [0.95, 0.168, 0.116, -0.008], [1.04, 0.158, 0.11, 0], [1.12, 0.152, 0.106, 0.004], [1.22, 0.163, 0.115, 0.004],
  [1.32, 0.18, 0.122, 0], [1.4, 0.178, 0.112, -0.006], [1.455, 0.145, 0.088, -0.012], [1.5, 0.09, 0.066, -0.012], [1.53, 0.055, 0.055, -0.01],
];
function trunk(x: number, y: number, z: number): number {
  let i = 1;
  while (i < TRUNK.length - 1 && y > TRUNK[i][0]) i++;
  const [a, b] = [TRUNK[i - 1], TRUNK[i]], t = smooth(a[0], b[0], y), w = mix(a[1], b[1], t), d = mix(a[2], b[2], t), q = z - mix(a[3], b[3], t);
  const side = ((Math.abs(x) / w) ** 2.4 + (Math.abs(q) / d) ** 2.4) ** (1 / 2.4) - 1;
  let s = Math.max(side * Math.min(w, d), y - 1.53, 0.84 - y);
  const u = Math.abs(x); // both sides are alike
  s = join(s, ball(u, y, z, [0.075, 1.335, 0.07], [0.09, 0.065, 0.052]), 0.03); // chest
  s = join(s, ball(u, y, z, [0.078, 0.925, -0.058], [0.082, 0.088, 0.07]), 0.03); // seat
  return join(s, limb(u, y, z, [0, 1.52, -0.02], [0.15, 1.455, -0.012], 0.052, 0.045), 0.03); // neck to shoulders
}
function head(x: number, y: number, z: number): number {
  const u = Math.abs(x);
  let s = join(ball(u, y, z, [0, 1.69, -0.004], [0.079, 0.098, 0.098]), ball(u, y, z, [0, 1.632, 0.022], [0.058, 0.056, 0.07]), 0.03);
  s = join(s, limb(u, y, z, [0, 1.695, 0.088], [0, 1.662, 0.102], 0.009, 0.016), 0.012); // nose
  s = Math.min(s, ball(u, y, z, [0.081, 1.672, -0.004], [0.013, 0.03, 0.02])); // ears
  return join(s, limb(u, y, z, [0, 1.47, -0.012], [0, 1.62, -0.004], 0.06, 0.056), 0.02);
}
/** The left arm; the other one is its mirror image. */
function arm(x: number, y: number, z: number): number {
  let s = join(ball(x, y, z, [0.188, 1.415, 0], [0.07, 0.08, 0.07]), limb(x, y, z, [...REST.armL], [...REST.foreL], 0.056, 0.047), 0.03);
  s = join(s, limb(x, y, z, [...REST.foreL], HAND_L, 0.047, 0.032), 0.02);
  s = join(s, ball(x, y, z, [0.298, 1.1, 0.004], [0.047, 0.075, 0.048]), 0.02);
  s = join(s, ball(x, y, z, [0.35, 0.872, 0.028], [0.03, 0.05, 0.044]), 0.016); // hand
  s = join(s, limb(x, y, z, [0.353, 0.835, 0.03], [0.345, 0.795, 0.045], 0.026, 0.018), 0.012); // fingers
  return join(s, limb(x, y, z, [0.336, 0.885, 0.055], [0.326, 0.845, 0.078], 0.014, 0.012), 0.01); // thumb
}
function leg(x: number, y: number, z: number): number {
  let s = join(limb(x, y, z, [0.095, 0.92, 0], [0.1, 0.51, 0.004], 0.092, 0.066), limb(x, y, z, [0.1, 0.51, 0.004], [0.104, 0.1, -0.004], 0.066, 0.053), 0.02);
  s = join(s, ball(x, y, z, [0.102, 0.4, -0.018], [0.062, 0.1, 0.06]), 0.02); // calf
  s = Math.min(s, Math.max(limb(x, y, z, [0.103, 0.1, -0.004], [0.104, 0.075, -0.004], 0.06, 0.06), 0.07 - y)); // hem of the trousers
  return join(s, Math.max(join(limb(x, y, z, [0.103, 0.045, -0.035], [0.112, 0.036, 0.13], 0.048, 0.043), limb(x, y, z, [0.103, 0.09, 0], [0.108, 0.05, 0.08], 0.045, 0.036), 0.02), -y), 0.012);
}
const all = (x: number, y: number, z: number) => {
  const u = Math.abs(x);
  return Math.min(join(join(trunk(x, y, z), leg(u, y, z), 0.022), arm(u, y, z), 0.028), head(x, y, z));
};

/** How much a point hangs on each bone. */
function weights(x: number, y: number, z: number): [BoneName, number][] {
  const u = Math.abs(x), s = x > 0 ? 'L' : 'R', out: [BoneName, number][] = [];
  const body = Math.min(trunk(x, y, z), y < 1 ? leg(u, y, z) : 1, y > 1.5 ? head(x, y, z) : 1), onArm = y > 1.6 ? 0 : smooth(-0.028, 0.028, body - arm(u, y, z));
  if (onArm > 0) {
    const w = ARM_WAY[0], past = (u - REST.foreL[0]) * (w.arm.x + w.fore.x) / 2 + (y - REST.foreL[1]) * (w.arm.y + w.fore.y) / 2, k = smooth(-0.04, 0.04, past);
    out.push([`arm${s}`, onArm * (1 - k)], [`fore${s}`, onArm * k]);
  }
  const rest = 1 - onArm;
  if (rest <= 0) return out;
  const up = smooth(1.0, 1.16, y), neck = smooth(1.525, 1.6, y), low = 1 - smooth(0.85, 0.97, y);
  out.push(['head', rest * neck], ['chest', rest * up * (1 - neck)], ['hips', rest * (1 - up) * (1 - low)]);
  if (low > 0) {
    const left = smooth(-0.015, 0.015, x), knee = 1 - smooth(0.465, 0.555, y), foot = 1 - smooth(0.075, 0.125, y);
    for (const [n, k] of [['L', left], ['R', 1 - left]] as const)
      out.push([`thigh${n}`, rest * low * k * (1 - knee)], [`shin${n}`, rest * low * k * knee * (1 - foot)], [`foot${n}`, rest * low * k * foot]);
  }
  return out;
}

/** The outside of all voxels whose middle `inside` accepts. Colours differ a little from voxel to voxel; `paint` tells which one each has, else they are grey. */
function cut(lo: P3, hi: P3, size: number, inside: (x: number, y: number, z: number) => boolean, differ = 0.1, paint?: (x: number, y: number, z: number) => number): THREE.BufferGeometry {
  const from = lo.map((v) => Math.floor(v / size)), n = hi.map((v, i) => Math.ceil(v / size) - from[i]), full = new Uint8Array(n[0] * n[1] * n[2]);
  const id = (i: number, j: number, k: number) => i + n[0] * (j + n[1] * k);
  for (let k = 0; k < n[2]; k++) for (let j = 0; j < n[1]; j++) for (let i = 0; i < n[0]; i++) full[id(i, j, k)] = Number(inside((from[0] + i + 0.5) * size, (from[1] + j + 0.5) * size, (from[2] + k + 0.5) * size));
  const pos: number[] = [], nor: number[] = [], col: number[] = [], ind: number[] = [], own = new THREE.Color(0xffffff);
  for (let k = 0; k < n[2]; k++) for (let j = 0; j < n[1]; j++) for (let i = 0; i < n[0]; i++) {
    if (!full[id(i, j, k)]) continue;
    const c = [i, j, k], shade = 1 - differ + 2 * differ * hash3(i, j, k, 5);
    if (paint) own.setHex(paint((from[0] + i + 0.5) * size, (from[1] + j + 0.5) * size, (from[2] + k + 0.5) * size));
    for (let a = 0; a < 3; a++) for (const s of [0, 1]) {
      const q = [...c];
      q[a] += s ? 1 : -1;
      if (q[a] >= 0 && q[a] < n[a] && full[id(q[0], q[1], q[2])]) continue;
      const v = pos.length / 3;
      for (const [e, f] of [[0, 0], [1, 0], [1, 1], [0, 1]]) {
        const p = [...c];
        p[a] += s;
        p[(a + 1) % 3] += e;
        p[(a + 2) % 3] += f;
        pos.push(...p.map((w, m) => (w + from[m]) * size));
        nor.push(...[0, 1, 2].map((m) => (m === a ? (s ? 1 : -1) : 0)));
        col.push(shade * own.r, shade * own.g, shade * own.b);
      }
      ind.push(...(s ? [v, v + 1, v + 2, v, v + 2, v + 3] : [v, v + 2, v + 1, v, v + 3, v + 2]));
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(ind);
  return g;
}

const once = <T>(make: () => T) => {
  let v: T | undefined;
  return () => (v ??= make());
};
/** The body, with its bones in the order of BONES. */
export const bodyGeometry = once(() => {
  const g = cut([-0.44, 0, -0.17], [0.44, 1.8, 0.2], VOXEL, (x, y, z) => all(x, y, z) < 0), p = g.getAttribute('position');
  const index = new Uint8Array(p.count * 4), weight = new Float32Array(p.count * 4);
  for (let i = 0; i < p.count; i++) {
    const w = weights(p.getX(i), p.getY(i), p.getZ(i)).filter(([, k]) => k > 0.001).sort((a, b) => b[1] - a[1]).slice(0, 4), sum = w.reduce((s, [, k]) => s + k, 0);
    w.forEach(([b, k], j) => {
      index[4 * i + j] = BONES.indexOf(b);
      weight[4 * i + j] = k / sum;
    });
  }
  g.setAttribute('skinIndex', new THREE.BufferAttribute(index, 4));
  g.setAttribute('skinWeight', new THREE.BufferAttribute(weight, 4));
  return g;
});

/** Warning tape around the body of an enemy: one yellow and one black stripe together, metres, and its colours. */
const TAPE = { stripe: 0.132, yellow: 0xffc800, black: 0x0d0d0f, cloth: 0x7c818a };
/** Where it is wrapped: from which height to which, on the trunk and head. */
const WRAPS = [[0.9, 1.0], [1.14, 1.36], [1.62, 1.72]];
/** The same on the limbs: how far from the joint, as shares of the bone. */
const LIMB_WRAPS = [['armL', 'foreL', 0.3, 0.75], ['armR', 'foreR', 0.3, 0.75], ['foreL', HAND_L, 0.25, 0.75], ['foreR', HAND_R, 0.25, 0.75], ['thighL', 'shinL', 0.42, 0.75], ['thighR', 'shinR', 0.42, 0.75], ['shinL', 'footL', 0.3, 0.62], ['shinR', 'footR', 0.3, 0.62]] as const;
/** The colour of a voxel of an enemy: the tape runs around in slanted stripes, a whole number of them, so that no seam shows. */
function taped(x: number, y: number, z: number): number {
  const stripes = (turn: number, up: number, girth: number) => {
    const u = (turn / (2 * Math.PI)) * Math.max(1, Math.round(girth / TAPE.stripe)) + up / TAPE.stripe;
    return u - Math.floor(u) < 0.5 ? TAPE.yellow : TAPE.black;
  };
  const p = new THREE.Vector3(x, y, z), arm = Math.abs(x) > 0.17 && y > 0.8 && y < 1.44;
  for (const [a, b, from, to] of LIMB_WRAPS) {
    if (Math.sign(x) !== Math.sign(REST[a][0]) || arm !== /arm|fore/.test(a)) continue;
    const o = at(a), way = (typeof b === 'string' ? at(b) : new THREE.Vector3(...b)).sub(o), long = way.length(), k = p.clone().sub(o).dot(way) / long ** 2;
    if (k < from || k > to) continue;
    const off = p.clone().sub(o).addScaledVector(way, -k);
    return stripes(Math.atan2(off.z, off.x), k * long, /thigh/.test(a) ? 0.52 : /shin/.test(a) ? 0.4 : 0.27);
  }
  if (!arm && WRAPS.some(([lo, hi]) => y > lo && y < hi)) return stripes(Math.atan2(z, x), y, y > 1.5 ? 0.53 : 0.92);
  return TAPE.cloth;
}
/** The same body with yellow and black tape around it, for enemies. */
export const tapedGeometry = once(() => {
  const body = bodyGeometry(), g = body.clone(), p = g.getAttribute('position'), n = g.getAttribute('normal'), c = g.getAttribute('color'), own = new THREE.Color(), v = VOXEL / 2;
  for (const k of ['position', 'normal', 'skinIndex', 'skinWeight']) g.setAttribute(k, body.getAttribute(k));
  for (let i = 0; i < p.count; i += 4) { // face by face: the middle of its voxel is right behind it
    const mid = [0, 1, 2].map((a) => (p.getComponent(i, a) + p.getComponent(i + 2, a)) / 2 - n.getComponent(i, a) * v);
    own.setHex(taped(mid[0], mid[1], mid[2]));
    for (let k = i; k < i + 4; k++) c.setXYZ(k, c.getX(k) * own.r, c.getY(k) * own.g, c.getZ(k) * own.b);
  }
  return g;
});

/** What the roles wear, fitted to the body: where the middle of a bone is 0, 0, 0. */
const worn = (bone: BoneName, lo: P3, hi: P3, inside: (x: number, y: number, z: number) => boolean) => once(() => cut(lo, hi, VOXEL, inside).translate(...(REST[bone].map((v) => -v) as P3)));
const SHELL = 0.034;
export const GEAR = {
  /** Heavy: a thick vest and a helmet. */
  vest: worn('chest', [-0.24, 1.1, -0.2], [0.24, 1.5, 0.2], (x, y, z) => {
    const d = trunk(x, y, z);
    if (d < 0 || y < 1.13 || y > 1.47) return false;
    if (y > 1.37) return Math.abs(x) > 0.055 && Math.abs(x) < 0.12 && d < 0.026; // straps
    return d < SHELL && Math.abs(x) < 0.165 + (y < 1.3 ? 0.05 : 0);
  }),
  helmet: worn('head', [-0.13, 1.6, -0.14], [0.13, 1.84, 0.14], (x, y, z) => {
    const d = ball(x, y, z, [0, 1.69, -0.004], [0.079, 0.098, 0.098]);
    return d > -0.004 && d < 0.026 && y > (z > 0.03 ? 1.735 : 1.665);
  }),
  /** Scout: goggles and a small backpack. */
  goggles: worn('head', [-0.12, 1.66, -0.13], [0.12, 1.75, 0.14], (x, y, z) => {
    const d = head(x, y, z);
    return d > -0.002 && y > 1.69 && y < (z > 0.03 ? 1.736 : 1.715) && d < (z > 0.03 ? 0.026 : 0.014);
  }),
  pack: worn('chest', [-0.15, 1.1, -0.27], [0.15, 1.46, 0], (x, y, z) => {
    if (trunk(x, y, z) < 0) return false;
    return Math.abs(x) < (y > 1.41 || z < -0.215 ? 0.09 : 0.125) && y > 1.12 && y < 1.44 && z < -0.08 && z > -0.24;
  }),
};

/** Weapons, from boxes: half width, bottom and top, back and front. The right hand holds them at 0, 0, 0; they point along +z. */
const weapon = (boxes: [w: number, y0: number, y1: number, z0: number, z1: number][]) => once(() => cut([-0.05, -0.2, -0.3], [0.05, 0.2, 0.7], 0.02, (x, y, z) => boxes.some(([w, a, b, c, d]) => Math.abs(x) < w && y > a && y < b && z > c && z < d)));
export const WEAPONS = [
  weapon([[0.03, 0, 0.08, -0.08, 0.26], [0.03, 0.02, 0.08, 0.26, 0.48], [0.012, 0.04, 0.06, 0.48, 0.64], [0.02, 0.02, 0.06, -0.18, -0.08], [0.02, -0.04, 0.08, -0.26, -0.18], [0.02, -0.12, 0, -0.02, 0.02], [0.02, 0.1, 0.14, 0.04, 0.16], [0.012, 0.08, 0.1, 0.06, 0.14]]),
  weapon([[0.02, 0.02, 0.08, -0.04, 0.2], [0.02, -0.1, 0.02, -0.04, 0.02], [0.012, -0.02, 0.02, 0.02, 0.06]]),
];
/** The flamethrower: finer voxels, each with a colour of its own. A shape gives the colour of a place, or 0 where it has nothing. */
const FINE = 0.008;
const PAINT = { black: 0x24262a, iron: 0x3a3c40, steel: 0x8f8c82, pale: 0xb9b19a, tan: 0xa98f5e, dark: 0x141518, red: 0x9a1f1c, deep: 0x4d1012, orange: 0xf0661a, hose: 0x2e3238, bright: 0xd4d0c4 };
export type Paint = (x: number, y: number, z: number) => number;
const AXIS = 0.05; // height of its barrel
export const between = (v: number, a: number, b: number) => v > a && v < b;
/** Worn metal: here and there the paint is gone. */
export const scuffed = (x: number, y: number, z: number, c: number, bare: number, much = 0.06) => (hash3(Math.floor(x / FINE), Math.floor(y / FINE), Math.floor(z / FINE), 9) < much ? bare : c);
/** Its two tanks hang below the barrel, their feet towards the trigger: middle of the cap, and which way they go down. */
const TANK = { caps: [[0, -0.05, 0.415], [0, -0.05, 0.255]] as P3[], way: [0, -0.86, -0.51] as const, long: 0.215, r: 0.05 };
function tank([, cy, cz]: P3): Paint {
  const [, wy, wz] = TANK.way;
  return (x, y, z) => {
    const along = (y - cy) * wy + (z - cz) * wz, across = (y - cy) * -wz + (z - cz) * wy, r = Math.hypot(x, across);
    if (along < 0 || along > TANK.long + 0.018) return 0;
    if (along > TANK.long) return r < 0.014 ? PAINT.iron : 0; // the valve at the foot
    if (along < 0.036) return r < TANK.r + (along < 0.014 ? -0.008 : 0.005) ? scuffed(x, y, z, PAINT.black, PAINT.steel) : 0;
    const strap = between(along, 0.076, 0.096) || between(along, 0.138, 0.158);
    if (r > TANK.r + (strap ? 0.004 : 0)) return 0;
    if (strap) return PAINT.black;
    if (x > 0.02 && between(along, 0.044, 0.07) && Math.abs(across) < 0.016) return PAINT.orange; // a warning
    return Math.floor((Math.atan2(across, x) / Math.PI + 1) * 15) % 5 ? scuffed(x, y, z, PAINT.steel, PAINT.pale, 0.12) : 0x5b5a54;
  };
}
const tanks = TANK.caps.map(tank);
/** A plate that stands across, to the left of the barrel: it keeps the heat off the hand behind it. Its outer corners are cut off. */
const SHIELD = { x0: 0.05, x1: 0.265, y0: -0.2, y1: 0.075, z: 0.36 };
/** The handle for the left hand: a bar goes out to the side and then down, behind the shield. */
export const SIDE_GRIP = { x: 0.185, z: 0.255, y: 0.03, low: -0.115 };
const shield: Paint = (x, y, z) => {
  const { x0, x1, y0, y1, z: at } = SHIELD, edge = Math.min(x1 - x, y - y0, y1 - y), corner = Math.min(x1 - x + y - y0, x1 - x + y1 - y);
  // two stays hold it to the bar of the handle
  if (between(x, 0.085, 0.105) && between(z, SIDE_GRIP.z, at) && between(y, 0.02, 0.04)) return PAINT.iron;
  if (x < x0 || edge < 0 || corner < 0.045) return 0;
  const front = between(z, at, at + 0.01), rim = edge < 0.012 || corner < 0.06;
  if (between(z, at - 0.01, at)) return rim ? PAINT.iron : scuffed(x, y, z, PAINT.black, PAINT.steel, 0.03);
  if (!front) return 0;
  if (rim) return PAINT.steel;
  const bolt = (Math.abs(x - 0.08) < 0.008 || Math.abs(x - 0.225) < 0.008) && (Math.abs(y - 0.04) < 0.008 || Math.abs(y + 0.155) < 0.008);
  if (bolt) return PAINT.bright;
  const stripe = y < -0.105 && y > -0.135; // black and orange, slanting
  return stripe ? (Math.floor((x + y + 1) / 0.022) % 2 ? PAINT.orange : PAINT.dark) : scuffed(x, y, z, PAINT.pale, PAINT.steel, 0.12);
};
const sideGrip: Paint = (x, y, z) => {
  const g = SIDE_GRIP, bar = Math.hypot(y - g.y, z - g.z), stick = Math.hypot(x - g.x, z - g.z);
  if (between(x, 0.03, g.x + 0.015) && bar < 0.015) return PAINT.iron;
  if (!between(y, g.low, g.y) || stick > (y < g.low + 0.012 ? 0.024 : 0.019)) return 0;
  return y < g.low + 0.012 || y > g.y - 0.025 ? PAINT.black : Math.floor(y / FINE) % 3 ? PAINT.tan : 0x7d6840;
};
/** Its hoses: from each tank up to the drum, on the left side. */
const HOSES = TANK.caps.map(([, y, z], i): [P3, P3][] => {
  const a: P3 = [0.015, y + 0.005, z - 0.005], b: P3 = [0.052, y + 0.03, z - 0.05], c: P3 = [0.056, 0.0, 0.2 - 0.05 * i], d: P3 = [0.05, AXIS + 0.012, 0.195 - 0.05 * i];
  return [[a, b], [b, c], [c, d]];
}).flat();
/** Openings in the drum around the fire: three rings of them, crossed by bars. */
const CAGE = { from: 0.112, ring: 0.04, to: 0.232 };
/** The barrel: two thin pipes, one above the other. The upper one ends in the nozzle, the lower one, which is a little longer, in the igniter. */
const PIPES = { low: -0.008, r: 0.0135, from: 0.34, cup: 0.745, tip: 0.83 };
const inWindow: (x: number, y: number, z: number) => boolean = (x, y, z) => between(z, CAGE.from, CAGE.to) && (z - CAGE.from) % CAGE.ring > 0.0099 && Math.abs(x) > 0.016 && Math.floor(y / FINE + 1e-6) % 2 !== 0;
const scuffedRed: Paint = (x, y, z) => scuffed(x, y, z, PAINT.red, PAINT.deep, 0.2);
/** The upper pipe in front of its collar, with the nozzle: a wide cup, open in front. */
const upperPipe: Paint = (x, y, z) => {
  const { r: thin, from, cup, tip } = PIPES, r = Math.hypot(x, y - AXIS);
  if (between(z, cup, tip) && r < 0.036) {
    if (r < 0.026 && z > cup + 0.02) return 0;
    return z > tip - 0.017 || z < cup + 0.012 ? PAINT.iron : scuffedRed(x, y, z);
  }
  if (z < from || z > cup || r > (z < from + 0.06 ? 0.026 : z > cup - 0.03 ? 0.019 : thin)) return 0;
  return z < from + 0.06 ? PAINT.black : scuffed(x, y, z, PAINT.iron, 0x55585e, 0.12);
};
const flamer: Paint = (x, y, z) => {
  const u = y - AXIS, r = Math.hypot(x, u), a = Math.atan2(u, x);
  const tube = (): number => {
    if (z > PIPES.from) {
      const { r: thin, from } = PIPES, v = Math.hypot(x, y - PIPES.low);
      if (upperPipe(x, y, z)) return 0; // a part of its own, as it gets hot
      const low = z < from + 0.06 ? 0.024 : z < 0.77 ? (z > 0.72 ? 0.0175 : thin) : z < 0.85 ? 0.0075 : z < 0.88 && Math.floor(z / FINE) % 3 ? 0.0125 : z < 0.88 ? 0.0075 : 0;
      if (v < low) return z > 0.77 ? PAINT.steel : z > 0.72 || z < from + 0.06 ? PAINT.iron : scuffed(x, y, z, PAINT.steel, 0x6d6b64, 0.12);
      // brackets hold them together
      if ((between(z, 0.7, 0.717) || between(z, 0.52, 0.537)) && Math.abs(x) < 0.0165 && between(y, PIPES.low - 0.018, AXIS + 0.018)) return Math.abs(x) > 0.007 ? 0xa8782c : 0;
      return 0;
    }
    if (between(z, 0.25, PIPES.from)) { // fins that give off the heat
      const rim = z < 0.262 || z > 0.328, gap = Math.floor((a / Math.PI + 1) * 9) % 2;
      return r < (rim ? 0.05 : gap ? 0.048 : 0.056) ? (rim ? PAINT.red : gap ? PAINT.deep : PAINT.red) : 0;
    }
    if (between(z, CAGE.from, CAGE.to)) return r < 0.048 && r > 0.034 && !inWindow(x, y, z) ? scuffed(x, y, z, PAINT.pale, PAINT.steel, 0.15) : 0;
    if (between(z, 0.104, 0.25)) return r < 0.052 ? PAINT.iron : 0;
    return 0;
  };
  const c = tube();
  if (c) return c;
  // the body with a dial, the sights, the grip and its guard
  const w = Math.abs(x);
  if (between(z, -0.09, 0.11) && w < 0.029 && y > (z < 0.02 ? 0 : -0.005) && y < Math.min(0.1, 0.13 + z * 0.75)) {
    const dial = Math.hypot(z - 0.005, y - 0.05);
    if (w > 0.02 && dial < 0.021) return dial < 0.008 ? PAINT.dark : PAINT.bright;
    if (w > 0.02 && z > 0.05 && z < 0.095 && Math.abs((y - 0.05) - (z - 0.07) * 1.4) < 0.012) return PAINT.red;
    return scuffed(x, y, z, PAINT.black, PAINT.iron);
  }
  if (between(z, 0.085, 0.135) && w < 0.021 && between(y, 0.095, 0.108)) return PAINT.steel;
  if (between(z, 0.1, 0.12) && between(y, 0.1, 0.15) && w < 0.016 && !(w < 0.006 && y > 0.115 && y < 0.14)) return PAINT.iron;
  if (between(y, -0.13, 0) && w < 0.02) {
    const back = z + 0.005 - y * 0.3; // it leans back
    if (between(back, -0.025, 0.022)) return w > 0.009 && between(back, -0.016, 0.013) && between(y, -0.115, -0.01) ? PAINT.tan : PAINT.black;
  }
  if (w < 0.008 && between(z, 0.015, 0.1) && between(y, -0.045, 0) && (y < -0.035 || z > 0.09)) return PAINT.black;
  if (w < 0.006 && between(z, 0.04, 0.05) && between(y, -0.03, 0)) return PAINT.steel;
  // the stock: a skeleton with a cheek rest
  if (w < 0.017 && between(z, -0.15, -0.09) && between(y, 0.015, 0.055)) return y > 0.04 ? PAINT.pale : PAINT.black;
  if (w < 0.019 && between(z, -0.29, -0.15)) {
    const low = 0.01 + (z + 0.15) * 0.85;
    if (y > 0.075 || y < Math.max(low, -0.1)) return 0;
    if (y > 0.04) return w > 0.009 || y > 0.065 ? PAINT.tan : PAINT.pale;
    if (between(z, -0.268, -0.185) && between(y, low + 0.028, 0.02)) return 0;
    return scuffed(x, y, z, PAINT.black, PAINT.iron);
  }
  // the lower pipe comes out of the body
  if (Math.hypot(x, y - PIPES.low) < PIPES.r && between(z, 0.1, PIPES.from + 0.01)) return PAINT.iron;
  for (const [p, q] of HOSES) if (limb(x, y, z, p, q, 0.0095, 0.0095) < 0) return PAINT.hose;
  return sideGrip(x, y, z) || shield(x, y, z) || tanks[1](x, y, z);
};
export const fine = (lo: P3, hi: P3, paint: Paint) => once(() => cut(lo, hi, FINE, (x, y, z) => paint(x, y, z) !== 0, 0.09, paint));
WEAPONS.push(fine([-0.07, -0.3, -0.3], [0.28, 0.17, 0.9], flamer));
export const pipeGeometry = fine([-0.045, 0, 0.33], [0.045, 0.1, 0.84], upperPipe);
/** What burns in the drum and glows in the nozzle. */
export const emberGeometry = once(() => cut([-0.04, 0, 0.1], [0.04, 0.1, 0.8], FINE, (x, y, z) => {
  const r = Math.hypot(x, y - AXIS);
  return (between(z, CAGE.from, CAGE.to) && r < 0.034) || (between(z, 0.766, 0.776) && r < 0.026);
}, 0.55));

/** Their magazines, where they sit in the weapon. That of the pistol is hidden in its grip; that of the flamethrower is its front tank. */
export const MAGAZINES = [weapon([[0.02, -0.14, 0, 0.1, 0.16]]), weapon([[0.02, -0.1, 0.02, -0.04, 0.02]]), fine([-0.07, -0.3, 0.18], [0.07, 0.01, 0.47], tanks[0])];
/** The flashlight under the barrel, its front at z = 0. */
export const lampGeometry = once(() => cut([-0.04, -0.04, -0.14], [0.04, 0.04, 0], 0.02, (x, y, z) => Math.hypot(x, y) < (z > -0.04 ? 0.036 : 0.026)));

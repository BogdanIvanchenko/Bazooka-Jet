import * as THREE from 'three';
import { hash3 } from './voxel';

/**
 * The shape of a character: a man of 1.78 m made of small voxels. He is described with soft round
 * shapes, cut into voxels once, and all characters share the result. The voxels hang on the bones
 * below, those at a joint on both of its sides, so the body stays in one piece when it bends.
 * He stands on y = 0 and looks along +z; his left side is +x.
 */
export const VOXEL = 0.022;

type P3 = [number, number, number];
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
const limb = (x: number, y: number, z: number, a: P3, b: P3, ra: number, rb: number) => {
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

/** The outside of all voxels whose middle `inside` accepts. Colours differ a little from voxel to voxel. */
function cut(lo: P3, hi: P3, size: number, inside: (x: number, y: number, z: number) => boolean, differ = 0.1): THREE.BufferGeometry {
  const from = lo.map((v) => Math.floor(v / size)), n = hi.map((v, i) => Math.ceil(v / size) - from[i]), full = new Uint8Array(n[0] * n[1] * n[2]);
  const id = (i: number, j: number, k: number) => i + n[0] * (j + n[1] * k);
  for (let k = 0; k < n[2]; k++) for (let j = 0; j < n[1]; j++) for (let i = 0; i < n[0]; i++) full[id(i, j, k)] = Number(inside((from[0] + i + 0.5) * size, (from[1] + j + 0.5) * size, (from[2] + k + 0.5) * size));
  const pos: number[] = [], nor: number[] = [], col: number[] = [], ind: number[] = [];
  for (let k = 0; k < n[2]; k++) for (let j = 0; j < n[1]; j++) for (let i = 0; i < n[0]; i++) {
    if (!full[id(i, j, k)]) continue;
    const c = [i, j, k], shade = 1 - differ + 2 * differ * hash3(i, j, k, 5);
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
        col.push(shade, shade, shade);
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
/** Their magazines, where they sit in the weapon. That of the pistol is hidden in its grip. */
export const MAGAZINES = [weapon([[0.02, -0.14, 0, 0.1, 0.16]]), weapon([[0.02, -0.1, 0.02, -0.04, 0.02]])];
/** The flashlight under the barrel, its front at z = 0. */
export const lampGeometry = once(() => cut([-0.04, -0.04, -0.14], [0.04, 0.04, 0], 0.02, (x, y, z) => Math.hypot(x, y) < (z > -0.04 ? 0.036 : 0.026)));

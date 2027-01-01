import * as THREE from 'three';
import { between, fine, scuffed, type Paint } from './body';

/**
 * Weapons to strike with: their models, and how the arms swing them. The models are fine voxels like arms.ts: the right hand holds
 * them at 0, 0, 0, they point along +z, and the edge of a blade is at -y.
 */
const C = { wood: 0xc08a4e, grain: 0x9d6c38, tape: 0x24262b, wrap: 0x34373d, steel: 0x8b9097, rust: 0x8a4f2c, dark: 0x17181b, blade: 0x9aa0a8, edge: 0xdfe4ea, black: 0x2c2f35, grip: 0x5b3b23, rivet: 0xc9ccd0 };

/** Left out where a blade is thin: it is one voxel thick. */
const thin = (x: number) => between(x, 0, 0.008);

/** A blade as long as a hand and a half, with teeth on its back, and a guard. */
const knife: Paint = (x, y, z) => {
  const w = Math.abs(x);
  if (between(z, -0.072, 0.052)) {
    const bulge = 0.0165 + 0.003 * Math.sin((z + 0.07) * 60);
    if (z < -0.06) return w < 0.012 && Math.abs(y) < 0.018 ? C.blade : 0;
    return w < 0.0125 && Math.abs(y) < bulge ? (Math.floor(z / 0.008) % 3 ? C.black : C.dark) : 0;
  }
  if (between(z, 0.052, 0.064)) return w < 0.0125 && Math.abs(y) < 0.036 ? C.blade : 0;
  if (!thin(x) || !between(z, 0.064, 0.262)) return 0;
  const k = Math.max(0, (z - 0.2) / 0.062), low = -0.02 + 0.032 * k * k, high = 0.018 - 0.004 * k;
  if (!between(y, low, high)) return 0;
  if (y > high - 0.008 && between(z, 0.085, 0.15) && Math.floor(z / 0.008) % 2) return 0; // the teeth
  return y < low + 0.009 ? C.edge : C.blade;
};

/** Turned from one piece: a knob, a taped handle, and it gets thicker to the end. */
const bat: Paint = (x, y, z) => {
  const r = Math.hypot(x, y), k = THREE.MathUtils.smoothstep(z, 0.12, 0.5);
  if (!between(z, -0.18, 0.68)) return 0;
  const wide = z < -0.16 ? 0.0235 : 0.0145 + 0.0205 * k - (z > 0.664 ? 0.008 : 0);
  if (r > wide) return 0;
  if (between(z, -0.16, 0.09)) return Math.floor((z + 0.3 * x) / 0.008) % 4 ? C.tape : C.wrap;
  if (between(z, 0.4, 0.408) || between(z, 0.424, 0.432)) return C.tape; // two rings
  return Math.floor((x * 1.6 + 0.004 * Math.sin(z * 17)) / 0.008) % 3 === 0 ? C.grain : C.wood;
};

/** A water pipe, one metre long: hollow, with a thread at both ends and some rust. */
const pipe: Paint = (x, y, z) => {
  const r = Math.hypot(x, y), end = Math.min(z + 0.2, 0.8 - z);
  if (end < 0 || r > 0.0205) return 0;
  if (end < 0.024 && r < 0.0125) return C.dark;
  if (end < 0.04) return Math.floor(z / 0.008) % 2 ? C.steel : 0x5f646b;
  return scuffed(x, y, z, scuffed(x + 1, y, Math.floor(z / 0.04), C.steel, 0x7d828a, 0.3), C.rust, 0.05 + 0.12 * Math.max(0, Math.sin(z * 11 + 1)));
};

/** A long blade that gets broader to its end, and a wooden handle with rivets. */
const machete: Paint = (x, y, z) => {
  const w = Math.abs(x);
  if (between(z, -0.085, 0.06)) {
    const low = z < -0.065 ? -0.03 : -0.019;
    if (w > 0.0125 || !between(y, low, 0.018)) return 0;
    return w > 0.008 && Math.abs(y) < 0.005 && [-0.05, -0.004, 0.04].some((at) => Math.abs(z - at) < 0.005) ? C.rivet : Math.floor((y + z * 0.1) / 0.008) % 3 ? C.grip : 0x492e1b;
  }
  if (!thin(x) || !between(z, 0.06, 0.54)) return 0;
  const k = (z - 0.06) / 0.48, round = Math.max(0, (z - 0.47) / 0.07), low = -0.024 - 0.022 * k + 0.012 * round * round, high = 0.02 + 0.006 * k - 0.055 * round * round;
  if (!between(y, low, high)) return 0;
  return y < low + 0.0125 ? C.edge : scuffed(x, y, z, 0x70767e, C.blade, 0.12);
};

export const MELEE_MODELS = [
  fine([-0.02, -0.045, -0.08], [0.02, 0.045, 0.27], knife),
  fine([-0.04, -0.04, -0.184], [0.04, 0.04, 0.688], bat),
  fine([-0.028, -0.028, -0.2], [0.028, 0.028, 0.8], pipe),
  fine([-0.02, -0.06, -0.09], [0.02, 0.04, 0.55], machete),
];

/** The share of a swing after which it hits. */
export const HIT = 0.5;

/** `at`: the right hand, seen from the chest joint. `dir`: where the weapon points, `edge`: where its edge does. `twist` and `lean` are those of the upper body. `off`: the left hand, if it is not on the weapon. */
export interface Stance { at: THREE.Vector3; turn: THREE.Quaternion; twist: number; lean: number; off: THREE.Vector3 }
type V = [number, number, number];
const vec = (v: V) => new THREE.Vector3(...v);
function stance(at: V, dir: V, edge: V, twist: number, lean: number, off: V = [0.24, 0.02, 0.24]): Stance {
  const z = vec(dir).normalize(), y = vec(edge).negate();
  y.addScaledVector(z, -y.dot(z)).normalize();
  return { at: vec(at), turn: new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(new THREE.Vector3().crossVectors(y, z), y, z)), twist, lean, off: vec(off) };
}
/** A swing: each stance with the share of the time at which it is reached. It begins and ends as the weapon is held. */
type Swing = [number, Stance][];
interface Moves { both: boolean; hold: Stance; swings: [Swing, Swing] }

/** Both hands: over the head and down, or from beside the right knee up. */
const long = stance([-0.13, 0.13, 0.3], [-0.2, 0.93, -0.12], [0, 0.1, 1], 0.3, 0.02);
const LONG: Moves = {
  both: true, hold: long, swings: [
    [
      [0.24, stance([-0.08, 0.6, 0.12], [-0.08, 0.75, -0.65], [0, 0.65, 0.75], 0.3, -0.08)],
      [0.36, stance([-0.05, 0.68, 0.03], [-0.03, 0.05, -1], [0, 1, 0.05], 0.3, -0.16)],
      [0.44, stance([-0.03, 0.62, 0.24], [0, 1, 0.1], [0, -0.1, 1], 0.12, 0.04)],
      [HIT, stance([0, 0.36, 0.44], [0.02, 0, 1], [0, -1, 0], 0, 0.2)],
      [0.6, stance([0.03, 0.02, 0.36], [0.1, -0.8, 0.6], [0, -0.6, -0.8], -0.12, 0.42)],
      [0.7, stance([0.03, 0, 0.35], [0.1, -0.83, 0.55], [0, -0.55, -0.83], -0.12, 0.4)],
    ],
    [
      [0.24, stance([-0.27, 0.05, 0.16], [-0.5, -0.45, -0.5], [0.1, -0.8, 0.5], 0.75, 0.22)],
      [0.36, stance([-0.3, 0.02, 0.05], [-0.35, -0.6, -0.72], [0, -0.75, 0.65], 0.9, 0.28)],
      [0.44, stance([-0.18, -0.04, 0.26], [-0.22, -0.95, 0.2], [0, 0.2, 1], 0.5, 0.24)],
      [HIT, stance([-0.02, 0.12, 0.44], [0, -0.05, 1], [0, 1, 0.05], 0, 0.1)],
      [0.6, stance([0.14, 0.52, 0.3], [0.3, 0.95, 0.1], [0.05, 0.1, -1], -0.5, -0.1)],
      [0.7, stance([0.16, 0.56, 0.24], [0.35, 0.9, -0.2], [0.05, -0.2, -1], -0.55, -0.12)],
    ],
  ],
};
/** One hand, sideways from the right to the left. */
const slash = (reach: number): Swing => [
  [0.24, stance([-0.4, 0.3, 0.12], [-0.7, 0.35, 0.2], [0.2, -0.2, 1], 0.5, 0.02, [0.2, 0.12, 0.3])],
  [0.36, stance([-0.45, 0.32, 0], [-0.85, 0.25, -0.4], [-0.4, 0, 0.9], 0.75, 0.02, [0.18, 0.16, 0.32])],
  [0.44, stance([-0.36, 0.3, 0.26], [-0.95, 0.12, 0.35], [0.35, 0, 0.95], 0.35, 0.08, [0.24, 0.06, 0.2])],
  [HIT, stance([-0.08, 0.28, 0.42 + reach], [0, 0, 1], [1, 0, 0], -0.1, 0.12, [0.28, 0, 0.05])],
  [0.6, stance([0.2, 0.22, 0.32], [0.95, -0.1, 0.3], [0.3, 0, -0.95], -0.55, 0.1, [0.3, -0.04, -0.06])],
  [0.7, stance([0.22, 0.2, 0.28], [0.95, -0.15, 0.1], [0.1, 0, -0.95], -0.6, 0.08, [0.3, -0.04, -0.06])],
];
const knifeHold = stance([-0.17, 0.12, 0.32], [0.25, 0.35, 1], [0.1, -1, 0.35], 0.2, 0.06, [0.19, 0.16, 0.3]);
const macheteHold = stance([-0.21, 0.07, 0.29], [0.12, 0.75, 0.62], [0, -0.62, 0.75], 0.18, 0.03);
export const MOVES: Moves[] = [
  {
    both: false, hold: knifeHold, swings: [
      [
        [0.32, stance([-0.27, 0.17, 0.05], [0.12, 0.05, 1], [0, -1, 0], 0.55, 0.02, [0.18, 0.2, 0.34])],
        [HIT, stance([-0.05, 0.32, 0.55], [0, 0, 1], [0, -1, 0], -0.4, 0.22, [0.28, 0, 0.04])],
        [0.62, stance([-0.05, 0.32, 0.55], [0, 0, 1], [0, -1, 0], -0.42, 0.23, [0.28, 0, 0.04])],
      ],
      slash(0.04),
    ],
  },
  LONG,
  LONG,
  {
    both: false, hold: macheteHold, swings: [
      [
        [0.24, stance([-0.28, 0.55, 0.12], [-0.2, 0.8, -0.35], [0, 0.35, 0.9], 0.35, -0.04, [0.18, 0.18, 0.32])],
        [0.36, stance([-0.27, 0.64, -0.02], [-0.15, 0.35, -0.9], [0, 0.9, 0.35], 0.5, -0.1, [0.16, 0.2, 0.34])],
        [0.44, stance([-0.2, 0.58, 0.24], [-0.05, 0.95, 0.25], [0, -0.25, 0.95], 0.2, 0.04, [0.22, 0.1, 0.24])],
        [HIT, stance([-0.08, 0.34, 0.46], [0.05, 0, 1], [0, -1, 0], -0.12, 0.2, [0.28, 0, 0.06])],
        [0.6, stance([0.08, 0, 0.33], [0.5, -0.7, 0.4], [0.2, -0.4, -0.7], -0.35, 0.36, [0.3, -0.04, -0.04])],
        [0.7, stance([0.09, -0.02, 0.31], [0.55, -0.7, 0.35], [0.2, -0.35, -0.7], -0.35, 0.34, [0.3, -0.04, -0.04])],
      ],
      slash(0.03),
    ],
  },
];

/** The stance at the share `t` of a swing. `kind`: 0 from above (a knife stabs), 1 from below (blades: sideways). */
export function swingAt(moves: Moves, kind: 0 | 1, t: number): Stance {
  const { hold } = moves, keys: Swing = [[0, hold], ...moves.swings[kind], [1, hold]], n = Math.max(1, keys.findIndex(([at]) => at >= t)), [t0, a] = keys[n - 1], [t1, b] = keys[n];
  let k = Math.min(1, Math.max(0, (t - t0) / (t1 - t0)));
  // the strike itself goes evenly, so that the weapon doesn't stop on its way
  if (t < 0.36 || t > 0.6) k = k * k * (3 - 2 * k);
  const mix = THREE.MathUtils.lerp;
  return { at: a.at.clone().lerp(b.at, k), turn: a.turn.clone().slerp(b.turn, k), twist: mix(a.twist, b.twist, k), lean: mix(a.lean, b.lean, k), off: a.off.clone().lerp(b.off, k) };
}

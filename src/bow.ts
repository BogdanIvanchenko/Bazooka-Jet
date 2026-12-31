import { between, fine, limb, scuffed, type P3, type Paint } from './body';

/**
 * Models of the compound bow, from fine voxels like arms.ts. The arrow lies along +z at x = 0, y = AXIS; z = 0 is where the
 * right hand is when the string is fully drawn. The left hand is at `grip`, the string at `rest`. +x is on the left.
 */
export const BOW = { axis: 0.05, grip: 0.6, rest: 0.43, cam: 0.4, camZ: 0.467, arrow: 0.72 };
const C = { black: 0x34373d, metal: 0x565a62, worn: 0x7f838a, dark: 0x17181b, rubber: 0x26272b, steel: 0xb4b6b8, cable: 0x8c7a45, glow: 0x7cff5a };

const riser: Paint = (x, y, z) => {
  const v = y - BOW.axis, u = Math.abs(v), w = Math.abs(x), at = BOW.grip + 0.05 * (u / 0.27) ** 2, off = z - at;
  // the cables, on the right so that they don't touch the arrow
  if (between(x, -0.024, -0.016) && between(z, 0.496, 0.504) && u < BOW.cam - 0.02) return Math.floor(y / 0.008) % 6 ? C.cable : C.dark;
  // a sight on the left: a ring with a bright pin
  if (between(z, at + 0.03, at + 0.046) && between(v, 0.03, 0.12)) {
    const r = Math.hypot(x, v - 0.085);
    if (between(r, 0.02, 0.03)) return C.dark;
    if (r < 0.007) return C.glow;
  }
  if (between(v, 0.108, 0.124) && w < 0.008 && between(off, 0, 0.046)) return C.metal;
  // where the arrow lies the riser gives way to the right
  if (between(v, -0.012, 0.105)) return between(x, -0.034, -0.012) && Math.abs(off) < 0.02 ? C.black : v < -0.004 && between(x, -0.03, 0.012) && Math.abs(off) < 0.014 ? C.metal : 0;
  if (between(v, -0.125, -0.012)) return w < 0.018 && Math.abs(off + 0.006) < 0.024 ? (off < -0.014 || w > 0.008 ? C.rubber : C.black) : 0; // the grip
  if (u > 0.285) return 0;
  // openings make it light
  const hole = Math.floor((u - 0.13) / 0.008) % 7;
  if (w < 0.016 && Math.abs(off) < 0.026) return Math.abs(off) < 0.012 && hole > 1 && hole < 5 && u < 0.24 ? 0 : scuffed(x, y, z, u > 0.24 ? C.metal : C.black, C.worn, 0.05);
  return 0;
};
export const bowGeometry = fine([-0.05, -0.4, 0.48], [0.05, 0.5, 0.72], riser);

/** The limbs, split in two each; they have the colour that is set. */
const LIMB: [P3, P3] = [[0, 0.262, 0.652], [0, BOW.cam + 0.006, BOW.camZ]];
export const limbGeometry = fine([-0.03, -0.38, 0.44], [0.03, 0.48, 0.68], (x, y, z) => {
  const w = Math.abs(x);
  return between(w, 0.008, 0.024) && limb(0, Math.abs(y - BOW.axis), z, ...LIMB, 0.0125, 0.0085) < 0 ? 0xffffff : 0;
});

/** One of the wheels at the ends, around its axle. */
export const camGeometry = fine([-0.02, -0.06, -0.06], [0.02, 0.06, 0.06], (x, y, z) => {
  const r = Math.hypot(y * 0.9, z), a = Math.atan2(y, z);
  if (Math.abs(x) > 0.008) return Math.abs(x) < 0.016 && r < 0.0095 ? C.steel : 0;
  if (r > 0.04) return 0;
  return r > 0.028 ? C.metal : r < 0.012 || Math.abs(Math.sin(a * 1.5)) < 0.42 ? C.worn : 0;
});

/** Ordinary arrows and explosive ones: the point is at z = 0, they go back along −z. */
const arrow = (bomb: boolean) => (x: number, y: number, z: number): number => {
  const r = Math.hypot(x, y), back = -z;
  if (back < 0 || back > BOW.arrow) return 0;
  if (bomb && back < 0.15) {
    if (back < 0.016) return r < 0.0095 ? C.steel : 0;
    if (r > (back < 0.03 || back > 0.138 ? 0.0145 : 0.0205)) return 0;
    if (between(back, 0.055, 0.079)) return 0xf0c020;
    return back < 0.03 || back > 0.138 ? C.dark : back > 0.11 ? C.metal : 0xc42a1c;
  }
  if (!bomb && back < 0.045) return (Math.abs(x) < 0.008 && Math.abs(y) < 0.004 + back * 0.55) || (Math.abs(y) < 0.008 && Math.abs(x) < 0.004 + back * 0.55) ? C.steel : 0; // a broad head with four blades
  if (r < 0.0085) return back > BOW.arrow - 0.018 ? (bomb ? 0xf0c020 : 0x7cff5a) : back < 0.06 ? C.metal : between(back, 0.59, 0.61) ? 0xe8e8e8 : 0x2c2e33;
  if (between(back, 0.61, 0.695)) { // three vanes
    const high = Math.min(0.027, 0.008 + (back - 0.61) * 0.6);
    if (Math.abs(x) < 0.008 && between(y, 0, high)) return bomb ? 0xf0c020 : 0x7cff5a;
    if (Math.abs(x) < high && Math.abs(y + Math.abs(x) * 0.55) < 0.0075) return bomb ? 0xc42a1c : 0xe8e8e8;
  }
  return 0;
};
const box: [P3, P3] = [[-0.03, -0.03, -0.73], [0.03, 0.03, 0.01]];
export const ARROWS = [fine(...box, arrow(false)), fine(...box, arrow(true))];

/** The quiver at the right hip, its opening at 0, 0, 0; it hangs down along −y. */
export const quiverGeometry = fine([-0.05, -0.4, -0.05], [0.05, 0.22, 0.05], (x, y, z) => {
  const r = Math.hypot(x, z);
  if (y < 0) return y > -0.38 && r < 0.042 && (r > 0.03 || y < -0.04) ? (between(y, -0.05, -0.03) || between(y, -0.33, -0.31) ? C.metal : C.black) : 0;
  for (const [ax, az, low, c] of [[-0.012, 0.012, 0, 0x7cff5a], [0.016, 0.008, 0.02, 0xe8e8e8], [0, -0.018, -0.015, 0xf0c020]] as const) {
    const q = Math.hypot(x - ax, z - az), top = 0.17 + low;
    if (y < top && q < 0.0075) return 0x2c2e33;
    if (between(y, top - 0.09, top - 0.015) && ((Math.abs(x - ax) < 0.005 && Math.abs(z - az) < 0.018) || (Math.abs(z - az) < 0.005 && Math.abs(x - ax) < 0.018))) return c;
  }
  return 0;
});

import { between, fine, scuffed, type Paint } from './body';

/**
 * The SPAS-12 shotgun, from fine voxels like arms.ts: its stock is folded over the top, the magazine is the tube below the barrel.
 * The fore-end is a part of its own, as it is pulled back after each shot. The right hand is at 0, 0, 0, the left side at +x.
 */
const C = { black: 0x3a3d42, poly: 0x3d4046, rib: 0x202125, grey: 0x6f6b61, worn: 0x918c80, dark: 0x17181b, steel: 0xa3a5a6, bronze: 0x7d705c, shell: 0xb5301f, brass: 0xd6a544 };
const AXIS = 0.05, MAG = 0.012;
/** `travel`: how far the fore-end goes back; `port`: where the shells go in, from below. */
export const SPAS = { travel: 0.075, port: [0, -0.01, 0.17] as const, tip: 0.745 };
const grey: Paint = (x, y, z) => scuffed(x, y, z, C.grey, C.worn, 0.03);

/** Its stock lies on the gun: up from the pin at the back, then level with four holes, and the hook for the arm in front. */
const stock: Paint = (x, y, z) => {
  const w = Math.abs(x);
  if (Math.hypot(y - 0.05, z + 0.026) < 0.0125 && w < 0.024) return C.steel; // the pin
  if (between(z, 0.29, 0.392) && w < 0.024 && between(y, 0.08, 0.116)) {
    if (w < 0.016 && y < 0.1 && z < 0.376) return 0; // bent from sheet metal: hollow below
    return w > 0.016 && between(z, 0.296, 0.304) && (between(y, 0.088, 0.096) || between(y, 0.104, 0.112)) ? C.steel : scuffed(x, y, z, C.bronze, C.worn, 0.08);
  }
  if (!between(z, -0.036, 0.29) || !between(w, 0.008, 0.024)) return 0;
  const k = Math.min(1, (z + 0.036) / 0.18), mid = 0.052 + 0.044 * k, high = 0.0205;
  if (Math.abs(y - mid) > high) return 0;
  for (const at of [0.164, 0.196, 0.228, 0.26]) if (Math.hypot(z - at, y - mid) < 0.0115) return 0;
  return z < 0.12 && z > 0 && Math.abs(y - mid) < 0.005 ? C.dark : C.grey;
};
const gun: Paint = (x, y, z) => {
  const w = Math.abs(x), r = Math.hypot(x, y - AXIS), m = Math.hypot(x, y - MAG);
  if (w < 0.008 && between(z, 0.66, 0.69) && between(y, 0.055, 0.1 - Math.max(0, 0.672 - z))) return grey(x, y, z); // front sight
  if (between(z, 0.57, SPAS.tip)) {
    if (r < (z > 0.7 ? 0.0165 : 0.0125)) return r < 0.007 && z > 0.73 ? C.dark : z > 0.7 && Math.floor(z / 0.008) % 2 ? C.black : grey(x, y, z);
    if (z < 0.735 && m < (z < 0.62 ? 0.0165 : 0.0135)) return z < 0.62 && Math.floor(z / 0.008) % 2 ? C.dark : grey(x, y, z);
  }
  // the heat shield with its long slots
  if (between(z, 0.227, 0.575) && w < 0.024 && between(y, 0.03, 0.074)) {
    if (w > 0.016 && y > 0.066) return 0;
    if (w > 0.016 && between(y, 0.048, 0.056) && Math.floor((z - 0.227) / 0.008) % 6 > 1) return C.dark;
    if (w < 0.008 && y > 0.066 && Math.floor((z - 0.227) / 0.008) % 6 > 1) return C.dark;
    return grey(x, y, z);
  }
  // below it one sees the shells
  if (between(z, 0.227, 0.32) && w < 0.016 && between(y, -0.012, 0.032)) return w > 0.008 && between(z, 0.243, 0.312) && Math.floor(y / 0.008) % 3 === 0 ? (Math.floor(z / 0.008) % 5 ? C.shell : C.brass) : grey(x, y, z);
  if (between(z, 0.31, 0.57) && (m < 0.0125 || r < 0.0125)) return C.black;
  // the receiver
  if (between(z, -0.045, 0.227) && w < 0.016 && between(y, -0.006, Math.min(0.074, 0.05 + (z + 0.045) * 0.25))) {
    if (x < -0.008 && between(z, 0.125, 0.205) && between(y, 0.044, 0.064)) return between(z, 0.17, 0.186) ? C.dark : C.steel; // where the cases come out
    if (between(z, 0.13, 0.215) && y < 0.002 && w < 0.008) return C.dark; // where the shells go in
    if (w > 0.008 && between(y, 0.002, 0.01) && (between(z, 0.04, 0.048) || between(z, 0.096, 0.104))) return C.steel; // screws
    return scuffed(x, y, z, C.black, 0x5c6066, 0.05);
  }
  if (between(w, 0.014, 0.024) && between(z, 0.03, 0.17) && between(y, 0.008, 0.024)) return Math.floor(y / 0.008) % 2 ? C.black : C.dark; // rail
  if (between(x, -0.045, -0.014) && between(z, 0.176, 0.19) && between(y, 0.048, 0.064)) return C.steel; // handle of the bolt
  const s = stock(x, y, z);
  if (s) return s;
  // trigger in its guard
  if (w < 0.008 && between(z, 0.016, 0.1) && between(y, -0.048, 0) && (y < -0.04 || z > 0.092)) return grey(x, y, z);
  if (w < 0.008 && between(z, 0.034, 0.042) && between(y, -0.032, 0)) return C.steel;
  // the grip
  if (w > 0.018 || !between(y, -0.13, 0) || !between(z + 0.004 - y * 0.42, -0.03, 0.022 + (y < -0.115 ? 0.008 : 0))) return 0;
  return w > 0.008 && between(y, -0.11, -0.03) && Math.floor(y / 0.008) % 3 === 0 ? C.rib : C.poly;
};
export const spasGeometry = fine([-0.05, -0.14, -0.1], [0.03, 0.13, 0.76], gun);

/** The fore-end: ribbed, deeper in front, with a lip at the back. */
export const foreEndGeometry = fine([-0.04, -0.05, 0.3], [0.04, 0.06, 0.6], (x, y, z) => {
  const w = Math.abs(x), low = z < 0.322 ? -0.03 : z > 0.47 ? -0.03 + Math.max(0, z - 0.55) * 0.3 : -0.022;
  if (!between(z, 0.306, 0.586) || w > 0.03 || !between(y, low, 0.046) || (w > 0.022 && (y < low + 0.008 || y > 0.038))) return 0;
  if (w < 0.016 && y > 0.03) return 0; // the shield is there
  return w > 0.016 && between(z, 0.335, 0.48) && y < 0.036 && Math.floor(z / 0.008) % 3 === 0 ? C.rib : C.poly;
});

/** A shell, as it is in the hand: along z. */
export const shellGeometry = fine([-0.02, -0.02, -0.04], [0.02, 0.02, 0.04], (x, y, z) => (Math.hypot(x, y) < 0.0125 && Math.abs(z) < 0.034 ? (z < -0.016 ? C.brass : C.shell) : 0));

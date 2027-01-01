import { between, fine, limb, scuffed, type P3, type Paint } from './body';
import { bowGeometry } from './bow';
import { bottleGeometry, canGeometry, nadeGeometry } from './firebomb';
import { MELEE_MODELS } from './melee';
import { spasGeometry } from './spas';

/**
 * Models of the machine gun and the three newer rifles, from fine voxels, each with a colour of its own. The right hand holds
 * them at 0, 0, 0; they point along +z, and their left side is at +x. A shape gives the colour of a place, or 0 where it has nothing.
 */
const C = { black: 0x3b3e44, poly: 0x484c53, metal: 0x5b5f67, worn: 0x80848b, steel: 0xa3a5a6, dark: 0x1b1c20, wood: 0xa06c3a, grain: 0x7f522b, olive: 0x7b8354, shade: 0x626943, brass: 0xd6a544, copper: 0xb8743a, smoke: 0x857f5c, glass: 0x4d87a8 };
const AXIS = 0.05; // height of the barrels
const tube = (x: number, y: number, r: number, at = AXIS) => Math.hypot(x, y - at) < r;
const metal: Paint = (x, y, z) => scuffed(x, y, z, C.metal, C.worn, 0.08);
/** Grips lean back, triggers sit in a guard. */
const grip = (x: number, y: number, z: number, low: number, c: number, c2: number) => {
  if (Math.abs(x) > 0.016 || !between(y, low, 0) || !between(z + 0.004 - y * 0.3, -0.025, 0.02)) return 0;
  return Math.abs(x) > 0.008 && between(y, low + 0.016, -0.016) && Math.floor(y / 0.008) % 2 ? c2 : c;
};
const trigger = (x: number, y: number, z: number, front: number) => {
  if (Math.abs(x) > 0.008) return 0;
  if (between(z, 0.015, front) && between(y, -0.048, 0) && (y < -0.04 || z > front - 0.008)) return C.black;
  return between(z, 0.032, 0.04) && between(y, -0.032, 0) ? C.steel : 0;
};
/** The butt from `from` back to `to`: `top` and the lower edge there and at its end. */
const butt = (z: number, y: number, from: number, to: number, top: number, low0: number, low1: number) => {
  const k = (from - z) / (from - to);
  return k > 0 && k < 1 && y < top && y > low0 + (low1 - low0) * k;
};

// ---------- AK-74M: all black, a curved magazine, the gas tube over the barrel, a big muzzle brake ----------
const akMag: Paint = (x, y, z) => {
  const at = 0.128 + 1.7 * y * y, along = z - at;
  if (Math.abs(x) > 0.016 || !between(y, -0.2 - along * 0.4, 0.004) || Math.abs(along) > 0.031) return 0;
  if (y < -0.186 - along * 0.4) return C.black;
  return Math.abs(x) > 0.008 && Math.abs(along) < 0.02 && Math.floor((y + along * 0.4) / 0.008) % 3 === 0 ? C.dark : 0x4d4743;
};
const ak: Paint = (x, y, z) => {
  const w = Math.abs(x);
  if (z > 0.572) return between(z, 0.572, 0.66) && tube(x, y, z < 0.584 ? 0.013 : 0.0175) ? (between(z, 0.612, 0.636) && w > 0.008 ? C.dark : metal(x, y, z)) : 0;
  if (between(z, 0.505, 0.535)) { // front sight with its ears
    if (w < 0.008 && between(y, 0.03, 0.122)) return C.black;
    if (w < 0.016 && between(y, 0.09, 0.13) && w > 0.008) return C.black;
  }
  if (between(z, 0.385, 0.415) && w < 0.016 && between(y, 0.034, 0.1)) return C.black; // gas block
  if (between(z, 0.38, 0.572) && tube(x, y, 0.0115)) return metal(x, y, z);
  if (between(z, 0.195, 0.385)) {
    const clamp = z < 0.21 || z > 0.37;
    if (w < (clamp ? 0.016 : 0.024) && between(y, 0.015, 0.066) && !(w > 0.016 && (y < 0.023 || y > 0.058))) return clamp ? C.metal : between(y, 0.032, 0.048) && w > 0.016 ? C.dark : C.poly;
    if (tube(x, y, 0.0175, 0.082)) return clamp ? C.metal : Math.floor(z / 0.008) % 3 ? C.poly : C.dark;
  }
  if (between(z, 0.165, 0.2) && w < 0.016 && between(y, 0.06, 0.112)) return y > 0.1 && w < 0.008 ? 0 : C.black; // rear sight
  if (between(z, -0.09, 0.195)) {
    if (w < 0.016 && between(y, 0, 0.075)) {
      if (x < -0.008 && between(z, 0.03, 0.105) && y > 0.055) return C.steel; // the bolt, on the right
      if (w > 0.008 && between(y, 0.02, 0.028) && (between(z, 0.06, 0.068) || between(z, 0.165, 0.173) || between(z, -0.06, -0.052))) return C.worn; // rivets
      return metal(x, y, z);
    }
    if (between(z, -0.09, 0.165) && y > 0.07 && y < 0.1 && w < (y > 0.09 ? 0.008 : 0.016)) return Math.floor((z + 0.09) / 0.008) % 4 === 3 ? C.black : metal(x, y, z); // ribbed cover
    if (between(x, -0.024, -0.016) && between(z, -0.035, 0.05) && between(y, 0.036 + z * 0.2, 0.05 + z * 0.2)) return C.worn; // safety lever
    if (between(x, -0.045, -0.016) && between(z, 0.095, 0.111) && between(y, 0.06, 0.076)) return C.steel; // handle of the bolt
  }
  if (w < 0.016 && butt(z, y, -0.09, -0.3, 0.07, 0.008, -0.075)) {
    if (z < -0.288) return C.dark;
    return w > 0.008 && butt(z, y, -0.13, -0.27, 0.046, 0.026, -0.03) ? C.black : C.poly;
  }
  return grip(x, y, z, -0.115, C.poly, C.black) || trigger(x, y, z, 0.092);
};

// ---------- AR-15: carry handle, round handguard, triangular front sight, a stock on a tube ----------
const arMag: Paint = (x, y, z) => {
  const along = z - (0.104 + 0.95 * y * y);
  if (Math.abs(x) > 0.016 || !between(y, -0.175 - along * 0.25, 0) || Math.abs(along) > 0.029) return 0;
  if (y < -0.162 - along * 0.25) return C.black;
  return Math.abs(x) > 0.008 && (between(along, -0.008, 0) || between(along, 0.012, 0.02)) ? 0x606369 : scuffed(x, y, z, 0x7d8086, C.steel, 0.06);
};
const ar: Paint = (x, y, z) => {
  const w = Math.abs(x);
  if (z > 0.575) return between(z, 0.575, 0.635) && tube(x, y, 0.0145) ? (between(z, 0.592, 0.624) && Math.floor(z / 0.008) % 4 && w > 0.008 ? C.dark : C.metal) : 0; // flash hider
  if (between(z, 0.42, 0.485) && w < 0.008) { // the sight stands on the barrel like an A
    const lean = (y - AXIS) * 0.33;
    if (between(y, AXIS, 0.125) && between(z, 0.428 + lean, 0.476 - lean * 0.6)) return between(y, 0.07, 0.092) && between(z, 0.442 + lean, 0.462 - lean * 0.6) ? 0 : C.black;
  }
  if (between(z, 0.43, 0.476) && tube(x, y, 0.0145)) return C.black;
  if (between(z, 0.41, 0.575) && tube(x, y, 0.0105)) return metal(x, y, z);
  if (between(z, 0.195, 0.415)) {
    const ring = z < 0.212 || z > 0.4;
    if (!tube(x, y, ring ? 0.034 : Math.floor(z / 0.008) % 3 ? 0.0325 : 0.0265)) return 0;
    return ring ? C.metal : Math.floor(z / 0.008) % 3 ? C.poly : C.black;
  }
  if (between(z, -0.07, 0.195) && w < 0.016) {
    if (between(y, 0.032, 0.088)) {
      if (x < -0.008 && between(z, 0.045, 0.108) && between(y, 0.046, 0.07)) return C.steel; // where the cases come out
      return y < 0.04 ? C.dark : C.black;
    }
    if (between(y, 0, 0.033) && z < 0.145) return metal(x, y, z);
    if (between(z, 0.066, 0.145) && between(y, -0.036, 0.001)) return metal(x, y, z); // the well of the magazine
    if (between(z, -0.05, 0.135) && between(y, 0.087, 0.142)) { // carry handle, with the rear sight at its end
      if (y > 0.12 && (w > 0.008 || y < 0.134 || z < -0.02)) return z < -0.015 ? C.metal : C.black;
      return z < -0.022 || z > 0.1 + (0.12 - y) * 0.6 ? C.black : 0;
    }
  }
  if (between(x, -0.032, -0.015) && between(z, -0.012, 0.012) && between(y, 0.056, 0.074)) return C.metal; // pushes the bolt shut
  if (w < 0.024 && between(z, -0.086, -0.066) && between(y, 0.08, 0.092)) return C.metal; // charging handle
  if (w < 0.016 && butt(z, y, -0.15, -0.29, 0.082, 0.026, -0.07)) {
    if (z < -0.278) return C.dark;
    return w > 0.008 && butt(z, y, -0.175, -0.265, 0.03, 0.014, -0.028) ? C.dark : C.poly;
  }
  if (between(z, -0.2, -0.07) && tube(x, y, 0.0165, 0.058)) return Math.floor(z / 0.008) % 3 ? C.metal : C.dark;
  return grip(x, y, z, -0.112, C.poly, C.black) || trigger(x, y, z, 0.07);
};

// ---------- AUG A4: the magazine is behind the grip, a green body, a rail with a short scope, a folding front grip, a long flash suppressor ----------
/** Its flash suppressor: where it starts and ends. */
const HIDER = [0.355, 0.48];
const augMag: Paint = (x, y, z) => {
  const along = z - (-0.185 + 1.2 * y * y);
  if (Math.abs(x) > 0.016 || !between(y, -0.17 - along * 0.3, 0.004) || Math.abs(along) > 0.031) return 0;
  if (y < -0.155 - along * 0.3) return C.black;
  // one sees the cartridges through it
  return Math.abs(x) > 0.008 && Math.abs(along) < 0.018 && Math.floor((y + along * 0.3) / 0.008) % 2 ? C.copper : C.smoke;
};
const aug: Paint = (x, y, z) => {
  const w = Math.abs(x);
  if (between(z, HIDER[0], HIDER[1])) {
    const r = Math.hypot(x, y - AXIS), collar = z < HIDER[0] + 0.02;
    if (r > (collar ? 0.0265 : 0.0245)) return 0;
    if (collar) return C.metal;
    if (r < 0.0125) return z < HIDER[1] - 0.03 ? C.dark : 0; // open in front
    // long slots between its prongs
    const slot = Math.min(w, Math.abs(y - AXIS)) < 0.006;
    return slot && z < HIDER[1] - 0.012 ? (r > 0.0185 ? 0 : C.dark) : scuffed(x, y, z, C.metal, C.worn, 0.08);
  }
  if (between(z, 0.17, HIDER[0]) && tube(x, y, 0.0125)) return metal(x, y, z);
  if (between(z, 0.17, 0.235) && Math.hypot(x + 0.02, y - AXIS) < 0.0125) return C.black; // gas cylinder, on the right
  // the front grip, on a collar around the barrel
  if (between(z, 0.182, 0.212) && w < 0.016 && between(y, 0.012, 0.072)) return C.black;
  if (Math.hypot(x, z - 0.197) < 0.0185 && between(y, -0.098, 0.014)) return y < -0.09 ? C.black : Math.floor(y / 0.008) % 3 ? C.olive : C.shade;
  // rail and scope
  if (between(z, -0.11, 0.17) && w < 0.016 && between(y, 0.09, 0.116)) return y > 0.107 && Math.floor(z / 0.008) % 2 ? 0 : C.black;
  for (const at of [-0.03, 0.062]) if (between(z, at - 0.01, at + 0.01) && w < 0.016 && between(y, 0.112, 0.14)) return C.metal;
  if (between(z, -0.075, 0.105)) {
    const end = z < -0.045 || z > 0.075, r = Math.hypot(x, y - 0.151);
    if (r < (end ? 0.0225 : 0.0165)) return r < 0.0155 && (z < -0.067 || z > 0.097) ? C.glass : C.black;
    if (w < 0.008 && between(z, 0.008, 0.024) && between(y, 0.16, 0.176)) return C.metal; // its dial
  }
  if (between(x, 0.015, 0.04) && between(z, 0.118, 0.134) && between(y, 0.06, 0.076)) return C.steel; // charging handle, on the left
  if (between(z, 0.07, 0.172) && w < 0.024 && between(y, 0.026, 0.092)) return w > 0.016 && between(y, 0.052, 0.068) ? C.dark : C.black;
  // the body in one piece, from the front to the butt
  const low = z > -0.1 ? 0 : z > -0.24 ? -0.014 : -0.014 + (z + 0.24) * 0.75, top = z > -0.12 ? 0.092 : 0.1;
  if (between(z, -0.35, 0.072) && w < 0.024 && between(y, low, top)) {
    if (w > 0.016 && (y > top - 0.008 || y < low + 0.008)) return 0; // rounded
    if (z < -0.338) return C.dark;
    if (x < -0.016 && between(z, -0.19, -0.12) && between(y, 0.048, 0.076)) return C.dark; // where the cases come out
    if (w > 0.016 && between(z, -0.155, -0.147)) return C.shade;
    return scuffed(x, y, z, C.olive, C.shade, 0.07);
  }
  if (w < 0.008 && between(z, 0.03, 0.038) && between(y, -0.03, 0)) return C.steel;
  // the guard goes around the whole hand
  if (w < 0.016 && between(y, -0.12, 0.03) && ((between(z, 0.076, 0.092) && y > -0.112) || (between(y, -0.12, -0.104) && between(z, -0.03, 0.084)))) return C.olive;
  return grip(x, y, z, -0.112, C.olive, C.shade);
};

// ---------- PKM: a wooden stock with an opening, the box with the belt below, the gas tube under a long barrel, a bipod ----------
const pkmBox: Paint = (x, y, z) => {
  const w = Math.abs(x);
  // the belt comes up on the right
  if (between(x, -0.05, -0.022) && between(z, 0.076, 0.14) && between(y, -0.02, 0.07) && x > -0.05 + Math.max(0, y - 0.05)) return Math.floor(y / 0.008) % 2 ? (z > 0.12 ? C.copper : C.brass) : C.dark;
  if (w > 0.048 || !between(z, 0.03, 0.2) || !between(y, -0.15, -0.012)) return 0;
  const side = w > 0.04, end = z < 0.038 || z > 0.192;
  if (side && end) return 0;
  if (y > -0.036) return y < -0.028 ? C.dark : C.shade; // lid
  if (x > 0.04 && between(z, 0.105, 0.125) && y > -0.07) return C.metal; // its latch
  return (side || end) && (between(y, -0.076, -0.068) || between(y, -0.116, -0.108)) ? C.shade : scuffed(x, y, z, C.olive, C.shade, 0.07);
};
/** The pin that the legs hang on. */
export const BIPOD = { y: 0.018, z: 0.56 };
const pkm: Paint = (x, y, z) => {
  const w = Math.abs(x);
  if (z > 0.745) return z < 0.825 && tube(x, y, z < 0.757 ? 0.0145 : 0.0125 + (z - 0.757) * 0.09) ? (between(z, 0.765, 0.808) && Math.min(w, Math.abs(y - AXIS)) < 0.006 ? C.dark : C.metal) : 0; // flash hider, wider in front
  if (between(z, 0.695, 0.72)) { // front sight
    if (w < 0.008 && between(y, 0.04, 0.128)) return C.black;
    if (w < 0.024 && w > 0.008 && between(y, 0.1, 0.136) && z < 0.712) return C.black;
  }
  if (between(z, 0.2, 0.745) && tube(x, y, z < 0.36 ? 0.0175 : 0.0125)) return z < 0.36 && Math.floor(z / 0.008) % 3 === 0 ? C.dark : metal(x, y, z);
  if (between(z, 0.535, 0.585) && w < 0.016 && between(y, 0.004, 0.066)) return C.black;
  if (between(z, 0.2, 0.54) && tube(x, y, 0.0125, BIPOD.y)) return metal(x, y, z);
  // carry handle: a bar of wood beside the barrel
  if (between(z, 0.262, 0.278) && between(x, -0.008, 0.024) && between(y, 0.06, 0.124)) return C.metal;
  if (between(z, 0.215, 0.33) && Math.hypot(x - 0.016, y - 0.124) < 0.0135) return Math.floor(z / 0.008) % 4 ? C.wood : C.grain;
  if (between(z, 0.176, 0.206) && w < 0.016 && between(y, 0.1, 0.132)) return w < 0.008 && y > 0.12 ? 0 : C.black; // rear sight
  if (between(z, -0.1, 0.205) && w < 0.024) {
    if (between(y, -0.012, 0.084)) {
      if (w > 0.016 && between(y, 0.012, 0.02) && Math.floor((z + 0.1) / 0.008) % 7 === 3) return C.worn; // rivets
      if (x < -0.016 && between(z, 0.0, 0.075) && between(y, 0.044, 0.06)) return C.dark; // the slot of the bolt
      return y < 0 && z < 0.02 ? 0 : metal(x, y, z);
    }
    if (between(y, 0.083, 0.108) && z > 0.0 && w < (y > 0.1 ? 0.016 : 0.024) && y < 0.09 + z * 0.4) return between(z, 0.092, 0.1) ? C.dark : C.black; // feed cover
  }
  if (between(x, -0.05, -0.023) && between(z, 0.056, 0.072) && between(y, 0.044, 0.06)) return C.steel;
  if (w < 0.016 && butt(z, y, -0.1, -0.36, 0.074, 0.0, -0.085)) {
    if (z < -0.346) return C.metal;
    if (butt(z, y, -0.155, -0.325, 0.034, 0.012, -0.048)) return 0; // the opening
    return Math.floor(y / 0.008 + z * 18) % 4 ? C.wood : C.grain;
  }
  return grip(x, y, z, -0.115, 0x5a3a28, C.black) || trigger(x, y, z, 0.03 + 0.05);
};
/** Its legs, seen from their pin: on their feet when a man who lies down holds it. */
const LEG: [P3, P3] = [[0.014, 0, 0], [0.125, -0.315, 0.02]];
const legs: Paint = (x, y, z) => {
  const w = Math.abs(x), foot = LEG[1];
  if (w < 0.024 && Math.hypot(y, z) < 0.0165) return C.metal;
  if (Math.hypot(w - foot[0], z - foot[2]) < 0.0225 && between(y, foot[1] - 0.008, foot[1] + 0.006)) return C.worn;
  return limb(w, y, z, ...LEG, 0.0095, 0.0085) < 0 ? (y < -0.19 ? C.metal : C.black) : 0;
};
export const bipodGeometry = fine([-0.16, -0.34, -0.03], [0.16, 0.02, 0.05], legs);

/** In the order of GUNS, after the flamethrower: PKM, AK-74M, AR-15, AUG A4, the bow, see bow.ts, the SPAS-12, see spas.ts, what is thrown, see firebomb.ts, and what one strikes with, see melee.ts. */
export const ARMS = [
  fine([-0.06, -0.13, -0.37], [0.06, 0.15, 0.84], pkm),
  fine([-0.05, -0.13, -0.31], [0.04, 0.14, 0.67], ak),
  fine([-0.04, -0.13, -0.3], [0.04, 0.15, 0.65], ar),
  fine([-0.04, -0.13, -0.36], [0.05, 0.18, 0.5], aug),
  bowGeometry,
  spasGeometry,
  nadeGeometry,
  bottleGeometry,
  canGeometry,
  ...MELEE_MODELS,
];
export const ARM_MAGAZINES = [
  fine([-0.06, -0.16, 0.02], [0.06, 0.08, 0.21], pkmBox),
  fine([-0.03, -0.23, 0.08], [0.03, 0.01, 0.25], akMag),
  fine([-0.03, -0.2, 0.06], [0.03, 0.01, 0.2], arMag),
  fine([-0.03, -0.2, -0.23], [0.03, 0.01, -0.1], augMag),
];

import { through, type Key } from './climb';
import type { Ragdoll } from './ragdoll';

/**
 * How the body moves when an explosion throws it down, and when it jumps into water.
 * `s` tells how far that is. Thrown: 0–1 through the air, 1–2 lying, 2–3 getting up. Into water: 0–1 through the air, 1–2 in it.
 */
export interface Thrown { front: boolean; sit: number; s: number; doll?: Ragdoll } // onto its front or its back; how much it sits against a wall instead of lying, 0–1; until it gets up, its body falls by itself
export interface Swim { under: number; rise: number } // at the surface 0, below it 1; metres per second upwards
export interface Dip { dive: boolean; s: number } // head first or feet first

type Foot = [along: number, up: number, toes: number];
export interface Stunt {
  hips: number;
  back: number;
  lean: number;
  wide: number;
  feet: [Foot, Foot];
  straight: number; // how far the hips turn with the upper body, 0–1
  head: number; // and the head
  guard: number; // the weapon is held across the chest
  fling: number; // the left arm is thrown out to the side …
  high: number; // … or up
  prop: number; // the left hand is on the ground
  sling: number; // the weapon is on the back
  reach: number; // both arms are stretched out over the head
  stroke?: number; // the hands swim, and are at …
  hands?: [Spot, Spot]; // … left, right: seen from the chest
  roll?: number; // the body turns around its long axis, radians
}
type Spot = [x: number, y: number, z: number];
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const mixed = <T extends number[]>(a: T, b: T, t: number) => a.map((v, i) => mix(v, b[i], t)) as T;
/** From one of these postures to another. */
export function mixStunt(a: Stunt, b: Stunt, t: number): Stunt {
  if (t >= 1) return b;
  const out = { ...b }, ha = a.hands ?? b.hands, hb = b.hands ?? a.hands;
  for (const k of ['hips', 'back', 'lean', 'wide', 'straight', 'head', 'guard', 'fling', 'high', 'prop', 'sling', 'reach', 'stroke', 'roll'] as const) out[k] = mix(a[k] ?? 0, b[k] ?? 0, t);
  out.feet = [mixed(a.feet[0], b.feet[0], t), mixed(a.feet[1], b.feet[1], t)];
  if (ha && hb) out.hands = [mixed(ha[0], hb[0], t), mixed(ha[1], hb[1], t)];
  return out;
}
const A = 0.09; // height of the ankles
const LEG = 0.85;

export function thrownPose({ front, sit, s }: Thrown): Stunt {
  const t = (...keys: Key[]) => through(s, keys);
  const fling = t([0, 0], [0.3, 1], [0.8, 1], [1.2, 0]), prop = t([2, 0], [2.15, 1], [2.45, 1], [2.65, 0]);
  if (front) return {
    hips: t([0, 0.9], [0.3, 0.8], [0.7, 0.45], [1, 0.15], [2, 0.15], [2.5, 0.48], [2.7, 0.55], [3, 0.93]), back: t([0, 0], [0.4, 0], [1, -0.3], [2, -0.3], [2.5, -0.06], [3, 0]),
    lean: t([0, 0.1], [0.3, 0.6], [0.7, 1.15], [1, 1.2], [2, 1.2], [2.5, 0.45], [2.7, 0.35], [3, 0.03]), wide: t([0, 0.02], [1, 0.07], [2, 0.07], [2.5, 0.02]),
    feet: [
      [t([0, 0.07], [0.3, -0.4], [0.7, -0.85], [1, -1.12], [2, -1.12], [2.45, 0.2], [2.75, 0.18], [3, 0.07]), t([0, A], [0.3, 0.3], [0.7, 0.4], [1, 0.06], [2, 0.06], [2.25, 0.22], [2.45, A]), t([0, 0], [0.4, 1], [1, 1.75], [2, 1.75], [2.4, 0])],
      [t([0, -0.08], [0.3, -0.6], [0.7, -0.95], [1, -1.12], [2, -1.12], [2.5, -0.3], [2.75, -0.28], [3, -0.08]), t([0, A], [0.3, 0.42], [0.7, 0.52], [1, 0.06], [2, 0.06], [2.5, A + 0.09], [2.75, A + 0.09], [3, A]), t([0, 0], [0.4, 1.2], [1, 1.75], [2, 1.75], [2.5, 0.85], [2.75, 0.8], [3, 0])],
    ],
    straight: 1, head: 0, guard: 0, fling: 0.8 * fling, high: 0, prop: 0, sling: 0, reach: 0,
  };
  const down = -1.47 + 1.1 * sit; // against a wall he only sinks down
  return {
    hips: t([0, 0.9], [0.3, 0.82], [0.7, 0.5], [1, 0.17], [2, 0.16], [2.3, 0.2], [2.55, 0.42], [2.75, 0.5], [3, 0.93]), back: 0,
    lean: t([0, 0], [0.25, -0.5], [0.7, Math.max(-1.2, down)], [1, down], [2, down], [2.3, -0.4], [2.55, 0.45], [2.78, 0.35], [3, 0.03]), wide: t([0, 0.02], [0.5, 0.08], [2, 0.08], [2.5, 0.02]),
    feet: [
      [t([0, 0.1], [0.3, 0.55], [0.7, 0.8], [1, 0.84], [2, 0.8], [2.3, 0.5], [2.55, 0.28], [2.78, 0.2], [3, 0.07]), t([0, A], [0.3, 0.35], [0.7, 0.55], [1, 0.13], [2, 0.11], [2.3, A]), t([0, 0], [0.4, -0.7], [1, -1.35], [2, -1.3], [2.3, -0.05], [2.5, 0])],
      [t([0, -0.08], [0.3, 0.35], [0.7, 0.7], [1, 0.62], [1.25, 0.45], [2, 0.45], [2.3, 0.35], [2.55, -0.05], [2.78, -0.28], [3, -0.08]), t([0, A], [0.3, 0.2], [0.7, 0.4], [1, 0.12], [1.25, A], [2.4, A], [2.78, A + 0.09], [3, A]), t([0, 0], [0.4, -0.4], [1, -0.9], [1.25, -0.1], [2.3, 0], [2.78, 0.85], [3, 0])],
    ],
    straight: 1, head: 0.8, guard: t([0, 0], [0.25, 1], [2.55, 1], [3, 0]), fling, high: 0, prop, sling: 0, reach: 0,
  };
}

/**
 * Swimming. `u` counts the strokes, `go` is how much it gets on (0–1), and `v` how fast over the ground, m/s.
 * At the surface it does the front crawl, below it the breaststroke, and in one place it treads water.
 */
export function swimPose({ under, rise }: Swim, u: number, go: number, v: number): Stunt {
  const turn = 2 * Math.PI, w = turn * u, none = { back: 0, guard: 0, fling: 0, high: 0, prop: 0, sling: 1, reach: 0, stroke: 1 };
  /** Legs stretched out behind a body that leans that far; `far` is how far, 0–1. */
  const leg = (hips: number, lean: number, far: number, kick: number): Foot => [-LEG * far * Math.sin(lean) - kick * Math.cos(lean), hips - LEG * far * Math.cos(lean) + kick * Math.sin(lean), lean + 0.75];
  const crawl = (): Stunt => {
    const arm = (s: number, a: number): Spot => [s * (0.2 + 0.07 * Math.max(0, -Math.sin(a))), 0.36 + 0.52 * Math.cos(a), 0.04 + (Math.sin(a) > 0 ? 0.36 : 0.3) * Math.sin(a)], kick = 0.1 * Math.sin(3 * w);
    return { ...none, hips: 0.95, lean: 1.44, wide: -0.03, feet: [leg(0.95, 1.5, 0.98, kick), leg(0.95, 1.5, 0.98, -kick)], straight: 1, head: 0.28, hands: [arm(1, w), arm(-1, w + Math.PI)], roll: 0.32 * Math.sin(w) };
  };
  const frog = (): Stunt => {
    // it lies the way it goes: also straight up or down
    const lean = Math.min(2.65, Math.max(0.25, Math.PI / 2 - Math.atan2(rise, Math.max(0.25, v)))), hips = 0.6 + 0.2 * Math.abs(Math.cos(lean)), s = u - Math.floor(u);
    const t = (...keys: Key[]) => through(s, keys), far = t([0, 1], [0.35, 1], [0.62, 0.55], [0.8, 0.8], [0.9, 1], [1, 1]), kick = 0.03 * Math.sin(2 * w);
    const x = t([0, 0.07], [0.15, 0.07], [0.42, 0.52], [0.6, 0.14], [0.85, 0.07], [1, 0.07]), y = t([0, 0.92], [0.15, 0.92], [0.42, 0.45], [0.6, 0.16], [0.85, 0.85], [1, 0.92]), z = t([0, 0.05], [0.42, 0.12], [0.6, 0.26], [0.85, 0.08], [1, 0.05]);
    return { ...none, hips, lean, wide: t([0, -0.03], [0.4, -0.03], [0.62, 0.1], [0.78, 0.26], [0.92, -0.03], [1, -0.03]), feet: [leg(hips, lean, far, kick), leg(hips, lean, far, -kick)], straight: 1, head: 0.35, hands: [[x, y, z], [-x, y, z]], roll: 0 };
  };
  const tread = (): Stunt => {
    const lean = 0.14 + 0.3 * under, hips = 0.62 + 0.03 * Math.sin(w), paddle = (s: number): Spot => [s * (0.4 + 0.13 * Math.sin(w)), 0.02 + 0.04 * Math.sin(2 * w), 0.26 + 0.1 * Math.cos(w)];
    const foot = (a: number): Foot => [0.02 + 0.2 * Math.sin(a) - 0.2 * under, -0.08 + 0.13 * Math.cos(a), 0.55];
    return { ...none, hips, lean, wide: 0.08, feet: [foot(w), foot(w + Math.PI)], straight: 1, head: 0, hands: [paddle(1), paddle(-1)], roll: 0 };
  };
  return go <= 0 ? tread() : mixStunt(tread(), under <= 0 ? crawl() : mixStunt(crawl(), frog(), under), go);
}

export function dipPose({ dive, s }: Dip): Stunt {
  const t = (...keys: Key[]) => through(s, keys);
  if (!dive) return {
    hips: t([0, 0.88], [0.3, 0.95], [0.95, 0.93], [1.25, 0.62], [2, 0.93]), back: 0, lean: t([0, 0.25], [0.3, -0.12], [0.7, -0.1], [1, 0.15], [1.3, 0.5], [2, 0.04]), wide: t([0, 0.02], [0.4, 0.07], [1.2, 0.07], [2, 0.02]),
    feet: [
      [t([0, 0.07], [0.35, 0.36], [0.75, 0.24], [1, 0.14], [2, 0.07]), t([0, A], [0.35, 0.52], [0.75, 0.32], [1, A]), t([0, 0.3], [0.35, 0.3], [1, 0])],
      [t([0, -0.12], [0.35, 0.16], [0.75, 0.12], [1, -0.06], [2, -0.08]), t([0, A], [0.35, 0.42], [0.75, 0.26], [1, A]), t([0, 0.6], [0.35, 0.5], [1, 0])],
    ],
    straight: 0, head: 0, guard: 0, fling: 0, high: t([0, 0], [0.3, 1], [0.95, 1], [1.4, 0]), prop: 0, sling: 0, reach: 0,
  };
  // stretched out he turns over his highest point, goes under with his hands first, and comes up again
  const lean = t([0, 0.3], [0.25, 0.95], [0.55, 1.6], [0.85, 2.15], [1, 2.2], [1.25, 1.75], [1.55, 1.15], [1.8, 0.45], [2, 0.05]);
  const hips = t([0, 0.86], [0.3, 1], [0.7, 0.98], [1, 0.5], [1.2, 0.34], [1.5, 0.48], [2, 0.93]), free = t([0, 0], [0.22, 1], [1.5, 1], [1.95, 0]);
  const foot = (along: number, kick: number): Foot => [along * (1 - free) - LEG * Math.sin(lean) * free, A * (1 - free) + (hips - LEG * Math.cos(lean) + kick) * free, (lean + 0.6) * free];
  const kick = 0.07 * Math.sin(s * 9) * t([0.9, 0], [1.1, 1], [1.6, 1], [1.8, 0]);
  return {
    hips, back: 0, lean, wide: -0.03 * free, feet: [foot(0.07, 0.03 + kick), foot(-0.08, -0.03 - kick)],
    straight: 1, head: 0.8, guard: 0, fling: 0, high: 0, prop: 0, sling: t([0, 0], [0.2, 1], [1.5, 1], [1.95, 0]), reach: t([0, 0], [0.32, 1], [1.35, 1], [1.7, 0]),
  };
}

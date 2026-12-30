import * as THREE from 'three';

/** A movement that repeats all the time, or when a rule says so. Parts of a model that share one move together. */
export const MOVE_KINDS = ['spin', 'swing', 'slide'] as const;
export type MoveKind = (typeof MOVE_KINDS)[number];
export interface MoverDef {
  name: string;
  kind: MoveKind;
  axis: 0 | 1 | 2; // it goes around this, or along it
  at: [number, number, number]; // a place on the axis, metres in the model
  by: number; // how far: degrees of a swing, metres of a slide. Less than 0 is the other way, also for a spin
  secs: number; // for one turn, or there and back
  hold: number; // 0–0.9: this share of the time it waits at the ends
  both: boolean; // it goes to both sides of where it was built, not only to one
  phase: number; // 0–1: where in all this it begins
  on: number; // the movement that carries it: number in the list, from 1; it comes before this one. 0: none
}
export const MOVES = { most: 8, swing: [-360, 360], slide: [-20, 20], at: [-15, 15], secs: [0.2, 120], hold: [0, 0.9], phase: [0, 1] } as const;
export const newMover = (name: string, at: MoverDef['at']): MoverDef => ({ name, kind: 'spin', axis: 1, at, by: 360, secs: 4, hold: 0, both: false, phase: 0, on: 0 });

const part = (u: number) => u - Math.floor(u);
/** How far it is after so many rounds: radians or metres. */
export function amountOf(m: MoverDef, u: number): number {
  const t = part(u);
  if (m.kind === 'spin') return (m.by < 0 ? -2 : 2) * Math.PI * t;
  // gently from one end to the other and back, with a rest at each
  const half = t < 0.5 ? 2 * t : 2 - 2 * t, k = 0.5 - 0.5 * Math.cos(Math.PI * Math.min(1, Math.max(0, (half - m.hold / 2) / (1 - m.hold)))), far = m.both ? 2 * k - 1 : k;
  return far * (m.kind === 'swing' ? THREE.MathUtils.degToRad(m.by) : m.by);
}

const one = new THREE.Matrix4(), axis = new THREE.Vector3(), at = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0);
/** Where movement number `no` (from 1) has taken its parts, in a model that is turned by `turn` degrees. Without a `drive` it never stops. */
export function poseOf(moves: MoverDef[], no: number, secs: number, turn: number, out: THREE.Matrix4, drive?: Drive): THREE.Matrix4 {
  out.identity();
  for (let k = no; k > 0; k = moves[k - 1].on) {
    const m = moves[k - 1], far = amountOf(m, drive ? drive.rounds(k, secs) : secs / m.secs + m.phase), w = THREE.MathUtils.degToRad(turn);
    axis.set(0, 0, 0).setComponent(m.axis, 1).applyAxisAngle(UP, w);
    if (m.kind === 'slide') one.makeTranslation(axis.multiplyScalar(far));
    else {
      at.set(...m.at).applyAxisAngle(UP, w);
      one.makeRotationAxis(axis, far);
      const e = one.elements, { x, y, z } = at; // around that place
      one.setPosition(x - e[0] * x - e[4] * y - e[8] * z, y - e[1] * x - e[5] * y - e[9] * z, z - e[2] * x - e[6] * y - e[10] * z);
    }
    out.premultiply(one);
  }
  return out;
}
/** Everywhere that a box gets to. */
export function sweptBox(moves: MoverDef[], no: number, turn: number, box: THREE.Box3): THREE.Box3 {
  const now = box.clone(), m4 = new THREE.Matrix4();
  for (let k = no; k > 0; k = moves[k - 1].on) {
    const alone = [{ ...moves[k - 1], on: 0 }], from = now.clone(), size = from.getSize(new THREE.Vector3()).length();
    for (let i = 0; i < 48; i++) now.union(from.clone().applyMatrix4(poseOf(alone, 1, (i / 48) * alone[0].secs, turn, m4)));
    if (alone[0].kind !== 'slide') now.expandByScalar(size * 0.003); // between two of these
  }
  return now;
}

/** What rules do with movements: to the other end, back to where it began, whichever of these it isn't at, once there and back, keep going, stop. */
export type Steer = 'there' | 'back' | 'swap' | 'once' | 'go' | 'halt' | 'flip';
/** What a movement does from a time on: from `u` rounds to `end`, or without one on and on. */
interface Leg { w: number; u: number; end: number | null; once?: true }
const NEAR = 1e-6;

/** The movements of one model in a level. Where they are only depends on the time and on what was done to them when, so it is the same for all players. */
export class Drive {
  private readonly legs: Leg[][];

  /** With `still` they wait where they begin. */
  constructor(readonly moves: MoverDef[], still = false) {
    this.legs = moves.map((m) => [{ w: 0, u: m.phase, end: still ? m.phase : null }]);
  }

  private leg(k: number, secs: number): Leg {
    const all = this.legs[k - 1];
    let i = all.length - 1;
    while (i > 0 && all[i].w > secs) i--; // damage is worked out for the moment of the shot, which may be before the last change
    return all[i];
  }
  /** How many rounds movement `k` (from 1) has made. */
  rounds(k: number, secs: number): number {
    const l = this.leg(k, secs), u = l.u + Math.max(0, secs - l.w) / this.moves[k - 1].secs;
    return l.end === null ? u : Math.min(l.end, u);
  }

  /** Does something with those of a name, or with all if there is none, at a time in seconds. */
  steer(name: string, to: Steer, secs: number) {
    this.moves.forEach((m, i) => {
      if (name && m.name !== name) return;
      const all = this.legs[i], w = Math.max(secs, all[all.length - 1].w), next = this.next(m, all[all.length - 1], this.rounds(i + 1, w), to);
      if (next) all.push({ ...next, w });
      if (all.length > 40) all.shift();
    });
  }
  /** Where all of a name stand: at the other end, where they began, or neither. */
  stands(name: string, secs: number): 'there' | 'back' | null {
    let is: 'there' | 'back' | null = null;
    for (const [i, m] of this.moves.entries()) {
      if (name && m.name !== name) continue;
      const l = this.leg(i + 1, secs), u = this.rounds(i + 1, secs), at = spots(m), now = l.end === null || u < l.end - NEAR ? null : near(at.of(u), at.there) ? 'there' : near(at.of(u), at.back) ? 'back' : null;
      if (!now || (is && is !== now)) return null;
      is = now;
    }
    return is;
  }

  private next(m: MoverDef, was: Leg, u: number, to: Steer): Omit<Leg, 'w'> | null {
    const going = was.end === null || u < was.end - NEAR, c = part(u), at = spots(m), here = at.of(u), once = going && was.once;
    if (to === 'flip') to = going ? 'halt' : 'go';
    if (to === 'go') return was.end === null ? null : { u: c, end: null };
    if (to === 'halt') return { u: c, end: c };
    if (to === 'swap') to = near(going && was.end !== null ? at.of(was.end) : here, at.there) ? 'back' : 'there';
    if (to === 'once') {
      if (once) return null; // it is on its way already
      if (!going && near(here, at.back)) {
        if (m.kind === 'spin') return { u: c, end: c + 1, once: true };
        // without the rest before it sets off and after it is back
        const b = at.back / 2;
        return near(b, m.hold / 4) ? { u: b, end: 1 - b, once: true } : at.back > 0.5 ? { u: 1 - b, end: 1 + b, once: true } : { u: b, end: 1 + b, once: true };
      }
      to = 'back';
    }
    const goal = at[to];
    if (near(here, goal)) return { u: c, end: c };
    if (m.kind === 'spin') return { u: c, end: goal + (goal > c ? 0 : 1) };
    // the way out is the first half of a round, the way back the second: it can turn round anywhere
    return goal > here ? { u: here / 2, end: goal / 2 } : { u: 1 - here / 2, end: 1 - goal / 2 };
  }
}
const near = (a: number, b: number) => Math.abs(a - b) < NEAR;
/** The ends of a movement, and which place it is at after some rounds. Of a spin: which part of a turn; of others: 0 at one end, 1 at the other, without the rests. */
function spots(m: MoverDef): { of: (u: number) => number; there: number; back: number } {
  if (m.kind === 'spin') {
    const of = (u: number) => (part(u) > 1 - NEAR ? 0 : part(u));
    return { of, there: of(m.phase + 0.5), back: of(m.phase) };
  }
  const lo = m.hold / 2, hi = 1 - lo, of = (u: number) => Math.min(hi, Math.max(lo, part(u) < 0.5 ? 2 * part(u) : 2 - 2 * part(u))), back = of(m.phase);
  return { of, there: back > 0.5 + NEAR ? lo : hi, back };
}

/** Leaves out movements that nothing uses, and brings the numbers in line. */
export function tidyMoves(d: { moves: MoverDef[]; parts: { mover: number }[] }) {
  const used = d.moves.map((_, i) => d.parts.some((p) => p.mover === i + 1));
  for (let i = d.moves.length - 1; i >= 0; i--) if (used[i] && d.moves[i].on) used[d.moves[i].on - 1] = true;
  if (used.every(Boolean)) return;
  let n = 0;
  const now = [0, ...used.map((u) => (u ? ++n : 0))];
  d.moves = d.moves.filter((_, i) => used[i]);
  for (const m of d.moves) m.on = now[m.on];
  for (const p of d.parts) p.mover = now[p.mover];
}

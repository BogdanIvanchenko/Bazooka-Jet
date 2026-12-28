import * as THREE from 'three';

/** A movement that repeats all the time. Parts of a model that share one move together. */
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

/** How far it is at a time in seconds: radians or metres. */
export function amountOf(m: MoverDef, secs: number): number {
  const u = secs / m.secs + m.phase, t = u - Math.floor(u);
  if (m.kind === 'spin') return (m.by < 0 ? -2 : 2) * Math.PI * t;
  // gently from one end to the other and back, with a rest at each
  const half = t < 0.5 ? 2 * t : 2 - 2 * t, k = 0.5 - 0.5 * Math.cos(Math.PI * Math.min(1, Math.max(0, (half - m.hold / 2) / (1 - m.hold)))), far = m.both ? 2 * k - 1 : k;
  return far * (m.kind === 'swing' ? THREE.MathUtils.degToRad(m.by) : m.by);
}

const one = new THREE.Matrix4(), axis = new THREE.Vector3(), at = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0);
/** Where movement number `no` (from 1) has taken its parts, in a model that is turned by `turn` degrees. */
export function poseOf(moves: MoverDef[], no: number, secs: number, turn: number, out: THREE.Matrix4): THREE.Matrix4 {
  out.identity();
  for (let k = no; k > 0; k = moves[k - 1].on) {
    const m = moves[k - 1], far = amountOf(m, secs), w = THREE.MathUtils.degToRad(turn);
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

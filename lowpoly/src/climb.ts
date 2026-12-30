import * as THREE from 'three';
import { PLAYER_RADIUS } from './character';
import { CLIMB, STEP, type Level } from './level';
import { MoverPiece } from './placed';

/**
 * Climbing: over something about half as high as a character, or up onto something about as high as
 * he is. Here is where one can do it, the way the body goes, and how it moves on that way.
 */
const TALL = 1.78; // metres, see body.ts
/** Heights in shares of a character: from the first to the second he climbs over, from there to the third up. */
const HIGH = [0.2, 0.75, 1.15];
const LOW = 1; // metres of room he needs above it, as he goes there bent down
const DEEP = 1.3; // what is further across than this, metres, he climbs onto and not over
const FALL = 0.6; // metres he goes down on the other side below where he began. If it is deeper there, he drops from here

export interface Climb {
  over: boolean; // with one hand on it; else he pulls himself up with both
  lands: boolean; // on the other side; else he stands on it
  from: THREE.Vector3; // feet
  to: THREE.Vector3;
  edge: number; // metres from the start to its front
  top: number; // height of its edge in the world
  time: number; // seconds
}

/** Is there something to climb within `reach` metres in this direction? `speed` 1 is normal, for over and up. */
export function findClimb(level: Level, pos: THREE.Vector3, dir: THREE.Vector2, reach: number, speed: { over: number; up: number }): Climb | null {
  const r = PLAYER_RADIUS, x = (s: number) => pos.x + dir.x * s, z = (s: number) => pos.z + dir.y * s;
  const fits = (s: number, y: number, wide = 0.8) => !level.blocked(x(s), z(s), r * wide, y, LOW), ground = (s: number, y: number) => level.groundAt(x(s), z(s), r * 0.6, y);
  let near = 0; // how far the body can go
  while (!level.blocked(x(near + 0.1), z(near + 0.1), r, pos.y, LOW, CLIMB)) if ((near += 0.1) > reach) return null;
  const s = near + 0.1 + r; // here one is above its front
  let top = NaN;
  for (let y = pos.y + HIGH[0] * TALL - STEP; y < pos.y + HIGH[2] * TALL; y += 0.05) {
    if (!fits(s, y)) continue;
    top = ground(s, y);
    break;
  }
  const h = top - pos.y;
  if (!(h > HIGH[0] * TALL && h < HIGH[2] * TALL)) return null;
  const front = new THREE.Vector3(x(s), pos.y + h / 2, z(s));
  if (level.scenery.near(front.x, front.z, r).some((p) => p instanceof MoverPiece && p.alive && !p.through && p.along(front).distanceTo(front) > 1e-4)) return null; // it is moving
  // room to get up in front of it, and to get in
  if (level.blocked(pos.x, pos.z, r * 0.7, top - 0.1, LOW)) return null;
  for (let q = near; q <= s; q += 0.12) if (!fits(q, top)) return null;

  const over = h < HIGH[1] * TALL, from = pos.clone();
  let to: THREE.Vector3 | null = null, lands = false;
  if (over) for (let q = s + 0.1; q < s + DEEP && fits(q, top); q += 0.1) {
    const y = ground(q, top);
    if (y > top - 0.3 || level.blocked(x(q), z(q), r * 0.95, y, LOW, CLIMB) || level.tooDeep(x(q), z(q), r * 0.6, y)) continue;
    to = new THREE.Vector3(x(q), Math.max(y, pos.y - FALL), z(q));
    lands = true;
    break;
  }
  if (!to) {
    // onto it: a little further in, or to the middle of a thin wall
    let last = -1, thin = false;
    for (let q = s; q < s + 0.45; q += 0.1) {
      const y = ground(q, top);
      if (y < top - 0.3) thin = true;
      if (thin || !fits(q, y, 0.95)) break;
      last = q;
    }
    // on a slope there is no end of it
    if (last < 0 || (!thin && !fits(last + 0.2, ground(last, top)))) return null;
    const q = thin ? (s + last) / 2 : last;
    to = new THREE.Vector3(x(q), ground(q, top), z(q));
  }
  const o = new THREE.Vector3(pos.x, top - 0.08, pos.z), d = new THREE.Vector3(dir.x, 0, dir.y);
  const hit = Math.min(level.raycastStatic(o, d, s + 0.2), ...level.targets.map((t) => (t.alive ? t.raycast(o, d, s + 0.2)?.t ?? Infinity : Infinity)));
  return { over, lands, from, to, edge: THREE.MathUtils.clamp(hit, near + r * 0.7, s), top, time: over ? (0.6 + 0.2 * h) / speed.over : (1.1 + 0.2 * h) / speed.up };
}

export type Key = [k: number, v: number];
/** Goes through all keys in one soft movement, without ever going past one of them. */
export function through(k: number, keys: Key[]): number {
  const n = keys.length - 1;
  if (k <= keys[0][0]) return keys[0][1];
  if (k >= keys[n][0]) return keys[n][1];
  const i = keys.findIndex((q) => q[0] > k), slope = (j: number) => (keys[j][1] - keys[j - 1][1]) / (keys[j][0] - keys[j - 1][0]);
  const at = (j: number) => {
    if (j === 0 || j === n) return 0;
    const a = slope(j), b = slope(j + 1);
    return a * b <= 0 ? 0 : (2 * a * b) / (a + b);
  };
  const [k0, a] = keys[i - 1], [k1, b] = keys[i], w = k1 - k0, t = (k - k0) / w, u = 1 - t;
  return a * u * u * (1 + 2 * t) + b * t * t * (3 - 2 * t) + w * t * u * (at(i - 1) * u - at(i) * t);
}

const span = (c: Climb) => Math.hypot(c.to.x - c.from.x, c.to.z - c.from.z);
/** How far along the body is, metres. */
function along(c: Climb, k: number): number {
  const e = c.edge, l = span(c);
  if (!c.over) return through(k, [[0, 0], [0.2, Math.max(0, e - 0.34)], [0.5, Math.max(0.01, e - 0.3)], [0.72, (e + l) / 2 - 0.12], [1, l]]);
  const mid = Math.min(l, e + 0.05);
  return c.lands ? through(k, [[0, 0], [0.22, Math.max(0.02, e - 0.36)], [0.5, mid], [0.78, mid + (l - mid) * 0.75], [1, l]]) : through(k, [[0, 0], [0.22, Math.max(0.02, e - 0.36)], [0.6, mid], [1, l]]);
}
/** Where the feet are taken to be: for the camera, for shots, and for everyone else. `k` is how far the climb is, 0–1. */
export function climbAt(c: Climb, k: number, out: THREE.Vector3): THREE.Vector3 {
  const s = along(c, k) / Math.max(span(c), 1e-3), h = c.top - c.from.y, end = c.to.y - c.from.y;
  const y = !c.over ? through(k, [[0, 0], [0.18, 0], [0.72, h], [1, end]]) : c.lands ? through(k, [[0, 0], [0.15, 0], [0.5, h], [0.62, h * 0.97], [1, end]]) : through(k, [[0, 0], [0.18, 0], [0.62, h], [1, end]]);
  return out.set(c.from.x + (c.to.x - c.from.x) * s, c.from.y + y, c.from.z + (c.to.z - c.from.z) * s);
}

type Foot = [along: number, up: number, toes: number];
export interface ClimbPose {
  hips: number; // all heights and ways are measured from the place of `climbAt`
  lean: number;
  feet: [Foot, Foot]; // left, right
  hands: [number, number]; // how much each of them holds on to it, 0–1
  sling: number; // how much the weapon is on the back, 0–1
  look: number; // of the head, down
}
/** How the body moves on that way. */
export function climbPose(c: Climb, k: number): ClimbPose {
  const e = c.edge, h = c.top - c.from.y, end = c.to.y - c.from.y, l = span(c), x = along(c, k), y = climbAt(c, k, spot).y - c.from.y, t = (...keys: Key[]) => through(k, keys);
  const foot = (a: number, up: number, toes: number): Foot => [a - x, up - y + 0.09, toes];
  if (!c.over) {
    // he hangs on the edge, walks up its side, gets his chest above it, then a knee, and stands up
    const wall = Math.max(0.05, e - 0.13), put = Math.min(e + 0.25, l + 0.1);
    return {
      hips: t([0, 0.93], [0.1, 0.76], [0.24, 1], [0.58, h + 0.08], [0.74, h + 0.42], [1, end + 0.93]) - y, lean: t([0, 0.05], [0.1, 0.25], [0.24, -0.08], [0.45, 0.25], [0.64, 1], [0.8, 0.75], [1, 0.05]),
      feet: [
        foot(t([0, 0.07], [0.14, 0.05], [0.28, wall], [0.66, wall], [0.84, Math.max(wall, e + 0.02)], [0.96, l - 0.06]), t([0, 0], [0.14, 0], [0.28, h * 0.12], [0.36, h * 0.12], [0.5, h * 0.45], [0.66, h * 0.55], [0.84, h + 0.12], [0.96, end]), t([0.14, 0], [0.24, 0.5], [0.8, 0.9], [0.96, 0])),
        foot(t([0, -0.08], [0.12, -0.05], [0.26, wall], [0.56, wall], [0.72, put], [1, put]), t([0, 0], [0.12, 0], [0.26, h * 0.26], [0.42, h * 0.28], [0.56, h * 0.62], [0.68, h + 0.14], [0.76, h], [1, end]), t([0.12, 0], [0.24, 0.45], [0.6, 0.5], [0.76, 0])),
      ],
      hands: [t([0.04, 0], [0.18, 1], [0.66, 1], [0.8, 0]), t([0.1, 0], [0.22, 1], [0.6, 1], [0.74, 0])],
      sling: t([0, 0], [0.13, 1], [0.8, 1], [1, 0]), look: t([0, 0], [0.12, -0.45], [0.4, -0.3], [0.64, 0.1], [1, 0]),
    };
  }
  const hands: [number, number] = [t([0.02, 0], [0.18, 1], [0.52, 1], [0.7, 0]), 0], look = t([0, 0], [0.25, 0.25], [0.6, 0.1], [1, 0]);
  if (!c.lands) {
    const put = Math.min(e + 0.22, l + 0.08);
    return {
      hips: t([0, 0.93], [0.16, 0.84], [0.52, h + 0.44], [0.72, h + 0.62], [1, end + 0.93]) - y, lean: t([0, 0.05], [0.25, 0.3], [0.5, 0.65], [0.75, 0.4], [1, 0.05]),
      feet: [
        foot(t([0, 0.07], [0.4, 0.07], [0.7, Math.max(0.07, e - 0.02)], [0.9, l - 0.06]), t([0, 0], [0.38, 0], [0.7, h + 0.13], [0.9, end]), t([0.25, 0], [0.42, 0.7], [0.72, 0.5], [0.9, 0])),
        foot(t([0, -0.08], [0.14, -0.08], [0.36, Math.max(0, e - 0.08)], [0.52, put], [1, put]), t([0, 0], [0.14, 0], [0.38, h + 0.12], [0.52, h], [1, end]), t([0.1, 0], [0.24, 0.5], [0.5, 0])),
      ],
      hands, sling: 0, look,
    };
  }
  // one leg after the other goes over it, and he lands on the first
  const far = e + (l - e) * 0.7;
  return {
    hips: t([0, 0.93], [0.14, 0.82], [0.48, h + 0.46], [0.64, h + 0.44], [0.86, end + 0.68], [1, end + 0.86]) - y, lean: t([0, 0.05], [0.25, 0.35], [0.5, 0.6], [0.75, 0.35], [1, 0.12]),
    feet: [
      foot(t([0, 0.07], [0.26, 0.07], [0.46, Math.max(0.07, e - 0.2)], [0.62, e + 0.12], [0.8, far], [0.97, l - 0.08]), t([0, 0], [0.26, 0], [0.46, h * 0.6], [0.6, h + 0.14], [0.76, Math.max(end, h * 0.8)], [0.97, end]), t([0.15, 0], [0.3, 0.8], [0.62, 0.9], [0.97, 0])),
      foot(t([0, -0.08], [0.12, -0.08], [0.32, Math.max(0, e - 0.1)], [0.45, e + 0.16], [0.6, far + 0.1], [0.82, l + 0.14], [1, l + 0.1]), t([0, 0], [0.12, 0], [0.32, h * 0.8], [0.44, h + 0.14], [0.58, h + 0.08], [0.82, end], [1, end]), t([0.08, 0], [0.22, 0.6], [0.46, 0.1], [0.7, 0.3], [0.84, 0])),
    ],
    hands, sling: 0, look,
  };
}
const spot = new THREE.Vector3();

/** A climb as numbers for the other players, and back; null if they make no sense. */
export const packClimb = (c: Climb, k: number) => [Number(c.over), Number(c.lands), k, ...c.from.toArray(), ...c.to.toArray(), c.edge, c.top, c.time].map((v) => Math.round(v * 1000) / 1000);
export function unpackClimb(v: unknown): { climb: Climb; k: number } | null {
  if (!Array.isArray(v) || v.length !== 12 || !v.every((n) => typeof n === 'number' && Number.isFinite(n)) || v[11] < 0.05) return null;
  const [over, lands, k, a, b, c, d, e, f, edge, top, time] = v as number[];
  return { climb: { over: !!over, lands: !!lands, from: new THREE.Vector3(a, b, c), to: new THREE.Vector3(d, e, f), edge, top, time }, k: THREE.MathUtils.clamp(k, 0, 1) };
}

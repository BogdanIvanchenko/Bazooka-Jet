import * as THREE from 'three';
import { LADDER, ROPE, ladderWay } from '../ladders';

/** Finds the lines that ladders snap to: where a wall, house or cliff meets the ground, and its edge above that. */

/** Metres along a ray to whatever is solid, or Infinity. */
export type Ray = (o: THREE.Vector3, d: THREE.Vector3, max: number) => number;

export interface WallLine {
  foot: THREE.Vector3; // on the line, closest to where one asked
  top: THREE.Vector3; // on its edge, right above it or further out
  turn: number; // degrees, towards the wall
  out: number; // metres that something sticks out from it further up, such as eaves
  /** How far the line goes to both sides of `foot`, metres: to its left when one looks at the wall, and to its right. */
  sides: [number, number];
}

const REACH = 1.6; // m from the pointer to the wall
const LOOKS = 24; // directions
const EYE = 0.9; // m above the floor
const LOW = 0.6; // m: what is lower needs no ladder
const HOLE = 1.6; // m: windows up to this height don't end a wall
const DOWN = new THREE.Vector3(0, -1, 0);

/** The floor below a place, or -Infinity. */
export const floorBelow = (ray: Ray, p: THREE.Vector3, max = 60) => p.y - ray(p, DOWN, max);

/** The wall next to a place on the floor. From the top of something it is the one below its edge. */
export function wallAt(ray: Ray, p: THREE.Vector3): WallLine | null {
  const found = beside(ray, p);
  if (found) return found;
  // over the edge
  for (let far = 0.15; far <= 1; far += 0.12) for (let i = 0; i < LOOKS; i++) {
    const a = (i / LOOKS) * 2 * Math.PI, q = new THREE.Vector3(p.x + Math.sin(a) * far, p.y + 0.3, p.z + Math.cos(a) * far), y = floorBelow(ray, q);
    if (!(y < p.y - LOW) || y === -Infinity) continue;
    const below = beside(ray, new THREE.Vector3(q.x + Math.sin(a) * 0.35, y, q.z + Math.cos(a) * 0.35), Math.PI + a);
    if (below) return below;
  }
  return null;
}

function beside(ray: Ray, p: THREE.Vector3, towards?: number): WallLine | null {
  // low things may be lower than the eye
  for (const eye of [EYE, 0.45]) {
    const at = new THREE.Vector3(p.x, p.y + eye, p.z), look = (a: number, from = at, max = REACH * 1.6) => ray(from, new THREE.Vector3(Math.sin(a), 0, Math.cos(a)), max);
    let way = 0, near = REACH;
    for (let i = 0; i < LOOKS; i++) {
      const a = (i / LOOKS) * 2 * Math.PI;
      if (towards !== undefined && Math.cos(a - towards) < 0.5) continue;
      const t = look(a);
      if (t >= near) continue;
      near = t;
      way = a;
    }
    if (near >= REACH || near < 0.02) continue;
    // which way it faces exactly, from several places next to each other
    for (let round = 0; round < 3; round++) {
      const sx = Math.cos(way), sz = -Math.sin(way), pts: [number, number][] = [], mid = look(way);
      for (let k = -8; k <= 8; k++) {
        const s = k * 0.12, t = look(way, new THREE.Vector3(at.x + sx * s, at.y, at.z + sz * s));
        if (Math.abs(t - mid) < 0.35) pts.push([s, t]);
      }
      if (pts.length < 3) break;
      // the middle one of all slopes between two of them: posts, frames and single voxels don't turn it
      const slopes = pts.flatMap(([s, t], i) => pts.slice(i + 1).filter(([q]) => q - s > 0.45).map(([q, v]) => (v - t) / (q - s))).sort((q, v) => q - v);
      if (!slopes.length) break;
      const slope = slopes[slopes.length >> 1];
      way -= Math.atan(slope);
    }
    // voxels make straight walls a little uneven
    const quarter = Math.PI / 2, straight = Math.round(way / quarter) * quarter;
    if (Math.abs(way - straight) < 0.22) {
      const mid = look(straight), deep: number[] = [];
      for (let k = -8; k <= 8; k++) {
        const s = k * 0.11, t = look(straight, new THREE.Vector3(at.x + Math.cos(straight) * s, at.y, at.z - Math.sin(straight) * s));
        if (Math.abs(t - mid) < 0.35) deep.push(t);
      }
      // or most of it is flat, next to a post at a corner
      if (Math.max(...deep) - Math.min(...deep) < 0.15 || deep.some((q) => deep.filter((v) => Math.abs(v - q) < 0.02).length >= deep.length / 2)) way = straight;
    }
    const far = look(way);
    if (!(far < REACH * 1.5)) continue;
    const line = upTo(ray, new THREE.Vector3(at.x + Math.sin(way) * far, p.y, at.z + Math.cos(way) * far), way);
    if (line) return line;
  }
  return null;
}

/** Follows a wall up to its edge. */
function upTo(ray: Ray, foot: THREE.Vector3, way: number): WallLine | null {
  const wx = Math.sin(way), wz = Math.cos(way), d = new THREE.Vector3(wx, 0, wz), step = 0.1;
  const back = Math.max(0.3, Math.min(1.1, ray(new THREE.Vector3(foot.x - wx * 0.05, foot.y + 0.5, foot.z - wz * 0.05), d.clone().negate(), 1.2) - 0.05)); // less in a narrow alley
  const gap = (y: number, side = 0) => ray(new THREE.Vector3(foot.x - wx * back + wz * side, y, foot.z - wz * back - wx * side), d, back + 1.5) - back; // behind the line, metres
  let end = NaN, out = 0, lost = 0;
  const last: number[] = [];
  for (let y = foot.y + 0.3; y < foot.y + LADDER.h[1]; y += step) {
    const g = gap(y), was = last.length ? Math.min(...last) : 0; // roofs lean back, too
    if (g > was + 0.32) { // gone: its edge, or only a window
      if ((lost += step) > HOLE) break;
      continue;
    }
    if (last.length && g < Math.min(...last) - 0.8) break; // a floor or roof far out above
    lost = 0;
    end = y;
    out = Math.max(out, -g);
    last.push(g);
    if (last.length > 4) last.shift();
  }
  if (!(end - foot.y > LOW - 0.2)) return null;
  // exactly how high it is, just behind the edge
  const inside = gap(end) + 0.08, y = end + step * 2, top = y - ray(new THREE.Vector3(foot.x + wx * inside, y, foot.z + wz * inside), DOWN, 0.6);
  const edge = Number.isFinite(top) ? top : end;
  if (edge - foot.y < LOW) return null;
  const side = (s: number) => {
    let far = 0;
    while (far < 4 && Math.abs(gap(foot.y + Math.min(EYE, edge - foot.y - 0.2), s * (far + 0.125))) < 0.2) far += 0.125;
    return far;
  };
  return { foot, top: new THREE.Vector3(foot.x + wx * gap(end), edge, foot.z + wz * gap(end)), turn: ((way * 180) / Math.PI + 720) % 360, out, sides: [side(1), side(-1)] };
}

/** Where a rope hangs: its upper end, and the line of the edge that it goes over. */
export interface RopeSpot {
  top: THREE.Vector3;
  turn?: number; // degrees, from outside towards what it is tied to
  over: number; // see LadderDef
  line: WallLine | null;
}
const HIGH = 1.2; // m: lower places need no rope
const SIDE = Math.PI / 2;

/** The place for a rope where the mouse points: the edge next to it, or (`straight`) what is right above the free space there. `view` is the way the mouse looks. */
export function ropeAt(ray: Ray, p: THREE.Vector3, view: THREE.Vector3, straight: boolean): RopeSpot | null {
  if (!straight) {
    const flat = Math.abs(floorBelow(ray, new THREE.Vector3(p.x - view.x * 0.03, p.y + 0.1, p.z - view.z * 0.03), 1) - p.y) < 0.06, at = flat ? p : above(ray, p, view);
    let edge = at && edgeAt(ray, at);
    if (!edge && flat) { // the floor in front of a wall
      const wall = wallAt(ray, p), w = wall && ladderWay(wall.turn);
      edge = wall && w && edgeAt(ray, new THREE.Vector3(wall.top.x + w.x * 0.15, wall.top.y, wall.top.z + w.y * 0.15), 1);
    }
    if (edge) return edge;
  }
  // down through what it is, to its lower side
  for (let y = p.y - 0.05; y > p.y - 9; y -= 0.1) {
    const from = new THREE.Vector3(p.x, y, p.z), free = ray(from, DOWN, 60);
    if (free > HIGH && free < 60) return { top: from.setY(y + 0.08), over: 0, line: null };
  }
  return null;
}
/** The top of a wall that one points at. */
function above(ray: Ray, p: THREE.Vector3, view: THREE.Vector3): THREE.Vector3 | null {
  const d = new THREE.Vector3(view.x, 0, view.z);
  if (d.lengthSq() < 1e-6) return null;
  d.normalize();
  for (let y = p.y; y < p.y + ROPE.h[1]; y += 0.1) {
    const o = new THREE.Vector3(p.x - d.x * 0.1, y, p.z - d.z * 0.1);
    if (ray(o, d, 0.6) < 0.6) continue;
    const top = floorBelow(ray, o.addScaledVector(d, 0.25), 0.6);
    if (top > -Infinity) return o.setY(top);
  }
  return null;
}
/** The closest edge around a place on top of something. */
function edgeAt(ray: Ray, p: THREE.Vector3, reach = 4): RopeSpot | null {
  /** How far it is to the edge, and how high it is there. */
  const walk = (o: THREE.Vector3, a: number, max: number): [number, number] | null => {
    const dx = Math.sin(a), dz = Math.cos(a);
    let y = o.y;
    for (let t = 0.1; t < max; t += 0.1) {
      const q = new THREE.Vector3(o.x + dx * t, y + 0.6, o.z + dz * t), now = floorBelow(ray, q, 60);
      if (now > y + 0.55) return null; // a wall
      if (now > y - HIGH) {
        y = now;
        continue;
      }
      if (now === -Infinity) return null;
      let lo = t - 0.1, hi = t;
      for (let i = 0; i < 5; i++) {
        const mid = (lo + hi) / 2;
        if (floorBelow(ray, q.set(o.x + dx * mid, y + 0.6, o.z + dz * mid), 60) > y - HIGH) lo = mid;
        else hi = mid;
      }
      return [hi, y];
    }
    return null;
  };
  let way = 0, near = reach, high = 0;
  for (let i = 0; i < LOOKS; i++) {
    const a = (i / LOOKS) * 2 * Math.PI, e = walk(p, a, near);
    if (e && e[0] < near) [near, high, way] = [e[0], e[1], a];
  }
  if (near >= reach) return null;
  // which way the edge goes: seen from a place just behind it
  const e = new THREE.Vector3(p.x + Math.sin(way) * near, high, p.z + Math.cos(way) * near);
  const from = (a: number, s: number, back: number) => new THREE.Vector3(e.x - Math.sin(a) * back + Math.cos(a) * s, high + 0.05, e.z - Math.cos(a) * back - Math.sin(a) * s);
  const row = (a: number) => {
    const out: [number, number][] = [];
    for (let k = -5; k <= 5; k++) {
      const s = k * 0.15, t = walk(from(a, s, 0.3), a, 0.9);
      if (t) out.push([s, t[0]]);
    }
    return out;
  };
  for (let round = 0; round < 2; round++) {
    const pts = row(way), slopes = pts.flatMap(([s, t], i) => pts.slice(i + 1).filter(([q]) => q - s > 0.4).map(([q, v]) => (v - t) / (q - s))).sort((q, v) => q - v);
    if (slopes.length) way -= Math.atan(slopes[slopes.length >> 1]);
  }
  const straight = Math.round(way / SIDE) * SIDE;
  if (Math.abs(way - straight) < 0.2) way = straight;
  const last = walk(from(way, 0, 0.3), way, 0.9);
  if (!last) return null;
  const top = from(way, 0, 0.3 - last[0] - ROPE.gap), turn = (((way + Math.PI) * 180) / Math.PI + 720) % 360;
  top.y = last[1] + 0.03;
  for (let i = 0; i < 4 && ray(new THREE.Vector3(top.x, top.y + 0.1, top.z), DOWN, HIGH) < HIGH; i++) { // past a gutter
    top.x += Math.sin(way) * 0.1;
    top.z += Math.cos(way) * 0.1;
  }
  const level = (back: number) => Math.abs(floorBelow(ray, new THREE.Vector3(top.x - Math.sin(way) * back, top.y + 0.4, top.z - Math.cos(way) * back), 1) - top.y) < 0.2;
  const side = (s: number) => {
    let far = 0;
    while (far < 4) {
      const t = walk(from(way, s * (far + 0.125), 0.3), way, 0.9);
      if (!t || Math.abs(t[0] - last[0]) > 0.1 || Math.abs(t[1] - last[1]) > 0.15) break;
      far += 0.125;
    }
    return far;
  };
  const foot = from(way, 0, 0.3 - last[0]).setY(last[1]), b = side(1), a = side(-1); // one looks from outside, so left is the other way round
  return { top, turn, over: level(ROPE.over) ? ROPE.over : ROPE.gap + 0.1, line: { foot, top: foot, turn, out: 0, sides: [a, b] } };
}

/** Both ends of the line, for showing it, and the way along it. */
export function lineEnds(w: WallLine): [THREE.Vector3, THREE.Vector3] {
  const { x, y } = ladderWay(w.turn);
  return [w.foot.clone().add(new THREE.Vector3(y * w.sides[0], 0, -x * w.sides[0])), w.foot.clone().add(new THREE.Vector3(-y * w.sides[1], 0, x * w.sides[1]))];
}

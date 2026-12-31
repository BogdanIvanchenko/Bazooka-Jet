import * as THREE from 'three';
import { LADDER, ladderWay } from '../ladders';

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

/** Both ends of the line, for showing it, and the way along it. */
export function lineEnds(w: WallLine): [THREE.Vector3, THREE.Vector3] {
  const { x, y } = ladderWay(w.turn);
  return [w.foot.clone().add(new THREE.Vector3(y * w.sides[0], 0, -x * w.sides[0])), w.foot.clone().add(new THREE.Vector3(-y * w.sides[1], 0, x * w.sides[1]))];
}

import * as THREE from 'three';
import { PLAYER_RADIUS } from './character';
import { BODY, CLIMB, type Level } from './level';

/** Where someone jumps into water. */
export interface Plunge {
  dir: THREE.Vector2;
  to: THREE.Vector3; // the ground he lands on there, or as deep as he sinks
  top: number; // of the water
  dive: boolean; // head first: it is deep enough
}
const LEAST = 0.35, DIVE = 0.95; // metres of water for a jump, and for a dive
const PAST = [0.9, 1.7]; // metres he goes past the edge of the water at least, and to dive in
const STEP = 0.15;
const TURNS = [0, 0.3, -0.3, 0.6, -0.6]; // radians he may turn for it
const SKY = new THREE.Vector3(0, 1, 0);

/** Is there water in the open within `reach` metres, about in this direction, that one can jump into from here? */
export function findPlunge(level: Level, pos: THREE.Vector3, dir: THREE.Vector2, reach: number): Plunge | null {
  const here = level.waterAt(pos), r = PLAYER_RADIUS, most = level.arena - 0.6;
  if (reach <= 0 || (here && here.top - pos.y > 0.3)) return null;
  for (const turn of TURNS) {
    const c = Math.cos(turn), n = Math.sin(turn), d = new THREE.Vector2(dir.x * c - dir.y * n, dir.x * n + dir.y * c), p = new THREE.Vector3();
    let edge = -1, found: Plunge | null = null;
    for (let s = STEP; s <= reach + PAST[1] + 2 * STEP; s += STEP) {
      const x = pos.x + d.x * s, z = pos.z + d.y * s;
      if (Math.abs(x) > most || Math.abs(z) > most || level.offLimits(x, z, pos) || level.blocked(x, z, r, pos.y, BODY, CLIMB) || level.tooDeep(x, z, r * 0.6, pos.y)) break;
      const w = level.waterAt(p.set(x, level.groundAt(x, z, 0.02, pos.y) + 0.02, z));
      if (!w || w.top > pos.y + 0.4) {
        if (edge >= 0) break; // only a puddle
        continue;
      }
      if (level.terrain.ceiling(x, z, r, w.top + 0.05) < w.top + 2 || level.raycastStatic(p.setY(w.top + 0.05), SKY, 2) < 2) break; // nobody sees it
      if (edge < 0) {
        if (s > reach) break;
        edge = s;
      }
      const y = level.groundAt(x, z, r * 0.6, pos.y), deep = w.top - y;
      if (s >= edge + PAST[0] && deep >= LEAST && !found) found = { dir: d, to: new THREE.Vector3(x, y, z), top: w.top, dive: false };
      if (s >= edge + PAST[1] && deep >= DIVE) return { dir: d, to: new THREE.Vector3(x, y, z), top: w.top, dive: true };
    }
    if (found) return found;
  }
  return null;
}

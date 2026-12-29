import type { LevelData } from './leveldata';
import { houseSoon, poleSoon, vehicleSoon } from './placed';
import { crew } from './pool';
import { poleSpots } from './poles';
import { treeSoon } from './scenery';
import { Sculpt } from './sculpt';
import { Terrain } from './terrain';

/**
 * Makes the things of a level before it starts: all cores of the processor share the trees, houses, vehicles and poles,
 * and meanwhile the ground is made here. Hand that to `Level.load`. What isn't made ahead is made when it is needed.
 */
export async function ahead(d: LevelData): Promise<Terrain> {
  await crew.wake();
  const all = [...d.trees.map(treeSoon), ...d.vehicles.map(vehicleSoon), ...d.poles.flatMap((p) => poleSpots(p).map((s) => poleSoon(p, s.turn)))];
  const ground = new Terrain(d.arena, d.terrain, Sculpt.decode(d.terrain.sculpt));
  all.push(...d.houses.map((h) => houseSoon(h, ground))); // how deep they go depends on it
  await Promise.allSettled(all);
  return ground;
}

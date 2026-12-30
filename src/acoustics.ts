import * as THREE from 'three';
import type { Level } from './level';
import type { Place } from './sound';

const ROOF = [[0, 1, 0], [0.5, 1, 0.2], [-0.5, 1, -0.2], [0.2, 1, -0.5], [-0.2, 1, 0.5]].map(([x, y, z]) => new THREE.Vector3(x, y, z).normalize());
const WALLS = Array.from({ length: 8 }, (_, i) => new THREE.Vector3(Math.sin((i * Math.PI) / 4 + 0.2), 0.05, Math.cos((i * Math.PI) / 4 + 0.2)).normalize());
const HIGH = 14, WIDE = 13; // metres up to which a roof and walls count
const KEEP = 0.7; // s that an answer is used again

/** Finds out how a place sounds: whether there are a roof and walls around it, and whether they stand between two places. Trees don't count. */
export class Acoustics {
  private readonly known = new Map<string, { place: Place; time: number }>();

  constructor(private readonly level: Level) {}

  /** Around a body with its feet at `p`. */
  at(p: THREE.Vector3): Place {
    const key = `${Math.round(p.x)} ${Math.round(p.y)} ${Math.round(p.z)}`, now = performance.now() / 1000, old = this.known.get(key);
    if (old && now - old.time < KEEP) return old.place;
    if (this.known.size > 60) this.known.clear();
    const from = p.clone().setY(p.y + 1.2), { level } = this;
    let roof = 0, walls = 0, earth = 0;
    const feel = (d: THREE.Vector3, far: number): number => {
      const ground = level.terrain.raycast(from, d, far), built = level.raycastSolids(from, d, Math.min(ground, far), false);
      if (Math.min(ground, built) > far) return 0;
      if (ground < built) earth++;
      return 1;
    };
    for (const d of ROOF) roof += feel(d, HIGH) / ROOF.length;
    if (roof) for (const d of WALLS) walls += feel(d, WIDE) / WALLS.length;
    const place: Place = { inside: roof * Math.min(1, 0.2 + walls), room: earth > (ROOF.length + WALLS.length) * 0.4 ? 'tunnel' : 'room' };
    this.known.set(key, { place, time: now });
    return place;
  }

  /** Is a body with its feet at `p` inside a building? Tunnels don't count. */
  indoors(p: THREE.Vector3): boolean {
    const { inside, room } = this.at(p);
    return inside > 0.5 && room === 'room';
  }

  /** Is there no straight way for the sound from `p` to the ears of someone at `to`, not even a little higher? */
  behind(p: THREE.Vector3, to: THREE.Vector3): boolean {
    for (const up of [0.6, 2.2]) {
      const from = p.clone().setY(p.y + up), d = to.clone().setY(to.y + 1.6).sub(from), far = d.length();
      if (far < 1.5) return false;
      d.divideScalar(far);
      if (Math.min(this.level.raycastSolids(from, d, far, false), this.level.terrain.raycast(from, d, far)) > far - 0.4) return false;
    }
    return true;
  }
}

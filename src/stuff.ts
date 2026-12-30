import type * as THREE from 'three';
import type { HouseDef } from './houses';
import type { Level } from './level';
import { rgbOf, tone } from './model';
import { TEXTURES } from './paint';
import { CraftBlock, CraftPiece, HousePiece, MoverPiece, PolePiece, VehiclePiece } from './placed';
import type { VoxelPiece } from './piece';
import { TreePiece } from './scenery';
import type { TargetType } from './shapes';
import type { VoxelGrid } from './voxel';

/** What something is made of, as far as one hears it when it is hit. */
export type Stuff = 'wood' | 'metal' | 'glass';
type Known = Stuff | null; // null: stone, plaster, rubber, cloth, soil, leaves

const TARGETS: Record<TargetType, Known> = { crate: 'wood', barrel: 'metal', robot: 'metal', generator: 'metal', egg: null, totem: null };

const split = (rgb: number) => [(rgb >> 16) & 255, (rgb >> 8) & 255, rgb & 255];
/** How far a colour is from another one that may be lighter or darker. */
function unlike(rgb: number, of: number): number {
  const a = split(rgb), b = split(of), k = Math.min(1.35, Math.max(0.5, (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / (b[0] ** 2 + b[1] ** 2 + b[2] ** 2 || 1)));
  return Math.hypot(...a.map((v, i) => v - Math.min(255, b[i] * k)));
}
/** For what only has a colour: brown is wood, and grey without any warmth is metal. */
function byColor(rgb: number): Known {
  const [r, g, b] = split(rgb), most = Math.max(r, g, b), least = Math.min(r, g, b), grey = 1 - least / (most || 1);
  if (r > g && g > b) {
    const hue = (60 * (g - b)) / (r - b);
    if (hue > 17 && hue < 42 && grey > 0.28 && grey < 0.8 && most < 210) return 'wood';
  }
  return grey < 0.22 && b >= r - 4 && most > 40 ? 'metal' : null;
}

/** The colours in a house and what they stand for, see houses.ts. The first ones win where two are alike. */
function houseColors(d: HouseDef): [number, Known][] {
  const siding: Record<HouseDef['type'], Known> = { bungalow: 'wood', homestead: 'wood', spanish: null, factory: 'metal' };
  const roof: Record<HouseDef['type'], Known> = { bungalow: null, homestead: 'metal', spanish: null, factory: 'metal' };
  return [
    [rgbOf(d.color), siding[d.type]], [0xe4d9c4, null], [0xd9dad6, null], [0x9a9a96, null], [0x83817a, null], [0x8c4a35, null], [0xa9674a, null], [0x9a8f82, null], [0xa8a49a, null], [0xb06a4a, null], [0xa89c8a, null],
    [0x7a5433, 'wood'], [0x54382a, 'wood'], [rgbOf(d.color2), d.type === 'factory' ? 'metal' : 'wood'], [rgbOf(d.color3), roof[d.type]], [0xd9772b, 'metal'],
    [0xb9bec2, 'metal'], [0xc9ccce, 'metal'], [0xdfe3e5, 'metal'], [0x8f979c, 'metal'], [0x7c8388, 'metal'], [0xd8d2c2, 'wood'], [0xecebe6, null],
  ];
}
const houses = new WeakMap<HouseDef, [number, Known][]>();
function inHouse(d: HouseDef, rgb: number): Known {
  let all = houses.get(d);
  if (!all) houses.set(d, (all = houseColors(d)));
  let best = 14, is: Known = null;
  for (const [c, what] of all) {
    const off = unlike(rgb, c);
    if (off < best - 0.5) [best, is] = [off, what];
  }
  return is;
}

const TYRES = [1, 1.25].map((k) => tone(0x1a1a1c, k) & 0xffffff);
function ofPiece(level: Level, p: VoxelPiece, x: number, y: number, z: number): Known {
  if (p.isGlass(x, y, z)) return 'glass';
  if (p instanceof TreePiece) return p.isWood(x, y, z) ? 'wood' : null;
  const rgb = p.colorAt(x, y, z);
  if (p instanceof HousePiece) return inHouse(p.def, rgb);
  if (p instanceof VehiclePiece) return !p.burnt && TYRES.includes(rgb) ? null : 'metal';
  if (p instanceof PolePiece) return byColor(rgbOf(p.def.color)) === 'wood' ? 'wood' : 'metal';
  if (p instanceof CraftBlock || p instanceof CraftPiece || p instanceof MoverPiece) return byColor(rgb) ?? (p.def.breaks === 'explodes' ? 'metal' : null);
  const { line } = p.from;
  return line !== undefined && level.data.designs[level.data.lines[line]?.design]?.kind === 'wood' ? 'wood' : null;
}

/** What a bullet that is `p` metres into something has hit. Ask before it breaks. */
export function stuffAt(level: Level, p: THREE.Vector3): Known {
  let near = Infinity, is: Known = null;
  /** The voxel that is closest to the bullet, unless that is farther away than from one voxel to the next. */
  const look = (g: VoxelGrid, q: THREE.Vector3, what: (x: number, y: number, z: number) => Known) => {
    const { origin: o, cell: s } = g, far = Math.max(0.08, 0.9 * s.x), n = Math.ceil(far / s.x), [X, Y, Z] = [(q.x - o.x) / s.x, (q.y - o.y) / s.y, (q.z - o.z) / s.z].map(Math.floor);
    let at: [number, number, number] | null = null;
    for (let y = Y - n; y <= Y + n; y++) for (let z = Z - n; z <= Z + n; z++) for (let x = X - n; x <= X + n; x++) {
      if (!g.solid(x, y, z)) continue;
      const d = Math.hypot(o.x + (x + 0.5) * s.x - q.x, o.y + (y + 0.5) * s.y - q.y, o.z + (z + 0.5) * s.z - q.z);
      if (d >= near || d > far) continue;
      near = d;
      at = [x, y, z];
    }
    if (at) is = what(...at);
  };
  for (const t of level.targets) if (t.alive && t.box.distanceToPoint(p) < 0.15) look(t, p, () => TARGETS[level.data.targets[t.id].type]);
  for (const q of level.scenery.near(p.x, p.z, 0.2)) if (q.alive && q.gap(p) < 0.15) look(q, q.rest(p), (x, y, z) => ofPiece(level, q, x, y, z));
  level.data.walls.forEach((d, i) => {
    const w = level.wall(i);
    if (w && w.box.distanceToPoint(p) < 0.15) look(w, p, () => (byColor(rgbOf(d.color)) === 'wood' ? 'wood' : d.door || d.tex?.colors.join() === TEXTURES.Rust.colors.join() ? 'metal' : null));
  });
  return is;
}

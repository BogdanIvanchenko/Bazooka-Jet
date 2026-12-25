import type { GroundDef } from '../ground';
import * as THREE from 'three';
import { targetShape } from '../shapes';
import type { SculptDef } from '../sculpt';
import type { BridgeDef } from '../bridges';
import type { HoleDef, RoundDef } from '../caves';
import { boxDepth, boxRotation } from '../light';
import { type CameraDef, LEVEL_VERSION, type AreaDef, type FireDef, type LightingDef, type SoftBoxDef, type SpringDef, type WeatherDef, type LevelData, type SpawnDef, type WaterDef, type TargetDef, type WallDef } from '../leveldata';

/** One object in the editor. `id` stays the same through moves, undo and redo. */
export type WallItem = { id: number; kind: 'wall' } & WallDef;
export type TargetItem = { id: number; kind: 'target' } & TargetDef;
export type SpawnItem = { id: number; kind: 'spawn' } & SpawnDef;
export type LightItem = { id: number; kind: 'light' } & SoftBoxDef;
export type FireItem = { id: number; kind: 'fire' } & FireDef;
/** A block of flowing water. */
export type SpringItem = { id: number; kind: 'spring' } & SpringDef;
/** A selected part of the ground. With h = 0 and no texture it is only a selection and is never saved. */
export type AreaItem = { id: number; kind: 'area' } & AreaDef;
/** Things that stand on the ground. */
export type Prop = WallItem | TargetItem | SpawnItem | LightItem | FireItem | SpringItem;
export type Item = Prop | AreaItem;

/** Level settings that are not objects. */
export interface Settings {
  name: string;
  arena: number;
  border: boolean;
  camera: CameraDef;
  terrainRes: number;
  ground: GroundDef | null;
  objectRes: number;
  lighting: LightingDef;
  water: WaterDef | null;
  weather: WeatherDef | null;
}

let nextId = 1;
export const newId = () => nextId++;

export const round3 = (v: number) => Math.round(v * 1000) / 1000;

export function itemsOf(d: LevelData): Item[] {
  return [
    ...d.walls.map((w): Item => ({ id: newId(), kind: 'wall', ...w })),
    ...d.targets.map((t): Item => ({ id: newId(), kind: 'target', ...t })),
    ...d.terrain.areas.map((a): Item => ({ id: newId(), kind: 'area', ...a, points: a.points.map(([x, z]) => [x, z]) })),
    ...d.spawns.map((s): Item => ({ id: newId(), kind: 'spawn', ...s })),
    ...d.softBoxes.map((b): Item => ({ id: newId(), kind: 'light', ...b })),
    ...d.fires.map((f): Item => ({ id: newId(), kind: 'fire', ...f })),
    ...d.springs.map((s): Item => ({ id: newId(), kind: 'spring', ...s })),
  ];
}

export function areaDefs(items: Item[]): AreaDef[] {
  return items.filter((i): i is AreaItem => i.kind === 'area' && (i.h !== 0 || !!i.tex)).map((a) => ({ x: a.x, z: a.z, h: a.h, slope: a.slope, points: a.points, ...(a.tex && { tex: a.tex }) }));
}

export function toLevel(s: Settings, items: Item[], sculpt: SculptDef, bridges: BridgeDef[], holes: HoleDef[], rounds: RoundDef[]): LevelData {
  const at = (i: Prop) => (i.y === undefined ? {} : { y: i.y });
  const d: LevelData = {
    version: LEVEL_VERSION, name: s.name, arena: s.arena, border: s.border, camera: s.camera, objectRes: s.objectRes,
    terrain: { res: s.terrainRes, ...(s.ground && { ground: s.ground }), areas: areaDefs(items), sculpt, bridges, holes, rounds }, walls: [], targets: [], spawns: [], softBoxes: [], water: s.water, weather: s.weather, fires: [], springs: [], lighting: s.lighting,
  };
  for (const i of items) {
    if (i.kind === 'wall') d.walls.push({ x: i.x, z: i.z, sx: i.sx, sz: i.sz, h: i.h, color: i.color, ...(i.glow && { glow: i.glow }), ...(i.trim === false && { trim: i.trim }), ...(i.tex && { tex: i.tex }), ...at(i) });
    else if (i.kind === 'target') d.targets.push({ type: i.type, x: i.x, z: i.z, rot: i.rot, ...(i.tex && { tex: i.tex }), ...at(i) });
    else if (i.kind === 'spawn') d.spawns.push({ x: i.x, z: i.z, ...at(i) });
    else if (i.kind === 'light') {
      const { id: _id, kind: _kind, ...def } = i;
      d.softBoxes.push(def);
    } else if (i.kind === 'fire') {
      const { id: _id, kind: _kind, ...def } = i;
      d.fires.push(def);
    } else if (i.kind === 'spring') {
      const { id: _id, kind: _kind, ...def } = i;
      d.springs.push(def);
    }
  }
  return d;
}

/** Width, height and depth of an item, metres (an area has no height of its own). */
export function itemSize(i: Item): { x: number; y: number; z: number } {
  if (i.kind === 'wall') return { x: i.sx, y: i.h, z: i.sz };
  if (i.kind === 'spawn') return { x: 0.8, y: 1.8, z: 0.8 };
  if (i.kind === 'fire') return { x: i.w, y: i.h, z: i.w };
  if (i.kind === 'spring') return { x: i.sx, y: i.h, z: i.sz };
  if (i.kind === 'light') {
    const m = new THREE.Matrix4().makeRotationFromEuler(boxRotation(i)).elements, h = boxDepth(i);
    const along = (k: number) => Math.abs(m[k]) * i.w + Math.abs(m[4 + k]) * h + Math.abs(m[8 + k]) * i.d;
    return { x: along(0), y: along(1), z: along(2) };
  }
  if (i.kind === 'area') {
    let x = 0, z = 0;
    for (const q of i.points) {
      x = Math.max(x, Math.abs(q[0]));
      z = Math.max(z, Math.abs(q[1]));
    }
    return { x: 2 * x, y: 0, z: 2 * z };
  }
  const s = targetShape(i.type, i.rot); // size at the reference resolution of 12 voxels per metre
  return { x: s.nx / 12, y: s.ny / 12, z: s.nz / 12 };
}

/** `y` is the height of the ground the item stands on. */
export function itemBox(i: Item, out = new THREE.Box3(), y = 0): THREE.Box3 {
  const s = itemSize(i);
  if (i.kind === 'light') y += i.up - s.y / 2; // it hangs in the air
  if (i.kind === 'spring') y += i.up;
  out.min.set(i.x - s.x / 2, y, i.z - s.z / 2);
  out.max.set(i.x + s.x / 2, y + s.y, i.z + s.z / 2);
  return out;
}

export function itemName(i: Item): string {
  if (i.kind === 'wall') return 'Wall';
  if (i.kind === 'spawn') return 'Player spawn';
  if (i.kind === 'light') return i.lantern ? 'Lantern' : 'Soft box';
  if (i.kind === 'area') return i.h > 0 ? 'Raised ground' : i.h < 0 ? 'Lowered ground' : i.tex ? 'Painted ground' : 'Selected ground';
  if (i.kind === 'fire') return 'Fire';
  if (i.kind === 'spring') return 'Water block';
  return targetShape(i.type).name;
}

/** Quarter turn around (cx, cz), the same way as a positive three.js Y rotation. */
export function turnItem(i: Item, cx: number, cz: number) {
  const dx = i.x - cx, dz = i.z - cz;
  i.x = round3(cx + dz);
  i.z = round3(cz - dx);
  if (i.kind === 'wall' || i.kind === 'spring') [i.sx, i.sz] = [i.sz, i.sx];
  if (i.kind === 'area') i.points = i.points.map(([x, z]) => [z, round3(-x)]);
  if (i.kind === 'light') i.turn = (i.turn + 90) % 360;
  if (i.kind === 'target') i.rot = (i.rot + 1) % 4;
}

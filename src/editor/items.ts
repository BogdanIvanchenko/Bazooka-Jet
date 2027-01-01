import type { GroundDef } from '../ground';
import * as THREE from 'three';
import { targetShape } from '../shapes';
import { TREE_NAMES, type TreeDef } from '../tree';
import { HOUSE_NAMES, type HouseDef } from '../houses';
import { VEHICLE_NAMES, type VehicleDef } from '../vehicles';
import { madeCraft, madeHouse, madeVehicle } from '../placed';
import type { CraftSpot } from '../craft';
import { library } from './library';
import type { Model } from '../model';
import { treeModel } from '../scenery';
import { boxDepth, boxRotation } from '../light';
import { turnDoor } from '../door';
import { mapRule, type RefField, type RefKind, type RuleDef } from '../rules';
import type { EditRule } from './rulecards';
import type { SkyDef } from '../sky';
import { ladderBox, type LadderDef } from '../ladders';
import { type CameraDef, LEVEL_VERSION, type AreaDef, type FireDef, type LightingDef, type SoftBoxDef, type SpringDef, type WeatherDef, type ZoneDef, type LevelData, type SpawnDef, type EnemyDef, type WaterDef, type TargetDef, type TerrainDef, type WallDef } from '../leveldata';

/** One object in the editor. `id` stays the same through moves, undo and redo. */
export type WallItem = { id: number; kind: 'wall' } & WallDef;
export type TargetItem = { id: number; kind: 'target' } & TargetDef;
export type TreeItem = { id: number; kind: 'tree' } & TreeDef;
export type HouseItem = { id: number; kind: 'house' } & HouseDef;
export type VehicleItem = { id: number; kind: 'vehicle' } & VehicleDef;
/** A model from the library. */
export type CraftItem = { id: number; kind: 'craft' } & CraftSpot;
export type SpawnItem = { id: number; kind: 'spawn' } & SpawnDef;
export type EnemyItem = { id: number; kind: 'enemy' } & EnemyDef;
export type LightItem = { id: number; kind: 'light' } & SoftBoxDef;
export type FireItem = { id: number; kind: 'fire' } & FireDef;
/** A block of flowing water. */
export type SpringItem = { id: number; kind: 'spring' } & SpringDef;
export type LadderItem = { id: number; kind: 'ladder' } & LadderDef;
/** A trigger zone. */
export type ZoneItem = { id: number; kind: 'zone' } & ZoneDef;
/** A selected part of the ground. With h = 0 and no texture it is only a selection and is never saved. */
export type AreaItem = { id: number; kind: 'area' } & AreaDef;
/** Things that stand on the ground. */
export type Prop = WallItem | TargetItem | TreeItem | HouseItem | VehicleItem | CraftItem | SpawnItem | EnemyItem | LightItem | FireItem | SpringItem | LadderItem | ZoneItem;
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
  lighting: LightingDef; // of `time`
  time: string;
  times: Record<string, LightingDef>; // the other changed ones
  day: number; // minutes, see LevelData
  water: WaterDef | null;
  weather: WeatherDef | null;
  sky: SkyDef | null;
}

let nextId = 1;
export const newId = () => nextId++;

export const round3 = (v: number) => Math.round(v * 1000) / 1000;

export function itemsOf(d: LevelData): Item[] {
  return [
    ...d.walls.map((w): Item => ({ id: newId(), kind: 'wall', ...w })),
    ...d.targets.map((t): Item => ({ id: newId(), kind: 'target', ...t })),
    ...d.trees.map((t): Item => ({ id: newId(), kind: 'tree', ...t })),
    ...d.houses.map((h): Item => ({ id: newId(), kind: 'house', ...h })),
    ...d.vehicles.map((v): Item => ({ id: newId(), kind: 'vehicle', ...v })),
    ...library.adopt(d.models, d.crafts).map((c): Item => ({ id: newId(), kind: 'craft', ...c })),
    ...d.terrain.areas.map((a): Item => ({ id: newId(), kind: 'area', ...a, points: a.points.map(([x, z]) => [x, z]) })),
    ...d.spawns.map((s): Item => ({ id: newId(), kind: 'spawn', ...s })),
    ...d.enemies.map((e): Item => ({ id: newId(), kind: 'enemy', ...e })),
    ...d.softBoxes.map((b): Item => ({ id: newId(), kind: 'light', ...b })),
    ...d.fires.map((f): Item => ({ id: newId(), kind: 'fire', ...f })),
    ...d.springs.map((s): Item => ({ id: newId(), kind: 'spring', ...s })),
    ...d.ladders.map((l): Item => ({ id: newId(), kind: 'ladder', ...l })),
    ...d.zones.map((z): Item => ({ id: newId(), kind: 'zone', ...z })),
  ];
}

/** The rules of a level, pointing at the ids of `items` (all that itemsOf gave). */
export function rulesOf(d: LevelData, items: Item[]): EditRule[] {
  const ids = new Map(places(items).map(([id, ref]) => [ref, id]));
  return d.rules.map((r) => ({ ...mapRule(r, (ref) => ids.get(String(ref)) ?? null), id: newId() }));
}

/** Where each item ends up in the level file, such as "wall:3". */
function places(items: Item[]): [number, string][] {
  const n = new Map<string, number>();
  return items.map((i) => {
    const k = n.get(i.kind) ?? 0;
    n.set(i.kind, k + 1);
    return [i.id, `${i.kind}:${k}`];
  });
}

/** Names that tell items apart: "Wall 3". */
export function itemLabels(items: Item[]): Map<number, string> {
  const n = new Map<string, number>();
  return new Map(items.map((i) => {
    const name = itemName(i), k = (n.get(name) ?? 0) + 1;
    n.set(name, k);
    return [i.id, i.kind === 'zone' ? name : `${name} ${k}`];
  }));
}

export function areaDefs(items: Item[]): AreaDef[] {
  return items.filter((i): i is AreaItem => i.kind === 'area' && (i.h !== 0 || !!i.tex)).map((a) => ({ x: a.x, z: a.z, h: a.h, slope: a.slope, points: a.points, ...(a.tex && { tex: a.tex }) }));
}

/** What the editor keeps besides the objects. */
export type Extras = Omit<TerrainDef, 'res' | 'ground' | 'areas'> & Pick<LevelData, 'patches' | 'lines' | 'designs' | 'poles'>;

export function toLevel(s: Settings, items: Item[], { patches, lines, designs, poles, ...ground }: Extras, rules: EditRule[]): LevelData {
  const refs = new Map(places(items));
  const at = (i: Prop) => (i.y === undefined ? {} : { y: i.y });
  const d: LevelData = {
    version: LEVEL_VERSION, name: s.name, arena: s.arena, border: s.border, camera: s.camera, objectRes: s.objectRes,
    terrain: { res: s.terrainRes, ...(s.ground && { ground: s.ground }), areas: areaDefs(items), ...ground }, patches, lines, designs, poles, walls: [], targets: [], trees: [], houses: [], vehicles: [], models: craftsIn(items).map((id) => library.get(id)!), crafts: [], spawns: [], enemies: [], softBoxes: [], water: s.water, weather: s.weather, sky: s.sky, fires: [], springs: [], ladders: [], zones: [], lighting: s.lighting, time: s.time, times: s.times, day: s.day,
    rules: rules.map(({ id: _id, ...r }): RuleDef => mapRule(r, (id) => refs.get(Number(id)) ?? null)),
  };
  for (const i of items) {
    if (i.kind === 'wall') d.walls.push({ x: i.x, z: i.z, sx: i.sx, sz: i.sz, h: i.h, color: i.color, ...(i.glow && { glow: i.glow }), ...(i.trim === false && { trim: i.trim }), ...(i.strong && { strong: i.strong }), ...(i.door && { door: i.door }), ...(i.tex && { tex: i.tex }), ...at(i) });
    else if (i.kind === 'target') d.targets.push({ type: i.type, x: i.x, z: i.z, rot: i.rot, ...(i.tex && { tex: i.tex }), ...at(i) });
    else if (i.kind === 'tree') {
      const { id: _id, kind: _kind, ...def } = i;
      d.trees.push(def);
    } else if (i.kind === 'house') {
      const { id: _id, kind: _kind, ...def } = i;
      d.houses.push(def);
    } else if (i.kind === 'vehicle') {
      const { id: _id, kind: _kind, ...def } = i;
      d.vehicles.push(def);
    } else if (i.kind === 'craft') {
      const { id: _id, kind: _kind, ...def } = i;
      d.crafts.push(def);
    } else if (i.kind === 'spawn') d.spawns.push({ x: i.x, z: i.z, ...at(i) });
    else if (i.kind === 'enemy') {
      const { id: _id, kind: _kind, ...def } = i;
      d.enemies.push(def);
    } else if (i.kind === 'light') {
      const { id: _id, kind: _kind, ...def } = i;
      d.softBoxes.push(def);
    } else if (i.kind === 'fire') {
      const { id: _id, kind: _kind, ...def } = i;
      d.fires.push(def);
    } else if (i.kind === 'spring') {
      const { id: _id, kind: _kind, ...def } = i;
      d.springs.push(def);
    } else if (i.kind === 'ladder') {
      const { id: _id, kind: _kind, ...def } = i;
      d.ladders.push(def);
    } else if (i.kind === 'zone') {
      const { id: _id, kind: _kind, ...def } = i;
      d.zones.push(def);
    }
  }
  return d;
}

/** The models that stand in a level, each once. */
export const craftsIn = (items: Item[]): string[] => [...new Set(items.filter((i): i is CraftItem => i.kind === 'craft').map((i) => i.model))];

/** Can a rule's field point at this item? */
export const refFits = (f: RefField, i: Item) => f.of.includes(i.kind as RefKind) && (!f.doors || (i.kind === 'wall' && !!i.door)) && (!f.moves || movesOf(i).length > 0);
/** The names of the movements that a model has. */
export const movesOf = (i: Item): string[] => (i.kind === 'craft' ? [...new Set(library.get(i.model)!.moves.map((m) => m.name))] : []);

/** The voxels of a tree, house, vehicle or model; undefined for other things. */
export const modelOf = (i: Item): Model | undefined => (i.kind === 'tree' ? treeModel(i).shape : i.kind === 'house' ? madeHouse(i, 0).shape : i.kind === 'vehicle' ? madeVehicle(i).shape : i.kind === 'craft' ? madeCraft(library.get(i.model)!, i.turn).whole : undefined);
/** Is it turned by a quarter, so that its width runs along z? */
export const sideways = (h: HouseDef) => h.rot % 2 === 1;

/** Width, height and depth of an item, metres (an area has no height of its own). */
export function itemSize(i: Item): { x: number; y: number; z: number } {
  if (i.kind === 'wall') return { x: i.sx, y: i.h, z: i.sz };
  if (i.kind === 'tree' || i.kind === 'house' || i.kind === 'vehicle' || i.kind === 'craft') {
    const s = modelOf(i)!;
    return { x: s.nx * s.voxel, y: s.ny * s.voxel - s.y, z: s.nz * s.voxel };
  }
  if (i.kind === 'spawn' || i.kind === 'enemy') return { x: 0.8, y: 1.8, z: 0.8 };
  if (i.kind === 'fire') return { x: i.w, y: i.h, z: i.w };
  if (i.kind === 'spring') return { x: i.sx, y: i.h, z: i.sz };
  if (i.kind === 'ladder') return ladderBox(i).getSize(new THREE.Vector3());
  if (i.kind === 'light') {
    const m = new THREE.Matrix4().makeRotationFromEuler(boxRotation(i)).elements, h = boxDepth(i);
    const along = (k: number) => Math.abs(m[k]) * i.w + Math.abs(m[4 + k]) * h + Math.abs(m[8 + k]) * i.d;
    return { x: along(0), y: along(1), z: along(2) };
  }
  if (i.kind === 'area' || i.kind === 'zone') {
    let x = 0, z = 0;
    for (const q of i.points) {
      x = Math.max(x, Math.abs(q[0]));
      z = Math.max(z, Math.abs(q[1]));
    }
    return { x: 2 * x, y: i.kind === 'zone' ? i.h : 0, z: 2 * z };
  }
  const s = targetShape(i.type, i.rot); // size at the reference resolution of 12 voxels per metre
  return { x: s.nx / 12, y: s.ny / 12, z: s.nz / 12 };
}

/** The part of an item that is in the way of others: of a tree only its trunk, of a house not its eaves. */
export function itemFoot(i: Item, out = new THREE.Box3(), y = 0): THREE.Box3 {
  if (i.kind === 'house') {
    const [w, d] = sideways(i) ? [i.d, i.w] : [i.w, i.d];
    out.min.set(i.x - w / 2, y, i.z - d / 2);
    out.max.set(i.x + w / 2, y + itemSize(i).y, i.z + d / 2);
    return out;
  }
  if (i.kind !== 'tree') return itemBox(i, out, y);
  const r = i.trunk / 2;
  out.min.set(i.x - r, y, i.z - r);
  out.max.set(i.x + r, y + (i.fallen ? i.trunk + 0.2 : i.h * 0.8), i.z + r);
  return out;
}

/** `y` is the height of the ground the item stands on. */
export function itemBox(i: Item, out = new THREE.Box3(), y = 0): THREE.Box3 {
  if (i.kind === 'ladder') return ladderBox(i, out).translate(new THREE.Vector3(i.x, y + i.up, i.z)); // its foot isn't in the middle
  const s = itemSize(i);
  if (i.kind === 'light') y += i.up - s.y / 2; // it hangs in the air
  if (i.kind === 'spring' || i.kind === 'craft') y += i.up;
  out.min.set(i.x - s.x / 2, y, i.z - s.z / 2);
  out.max.set(i.x + s.x / 2, y + s.y, i.z + s.z / 2);
  const m = modelOf(i);
  if (m) { // it isn't the same on all sides
    out.translate(new THREE.Vector3(s.x / 2 - m.x, 0, s.z / 2 - m.z));
  }
  return out;
}

export function itemName(i: Item): string {
  if (i.kind === 'wall') return i.door ? 'Door' : 'Wall';
  if (i.kind === 'spawn') return 'Player spawn';
  if (i.kind === 'enemy') return 'Enemy';
  if (i.kind === 'light') return i.lantern ? 'Lantern' : 'Soft box';
  if (i.kind === 'area') return i.h > 0 ? 'Raised ground' : i.h < 0 ? 'Lowered ground' : i.tex ? 'Painted ground' : 'Selected ground';
  if (i.kind === 'fire') return 'Fire';
  if (i.kind === 'spring') return 'Water block';
  if (i.kind === 'ladder') return i.look === 'rope' ? 'Rope' : i.leaning ? 'Leaning ladder' : 'Ladder';
  if (i.kind === 'zone') return i.name;
  if (i.kind === 'tree') return TREE_NAMES[i.type];
  if (i.kind === 'house') return HOUSE_NAMES[i.type];
  if (i.kind === 'vehicle') return VEHICLE_NAMES[i.type];
  if (i.kind === 'craft') return library.get(i.model)!.name;
  return targetShape(i.type).name;
}

/** Quarter turn around (cx, cz), the same way as a positive three.js Y rotation. */
export function turnItem(i: Item, cx: number, cz: number) {
  const dx = i.x - cx, dz = i.z - cz;
  i.x = round3(cx + dz);
  i.z = round3(cz - dx);
  if (i.kind === 'wall') turnDoor(i);
  if (i.kind === 'wall' || i.kind === 'spring') [i.sx, i.sz] = [i.sz, i.sx];
  if (i.kind === 'area' || i.kind === 'zone') i.points = i.points.map(([x, z]) => [z, round3(-x)]);
  if (i.kind === 'light') i.turn = (i.turn + 90) % 360;
  if (i.kind === 'tree' || i.kind === 'vehicle' || i.kind === 'craft' || i.kind === 'ladder' || i.kind === 'enemy') i.turn = (i.turn + 90) % 360;
  if (i.kind === 'target' || i.kind === 'house') i.rot = (i.rot + 1) % 4;
}

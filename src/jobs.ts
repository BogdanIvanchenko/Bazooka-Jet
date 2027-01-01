import * as THREE from 'three';
import { addSway, treeShape, trunkOf } from './growth';
import { fallParts, type FallJob, type FallPart } from './chunks';
import { hiddenIn } from './hidden';
import { houseModel, type HouseDef } from './houses';
import type { Model } from './model';
import { meshOf } from './piece';
import { poleModel, type PoleDef } from './poles';
import { make, type Room, type SoundKind, type Wave } from './synth';
import { Maker, type Fine } from './simpler';
import type { TreeLook } from './tree';
import { vehicleModel, type VehicleDef } from './vehicles';
import { VoxelGeometry } from './voxel';

/**
 * Work that other processor cores do, see pool.ts. It depends on nothing but what is in the job, and nothing here may
 * need the page: no materials, no settings, no DOM.
 */

/** Makes a model with its mesh. */
export type ModelJob =
  | { do: 'tree'; look: TreeLook; slope: number }
  | { do: 'house'; def: HouseDef; deep: number }
  | { do: 'vehicle'; def: VehicleDef }
  | { do: 'pole'; def: PoleDef; turn: number };
/** Makes the simpler versions of something, for far away. */
export interface SimplerJob { do: 'simpler'; fine: Fine }
/** Makes a sound. */
export interface SoundJob { do: 'sound'; what: SoundKind | Room }
export type Job = ModelJob | SimplerJob | SoundJob | FallJob;

export interface MadeFall {
  parts: (Omit<FallPart, 'geometry'> & { mesh: Packed })[];
  centre: number[]; // of its mass
  count: number; // voxels
}

export interface MadeModel {
  shape: Model;
  mesh: Packed;
  simple: Packed[]; // empty for what is always drawn in full
  trunk: Float32Array | null; // of trees, see trunkOf
}
export type Result<J extends Job> = J extends SoundJob ? Wave[] : J extends SimplerJob ? Packed[] : J extends FallJob ? MadeFall : MadeModel;
type Made = MadeModel | MadeFall | Packed[] | Wave[];

/** A mesh on its way between two cores. */
export interface Packed {
  parts: { name: string; size: number; array: THREE.TypedArray; share: boolean; half: boolean }[]; // `share`: whole numbers that stand for 0 to 1; `half`: decimals of 16 bits, which look like whole numbers too
  sides: number;
  blocks?: Uint32Array; // see VoxelGeometry
  outer?: number;
  middle: number[];
  radius: number;
}
function pack(g: THREE.BufferGeometry): Packed {
  const { center, radius } = g.boundingSphere!;
  return { parts: Object.entries(g.attributes).map(([name, a]) => ({ name, size: a.itemSize, array: a.array, share: a.normalized, half: a instanceof THREE.Float16BufferAttribute })), sides: (g as VoxelGeometry).sides, ...g.userData, middle: center.toArray(), radius };
}
export function unpack(p: Packed): THREE.BufferGeometry {
  const g = new VoxelGeometry(p.sides);
  for (const { name, size, array, share, half } of p.parts) g.setAttribute(name, half ? new THREE.Float16BufferAttribute(array as Uint16Array, size) : new THREE.BufferAttribute(array, size, share));
  if (p.blocks) g.userData.blocks = p.blocks;
  if (p.outer !== undefined) g.userData.outer = p.outer;
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3().fromArray(p.middle), p.radius);
  return g;
}

function simpler(f: Fine): THREE.BufferGeometry[] {
  const m = new Maker(f);
  while (!m.work(Infinity));
  return m.made;
}
const fineOf = (s: Model, airy: boolean): Fine => ({ cells: s.cells, nx: s.nx, ny: s.ny, nz: s.nz, voxel: s.voxel, burnt: null, airy });
const plain = (shape: Model, far: boolean, hidden: Uint8Array | null = null): MadeModel => ({ shape, mesh: pack(meshOf(shape, hidden)), simple: far ? simpler(fineOf(shape, false)).map(pack) : [], trunk: null });

export function work(j: Job): Made {
  switch (j.do) {
    case 'tree': {
      const shape = treeShape(j.look, j.slope), dress = (g: THREE.BufferGeometry) => pack(addSway(g, shape, j.look.sway));
      return { shape, mesh: dress(meshOf(shape)), simple: simpler(fineOf(shape, true)).map(dress), trunk: trunkOf(shape) };
    }
    case 'house': {
      const shape = houseModel(j.def, j.deep);
      return plain(shape, true, hiddenIn(shape));
    }
    case 'vehicle': return plain(vehicleModel(j.def), true);
    case 'pole': return plain(poleModel(j.def, j.turn), false);
    case 'sound': return make(j.what);
    case 'simpler': return simpler(j.fine).map(pack);
    case 'fall': {
      const { parts, ...rest } = fallParts(j);
      return { ...rest, parts: parts.map(({ geometry, ...p }) => ({ ...p, mesh: pack(geometry) })) };
    }
  }
}

/** The memory of a result, which is handed over instead of copied. */
export function memoryOf(r: Made): ArrayBuffer[] {
  if (Array.isArray(r) && r[0] instanceof Float32Array) return (r as Wave[]).map((w) => w.buffer);
  const falls = !Array.isArray(r) && 'parts' in r ? r.parts : null, meshes = Array.isArray(r) ? (r as Packed[]) : 'parts' in r ? r.parts.map((p) => p.mesh) : [r.mesh, ...r.simple], all: THREE.TypedArray[] = meshes.flatMap((m) => [...(m.blocks ? [m.blocks] : []), ...m.parts.map((p) => p.array)]);
  if (falls) all.push(...falls.flatMap((p) => [p.at, p.color, p.probes]));
  else if (!Array.isArray(r) && 'shape' in r) all.push(r.shape.cells, ...(r.trunk ? [r.trunk] : []));
  return [...new Set(all.map((a) => a.buffer as ArrayBuffer))];
}

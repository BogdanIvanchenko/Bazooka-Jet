import * as THREE from 'three';
import { addSway, treeShape, trunkOf } from './growth';
import { houseModel, type HouseDef } from './houses';
import type { Model } from './model';
import { meshOf } from './piece';
import { poleModel, type PoleDef } from './poles';
import { make, type Room, type SoundKind, type Wave } from './synth';
import { Maker, type Fine } from './simpler';
import type { TreeLook } from './tree';
import { vehicleModel, type VehicleDef } from './vehicles';

/**
 * Work that other processor cores do, see pool.ts. It depends on nothing but what is in the job, and nothing here may
 * need the page: no materials, no settings, no DOM.
 */

/** Makes a model with its mesh. */
export type ModelJob =
  | { do: 'tree'; look: TreeLook }
  | { do: 'house'; def: HouseDef; deep: number }
  | { do: 'vehicle'; def: VehicleDef }
  | { do: 'pole'; def: PoleDef; turn: number };
/** Makes the simpler versions of something, for far away. */
export interface SimplerJob { do: 'simpler'; fine: Fine }
/** Makes a sound. */
export interface SoundJob { do: 'sound'; what: SoundKind | Room }
export type Job = ModelJob | SimplerJob | SoundJob;

export interface MadeModel {
  shape: Model;
  mesh: Packed;
  simple: Packed[]; // empty for what is always drawn in full
  trunk: Float32Array | null; // of trees, see trunkOf
}
export type Result<J extends Job> = J extends SoundJob ? Wave[] : J extends SimplerJob ? Packed[] : MadeModel;
type Made = MadeModel | Packed[] | Wave[];

/** A mesh on its way between two cores. */
export interface Packed {
  parts: { name: string; size: number; array: THREE.TypedArray }[];
  index: THREE.TypedArray;
  middle: number[];
  radius: number;
}
function pack(g: THREE.BufferGeometry): Packed {
  const { center, radius } = g.boundingSphere!;
  return { parts: Object.entries(g.attributes).map(([name, a]) => ({ name, size: a.itemSize, array: a.array })), index: g.index!.array, middle: center.toArray(), radius };
}
export function unpack(p: Packed): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  for (const { name, size, array } of p.parts) g.setAttribute(name, new THREE.BufferAttribute(array, size));
  g.setIndex(new THREE.BufferAttribute(p.index, 1));
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3().fromArray(p.middle), p.radius);
  return g;
}

function simpler(f: Fine): THREE.BufferGeometry[] {
  const m = new Maker(f);
  while (!m.work(Infinity));
  return m.made;
}
const fineOf = (s: Model, airy: boolean): Fine => ({ cells: s.cells, nx: s.nx, ny: s.ny, nz: s.nz, voxel: s.voxel, burnt: null, airy });
const plain = (shape: Model, far: boolean): MadeModel => ({ shape, mesh: pack(meshOf(shape)), simple: far ? simpler(fineOf(shape, false)).map(pack) : [], trunk: null });

export function work(j: Job): Made {
  switch (j.do) {
    case 'tree': {
      const shape = treeShape(j.look), dress = (g: THREE.BufferGeometry) => pack(addSway(g, shape, j.look.sway));
      return { shape, mesh: dress(meshOf(shape)), simple: simpler(fineOf(shape, true)).map(dress), trunk: trunkOf(shape) };
    }
    case 'house': return plain(houseModel(j.def, j.deep), true);
    case 'vehicle': return plain(vehicleModel(j.def), true);
    case 'pole': return plain(poleModel(j.def, j.turn), false);
    case 'sound': return make(j.what);
    case 'simpler': return simpler(j.fine).map(pack);
  }
}

/** The memory of a result, which is handed over instead of copied. */
export function memoryOf(r: Made): ArrayBuffer[] {
  if (Array.isArray(r) && r[0] instanceof Float32Array) return (r as Wave[]).map((w) => w.buffer);
  const meshes = Array.isArray(r) ? (r as Packed[]) : [r.mesh, ...r.simple], all = meshes.flatMap((m) => [m.index, ...m.parts.map((p) => p.array)]);
  if (!Array.isArray(r)) all.push(r.shape.cells, ...(r.trunk ? [r.trunk] : []));
  return [...new Set(all.map((a) => a.buffer as ArrayBuffer))];
}

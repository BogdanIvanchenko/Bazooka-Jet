import * as THREE from 'three';
import { SOFT, addSway, type TreeShape } from './growth';
import { VoxelPiece } from './piece';

/** What a falling tree or pole breaks into. Other processor cores make this, see jobs.ts, so nothing here needs the page. */
export interface FallJob { do: 'fall'; shape: TreeShape; sway: number; from: number[] } // `from`: the corner of the grid, seen from where the trunk broke
export interface FallPart {
  geometry: THREE.BufferGeometry;
  at: Float32Array; // x, y, z of its voxels from the place where the trunk broke
  color: Uint32Array;
  probes: Uint32Array; // some of them, which feel for the ground
  wood: boolean;
}

const CHUNK = 12; // voxels: the size of the blocks it breaks into

export function fallParts({ shape: s, sway, from }: FallJob): { parts: FallPart[]; centre: number[]; count: number } {
  const v = s.voxel, n = CHUNK, piece = new VoxelPiece(s.cells, s, new THREE.Vector3(), v, {}, null), blocks = new Map<number, number[]>(), centre = [0, 0, 0];
  let count = 0;
  for (let y = 0, i = 0; y < s.ny; y++) for (let z = 0; z < s.nz; z++) for (let x = 0; x < s.nx; x++, i++) {
    if (!s.cells[i]) continue;
    const k = Math.floor(x / n) + 64 * (Math.floor(y / n) + 64 * Math.floor(z / n)), list = blocks.get(k);
    if (list) list.push(i);
    else blocks.set(k, [i]);
    count++;
  }
  const parts = [...blocks].map(([k, list]): FallPart => {
    const x0 = (k % 64) * n, y0 = (Math.floor(k / 64) % 64) * n, z0 = Math.floor(k / 4096) * n, at = new Float32Array(3 * list.length), color = new Uint32Array(list.length), probes: number[] = [];
    let wood = false;
    list.forEach((i, j) => {
      at[3 * j] = from[0] + ((i % s.nx) + 0.5) * v;
      at[3 * j + 1] = from[1] + (Math.floor(i / (s.nx * s.nz)) + 0.5) * v;
      at[3 * j + 2] = from[2] + ((Math.floor(i / s.nx) % s.nz) + 0.5) * v;
      for (let a = 0; a < 3; a++) centre[a] += at[3 * j + a];
      color[j] = s.cells[i] & 0xffffff;
      wood ||= !(s.cells[i] & SOFT);
    });
    for (let i = 0, every = Math.max(1, Math.floor(list.length / 12)); i < list.length; i += every) probes.push(i * 3);
    return { geometry: addSway(piece.geometry(x0, x0 + n, y0, y0 + n, z0, z0 + n), s, sway), at, color, probes: Uint32Array.from(probes), wood };
  });
  return { parts, centre: centre.map((c) => c / (count || 1)), count };
}

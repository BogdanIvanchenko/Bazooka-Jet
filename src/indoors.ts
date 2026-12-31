import type * as THREE from 'three';
import { cut } from './cutaway';
import type { VoxelPiece } from './piece';
import type { VoxelGeometry } from './voxel';

/**
 * More than half of what a house is made of is inside of it. From far away that isn't drawn: the mesh of a house begins with the sides that can be
 * seen from outside (see hidden.ts), and only those are drawn until the camera is close, a wall is broken, or the roof is cut open.
 */
const CLOSE = 9; // metres from the box around it
export const indoors = { on: true }; // off: to compare

export function hideIndoors(p: VoxelPiece) {
  const m = p.mesh!;
  let cutShort: VoxelGeometry | null = null;
  m.onBeforeRender = (_r, _s, camera, geometry) => {
    const outer = geometry.userData.outer as number | undefined;
    if (outer === undefined || !indoors.on || p.changes || cut.r.value > 0) return;
    const e = camera.matrixWorld.elements, { min, max } = p.box;
    const x = Math.max(min.x - e[12], 0, e[12] - max.x), y = Math.max(min.y - e[13], 0, e[13] - max.y), z = Math.max(min.z - e[14], 0, e[14] - max.z);
    if (x * x + y * y + z * z < CLOSE * CLOSE) return;
    cutShort = geometry as VoxelGeometry;
    cutShort.setDrawRange(0, 6 * outer);
  };
  m.onAfterRender = () => {
    cutShort?.setDrawRange(0, 6 * cutShort.sides);
    cutShort = null;
  };
}
/** Draws one like three.js does, for passes of our own. */
export function drawn(o: THREE.Object3D, r: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera, geometry: THREE.BufferGeometry, material: THREE.Material, draw: () => void) {
  if (geometry.userData.outer === undefined) return draw();
  const none = null as unknown as THREE.Group;
  o.onBeforeRender(r, scene, camera, geometry, material, none);
  draw();
  o.onAfterRender(r, scene, camera, geometry, material, none);
}

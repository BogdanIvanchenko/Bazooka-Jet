import * as THREE from 'three';
import type { VoxelPiece } from './piece';
import { VoxelGeometry } from './voxel';

/**
 * Roads, fences and poles are many small pieces, and telling the graphics card to draw one takes as long as for a large one. While one plays, those that
 * are close to each other are therefore drawn as one mesh. As soon as one of them is hit it leaves that mesh and is drawn on its own.
 */
const TILE = 20; // metres

/** Where a piece is in such a mesh. */
export interface Seat { mesh: THREE.Mesh<VoxelGeometry>; from: number; n: number; whole: VoxelGeometry | null } // `whole`: its own mesh, if others use that too

/** Joins the meshes of these pieces, which must have the same material and be where they were built. */
export function join(pieces: VoxelPiece[], add: (m: THREE.Mesh, x: number, z: number) => void) {
  const tiles = new Map<string, VoxelPiece[]>();
  for (const p of pieces) {
    const { min, max } = p.box, a = Math.floor((min.x + max.x) / 2 / TILE), b = Math.floor((min.z + max.z) / 2 / TILE), key = `${a},${b}`, list = tiles.get(key);
    if (list) list.push(p);
    else tiles.set(key, [p]);
  }
  for (const list of tiles.values()) {
    if (list.length < 2) continue;
    const middle = new THREE.Vector3(), box = new THREE.Box3();
    let sides = 0;
    for (const p of list) {
      box.union(p.box);
      sides += (p.mesh!.geometry as VoxelGeometry).sides;
    }
    box.getCenter(middle);
    const g = new VoxelGeometry(sides), pos = new Float32Array(12 * sides), nor = new Int8Array(16 * sides), col = new Uint16Array(16 * sides);
    const mesh = new THREE.Mesh(g, list[0].mesh!.material as THREE.Material);
    let from = 0;
    for (const p of list) {
      const m = p.mesh!, one = m.geometry as VoxelGeometry, at = one.getAttribute('position').array, dx = p.origin.x - middle.x, dy = p.origin.y - middle.y, dz = p.origin.z - middle.z;
      for (let i = 0, o = 12 * from; i < at.length; i += 3, o += 3) {
        pos[o] = at[i] + dx;
        pos[o + 1] = at[i + 1] + dy;
        pos[o + 2] = at[i + 2] + dz;
      }
      nor.set(one.getAttribute('normal').array, 16 * from);
      col.set(one.getAttribute('color').array, 16 * from);
      p.seat = { mesh, from, n: one.sides, whole: m.userData.own ? null : one };
      from += one.sides;
      m.removeFromParent();
      if (m.userData.own) one.dispose();
      p.mesh = null;
    }
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(nor, 4, true));
    g.setAttribute('color', new THREE.BufferAttribute(col, 4, true));
    g.computeBoundingSphere();
    mesh.position.copy(middle);
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.userData.own = true;
    add(mesh, middle.x, middle.z);
  }
}
/** From now on a piece isn't drawn there. */
export function leave(p: VoxelPiece) {
  if (!p.seat) return;
  p.seat.mesh.geometry.drop(p.seat.from, p.seat.n);
  p.seat = null;
}

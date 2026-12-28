import * as THREE from 'three';

export interface RemovedVoxel {
  x: number;
  y: number;
  z: number;
  color: number; // 0xRRGGBB
}

export interface GridHit {
  t: number; // world distance along the ray
  point: THREE.Vector3;
  normal: THREE.Vector3;
}

/** Cheap deterministic hash → [0, 1). */
export function hash3(x: number, y: number, z: number, seed = 0): number {
  let h = (x * 374761393 + y * 668265263 + z * 2147483647 + seed * 144665) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

// Face definitions for the culled mesher: normal, the 4 corners (CCW seen from
// outside) and, for each corner, the two in-plane axes used for ambient occlusion.
const FACES = [
  { n: [1, 0, 0], c: [[1, 0, 0], [1, 1, 0], [1, 1, 1], [1, 0, 1]] },
  { n: [-1, 0, 0], c: [[0, 0, 1], [0, 1, 1], [0, 1, 0], [0, 0, 0]] },
  { n: [0, 1, 0], c: [[0, 1, 1], [1, 1, 1], [1, 1, 0], [0, 1, 0]] },
  { n: [0, -1, 0], c: [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]] },
  { n: [0, 0, 1], c: [[1, 0, 1], [1, 1, 1], [0, 1, 1], [0, 0, 1]] },
  { n: [0, 0, -1], c: [[0, 0, 0], [0, 1, 0], [1, 1, 0], [1, 0, 0]] },
] as const;

const AO_CURVE = [0.52, 0.7, 0.85, 1.0];

const LINEAR = Array.from({ length: 256 }, (_, v) => new THREE.Color(v).b); // sRGB byte → linear

/** A box of voxels in the world: rays, craters and collisions, whatever the storage. */
export abstract class VoxelGrid {
  readonly origin: THREE.Vector3; // world position of the grid's (0,0,0) corner
  readonly box: THREE.Box3;
  alive = true;

  constructor(
    readonly nx: number,
    readonly ny: number,
    readonly nz: number,
    origin: THREE.Vector3,
    /** World size of one voxel, metres. */
    readonly cell: THREE.Vector3,
  ) {
    this.origin = origin.clone();
    this.box = new THREE.Box3(origin.clone(), new THREE.Vector3(nx, ny, nz).multiply(cell).add(origin));
  }

  /** The box around its voxels where the grid is, which is somewhere else for one that moves. */
  protected get bounds(): THREE.Box3 {
    return this.box;
  }

  /** Adds the heights from–to that are filled at a place in the world. */
  runs(px: number, pz: number, out: number[]) {
    const { origin: o, cell: s } = this, x = Math.floor((px - o.x) / s.x), z = Math.floor((pz - o.z) / s.z);
    if (!this.alive || x < 0 || z < 0 || x >= this.nx || z >= this.nz) return;
    for (let y = 0; y < this.ny; ) {
      const from = y;
      while (y < this.ny && this.filled(x, y, z)) y++;
      if (y > from) out.push(o.y + from * s.y, o.y + y * s.y);
      else y++;
    }
  }

  /** Is there a voxel? The position must be inside the grid. */
  abstract filled(x: number, y: number, z: number): boolean;
  /** 0xRRGGBB of a voxel that is there. */
  abstract colorAt(x: number, y: number, z: number): number;
  protected abstract empty(x: number, y: number, z: number): void;
  /** Are there voxels that one sees through, and is this one of them? They have a mesh of their own. */
  protected glassy = false;
  protected clear(_x: number, _y: number, _z: number): boolean {
    return false;
  }
  /** How much light of its own colour each voxel gives. Null if none does. */
  protected shine: ((x: number, y: number, z: number) => number) | null = null;

  /** May this voxel be shot away now? */
  protected yields(_x: number, _y: number, _z: number): boolean {
    return true;
  }

  solid(x: number, y: number, z: number): boolean {
    return x >= 0 && y >= 0 && z >= 0 && x < this.nx && y < this.ny && z < this.nz && this.filled(x, y, z);
  }

  protected removedAt(x: number, y: number, z: number): RemovedVoxel {
    const o = this.origin, s = this.cell;
    return { x: o.x + (x + 0.5) * s.x, y: o.y + (y + 0.5) * s.y, z: o.z + (z + 0.5) * s.z, color: this.colorAt(x, y, z) };
  }

  /**
   * Mesh of the voxels in a range of the grid (face culling + per-vertex AO), relative to
   * the origin. `linear` matches the colours of plain materials.
   */
  protected surface(x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, linear = false, glass = false): THREE.BufferGeometry {
    const pos: number[] = [];
    const nor: number[] = [];
    const col: number[] = [];
    const ind: number[] = [], glow: number[] = [];
    const s = this.cell, { glassy, shine } = this;
    const tone = (v: number) => (linear ? LINEAR[v & 255] : (v & 255) / 255);
    let v = 0;
    for (let y = y0; y < Math.min(y1, this.ny); y++)
      for (let z = z0; z < Math.min(z1, this.nz); z++)
        for (let x = x0; x < Math.min(x1, this.nx); x++) {
          if (!this.filled(x, y, z)) continue;
          if (glassy && this.clear(x, y, z) !== glass) continue;
          const c = this.colorAt(x, y, z), own = shine ? shine(x, y, z) : 0;
          const r = tone(c >> 16), g = tone(c >> 8), b = tone(c);
          for (const f of FACES) {
            const [fx, fy, fz] = f.n;
            if (this.solid(x + fx, y + fy, z + fz) && (!glassy || glass || !this.clear(x + fx, y + fy, z + fz))) continue;
            const ao: number[] = [];
            for (const corner of f.c) {
              // AO: look at the 3 voxels touching this corner in the layer in front of the face.
              const ox = x + fx, oy = y + fy, oz = z + fz;
              const dx = fx !== 0 ? 0 : corner[0] * 2 - 1;
              const dy = fy !== 0 ? 0 : corner[1] * 2 - 1;
              const dz = fz !== 0 ? 0 : corner[2] * 2 - 1;
              // the two in-plane directions
              let s1: boolean, s2: boolean, cr: boolean;
              if (fx !== 0) {
                s1 = this.solid(ox, oy + dy, oz);
                s2 = this.solid(ox, oy, oz + dz);
                cr = this.solid(ox, oy + dy, oz + dz);
              } else if (fy !== 0) {
                s1 = this.solid(ox + dx, oy, oz);
                s2 = this.solid(ox, oy, oz + dz);
                cr = this.solid(ox + dx, oy, oz + dz);
              } else {
                s1 = this.solid(ox + dx, oy, oz);
                s2 = this.solid(ox, oy + dy, oz);
                cr = this.solid(ox + dx, oy + dy, oz);
              }
              const level = own ? 3 : s1 && s2 ? 0 : 3 - (Number(s1) + Number(s2) + Number(cr));
              if (shine) glow.push(own);
              ao.push(AO_CURVE[level]);
              pos.push((x + corner[0]) * s.x, (y + corner[1]) * s.y, (z + corner[2]) * s.z);
              nor.push(fx, fy, fz);
              const shade = AO_CURVE[level];
              col.push(r * shade, g * shade, b * shade);
            }
            // Flip the quad diagonal so AO interpolates without artefacts.
            if (ao[0] + ao[2] > ao[1] + ao[3]) ind.push(v, v + 1, v + 2, v, v + 2, v + 3);
            else ind.push(v + 1, v + 2, v + 3, v + 1, v + 3, v);
            v += 4;
          }
        }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    if (shine) geo.setAttribute('glow', new THREE.Float32BufferAttribute(glow, 1));
    geo.setIndex(v > 65535 ? new THREE.Uint32BufferAttribute(ind, 1) : new THREE.Uint16BufferAttribute(ind, 1));
    geo.computeBoundingSphere();
    return geo;
  }

  /**
   * Voxel DDA (Amanatides & Woo). `dir` must be normalised.
   * Returns the first solid voxel along the ray within maxDist.
   */
  raycast(origin: THREE.Vector3, dir: THREE.Vector3, maxDist: number): GridHit | null {
    if (!this.alive) return null;
    // position and direction in voxels; t stays in world units
    const s = this.cell;
    const ox = (origin.x - this.origin.x) / s.x;
    const oy = (origin.y - this.origin.y) / s.y;
    const oz = (origin.z - this.origin.z) / s.z;
    // slab test against the grid box
    let t0 = 0, t1 = maxDist;
    const o = [ox, oy, oz], d = [dir.x / s.x, dir.y / s.y, dir.z / s.z], n = [this.nx, this.ny, this.nz];
    let enterAxis = -1;
    for (let a = 0; a < 3; a++) {
      if (Math.abs(d[a]) < 1e-9) {
        if (o[a] < 0 || o[a] > n[a]) return null;
        continue;
      }
      let ta = (0 - o[a]) / d[a];
      let tb = (n[a] - o[a]) / d[a];
      if (ta > tb) [ta, tb] = [tb, ta];
      if (ta > t0) { t0 = ta; enterAxis = a; }
      if (tb < t1) t1 = tb;
      if (t0 > t1) return null;
    }
    const eps = 1e-6;
    const px = ox + d[0] * (t0 + eps), py = oy + d[1] * (t0 + eps), pz = oz + d[2] * (t0 + eps);
    let x = Math.min(this.nx - 1, Math.max(0, Math.floor(px)));
    let y = Math.min(this.ny - 1, Math.max(0, Math.floor(py)));
    let z = Math.min(this.nz - 1, Math.max(0, Math.floor(pz)));
    const stepX = d[0] > 0 ? 1 : -1, stepY = d[1] > 0 ? 1 : -1, stepZ = d[2] > 0 ? 1 : -1;
    const tdX = Math.abs(1 / d[0]), tdY = Math.abs(1 / d[1]), tdZ = Math.abs(1 / d[2]);
    let tmX = d[0] !== 0 ? ((stepX > 0 ? x + 1 : x) - ox) / d[0] : Infinity;
    let tmY = d[1] !== 0 ? ((stepY > 0 ? y + 1 : y) - oy) / d[1] : Infinity;
    let tmZ = d[2] !== 0 ? ((stepZ > 0 ? z + 1 : z) - oz) / d[2] : Infinity;
    let t = t0;
    let axis = enterAxis;
    for (let guard = 0; guard < 8192; guard++) {
      if (this.filled(x, y, z)) {
        const normal = new THREE.Vector3();
        if (axis === 0) normal.x = -stepX;
        else if (axis === 1) normal.y = -stepY;
        else if (axis === 2) normal.z = -stepZ;
        else normal.copy(dir).negate();
        return { t, point: origin.clone().addScaledVector(dir, t), normal };
      }
      if (tmX < tmY && tmX < tmZ) {
        x += stepX; t = tmX; tmX += tdX; axis = 0;
        if (x < 0 || x >= this.nx) break;
      } else if (tmY < tmZ) {
        y += stepY; t = tmY; tmY += tdY; axis = 1;
        if (y < 0 || y >= this.ny) break;
      } else {
        z += stepZ; t = tmZ; tmZ += tdZ; axis = 2;
        if (z < 0 || z >= this.nz) break;
      }
      if (t > t1) break;
    }
    return null;
  }

  /**
   * Removes voxels inside a jagged sphere. Pure function of (center, radius, seed),
   * so craters commute: every co-op client ends with the same grid whatever
   * order impacts arrive in.
   */
  carve(center: THREE.Vector3, radius: number, seed: number, out?: RemovedVoxel[]): number {
    if (!this.alive) return 0;
    const s = this.cell;
    const cx = center.x - this.origin.x, cy = center.y - this.origin.y, cz = center.z - this.origin.z;
    const rr = radius * 1.2;
    const x0 = Math.max(0, Math.floor((cx - rr) / s.x)), x1 = Math.min(this.nx - 1, Math.ceil((cx + rr) / s.x));
    const y0 = Math.max(0, Math.floor((cy - rr) / s.y)), y1 = Math.min(this.ny - 1, Math.ceil((cy + rr) / s.y));
    const z0 = Math.max(0, Math.floor((cz - rr) / s.z)), z1 = Math.min(this.nz - 1, Math.ceil((cz + rr) / s.z));
    if (x0 > x1 || y0 > y1 || z0 > z1) return 0;
    let removed = 0;
    for (let y = y0; y <= y1; y++)
      for (let z = z0; z <= z1; z++)
        for (let x = x0; x <= x1; x++) {
          if (!this.filled(x, y, z) || !this.yields(x, y, z)) continue;
          const dx = (x + 0.5) * s.x - cx, dy = (y + 0.5) * s.y - cy, dz = (z + 0.5) * s.z - cz;
          const lim = radius * (0.8 + 0.4 * hash3(x, y, z, seed));
          if (dx * dx + dy * dy + dz * dz > lim * lim) continue;
          out?.push(this.removedAt(x, y, z));
          this.empty(x, y, z);
          removed++;
        }
    return removed;
  }

  /** Does a horizontal circle (the player) overlap any solid voxel column? */
  blocksCircle(px: number, pz: number, radius: number, yMin: number, yMax: number): boolean {
    if (!this.alive) return false;
    const b = this.bounds;
    if (px + radius < b.min.x || px - radius > b.max.x || pz + radius < b.min.z || pz - radius > b.max.z) return false;
    const s = this.cell;
    const x0 = Math.max(0, Math.floor((px - radius - this.origin.x) / s.x));
    const x1 = Math.min(this.nx - 1, Math.floor((px + radius - this.origin.x) / s.x));
    const z0 = Math.max(0, Math.floor((pz - radius - this.origin.z) / s.z));
    const z1 = Math.min(this.nz - 1, Math.floor((pz + radius - this.origin.z) / s.z));
    const y0 = Math.max(0, Math.floor((yMin - this.origin.y) / s.y));
    const y1 = Math.min(this.ny - 1, Math.floor((yMax - this.origin.y) / s.y));
    for (let z = z0; z <= z1; z++)
      for (let x = x0; x <= x1; x++) {
        // closest point of this voxel cell to the circle centre
        const cx = Math.max(this.origin.x + x * s.x, Math.min(px, this.origin.x + (x + 1) * s.x));
        const cz = Math.max(this.origin.z + z * s.z, Math.min(pz, this.origin.z + (z + 1) * s.z));
        if ((cx - px) ** 2 + (cz - pz) ** 2 > radius * radius) continue;
        for (let y = y0; y <= y1; y++) if (this.filled(x, y, z)) return true;
      }
    return false;
  }

  /**
   * Highest voxel top under a circle that is not above `maxY` (something to
   * stand on), or -Infinity. Lets players land on targets and fall when the
   * voxels under them are shot away.
   */
  supportUnder(px: number, pz: number, radius: number, maxY: number): number {
    if (!this.alive) return -Infinity;
    const b = this.bounds;
    if (px + radius < b.min.x || px - radius > b.max.x || pz + radius < b.min.z || pz - radius > b.max.z) return -Infinity;
    const s = this.cell;
    const x0 = Math.max(0, Math.floor((px - radius - this.origin.x) / s.x));
    const x1 = Math.min(this.nx - 1, Math.floor((px + radius - this.origin.x) / s.x));
    const z0 = Math.max(0, Math.floor((pz - radius - this.origin.z) / s.z));
    const z1 = Math.min(this.nz - 1, Math.floor((pz + radius - this.origin.z) / s.z));
    const yTop = Math.min(this.ny - 1, Math.floor((maxY - this.origin.y) / s.y) - 1);
    let best = -Infinity;
    for (let z = z0; z <= z1; z++)
      for (let x = x0; x <= x1; x++) {
        const cx = Math.max(this.origin.x + x * s.x, Math.min(px, this.origin.x + (x + 1) * s.x));
        const cz = Math.max(this.origin.z + z * s.z, Math.min(pz, this.origin.z + (z + 1) * s.z));
        if ((cx - px) ** 2 + (cz - pz) ** 2 > radius * radius) continue;
        for (let y = yTop; y >= 0; y--)
          if (this.filled(x, y, z)) {
            best = Math.max(best, this.origin.y + (y + 1) * s.y);
            break;
          }
      }
    return best;
  }
}

/**
 * One destructible object: a small dense voxel grid with its own mesh.
 * At 12 voxels per metre grids are small (≤ ~21×33×21), so a face-culled rebuild
 * costs about a millisecond; it is only done on frames where the object was damaged.
 */
export class VoxelTarget extends VoxelGrid {
  readonly id: number;
  readonly colors: Uint32Array; // 0 = empty, else 0xRRGGBB | 0x1000000 flag
  readonly initialCount: number;
  count: number;
  /** Health points left. */
  hp: number;
  dirty = true;
  readonly mesh: THREE.Mesh;
  readonly center: THREE.Vector3;
  readonly name: string;

  constructor(
    id: number,
    name: string,
    nx: number,
    ny: number,
    nz: number,
    origin: THREE.Vector3,
    colors: Uint32Array,
    material: THREE.Material,
    /** World size of one voxel, metres. */
    voxel: number,
    readonly maxHp: number,
  ) {
    super(nx, ny, nz, origin, new THREE.Vector3(voxel, voxel, voxel));
    this.id = id;
    this.name = name;
    this.colors = colors;
    let c = 0;
    for (let i = 0; i < colors.length; i++) if (colors[i]) c++;
    this.initialCount = c;
    this.count = c;
    this.hp = maxHp;
    this.center = this.box.getCenter(new THREE.Vector3());
    this.mesh = new THREE.Mesh(new THREE.BufferGeometry(), material);
    this.mesh.position.copy(origin);
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    this.mesh.userData.target = this;
  }

  get integrity(): number {
    return Math.max(0, this.hp / this.maxHp);
  }

  get shouldExplode(): boolean {
    return this.alive && (this.hp <= 0 || this.count < this.initialCount * 0.05);
  }

  /** Takes health, and as large a part of its voxels around c. Like the craters, hits add up the same in any order. */
  hurt(c: THREE.Vector3, damage: number, seed: number, out?: RemovedVoxel[]) {
    if (!this.alive) return;
    this.hp -= damage;
    let r = Math.cbrt(0.29 * this.initialCount * Math.min(1, damage / this.maxHp)) * this.cell.x;
    const least = this.cell.x * 0.8;
    if (r < least) { // too little for a voxel each time: only now and then
      if (hash3(seed, 1, 2) > (r / least) ** 3) return;
      r = least;
    }
    this.carve(c, this.box.distanceToPoint(c) + r, seed, out);
  }

  idx(x: number, y: number, z: number): number {
    return x + this.nx * (z + this.nz * y);
  }

  filled(x: number, y: number, z: number): boolean {
    return this.colors[this.idx(x, y, z)] !== 0;
  }
  colorAt(x: number, y: number, z: number): number {
    return this.colors[this.idx(x, y, z)] & 0xffffff;
  }
  protected empty(x: number, y: number, z: number) {
    this.colors[this.idx(x, y, z)] = 0;
    this.count--;
    this.dirty = true;
  }

  rebuild(): void {
    this.dirty = false;
    this.mesh.geometry.dispose();
    this.mesh.geometry = this.surface(0, this.nx, 0, this.ny, 0, this.nz);
  }

  /** Empties the grid; returns the voxels that were left (for debris). */
  shatter(out?: RemovedVoxel[]): void {
    if (out)
      for (let y = 0; y < this.ny; y++)
        for (let z = 0; z < this.nz; z++)
          for (let x = 0; x < this.nx; x++) if (this.filled(x, y, z)) out.push(this.removedAt(x, y, z));
    this.colors.fill(0);
    this.count = 0;
    this.alive = false;
    this.mesh.visible = false;
  }
}

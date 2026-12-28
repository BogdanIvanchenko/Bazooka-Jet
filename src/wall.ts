import * as THREE from 'three';
import { WallGlow, type GlowPanel } from './glow';
import type { GlowDef } from './leveldata';
import { paintNoise, painted, type TextureDef } from './paint';
import { Quads } from './terrain';
import { VoxelGrid, hash3, type RemovedVoxel } from './voxel';

const C = 16; // voxels per chunk side

export interface WallMaterials {
  body: THREE.Material; // in the wall's colour
  voxels: THREE.Material; // vertex colours
  trim: THREE.Material;
}

/**
 * A breakable wall. It is a plain box until it is hit; then only the damaged chunks
 * become real voxels. Voxels that lose their connection to the wall's bottom layer
 * fall off. What is left depends only on the set of hits, not on their order.
 */
export class VoxelWall extends VoxelGrid {
  readonly group = new THREE.Group();
  /** Which voxels are left in each chunk; null = all of them. */
  private readonly chunks: (Uint8Array | null)[];
  private readonly cx: number;
  private readonly cy: number;
  private readonly cz: number;
  private readonly meshes = new Map<number, THREE.Mesh>();
  private readonly dirtyChunks = new Set<number>();
  private restDirty = false; // a chunk was hit for the first time
  private readonly rest: THREE.Mesh; // the untouched chunks
  private readonly trim: THREE.Mesh | null = null;
  private readonly inside: number; // colour of the broken surface
  readonly glow: WallGlow | null;
  /** The light it gives now, where it stands when it hasn't moved. */
  private still: GlowPanel[] = [];
  /** How far it slid from its place, for doors. */
  readonly moved = new THREE.Vector3();
  /** Fire and explosions don't break it. */
  strong = false;
  /** Craters in it are this many times as big as normal. */
  soft = 1;
  /** Told how far it slid: its material works out windows and textures from that. */
  onMove: THREE.Vector3 | null = null;

  /** `trimY` is the height of the glowing strip above the bottom, or null. `base` is the height of the ground. */
  constructor(box: THREE.Box3, private readonly color: number, voxel: number, private readonly mats: WallMaterials, private readonly trimY: number | null, glow: GlowDef | undefined, private readonly base: number, private readonly tex?: TextureDef) {
    const s = box.getSize(new THREE.Vector3());
    const n = s.clone().divideScalar(voxel).round().max(new THREE.Vector3(1, 1, 1));
    super(n.x, n.y, n.z, box.min, s.divide(n)); // voxels are stretched a little to fit the wall exactly
    this.glow = glow ? new WallGlow(glow, this.box, this.cell, n, base) : null;
    this.still = this.glow?.panels() ?? [];
    this.cx = Math.ceil(n.x / C);
    this.cy = Math.ceil(n.y / C);
    this.cz = Math.ceil(n.z / C);
    this.chunks = new Array(this.cx * this.cy * this.cz).fill(null);
    const all = this.glow?.def.style === 'all', c = new THREE.Color(all ? this.glow!.def.color : color);
    this.inside = (all ? c.multiplyScalar(0.45) : c.lerp(new THREE.Color(0x9a948a), 0.18)).getHex();
    const size = box.getSize(new THREE.Vector3()), mid = box.getCenter(new THREE.Vector3());
    this.rest = new THREE.Mesh(new THREE.BoxGeometry(size.x, size.y, size.z).translate(mid.x, mid.y, mid.z), mats.body);
    this.rest.castShadow = this.rest.receiveShadow = true;
    this.group.add(this.rest);
    if (trimY !== null) {
      this.trim = new THREE.Mesh(new THREE.BoxGeometry(size.x + 0.02, 0.08, size.z + 0.02).translate(mid.x, box.min.y + trimY, mid.z), mats.trim);
      this.group.add(this.trim);
    }
    if (tex?.relief) this.roughen(tex.relief, base);
  }

  /** The light it gives now. */
  get panels(): GlowPanel[] {
    if (!this.still.length || !this.moved.lengthSq()) return this.still;
    // what is under the ground doesn't shine
    return this.still.map((p) => ({ ...p, at: p.at.clone().add(this.moved) })).filter((p) => p.at.y > this.base);
  }

  /** Slides it to a place, seen from where it was built. */
  moveTo(by: THREE.Vector3) {
    const step = by.clone().sub(this.moved);
    this.moved.copy(by);
    this.origin.add(step);
    this.box.translate(step);
    this.group.position.copy(by);
    this.onMove?.copy(by);
  }

  private noiseAt(x: number, y: number, z: number): number {
    const o = this.origin, s = this.cell, m = this.moved;
    return paintNoise(this.tex!, o.x - m.x + (x + 0.5) * s.x, o.y - m.y + (y + 0.5) * s.y, o.z - m.z + (z + 0.5) * s.z, s);
  }

  /** Takes voxels off the sides and the top, the more the lower the noise of the texture is there. */
  private roughen(relief: number, base: number) {
    const { nx, ny, nz, cell } = this, glow = this.glow;
    const most = (n: number, size: number) => Math.min(Math.round(relief / size), Math.floor(n * 0.3));
    const y0 = Math.max(0, Math.floor((base - this.origin.y) / cell.y));
    const side = (n: number, size: number, count: number, alongZ: boolean, drop: (k: number, y: number, i: number) => void, at: (k: number, y: number) => number) => {
      const deep = most(n, size);
      if (!deep) return;
      for (let y = y0; y < ny; y++) for (let k = 0; k < count; k++) {
        if (glow?.lit(alongZ, k, y)) continue;
        for (let i = Math.round((1 - at(k, y)) * deep) - 1; i >= 0; i--) drop(k, y, i);
      }
    };
    const cut = (x: number, y: number, z: number) => this.filled(x, y, z) && this.empty(x, y, z);
    side(nx, cell.x, nz, true, (k, y, i) => cut(i, y, k), (k, y) => this.noiseAt(0, y, k));
    side(nx, cell.x, nz, true, (k, y, i) => cut(nx - 1 - i, y, k), (k, y) => this.noiseAt(nx - 1, y, k));
    side(nz, cell.z, nx, false, (k, y, i) => cut(k, y, i), (k, y) => this.noiseAt(k, y, 0));
    side(nz, cell.z, nx, false, (k, y, i) => cut(k, y, nz - 1 - i), (k, y) => this.noiseAt(k, y, nz - 1));
    const deep = Math.min(Math.round(relief / cell.y), Math.floor((ny - y0) * 0.3));
    for (let z = 0; z < nz; z++) for (let x = 0; x < nx; x++) for (let i = Math.round((1 - this.noiseAt(x, ny - 1, z)) * deep) - 1; i >= 0; i--) cut(x, ny - 1 - i, z);
    this.rebuild();
  }

  private chunkOf(x: number, y: number, z: number): number {
    return (x >> 4) + this.cx * ((z >> 4) + this.cz * (y >> 4));
  }
  private static local(x: number, y: number, z: number): number {
    return (x & 15) | ((z & 15) << 4) | ((y & 15) << 8);
  }

  filled(x: number, y: number, z: number): boolean {
    const c = this.chunks[this.chunkOf(x, y, z)];
    return !c || c[VoxelWall.local(x, y, z)] !== 0;
  }

  colorAt(x: number, y: number, z: number): number {
    const sideX = x === 0 || x === this.nx - 1, sideZ = z === 0 || z === this.nz - 1;
    if (sideX || sideZ || y === this.ny - 1) {
      const g = this.glow;
      return g && (g.def.style === 'all' || (sideX && g.lit(true, z, y)) || (sideZ && g.lit(false, x, y))) ? parseInt(g.def.color.slice(1), 16) : this.tex ? painted(this.tex, this.color, this.noiseAt(x, y, z)) : this.color;
    }
    const c = this.tex ? painted(this.tex, this.inside, this.noiseAt(x, y, z)) : this.inside, k = this.tex?.relief ? 0.92 + 0.12 * hash3(x, y, z, 5) : 0.8 + 0.35 * hash3(x, y, z, 5);
    const f = (v: number) => Math.min(255, Math.round((v & 255) * k));
    return (f(c >> 16) << 16) | (f(c >> 8) << 8) | f(c);
  }

  protected empty(x: number, y: number, z: number) {
    const i = this.chunkOf(x, y, z);
    let c = this.chunks[i];
    if (!c) {
      c = this.chunks[i] = new Uint8Array(C * C * C).fill(1);
      this.dirtyChunks.add(i);
      this.restDirty = true;
    }
    c[VoxelWall.local(x, y, z)] = 0;
    this.loose = true;
    // faces of the neighbours show now, also across chunk borders
    for (let b = y - 1; b <= y + 1; b += 2)
      for (let k = z - 1; k <= z + 1; k += 2)
        for (let a = x - 1; a <= x + 1; a += 2)
          if (a >= 0 && b >= 0 && k >= 0 && a < this.nx && b < this.ny && k < this.nz) this.dirtyChunks.add(this.chunkOf(a, b, k));
    this.dirtyChunks.add(i);
  }

  /** Voxels are gone since the last `collapse`. */
  loose = false;
  /** Its mesh waits since the last frame. */
  late = false;
  get dirty(): boolean {
    return this.dirtyChunks.size > 0;
  }

  /** Removes everything that is no longer connected to the bottom layer. */
  collapse(out: RemovedVoxel[]) {
    const { nx, ny, nz, cx, cy, cz, chunks } = this;
    const seenChunk = new Uint8Array(chunks.length); // untouched chunks count as one piece
    const seen = chunks.map((c) => (c ? new Uint8Array(C * C * C) : null));
    const pieces: number[] = [], voxels: number[] = [];
    const visit = (x: number, y: number, z: number) => {
      if (x < 0 || y < 0 || z < 0 || x >= nx || y >= ny || z >= nz) return;
      const c = this.chunkOf(x, y, z), data = chunks[c];
      if (!data) {
        if (seenChunk[c]) return;
        seenChunk[c] = 1;
        pieces.push(c);
        return;
      }
      const i = VoxelWall.local(x, y, z), s = seen[c]!;
      if (!data[i] || s[i]) return;
      s[i] = 1;
      voxels.push(x, y, z);
    };
    for (let z = 0; z < nz; z++) for (let x = 0; x < nx; x++) visit(x, 0, z);
    while (pieces.length || voxels.length) {
      if (voxels.length) {
        const z = voxels.pop()!, y = voxels.pop()!, x = voxels.pop()!;
        visit(x - 1, y, z);
        visit(x + 1, y, z);
        visit(x, y - 1, z);
        visit(x, y + 1, z);
        visit(x, y, z - 1);
        visit(x, y, z + 1);
        continue;
      }
      const c = pieces.pop()!;
      const x0 = (c % cx) * C, z0 = (Math.floor(c / cx) % cz) * C, y0 = Math.floor(c / (cx * cz)) * C;
      for (let a = 0; a < C; a++)
        for (let b = 0; b < C; b++) {
          visit(x0 - 1, y0 + a, z0 + b);
          visit(x0 + C, y0 + a, z0 + b);
          visit(x0 + a, y0 - 1, z0 + b);
          visit(x0 + a, y0 + C, z0 + b);
          visit(x0 + a, y0 + b, z0 - 1);
          visit(x0 + a, y0 + b, z0 + C);
        }
    }
    for (let k = 0; k < cy; k++)
      for (let j = 0; j < cz; j++)
        for (let i = 0; i < cx; i++) {
          const c = i + cx * (j + cz * k), s = seen[c];
          if (!s && seenChunk[c]) continue;
          for (let y = k * C; y < Math.min(ny, (k + 1) * C); y++)
            for (let z = j * C; z < Math.min(nz, (j + 1) * C); z++)
              for (let x = i * C; x < Math.min(nx, (i + 1) * C); x++)
                if (!s?.[VoxelWall.local(x, y, z)] && this.filled(x, y, z)) {
                  out.push(this.removedAt(x, y, z));
                  this.empty(x, y, z);
                }
        }
    this.loose = false;
  }

  /** Brings the meshes in line with the voxels. They are made for the place where it was built. */
  rebuild() {
    const by = this.moved.clone();
    this.moveTo(new THREE.Vector3());
    this.build();
    this.moveTo(by);
  }

  private build() {
    for (const c of this.dirtyChunks) {
      if (!this.chunks[c]) continue;
      let m = this.meshes.get(c);
      if (!m) {
        m = new THREE.Mesh(new THREE.BufferGeometry(), this.mats.voxels);
        m.position.copy(this.origin);
        m.castShadow = m.receiveShadow = true;
        this.meshes.set(c, m);
        this.group.add(m);
      }
      const x = (c % this.cx) * C, z = (Math.floor(c / this.cx) % this.cz) * C, y = Math.floor(c / (this.cx * this.cz)) * C;
      m.geometry.dispose();
      m.geometry = this.surface(x, x + C, y, y + C, z, z + C, true);
    }
    this.dirtyChunks.clear();
    if (this.restDirty) this.rebuildRest();
    this.restDirty = false;
    this.rebuildTrim();
    if (this.glow) this.still = this.glow.panels((x, y, z) => this.filled(x, y, z));
  }

  private rebuildRest() {
    const { cx, cy, cz, chunks, origin: o, cell } = this;
    const q = new Quads();
    const X = (i: number) => o.x + Math.min(this.nx, i * C) * cell.x;
    const Y = (i: number) => o.y + Math.min(this.ny, i * C) * cell.y;
    const Z = (i: number) => o.z + Math.min(this.nz, i * C) * cell.z;
    const open = (i: number, k: number, j: number) => i < 0 || j < 0 || k < 0 || i >= cx || j >= cz || k >= cy || !!chunks[i + cx * (j + cz * k)];
    for (let k = 0; k < cy; k++)
      for (let j = 0; j < cz; j++)
        for (let i = 0; i < cx; i++) {
          if (chunks[i + cx * (j + cz * k)]) continue;
          if (open(i - 1, k, j)) q.side(true, X(i), Z(j), Z(j + 1), Y(k), Y(k + 1), -1);
          if (open(i + 1, k, j)) q.side(true, X(i + 1), Z(j), Z(j + 1), Y(k), Y(k + 1), 1);
          if (open(i, k, j - 1)) q.side(false, Z(j), X(i), X(i + 1), Y(k), Y(k + 1), -1);
          if (open(i, k, j + 1)) q.side(false, Z(j + 1), X(i), X(i + 1), Y(k), Y(k + 1), 1);
          if (open(i, k + 1, j)) q.top(X(i), X(i + 1), Z(j), Z(j + 1), Y(k + 1));
        }
    this.rest.geometry.dispose();
    this.rest.geometry = q.build();
  }

  /** The glowing strip stays only where the wall behind it does. */
  private rebuildTrim() {
    if (!this.trim || this.trimY === null) return;
    const { nx, nz, origin: o, cell } = this;
    const q = new Quads(), y = o.y + this.trimY;
    const layer = Math.min(this.ny - 1, Math.floor(this.trimY / cell.y));
    const runs = (n: number, on: (i: number) => boolean, add: (a: number, b: number) => void) => {
      for (let i = 0; i < n; ) {
        const from = i;
        while (i < n && on(i)) i++;
        if (i > from) add(from, i);
        else i++;
      }
    };
    for (const sign of [-1, 1]) {
      const x = sign < 0 ? 0 : nx - 1, z = sign < 0 ? 0 : nz - 1;
      runs(nz, (i) => this.filled(x, layer, i), (a, b) => q.side(true, sign < 0 ? this.box.min.x - 0.01 : this.box.max.x + 0.01, o.z + a * cell.z, o.z + b * cell.z, y - 0.04, y + 0.04, sign));
      runs(nx, (i) => this.filled(i, layer, z), (a, b) => q.side(false, sign < 0 ? this.box.min.z - 0.01 : this.box.max.z + 0.01, o.x + a * cell.x, o.x + b * cell.x, y - 0.04, y + 0.04, sign));
    }
    this.trim.geometry.dispose();
    this.trim.geometry = q.build();
  }

  dispose() {
    for (const m of this.group.children) (m as THREE.Mesh).geometry.dispose();
  }
}

import * as THREE from 'three';
import type { Effects } from './effects';
import { CLEAR, GLASS } from './model';
import type { Shape } from './scatter';
import { VoxelPiece } from './piece';
import { hash3 } from './voxel';

/** Big pieces of a roof that fell in: they drop into the house, and stay there as a part of it. */
const RUBBLE = {
  size: [0.8, 1.5], // how far they reach from their middle, metres
  each: 10.5, // m² of floor for one of them
  most: 10,
  least: 0.5, // what fits between the walls has to be this much of a piece
  thick: 4, // voxels, at most
  high: 1.1, // metres above the floor: what is higher is in the way, like walls
  lean: 16, // degrees they may lean on what they fall on
  gravity: 9.8,
  work: 2, // ms per frame for breaking them out
};

/** The inside of a house, in voxels. */
export interface Inside {
  floor: number; // the lowest layer above it
  top: number; // the lowest layer of the roof
  /** 1 for columns between the outer walls. */
  inner: Uint8Array;
}
/** One piece on its way down. */
export interface Slab {
  into: VoxelPiece;
  /** Voxels it will have there, and their colours. */
  cells: number[];
  colors: number[];
  /** Its middle in the grid of the house: in the roof, and where it lies in the end. */
  from: THREE.Vector3;
  to: THREE.Vector3;
  /** How it was turned in the roof, compared with the end. */
  turned: THREE.Quaternion;
}

const UP = new THREE.Vector3(0, 1, 0);

/**
 * Breaks pieces out of a roof and finds out how they come to lie, one after the other, as that takes a while. `was`: the voxels of the house before the roof came down, `now`: after that.
 * Nothing else matters, so that all players get the same. All chance comes from `seed`.
 */
export function* slabsOf(into: VoxelPiece, was: Uint32Array, now: Uint32Array, { floor, top, inner }: Inside, seed: number): Generator<Slab> {
  const { nx, ny, nz } = into, area = nx * nz, v = into.cell.x, high = floor + Math.round(RUBBLE.high / v);
  const open = inner.slice(), places: number[] = [];
  for (let c = 0; c < area; c++) {
    for (let y = high; open[c] && y < top; y++) if (now[c + area * y]) open[c] = 0;
    if (open[c]) places.push(c);
  }
  const wanted = THREE.MathUtils.clamp(Math.round((places.length * v * v) / RUBBLE.each), 2, RUBBLE.most), taken = new Uint8Array(area), full = now.slice(); // with the pieces that lie there already
  let made = 0;
  const under = (c: number) => { // lowest voxel of the roof there
    for (let y = top; y < ny; y++) if (was[c + area * y]) return y;
    return -1;
  };
  for (let k = 0; k < 80 && made < wanted && places.length; k++) {
    const rnd = (n: number) => hash3(k, n, 17, seed), mid = places[Math.floor(rnd(0) * places.length)], mx = mid % nx, mz = Math.floor(mid / nx);
    const reach = (RUBBLE.size[0] + (RUBBLE.size[1] - RUBBLE.size[0]) * rnd(1)) / v;
    if (taken[mid] || under(mid) < 0) continue;
    // its outline has seven corners
    const edge = (x: number, z: number) => {
      const a = ((Math.atan2(z, x) / (2 * Math.PI) + 1) % 1) * 7, i = Math.floor(a) % 7, t = a % 1;
      return reach * (0.65 + 0.35 * (rnd(10 + i) * (1 - t) + rnd(10 + ((i + 1) % 7)) * t));
    };
    const low = new Map([[mid, under(mid)]]);
    for (const [c, y] of low) { // (it grows on the way)
      const x = c % nx, z = Math.floor(c / nx);
      for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const p = x + a, q = z + b, n = p + nx * q;
        if (p < 0 || q < 0 || p >= nx || q >= nz || low.has(n) || taken[n] || Math.hypot(p - mx, q - mz) > edge(p - mx, q - mz)) continue;
        const h = under(n);
        if (h >= 0 && Math.abs(h - y) <= 2) low.set(n, h);
      }
    }
    if (low.size < 1.5 * reach * reach) continue;
    // its voxels, and how steep that part of the roof is
    const bits: [number, number, number, number][] = [], m = [0, 0, 0];
    for (const [c, y] of low) for (let h = 0; h < RUBBLE.thick && y + h < ny; h++) {
      const color = was[c + area * (y + h)];
      if (!color || color & (GLASS | CLEAR)) break;
      bits.push([c % nx, y + h, Math.floor(c / nx), color]);
    }
    if (!bits.length) continue;
    for (const b of bits) for (let a = 0; a < 3; a++) m[a] += (b[a] + 0.5) / bits.length;
    let xx = 0, zz = 0, xy = 0, zy = 0;
    for (const [x, y, z] of bits) {
      const a = x + 0.5 - m[0], b = z + 0.5 - m[2], h = y + 0.5 - m[1];
      xx += a * a;
      zz += b * b;
      xy += a * h;
      zy += b * h;
    }
    const face = new THREE.Vector3(-xy / (xx || 1), 1, -zy / (zz || 1)).normalize(), flat = new THREE.Quaternion().setFromUnitVectors(face, UP);
    let below = 0, above = 0; // how far its voxels are from the plane through its middle
    for (const [x, y, z] of bits) {
      const off = (x + 0.5 - m[0]) * face.x + (y + 0.5 - m[1]) * face.y + (z + 0.5 - m[2]) * face.z;
      below = Math.min(below, off - 1);
      above = Math.max(above, off + 1);
    }
    flat.premultiply(new THREE.Quaternion().setFromAxisAngle(UP, (rnd(2) - 0.5) * 1.3));
    // in a box of its own, to look them up
    const far = Math.ceil(Math.max(...bits.map(([x, y, z]) => Math.hypot(x + 0.5 - m[0], y + 0.5 - m[1], z + 0.5 - m[2])))) + 1, w = 2 * far + 1, box = new Uint32Array(w ** 3), o = m.map((q) => Math.floor(q) - far);
    for (const [x, y, z, color] of bits) box[x - o[0] + w * (z - o[2] + w * (y - o[1]))] = color;
    const X = THREE.MathUtils.clamp(m[0] + ((rnd(3) - 0.5) * 0.8) / v, 0, nx), Z = THREE.MathUtils.clamp(m[2] + ((rnd(4) - 0.5) * 0.8) / v, 0, nz);

    // it comes to rest the way in which it lies lowest: flat, or leaning on something
    let best: (Slab & { lies: number }) | null = null;
    const lean = new THREE.Quaternion(), back = new THREE.Matrix4();
    for (let way = 0; way < 7; way++) {
      const a = way ? ((way + rnd(5)) * Math.PI) / 3 : rnd(6) * 2 * Math.PI, tilt = THREE.MathUtils.degToRad(way ? RUBBLE.lean : 3);
      const turned = lean.setFromAxisAngle(new THREE.Vector3(Math.cos(a), 0, Math.sin(a)), tilt).multiply(flat).clone().invert(), up1 = new THREE.Vector3(-Math.sin(a) * Math.sin(tilt), Math.cos(tilt), Math.cos(a) * Math.sin(tilt)), e = back.makeRotationFromQuaternion(turned).elements;
      const spots: [number, number][] = [], colors: number[] = [], feet: [number, number][] = []; // the lowest voxel of each column
      let least = Infinity;
      for (let z = Math.max(0, Math.floor(Z) - far); z <= Math.min(nz - 1, Math.floor(Z) + far); z++) for (let x = Math.max(0, Math.floor(X) - far); x <= Math.min(nx - 1, Math.floor(X) + far); x++) {
        if (!open[x + nx * z]) continue;
        const p = x + 0.5 - X, r = z + 0.5 - Z;
        if (p * p + r * r > far * far) continue;
        const flatAt = -(up1.x * p + up1.z * r) / up1.y;
        let first = true;
        for (let y = Math.floor(flatAt + below / up1.y - 0.5); y <= Math.ceil(flatAt + above / up1.y); y++) {
          const q = y + 0.5, a1 = Math.floor(e[0] * p + e[4] * q + e[8] * r + m[0]) - o[0], b1 = Math.floor(e[1] * p + e[5] * q + e[9] * r + m[1]) - o[1], c1 = Math.floor(e[2] * p + e[6] * q + e[10] * r + m[2]) - o[2];
          if (a1 < 0 || b1 < 0 || c1 < 0 || a1 >= w || b1 >= w || c1 >= w) continue;
          const color = box[a1 + w * (c1 + w * b1)];
          if (!color) continue;
          spots.push([x + nx * z, y]);
          colors.push(color);
          least = Math.min(least, y);
          if (first) feet.push([x + nx * z, y]);
          first = false;
        }
      }
      if (spots.length < bits.length * RUBBLE.least) continue;
      const hits = (up: number) => feet.some(([c, y]) => full[c + area * (y + up)]);
      let up = high - least;
      if (hits(up)) continue;
      while (up + least > 0 && !hits(up - 1)) up--;
      if (up + least < floor - 1) continue; // there is no floor left
      const lies = up + spots.reduce((n, [, y]) => n + y, 0) / spots.length;
      if (best && best.lies <= lies) continue;
      best = { into, cells: spots.map(([c, y]) => c + area * (y + up)), colors, from: new THREE.Vector3().fromArray(m).multiplyScalar(v), to: new THREE.Vector3(X, up, Z).multiplyScalar(v), turned, lies };
    }
    if (!best) continue;
    for (const c of low.keys()) taken[c] = 1;
    for (const i of best.cells) full[i] = 1;
    made++;
    yield best;
  }
}

/** One of them while it falls. */
class Drop {
  private time = 0;
  private landed = false;
  private readonly long: number;
  private readonly mesh: THREE.Mesh;

  constructor(private readonly scene: THREE.Scene, mat: THREE.Material, private readonly s: Slab) {
    const { into, cells, colors, from, to } = s, { nx, nz } = into, v = into.cell.x, at = cells.map((i) => [i % nx, Math.floor(i / (nx * nz)), Math.floor(i / nx) % nz]);
    const lo = [0, 1, 2].map((a) => Math.min(...at.map((p) => p[a]))), n = [0, 1, 2].map((a) => Math.max(...at.map((p) => p[a])) - lo[a] + 1);
    const shape: Shape = { cells: new Uint32Array(n[0] * n[1] * n[2]), nx: n[0], ny: n[1], nz: n[2] };
    at.forEach(([x, y, z], i) => (shape.cells[x - lo[0] + n[0] * (z - lo[2] + n[2] * (y - lo[1]))] = colors[i]));
    const geo = new VoxelPiece(shape.cells, shape, new THREE.Vector3(), v, {}, null).geometry();
    this.mesh = new THREE.Mesh(geo.translate(lo[0] * v - to.x, lo[1] * v - to.y, lo[2] * v - to.z), mat); // turns around its middle
    this.mesh.castShadow = this.mesh.receiveShadow = true;
    this.long = Math.sqrt((2 * Math.max(0.1, from.y - to.y)) / RUBBLE.gravity);
    this.move(0);
    scene.add(this.mesh);
  }

  private move(k: number) {
    const { from, to, turned, into } = this.s, { mesh } = this;
    mesh.position.lerpVectors(from, to, k);
    mesh.position.y = from.y + (to.y - from.y) * k * k;
    mesh.position.add(into.origin);
    mesh.quaternion.slerpQuaternions(turned, new THREE.Quaternion(), k);
  }

  /** False when it is a part of the house again. */
  update(dt: number, land: (s: Slab) => void): boolean {
    this.time += dt;
    this.move(Math.min(1, this.time / this.long));
    if (this.time < this.long) return true;
    if (!this.landed) {
      this.landed = true;
      land(this.s);
    }
    // until the house is drawn with it
    if ((this.s.into.dirty || this.s.into.behind) && this.time < this.long + 1) return true;
    this.free();
    return false;
  }
  free() {
    this.scene.remove(this.mesh);
    this.mesh.geometry.dispose();
  }
  /** Ends it at once. Returns what has not landed yet. */
  end(): Slab | null {
    this.free();
    return this.landed ? null : this.s;
  }
}

export class Rubble {
  private readonly drops: Drop[] = [];

  constructor(private readonly scene: THREE.Scene, private readonly source: { slabs: Generator<Slab>[]; mat: THREE.Material; land(s: Slab): void }, private readonly effects: Effects) {}

  update(dt: number) {
    const { slabs } = this.source, until = performance.now() + RUBBLE.work;
    while (slabs.length && performance.now() < until) {
      const { value, done } = slabs[0].next();
      if (done) slabs.shift();
      else this.drops.push(new Drop(this.scene, this.source.mat, value));
    }
    for (let i = this.drops.length - 1; i >= 0; i--) {
      if (!this.drops[i].update(dt, (s) => {
        this.source.land(s);
        const at = s.to.clone().add(s.into.origin);
        this.effects.dustBurst(at, UP.clone().multiplyScalar(0.3), 16, 2.4, 0x9a948a, 0.1);
        this.effects.thud(at, 0.15);
      })) this.drops.splice(i, 1);
    }
  }

  /** What still falls lies there from now on, or, if the level starts over, is gone. */
  clear(lies = false) {
    const all = [...this.drops.splice(0).map((d) => d.end()), ...this.source.slabs.splice(0).flatMap((g) => (lies ? [...g] : []))];
    if (lies) for (const s of all) if (s) this.source.land(s);
  }
}

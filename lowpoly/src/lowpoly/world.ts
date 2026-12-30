import * as THREE from 'three';
import { BODY, DEEP, STEP, type Level } from '../level';
import { HALF, HOUSE, LEVEL, SEA, groundAt, pathAt, rayGround, surfaceAt } from './land';
import { Builder, add, blend, clamp, fbm, hash, mix, noise, random, rgb, shade, smooth, unit, type RGB, type V3 } from './shape';

/** What stands in the way: boxes, upright round ones (trunks) and domes (rocks). */
export type Solid = { y0: number; y1: number; tag?: Target } & ({ kind: 'box'; x0: number; x1: number; z0: number; z1: number } | { kind: 'round' | 'dome'; x: number; z: number; r: number });
export interface Target { mesh: THREE.Object3D; hit: number; down: number }
const CELL = 8;

/** Answers what movement, camera and bullets of the game ask a level, for this world. */
export class World {
  readonly solids: Solid[] = [];
  private readonly cells = new Map<number, Solid[]>();
  private readonly key = (x: number, z: number) => Math.floor((x + HALF) / CELL) + 1000 * Math.floor((z + HALF) / CELL);

  put(s: Solid) {
    this.solids.push(s);
    const [x0, x1, z0, z1] = s.kind === 'box' ? [s.x0, s.x1, s.z0, s.z1] : [s.x - s.r, s.x + s.r, s.z - s.r, s.z + s.r], pad = 2.1;
    for (let z = Math.floor((z0 - pad) / CELL); z <= Math.floor((z1 + pad) / CELL); z++) for (let x = Math.floor((x0 - pad) / CELL); x <= Math.floor((x1 + pad) / CELL); x++) {
      const k = this.key(x * CELL + 1, z * CELL + 1);
      if (!this.cells.has(k)) this.cells.set(k, []);
      this.cells.get(k)!.push(s);
    }
  }
  private near(x: number, z: number): Solid[] {
    return this.cells.get(this.key(x, z)) ?? [];
  }
  /** Height of the top of a solid under a circle, -Infinity beside it. */
  private topOf(s: Solid, x: number, z: number, r: number): number {
    if (s.y1 < -900) return -Infinity;
    if (s.kind === 'box') return Math.hypot(Math.max(s.x0 - x, 0, x - s.x1), Math.max(s.z0 - z, 0, z - s.z1)) < r ? s.y1 : -Infinity;
    const d = Math.hypot(x - s.x, z - s.z) - r;
    if (d >= s.r) return -Infinity;
    return s.kind === 'round' ? s.y1 : s.y0 + (s.y1 - s.y0) * Math.sqrt(1 - (Math.max(0, d) / s.r) ** 2);
  }
  private highest(x: number, z: number, r: number): number {
    let h = groundAt(x, z);
    for (let i = 0; i < 6; i++) h = Math.max(h, groundAt(x + r * Math.cos(i * 1.0472), z + r * Math.sin(i * 1.0472)));
    return h;
  }
  blocked(x: number, z: number, r: number, feet = 0, tall = BODY, climb = STEP): boolean {
    if (this.highest(x, z, r) > feet + climb) return true;
    return this.near(x, z).some((s) => s.y0 < feet + tall && this.topOf(s, x, z, r) > feet + (s.kind === 'dome' ? climb : STEP));
  }
  groundAt(x: number, z: number, r: number, feet: number, climb = STEP, sink = false): number {
    // the feet stand on the slope and not on its highest corner
    let g = this.highest(x, z, r * 0.3);
    for (const s of this.near(x, z)) {
      const top = this.topOf(s, x, z, r);
      if (top > g && top <= feet + (s.kind === 'dome' ? climb : STEP)) g = top;
    }
    return sink ? g : Math.max(g, SEA - DEEP);
  }
  raycastSolids(o: THREE.Vector3, d: THREE.Vector3, far: number): number {
    let best = Infinity;
    const seen = new Set<Solid>(), flat = Math.hypot(d.x, d.z), step = flat > 1e-4 ? 4 / flat : Infinity;
    for (let t = 0; ; t += step) {
      t = Math.min(t, far);
      for (const s of this.near(o.x + d.x * t, o.z + d.z * t)) if (!seen.has(s)) {
        seen.add(s);
        best = Math.min(best, this.ray(s, o, d, far));
      }
      if (t >= far || best < t - step) return best;
    }
  }
  private ray(s: Solid, o: THREE.Vector3, d: THREE.Vector3, far: number): number {
    let t0 = 0, t1 = far;
    const slab = (p: number, v: number, a: number, b: number) => {
      if (Math.abs(v) < 1e-9) return p >= a && p <= b;
      const u = (a - p) / v, w = (b - p) / v;
      t0 = Math.max(t0, Math.min(u, w));
      t1 = Math.min(t1, Math.max(u, w));
      return t0 <= t1;
    };
    if (s.kind === 'box') return slab(o.x, d.x, s.x0, s.x1) && slab(o.y, d.y, s.y0, s.y1) && slab(o.z, d.z, s.z0, s.z1) ? t0 : Infinity;
    const high = s.kind === 'dome' ? s.y1 - s.y0 : 1, k = s.kind === 'dome' ? s.r / high : 0; // a dome is a ball that was pressed
    if (s.kind === 'round' && !slab(o.y, d.y, s.y0, s.y1)) return Infinity;
    const x = o.x - s.x, y = (o.y - s.y0) * k, z = o.z - s.z, vy = d.y * k, a = d.x * d.x + vy * vy + d.z * d.z, b = x * d.x + y * vy + z * d.z, c = x * x + y * y + z * z - s.r * s.r, q = b * b - a * c;
    if (q < 0 || a < 1e-9) return Infinity;
    t0 = Math.max(t0, (-b - Math.sqrt(q)) / a);
    t1 = Math.min(t1, (-b + Math.sqrt(q)) / a);
    return t0 <= t1 ? t0 : Infinity;
  }
  /** The target at a place, if a bullet hit one. */
  targetAt(p: THREE.Vector3): Target | null {
    const near = (s: Solid) => s.kind === 'box' && p.x > s.x0 - 0.05 && p.x < s.x1 + 0.05 && p.z > s.z0 - 0.05 && p.z < s.z1 + 0.05 && p.y > s.y0 - 0.05 && p.y < s.y1 + 0.05;
    return this.near(p.x, p.z).find((s) => s.tag && near(s))?.tag ?? null;
  }

  /** This world in the shape of a level of the game. Only what movement, camera, character and bullets use is there. */
  asLevel(): Level {
    const wet = (p: { x: number; y: number; z: number }) => (p.y < SEA && groundAt(p.x, p.z) < SEA ? { top: SEA, color: '#3f7f8c' } : null);
    return {
      arena: HALF - 3, targets: [], data: { camera: { behind: true } }, flow: { at: () => null }, scenery: { near: () => [], hidden: null },
      terrain: { ceiling: () => Infinity, holeDepth: () => 0, under: (x: number, z: number) => groundAt(x, z), raycast: rayGround, flat: false },
      blocked: this.blocked.bind(this), groundAt: this.groundAt.bind(this), raycastSolids: this.raycastSolids.bind(this),
      raycastStatic: (o: THREE.Vector3, d: THREE.Vector3, far: number) => Math.min(this.raycastSolids(o, d, far), rayGround(o, d, far)),
      waterAt: wet, afloat: ({ x, z }: THREE.Vector3) => (groundAt(x, z) < SEA ? SEA : -Infinity), tooDeep: () => false,
    } as unknown as Level;
  }
}

const flat = (receive = true) => {
  const m = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
  return (g: THREE.BufferGeometry) => {
    const mesh = new THREE.Mesh(g, m);
    mesh.castShadow = true;
    mesh.receiveShadow = receive;
    return mesh;
  };
};

// ---------- rocks ----------
/** A boulder: a ball that was cut by planes, so that it has large faces and sharp edges. */
function boulder(seed: number, detail: number): THREE.BufferGeometry {
  const r = random(seed), b = new Builder(), ball = new THREE.IcosahedronGeometry(1, detail).getAttribute('position'), cuts = Array.from({ length: 13 }, (): [V3, number] => [unit([r() * 2 - 1, r() * 1.5 - 0.5, r() * 2 - 1]), mix(0.62, 0.92, r())]);
  const at = (i: number): V3 => {
    const d = unit([ball.getX(i), ball.getY(i), ball.getZ(i)]);
    let l = 1.02 + 0.05 * noise(d[0] * 3 + 9, d[1] * 3 + d[2] * 2, seed);
    for (const [n, k] of cuts) {
      const c = d[0] * n[0] + d[1] * n[1] + d[2] * n[2];
      if (c > 0.05) l = Math.min(l, k / c);
    }
    return [d[0] * l, d[1] * l, d[2] * l];
  };
  b.differ = 0.07;
  const grey = rgb(0x858077), warm = rgb(0x938a78), moss = rgb(0x62703c);
  for (let i = 0; i < ball.count; i += 3) {
    const p = [at(i), at(i + 1), at(i + 2)] as [V3, V3, V3], up = unit(add(add(p[0], p[1]), p[2])), y = (p[0][1] + p[1][1] + p[2][1]) / 3;
    b.tri(...p, blend(blend(grey, warm, clamp(0.5 + noise(up[0] * 2, up[2] * 2, seed), 0, 1)), moss, 0.6 * smooth(0.55, 0.9, up[1]) * smooth(-0.1, 0.3, noise(up[0] * 3, up[2] * 3, seed + 1)) + 0.25 * smooth(0, -0.4, y)));
  }
  return b.geometry();
}
export function placeRocks(world: World): THREE.Group {
  const g = new THREE.Group(), kinds = 4, spots: { m: THREE.Matrix4; big: boolean }[][] = Array.from({ length: kinds }, () => []), r = random(31), up = new THREE.Vector3(0, 1, 0);
  for (let k = 0; k < 5200; k++) {
    const x = (r() * 2 - 1) * (HALF - 10), z = (r() * 2 - 1) * (HALF - 10), y = groundAt(x, z), { ny } = surfaceAt(x, z), size = 0.22 + 1.9 * r() ** 5, spin = r() * 6.28, luck = r(), press = mix(0.62, 0.95, r()), stretch = mix(0.85, 1.2, r());
    if (Math.hypot(x, z) < 7 || pathAt(x, z) < 1.2 + size || Math.hypot(x - HOUSE.x, z - HOUSE.z) < 9 + size || y < -3) continue;
    if (luck > 0.14 + 0.7 * smooth(0.93, 0.78, ny) + 0.35 * smooth(1.6, 0.2, Math.abs(y)) + 0.3 * smooth(0.1, 0.4, fbm(x / 40, z / 40, 2, 95))) continue;
    const m = new THREE.Matrix4().compose(new THREE.Vector3(x, y + size * press * 0.12, z), new THREE.Quaternion().setFromAxisAngle(up, spin), new THREE.Vector3(size * stretch, size * press, size / stretch));
    spots[k % kinds].push({ m, big: size > 0.7 });
    if (size > 0.3) world.put({ kind: 'dome', x, z, r: size * 0.88, y0: y + size * press * 0.05, y1: y + size * press * 0.98 });
  }
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
  spots.forEach((all, i) => [true, false].forEach((big) => {
    const some = all.filter((s) => s.big === big), mesh = new THREE.InstancedMesh(boulder(40 + i, big ? 3 : 2), mat, some.length);
    some.forEach((s, k) => mesh.setMatrixAt(k, s.m));
    mesh.castShadow = mesh.receiveShadow = true;
    g.add(mesh);
  }));
  return g;
}

// ---------- the house and what stands around it ----------
const WOOD = rgb(0x8a6a48), OLD = rgb(0x6f5a44), DARK = rgb(0x4a3a2c), STONE = rgb(0x8b867c), ROOF = rgb(0x5b4a42), GLASS = rgb(0x2c3a42);
export function buildHouse(world: World): THREE.Group {
  const g = new THREE.Group(), b = new Builder(), r = random(9), { x: X, z: Z } = HOUSE, base = LEVEL.house, floor = base + 0.42;
  b.differ = 0.07;
  const solid = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number) => world.put({ kind: 'box', x0: X + x0, x1: X + x1, y0: floor + y0, y1: floor + y1, z0: Z + z0, z1: Z + z1 });
  const w = 3.6, d = 2.9, high = 2.6; // half its width and depth, height of the walls
  // foundation of field stones
  for (const [n, along] of [[-1, 0], [1, 0], [-1, 1], [1, 1]] as const) {
    const long = along ? d : w;
    for (let q = -long; q < long - 0.05;) {
      const s = Math.min(mix(0.35, 0.65, r()), long - q), c: V3 = along ? [n * (w + 0.02), -0.3, q + s / 2] : [q + s / 2, -0.3, n * (d + 0.02)];
      b.box(c, along ? [0.3, 0.56, s - 0.02] : [s - 0.02, 0.56, 0.3], shade(STONE, mix(0.8, 1.1, r())), 0.05, [0, (r() - 0.5) * 0.06, 0]);
      q += s;
    }
  }
  solid(-w - 0.1, w + 0.1, -1, 0, -d - 0.1, d + 0.1);
  for (let i = 0; i < 26; i++) b.box([-w + (i + 0.5) * (2 * w / 26), -0.02, 0], [2 * w / 26 - 0.012, 0.05, 2 * d], shade(WOOD, mix(0.72, 0.92, r())), 0.004);
  // walls of lying boards between posts; openings: from, to, bottom, top
  type Hole = [number, number, number, number, 'door' | 'window'];
  const wall = (along: 'x' | 'z', at: number, long: number, holes: Hole[]) => {
    const put = (a0: number, a1: number, y0: number, y1: number, thick: number, c: RGB, out = 0, bevel = 0.008) => {
      const m = (a0 + a1) / 2, o = at + Math.sign(at) * out;
      b.box(along === 'x' ? [m, (y0 + y1) / 2, o] : [o, (y0 + y1) / 2, m], along === 'x' ? [a1 - a0, y1 - y0, thick] : [thick, y1 - y0, a1 - a0], c, bevel);
    };
    const rows = 13, h = high / rows;
    for (let k = 0; k < rows; k++) {
      const y0 = k * h, y1 = y0 + h - 0.008, cuts = holes.filter((q) => q[2] < y1 - 0.02 && q[3] > y0 + 0.02).sort((p, q) => p[0] - q[0]);
      let a = -long;
      const c = shade(blend(WOOD, OLD, r()), mix(0.88, 1.08, r()));
      for (const q of [...cuts, [long, long] as unknown as Hole]) {
        if (q[0] - a > 0.03) put(a, q[0], y0, y1, 0.13 + 0.015 * r(), c);
        a = q[1];
      }
    }
    for (const [a0, a1, y0, y1, what] of holes) {
      for (const q of [a0 - 0.05, a1 + 0.05]) put(q - 0.05, q + 0.05, y0 - 0.04, y1 + 0.06, 0.2, DARK);
      put(a0 - 0.14, a1 + 0.14, y1, y1 + 0.12, 0.22, DARK);
      if (what === 'window') {
        put(a0 - 0.14, a1 + 0.14, y0 - 0.07, y0, 0.26, DARK, 0.03);
        put(a0, a1, y0, y1, 0.02, GLASS, -0.02, 0);
        put((a0 + a1) / 2 - 0.02, (a0 + a1) / 2 + 0.02, y0, y1, 0.06, DARK, 0.01);
        put(a0, a1, (y0 + y1) / 2 - 0.02, (y0 + y1) / 2 + 0.02, 0.055, DARK, 0.01);
      }
    }
    // solid parts, with room to walk through the door
    let a = -long;
    for (const [a0, a1, , y1] of holes.filter((q) => q[4] === 'door')) {
      for (const [p, q, low] of [[a, a0, 0], [a0, a1, y1]]) along === 'x' ? solid(p, q, low, high, at - 0.08, at + 0.08) : solid(at - 0.08, at + 0.08, low, high, p, q);
      a = a1;
    }
    if (along === 'x') solid(a, long, 0, high, at - 0.08, at + 0.08);
    else solid(at - 0.08, at + 0.08, 0, high, a, long);
  };
  wall('x', d, w, [[-1.15, 0.0, 0, 2.12, 'door'], [1.0, 2.2, 0.95, 1.95, 'window'], [-2.9, -2.0, 0.95, 1.95, 'window']]);
  wall('x', -d, w, [[-1.9, -0.8, 0.95, 1.95, 'window'], [0.9, 2.0, 0, 2.12, 'door']]);
  wall('z', w, d, [[-0.7, 0.7, 0.95, 1.95, 'window']]);
  wall('z', -w, d, [[-0.7, 0.7, 0.95, 1.95, 'window']]);
  for (const x of [-w, w]) for (const z of [-d, d]) b.box([x, high / 2, z], [0.22, high + 0.04, 0.22], DARK, 0.02);
  // gables and roof
  const rise = 2.0, over = 0.55;
  for (const x of [-w, w]) for (let k = 0; k < 10; k++) {
    const y = high + (k + 0.5) * (rise / 10), half = d * (1 - (k + 0.5) / 10);
    b.box([x, y, 0], [0.12, rise / 10 - 0.008, 2 * half], shade(blend(WOOD, OLD, r()), mix(0.85, 1.05, r())), 0.008);
  }
  const slope = Math.atan2(rise, d), long = Math.hypot(rise, d) + over, rows = 13, cols = 27;
  for (const s of [1, -1]) {
    for (let k = 0; k < rows; k++) for (let i = 0; i < cols + (k % 2); i++) {
      const t = (k + 0.5) / rows, x = -w - 0.45 + ((i + (k % 2 ? 0 : 0.5)) / cols) * (2 * w + 0.9), y = high + rise + 0.1 - Math.sin(slope) * long * t, z = s * Math.cos(slope) * long * t;
      if (r() < 0.012) continue;
      b.box([clamp(x, -w - 0.42, w + 0.42), y + 0.012 * r(), z], [(2 * w + 0.9) / cols - 0.012, 0.035, long / rows + 0.09], shade(ROOF, mix(0.72, 1.2, r())), 0.005, [s * slope + s * 0.05, (r() - 0.5) * 0.03, 0]);
    }
    b.box([0, high + rise - Math.sin(slope) * long * 0.5 + 0.045, s * Math.cos(slope) * long * 0.5], [2 * w + 0.8, 0.05, long], DARK, 0, [s * slope, 0, 0]);
    for (let k = 0; k < 7; k++) {
      const t0 = k / 7, t1 = (k + 1) / 7, zs = [t0, t1].map((t) => s * Math.cos(slope) * long * t), y = high + rise - Math.sin(slope) * long * t1;
      solid(-w - 0.45, w + 0.45, y - 0.05, y + Math.sin(slope) * long / 7 + 0.1, Math.min(...zs), Math.max(...zs));
    }
  }
  b.box([0, high + rise + 0.13, 0], [2 * w + 0.92, 0.07, 0.2], DARK, 0.02);
  // chimney
  for (let k = 0; k < 16; k++) b.box([-2.1 + (r() - 0.5) * 0.02, high + 0.6 + k * 0.135, -0.9 + (r() - 0.5) * 0.02], [0.62, 0.128, 0.56], shade(STONE, mix(0.75, 1.08, r())), 0.025);
  b.box([-2.1, high + 2.8, -0.9], [0.74, 0.1, 0.68], shade(STONE, 0.8), 0.02);
  // porch with posts and two steps
  for (let i = 0; i < 12; i++) b.box([-0.6 + (i - 5.5) * 0.25, -0.04, d + 0.78], [0.238, 0.05, 1.5], shade(OLD, mix(0.85, 1.12, r())), 0.005);
  b.box([-0.6, -0.27, d + 0.78], [2.9, 0.4, 1.4], shade(STONE, 0.7), 0.03);
  solid(-2.1, 0.9, -1, -0.015, d, d + 1.53);
  for (const [k, y] of [[0, -0.19], [1, -0.32]] as const) {
    b.box([-0.6, y, d + 1.7 + k * 0.3], [1.7, 0.09, 0.32], shade(OLD, 0.95), 0.012);
    solid(-1.45, 0.25, -1, y + 0.045, d + 1.5, d + 1.86 + k * 0.3);
  }
  for (const s of [-1.92, 0.72]) {
    b.box([s, 1.12, d + 1.42], [0.13, 2.3, 0.13], DARK, 0.015);
    b.box([s, 2.02, d + 1.18], [0.08, 0.08, 0.6], DARK, 0.01, [0.75, 0, 0]);
    solid(s - 0.07, s + 0.07, 0, 2.25, d + 1.35, d + 1.49);
  }
  for (let i = 0; i < 13; i++) b.box([-0.6 + (i - 6) * 0.245, 2.36, d + 0.85], [0.232, 0.03, 1.75], shade(ROOF, mix(0.8, 1.15, r())), 0.004, [0.17, 0, 0]);
  // inside: table and bench
  b.box([2.1, 0.74, -0.5], [0.8, 0.05, 1.5], WOOD, 0.01);
  for (const x of [1.78, 2.42]) for (const z of [-1.15, 0.15]) b.box([x, 0.36, z], [0.07, 0.72, 0.07], OLD, 0.006);
  solid(1.7, 2.5, 0.6, 0.765, -1.25, 0.25);
  b.box([1.25, 0.42, -0.5], [0.3, 0.05, 1.4], WOOD, 0.01);
  for (const z of [-1.05, 0.05]) b.box([1.25, 0.2, z], [0.26, 0.4, 0.05], OLD, 0.006);
  solid(1.1, 1.4, 0, 0.445, -1.2, 0.2);
  const house = flat()(b.geometry());
  house.position.set(X, floor, Z);
  g.add(house);

  // ---------- crates, walls, fences: to climb over, up and to take cover ----------
  const o = new Builder();
  o.differ = 0.06;
  const box = (x: number, z: number, s: number, up = 0) => {
    const y = groundAt(x, z) - 0.03 + up, c = shade(WOOD, mix(0.9, 1.1, r()));
    o.box([x, y + s / 2, z], [s - 0.07, s - 0.07, s - 0.07], shade(c, 0.72), 0);
    for (const a of [-1, 1]) for (const e of [-1, 1]) {
      const h = (s / 2 - 0.05);
      o.box([x + a * h, y + s / 2, z + e * h], [0.1, s, 0.1], c, 0.01);
      for (const t of [-1, 1]) {
        o.box([x, y + s / 2 + t * h, z + e * h], [s - 0.2, 0.1, 0.085], c, 0.01);
        o.box([x + e * h, y + s / 2 + t * h, z], [0.085, 0.1, s - 0.2], c, 0.01);
      }
    }
    for (const e of [-1, 1]) {
      o.box([x, y + s / 2, z + e * (s / 2 - 0.03)], [0.09, (s - 0.2) * 1.38, 0.04], shade(c, 0.9), 0.006, [0, 0, 0.785]);
      o.box([x + e * (s / 2 - 0.03), y + s / 2, z], [0.04, (s - 0.2) * 1.38, 0.09], shade(c, 0.9), 0.006, [0.785, 0, 0]);
    }
    world.put({ kind: 'box', x0: x - s / 2, x1: x + s / 2, z0: z - s / 2, z1: z + s / 2, y0: y - 0.5, y1: y + s });
  };
  box(7, 5, 1.0);
  box(8.15, 5.2, 1.0);
  box(7.6, 5.1, 0.8, 0.985);
  box(15.5, -19, 1.2);
  box(16.2, -17.4, 0.8);
  box(-9, -8, 1.8);
  // dry stone walls
  const stones = (x0: number, z0: number, long: number, along: 'x' | 'z', h: number) => {
    for (let a = 0; a < long; a += 1) {
      const cx = along === 'x' ? x0 + a + 0.5 : x0, cz = along === 'x' ? z0 : z0 + a + 0.5, y = groundAt(cx, cz) - 0.12, n = Math.round(h / 0.17);
      for (let k = 0; k < n; k++) for (let q = -(k % 2) * 0.2; q < 0.98;) {
        const s = mix(0.24, 0.46, r()), m = q + s / 2 - 0.5;
        o.box(along === 'x' ? [cx + m, y + (k + 0.5) * (h / n) + 0.06, cz + (r() - 0.5) * 0.05] : [cx + (r() - 0.5) * 0.05, y + (k + 0.5) * (h / n) + 0.06, cz + m], along === 'x' ? [s, h / n + 0.01, 0.46 - 0.09 * (k / n)] : [0.46 - 0.09 * (k / n), h / n + 0.01, s], shade(STONE, mix(0.72, 1.12, r())), 0.035, [(r() - 0.5) * 0.08, (r() - 0.5) * 0.1, (r() - 0.5) * 0.08]);
        q += s;
      }
      world.put({ kind: 'box', x0: cx - (along === 'x' ? 0.5 : 0.22), x1: cx + (along === 'x' ? 0.5 : 0.22), z0: cz - (along === 'x' ? 0.22 : 0.5), z1: cz + (along === 'x' ? 0.22 : 0.5), y0: y - 0.5, y1: y + h + 0.06 });
    }
  };
  stones(-14, -4, 9, 'x', 0.95);
  stones(10, 1, 6, 'z', 0.95);
  stones(-6, -16, 7, 'x', 1.5);
  // a fence along the garden
  for (let i = 0; i < 12; i++) {
    const x = HOUSE.x + 6.5, z = HOUSE.z - 7 + i * 1.5, y = groundAt(x, z);
    o.box([x, y + 0.5, z], [0.1, 1.25, 0.1], shade(OLD, mix(0.85, 1.1, r())), 0.012, [(r() - 0.5) * 0.08, r(), (r() - 0.5) * 0.08]);
    if (i === 11) break;
    const y2 = groundAt(x, z + 1.5);
    for (const h of [0.45, 0.85]) o.box([x + 0.06, (y + y2) / 2 + h, z + 0.75], [0.035, 0.11, 1.62], shade(WOOD, mix(0.8, 1.05, r())), 0.008, [-Math.atan2(y2 - y, 1.5) + (r() - 0.5) * 0.03, 0, 0]);
    world.put({ kind: 'box', x0: x - 0.06, x1: x + 0.1, z0: z - 0.05, z1: z + 1.55, y0: Math.min(y, y2) - 0.3, y1: Math.max(y, y2) + 0.92 });
  }
  g.add(flat()(o.geometry()));
  return g;
}

/** Steel figures that fall over when they are hit often enough, and get up again. */
export function placeTargets(world: World): { group: THREE.Group; all: Target[] } {
  const group = new THREE.Group(), all: Target[] = [], make = flat(), b = new Builder(), WHITE = rgb(0xd8d4ca);
  const outline: [number, number][] = [[-0.23, 0.55], [0.23, 0.55], [0.25, 1.35], [0.2, 1.46], [0.075, 1.5], [0.105, 1.6], [0.09, 1.72], [0, 1.78], [-0.09, 1.72], [-0.105, 1.6], [-0.075, 1.5], [-0.2, 1.46], [-0.25, 1.35]];
  b.plate(outline, 0.012, WHITE, 0.004);
  b.pipe([[-0.0135, 1.15, 0], [0.0135, 1.15, 0]], [0.1, 0.1], 14, rgb(0xb5402c));
  for (const z of [-0.12, 0.12]) b.box([0, 0.28, z], [0.03, 0.56, 0.05], rgb(0x4b4a48), 0.005);
  b.box([0, 0.02, 0], [0.5, 0.05, 0.5], rgb(0x4b4a48), 0.01);
  const shape = b.geometry();
  for (const [x, z] of [[3, -22], [-4, -28], [-13, -24], [-22, -12], [6, -38]]) {
    const y = groundAt(x, z), mesh = make(shape);
    mesh.position.set(x, y, z);
    mesh.rotation.y = Math.PI / 2;
    group.add(mesh);
    const t: Target = { mesh, hit: 0, down: 0 };
    all.push(t);
    world.put({ kind: 'box', x0: x - 0.25, x1: x + 0.25, z0: z - 0.04, z1: z + 0.04, y0: y + 0.5, y1: y + 1.78, tag: t });
  }
  return { group, all };
}

// ---------- water, sky, clouds ----------
export function makeWater(): { mesh: THREE.Mesh; time: { value: number } } {
  const pos: number[] = [], deep: number[] = [], step = 3, time = { value: 0 };
  const at = (i: number, j: number) => [i * step + (hash(i, j, 3) - 0.5) * 1.6, j * step + (hash(i, j, 4) - 0.5) * 1.6], n = Math.floor(HALF / step);
  for (let j = -n; j < n; j++) for (let i = -n; i < n; i++) {
    const c = [[i, j], [i, j + 1], [i + 1, j + 1], [i + 1, j]].map(([a, d]) => at(a, d)), h = c.map(([x, z]) => SEA - groundAt(x, z));
    if (Math.max(...h) < -0.4) continue;
    for (const k of [0, 1, 2, 0, 2, 3]) {
      pos.push(c[k][0], SEA, c[k][1]);
      deep.push(h[k]);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('deep', new THREE.Float32BufferAttribute(deep, 1));
  const m = new THREE.MeshPhongMaterial({ color: 0xffffff, flatShading: true, transparent: true, specular: 0x9fb4bd, shininess: 90 });
  m.onBeforeCompile = (s) => {
    s.uniforms.uTime = time;
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute float deep;\nuniform float uTime;\nvarying float vDeep;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>\nvDeep = deep;
        transformed.y += (sin(position.x * 0.31 + uTime * 1.1) + sin(position.z * 0.43 - uTime * 0.9) + sin((position.x + position.z) * 0.67 + uTime * 1.7) * 0.5) * 0.045 * smoothstep(-0.2, 1.5, deep);`);
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vDeep;')
      .replace('#include <color_fragment>', `float d = smoothstep(0.0, 4.5, vDeep);
        diffuseColor.rgb = mix(vec3(0.16, 0.36, 0.36), vec3(0.02, 0.11, 0.17), d);
        diffuseColor.rgb = mix(vec3(0.75, 0.82, 0.8), diffuseColor.rgb, smoothstep(0.02, 0.14, vDeep));
        diffuseColor.a = mix(0.5, 0.93, smoothstep(0.1, 2.2, vDeep));`);
  };
  const mesh = new THREE.Mesh(g, m);
  mesh.receiveShadow = true;
  return { mesh, time };
}

export const SUN = new THREE.Vector3(-0.52, 0.62, 0.42).normalize();
export const HAZE = new THREE.Color(0xb9cad6);
export function makeSky(): THREE.Group {
  const g = new THREE.Group();
  const dome = new THREE.Mesh(new THREE.SphereGeometry(1800, 32, 20), new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false, uniforms: { sun: { value: SUN }, haze: { value: HAZE } },
    vertexShader: 'varying vec3 vWay; void main() { vWay = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `uniform vec3 sun; uniform vec3 haze; varying vec3 vWay;
      void main() {
        vec3 d = normalize(vWay);
        float s = max(dot(d, sun), 0.0);
        vec3 c = mix(haze, vec3(0.13, 0.31, 0.62), pow(smoothstep(-0.02, 0.75, d.y), 0.62));
        c += vec3(1.0, 0.82, 0.55) * (0.22 * pow(s, 10.0) + 0.5 * pow(s, 160.0)) + vec3(9.0, 8.0, 6.0) * smoothstep(0.99955, 0.9998, s);
        gl_FragColor = vec4(c, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  }));
  dome.renderOrder = -1;
  dome.frustumCulled = false;
  g.add(dome);
  // clouds: heaps of faceted balls, flat below
  const r = random(17), b = new Builder(), ball = new THREE.IcosahedronGeometry(1, 2).getAttribute('position');
  b.differ = 0.01;
  for (let k = 0; k < 26; k++) {
    const a = r() * 6.283, far = mix(420, 1250, Math.sqrt(r())), c: V3 = [Math.cos(a) * far, mix(250, 330, r()), Math.sin(a) * far], size = mix(28, 62, r()), turn = r() * 3.14, puffs = 6 + Math.floor(r() * 5);
    for (let p = 0; p < puffs; p++) {
      const t = (p / (puffs - 1)) * 2 - 1, s = size * mix(0.38, 0.72, r()) * (1.15 - Math.abs(t) * 0.65), m: V3 = [c[0] + Math.cos(turn) * t * size * 1.5 + (r() - 0.5) * size * 0.5, c[1] + s * 0.4, c[2] + Math.sin(turn) * t * size * 1.5 + (r() - 0.5) * size * 0.5];
      for (let i = 0; i < ball.count; i += 3) {
        const q = [0, 1, 2].map((o): V3 => {
          const [x, y, z] = [ball.getX(i + o), ball.getY(i + o), ball.getZ(i + o)], l = s * (1 + 0.16 * noise(x * 2.1 + p * 7, y * 2.1 + z * 1.7 + k, 6));
          return [m[0] + x * l, m[1] + (y < 0 ? y * 0.22 : y * 0.8) * l, m[2] + z * l];
        });
        const low = q[0][1] < m[1];
        b.tri(q[0], q[1], q[2], low ? [0.72, 0.77, 0.85] : [1, 1, 1]);
      }
    }
  }
  const clouds = new THREE.Mesh(b.geometry(), new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, fog: false, emissive: 0x5f7185, emissiveIntensity: 0.55 }));
  clouds.name = 'clouds';
  g.add(clouds);
  return g;
}

/** Splinters and dust where a bullet hits. */
export class Chips {
  readonly mesh = new THREE.InstancedMesh(new THREE.TetrahedronGeometry(1), new THREE.MeshLambertMaterial({ flatShading: true }), 400);
  private readonly all: { p: THREE.Vector3; v: THREE.Vector3; t: number; life: number; s: number; heavy: boolean }[] = [];
  private next = 0;
  constructor() {
    this.mesh.frustumCulled = false;
    const none = new THREE.Matrix4().makeScale(0, 0, 0);
    for (let i = 0; i < 400; i++) {
      this.all.push({ p: new THREE.Vector3(), v: new THREE.Vector3(), t: 1, life: 0, s: 0, heavy: true });
      this.mesh.setMatrixAt(i, none);
      this.mesh.setColorAt(i, new THREE.Color());
    }
  }
  burst(at: THREE.Vector3, way: THREE.Vector3, color: THREE.Color, many: number, dust = true) {
    for (let k = 0; k < many; k++) {
      const c = this.all[this.next], soft = dust && k % 3 === 0;
      c.p.copy(at);
      c.v.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(soft ? 1.4 : 4).addScaledVector(way, soft ? 0.9 : 2.6);
      c.t = 0;
      c.life = soft ? 0.55 : 0.4 + Math.random() * 0.5;
      c.s = soft ? 0.05 : 0.012 + Math.random() * 0.022;
      c.heavy = !soft;
      this.mesh.setColorAt(this.next, color.clone().multiplyScalar(soft ? 1.35 : 0.75 + Math.random() * 0.4));
      this.next = (this.next + 1) % this.all.length;
    }
    this.mesh.instanceColor!.needsUpdate = true;
  }
  update(dt: number) {
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3();
    let any = false;
    this.all.forEach((c, i) => {
      if (c.life <= 0) return;
      any = true;
      c.t += dt;
      if (c.t > c.life) c.life = 0;
      if (c.heavy) c.v.y -= 14 * dt;
      else c.v.multiplyScalar(Math.exp(-4 * dt));
      c.p.addScaledVector(c.v, dt);
      const k = c.life ? c.s * (c.heavy ? 1 : (1 + 3 * c.t / c.life) * (1 - c.t / c.life)) : 0;
      this.mesh.setMatrixAt(i, m.compose(c.p, q.setFromEuler(new THREE.Euler(c.t * 9 + i, c.t * 7, i)), s.setScalar(k)));
    });
    if (any) this.mesh.instanceMatrix.needsUpdate = true;
  }
}

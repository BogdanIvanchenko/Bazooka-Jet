import * as THREE from 'three';
import type { Level } from './level';
import type { VoxelTarget } from './voxel';
import { ARROWS } from './bow';
import { CONFIG } from './config';

/** What an arrow is: an ordinary one, or one that explodes. */
export type ArrowKind = 0 | 1;
export interface ArrowHit { point: THREE.Vector3; normal: THREE.Vector3; dir: THREE.Vector3; target: VoxelTarget | null }
interface Arrow {
  id: string;
  kind: ArrowKind;
  tip: THREE.Vector3;
  vel: THREE.Vector3;
  way: THREE.Vector3; // where it points
  local: boolean;
  power: number; // how far the string was drawn, 0–1
  age: number;
  wet: boolean;
  /** Seconds since it hit something; −1 while it flies. */
  stuck: number;
  loose: boolean; // what it stuck in is gone: it falls, and only lies there
}

const MOST = 48; // of each kind at once
const FAR = 8; // seconds an arrow flies at most
const GRAVITY = 9.8;
const DEEP = 0.07; // metres of it that are in what it hit
export const arrowGravity = () => (GRAVITY * CONFIG.weapons.bow.drop) / 100;
/** Metres per second for a string drawn so far. */
export const arrowSpeed = (pull: number) => CONFIG.weapons.bow.speed * (0.3 + 0.7 * pull);

/** The way an arrow has to leave `from` to come down at `to`, or as near as it can. */
export function arrowVelocity(from: THREE.Vector3, to: THREE.Vector3, speed: number): THREE.Vector3 {
  const d = to.clone().sub(from), far = Math.hypot(d.x, d.z), g = arrowGravity();
  if (far < 0.3 || g < 0.01) return d.normalize().multiplyScalar(speed);
  const s2 = speed * speed, root = s2 * s2 - g * (g * far * far + 2 * d.y * s2);
  const up = root < 0 ? Math.PI / 4 : Math.atan((s2 - Math.sqrt(root)) / (g * far)); // the flatter one of the two
  return new THREE.Vector3((d.x / far) * Math.cos(up), Math.sin(up), (d.z / far) * Math.cos(up)).multiplyScalar(speed);
}

/** What is in the way from `a` on along `dir`, up to `long` metres. */
function first(level: Level, a: THREE.Vector3, dir: THREE.Vector3, long: number): { t: number; normal: THREE.Vector3; target: VoxelTarget | null } | null {
  let t = Math.min(level.raycastSolids(a, dir, long), level.terrain.raycast(a, dir, long)), normal = dir.clone().negate(), target: VoxelTarget | null = null;
  for (const q of level.targets) {
    const h = q.raycast(a, dir, Math.min(long, t));
    if (h && h.t < t) [t, normal, target] = [h.t, h.normal, q];
  }
  return t <= long ? { t, normal, target } : null;
}

/** One step of a flight. `pos` and `vel` are moved on; tells what it hit. */
function step(level: Level, pos: THREE.Vector3, vel: THREE.Vector3, dt: number) {
  const g = arrowGravity(), way = vel.clone().multiplyScalar(dt);
  way.y -= 0.5 * g * dt * dt;
  vel.y -= g * dt;
  const long = way.length();
  if (long < 1e-6) return null;
  way.divideScalar(long);
  const hit = first(level, pos, way, long);
  pos.addScaledVector(way, hit ? hit.t : long);
  return hit && { ...hit, way };
}

/** The flight as a line, for the one who aims. Returns where it ends. */
export function arrowPath(level: Level, from: THREE.Vector3, vel: THREE.Vector3, out: THREE.Vector3[]): THREE.Vector3 {
  const pos = from.clone(), v = vel.clone(), dt = Math.max(1 / 60, 1 / vel.length());
  out.length = 0;
  out.push(pos.clone());
  for (let i = 0; i < 120; i++) {
    const hit = step(level, pos, v, dt);
    out.push(pos.clone());
    if (hit) break;
  }
  return pos;
}

/** Arrows that fly, and those that stick in things for a while. */
export class Arrows {
  private readonly all: Arrow[] = [];
  readonly meshes: THREE.InstancedMesh[];
  private readonly trails: THREE.InstancedMesh;
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly one = new THREE.Vector3(1, 1, 1);
  private turn = 0;
  onHit: (h: ArrowHit, power: number) => void = () => {};
  onStick: (p: THREE.Vector3) => void = () => {};
  onBoom: (id: string, p: THREE.Vector3) => void = () => {};
  onWater: (p: THREE.Vector3, dir: THREE.Vector3, color: string) => void = () => {};
  /** After how many of the next `long` metres does it meet a character? Then it hurts it, and the arrow is gone. Infinity: none. */
  onBody: (from: THREE.Vector3, dir: THREE.Vector3, long: number, a: { kind: ArrowKind; local: boolean; power: number }) => number = () => Infinity;
  /** Something glows behind an explosive one. */
  onSpark: (p: THREE.Vector3) => void = () => {};

  constructor(scene: THREE.Scene, private readonly level: Level) {
    const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
    this.meshes = ARROWS.map((g) => new THREE.InstancedMesh(g(), mat, MOST));
    this.trails = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1).translate(0, 0, -0.5), new THREE.MeshBasicMaterial({ color: 0xbfd0d8, transparent: true, opacity: 0.35, depthWrite: false }), MOST * 2);
    for (const m of [...this.meshes, this.trails]) {
      m.frustumCulled = false;
      m.receiveShadow = false;
      scene.add(m);
    }
    this.draw(); // the graphics card gets ready for them now, not at the first shot
  }

  shoot(id: string, kind: ArrowKind, from: THREE.Vector3, vel: THREE.Vector3, power: number, local: boolean) {
    const same = this.all.filter((a) => a.kind === kind);
    if (same.length >= MOST) this.all.splice(this.all.indexOf(same.find((a) => a.stuck >= 0) ?? same[0]), 1);
    this.all.push({ id, kind, tip: from.clone(), vel: vel.clone(), way: vel.clone().normalize(), local, power, age: 0, wet: !!this.level.waterAt(from), stuck: -1, loose: false });
  }

  /** The explosion of someone else's arrow came. */
  remove(id: string) {
    const i = this.all.findIndex((a) => a.id === id);
    if (i >= 0) this.all.splice(i, 1);
  }

  clear() {
    this.all.length = 0;
    this.draw();
  }

  /** Puts it into what is there now. Its own hit may have made a hole; then it sits at the bottom of that. */
  private seat(a: Arrow): boolean {
    const h = first(this.level, a.tip.clone().addScaledVector(a.way, -DEEP - 0.15), a.way, a.stuck < 0.5 ? 1.8 : 0.75); // later it doesn't jump far
    if (!h) return false;
    a.tip.addScaledVector(a.way, h.t - 0.15);
    return true;
  }

  private land(a: Arrow, hit: { normal: THREE.Vector3; target: VoxelTarget | null; way: THREE.Vector3 }) {
    a.stuck = 0;
    if (a.loose) return;
    a.way.copy(hit.way);
    const at = a.tip.clone();
    a.tip.addScaledVector(a.way, DEEP);
    this.onStick(at);
    if (a.local && a.kind === 0) {
      this.onHit({ point: at, normal: hit.normal, dir: a.way.clone(), target: hit.target }, a.power);
      if (!this.seat(a)) this.drop(a);
    }
  }
  private drop(a: Arrow) {
    a.loose = true;
    a.stuck = -1;
    a.age = 0;
    a.vel.copy(a.way).multiplyScalar(-0.6).setY(0);
  }

  update(dt: number) {
    const { stay } = CONFIG.weapons.bow, { fuse } = CONFIG.weapons.boomarrow, booms: Arrow[] = [];
    for (const a of this.all) {
      if (a.stuck >= 0) {
        a.stuck += dt;
        if (a.kind === 1 && a.stuck >= fuse && a.local) booms.push(a);
        continue;
      }
      a.age += dt;
      const w = this.level.waterAt(a.tip);
      if (w && !a.wet) this.onWater(a.tip.clone().setY(w.top), a.vel.clone().normalize(), w.color);
      a.wet = !!w;
      if (w) a.vel.multiplyScalar(Math.exp(-3 * dt)); // it soon gets slow
      const from = a.tip.clone(), hit = step(this.level, a.tip, a.vel, dt), flown = a.tip.clone().sub(from), long = flown.length();
      const body = a.loose || long < 1e-6 ? Infinity : this.onBody(from, flown.divideScalar(long), long, a);
      if (body < Infinity) {
        a.tip.copy(from).addScaledVector(flown, body);
        if (a.kind === 1 && a.local) booms.push(a);
        a.age = Infinity;
        continue;
      }
      if (!a.loose && a.vel.lengthSq() > 1) a.way.copy(a.vel).normalize();
      if (a.loose) a.way.lerp(new THREE.Vector3(a.way.x, 0, a.way.z), Math.min(1, 6 * dt)).normalize(); // it comes to lie flat
      if (hit) this.land(a, hit);
      else if (a.kind === 1 && Math.random() < 40 * dt) this.onSpark(a.tip.clone().addScaledVector(a.way, -0.2));
    }
    // one of them each frame: what it stuck in may be gone
    const one = this.all[this.turn++ % Math.max(1, this.all.length)];
    if (one && one.stuck > 0.1 && !one.loose && !this.seat(one)) this.drop(one);
    // (someone else's explosive arrow is taken away by its explosion; if that never comes, later)
    for (let i = this.all.length - 1; i >= 0; i--) {
      const a = this.all[i];
      if (booms.includes(a) || a.age > FAR || a.stuck > (a.kind ? fuse + 2 : stay)) this.all.splice(i, 1);
    }
    this.draw();
    for (const a of booms) this.onBoom(a.id, a.tip.clone().addScaledVector(a.way, -DEEP - 0.05));
  }

  private draw() {
    const z = new THREE.Vector3(0, 0, 1), n = [0, 0], size = new THREE.Vector3();
    let t = 0;
    for (const a of this.all) {
      this.q.setFromUnitVectors(z, a.way);
      this.meshes[a.kind].setMatrixAt(n[a.kind]++, this.m.compose(a.tip, this.q, this.one));
      const long = Math.min(2.2, a.vel.length() * Math.min(a.age, 0.05));
      if (a.stuck < 0 && !a.loose && long > 0.8) this.trails.setMatrixAt(t++, this.m.compose(a.tip.clone().addScaledVector(a.way, -0.6), this.q, size.set(0.016, 0.016, long)));
    }
    // always one of each, if need be too small to see
    this.m.makeScale(0, 0, 0);
    this.meshes.forEach((m, k) => {
      if (!n[k]) m.setMatrixAt(n[k]++, this.m);
      m.count = n[k];
      m.instanceMatrix.needsUpdate = true;
    });
    if (!t) this.trails.setMatrixAt(t++, this.m);
    this.trails.count = t;
    this.trails.instanceMatrix.needsUpdate = true;
  }
}

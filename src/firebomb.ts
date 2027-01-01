import * as THREE from 'three';
import { between, fine } from './body';
import { CONFIG, type FirebombConfig } from './config';
import type { Flames } from './flame';
import type { Level } from './level';

/**
 * The Molotov cocktail and the incendiary grenade. Both fly, bounce and roll like real things. The burning liquid in them
 * bursts into drops: each of them flies on its own, runs along floors until it is slow, runs down walls, falls off edges and
 * drips from ceilings, and burns where it stays. Chance comes from a seed, so that all players see the same.
 */
export type BombKind = 1 | 2; // 0 is the ordinary grenade
export const bombConfig = (kind: BombKind): FirebombConfig => CONFIG.weapons[kind === 1 ? 'molotov' : 'incendiary'];

const G = 9.81; // m/s²
const STEP = 1 / 60, MOST_STEPS = 6; // so many are worked out in one frame
const MOST = 1400; // pieces of liquid that are drawn
const ROUND = 0.035; // radius of what is thrown
const FILM = 6; // how quickly a film of liquid slows down, per second: it gets as far as its speed / FILM
const CLING = 17; // the same for the thin rest that runs down a wall
const SOOT = 10; // seconds that burnt places stay black
const DOWN = new THREE.Vector3(0, -1, 0);

const glass = 0x5d7a3a, amber = 0xb8792a, cloth = 0xcfc6b0;
export const bottleGeometry = fine([-0.045, -0.13, -0.045], [0.045, 0.2, 0.045], (x, y, z) => {
  const r = Math.hypot(x, z), wide = y < 0.02 ? 0.034 : y < 0.07 ? 0.034 - (y - 0.02) * 0.42 : 0.013;
  if (y > 0.115) return y < 0.185 && Math.hypot(x - (y - 0.115) * 0.2, z) < 0.016 ? (y > 0.16 ? 0x2a211c : cloth) : 0;
  if (y > 0.1) return r < 0.019 ? cloth : 0;
  if (y < -0.12 || r > wide) return 0;
  return between(y, -0.075, -0.025) && x > 0.008 ? cloth : y > 0.0 ? glass : amber;
});
export const canGeometry = fine([-0.045, -0.09, -0.045], [0.045, 0.12, 0.045], (x, y, z) => {
  const r = Math.hypot(x, z);
  if (between(y, -0.075, 0.06) && r < 0.033) return y < -0.067 || y > 0.052 ? 0x4a4d52 : between(y, 0.012, 0.028) ? 0xe8c23a : 0xa8372a;
  if (between(y, 0.06, 0.095) && r < 0.014) return 0x8d9096;
  return (between(y, 0.085, 0.101) && between(x, -0.008, 0.04) && Math.abs(z) < 0.01) || (between(y, -0.02, 0.093) && between(x, 0.034, 0.043) && Math.abs(z) < 0.01) ? 0x8d9096 : 0;
});

/** An ordinary grenade, as it is in the hand. */
export const nadeGeometry = fine([-0.05, -0.06, -0.05], [0.06, 0.08, 0.05], (x, y, z) => {
  if (Math.hypot(x, y * 0.85, z) < 0.036) return Math.floor((y + 0.1) / 0.008) % 3 && Math.floor((Math.atan2(z, x) + 4) * 2.2) % 3 ? 0x4c6636 : 0x35491f;
  if (between(y, 0.038, 0.062) && Math.hypot(x, z) < 0.013) return 0x8d9096;
  return (between(y, 0.054, 0.068) && between(x, -0.008, 0.036) && Math.abs(z) < 0.01) || (between(y, -0.01, 0.06) && between(x, 0.036, 0.045) && Math.abs(z) < 0.01) ? 0x8d9096 : 0;
});

/** How far it is to what is in the way, or Infinity. */
function gap(level: Level, o: THREE.Vector3, d: THREE.Vector3, max: number): number {
  let t = level.raycastStatic(o, d, max);
  for (const q of level.targets) t = Math.min(t, q.raycast(o, d, Math.min(t, max))?.t ?? Infinity);
  return t <= max ? t : Infinity;
}
const u1 = new THREE.Vector3(), u2 = new THREE.Vector3(), near = new THREE.Vector3();
/** What a ray hits, and which way that surface faces: found with two more rays right next to it. */
function strike(level: Level, o: THREE.Vector3, d: THREE.Vector3, max: number): { t: number; n: THREE.Vector3 } | null {
  const t = gap(level, o, d, max);
  if (t === Infinity) return null;
  u1.set(Math.abs(d.y) < 0.9 ? 0 : 1, Math.abs(d.y) < 0.9 ? 1 : 0, 0).cross(d).normalize();
  u2.crossVectors(d, u1);
  const n = d.clone().negate();
  for (const u of [u1, u2]) {
    for (const e of [0.05, -0.05]) {
      const more = gap(level, near.copy(o).addScaledVector(u, e), d, t + 0.4) - t;
      if (Math.abs(more) > 0.35) continue; // an edge
      n.addScaledVector(u, more / e);
      break;
    }
  }
  n.normalize();
  for (const a of ['x', 'y', 'z'] as const) if (Math.abs(n[a]) > 0.92) n.set(0, 0, 0)[a] = d[a] > 0 ? -1 : 1; // the sides of voxels are straight
  return { t, n };
}

function chance(seed: number) {
  let a = seed >>> 0;
  return (lo = 0, hi = 1) => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return lo + (((t ^ (t >>> 14)) >>> 0) / 4294967296) * (hi - lo);
  };
}
const rnd = (a: number, b: number) => a + Math.random() * (b - a);

/** Where a throw comes down with something of its speed left: what broke it, and how fast it was. */
export interface Burst { id: string; kind: BombKind; p: THREE.Vector3; n: THREE.Vector3; v: THREE.Vector3 }

/** `panes`: where it went through glass in this step, and has to break it. */
interface Flight { panes?: THREE.Vector3[]; kind: BombKind; pos: THREE.Vector3; vel: THREE.Vector3; t: number; still: number; hit: number }
/** One step of a throw. True when it bursts; then `n` is the surface it is at. */
function fly(level: Level, f: Flight, n: THREE.Vector3): boolean {
  const c = bombConfig(f.kind);
  f.t += STEP;
  f.hit = 0;
  const way = f.vel.clone().multiplyScalar(STEP);
  way.y -= 0.5 * G * STEP * STEP;
  f.vel.y -= G * STEP;
  const long = way.length();
  if (long > 1e-6) {
    way.divideScalar(long);
    const h = level.pastGlass(f.pos, way, long + ROUND, (o, max) => strike(level, o, way, max), f.panes);
    if (!h) f.pos.addScaledVector(way, long);
    else {
      f.pos.addScaledVector(way, Math.max(0, h.t - ROUND)).addScaledVector(h.n, 0.004);
      n.copy(h.n);
      const into = -f.vel.dot(h.n);
      if (f.kind === 1 && into >= c.crack) return true;
      if (into > 0) {
        // friction takes from the way along the surface, in proportion to how hard it was pressed on it
        const along = f.vel.clone().addScaledVector(h.n, into), speed = along.length(), back = into * (c.bounce / 100);
        along.multiplyScalar(speed > 0 ? Math.max(0, 1 - Math.min(0.35 * (into + back), 0.4 * speed + 0.02) / speed) : 0);
        f.vel.copy(along).addScaledVector(h.n, back < 0.4 ? 0 : back);
        f.hit = into;
      }
    }
  }
  f.still = f.vel.lengthSq() < 0.06 ? f.still + STEP : 0;
  // a bottle that didn't break: soon the rag sets it on fire where it lies
  return f.kind === 1 ? f.still > 1 || f.t > 8 : f.t >= c.fuse;
}

/** The throw that comes down at `to`, if nothing is in its way. */
export function bombVelocity(from: THREE.Vector3, to: THREE.Vector3): THREE.Vector3 {
  const T = 0.6 + 0.045 * Math.hypot(to.x - from.x, to.z - from.z), v = to.clone().sub(from).divideScalar(T);
  v.y += 0.5 * G * T;
  return v;
}

/** The throw as a line, for the one who aims. Returns where it bursts. */
export function bombPath(level: Level, kind: BombKind, from: THREE.Vector3, vel: THREE.Vector3, out: THREE.Vector3[]): THREE.Vector3 {
  const f: Flight = { kind, pos: from.clone(), vel: vel.clone(), t: 0, still: 0, hit: 0 }, n = new THREE.Vector3();
  out.length = 0;
  out.push(from.clone());
  for (let i = 0; i < 180; i++) {
    const end = fly(level, f, n);
    if (end || f.hit || i % 2) out.push(f.pos.clone());
    if (end || f.still > 0.1) break;
  }
  return f.pos;
}

interface Thrown extends Flight { id: string; local: boolean; mesh: THREE.Mesh; axis: THREE.Vector3; turns: number; over: number }
/** `n` is null while it flies; `v` is how fast it is, `left` how many seconds it burns, `run` how far it still runs down a wall. */
interface Drop { p: THREE.Vector3; v: THREE.Vector3; n: THREE.Vector3 | null; left: number; run: number; trail: number }
interface Patch { p: THREE.Vector3; n: THREE.Vector3; left: number; size: number; turn: number }
interface Spill { id: number; kind: BombKind; local: boolean; at: THREE.Vector3; drops: Drop[]; patches: Patch[]; rnd: ReturnType<typeof chance>; age: number; tick: number; harm: number; turn: number; most: number }

export class Firebombs {
  private thrown: Thrown[] = [];
  private spills: Spill[] = [];
  private count = 0;
  private owed = 0;
  private readonly geos: THREE.BufferGeometry[];
  private readonly mat = new THREE.MeshLambertMaterial({ vertexColors: true });
  private readonly liquid: THREE.InstancedMesh;
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly s = new THREE.Vector3();
  private readonly at = new THREE.Vector3();
  private readonly color = new THREE.Color();
  /** One's own throw bursts: everyone has to know. */
  onBurst: (b: Burst) => void = () => {};
  /** One's own throw goes through a window there, with that speed. */
  onGlass: (p: THREE.Vector3, v: THREE.Vector3) => void = () => {};
  onBounce: (kind: BombKind, p: THREE.Vector3, speed: number) => void = () => {};
  onWater: (p: THREE.Vector3, color: string, big: boolean) => void = () => {};
  /** Twice a second for one's own: what is burning, for the damage. */
  onBurn: (kind: BombKind, patches: { p: THREE.Vector3; n: THREE.Vector3 }[], at: THREE.Vector3) => void = () => {};
  onSpark: (p: THREE.Vector3, white: boolean) => void = () => {};

  constructor(private readonly scene: THREE.Scene, private readonly level: Level, private readonly flames: Record<BombKind, Flames>) {
    this.geos = [bottleGeometry(), canGeometry()];
    this.liquid = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshLambertMaterial(), MOST);
    this.liquid.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.liquid.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MOST * 3), 3);
    this.liquid.instanceColor.setUsage(THREE.DynamicDrawUsage);
    this.liquid.frustumCulled = false;
    scene.add(this.liquid);
    this.clear();
  }

  throw(id: string, kind: BombKind, from: THREE.Vector3, vel: THREE.Vector3, local: boolean) {
    const mesh = new THREE.Mesh(this.geos[kind - 1], this.mat);
    mesh.castShadow = true;
    mesh.position.copy(from);
    this.scene.add(mesh);
    const axis = new THREE.Vector3(vel.z, 0, -vel.x);
    this.thrown.push({ id, kind, pos: from.clone(), vel: vel.clone(), t: 0, still: 0, hit: 0, local, mesh, axis: axis.lengthSq() > 0.01 ? axis.normalize() : axis.set(1, 0, 0), turns: 9, over: 0 });
  }
  /** The burst of someone else's throw came. */
  remove(id: string) {
    this.thrown = this.thrown.filter((b) => b.id !== id || (this.scene.remove(b.mesh), false));
  }

  /** The liquid bursts out at `p`, on a surface that faces `n`, with the speed `v` that the bottle had. `age`: that was so long ago. */
  spill(b: Omit<Burst, 'id'>, seed: number, local: boolean, age = 0) {
    const c = bombConfig(b.kind), r = chance(seed), { n } = b, drops: Drop[] = [];
    if (age >= c.duration) return;
    const count = Math.round(THREE.MathUtils.clamp(26 + 6.5 * c.splash * c.splash, 30, 170));
    const a1 = new THREE.Vector3(Math.abs(n.y) < 0.9 ? 0 : 1, Math.abs(n.y) < 0.9 ? 1 : 0, 0).cross(n).normalize(), a2 = new THREE.Vector3().crossVectors(n, a1);
    const along = b.v.clone().addScaledVector(n, -b.v.dot(n)), floor = n.y > 0.5;
    for (let i = 0; i < count; i++) {
      // the liquid can't go on into the surface: it is pressed out to all sides along it, and some of it is thrown back
      const a = r(0, Math.PI * 2), far = c.splash * Math.sqrt(r()), v = new THREE.Vector3().addScaledVector(a1, Math.cos(a)).addScaledVector(a2, Math.sin(a));
      const film = r() < (floor ? 0.6 : 0.5), off = Math.max(r(floor ? 1 : 0.4, floor ? 3.2 : 2.6), floor ? (far * G) / 10 : 0); // the far ones fly higher, not faster
      v.multiplyScalar(film ? far * FILM : floor ? (far * G) / (2 * off) : far);
      v.addScaledVector(along, r(0.1, 0.3));
      if (!film) v.addScaledVector(n, off);
      drops.push({ p: b.p.clone().addScaledVector(n, 0.03), v, n: film ? n.clone() : null, left: c.duration * r(0.65, 1) - age, run: r(0.4, 2.2), trail: 0 });
    }
    this.spills.push({ id: this.count++, kind: b.kind, local, at: b.p.clone(), drops, patches: [], rnd: r, age, tick: 0, harm: 0, turn: 0, most: count * 2 });
    if (this.spills.length > 8) this.spills.shift();
  }

  private settle(s: Spill, p: THREE.Vector3, n: THREE.Vector3, left: number, size: number) {
    if (left > 0 && s.patches.length < s.most) s.patches.push({ p: p.clone(), n: n.clone(), left, size, turn: Math.random() * 6 });
  }

  /** One drop for `h` seconds. False when it is no longer on its way. */
  private move(s: Spill, d: Drop, h: number): boolean {
    const { level } = this, { p, v } = d;
    if (d.left <= 0 || p.y < -60) return false;
    if (!d.n) {
      const way = this.at.copy(v).multiplyScalar(h);
      way.y -= 0.5 * G * h * h;
      v.y -= G * h;
      const long = way.length(), dir = way.clone().divideScalar(long || 1), hit = long > 1e-6 ? strike(level, p, dir, long + 0.02) : null;
      p.addScaledVector(dir, hit ? Math.max(0, hit.t - 0.02) : long);
      const w = level.waterAt(p);
      if (w) {
        if (Math.random() < 0.3) this.onWater(p.clone().setY(w.top), w.color, false);
        return false;
      }
      if (hit) { // it sticks, and only its way along the surface is left
        d.n = hit.n;
        v.addScaledVector(hit.n, -v.dot(hit.n)).multiplyScalar(0.55);
        p.addScaledVector(hit.n, 0.02);
      }
      return true;
    }
    const { n } = d, speed = v.length(), steep = n.y < 0.7;
    if (steep) v.addScaledVector(DOWN, G * h).addScaledVector(n, G * h * n.y); // the part of gravity along the surface
    v.multiplyScalar(Math.exp(-(steep && speed < 1.4 ? CLING : FILM) * h));
    if (n.y < -0.5 && v.length() < 0.8) { // it drips from the ceiling
      if (s.rnd() < 0.3) return this.settle(s, p, n, d.left * 0.3, 0.8), false;
      p.addScaledVector(n, 0.03);
      d.n = null;
      return true;
    }
    if (!steep && v.length() < 0.35) return this.settle(s, p, n, d.left, 1), false;
    const long = v.length() * h, dir = v.clone().normalize(), wall = long > 1e-6 ? strike(level, p, dir, long + 0.03) : null;
    p.addScaledVector(dir, wall ? Math.max(0, wall.t - 0.03) : long);
    if (wall) { // a corner: it goes on along the other surface; at the foot of a wall it spreads
      const into = -v.dot(wall.n);
      v.addScaledVector(wall.n, into).multiplyScalar(0.7);
      if (steep && wall.n.y > 0.7) v.addScaledVector(n, 0.8 + Math.min(4, into) * s.rnd(0.3, 1.2)).addScaledVector(dir.crossVectors(n, wall.n), s.rnd(-1.5, 1.5));
      d.n = wall.n;
      return true;
    }
    const under = gap(level, near.copy(p).addScaledVector(n, 0.03).clone(), dir.copy(n).negate(), 0.2);
    if (under === Infinity) { // over the edge: a thin film tears into drops, which the air slows down
      v.clampLength(0, 2.5);
      d.n = null;
      return true;
    }
    p.addScaledVector(n, 0.05 - under);
    if (steep && n.y > -0.5) {
      d.trail += long;
      if ((d.run -= long) <= 0) return this.settle(s, p, n, d.left * 0.8, 1), false;
      if (d.trail > 0.3) { // it leaves some of itself on its way
        d.trail = 0;
        this.settle(s, p, n, d.left * s.rnd(0.3, 0.6), 0.7);
      }
    }
    if (level.waterAt(p)) return false;
    return true;
  }

  private flying(dt: number) {
    const bursts: Burst[] = [], n = new THREE.Vector3();
    this.thrown = this.thrown.filter((b) => {
      let end = b.over > 0;
      for (let k = this.frame; k > 0 && !end; k--) {
        n.set(0, 1, 0);
        b.panes = [];
        end = fly(this.level, b, n);
        if (b.local) for (const p of b.panes) this.onGlass(p, b.vel);
        if (b.hit > 0.8 && !end) this.onBounce(b.kind, b.pos.clone(), b.hit);
        if (b.hit) {
          b.turns = Math.min(14, b.vel.length() / ROUND);
          if (b.vel.x || b.vel.z) b.axis.set(b.vel.z, 0, -b.vel.x).normalize();
        }
        const w = this.level.waterAt(b.pos);
        if (w) { // the water puts it out, and it sinks
          this.onWater(b.pos.clone().setY(w.top), w.color, true);
          this.scene.remove(b.mesh);
          return false;
        }
      }
      b.mesh.position.copy(b.pos);
      if (b.still) { // it lies down
        this.at.set(0, 1, 0).applyQuaternion(b.mesh.quaternion);
        const flat = this.at.clone().setY(0);
        b.mesh.quaternion.premultiply(this.q.setFromUnitVectors(this.at, flat.lengthSq() > 0.01 ? flat.normalize() : flat.set(1, 0, 0)));
      } else b.mesh.quaternion.premultiply(this.q.setFromAxisAngle(b.axis, b.turns * dt));
      if (b.kind === 1 && !end) { // the rag burns
        const rag = this.at.set(0.012, 0.17, 0).applyQuaternion(b.mesh.quaternion).add(b.pos);
        for (let i = Math.random() < dt * 90 ? 2 : 1; i > 0; i--) this.flames[1].puff(rag.x, rag.y, rag.z, rnd(-0.2, 0.2), rnd(0.3, 1), rnd(-0.2, 0.2), rnd(0.12, 0.3), 0.07, 0.03);
      } else if (b.kind === 2 && !end && Math.random() < dt * 30) this.onSpark(b.pos, false);
      if (!end) return true;
      if (!b.local && (b.over += dt) < 1.5) return true; // whoever threw it tells how it burst
      this.scene.remove(b.mesh);
      if (b.local) {
        // the liquid of one that lies or flies has the ground below it
        const h = b.kind === 2 || b.still ? strike(this.level, b.pos, DOWN, 0.3) : null;
        bursts.push({ id: b.id, kind: b.kind, p: b.pos.clone(), n: h?.n ?? n.clone(), v: b.vel.clone() });
      }
      return false;
    });
    bursts.forEach((b) => this.onBurst(b));
  }
  private frame = 0;

  update(dt: number) {
    if (this.thrown.length || this.spills.length) {
      this.owed += dt;
      this.frame = Math.min(MOST_STEPS, Math.floor(this.owed / STEP));
      this.owed = this.frame === MOST_STEPS ? 0 : this.owed - this.frame * STEP;
      this.flying(dt);
      for (const s of this.spills) this.burn(s, dt);
      this.spills = this.spills.filter((s) => s.drops.length || s.patches.length);
      this.draw();
    } else if (this.liquid.count > 1) this.draw();
    this.flames[1].update(dt);
    this.flames[2].update(dt);
  }

  private burn(s: Spill, dt: number) {
    const c = bombConfig(s.kind), fire = this.flames[s.kind];
    s.age += dt;
    // half of the drops at each step, as they are many
    for (let k = this.frame; k > 0; k--) {
      const half = s.tick++ % 2;
      s.drops = s.drops.filter((d, i) => i % 2 !== half || ((d.left -= STEP * 2), this.move(s, d, STEP * 2)));
    }
    for (const d of s.drops) if (Math.random() < 32 * dt * Math.min(1.5, c.amount / 100)) fire.puff(d.p.x, d.p.y, d.p.z, d.v.x * 0.25, d.v.y * 0.25 + 0.4, d.v.z * 0.25, rnd(0.15, 0.4), 0.1 * Math.sqrt(c.size / 100), 0.05);
    // is there still something under them? What was burning on something that is gone falls down
    for (let i = Math.min(3, s.patches.length); i > 0; i--) {
      const k = s.turn++ % s.patches.length, f = s.patches[k];
      if (gap(this.level, near.copy(f.p).addScaledVector(f.n, 0.03).clone(), f.n.clone().negate(), 0.3) < Infinity) continue;
      s.patches.splice(k, 1);
      if (!s.patches.length) i = 0;
      if (f.left > 0.3) s.drops.push({ p: f.p, v: f.n.clone().multiplyScalar(0.3), n: null, left: f.left, run: 1, trail: 0 });
    }
    const alight = s.patches.filter((f) => f.left > 0), rate = Math.min(26, 2300 / (alight.length * 0.6 + 1)) * dt * Math.min(2, c.amount / 100), big = 0.19 * Math.sqrt(c.size / 100);
    for (const f of s.patches) {
      f.left -= dt;
      const k = Math.min(1, f.left / 1.5);
      if (k <= 0) continue;
      if (Math.random() < rate * (0.4 + 0.6 * k)) {
        const w = 0.2 * f.size, x = rnd(-w, w), y = rnd(-w, w), z = rnd(-w, w), into = x * f.n.x + y * f.n.y + z * f.n.z, off = 0.04 - into; // somewhere on the surface
        fire.puff(f.p.x + x + f.n.x * off, f.p.y + y + f.n.y * off, f.p.z + z + f.n.z * off, rnd(-0.2, 0.2) + f.n.x * 0.3, rnd(0.7, 1.9) * (f.n.y < -0.5 ? 0.1 : 1), rnd(-0.2, 0.2) + f.n.z * 0.3, rnd(0.35, 0.75), big * f.size * (0.45 + 0.55 * k), 0.07);
      }
      if (Math.random() < 0.012 * c.smoke * dt * k) fire.onSmoke(f.p.x, f.p.y + 0.7, f.p.z);
      if (Math.random() < 0.006 * c.sparks * dt * k) this.onSpark(f.p, s.kind === 2);
    }
    // the metal of an incendiary grenade burns white in the middle
    if (s.kind === 2 && s.age < c.duration * 0.6) for (let i = 0; i < 2; i++) if (Math.random() < 0.35 * c.sparks * dt) this.onSpark(s.at, true);
    if (s.local && (s.harm += dt) >= 0.5) {
      s.harm -= 0.5;
      if (alight.length) this.onBurn(s.kind, alight, s.at);
    }
  }

  /** How close the flames are to a body that stands at `p` and is `tall`: the kind, and metres. */
  closest(p: THREE.Vector3, tall: number): { kind: BombKind; far: number }[] {
    return this.spills.map((s) => {
      let far = Infinity;
      for (const f of s.patches) if (f.left > 0.2) far = Math.min(far, Math.hypot(Math.max(0, Math.hypot(f.p.x - p.x, f.p.z - p.z) - 0.25), Math.max(0, f.p.y - p.y - tall, p.y - f.p.y - 0.6)));
      return { kind: s.kind, far };
    });
  }

  /** Each spill that burns: its middle, and how much of it burns, 0–1. */
  blazes(): { id: number; kind: BombKind; at: THREE.Vector3; k: number }[] {
    return this.spills.flatMap((s) => {
      const at = new THREE.Vector3();
      let sum = 0;
      for (const f of s.patches) if (f.left > 0) {
        const k = Math.min(1, f.left / 1.5);
        sum += k;
        at.addScaledVector(f.p, k);
      }
      for (const d of s.drops) (sum += 0.5), at.addScaledVector(d.p, 0.5);
      return sum > 0 ? [{ id: s.id, kind: s.kind, at: at.divideScalar(sum), k: Math.min(1, sum / 25) }] : [];
    });
  }

  /** An explosion puts out what is less than `r` metres away. */
  blowOut(c: THREE.Vector3, r: number) {
    for (const s of this.spills) for (const f of s.patches) if (f.left > 0 && f.p.distanceTo(c) < r) f.left = 0;
  }

  private draw() {
    let i = 0;
    const up = this.at.set(0, 1, 0), pos = new THREE.Vector3();
    const put = (p: THREE.Vector3, wide: number, thick: number, hex: number) => {
      if (i >= MOST) return;
      this.liquid.setMatrixAt(i, this.m.compose(p, this.q, this.s.set(wide, thick, wide)));
      this.liquid.setColorAt(i++, this.color.set(hex));
    };
    for (const s of this.spills) {
      const wet = s.kind === 1 ? 0xc47a22 : 0xffe9c0;
      for (const d of s.drops) {
        this.q.identity();
        put(d.p, 0.05, d.n ? 0.03 : 0.05, wet);
      }
      s.patches = s.patches.filter((f) => f.left > -SOOT);
      for (const f of s.patches) {
        this.q.setFromUnitVectors(up, f.n);
        // burnt places stay black for a while, and get smaller
        put(pos.copy(f.p).addScaledVector(f.n, -0.022 + (f.turn % 1) * 0.004), 0.26 * f.size * Math.min(1, (f.left + SOOT) / 3), 0.012, f.left > 0.4 ? wet : 0x211d1a);
      }
    }
    if (!i) put(pos.set(0, -500, 0), 0.001, 0.001, 0); // drawn once, so that the shader is ready
    this.liquid.count = i;
    this.liquid.instanceMatrix.needsUpdate = this.liquid.instanceColor!.needsUpdate = true;
  }

  clear() {
    for (const b of this.thrown) this.scene.remove(b.mesh);
    this.thrown = [];
    this.spills = [];
    this.flames[1].clear();
    this.flames[2].clear();
    this.draw();
  }
}

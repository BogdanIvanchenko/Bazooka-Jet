import * as THREE from 'three';
import type { RemovedVoxel } from './voxel';

/** Ladders: upright ones on a wall, ones that lean against something, and ropes that hang down. How they look, what carries them, and how one climbs them. */

export const LADDER = { h: [0.5, 24], lean: [0, 24], w: [0.35, 1.2], most: 100, gap: 0.12, over: 0.3 } as const;
/** Ropes: how long they can be, how far they hang in front of an edge, and how far behind it their stake is at most. */
export const ROPE = { h: [1, 40], gap: 0.1, over: 0.6, thick: 0.05 } as const;
/** Metres from one rung to the next. */
export const RUNG = 0.28;
/** Metres the feet of someone on it are in front of it. */
const OFF = 0.36;
export const ROPE_OFF = 0.32;

export interface LadderDef {
  x: number; // its foot
  z: number;
  y?: number; // in a tunnel, see leveldata.ts
  up: number; // metres that the foot is above the ground
  h: number; // from the foot to the top, straight up
  lean: number; // metres that the top is further on than the foot
  turn: number; // degrees, the way it leans and one looks when climbing it: 0 is +z, 90 is +x
  w: number;
  leaning: boolean; // its ends are moved one by one, else it stands upright on a wall
  look: 'metal' | 'wood' | 'rope';
  over?: number; // a rope that goes over an edge: metres to where it is tied, behind that. Else it hangs from something above
  color: string;
}
export const defaultLadder = (leaning: boolean): Omit<LadderDef, 'x' | 'z'> => (leaning
  ? { up: 0, h: 3.2, lean: 0.9, turn: 180, w: 0.5, leaning, look: 'wood', color: '#9a7347' }
  : { up: 0, h: 3, lean: 0, turn: 180, w: 0.5, leaning, look: 'metal', color: '#7d858f' });

export const defaultRope = (): Omit<LadderDef, 'x' | 'z'> => ({ up: 0.1, h: 4, lean: 0, turn: 180, w: LADDER.w[0], leaning: false, look: 'rope', color: '#b39a68' });

export const ladderWay = (turn: number) => new THREE.Vector2(Math.sin((turn * Math.PI) / 180), Math.cos((turn * Math.PI) / 180));

/** The numbers of a leaning ladder that stands at `foot` and touches `rest`. It goes on for `over` metres above that. */
export function leanOn(foot: THREE.Vector3, rest: THREE.Vector3, over: number = LADDER.over): Pick<LadderDef, 'h' | 'lean' | 'turn'> | null {
  const dx = rest.x - foot.x, dz = rest.z - foot.z, far = Math.hypot(dx, dz), up = rest.y - foot.y;
  if (up < 0.4) return null;
  const k = 1 + over / Math.hypot(far, up), h = up * k;
  if (h > LADDER.h[1]) return null;
  return { h: Math.max(LADDER.h[0], h), lean: Math.min(far * k, LADDER.lean[1]), turn: ((Math.atan2(dx, dz) * 180) / Math.PI + 360) % 360 };
}

/** Corners of the space that it takes, seen from its foot. */
export function ladderBox(d: LadderDef, out = new THREE.Box3()): THREE.Box3 {
  const w = ladderWay(d.turn), sx = (Math.abs(w.y) * d.w) / 2 + 0.05, sz = (Math.abs(w.x) * d.w) / 2 + 0.05, x = w.x * d.lean, z = w.y * d.lean;
  out.min.set(Math.min(0, x) - sx, 0, Math.min(0, z) - sz);
  out.max.set(Math.max(0, x) + sx, d.h, Math.max(0, z) + sz);
  return out;
}

const lengthOf = (d: LadderDef) => Math.hypot(d.h, d.lean);

/** A rope: twisted, with a knot at its end, and what it is tied to. */
function* strands(d: LadderDef): ReturnType<typeof parts> {
  const t = ROPE.thick, n = Math.round(d.h / 0.08), one = d.h / n, over = d.over ?? 0, k = Math.max(1, Math.round(over / 0.08));
  const twist = (i: number) => [0.011 * Math.sin(i * 1.3), 0.011 * Math.cos(i * 1.3), [0.78, 1.02, 1.16][i % 3]];
  for (let i = 0; i < n; i++) {
    const [a, b, shade] = twist(i);
    yield { at: [a, (i + 0.5) * one, b], size: [t, one, t], shade };
  }
  for (let i = 0; i < k && over; i++) {
    const [a, b, shade] = twist(n + i);
    yield { at: [a, d.h - t / 2 + b, ((i + 0.5) * over) / k], size: [t, t, over / k], shade };
  }
  yield { at: [0, 0.09, 0], size: [0.1, 0.1, 0.1], shade: 0.95 };
  if (over >= 0.5) yield { at: [0, d.h + 0.06, over], size: [0.08, 0.42, 0.08], shade: 0.42 }; // a stake
  yield { at: [0, d.h - 0.01, over], size: [0.12, 0.1, 0.12], shade: 0.9 };
}

/** All its parts, seen from its foot: centre and size in its own frame (across, along, through). */
function* parts(d: LadderDef): Generator<{ at: [number, number, number]; size: [number, number, number]; shade: number }> {
  if (d.look === 'rope') return yield* strands(d);
  const long = lengthOf(d), t = d.look === 'wood' ? 0.075 : 0.05, rung = d.look === 'wood' ? 0.05 : 0.035, n = Math.max(1, Math.round(long / 0.25)), one = long / n;
  // short pieces, a little different each, so that it looks as if it was made of voxels
  for (const s of [-1, 1]) for (let i = 0; i < n; i++) yield { at: [(s * (d.w - t)) / 2, (i + 0.5) * one, 0], size: [t, one, t * 1.1], shade: 0.9 + 0.2 * (((i * 7 + (s + 1) * 5) % 11) / 11) };
  for (let i = 1; i * RUNG < long - 0.06; i++) yield { at: [0, i * RUNG, 0], size: [d.w - 2 * t, rung, rung], shade: 0.95 + 0.25 * (((i * 5) % 7) / 7) };
}
/** Turns its own frame to the way it stands. */
function frame(d: LadderDef): THREE.Matrix4 {
  const w = ladderWay(d.turn), along = new THREE.Vector3(w.x * d.lean, d.h, w.y * d.lean).normalize(), across = new THREE.Vector3(w.y, 0, -w.x);
  return new THREE.Matrix4().makeBasis(across, along, new THREE.Vector3().crossVectors(across, along));
}

export function ladderGeometry(d: LadderDef): THREE.BufferGeometry {
  const pos: number[] = [], nor: number[] = [], col: number[] = [], idx: number[] = [], m = frame(d), p = new THREE.Vector3(), c = new THREE.Color();
  for (const { at, size, shade } of parts(d)) {
    c.set(d.color).multiplyScalar(shade);
    const rgb = [c.r, c.g, c.b].map((v) => Math.round(255 * Math.min(1, v)));
    for (let a = 0; a < 3; a++) for (const s of [-1, 1]) {
      const u = (a + 1) % 3, v = (a + 2) % 3, first = pos.length / 3;
      for (const [i, j] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        const q = [0, 0, 0];
        q[a] = at[a] + (s * size[a]) / 2;
        q[u] = at[u] + (i * size[u]) / 2;
        q[v] = at[v] + (j * size[v]) / 2;
        pos.push(...p.set(q[0], q[1], q[2]).applyMatrix4(m).toArray());
        nor.push(...p.set(a === 0 ? s : 0, a === 1 ? s : 0, a === 2 ? s : 0).applyMatrix4(m).toArray());
        col.push(...rgb, 255);
      }
      idx.push(...(s > 0 ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2]).map((k) => first + k));
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.BufferAttribute(new Uint8Array(col), 4, true));
  g.setIndex(idx);
  return g;
}

/** Where a ray meets it, metres along the ray, or Infinity. Between the rungs counts too. */
export function hitLadder(d: LadderDef, foot: THREE.Vector3, o: THREE.Vector3, dir: THREE.Vector3): number {
  const back = frame(d).setPosition(foot).invert(), a = o.clone().applyMatrix4(back), b = dir.clone().transformDirection(back);
  const t = new THREE.Ray(a, b).intersectBox(new THREE.Box3(new THREE.Vector3(-d.w / 2 - 0.05, 0, -0.08), new THREE.Vector3(d.w / 2 + 0.05, lengthOf(d), 0.08)), new THREE.Vector3());
  return t ? t.distanceTo(a) : Infinity;
}

/** How ropes swing: m/s², and per second how much of it is lost with somebody on it, without, and below them; how far it goes at most, radians. */
const SWING = { g: 9.8, loss: 0.45, free: 0.8, tail: 1.2, most: 0.3 } as const;

/** A rope that swings from its upper end: a straight part down to whoever is on it, and the rest below. Angles are small: metres aside per metre down. */
class Swing {
  readonly a = new THREE.Vector2(); // x and z
  readonly b = new THREE.Vector2();
  private readonly va = new THREE.Vector2();
  private readonly vb = new THREE.Vector2();
  /** Metres from the upper end to the feet of whoever is on it. */
  deep: number;
  moves = false;
  private mine = 0; // frames in which its climber moves it, or …
  private led = 0; // … in which it follows one who is moved elsewhere

  constructor(private readonly long: number, private readonly way: THREE.Vector2) {
    this.deep = long / 2;
  }
  /** Pushes whoever is on it, m/s. */
  push(x: number, z: number) {
    const d = Math.max(1.2, this.deep);
    this.va.x += x / d;
    this.va.y += z / d;
    this.moves = true;
  }
  /** Somebody is on it `deep` metres down. If that is somewhere else than before, it goes on as it hangs there, no faster. */
  private grab(deep: number) {
    const to = Math.max(0.2, deep), was = this.deep;
    if (Math.abs(to - was) > 0.5) {
      this.aside(to, this.a).divideScalar(to);
      this.va.multiplyScalar(Math.min(1, was / to));
    }
    this.deep = to;
  }
  /** One step with somebody on it, `deep` metres down. In front of them is a wall, `room` metres on. */
  carry(dt: number, deep: number, room: number) {
    if (this.mine < 2) {
      this.grab(deep);
      this.step(dt, this.deep, SWING.loss, room);
    }
    this.mine = 2;
  }
  /** Its climber hit something. */
  stop() {
    this.a.multiplyScalar(0.8);
    this.va.multiplyScalar(-0.3);
  }
  /** It goes where somebody is who is `deep` metres down and (x, z) aside. */
  lead(dt: number, deep: number, x: number, z: number) {
    if (this.mine || !(dt > 0)) return;
    this.led = 2;
    this.grab(deep);
    const k = 1 - Math.exp(-20 * dt), ax = this.a.x, az = this.a.y, d = Math.max(1, this.deep);
    this.a.x += (x / d - ax) * k;
    this.a.y += (z / d - az) * k;
    this.a.clampLength(0, SWING.most);
    const vx = (this.a.x - ax) / dt, vz = (this.a.y - az) / dt;
    this.hang(dt, ((vx - this.va.x) / dt) * this.deep, ((vz - this.va.y) / dt) * this.deep);
    this.va.set(vx, vz);
    this.moves = true;
  }
  private step(dt: number, deep: number, loss: number, room: number) {
    this.deep = deep;
    let px = 0, pz = 0;
    for (let left = Math.min(dt, 0.1); left > 1e-5; left -= 1 / 60) {
      const t = Math.min(left, 1 / 60), w = SWING.g / Math.max(1.2, deep), ax = -w * this.a.x - loss * this.va.x, az = -w * this.a.y - loss * this.va.y;
      this.va.x += ax * t;
      this.va.y += az * t;
      this.a.addScaledVector(this.va, t);
      this.a.clampLength(0, SWING.most);
      // against the wall, and back
      const ahead = this.a.dot(this.way) * deep - room, v = this.va.dot(this.way);
      if (ahead > 0) {
        this.a.addScaledVector(this.way, -ahead / deep);
        if (v > 0) this.va.addScaledVector(this.way, -1.25 * v);
      }
      px = ax * deep;
      pz = az * deep;
      this.hang(t, px, pz);
      const low = this.b.dot(this.way) * (this.long - deep) + this.a.dot(this.way) * deep - room, rest = this.long - deep;
      if (low > 0 && rest > 0.1) {
        this.b.addScaledVector(this.way, -low / rest);
        const u = this.vb.dot(this.way);
        if (u > 0) this.vb.addScaledVector(this.way, -1.2 * u);
      }
    }
    this.moves = true;
  }
  /** The part below: its upper end is pulled along, m/s². */
  private hang(dt: number, px: number, pz: number) {
    const rest = this.long - this.deep, l = Math.max(0.5, rest * 0.67), t = Math.min(dt, 0.033), pull = THREE.MathUtils.clamp;
    this.vb.x += (-(SWING.g * this.b.x + pull(px, -4, 4)) / l - SWING.tail * this.vb.x) * t;
    this.vb.y += (-(SWING.g * this.b.y + pull(pz, -4, 4)) / l - SWING.tail * this.vb.y) * t;
    this.b.addScaledVector(this.vb, t);
    this.b.clampLength(0, SWING.most * 1.3);
  }
  /** Once per frame. True if it has to be drawn anew. */
  rest(dt: number, room: number): boolean {
    if (!this.moves) return false;
    if (this.mine) this.mine--;
    else if (this.led) this.led--;
    else {
      this.step(dt, this.deep, SWING.free, room);
      if (Math.max(this.a.length(), this.b.length(), this.va.length(), this.vb.length()) * this.long < 0.012) {
        for (const v of [this.a, this.b, this.va, this.vb]) v.set(0, 0);
        this.moves = false;
      }
    }
    return true;
  }
  /** Metres aside, `u` metres below its upper end. */
  aside(u: number, out: THREE.Vector2): THREE.Vector2 {
    const a = Math.min(u, this.deep), b = Math.max(0, u - this.deep);
    return out.set(this.a.x * a + this.b.x * b, this.a.y * a + this.b.y * b);
  }
  /** How fast whoever is on it moves, m/s. */
  speed(out: THREE.Vector2): THREE.Vector2 {
    return out.copy(this.va).multiplyScalar(this.deep);
  }
}

/** What it needs to know about the world. */
interface World {
  raycastStatic(o: THREE.Vector3, d: THREE.Vector3, max: number): number;
  groundAt(x: number, z: number, r: number, feet: number): number;
  blocked(x: number, z: number, r: number, feet?: number, tall?: number): boolean;
}

/** One that stands in the level. */
export class Ladder {
  alive = true;
  readonly way: THREE.Vector2;
  /** Of its length, how much goes up and how much goes on. */
  readonly rise: number;
  readonly run: number;
  readonly long: number;
  private held: THREE.Vector3[] = []; // places with something behind them
  readonly rope: boolean;
  readonly swing: Swing | null = null; // of a rope
  private room: [number, number] = [-9, 9]; // metres to a wall in front of it, as it was at this height
  private readonly step: number; // height of what its foot stands on

  /** `pegged`: a rope of a player, which moves in its own way, see rope.ts. */
  constructor(readonly def: LadderDef, readonly foot: THREE.Vector3, private readonly world: World, pegged = false) {
    this.way = ladderWay(def.turn);
    this.long = lengthOf(def);
    this.rise = def.h / this.long;
    this.run = def.lean / this.long;
    this.rope = def.look === 'rope';
    if (pegged) {
      this.step = 0;
      return;
    }
    if (this.rope) {
      this.swing = new Swing(this.long, this.way);
      if (this.tied()) this.held.push(this.at(this.long));
      this.step = 0;
      return;
    }
    // a leaning one is held where it touches, near its top
    for (let s = def.leaning ? Math.max(0, this.long - 0.9) : 0.3; s <= this.long; s += def.leaning ? 0.15 : 0.5) {
      const p = this.at(s);
      if (this.holds(p)) this.held.push(p);
    }
    this.step = this.floor();
  }
  /** The place `s` metres along it. */
  at(s: number, out = new THREE.Vector3()): THREE.Vector3 {
    return out.set(this.foot.x + this.way.x * this.run * s, this.foot.y + this.rise * s, this.foot.z + this.way.y * this.run * s);
  }
  /** Metres that a rope can swing towards what is in front of someone who is so far up. */
  front(s: number): number {
    if (Math.abs(s - this.room[0]) > 0.3) {
      const p = this.at(Math.min(this.long - 0.3, s + 0.6));
      this.room = [s, Math.min(9, this.world.raycastStatic(p, new THREE.Vector3(this.way.x, 0, this.way.y), 1.5)) - 0.05];
    }
    return Math.max(0, this.room[1]);
  }
  /** Someone stands at `p` on it: a rope swings there. */
  follow(p: THREE.Vector3, dt: number) {
    if (!this.swing) return;
    const s = THREE.MathUtils.clamp(p.y - this.foot.y, 0, this.long), q = this.stand(s, new THREE.Vector3()), x = p.x - q.x, z = p.z - q.z;
    if (Math.hypot(x, z) < Math.max(0.5, SWING.most * (this.long - s))) this.swing.lead(dt, this.long - s, x, z);
  }
  /** How a rope hangs with someone on it whose feet are at `p`: radians aside, x and z. Null for a ladder. */
  tilt(_p: THREE.Vector3): THREE.Vector2 | null {
    return this.swing?.a ?? null;
  }
  /** How far up it someone is whose feet are at `p`. */
  upAt(p: THREE.Vector3): number {
    return Math.max(0, (p.y - this.foot.y) / this.rise);
  }
  /** Metres of a pegged rope that go straight up from his feet: no hand gets further. */
  above(_p: THREE.Vector3): number | undefined {
    return undefined;
  }
  /** Feet of someone who is so far up, while it hangs still. */
  stand(s: number, out = new THREE.Vector3()): THREE.Vector3 {
    this.at(s, out);
    const off = this.rope ? ROPE_OFF : OFF;
    out.x -= this.way.x * off;
    out.z -= this.way.y * off;
    return out;
  }
  get top(): number {
    return this.foot.y + this.def.h;
  }
  private holds(p: THREE.Vector3): boolean {
    return this.world.raycastStatic(new THREE.Vector3(p.x - this.way.x * 0.1, p.y, p.z - this.way.y * 0.1), new THREE.Vector3(this.way.x, 0, this.way.y), 0.9) < 0.9;
  }
  /** Is there still what a rope is tied to? */
  private tied(): boolean {
    const p = this.at(this.long), { way } = this, over = this.def.over ?? 0, ray = (x: number, y: number, z: number, dx: number, dy: number, dz: number, max: number) => this.world.raycastStatic(new THREE.Vector3(x, y, z), new THREE.Vector3(dx, dy, dz), max) < max;
    if (over) return [1, 0.6].some((k) => ray(p.x + way.x * over * k, p.y + 0.5, p.z + way.y * over * k, 0, -1, 0, 1.1));
    return ray(p.x, p.y - 0.15, p.z, 0, 1, 0, 0.7) || [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([x, z]) => ray(p.x, p.y, p.z, x, 0, z, 0.35));
  }
  private floor(): number {
    return this.world.groundAt(this.foot.x, this.foot.z, 0.1, this.foot.y + 0.1);
  }
  /** Would it still stay up? One that was put into the air on purpose does. */
  get stays(): boolean {
    if (this.rope) return !this.held.length || this.tied();
    const left = this.held.filter((p) => this.holds(p)).length;
    if (this.held.length && left < this.held.length * (this.def.leaning ? 0.1 : 0.4)) return false;
    return !this.def.leaning || this.floor() > this.step - 0.8;
  }
  /** Where one gets off at its top, or null. */
  landing(): THREE.Vector3 | null {
    const p = this.at(this.long), w = this.world, from = p.y + 0.8;
    for (let q = 0.35; q < 1.7; q += 0.1) {
      const x = p.x + this.way.x * q, z = p.z + this.way.y * q, y = w.groundAt(x, z, 0.2, from);
      if (y < p.y - 1.8 || y < this.foot.y + 0.5 || y > p.y + 1.05 || w.blocked(x, z, 0.36, y, 1)) continue;
      return new THREE.Vector3(x, y, z);
    }
    return null;
  }
  /** Metres on the ground from (x, z) to the part of it between two heights: less than 0 in the middle of it, Infinity if none of it is there. */
  gap(x: number, z: number, low: number, high: number): number {
    const a = Math.max(0, (low - this.foot.y) / this.rise), b = Math.min(this.long, (high - this.foot.y) / this.rise);
    if (a >= b) return Infinity;
    const dx = x - this.foot.x, dz = z - this.foot.z, along = dx * this.way.x + dz * this.way.y, across = Math.abs(dx * this.way.y - dz * this.way.x);
    const p = Math.max(a * this.run - along, along - b * this.run) - 0.04, q = across - this.def.w / 2 - 0.03;
    return p > 0 && q > 0 ? Math.hypot(p, q) : Math.max(p, q);
  }
  /** Metres from a place to its line. */
  away(c: THREE.Vector3): number {
    return new THREE.Line3(this.at(0), this.at(this.long)).closestPointToPoint(c, true, new THREE.Vector3()).distanceTo(c);
  }
  /** Its pieces, as they fall. */
  pieces(out: RemovedVoxel[]) {
    const m = frame(this.def).setPosition(this.foot), c = new THREE.Color(), p = new THREE.Vector3();
    for (const { at, size, shade } of parts(this.def)) {
      const color = c.set(this.def.color).multiplyScalar(shade).getHex(), a = size[0] > size[1] ? 0 : 1, n = Math.max(1, Math.round(size[a] / 0.09));
      for (let i = 0; i < n; i++) {
        const q = [...at];
        q[a] += ((i + 0.5) / n - 0.5) * size[a];
        p.set(q[0], q[1], q[2]).applyMatrix4(m);
        out.push({ x: p.x, y: p.y, z: p.z, color });
      }
    }
  }
}

/** Explosions of at least this size break a ladder that they reach, metres. Bullets go through. */
const BLAST = 0.7;

/** All ladders of a level, in its order. */
export class Ladders {
  readonly all: Ladder[] = [];
  private readonly group = new THREE.Group();
  private readonly shaken = new Set<Ladder>();
  private broken: Ladder[] = [];

  constructor(scene: THREE.Scene, private readonly mat: THREE.Material) {
    scene.add(this.group);
  }

  build(defs: LadderDef[], floorOf: (d: LadderDef) => number, world: World) {
    this.clear();
    for (const d of defs) {
      const l = new Ladder(d, new THREE.Vector3(d.x, floorOf(d) + d.up, d.z), world), m = new THREE.Mesh(ladderGeometry(d), this.mat);
      m.castShadow = m.receiveShadow = true;
      m.position.copy(l.foot);
      this.all.push(l);
      this.group.add(m);
    }
  }
  private clear() {
    for (const m of this.group.children) (m as THREE.Mesh).geometry.dispose();
    this.group.clear();
    this.all.length = this.broken.length = 0;
    this.shaken.clear();
  }

  private readonly still = new WeakMap<THREE.BufferGeometry, Float32Array>(); // how ropes hang when they don't swing
  private readonly off = new THREE.Vector2();
  /** Once per frame: ropes swing. */
  update(dt: number) {
    for (let i = 0; i < this.all.length; i++) {
      const { swing, alive, long } = this.all[i];
      if (!swing || !alive || !swing.rest(dt, this.all[i].front(long - swing.deep))) continue;
      const g = (this.group.children[i] as THREE.Mesh).geometry, p = g.attributes.position as THREE.BufferAttribute, to = p.array as Float32Array;
      let from = this.still.get(g);
      if (!from) {
        this.still.set(g, (from = to.slice()));
        p.setUsage(THREE.DynamicDrawUsage);
        g.computeBoundingSphere();
        g.boundingSphere!.radius += SWING.most * long;
      }
      for (let k = 0; k < to.length; k += 3) {
        swing.aside(Math.max(0, long - from[k + 1]), this.off);
        to[k] = from[k] + this.off.x;
        to[k + 2] = from[k + 2] + this.off.y;
      }
      p.needsUpdate = true;
    }
  }

  /** Something broke around c. */
  damage(c: THREE.Vector3, r: number) {
    for (const l of this.all) {
      if (!l.alive) continue;
      const far = l.away(c);
      if (r >= BLAST && far < r * 0.8) this.broken.push(l);
      else if (far < r + 1.2) this.shaken.add(l);
    }
  }
  /** A larger part of something fell down around c. */
  shake(c: THREE.Vector3, r: number) {
    for (const l of this.all) if (l.alive && l.away(c) < r + 1.2) this.shaken.add(l);
  }
  /** Once per frame, after what is broken fell: ladders that nothing holds any more fall too. */
  settle(out: RemovedVoxel[]) {
    for (const l of this.shaken) if (!l.stays) this.broken.push(l);
    this.shaken.clear();
    for (const l of this.broken) {
      if (!l.alive) continue;
      l.alive = false;
      this.group.children[this.all.indexOf(l)].visible = false;
      l.pieces(out);
    }
    this.broken.length = 0;
  }
}

/** How the body is on it. Lengths are measured from `stand`: up, and ahead. */
export interface LadderPose {
  hips: number;
  back: number;
  lean: number;
  feet: [[number, number, number], [number, number, number]]; // left, right: ahead, up, toes
  hands: [[number, number], [number, number]]; // ahead, up
  apart: number; // metres from the middle to each hand
  wide: number; // see Posture in character.ts
}
/** `s` is how far up it the feet are, and `room` how far up the hands can get from there. Hands and feet go from rung to rung, a hand together with the foot of the other side. */
export function ladderPose(l: Ladder, s: number, room?: number): LadderPose {
  const { rise, run } = l, beat = s / (2 * RUNG), last = room === undefined ? Math.max(1, Math.ceil((l.long - 0.06) / RUNG) - 1) * RUNG : Infinity;
  const limb = (off: number, base: number): [number, number] => {
    const n = Math.floor(beat + off), t = Math.min(1, Math.max(0, (beat + off - n - 0.6) / 0.4)), go = t * t * (3 - 2 * t);
    const rel = Math.min(last + 0.25, base + (n + go) * 2 * RUNG - (off ? RUNG : 0)) - s;
    return [OFF + rel * run - 0.07 * Math.sin(Math.PI * go), rel * rise];
  };
  const foot = (off: number): [number, number, number] => {
    const [ahead, up] = limb(off, RUNG);
    return [ahead - 0.1, Math.max(0, up) + 0.1, 0.05];
  };
  if (l.rope) {
    // the feet hold it between them: they stay there while the hands go on, and then both come up
    const n = Math.floor(beat), t = Math.max(0, (beat - n - 0.55) / 0.45), go = t * t * (3 - 2 * t), up = Math.max(0, 0.5 + (n + go) * 2 * RUNG - s);
    const hand = (off: number, base: number): [number, number] => {
      const [, y] = limb(off, base);
      return [ROPE_OFF, Math.min(y, room ?? l.long - s + 0.05)];
    };
    return { hips: 0.96, back: -0.02, lean: 0.12, feet: [[ROPE_OFF - 0.1, up + 0.08, 0.5], [ROPE_OFF - 0.05, up + 0.14, 0.5]], hands: [hand(0.5, 6 * RUNG), hand(0, 6 * RUNG)], apart: 0.015, wide: -0.055 };
  }
  const tilt = Math.atan2(run, rise);
  return { hips: 0.98, back: 0.95 * Math.tan(tilt) - 0.03, lean: tilt + 0.06, feet: [foot(0), foot(0.5)], hands: [limb(0.5, 6 * RUNG), limb(0, 6 * RUNG)], apart: 0.17, wide: 0.02 };
}

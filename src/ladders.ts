import * as THREE from 'three';
import type { RemovedVoxel } from './voxel';

/** Ladders: upright ones on a wall, and ones that lean against something. How they look, what carries them, and how one climbs them. */

export const LADDER = { h: [0.5, 24], lean: [0, 24], w: [0.35, 1.2], most: 100, gap: 0.12, over: 0.3 } as const;
/** Metres from one rung to the next. */
export const RUNG = 0.28;
/** Metres the feet of someone on it are in front of it. */
const OFF = 0.36;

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
  look: 'metal' | 'wood';
  color: string;
}
export const defaultLadder = (leaning: boolean): Omit<LadderDef, 'x' | 'z'> => (leaning
  ? { up: 0, h: 3.2, lean: 0.9, turn: 180, w: 0.5, leaning, look: 'wood', color: '#9a7347' }
  : { up: 0, h: 3, lean: 0, turn: 180, w: 0.5, leaning, look: 'metal', color: '#7d858f' });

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

/** All its parts, seen from its foot: centre and size in its own frame (across, along, through). */
function* parts(d: LadderDef): Generator<{ at: [number, number, number]; size: [number, number, number]; shade: number }> {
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
  private readonly step: number; // height of what its foot stands on

  constructor(readonly def: LadderDef, readonly foot: THREE.Vector3, private readonly world: World) {
    this.way = ladderWay(def.turn);
    this.long = lengthOf(def);
    this.rise = def.h / this.long;
    this.run = def.lean / this.long;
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
  /** Feet of someone who is so far up. */
  stand(s: number, out = new THREE.Vector3()): THREE.Vector3 {
    this.at(s, out);
    out.x -= this.way.x * OFF;
    out.z -= this.way.y * OFF;
    return out;
  }
  get top(): number {
    return this.foot.y + this.def.h;
  }
  private holds(p: THREE.Vector3): boolean {
    return this.world.raycastStatic(new THREE.Vector3(p.x - this.way.x * 0.1, p.y, p.z - this.way.y * 0.1), new THREE.Vector3(this.way.x, 0, this.way.y), 0.9) < 0.9;
  }
  private floor(): number {
    return this.world.groundAt(this.foot.x, this.foot.z, 0.1, this.foot.y + 0.1);
  }
  /** Would it still stay up? One that was put into the air on purpose does. */
  get stays(): boolean {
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
}
/** `s` is how far up it the feet are. Hands and feet go from rung to rung, a hand together with the foot of the other side. */
export function ladderPose(l: Ladder, s: number): LadderPose {
  const { rise, run } = l, beat = s / (2 * RUNG), last = Math.max(1, Math.ceil((l.long - 0.06) / RUNG) - 1) * RUNG;
  const limb = (off: number, base: number): [number, number] => {
    const n = Math.floor(beat + off), t = Math.min(1, Math.max(0, (beat + off - n - 0.6) / 0.4)), go = t * t * (3 - 2 * t);
    const rel = Math.min(last + 0.25, base + (n + go) * 2 * RUNG - (off ? RUNG : 0)) - s;
    return [OFF + rel * run - 0.07 * Math.sin(Math.PI * go), rel * rise];
  };
  const foot = (off: number): [number, number, number] => {
    const [ahead, up] = limb(off, RUNG);
    return [ahead - 0.1, Math.max(0, up) + 0.1, 0.05];
  };
  const tilt = Math.atan2(run, rise);
  return { hips: 0.98, back: 0.95 * Math.tan(tilt) - 0.03, lean: tilt + 0.06, feet: [foot(0), foot(0.5)], hands: [limb(0.5, 6 * RUNG), limb(0, 6 * RUNG)] };
}

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { Ladder, ROPE, ROPE_OFF, type LadderDef } from './ladders';

/**
 * Ropes that players peg into the ground. Other than those of the level (see ladders.ts) they are made of many short
 * pieces that fall, lie on the ground, bend over edges and slide off them. Above someone who climbs, the rope is tight:
 * then it goes straight from one edge to the next (`Rider.bends`), and he hangs from the last of them.
 */

const PIECE = 0.15; // m
const THICK = 0.05; // m it keeps from walls and ground: about its radius, and a little
const LOOSE = { g: 14, air: 1.4, ground: 14, wall: 4, stiff: 12 } as const; // m/s², and per second how much speed is lost in the air, on the ground and along a wall, and evens out along the rope
const HANG = { g: 9.8, loss: 0.5, wall: 5, most: 7, gap: 0.09, body: 0.3, off: 1, back: 2.5 } as const; // the same for someone on it; m/s at most; m from his hold to a wall, and from the middle of his body; m/s that this pushes him off, and that a rope pulls him back by when it is too long
const ROUNDS = 3; // how often a step looks at the length of all pieces
const CALM = 0.05; // m: what moves less than that in REST seconds stays where it is
const REST = 0.7;
/** How long a pegged rope is, all metres: it goes on to where the ground is so much lower, over things up to this high, and a little more; where nothing goes down, so much of it lies on the ground. */
const PEG = { drop: 1.2, over: 1.25, slack: 1, flat: 6 } as const;
/** Metres from the feet of someone on it up to where he hangs from it. */
export const HOLD = 0.9;
const TILT = 1.25; // radians he leans with it at most, with his feet on something, and without
const HANGS = 0.55;
const BLAST = 0.7; // m: explosions of this size tear it
const GONE = 7; // s until torn pieces disappear
const STEP = 1 / 60; // s: a throw is worked out in such steps
const LOB = { g: 22, up: [3.5, 5.5, 7.5, 9.5], near: 0.6, longest: 4 } as const; // m/s²; how high it goes over the higher end, as the speed upwards for that, m/s: as much as it takes to come so close to where it is aimed at; s
const COLOR = '#b39a68';

interface World {
  raycastSolids(o: THREE.Vector3, d: THREE.Vector3, max: number, trees?: boolean): number;
  raycastStatic(o: THREE.Vector3, d: THREE.Vector3, max: number): number;
  groundAt(x: number, z: number, r: number, feet: number): number;
  blocked(x: number, z: number, r: number, feet?: number, tall?: number): boolean;
  readonly terrain: { raycast(o: THREE.Vector3, d: THREE.Vector3, max: number): number };
}
type V = THREE.Vector3;
const AXES = [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1)];
const BACK = AXES.map((a) => a.clone().negate());
const DOWN = BACK[1];
const { clamp } = THREE.MathUtils;

/** Solid things without trees: a rope hangs through their leaves. */
const ray = (w: World, o: V, d: V, max: number) => Math.min(w.raycastSolids(o, d, max, false), w.terrain.raycast(o, d, max));
const look = new THREE.Vector3();
/** Is nothing between two places? */
function clear(w: World, a: V, b: V): boolean {
  const far = look.subVectors(b, a).length();
  return far < 0.01 || ray(w, a, look.divideScalar(far), far) >= far - 0.005;
}
const at = new THREE.Vector3();
/** Moves something small from `p` by `d`, along whatever is in the way; it keeps `gap` from it (`soft`: what is closer already isn't pushed back). Tells what it touched: 1 a wall, 2 the ground, 4 it was inside something. */
function slide(w: World, p: V, d: V, gap: number, soft = false): number {
  let hit = 0;
  for (const a of [1, 0, 2] as const) {
    const k = 'xyz'[a] as 'x' | 'y' | 'z', go = d[k], far = Math.abs(go);
    if (far < 1e-5) continue;
    const t = ray(w, at.copy(p), (go > 0 ? AXES : BACK)[a], far + gap);
    if (t < 1e-6) hit |= 4; // inside something
    else if (t < far + gap) {
      p[k] += Math.sign(go) * Math.max(soft ? 0 : -gap, t - gap);
      hit |= a === 1 && go < 0 ? 2 : 1;
    } else p[k] += go;
  }
  return hit;
}

/** Where a rope lies that is thrown from a place. */
export interface Course { peg: V; line: V[]; long: number }

/** The place for a rope for someone who stands at `pos` and looks along `dir`: right there. Null if nothing below holds a stake. */
export function findPeg(w: World, pos: V, dir: THREE.Vector2, most: number): Course | null {
  const way = dir.clone().normalize(), x = (t: number, q: number) => pos.x + way.x * t - way.y * q, z = (t: number, q: number) => pos.z + way.y * t + way.x * q;
  const floor = (t: number, q: number) => pos.y + 0.5 - ray(w, at.set(x(t, q), pos.y + 0.5, z(t, q)), DOWN, 200);
  // at the tips of his feet, else under him, beside him or behind him; on firm ground if there is some. On jagged ground he may stand on no more than the corner of a block
  for (const rough of [false, true]) for (const t of [0.25, 0.1, 0, -0.1, -0.2, -0.3, -0.4]) for (const q of [0, 0.15, -0.15, 0.3, -0.3]) {
    const h = floor(t, q);
    if (Math.abs(h - pos.y) > 0.45 || (!rough && [-0.08, 0.08].some((d) => Math.abs(floor(t + d, q) - h) > 0.4))) continue;
    return course(w, new THREE.Vector3(x(t, q), h, z(t, q)), way, most);
  }
  return null;
}

/** How a rope lies that is pegged at `peg` and thrown along `way`. All players get the same. `long`: its length is known already. */
export function course(w: World, peg: V, way: THREE.Vector2, most: number, long?: number): Course {
  const line = [peg.clone().setY(peg.y + 0.07)], floor = (t: number, from: number) => from - ray(w, at.set(peg.x + way.x * t, from, peg.z + way.y * t), DOWN, 200);
  let y = peg.y, arc = 0, top = y, level = 0, flat = 0;
  const add = (t: number, h: number) => {
    const p = new THREE.Vector3(peg.x + way.x * t, h + 0.07, peg.z + way.y * t);
    arc += p.distanceTo(line[line.length - 1]);
    line.push(p);
  };
  for (let t = 0.1; arc < (long ?? most); t += 0.1) {
    const now = floor(t, y + PEG.over);
    if (!Number.isFinite(now) || now > y + PEG.over - 0.05) break; // a wall, or the end of the world
    const falls = y - now;
    if (falls > 0.5) add(t, y); // out over the edge, and down in front of it
    else if (falls < -0.3) add(t - 0.1, now);
    add(t, now);
    level = Math.abs(falls) < 0.06 ? level + 0.1 : falls < -0.06 ? level + 0.1 : 0;
    y = now;
    top = Math.max(top, y);
    if (top - y < PEG.drop) {
      if (!flat && arc > PEG.flat) flat = line.length;
    } else if (level > 1.5 && !long) break;
  }
  if (line.length < 2) add(0, y + 0.1); // a wall right there: it stays a coil
  if (long === undefined && top - y < PEG.drop) { // it only lies there
    if (flat) line.length = flat;
    return { peg, line, long: Math.max(1.5, Math.min(most, arc, PEG.flat)) };
  }
  return { peg, line, long: long ?? Math.max(1.5, Math.min(most, arc - Math.max(0, level - PEG.slack))) };
}

/** The way of a coil that is thrown from `from` as fast as `v`, until it hits something or the rope is used up. It begins at the stake. `far`: metres of rope up to each place. */
export interface Flight { path: V[]; far: number[]; v: V; hit: boolean }
export function flight(w: World, peg: V, from: V, v: V, most: number): Flight {
  const path = [peg.clone().setY(peg.y + 0.07), from.clone()], far = [0, path[0].distanceTo(from)], now = v.clone(), way = new THREE.Vector3();
  let hit = false;
  for (let t = STEP; t < LOB.longest && !hit && far[far.length - 1] < most - 0.5; t += STEP) {
    const last = path[path.length - 1], next = new THREE.Vector3(from.x + v.x * t, from.y + v.y * t - 0.5 * LOB.g * t * t, from.z + v.z * t), long = way.subVectors(next, last).length();
    now.set(v.x, v.y - LOB.g * t, v.z);
    const free = long > 1e-6 ? ray(w, at.copy(last), way.divideScalar(long), long + THICK * 2) : Infinity;
    if (free < long + THICK * 2) {
      hit = true;
      next.copy(last).addScaledVector(way, Math.max(0, free - THICK * 2));
    }
    path.push(next);
    far.push(far[far.length - 1] + next.distanceTo(last));
  }
  if (path.length < 3) {
    path.push(from.clone());
    far.push(far[1]);
  }
  return { path, far, v: now, hit };
}
/** How fast a coil has to leave the hand at `from` to land at `to`: in a low arc, or a higher one if something is in the way of that. */
export function lob(w: World, peg: V, from: V, to: V, most: number): { v: V; air: Flight } {
  let best: { v: V; air: Flight } | null = null, good = Infinity;
  const flat = Math.hypot(to.x - from.x, to.z - from.z);
  for (const up of LOB.up) {
    const rise = to.y - from.y, least = (Math.sqrt(up * up + 2 * LOB.g * Math.max(0, rise)) + Math.sqrt(up * up + 2 * LOB.g * Math.max(0, -rise))) / LOB.g, T = Math.max(0.45 + flat * 0.035, least);
    const v = to.clone().sub(from).divideScalar(T);
    v.y += 0.5 * LOB.g * T;
    const air = flight(w, peg, from, v, most), off = air.path[air.path.length - 1].distanceTo(to);
    if (off < good - 0.3) {
      best = { v, air };
      good = off;
    }
    if (off < LOB.near) break;
  }
  return best!;
}

/** Someone who holds on to a rope. */
export interface Rider {
  u: number; // metres of rope from the stake to his hold
  at: V; // his hold
  v: V;
  bends: V[]; // from the stake on, where the tight rope goes around something
  lean: THREE.Vector2; // radians, as Swing.a in ladders.ts
  up: V; // the way the rope goes from his hold, smoothly
  seen: number; // frames until he counts as gone
  mine: boolean; // moved here, not by another computer
  wants: number; // u, as the other computer said
  touches: boolean; // a wall
  seenAt: V; // where his hold was when the rope last went straight to it
  stands: number; // s that his feet have been on something
}

/** One rope. To those who climb it is a ladder whose foot is its lower end. */
export class PeggedRope extends Ladder {
  readonly points: V[] = [];
  private readonly old: V[] = [];
  private readonly speed: V[] = [];
  private readonly riders = new Map<V, Rider>(); // by their feet
  private calm = 0; // s since it came to rest, and where it was then
  private was: V[] = [];
  private left = 0; // s not worked out yet
  private flown = 0; // s since it was thrown
  private readonly laid: Course;
  /** Torn: seconds until it disappears. */
  gone = Infinity;
  fresh = true; // has to be drawn

  constructor(readonly id: number, readonly owner: number, course: Course, throwWay: THREE.Vector2, private readonly land: World, private air: Flight | null = null) {
    const turn = (Math.atan2(-throwWay.x, -throwWay.y) * 180) / Math.PI;
    super({ x: course.peg.x, z: course.peg.z, up: 0, h: course.long, lean: 0, turn, w: 0.35, leaning: false, look: 'rope', over: 0, color: COLOR } satisfies LadderDef, course.peg.clone(), land, true);
    this.laid = course;
    const n = Math.max(4, Math.round(course.long / PIECE));
    for (let i = 0; i <= n; i++) {
      this.points.push(new THREE.Vector3());
      this.old.push(new THREE.Vector3());
      this.speed.push(new THREE.Vector3());
    }
    this.one = course.long / n;
    if (air) this.fly(0);
    else this.lay();
  }
  private readonly one: number; // metres from one point to the next
  /** Its length now. */
  get length(): number {
    return (this.points.length - 1) * this.one;
  }

  /** It lies along its course, as if it was thrown long ago. */
  private lay() {
    const { line } = this.laid;
    let j = 1, before = 0;
    this.points.forEach((p, i) => {
      for (;;) {
        const step = line[j].distanceTo(line[j - 1]);
        if (before + step >= i * this.one || j === line.length - 1) {
          p.lerpVectors(line[j - 1], line[j], step ? clamp((i * this.one - before) / step, 0, 1) : 0);
          break;
        }
        before += step;
        j++;
      }
    });
    this.fresh = true;
  }
  /** It was thrown `t` seconds ago: the coil flies ahead, and what it left behind sinks already. */
  private fly(t: number) {
    const { path, far, v, hit } = this.air!, last = path.length - 1, done = t >= (last - 1) * STEP, k = Math.min(last, 1 + t / STEP), a = Math.min(last - 1, Math.floor(k));
    const head = new THREE.Vector3().lerpVectors(path[a], path[a + 1], k - a), out = far[a] + (far[a + 1] - far[a]) * (k - a);
    let j = 1;
    this.points.forEach((p, i) => {
      const s = i * this.one, rest = s - out;
      if (rest > 0) { // the coil
        const turn = rest * 7 + this.id, r = 0.13 + 0.03 * Math.sin(rest * 3);
        p.set(head.x + Math.cos(turn) * r, head.y + 0.05 * Math.sin(rest * 5), head.z + Math.sin(turn) * r);
        if (done) this.speed[i].copy(v).multiplyScalar(hit ? 0.2 : 0.6);
        return;
      }
      while (j < last && far[j] < s) j++;
      const q = far[j] > far[j - 1] ? (s - far[j - 1]) / (far[j] - far[j - 1]) : 0, age = Math.max(0, t - Math.max(0, j - 2 + q) * STEP), sinks = i ? 4 * age * age : 0;
      p.lerpVectors(path[j - 1], path[j], q);
      if (sinks > 0) p.y -= Math.max(0, Math.min(sinks, ray(this.land, at.copy(p), DOWN, sinks + THICK) - THICK));
      if (done) this.speed[i].set(0, -Math.min(4, 8 * age), 0);
    });
    if (done) this.air = null;
    this.fresh = true;
  }

  // ---------- who is on it ----------

  /** Where to get hold of it for someone at `pos` who goes or looks along `dir`: metres of rope from the stake, or null. */
  reach(pos: V, dir: THREE.Vector2): { u: number; far: number; above: boolean } | null {
    if (this.air || this.gone < Infinity) return null;
    const { points, one } = this, d = dir.length() || 1, ahead = (p: V) => ((p.x - pos.x) * dir.x + (p.z - pos.z) * dir.y) / d;
    let best: { u: number; far: number; above: boolean } | null = null, good = Infinity;
    for (let i = 3; i < points.length; i++) {
      const p = points[i], far = Math.hypot(p.x - pos.x, p.z - pos.z), high = p.y - pos.y, score = far + 0.5 * Math.abs(high - 1.25);
      // from below, or from the side: it goes up from there
      if (far < 1.1 && high > 0.5 && high < 2.3 && score < good && (far < 0.25 || ahead(p) > far * 0.35) && points[Math.max(0, i - Math.ceil(0.7 / one))].y - p.y > 0.35
        && ray(this.land, at.set(pos.x, pos.y + 1.1, pos.z), new THREE.Vector3(p.x - pos.x, 0, p.z - pos.z).normalize(), far) >= far - 0.1) {
        best = { u: i * one, far, above: false };
        good = score;
      }
    }
    if (best) return best;
    // from above: where it begins to go down
    const e = this.brink(pos.y);
    if (e < 0) return null;
    const p = points[e], far = Math.hypot(p.x - pos.x, p.z - pos.z);
    if (far > 1.35 || (far > 0.4 && ahead(p) < far * 0.3 && -this.way.dot(dir) < 0.5 * d)) return null;
    return { u: Math.min(this.length - 0.4, e * one + 0.5), far, above: true };
  }
  /** The last point before it goes down from the height of someone's feet by more than a step, or -1. */
  private brink(y: number): number {
    const { points, one } = this, far = Math.ceil(1.3 / one);
    for (let i = 0; i + far < points.length; i++) {
      const high = points[i].y - y;
      if (high < -0.5) return -1;
      if (high < PEG.over + 0.2 && points[i].y - points[i + far].y > 0.85) {
        let e = i;
        while (e < i + far && points[e + 1].y > points[e].y - one * 0.5) e++; // up to the edge itself
        return e;
      }
    }
    return -1;
  }
  /** Someone gets hold of it. `feet` stays the same object as long as he is on it. */
  grab(feet: V, u: number, mine = true): Rider {
    const r: Rider = { u, at: this.along(u, new THREE.Vector3()), v: new THREE.Vector3(), bends: [], lean: new THREE.Vector2(), up: new THREE.Vector3(0, 1, 0), seen: 3, mine, wants: u, touches: false, seenAt: new THREE.Vector3(), stands: 0 };
    r.seenAt.copy(r.at);
    this.thread(r);
    if (mine) this.haul(r);
    this.riders.set(feet, r);
    this.calm = 0;
    return r;
  }
  rider(feet: V): Rider | undefined {
    return this.riders.get(feet);
  }
  /** The place `u` metres from the stake, as it lies now. */
  along(u: number, out: V): V {
    const k = clamp(u / this.one, 0, this.points.length - 1), i = Math.min(Math.floor(k), this.points.length - 2);
    return out.lerpVectors(this.points[i], this.points[i + 1], k - i);
  }
  /** Pulls it tight from the stake to his hold. */
  private thread(r: Rider) {
    const last = clamp(Math.round(r.u / this.one), 1, this.points.length - 1);
    r.bends = [this.points[0].clone()];
    for (let from = 0; from < last && r.bends.length < 60; ) {
      const a = r.bends[r.bends.length - 1];
      if (clear(this.land, a, r.at)) break;
      let j = last;
      while (j > from + 1 && !clear(this.land, a, this.points[j])) j--;
      from = j;
      r.bends.push(this.points[j].clone());
    }
  }
  private readonly t = new THREE.Vector3();
  private readonly b = new THREE.Vector3();
  /** It slips to where it is shortest, as far as what it goes around lets it, and comes off where nothing holds it. */
  private tighten(r: Rider) {
    const { bends } = r, { t, b } = this;
    for (let i = bends.length - 1; i > 0; i--) {
      const a = bends[i - 1], c = bends[i + 1] ?? r.at;
      if (clear(this.land, a, c)) {
        bends.splice(i, 1);
        continue;
      }
      // towards the straight line
      t.subVectors(c, a);
      const l = t.lengthSq(), k = l ? clamp(b.subVectors(bends[i], a).dot(t) / l, 0, 1) : 0;
      b.copy(a).addScaledVector(t, k).sub(bends[i]).multiplyScalar(0.2).add(bends[i]);
      if (clear(this.land, bends[i], b) && clear(this.land, a, b) && clear(this.land, b, c)) bends[i].copy(b);
    }
  }
  /** His hold moved from `was`: the rope may now go around something more. */
  private wrap(r: Rider, was: V) {
    const { bends, seenAt } = r, d = new THREE.Vector3();
    for (let n = 0; n < 4; n++) {
      const a = bends[bends.length - 1];
      if (clear(this.land, a, r.at)) return void seenAt.copy(r.at);
      const old = clear(this.land, a, was) ? was : clear(this.land, a, seenAt) ? seenAt : null;
      if (!old) return this.thread(r);
      let lo = 0, hi = 1;
      for (let i = 0; i < 7; i++) {
        const mid = (lo + hi) / 2;
        if (clear(this.land, a, this.t.lerpVectors(old, r.at, mid))) lo = mid;
        else hi = mid;
      }
      // it goes just past the edge, to the first place from where it gets on to him
      let far = d.lerpVectors(old, r.at, hi).sub(a).length();
      const hit = ray(this.land, a, d.divideScalar(far), far), least = Math.min(hit, far) + 0.01, p = new THREE.Vector3();
      far = d.lerpVectors(old, r.at, lo).sub(a).length();
      if (far < 0.02) return;
      d.divideScalar(far);
      let t = Math.min(far, least);
      for (let k = t; k <= far; k += 0.03) if (clear(this.land, p.copy(a).addScaledVector(d, k), r.at)) {
        t = k;
        break;
      }
      if (t < 0.02) return;
      bends.push(p.copy(a).addScaledVector(d, t).clone());
      was = bends[bends.length - 1];
    }
  }
  /** Metres of rope to the last place it goes around. */
  private taken(r: Rider): number {
    let s = 0;
    for (let i = 1; i < r.bends.length; i++) s += r.bends[i].distanceTo(r.bends[i - 1]);
    return s;
  }
  /** How long it is up to his hold when it is tight. */
  private need(r: Rider): number {
    return this.taken(r) + r.at.distanceTo(r.bends[r.bends.length - 1]);
  }
  /** He pulls in what lies loose above him, and has it below him then. Else it would run out as soon as he hangs from it, and he would drop by as much. */
  private haul(r: Rider) {
    const loose = r.u - Math.max(0.3, this.need(r));
    if (loose < 0.02) return;
    const { points, one } = this, was = r.u, old = points.map((p) => p.clone()), last = old.length - 1;
    r.u -= loose;
    for (const o of this.riders.values()) if (o !== r && o.u > was) o.u -= loose;
    for (let i = Math.ceil(r.u / one); i <= last; i++) {
      const k = Math.min(last, i + loose / one), a = Math.min(last - 1, Math.floor(k));
      points[i].lerpVectors(old[a], old[a + 1], k - a);
    }
  }
  /** Metres from his hold to where the rope goes around something next. */
  free(r: Rider): number {
    return Math.max(0.02, r.u - this.taken(r));
  }

  /** Moves someone who hangs there: gravity, the rope, and walls. He climbs up by `up` metres, or down. */
  carry(feet: V, dt: number, up: number) {
    const r = this.riders.get(feet);
    if (!r) return;
    r.seen = 3;
    this.calm = 0;
    const steps = Math.max(1, Math.ceil(dt * 60 - 0.01)), h = dt / steps, d = new THREE.Vector3(), to = new THREE.Vector3(), was = new THREE.Vector3(), foot = new THREE.Vector3();
    for (let n = 0; n < steps && h > 0; n++) {
      // the rope slips, and gets around an edge or off it: that doesn't move him, he only holds it a little further up or down then
      let long = this.need(r);
      this.tighten(r);
      while (r.bends.length > 1 && r.at.distanceTo(r.bends[r.bends.length - 1]) < 0.12) r.seenAt.copy(r.bends.pop()!);
      r.u += this.need(r) - long;
      const from = r.bends[r.bends.length - 1];
      was.copy(r.at);
      // along the rope. That isn't a throw: it doesn't count for how fast he is
      const go = clamp(r.u - up / steps, 0.3, this.length - 0.05) - r.u;
      if (go) {
        r.u += go;
        const far = d.subVectors(r.at, from).length();
        if (far > 1e-3) slide(this.land, r.at, d.multiplyScalar(Math.max(go, 0.02 - far) / far), HANG.gap, true);
      }
      const at0 = to.copy(r.at).clone();
      r.v.y -= HANG.g * h;
      r.v.multiplyScalar(Math.exp(-(r.touches ? HANG.wall : HANG.loss) * h)).clampLength(0, HANG.most);
      to.addScaledVector(r.v, h);
      const l = this.free(r), far = d.subVectors(to, from).length();
      if (far > l) {
        d.divideScalar(far);
        r.v.addScaledVector(d, -Math.max(0, d.dot(r.v))); // the rope only takes the speed away from it, and where he is put right isn't speed
        to.copy(from).addScaledVector(d, Math.max(l, at0.distanceTo(from) - HANG.back * h));
      }
      const hit = slide(this.land, r.at, d.subVectors(to, r.at), HANG.gap, true);
      r.touches = hit > 0;
      for (const k of ['x', 'y', 'z'] as const) if (Math.abs(to[k] - r.at[k]) > 1e-4) r.v[k] = 0; // something is there
      if (hit & 4) r.at.addScaledVector(d.subVectors(from, r.at).clampLength(0, 1), Math.min(1, 6 * h));
      // walls around him, also while he doesn't move towards them: gently, as at a corner they are there all of a sudden
      this.feet(r, foot);
      for (const [x, z] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        let near = HANG.gap - ray(this.land, r.at, d.set(x, 0, z), HANG.gap);
        for (const k of [0.3, 0.65]) { // his body, if it isn't in there already
          const t = ray(this.land, to.lerpVectors(r.at, foot, k), d, HANG.body);
          if (t > 0) near = Math.max(near, HANG.body - t);
        }
        if (near > 0) {
          const off = Math.min(near, HANG.off * h);
          r.at.x -= x * off;
          r.at.z -= z * off;
          if (r.v.x * x + r.v.z * z > 0) r.v.set(x ? 0 : r.v.x, r.v.y, z ? 0 : r.v.z);
          r.touches = true;
        }
      }
      if (r.touches) r.u = Math.max(r.u, Math.min(this.need(r), r.u + HANG.off * h)); // rope and wall would take turns with him: he lets a little of it through his hands
      // and what is under his feet: not a ledge that is further up his legs already, past that he slips
      this.feet(r, foot);
      const high = r.at.y - foot.y, floor = high > 0.2 ? ray(this.land, d.set(foot.x, r.at.y, foot.z), DOWN, high + 0.08) : Infinity;
      const ledge = floor < high - 0.3 && ray(this.land, d.set(foot.x - this.way.x * 0.3, r.at.y, foot.z - this.way.y * 0.3), DOWN, high + 0.6) > high + 0.6;
      if (floor > 0 && floor < high + 0.08 && !ledge) {
        slide(this.land, r.at, d.set(0, clamp((high - floor) * Math.min(1, 12 * h), 0, 2.5 * h), 0), HANG.gap, true);
        r.stands += h;
        r.touches = true;
      } else r.stands = 0;
      if (r.stands) r.v.multiplyScalar(Math.exp(-LOOSE.ground * h)).setY(Math.min(0, r.v.y));
      long = this.need(r);
      this.wrap(r, was);
      r.u = Math.min(this.length - 0.05, r.u + this.need(r) - long);
      if (r.touches && r.u - this.need(r) > 0.04) this.haul(r); // something carries him
    }
    this.lean(r, dt);
  }
  private lean(r: Rider, dt: number) {
    const d = this.t.subVectors(r.bends[r.bends.length - 1], r.at);
    if (d.length() > 0.25) {
      // with nothing under his feet he hangs down, also where the rope comes over a flat roof
      const flat = Math.hypot(d.x, d.z), most = r.stands ? TILT : HANGS;
      if (Math.atan2(flat, d.y) > most) d.set((d.x / flat) * Math.sin(most), Math.cos(most), (d.z / flat) * Math.sin(most));
      r.up.lerp(d.normalize(), 1 - Math.exp(-7 * dt)).normalize();
    }
    const flat = Math.hypot(r.up.x, r.up.z), a = Math.min(TILT, Math.atan2(flat, r.up.y));
    if (flat > 1e-4) r.lean.set((-r.up.x / flat) * a, (-r.up.z / flat) * a);
    else r.lean.set(0, 0);
  }
  /** The feet of someone who hangs there. */
  feet(r: Rider, out: V): V {
    return this.body(r, out, -1);
  }
  /** From his hold to his feet, or (1) back. He is behind the rope, and leans as it does. */
  private body(r: Rider, out: V, k: 1 | -1): V {
    const a = r.lean.length(), { way } = this, c = Math.cos(a), s = a ? Math.sin(a) / a : 0, ux = -r.lean.x * s, uz = -r.lean.y * s, along = -(r.lean.x * way.x + r.lean.y * way.y) * s;
    const from = k < 0 ? r.at : out;
    return out.set(from.x + k * (ux * HOLD + way.x * ROPE_OFF * c), from.y + k * (c * HOLD - along * ROPE_OFF), from.z + k * (uz * HOLD + way.y * ROPE_OFF * c));
  }
  /** Pushes someone on it, m/s. */
  push(r: Rider, x: number, z: number) {
    r.v.x += x;
    r.v.z += z;
  }
  /** Another computer tells how far he is. */
  tell(feet: V, u: number) {
    const r = this.riders.get(feet);
    if (r) r.wants = clamp(u, 0.3, this.length);
    else if (!this.air) this.grab(feet, clamp(u, 0.3, this.length - 0.05), false);
  }

  // ---------- as a ladder ----------

  override follow(feet: V, dt: number) {
    const r = this.riders.get(feet);
    if (!r || r.mine) return;
    r.seen = 3;
    this.calm = 0;
    const was = this.b.copy(r.at).clone();
    r.u += (r.wants - r.u) * (1 - Math.exp(-12 * dt));
    r.at.copy(this.body(r, this.t.copy(feet), 1));
    this.tighten(r);
    this.wrap(r, was);
    if (!clear(this.land, r.bends[r.bends.length - 1], r.at)) this.thread(r);
    this.lean(r, dt);
  }
  override tilt(feet: V): THREE.Vector2 | null {
    return this.riders.get(feet)?.lean ?? null;
  }
  override upAt(feet: V): number {
    const r = this.riders.get(feet);
    return r ? Math.max(0, this.length - r.u - HOLD + 2) : 0;
  }
  override above(feet: V): number {
    const r = this.riders.get(feet);
    return r ? this.free(r) + HOLD : 0;
  }
  /** Where someone gets off at the edge that he hangs from, or null. */
  off(r: Rider): V | null {
    const w = this.land, e = r.bends[r.bends.length - 1];
    if (this.free(r) > 0.5 || r.up.y < 0.55) return null;
    for (let q = 0.3; q < 1.7; q += 0.1) {
      const x = e.x + this.way.x * q, z = e.z + this.way.y * q, y = w.groundAt(x, z, 0.2, e.y + 0.8);
      if (y < e.y - 1.8 || y < r.at.y - 0.5 || y > e.y + 1.05 || w.blocked(x, z, 0.36, y, 1)) continue;
      // not if the slope only goes on
      if (w.groundAt(e.x + this.way.x * (q + 0.75), e.z + this.way.y * (q + 0.75), 0.15, y + 1) > y + 0.45) continue;
      return new THREE.Vector3(x, y, z);
    }
    return null;
  }

  // ---------- how it moves ----------

  /** One frame. */
  move(dt: number) {
    if (this.gone < Infinity) this.gone -= dt;
    if (this.air) return this.fly((this.flown += dt));
    for (const [key, r] of this.riders) if (--r.seen < 0) this.riders.delete(key);
    if (this.calm > REST && !this.riders.size) return;
    this.fresh = true;
    // always in the same steps, so that it moves alike on every computer
    this.left = Math.min(this.left + dt, 0.05);
    const first = this.hold(), h = 1 / 60;
    for (; this.left > h * 0.98; this.left -= h) this.fall(h, first);
    // it rests once no part of it got anywhere for a while, however it trembles
    if (!this.calm || this.points.some((p, i) => p.distanceToSquared(this.was[i]) > CALM * CALM)) {
      this.was = this.points.map((p) => p.clone());
      this.calm = 0;
    }
    this.calm += dt;
  }
  /** The part above whoever is on it is tight. Returns the first point that is free. */
  private hold(): number {
    const { points, one } = this, riders = [...this.riders.values()].sort((a, b) => a.u - b.u);
    let next = this.gone < Infinity ? 0 : 1;
    const put = (to: number, line: V[], from: number) => { // evenly along a line that starts `from` metres down
      let j = 1, s = from;
      for (; next < points.length && next * one <= to; next++) {
        while (j < line.length - 1 && s + line[j].distanceTo(line[j - 1]) < next * one) s += line[j].distanceTo(line[j - 1]), j++;
        const step = line[j].distanceTo(line[j - 1]);
        this.speed[next].copy(points[next]);
        points[next].lerpVectors(line[j - 1], line[j], step > 1e-4 ? clamp((next * one - s) / step, 0, 1) : 1);
        this.speed[next].subVectors(points[next], this.speed[next]).multiplyScalar(20).clampLength(0, 3);
      }
    };
    let last: V | null = null, down = 0;
    for (const r of riders) {
      const tail = r.at.clone().addScaledVector(r.up, -HOLD * 0.9), sunk = clear(this.land, r.at, tail) ? tail : null;
      if (!last) put(r.u, [...r.bends, r.at], 0);
      else if (r.u > down) put(r.u, [last, r.at], down);
      last = r.at;
      down = r.u;
      if (sunk) {
        put(r.u + HOLD * 0.9, [r.at, sunk], r.u);
        last = sunk;
        down = r.u + HOLD * 0.9;
      }
    }
    return next;
  }
  private readonly tight: { n: V[]; l: number[]; on: boolean[]; c: number[]; r: number[]; k: number[] } = { n: [], l: [], on: [], c: [], r: [], k: [] };
  /** No piece gets longer than it is. What pulls at one goes through all of them: that is worked out for the whole rope at once. Pieces don't push. */
  private pull(first: number) {
    const { points, one } = this, { n, l, on, c, r, k } = this.tight, from = Math.max(1, first), last = points.length - 1;
    for (let round = 0; round < ROUNDS; round++) {
      let worst = 0;
      for (let i = from; i <= last; i++) {
        l[i] = (n[i] ??= new THREE.Vector3()).subVectors(points[i], points[i - 1]).length();
        if (l[i] > 1e-6) n[i].divideScalar(l[i]);
        on[i] = l[i] > one * 0.9;
        worst = Math.max(worst, l[i] - one);
      }
      if (worst < one * 0.002) return;
      for (let again = 0; again < 4; again++) {
        for (let i = from; i <= last; i++) { // each pull depends on those next to it
          if (!on[i]) {
            c[i] = r[i] = 0;
            continue;
          }
          const before = i > from && on[i - 1] ? -n[i - 1].dot(n[i]) : 0, after = i < last && on[i + 1] ? -n[i].dot(n[i + 1]) : 0;
          const m = (i - 1 < first ? 1 : 2) + 1e-4 - before * (i > from ? c[i - 1] : 0);
          c[i] = after / m;
          r[i] = (l[i] - one - before * (i > from ? r[i - 1] : 0)) / m;
        }
        let pushes = false;
        for (let i = last; i >= from; i--) {
          k[i] = on[i] ? r[i] - (i < last ? c[i] * k[i + 1] : 0) : 0;
          if (k[i] < 0) {
            on[i] = false;
            k[i] = 0;
            pushes = true;
          }
        }
        if (!pushes) break;
      }
      for (let i = from; i <= last; i++) if (k[i]) {
        points[i].addScaledVector(n[i], -k[i]);
        if (i - 1 >= first) points[i - 1].addScaledVector(n[i], k[i]);
      }
    }
  }
  /** The rest falls. */
  private fall(h: number, first: number) {
    const { points, old, speed, one, t: d } = this, ease = Math.exp(-LOOSE.air * h), n = points.length;
    for (let i = first; i < n; i++) {
      const v = speed[i];
      // neighbours share how they move: a rope is stiff and rubs inside, so it doesn't crack like a whip
      if (i) v.lerp(d.copy(speed[i - 1]).add(speed[Math.min(n - 1, i + 1)]).multiplyScalar(0.5), 1 - Math.exp(-LOOSE.stiff * h));
      old[i].copy(points[i]);
      v.y -= LOOSE.g * h;
      points[i].addScaledVector(v.multiplyScalar(ease), h);
    }
    this.pull(first);
    for (let i = first; i < n; i++) {
      const p = points[i], o = old[i], v = speed[i];
      d.subVectors(p, o).clampLength(0, 0.6);
      p.copy(o);
      const hit = slide(this.land, p, d, THICK);
      if (hit & 4 && i) p.copy(points[i - 1]); // something closed around it
      else if (i) { // around an edge the lengths can't come out right, as that would go through it: there the lower part is drawn up
        const far = d.subVectors(points[i - 1], p).length();
        if (far > one * 1.05) slide(this.land, p, d.multiplyScalar(1 - one / far), THICK);
      }
      v.subVectors(p, o).divideScalar(h).clampLength(0, 14);
      if (hit & 2) {
        const drag = Math.exp(-LOOSE.ground * h);
        v.x *= drag;
        v.z *= drag;
        v.y = Math.min(0, v.y);
        const next = points[i + 1], slack = one * 1.01;
        if (v.x * v.x + v.z * v.z < 0.01 && (!i || points[i - 1].distanceTo(o) < slack) && (!next || next.distanceTo(o) < slack)) { // it stays where it lies
          v.x = v.z = 0;
          p.x = o.x;
          p.z = o.z;
        }
        // where it lands on itself it lies down beside that, in curls
        const a = i ? points[i - 1] : p, x = p.x - a.x, z = p.z - a.z, flat = Math.hypot(x, z);
        if (i && flat < one * 0.7 && Math.abs(p.y - a.y) < one * 0.5) {
          const way = i * 0.55 + this.id, k = Math.min(0.9 * h, one * 0.7 - flat), c = flat > 0.02 ? 0.5 / flat : 0;
          slide(this.land, p, d.set((Math.cos(way) * 0.6 + x * c) * k, 0, (Math.sin(way) * 0.6 + z * c) * k), THICK);
        }
      } else if (hit) v.multiplyScalar(Math.exp(-LOOSE.wall * h));
    }
  }
  get busy(): boolean {
    return this.riders.size > 0;
  }
  wake() {
    this.calm = 0;
  }
  near(c: V, r: number): boolean {
    return this.points.some((p) => p.distanceToSquared(c) < r * r);
  }
  /** Someone walks through it. */
  brush(p: V, v: THREE.Vector2) {
    if (this.air || v.lengthSq() < 0.1) return;
    for (let i = 1; i < this.points.length; i++) {
      const q = this.points[i], x = q.x - p.x, z = q.z - p.z;
      if (q.y < p.y + 0.25 || q.y > p.y + 1.8 || x * x + z * z > 0.1) continue;
      this.speed[i].x += (v.x - this.speed[i].x) * 0.5;
      this.speed[i].z += (v.y - this.speed[i].z) * 0.5;
      this.calm = 0;
    }
  }

  // ---------- damage ----------

  /** An explosion throws it about. Returns where it tears, or -1. */
  blast(c: V, r: number): number {
    let cut = -1;
    this.points.forEach((p, i) => {
      const far = p.distanceTo(c);
      if (far < r * 0.8 && cut < 0) cut = i;
      if (far < r * 3) this.speed[i].addScaledVector(this.t.subVectors(p, c).normalize(), 7 * (1 - far / (r * 3)));
    });
    this.calm = 0;
    return cut;
  }
  /** Is there still ground for its stake? */
  get firm(): boolean {
    const p = this.foot;
    return ray(this.land, at.set(p.x, p.y + 0.3, p.z), DOWN, 0.75) < 0.75;
  }
  /** It tears at a point, or comes off its stake (0): what is below falls down. */
  tear(i: number): PeggedRope | null {
    if (i <= 2) {
      this.gone = GONE;
      this.alive = false;
      return null;
    }
    const n = this.points.length - i, { laid } = this;
    let rest: PeggedRope | null = null;
    if (n > 4) {
      rest = new PeggedRope(-1, this.owner, { ...laid, long: (n - 1) * this.one }, new THREE.Vector2(-this.way.x, -this.way.y), this.land);
      rest.points.length = rest.speed.length = rest.old.length = 0;
      rest.points.push(...this.points.slice(i));
      rest.speed.push(...this.speed.slice(i));
      rest.old.push(...this.old.slice(i));
      rest.gone = GONE;
      rest.alive = false;
    }
    this.points.length = this.speed.length = this.old.length = i;
    for (const [key, r] of this.riders) if (r.u > this.length - 0.1) this.riders.delete(key);
    this.fresh = true;
    return rest;
  }
}

const BOX = [0, 1, 2].flatMap((a) => [-1, 1].map((s) => ({ a, s })));
/** Draws one rope: short thick pieces, a little different each, as those of the level have. */
/** A rope that somebody holds in front of him: loops that hang down. */
export function coilGeometry(): THREE.BufferGeometry {
  const color = new THREE.Color(COLOR), parts: THREE.BufferGeometry[] = [], n = 18;
  for (let loop = 0; loop < 5; loop++) {
    const wide = 0.13 + 0.008 * (loop % 2), high = 0.2 + 0.014 * (loop % 3);
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2, tall = Math.PI * Math.hypot(wide * Math.sin(a), high * Math.cos(a)) * 2 / n + 0.008;
      const g = new THREE.BoxGeometry(0.03, tall, 0.03).rotateZ(Math.atan2(wide * Math.sin(a), high * Math.cos(a))).translate(wide * Math.cos(a), high * Math.sin(a) - 0.14, (loop - 2) * 0.03);
      const shade = color.clone().multiplyScalar(0.8 + 0.25 * ((i * 7 + loop * 3) % 5) / 4), c = new Float32Array(g.attributes.position.count * 3);
      for (let k = 0; k < c.length; k += 3) shade.toArray(c, k);
      parts.push(g.setAttribute('color', new THREE.BufferAttribute(c, 3)));
    }
  }
  return mergeGeometries(parts);
}

class Look {
  readonly mesh: THREE.Mesh;
  private count = -1;
  constructor(mat: THREE.Material) {
    this.mesh = new THREE.Mesh(new THREE.BufferGeometry(), mat);
    this.mesh.castShadow = this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false;
  }
  private readonly m = { x: new THREE.Vector3(), y: new THREE.Vector3(), z: new THREE.Vector3(), c: new THREE.Vector3() };
  update(r: PeggedRope) {
    const { points } = r, n = points.length - 1, staked = r.alive ? 2 : 0, boxes = n * 2 + 1 + staked;
    if (this.count !== boxes) this.build(boxes, n, staked);
    const g = this.mesh.geometry, pos = g.attributes.position as THREE.BufferAttribute, nor = g.attributes.normal as THREE.BufferAttribute, P = pos.array as Float32Array, N = nor.array as Float32Array, { x, y, z, c } = this.m;
    let k = 0;
    const box = (wide: number, long: number, deep: number) => {
      const half = [wide / 2, long / 2, deep / 2], axes = [x, y, z];
      for (const { a, s } of BOX) {
        const u = (a + 1) % 3, v = (a + 2) % 3;
        for (const [i, j] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
          const A = axes[a], U = axes[u], W = axes[v], p = s * half[a], q = i * half[u], t = j * half[v];
          P[k] = c.x + A.x * p + U.x * q + W.x * t;
          P[k + 1] = c.y + A.y * p + U.y * q + W.y * t;
          P[k + 2] = c.z + A.z * p + U.z * q + W.z * t;
          N[k] = A.x * s;
          N[k + 1] = A.y * s;
          N[k + 2] = A.z * s;
          k += 3;
        }
      }
    };
    x.set(1, 0, 0);
    const side = (i: number) => { // the same way around all along it, so that it doesn't flicker
      x.addScaledVector(y, -x.dot(y));
      if (x.lengthSq() < 0.01) x.set(y.y, -y.x, 0).addScaledVector(y, 0);
      x.normalize();
      z.crossVectors(x, y);
      c.addScaledVector(x, 0.011 * Math.sin(i * 1.3)).addScaledVector(z, 0.011 * Math.cos(i * 1.3));
    };
    for (let i = 0; i < n; i++) {
      const a = points[i], b = points[i + 1], far = y.subVectors(b, a).length();
      if (far > 1e-5) y.divideScalar(far);
      else y.set(0, 1, 0);
      for (let q = 0; q < 2; q++) {
        c.lerpVectors(a, b, 0.25 + 0.5 * q);
        side(i * 2 + q);
        box(ROPE.thick, far / 2 + 0.012, ROPE.thick);
      }
    }
    c.copy(points[n]); // the knot
    box(0.1, 0.1, 0.1);
    if (staked) {
      x.set(1, 0, 0);
      y.set(-r.way.x * -0.25, 1, -r.way.y * -0.25).normalize(); // it leans away from the pull
      x.addScaledVector(y, -x.dot(y)).normalize();
      z.crossVectors(x, y);
      c.copy(points[0]).addScaledVector(y, 0.05);
      box(0.08, 0.5, 0.08);
      c.copy(points[0]);
      box(0.13, 0.1, 0.13);
    }
    pos.needsUpdate = nor.needsUpdate = true;
  }
  private build(boxes: number, n: number, staked: number) {
    this.count = boxes;
    this.mesh.geometry.dispose();
    const g = (this.mesh.geometry = new THREE.BufferGeometry()), col = new Uint8Array(boxes * 24 * 4), idx: number[] = [], c = new THREE.Color();
    for (let i = 0; i < boxes; i++) {
      c.set(COLOR).multiplyScalar(i < n * 2 ? [0.78, 1.02, 1.16][i % 3] : i === boxes - 2 && staked ? 0.42 : 0.92);
      for (let k = 0; k < 24; k++) col.set([c.r, c.g, c.b].map((v) => Math.round(255 * Math.min(1, v))).concat(255), (i * 24 + k) * 4);
      for (let f = 0; f < 6; f++) idx.push(...(f % 2 ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2]).map((q) => i * 24 + f * 4 + q));
    }
    for (const key of ['position', 'normal']) g.setAttribute(key, new THREE.BufferAttribute(new Float32Array(boxes * 72), 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('color', new THREE.BufferAttribute(col, 4, true));
    g.setIndex(idx);
  }
  dispose() {
    this.mesh.geometry.dispose();
    this.mesh.removeFromParent();
  }
}

/** All ropes that players pegged. */
export class PeggedRopes {
  private all: PeggedRope[] = [];
  private readonly looks = new Map<PeggedRope, Look>();
  private shaken = false;

  constructor(private readonly scene: THREE.Scene, private readonly mat: THREE.Material, private readonly world: World) {}

  /** Those one can climb. */
  get up(): PeggedRope[] {
    return this.all.filter((r) => r.alive);
  }
  find(id: number): PeggedRope | null {
    return this.all.find((r) => r.id === id && r.alive) ?? null;
  }
  /** Those of one player, the oldest first. */
  of(owner: number): PeggedRope[] {
    return this.up.filter((r) => r.owner === owner);
  }
  /** `toss`: it is thrown just now, from this place and as fast as this. Else it lies there already. */
  add(id: number, owner: number, peg: V, way: THREE.Vector2, long: number, toss?: { from: V; v: V }): PeggedRope | null {
    if (this.find(id)) return null;
    const c = course(this.world, peg, way.clone().normalize(), long, long);
    const r = new PeggedRope(id, owner, c, way.clone().normalize(), this.world, toss && flight(this.world, peg, toss.from, toss.v, long));
    this.put(r);
    return r;
  }
  private put(r: PeggedRope) {
    const look = new Look(this.mat);
    this.all.push(r);
    this.looks.set(r, look);
    this.scene.add(look.mesh);
  }
  /** Takes one back. */
  remove(r: PeggedRope) {
    r.alive = false;
    this.all = this.all.filter((q) => q !== r);
    this.looks.get(r)?.dispose();
    this.looks.delete(r);
  }
  clear() {
    for (const r of [...this.all]) this.remove(r);
  }
  update(dt: number) {
    for (const r of [...this.all]) {
      r.move(dt);
      if (r.gone <= 0) this.remove(r);
      else if (r.fresh) {
        this.looks.get(r)!.update(r);
        r.fresh = false;
      }
    }
  }
  /** Something broke around c. */
  damage(c: V, r: number) {
    for (const q of [...this.all]) {
      if (r < BLAST) {
        if (q.near(c, r + 1)) q.wake();
        continue;
      }
      const cut = q.blast(c, r);
      if (cut < 0 || !q.alive) continue;
      const rest = q.tear(cut);
      if (rest) this.put(rest);
    }
    this.shaken = true;
  }
  shake(c: V, r: number) {
    for (const q of this.all) if (q.near(c, r + 1)) q.wake();
    this.shaken = true;
  }
  /** After what is broken fell: ropes whose stake has no ground any more fall too. */
  settle() {
    if (!this.shaken) return;
    this.shaken = false;
    for (const r of this.all) if (r.alive && !r.firm) {
      r.wake();
      r.tear(0);
    }
  }
  /** Someone walks there. */
  brush(p: V, v: THREE.Vector2) {
    for (const r of this.all) if (!r.rider(p)) r.brush(p, v);
  }
}

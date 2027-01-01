import * as THREE from 'three';
import { BODY, CLIMB, DEEP, STEP, type Level } from './level';
import { PLAYER_RADIUS } from './character';
import { climbAt, findClimb, type Climb } from './climb';
import { RUNG, type Ladder } from './ladders';
import { PeggedRope, type Rider } from './rope';
import { findPlunge, type Plunge } from './plunge';
import type { Dip, Swim, Thrown } from './stunts';
import { CONFIG, type ClimbKey } from './config';
import { FALL, Ragdoll } from './ragdoll';

export const MOVE = {
  walk: 2.5, // m/s, unless the role says otherwise
  speed: 6, // m/s running, likewise
  again: 0.45, // s after Shift was let go in which another press sprints …
  runsOn: 0.2, // … and in which it doesn't slow down yet
  startTime: 0.6, // s from standing to running speed …
  sprintUp: 0.9, // … and from there to a full sprint: 1.5 s in all
  stopTime: 0.3, // s from running speed to standing
  airTime: 0.9, // s to gain running speed in the air: a jump keeps its way
  lean: 1.5, // m/s someone keeps pushing against a wall, to get over it at once when there is room
  gather: 0.08, // s the knees bend before a jump
  stride: 0.3, // m at most between two looks for walls
  jump: 1.55, // m high, unless the role says otherwise: enough to land on 1.4 m cover
  gravity: 24,
  hill: { ahead: 8, behind: 6, step: 0.125, from: 5, full: 45, least: 0.15, ease: 8 }, // looks this many steps of 0.125 m around, less than a voxel, for a slope; from 5° on it slows down, at 45° by what the role says, but never below 15% of the speed; per second, how quickly that changes
  shoveEnd: 6, // per second, how quickly the push of a shockwave ends
  crouchMul: 0.3, // of the running speed
  crawlMul: 0.18,
  tall: [BODY, 1.05, 0.55], // m of room a standing, crouching and crawling body needs
  climbReach: 0.6, // m at most to what one climbs
  ladder: { reach: 0.9, up: 1.7, fast: 2.6, down: 1.25, step: 0.62, body: 0.26, head: 0.12, near: 0.75, aside: 0.3 }, // m to one that Space gets on; m/s, and with Shift; so many times as fast down; m below the edge from which it steps up onto it; m that a body and its head keep from it; m before its top, and beside it, where someone who walks to the edge gets onto it by himself
  rise: 1, // s to get up
  lies: 2.5, // s someone who still moves a little lies there longer at most
  rope: { slow: 0.34, tire: 14, hard: 1.6, rest: 10, ground: 4, stroke: [0.4, 0.3], kick: [0.15, 0.12], swing: [0.45, 0.25] }, // climbing one tires: how much of the speed is left in the end, after so many metres up, and with Shift they count so many times; s on it without climbing, and on the ground, until the strength is back; how unevenly it goes, and m/s aside with each pull, and how fast it swings in the end, m/s, all fresh and what tiredness adds
  swim: { slow: 0.3, fast: 0.5, down: 1.7, up: 2.2, least: 0.5 }, // of the running speed, without and with Shift; m/s when diving and coming up; s that a dive lasts at least
  plunge: { up: 6.8, deep: 1, low: 0.5 }, // into water: m/s up, s in it after a dive, and after a jump
};

/**
 * Local player movement: walking, running, a short sprint, all with inertia, and jumping (with landing on
 * cover and targets).
 */
export class Motor {
  /** Metres per second. */
  walk = MOVE.walk;
  /** Running, metres per second. */
  speed = MOVE.speed;
  /** Shift is held: it runs. */
  run = false;
  /** It goes backwards: then it only walks. */
  back = false;
  private tapped = 0; // s in which Shift counts as pressed again
  /** Metres it fell before it landed in the last update, else 0. */
  fell = 0;
  private peak = -Infinity; // the highest it was since it left the ground
  /** Of the role: how many times as fast as running a sprint is, the seconds it lasts, and those until the next one. */
  sprint = { mul: 1.75, time: 2, reload: 3 };
  vy = 0;
  grounded = true;
  sprintLeft = 0;
  sprintCd = 0;
  /** Own movement over the ground, metres per second: it takes time to change. */
  readonly vel = new THREE.Vector2();
  private readonly want = new THREE.Vector2();
  /** Pushed by a shockwave, metres per second on top of its own movement. */
  readonly shoved = new THREE.Vector2();
  /** On the way over or up something: how far that is, 0–1. */
  climbing: { climb: Climb; k: number } | null = null;
  /** On a ladder or rope: how many metres up it the feet are, and how far it has got onto it from where it was, 0–1. `ahead`: the way that means up, if it isn't the ladder's own. */
  ladder: { on: Ladder; s: number; k: number; from: THREE.Vector3; time: number; ahead?: THREE.Vector2; first?: Motor['keys']; rider?: Rider; pace?: number; lands?: boolean; high?: number } | null = null;
  /** What the player presses: to the right, and forward (W) or back (S). Null for others, who climb by the way they move. */
  keys: { aside: number; ahead: number } | null = null;
  /** It came up a rope or ladder with these keys: if they lead back over the edge, it waits there until they change. */
  private topped: { way: THREE.Vector2; aside: number; ahead: number } | null = null;
  /** How tired it is from climbing ropes, 0–1. */
  tired = 0;
  private readonly off = new THREE.Vector2();
  /** An explosion threw it down. `hit` is for the one who draws that: he saw it land. */
  down: (Thrown & { away: THREE.Vector2; hit: boolean }) | null = null;
  private fall = { t: 0, lie: 1, wet: 0 }; // s since it landed, until it gets up, and in deep water
  /** On its way into water. `hit` likewise. */
  dip: (Dip & Plunge & { hit: boolean }) | null = null;
  /** Its feet don't reach the bottom. */
  swimming: Swim | null = null;
  private rising = false; // on its way to the surface
  private dived = false; // Ctrl was held just before
  private sinking = 0; // s it still goes down, so that a short press of Ctrl does something too
  private dipping = { t: 0, long: 1, land: -1, speed: 0 };
  private next: Plunge | null = null; // the knees bend for it
  private climbs = { start: 'key' as ClimbKey, over: 1, up: 1 };
  private water = 0; // metres to water that Space jumps into
  /** Metres its feet get up in a jump. At 0 it doesn't jump. */
  jumpHeight = MOVE.jump;
  /** Share of its speed it loses up a slope of 45°. */
  hill = 0.5;
  private uphill = 0; // degrees the ground rises where it goes
  private gather = 0; // s until the jump
  /** Metres the last update moved the player straight up or down by walking over steps. */
  stepped = 0;
  /** 1 crouches, 2 crawls, or has to because there is no room to get up. */
  low = 0;
  /** Wants to crouch: Ctrl is held. */
  crouch = false;
  /** Wants to crawl. */
  crawl = false;

  constructor(private level: Level) {}

  /** Can the body go to (x, z)? Someone already touching a ledge may still slide off it. */
  private free(x: number, z: number, pos: THREE.Vector3): boolean {
    const r = PLAYER_RADIUS, { tall, step } = this;
    if (this.level.offLimits(x, z, pos)) return false;
    // a ladder is in the way, but whoever is in it already gets out
    for (const l of this.level.ladders.all) {
      if (!l.alive || l.rope || Math.abs(x - l.foot.x) + Math.abs(z - l.foot.z) > l.def.lean * 1.5 + 2) continue;
      // the head is narrower than the rest: so there is more room to walk under one that leans
      const { body, head } = MOVE.ladder, gapAt = (x: number, z: number) => Math.min(l.gap(x, z, pos.y + 0.1, pos.y + tall * 0.8), l.gap(x, z, pos.y + 0.1, pos.y + tall) + body - head), gap = gapAt(x, z);
      if (gap < body && gap < gapAt(pos.x, pos.z) - 1e-6) return false;
    }
    // into deep water: only for someone who is in it already
    if (this.level.tooDeep(x, z, r * 0.6, pos.y) && !this.level.tooDeep(pos.x, pos.z, r * 0.6, pos.y)) return false;
    if (!this.level.blocked(x, z, r, pos.y, tall, step)) return true;
    return this.level.blocked(pos.x, pos.z, r, pos.y, tall, step) && !this.level.blocked(x, z, r * 0.6, pos.y, tall, step);
  }

  /** How high a step of the ground may be. In the air it is less, so that jumps don't reach higher. */
  private get step() {
    return this.grounded ? CLIMB : STEP;
  }

  private get tall() {
    return MOVE.tall[this.low];
  }

  /** How low a crouching or crawling body has to stay, because of what is right above it. */
  private lowest(pos: THREE.Vector3): number {
    const r = PLAYER_RADIUS * 0.6, fits = MOVE.tall.findIndex((tall) => !this.level.blocked(pos.x, pos.z, r, pos.y, tall));
    return this.low && fits > 0 ? Math.min(fits, this.low) : 0;
  }

  /** Stands up to jump or sprint. False if there is no room. */
  private standUp(pos: THREE.Vector3): boolean {
    if (this.lowest(pos)) return false;
    this.low = 0;
    this.crawl = false;
    return true;
  }

  private landed = 0;
  /** A piece of a roof came to lie here: whoever is in it gets on top of it. */
  private unbury(pos: THREE.Vector3) {
    this.landed = this.level.scenery.landed;
    for (let up = 0; up < 2; up += 0.05) {
      if (this.level.blocked(pos.x, pos.z, PLAYER_RADIUS, pos.y + up, this.tall)) continue;
      pos.y += up;
      return;
    }
  }

  /** Forgets all motion and cooldowns (new level, respawn). */
  reset() {
    this.vy = this.sprintLeft = this.sprintCd = 0;
    this.gather = this.tapped = this.fell = this.uphill = 0;
    this.peak = -Infinity;
    this.climbing = this.ladder = this.down = this.dip = this.next = this.swimming = null;
    this.tired = 0;
    this.topped = null;
    this.rising = this.dived = false;
    this.sinking = 0;
    this.vel.set(0, 0);
    this.shoved.set(0, 0);
    this.grounded = true;
    this.crouch = this.crawl = false;
    this.low = 0;
  }

  get sprinting() {
    return this.sprintLeft > 0 && !this.back;
  }
  get running() {
    return !this.back && !this.sprinting && !this.swimming && !this.low && (this.run || this.tapped > MOVE.again - MOVE.runsOn);
  }
  /** Is the way it goes behind it? To the side doesn't count. In a jump that stays as it was. */
  face(move: THREE.Vector2, facing: THREE.Vector2) {
    if (this.grounded) this.back = move.dot(facing) < (this.back ? -0.3 : -0.45) * move.length(); // not back and forth right at the limit
  }
  /** Degrees the ground rises in direction `dir`, 0 if it falls. What is too high to walk up doesn't count: walls and cliffs are no hills. */
  private riseAt(pos: THREE.Vector3, dir: THREE.Vector2): number {
    const { ahead, behind, step } = MOVE.hill;
    const go = (n: number, way: number) => {
      let y = pos.y;
      for (let i = 1; i <= n; i++) {
        const g = this.level.groundAt(pos.x + dir.x * step * i * way, pos.z + dir.y * step * i * way, 0.01, y, CLIMB);
        if (Math.abs(g - y) > CLIMB) break;
        y = g;
      }
      return y;
    };
    return Math.max(0, THREE.MathUtils.radToDeg(Math.atan2(go(ahead, 1) - go(behind, -1), (ahead + behind) * step)));
  }
  /** Share of the speed that is left uphill: the steeper, the less. */
  private get effort() {
    const { from, full, least } = MOVE.hill;
    return Math.max(least, 1 - this.hill * Math.max(0, (this.uphill - from) / (full - from)));
  }
  /** As fast as it wants to go, metres per second. */
  private get pace() {
    const { speed } = this;
    if (this.swimming) return speed * (this.run ? MOVE.swim.fast : MOVE.swim.slow);
    return this.low === 2 ? speed * MOVE.crawlMul : this.low ? speed * MOVE.crouchMul : this.sprinting ? speed * this.sprint.mul : this.running ? speed : this.walk;
  }

  /** Another role, or other settings. A sprint or rest that is going on doesn't get longer than the new ones. */
  setRole(walk: number, speed: number, mul: number, time: number, reload: number, climbs = this.climbs, water = this.water, jump = this.jumpHeight, hill = this.hill) {
    this.jumpHeight = jump;
    this.hill = hill;
    this.climbs = climbs;
    this.water = water;
    this.walk = walk;
    this.speed = speed;
    this.sprint = { mul, time, reload };
    this.sprintLeft = Math.min(this.sprintLeft, time);
    this.sprintCd = Math.min(this.sprintCd, reload);
  }

  /** A shockwave pushes it this many metres. */
  shove(x: number, z: number) {
    if (this.climbing || this.ladder || this.down) return; // it holds on, or lies there
    this.shoved.x += x * MOVE.shoveEnd;
    this.shoved.y += z * MOVE.shoveEnd;
    this.shoved.clampLength(0, 40);
  }

  /** It does something that it can't stop: nobody steers it. */
  get helpless() {
    return !!this.down || !!this.dip;
  }

  /** Its body falls without its doing: nothing holds it up. */
  get limp(): Ragdoll | null {
    return this.down && this.down.s < 2 ? this.down.doll ?? null : null;
  }
  /** It lies there for good. */
  get out(): boolean {
    return !!this.limp && this.fall.lie === Infinity;
  }
  /** From now on its body falls by itself, as fast as it is. It lies there for `lie` seconds. */
  private drop(lie: number): Ragdoll {
    if (this.sprintLeft > 0) this.sprintCd = this.sprint.reload;
    this.sprintLeft = this.gather = 0;
    const doll = new Ragdoll(this.level, new THREE.Vector3(this.vel.x + this.shoved.x, this.grounded ? 0 : this.vy, this.vel.y + this.shoved.y));
    this.climbing = this.ladder = this.dip = this.next = this.swimming = null;
    this.crawl = false;
    this.shoved.set(0, 0);
    this.down = { away: new THREE.Vector2(0, 1), front: true, sit: 0, s: 0, hit: false, doll };
    this.fall = { t: 0, lie, wet: 0 };
    this.grounded = false;
    return doll;
  }
  /** An explosion at `from` throws it some `far` metres, and it lies there for `lie` seconds. False if it holds on. */
  knock(from: THREE.Vector3, far: number, lie: number): boolean {
    if (this.climbing || this.ladder) return false;
    const doll = this.limp ?? this.drop(lie);
    doll.blast(from, Math.sqrt(0.7 * FALL * far));
    Object.assign(this.down!, { s: 0, hit: false });
    this.fall.t = 0;
    return true;
  }
  /** Its legs give way towards `way`, and it lies there until reset. */
  collapse(way: THREE.Vector2) {
    const was = this.limp, doll = was ?? this.drop(Infinity);
    this.fall.lie = Infinity;
    doll.dropped = true;
    if (!was) doll.buckle(new THREE.Vector3(way.x, 0, way.y).clampLength(0, 1), 2);
  }
  /** Someone without strength is where his body is. */
  private lies(dt: number, pos: THREE.Vector3, doll: Ragdoll) {
    const d = this.down!, f = this.fall, { level } = this;
    if (!doll.begun) return;
    doll.step(dt);
    const h = doll.hips, v = doll.velocity(), ground = level.groundAt(h.x, h.z, 0.12, h.y - 0.1, 0.1, true);
    pos.set(h.x, Math.max(ground, h.y - 0.95), h.z);
    this.vel.set(v.x, v.z);
    this.vy = v.y;
    this.stepped = 0;
    d.front = doll.prone;
    doll.heading(d.away);
    if (!this.grounded || h.y - ground > 1.1) {
      if (this.grounded) { // over an edge, or thrown again
        doll.touched = false;
        Object.assign(d, { s: 0, hit: false });
      }
      this.grounded = false;
      this.peak = Math.max(this.peak, pos.y);
      d.s = Math.min(0.9, d.s + dt);
      const wet = (level.waterAt(h)?.top ?? -Infinity) - ground > 1;
      if (doll.touched || wet) {
        this.grounded = true;
        this.fell = Math.max(0, this.peak - pos.y);
        this.peak = -Infinity;
        f.t = 0;
        d.s = 1;
      }
    } else {
      f.t += dt;
      d.s = Math.min(1.8, d.s + dt * 0.3);
    }
    if (f.lie === Infinity) return;
    // in deep water it comes to and swims
    f.wet = level.afloat(h) - DEEP > ground + 0.1 && level.waterAt(h) ? f.wet + dt : 0;
    if (f.wet > 0.35) {
      pos.y = h.y - 0.6;
      this.down = null;
      this.vel.multiplyScalar(0.3);
      this.grounded = false;
      this.peak = -Infinity;
      return;
    }
    if (!this.grounded || f.t < f.lie || (v.length() > 0.5 && f.t < f.lie + MOVE.lies)) return;
    // it gets up where there is room
    for (let i = 0; i < 25; i++) {
      const a = i * 2.4, r = 0.12 * Math.sqrt(i) * 1.6, x = h.x + Math.sin(a) * r, z = h.z + Math.cos(a) * r, y = level.groundAt(x, z, PLAYER_RADIUS * 0.6, pos.y, CLIMB);
      if (Math.abs(y - pos.y) > 0.8 || level.offLimits(x, z, pos) || level.blocked(x, z, PLAYER_RADIUS, y, MOVE.tall[2], CLIMB)) continue;
      pos.set(x, y, z);
      break;
    }
    d.s = 2;
    this.low = 2;
    this.vel.set(0, 0);
    this.vy = 0;
  }
  /** It gets up. */
  private tumble(dt: number) {
    this.down!.s += dt / MOVE.rise;
    if (this.down!.s < 3) return;
    this.down = null;
    this.vel.set(0, 0);
  }
  /** In water where it can't stand it swims, as deep as it likes: Ctrl goes down, Space all the way up. */
  private float(dt: number, pos: THREE.Vector3): boolean {
    const top = this.level.afloat(pos), high = top - DEEP, was = this.swimming, r = PLAYER_RADIUS * 0.6;
    if (this.down || this.dip || this.climbing || pos.y > high + (was ? 0.3 : 0.12)) return !!(this.swimming = null);
    const bottom = this.level.groundAt(pos.x, pos.z, r, pos.y, this.step, true);
    if (bottom > high - (was ? 0.02 : 0.08)) return !!(this.swimming = null);
    const s = (this.swimming = was ?? { under: 0, rise: this.vy });
    if (!was) {
      this.sprintLeft = this.gather = 0;
      this.rising = true; // who falls in comes up again
    }
    this.crawl = false;
    this.sinking = this.crouch ? Math.max(this.sinking - dt, this.dived ? 0 : MOVE.swim.least) : this.sinking - dt;
    this.dived = this.crouch;
    const sinks = this.crouch || this.sinking > 0;
    if (sinks) this.rising = false;
    s.rise = THREE.MathUtils.damp(s.rise, sinks ? -MOVE.swim.down : this.rising ? MOVE.swim.up : 0, 5, dt);
    let y = pos.y + s.rise * dt;
    if (s.rise > 0) y = Math.min(y, Math.max(pos.y, this.level.terrain.ceiling(pos.x, pos.z, r, pos.y + 1) - BODY));
    // (not on the way down: with many pictures a second, the first steps are tiny)
    if (y >= high - (s.rise < 0 ? 0 : 0.005)) {
      y = high;
      this.rising = false;
    }
    if (y >= high || y <= bottom) s.rise = 0;
    pos.y = Math.max(bottom, y);
    s.under = Math.min(1, (high - pos.y) / 0.5);
    this.grounded = true;
    this.vy = this.stepped = 0;
    this.peak = -Infinity;
    return true;
  }
  /** Likewise for a jump into water. */
  private swim(dt: number, pos: THREE.Vector3) {
    const d = this.dip!, f = this.dipping, { deep, low } = MOVE.plunge;
    f.t += dt;
    if (f.land < 0 && this.grounded) f.land = f.t;
    d.s = f.land < 0 ? Math.min(0.99, f.t / f.long) : 1 + (f.t - f.land) / (d.dive ? deep : low);
    const swims = d.s > 1.4 && this.level.afloat(pos) - DEEP - 0.1 > this.level.groundAt(pos.x, pos.z, PLAYER_RADIUS * 0.6, pos.y, STEP, true); // he swims on
    if (swims) this.swimming = { under: 0, rise: 0 };
    if (d.s >= 2 || swims || (this.grounded && !this.level.waterAt(pos))) this.dip = null; // or something was in the way
  }

  /** The knees bend for a jump. */
  get gathering() {
    return this.gather > 0;
  }

  /** Is it in deep water? There Space only climbs out. */
  swims(pos: THREE.Vector3): boolean {
    return !!this.swimming || (this.level.waterAt(pos)?.top ?? pos.y) - pos.y > DEEP * 0.85;
  }

  /** Space: climbs what is right there in direction `dir`, or jumps into water that is close, else jumps. Under water it comes up. */
  jump(pos: THREE.Vector3, dir: THREE.Vector2) {
    if (this.ladder) return this.letGo(true, pos);
    if (!this.grounded || this.gathering || this.climbing || this.helpless) return;
    if (this.swimming && this.swimming.under > 0.1) {
      this.rising = true;
      this.sinking = 0;
      return;
    }
    const lay = this.low === 2; // then this only gets it up
    if (!this.standUp(pos) || lay || (!this.keys && this.mount(pos, dir))) return;
    if ((this.climbs.start !== 'off' && this.grab(pos, dir, MOVE.climbReach))) return;
    if (this.swims(pos)) return;
    this.next = findPlunge(this.level, pos, dir, this.water);
    if (!this.next && !this.height(pos)) return;
    this.gather = MOVE.gather * (this.next ? 1.6 : 1);
  }

  /** E: gets hold of a ladder or a rope that is right there, or lets go of it. False if there is none. */
  board(pos: THREE.Vector3, dir: THREE.Vector2): boolean {
    if (this.ladder) {
      this.letGo(true, pos);
      return true;
    }
    if (!this.grounded || this.gathering || this.climbing || this.helpless || (this.swimming && this.swimming.under > 0.1) || this.lowest(pos)) return false;
    if (!this.mount(pos, dir)) return false;
    this.low = 0;
    this.crawl = false;
    return true;
  }

  /** Begins to climb what is there, if one can. */
  private grab(pos: THREE.Vector3, dir: THREE.Vector2, reach: number): boolean {
    const climb = findClimb(this.level, pos, dir, reach, this.climbs);
    if (!climb || this.level.offLimits(climb.to.x, climb.to.z, pos)) return false;
    this.climbing = { climb, k: 0 };
    this.gather = this.vy = 0;
    this.next = null;
    this.shoved.set(0, 0);
    return true;
  }
  private climb(dt: number, pos: THREE.Vector3, move: THREE.Vector2) {
    const c = this.climbing!, { climb } = c;
    c.k = Math.min(1, c.k + dt / climb.time);
    climbAt(climb, c.k, pos);
    this.stepped = this.low = 0;
    this.vel.set(climb.to.x - climb.from.x, climb.to.z - climb.from.z).setLength(Math.min(this.pace, this.speed * (climb.over ? 0.6 : 0.2)) * Math.min(1, move.length()));
    if (c.k < 1) return;
    this.climbing = null;
    const ground = this.level.groundAt(pos.x, pos.z, PLAYER_RADIUS * 0.6, pos.y + 0.05);
    this.grounded = ground > pos.y - 0.3; // else it is deeper there, or it broke away meanwhile
    if (this.grounded) pos.y = ground;
    if (this.level.blocked(pos.x, pos.z, PLAYER_RADIUS * 0.6, pos.y, BODY)) this.low = 1;
  }

  /** Gets onto a ladder: at its foot looking at it, or at its top looking away over the edge. */
  private mount(pos: THREE.Vector3, dir: THREE.Vector2): boolean {
    const { reach } = MOVE.ladder, p = new THREE.Vector3();
    let best = Infinity;
    for (const l of this.level.ladders.all) {
      if (!l.alive) continue;
      const ahead = l.way.dot(dir) / dir.length();
      const s = Math.max(0, (pos.y - l.foot.y) / l.rise);
      if (l.rope) { // from any side, as long as nothing is between
        const dx = l.foot.x - pos.x, dz = l.foot.z - pos.z, far = Math.hypot(dx, dz);
        if (s < l.long - 0.9 && l.foot.y - pos.y < 1.8 && far < reach + 0.2 && far < best && (far < 0.25 || (dx * dir.x + dz * dir.y) / (far * dir.length()) > 0.35)
          && this.level.raycastStatic(new THREE.Vector3(pos.x, pos.y + 1.1, pos.z), new THREE.Vector3(dx, 0, dz).normalize(), far) >= far) {
          best = far;
          this.ladder = { on: l, s, k: 0, from: pos.clone(), time: 0.2 + 0.3 * far, ahead: ahead > 0.35 ? undefined : dir.clone().normalize() };
        }
      } else if (s < l.long - 0.9 && l.foot.y - pos.y < 1) { // from below, or from a floor on its way
        l.stand(s, p);
        const far = Math.hypot(p.x - pos.x, p.z - pos.z);
        if (ahead > 0.35 && far < reach && far < best) {
          best = far;
          this.ladder = { on: l, s, k: 0, from: pos.clone(), time: 0.12 + 0.3 * far };
        }
      }
      if (ahead > -0.35) continue;
      const to = l.landing();
      if (!to || Math.abs(to.y - pos.y) > 0.5) continue;
      const far = Math.hypot(to.x - pos.x, to.z - pos.z);
      if (far > reach + 0.2 || far >= best) continue;
      best = far;
      this.ladder = this.fromTop(l, to, pos);
    }
    // and the ropes that players pegged
    for (const l of this.keys ? this.level.ropes.up : []) {
      const g = l.reach(pos, dir);
      if (!g || g.far >= best) continue;
      best = g.far;
      this.takeRope(l, g.u, pos, g.above ? 0.75 : 0.25 + 0.25 * g.far);
      const { ladder } = this;
      if (ladder && !g.above && l.way.dot(dir) < 0.35 * dir.length()) ladder.ahead = dir.clone().normalize();
    }
    return !!this.ladder && this.hold();
  }
  private takeRope(on: PeggedRope, u: number, pos: THREE.Vector3, time: number) {
    this.ladder = { on, s: on.length - u, k: 0, from: pos.clone(), time, rider: on.grab(pos, u) };
  }
  private fromTop(on: Ladder, to: THREE.Vector3, pos: THREE.Vector3) {
    return { on, s: Math.min(on.long - 0.2, Math.max(0, (to.y - MOVE.ladder.step - 0.3 - on.foot.y) / on.rise)), k: 0, from: pos.clone(), time: 0.75 };
  }
  /** Enemies get onto a ladder by themselves where they walk over its edge. Players press E. */
  private descend(pos: THREE.Vector3, move: THREE.Vector2): boolean {
    if (this.keys || !this.grounded || this.gathering || this.helpless || this.swimming || !move.lengthSq()) return false;
    const { near, aside } = MOVE.ladder;
    for (const l of this.level.ladders.all) {
      if (!l.alive || l.way.dot(move) > -0.6 * move.length()) continue;
      const top = l.at(l.long), dx = pos.x - top.x, dz = pos.z - top.z, along = dx * l.way.x + dz * l.way.y;
      if (Math.abs(top.y - pos.y) > 1.9 || along < -0.3 || along > near + this.vel.length() * 0.05 || Math.abs(dx * l.way.y - dz * l.way.x) > l.def.w / 2 + aside) continue;
      const to = l.landing();
      if (!to || Math.abs(to.y - pos.y) > 0.8 || !this.standUp(pos)) continue;
      this.ladder = this.fromTop(l, to, pos);
      return this.hold();
    }
    return false;
  }
  /** It has just got hold of a ladder. A rope takes over how fast it came. */
  private hold(): boolean {
    if (this.keys) this.ladder!.first = { ...this.keys };
    const swing = this.ladder!.on.swing;
    if (swing) {
      const { x, y } = this.vel, v = Math.max(1, Math.hypot(x, y) / 1.2);
      swing.push(x / v, y / v);
    }
    this.sprintLeft = this.gather = this.vy = 0;
    this.next = this.swimming = null;
    this.vel.set(0, 0);
    this.shoved.set(0, 0);
    return true;
  }
  /** Off the ladder, in the air: pushed away from it, or just falling. */
  private letGo(push: boolean, pos?: THREE.Vector3) {
    const { on, rider } = this.ladder!;
    if (rider && pos) this.room(pos, rider.at, false);
    this.ladder = null;
    this.grounded = false;
    this.vy = push ? 2.5 : 0;
    if (push) this.vel.copy(on.way).multiplyScalar(-2.2);
    if (on.swing) this.vel.add(on.swing.speed(this.off));
    if (rider) this.vel.add(this.off.set(rider.v.x, rider.v.z));
  }
  /** On a rope that a player pegged: that one moves him, and W and S take him along it. */
  private hangs(dt: number, pos: THREE.Vector3, move: THREE.Vector2, on: PeggedRope) {
    const q = this.ladder!, rider = on.rider(pos), { up, fast, down } = MOVE.ladder, { tire, hard, rest, kick } = MOVE.rope, r = PLAYER_RADIUS * 0.5;
    this.stepped = this.low = 0;
    this.vel.set(0, 0);
    if (!on.alive || !rider) return this.letGo(false); // it was torn
    q.rider = rider;
    let go = 0;
    if (q.k >= 1) {
      const { keys } = this, { first } = q;
      if (first && keys && (first.aside !== keys.aside || first.ahead !== keys.ahead)) q.first = undefined;
      const along = keys?.ahead && !q.first ? keys.ahead : move.dot(q.ahead ?? on.way);
      go = Math.abs(along) < 0.25 ? 0 : Math.sign(along) * Math.min(1, Math.abs(along) * 1.4);
    }
    if (go > 0) {
      const to = on.off(rider);
      if (to && !this.level.offLimits(to.x, to.z, pos)) {
        this.topped = { way: on.way, ...this.keys! };
        return this.topOut(pos, to);
      }
    }
    const was = q.s;
    // who climbed down almost to the ground gets all the way there, also without the key
    if (go) q.lands = go < 0;
    else if (q.lands && q.high! < 0.5) go = -0.7;
    q.pace = THREE.MathUtils.damp(q.pace ?? 0, go, 12, dt);
    if (Math.abs(q.pace) < 0.02) q.pace = 0;
    on.carry(pos, dt, (this.run ? fast : up) * (q.pace > 0 ? this.pull(q.s) : down) * q.pace * dt);
    q.s = on.length - rider.u;
    const more = q.s - was;
    if (more > 0) this.tired = Math.min(1, this.tired + (more * (this.run ? hard : 1)) / tire);
    else if (!more) this.tired = Math.max(0, this.tired - dt / rest);
    const pull = Math.floor(q.s / RUNG);
    if (go && pull !== Math.floor(was / RUNG) && !rider.touches) { // one hand, then the other: in the open that makes it swing
      const side = (pull % 2 ? 1 : -1) * (kick[0] + kick[1] * this.tired) * (0.7 + 0.6 * Math.random());
      on.push(rider, on.way.y * side, -on.way.x * side);
    }
    const to = on.feet(rider, new THREE.Vector3()), ground = this.level.groundAt(to.x, to.z, r * 0.5, to.y, 0.15, false, 0.15); // not the edge of a roof next to him
    if (q.k < 1) {
      q.k = Math.min(1, q.k + dt / q.time);
      const t = q.k * q.k * (3 - 2 * q.k), high = q.from.y > to.y + 0.3, side = high ? Math.min(1, t * 1.7) : t, fall = high ? Math.max(0, (t - 0.25) / 0.75) : t;
      // over what is between him and the edge
      const lift = high ? Math.max(0, rider.bends[rider.bends.length - 1].y - q.from.y - 0.2) * Math.sin(Math.PI * Math.min(1, t * 1.5)) : 0;
      pos.set(q.from.x + (to.x - q.from.x) * side, Math.max(ground, q.from.y + (to.y - q.from.y) * fall + lift), q.from.z + (to.z - q.from.z) * side);
      return;
    }
    pos.copy(to);
    q.high = to.y - ground;
    // once his feet are on something he lets go and stands, unless he is about to climb up
    if (go > 0 || ground < to.y - 0.12 || (go === 0 && rider.stands < 0.1) || (go < 0 && to.y > ground + 0.02)) return;
    // on a slope his feet touch it all the way: he gets off where it is level enough to stand
    if (this.level.groundAt(to.x - on.way.x * 0.6, to.z - on.way.y * 0.6, r, ground) < ground - 0.35) return;
    if (!this.room(pos, rider.at, true)) return;
    this.ladder = null;
    this.grounded = true;
  }
  /** Moves him to where he has room, close by: who stands in a wall would be lifted on top of it. False if there is none. `hold`: what he can get there from. */
  private room(pos: THREE.Vector3, hold: THREE.Vector3, stands: boolean): boolean {
    const { level } = this, d = new THREE.Vector3();
    for (let i = 0; i < 70; i++) {
      const a = i * 2.4, r = 0.1 * Math.sqrt(i), x = pos.x + Math.sin(a) * r, z = pos.z + Math.cos(a) * r, y = stands ? level.groundAt(x, z, PLAYER_RADIUS * 0.6, pos.y, 0.3, false, 0.3) : pos.y;
      if (Math.abs(y - pos.y) > 0.4 || level.offLimits(x, z, pos) || level.blocked(x, z, PLAYER_RADIUS, y, BODY, stands ? CLIMB : 0)) continue;
      const far = d.set(x - hold.x, 0, z - hold.z).length();
      if (far > 0.01 && level.raycastStatic(hold, d.divideScalar(far), far) < far) continue;
      pos.set(x, y, z);
      return true;
    }
    return false;
  }
  /** On a rope: it swings, and whoever is on it with it. */
  private rungs(dt: number, pos: THREE.Vector3, move: THREE.Vector2) {
    const q = this.ladder!, { on } = q, { swing } = on, { off } = this;
    if (on instanceof PeggedRope) return this.hangs(dt, pos, move, on);
    if (!swing || !on.alive) return this.rungsOf(dt, pos, move);
    const { tire, hard, rest, kick, swing: most } = MOVE.rope, was = q.s;
    swing.carry(dt, on.long - q.s, on.front(q.s));
    if (q.k >= 1) on.stand(q.s, pos);
    this.rungsOf(dt, pos, move);
    const up = q.s - was;
    if (up > 0) this.tired = Math.min(1, this.tired + (up * (this.run ? hard : 1)) / tire);
    else if (!up) this.tired = Math.max(0, this.tired - dt / rest);
    const pull = Math.floor(q.s / RUNG);
    if (pull !== Math.floor(was / RUNG)) { // one hand, then the other
      const v = swing.speed(off), across = v.x * on.way.y - v.y * on.way.x, along = v.dot(on.way), goal = most[0] + most[1] * this.tired;
      // each pull also goes along with how it swings already, so that this builds up
      const more = (now: number, goal: number) => Math.sign(now) * THREE.MathUtils.clamp((goal - Math.abs(now)) * 0.4, 0, 0.16);
      const side = (pull % 2 ? 1 : -1) * (kick[0] + kick[1] * this.tired) * (0.7 + 0.6 * Math.random()) + more(across, goal), ahead = 0.1 * (Math.random() - 0.5) + more(along, goal * 0.35);
      swing.push(on.way.y * side + on.way.x * ahead, -on.way.x * side + on.way.y * ahead);
    }
    if (this.climbing) return; // over the edge: there it hardly swings
    swing.aside(on.long - q.s, off).multiplyScalar(q.k * q.k);
    const r = PLAYER_RADIUS * 0.5;
    if (this.level.blocked(pos.x + off.x, pos.z + off.y, r, pos.y, BODY) && !this.level.blocked(pos.x, pos.z, r, pos.y, BODY)) {
      swing.stop();
      swing.aside(on.long - q.s, off);
    }
    pos.x += off.x;
    pos.z += off.y;
  }
  /** How fast it gets up a rope, as a share of the usual: slower the more tired it is, and in strokes, as the legs push and are drawn up again. */
  private pull(s: number): number {
    const { slow, stroke } = MOVE.rope, k = stroke[0] + stroke[1] * this.tired;
    return ((1 - (1 - slow) * this.tired) * (1 + k * Math.sin((s / (2 * RUNG)) * 2 * Math.PI))) / Math.sqrt(1 - k * k);
  }
  /** Up and down it: towards the wall is up. */
  private rungsOf(dt: number, pos: THREE.Vector3, move: THREE.Vector2) {
    const q = this.ladder!, { on } = q, { up, fast, down, step } = MOVE.ladder, before = pos.clone();
    this.stepped = this.low = 0;
    this.vel.set(0, 0);
    if (!on.alive) return this.letGo(false);
    if (q.k < 1) {
      q.k = Math.min(1, q.k + dt / q.time);
      const t = q.k * q.k * (3 - 2 * q.k), high = q.from.y > on.at(q.s).y + 0.3;
      on.stand(q.s, pos);
      // from above it first gets over the edge, and then down
      const side = high ? Math.min(1, t * 1.7) : t, fall = high ? Math.max(0, (t - 0.25) / 0.75) : t;
      pos.set(q.from.x + (pos.x - q.from.x) * side, q.from.y + (pos.y - q.from.y) * fall, q.from.z + (pos.z - q.from.z) * side);
      return;
    }
    // forward is up and back is down, from whatever side one looks. Only the keys that brought it here go on as they began, until they change
    const { keys } = this, { first } = q;
    if (first && keys && (first.aside !== keys.aside || first.ahead !== keys.ahead)) q.first = undefined;
    const along = keys?.ahead && !q.first ? keys.ahead : move.dot(q.ahead ?? on.way), go = Math.abs(along) < 0.25 ? 0 : Math.sign(along) * Math.min(1, Math.abs(along) * 1.4);
    if (!go) return;
    const to = go > 0 && q.s > on.long - 2.6 ? on.landing() : null, r = PLAYER_RADIUS * 0.5;
    const most = Math.max(0, to ? Math.min(on.long - 0.1, (to.y - step - on.foot.y) / on.rise) : on.long - 6 * RUNG);
    if (go > 0 && to && q.s >= most - 0.02) {
      if (keys) this.topped = { way: on.way, ...keys };
      return this.topOut(pos, to);
    }
    const s = Math.max(0, go > 0 ? Math.max(q.s, Math.min(most, q.s + (this.run ? fast : up) * (on.rope ? this.pull(q.s) : 1) * go * dt)) : q.s + (this.run ? fast : up) * down * go * dt);
    on.stand(s, pos);
    if (go > 0 && this.level.blocked(pos.x, pos.z, r, pos.y, BODY) && !this.level.blocked(before.x, before.z, r, before.y, BODY)) {
      pos.copy(before); // something is above
      return;
    }
    q.s = s;
    if (go > 0) return;
    const ground = this.level.groundAt(pos.x, pos.z, r, before.y);
    if (pos.y > ground + 0.02 && s > 0) return;
    this.ladder = null;
    this.grounded = ground > pos.y - 0.4;
    if (this.grounded) pos.y = ground;
    // one that leans leaves room behind the player, an upright one stands close to its wall
    for (let i = 0; i < 6 && this.level.blocked(pos.x, pos.z, PLAYER_RADIUS, pos.y, BODY, CLIMB); i++) {
      pos.x -= on.way.x * 0.05;
      pos.z -= on.way.y * 0.05;
    }
  }
  /** From the ladder onto what it leads to. */
  private topOut(pos: THREE.Vector3, to: THREE.Vector3) {
    if (this.level.offLimits(to.x, to.z, pos)) return;
    const d = new THREE.Vector3(to.x - pos.x, 0, to.z - pos.z), far = d.length(), edge = this.level.raycastStatic(new THREE.Vector3(pos.x, to.y - 0.08, pos.z), d.normalize(), far);
    this.ladder = null;
    this.climbing = { climb: { over: true, lands: false, from: pos.clone(), to, edge: THREE.MathUtils.clamp(edge, 0.3, Math.max(0.3, far - 0.1)), top: to.y, time: (0.55 + 0.2 * Math.max(0, to.y - pos.y)) / this.climbs.over }, k: 0 };
  }

  /** Metres a jump from here goes up: from a hole that was shot into the ground, as high as its rim if need be. */
  private height(pos: THREE.Vector3): number {
    const deep = this.level.terrain.holeDepth(pos.x, pos.z, pos.y);
    return Math.max(this.jumpHeight, deep ? deep + 0.45 : 0);
  }
  private leap(pos: THREE.Vector3, dt: number) {
    const to = this.next;
    this.next = null;
    if (!this.grounded) return;
    if (to) {
      const vy = MOVE.plunge.up, long = (vy + Math.sqrt(vy * vy + 2 * MOVE.gravity * Math.max(0, pos.y - to.to.y))) / MOVE.gravity, way = new THREE.Vector2(to.to.x - pos.x, to.to.z - pos.z), far = way.length();
      if (this.sprintLeft > 0) this.sprintCd = this.sprint.reload;
      this.sprintLeft = 0;
      if (far > 0.3) to.dir.copy(way).divideScalar(far);
      this.dip = { ...to, s: 0, hit: false };
      this.dipping = { t: 0, long, land: -1, speed: far / long };
      this.vy = vy;
      this.grounded = false;
      return;
    }
    // the second part makes up for the steps of update(): so it gets as high at any frame rate
    this.vy = Math.sqrt(2 * MOVE.gravity * this.height(pos)) + (MOVE.gravity * dt) / 2;
    this.grounded = false;
  }

  /** Shift was pressed: sprint if it was let go only a moment ago, else it only runs. */
  shift(pos: THREE.Vector3) {
    if (!this.grounded || this.climbing || this.ladder || this.helpless || this.swimming || !this.standUp(pos)) return;
    if (this.tapped > 0 && !this.back && !this.crouch && this.sprintLeft <= 0 && this.sprintCd <= 0) this.sprintLeft = this.sprint.time;
  }

  /** Brings the speed closer to what is wanted, as fast as legs can. */
  private push(want: THREE.Vector2, dt: number) {
    const { vel, speed } = this, dx = want.x - vel.x, dz = want.y - vel.y, off = Math.hypot(dx, dz), v = vel.length();
    if (off < 1e-4) return;
    let rate = speed / MOVE.airTime;
    if (this.grounded) {
      // speeding up takes longer than turning and stopping, and most for the last bit of a sprint
      const up = v < speed - 0.01 ? speed / MOVE.startTime : (speed * (this.sprint.mul - 1)) / MOVE.sprintUp, ahead = v < 0.1 ? 1 : (dx * vel.x + dz * vel.y) / (off * v);
      rate = THREE.MathUtils.lerp(speed / MOVE.stopTime, up, Math.max(0, ahead));
    } else if (!want.lengthSq()) rate *= 0.2;
    const k = Math.min(1, (rate * dt) / off);
    vel.x += dx * k;
    vel.y += dz * k;
  }

  /** Moves `pos`. `move` is the normalised input direction (or zero). */
  update(dt: number, pos: THREE.Vector3, move: THREE.Vector2) {
    const r = PLAYER_RADIUS;
    if (this.down) this.low = this.down.s < 2 ? 2 : this.lowest(pos);
    else if (this.dip || this.swimming) this.low = 0;
    else if (!this.climbing && !this.ladder) this.low = Math.max(this.grounded ? (this.crawl ? 2 : this.crouch ? 1 : 0) : 0, this.lowest(pos));
    if (this.low === 2) this.sprintLeft = 0;
    this.tapped = this.run ? MOVE.again : Math.max(0, this.tapped - dt);
    this.fell = 0;
    if (this.sprintLeft > 0) {
      this.sprintLeft = Math.max(0, this.sprintLeft - dt);
      if (this.sprintLeft === 0) this.sprintCd = this.sprint.reload;
    } else this.sprintCd = Math.max(0, this.sprintCd - dt);

    if (this.limp) return this.lies(dt, pos, this.limp);
    if (this.grounded && !this.ladder) this.tired = Math.max(0, this.tired - dt / MOVE.rope.ground);
    if (this.ladder) {
      this.peak = -Infinity;
      return this.rungs(dt, pos, move);
    }
    if (this.climbing) {
      this.peak = -Infinity;
      return this.climb(dt, pos, move);
    }
    if (this.topped) {
      const { way, aside, ahead } = this.topped;
      if (this.keys?.aside !== aside || this.keys.ahead !== ahead) this.topped = null;
      else if (way.dot(move) < 0) move = this.off.set(0, 0);
    }
    if (this.descend(pos, move)) return;
    if (this.gather > 0 && (this.gather -= dt) <= 0) this.leap(pos, dt);
    if (this.landed !== this.level.scenery.landed) this.unbury(pos);

    // horizontal velocity
    if (this.down) this.vel.set(0, 0);
    else if (this.dip) {
      const { speed } = this.dipping, { s, dive } = this.dip;
      this.vel.copy(this.dip.dir).multiplyScalar(s < 1 ? speed : (dive ? Math.max(speed, 2.5) : speed * 0.5) * (2 - s) ** 2);
    } else {
      // in the air it stays as it was, so that jumping up a hill is no faster
      if (this.swimming) this.uphill = 0;
      else if (this.grounded) this.uphill = THREE.MathUtils.damp(this.uphill, this.hill && move.lengthSq() > 0 ? this.riseAt(pos, move) : 0, MOVE.hill.ease, dt);
      this.push(this.want.copy(move).multiplyScalar(this.pace * this.effort), dt);
    }
    const { x: vx, y: vz } = this.vel;

    // water slows down, the deeper the more
    const wade = this.swimming ? 1 : 1 - 0.55 * THREE.MathUtils.clamp(((this.level.waterAt(pos)?.top ?? pos.y) - pos.y - 0.1) / (DEEP - 0.1), 0, 1);
    const f = this.level.flow.at(pos.x, pos.z, pos.y + 0.02); // and flowing water carries along
    const push = f && !f.src ? 1.4 * THREE.MathUtils.clamp((f.top - pos.y) / 0.5, 0, 1) : 0;
    // exactly as far as it is meant to be, whatever the frame rate
    const hit = (1 - Math.exp(-MOVE.shoveEnd * dt)) / MOVE.shoveEnd;
    const dx = (vx * wade + (f ? f.dx * push : 0)) * dt + this.shoved.x * hit, dz = (vz * wade + (f ? f.dz * push : 0)) * dt + this.shoved.y * hit;
    this.shoved.multiplyScalar(Math.exp(-MOVE.shoveEnd * dt));
    // in short pieces, so that nobody is fast enough to skip a thin wall
    const parts = Math.max(1, Math.ceil(Math.hypot(dx, dz) / MOVE.stride));
    let goX = dx !== 0, goZ = dz !== 0;
    for (let i = 0; i < parts; i++) {
      if (goX) {
        if (this.free(pos.x + dx / parts, pos.z, pos)) pos.x += dx / parts;
        else {
          goX = false;
          this.shoved.x = 0;
          this.vel.x = THREE.MathUtils.clamp(vx, -MOVE.lean, MOVE.lean);
        }
      }
      if (goZ) {
        if (this.free(pos.x, pos.z + dz / parts, pos)) pos.z += dz / parts;
        else {
          goZ = false;
          this.shoved.y = 0;
          this.vel.y = THREE.MathUtils.clamp(vz, -MOVE.lean, MOVE.lean);
        }
      }
    }
    const lim = this.level.arena - 0.5;
    pos.x = THREE.MathUtils.clamp(pos.x, -lim, lim);
    pos.z = THREE.MathUtils.clamp(pos.z, -lim, lim);

    if (this.float(dt, pos)) return;
    // vertical: gravity, landing on floor / cover / targets, walking off edges
    const ground = this.level.groundAt(pos.x, pos.z, r * 0.6, pos.y, this.step);
    this.stepped = 0;
    if (this.grounded) {
      if (ground < pos.y - CLIMB - 1e-3) {
        this.grounded = false;
        this.vy = 0;
      } else {
        this.stepped = ground - pos.y;
        pos.y = ground;
        this.peak = -Infinity;
      }
    }
    if (!this.grounded) {
      this.peak = Math.max(this.peak, pos.y);
      this.vy -= MOVE.gravity * dt;
      const from = pos.y;
      pos.y += this.vy * dt;
      if (this.vy > 0) {
        const top = this.level.terrain.ceiling(pos.x, pos.z, r, from + 1) - this.tall;
        if (pos.y > top) {
          pos.y = Math.max(from, top); // bumped the head
          this.vy = 0;
        }
      }
      const g = this.level.groundAt(pos.x, pos.z, r * 0.6, Math.max(pos.y, pos.y - this.vy * dt));
      if (this.vy <= 0 && pos.y <= g) {
        pos.y = g;
        this.fell = Math.max(0, this.peak - g);
        this.peak = -Infinity;
        if (this.vy < -6) this.vel.multiplyScalar(0.8); // the knees take it up
        this.vy = Math.max(-5, this.vy * 0.4); // so fast it goes under, if it fell into deep water
        this.rising = true;
        if (!this.float(0, pos)) this.rising = false;
        this.vy = 0;
        this.grounded = true;
      }
    }
    // a long fall: it loses its footing, unless there is water to fall into
    const { limp } = CONFIG.effects.ragdoll;
    if (limp && !this.grounded && !this.down && !this.dip && this.vy < 0 && this.peak - pos.y > limp && this.level.groundAt(pos.x, pos.z, r * 0.6, pos.y, this.step, true) > this.level.afloat(pos) - DEEP) this.drop(CONFIG.effects.push.lie);
    if (this.down && !this.limp) this.tumble(dt);
    else if (this.dip) this.swim(dt, pos);
  }
}

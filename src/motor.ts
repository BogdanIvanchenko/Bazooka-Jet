import * as THREE from 'three';
import { BODY, CLIMB, DEEP, STEP, type Level } from './level';
import { PLAYER_RADIUS } from './character';
import { climbAt, findClimb, type Climb } from './climb';
import { findPlunge, type Plunge } from './plunge';
import type { Dip, Swim, Thrown } from './stunts';
import type { ClimbKey } from './config';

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
  jumpSpeed: 8.6, // m/s up: ~1.55 m apex, enough to land on 1.4 m cover
  gravity: 24,
  shoveEnd: 6, // per second, how quickly the push of a shockwave ends
  crouchMul: 0.3, // of the running speed
  crawlMul: 0.18,
  tall: [BODY, 1.05, 0.55], // m of room a standing, crouching and crawling body needs
  landWindow: 0.35, // s after landing in which Shift slides instead of sprinting
  slideTime: 0.6,
  slideSpeed: 15, // m/s at the start of a slide …
  slideEndSpeed: 5, // … easing down to this
  ramRadius: 0.65, // m of voxels a slide punches out of a target per hit
  maxRams: 3, // hits per slide
  ramDamage: 45, // each
  climbReach: 0.6, // m at most to what one climbs
  knock: { air: 0.56, drop: 0.3, slide: 0.34, rise: 1 }, // s: thrown by an explosion through the air, or only falling over; then until it lies still, and to get up
  swim: { slow: 0.3, fast: 0.5, down: 1.7, up: 2.2, least: 0.5 }, // of the running speed, without and with Shift; m/s when diving and coming up; s that a dive lasts at least
  plunge: { up: 6.8, deep: 1, low: 0.5 }, // into water: m/s up, s in it after a dive, and after a jump
};

export interface RamHit {
  point: THREE.Vector3;
  dir: THREE.Vector3;
}

/**
 * Local player movement: walking, running, a short sprint, all with inertia, jumping (with landing on cover
 * and targets) and the jump → land → Shift slide that rams targets.
 */
export class Motor {
  /** Metres per second. */
  walk = MOVE.walk;
  /** Running, metres per second. */
  speed = MOVE.speed;
  /** Shift is held: it runs. */
  run = false;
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
  slideLeft = 0;
  readonly slideDir = new THREE.Vector2();
  /** Own movement over the ground, metres per second: it takes time to change. */
  readonly vel = new THREE.Vector2();
  private readonly want = new THREE.Vector2();
  /** Pushed by a shockwave, metres per second on top of its own movement. */
  readonly shoved = new THREE.Vector2();
  /** On the way over or up something: how far that is, 0–1. */
  climbing: { climb: Climb; k: number } | null = null;
  /** An explosion threw it down. `hit` is for the one who draws that: he saw it land. */
  down: (Thrown & { away: THREE.Vector2; hit: boolean }) | null = null;
  private fall = { t: 0, land: -1, far: 0, lie: 1, air: 0, time: 1 };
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
  private gather = 0; // s until the jump
  private slideFrom = 0; // speed at the start of a slide
  private slideMul = 1;
  private rams = 0;
  private ramCd = 0;
  private landWindow = 0;
  private slideBuffer = 0;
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

  /** Stands up to jump or slide. False if there is no room. */
  private standUp(pos: THREE.Vector3): boolean {
    if (this.lowest(pos)) return false;
    this.low = 0;
    this.crawl = false;
    return true;
  }

  /** Forgets all motion and cooldowns (new level, respawn). */
  reset() {
    this.vy = this.sprintLeft = this.sprintCd = this.slideLeft = 0;
    this.rams = this.ramCd = this.landWindow = this.slideBuffer = 0;
    this.gather = this.tapped = this.fell = 0;
    this.peak = -Infinity;
    this.climbing = this.down = this.dip = this.next = this.swimming = null;
    this.rising = this.dived = false;
    this.sinking = 0;
    this.vel.set(0, 0);
    this.shoved.set(0, 0);
    this.grounded = true;
    this.crouch = this.crawl = false;
    this.low = 0;
  }

  get sliding() {
    return this.slideLeft > 0;
  }
  get sprinting() {
    return this.sprintLeft > 0 && !this.sliding;
  }
  get running() {
    return !this.sprinting && !this.swimming && !this.low && !this.sliding && (this.run || this.tapped > MOVE.again - MOVE.runsOn);
  }
  /** As fast as it wants to go, metres per second. */
  private get pace() {
    const { speed } = this;
    if (this.swimming) return speed * (this.run ? MOVE.swim.fast : MOVE.swim.slow);
    return this.low === 2 ? speed * MOVE.crawlMul : this.low ? speed * MOVE.crouchMul : this.sprinting ? speed * this.sprint.mul : this.running ? speed : this.walk;
  }

  /** Another role, or other settings. A sprint or rest that is going on doesn't get longer than the new ones. */
  setRole(walk: number, speed: number, mul: number, time: number, reload: number, climbs = this.climbs, water = this.water) {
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
    if (this.climbing || this.down) return; // it holds on, or lies there
    this.shoved.x += x * MOVE.shoveEnd;
    this.shoved.y += z * MOVE.shoveEnd;
    this.shoved.clampLength(0, 40);
  }

  /** It does something that it can't stop: nobody steers it. */
  get helpless() {
    return !!this.down || !!this.dip;
  }

  /** An explosion throws it `far` metres `away` from it, and it lies there for `lie` seconds. False if it holds on, or lies there already. */
  knock(away: THREE.Vector2, facing: THREE.Vector2, far: number, lie: number, air = MOVE.knock.air): boolean {
    if (this.climbing || this.down) return false;
    if (this.sprintLeft > 0) this.sprintCd = this.sprint.reload;
    this.sprintLeft = this.slideLeft = this.gather = this.landWindow = this.slideBuffer = 0;
    this.dip = this.next = null;
    this.crawl = false;
    this.shoved.set(0, 0);
    this.down = { away: away.clone().normalize(), front: facing.dot(away) > 0, sit: 0, s: 0, hit: false };
    this.fall = { t: 0, land: -1, far, lie, air, time: air + MOVE.knock.slide };
    this.vy = (MOVE.gravity * air) / 2;
    this.grounded = false;
    return true;
  }
  /** Its legs give way towards `way`, and it lies there until reset. */
  collapse(way: THREE.Vector2, facing: THREE.Vector2) {
    if (this.down && this.down.s < 2) {
      this.fall.lie = Infinity;
      return;
    }
    this.climbing = this.down = null;
    this.knock(way, facing, 0.8, Infinity, MOVE.knock.drop);
  }
  /** Metres it was thrown after `t` seconds: evenly through the air, then it slides to a stop. */
  private thrown(t: number): number {
    const { air, time } = this.fall, v = this.fall.far / ((air + time) / 2), late = THREE.MathUtils.clamp(t - air, 0, time - air);
    return v * (Math.min(t, air) + late - (late * late) / (2 * (time - air)));
  }
  /** After it was moved: does it lie, or get up already? */
  private tumble(dt: number, pos: THREE.Vector3) {
    const d = this.down!, f = this.fall, { air, time } = f, { rise } = MOVE.knock;
    f.t += dt;
    if (f.land < 0 && this.grounded) f.land = f.t;
    const still = Math.max(f.land + 0.12, time), { t } = f;
    if (d.s < 1 && !d.front) d.sit = Number(this.level.blocked(pos.x + d.away.x * 0.75, pos.z + d.away.y * 0.75, 0.2, pos.y, 0.9, CLIMB));
    d.s = f.land < 0 ? 0.95 * Math.min(1, t / air) : t < still ? Math.min(1, 0.95 + (t - f.land) / 2.4) : t < still + f.lie ? 1 + (t - still) / f.lie : 2 + (t - still - f.lie) / rise;
    this.landWindow = 0;
    if (d.s < 3) return;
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
      this.sprintLeft = this.slideLeft = this.gather = 0;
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
    this.vy = this.stepped = this.landWindow = 0;
    this.peak = -Infinity;
    return true;
  }
  /** Likewise for a jump into water. */
  private swim(dt: number, pos: THREE.Vector3) {
    const d = this.dip!, f = this.dipping, { deep, low } = MOVE.plunge;
    f.t += dt;
    if (f.land < 0 && this.grounded) f.land = f.t;
    d.s = f.land < 0 ? Math.min(0.99, f.t / f.long) : 1 + (f.t - f.land) / (d.dive ? deep : low);
    this.landWindow = 0;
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
    if (!this.grounded || this.sliding || this.gathering || this.climbing || this.helpless) return;
    if (this.swimming && this.swimming.under > 0.1) {
      this.rising = true;
      this.sinking = 0;
      return;
    }
    const lay = this.low === 2; // then this only gets it up
    if (!this.standUp(pos) || lay || (this.climbs.start !== 'off' && this.grab(pos, dir, MOVE.climbReach))) return;
    if (this.swims(pos)) return;
    this.next = findPlunge(this.level, pos, dir, this.water);
    this.gather = MOVE.gather * (this.next ? 1.6 : 1);
  }

  /** Begins to climb what is there, if one can. */
  private grab(pos: THREE.Vector3, dir: THREE.Vector2, reach: number): boolean {
    const climb = findClimb(this.level, pos, dir, reach, this.climbs);
    if (!climb) return false;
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

  /** From a hole that was shot into the ground, as high as its rim if need be. */
  private leap(pos: THREE.Vector3) {
    const to = this.next;
    this.next = null;
    if (!this.grounded || this.sliding) return;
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
    const deep = this.level.terrain.holeDepth(pos.x, pos.z, pos.y);
    this.vy = Math.max(MOVE.jumpSpeed, deep ? Math.sqrt(2 * MOVE.gravity * (deep + 0.45)) : 0);
    this.grounded = false;
  }

  /** Shift was pressed: slide if we just landed, sprint if it was let go only a moment ago, else it only runs. `dir` is the move (or facing) direction. */
  shift(dir: THREE.Vector2, pos: THREE.Vector3) {
    if (this.sliding || this.climbing || this.helpless || this.swimming || !this.standUp(pos)) return;
    if (this.grounded && this.landWindow > 0) this.startSlide(dir);
    else if (!this.grounded) this.slideBuffer = 0.2; // pressed a moment before touching down
    else if (this.tapped > 0 && !this.crouch && this.sprintLeft <= 0 && this.sprintCd <= 0) this.sprintLeft = this.sprint.time;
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

  private startSlide(dir: THREE.Vector2) {
    this.slideFrom = this.vel.length();
    this.gather = 0;
    this.low = 0;
    this.crawl = false;
    this.slideDir.copy(dir).normalize();
    this.slideLeft = MOVE.slideTime;
    this.slideMul = 1;
    this.rams = 0;
    this.ramCd = 0;
    this.landWindow = 0;
    this.slideBuffer = 0;
    this.sprintLeft = 0;
  }

  /**
   * Moves `pos`. `move` is the normalised input direction (or zero), `facing`
   * the direction to slide in when there is no input. Ram hits are reported
   * through `onRam`, which must carve the target before returning so the
   * slide can plough on through the hole.
   */
  update(dt: number, pos: THREE.Vector3, move: THREE.Vector2, facing: THREE.Vector2, onRam: (h: RamHit) => void) {
    const r = PLAYER_RADIUS;
    if (this.down) this.low = this.down.s < 2 ? 2 : this.lowest(pos);
    else if (this.dip || this.swimming) this.low = 0;
    else if (!this.climbing) this.low = Math.max(this.grounded && !this.sliding ? (this.crawl ? 2 : this.crouch ? 1 : 0) : 0, this.lowest(pos));
    if (this.low === 2) this.sprintLeft = 0;
    this.landWindow = Math.max(0, this.landWindow - dt);
    this.slideBuffer = Math.max(0, this.slideBuffer - dt);
    this.ramCd = Math.max(0, this.ramCd - dt);
    this.tapped = this.run ? MOVE.again : Math.max(0, this.tapped - dt);
    this.fell = 0;
    if (this.sprintLeft > 0) {
      this.sprintLeft = Math.max(0, this.sprintLeft - dt);
      if (this.sprintLeft === 0) this.sprintCd = this.sprint.reload;
    } else this.sprintCd = Math.max(0, this.sprintCd - dt);

    if (this.climbing) {
      this.peak = -Infinity;
      return this.climb(dt, pos, move);
    }
    if (this.gather > 0 && (this.gather -= dt) <= 0) this.leap(pos);

    // horizontal velocity
    if (this.down) this.vel.copy(this.down.away).multiplyScalar(dt > 0 ? (this.thrown(this.fall.t + dt) - this.thrown(this.fall.t)) / dt : 0);
    else if (this.dip) {
      const { speed } = this.dipping, { s, dive } = this.dip;
      this.vel.copy(this.dip.dir).multiplyScalar(s < 1 ? speed : (dive ? Math.max(speed, 2.5) : speed * 0.5) * (2 - s) ** 2);
    } else if (this.sliding) {
      this.slideLeft = Math.max(0, this.slideLeft - dt);
      const k = 1 - this.slideLeft / MOVE.slideTime;
      const full = THREE.MathUtils.lerp(MOVE.slideSpeed, MOVE.slideEndSpeed, Math.pow(k, 0.7)) * this.slideMul;
      this.vel.copy(this.slideDir).multiplyScalar(THREE.MathUtils.lerp(Math.min(this.slideFrom, full), full, Math.min(1, k * 5)));
    } else {
      this.push(this.want.copy(move).multiplyScalar(this.pace), dt);
    }
    const { x: vx, y: vz } = this.vel;

    // ram: the slide hits a target in front of us
    if (this.sliding && this.ramCd <= 0 && this.rams < MOVE.maxRams) {
      const ahead = r + 0.15;
      const nx = pos.x + this.slideDir.x * ahead, nz = pos.z + this.slideDir.y * ahead;
      if (this.level.targets.some((t) => t.blocksCircle(nx, nz, r, pos.y + 0.05, pos.y + 1.2))) {
        const dir = new THREE.Vector3(this.slideDir.x, 0, this.slideDir.y);
        onRam({ point: pos.clone().addScaledVector(dir, r + 0.3).setY(pos.y + 0.5), dir });
        this.rams++;
        this.ramCd = 0.09;
        this.slideMul *= 0.6;
      }
    }

    // water slows down, the deeper the more
    const wade = this.swimming ? 1 : 1 - 0.55 * THREE.MathUtils.clamp(((this.level.waterAt(pos)?.top ?? pos.y) - pos.y - 0.1) / (DEEP - 0.1), 0, 1);
    const f = this.level.flow.at(pos.x, pos.z, pos.y + 0.02); // and flowing water carries along
    const push = f && !f.src ? 1.4 * THREE.MathUtils.clamp((f.top - pos.y) / 0.5, 0, 1) : 0;
    // exactly as far as it is meant to be, whatever the frame rate
    const hit = (1 - Math.exp(-MOVE.shoveEnd * dt)) / MOVE.shoveEnd;
    const dx = (vx * wade + (f ? f.dx * push : 0)) * dt + this.shoved.x * hit, dz = (vz * wade + (f ? f.dz * push : 0)) * dt + this.shoved.y * hit;
    this.shoved.multiplyScalar(Math.exp(-MOVE.shoveEnd * dt));
    let stopped = false;
    // in short pieces, so that nobody is fast enough to skip a thin wall
    const parts = Math.max(1, Math.ceil(Math.hypot(dx, dz) / MOVE.stride));
    let goX = dx !== 0, goZ = dz !== 0;
    for (let i = 0; i < parts; i++) {
      if (goX) {
        if (this.free(pos.x + dx / parts, pos.z, pos)) pos.x += dx / parts;
        else {
          goX = false;
          stopped = true;
          this.shoved.x = 0;
          this.vel.x = THREE.MathUtils.clamp(vx, -MOVE.lean, MOVE.lean);
        }
      }
      if (goZ) {
        if (this.free(pos.x, pos.z + dz / parts, pos)) pos.z += dz / parts;
        else {
          goZ = false;
          stopped = true;
          this.shoved.y = 0;
          this.vel.y = THREE.MathUtils.clamp(vz, -MOVE.lean, MOVE.lean);
        }
      }
    }
    // a wall (or a target we can't ram any more) ends the slide
    if (stopped && this.sliding && (this.rams >= MOVE.maxRams || this.ramCd <= 0)) this.slideLeft = 0;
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
        this.landWindow = MOVE.landWindow;
        if (this.slideBuffer > 0) this.startSlide(move.lengthSq() > 0 ? move : facing);
      }
    }
    if (this.down) this.tumble(dt, pos);
    else if (this.dip) this.swim(dt, pos);
  }
}

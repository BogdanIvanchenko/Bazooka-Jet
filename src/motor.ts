import * as THREE from 'three';
import { BODY, CLIMB, DEEP, STEP, type Level } from './level';
import { PLAYER_RADIUS } from './character';
import { climbAt, findClimb, type Climb } from './climb';
import type { ClimbKey } from './config';

export const MOVE = {
  speed: 6, // m/s walking, unless the role says otherwise
  startTime: 0.6, // s from standing to walking speed …
  sprintUp: 0.9, // … and from there to a full sprint: 1.5 s in all
  stopTime: 0.3, // s from walking speed to standing
  airTime: 0.9, // s to gain walking speed in the air: a jump keeps its way
  lean: 1.5, // m/s someone keeps pushing against a wall, to get over it at once when there is room
  gather: 0.08, // s the knees bend before a jump
  stride: 0.3, // m at most between two looks for walls
  jumpSpeed: 8.6, // m/s up: ~1.55 m apex, enough to land on 1.4 m cover
  gravity: 24,
  shoveEnd: 6, // per second, how quickly the push of a shockwave ends
  crouchMul: 0.45, // of the walking speed
  crawlMul: 0.22,
  tall: [BODY, 1.05, 0.55], // m of room a standing, crouching and crawling body needs
  landWindow: 0.35, // s after landing in which Shift slides instead of sprinting
  slideTime: 0.6,
  slideSpeed: 15, // m/s at the start of a slide …
  slideEndSpeed: 5, // … easing down to this
  ramRadius: 0.65, // m of voxels a slide punches out of a target per hit
  maxRams: 3, // hits per slide
  ramDamage: 45, // each
  climbAfter: 0.2, // s of walking straight against something until one climbs it
  climbReach: [0.15, 0.45], // m to it at most: by itself, and with Space
};

export interface RamHit {
  point: THREE.Vector3;
  dir: THREE.Vector3;
}

/**
 * Local player movement: walking, a short sprint, both with inertia, jumping (with landing on cover
 * and targets) and the jump → land → Shift slide that rams targets.
 */
export class Motor {
  /** Walking, metres per second. */
  speed = MOVE.speed;
  /** Of the role: how many times as fast as walking a sprint is, the seconds it lasts, and those until the next one. */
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
  private climbs = { start: 'auto' as ClimbKey, over: 1, up: 1 };
  /** While it shoots, it only climbs with Space: cover is there to stand behind. */
  fights = false;
  private against = 0; // s it has been walking against something; less than 0: a rest after it couldn't climb that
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
    this.gather = this.against = 0;
    this.climbing = null;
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

  /** Another role, or other settings. A sprint or rest that is going on doesn't get longer than the new ones. */
  setRole(speed: number, mul: number, time: number, reload: number, climbs = this.climbs) {
    this.climbs = climbs;
    this.speed = speed;
    this.sprint = { mul, time, reload };
    this.sprintLeft = Math.min(this.sprintLeft, time);
    this.sprintCd = Math.min(this.sprintCd, reload);
  }

  /** A shockwave pushes it this many metres. */
  shove(x: number, z: number) {
    if (this.climbing) return; // it holds on
    this.shoved.x += x * MOVE.shoveEnd;
    this.shoved.y += z * MOVE.shoveEnd;
    this.shoved.clampLength(0, 40);
  }

  /** The knees bend for a jump. */
  get gathering() {
    return this.gather > 0;
  }

  /** Space: climbs what is right there in direction `dir`, else jumps. */
  jump(pos: THREE.Vector3, dir: THREE.Vector2) {
    if (!this.grounded || this.sliding || this.gathering || this.climbing) return;
    const lay = this.low === 2; // then this only gets it up
    if (!this.standUp(pos) || lay || (this.climbs.start !== 'off' && this.grab(pos, dir, MOVE.climbReach[1]))) return;
    this.gather = MOVE.gather;
  }

  /** Begins to climb what is there, if one can. */
  private grab(pos: THREE.Vector3, dir: THREE.Vector2, reach: number): boolean {
    const climb = findClimb(this.level, pos, dir, reach, this.climbs);
    if (!climb) return false;
    this.climbing = { climb, k: 0 };
    this.against = this.gather = this.vy = 0;
    this.shoved.set(0, 0);
    return true;
  }
  private climb(dt: number, pos: THREE.Vector3, move: THREE.Vector2) {
    const c = this.climbing!, { climb } = c;
    c.k = Math.min(1, c.k + dt / climb.time);
    climbAt(climb, c.k, pos);
    this.stepped = this.low = 0;
    this.vel.set(climb.to.x - climb.from.x, climb.to.z - climb.from.z).setLength(this.speed * (climb.over ? 0.6 : 0.2) * Math.min(1, move.length()));
    if (c.k < 1) return;
    this.climbing = null;
    const ground = this.level.groundAt(pos.x, pos.z, PLAYER_RADIUS * 0.6, pos.y + 0.05);
    this.grounded = ground > pos.y - 0.3; // else it is deeper there, or it broke away meanwhile
    if (this.grounded) pos.y = ground;
    if (this.level.blocked(pos.x, pos.z, PLAYER_RADIUS * 0.6, pos.y, BODY)) this.low = 1;
  }

  /** From a hole that was shot into the ground, as high as its rim if need be. */
  private leap(pos: THREE.Vector3) {
    if (!this.grounded || this.sliding) return;
    const deep = this.level.terrain.holeDepth(pos.x, pos.z, pos.y);
    this.vy = Math.max(MOVE.jumpSpeed, deep ? Math.sqrt(2 * MOVE.gravity * (deep + 0.45)) : 0);
    this.grounded = false;
  }

  /** Shift: slide if we just landed, else sprint. `dir` is the move (or facing) direction. */
  shift(dir: THREE.Vector2, pos: THREE.Vector3) {
    if (this.sliding || this.climbing || !this.standUp(pos)) return;
    if (this.grounded && this.landWindow > 0) this.startSlide(dir);
    else if (!this.grounded) this.slideBuffer = 0.2; // pressed a moment before touching down
    else if (!this.crouch && this.sprintLeft <= 0 && this.sprintCd <= 0) this.sprintLeft = this.sprint.time;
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
    const r = PLAYER_RADIUS, x0 = pos.x, z0 = pos.z;
    if (!this.climbing) this.low = Math.max(this.grounded && !this.sliding ? (this.crawl ? 2 : this.crouch ? 1 : 0) : 0, this.lowest(pos));
    if (this.low === 2) this.sprintLeft = 0;
    this.landWindow = Math.max(0, this.landWindow - dt);
    this.slideBuffer = Math.max(0, this.slideBuffer - dt);
    this.ramCd = Math.max(0, this.ramCd - dt);
    if (this.sprintLeft > 0) {
      this.sprintLeft = Math.max(0, this.sprintLeft - dt);
      if (this.sprintLeft === 0) this.sprintCd = this.sprint.reload;
    } else this.sprintCd = Math.max(0, this.sprintCd - dt);

    if (this.climbing) return this.climb(dt, pos, move);
    if (this.gather > 0 && (this.gather -= dt) <= 0) this.leap(pos);

    // horizontal velocity
    if (this.sliding) {
      this.slideLeft = Math.max(0, this.slideLeft - dt);
      const k = 1 - this.slideLeft / MOVE.slideTime;
      const full = THREE.MathUtils.lerp(MOVE.slideSpeed, MOVE.slideEndSpeed, Math.pow(k, 0.7)) * this.slideMul;
      this.vel.copy(this.slideDir).multiplyScalar(THREE.MathUtils.lerp(Math.min(this.slideFrom, full), full, Math.min(1, k * 5)));
    } else {
      const sp = this.speed * (this.low === 2 ? MOVE.crawlMul : this.low ? MOVE.crouchMul : this.sprinting ? this.sprint.mul : 1);
      this.push(this.want.copy(move).multiplyScalar(sp), dt);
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
    const wade = 1 - 0.55 * THREE.MathUtils.clamp(((this.level.waterAt(pos)?.top ?? pos.y) - pos.y - 0.1) / (DEEP - 0.1), 0, 1);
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

    // it gets hardly anywhere: straight against something
    const gets = (pos.x - x0) * move.x + (pos.z - z0) * move.y;
    if (this.climbs.start === 'auto' && !this.fights && stopped && this.grounded && !this.sliding && !this.low && !this.gathering && move.lengthSq() > 0 && gets < 0.25 * this.speed * dt) {
      if ((this.against += dt) > (this.sprinting ? 0 : MOVE.climbAfter)) {
        if (this.grab(pos, move, MOVE.climbReach[0])) return;
        this.against = -0.25;
      }
    } else this.against = this.against > 0 ? 0 : Math.min(0, this.against + dt);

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
      }
    }
    if (!this.grounded) {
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
        if (this.vy < -6) this.vel.multiplyScalar(0.8); // the knees take it up
        this.vy = 0;
        this.grounded = true;
        this.landWindow = MOVE.landWindow;
        if (this.slideBuffer > 0) this.startSlide(move.lengthSq() > 0 ? move : facing);
      }
    }
  }
}

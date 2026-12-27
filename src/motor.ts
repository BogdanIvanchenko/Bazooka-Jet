import * as THREE from 'three';
import { BODY, CLIMB, DEEP, STEP, type Level } from './level';
import { PLAYER_RADIUS } from './character';

export const MOVE = {
  speed: 6, // m/s walking, unless the role says otherwise
  sprintMul: 1.75,
  sprintTime: 2, // s of sprint per Shift press
  sprintCooldown: 3, // s after a sprint ends
  jumpSpeed: 8.6, // m/s up: ~1.55 m apex, enough to land on 1.4 m cover
  gravity: 24,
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
};

export interface RamHit {
  point: THREE.Vector3;
  dir: THREE.Vector3;
}

/**
 * Local player movement: walking, a 2 s sprint, jumping (with landing on cover
 * and targets) and the jump → land → Shift slide that rams targets.
 */
export class Motor {
  /** Walking, metres per second. */
  speed = MOVE.speed;
  vy = 0;
  grounded = true;
  sprintLeft = 0;
  sprintCd = 0;
  slideLeft = 0;
  readonly slideDir = new THREE.Vector2();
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
    const r = PLAYER_RADIUS, { tall, climb } = this;
    // into deep water: only for someone who is in it already
    if (this.level.tooDeep(x, z, r * 0.6, pos.y) && !this.level.tooDeep(pos.x, pos.z, r * 0.6, pos.y)) return false;
    if (!this.level.blocked(x, z, r, pos.y, tall, climb)) return true;
    return this.level.blocked(pos.x, pos.z, r, pos.y, tall, climb) && !this.level.blocked(x, z, r * 0.6, pos.y, tall, climb);
  }

  /** How high a step of the ground may be. In the air it is less, so that jumps don't reach higher. */
  private get climb() {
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

  /** From a hole that was shot into the ground, as high as its rim if need be. */
  jump(pos: THREE.Vector3) {
    if (!this.grounded || this.sliding) return;
    const lay = this.low === 2; // then this only gets it up
    if (!this.standUp(pos) || lay) return;
    const deep = this.level.terrain.holeDepth(pos.x, pos.z, pos.y);
    this.vy = Math.max(MOVE.jumpSpeed, deep ? Math.sqrt(2 * MOVE.gravity * (deep + 0.45)) : 0);
    this.grounded = false;
  }

  /** Shift: slide if we just landed, else sprint. `dir` is the move (or facing) direction. */
  shift(dir: THREE.Vector2, pos: THREE.Vector3) {
    if (this.sliding || !this.standUp(pos)) return;
    if (this.grounded && this.landWindow > 0) this.startSlide(dir);
    else if (!this.grounded) this.slideBuffer = 0.2; // pressed a moment before touching down
    else if (!this.crouch && this.sprintLeft <= 0 && this.sprintCd <= 0) this.sprintLeft = MOVE.sprintTime;
  }

  private startSlide(dir: THREE.Vector2) {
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
    this.low = Math.max(this.grounded && !this.sliding ? (this.crawl ? 2 : this.crouch ? 1 : 0) : 0, this.lowest(pos));
    if (this.low === 2) this.sprintLeft = 0;
    this.landWindow = Math.max(0, this.landWindow - dt);
    this.slideBuffer = Math.max(0, this.slideBuffer - dt);
    this.ramCd = Math.max(0, this.ramCd - dt);
    if (this.sprintLeft > 0) {
      this.sprintLeft = Math.max(0, this.sprintLeft - dt);
      if (this.sprintLeft === 0) this.sprintCd = MOVE.sprintCooldown;
    } else this.sprintCd = Math.max(0, this.sprintCd - dt);

    // horizontal velocity
    let vx = 0, vz = 0;
    if (this.sliding) {
      this.slideLeft = Math.max(0, this.slideLeft - dt);
      const k = 1 - this.slideLeft / MOVE.slideTime;
      const sp = THREE.MathUtils.lerp(MOVE.slideSpeed, MOVE.slideEndSpeed, Math.pow(k, 0.7)) * this.slideMul;
      vx = this.slideDir.x * sp;
      vz = this.slideDir.y * sp;
    } else if (move.lengthSq() > 0) {
      const sp = this.speed * (this.low === 2 ? MOVE.crawlMul : this.low ? MOVE.crouchMul : this.sprinting ? MOVE.sprintMul : 1);
      vx = move.x * sp;
      vz = move.y * sp;
    }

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
    const dx = (vx * wade + (f ? f.dx * push : 0)) * dt, dz = (vz * wade + (f ? f.dz * push : 0)) * dt;
    let stopped = false;
    if (dx) {
      if (this.free(pos.x + dx, pos.z, pos)) pos.x += dx;
      else stopped = true;
    }
    if (dz) {
      if (this.free(pos.x, pos.z + dz, pos)) pos.z += dz;
      else stopped = true;
    }
    // a wall (or a target we can't ram any more) ends the slide
    if (stopped && this.sliding && (this.rams >= MOVE.maxRams || this.ramCd <= 0)) this.slideLeft = 0;
    const lim = this.level.arena - 0.5;
    pos.x = THREE.MathUtils.clamp(pos.x, -lim, lim);
    pos.z = THREE.MathUtils.clamp(pos.z, -lim, lim);

    // vertical: gravity, landing on floor / cover / targets, walking off edges
    const ground = this.level.groundAt(pos.x, pos.z, r * 0.6, pos.y, this.climb);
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
        this.vy = 0;
        this.grounded = true;
        this.landWindow = MOVE.landWindow;
        if (this.slideBuffer > 0) this.startSlide(move.lengthSq() > 0 ? move : facing);
      }
    }
  }
}

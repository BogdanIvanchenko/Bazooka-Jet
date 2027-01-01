import * as THREE from 'three';
import { Character } from './character';
import { CONFIG } from './config';
import { Harm } from './harm';
import type { Level } from './level';
import { ENEMY_ARMS, type EnemyDef } from './leveldata';
import { Motor, MOVE } from './motor';
import type { Vec3 } from './net';
import { Ragdoll } from './ragdoll';
import { GUNS, Gun, type GunSpec } from './weapons';
import { Search, Ways } from './ways';

/** A player, as the enemies see one. `out`: lies there without health. */
export interface Person { at: THREE.Vector3; low: number; out: boolean }
/** What the game does for them. */
export interface EnemyHost {
  scene: THREE.Scene;
  level: Level;
  people(): Person[];
  /** This computer moves them; the others only show what it tells. */
  leads(): boolean;
  send(m: object): void;
  /** Lets see and hear a shot. */
  shot(f: Foe, from: THREE.Vector3, to: THREE.Vector3): void;
  /** The fires around take its health. If it stands in one: how much that hurts, HP per second. */
  heat(pos: THREE.Vector3, tall: number, harm: Harm, dt: number): number | null;
  /** It has moved in this frame: steps, drops, flames. */
  moved(f: Foe, dt: number): void;
  slope(ch: Character): number;
  fresh(ch: Character, v: THREE.Vector2): void;
}

/** How each weapon is used: metres they like to keep, shots in one go, seconds between. */
const HABITS: Record<EnemyDef['weapon'], { far: number; burst: [number, number]; rest: [number, number] }> = {
  rifle: { far: 14, burst: [3, 7], rest: [0.5, 1.2] }, pistol: { far: 9, burst: [1, 3], rest: [0.4, 0.9] }, pkm: { far: 18, burst: [7, 14], rest: [0.8, 1.6] },
  ak74m: { far: 15, burst: [2, 5], rest: [0.5, 1.2] }, ar15: { far: 16, burst: [2, 5], rest: [0.5, 1.1] }, aug: { far: 17, burst: [2, 5], rest: [0.5, 1.1] }, spas: { far: 6, burst: [1, 1], rest: [0.6, 1.1] },
};
const THINK = 0.15; // s between two looks around
const VIEW = { calm: 1.05, alert: 1.8, feel: 2.2 }; // radians to each side, and metres in which it notices everyone
const LOST = 2.5; // s without seeing anyone until it goes to look
const CALL = 14; // m others hear it when it finds someone
const EYES = [1.6, 1.05, 0.35];
const SEND = 0.1; // s
const rnd = (a: number, b: number) => a + Math.random() * (b - a);
const flat = (a: THREE.Vector3, b: THREE.Vector3) => Math.hypot(a.x - b.x, a.z - b.z);
const turnOf = (from: THREE.Vector3, to: THREE.Vector3) => Math.atan2(to.x - from.x, to.z - from.z);
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/** Where a ray goes into a body that reaches from its feet to its head, however it stands or lies. */
export function bodyHit(o: THREE.Vector3, d: THREE.Vector3, max: number, feet: THREE.Vector3, head: THREE.Vector3, more = 0): { t: number; head: boolean } | null {
  // far off the line: the usual case
  const mx = (feet.x + head.x) / 2 - o.x, my = (feet.y + head.y) / 2 - o.y, mz = (feet.z + head.z) / 2 - o.z, k = mx * d.x + my * d.y + mz * d.z;
  if (k < -1.3 || k > max + 1.3 || mx * mx + my * my + mz * mz - k * k > (1.4 + more) ** 2) return null;
  const ray = new THREE.Ray(o, d), on = new THREE.Vector3();
  const through = (a: THREE.Vector3, b: THREE.Vector3, r: number) => {
    const d2 = ray.distanceSqToSegment(a, b, on), t = on.sub(o).dot(d);
    return d2 < r * r && t > -r ? Math.max(0, t - Math.sqrt(r * r - d2)) : Infinity;
  };
  const low = feet.clone(), neck = head.clone();
  low.y += Math.min(0.25, Math.max(0.1, (head.y - feet.y) * 0.3));
  neck.addScaledVector(head.clone().sub(low).normalize(), -0.2);
  const body = through(low, neck, 0.25 + more), top = through(head, head, 0.17 + more), t = Math.min(body, top);
  return t <= max ? { t, head: top <= body } : null;
}

/** How hard a hit of so many HP pushes a body, m/s. */
export const force = (points: number) => (THREE.MathUtils.clamp(0.8 + points / 14, 1, 5) * CONFIG.effects.ragdoll.power) / 100;

/** A body that falls on another computer: here one falls likewise. `s` tells how far that is. */
export function copied(was: { doll: Ragdoll; s: number } | null, s: number, level: Level, v: THREE.Vector2, ch: Character, dead: boolean): { doll: Ragdoll; s: number } {
  let doll = was && (was.s < 2 || s >= 2) ? was.doll : null;
  if (!doll) {
    doll = new Ragdoll(level, new THREE.Vector3(v.x, 0, v.y));
    const { blown } = ch;
    if (blown && performance.now() - blown.when < 1000) doll.blast(blown.at, blown.v);
    else doll.buckle(new THREE.Vector3(v.x, 0, v.y).clampLength(0, 1), 1.5);
    ch.blown = null;
  }
  doll.dropped = dead;
  return { doll, s };
}

export class Foe {
  readonly motor: Motor;
  readonly harm = new Harm(() => CONFIG.enemies.body.hp);
  readonly gun: Gun;
  readonly spec: GunSpec;
  readonly head = new THREE.Vector3();
  readonly name = 'Enemy';
  /** Its speed over the ground. */
  readonly v = new THREE.Vector2();
  state: 'calm' | 'fight' | 'search' = 'calm';
  gone = false; // its body has disappeared
  moving = false;
  low = 0;
  private deadFor = 0;
  private readonly home: THREE.Vector3;
  private wait = rnd(0, THINK);
  private notice = 0; // 1: it has found someone
  private sees: Person | null = null;
  private unseen = 0; // s since it saw anyone
  private readonly last = new THREE.Vector3(); // where that was
  private readonly aim = new THREE.Vector3(); // follows whom it shoots at, a little late
  private look: number; // where it turns
  private burst = 0;
  private rest = 0;
  private plan = 0; // s until it does something else in a fight
  private side = 0; // it steps aside: −1, 1, or stands
  private ducks = false;
  private idle = rnd(1, 4); // s until it walks on, or looks elsewhere
  private readonly post = new THREE.Vector3(); // it walks there on patrol
  // the way there
  private route: THREE.Vector3[] = [];
  private readonly routeTo = new THREE.Vector3(NaN, 0, 0);
  private search: Search | null = null;
  private saved = 0; // s it has not moved yet
  private stale = 0;
  private stuck = 0;
  private tries = 0;
  private readonly was = new THREE.Vector3();
  /** What the leading computer said last. */
  told: number[] | null = null;
  private copy: { doll: Ragdoll; s: number } | null = null;

  constructor(readonly id: number, readonly def: EnemyDef, readonly ch: Character, private readonly all: Enemies) {
    const { slot } = ENEMY_ARMS[def.weapon];
    this.spec = GUNS[slot];
    this.gun = new Gun(this.spec);
    this.motor = new Motor(all.host.level);
    ch.setWeapon(slot);
    this.home = all.host.level.standAt(def);
    this.look = 0;
    this.stand();
  }

  /** As at the beginning. */
  stand() {
    this.ch.root.position.copy(this.home);
    this.ch.yaw = this.look = THREE.MathUtils.degToRad(this.def.turn);
    this.ch.target = this.ch.reload = null;
    this.ch.raise = 0;
    this.motor.reset();
    this.harm.heal();
    this.gun.refill();
    this.state = 'calm';
    this.notice = this.deadFor = this.unseen = this.tries = this.stuck = 0;
    this.sees = this.search = this.told = this.copy = null;
    this.route = [];
    this.post.copy(this.home);
    this.gone = this.ducks = false;
    this.head.copy(this.home).y += 1.65;
  }

  get at() {
    return this.ch.root.position;
  }
  get alive() {
    return this.harm.dead === null;
  }
  get integrity() {
    return this.harm.health;
  }
  /** For its health bar: the top of its head. */
  get box() {
    return { min: this.at, max: this.head.clone().setY(this.head.y + 0.05) };
  }
  get center() {
    return this.at.clone().setY(this.at.y + 0.9);
  }
  private get eye() {
    return this.at.clone().setY(this.at.y + EYES[this.motor.low]);
  }

  /** It was hit, from the side that `way` points away from. */
  hurt(points: number, way: THREE.Vector2, burns = 0) {
    if (!this.alive) return void this.shows?.push(this.at.clone().setY(this.at.y + 0.2), new THREE.Vector3(way.x, 0, way.y), force(points)); // a blow of another player
    this.harm.hurt(points);
    if (burns && this.alive) this.harm.burning = Math.max(this.harm.burning, burns);
    if (!this.alive) return this.fall(way);
    if (way.lengthSq() > 0) this.ch.stagger(way.x, way.y, Math.min(0.25, points / 200));
    if (this.state === 'fight') return;
    // it knows where that came from
    const who = this.all.host.people().filter((p) => !p.out).map((p) => ({ p, k: flat(p.at, this.at) * (1.5 - Math.cos(turnOf(this.at, p.at) - Math.atan2(-way.x, -way.y))) })).sort((a, b) => a.k - b.k)[0];
    if (who) this.go(who.p.at);
    this.notice = 0.9;
  }
  private fall(way: THREE.Vector2) {
    this.motor.collapse(way.lengthSq() > 0 ? way : new THREE.Vector2(-Math.sin(this.ch.yaw), -Math.cos(this.ch.yaw)).multiplyScalar(Math.random() < 0.5 ? 0.4 : -0.4));
    this.deadFor = 0;
    this.ch.target = this.ch.reload = null;
  }

  /** It heard or was told something: it goes there to look. */
  go(at: THREE.Vector3) {
    if (!this.alive || this.state === 'fight') return;
    this.state = 'search';
    this.last.copy(at);
    this.unseen = 0;
    this.idle = rnd(3, 6);
    this.look = turnOf(this.at, at);
  }

  /** Its body, while it has no strength: worked out here, or only shown. */
  get shows(): Ragdoll | null {
    return this.motor.limp ?? this.copy?.doll ?? null;
  }

  private clear(from: THREE.Vector3, to: THREE.Vector3): boolean {
    const { level } = this.all.host, way = to.clone().sub(from), far = way.length();
    if (far < 0.1) return true;
    way.divideScalar(far);
    return level.raycastStatic(from, way, far) > far - 0.15 && !level.targets.some((t) => t.alive && (t.raycast(from, way, far)?.t ?? Infinity) < far - 0.15);
  }

  /** Looks around. */
  private watch() {
    const { sight, react } = CONFIG.enemies.fight, { eye } = this, wide = this.state === 'calm' ? VIEW.calm : VIEW.alert;
    let best: Person | null = null, near = sight;
    for (const p of this.all.host.people()) {
      const far = p.at.distanceTo(this.at);
      if (p.out || far > near || (far > VIEW.feel && Math.abs(wrap(turnOf(this.at, p.at) - this.ch.yaw)) > wide)) continue;
      const up = MOVE.tall[p.low];
      if (![0.92, 0.55].some((k) => this.clear(eye, p.at.clone().setY(p.at.y + up * k)))) continue;
      [best, near] = [p, far];
    }
    this.sees = best;
    if (!best) {
      this.notice = Math.max(0, this.notice - 0.3 * THINK);
      return;
    }
    this.unseen = 0;
    this.last.copy(best.at);
    if (this.state === 'fight') return;
    this.notice += THINK / Math.max(0.01, react * (1 + (2 * near) / sight) * (1 + 0.5 * best.low) * (this.state === 'search' ? 0.5 : 1));
    if (this.notice > 0.3) this.look = turnOf(this.at, best.at);
    if (this.notice < 1) return;
    this.state = 'fight';
    this.aim.copy(best.at).add(new THREE.Vector3(rnd(-1.5, 1.5), rnd(0.3, 2), rnd(-1.5, 1.5)));
    this.rest = rnd(0.1, 0.4);
    this.plan = 0;
    for (const f of this.all.foes) if (f !== this && flat(f.at, this.at) < CALL) f.go(best.at);
  }

  /** The direction to walk to get to `to`; zero when it is there, or as near as it gets. */
  private walk(to: THREE.Vector3, dt: number, near = 0.6): THREE.Vector2 {
    const { ways } = this.all, still = new THREE.Vector2(), { at } = this;
    if (flat(at, to) < near && Math.abs(at.y - to.y) < 2) return still;
    this.stale -= dt;
    if (!(this.routeTo.distanceTo(to) < 1.5) || (this.stale <= 0 && !this.search && this.route.length)) {
      this.routeTo.copy(to);
      if (this.search) this.search.dropped = true;
      this.stale = rnd(2, 3);
      if (ways.line(at, to)) {
        this.route = [to.clone()];
        this.search = null;
      } else this.search = this.all.seek(at, to);
    }
    if (this.search?.route) {
      this.route = this.search.route;
      this.search = null;
    }
    while (this.route.length && flat(at, this.route[0]) < 0.4) this.route.shift();
    if (!this.route.length) return still;
    // straight on where nothing is in the way
    if (this.route.length > 1 && Math.random() < dt * 8) {
      const k = Math.min(this.route.length - 1, Math.floor(rnd(1, 9)));
      if (ways.line(at, this.route[k])) this.route.splice(0, k);
    }
    const next = this.route[0], way = new THREE.Vector2(next.x - at.x, next.z - at.z).normalize();
    // held up by something: over it, or another way
    this.stuck += dt;
    if (this.stuck > 0.7) {
      if (flat(at, this.was) < 0.25) {
        if (this.tries++ % 2) this.routeTo.x = NaN;
        else if (!this.motor.climbing) this.motor.jump(at, way);
      } else this.tries = 0;
      this.stuck = 0;
      this.was.copy(at);
    }
    return way;
  }

  /** Decides what to do in this frame. Returns where it walks. */
  private act(dt: number): THREE.Vector2 {
    const { at, motor, sees } = this, habit = HABITS[this.def.weapon], still = new THREE.Vector2();
    this.unseen += dt;
    motor.run = this.state !== 'calm';
    motor.crouch = false;
    if (this.state === 'calm') {
      if (this.notice > 0.3) return still;
      const move = this.walk(this.post, dt);
      if (move.lengthSq()) {
        this.look = Math.atan2(move.x, move.y);
        return move;
      }
      if ((this.idle -= dt) > 0) return still;
      this.idle = rnd(2.5, 6);
      if (this.def.walks > 0) {
        const a = rnd(0, 2 * Math.PI), r = this.def.walks * Math.sqrt(Math.random()), x = this.home.x + Math.sin(a) * r, z = this.home.z + Math.cos(a) * r, { level } = this.all.host;
        const m = level.arena - 1, to = level.standAt({ x: THREE.MathUtils.clamp(x, -m, m), z: THREE.MathUtils.clamp(z, -m, m), y: this.home.y });
        if (Math.abs(to.y - this.home.y) < 3) this.post.copy(to);
      } else this.look = THREE.MathUtils.degToRad(this.def.turn) + rnd(-0.6, 0.6);
      return still;
    }
    if (this.state === 'search') {
      if (this.unseen > 25) return this.calm();
      const move = this.notice > 0.5 && sees ? still : this.walk(this.last, dt, 1.5);
      if (move.lengthSq()) {
        this.look = Math.atan2(move.x, move.y);
        return move;
      }
      if (this.search) return still;
      if ((this.idle -= dt) < 0) return this.calm();
      if (!sees && Math.random() < dt * 0.8) this.look += rnd(-1.8, 1.8);
      return still;
    }
    // a fight
    if (!sees && this.unseen > LOST) {
      this.state = 'search';
      this.notice = 0.5;
      this.idle = rnd(3, 6);
      return still;
    }
    const who = sees ? sees.at : this.last, far = flat(at, who);
    this.look = turnOf(at, sees ? this.aim : who);
    if (!sees) return this.unseen < 0.6 ? still : this.walk(who, dt, 1.5);
    if (far > Math.min(habit.far * 1.4, this.spec.range * 0.9)) return this.walk(who, dt);
    if ((this.plan -= dt) <= 0) {
      this.plan = rnd(1.1, 2.6);
      const k = Math.random();
      this.side = k < 0.55 ? (k < 0.275 ? -1 : 1) : 0;
      this.ducks = k > 0.8 && this.clear(at.clone().setY(at.y + 0.95), who.clone().setY(who.y + MOVE.tall[sees.low] * 0.7));
    }
    motor.crouch = this.ducks && !this.side;
    motor.run = this.gun.reloading || far < habit.far * 0.3;
    const away = new THREE.Vector2(at.x - who.x, at.z - who.z).normalize(), move = new THREE.Vector2(-away.y, away.x).multiplyScalar(this.side);
    if (far < habit.far * 0.3) move.add(away);
    if (!move.lengthSq()) return still;
    move.normalize();
    // not into a wall, a fire or a hole
    if (this.all.ways.step(at.x, at.z, at.y, at.x + move.x * 0.5, at.z + move.y * 0.5) === null) {
      this.side = -this.side;
      return still;
    }
    return move;
  }
  private calm(): THREE.Vector2 {
    this.state = 'calm';
    this.notice = 0;
    this.post.copy(this.home);
    this.idle = rnd(1, 3);
    return new THREE.Vector2();
  }

  /** Its weapon, while it sees someone. `turned`: it points there. */
  private fight(dt: number, turned: boolean) {
    const { gun, ch, sees, spec } = this, habit = HABITS[this.def.weapon], fights = this.state === 'fight';
    if (sees) {
      const to = sees.at.clone().setY(sees.at.y + MOVE.tall[sees.low] * 0.68);
      this.aim.lerp(to, 1 - Math.exp(-6 * dt));
    }
    ch.target = fights ? this.aim : null;
    ch.reload = gun.reloading && !this.motor.helpless ? 1 - gun.reloadLeft / spec.reloadTime : null;
    this.rest -= dt;
    if (!fights && !gun.reloading && gun.ammo < spec.magazine / 2) gun.reload();
    const far = sees ? this.aim.distanceTo(this.at) : Infinity, can = fights && !!sees && turned && this.rest <= 0 && ch.ready && far < spec.range && !this.motor.climbing && !this.motor.ladder && !this.motor.swimming;
    const n = gun.update(this.motor.helpless ? 0 : dt, can);
    for (let i = 0; i < n; i++) {
      if (this.burst <= 0) this.burst = Math.round(rnd(...habit.burst));
      const from = ch.muzzle(new THREE.Vector3()), dir = this.aim.clone().sub(from), long = dir.length();
      if (long < 0.6) dir.set(Math.sin(ch.yaw), 0, Math.cos(ch.yaw));
      dir.normalize();
      const off = THREE.MathUtils.degToRad(Math.max(spec.pellets ? 0 : spec.spreadDeg, (100 - CONFIG.enemies.fight.accuracy) / 10) * (this.moving ? 1.3 : 1) * (this.motor.low ? 0.75 : 1));
      dir.applyAxisAngle(THREE.Object3D.DEFAULT_UP, rnd(-off, off));
      dir.y += rnd(-off, off);
      const to = from.clone().addScaledVector(dir.normalize(), spec.range);
      this.all.host.shot(this, from, to);
      const r3 = (p: THREE.Vector3) => p.toArray().map((v) => +v.toFixed(2)) as Vec3;
      this.all.host.send({ t: 'foeshot', f: this.id, o: r3(from), e: r3(to) });
      if (--this.burst > 0) continue;
      this.rest = rnd(...habit.rest);
      this.all.noise(this.at, 1, this.last); // the others come to help
    }
  }

  /** One frame, on the computer that moves it. */
  lead(dt: number) {
    // on guard far away, a few times a second are enough
    this.saved += dt;
    if (this.alive && !this.ch.root.visible && this.state === 'calm' && this.saved < 0.045) return;
    dt = Math.min(this.saved, 0.1);
    this.saved = 0;
    const { ch, motor, harm, at } = this, { host } = this.all, { walk, speed } = CONFIG.enemies.body;
    if (!this.alive) {
      this.deadFor += dt;
      if (!motor.down) this.fall(new THREE.Vector2());
      const { time } = CONFIG.enemies.back;
      if (time > 0 && this.deadFor >= time && !host.people().some((p) => !p.out && p.at.distanceTo(this.home) < 6)) return this.stand();
      if (this.gone || (this.gone = CONFIG.effects.ragdoll.stay > 0 && this.deadFor > CONFIG.effects.ragdoll.stay)) return;
    }
    motor.setRole(Math.min(walk, speed), speed, 1, 1, 1, { start: 'key', over: 1, up: 1 }, 0, MOVE.jump, 0);
    let move = new THREE.Vector2();
    if (this.alive && !motor.helpless) {
      if ((this.wait -= dt) <= 0) {
        this.wait += THINK;
        this.watch();
      }
      move = this.act(dt);
      // room for each other
      for (const f of this.all.foes) {
        const far = f !== this && f.alive ? flat(f.at, at) : 9;
        if (far < 0.9 && far > 0.01) move.add(new THREE.Vector2(at.x - f.at.x, at.z - f.at.z).multiplyScalar((0.9 - far) / far));
      }
      move.clampLength(0, 1);
      if (move.length() < 0.1) move.set(0, 0);
    }
    if (!motor.climbing && !motor.ladder) host.level.ride(at, motor.grounded, MOVE.tall[motor.low]);
    motor.update(dt, at, move);
    if (this.alive) {
      const w = host.level.waterAt(at), deep = w ? w.top - at.y : 0;
      if (motor.fell) harm.fell(motor.fell, deep);
      const heat = deep > 0.4 ? null : host.heat(at, MOVE.tall[motor.low], harm, dt);
      harm.update(dt, heat !== null, deep > 0.4, heat ?? 0);
      if (!this.alive) this.fall(motor.vel.clone());
    }
    this.v.copy(motor.vel);
    ch.stepOffset -= motor.stepped;
    const { down } = motor, up = motor.climbing;
    this.low = down ? 0 : motor.low;
    this.moving = !motor.helpless && (move.lengthSq() > 0 || motor.vel.length() > 0.3);
    const turning = ch.turnTo(down ? Math.atan2(down.away.x, down.away.y) + (down.front ? 0 : Math.PI) : up ? Math.atan2(up.climb.to.x - up.climb.from.x, up.climb.to.z - up.climb.from.z) : this.look, dt);
    if (this.alive) this.fight(dt, turning < 0.35);
    ch.animate(dt, { climbing: up, down, swim: motor.swimming, moving: this.moving, air: !motor.grounded, sprint: false, fire: this.state === 'fight', low: this.low, slope: this.low === 2 ? host.slope(ch) : 0 });
    ch.headAt(this.head);
  }

  /** For the others. */
  tell(): number[] {
    const { at, ch, motor: { down, grounded } } = this, r = (v: number, k = 100) => Math.round(v * k) / k;
    const flags = Number(this.moving) | (this.low << 1) | (Number(!grounded) << 3) | (Number(this.harm.alight) << 4) | (Number(this.gone) << 5) | (Number(this.state === 'fight') << 6);
    return [this.id, r(at.x), r(at.y), r(at.z), r(ch.yaw), r(this.harm.health, 1000), flags, r(ch.raise), ch.reload === null ? -1 : r(ch.reload), ...(down ? [Number(down.front), down.sit, r(down.s)] : [])];
  }

  /** One frame, where it is only shown. */
  follow(dt: number) {
    const { told, ch, at } = this;
    if (!told) return void ch.animate(dt, { moving: false, air: false, sprint: false, low: 0, slope: 0 });
    const [, x, y, z, yaw, health, flags, raise, reload, front, sit, s] = told, k = 1 - Math.exp(-12 * dt), far = Math.hypot(x - at.x, z - at.z) > 4;
    this.harm.health = health;
    this.harm.dead = health > 0 ? null : 1;
    this.harm.burning = flags & 16 ? 1 : 0;
    this.gone = !!(flags & 32);
    this.moving = !!(flags & 1);
    this.low = (flags >> 1) & 3;
    this.state = flags & 64 ? 'fight' : 'calm';
    if (dt) this.v.set(((x - at.x) * k) / dt, ((z - at.z) * k) / dt).clampLength(0, 12);
    if (far) at.set(x, y, z);
    else at.lerp(new THREE.Vector3(x, y, z), k);
    ch.yaw += wrap(yaw - ch.yaw) * k;
    ch.target = null;
    ch.raise += (raise - ch.raise) * k;
    ch.reload = reload < 0 ? null : Math.max(reload, Math.min(0.999, (ch.reload ?? 0) + dt / this.spec.reloadTime));
    if (told.length > 9 && s < 2) told[11] = Math.min(s + dt * 1.2, s < 1 ? 1 : 1.9);
    this.copy = told.length > 9 ? copied(this.copy, told[11], this.all.host.level, this.v, ch, !this.alive) : null;
    if (this.copy && told[11] < 2) {
      this.copy.doll.step(dt);
      this.copy.doll.drawTo(x, y, z, dt);
    }
    ch.animate(dt, { down: this.copy ? { front: !!front, sit, s: told[11], doll: this.copy.doll } : null, moving: this.moving, air: !!(flags & 8), sprint: false, fire: this.state === 'fight', low: this.low, slope: this.low === 2 ? this.all.host.slope(ch) : 0 });
    ch.headAt(this.head);
  }
}

/** All enemies of a level. */
export class Enemies {
  foes: Foe[] = [];
  readonly ways: Ways;
  private readonly spare: Character[] = [];
  private seeking: Search[] = [];
  private timer = 0;

  constructor(readonly host: EnemyHost, danger: (p: THREE.Vector3) => boolean) {
    this.ways = new Ways(host.level, danger);
  }

  get left() {
    return this.foes.reduce((n, f) => n + Number(f.alive), 0);
  }

  /** Puts those of the level where they begin. */
  load(defs: EnemyDef[]) {
    this.clear();
    this.foes = defs.map((d, i) => {
      const ch = this.spare.pop() ?? new Character(0xffffff, true), f = new Foe(i, d, ch, this);
      this.host.fresh(ch, f.v);
      this.host.scene.add(ch.root);
      ch.root.visible = true;
      return f;
    });
  }
  clear() {
    for (const f of this.foes) {
      this.host.scene.remove(f.ch.root);
      this.spare.push(f.ch);
    }
    this.foes = [];
    this.seeking = [];
  }

  /** Looks for a way, as soon as there is time for it. */
  seek(from: THREE.Vector3, to: THREE.Vector3): Search {
    const s = new Search(this.ways, from, to);
    this.seeking.push(s);
    return s;
  }

  /** The first living one that a ray meets, with `dead` also one that lies there. `more`: they are that much bigger, metres. */
  raycast(o: THREE.Vector3, d: THREE.Vector3, max: number, more = 0, dead = false): { foe: Foe; t: number; head: boolean } | null {
    let best: { foe: Foe; t: number; head: boolean } | null = null, near = max;
    for (const foe of this.foes) {
      const h = foe.alive ? bodyHit(o, d, near, foe.at, foe.head, more) : null;
      if (h) [best, near] = [{ foe, ...h }, h.t];
      const t = dead && !foe.alive && !foe.gone ? foe.shows?.hit(o, d, near) ?? Infinity : Infinity;
      if (t < near) [best, near] = [{ foe, t, head: false }, t];
    }
    return best;
  }

  /** This player hit one: the computer that moves them works out what comes of it. */
  hurt(f: Foe, points: number, way: THREE.Vector3 | THREE.Vector2, burns = 0) {
    if (!f.alive || points <= 0) return;
    const w = new THREE.Vector2(way.x, way instanceof THREE.Vector3 ? way.z : way.y);
    if (w.lengthSq() > 0) w.normalize();
    if (this.host.leads()) return f.hurt(points, w, burns);
    this.host.send({ t: 'foehurt', f: f.id, d: +points.toFixed(2), w: [+w.x.toFixed(2), +w.y.toFixed(2)], ...(burns && { b: burns }) });
  }
  /** Something bursts at `c`: `damage` tells how much it is that far away. */
  blast(c: THREE.Vector3, r: number, damage: (d: number) => number, burns = 0): boolean {
    let any = false;
    for (const f of this.foes) {
      const y = THREE.MathUtils.clamp(c.y, f.at.y, Math.max(f.at.y, f.head.y)), way = new THREE.Vector3(f.at.x - c.x, 0, f.at.z - c.z), far = Math.hypot(Math.max(0, way.length() - 0.25), y - c.y);
      if (!f.alive || far >= r) continue;
      any = true;
      this.hurt(f, damage(far), way, burns);
    }
    return any;
  }

  /** A shot or an explosion that they may hear: then they go to look at `to`. `loud`: 1 is a rifle. */
  noise(at: THREE.Vector3, loud = 1, to = at) {
    if (this.host.leads()) for (const f of this.foes) if (f.at.distanceTo(at) < CONFIG.enemies.fight.hears * loud) f.go(to);
  }

  /** `reach`: further away from `eye` nothing is seen of them. */
  update(dt: number, eye: THREE.Vector3, reach: number) {
    if (!this.foes.length) return;
    const leads = this.host.leads();
    if (leads) {
      this.seeking = this.seeking.filter((s) => !s.dropped);
      const until = performance.now() + (this.seeking.length > 4 ? 1.6 : 0.8);
      while (this.seeking.length && this.seeking[0].run(until)) this.seeking.shift();
    }
    for (const f of this.foes) {
      if (leads) f.lead(dt);
      else f.follow(dt);
      f.ch.root.visible = !f.gone && f.at.distanceTo(eye) < reach;
      if (!f.gone) this.host.moved(f, dt);
    }
    if (!leads || (this.timer += dt) < SEND) return;
    this.timer = 0;
    this.host.send({ t: 'foes', s: this.foes.map((f) => f.tell()) });
  }
}

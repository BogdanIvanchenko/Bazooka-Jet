import * as THREE from 'three';
import { ARM_WAY, HAND_L, LENGTH, REST, type BoneName, type P3 } from './body';
import type { Level } from './level';

/**
 * A body without strength: its joints fall, hit the ground, walls and objects, and pull each other along. The joints are points that
 * remember where they were (Verlet), the bones keep them apart, and knees, elbows, hips and back bend only as far as they can.
 * Each computer works that out by itself; whoever only shows somebody else's body draws it gently to where that one's computer says it is.
 */
const STEP = 1 / 120; // s
const MOST = 5; // steps in one frame
const ROUNDS = 6;
export const FALL = 20; // m/s²: a little less than in a jump, so that one sees it
const TOP = 18; // m/s
const RUB = 0.65; // friction on the ground
const CALM = 0.16; // m/s: slower than that for a while, it lies still
const RISE = 0.05; // m that one step lifts something out of the ground at most

/** The joints. The last two are the weapon: where the right hand holds it, and its front. */
const J = ['head', 'shL', 'shR', 'waist', 'hipL', 'hipR', 'elL', 'elR', 'wrL', 'wrR', 'knL', 'knR', 'anL', 'anR', 'toL', 'toR', 'grip', 'front'] as const;
type Joint = (typeof J)[number];
const N = J.length, id = Object.fromEntries(J.map((n, i) => [n, i])) as Record<Joint, number>;
const TOE: P3 = [0.008, -0.04, 0.15]; // from the ankle
const HEAD: P3 = [0, 0.14, 0]; // from its bone
const WAIST = 0.07; // above the bone of the chest
const MASS: Record<Joint, number> = { head: 2, shL: 2.4, shR: 2.4, waist: 2.6, hipL: 2.6, hipR: 2.6, elL: 0.8, elR: 0.8, wrL: 0.5, wrR: 0.5, knL: 1.4, knR: 1.4, anL: 0.8, anR: 0.8, toL: 0.3, toR: 0.3, grip: 0.5, front: 0.3 };
const SIZE: Record<Joint, number> = { head: 0.1, shL: 0.085, shR: 0.085, waist: 0.12, hipL: 0.1, hipR: 0.1, elL: 0.05, elR: 0.05, wrL: 0.04, wrR: 0.04, knL: 0.065, knR: 0.065, anL: 0.055, anR: 0.055, toL: 0.035, toR: 0.035, grip: 0.05, front: 0.04 };
const inv = J.map((n) => 1 / MASS[n]), size = J.map((n) => SIZE[n]), TRUNK = [id.shL, id.shR, id.waist, id.hipL, id.hipR], BODY_N = N - 2;

const add = (a: readonly number[], b: readonly number[]): P3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
/** Where they are in a body that stands. */
const AT: Record<Exclude<Joint, 'grip' | 'front'>, P3> = {
  head: add(REST.head, HEAD), shL: [...REST.armL], shR: [...REST.armR], waist: add(REST.chest, [0, WAIST, 0]), hipL: [...REST.thighL], hipR: [...REST.thighR], elL: [...REST.foreL], elR: [...REST.foreR],
  wrL: HAND_L, wrR: [-HAND_L[0], HAND_L[1], HAND_L[2]], knL: [...REST.shinL], knR: [...REST.shinR], anL: [...REST.footL], anR: [...REST.footR], toL: add(REST.footL, TOE), toR: add(REST.footR, [-TOE[0], TOE[1], TOE[2]]),
};
const apart = (a: keyof typeof AT, b: keyof typeof AT) => Math.hypot(AT[a][0] - AT[b][0], AT[a][1] - AT[b][1], AT[a][2] - AT[b][2]);
/** Bones, and other places that keep their distance. */
const STICKS: [number, number, number][] = ([['shL', 'shR'], ['shL', 'waist'], ['shR', 'waist'], ['hipL', 'hipR'], ['hipL', 'waist'], ['hipR', 'waist'], ['head', 'shL'], ['head', 'shR'],
  ['shL', 'elL'], ['elL', 'wrL'], ['shR', 'elR'], ['elR', 'wrR'], ['hipL', 'knL'], ['knL', 'anL'], ['hipR', 'knR'], ['knR', 'anR'], ['anL', 'toL'], ['anR', 'toR']] as [keyof typeof AT, keyof typeof AT][]).map(([a, b]) => [id[a], id[b], apart(a, b)]);
/** How close two places may get, and how far apart: the back bends and turns only a little, and no limb goes through another or through the trunk. */
const LIMITS: [number, number, number, number][] = ([
  ['shL', 'hipL', 0.33, apart('shL', 'hipL') + 0.015], ['shR', 'hipR', 0.33, apart('shR', 'hipR') + 0.015], ['shL', 'hipR', 0.4, apart('shL', 'hipR') + 0.03], ['shR', 'hipL', 0.4, apart('shR', 'hipL') + 0.03],
  ['head', 'waist', 0.5, apart('head', 'waist') + 0.01], ['shL', 'wrL', 0.2, 9], ['shR', 'wrR', 0.2, 9], ['elL', 'waist', 0.19, 9], ['elR', 'waist', 0.19, 9], ['wrL', 'waist', 0.17, 9], ['wrR', 'waist', 0.17, 9],
  ['wrL', 'hipR', 0.14, 9], ['wrR', 'hipL', 0.14, 9], ['wrL', 'hipL', 0.14, 9], ['wrR', 'hipR', 0.14, 9], ['elL', 'head', 0.18, 9], ['elR', 'head', 0.18, 9], ['wrL', 'head', 0.16, 9], ['wrR', 'head', 0.16, 9], ['wrL', 'wrR', 0.09, 9], ['elL', 'elR', 0.2, 9],
  ['knL', 'knR', 0.14, 9], ['anL', 'anR', 0.12, 9], ['knL', 'anR', 0.12, 9], ['knR', 'anL', 0.12, 9], ['knL', 'waist', 0.3, 9], ['knR', 'waist', 0.3, 9], ['knL', 'head', 0.3, 9], ['knR', 'head', 0.3, 9],
  ['hipL', 'anL', 0.26, 9], ['hipR', 'anR', 0.26, 9], ['toL', 'knL', 0.4, 0.565], ['toR', 'knR', 0.4, 0.565],
] as [keyof typeof AT, keyof typeof AT, number, number][]).map(([a, b, lo, hi]) => [id[a], id[b], lo, hi]);
/** What a shot can hit: from one joint to another, and how thick it is there. */
const PARTS: [Joint, Joint, number][] = [['waist', 'head', 0.14], ['shL', 'hipL', 0.12], ['shR', 'hipR', 0.12], ['head', 'head', 0.13], ['shL', 'elL', 0.06], ['elL', 'wrL', 0.05], ['shR', 'elR', 0.06], ['elR', 'wrR', 0.05], ['hipL', 'knL', 0.085], ['knL', 'anL', 0.065], ['hipR', 'knR', 0.085], ['knR', 'anR', 0.065]];

const clamp = THREE.MathUtils.clamp;
const rest = (w: THREE.Vector3) => w.clone().normalize();
/** Turns x and z along two directions, x exactly. */
function turned(x: THREE.Vector3, y: THREE.Vector3): THREE.Quaternion {
  const b = y.clone().normalize(), a = x.clone().addScaledVector(b, -x.dot(b)).normalize();
  return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(a, b, new THREE.Vector3().crossVectors(a, b)));
}
const FOOT = [1, -1].map((s) => turned(new THREE.Vector3(1, 0, 0), new THREE.Vector3(s * TOE[0], TOE[1], TOE[2]).normalize()).invert());

/** Where a bone is, in the world. */
export interface Place { at: THREE.Vector3; turn: THREE.Quaternion }

export class Ragdoll {
  /** It has its joints: until then it waits for the posture in which the fall begins. */
  begun = false;
  /** It lies still: nothing is worked out any more until something hits it. */
  asleep = false;
  /** The trunk touched the ground since it was last in the air. */
  touched = false;
  /** Nobody holds the weapon any more. */
  dropped = false;
  /** Changes with everything that moves it. */
  moved = 0;
  private readonly p = Array.from({ length: N }, () => new THREE.Vector3());
  private readonly q = Array.from({ length: N }, () => new THREE.Vector3()); // a step ago
  private readonly start = new THREE.Vector3(); // m/s it has when it begins
  private readonly first: (() => void)[] = []; // what happened to it before
  private late = 0;
  private still = 0;
  private lain = 0; // s since it was pushed
  private check = 0;
  private readonly floor = new THREE.Vector3(NaN, 0, 0);
  private reach = 0.5; // length of the weapon
  private hand = -1; // that holds it …
  private held = 0; // … so far from the wrist
  private slung: THREE.Matrix4 | null = null; // on the back: seen from the chest
  private readonly up = new THREE.Vector3(0, 1, 0); // of the weapon

  constructor(private readonly level: Level, start?: THREE.Vector3) {
    if (start) this.start.copy(start);
  }

  /** Takes over from the animation: where the bones and the weapon are in the world, and how long the weapon is. */
  begin(bones: (n: BoneName) => Place, gun: Place, long: number) {
    const { p } = this, from = (n: BoneName, v: readonly number[]) => {
      const b = bones(n);
      return new THREE.Vector3(v[0], v[1], v[2]).applyQuaternion(b.turn).add(b.at);
    };
    const put = (j: Joint, v: THREE.Vector3) => p[id[j]].copy(v);
    put('head', from('head', HEAD));
    put('waist', from('chest', [0, WAIST, 0]));
    (['L', 'R'] as const).forEach((s, i) => {
      put(`sh${s}`, bones(`arm${s}`).at);
      put(`el${s}`, bones(`fore${s}`).at);
      put(`wr${s}`, from(`fore${s}`, ARM_WAY[i].fore.clone().multiplyScalar(LENGTH.fore).toArray()));
      put(`hip${s}`, bones(`thigh${s}`).at);
      put(`kn${s}`, bones(`shin${s}`).at);
      put(`an${s}`, bones(`foot${s}`).at);
      put(`to${s}`, from(`foot${s}`, [i ? -TOE[0] : TOE[0], TOE[1], TOE[2]]));
    });
    this.reach = Math.max(0.14, long);
    put('grip', gun.at);
    put('front', new THREE.Vector3(0, 0, this.reach).applyQuaternion(gun.turn).add(gun.at));
    this.up.set(0, 1, 0).applyQuaternion(gun.turn);
    const far = [id.wrL, id.wrR].map((w) => p[w].distanceTo(gun.at)), near = far[1] <= far[0] + 0.02 ? 1 : 0;
    if (far[near] < 0.3) [this.hand, this.held] = [near ? id.wrR : id.wrL, Math.max(0.05, far[near])];
    else {
      const c = this.chest();
      this.slung = new THREE.Matrix4().compose(c.at, c.turn, ONE).invert().multiply(new THREE.Matrix4().compose(gun.at, gun.turn, ONE));
    }
    p.forEach((v, i) => this.q[i].copy(v).addScaledVector(this.start, -STEP));
    this.begun = true;
    for (const f of this.first.splice(0)) f();
  }

  private speed(i: number, v: THREE.Vector3) {
    this.q[i].addScaledVector(v, -STEP);
  }
  private wake() {
    this.asleep = false;
    this.still = this.lain = 0;
    this.moved++;
  }

  /** An explosion at `c` throws it, on the average with `v` m/s. What is closer to it gets more, so the body turns over. */
  blast(c: THREE.Vector3, v: number) {
    if (!this.begun) return void this.first.push(() => this.blast(c, v));
    const mid = this.hips, away = new THREE.Vector3(mid.x - c.x, 0, mid.z - c.z);
    if (away.length() < 0.15) away.set(Math.random() - 0.5, 0, Math.random() - 0.5);
    away.normalize();
    const far = Math.max(0.5, mid.distanceTo(c)), dir = new THREE.Vector3(), share = this.p.map((p) => clamp(far / Math.max(0.35, p.distanceTo(c)), 0.55, 1.7) * (0.85 + 0.3 * Math.random()));
    const mean = share.reduce((s, k, i) => s + k / inv[i], 0) / inv.reduce((s, k) => s + 1 / k, 0);
    this.p.forEach((p, i) => {
      dir.copy(p).sub(c).setY(0).normalize().multiplyScalar(0.45).add(away).normalize().setY(0.95).normalize();
      this.speed(i, dir.multiplyScalar((v * share[i]) / mean));
    });
    this.touched = false;
    this.wake();
  }
  /** Something hits it at `at`, with so many m/s for the trunk. */
  push(at: THREE.Vector3, dir: THREE.Vector3, v: number) {
    if (!this.begun) return void this.first.push(() => this.push(at, dir, v));
    let best = 0;
    for (let i = 1; i < BODY_N; i++) if (this.p[i].distanceToSquared(at) < this.p[best].distanceToSquared(at)) best = i;
    const near = this.p[best].clone();
    for (let i = 0; i < BODY_N; i++) {
      const k = Math.exp(-this.p[i].distanceTo(near) / 0.16);
      if (k > 0.03) this.speed(i, new THREE.Vector3(dir.x, dir.y * 0.6 + 0.25, dir.z).multiplyScalar(v * k * (i === best ? 1.4 : 1)));
    }
    this.wake();
  }
  /** Its legs give way: the knees go ahead, the hips down, and the upper body towards `way`. */
  buckle(way: THREE.Vector3, v: number) {
    if (!this.begun) return void this.first.push(() => this.buckle(way, v));
    const ahead = this.ahead(this.pelvis());
    for (const k of [id.knL, id.knR]) this.speed(k, ahead.clone().multiplyScalar(1 + 1.4 * Math.random()));
    for (const k of TRUNK) this.speed(k, new THREE.Vector3(0, -0.8, 0));
    for (const [k, f] of [[id.head, 1.15], [id.shL, 0.8 + 0.4 * Math.random()], [id.shR, 0.8 + 0.4 * Math.random()], [id.waist, 0.5]]) this.speed(k, way.clone().multiplyScalar(v * f));
    this.wake();
  }

  get hips(): THREE.Vector3 {
    return this.p[id.hipL].clone().add(this.p[id.hipR]).multiplyScalar(0.5);
  }
  /** Of the trunk, m/s. */
  velocity(): THREE.Vector3 {
    const v = new THREE.Vector3();
    if (!this.asleep) for (const i of TRUNK) v.add(this.p[i]).sub(this.q[i]);
    return v.multiplyScalar(1 / TRUNK.length / STEP);
  }
  /** It lies with its face down. */
  get prone(): boolean {
    return this.ahead(this.chest()).y < 0;
  }
  /** Over the ground: from the hips to the head. */
  heading(out: THREE.Vector2): THREE.Vector2 {
    const h = this.hips, d = this.p[id.head];
    return Math.hypot(d.x - h.x, d.z - h.z) > 0.05 ? out.set(d.x - h.x, d.z - h.z).normalize() : out;
  }
  private ahead(b: Place): THREE.Vector3 {
    return new THREE.Vector3(0, 0, 1).applyQuaternion(b.turn);
  }

  /** Lets time pass. */
  step(dt: number) {
    if (!this.begun) return;
    if (this.asleep) {
      // is there still something below?
      if ((this.check -= dt) > 0) return;
      this.check = 0.25 + 0.1 * Math.random();
      const g = this.under(this.hips);
      if (Number.isNaN(this.floor.x) || Math.abs(g - this.floor.y) < 0.03) return void this.floor.set(0, g, 0);
      this.wake();
    }
    this.late = Math.min(this.late + dt, MOST * STEP);
    while (this.late >= STEP) {
      this.late -= STEP;
      this.once();
    }
    this.moved++;
    this.lain += dt;
    let most = 0;
    for (let i = 0; i < N; i++) most = Math.max(most, this.p[i].distanceTo(this.q[i]) / STEP * (i < 6 ? 1 : 0.5));
    this.still = most < CALM * (1 + Math.max(0, this.lain - 3)) && this.touched ? this.still + dt : 0; // after a while it has to be content
    if (this.still < 0.35 && !(this.touched && this.lain > 6 && this.velocity().length() < 0.6)) return; // wedged in somewhere, it would twitch on
    this.asleep = true;
    this.floor.x = NaN;
    this.p.forEach((p, i) => this.q[i].copy(p));
  }
  private under(h: THREE.Vector3) {
    return this.level.groundAt(h.x, h.z, 0.12, h.y - 0.1, 0.05, true);
  }

  private once() {
    const { p, q, level } = this, v = new THREE.Vector3(), before = this.hips;
    // is there anything around it? Then each joint has to look
    let low = Infinity, high = -Infinity;
    for (let i = 0; i < N; i++) {
      low = Math.min(low, p[i].y - size[i]);
      high = Math.max(high, p[i].y + size[i]);
    }
    const close = level.blocked(before.x, before.z, 1.25, low - 0.02, high - low + 0.1, 0.06, 0.06);
    const water = level.waterAt(before), flow = water ? level.flow.at(before.x, before.z, before.y) : null;
    for (let i = 0; i < N; i++) {
      v.subVectors(p[i], q[i]).multiplyScalar(0.9985).clampLength(0, TOP * STEP);
      const deep = water ? clamp((water.top - p[i].y + 0.05) / 0.3, 0, 1) : 0;
      v.y -= FALL * STEP * STEP * (1 - (i < BODY_N ? 1.06 : 0.4) * deep);
      if (deep > 0) {
        v.multiplyScalar(1 - 0.03 * deep);
        if (flow && !flow.src) v.add(new THREE.Vector3(flow.dx, 0, flow.dz).multiplyScalar(0.03 * deep * STEP));
      }
      q[i].copy(p[i]);
      p[i].add(v);
    }
    this.soften();
    for (let n = 0; n < ROUNDS; n++) {
      for (const [a, b, l] of STICKS) this.keep(a, b, l, l);
      for (const [a, b, lo, hi] of LIMITS) this.keep(a, b, lo, hi);
      this.keep(N - 2, N - 1, this.reach, this.reach);
      if (this.hand >= 0 && !this.dropped) this.keep(this.hand, N - 2, this.held, this.held);
      if (n % 2 === 0) this.bendRight();
    }
    for (let i = 0; i < N; i++) this.collide(i, close);
    if (this.slung) this.onBack();
    const u = this.up, w = v.subVectors(p[N - 1], p[N - 2]).normalize();
    u.addScaledVector(w, -u.dot(w));
    if (u.lengthSq() < 1e-4) u.set(w.z, 0.1, -w.x);
    u.normalize();
  }
  /** The weapon stays where it is on the back. */
  private onBack() {
    const c = this.chest(), at = new THREE.Vector3(), turn = new THREE.Quaternion();
    new THREE.Matrix4().compose(c.at, c.turn, ONE).multiply(this.slung!).decompose(at, turn, new THREE.Vector3());
    this.p[N - 2].copy(at);
    this.p[N - 1].set(0, 0, this.reach).applyQuaternion(turn).add(at);
    this.up.set(0, 1, 0).applyQuaternion(turn);
    for (const i of [N - 2, N - 1]) this.q[i].copy(this.p[i]);
  }

  /** Keeps two joints between so far and so far apart. The lighter one gives way more. */
  private keep(a: number, b: number, lo: number, hi: number) {
    const A = this.p[a], B = this.p[b], x = B.x - A.x, y = B.y - A.y, z = B.z - A.z, d = Math.sqrt(x * x + y * y + z * z), to = d < lo ? lo : d > hi ? hi : d;
    if (to === d || d < 1e-6) return;
    const k = (d - to) / d / (inv[a] + inv[b]), ka = k * inv[a], kb = k * inv[b];
    A.x += x * ka;
    A.y += y * ka;
    A.z += z * ka;
    B.x -= x * kb;
    B.y -= y * kb;
    B.z -= z * kb;
  }
  /** Flesh is no spring: two ends of a bone lose some of the speed they have against each other. */
  private soften() {
    for (const [a, b] of STICKS) {
      const A = this.q[a], B = this.q[b], P = this.p[a], Q = this.p[b], k = 0.035 / (inv[a] + inv[b]);
      for (const c of ['x', 'y', 'z'] as const) {
        const d = (Q[c] - B[c] - (P[c] - A[c])) * k;
        P[c] += d * inv[a];
        Q[c] -= d * inv[b];
      }
    }
  }

  /** Moves one joint by `by`, and the one it hangs on the other way. */
  private shift(i: number, on: number, by: THREE.Vector3) {
    const k = 0.5 / (inv[i] + inv[on]);
    this.p[i].addScaledVector(by, k * inv[i]);
    this.p[on].addScaledVector(by, -k * inv[on]);
  }
  /** Knees bend to the back only, the legs hardly go behind the body, and the back doesn't break. */
  private bendRight() {
    const { p } = this, b = this.pelvis(), c = this.chest();
    const X = new THREE.Vector3(1, 0, 0).applyQuaternion(b.turn), Y = new THREE.Vector3(0, 1, 0).applyQuaternion(b.turn), Z = new THREE.Vector3(0, 0, 1).applyQuaternion(b.turn), t = new THREE.Vector3(), s = new THREE.Vector3(), front = new THREE.Vector3(), by = new THREE.Vector3();
    // the upper body: far forward, a little back
    const fold = new THREE.Vector3(0, 1, 0).applyQuaternion(c.turn).dot(Z), over = fold < -0.3 ? fold + 0.3 : fold > 0.75 ? fold - 0.75 : 0;
    if (over) for (const i of [id.shL, id.shR]) this.shift(i, id.waist, by.copy(Z).multiplyScalar(-over * 0.3));
    // and it turns only so far against the hips
    const wide = new THREE.Vector3(1, 0, 0).applyQuaternion(c.turn), turn = wide.dot(Z), twist = wide.dot(X) < 0 ? Math.sign(turn) || 1 : turn - clamp(turn, -0.4, 0.4);
    if (twist) {
      this.shift(id.shL, id.hipL, by.copy(Z).multiplyScalar(-twist * 0.2));
      this.shift(id.shR, id.hipR, by.copy(Z).multiplyScalar(twist * 0.2));
    }
    // the head likewise
    t.subVectors(p[id.head], p[id.shL]).add(s.subVectors(p[id.head], p[id.shR])).normalize();
    const nod = t.dot(this.ahead(c)), much = nod < -0.45 ? nod + 0.45 : nod > 0.7 ? nod - 0.7 : 0;
    if (much) this.shift(id.head, id.shL, by.copy(this.ahead(c)).multiplyScalar(-much * 0.25));
    for (const [hip, kn, an, to, side] of [[id.hipL, id.knL, id.anL, id.toL, 1], [id.hipR, id.knR, id.anR, id.toR, -1]]) {
      t.subVectors(p[kn], p[hip]).normalize();
      const out = t.dot(X) * side, back = t.dot(Z), high = t.dot(Y);
      if (back < -0.35) this.shift(kn, hip, by.copy(Z).multiplyScalar((-0.35 - back) * LENGTH.thigh));
      if (high > 0.45) this.shift(kn, hip, by.copy(Y).multiplyScalar((0.45 - high) * LENGTH.thigh));
      if (out > 0.65) this.shift(kn, hip, by.copy(X).multiplyScalar(side * (0.65 - out) * LENGTH.thigh));
      if (out < -0.2) this.shift(kn, hip, by.copy(X).multiplyScalar(side * (-0.2 - out) * LENGTH.thigh));
      // the front of the leg, and the axis of the knee
      front.crossVectors(t, X);
      if (front.lengthSq() < 0.02) continue;
      front.normalize();
      const axis = by.crossVectors(front, t).clone();
      s.subVectors(p[an], p[kn]).normalize();
      const wrong = s.dot(front), aside = s.dot(axis);
      if (wrong > 0.02) this.shift(an, kn, by.copy(front).multiplyScalar((0.02 - wrong) * LENGTH.shin));
      if (Math.abs(aside) > 0.15) this.shift(an, kn, by.copy(axis).multiplyScalar((Math.sign(aside) * 0.15 - aside) * LENGTH.shin));
      // the foot points to the front of the shin
      const shinFront = front.crossVectors(s, axis).normalize(), f = by.subVectors(p[to], p[an]).divideScalar(0.155).clone(), ahead = f.dot(shinFront), off = f.dot(axis);
      if (ahead < 0.25) this.shift(to, an, by.copy(shinFront).multiplyScalar((0.25 - ahead) * 0.155));
      if (Math.abs(off) > 0.3) this.shift(to, an, by.copy(axis).multiplyScalar((Math.sign(off) * 0.3 - off) * 0.155));
    }
  }

  /** One joint against the world. `close`: there is more around than the ground below. */
  private collide(i: number, close: boolean) {
    const { level } = this, p = this.p[i], q = this.q[i], r = size[i], lim = level.arena - 0.3, trunk = i > 0 && i < 6;
    const wall = (x: number, y: number, z: number) => level.blocked(x, z, r * 0.8, y - r, 2 * r, 0.02, 0.02);
    let stuck = false;
    const stop = (a: 'x' | 'y' | 'z') => {
      const v = p[a] - q[a];
      p[a] = q[a];
      q[a] = p[a] + v * 0.15; // it hardly bounces
    };
    if (Math.abs(p.x) > lim) stop('x');
    if (Math.abs(p.z) > lim) stop('z');
    p.x = clamp(p.x, -lim, lim);
    p.z = clamp(p.z, -lim, lim);
    if (trunk && (level.offLimits(p.x, p.z, q) || (level.tooDeep(p.x, p.z, r, p.y) && !level.tooDeep(q.x, q.z, r, q.y)))) {
      stop('x');
      stop('z');
    }
    if (close && wall(p.x, p.y, p.z)) {
      if (wall(q.x, q.y, q.z)) { // it is in there already: it doesn't sink, and gets out as it can
        stuck = true;
        p.y = Math.max(p.y, q.y);
        q.lerp(p, 0.5);
      } else {
        if (p.y > q.y && wall(q.x, p.y, q.z)) stop('y');
        if (wall(p.x, p.y, q.z)) stop('x');
        if (wall(p.x, p.y, p.z)) stop('z');
        if (wall(p.x, p.y, p.z)) stop('x');
      }
    }
    const g = level.groundAt(p.x, p.z, r * 0.6, Math.max(p.y, q.y) - r, stuck ? 0.2 : 0.03, true, stuck ? 0.2 : 0.03);
    if (p.y - r >= g) return;
    const fall = Math.max(0, q.y - p.y), lift = Math.min(g + r - p.y, fall + RISE);
    p.y += lift;
    q.y = p.y - Math.min(0.1 * fall, 0.01); // the ground itself doesn't push it up
    if (trunk || i === 0) this.touched = true;
    // it rubs on the ground, more when it hits it hard
    const dx = p.x - q.x, dz = p.z - q.z, v = Math.hypot(dx, dz), less = RUB * (FALL * STEP * STEP * 1.6 + 0.5 * fall), k = v > less ? less / v : 1;
    q.x += dx * k;
    q.z += dz * k;
    if (i >= BODY_N && !this.slung) this.up.y *= 0.93; // a weapon tips over onto its side
  }

  /** Draws it to where it is on the computer of the one it belongs to: `x`, `z` of the hips and the height of the ground there. */
  drawTo(x: number, y: number, z: number, dt: number) {
    if (!this.begun) return;
    const h = this.hips, dx = x - h.x, dz = z - h.z, far = Math.hypot(dx, dz);
    if (far > 3 || Math.abs(h.y - y) > 3.5) { // somewhere else altogether
      const by = new THREE.Vector3(dx, y + 0.4 - h.y, dz);
      for (const v of [...this.p, ...this.q]) v.add(by);
      return this.wake();
    }
    if (far < (this.asleep ? 0.3 : 0.06)) return;
    if (this.asleep) this.wake();
    const k = 1 - Math.exp(-4 * dt);
    for (let i = 0; i < N; i++) for (const v of [this.p[i], this.q[i]]) {
      v.x += dx * k;
      v.z += dz * k;
    }
  }

  /** Where a ray meets it, or Infinity. */
  hit(o: THREE.Vector3, d: THREE.Vector3, max: number): number {
    if (!this.begun) return Infinity;
    const h = this.hips.sub(o), along = h.dot(d);
    if (along < -1.5 || along > max + 1.5 || h.lengthSq() - along * along > 2) return Infinity;
    const ray = new THREE.Ray(o, d), on = new THREE.Vector3();
    let best = Infinity;
    for (const [a, b, r] of PARTS) {
      const d2 = ray.distanceSqToSegment(this.p[id[a]], this.p[id[b]], on), t = on.sub(o).dot(d);
      if (d2 < r * r && t > 0) best = Math.min(best, Math.max(0, t - Math.sqrt(r * r - d2)));
    }
    return best <= max ? best : Infinity;
  }

  // ---------- the bones that follow from the joints ----------
  private pelvis(): Place {
    const { p } = this, at = this.hips;
    return { at, turn: turned(new THREE.Vector3().subVectors(p[id.hipL], p[id.hipR]), new THREE.Vector3().subVectors(p[id.waist], at)) };
  }
  private chest(): Place {
    const { p } = this, top = p[id.shL].clone().add(p[id.shR]).multiplyScalar(0.5), turn = turned(new THREE.Vector3().subVectors(p[id.shL], p[id.shR]), new THREE.Vector3().subVectors(top, p[id.waist]));
    return { at: new THREE.Vector3(0, REST.chest[1] - REST.armL[1], 0).applyQuaternion(turn).add(top), turn };
  }
  /** All bones in the world, and the weapon. */
  bones(): { bones: Record<BoneName, Place>; gun: Place } {
    const { p } = this, hips = this.pelvis(), chest = this.chest(), out = { hips, chest } as Record<BoneName, Place>, way = (a: number, b: number) => rest(new THREE.Vector3().subVectors(p[b], p[a]));
    const neck = new THREE.Vector3(0, REST.head[1] - REST.chest[1] - 0.06, 0).applyQuaternion(chest.turn).add(chest.at), up = rest(new THREE.Vector3().subVectors(p[id.head], neck)), turn = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0).applyQuaternion(chest.turn), up).multiply(chest.turn);
    out.head = { at: neck.addScaledVector(up, 0.06), turn };
    const X = new THREE.Vector3(1, 0, 0).applyQuaternion(hips.turn);
    (['L', 'R'] as const).forEach((s, i) => {
      const sh = id[`sh${s}`], el = id[`el${s}`], hip = id[`hip${s}`], kn = id[`kn${s}`], an = id[`an${s}`];
      // the arms turn no more than they have to, seen from the chest
      const arm = new THREE.Quaternion().setFromUnitVectors(ARM_WAY[i].arm.clone().applyQuaternion(chest.turn), way(sh, el)).multiply(chest.turn);
      const fore = new THREE.Quaternion().setFromUnitVectors(ARM_WAY[i].fore.clone().applyQuaternion(arm), way(el, id[`wr${s}`])).multiply(arm);
      out[`arm${s}`] = { at: p[sh], turn: arm };
      out[`fore${s}`] = { at: p[el], turn: fore };
      const thigh = turned(X, way(kn, hip)), axis = new THREE.Vector3(1, 0, 0).applyQuaternion(thigh), shin = turned(axis, way(an, kn));
      out[`thigh${s}`] = { at: p[hip], turn: thigh };
      out[`shin${s}`] = { at: p[kn], turn: shin };
      out[`foot${s}`] = { at: p[an], turn: turned(axis, way(an, id[`to${s}`])).multiply(FOOT[i]) };
    });
    const z = way(N - 2, N - 1), x = new THREE.Vector3().crossVectors(this.up, z).normalize();
    return { bones: out, gun: { at: p[N - 2], turn: new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, new THREE.Vector3().crossVectors(z, x), z)) } };
  }
}
const ONE = new THREE.Vector3(1, 1, 1);

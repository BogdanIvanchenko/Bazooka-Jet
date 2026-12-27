import * as THREE from 'three';
import { ARM_WAY, BONES, GEAR, LENGTH, REST, WEAPONS, bodyGeometry, lampGeometry, type BoneName } from './body';
import { CONFIG } from './config';
import type { PlacedBox } from './light';

export const PLAYER_RADIUS = 0.38;

export interface Pose {
  moving: boolean;
  air: boolean;
  sprint: boolean;
  slide: boolean;
  low: number; // 1 crouches, 2 crawls
  slope: number; // of the ground it lies on, radians
}

const { clamp, lerp: mix } = THREE.MathUtils;
const smooth = (t: number) => {
  t = clamp(t, 0, 1);
  return t * t * (3 - 2 * t);
};
const TURN = 2 * Math.PI, ANKLE = REST.footL[1], UP = new THREE.Vector3(0, 1, 0);

/** Steps at some speeds (m/s): seconds for two steps, share of it a foot stands, how high it is lifted and drawn up behind, how far the body leans, height of the hips and how much lower they are over a standing foot (walking: higher). */
const GAIT = [
  { v: 0.5, time: 1.2, stand: 0.64, lift: 0.03, kick: 0, lean: 0.03, hips: 0.915, bob: -0.012 },
  { v: 1.4, time: 0.95, stand: 0.6, lift: 0.05, kick: 0.04, lean: 0.06, hips: 0.885, bob: -0.026 },
  { v: 2.7, time: 0.72, stand: 0.42, lift: 0.07, kick: 0.12, lean: 0.11, hips: 0.89, bob: 0.01 },
  { v: 6, time: 0.56, stand: 0.25, lift: 0.14, kick: 0.28, lean: 0.21, hips: 0.88, bob: 0.034 },
  { v: 10.5, time: 0.44, stand: 0.145, lift: 0.2, kick: 0.36, lean: 0.36, hips: 0.85, bob: 0.035 },
];
function gaitAt(v: number) {
  let i = 1;
  while (i < GAIT.length - 1 && v > GAIT[i].v) i++;
  const a = GAIT[i - 1], b = GAIT[i], t = clamp((v - a.v) / (b.v - a.v), 0, 1);
  return Object.fromEntries(Object.keys(a).map((k) => [k, mix(a[k as 'v'], b[k as 'v'], t)])) as (typeof GAIT)[number];
}
type Gait = ReturnType<typeof gaitAt>;

/** A foot: along the way it walks, height of the ankle, and how far the toes point down. */
type Foot = [along: number, up: number, toes: number];
/** On the ground a foot goes back as fast as the body goes on, so it doesn't slip; then it swings forward. `u` is where it is in its cycle, 0–1. */
function step(u: number, g: Gait, reach: number): Foot {
  u -= Math.floor(u);
  if (u < g.stand) {
    const s = u / g.stand, off = smooth((s - 0.55) / 0.45);
    return [mix(reach, -reach, s), ANKLE + off * 0.08, mix(-0.3, 0, smooth(s / 0.2)) + off * 0.6];
  }
  const s = (u - g.stand) / (1 - g.stand), behind = Math.sin(Math.PI * Math.min(1, s * 1.6));
  return [mix(-reach, reach, smooth(s)) + 0.05 * Math.sin(Math.PI * s), ANKLE + 0.08 * (1 - s) ** 2 + g.lift * Math.sin(Math.PI * s) + g.kick * behind, mix(0.6, -0.3, smooth(s * 1.1)) + g.kick * 1.7 * behind];
}

/** Everything that makes up a posture. Lengths in metres, angles in radians. */
interface Posture {
  hips: number; // their height
  back: number; // how far they are moved forward
  lean: number; // of the upper body, forward
  wide: number; // how far the feet are moved apart
  feet: [Foot, Foot]; // left, right
}
function blend(a: Posture, b: Posture, t: number): Posture {
  if (t <= 0.001) return a;
  const foot = (i: 0 | 1) => a.feet[i].map((v, k) => mix(v, b.feet[i][k], t)) as Foot;
  return { hips: mix(a.hips, b.hips, t), back: mix(a.back, b.back, t), lean: mix(a.lean, b.lean, t), wide: mix(a.wide, b.wide, t), feet: [foot(0), foot(1)] };
}
const STAND: Posture = { hips: 0.938, back: 0, lean: 0.03, wide: 0.02, feet: [[0.07, ANKLE, 0], [-0.08, ANKLE, 0]] };
const KNEEL: Posture = { hips: 0.48, back: -0.06, lean: 0.2, wide: 0.02, feet: [[0.2, ANKLE, 0], [-0.3, ANKLE + 0.09, 0.85]] };
const JUMP: Posture = { hips: 0.94, back: 0, lean: 0.2, wide: 0.01, feet: [[0.24, 0.5, 0.25], [-0.3, 0.38, 0.95]] };
const SLIDE: Posture = { hips: 0.2, back: -0.12, lean: -0.6, wide: 0.02, feet: [[0.7, 0.13, -1.05], [0.2, ANKLE, -0.05]] };

/** Lying on the ground: the legs are drawn up one after the other, and the hips turn with them. */
function crawl(u: number, m: number): Posture {
  const leg = (k: number): Foot => {
    const s = 0.5 + 0.5 * Math.sin(TURN * (u + k));
    return [-1.12 + 0.34 * s * m, ANKLE - 0.035 + 0.02 * s * m, 1.75];
  };
  return { hips: 0.15, back: -0.3, lean: 1.2, wide: 0.07 + 0.05 * m, feet: [leg(0), leg(0.5)] };
}

/** Where the weapons are held, measured from the chest joint, and where the left hand is on them. `turn` is how far the left shoulder comes forward. */
const HOLD = [
  { at: new THREE.Vector3(-0.115, 0.3, 0.2), left: new THREE.Vector3(0.01, 0, 0.27), tip: 0.64, turn: 0.42 },
  { at: new THREE.Vector3(-0.035, 0.33, 0.41), left: new THREE.Vector3(0.035, -0.05, 0.0), tip: 0.2, turn: 0.1 },
];
const GRIP = new THREE.Vector3(0, -0.05, 0);

/** A man made of small voxels with a rifle or a pistol, and a flashlight under its barrel. Faces +Z when yaw = 0. */
export class Character {
  readonly root = new THREE.Group();
  private readonly body = new THREE.Group();
  private readonly bones = Object.fromEntries(BONES.map((n) => [n, new THREE.Bone()])) as Record<BoneName, THREE.Bone>;
  private readonly gun = new THREE.Group();
  private readonly guns: THREE.Mesh[];
  private readonly lamp = new THREE.Group();
  private readonly gear: THREE.Mesh[][]; // of the roles
  private readonly lens = new THREE.MeshBasicMaterial({ color: 0x30333a });
  private phase = 0; // of the steps, 0–1
  private time = Math.random() * 10;
  private readonly last = new THREE.Vector3(NaN, 0, 0);
  private readonly speed = new THREE.Vector2(); // over the ground, seen from the character: to its left, ahead
  private heading = 0; // the way it goes, likewise
  private readonly way = new THREE.Vector2(0, 1); // the same as a direction
  private hipTurn = 0;
  private moveK = 0;
  private crouchK = 0;
  private slideK = 0;
  private crawlK = 0;
  private tilt = 0; // of a lying body
  private airK = 0;
  private landed = 0; // knees give way after a jump
  private flying = 0; // seconds in the air
  weapon = 0;
  role = 0;
  /** Degrees the flashlight points up from straight down, or null while it is off. */
  torch: number | null = null;
  /** Smooths walking over steps: how far the body is drawn from its real height, fades out. */
  stepOffset = 0;
  /** Recoil kick, decays every frame. */
  kick = 0;

  constructor(color: number) {
    const paint = (c: number) => new THREE.MeshLambertMaterial({ color: c, vertexColors: true });
    const dark = paint(0x2a2e35), steel = paint(0x4a5059), black = paint(0x1b1d21);
    const mesh = (g: THREE.BufferGeometry, m: THREE.Material, parent: THREE.Object3D) => {
      const o = new THREE.Mesh(g, m);
      o.castShadow = o.receiveShadow = true;
      parent.add(o);
      return o;
    };
    this.root.add(this.body);
    // the bones lie side by side, not in a chain: animate() places each of them
    const bones = BONES.map((n) => this.bones[n]);
    const skeleton = new THREE.Skeleton(bones, BONES.map((n) => new THREE.Matrix4().makeTranslation(-REST[n][0], -REST[n][1], -REST[n][2])));
    const skin = new THREE.SkinnedMesh(bodyGeometry(), paint(color));
    skin.add(...bones);
    skin.bind(skeleton, new THREE.Matrix4());
    skin.castShadow = skin.receiveShadow = true;
    skin.frustumCulled = false; // it moves out of the bounds of its geometry
    this.body.add(skin, this.gun);
    this.guns = WEAPONS.map((g, i) => mesh(g(), i ? steel : black, this.gun));
    mesh(lampGeometry(), dark, this.lamp);
    const glass = new THREE.Mesh(new THREE.CircleGeometry(0.03, 12), this.lens);
    glass.position.z = 0.002;
    this.lamp.add(glass);
    this.gun.add(this.lamp);
    this.setWeapon(0);
    const { chest, head } = this.bones;
    this.gear = [[], [mesh(GEAR.vest(), dark, chest), mesh(GEAR.helmet(), dark, head)], [mesh(GEAR.goggles(), steel, head), mesh(GEAR.pack(), dark, chest)]];
    this.setRole(0);
    this.pose(STAND);
  }

  setWeapon(i: number) {
    this.weapon = i;
    this.guns.forEach((g, j) => (g.visible = i === j));
    this.lamp.position.set(0, i ? 0 : -0.01, HOLD[i].tip - (i ? 0.01 : 0.14));
  }

  setRole(i: number) {
    this.role = i;
    this.gear.forEach((g, j) => g.forEach((m) => (m.visible = i === j)));
  }

  /** From the character to the world. */
  private place(v: THREE.Vector3): THREE.Vector3 {
    return v.applyAxisAngle(UP, this.yaw).add(this.root.position);
  }

  /** Light of the flashlight, also while it is off (without brightness). `reach`: how far in front of the body it may be. */
  torchLight(id: number, reach = 1): PlacedBox {
    const { power, range, angle, color } = CONFIG.inventory.flashlight, on = this.torch !== null;
    this.lens.color.set(on ? color : '#30333a').multiplyScalar(on ? 4 : 1);
    const at = this.tip();
    at.y -= 0.02;
    at.z = Math.min(reach, at.z + 0.04);
    this.place(at);
    return {
      id, x: at.x, y: at.y, z: at.z, up: 0, w: 0.12, d: 0.12, turn: THREE.MathUtils.radToDeg(this.yaw) + 180, tilt: this.torch ?? 90,
      soft: 0.5, color, power: on ? power / 100 : 0, range, beam: angle,
    };
  }

  set yaw(v: number) {
    this.root.rotation.y = v;
  }
  get yaw() {
    return this.root.rotation.y;
  }

  /** Front end of the barrel, seen from the character. */
  private tip(): THREE.Vector3 {
    return new THREE.Vector3(0, 0.05, HOLD[this.weapon].tip).applyQuaternion(this.gun.quaternion).add(this.gun.position).applyQuaternion(this.body.quaternion).add(this.body.position);
  }

  /** World position of the current gun's muzzle. */
  muzzle(out: THREE.Vector3): THREE.Vector3 {
    return this.place(out.copy(this.tip()));
  }

  /** Call every frame, after the character was moved. How it steps follows from how it moved. */
  animate(dt: number, p: Pose) {
    const ease = (cur: number, to: number, rate: number) => cur + (to - cur) * (1 - Math.exp(-rate * dt));
    this.time += dt;
    // speed over the ground, from its own point of view
    const at = this.root.position, dx = at.x - this.last.x, dz = at.z - this.last.z, far = Math.hypot(dx, dz);
    this.last.copy(at);
    const ground = !p.air && !p.slide;
    if (dt > 0 && far < 25 * dt) { // else it was put somewhere else
      const s = Math.sin(this.yaw), c = Math.cos(this.yaw), on = p.moving ? 1 / dt : 0;
      this.speed.x = ease(this.speed.x, (dx * c - dz * s) * on, 16);
      this.speed.y = ease(this.speed.y, (dx * s + dz * c) * on, 16);
    }
    const v = this.speed.length(), g = gaitAt(v);
    this.moveK = ease(this.moveK, p.moving && v > 0.3 ? 1 : 0, 12);
    this.crouchK = ease(this.crouchK, p.low === 1 && !p.slide ? 1 : 0, 12);
    this.crawlK = ease(this.crawlK, p.low === 2 && !p.slide ? 1 : 0, 7);
    this.tilt = ease(this.tilt, p.slope, 8);
    this.slideK = ease(this.slideK, p.slide ? 1 : 0, 16);
    if (p.air) this.flying += dt;
    else {
      if (this.flying > 0.2) this.landed = Math.min(1, this.flying * 1.6);
      this.flying = 0;
    }
    this.airK = ease(this.airK, p.air && !p.slide && this.flying > 0.04 ? 1 : 0, p.air ? 11 : 22);
    this.landed = ease(this.landed, 0, 8);
    if (v > 0.3) {
      const off = Math.atan2(this.speed.x, this.speed.y) - this.heading;
      this.heading += Math.atan2(Math.sin(off), Math.cos(off)) * (1 - Math.exp(-14 * dt));
      this.way.set(Math.sin(this.heading), Math.cos(this.heading));
    }
    // the hips turn the way it goes, or away from it to walk backwards
    let turn = Math.atan2(this.way.x, this.way.y);
    if (Math.abs(turn) > 1.75) turn -= Math.sign(turn) * Math.PI;
    this.hipTurn = ease(this.hipTurn, clamp(turn, -0.85, 0.85) * this.moveK * (1 - this.slideK) * (1 - this.crawlK), 10);
    if (ground) this.phase = (this.phase + dt / g.time) % 1;

    const k = this.crouchK, u = this.phase;
    const reach = Math.min(0.42, (v * g.stand * g.time) / 2);
    const steps: Posture = {
      hips: mix(g.hips, 0.62, k) - g.bob * Math.cos(2 * TURN * (u - g.stand / 2)), back: -0.03 * k, lean: mix(g.lean, 0.34, k), wide: mix(0, 0.03, k) - 0.02 * smooth((v - 2) / 4),
      feet: [step(u, g, reach), step(u + 0.5, g, reach)],
    };
    const breath = Math.sin(this.time * 1.8);
    let q = blend(blend(STAND, KNEEL, k), steps, this.moveK);
    q = blend(q, JUMP, this.airK * (1 - 0.35 * smooth((this.flying - 0.45) / 0.3)));
    q = blend(q, SLIDE, this.slideK);
    q = blend(q, crawl(u, this.moveK), this.crawlK);
    this.stepOffset *= Math.exp(-14 * dt);
    this.kick = Math.max(0, this.kick - dt * 12);
    const dip = this.landed * (1 - this.slideK) * (1 - k) * (1 - this.crawlK);
    this.pose({ ...q, hips: q.hips - dip * 0.24, lean: q.lean + dip * 0.3 + breath * 0.008 }, u, breath);
    this.body.position.y = this.stepOffset;
    this.body.rotation.x = -this.tilt * this.crawlK;
  }

  /** Puts all bones and the weapon where this posture has them. */
  private pose(q: Posture, u = 0, breath = 0) {
    const b = this.bones, lie = this.crawlK, m = this.moveK * (1 - this.airK) * (1 - this.slideK) * (1 - lie), crawls = this.moveK * lie * Math.sin(TURN * u), hold = HOLD[this.weapon], run = smooth((this.speed.length() - 1) / 5);
    const { x: wx, y: wz } = this.way, side = wx * this.moveK, ahead = mix(1, wz, this.moveK);
    const swing = m * mix(0.08, 0.17, run) * Math.cos(TURN * (u - 0.02)); // hips and shoulders turn against each other
    b.hips.position.set(0, q.hips, q.back);
    b.hips.quaternion.setFromEuler(new THREE.Euler(q.lean * mix(0.3, 1.2, lie), this.hipTurn - swing * wz + 0.16 * crawls, m * 0.04 * Math.sin(TURN * u), 'YXZ'));
    const from = (o: THREE.Object3D, x: number, y: number, z: number) => new THREE.Vector3(x, y, z).applyQuaternion(o.quaternion).add(o.position);
    b.chest.position.copy(from(b.hips, 0, REST.chest[1] - REST.hips[1], 0));
    const lean = mix(q.lean > 0 ? q.lean * (ahead < 0 ? ahead * 0.35 : ahead) : q.lean, q.lean, lie);
    b.chest.quaternion.setFromEuler(new THREE.Euler(lean, -hold.turn * (1 - 0.7 * lie) + this.hipTurn * 0.25 + swing * 0.8 - 0.14 * crawls, -Math.max(0, q.lean) * side * 0.6 * (1 - lie), 'YXZ'));
    b.head.position.copy(from(b.chest, 0, REST.head[1] - REST.chest[1], 0));
    b.head.quaternion.setFromEuler(new THREE.Euler(0.05 + lean * 0.15, -hold.turn * 0.15, 0, 'YXZ'));

    // the weapon points straight ahead, whatever the body does
    const bob = m * mix(0.006, 0.014, run) * Math.cos(2 * TURN * u) + breath * 0.003;
    this.gun.position.copy(hold.at).applyEuler(new THREE.Euler(lean, 0, 0)).add(b.chest.position);
    // lying, it is held in front of the face
    if (lie > 0.001) this.gun.position.lerp(new THREE.Vector3(-0.07 + 0.03 * crawls, 0.3, b.chest.position.z + (this.weapon ? 0.72 : 0.5) + 0.03 * Math.abs(crawls)), lie);
    this.gun.position.y += bob;
    this.gun.position.z -= this.kick * (this.weapon ? 0.05 : 0.035);
    this.gun.rotation.set(-this.kick * (this.weapon ? 0.12 : 0.03), 0, 0);
    this.gun.updateMatrix();

    [b.armL, b.armR].forEach((arm, i) => {
      const fore = i ? b.foreR : b.foreL, [x, y, z] = REST[i ? 'armR' : 'armL'];
      arm.position.copy(from(b.chest, x, y - REST.chest[1], z));
      const hand = (i ? GRIP : hold.left).clone().applyMatrix4(this.gun.matrix);
      const [one, two] = bend(arm.position, hand, LENGTH.arm, LENGTH.fore, new THREE.Vector3(i ? -0.7 : 0.45 + 0.35 * lie, -1 + 0.6 * lie, 0));
      arm.quaternion.setFromUnitVectors(ARM_WAY[i].arm, one);
      fore.position.copy(arm.position).addScaledVector(one, LENGTH.arm);
      fore.quaternion.setFromUnitVectors(ARM_WAY[i].fore, two);
    });
    const sin = Math.sin(this.hipTurn), cos = Math.cos(this.hipTurn);
    // standing and in the air the feet are placed ahead and behind, walking along the way
    const hinge = new THREE.Vector3(cos, 0, -sin); // the axis of the knees
    const ax = mix(sin, wx, m), az = mix(cos, wz, m), forward = ax * sin + az * cos;
    ([[b.thighL, b.shinL, b.footL], [b.thighR, b.shinR, b.footR]] as const).forEach(([thigh, shin, foot], i) => {
      const [along, up, toes] = q.feet[i], out = (i ? -1 : 1) * (REST.thighL[0] + q.wide);
      thigh.position.copy(from(b.hips, i ? -REST.thighL[0] : REST.thighL[0], 0, 0));
      const to = new THREE.Vector3(out * cos + ax * along, up, -out * sin + az * along);
      const knee = new THREE.Vector3(sin * (1 - lie) + (i ? -1 : 1) * mix(0.12, 1, lie) * cos, 0, cos * (1 - lie) - (i ? -1 : 1) * mix(0.12, 1, lie) * sin);
      const [one, two] = bend(thigh.position, to, LENGTH.thigh, LENGTH.shin, knee);
      aim(thigh, one, hinge);
      shin.position.copy(thigh.position).addScaledVector(one, LENGTH.thigh);
      aim(shin, two, hinge);
      foot.position.copy(shin.position).addScaledVector(two, LENGTH.shin);
      foot.quaternion.setFromEuler(new THREE.Euler(toes * mix(1, clamp(forward, -0.4, 1), m), this.hipTurn, 0, 'YXZ'));
    });
  }
}

/** Two bones of lengths a and b that reach from one place to another, or as far as they can: the way each points. The joint goes towards `pole`. */
function bend(from: THREE.Vector3, to: THREE.Vector3, a: number, b: number, pole: THREE.Vector3): [THREE.Vector3, THREE.Vector3] {
  const way = to.clone().sub(from), d = clamp(way.length(), Math.abs(a - b) + 0.01, a + b - 0.003);
  way.normalize();
  const k = (a * a + d * d - b * b) / (2 * d), h = Math.sqrt(Math.max(0, a * a - k * k));
  const side = pole.clone().addScaledVector(way, -pole.dot(way)).normalize();
  const one = way.clone().multiplyScalar(k).addScaledVector(side, h), two = way.multiplyScalar(d).sub(one);
  return [one.normalize(), two.normalize()];
}

const basis = new THREE.Matrix4();
/** Turns a bone of a leg, which points down at rest, along `way`, with the knee bending around `hinge`. */
function aim(bone: THREE.Bone, way: THREE.Vector3, hinge: THREE.Vector3) {
  const y = way.clone().negate(), x = hinge.clone().addScaledVector(y, -hinge.dot(y)).normalize();
  bone.quaternion.setFromRotationMatrix(basis.makeBasis(x, y, new THREE.Vector3().crossVectors(x, y)));
}

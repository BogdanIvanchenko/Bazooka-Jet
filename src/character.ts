import * as THREE from 'three';
import { ARMS, ARM_MAGAZINES, BIPOD, bipodGeometry } from './arms';
import { ARROWS, BOW, camGeometry, limbGeometry, quiverGeometry } from './bow';
import { SPAS, foreEndGeometry, shellGeometry } from './spas';
import { ARM_WAY, BONES, GEAR, LENGTH, MAGAZINES, REST, SIDE_GRIP, WEAPONS, bodyGeometry, emberGeometry, lampGeometry, pipeGeometry, tapedGeometry, type BoneName } from './body';
import { CONFIG, ROLES } from './config';
import { climbPose, type Climb, type ClimbPose } from './climb';
import { HIT, MOVES, swingAt, type Stance } from './melee';
import type { Place, Ragdoll } from './ragdoll';
import { RUNG, ladderPose, type Ladder, type LadderPose } from './ladders';
import { coilGeometry } from './rope';
import type { PlacedBox } from './light';
import type { SoundKind } from './synth';
import { dipPose, mixStunt, swimPose, thrownPose, type Dip, type Stunt, type Swim, type Thrown } from './stunts';

export const PLAYER_RADIUS = 0.38;

export interface Pose {
  moving: boolean;
  air: boolean;
  sprint: boolean;
  low: number; // 1 crouches, 2 crawls
  slope: number; // of the ground it lies on, radians
  fire?: boolean; // wants to shoot
  sights?: boolean; // looks down the sights
  climbing?: { climb: Climb; k: number } | null; // over or up something, and how far that is, 0–1
  ladder?: Ladder | null; // it is on this one
  down?: Thrown | null; // by an explosion
  dip?: Dip | null; // it jumps into water
  swim?: Swim | null; // its feet don't reach the bottom
  coil?: boolean; // it holds a rope, and has the weapon on its back
  wind?: boolean; // and is about to throw it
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
  { v: 2.5, time: 0.66, stand: 0.55, lift: 0.06, kick: 0.07, lean: 0.075, hips: 0.88, bob: -0.02 },
  { v: 3.3, time: 0.66, stand: 0.4, lift: 0.08, kick: 0.14, lean: 0.12, hips: 0.89, bob: 0.012 },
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
  // the left hand is on the handle at its side: the wrist is a little behind and below it
  { at: new THREE.Vector3(-0.13, 0.27, 0.2), left: new THREE.Vector3(SIDE_GRIP.x + 0.01, -0.075, SIDE_GRIP.z - 0.065), tip: 0.83, turn: 0.3 },
  { at: new THREE.Vector3(-0.125, 0.29, 0.3), left: new THREE.Vector3(0.035, -0.17, 0.1), tip: 0.825, turn: 0.36 }, // under the box of the belt
  { at: new THREE.Vector3(-0.115, 0.3, 0.245), left: new THREE.Vector3(0.012, -0.01, 0.27), tip: 0.66, turn: 0.42 },
  { at: new THREE.Vector3(-0.115, 0.3, 0.245), left: new THREE.Vector3(0.012, -0.012, 0.28), tip: 0.635, turn: 0.42 },
  // its magazine and butt are behind the hand, so it is held further ahead; the left hand is on its front grip
  { at: new THREE.Vector3(-0.115, 0.3, 0.31), left: new THREE.Vector3(0.025, -0.055, 0.155), tip: 0.48, turn: 0.3 },
  // the bow is the other way round: the left hand holds it, the right one draws the string. This is how it is fully drawn
  { at: new THREE.Vector3(-0.085, 0.44, 0.07), left: new THREE.Vector3(0.005, -0.06, BOW.grip - 0.06), tip: 0.74, turn: 1 },
  { at: new THREE.Vector3(-0.115, 0.3, 0.23), left: new THREE.Vector3(0.012, -0.055, 0.335), tip: SPAS.tip, turn: 0.45 }, // the left hand is on the pump
  // what is thrown: this is only where it aims from, the hand itself is at TOSS
  ...[0, 1, 2].map(() => ({ at: new THREE.Vector3(-0.035, 0.33, 0.41), left: new THREE.Vector3(0.035, -0.05, 0), tip: 0.2, turn: 0.1 })),
  // likewise what it strikes with, see melee.ts; the left hand is there on a bat
  ...[0, 1, 2, 3].map(() => ({ at: new THREE.Vector3(-0.035, 0.33, 0.35), left: new THREE.Vector3(0, 0, -0.105), tip: 0.2, turn: 0 })),
];
/** Something to throw is in the right hand: where that is while it waits, drawn back, and when it lets go; and the left hand, waiting and pointing there. Seen from the chest. */
const TOSS = { wait: new THREE.Vector3(-0.23, 0.1, 0.3), back: new THREE.Vector3(-0.34, 0.5, -0.1), front: new THREE.Vector3(-0.08, 0.42, 0.5), left: new THREE.Vector3(0.24, -0.06, 0.2), point: new THREE.Vector3(0.14, 0.36, 0.46), time: 0.42 };
/** Working the pump, as shares of the time between two shots (at most `most` seconds): it starts, is back, stays, and is in front again. */
const RACK = { start: 0.24, back: 0.42, stay: 0.5, shut: 0.7, most: 0.8 };
/** The bow: how the left shoulder comes forward and where it is held before it is drawn; carried in the left hand in a sprint: where, seen from the chest, and how it is turned; and where the arrows are, seen from the hips. */
const ARCHER = { turn: 0.55, low: new THREE.Vector3(0.02, -0.11, -0.03), carry: new THREE.Vector3(0.36, -0.02, 0.2), tilt: new THREE.Euler(0.45, 0.05, -0.16), quiver: new THREE.Vector3(-0.225, 0.02, -0.06), reach: 0.17 };
/** Sprinting, the right arm is raised: the elbow stays close to the body, the forearm points up, and the weapon stands on it as if it went on. Directions: of the upper arm, seen from the chest, and where the top of the weapon points. It lies in the hand as it does while aiming and is only raised with it, not turned: so its magazine points ahead. */
const CARRY = { arm: new THREE.Vector3(-0.36, -0.7, 0.66), top: new THREE.Vector3(0, 0, -1) };
/** Hit by a shockwave, the upper body swings: how quickly it comes back, how soon it is calm, and how hard the hit is. */
const REEL = { back: 120, calm: 12, hit: 8 };
/** Thrown down, it holds the weapon across the chest: where, seen from there, and which way it points. */
const GUARD = { at: new THREE.Vector3(-0.08, 0.2, 0.21), turn: new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.95, 0.75, 0, 'YXZ')) };
/** The left arm swings freely meanwhile: its hand at the back and at the front, likewise. */
const PUMP = [new THREE.Vector3(0.31, -0.02, -0.2), new THREE.Vector3(0.12, 0.27, 0.34)];
/** How quickly the beam of the flashlight follows, per second: aside, up and down, and the lamp itself. */
const BEAM = { aside: 38, up: 20, lamp: 14 };
/** Colours of hot metal. */
const GLOWS = [new THREE.Color(0x6a0c02), new THREE.Color(0xff6410)];
const GRIP = new THREE.Vector3(0, -0.05, 0);
/** Metres from the wrist to what the hand is closed around. */
const PALM = 0.06;
/**
 * Aiming: the weapon turns at the right shoulder, so that the line of its barrel goes through the
 * crosshair. How far it goes down, up and aside, radians, how quickly it follows, the shares of the
 * upper body and head in it, how far the arms stretch to aim at the
 * feet and pull the weapon back from what is right in front of it, metres.
 * `snap`: radians per second at most, so that it swings from the leaves of a tree to the ground behind them.
 */
const AIM = { down: 1.5, up: 1.3, aside: 0.8, quick: 60, snap: 8, chest: 0.32, head: 0.65, stretch: 0.14, pull: 0.4, barrel: new THREE.Vector3(0, 0.05, 0) };
/** Looking down the sights, the weapon comes up to the eye: how far to the left, up and ahead. The head comes down to it, radians. */
const SIGHTS = [{ aside: 0.03, up: 0.225, ahead: 0.09, nod: 0.28 }, { aside: 0.01, up: 0.29, ahead: 0.03, nod: 0.1 }, { aside: 0.03, up: 0.2, ahead: 0.09, nod: 0.28 },
  { aside: 0.035, up: 0.23, ahead: 0.06, nod: 0.28 }, { aside: 0.03, up: 0.225, ahead: 0.08, nod: 0.28 }, { aside: 0.03, up: 0.215, ahead: 0.08, nod: 0.26 }, { aside: 0.03, up: 0.16, ahead: 0.05, nod: 0.26 }, { aside: 0.015, up: 0.045, ahead: 0, nod: 0.12 }, { aside: 0.03, up: 0.19, ahead: 0.06, nod: 0.26 },
  ...[0, 1, 2, 3, 4, 5, 6].map(() => ({ aside: 0, up: 0, ahead: 0, nod: 0 }))]; // nothing to look along on what is thrown or swung
/** Reloading: where the left hand takes the magazine, and what it pulls back at the end (from, to), measured from the weapon. */
const RELOAD = [
  { mag: new THREE.Vector3(0.01, -0.15, 0.13), bolt: [new THREE.Vector3(0.05, 0.08, 0.06), new THREE.Vector3(0.06, 0.08, -0.12)] },
  { mag: new THREE.Vector3(0.01, -0.12, -0.01), bolt: [new THREE.Vector3(0.03, 0.09, 0.12), new THREE.Vector3(0.03, 0.09, -0.02)] },
  { mag: new THREE.Vector3(0.05, -0.12, 0.3), bolt: [new THREE.Vector3(0.05, 0.06, 0.04), new THREE.Vector3(0.05, 0.06, -0.03)] }, // its front tank, and the dial
  { mag: new THREE.Vector3(0.05, -0.15, 0.11), bolt: [new THREE.Vector3(0.02, 0.14, 0.12), new THREE.Vector3(0.02, 0.14, -0.02)] },
  { mag: new THREE.Vector3(0.01, -0.17, 0.15), bolt: [new THREE.Vector3(-0.01, 0.12, 0.1), new THREE.Vector3(-0.01, 0.12, -0.03)] }, // the left hand reaches over it
  { mag: new THREE.Vector3(0.01, -0.15, 0.11), bolt: [new THREE.Vector3(0.035, 0.09, -0.06), new THREE.Vector3(0.035, 0.09, -0.15)] },
  { mag: new THREE.Vector3(0.01, -0.14, -0.17), bolt: [new THREE.Vector3(0.055, 0.07, 0.12), new THREE.Vector3(0.055, 0.07, 0.01)] },
  { mag: new THREE.Vector3(), bolt: [new THREE.Vector3(), new THREE.Vector3()] }, // the bow has none of that
  { mag: new THREE.Vector3(), bolt: [new THREE.Vector3(), new THREE.Vector3()] }, // nor has the shotgun: shell by shell
  ...[0, 1, 2, 3, 4, 5, 6].map(() => ({ mag: new THREE.Vector3(), bolt: [new THREE.Vector3(), new THREE.Vector3()] })),
];
/** When, as a share of the reload: hand at the magazine, it is out, a new one is in hand, at the weapon, it clicks in, hand at the bolt, bolt pulled, let go. */
export const BEAT = { grab: 0.13, out: 0.24, belt: 0.42, back: 0.6, click: 0.68, bolt: 0.79, pull: 0.88 };
const BELT = new THREE.Vector3(0.2, 0.03, 0.12); // from the hips

/** The weapon on the back, for hands that climb: the rifle across it, the pistol at the hip. Seen from the chest, and which way it turns. */
const SLUNG = [
  { at: new THREE.Vector3(-0.1, 0.14, -0.21), turn: new THREE.Euler(-1.15, 0.0, 0.5, 'ZXY') },
  { at: new THREE.Vector3(-0.21, -0.1, -0.02), turn: new THREE.Euler(1.45, 0, 0) },
  { at: new THREE.Vector3(-0.1, 0.14, -0.27), turn: new THREE.Euler(-1.15, 0.0, 0.5, 'ZXY') },
  { at: new THREE.Vector3(-0.1, 0.1, -0.24), turn: new THREE.Euler(-1.15, 0.0, 0.5, 'ZXY') },
  { at: new THREE.Vector3(-0.1, 0.14, -0.21), turn: new THREE.Euler(-1.15, 0.0, 0.5, 'ZXY') },
  { at: new THREE.Vector3(-0.1, 0.14, -0.21), turn: new THREE.Euler(-1.15, 0.0, 0.5, 'ZXY') },
  { at: new THREE.Vector3(-0.06, 0.22, -0.21), turn: new THREE.Euler(-1.15, 0.0, 0.5, 'ZXY') },
  { at: new THREE.Vector3(-0.44, -0.12, -0.23), turn: new THREE.Euler(0, Math.PI / 2, 0.5, 'ZXY') }, // flat on the back
  { at: new THREE.Vector3(-0.1, 0.12, -0.23), turn: new THREE.Euler(-1.15, 0.0, 0.5, 'ZXY') },
  ...[0, 1, 2].map(() => ({ at: new THREE.Vector3(-0.22, -0.02, 0.0), turn: new THREE.Euler(0, 0, 0) })), // at the hip
  { at: new THREE.Vector3(-0.21, 0.02, 0.02), turn: new THREE.Euler(1.5, 0, 0) },
  ...[0.36, 0.42].map((y) => ({ at: new THREE.Vector3(-0.17, y, -0.2), turn: new THREE.Euler(1.5, 0, 0.5, 'ZXY') })), // head down across the back
  { at: new THREE.Vector3(-0.22, 0.02, 0), turn: new THREE.Euler(1.75, 0, 0) },
];
/** The flashlight on each: how high it is, and how far behind the front end of the barrel. */
const LAMP = [[-0.01, 0.14], [0, 0.01], [-0.052, 0.2], [-0.034, 0.3], [0.002, 0.16], [0.0, 0.16], [0.0, 0.1], [-0.095, -0.03], [-0.03, 0.13], ...[0, 1, 2, 3, 4, 5, 6].map(() => [0, 0.01])];
/** Where the cartridge cases come out, on the right side. */
const PORT = [[0.06, 0.04], [0.06, 0.06], [0.06, 0.04], [0.05, 0.04], [0.07, 0.07], [0.06, 0.08], [0.06, -0.15], [0.05, 0.43], [0.055, 0.165], ...[0, 1, 2, 3, 4, 5, 6].map(() => [0, 0])];
/** What someone who stands around does, one after the other: looks around, takes aim, checks the magazine. Seconds each takes, and the calm after it. */
const IDLE = { time: [7, 6.5, 6], calm: 1.5 };
/** Goes smoothly from one [second, value] to the next. */
function track(t: number, ...keys: [number, number][]): number {
  const n = keys.findIndex(([at]) => at >= t);
  if (n < 1) return keys[n ? keys.length - 1 : 0][1];
  const [t0, a] = keys[n - 1], [t1, b] = keys[n];
  return mix(a, b, smooth((t - t0) / (t1 - t0)));
}
/** Checking the magazine: seconds at which the hand is at it, it is out, beside the weapon, in front of the eyes, and the same way back. */
const CHECK = { grab: 0.7, out: 1.05, aside: 1.45, look: 1.95, back: 3.8, aside2: 4.25, at: 4.65, click: 4.95 };

/** A man made of small voxels with a weapon, and a flashlight under its barrel. Faces +Z when yaw = 0. */
export class Character {
  readonly root = new THREE.Group();
  private readonly body = new THREE.Group();
  private readonly bones = Object.fromEntries(BONES.map((n) => [n, new THREE.Bone()])) as Record<BoneName, THREE.Bone>;
  private readonly gun = new THREE.Group();
  private readonly guns: THREE.Mesh[];
  private readonly bipod: THREE.Mesh; // of the machine gun
  private readonly mags: THREE.Mesh[];
  /** Parts of the bow that move: its wheels, the two halves of the string, the arrow on it (one of two), and the quiver at the hip. */
  private readonly bow: { cams: THREE.Mesh[]; string: THREE.Mesh[]; arrows: THREE.Mesh[]; quiver: THREE.Mesh; limbs: THREE.MeshLambertMaterial };
  /** How far the string is to be drawn, 0–1; how far it is; and what is left of the time to take the next arrow, 1–0. */
  pull = 0;
  private drawn = 0;
  nocking = 0;
  /** The shotgun: its pump and the shell in the hand; seconds since its last shot; and how far the left hand has gone to load, 0–1. */
  private readonly pump: THREE.Mesh;
  private readonly shell: THREE.Mesh;
  private racked = Infinity;
  private loadK = 0;
  /** The pump goes back and throws out the case, or it is in front again. */
  onRack: ((home: boolean) => void) | null = null;
  /** Which arrows it uses: 0 ordinary, 1 explosive; and if there are any left. */
  arrow: 0 | 1 = 0;
  stocked = true;
  /** The fire in the drum of the flamethrower. */
  private readonly embers: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  /** How hard it burns there, 0–1. */
  heat = 0;
  /** Its upper pipe gets hot while it burns: how much, 0–1. */
  private pipeHeat = 0;
  private readonly hotPipe: THREE.MeshLambertMaterial;
  private readonly lamp = new THREE.Group();
  private lit = 0; // the flashlight is on, eased 0–1
  private readonly gear: THREE.Mesh[][]; // of the roles
  private readonly lens = new THREE.MeshBasicMaterial({ color: 0x30333a });
  private phase = 0; // of the steps, 0–1
  /** A foot came down in this frame: how hard, 1 is a run. 0 if none did. */
  footfall = 0;
  /** How fast it climbs up or down a rope, m/s. */
  hauls = 0;
  /** What the water sounds like in this frame as it swims: an arm or a kick, or it goes under or comes up. */
  splash: { kind: SoundKind; loud: number; size?: number } | null = null;
  private swam = 0; // s
  private sunk = false; // its head is under water, while it swims
  private time = Math.random() * 10;
  private readonly last = new THREE.Vector3(NaN, 0, 0);
  private readonly speed = new THREE.Vector2(); // over the ground, seen from the character: to its left, ahead
  private heading = 0; // the way it goes, likewise
  private readonly way = new THREE.Vector2(0, 1); // the same as a direction
  private hipTurn = 0;
  private moveK = 0;
  private crouchK = 0;
  private crawlK = 0;
  private tilt = 0; // of a lying body
  private airK = 0;
  private landed = 0; // knees give way after a jump
  private flying = 0; // seconds in the air
  private readonly drift = new THREE.Vector2(); // speed over the ground in the world, and how it changes
  private readonly haul = new THREE.Vector2();
  /** How far a shockwave makes it lean to its left and ahead, radians, and how fast that changes. */
  private readonly reel = { at: new THREE.Vector2(), v: new THREE.Vector2() };
  private climb: { at: ClimbPose; edge: number; top: number } | null = null; // edge and height of what it climbs, seen from the character
  private climbK = 0; // how much of that shows
  private rungs: LadderPose | null = null; // on a ladder …
  private coilK = 0; // how far the weapon is on its back for the rope in its hands
  private windK = 0; // how far that is drawn back over the shoulder
  private hurled = 1; // s since it was thrown
  private readonly coil: THREE.Mesh;
  private rungK = 0; // … and how much of that shows
  private rung = 0; // the last one it stepped on
  private stunt: Stunt | null = null; // thrown down, or into water …
  private stuntK = 0; // … and how much of that shows
  private stuntKind = 0; // which one: thrown, into water, swimming
  private stuntWas: Stunt | null = null; // the one before that …
  private stuntMix = 1; // … and how far it is gone
  private strokes = 0;
  /** An explosion that has just reached it, for one that another computer moves: where, how hard, m/s, and when. */
  blown: { at: THREE.Vector3; v: number; when: number } | null = null;
  private doll: Ragdoll | null = null; // its body falls without its doing …
  private dollK = 0; // … and how much of that shows
  private dollSeen = NaN;
  private swimGo = 0;
  private sitK = 0;
  private carryK = 0; // the weapon is carried, not aimed
  private shot = 9; // seconds since the last one
  private sightK = 0; // the weapon is at the eye
  private readonly aimed = { at: new THREE.Vector3(), turn: new THREE.Quaternion() }; // the weapon as it would be aimed
  private still = 0; // seconds it stands around
  private act = 0; // which of the idle animations plays …
  private actTime = 0; // … since when …
  private idleK = 0; // … and how much of it shows
  private draw = 0; // 1 → 0: a weapon comes up
  private was: number | null = null; // reload, the frame before
  /** How far a reload is, 0–1, or null. */
  reload: number | null = null;
  /** Called while it reloads: how far that was the frame before, and how far it is now, 0–1. */
  onReload: ((from: number, to: number) => void) | null = null;
  /** Called when a magazine falls out of the weapon. */
  onDrop: ((at: THREE.Vector3) => void) | null = null;
  weapon = 0;
  role = 0;
  /** What it aims at, in the world. Without it, it aims `raise` radians upwards, straight ahead. */
  target: THREE.Vector3 | null = null;
  /** The weapon stays level, whatever the height of the target. */
  flat = false;
  raise = 0;
  private readonly view = { up: 0, aside: 0, back: 0 }; // where the weapon points now, seen from the character
  /** Degrees the flashlight points up from straight down, or null while it is off. */
  torch: number | null = null;
  /** Where it points over the ground, as `yaw`. Without it, straight ahead. */
  torchYaw: number | null = null;
  /** Height of its mouth in the world, however it stands, lies or falls. */
  get mouth(): number {
    return this.bones.head.getWorldPosition(new THREE.Vector3()).y + 0.1;
  }
  /** The middle of its head in the world. */
  headAt(out: THREE.Vector3): THREE.Vector3 {
    return this.bones.head.localToWorld(out.set(0, 0.12, 0));
  }
  /** Its beam follows softly, in two steps, so that it neither starts nor stops with a jerk. `at` is the lamp, seen from the character. */
  private readonly beam = { on: false, up: [0, 0], aside: [0, 0], at: new THREE.Vector3(), way: new THREE.Vector3(0, 0, 1) };
  private jerk = 0; // how far a shot turns the weapon up; the beam stays calm
  /** Smooths walking over steps: how far the body is drawn from its real height, fades out. */
  stepOffset = 0;
  /** Recoil kick, decays every frame. */
  kick = 0;
  /** How strong it is, 0–1. */
  recoil = 0.4;

  /** `enemy`: with yellow and black tape around it, whatever the colour. */
  constructor(color: number, enemy = false) {
    const paint = (c: number) => new THREE.MeshLambertMaterial({ color: c, vertexColors: true });
    const dark = paint(0x2a2e35), steel = paint(0x4a5059), black = paint(0x1b1d21), painted = paint(0xffffff);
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
    const skin = new THREE.SkinnedMesh(enemy ? tapedGeometry() : bodyGeometry(), paint(enemy ? 0xffffff : color));
    skin.add(...bones);
    skin.bind(skeleton, new THREE.Matrix4());
    skin.castShadow = skin.receiveShadow = true;
    skin.frustumCulled = false; // it moves out of the bounds of its geometry
    this.body.add(skin, this.gun);
    this.guns = [...WEAPONS, ...ARMS].map((g, i) => mesh(g(), [black, steel][i] ?? painted, this.gun));
    this.mags = [...MAGAZINES, ...ARM_MAGAZINES].map((g, i) => mesh(g(), i > 1 ? painted : black, this.gun));
    this.embers = new THREE.Mesh(emberGeometry(), new THREE.MeshBasicMaterial({ vertexColors: true }));
    this.guns[2].add(this.embers);
    this.bipod = mesh(bipodGeometry(), painted, this.guns[3]);
    this.bipod.position.set(0, BIPOD.y, BIPOD.z);
    this.coil = mesh(coilGeometry(), painted, this.body);
    const limbs = paint(0xffffff), hipQuiver = mesh(quiverGeometry(), painted, this.bones.hips);
    hipQuiver.position.copy(ARCHER.quiver);
    hipQuiver.rotation.set(0.3, 0, -0.16);
    mesh(limbGeometry(), limbs, this.guns[7]);
    this.bow = {
      limbs, quiver: hipQuiver, cams: [1, -1].map((s) => {
        const c = mesh(camGeometry(), painted, this.guns[7]);
        c.position.set(0, BOW.axis + s * BOW.cam, BOW.camZ);
        return c;
      }),
      string: [0, 1].map(() => mesh(new THREE.BoxGeometry(0.006, 0.006, 1).translate(0, 0, 0.5), new THREE.MeshLambertMaterial({ color: 0xd8d2b8 }), this.guns[7])),
      arrows: ARROWS.map((g) => mesh(g(), painted, this.guns[7])),
    };
    this.pump = mesh(foreEndGeometry(), painted, this.guns[8]);
    this.shell = mesh(shellGeometry(), painted, this.guns[8]);
    mesh(pipeGeometry(), (this.hotPipe = paint(0xffffff)), this.guns[2]);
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

  /** The pistol: small, and held out in front. */
  private get small() {
    return this.weapon === 1 || this.tosser || this.weapon === 12 || this.weapon === 15;
  }
  /** It has something to strike with. */
  private get striker() {
    return this.weapon >= 12;
  }
  /** The bat and the tube need both hands: there is no flashlight with them. */
  get twoHanded() {
    return this.striker && MOVES[this.weapon - 12].both;
  }
  /** The swing that goes on: 0 from above, 1 from below, how long it takes, and how far it is, 0–1. */
  private swing: { kind: 0 | 1; time: number; t: number } | null = null;
  /** Called when it hits. */
  onStrike: ((kind: 0 | 1) => void) | null = null;
  get swings(): number | null {
    return this.swing?.t ?? null;
  }
  strike(kind: 0 | 1, time: number) {
    if (this.striker) this.swing = { kind, time, t: 0 };
  }
  /** It needs its hands for something else. */
  letBe() {
    this.swing = null;
  }
  /** It has something to throw in its hand, not a weapon. */
  private get tosser() {
    return this.weapon >= 9 && this.weapon < 12;
  }
  /** So many seconds that hand is empty. */
  bare = 0;
  private tossed = 1; // how far the arm is after a throw, 0–1
  /** It throws what it holds. The next one is there after so many seconds. */
  /** It throws the rope it holds. */
  hurl() {
    this.hurled = 0;
  }
  stoop() {
    this.landed = 1;
  }
  toss(rest: number) {
    this.pull = 0;
    if (!this.tosser) return;
    this.tossed = 0;
    this.bare = Math.max(rest, TOSS.time);
  }
  /** The burning rag of a Molotov cocktail that is about to be thrown, or null. */
  rag(): THREE.Vector3 | null {
    return this.weapon === 10 && this.bare <= 0 && this.drawn > 0.3 ? this.onGun(new THREE.Vector3(0.012, 0.17, 0.02)) : null;
  }
  private get shells() {
    return this.weapon === 8;
  }
  /** The shotgun was fired: now the pump is worked. */
  rack() {
    this.racked = 0;
  }
  /** Share of that work that is done, and how far the pump is back, 0–1. */
  private get racking(): [number, number] {
    const t = this.racked / Math.min(RACK.most, 60 / CONFIG.weapons.spas.rpm);
    return [t, smooth((t - RACK.start) / (RACK.back - RACK.start)) * (1 - smooth((t - RACK.stay) / (RACK.shut - RACK.stay)))];
  }
  private get archer() {
    return this.weapon === 7;
  }
  /** An arrow left the string: the hand takes the next one. */
  loosed() {
    this.pull = 0;
    this.nocking = 1;
  }
  /** Takes the other kind of arrows. */
  setArrow(kind: 0 | 1) {
    if (kind === this.arrow) return;
    this.arrow = kind;
    this.loosed();
  }
  setWeapon(i: number) {
    if (i !== this.weapon) this.draw = 1;
    this.weapon = i;
    this.reload = null;
    this.pull = this.drawn = this.nocking = this.loadK = 0;
    this.racked = Infinity;
    this.bow.quiver.visible = this.archer;
    this.guns.forEach((g, j) => (g.visible = i === j));
    this.bare = 0;
    this.tossed = 1;
    this.swing = null;
    this.lamp.visible = !this.tosser && !this.twoHanded; // with a throwable it shines without being seen in the hand
    // with what one strikes with, it is in the left hand, see pose()
    (this.striker ? this.body : this.gun).add(this.lamp);
    this.lamp.quaternion.identity();
    this.lamp.position.set(0, LAMP[i][0], HOLD[i].tip - LAMP[i][1]);
  }

  setRole(i: number) {
    this.role = i;
    this.gear.forEach((g, j) => g.forEach((m) => (m.visible = i === j)));
  }

  /** From the character to the world. */
  private place(v: THREE.Vector3): THREE.Vector3 {
    return v.applyAxisAngle(UP, this.yaw).add(this.root.position);
  }

  /** Light of the flashlight, also while it is off (without brightness). `reach`: how far in front of the body it may be, `roof`: how high in the world. */
  torchLight(id: number, reach = 1, roof = Infinity): PlacedBox {
    const { power, range, angle, color } = CONFIG.inventory.flashlight, on = this.torch !== null;
    this.lens.color.set(on ? color : '#30333a').multiplyScalar(on ? 4 : 1);
    const at = on ? this.beam.at.clone() : this.tip();
    at.y -= 0.02;
    at.z = Math.min(reach, at.z + 0.04);
    this.place(at);
    at.y = Math.min(at.y, roof);
    const { x, y, z } = this.beam.way, turn = Math.hypot(x, z) > 0.01 ? Math.atan2(x, z) : this.yaw;
    return {
      id, x: at.x, y: at.y, z: at.z, up: 0, w: 0.12, d: 0.12, turn: THREE.MathUtils.radToDeg(on ? turn : this.yaw) + 180, tilt: on ? THREE.MathUtils.radToDeg(Math.acos(clamp(-y, -1, 1))) : 90,
      soft: 0.5, color, power: on ? power / 100 : 0, range, beam: angle,
    };
  }

  private follow(dt: number) {
    const { beam, torch } = this, turn = this.torchYaw ?? this.yaw, at = this.lampAt();
    if (torch === null) {
      beam.on = false;
      return;
    }
    if (!beam.on) {
      beam.on = true;
      beam.up.fill(torch);
      beam.aside.fill(turn);
      beam.at.copy(at);
    }
    const near = (rate: number) => 1 - Math.exp(-rate * dt), round = (v: number) => Math.atan2(Math.sin(v), Math.cos(v)), { up, aside } = beam;
    up[0] += (torch - up[0]) * near(BEAM.up);
    up[1] += (up[0] - up[1]) * near(BEAM.up);
    aside[0] += round(turn - aside[0]) * near(BEAM.aside);
    aside[1] += round(aside[0] - aside[1]) * near(BEAM.aside);
    beam.at.lerp(at, near(BEAM.lamp));
    // Aimed, it shines to where the weapon is aimed. If that is raised, lowered or turned away, as in a sprint, a reload or on the back, it goes along.
    const all = new THREE.Quaternion().setFromAxisAngle(UP, this.yaw).multiply(this.body.quaternion), rad = THREE.MathUtils.degToRad(up[1]);
    const level = all.clone().multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(-this.view.up, this.view.aside, 0, 'YXZ')));
    const shown = all.multiply(this.gun.quaternion).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), this.jerk));
    const barrel = new THREE.Vector3(0, 0, 1).applyQuaternion(shown), aimed = new THREE.Vector3(0, 0, 1).applyQuaternion(level);
    beam.way.set(Math.sin(rad) * Math.sin(aside[1]), -Math.cos(rad), Math.sin(rad) * Math.cos(aside[1]));
    const off = this.striker ? 0 : barrel.angleTo(aimed); // in the other hand, it always shines to the mouse
    if (off > 0.002) beam.way.applyQuaternion(shown.multiply(level.invert())).lerp(barrel, smooth(off / 0.6)).normalize();
  }
  /** Front end of the barrel as it is shown, seen from the character. */
  private lampAt(): THREE.Vector3 {
    if (this.coilK > 0.5) return new THREE.Vector3(0.2, 0.12, 0.3).applyQuaternion(this.bones.chest.quaternion).add(this.bones.chest.position).applyQuaternion(this.body.quaternion).add(this.body.position); // not from its back
    if (this.striker) return this.lamp.position.clone().applyQuaternion(this.body.quaternion).add(this.body.position);
    return new THREE.Vector3(0, 0.05, HOLD[this.weapon].tip).applyQuaternion(this.gun.quaternion).add(this.gun.position).applyQuaternion(this.body.quaternion).add(this.body.position);
  }

  set yaw(v: number) {
    this.root.rotation.y = v;
  }
  get yaw() {
    return this.root.rotation.y;
  }

  /** Is the weapon far enough down from a sprint to shoot? */
  get ready(): boolean {
    return this.carryK < 0.25 && this.idleAway < 0.25 && this.stuntK < 0.25;
  }
  /** How far the weapon is up at the eye, 0–1. */
  get sights(): number {
    return smooth(this.sightK);
  }
  /** How far it is aimed, 0–1. */
  get aiming(): number {
    return (1 - this.carryK) * (1 - this.idleAway) * (1 - this.stuntK);
  }
  /** How far an idle animation has moved the weapon away from where it aims. */
  private get idleAway(): number {
    const end = IDLE.time[this.act];
    return this.idleK * track(this.actTime, [0, 0], [0.8, 1], [end - 0.8, 1], [end, 0]);
  }
  /** Where it is in its two steps, 0–1. */
  get stride(): number {
    return this.phase;
  }

  /** How well the line of the barrel goes through a place, 0–1. */
  pointsAt(p: THREE.Vector3): number {
    const way = p.clone().sub(this.place(this.tip())).normalize(), barrel = new THREE.Vector3(0, 0, 1).applyQuaternion(this.aimed.turn).applyQuaternion(this.body.quaternion).applyAxisAngle(UP, this.yaw);
    return smooth((way.dot(barrel) - 0.85) / 0.08);
  }

  /** Front end of the barrel, seen from the character. In a sprint: where it is once it is aimed, so that aiming stays calm. */
  private tip(): THREE.Vector3 {
    return new THREE.Vector3(0, 0.05, HOLD[this.weapon].tip).applyQuaternion(this.aimed.turn).add(this.aimed.at).applyQuaternion(this.body.quaternion).add(this.body.position);
  }

  /** From the weapon to the world. */
  private onGun(v: THREE.Vector3): THREE.Vector3 {
    return this.place(v.applyQuaternion(this.gun.quaternion).add(this.gun.position).applyQuaternion(this.body.quaternion).add(this.body.position));
  }
  /** Where the weapon throws out its cartridge cases, on its right side. */
  port(): THREE.Vector3 {
    return this.onGun(new THREE.Vector3(-0.04, ...(PORT[this.weapon] as [number, number])));
  }
  /** A shockwave hits it: which way it goes in the world, and how strong it is, 0–1. */
  stagger(x: number, z: number, k: number) {
    const s = Math.sin(this.yaw), c = Math.cos(this.yaw);
    this.reel.v.add(new THREE.Vector2(x * c - z * s, x * s + z * c).multiplyScalar(REEL.hit * k)).clampLength(0, REEL.hit * 1.5);
    this.landed = Math.max(this.landed, 0.6 * Math.min(1, k));
  }
  /** The knees bend for a jump. */
  gather(dt: number) {
    this.landed = Math.min(0.7, this.landed + dt * 12);
  }
  /** Turns to face a direction, quickly but not at once. Returns how far it still has to go, radians. */
  turnTo(yaw: number, dt: number): number {
    const off = Math.atan2(Math.sin(yaw - this.yaw), Math.cos(yaw - this.yaw)), by = clamp(off * (1 - Math.exp(-18 * dt)), -13 * dt, 13 * dt);
    this.yaw += by;
    return Math.abs(off - by);
  }

  /** World position of the current gun's muzzle. */
  muzzle(out: THREE.Vector3): THREE.Vector3 {
    return this.place(out.copy(this.tip()));
  }

  /** The same as it is shown: where the flame of the flamethrower comes out. */
  nozzle(): THREE.Vector3 {
    return this.place(this.lampAt());
  }

  /** Call every frame, after the character was moved. How it steps follows from how it moved. */
  animate(dt: number, p: Pose) {
    const ease = (cur: number, to: number, rate: number) => cur + (to - cur) * (1 - Math.exp(-rate * dt));
    this.time += dt;
    // on a rope that swings, it hangs as the rope does
    const held = p.ladder?.rope ? p.ladder : null, yaw = this.yaw, sin = Math.sin(yaw), cos = Math.cos(yaw);
    held?.follow(this.root.position, dt);
    const rope = held?.tilt(this.root.position) ?? null;
    if (rope || this.root.rotation.x || this.root.rotation.z) {
      const ax = rope ? rope.x : 0, az = rope ? rope.y : 0, to = (v: number, goal: number) => (Math.abs(goal) + Math.abs(v) < 1e-4 ? 0 : ease(v, goal, 14));
      this.root.rotation.order = 'YXZ';
      this.root.rotation.x = to(this.root.rotation.x, -(ax * sin + az * cos));
      this.root.rotation.z = to(this.root.rotation.z, ax * cos - az * sin);
    }
    if (!p.ladder) this.hauls = 0;
    if (p.down?.doll && this.falls(p.down.doll, p.down.s)) return;
    // speed over the ground, from its own point of view
    const at = this.root.position, dx = at.x - this.last.x, dz = at.z - this.last.z, far = Math.hypot(dx, dz);
    const rose = at.y - this.last.y;
    this.last.copy(at);
    const c = p.climbing, on = p.ladder;
    // (the first moments it only gets hold of it)
    if (dt > 0) this.hauls = on?.rope && this.rungK > 0.8 ? ease(this.hauls, Math.min(5, Math.abs(rose) / dt), 12) : 0;
    if (on) this.rungs = ladderPose(on, on.upAt(at), on.above(at));
    this.hurled = Math.min(1, this.hurled + dt);
    this.coilK = ease(this.coilK, p.coil || this.hurled < 0.35 ? 1 : 0, 11);
    this.windK = ease(this.windK, p.coil && p.wind ? 1 : 0, this.hurled < 0.35 ? 16 : 10);
    if (!p.coil && this.coilK < 0.01) this.coilK = 0;
    this.rungK = ease(this.rungK, on ? 1 : 0, on ? 14 : 11);
    if (!on && this.rungK < 0.01) this.rungK = 0;
    if (c) this.climb = { at: climbPose(c.climb, c.k), edge: c.climb.edge - Math.hypot(at.x - c.climb.from.x, at.z - c.climb.from.z), top: c.climb.top - at.y };
    const stunt = p.down ?? p.dip ?? p.swim, kind = p.down ? 1 : p.dip ? 2 : p.swim ? 3 : 0;
    if (kind && kind !== this.stuntKind) {
      this.stuntWas = this.stuntK > 0.01 ? this.stunt : null;
      this.stuntMix = this.stuntWas ? 0 : 1;
      this.stuntKind = kind;
      if (kind === 3) {
        this.swimGo = far > 0.8 * dt ? 1 : 0;
        this.strokes = 0.02; // stretched out, as after a dive
        this.swam = 0;
      }
    }
    let now: Stunt | null = null;
    this.splash = null;
    if (p.down) {
      this.sitK = p.down.s < 0.3 ? 0 : ease(this.sitK, p.down.sit, 12);
      now = thrownPose({ ...p.down, sit: this.sitK });
    } else if (p.dip) now = dipPose(p.dip);
    else if (p.swim) {
      const v = this.speed.length(), all = Math.hypot(v, p.swim.rise), before = this.strokes;
      this.swimGo = ease(this.swimGo, all > 0.35 ? 1 : 0, 5);
      this.strokes += dt * mix(0.55, 0.45 + 0.17 * Math.min(4, all), this.swimGo);
      now = swimPose(p.swim, this.strokes, smooth(this.swimGo), v);
      // the moments of swimPose(): each hand goes in at the surface; below it the arms pull, then the legs kick
      const passed = (at: number) => Math.floor(this.strokes - at) > Math.floor(before - at), sunk = p.swim.under > (this.sunk ? 0.35 : 0.65), go = this.swimGo > 0.5;
      if (sunk && go) {
        if (passed(0.12)) this.splash = { kind: 'under', loud: 0.7 };
        else if (passed(0.6)) this.splash = { kind: 'under', loud: 1 };
      } else if (passed(0) || passed(0.5)) this.splash = sunk ? { kind: 'under', loud: 0.4 } : go ? { kind: 'stroke', loud: clamp(0.55 + 0.16 * v, 0.6, 1.3) } : { kind: 'paddle', loud: 1 };
      this.swam += dt;
      // right after it fell or dived in, that splash is still heard
      if (sunk !== this.sunk && this.swam > 0.5) this.splash = sunk ? { kind: 'plunge', loud: 0.9 } : { kind: 'stroke', loud: 1.4, size: 1.6 };
      this.sunk = sunk;
    }
    if (now) {
      this.stuntMix = Math.min(1, this.stuntMix + dt / (kind === 3 ? 0.4 : 0.15));
      this.stunt = this.stuntWas && this.stuntMix < 1 ? mixStunt(this.stuntWas, now, smooth(this.stuntMix)) : now;
    }
    this.stuntK = ease(this.stuntK, stunt ? 1 : 0, kind === 3 ? 8 : stunt ? 26 : 12);
    if (!stunt && this.stuntK < 0.05) this.stuntKind = 0;
    if (!stunt && this.stuntK < 0.01) this.stuntK = 0;
    const ground = !p.air;
    if (dt > 0 && far < 25 * dt) { // else it was put somewhere else
      const s = Math.sin(this.yaw), c = Math.cos(this.yaw), on = p.moving ? 1 / dt : 0;
      this.speed.x = ease(this.speed.x, (dx * c - dz * s) * on, 16);
      this.speed.y = ease(this.speed.y, (dx * s + dz * c) * on, 16);
      // the body leans into a start and against a stop
      const ox = this.drift.x, oz = this.drift.y;
      this.drift.set(ease(ox, dx / dt, 16), ease(oz, dz / dt, 16));
      const ax = (this.drift.x - ox) / dt, az = (this.drift.y - oz) / dt, k = ground && !p.low ? 1 : 0;
      this.haul.set(ease(this.haul.x, clamp((ax * c - az * s) * 0.016, -0.2, 0.2) * k, 9), ease(this.haul.y, clamp((ax * s + az * c) * 0.02, -0.26, 0.26) * k, 9));
    }
    const v = this.speed.length(), g = gaitAt(v);
    this.footfall = 0;
    if (on) {
      const rung = Math.round(on.upAt(at) / RUNG);
      if (rung !== this.rung && this.rungK > 0.8) this.footfall = on.rope ? 0 : 0.35;
      this.rung = rung;
    }
    this.moveK = ease(this.moveK, p.moving && v > 0.3 ? 1 : 0, 12);
    this.crouchK = ease(this.crouchK, p.low === 1 ? 1 : 0, 8);
    const flat = !!p.down?.front && p.down.s > 0.6 && p.down.s < 2; // it falls as someone lies who crawls
    this.crawlK = ease(this.crawlK, flat || p.low === 2 ? 1 : 0, flat ? 12 : 5);
    this.tilt = ease(this.tilt, p.slope, 8);
    if (p.air) this.flying += dt;
    else {
      if (this.flying > 0.2) {
        this.landed = Math.min(1, this.flying * 1.6);
        this.footfall = 1 + this.landed;
      }
      this.flying = 0;
    }
    this.airK = ease(this.airK, p.air && this.flying > 0.04 ? 1 : 0, p.air ? 11 : 22);
    this.landed = ease(this.landed, 0, 8);
    this.climbK = ease(this.climbK, c ? 1 : 0, c ? 20 : 14);
    if (!c && this.climbK < 0.01) this.climbK = 0;
    const { at: bent, v: way } = this.reel;
    way.addScaledVector(bent, -REEL.back * dt).multiplyScalar(Math.exp(-REEL.calm * dt));
    bent.addScaledVector(way, dt);
    if (v > 0.3) {
      const off = Math.atan2(this.speed.x, this.speed.y) - this.heading;
      this.heading += Math.atan2(Math.sin(off), Math.cos(off)) * (1 - Math.exp(-14 * dt));
      this.way.set(Math.sin(this.heading), Math.cos(this.heading));
    }
    // the hips turn the way it goes, or away from it to walk backwards
    let turn = Math.atan2(this.way.x, this.way.y);
    if (Math.abs(turn) > 1.75) turn -= Math.sign(turn) * Math.PI;
    this.hipTurn = ease(this.hipTurn, clamp(turn, -0.85, 0.85) * this.moveK * (c || on || p.swim ? 0 : 1) * (1 - this.crawlK), 10);
    if (ground) {
      const before = this.phase;
      this.phase = (this.phase + dt / g.time) % 1;
      if (before < 0.5 !== this.phase < 0.5 && this.moveK > 0.4 && !c && !on && !p.down && !p.dip && !p.swim) this.footfall = Math.max(this.footfall, p.low ? 0.25 : clamp(0.3 + 0.12 * v, 0.4, 1.5));
    }

    const k = this.crouchK, u = this.phase;
    const reach = Math.min(0.42, (v * g.stand * g.time) / 2);
    const steps: Posture = {
      hips: mix(g.hips, 0.62, k) - g.bob * Math.cos(2 * TURN * (u - g.stand / 2)), back: -0.03 * k, lean: mix(g.lean, 0.34, k), wide: mix(0, 0.03, k) - 0.02 * smooth((v - 2) / 4),
      feet: [step(u, g, reach), step(u + 0.5, g, reach)],
    };
    // to shoot or reload, the weapon comes down at once
    this.shot = this.kick >= 1 ? 0 : this.shot + dt;
    const carry = !!c || !!on || (!!p.dip && !p.dip.dive && p.dip.s < 1.2) || (p.sprint && p.moving && v > 2 && !p.low && !p.fire && !this.swing && this.reload === null && this.shot > 0.35 && !(this.shells && this.racking[0] < RACK.shut));
    this.carryK = ease(this.carryK, carry ? 1 : 0, c ? 16 : carry ? 9 : p.fire || this.swing || this.shot < 0.35 ? 30 : 11);
    if (this.shells) {
      const [t] = this.racking;
      this.racked += dt;
      const [now] = this.racking;
      for (const [at, home] of [[RACK.start + 0.06, false], [RACK.shut - 0.05, true]] as const) if (t < at && now >= at) this.onRack?.(home);
      this.loadK = clamp(this.loadK + (this.reload === null ? -dt : dt) / 0.2, 0, 1);
    }
    if (this.archer) {
      this.drawn += (this.pull - this.drawn) * (1 - Math.exp(-(this.pull < this.drawn ? 90 : 30) * dt));
      this.nocking = this.reload === null ? Math.max(0, this.nocking - dt / CONFIG.weapons.bow.nock) : 0;
      this.bow.limbs.color.set(CONFIG.weapons.bow.color);
    }
    this.lit = ease(this.lit, this.torch === null ? 0 : 1, 12);
    if (this.swing) {
      const s = this.swing, was = s.t;
      s.t += dt / s.time;
      if (was < HIT && s.t >= HIT) this.onStrike?.(s.kind);
      if (s.t >= 1) this.swing = null;
    }
    if (this.tosser) {
      this.drawn += (this.pull - this.drawn) * (1 - Math.exp(-(this.pull < this.drawn ? 9 : 16) * dt));
      this.tossed = Math.min(1, this.tossed + dt / TOSS.time);
      if (this.bare > 0 && (this.bare -= dt) <= 0) this.draw = 1; // the next one comes up
      this.guns[this.weapon].visible = this.bare <= 0;
    }
    this.sightK = clamp(this.sightK + (p.sights ? dt : -dt) / 0.22, 0, 1);
    // cold metal, dark red, then orange
    const { hot, cool } = CONFIG.weapons.flamethrower;
    this.pipeHeat = clamp(this.pipeHeat + (this.heat > 0.5 ? dt / hot : -dt / cool), 0, 1);
    this.hotPipe.emissive.copy(GLOWS[0]).lerp(GLOWS[1], this.pipeHeat).multiplyScalar(2 * this.pipeHeat ** 1.4);
    this.hotPipe.color.setScalar(1 - 0.85 * this.pipeHeat);
    if (this.weapon === 2) { // it flickers: low while it waits, bright while it shoots
      const f = CONFIG.weapons.flamethrower, t = this.time, k = (0.9 + 1.7 * this.heat) * (1 + 0.16 * Math.sin(t * 13) + 0.12 * Math.sin(t * 29.7 + 1));
      this.embers.material.color.set(f.color2).multiplyScalar(k);
    }
    const breath = Math.sin(this.time * 1.8), sights = this.sights * (1 - this.crawlK);
    this.idle(dt, p);
    let q = blend(blend(STAND, KNEEL, k), steps, this.moveK);
    q = blend(q, JUMP, this.airK * (1 - 0.35 * smooth((this.flying - 0.45) / 0.3)));
    q = blend(q, crawl(u, this.moveK), this.crawlK);
    if (this.climb) q = blend(q, { ...this.climb.at, back: 0, wide: 0.03 }, this.climbK);
    if (this.rungs) q = blend(q, this.rungs, this.rungK);
    if (this.stunt) q = blend(q, this.stunt, this.stuntK);
    this.stepOffset *= Math.exp(-14 * dt);
    this.kick = Math.max(0, this.kick - dt * 12);
    this.draw = Math.max(0, this.draw - dt / 0.3);
    const dip = this.landed * (1 - k) * (1 - this.crawlK) * (1 - this.stuntK);
    this.body.position.y = this.stepOffset;
    this.body.rotation.x = -this.tilt * this.crawlK;
    this.pose({ ...q, hips: q.hips - dip * 0.24 - sights * 0.025, lean: q.lean + dip * 0.3 + sights * 0.07 + breath * 0.008 - this.kick * this.recoil * 0.09 }, u, breath, dt);
    // the body that falls by itself; when it gets up, the animation takes over little by little
    if (p.down?.doll) [this.doll, this.dollK] = [p.down.doll, p.down.s < 2 ? 1 : 1 - smooth((p.down.s - 2) / 0.55)];
    else this.dollK = far < 1.5 ? Math.max(0, this.dollK - dt / 0.3) : 0;
    if (this.doll && this.dollK > 0) this.limp(this.doll, smooth(this.dollK));
    else this.doll = null;
    this.follow(dt);
    const r = this.reload;
    if (r !== null && !this.archer && !this.shells && this.was !== null && this.was < BEAT.out && r >= BEAT.out) this.onDrop?.(this.onGun(RELOAD[this.weapon].mag.clone().setY(-0.1)));
    if (r !== null) this.onReload?.(this.was ?? r, r);
    this.was = r;
  }

  /** Hands the posture over to a body that begins to fall. True if nothing of it has moved since it was drawn last. */
  private falls(doll: Ragdoll, s: number): boolean {
    if (!doll.begun) {
      this.body.updateWorldMatrix(true, false);
      const turn = this.body.getWorldQuaternion(new THREE.Quaternion()), place = (o: THREE.Object3D) => ({ at: this.body.localToWorld(o.position.clone()), turn: turn.clone().multiply(o.quaternion) });
      doll.begin((n) => place(this.bones[n]), place(this.gun), HOLD[this.weapon].tip);
    }
    const { x, z } = this.root.position, seen = doll.moved + x * 7 + z * 13 + this.yaw;
    if (s < 2 && doll.asleep && seen === this.dollSeen) return true;
    this.dollSeen = seen;
    return false;
  }
  /** Puts the bones and the weapon where its falling body has them, as far as `k` tells, 0–1. */
  private limp(doll: Ragdoll, k: number) {
    const { bones, gun } = doll.bones(), away = new THREE.Quaternion().setFromAxisAngle(UP, this.yaw).multiply(this.body.quaternion).invert();
    this.root.updateMatrix();
    this.body.updateMatrix();
    const back = this.root.matrix.clone().multiply(this.body.matrix).invert(), put = (o: THREE.Object3D, { at, turn }: Place) => {
      o.position.lerp(at.clone().applyMatrix4(back), k);
      o.quaternion.slerp(away.clone().multiply(turn), k);
    };
    for (const n of BONES) put(this.bones[n], bones[n]);
    put(this.gun, gun);
    if (this.striker) { // the flashlight hangs on the belt
      const { hips } = this.bones;
      this.lamp.position.lerp(new THREE.Vector3(0.19, -0.03, 0.06).applyQuaternion(hips.quaternion).add(hips.position), k);
    }
  }

  /** Counts how long nothing happens (looking around with the mouse doesn't matter), and then plays the idle animations in turn. */
  private idle(dt: number, p: Pose) {
    const hurry = !!p.fire || !!this.swing || this.shot < 0.1 || this.reload !== null, busy = hurry || !!p.climbing || !!p.ladder || !!p.down || !!p.dip || !!p.swim || p.moving || p.air || p.low > 0 || this.draw > 0;
    this.still = busy ? 0 : this.still + dt;
    const on = this.still > CONFIG.characters[ROLES[this.role]].idle;
    if (on && this.idleK < 0.01) this.act = this.actTime = 0; // from the first one
    this.idleK += ((on ? 1 : 0) - this.idleK) * (1 - Math.exp(-(on ? 8 : hurry ? 32 : 9) * dt));
    // interrupted, it stays where it is and fades out
    if (on && (this.actTime += dt) > IDLE.time[this.act] + IDLE.calm) {
      this.act = (this.act + 1) % IDLE.time.length;
      this.actTime = 0;
    }
  }

  /** Turns the weapon, which is held level, around the shoulder until its barrel points at the target. */
  private point(shoulder: THREE.Vector3, dt: number) {
    const { view, gun } = this, held = gun.position.clone().sub(shoulder), turn = new THREE.Quaternion(), way = new THREE.Euler(0, 0, 0, 'YXZ');
    const put = (up: number, aside: number) => {
      turn.setFromEuler(way.set(-up, aside, 0));
      const low = Math.max(0, -Math.sin(up));
      return gun.position.copy(held).applyQuaternion(turn).add(shoulder).add(new THREE.Vector3(0, 0, AIM.stretch * low * low));
    };
    let aside = 0, back = 0;
    if (this.target) {
      const { position, quaternion } = this.body, d = new THREE.Vector3();
      const to = this.target.clone().sub(this.root.position).applyAxisAngle(UP, -this.yaw).sub(position).applyQuaternion(quaternion.clone().invert());
      let up = view.up;
      aside = view.aside;
      // where the barrel is depends on where it points: a few rounds settle it
      for (let i = 0; i < 6; i++) {
        d.copy(to).sub(put(up, aside)).sub(AIM.barrel.clone().applyQuaternion(turn));
        up = this.flat ? 0 : clamp(Math.atan2(d.y, Math.hypot(d.x, d.z)), -AIM.down, AIM.up);
        aside = clamp(Math.atan2(d.x, d.z), -AIM.aside, AIM.aside);
      }
      this.raise = up;
      back = clamp(HOLD[this.weapon].tip + 0.12 - (this.flat ? Math.hypot(d.x, d.z) : d.length()), 0, AIM.pull);
    }
    const k = 1 - Math.exp(-AIM.quick * dt), most = AIM.snap * dt;
    view.up += clamp((this.raise - view.up) * k, -most, most);
    view.aside += (aside - view.aside) * k;
    view.back += (back - view.back) * k;
    put(view.up, view.aside).addScaledVector(new THREE.Vector3(0, 0, 1).applyQuaternion(turn), -view.back);
    gun.quaternion.premultiply(turn);
  }

  /** Puts all bones and the weapon where this posture has them. */
  private pose(q: Posture, u = 0, breath = 0, dt = 0) {
    const b = this.bones, lie = this.crawlK, carry = this.carryK, m = this.moveK * (1 - this.airK) * (1 - lie) * (1 - this.climbK) * (1 - this.rungK) * (1 - this.stuntK), crawls = this.moveK * lie * Math.sin(TURN * u), hold = HOLD[this.weapon], run = smooth((this.speed.length() - 1) / 5);
    const { x: wx, y: wz } = this.way, side = wx * this.moveK, ahead = mix(1, wz, this.moveK);
    const swing = m * mix(0.08, 0.17, run) * Math.cos(TURN * (u - 0.02)); // hips and shoulders turn against each other
    const striker = this.striker, moves = striker ? MOVES[this.weapon - 12] : null, blow: Stance | null = moves && (this.swing ? swingAt(moves, this.swing.kind, this.swing.t) : moves.hold), much2 = (1 - lie) * (1 - carry);
    // standing still, the weight goes slowly from one leg to the other
    const calm = (1 - this.moveK) * (1 - this.airK) * (1 - lie), rock = calm * Math.sin(this.time * 0.75);
    const w = this.idleK, off = this.idleAway, t = this.actTime, act = (n: number, ...keys: [number, number][]) => (w > 0.001 && this.act === n ? w * track(t, ...keys) : 0);
    // looking around: head, weapon lowered; aiming: weapon at the eye, and slowly to both sides; the magazine
    const archer = this.archer, taut = archer ? smooth(this.drawn) : 0, tosser = this.tosser, wound = tosser ? smooth(this.drawn) : 0, flung = tosser ? track(this.tossed, [0, 0], [0.28, 1], [0.45, 1], [1, 0]) : 0, shoulder = archer ? mix(ARCHER.turn, hold.turn, taut) : hold.turn + 0.45 * wound * (1 - flung) - 0.4 * flung + (blow ? blow.twist * much2 : 0);
    const see = act(0, [0, 0], [1.1, 0.95], [2.5, 1.05], [3.7, -0.85], [5.6, -1], [7, 0]), nod = act(0, [0, 0], [1.6, -0.12], [3, 0.06], [4.8, -0.12], [7, 0]), rest = act(0, [0, 0], [1, 1], [5.9, 1], [7, 0]);
    const sight = tosser || striker ? 0 : act(1, [0, 0], [1.1, 1], [5.4, 1], [6.5, 0]), scan = act(1, [0, 0], [1.1, 0], [2.4, 0.16], [4.2, -0.16], [5.6, 0], [6.5, 0]);
    const eyed = this.sights * (1 - 0.8 * lie), cheek = Math.max(sight, eyed, 0.6 * taut); // on the weapon
    const shells = this.shells, check = archer || shells || tosser || striker ? 0 : act(2, [0, 0], [0.7, 1], [5.2, 1], [6, 0]), eye = archer || shells || tosser || striker ? 0 : act(2, [0, 0], [0.7, 0.45], [1.3, 0.5], [1.9, 1], [3.9, 1], [4.6, 0.6], [6, 0]);
    // thrown down or diving, all of the body turns, not only its upper half
    const does = this.stunt, much = does ? this.stuntK : 0, straight = does ? does.straight * much * (1 - lie) : 0, pitch = straight * q.lean;
    b.hips.position.set(0.014 * rock, q.hips, q.back);
    b.hips.quaternion.setFromEuler(new THREE.Euler(q.lean * mix(mix(0.3, 1.2, lie), 1, straight), this.hipTurn - swing * wz + 0.16 * crawls, m * 0.04 * Math.sin(TURN * u) + 0.012 * rock, 'YXZ'));
    const from = (o: THREE.Object3D, x: number, y: number, z: number) => new THREE.Vector3(x, y, z).applyQuaternion(o.quaternion).add(o.position);
    b.chest.position.copy(from(b.hips, 0, REST.chest[1] - REST.hips[1], 0));
    const r = archer || shells ? 1 : this.reload ?? 1, busy = shells ? 0.7 * smooth(this.loadK) : smooth(r / 0.12) * smooth((1 - r) / 0.12); // how far the weapon is turned for a reload
    // it bends down or back a little to aim low or high
    const eyes = this.view.up * (1 - carry) * (1 - off) * (1 - straight), bow = AIM.chest * eyes * (1 - lie);
    const [aside, over] = this.reel.at.clone().multiplyScalar(1 - 0.85 * straight), lean = (blow ? blow.lean * much2 : 0) + this.haul.y + over * (1 - 0.7 * lie) - bow + mix(q.lean > 0 ? q.lean * (ahead < 0 ? ahead * 0.35 : ahead) : q.lean, q.lean, Math.max(lie, straight));
    b.chest.quaternion.setFromEuler(new THREE.Euler(lean, -shoulder * (1 - 0.7 * lie) * (1 - 0.9 * carry) * (1 - straight) + this.hipTurn * 0.25 + swing * (0.8 + 0.7 * carry) - 0.14 * crawls + 0.22 * see + scan, -Math.max(0, q.lean) * side * 0.6 * (1 - lie) * (1 - straight) - this.haul.x - aside * (1 - 0.7 * lie) - 0.016 * rock, 'YXZ'));
    if (does?.roll) {
      b.chest.quaternion.multiply(new THREE.Quaternion().setFromAxisAngle(UP, does.roll * much));
      b.hips.quaternion.multiply(new THREE.Quaternion().setFromAxisAngle(UP, does.roll * much * 0.5));
    }
    b.head.position.copy(from(b.chest, 0, REST.head[1] - REST.chest[1], 0));
    b.head.quaternion.setFromEuler(new THREE.Euler(0.05 + (lean + bow) * 0.15 - AIM.head * eyes + 0.3 * busy + (this.climb?.at.look ?? 0) * this.climbK + (does?.head ?? 0) * pitch + nod + 0.16 * sight + SIGHTS[this.weapon].nod * eyed + 0.42 * eye, -shoulder * 0.15 * (1 - carry) + see + scan + 0.2 * eye, 0.02 * rock - 0.16 * cheek * (this.small ? 0.3 : 1), 'YXZ'));

    // the weapon points straight ahead, whatever the body does
    const bob = m * mix(0.006, 0.014, run) * Math.cos(2 * TURN * u) + breath * 0.003;
    this.gun.position.copy(hold.at).applyEuler(new THREE.Euler(lean, 0, 0)).add(b.chest.position);
    // lying, it is held in front of the face
    if (lie > 0.001) this.gun.position.lerp(new THREE.Vector3(-0.07 + 0.03 * crawls, 0.3, b.chest.position.z + (this.small ? 0.72 : archer ? 0.22 : 0.5) + 0.03 * Math.abs(crawls)), lie);
    if (archer) this.gun.position.addScaledVector(ARCHER.low, (1 - taut) * (1 - lie));
    const raised = SIGHTS[this.weapon];
    this.gun.position.add(new THREE.Vector3(raised.aside * eyed, raised.up * eyed + bob * (1 - 0.5 * eyed), raised.ahead * eyed));
    const thrown = this.kick * this.recoil;
    this.gun.position.z -= thrown * (this.small ? 0.09 : 0.13);
    // for a reload it comes closer, with its muzzle up and the magazine to the left; a push at the end
    const { grab, out, belt, back, click, bolt, pull } = BEAT, hit = (t: number) => Math.max(0, 1 - Math.abs(r - t) / 0.05), up = smooth(this.draw);
    this.gun.position.add(new THREE.Vector3(0.05 * busy, (this.small ? 0.06 : 0.02) * busy + 0.025 * hit(click) - 0.22 * up, -(this.small ? 0.12 : 0.05) * busy - 0.03 * hit(pull) - 0.1 * up));
    this.jerk = thrown * (this.small ? 0.45 : 0.16) * (1 - carry);
    this.gun.rotation.set(-thrown * (this.small ? 0.45 : 0.16) - (0.45 * busy + 0.1 * hit(click)) * (1 - 0.6 * lie) + 0.9 * up, 0.25 * busy, 0.55 * busy + (archer ? mix(0.12, 1.35, lie) : 0)); // lying, the bow is held level
    const level = { at: this.gun.position.clone(), turn: this.gun.quaternion.clone() };
    this.point(new THREE.Vector3(REST.armR[0], REST.armR[1] - REST.chest[1], REST.armR[2]).applyEuler(new THREE.Euler(lean, 0, 0)).add(b.chest.position).lerp(this.gun.position, lie), dt);
    this.aimed.at.copy(this.gun.position);
    this.aimed.turn.copy(this.gun.quaternion);
    if (w > 0.001) {
      this.gun.position.lerp(level.at, off); // between two of them it aims
      this.gun.quaternion.slerp(level.turn, off);
      this.gun.position.add(new THREE.Vector3(0.05 * rest + (this.small ? -0.01 : 0.03) * sight + 0.03 * check, -0.12 * rest + (this.small ? 0.19 : 0.18) * sight + (this.small ? 0.04 : 0) * check, -0.05 * rest - 0.03 * check * (this.small ? 4 : 1)));
      const turn = new THREE.Quaternion().setFromAxisAngle(UP, scan), pivot = b.chest.position.clone().setY(0);
      this.gun.position.sub(pivot).applyQuaternion(turn).add(pivot);
      const { x, y, z } = this.gun.rotation;
      this.gun.rotation.set(x + 0.6 * rest - 0.3 * check, y + 0.35 * rest + 0.25 * check, z + 0.4 * check);
      this.gun.quaternion.premultiply(turn);
    }
    // hands and legs go opposite ways; the weapon is heavy, so its hand swings less
    const beat = Math.cos(TURN * (u - 0.02)) * m, elbow = new THREE.Vector3(); // where the right one points
    if (carry > 0.001) {
      const [x, y, z] = REST.armR, arm = CARRY.arm.clone().setZ(CARRY.arm.z + 0.2 * beat).normalize().applyQuaternion(b.chest.quaternion);
      const fore = new THREE.Vector3(-0.02, 1, 0.14 + 0.12 * beat).normalize(), above = CARRY.top.clone();
      above.addScaledVector(fore, -above.dot(fore)).normalize();
      const turn = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(new THREE.Vector3().crossVectors(above, fore), above, fore));
      const at = from(b.chest, x, y - REST.chest[1], z).addScaledVector(arm, LENGTH.arm).addScaledVector(fore, LENGTH.fore).sub(GRIP.clone().applyQuaternion(turn));
      at.y -= 0.22 * up;
      elbow.copy(arm);
      if (archer) { // the left hand carries it at the side, the right one is free
        turn.copy(b.chest.quaternion).multiply(new THREE.Quaternion().setFromEuler(ARCHER.tilt));
        at.copy(from(b.chest, ARCHER.carry.x, ARCHER.carry.y - 0.22 * up, ARCHER.carry.z - 0.07 * beat)).sub(hold.left.clone().applyQuaternion(turn));
      }
      this.gun.position.lerp(at, carry);
      this.gun.quaternion.slerp(turn, carry);
    }
    const guard = does ? does.guard * much : 0;
    if (guard > 0.001) {
      this.gun.position.lerp(from(b.chest, GUARD.at.x, GUARD.at.y, GUARD.at.z), guard);
      this.gun.quaternion.slerp(b.chest.quaternion.clone().multiply(GUARD.turn), guard);
    }
    if (tosser) { // the arm hangs, swings while it runs, goes back over the shoulder, and forward again
      const h = PUMP[0].clone().lerp(PUMP[1], 0.5 + 0.5 * beat), at = TOSS.wait.clone().lerp(new THREE.Vector3(-h.x, h.y, h.z), carry).lerp(TOSS.back, wound).lerp(TOSS.front, flung), k = (1 - lie) * (1 - guard);
      this.gun.position.lerp(from(b.chest, at.x, at.y - 0.25 * up, at.z).sub(GRIP), k);
      this.gun.quaternion.slerp(new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.75 * wound * (1 - flung) + 0.7 * flung, 0, 0)), k);
    }
    if (blow) {
      const { kind, t } = this.swing ?? { kind: 0, t: 0 }, k = much2 * (1 - guard), hit = track(t, [0, 0], [0.36, 0.6], [HIT, 1], [0.7, 0.8], [1, 0]);
      if (lie > 0.001) this.gun.position.z += 0.22 * lie * track(t, [0, 0], [0.3, -0.5], [HIT, 1], [1, 0]); // lying, it only thrusts
      const [sx, sy, sz] = REST.armR, tilt = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -0.75 * this.view.up * hit * (kind && !moves!.both ? 0.6 : 1));
      const chest = b.chest.quaternion, joint = new THREE.Vector3(0, sy - REST.chest[1], sz), move = this.swing ? 0 : beat;
      const at = blow.at.clone().add(new THREE.Vector3(0, -0.25 * up + 0.006 * breath, (moves!.both ? 0.02 : 0.06) * move)).sub(joint).applyQuaternion(tilt).add(joint);
      const turn = chest.clone().multiply(tilt).multiply(blow.turn), grip = from(b.chest, at.x, at.y, at.z), second = hold.left.clone().applyQuaternion(turn);
      // no arm is longer than it is: the weapon stays where both hands reach it
      const most = LENGTH.arm + LENGTH.fore + PALM - 0.01, right = from(b.chest, sx, sy - REST.chest[1], sz), left = from(b.chest, -sx, sy - REST.chest[1], sz);
      for (let i = 0; i < 6; i++) {
        const d = grip.clone().sub(right), over = d.length() - most;
        if (over > 0) grip.addScaledVector(d.normalize(), -over);
        if (!moves!.both) break;
        const e = grip.clone().add(second).sub(left), far = e.length() - most;
        if (far > 0) grip.addScaledVector(e.normalize(), -far * (1 - this.lit));
      }
      this.gun.position.lerp(grip, k);
      this.gun.quaternion.slerp(turn, k);
    }
    const holds = this.climb && this.climbK > 0 ? this.climb : null, slung = Math.max(this.rungK, this.coilK, holds ? holds.at.sling * this.climbK : 0, does ? does.sling * much : 0);
    if (slung > 0.001) {
      const s = SLUNG[this.weapon], bone = this.small ? b.hips : b.chest, arc = Math.sin(Math.PI * slung);
      this.gun.position.lerp(from(bone, s.at.x - 0.12 * arc, s.at.y + (this.small ? 0 : 0.18) * arc, s.at.z), slung); // over the shoulder
      this.gun.quaternion.slerp(b.chest.quaternion.clone().multiply(new THREE.Quaternion().setFromEuler(s.turn)), slung);
    }
    this.gun.updateMatrix();
    // carried or on the back, the legs of the machine gun are folded to the rear, along its barrel
    const folded = smooth(Math.max(carry, slung, guard));
    this.bipod.rotation.x = 1.53 * folded;
    this.bipod.scale.x = 1 - 0.68 * folded;

    // the left hand: old magazine out, a new one from the belt, in with it, bolt back
    const left = hold.left.clone(), { mag, bolt: [b0, b1] } = RELOAD[this.weapon], inside = r < out - 0.06 || r >= click;
    let grip = 0; // height of the magazine that is moved, seen from its place
    this.shell.visible = false;
    if (shells) {
      const [, back] = this.racking, r = this.reload ?? 1, k = smooth(this.loadK);
      this.pump.position.z = -SPAS.travel * back;
      left.z -= SPAS.travel * back;
      if (k > 0) { // from the belt to the slot below, again and again
        const [px, py, pz] = SPAS.port, belt = BELT.clone().applyQuaternion(b.hips.quaternion).add(b.hips.position).applyMatrix4(this.gun.matrix.clone().invert());
        const slot = new THREE.Vector3(px + 0.02, py - 0.075, pz - 0.1), pushed = slot.clone().add(new THREE.Vector3(0, 0.02, 0.035));
        const at = r < 0.42 ? pushed.lerp(belt, smooth(r / 0.42)) : r < 0.82 ? belt.lerp(slot, smooth((r - 0.42) / 0.4)) : slot.lerp(pushed, smooth((r - 0.82) / 0.16));
        left.lerp(at, k);
        this.shell.visible = this.reload !== null && r > 0.42 && r < 0.97;
        this.shell.position.copy(left).add(new THREE.Vector3(-0.02, 0.055, 0.085));
      }
    } else if (blow) {
      // the free hand (that of a bat comes from the flashlight to the handle); with the flashlight on, it holds that up beside the chest, and calmly while the other one swings
      const free = from(b.chest, blow.off.x, blow.off.y, blow.off.z - (this.swing ? 0 : 0.06 * beat)), calm = b.chest.position.clone().add(new THREE.Vector3(0.23, 0.24 + 0.006 * breath, 0.34));
      free.lerp(calm.lerp(from(b.chest, 0.23, 0.24, 0.34), 0.35), this.lit).lerp(this.gun.position.clone().add(new THREE.Vector3(0.36, 0.03, 0)), lie);
      left.lerp(free.applyMatrix4(this.gun.matrix.clone().invert()), moves!.both ? this.lit : 1);
    }
    else if (tosser) left.copy(from(b.chest, ...TOSS.left.clone().lerp(TOSS.point, wound).lerp(TOSS.left, flung).toArray())).applyMatrix4(this.gun.matrix.clone().invert());
    else if (this.reload !== null && !archer) {
      const drawn = mag.clone().add(new THREE.Vector3(0.02, -0.12, 0)), pouch = BELT.clone().applyQuaternion(b.hips.quaternion).add(b.hips.position).applyMatrix4(this.gun.matrix.clone().invert());
      const way: [number, THREE.Vector3][] = [[0, left.clone()], [grab, mag], [out - 0.06, mag], [out, drawn], [belt, pouch], [back, drawn], [click, mag], [bolt, b0], [pull, b1], [1, left.clone()]];
      const n = Math.max(1, way.findIndex(([t]) => t >= r)), [t0, from] = way[n - 1], [t1, to] = way[n];
      left.lerpVectors(from, to, smooth((r - t0) / (t1 - t0)));
      grip = 1;
    }
    // the bow: the right hand is on the string; after a shot, or when the quiver is filled, it goes to the hip for an arrow
    const right = striker ? new THREE.Vector3() : GRIP.clone();
    if (archer) {
      const s = this.reload ?? 1 - this.nocking, nock = BOW.rest * (1 - this.drawn), { cams, string, arrows } = this.bow;
      right.set(-0.005, 0.025, nock - 0.065);
      const hip = ARCHER.quiver.clone().add(new THREE.Vector3(0, ARCHER.reach, 0)).applyQuaternion(b.hips.quaternion).add(b.hips.position).applyMatrix4(this.gun.matrix.clone().invert());
      right.lerp(hip, smooth(s / 0.4) * smooth((1 - s) / 0.45));
      const there = this.stocked && s > 0.93;
      arrows.forEach((m, k) => {
        m.visible = k === this.arrow && s > 0.5 && Math.max(carry, slung, guard) < 0.3 && (this.stocked || this.reload !== null);
        m.position.set(0, BOW.axis, nock + BOW.arrow);
        if (!there) m.position.add(right).sub(new THREE.Vector3(-0.005, 0.025, nock - 0.065)); // it comes with the hand
      });
      // the string goes from both wheels to the arrow
      string.forEach((m, k) => {
        const end = new THREE.Vector3(0, BOW.axis + (k ? -1 : 1) * BOW.cam, BOW.rest), to = new THREE.Vector3(0, BOW.axis, nock);
        m.position.copy(end);
        m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), to.clone().sub(end).normalize());
        m.scale.z = to.distanceTo(end);
        cams[k].rotation.x = (k ? 1 : -1) * 2.6 * this.drawn;
      });
    }
    const palm = new THREE.Vector3(); // of the left hand
    const taken = new THREE.Vector3(); // how far the magazine is out, to be looked at
    if (check > 0.001 && this.reload === null) {
      const drawn = mag.clone().add(new THREE.Vector3(0.02, -0.13, 0)), toGun = this.gun.matrix.clone().invert();
      const aside = new THREE.Vector3(0.24, b.chest.position.y + 0.24, b.chest.position.z + 0.36).applyMatrix4(toGun), shown = new THREE.Vector3(0.12, b.head.position.y - 0.08, b.head.position.z + 0.36).applyMatrix4(toGun);
      const way: [number, THREE.Vector3][] = [[0, hold.left], [CHECK.grab, mag], [CHECK.out, drawn], [CHECK.aside, aside], [CHECK.look, shown], [CHECK.back, shown], [CHECK.aside2, aside], [CHECK.at, drawn], [CHECK.click, mag], [IDLE.time[2], hold.left]];
      const n = Math.max(1, way.findIndex(([at]) => at >= t)), [t0, a] = way[n - 1], [t1, to] = way[n], hand = a.clone().lerp(to, smooth((t - t0) / (t1 - t0)));
      if (t > CHECK.grab && t < CHECK.click) taken.copy(hand).sub(mag).multiplyScalar(w);
      left.lerp(hand, w);
    }
    this.mags.forEach((m, i) => {
      const held = grip > 0 && !inside;
      // none in the hand after the old one fell
      m.visible = i === this.weapon && (held ? r < out || r > belt : i !== 1);
      m.position.set(0, 0, 0);
      if (held) m.position.copy(left).sub(mag);
      else if (taken.lengthSq() > 1e-6) {
        m.visible = i === this.weapon;
        m.position.copy(taken);
      }
    });
    const wind = smooth(this.windK), fling = this.hurled < 0.5 ? smooth(this.hurled / 0.12) * (1 - smooth((this.hurled - 0.2) / 0.25)) : 0;
    this.coil.visible = this.coilK > 0.6 && this.hurled > 0.5;
    this.coil.position.copy(from(b.chest, -0.34 * wind, -0.02 + 0.42 * wind, 0.4 - 0.52 * wind));
    this.coil.quaternion.copy(b.chest.quaternion);
    [b.armL, b.armR].forEach((arm, i) => {
      const fore = i ? b.foreR : b.foreL, [x, y, z] = REST[i ? 'armR' : 'armL'];
      arm.position.copy(from(b.chest, x, y - REST.chest[1], z));
      const hand = (i ? right : left).clone().applyMatrix4(this.gun.matrix), pole = new THREE.Vector3(i ? -0.7 - 0.2 * eyed : 0.45 + 0.35 * lie, -1 + 0.6 * lie + (i ? 0.25 * eyed : 0), 0);
      if (archer && i) pole.set(-1, mix(-0.7, 0.12, taut), -0.55 * taut); // drawn, the elbow is behind the arrow
      if (carry > 0.001) {
        pole.lerp(i ? (tosser ? new THREE.Vector3(-0.4, -0.5, -1) : elbow) : new THREE.Vector3(0.4, -0.5, -1), carry);
        if (archer ? i : !i) {
          const s = 0.5 - (archer ? -0.5 : 0.5) * beat, h = PUMP[0].clone().lerp(PUMP[1], s);
          if (archer) pole.set(-0.4, -0.5, -1);
          hand.lerp(from(b.chest, archer ? -h.x : h.x, h.y - 0.1 * Math.sin(Math.PI * s), h.z), carry); // past the hip in an arc
        }
      }
      const s = i ? -1 : 1;
      // the hand goes around the handle: its wrist is a little closer
      if (blow && (i || moves!.both)) hand.addScaledVector(hand.clone().sub(arm.position).normalize(), -PALM * (i ? 1 : (1 - carry) * (1 - this.lit)));
      // free of the weapon on the back, it stays in front of the body
      if (slung > 0.6) hand.lerp(from(b.chest, mix(0.24, 0.15, this.coilK) * s, mix(0.02, 0.05, this.coilK), mix(0.3, 0.37, this.coilK)), smooth((slung - 0.6) / 0.3));
      if (this.coilK > 0.6 && wind + fling > 0.001) { // the right hand takes the rope back over the shoulder and throws it, the left one points ahead
        hand.lerp(i ? from(b.chest, -0.34, 0.42, -0.1) : from(b.chest, 0.2, 0.2, 0.46), wind);
        hand.lerp(i ? from(b.chest, -0.14, 0.34, 0.56) : from(b.chest, 0.28, -0.05, 0.25), fling);
        pole.lerp(new THREE.Vector3(i ? -1 : 0.6, i ? 0.1 : -1, i ? -0.3 : 0), Math.max(wind, fling));
      }
      if (does && much > 0.001) {
        const to = (x: number, y: number, z: number, k: number, px: number, py: number, pz: number) => {
          hand.lerp(from(b.chest, x, y, z), k * much);
          pole.lerp(new THREE.Vector3(px, py, pz).applyQuaternion(b.chest.quaternion), k * much);
        };
        if (does.guard) pole.lerp(new THREE.Vector3(s, -0.8, 0.1).applyQuaternion(b.chest.quaternion), does.guard * much);
        to(0.1 * s, 0.95, 0.1, does.reach, s, 0, -0.3);
        if (does.stroke && does.hands) to(...does.hands[i], does.stroke, s, -0.2, -0.7);
        if (!i) {
          to(0.62, 0.42, -0.02, does.fling, 0.3, -1, -0.4);
          to(0.5, 0.72, 0.12, does.high, 1, -0.4, 0);
          hand.lerp(new THREE.Vector3(0.36, 0.07, q.back - 0.24), does.prop * much);
        }
      }
      if (holds) {
        // on the edge
        const on = holds.at.hands[i] * this.climbK;
        hand.lerp(new THREE.Vector3((holds.at.hands[1] ? 0.25 : 0.2) * s, holds.top + 0.055, holds.edge - 0.02), on);
        // hanging, the elbows are below; above the edge, they are behind
        const above = smooth((arm.position.y - holds.top) / 0.4);
        pole.lerp(new THREE.Vector3(0.6 * s, mix(-1, -0.1, above), mix(0.1, -1, above)), on);
      }
      if (this.rungs && this.rungK > 0) { // on the rungs, the elbows down and a little out
        const [ahead, up] = this.rungs.hands[i];
        hand.lerp(new THREE.Vector3(this.rungs.apart * s, up, ahead - 0.03), this.rungK);
        pole.lerp(new THREE.Vector3(0.7 * s, -1, 0), this.rungK);
      }
      const [one, two] = bend(arm.position, hand, LENGTH.arm, LENGTH.fore, pole);
      arm.quaternion.setFromUnitVectors(ARM_WAY[i].arm, one);
      fore.position.copy(arm.position).addScaledVector(one, LENGTH.arm);
      fore.quaternion.setFromUnitVectors(ARM_WAY[i].fore, two);
      if (!i) palm.copy(fore.position).addScaledVector(two, LENGTH.fore + PALM);
    });
    if (blow) {
      // the flashlight is in the left hand, or on the belt while that hand is needed
      const held = 1 - smooth(slung / 0.6), ahead = new THREE.Vector3(0, 0, 1);
      const way = this.beam.on ? this.beam.way.clone().applyQuaternion(new THREE.Quaternion().setFromAxisAngle(UP, this.yaw).multiply(this.body.quaternion).invert()) : new THREE.Vector3(0, Math.sin(this.view.up), Math.cos(this.view.up));
      const shown = new THREE.Quaternion().setFromUnitVectors(ahead, way), hangs = b.hips.quaternion.clone().multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2));
      this.lamp.quaternion.copy(hangs).slerp(shown, Math.max(held, this.lit));
      this.lamp.position.copy(from(b.hips, 0.19, -0.03, 0.06)).lerp(palm.addScaledVector(way, 0.08), held);
    }
    const sin = Math.sin(this.hipTurn), cos = Math.cos(this.hipTurn);
    // standing and in the air the feet are placed ahead and behind, walking along the way
    const hinge = new THREE.Vector3(cos, 0, -sin); // the axis of the knees
    const ax = mix(sin, wx, m), az = mix(cos, wz, m), forward = ax * sin + az * cos;
    ([[b.thighL, b.shinL, b.footL], [b.thighR, b.shinR, b.footR]] as const).forEach(([thigh, shin, foot], i) => {
      const [along, up, toes] = q.feet[i], out = (i ? -1 : 1) * (REST.thighL[0] + q.wide);
      thigh.position.copy(from(b.hips, i ? -REST.thighL[0] : REST.thighL[0], 0, 0));
      const to = new THREE.Vector3(out * cos + ax * along, up, -out * sin + az * along);
      const front = (1 - lie) * Math.cos(pitch); // the knees point where the hips do
      const knee = new THREE.Vector3(sin * front + (i ? -1 : 1) * mix(0.12, 1, lie) * cos, -Math.sin(pitch), cos * front - (i ? -1 : 1) * mix(0.12, 1, lie) * sin);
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

import * as THREE from 'three';
import { CONFIG, type FlameConfig } from './config';

/**
 * The flame of a flamethrower, made of glowing cubes, and the small fires it leaves on what it hits. How far it gets is
 * worked out once per frame, so the cubes don't have to look for what is in their way.
 */
const MOST = 3200, SPOTS = 60;
const PER_SECOND = 620; // cubes that leave the nozzle, at 100%
const JOIN = 0.5; // metres between two fires on a surface
const GLOW = 1.8; // so much brighter than white paint they are

/** What a flame does in this frame: where it comes from, its way, and how many metres until it meets something. */
export interface Stream { from: THREE.Vector3; dir: THREE.Vector3; reach: number; hit: boolean }
interface Spot { at: THREE.Vector3; left: number }

const rnd = (a: number, b: number) => a + Math.random() * (b - a);

/** What the look of a fire depends on. */
export type FlameLook = Pick<FlameConfig, 'color1' | 'color2' | 'at2' | 'color3' | 'at3' | 'color4' | 'bright'>;
/** The four colours of the flame from the nozzle to its tip, and where along it the two in the middle are, 0–1. */
export function gradientOf(f: FlameLook): [number, string][] {
  const near = f.at2 / 100, far = Math.max(near, f.at3 / 100);
  return [[0, f.color1], [near, f.color2], [far, f.color3], [1, f.color4]];
}
const STEPS = 64;

export class Flames {
  readonly mesh: THREE.InstancedMesh;
  private n = 0;
  private readonly p = new Float32Array(MOST * 3);
  private readonly v = new Float32Array(MOST * 3);
  /** Of each: age, life, metres until it meets something (below 0: it did), size, shade, turn. */
  private readonly o = new Float32Array(MOST * 6);
  private readonly ramp = new Float32Array((STEPS + 1) * 3);
  private rampOf = '';
  private spots: Spot[] = [];
  private owed = 0;
  private readonly side = new THREE.Vector3();
  private readonly over = new THREE.Vector3();
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly e = new THREE.Euler();
  private readonly at = new THREE.Vector3();
  private readonly size = new THREE.Vector3();
  /** Smoke and sparks belong to the other effects. */
  onSmoke: (x: number, y: number, z: number) => void = () => {};
  onSpark: (x: number, y: number, z: number, v: THREE.Vector3) => void = () => {};
  /** Is there still something at a fire that can burn? */
  holds: (at: THREE.Vector3) => boolean = () => true;

  /** `look`: another fire than that of the flamethrower has its own colours. */
  constructor(scene: THREE.Scene, private readonly look: () => FlameLook = () => CONFIG.weapons.flamethrower) {
    this.mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial(), MOST);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MOST * 3), 3);
    this.mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    scene.add(this.mesh);
    this.clear();
  }

  private colors() {
    const f = this.look(), stops = gradientOf(f), key = `${stops.join()},${f.bright}`;
    if (key === this.rampOf) return;
    this.rampOf = key;
    const c = stops.map(([, hex]) => new THREE.Color(hex)), now = new THREE.Color();
    for (let i = 0; i <= STEPS; i++) {
      const t = i / STEPS;
      let j = 1;
      while (j < 3 && t > stops[j][0]) j++;
      const a = stops[j - 1][0], b = stops[j][0];
      now.copy(c[j - 1]).lerp(c[j], b > a ? THREE.MathUtils.clamp((t - a) / (b - a), 0, 1) : 1).multiplyScalar((GLOW * f.bright) / 100);
      now.toArray(this.ramp, i * 3);
    }
  }
  /** Its colour at a share of its length, for the light it gives. */
  colorAt(t: number, out: THREE.Color): THREE.Color {
    this.colors();
    return out.fromArray(this.ramp, Math.round(t * STEPS) * 3);
  }

  private add(x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number, reach: number, size: number, age = 0) {
    const i = this.n < MOST ? this.n++ : Math.floor(Math.random() * MOST);
    this.p.set([x, y, z], i * 3);
    this.v.set([vx, vy, vz], i * 3);
    this.o.set([age, life, reach, size, rnd(0.82, 1.15), Math.random() * 6], i * 6);
  }

  /** One cube of a fire that something else looks after, see firebomb.ts. */
  puff(x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number, size: number, age: number) {
    this.add(x, y, z, vx, vy, vz, life, Infinity, size, age);
  }

  /** One frame of a flame that shoots. */
  shoot({ from, dir, reach, hit }: Stream, dt: number) {
    const f = CONFIG.weapons.flamethrower, wide = Math.tan(THREE.MathUtils.degToRad(f.width / 2)), size = 0.23 * (f.size / 100);
    this.side.set(-dir.z, 0, dir.x);
    if (this.side.lengthSq() < 1e-4) this.side.set(1, 0, 0);
    this.side.normalize();
    this.over.crossVectors(this.side, dir);
    this.owed += (PER_SECOND * f.amount * dt) / 100;
    for (; this.owed >= 1; this.owed--) {
      const a = rnd(0, 6.283), r = Math.sqrt(Math.random()), speed = f.speed * rnd(0.85, 1.1), life = Math.max(0.3, f.range / speed) * rnd(0.8, 1.05);
      const sx = Math.cos(a) * r, sy = Math.sin(a) * r, d = this.at.copy(dir).addScaledVector(this.side, sx * wide).addScaledVector(this.over, sy * wide).multiplyScalar(speed);
      const ahead = -speed * dt * Math.random(), near = 0.018; // spread over the way of this frame, which update() adds, else they come in puffs
      this.add(from.x + this.side.x * sx * near + (d.x / speed) * ahead, from.y + this.over.y * sy * near + (d.y / speed) * ahead, from.z + this.side.z * sx * near + (d.z / speed) * ahead,
        d.x, d.y, d.z, life, hit ? Math.max(0.001, reach - ahead) : Infinity, size * rnd(0.6, 1.25), ahead / speed);
    }
    const end = this.at.copy(from).addScaledVector(dir, reach * rnd(0.7, 1));
    if (Math.random() < 0.3 * f.smoke * dt) this.onSmoke(end.x, end.y + 0.3, end.z);
    if (Math.random() < 0.5 * f.sparks * dt) {
      const k = rnd(0.2, 0.9) * reach;
      this.onSpark(from.x + dir.x * k, from.y + dir.y * k, from.z + dir.z * k, dir);
    }
  }

  /** Something catches fire at a place, for so many seconds. False if it has been burning there. */
  ignite(at: THREE.Vector3, secs: number): boolean {
    if (secs <= 0) return false;
    const old = this.spots.find((s) => s.at.distanceTo(at) < JOIN);
    if (old) {
      const fresh = old.left < secs - 1;
      old.left = Math.max(old.left, secs);
      return fresh;
    }
    if (this.spots.length >= SPOTS) this.spots.shift();
    this.spots.push({ at: at.clone(), left: secs });
    return true;
  }
  /** The middle of what burns within `far` metres, and how much that is, 0–1. */
  blaze(near: THREE.Vector3, far: number, out: THREE.Vector3): number {
    let sum = 0;
    out.set(0, 0, 0);
    for (const s of this.spots) if (s.at.distanceTo(near) < far) {
      const k = Math.min(1, s.left);
      sum += k;
      out.addScaledVector(s.at, k);
    }
    if (sum > 0) out.divideScalar(sum);
    return Math.min(1, sum / 5);
  }

  private turn = 0;
  update(dt: number) {
    const f = CONFIG.weapons.flamethrower;
    if (this.spots.length) {
      // one of them each frame: what it burned on may be gone
      const s = this.spots[this.turn++ % this.spots.length];
      if (s.left > 0.3 && !this.holds(s.at)) s.left = 0.3;
      for (const s of this.spots) {
        s.left -= dt;
        const k = Math.min(1, s.left);
        if (Math.random() < 34 * dt * k * Math.min(2, f.amount / 100)) this.add(s.at.x + rnd(-0.2, 0.2), s.at.y + rnd(-0.04, 0.12), s.at.z + rnd(-0.2, 0.2), rnd(-0.2, 0.2), rnd(0.8, 1.9), rnd(-0.2, 0.2), rnd(0.35, 0.7), Infinity, 0.17 * (0.5 + 0.5 * k) * Math.sqrt(f.size / 100), 0.08);
        if (Math.random() < 0.02 * f.smoke * dt * k) this.onSmoke(s.at.x, s.at.y + 0.6, s.at.z);
      }
      this.spots = this.spots.filter((s) => s.left > 0);
    }
    if (!this.n && !this.mesh.count) return;
    this.colors();
    const { p, v, o, ramp } = this, colors = this.mesh.instanceColor!.array as Float32Array;
    for (let i = 0; i < this.n; i++) {
      const a = i * 3, b = i * 6;
      o[b] += dt;
      if (o[b] >= o[b + 1]) {
        const last = --this.n;
        p.copyWithin(a, last * 3, last * 3 + 3);
        v.copyWithin(a, last * 3, last * 3 + 3);
        o.copyWithin(b, last * 6, last * 6 + 6);
        i--;
        continue;
      }
      const k = o[b] / o[b + 1];
      let go = dt;
      if (o[b + 2] > 0 && o[b + 2] < Infinity) {
        const speed = Math.hypot(v[a], v[a + 1], v[a + 2]), far = speed * dt;
        if (far >= o[b + 2]) { // it meets something: it spreads over it, and the heat goes up
          go = o[b + 2] / speed;
          o[b + 2] = -1;
        } else o[b + 2] -= far;
      }
      p[a] += v[a] * go;
      p[a + 1] += v[a + 1] * go;
      p[a + 2] += v[a + 2] * go;
      if (go < dt) {
        const speed = Math.hypot(v[a], v[a + 1], v[a + 2]) || 1, dx = v[a] / speed, dy = v[a + 1] / speed, dz = v[a + 2] / speed;
        // back a little, so that it doesn't disappear in there
        p[a] -= dx * 0.08; p[a + 1] -= dy * 0.08; p[a + 2] -= dz * 0.08;
        const x = rnd(-1, 1), y = rnd(-1, 1), z = rnd(-1, 1), into = x * dx + y * dy + z * dz, s = rnd(1.2, 3.8), down = dy < -0.15;
        v[a] = (x - into * dx) * s + (down ? dx * 2 : 0);
        v[a + 1] = down ? rnd(0.3, 1.8) : (y - into * dy) * s + 1.2;
        v[a + 2] = (z - into * dz) * s + (down ? dz * 2 : 0);
      }
      // the air slows it down and tears it apart, and it rises
      const calm = o[b + 2] < 0 ? Math.exp(-3 * dt) : 1, wild = 9 * k * dt;
      v[a] = v[a] * calm + rnd(-wild, wild);
      v[a + 1] = v[a + 1] * calm + rnd(-wild, wild) + 5 * k * dt;
      v[a + 2] = v[a + 2] * calm + rnd(-wild, wild);

      const s = o[b + 3] * (0.14 + 0.86 * Math.min(1, k / 0.45)) * Math.sqrt(Math.min(1, (1 - k) / 0.4)), spin = o[b + 5] + o[b] * 5;
      this.m.compose(this.at.set(p[a], p[a + 1], p[a + 2]), this.q.setFromEuler(this.e.set(spin, spin * 0.7, 0)), this.size.setScalar(s));
      this.mesh.setMatrixAt(i, this.m);
      const c = Math.round(k * STEPS) * 3, shade = o[b + 4];
      colors[a] = ramp[c] * shade;
      colors[a + 1] = ramp[c + 1] * shade;
      colors[a + 2] = ramp[c + 2] * shade;
    }
    this.mesh.count = this.n;
    for (const [q, w] of [[this.mesh.instanceMatrix, 16], [this.mesh.instanceColor!, 3]] as const) {
      q.clearUpdateRanges();
      q.addUpdateRange(0, this.n * w);
      q.needsUpdate = this.n > 0;
    }
  }

  clear() {
    this.n = this.mesh.count = 0;
    this.spots = [];
    this.add(0, -500, 0, 0, 0, 0, 0.3, Infinity, 0.001); // drawn once, so that the shader is ready before the first flame
  }
}

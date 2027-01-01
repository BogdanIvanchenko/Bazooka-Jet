import * as THREE from 'three';
import { Blasts } from './blast';
import { Debris } from './debris';
import { Shockwaves } from './shockwave';
import type { RemovedVoxel } from './voxel';

/** Metres. An empty shell of the shotgun is bigger than the brass of the other guns. */
export const HULL_SIZE = Math.fround(0.05);
/** The same of an empty gas cylinder of the flamethrower. */
export const CYLINDER_SIZE = Math.fround(0.062);

/** Ground height, shared by all particles. */
interface Ground {
  /** Ground below a point (the floor of a tunnel, if it is in one). */
  under(x: number, z: number, y: number): number;
  ceiling(x: number, z: number, r: number, y: number): number;
  /** False if there are no ceilings at all. */
  readonly hollow: boolean;
  /** Sheet that follows the ground, `size` metres to each side. */
  drape(x: number, y: number, z: number, size: number, lift: number): THREE.BufferGeometry;
}

interface PartOpts {
  gravity: number; // m/s² (negative falls, positive rises)
  drag: number; // 1/s velocity decay
  floor: 'bounce' | 'kill' | 'clamp';
  /** Colour over life (0→1), overrides the spawn colour. */
  ramp?: number[];
  /** Boxes instead of cubes: width, height, length. They come to rest lying flat. */
  shape?: [number, number, number];
  /** Seconds they stay after they first touched something. */
  rest?: number;
  /** Seconds to grow from 40% to full size (smoke billows). */
  grow?: number;
  /** They lie flat and don't turn. */
  flat?: boolean;
  /** Drawn as long as the way they fly in so many seconds, like sparks on a photo. */
  streak?: number;
}

/**
 * Pooled cube particles drawn with one InstancedMesh (one draw call for all of
 * them). Everything that flies, burns or smokes in the game is made of these,
 * so effects look like voxels too.
 */
const FORE = new THREE.Vector3(0, 0, 1);
class CubeParticles {
  readonly mesh: THREE.InstancedMesh;
  private readonly max: number;
  private n = 0;
  private p: Float32Array; // x y z
  private v: Float32Array; // vx vy vz
  private r: Float32Array; // rotation x y, spin x y
  private life: Float32Array; // life, maxLife (below 0: touched down), size
  private col: Float32Array;
  private ramp: THREE.Color[] = [];
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly e = new THREE.Euler();
  private readonly pos = new THREE.Vector3();
  private readonly scl = new THREE.Vector3();
  private readonly c = new THREE.Color();
  private readonly fly = new THREE.Vector3();

  constructor(scene: THREE.Scene, max: number, material: THREE.Material, private o: PartOpts, castShadow = false) {
    this.max = max;
    this.mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), material, max);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(max * 3), 3);
    this.mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = castShadow;
    this.p = new Float32Array(max * 3);
    this.v = new Float32Array(max * 3);
    this.r = new Float32Array(max * 4);
    this.life = new Float32Array(max * 3);
    this.col = this.mesh.instanceColor.array as Float32Array;
    if (o.ramp) this.ramp = o.ramp.map((h) => new THREE.Color(h));
    scene.add(this.mesh);
  }

  spawn(x: number, y: number, z: number, vx: number, vy: number, vz: number, color: number, size: number, life: number, spin = 14) {
    let i = this.n;
    if (i >= this.max) i = Math.floor(Math.random() * this.max); // full: recycle a random slot
    else this.n++;
    this.p.set([x, y, z], i * 3);
    this.v.set([vx, vy, vz], i * 3);
    this.r.set([Math.random() * 6, Math.random() * 6, (Math.random() - 0.5) * spin, (Math.random() - 0.5) * spin], i * 4);
    if (this.o.flat) this.r.fill(0, i * 4, i * 4 + 4);
    this.life.set([life, life, size], i * 3);
    this.c.setHex(color);
    this.col[i * 3] = this.c.r;
    this.col[i * 3 + 1] = this.c.g;
    this.col[i * 3 + 2] = this.c.b;
  }

  private kill(i: number) {
    const last = --this.n;
    if (i === last) return;
    this.p.copyWithin(i * 3, last * 3, last * 3 + 3);
    this.v.copyWithin(i * 3, last * 3, last * 3 + 3);
    this.r.copyWithin(i * 4, last * 4, last * 4 + 4);
    this.life.copyWithin(i * 3, last * 3, last * 3 + 3);
    this.col.copyWithin(i * 3, last * 3, last * 3 + 3);
  }

  /** Called when one touches down for the first time. */
  onLand: ((x: number, y: number, z: number, size: number) => void) | null = null;

  /** Called when one falls through the surface of water. */
  onWater: ((x: number, y: number, z: number, size: number) => void) | null = null;

  /** `water`: height of its surface above a point, -Infinity if there is none. */
  update(dt: number, ground: Ground, water?: (x: number, z: number, y: number) => number) {
    if (!this.n && !this.mesh.count) return;
    const { p, v, r, life, o } = this;
    const damp = Math.exp(-o.drag * dt);
    for (let i = 0; i < this.n; i++) {
      life[i * 3] -= dt;
      if (life[i * 3] <= 0) {
        this.kill(i);
        i--;
        continue;
      }
      const size = life[i * 3 + 2];
      v[i * 3] *= damp;
      v[i * 3 + 1] = v[i * 3 + 1] * damp + o.gravity * dt;
      v[i * 3 + 2] *= damp;
      const from = p[i * 3 + 1];
      p[i * 3] += v[i * 3] * dt;
      p[i * 3 + 1] += v[i * 3 + 1] * dt;
      p[i * 3 + 2] += v[i * 3 + 2] * dt;
      let floor = ground.under(p[i * 3], p[i * 3 + 2], from) + size * 0.5;
      if (p[i * 3 + 1] < floor - 0.5) {
        // flew into a cliff: bounce back instead of popping up on top
        p[i * 3] -= v[i * 3] * dt;
        p[i * 3 + 2] -= v[i * 3 + 2] * dt;
        v[i * 3] *= -0.3;
        v[i * 3 + 2] *= -0.3;
        floor = ground.under(p[i * 3], p[i * 3 + 2], from) + size * 0.5;
      }
      if (ground.hollow && v[i * 3 + 1] > 0) {
        const roof = ground.ceiling(p[i * 3], p[i * 3 + 2], 0.01, from) - size * 0.5;
        if (p[i * 3 + 1] > roof) {
          p[i * 3 + 1] = roof;
          v[i * 3 + 1] *= -0.3;
        }
      }
      const falls = life[i * 3 + 1] > 0 && v[i * 3 + 1] < 0;
      if (p[i * 3 + 1] < floor) {
        p[i * 3 + 1] = floor;
        if (o.rest && life[i * 3 + 1] > 0) {
          life[i * 3] = o.rest;
          life[i * 3 + 1] = -o.rest;
          this.onLand?.(p[i * 3], floor - size * 0.5, p[i * 3 + 2], size);
        }
        if (o.shape && v[i * 3 + 1] > -1) { // lies down
          r[i * 4] += (Math.round(r[i * 4] / Math.PI) * Math.PI - r[i * 4]) * Math.min(1, dt * 25);
          r[i * 4 + 2] = 0;
        }
        if (o.floor === 'bounce') {
          v[i * 3 + 1] = Math.abs(v[i * 3 + 1]) * 0.3;
          v[i * 3] *= 0.55;
          v[i * 3 + 2] *= 0.55;
          r[i * 4 + 2] *= 0.5;
          r[i * 4 + 3] *= 0.5;
          if (v[i * 3 + 1] < 0.6) v[i * 3 + 1] = 0;
        } else if (o.floor === 'kill') {
          life[i * 3] = Math.min(life[i * 3], 0.05);
        } else {
          v[i * 3 + 1] = Math.max(0, v[i * 3 + 1]);
        }
      }
      if (falls && water && this.onWater) {
        const top = water(p[i * 3], p[i * 3 + 2], p[i * 3 + 1]);
        if (top > p[i * 3 + 1] && top <= from) this.onWater(p[i * 3], top, p[i * 3 + 2], size);
      }
      r[i * 4] += r[i * 4 + 2] * dt;
      r[i * 4 + 1] += r[i * 4 + 3] * dt;
    }
    const ramp = this.ramp;
    for (let i = 0; i < this.n; i++) {
      const l = life[i * 3], ml = Math.abs(life[i * 3 + 1]), size = life[i * 3 + 2];
      const age = ml - l;
      let k = Math.min(1, l / (o.rest ? 0.2 : Math.min(0.6, ml * 0.5))); // shrink away at the end
      if (o.grow) k *= 0.4 + 0.6 * Math.min(1, age / o.grow);
      this.pos.set(p[i * 3], p[i * 3 + 1], p[i * 3 + 2]);
      this.q.setFromEuler(this.e.set(r[i * 4], r[i * 4 + 1], 0));
      this.scl.setScalar(size * k);
      if (o.shape) this.scl.set(this.scl.x * o.shape[0], this.scl.y * o.shape[1], this.scl.z * o.shape[2]);
      if (o.streak) {
        const speed = this.fly.set(v[i * 3], v[i * 3 + 1], v[i * 3 + 2]).length();
        if (speed > 0.01) this.q.setFromUnitVectors(FORE, this.fly.divideScalar(speed));
        this.scl.z = Math.max(this.scl.z, Math.min(age, o.streak) * speed);
        this.pos.addScaledVector(this.fly, -this.scl.z / 2); // its tip is where it is
      }
      this.m.compose(this.pos, this.q, this.scl);
      this.mesh.setMatrixAt(i, this.m);
      if (ramp.length) {
        const f = Math.min(0.9999, age / ml) * (ramp.length - 1);
        const j = Math.floor(f);
        this.c.copy(ramp[j]).lerp(ramp[j + 1], f - j);
        this.col[i * 3] = this.c.r;
        this.col[i * 3 + 1] = this.c.g;
        this.col[i * 3 + 2] = this.c.b;
      }
    }
    this.mesh.count = this.n;
    // only those in use go to the graphics card
    for (const [a, k] of [[this.mesh.instanceMatrix, 16], [this.mesh.instanceColor!, 3]] as const) {
      a.clearUpdateRanges();
      a.addUpdateRange(0, this.n * k);
      a.needsUpdate = this.n > 0;
    }
  }

  get active() {
    return this.n;
  }

  clear() {
    this.n = 0;
    this.mesh.count = 0;
  }
}

/** Blocky (nearest-filtered) scorch texture: reads as burnt floor voxels. */
function scorchTexture(): THREE.Texture {
  const N = 24;
  const c = document.createElement('canvas');
  c.width = c.height = N;
  const g = c.getContext('2d')!;
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      const d = Math.hypot(x + 0.5 - N / 2, y + 0.5 - N / 2) / (N / 2);
      const a = 1 - d * 1.05 + (Math.random() - 0.5) * 0.45;
      if (a <= 0.05) continue;
      const q = a > 0.6 ? 0.75 : a > 0.3 ? 0.5 : 0.25; // three steps of char
      g.fillStyle = `rgba(0,0,0,${q})`;
      g.fillRect(x, y, 1, 1);
    }
  const t = new THREE.CanvasTexture(c);
  t.magFilter = t.minFilter = THREE.NearestFilter;
  t.generateMipmaps = false;
  return t;
}

/** Pooled point light so the light count (and thus shaders) never changes. */
class FlashLight {
  readonly light: THREE.PointLight;
  t = 0;
  dur = 1;
  peak = 0;
  swells = false;
  turn = 0; // so often it was used
  held = false; // by a fire
  constructor(scene: THREE.Scene, color: number) {
    this.light = new THREE.PointLight(color, 0, 14, 1.6);
    scene.add(this.light);
  }
  /** `swells`: it isn't bright at once. */
  fire(pos: THREE.Vector3, peak: number, dur: number, swells = false) {
    this.swells = swells;
    this.held = false;
    this.turn++;
    this.light.position.copy(pos);
    this.peak = peak;
    this.dur = dur;
    this.t = dur;
  }
  update(dt: number) {
    this.t = Math.max(0, this.t - dt);
    const k = this.t / this.dur;
    this.light.intensity = this.peak * k * k * (this.swells ? Math.min(1, 0.1 + (1 - k) * 5) : 1);
  }
}

const rnd = (a: number, b: number) => a + Math.random() * (b - a);
const tone = new THREE.Color();
/** Random unit vector. */
function dirOnSphere(out: THREE.Vector3): THREE.Vector3 {
  const u = Math.random() * 2 - 1, t = Math.random() * Math.PI * 2, s = Math.sqrt(1 - u * u);
  return out.set(s * Math.cos(t), u, s * Math.sin(t));
}

export class Effects {
  readonly debris: Debris;
  readonly sparks: CubeParticles;
  readonly fire: CubeParticles;
  readonly streaks: CubeParticles; // out of a pistol
  readonly blasts: Blasts;
  readonly shockwaves = new Shockwaves();
  readonly dust: CubeParticles;
  readonly drops: CubeParticles;
  readonly foam: CubeParticles; // rings of it that run out over the water
  private later: { wait: number; run: () => void }[] = []; // the rest of a big splash
  /** Height of the water at a place, -Infinity if there is none. `y` is that of the ground there. */
  water: (x: number, z: number, y: number) => number = () => -Infinity;
  readonly cases: CubeParticles;
  readonly mags: CubeParticles;
  /** What cases and magazines fall on: also walls, rocks and objects. */
  surface: ((x: number, z: number, y: number) => number) | null = null;
  private scene: THREE.Scene;
  readonly scorchMat = new THREE.MeshBasicMaterial({ map: scorchTexture(), transparent: true, depthWrite: false }); // of all scorch marks
  private scorches: { mesh: THREE.Mesh; x: number; y: number; z: number; size: number; lift: number; dirty: boolean }[] = [];
  private scorchCount = 0;
  private flashes: FlashLight[];
  private flashIdx = 0;
  private d = new THREE.Vector3();
  /** Screen shake "trauma" 0..1, read by the camera. */
  trauma = 0;
  /** Called for every explosion. */
  onBlast: ((at: THREE.Vector3, radius: number, grenade: boolean) => void) | null = null;
  /** Where the player is. */
  readonly ear = new THREE.Vector3();
  ground: Ground = { under: () => 0, ceiling: () => Infinity, hollow: false, drape: () => new THREE.BufferGeometry() };
  /** Size of the cubes knocked out of targets, metres. */
  voxel = 1 / 12;

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.debris = new Debris(scene, 8000);
    this.sparks = new CubeParticles(
      scene, 800,
      new THREE.MeshBasicMaterial({ blending: THREE.AdditiveBlending, transparent: true, depthWrite: false }),
      { gravity: -22, drag: 0, floor: 'kill' },
    );
    // muzzle flashes: white-hot → orange → red → soot
    this.fire = new CubeParticles(
      scene, 400, new THREE.MeshBasicMaterial({ toneMapped: false }),
      { gravity: 5, drag: 4.5, floor: 'clamp', ramp: [0xfff8e0, 0xffd060, 0xff8a1a, 0xd8400c, 0x5a1c0c, 0x241a16] },
    );
    this.streaks = new CubeParticles(
      scene, 160, new THREE.MeshBasicMaterial({ toneMapped: false }),
      { gravity: -5, drag: 3.5, floor: 'kill', ramp: [0xfff0b0, 0xffc040, 0xff8a1a, 0xe0500c], streak: 0.045 },
    );
    this.blasts = new Blasts(scene);
    this.dust = new CubeParticles(scene, 800, new THREE.MeshLambertMaterial(), { gravity: -3, drag: 3.2, floor: 'clamp', grow: 0.15 });
    this.drops = new CubeParticles(scene, 2500, new THREE.MeshLambertMaterial(), { gravity: -14, drag: 0.4, floor: 'kill' });
    this.foam = new CubeParticles(scene, 900, new THREE.MeshLambertMaterial(), { gravity: 0, drag: 1.8, floor: 'clamp', shape: [1, 0.5, 1], flat: true, grow: 0.12 });
    this.cases = new CubeParticles(scene, 500, new THREE.MeshLambertMaterial({ emissive: 0x3a2408 }), { gravity: -16, drag: 0.2, floor: 'bounce', shape: [1, 1, 2.6], rest: 3 }, true);
    this.mags = new CubeParticles(scene, 60, new THREE.MeshLambertMaterial(), { gravity: -16, drag: 0, floor: 'bounce', shape: [1.5, 1, 3.5], rest: 3 }, true);
    this.flashes = [new FlashLight(scene, 0xffa040), new FlashLight(scene, 0xffa040)];
  }

  /** Voxels knocked out by a bullet or blast fly away from `from`. */
  voxelDebris(removed: RemovedVoxel[], from: THREE.Vector3, force: number, maxCount = 400) {
    const step = Math.max(1, removed.length / maxCount);
    for (let f = 0; f < removed.length; f += step) {
      const r = removed[Math.floor(f)];
      let dx = r.x - from.x, dy = r.y - from.y, dz = r.z - from.z;
      const len = Math.hypot(dx, dy, dz) || 1;
      dx /= len; dy /= len; dz /= len;
      const sp = force * (0.4 + Math.random() * 0.8);
      const size = this.voxel * (step > 1.5 ? 1.3 : 0.95);
      this.debris.spawn(
        r.x, r.y, r.z,
        dx * sp + (Math.random() - 0.5) * 2,
        Math.abs(dy) * sp * 0.6 + 2 + Math.random() * force * 0.5,
        dz * sp + (Math.random() - 0.5) * 2,
        r.color, size, 2.5 + Math.random() * 2.5,
      );
    }
  }

  sparkBurst(pos: THREE.Vector3, normal: THREE.Vector3, count: number, color = 0xffc060) {
    for (let i = 0; i < count; i++) {
      const sp = 3 + Math.random() * 6;
      this.sparks.spawn(
        pos.x, pos.y, pos.z,
        (normal.x + (Math.random() - 0.5) * 1.6) * sp,
        (normal.y + Math.random() * 0.8) * sp,
        (normal.z + (Math.random() - 0.5) * 1.6) * sp,
        color, 0.04 + Math.random() * 0.03, 0.15 + Math.random() * 0.2,
      );
    }
  }

  /** One voxel of something that falls apart. */
  chip(p: THREE.Vector3, vx: number, vy: number, vz: number, color: number, size: number) {
    this.debris.spawn(p.x, p.y, p.z, vx, vy, vz, color, size, rnd(2.5, 5), 8);
  }
  /** Something heavy hits the ground: the closer, the more the view shakes. */
  thud(p: THREE.Vector3, force: number) {
    this.trauma = Math.min(1, Math.max(this.trauma, Math.min(0.45, this.trauma + force / (1 + p.distanceTo(this.ear) / 8))));
  }

  /** A few grey dust cubes kicked out along `dir`. */
  dustBurst(pos: THREE.Vector3, dir: THREE.Vector3, count: number, speed: number, color = 0x8a8478, size = 0.07) {
    for (let i = 0; i < count; i++) {
      dirOnSphere(this.d).multiplyScalar(0.7).add(dir);
      const sp = speed * rnd(0.5, 1.1);
      const shade = rnd(0.85, 1.1);
      const c = new THREE.Color(color).multiplyScalar(shade).getHex();
      this.dust.spawn(pos.x, pos.y, pos.z, this.d.x * sp, this.d.y * sp, this.d.z * sp, c, size * rnd(0.7, 1.4), rnd(0.35, 0.7), 6);
    }
  }

  /** Drops thrown up from the water at `pos`. */
  splash(pos: THREE.Vector3, color: number, count: number, speed: number, spread = 0.1) {
    const base = new THREE.Color(color).lerp(new THREE.Color(0xffffff), 0.55), c = new THREE.Color();
    for (let i = 0; i < count; i++) {
      const a = rnd(0, Math.PI * 2), out = rnd(0, 0.45) * speed;
      c.copy(base).multiplyScalar(rnd(0.75, 1.1));
      this.drops.spawn(pos.x + Math.cos(a) * spread * rnd(0, 1), pos.y + 0.03, pos.z + Math.sin(a) * spread * rnd(0, 1),
        Math.cos(a) * out, speed * rnd(0.4, 1), Math.sin(a) * out, c.getHex(), rnd(0.04, 0.09), rnd(0.35, 0.75), 6);
    }
  }

  /** One drop: from a place, so fast to the side and up. It lives until it is back. */
  private drop(p: THREE.Vector3, off: number, a: number, out: number, up: number, base: THREE.Color, size: number, lean = 0, along = 0) {
    const c = tone.copy(base).multiplyScalar(rnd(0.78, 1.1)).getHex(), x = Math.cos(a), z = Math.sin(a);
    this.drops.spawn(p.x + x * off, p.y + 0.02 + size * 0.7, p.z + z * off, x * out + Math.sin(along) * lean, up, z * out + Math.cos(along) * lean, c, size, Math.max(0.3, up / 6.2), 6);
  }
  /** A ring of foam that runs out over the water and slows down. */
  private ring(p: THREE.Vector3, count: number, from: number, speed: number, base: THREE.Color, size: number, life: number) {
    const turn = rnd(0, 6.283);
    for (let i = 0; i < count; i++) {
      const a = turn + ((i + rnd(-0.3, 0.3)) / count) * 6.283, v = speed * rnd(0.88, 1.08), x = Math.cos(a), z = Math.sin(a);
      this.foam.spawn(p.x + x * from, p.y + rnd(0.02, 0.06), p.z + z * from, x * v, 0, z * v, tone.copy(base).multiplyScalar(rnd(0.85, 1.08)).getHex(), size * rnd(0.7, 1.3), life * rnd(0.75, 1.1), 0);
    }
  }
  /** A bullet goes into the water, flying along `dir`: a thin jet shoots up, a small crown opens around it, and a ring runs out. `k` 1 is a rifle. */
  waterHit(p: THREE.Vector3, dir: THREE.Vector3, color: number, k = 1) {
    const base = new THREE.Color(color).lerp(new THREE.Color(0xffffff), 0.72), along = Math.atan2(dir.x, dir.z), flat = Math.hypot(dir.x, dir.z), tall = rnd(4.4, 6.2) * Math.sqrt(k);
    for (let i = 0; i < 15; i++) {
      const s = (i + Math.random()) / 15; // the higher, the thinner
      this.drop(p, rnd(0, 0.05), rnd(0, 6.283), rnd(0, 0.3), tall * (0.3 + 0.7 * s), base, 0.1 - 0.055 * s, flat * 0.7 * s, along);
    }
    for (let i = 0; i < 12; i++) this.drop(p, 0.07, (i / 12) * 6.283 + rnd(-0.2, 0.2), rnd(0.9, 1.7) * k, rnd(1.7, 2.8) * Math.sqrt(k), base, rnd(0.04, 0.075));
    this.ring(p, 14, 0.1, 1.5 * k, base, 0.1, 0.65);
  }
  /** Something explodes in the water, `r` metres wide: a wide crown first, then a column rises out of the middle. It falls back, and that splashes once more. */
  waterBlast(p: THREE.Vector3, color: number, r: number) {
    const base = new THREE.Color(color).lerp(new THREE.Color(0xffffff), 0.72), k = Math.sqrt(r / 2.2), at = p.clone();
    const column = (count: number, tall: number) => {
      for (let i = 0; i < count; i++) {
        const s = Math.random();
        this.drop(at, r * 0.3 * Math.sqrt(Math.random()), rnd(0, 6.283), rnd(0, 1.5) * (1.25 - s) * k, tall * k * (0.3 + 0.7 * s), base, rnd(0.11, 0.24) * (1.15 - 0.5 * s) * k);
      }
    };
    for (let i = 0; i < 170; i++) {
      const s = Math.random();
      this.drop(at, r * rnd(0.35, 0.55), rnd(0, 6.283), rnd(2.2, 4.6) * k * (1.2 - 0.5 * s), (2.5 + 4.5 * s) * k, base, rnd(0.07, 0.17) * k);
    }
    this.ring(at, 90, r * 0.4, 6.5 * k, base, 0.22, 1.3);
    column(90, 9);
    this.later.push(
      { wait: 0.06, run: () => column(100, 11.5) },
      { wait: 0.14, run: () => column(70, 10) },
      { wait: 0.22, run: () => this.ring(at, 60, r * 0.3, 4.2 * k, base, 0.18, 1.3) },
      { wait: 1.25 * k, run: () => {
        this.ring(at, 50, r * 0.25, 3 * k, base, 0.17, 1.1);
        for (let i = 0; i < 70; i++) this.drop(at, r * 0.45 * Math.sqrt(Math.random()), rnd(0, 6.283), rnd(0.2, 1.6), rnd(1.5, 3.6) * k, base, rnd(0.05, 0.12));
      } },
    );
  }

  /** Where a round stops on the floor (at the crosshair). */
  groundPuff(pos: THREE.Vector3) {
    this.dustBurst(pos, new THREE.Vector3(0, 1, 0), 5, 2.2);
    this.sparkBurst(pos, new THREE.Vector3(0, 1, 0), 3, 0xffd080);
  }

  impact(pos: THREE.Vector3, normal: THREE.Vector3) {
    this.sparkBurst(pos, normal, 6);
    this.dustBurst(pos.clone().addScaledVector(normal, 0.08), normal, 5, 2.5);
  }

  /** Muzzle flash: a handful of white-hot cubes that burn out in a few frames. `k` 1 is an ordinary one. */
  muzzle(pos: THREE.Vector3, dir?: THREE.Vector3, k = 1) {
    for (let i = Math.round(4 * k); i > 0; i--) {
      dirOnSphere(this.d).multiplyScalar(0.8);
      if (dir) this.d.addScaledVector(dir, 2.5);
      this.fire.spawn(pos.x, pos.y, pos.z, this.d.x * 3, this.d.y * 3, this.d.z * 3, 0xffffff, rnd(0.05, 0.1) * Math.sqrt(k), rnd(0.04, 0.08), 20);
    }
  }

  /** The fire of a pistol shot: a ball that bursts upwards over the muzzle, a smaller one in front of it, and sparks that fly ahead. `k` 1 is its normal size. */
  fireball(pos: THREE.Vector3, dir: THREE.Vector3, k = 1) {
    if (k <= 0) return;
    const { d } = this;
    for (let i = 0; i < 46; i++) {
      const ball = i < 32, r = Math.cbrt(Math.random()), along = ball ? -0.03 : 0.09;
      dirOnSphere(d).multiplyScalar(r);
      const x = pos.x + (dir.x * along + d.x * 0.05) * k, y = pos.y + (dir.y * along + (ball ? 0.07 : 0) + d.y * 0.05) * k, z = pos.z + (dir.z * along + d.z * 0.05) * k;
      const go = (ball ? 1.5 : 1) * k, ahead = (ball ? 0.2 : 1.6) * k;
      this.fire.spawn(x, y, z, d.x * go + dir.x * ahead, d.y * go + dir.y * ahead + (ball ? 1.1 * k : 0), d.z * go + dir.z * ahead, 0xffffff, rnd(0.05, 0.1) * (1.25 - 0.6 * r) * k, rnd(0.1, 0.21) * (1.2 - 0.4 * r), 10);
    }
    for (let i = 0; i < 9; i++) {
      const sp = rnd(5, 11) * Math.sqrt(k);
      dirOnSphere(d).multiplyScalar(0.22).add(dir);
      this.streaks.spawn(pos.x, pos.y, pos.z, d.x * sp, d.y * sp + rnd(0, 1.4), d.z * sp, 0xffffff, rnd(0.008, 0.014), rnd(0.14, 0.34), 0);
    }
  }

  /** Flames and smoke on a body of this height that is on fire. */
  alight(p: THREE.Vector3, tall: number, dt: number) {
    for (let n = 70 * dt + Math.random(); n >= 1; n--) {
      const a = rnd(0, 6.283), r = rnd(0.08, 0.3), y = p.y + rnd(0.1, 0.9) * tall;
      if (Math.random() < 0.85) this.fire.spawn(p.x + Math.cos(a) * r, y, p.z + Math.sin(a) * r, rnd(-0.4, 0.4), rnd(0.6, 1.8), rnd(-0.4, 0.4), 0xffffff, rnd(0.05, 0.11), rnd(0.2, 0.45), 12);
      else this.dust.spawn(p.x, p.y + tall, p.z, rnd(-0.4, 0.4), rnd(1.2, 2.2), rnd(-0.4, 0.4), 0x3a3634, rnd(0.06, 0.12), rnd(0.5, 1), 6);
    }
  }

  /** The empty case of a shot: thrown out to the right of someone who looks along `yaw` and moves at vx, vz. */
  cartridge(at: THREE.Vector3, yaw: number, vx = 0, vz = 0, big = false, shell = false) {
    const s = Math.sin(yaw), c = Math.cos(yaw), right = rnd(1.4, 2.4), back = rnd(0, 0.8);
    this.cases.spawn(at.x, at.y, at.z, vx - c * right - s * back, rnd(1.6, 2.6), vz + s * right - c * back, shell ? 0xb5301f : big ? 0xe0b04e : 0xd29a3c, shell ? HULL_SIZE : big ? 0.042 : 0.036, 6, 40);
  }

  /** An empty magazine that falls out of a weapon. */
  magazine(at: THREE.Vector3, vx = 0, vz = 0, tank = false, box = false) {
    if (tank) return this.mags.spawn(at.x, at.y, at.z, vx * 0.6 + rnd(-0.3, 0.3), -0.5, vz * 0.6 + rnd(-0.3, 0.3), 0x8f8c82, CYLINDER_SIZE, 6, 5); // of a flamethrower
    this.mags.spawn(at.x, at.y, at.z, vx * 0.6 + rnd(-0.3, 0.3), -0.5, vz * 0.6 + rnd(-0.3, 0.3), box ? 0x59603c : 0x6b7480, box ? 0.075 : 0.046, 6, 8); // `box`: of a machine gun
  }

  /** Fireball, burning pieces, a ring of dust (blast.ts), sparks and a scorch. `wet`, 0–1: how much water smothers the fire. `grenade`: it sounds different. */
  explosion(pos: THREE.Vector3, radius: number, wet = 0, grenade = false) {
    const floor = this.ground.under(pos.x, pos.z, pos.y);
    this.blasts.fire(pos, radius * (1 - 0.86 * wet), this.ground, this.surface ?? ((x, z, y) => this.ground.under(x, z, y)));
    this.shockwaves.fire(pos, radius, this.ground.hollow ? this.ground.ceiling(pos.x, pos.z, 0.1, pos.y) + 0.1 : Infinity);
    this.sparkBurst(pos, new THREE.Vector3(0, 0.6, 0), Math.round(60 * (1 - 0.8 * wet)), 0xffa040);
    this.scorch(pos, radius * 1.1);
    const f = this.flashes[this.flashIdx++ % this.flashes.length];
    f.fire(pos.clone().setY(Math.max(floor + 1.5, pos.y + 1)), 60 * radius, 0.9);
    this.trauma = Math.min(1, this.trauma + 0.35 + radius * 0.1);
    this.onBlast?.(pos, radius, grenade);
  }

  /** Light of a fire, for this frame, unless explosions need it. `was` is what this gave back for the same fire before. */
  glow(at: THREE.Vector3, power: number, was: number): number {
    const mine = this.flashes[was]?.held ? was : this.flashes.findIndex((q) => q.t <= 0), f = this.flashes[mine];
    if (!f) return -1;
    f.fire(at, power, 0.25);
    f.held = true;
    return mine;
  }

  /** Light of something that glows and flies. Returns what moves it, as long as nothing else needs the light. */
  glide(at: THREE.Vector3, peak: number, dur: number): (to: THREE.Vector3) => void {
    const f = this.flashes.find((q) => q.t <= 0 || q.swells);
    if (!f) return () => {};
    f.fire(at, peak, dur, true);
    const { turn } = f;
    return (to) => void (f.turn === turn && f.light.position.copy(to));
  }

  /** A burnt place on the ground. It stays, but the oldest ones go. */
  scorch(pos: THREE.Vector3, size: number) {
    const mesh = new THREE.Mesh(new THREE.BufferGeometry(), this.scorchMat);
    mesh.renderOrder = 1;
    this.scene.add(mesh);
    mesh.userData.underWater = true; // it is on the ground, not on the surface
    this.scorches.push({ mesh, x: pos.x, y: pos.y, z: pos.z, size, lift: 0.015 + (this.scorchCount++ % 40) * 0.0005, dirty: true });
    const own = this.scorches.filter((s) => s.mesh.material === this.scorchMat);
    if (own.length > 40) {
      this.dropScorch(own[0].mesh);
      this.scorches.splice(this.scorches.indexOf(own[0]), 1);
    }
  }
  /** Ground below burned grass, see wildfire.ts. It stays. */
  burnt(pos: THREE.Vector3, size: number, mat: THREE.Material) {
    const mesh = new THREE.Mesh(new THREE.BufferGeometry(), mat);
    mesh.renderOrder = 1;
    this.scene.add(mesh);
    mesh.userData.underWater = true;
    this.scorches.push({ mesh, x: pos.x, y: pos.y, z: pos.z, size, lift: 0.012, dirty: true });
  }

  /** Removes every particle, flash and scorch mark at once. */
  clear() {
    for (const p of [this.debris, this.sparks, this.fire, this.streaks, this.dust, this.drops, this.foam, this.cases, this.mags]) p.clear();
    this.later = [];
    this.blasts.clear();
    this.shockwaves.clear();
    for (const f of this.flashes) f.light.intensity = f.t = 0;
    this.trauma = 0;
    this.clearScorches();
  }

  private dropScorch(m: THREE.Mesh) {
    this.scene.remove(m);
    m.geometry.dispose();
  }

  clearScorches() {
    for (const s of this.scorches) this.dropScorch(s.mesh);
    this.scorches = [];
  }

  /** The ground around p may have changed: scorch marks there follow it. */
  groundChanged(p: THREE.Vector3, r: number) {
    for (const s of this.scorches) if (Math.abs(p.x - s.x) < s.size + r && Math.abs(p.z - s.z) < s.size + r) s.dirty = true;
  }

  /** Pieces of a wall that lost their support drop down. */
  crumble(fallen: RemovedVoxel[], maxCount = 1200) {
    const step = Math.max(1, fallen.length / maxCount);
    for (let f = 0; f < fallen.length; f += step) {
      const r = fallen[Math.floor(f)];
      this.debris.spawn(r.x, r.y, r.z, rnd(-0.8, 0.8), rnd(-1, 0.4), rnd(-0.8, 0.8), r.color, this.voxel * (step > 1.5 ? 1.3 : 0.95), rnd(2.5, 5), 6);
    }
  }

  update(dt: number) {
    for (const s of this.scorches) {
      if (!s.dirty) continue;
      s.dirty = false;
      s.mesh.geometry.dispose();
      s.mesh.geometry = this.ground.drape(s.x, s.y, s.z, s.size, s.lift);
    }
    this.debris.update(dt, this.ground);
    this.sparks.update(dt, this.ground);
    this.fire.update(dt, this.ground);
    this.streaks.update(dt, this.ground);
    this.blasts.update(dt);
    this.shockwaves.update(dt);
    this.dust.update(dt, this.ground);
    const g = this.ground, pools: Ground = { under: (x, z, y) => {
      const h = g.under(x, z, y);
      return Math.max(h, this.water(x, z, h));
    }, ceiling: (x, z, r, y) => g.ceiling(x, z, r, y), hollow: g.hollow, drape: (...a) => g.drape(...a) };
    const due = this.later.filter((q) => (q.wait -= dt) <= 0);
    if (due.length) this.later = this.later.filter((q) => q.wait > 0);
    for (const q of due) q.run();
    this.drops.update(dt, pools);
    this.foam.update(dt, g);
    const { surface } = this, on: Ground = surface ? { under: surface, ceiling: (x, z, r, y) => g.ceiling(x, z, r, y), hollow: g.hollow, drape: (...a) => g.drape(...a) } : g;
    this.cases.update(dt, on, this.water);
    this.mags.update(dt, on, this.water);
    for (const f of this.flashes) f.update(dt);
    this.trauma = Math.max(0, this.trauma - dt * 1.4);
  }
}

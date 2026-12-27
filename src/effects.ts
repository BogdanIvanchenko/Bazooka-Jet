import * as THREE from 'three';
import type { RemovedVoxel } from './voxel';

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
}

/**
 * Pooled cube particles drawn with one InstancedMesh (one draw call for all of
 * them). Everything that flies, burns or smokes in the game is made of these,
 * so effects look like voxels too.
 */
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

  update(dt: number, ground: Ground) {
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
      if (p[i * 3 + 1] < floor) {
        p[i * 3 + 1] = floor;
        if (o.rest && life[i * 3 + 1] > 0) {
          life[i * 3] = o.rest;
          life[i * 3 + 1] = -o.rest;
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
    this.mesh.instanceMatrix.needsUpdate = true;
    this.mesh.instanceColor!.needsUpdate = true;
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
  constructor(scene: THREE.Scene, color: number) {
    this.light = new THREE.PointLight(color, 0, 14, 1.6);
    scene.add(this.light);
  }
  fire(pos: THREE.Vector3, peak: number, dur: number) {
    this.light.position.copy(pos);
    this.peak = peak;
    this.dur = dur;
    this.t = dur;
  }
  update(dt: number) {
    this.t = Math.max(0, this.t - dt);
    const k = this.t / this.dur;
    this.light.intensity = this.peak * k * k;
  }
}

const rnd = (a: number, b: number) => a + Math.random() * (b - a);
/** Random unit vector. */
function dirOnSphere(out: THREE.Vector3): THREE.Vector3 {
  const u = Math.random() * 2 - 1, t = Math.random() * Math.PI * 2, s = Math.sqrt(1 - u * u);
  return out.set(s * Math.cos(t), u, s * Math.sin(t));
}

export class Effects {
  readonly debris: CubeParticles;
  readonly sparks: CubeParticles;
  readonly fire: CubeParticles;
  readonly smoke: CubeParticles;
  readonly dust: CubeParticles;
  readonly drops: CubeParticles;
  readonly cases: CubeParticles;
  readonly mags: CubeParticles;
  /** What cases and magazines fall on: also walls, rocks and objects. */
  surface: ((x: number, z: number, y: number) => number) | null = null;
  private scene: THREE.Scene;
  private scorchTex = scorchTexture();
  private scorches: { mesh: THREE.Mesh; x: number; y: number; z: number; size: number; lift: number; dirty: boolean }[] = [];
  private scorchCount = 0;
  private flashes: FlashLight[];
  private flashIdx = 0;
  private d = new THREE.Vector3();
  /** Screen shake "trauma" 0..1, read by the camera. */
  trauma = 0;
  ground: Ground = { under: () => 0, ceiling: () => Infinity, hollow: false, drape: () => new THREE.BufferGeometry() };
  /** Size of the cubes knocked out of targets, metres. */
  voxel = 1 / 12;

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.debris = new CubeParticles(scene, 8000, new THREE.MeshLambertMaterial(), { gravity: -22, drag: 0, floor: 'bounce' }, true);
    this.sparks = new CubeParticles(
      scene, 800,
      new THREE.MeshBasicMaterial({ blending: THREE.AdditiveBlending, transparent: true, depthWrite: false }),
      { gravity: -22, drag: 0, floor: 'kill' },
    );
    // fireball cubes: white-hot → orange → red → soot
    this.fire = new CubeParticles(
      scene, 2000, new THREE.MeshBasicMaterial({ toneMapped: false }),
      { gravity: 5, drag: 4.5, floor: 'clamp', ramp: [0xfff8e0, 0xffd060, 0xff8a1a, 0xd8400c, 0x5a1c0c, 0x241a16] },
    );
    this.smoke = new CubeParticles(scene, 900, new THREE.MeshLambertMaterial(), { gravity: 1.4, drag: 1.6, floor: 'clamp', grow: 0.6 });
    this.dust = new CubeParticles(scene, 2000, new THREE.MeshLambertMaterial(), { gravity: -3, drag: 3.2, floor: 'clamp', grow: 0.15 });
    this.drops = new CubeParticles(scene, 1500, new THREE.MeshLambertMaterial(), { gravity: -14, drag: 0.4, floor: 'kill' });
    this.cases = new CubeParticles(scene, 500, new THREE.MeshLambertMaterial({ emissive: 0x3a2408 }), { gravity: -16, drag: 0.2, floor: 'bounce', shape: [1, 1, 2.6], rest: 3 }, true);
    this.mags = new CubeParticles(scene, 60, new THREE.MeshLambertMaterial(), { gravity: -16, drag: 0, floor: 'bounce', shape: [1.5, 1, 3.5], rest: 3 }, true);
    this.flashes = [new FlashLight(scene, 0xffa040), new FlashLight(scene, 0xffa040)];
  }

  /** Voxels knocked out by a bullet, slide or blast fly away from `from`. */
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

  /** Where a round stops on the floor (at the crosshair). */
  groundPuff(pos: THREE.Vector3) {
    this.dustBurst(pos, new THREE.Vector3(0, 1, 0), 5, 2.2);
    this.sparkBurst(pos, new THREE.Vector3(0, 1, 0), 3, 0xffd080);
  }

  impact(pos: THREE.Vector3, normal: THREE.Vector3) {
    this.sparkBurst(pos, normal, 6);
    this.dustBurst(pos.clone().addScaledVector(normal, 0.08), normal, 5, 2.5);
  }

  /** Muzzle flash: a handful of white-hot cubes that burn out in a few frames. */
  muzzle(pos: THREE.Vector3, dir?: THREE.Vector3) {
    for (let i = 0; i < 4; i++) {
      dirOnSphere(this.d).multiplyScalar(0.8);
      if (dir) this.d.addScaledVector(dir, 2.5);
      this.fire.spawn(pos.x, pos.y, pos.z, this.d.x * 3, this.d.y * 3, this.d.z * 3, 0xffffff, rnd(0.05, 0.1), rnd(0.04, 0.08), 20);
    }
  }

  /** The empty case of a shot: thrown out to the right of someone who looks along `yaw` and moves at vx, vz. */
  cartridge(at: THREE.Vector3, yaw: number, vx = 0, vz = 0, big = false) {
    const s = Math.sin(yaw), c = Math.cos(yaw), right = rnd(1.4, 2.4), back = rnd(0, 0.8);
    this.cases.spawn(at.x, at.y, at.z, vx - c * right - s * back, rnd(1.6, 2.6), vz + s * right - c * back, big ? 0xe0b04e : 0xd29a3c, big ? 0.042 : 0.036, 6, 40);
  }

  /** An empty magazine that falls out of a weapon. */
  magazine(at: THREE.Vector3, vx = 0, vz = 0) {
    this.mags.spawn(at.x, at.y, at.z, vx * 0.6 + rnd(-0.3, 0.3), -0.5, vz * 0.6 + rnd(-0.3, 0.3), 0x6b7480, 0.046, 6, 8);
  }

  /** Voxel explosion: hot core, fireball, soot cubes, a dust shockwave, sparks and a scorch. */
  explosion(pos: THREE.Vector3, radius: number) {
    const sz = radius / 2.4;
    const floor = this.ground.under(pos.x, pos.z, pos.y);
    // core flash: a few big white-hot blocks
    for (let i = 0; i < 8; i++) {
      dirOnSphere(this.d).multiplyScalar(radius * 0.18);
      this.fire.spawn(pos.x + this.d.x, pos.y + Math.abs(this.d.y), pos.z + this.d.z, 0, 1, 0, 0, rnd(0.45, 0.7) * sz, rnd(0.1, 0.16), 4);
    }
    // fireball: cubes thrown out, braked by drag so they bloom to ~radius and hang
    const n = Math.round(65 * radius);
    for (let i = 0; i < n; i++) {
      dirOnSphere(this.d);
      this.d.y = Math.abs(this.d.y) * 0.8 + 0.12;
      const sp = radius * rnd(2.2, 5.2);
      const off = rnd(0, 0.35) * radius;
      this.fire.spawn(
        pos.x + this.d.x * off, Math.max(floor + 0.1, pos.y + this.d.y * off), pos.z + this.d.z * off,
        this.d.x * sp, this.d.y * sp, this.d.z * sp,
        0, rnd(0.12, 0.34) * sz, rnd(0.35, 0.8), 8,
      );
    }
    // smoke: dark cubes rolling up after the fire
    for (let i = 0; i < Math.round(12 * radius); i++) {
      dirOnSphere(this.d);
      this.d.y = Math.abs(this.d.y);
      const off = rnd(0.1, 0.6) * radius;
      const g = rnd(0.06, 0.13); // lit cubes: keep them dark so they read as soot
      const c = new THREE.Color(g, g * 0.94, g * 0.88).getHex();
      this.smoke.spawn(
        pos.x + this.d.x * off, Math.max(floor + 0.2, pos.y + this.d.y * off * 0.6), pos.z + this.d.z * off,
        this.d.x * rnd(1, 2.5), rnd(0.8, 2.4), this.d.z * rnd(1, 2.5),
        c, rnd(0.22, 0.45) * sz, rnd(1.4, 2.8), 2,
      );
    }
    // shockwave: a ring of floor dust racing outwards
    const ring = Math.round(26 * radius);
    for (let i = 0; i < ring; i++) {
      const a = (i / ring) * Math.PI * 2 + rnd(-0.05, 0.05);
      const sp = radius * rnd(5.5, 8);
      this.dust.spawn(
        pos.x + Math.cos(a) * 0.3, floor + 0.08, pos.z + Math.sin(a) * 0.3,
        Math.cos(a) * sp, rnd(0.3, 1.6), Math.sin(a) * sp,
        new THREE.Color(0x8a8274).multiplyScalar(rnd(0.8, 1.1)).getHex(), rnd(0.08, 0.17), rnd(0.5, 0.9), 6,
      );
    }
    this.sparkBurst(pos, new THREE.Vector3(0, 0.6, 0), 60, 0xffa040);
    // scorch mark (kept, oldest recycled)
    const scMat = new THREE.MeshBasicMaterial({ map: this.scorchTex, transparent: true, depthWrite: false });
    const mesh = new THREE.Mesh(new THREE.BufferGeometry(), scMat);
    mesh.renderOrder = 1;
    this.scene.add(mesh);
    mesh.userData.underWater = true; // it is on the ground, not on the surface
    this.scorches.push({ mesh, x: pos.x, y: pos.y, z: pos.z, size: radius * 1.1, lift: 0.015 + (this.scorchCount++ % 30) * 0.0005, dirty: true });
    if (this.scorches.length > 30) this.dropScorch(this.scorches.shift()!.mesh);
    const f = this.flashes[this.flashIdx++ % this.flashes.length];
    f.fire(pos.clone().setY(Math.max(floor + 1.5, pos.y + 1)), 60 * radius, 0.5);
    this.trauma = Math.min(1, this.trauma + 0.35 + radius * 0.1);
  }

  /** Removes every particle, flash and scorch mark at once. */
  clear() {
    for (const p of [this.debris, this.sparks, this.fire, this.smoke, this.dust, this.cases, this.mags]) p.clear();
    for (const f of this.flashes) f.light.intensity = f.t = 0;
    this.trauma = 0;
    this.clearScorches();
  }

  private dropScorch(m: THREE.Mesh) {
    this.scene.remove(m);
    m.geometry.dispose();
    (m.material as THREE.Material).dispose();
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
    this.smoke.update(dt, this.ground);
    this.dust.update(dt, this.ground);
    this.drops.update(dt, this.ground);
    const g = this.ground, { surface } = this, on: Ground = surface ? { under: surface, ceiling: (x, z, r, y) => g.ceiling(x, z, r, y), hollow: g.hollow, drape: (...a) => g.drape(...a) } : g;
    this.cases.update(dt, on);
    this.mags.update(dt, on);
    for (const f of this.flashes) f.update(dt);
    this.trauma = Math.max(0, this.trauma - dt * 1.4);
  }
}

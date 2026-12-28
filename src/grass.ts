import * as THREE from 'three';
import { cutaway } from './cutaway';
import { bounced, type Beam } from './light';
import type { PatchDef } from './scatter';

/** One tuft: where it stands, and its number in its mesh. */
export interface Tuft {
  x: number;
  y: number;
  z: number;
  size: number;
  def: PatchDef;
  mesh: THREE.InstancedMesh;
  i: number;
  patch: number;
}

/** Someone who walks through the grass; (x, y, z) is where the feet are. */
export interface Walker {
  id: number;
  x: number;
  y: number;
  z: number;
}

/** A tuft that was pushed: how far it leans to x and z, in radians, and how fast that changes. */
interface Swing {
  x: number;
  z: number;
  vx: number;
  vz: number;
}

/** Without weather there is still a light breeze, metres per second. */
const CALM = new THREE.Vector2(1.27, 0.8);
/** The wind for the shaders of all plants: direction, steady lean and gusts, and how far the gusts have come. */
export const AIR = { wind: { value: new THREE.Vector4(1, 0, 0, 0) }, phase: { value: 0 } };
const MOST = 1.45; // radians a tuft leans at most
const BODY = 1.6;
const STEP = 1 / 60; // seconds
const LOW = 0.6; // height of the shadow blades at most, metres: else tall grass would swallow a flashlight, which is held at 1.3 m
const SHADE = [8, 13]; // metres from a flashlight: where the shadows of grass get fewer, and where they end
/** Where the four blades of a tuft grow, for a tuft 1 m wide. */
export const BLADES = [[-0.09, -0.05, 1], [0.07, -0.08, 0.75], [0.1, 0.07, 0.9], [-0.05, 0.09, 0.62]]; // x, z, height

/** For a blade that has no ground to grow on: it isn't drawn. */
export const BARE = 1000;

/**
 * Four blades of grass, 1 m high. The first `shade` indices are flat blades that only shadow maps
 * get, as there are many and nobody sees their shape; from `near` on are those that are seen, and from `far` on simpler
 * ones for grass that is far away. `aWide` is the way
 * from the middle of a blade to a corner, for blades 1 m thick.
 */
function tuft(): { geo: THREE.BufferGeometry; near: number; far: number } {
  const pos: number[] = [], nor: number[] = [], col: number[] = [], wide: number[] = [], ind: number[] = [], which: number[] = [];
  BLADES.forEach(([x, z, h], b) => {
    const v = pos.length / 3, dx = Math.cos(b * 0.8) / 2, dz = Math.sin(b * 0.8) / 2;
    for (const [y, w] of [[0, 1], [h * 0.55, 1], [h, 0.7]])
      for (const s of [-1, 1]) {
        pos.push(x, y, z);
        wide.push(s * w * dx, s * w * dz);
        nor.push(0, 1, 0);
        col.push(1, 1, 1);
      }
    for (const k of [v, v + 2]) ind.push(k, k + 1, k + 3, k, k + 3, k + 2);
    while (which.length < pos.length / 3) which.push(b);
  });
  const near = ind.length;
  BLADES.forEach(([x, z, h], b) => {
    // two boxes on top of each other, the upper one moved a little
    for (const [y0, y1, off, w] of [[0, h * 0.55, 0, 0.5], [h * 0.55, h, 0.03, 0.375]]) {
      const ox = x + off * Math.cos(b * 2), oz = z + off * Math.sin(b * 2);
      const face = (p: number[][], n: number[]) => {
        const v = pos.length / 3;
        for (const [a, y, c] of p) {
          pos.push(ox, y, oz);
          wide.push(a * w, c * w);
          nor.push(n[0] * 0.5, 0.86, n[2] * 0.5); // mostly lit like the ground
          const k = 0.45 + 0.65 * y;
          col.push(k, k, k);
        }
        ind.push(v, v + 1, v + 2, v, v + 2, v + 3);
      };
      face([[1, y0, 1], [1, y0, -1], [1, y1, -1], [1, y1, 1]], [1, 0, 0]);
      face([[-1, y0, -1], [-1, y0, 1], [-1, y1, 1], [-1, y1, -1]], [-1, 0, 0]);
      face([[-1, y0, 1], [1, y0, 1], [1, y1, 1], [-1, y1, 1]], [0, 0, 1]);
      face([[1, y0, -1], [-1, y0, -1], [-1, y1, -1], [1, y1, -1]], [0, 0, -1]);
      face([[-1, y1, 1], [1, y1, 1], [1, y1, -1], [-1, y1, -1]], [0, 1, 0]);
    }
    while (which.length < pos.length / 3) which.push(b);
  });
  const far = ind.length;
  BLADES.forEach(([x, z, h], b) => {
    // one with three sides, which looks as wide and as bright as those boxes
    const at = [0, 1, 2].map((k) => [Math.cos(b * 2 + (k * 2 * Math.PI) / 3), Math.sin(b * 2 + (k * 2 * Math.PI) / 3)]);
    const add = (p: number[], y: number, n: number[]) => {
      pos.push(x + (y / h) * 0.02 * Math.cos(b * 2), y, z + (y / h) * 0.02 * Math.sin(b * 2));
      wide.push(p[0] * 0.66, p[1] * 0.66);
      nor.push(n[0] * 0.5, 0.86, n[1] * 0.5);
      const k = 0.45 + 0.65 * y;
      col.push(k, k, k);
    };
    for (let k = 0; k < 3; k++) {
      const p = at[k], q = at[(k + 1) % 3], n = [p[0] + q[0], p[1] + q[1]], v = pos.length / 3;
      add(q, 0, n);
      add(p, 0, n);
      add(p, h, n);
      add(q, h, n);
      ind.push(v, v + 1, v + 2, v, v + 2, v + 3);
    }
    const v = pos.length / 3;
    for (const k of [2, 1, 0]) add(at[k], h, [0, 0]);
    ind.push(v, v + 1, v + 2);
    while (which.length < pos.length / 3) which.push(b);
  });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setAttribute('aWide', new THREE.Float32BufferAttribute(wide, 2));
  geo.setAttribute('aBlade', new THREE.Float32BufferAttribute(which, 1));
  geo.setIndex(ind);
  geo.setDrawRange(near, far - near);
  return { geo, near, far };
}

/**
 * How grass moves. The wind is worked out in the shader. Characters push tufts aside, and these
 * swing back like springs; only those that move are worked out. Every player's computer does this
 * by itself, as grass is only for the eye.
 */
export class GrassMotion {
  readonly mat = new THREE.MeshLambertMaterial({ vertexColors: true, shadowSide: THREE.DoubleSide });
  private readonly depthMat = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  private readonly tuft = tuft();
  private beam: Beam | null = null;
  private readonly air = CALM.clone();
  private readonly swings = new Map<Tuft, Swing>();
  private readonly before = new Map<number, { x: number; z: number }>();

  constructor() {
    this.mat.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, { uBreeze: AIR.wind, uGust: AIR.phase, uBoxMaps: bounced.uBoxMaps });
      s.vertexShader = `uniform vec4 uBreeze; uniform float uGust; attribute float aSway, aThick, aBlade; attribute vec2 aPush, aWide; attribute vec4 aFoot;\n${s.vertexShader}`.replace('#include <begin_vertex>', `#include <begin_vertex>
        transformed.xz += aWide * aThick;
        vec2 root = instanceMatrix[3].xz, dir = uBreeze.xy;
        float down = dot(root, dir), side = dot(root, vec2(-dir.y, dir.x)); // gusts run with the wind
        float wave = sin(down * 0.6 + side * 0.15 - uGust) + 0.5 * sin(down * 1.9 + side * 1.3 - uGust * 2.4);
        vec2 lean = aPush + aSway * (dir * (uBreeze.z + uBreeze.w * wave) + vec2(-dir.y, dir.x) * uBreeze.w * 0.35 * sin(side * 2.1 + down * 0.7 - uGust * 1.8));
        float angle = min(length(lean), ${MOST}) * position.y, tall = length(instanceMatrix[1].xyz) * position.y;
        // it bends over an arc, in the world; the tuft itself is turned and scaled
        vec2 off = lean / max(length(lean), 1e-4) * sin(angle) * tall;
        transformed.x += dot(off, instanceMatrix[0].xz) / max(dot(instanceMatrix[0].xz, instanceMatrix[0].xz), 1e-6);
        transformed.z += dot(off, instanceMatrix[2].xz) / max(dot(instanceMatrix[2].xz, instanceMatrix[2].xz), 1e-6);
        // every blade stands on the ground right below it
        float foot = aFoot[int(aBlade + 0.5)] / length(instanceMatrix[1].xyz);
        transformed.y = transformed.y * cos(angle) + foot;
        if (aFoot[int(aBlade + 0.5)] > ${(BARE / 2).toFixed(1)}) transformed = vec3(0.0);`);
    };
    const bend = this.mat.onBeforeCompile;
    this.depthMat.onBeforeCompile = (s, r) => {
      bend.call(this.mat, s, r);
      s.vertexShader = s.vertexShader.replace('#include <project_vertex>', `transformed.y = foot + (transformed.y - foot) * min(1.0, ${LOW} / length(instanceMatrix[1].xyz));\n#include <project_vertex>`);
    };
    this.depthMat.customProgramCacheKey = () => 'grass-depth';
    cutaway(this.mat, 'grass');
  }

  /** A mesh for `n` tufts. Its first ones should be spread over all of it: they are those that cast shadows. */
  field(n: number): THREE.InstancedMesh {
    const { geo, near } = this.tuft, m = new THREE.InstancedMesh(geo.clone(), this.mat, n);
    m.geometry.setAttribute('aPush', new THREE.InstancedBufferAttribute(new Float32Array(n * 2), 2).setUsage(THREE.DynamicDrawUsage));
    m.geometry.setAttribute('aFoot', new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4));
    m.receiveShadow = true;
    m.customDepthMaterial = this.depthMat;
    // only the flashlight gets it, not the sun and other lights
    m.onBeforeShadow = (_r, _o, _c, camera) => {
      m.count = camera === this.beam?.camera ? m.userData.casts : 0;
      m.geometry.setDrawRange(0, near);
    };
    m.onAfterShadow = () => {
      m.count = n;
      this.range(m);
    };
    return m;
  }
  private range(m: THREE.InstancedMesh) {
    const { near, far } = this.tuft;
    if (m.userData.far) m.geometry.setDrawRange(far, Infinity);
    else m.geometry.setDrawRange(near, far - near);
  }

  /** Call before drawing: grass farther away than `away` metres is drawn simpler. */
  simplify(eye: THREE.Vector3, away: number, fields: Iterable<THREE.InstancedMesh>) {
    for (const m of fields) {
      const { center, radius } = m.boundingSphere!, far = eye.distanceTo(center) - radius > away * (m.userData.far ? 1 : 1.1);
      if (far === !!m.userData.far) continue;
      m.userData.far = far;
      this.range(m);
    }
  }

  /** Call before drawing: the grass in this beam casts shadows, `share` (0–1) of it. */
  shade(beam: Beam | null, share: number, fields: Iterable<THREE.InstancedMesh>) {
    this.beam = beam;
    const v = new THREE.Vector3();
    for (const m of fields) {
      m.castShadow = false;
      if (!beam || !share) continue;
      const { center, radius } = m.boundingSphere!, along = v.subVectors(center, beam.at).dot(beam.dir), side = Math.sqrt(Math.max(0, v.lengthSq() - along * along));
      if (side * Math.cos(beam.half) - along * Math.sin(beam.half) > radius || along < -radius) continue;
      const near = Math.max(0, v.length() - radius);
      if (near > beam.range) continue;
      m.userData.casts = Math.round(m.count * share * THREE.MathUtils.clamp((SHADE[1] - near) / (SHADE[1] - SHADE[0]), 0, 1));
      m.castShadow = m.userData.casts > 0;
      m.userData.only = beam.camera; // for stillshadow.ts
    }
  }

  clear() {
    this.swings.clear();
  }

  /** Call every frame. `near` gives the tufts around a place; `wind` is where it blows to, metres per second, null without weather. */
  update(dt: number, wind: THREE.Vector3 | null, walkers: Walker[], near: (x: number, z: number) => Iterable<Tuft>) {
    this.blow(dt, wind);
    const push = new Map<Tuft, { x: number; z: number }>();
    for (const w of walkers) {
      const b = this.before.get(w.id) ?? w, sx = (w.x - b.x) / Math.max(dt, 1e-3), sz = (w.z - b.z) / Math.max(dt, 1e-3), speed = Math.hypot(sx, sz);
      for (const t of near(w.x, w.z)) {
        const dx = t.x - w.x, dz = t.z - w.z, d = Math.hypot(dx, dz), { reach, push: force } = t.def;
        if (d >= reach || !force || w.y > t.y + t.size + 0.1 || w.y < t.y - BODY) continue;
        // aside, and a little along with someone who is on the move
        const k = force * MOST * Math.min(1, (1 - d / reach) * 1.6), drag = speed > 0.1 && speed < 40 ? (0.4 * Math.min(1.5, speed / 6)) / speed : 0;
        const p = push.get(t) ?? { x: 0, z: 0 };
        p.x += k * ((d > 0.01 ? dx / d : 0) + sx * drag);
        p.z += k * ((d > 0.01 ? dz / d : 0) + sz * drag);
        push.set(t, p);
        if (!this.swings.has(t)) this.swings.set(t, { x: 0, z: 0, vx: 0, vz: 0 });
      }
    }
    this.before.clear();
    for (const { id, x, z } of walkers) this.before.set(id, { x, z });

    const steps = Math.max(1, Math.ceil(dt / STEP - 0.01)), h = dt / steps, touched = new Set<THREE.BufferAttribute>();
    for (const [t, s] of this.swings) {
      const to = push.get(t), much = to ? Math.max(1, Math.hypot(to.x, to.z) / MOST) : 1, tx = to ? to.x / much : 0, tz = to ? to.z / much : 0;
      // how soon the swinging dies out: 1 is at once. Held aside, it hardly swings
      const w = 2 * Math.PI * t.def.pace, damp = 0.03 ** t.def.wobble, c = 2 * w * (to ? Math.max(0.6, damp) : damp);
      for (let i = 0; i < steps; i++) {
        s.vx += (w * w * (tx - s.x) - c * s.vx) * h;
        s.vz += (w * w * (tz - s.z) - c * s.vz) * h;
        s.x += s.vx * h;
        s.z += s.vz * h;
      }
      const a = t.mesh.geometry.getAttribute('aPush') as THREE.BufferAttribute;
      if (!to && Math.hypot(s.x, s.z) < 0.004 && Math.hypot(s.vx, s.vz) < 0.004 * w) {
        this.swings.delete(t);
        a.setXY(t.i, 0, 0);
      } else a.setXY(t.i, s.x, s.z);
      touched.add(a);
    }
    for (const a of touched) a.needsUpdate = true;
  }

  private blow(dt: number, wind: THREE.Vector3 | null) {
    const k = 1 - Math.exp(-1.5 * dt);
    this.air.x += ((wind?.x ?? CALM.x) - this.air.x) * k;
    this.air.y += ((wind?.z ?? CALM.y) - this.air.y) * k;
    const s = this.air.length(), u = AIR.wind.value;
    if (s > 0.01) Object.assign(u, { x: this.air.x / s, y: this.air.y / s });
    u.z = (1.6 * s) / (s + 6);
    u.w = 0.1 + (0.5 * s) / (s + 4);
    AIR.phase.value = (AIR.phase.value + dt * (1.2 + 0.35 * s)) % (Math.PI * 10);
  }
}

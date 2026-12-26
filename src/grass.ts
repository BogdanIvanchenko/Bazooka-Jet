import * as THREE from 'three';
import { cutaway } from './cutaway';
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
const MOST = 1.45; // radians a tuft leans at most
const BODY = 1.6;
const STEP = 1 / 60; // seconds

/**
 * How grass moves. The wind is worked out in the shader. Characters push tufts aside, and these
 * swing back like springs; only those that move are worked out. Every player's computer does this
 * by itself, as grass is only for the eye.
 */
export class GrassMotion {
  readonly mat = new THREE.MeshLambertMaterial({ vertexColors: true });
  private readonly wind = { value: new THREE.Vector4(1, 0, 0, 0) }; // direction, steady lean, gusts
  private readonly phase = { value: 0 };
  private readonly air = CALM.clone();
  private readonly swings = new Map<Tuft, Swing>();
  private readonly before = new Map<number, { x: number; z: number }>();

  constructor() {
    this.mat.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, { uBreeze: this.wind, uGust: this.phase });
      s.vertexShader = `uniform vec4 uBreeze; uniform float uGust; attribute float aSway; attribute vec2 aPush;\n${s.vertexShader}`.replace('#include <begin_vertex>', `#include <begin_vertex>
        vec2 root = instanceMatrix[3].xz, dir = uBreeze.xy;
        float down = dot(root, dir), side = dot(root, vec2(-dir.y, dir.x)); // gusts run with the wind
        float wave = sin(down * 0.6 + side * 0.15 - uGust) + 0.5 * sin(down * 1.9 + side * 1.3 - uGust * 2.4);
        vec2 lean = aPush + aSway * (dir * (uBreeze.z + uBreeze.w * wave) + vec2(-dir.y, dir.x) * uBreeze.w * 0.35 * sin(side * 2.1 + down * 0.7 - uGust * 1.8));
        float angle = min(length(lean), ${MOST}) * position.y, tall = length(instanceMatrix[1].xyz) * position.y;
        // it bends over an arc, in the world; the tuft itself is turned and scaled
        vec2 off = lean / max(length(lean), 1e-4) * sin(angle) * tall;
        transformed.x += dot(off, instanceMatrix[0].xz) / max(dot(instanceMatrix[0].xz, instanceMatrix[0].xz), 1e-6);
        transformed.z += dot(off, instanceMatrix[2].xz) / max(dot(instanceMatrix[2].xz, instanceMatrix[2].xz), 1e-6);
        transformed.y *= cos(angle);`);
    };
    cutaway(this.mat, 'grass');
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
    const s = this.air.length(), u = this.wind.value;
    if (s > 0.01) Object.assign(u, { x: this.air.x / s, y: this.air.y / s });
    u.z = (1.6 * s) / (s + 6);
    u.w = 0.1 + (0.5 * s) / (s + 4);
    this.phase.value = (this.phase.value + dt * (1.2 + 0.35 * s)) % (Math.PI * 10);
  }
}

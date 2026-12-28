import * as THREE from 'three';
import { AIR } from './grass';
import { blowAt, shaken } from './jolt';
import { SOFT, type TreeLook } from './tree';

/** A tree that may lose leaves: how it looks, its voxels, and where their corner is. */
export interface Shedding {
  look: TreeLook;
  cells: Uint32Array;
  nx: number;
  ny: number;
  nz: number;
  voxel: number;
  origin: THREE.Vector3;
}

const MOST = 4000; // leaves at a time, of all trees
const LIE = 8; // seconds they stay on the ground
const FADE = 0.6; // seconds of that in which they shrink away
const LOOK = 6; // frames between two looks at what is under a leaf
const TRIES = 60; // to find a voxel with leaves in the box around a tree

/** Leaves that come off the trees, sail down with the wind and lie on the ground for a while. Only for the eye: every player sees his own. */
export class Leaves {
  private readonly mesh: THREE.InstancedMesh;
  private n = 0;
  private turn = 0; // whose turn it is to look down
  /** x, y, z, floor, size, age, seconds on the ground, way of sailing 0–6.28, tilt x, turn y, tilt z, how fast it falls */
  private readonly d = new Float32Array(MOST * 12);
  private readonly col: Float32Array;
  private shaking: { t: Shedding; n: number; wait: number }[] = [];
  private readonly owed = new WeakMap<TreeLook, number>(); // parts of leaves that are due

  constructor(scene: THREE.Scene) {
    this.mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 0.14, 0.7), new THREE.MeshLambertMaterial(), MOST);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.instanceColor = new THREE.InstancedBufferAttribute((this.col = new Float32Array(MOST * 3)), 3);
    this.mesh.count = 0;
    this.mesh.visible = false;
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = this.mesh.receiveShadow = true;
    scene.add(this.mesh);
  }

  get active() {
    return this.n;
  }

  clear() {
    this.n = this.mesh.count = 0;
    this.mesh.visible = false;
    this.shaking = [];
  }

  /** Call every frame. `floor` tells what is under a point: ground, walls, or the surface of water. */
  update(dt: number, trees: Iterable<Shedding>, floor: (x: number, z: number, y: number) => number) {
    const all = [...trees].filter((t) => t.look.falls && t.look.leaves > 0);
    // with very many trees each one gets fewer, so that none goes without
    const wanted = all.reduce((s, t) => s + t.look.fallRate * (LIE + t.look.h * 0.7), 0), share = Math.min(1, (MOST * 0.9) / (wanted || 1));
    for (const t of all) {
      let due = Math.min(5, (this.owed.get(t.look) ?? Math.random()) + dt * share * t.look.fallRate);
      for (; due >= 1; due--) this.shed(t, floor);
      this.owed.set(t.look, due);
    }
    this.shaking = this.shaking.filter((s) => {
      if ((s.wait -= dt) > 0) return true;
      const now = Math.min(s.n, Math.ceil(s.n * 0.2)); // over a few frames
      for (let i = 0; i < now; i++) this.shed(s.t, floor);
      return (s.n -= now) > 0;
    });
    if (!this.n) {
      this.mesh.visible = false;
      return;
    }
    this.move(dt, floor);
    this.draw();
  }

  /** An explosion shakes leaves off the trees around it, soon after. */
  shake(at: THREE.Vector3, trees: Iterable<Shedding>) {
    for (const t of trees) {
      const { origin: o, voxel: v } = t, d = at.distanceTo(q3.set(o.x + (t.nx * v) / 2, o.y + t.ny * v * 0.65, o.z + (t.nz * v) / 2)) - (Math.max(t.nx, t.nz) * v) / 2, n = t.look.leaves > 0 ? shaken(Math.max(0, d)) : 0;
      if (n) this.shaking.push({ t, n, wait: Math.max(0, d) / 30 + 0.05 });
    }
  }

  private shed(t: Shedding, floor: (x: number, z: number, y: number) => number) {
    if (this.n >= MOST) return;
    let at = -1;
    for (let i = 0; i < TRIES && at < 0; i++) {
      const k = Math.floor(Math.random() * t.cells.length);
      if (t.cells[k] & SOFT) at = k;
    }
    if (at < 0) return; // shot bare
    const { nx, nz, voxel: v, origin: o, look } = t, i = this.n++;
    const x = o.x + ((at % nx) + 0.5) * v, z = o.z + ((Math.floor(at / nx) % nz) + 0.5) * v, y = o.y + Math.floor(at / (nx * nz)) * v;
    this.d.set([x, y, z, floor(x, z, y), look.fallSize * (0.75 + 0.5 * Math.random()), 0, 0, Math.random() * 6.28, 0, Math.random() * 6.28, 0, 0.7 + 0.5 * Math.random()], i * 12);
    leaf.set(look.leaf).lerp(light.set(look.leaf2), Math.random()).toArray(this.col, i * 3);
  }

  private move(dt: number, floor: (x: number, z: number, y: number) => number) {
    const { d } = this, w = AIR.wind.value, phase = AIR.phase.value;
    this.turn = (this.turn + 1) % LOOK;
    for (let i = this.n - 1; i >= 0; i--) {
      const o = i * 12, own = d[o + 7];
      d[o + 5] += dt;
      const age = d[o + 5];
      if (i % LOOK === this.turn) {
        d[o + 3] = floor(d[o], d[o + 2], d[o + 1]);
        if (d[o + 3] > d[o + 1] + 0.4) { // blown into a cliff: gone
          d[o + 3] = d[o + 1];
          d[o + 6] = Math.max(d[o + 6], LIE - FADE);
        }
      }
      const ground = d[o + 3] + 0.02 + d[o + 4] * 0.07;
      if (blowAt(d[o], d[o + 1], d[o + 2], blow) && (d[o + 1] > ground + 0.001 || blow.length() > 1.5)) {
        // blown away by an explosion, also from the ground
        d[o] += blow.x * dt;
        d[o + 1] = Math.max(ground + 0.002, d[o + 1] + blow.y * dt);
        d[o + 2] += blow.z * dt;
        d[o + 6] = 0;
      }
      if (d[o + 1] <= ground + 0.001) {
        // lies, but goes along with ground that is dug away
        d[o + 1] = ground;
        d[o + 6] += dt;
        const flat = Math.exp(-14 * dt);
        d[o + 8] *= flat;
        d[o + 10] *= flat;
        if (d[o + 6] > LIE) {
          const last = --this.n;
          d.copyWithin(o, last * 12, last * 12 + 12);
          this.col.copyWithin(i * 3, last * 3, last * 3 + 3);
        }
        continue;
      }
      // from side to side, slower at the ends of each swing, and with the wind
      const swing = age * 2.6 + own, gust = w.z * 2.2 + w.w * (1 + Math.sin(d[o] * 0.6 + d[o + 2] * 0.4 - phase + own * 0.3)), soon = Math.min(1, age);
      const side = Math.cos(swing) * 0.7;
      d[o] += (w.x * gust + Math.cos(own) * side) * soon * dt;
      d[o + 2] += (w.y * gust + Math.sin(own) * side) * soon * dt;
      d[o + 1] = Math.max(ground, d[o + 1] - d[o + 11] * (0.55 + 0.75 * Math.abs(Math.cos(swing))) * soon * dt);
      d[o + 8] = Math.sin(swing) * 0.9;
      d[o + 9] += dt * (own > 3.14 ? 1.5 : -1.5);
      d[o + 10] = Math.sin(swing * 0.7 + own) * 0.7;
    }
  }

  private draw() {
    const { d, mesh } = this;
    for (let i = 0; i < this.n; i++) {
      const o = i * 12, k = Math.min(1, d[o + 5] * 4, Math.max(0, LIE - d[o + 6]) / FADE);
      M.compose(at.set(d[o], d[o + 1], d[o + 2]), q.setFromEuler(e.set(d[o + 8], d[o + 9], d[o + 10])), size.setScalar(Math.max(1e-4, d[o + 4] * k)));
      M.toArray(mesh.instanceMatrix.array, i * 16);
    }
    mesh.count = this.n;
    mesh.visible = this.n > 0;
    // only what is in use goes to the graphics card
    for (const [a, n] of [[mesh.instanceMatrix, 16], [mesh.instanceColor!, 3]] as const) {
      a.clearUpdateRanges();
      a.addUpdateRange(0, this.n * n);
      a.needsUpdate = true;
    }
  }
}

const blow = new THREE.Vector3(), q3 = new THREE.Vector3();
const M = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), at = new THREE.Vector3(), size = new THREE.Vector3();
const leaf = new THREE.Color(), light = new THREE.Color();

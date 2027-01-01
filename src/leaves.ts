import * as THREE from 'three';
import { AIR } from './grass';
import { JOLTS, blowAt, shaken } from './jolt';
import { Swarm } from './swarm';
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
const STEP = 1 / 16; // seconds between two looks at a leaf that flies: until then it goes on the same way
const CALM = 0.3; // … and at one that lies
const TURN = 1.5; // radians per second
const TRIES = 60; // to find a voxel with leaves in the box around a tree

/** Leaves that come off the trees, sail down with the wind and lie on the ground for a while. Only for the eye: every player sees his own. */
export class Leaves {
  /**
   * The graphics card moves them, see swarm.ts. x, y, z, when it was there | its speed then, ground |
   * size, when it came off, way of sailing 0–6.28, when it touched down or −1 | turned by then, how fast it falls, when to look at it again, when it is gone
   */
  private readonly s: Swarm;
  private clock = 0;
  private shaking: { t: Shedding; n: number; wait: number }[] = [];
  private readonly owed = new WeakMap<TreeLook, number>(); // parts of leaves that are due

  constructor(scene: THREE.Scene) {
    this.s = new Swarm(scene, new THREE.BoxGeometry(1, 0.14, 0.7), MOST, /* glsl */ `
      vec3 turned(vec3 v) {
        bool lies = aThree.w >= 0.0;
        float till = lies ? aThree.w : uNow, age = till - aThree.y, swing = age * 2.6 + aThree.z, flat_ = lies ? exp(-14.0 * (uNow - till)) : 1.0;
        vec3 a = vec3(sin(swing) * 0.9 * flat_, aFour.x + (aThree.z > 3.14 ? ${TURN} : -${TURN}) * age, sin(swing * 0.7 + aThree.z) * 0.7 * flat_), s = sin(a), c = cos(a);
        v = vec3(c.z * v.x - s.z * v.y, s.z * v.x + c.z * v.y, v.z);
        v = vec3(c.y * v.x + s.y * v.z, v.y, c.y * v.z - s.y * v.x);
        return vec3(v.x, c.x * v.y - s.x * v.z, s.x * v.y + c.x * v.z);
      }
      float sized() { return aThree.x * max(1e-4, min(min(1.0, (uNow - aThree.y) * 4.0), aThree.w < 0.0 ? 1.0 : (aFour.w - uNow) / ${FADE})); }
      vec3 placed() { vec3 p = aOne.xyz + aTwo.xyz * (uNow - aOne.w); p.y = max(p.y, aTwo.w); return p; }`, 'leaves');
  }

  get active() {
    return this.s.n;
  }

  clear() {
    this.s.clear();
    this.clock = 0;
    this.shaking = [];
  }

  /** Call every frame. `floor` tells what is under a point: ground, walls, or the surface of water. */
  update(dt: number, trees: Iterable<Shedding>, floor: (x: number, z: number, y: number) => number) {
    const all = [...trees].filter((t) => t.look.falls && !t.look.fallen && !t.look.bald && t.look.leaves > 0);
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
    if (!this.s.n) {
      this.s.rest();
      this.clock = 0;
      return;
    }
    this.move(dt, floor);
    this.s.send(this.clock);
  }

  /** An explosion shakes leaves off the trees around it, soon after. */
  shake(at: THREE.Vector3, trees: Iterable<Shedding>) {
    for (const t of trees) {
      const { origin: o, voxel: v } = t, d = at.distanceTo(q3.set(o.x + (t.nx * v) / 2, o.y + t.ny * v * 0.65, o.z + (t.nz * v) / 2)) - (Math.max(t.nx, t.nz) * v) / 2, n = t.look.leaves > 0 && !t.look.bald ? shaken(Math.max(0, d)) : 0;
      if (n) this.shaking.push({ t, n, wait: Math.max(0, d) / 30 + 0.05 });
    }
  }

  private shed(t: Shedding, floor: (x: number, z: number, y: number) => number) {
    if (this.s.n >= MOST) return;
    let at = -1;
    for (let i = 0; i < TRIES && at < 0; i++) {
      const k = Math.floor(Math.random() * t.cells.length);
      if (t.cells[k] & SOFT) at = k;
    }
    if (at < 0) return; // shot bare
    const { nx, nz, voxel: v, origin: o, look } = t, i = this.s.n++;
    const x = o.x + ((at % nx) + 0.5) * v, z = o.z + ((Math.floor(at / nx) % nz) + 0.5) * v, y = o.y + Math.floor(at / (nx * nz)) * v;
    // not all in the same frame
    this.s.d.set([x, y, z, this.clock, 0, 0, 0, floor(x, z, y) + lift(look.fallSize), look.fallSize * (0.75 + 0.5 * Math.random()), this.clock, Math.random() * 6.28, -1, Math.random() * 6.28, 0.7 + 0.5 * Math.random(), this.clock + Math.random() * STEP, Infinity], i * 16);
    leaf.set(look.leaf).lerp(light.set(look.leaf2), Math.random());
    this.s.paint(i, leaf.r, leaf.g, leaf.b);
  }

  private move(dt: number, floor: (x: number, z: number, y: number) => number) {
    const { s } = this, { d } = s, w = AIR.wind.value, phase = AIR.phase.value, now = (this.clock += dt), storm = JOLTS.uJoltN.value > 0;
    for (let i = s.n - 1; i >= 0; i--) {
      const o = i * 16;
      if (d[o + 15] <= now) {
        s.remove(i);
        continue;
      }
      if (now < d[o + 14] && !(storm && now - d[o + 3] >= STEP)) continue;
      const own = d[o + 10], by = now - d[o + 3];
      // to where the shader has brought it by now
      d[o] += d[o + 4] * by;
      d[o + 1] = Math.max(d[o + 7], d[o + 1] + d[o + 5] * by);
      d[o + 2] += d[o + 6] * by;
      d[o + 3] = now;
      const under = floor(d[o], d[o + 2], d[o + 1]);
      if (under > d[o + 1] + 0.4) { // blown into a cliff: gone
        s.remove(i);
        continue;
      }
      const ground = (d[o + 7] = under + lift(d[o + 8]));
      const blown = storm && blowAt(d[o], d[o + 1], d[o + 2], blow) && (d[o + 1] > ground + 0.001 || blow.y > 0.3 || blow.length() > 1.5); // by an explosion, also from the ground
      s.touch(i);
      if (d[o + 1] <= ground + 0.001 && !blown) {
        // lies, but goes along with ground that is dug away
        d[o + 1] = ground;
        d.fill(0, o + 4, o + 7);
        if (d[o + 11] < 0) {
          d[o + 11] = now;
          d[o + 15] = now + LIE;
        }
        d[o + 14] = now + CALM * (0.8 + 0.4 * Math.random());
        continue;
      }
      if (d[o + 11] >= 0) { // up again, turned the way it lay
        d[o + 12] -= (own > 3.14 ? TURN : -TURN) * (now - d[o + 11]);
        d[o + 11] = -1;
        d[o + 15] = Infinity;
      }
      // from side to side, slower at the ends of each swing, and with the wind
      const age = now - d[o + 9], swing = age * 2.6 + own, gust = w.z * 2.2 + w.w * (1 + Math.sin(d[o] * 0.6 + d[o + 2] * 0.4 - phase + own * 0.3)), soon = Math.min(1, age + STEP / 2);
      const side = Math.cos(swing) * 0.7;
      d[o + 4] = (w.x * gust + Math.cos(own) * side) * soon + (blown ? blow.x : 0);
      d[o + 5] = -d[o + 13] * (0.55 + 0.75 * Math.abs(Math.cos(swing))) * soon + (blown ? blow.y : 0);
      d[o + 6] = (w.y * gust + Math.sin(own) * side) * soon + (blown ? blow.z : 0);
      d[o + 14] = now + STEP;
    }
  }
}
/** How high above the ground a leaf of this size lies. */
const lift = (size: number) => 0.02 + size * 0.07;

const blow = new THREE.Vector3(), q3 = new THREE.Vector3();
const leaf = new THREE.Color(), light = new THREE.Color();

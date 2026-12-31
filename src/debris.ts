import * as THREE from 'three';
import { Swarm } from './swarm';

interface Ground {
  under(x: number, z: number, y: number): number;
  ceiling(x: number, z: number, r: number, y: number): number;
  readonly hollow: boolean;
}

const G = -22; // m/s²
const AHEAD = 0.1; // seconds that are looked ahead for something in the way
const FINE = 4; // … in so many steps where there is a cliff
const LIES = 0.3; // seconds between two looks whether the ground is still there
const FREE = 0, LAND = 1, CLIFF = 2, ROOF = 3, LYING = 4;

/**
 * Voxels that were knocked out of something: they fly, turn, bounce and lie around for a while. The graphics card moves them, see swarm.ts. Here it is
 * only worked out where they hit something, a moment before they get there.
 */
export class Debris {
  // x y z, when it was there | its speed then, size | turned around x and y, and how fast | when it is gone, how long it shrinks before that, gravity
  private readonly s: Swarm;
  private readonly next: Float64Array; // when to look at it again
  private readonly what: Uint8Array; // what happens then
  private readonly floor: Float32Array; // where it lands
  private clock = 0;
  private readonly c = new THREE.Color();

  constructor(scene: THREE.Scene, most: number) {
    this.s = new Swarm(scene, new THREE.BoxGeometry(1, 1, 1), most, /* glsl */ `
      vec3 turned(vec3 v) {
        vec2 a = aThree.xy + aThree.zw * (uNow - aOne.w), s = sin(a), c = cos(a);
        v = vec3(c.y * v.x + s.y * v.z, v.y, c.y * v.z - s.y * v.x);
        return vec3(v.x, c.x * v.y - s.x * v.z, s.x * v.y + c.x * v.z);
      }
      float sized() { return aTwo.w * clamp((aFour.x - uNow) / max(aFour.y, 1e-3), 0.0, 1.0); }
      vec3 placed() { float t = uNow - aOne.w; return aOne.xyz + aTwo.xyz * t + vec3(0.0, 0.5 * aFour.z * t * t, 0.0); }`, 'debris');
    this.next = new Float64Array(most);
    this.what = new Uint8Array(most);
    this.floor = new Float32Array(most);
  }

  get active() {
    return this.s.n;
  }

  spawn(x: number, y: number, z: number, vx: number, vy: number, vz: number, color: number, size: number, life: number, spin = 14) {
    const { s, clock: t } = this, { d } = s, i = s.n < s.most ? s.n++ : Math.floor(Math.random() * s.most), o = 16 * i; // full: one of the others goes
    d[o] = x;
    d[o + 1] = y;
    d[o + 2] = z;
    d[o + 3] = t;
    d[o + 4] = vx;
    d[o + 5] = vy;
    d[o + 6] = vz;
    d[o + 7] = size;
    d[o + 8] = Math.random() * 6;
    d[o + 9] = Math.random() * 6;
    d[o + 10] = (Math.random() - 0.5) * spin;
    d[o + 11] = (Math.random() - 0.5) * spin;
    d[o + 12] = t + life;
    d[o + 13] = Math.min(0.6, life * 0.5);
    d[o + 14] = G;
    this.next[i] = t;
    this.what[i] = FREE;
    this.c.setHex(color);
    s.paint(i, this.c.r, this.c.g, this.c.b);
  }

  update(dt: number, ground: Ground) {
    const { s, next, what } = this;
    if (!s.n) {
      s.rest();
      this.clock = 0;
      return;
    }
    const now = (this.clock += dt);
    for (let i = 0; i < s.n; i++) {
      if (s.d[16 * i + 12] <= now) {
        const last = s.n - 1;
        s.remove(i);
        next[i] = next[last];
        what[i] = what[last];
        this.floor[i] = this.floor[last];
        i--;
        continue;
      }
      for (let k = 0; next[i] <= now && k < 6; k++) this.step(i, ground);
    }
    s.send(now);
  }

  /** Lets it go on from where it is at a time. */
  private from(o: number, t: number) {
    const { d } = this.s, by = t - d[o + 3];
    d[o] += d[o + 4] * by;
    d[o + 1] += d[o + 5] * by + 0.5 * d[o + 14] * by * by;
    d[o + 2] += d[o + 6] * by;
    d[o + 5] += d[o + 14] * by;
    d[o + 8] += d[o + 10] * by;
    d[o + 9] += d[o + 11] * by;
    d[o + 3] = t;
  }

  private step(i: number, ground: Ground) {
    const { s, next, what, floor } = this, { d } = s, o = 16 * i, t = next[i], half = d[o + 7] / 2;
    if (what[i] === LYING) {
      const g = ground.under(d[o], d[o + 2], d[o + 1]) + half;
      next[i] = t + LIES * (0.8 + 0.4 * Math.random());
      if (Math.abs(g - d[o + 1]) < 0.02) return;
      s.touch(i);
      d[o + 3] = t;
      if (g > d[o + 1]) {
        d[o + 1] = g;
        return;
      }
      d[o + 14] = G;
      what[i] = FREE;
      next[i] = t;
      return;
    }
    if (what[i] !== FREE) {
      this.from(o, t);
      s.touch(i);
      if (what[i] === CLIFF) {
        d[o + 4] *= -0.3;
        d[o + 6] *= -0.3;
        // is the ground here above it, too? Then it lies on that
        const g = ground.under(d[o], d[o + 2], d[o + 1]) + half;
        if (d[o + 1] < g) {
          what[i] = LAND;
          floor[i] = g;
        }
      }
      if (what[i] === LAND) {
        d[o + 1] = floor[i];
        d[o + 5] = Math.abs(d[o + 5]) * 0.3;
        d[o + 4] *= 0.55;
        d[o + 6] *= 0.55;
        d[o + 10] *= 0.5;
        d[o + 11] *= 0.5;
        if (d[o + 5] < 0.6) {
          d.fill(0, o + 4, o + 7);
          d[o + 10] = d[o + 11] = d[o + 14] = 0;
          what[i] = LYING;
          next[i] = t + LIES;
          return;
        }
      } else if (what[i] === ROOF) d[o + 5] = -0.3 * Math.max(0, d[o + 5]);
      what[i] = FREE;
    }
    // what is in the way soon?
    const by = t - d[o + 3], at = (h: number) => d[o + 1] + d[o + 5] * h + 0.5 * G * h * h, y = at(by), look = (h: number) => ground.under(d[o] + d[o + 4] * h, d[o + 2] + d[o + 6] * h, y) + half;
    const end = by + AHEAD, g = look(end), low = at(end);
    next[i] = t + AHEAD;
    if (low < g - 0.5) {
      for (let k = 1; k <= FINE; k++) {
        const h = by + (AHEAD * k) / FINE, q = look(h);
        if (at(h) < q - 0.5 && y > at(h) - 1) {
          // it can be the ground or something steep: only what is higher than where it is now is steep
          if (q > y + 0.1) {
            what[i] = CLIFF;
            next[i] = t + (AHEAD * (k - 1)) / FINE + 1e-4;
            return;
          }
          break;
        }
      }
    }
    if (low < g) {
      // when does it get there? The later of the two times at which it is as high as that
      const v = d[o + 5], root = Math.sqrt(Math.max(0, v * v - 2 * G * (d[o + 1] - g))), hit = (-v - root) / G;
      what[i] = LAND;
      floor[i] = g;
      next[i] = Math.max(t, Math.min(t + AHEAD, d[o + 3] + hit)) + 1e-5;
      return;
    }
    if (ground.hollow && d[o + 5] + G * by > 0) {
      const roof = ground.ceiling(d[o] + d[o + 4] * end, d[o + 2] + d[o + 6] * end, 0.01, y) - half;
      if (low > roof) {
        const v = d[o + 5], root = Math.sqrt(Math.max(0, v * v - 2 * G * (d[o + 1] - roof)));
        what[i] = ROOF;
        next[i] = Math.max(t, Math.min(t + AHEAD, d[o + 3] + (-v + root) / G)) + 1e-5;
      }
    }
  }

  clear() {
    this.s.clear();
    this.clock = 0;
  }
}

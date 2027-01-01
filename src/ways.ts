import * as THREE from 'three';
import { PLAYER_RADIUS } from './character';
import { BODY, CLIMB, type Level } from './level';

/** Metres between two places that are looked at. */
const CELL = 0.5;
/** Metres one goes down at most without a detour, and the deepest water one walks through. */
const DROP = 1.2, WADE = 0.9;
/** So many places are looked at before it is content with the nearest one it found. */
const MOST = 4000;
/** How much more the distance that is left counts than the way so far: it looks straight ahead first, and finds a way sooner that is nearly the shortest. */
const EAGER = 1.6;
/** Seconds it remembers which steps are possible: then something may have been shot away. */
const KEEPS = 3;

/** Finds out where someone can walk. */
export class Ways {
  private readonly at = new THREE.Vector3();
  /** `danger`: nobody walks there of his own will, such as through a fire. */
  constructor(private readonly level: Level, private readonly danger: (p: THREE.Vector3) => boolean) {}

  /** From one place to the next, at most half a metre away: how high he stands there, or null if he can't get there. */
  step(x0: number, z0: number, y: number, x: number, z: number): number | null {
    const { level } = this, r = PLAYER_RADIUS * 0.6;
    if (level.offLimits(x, z, { x: x0, z: z0 }) || Math.abs(x) > level.arena - 0.4 || Math.abs(z) > level.arena - 0.4) return null;
    const g = level.groundAt(x, z, r, y, CLIMB);
    if (g > y + CLIMB || g < y - DROP) return null;
    if (level.blocked(x, z, PLAYER_RADIUS + 0.03, Math.max(y - 0.3, Math.min(y, g)), BODY, CLIMB)) return null;
    const p = this.at.set(x, g + 0.05, z), w = level.waterAt(p);
    if ((w && w.top - g > WADE) || level.tooDeep(x, z, r, g) || this.danger(p)) return null;
    return g;
  }

  private readonly steps = new Map<number, number | null>();
  private since = 0;
  /** One step on the grid, in direction `way` of AROUND from place `key`. Many look for ways at the same places. */
  hop(key: number, way: number, x: number, z: number, y: number): number | null {
    const now = performance.now() / 1000;
    if (now - this.since > KEEPS) {
      this.steps.clear();
      this.since = now;
    }
    const id = key * 8 + way, known = this.steps.get(id);
    if (known !== undefined) return known;
    const [dx, dz] = AROUND[way];
    let to: number | null = y;
    if (dx && dz) to = this.step(x * CELL, z * CELL, to, (x + dx / 2) * CELL, (z + dz / 2) * CELL); // not across a corner
    if (to !== null) to = this.step((x + dx / 2) * CELL, (z + dz / 2) * CELL, to, (x + dx) * CELL, (z + dz) * CELL);
    this.steps.set(id, to);
    return to;
  }

  /** Can he go there in a straight line? */
  line(from: THREE.Vector3, to: THREE.Vector3): boolean {
    const dx = to.x - from.x, dz = to.z - from.z, n = Math.ceil(Math.hypot(dx, dz) / 0.35);
    let { x, y, z } = from;
    for (let i = 1; i <= n; i++) {
      const nx = from.x + (dx * i) / n, nz = from.z + (dz * i) / n, g = this.step(x, z, y, nx, nz);
      if (g === null) return false;
      [x, y, z] = [nx, g, nz];
    }
    return Math.abs(y - to.y) < 1.5;
  }
}

interface Node { x: number; z: number; y: number; far: number; guess: number; from: Node | null; done: boolean }
const AROUND = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];

/** Looks for a way around things, a little in each frame. */
export class Search {
  /** Once it is done: the places to go to one after the other. If there is no way, it ends as near as one gets. */
  route: THREE.Vector3[] | null = null;
  /** Nobody waits for it any more. */
  dropped = false;
  private readonly known = new Map<number, Node>();
  private readonly open: Node[] = []; // a heap, the most promising one first
  private best: Node;
  private count = 0;

  constructor(private readonly ways: Ways, from: THREE.Vector3, private readonly to: THREE.Vector3) {
    this.best = { x: Math.round(from.x / CELL), z: Math.round(from.z / CELL), y: from.y, far: 0, guess: 0, from: null, done: false };
    this.best.guess = this.left(this.best);
    this.known.set(this.key(this.best.x, this.best.z, from.y), this.best);
    this.push(this.best);
  }

  private key(x: number, z: number, y: number) {
    return ((x + 1024) * 2048 + z + 1024) * 64 + THREE.MathUtils.clamp(Math.round(y / 1.5) + 24, 0, 63);
  }
  private left(n: { x: number; z: number }) {
    return EAGER * Math.hypot(n.x - this.to.x / CELL, n.z - this.to.z / CELL);
  }
  private push(n: Node) {
    const h = this.open;
    let i = h.push(n) - 1;
    for (let up = (i - 1) >> 1; i > 0 && h[up].far + h[up].guess > n.far + n.guess; up = (i - 1) >> 1) {
      h[i] = h[up];
      i = up;
    }
    h[i] = n;
  }
  private pop(): Node | undefined {
    const h = this.open, top = h[0], n = h.pop();
    if (!n || n === top) return top;
    let i = 0;
    for (;;) {
      let k = 2 * i + 1;
      if (k >= h.length) break;
      if (k + 1 < h.length && h[k + 1].far + h[k + 1].guess < h[k].far + h[k].guess) k++;
      if (h[k].far + h[k].guess >= n.far + n.guess) break;
      h[i] = h[k];
      i = k;
    }
    h[i] = n;
    return top;
  }

  /** Goes on until the time (of performance.now()) is up. True when it is done. */
  run(until: number): boolean {
    while (!this.route) {
      const n = this.pop();
      if (!n || this.count++ > MOST) this.end(this.best);
      else if (!n.done) {
        n.done = true;
        if (n.guess < this.best.guess) this.best = n;
        if (n.guess < 1.2 * EAGER && Math.abs(n.y - this.to.y) < 1.5) this.end(n);
        else this.spread(n);
      }
      if (performance.now() > until) break;
    }
    return !!this.route;
  }

  private spread(n: Node) {
    const here = this.key(n.x, n.z, n.y);
    for (let way = 0; way < 8; way++) {
      const [dx, dz] = AROUND[way], x = n.x + dx, z = n.z + dz, long = dx && dz ? Math.SQRT2 : 1, y = this.ways.hop(here, way, n.x, n.z, n.y);
      if (y === null) continue;
      const far = n.far + long, key = this.key(x, z, y), was = this.known.get(key);
      if (was && (was.done || was.far <= far)) continue;
      const next: Node = { x, z, y, far, guess: this.left({ x, z }), from: n, done: false };
      this.known.set(key, next);
      this.push(next);
    }
  }

  private end(n: Node) {
    this.route = n.guess < 1.2 * EAGER ? [this.to.clone()] : [];
    for (let q: Node | null = n; q?.from; q = q.from) this.route.unshift(new THREE.Vector3(q.x * CELL, q.y, q.z * CELL));
  }
}

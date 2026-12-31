import * as THREE from 'three';
import { cutaway } from './cutaway';
import { LIMITS, type SpringDef } from './leveldata';
import { bounced } from './light';
import { FOAM, cubes, emit, tickWater, waterTime, type Spray } from './foam';
import { mirrors } from './mirror';
import { NOISE } from './pass';
import { hash3 } from './voxel';

/**
 * Flowing water, like a bucket of it in Minecraft. A water block never runs dry. From it, water
 * spreads over the ground, a little lower with every step, until its reach is used up. Where
 * the ground ends it falls, and starts to spread anew at the bottom. When something gives way or
 * gets in the way, it finds its new course step by step, and drains where nothing feeds it.
 *
 * As long as there is lower ground near, water doesn't spread: it runs there as a stream about as
 * wide as its block, along a line that course() finds. Where the line ends, on level ground, it spreads.
 */
export interface PlacedSpring extends SpringDef {
  base: number; // height of the ground under it
}
export interface FlowWorld {
  half: number; // of the arena, metres
  /** What is solid at a place: heights from–to, ascending, the first from -Infinity. May overlap. */
  solids(x: number, z: number): number[];
  sea: number; // level of the water that is there anyway, or -Infinity
}

const C = 0.25; // width of a cell, metres
const EPS = 0.02;
const MOST = 48000; // cells with water
const LIFT = 0.5; // however low its block is, water rises this much to get over bumps, metres
const DROP = 0.45; // ground that is this much lower draws a stream, metres
const SEEK = 12; // how far a stream looks for it, at most
const TRICKLE = 2; // how far a stream with a reach below 0 gets on level ground

interface Spot {
  c: number; // column
  floor: number;
  roof: number;
  head: number; // height of the surface
  rise: number; // how high it could rise here: it flows over everything below that
  fall: number; // height it falls from, or -Infinity
  src: boolean; // inside a water block
  s: number; // which one feeds it
  dx: number; // where it flows to
  dz: number;
  free: boolean; // it spreads to all sides
}
interface Course {
  /** Columns that the stream of a block may take, and up to what height of the ground it spreads there, or -Infinity. */
  way: Map<number, number>;
  /** If it ends in a hole: the columns of that, which hold all of it. */
  hole: Set<number> | null;
}

export class Flow {
  private readonly meshes: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.MeshLambertMaterial>[];
  private readonly look = { uTint: { value: vectors() }, uLook: { value: vectors() }, uFoamTint: { value: vectors() }, uBody: { value: vectors() } };
  private n = 0;
  private springs: PlacedSpring[] = [];
  private world: FlowWorld | null = null;
  private spots = new Map<number, Spot[]>();
  private readonly air = new Map<number, number[]>();
  private readonly beds = new Map<number, number>();
  private readonly sources = new Map<number, number[]>(); // springs over a column
  private courses: (Course | null)[] = []; // for every block; null: it spreads right away
  private astray = false; // they have to be found again
  private queue = new Set<number>();
  private count = 0;
  private wait = 0;
  private changed = false;
  private sinceMesh = 0;
  private took = 0; // to draw it, seconds
  /** Goes up when the water changes. */
  version = 0;

  constructor(scene: THREE.Scene, private readonly spray: Spray) {
    // first only the depth, so that of all the voxels behind each other just the nearest shows
    this.meshes = [true, false].map((first) => {
      const m = new THREE.Mesh(cubes(), flowMaterial(this.look, first));
      m.material.colorWrite = !first;
      m.renderOrder = first ? -2 : -1;
      m.frustumCulled = m.visible = false;
      m.receiveShadow = !first;
      scene.add(m);
      return m;
    });
  }

  /** Starts over with these water blocks. */
  start(world: FlowWorld, springs: PlacedSpring[]) {
    this.world = world;
    this.springs = springs;
    this.courses = [];
    this.n = Math.ceil((2 * world.half) / C - 1e-6);
    this.spots.clear();
    this.count = 0;
    this.queue.clear();
    this.place();
    this.changed = true;
  }

  /** Lets it flow until nothing changes, or for this many milliseconds. */
  solve(ms: number) {
    tickWater();
    const end = performance.now() + ms;
    while (this.queue.size && performance.now() < end) this.tick();
    if (!this.changed) return;
    this.changed = false;
    this.draw();
  }

  private place() {
    this.sources.clear();
    const at = (v: number) => Math.min(this.n - 1, Math.max(0, Math.floor((v + this.world!.half) / C)));
    this.springs.forEach((s, i) => {
      if (s.off) return;
      for (let z = at(s.z - s.sz / 2 + 0.01); z <= at(s.z + s.sz / 2 - 0.01); z++)
        for (let x = at(s.x - s.sx / 2 + 0.01); x <= at(s.x + s.sx / 2 - 0.01); x++) {
          const c = x + this.n * z, list = this.sources.get(c);
          if (list) list.push(i);
          else this.sources.set(c, [i]);
        }
    });
    this.invalidate();
  }

  /** Turns water block number i on or off. The water it gave runs dry. */
  turn(i: number, on: boolean) {
    const s = this.springs[i];
    if (!s || !s.off === on) return;
    if (on) delete s.off;
    else s.off = true;
    this.place();
  }
  isOn(i: number): boolean {
    return !!this.springs[i] && !this.springs[i].off;
  }

  /** Something solid changed, anywhere or within r of p. */
  invalidate(p?: THREE.Vector3, r = 0) {
    if (!this.active) return;
    this.astray = true;
    if (p) {
      const at = (v: number) => Math.min(this.n - 1, Math.max(0, Math.floor((v + this.world!.half) / C)));
      for (let z = at(p.z - r - 2 * C); z <= at(p.z + r + 2 * C); z++)
        for (let x = at(p.x - r - 2 * C); x <= at(p.x + r + 2 * C); x++) {
          const c = x + this.n * z;
          this.air.delete(c);
          this.beds.clear();
          this.queue.add(c);
          if (this.spots.has(c)) this.changed = true;
        }
      return;
    }
    this.changed = true;
    this.air.clear();
    this.beds.clear();
    for (const c of this.spots.keys()) {
      this.queue.add(c);
      for (const [d] of this.neighbours(c)) this.queue.add(d);
    }
    for (const c of this.sources.keys()) this.queue.add(c);
  }

  get active(): boolean {
    return this.springs.length > 0 || this.spots.size > 0;
  }

  /** Free heights of a column: floor, roof, floor, roof … */
  private spaces(c: number): number[] {
    let a = this.air.get(c);
    if (a) return a;
    const w = this.world!, x = ((c % this.n) + 0.5) * C - w.half, z = (Math.floor(c / this.n) + 0.5) * C - w.half;
    const solid = w.solids(x, z), runs: [number, number][] = [];
    for (let i = 0; i < solid.length; i += 2) runs.push([solid[i], solid[i + 1]]);
    runs.sort((p, q) => p[0] - q[0]);
    a = [];
    let top = -Infinity;
    for (const [from, to] of runs) {
      if (top > -Infinity && from > top + 0.1) a.push(top, from);
      top = Math.max(top, to);
    }
    a.push(top, Infinity);
    this.air.set(c, a);
    return a;
  }

  private depthOf(s: number) {
    return Math.min(1, this.springs[s].h) * 0.55; // lower than the block, so that it can be told apart
  }
  private liftOf(s: number) {
    return Math.max(LIFT, this.depthOf(s));
  }
  /** The ground with its small dips filled up, so that shallow water lies level on bumps. */
  private bed(c: number, floor: number): number {
    const key = c + Math.round(floor * 1000 + 1e5) * 1e6, had = this.beds.get(key);
    if (had !== undefined) return had;
    const { n } = this, x = c % n, z = Math.floor(c / n), R = 2, W = 4 * R + 1, f: number[] = [];
    for (let b = -2 * R; b <= 2 * R; b++) for (let a = -2 * R; a <= 2 * R; a++) {
      const u = x + a, v = z + b;
      let y = NaN; // no ground of about this height
      if (u >= 0 && v >= 0 && u < n && v < n) {
        const s = this.spaces(u + n * v);
        for (let i = 0; i < s.length; i += 2) if (Math.abs(s[i] - floor) < LIFT) y = s[i];
      }
      f.push(y);
    }
    let low = Infinity;
    for (let b = R; b <= 3 * R; b++) for (let a = R; a <= 3 * R; a++) {
      let top = -Infinity;
      for (let q = -R; q <= R; q++) for (let p = -R; p <= R; p++) {
        const y = f[a + p + W * (b + q)];
        if (y > top) top = y;
      }
      low = Math.min(low, top);
    }
    this.beds.set(key, low);
    return low;
  }
  private stepOf(s: number, high = this.liftOf(s)) {
    const { reach } = this.springs[s];
    return reach ? high / ((reach > 0 ? reach : TRICKLE) / C) : Infinity;
  }

  /** Finds the way down from a water block, and marks the columns beside it. */
  private course(s: number): Course | null {
    const q = this.springs[s], { n } = this, { half: H, sea } = this.world!;
    if (q.off || !q.reach) return null;
    const cx = (q.x + H) / C - 0.5, cz = (q.z + H) / C - 0.5, deep = this.liftOf(s);
    // where to look from: at first all of the block
    let from: [c: number, floor: number][] = [], x0 = cx, z0 = cz, y0 = -Infinity, near = Infinity;
    for (const [c, list] of this.sources) if (list.includes(s)) {
      const a = this.spaces(c), top = q.base + q.up + q.h;
      let floor = -Infinity;
      for (let i = 0; i < a.length; i += 2) if (a[i] < top - EPS) floor = a[i];
      if (floor === -Infinity) continue;
      from.push([c, floor]);
      const d = Math.hypot((c % n) - cx, Math.floor(c / n) - cz);
      if (d < near - 1e-6) [near, y0] = [d, floor];
    }
    const line: [x: number, z: number, y: number][] = [[x0, z0, y0]], seek = Math.min(SEEK, q.reach > 0 ? q.reach : TRICKLE) / C;
    let hole: Course['hole'] = null, hx = 0, hz = 0, sunk = false, climb = 0.5 * deep;
    for (let k = 0; k < 400 && from.length && !sunk; k++) {
      // all around, as far as water gets without going up much
      const back = new Map<number, number>(from.map(([c]) => [c, -1]));
      let ring = from, best = -Infinity, to: [c: number, floor: number] | null = null, last = seek + 1;
      for (let d = 1; d <= last && ring.length; d++) {
        const next: typeof ring = [];
        for (const [c, f] of ring)
          for (const [o] of this.neighbours(c)) {
            if (back.has(o)) continue;
            const a = this.spaces(o);
            let floor = -Infinity;
            for (let i = 0; i < a.length; i += 2) if (a[i] <= Math.min(f, y0) + climb + EPS && a[i + 1] > f + EPS) floor = a[i];
            if (floor === -Infinity) continue;
            back.set(o, c);
            next.push([o, floor]);
            const ends = floor < sea - EPS && floor < y0 - EPS, fall = y0 - Math.max(floor, sea);
            if (!ends && fall < DROP) continue;
            const dx = (o % n) - x0, dz = Math.floor(o / n) - z0, far = Math.hypot(dx, dz);
            if (best === -Infinity) last = Math.min(last, Math.max(7, d * 1.2)); // the first one may not be the steepest
            const score = (fall / (far + 1)) * (1 + 0.25 * ((dx * hx + dz * hz) / (far || 1)));
            if (score > best) [best, to] = [score, [o, floor]];
          }
        ring = next;
      }
      if (!to) {
        if (climb > 0.5 * deep) {
          if (!ring.length) hole = new Set(back.keys());
          break;
        }
        climb = deep; // out of a crater, over its rim, as high as water stands
        continue;
      }
      climb = 0.5 * deep;
      // the way there, straight where that is possible
      const way: number[] = [];
      for (let c = to[0]; c >= 0; c = back.get(c)!) way.push(c);
      way.reverse();
      const clear = (ax: number, az: number, b: number) => {
        const bx = b % n, bz = Math.floor(b / n), m = Math.ceil(Math.hypot(bx - ax, bz - az) * 2);
        for (let i = 1; i < m; i++) if (!back.has(Math.round(ax + ((bx - ax) * i) / m) + n * Math.round(az + ((bz - az) * i) / m))) return false;
        return true;
      };
      for (let i = 0; i < way.length; ) {
        let j = way.length - 1;
        while (j > i && !clear(x0, z0, way[j])) j--;
        const x = way[j] % n, z = Math.floor(way[j] / n), l = Math.hypot(x - x0, z - z0);
        if (l) [hx, hz] = [(x - x0) / l, (z - z0) / l];
        line.push([x, z, to[1]]);
        [x0, z0] = [x, z];
        i = j + 1;
      }
      y0 = to[1];
      sunk = y0 < sea - EPS;
      from = [to];
    }
    if (line.length < 2) return null;
    // as wide as the block is across the way it leaves it
    const [ax, az] = line[0], out = line.find(([x, z]) => Math.hypot(x - ax, z - az) > 6) ?? line[line.length - 1], l = Math.hypot(out[0] - ax, out[1] - az) || 1;
    const across = (Math.abs(out[1] - az) * q.sx + Math.abs(out[0] - ax) * q.sz) / l;
    const wide = Math.max(1.2, (across / 2 / C) * (q.reach > 0 ? 1 + q.reach / LIMITS.springReach : 1 - (0.8 * q.reach) / LIMITS.springThin));
    const course: Course['way'] = new Map(), end = line[line.length - 1];
    let run = 0;
    for (let i = 1; i < line.length; i++) {
      const [px, pz] = line[i - 1], [x, z] = line[i], dx = x - px, dz = z - pz, len = Math.hypot(dx, dz), r = wide + 1;
      if (!len) continue;
      for (let v = Math.max(0, Math.ceil(Math.min(pz, z) - r)); v <= Math.min(n - 1, Math.max(pz, z) + r); v++)
        for (let u = Math.max(0, Math.ceil(Math.min(px, x) - r)); u <= Math.min(n - 1, Math.max(px, x) + r); u++) {
          const t = ((u - px) * dx + (v - pz) * dz) / (len * len), e = Math.min(1, Math.max(0, t));
          if (i === 1 && t < -0.5 / len) continue; // not behind the block
          // its banks aren't quite straight
          const bank = wide + Math.min(1, wide * 0.12) * Math.sin((run + e * len) * 0.45 + s);
          if (Math.hypot(u - px - dx * e, v - pz - dz * e) <= Math.max(1.2, bank)) course.set(u + n * v, -Infinity);
        }
      run += len;
    }
    if (!sunk && q.reach > 0)
      for (const c of course.keys()) if (Math.hypot((c % n) - end[0], Math.floor(c / n) - end[1]) <= wide + 1) course.set(c, end[2] + 0.5 * deep + EPS);
    return { way: course, hole };
  }

  private findCourses() {
    this.astray = false;
    this.springs.forEach((_, s) => {
      const old = this.courses[s], now = this.course(s);
      if (old === now || (old && now && old.way.size === now.way.size && old.hole?.size === now.hole?.size && [...now.way].every(([c, y]) => old.way.get(c) === y) && [...(now.hole ?? [])].every((c) => old.hole!.has(c)))) return;
      this.courses[s] = now;
      const again = (c: number) => {
        this.queue.add(c);
        for (const [d] of this.neighbours(c)) this.queue.add(d);
      };
      for (const [c, list] of this.spots) if (list.some((p) => p.s === s)) again(c);
      now?.way.forEach((_, c) => again(c));
    });
  }
  private neighbours(c: number): [number, number, number][] {
    const x = c % this.n, z = Math.floor(c / this.n), out: [number, number, number][] = [];
    if (x > 0) out.push([c - 1, -1, 0]);
    if (x < this.n - 1) out.push([c + 1, 1, 0]);
    if (z > 0) out.push([c - this.n, 0, -1]);
    if (z < this.n - 1) out.push([c + this.n, 0, 1]);
    return out;
  }

  /** What a column would hold, going by its neighbours as they are now. */
  private want(c: number): Spot[] {
    const out: Spot[] = [], a = this.spaces(c), sea = this.world!.sea;
    for (let i = 0; i < a.length; i += 2) {
      const floor = a[i], roof = a[i + 1];
      const spot: Spot = { c, floor, roof, head: -Infinity, rise: -Infinity, fall: -Infinity, src: false, s: 0, dx: 0, dz: 0, free: false };
      const feed = (rise: number, fall: number, s: number, dx: number, dz: number, free = false) => {
        spot.fall = Math.max(spot.fall, fall);
        if (rise <= spot.rise) return;
        const course = this.courses[s];
        Object.assign(spot, { rise, s, dx, dz, free: free || !course || floor <= (course.way.get(c) ?? -Infinity) });
      };
      for (const s of this.sources.get(c) ?? []) {
        const q = this.springs[s], bottom = q.base + q.up, top = bottom + q.h;
        if (top <= floor + EPS || bottom >= roof - EPS) continue;
        if (bottom <= floor + EPS || (q.up < 0.05 && bottom - floor < 1.5)) {
          feed(Math.min(q.reach ? Math.max(top, floor + this.liftOf(s)) : top, roof), -Infinity, s, 0, 0);
          spot.head = Math.max(spot.head, Math.min(top, roof));
          spot.src = true;
        } else feed(Math.min(floor + this.liftOf(s), bottom), bottom, s, 0, 0);
      }
      if (!spot.src)
        for (const [d, dx, dz] of this.neighbours(c))
          for (const m of this.spots.get(d) ?? []) {
            if (m.floor < sea - EPS || m.rise <= floor + EPS || m.roof <= floor + EPS || m.floor >= roof - EPS) continue;
            const course = this.courses[m.s];
            if (course && !course.way.has(c) && (!m.free || (course.hole && !course.hole.has(c)))) continue;
            const deep = this.liftOf(m.s), h = Math.min(m.rise, m.floor + deep) - this.stepOf(m.s);
            if (h <= floor + EPS) continue;
            if (h - floor <= deep + EPS) feed(Math.min(h, roof), -Infinity, m.s, -dx, -dz, m.free);
            else feed(Math.min(floor + deep, roof), Math.min(h, m.head, roof), m.s, -dx, -dz, m.free);
          }
      if (spot.rise === -Infinity) continue;
      if (!spot.src) {
        // a low block gives shallow water, which gets shallower all the way
        const deep = this.depthOf(spot.s), lift = this.liftOf(spot.s);
        if (deep === lift) spot.head = spot.rise;
        else {
          const bed = Math.min(this.bed(c, floor), spot.rise);
          spot.head = Math.min(roof, Math.max(floor + 0.03, bed + (deep * (spot.rise - bed)) / lift));
        }
      }
      if (floor < sea - EPS && !spot.src) {
        if (spot.fall <= sea && spot.head <= sea) continue;
        spot.fall = Math.max(spot.fall, spot.head);
        spot.head = sea; // it ends in there
      }
      out.push(spot);
    }
    return out;
  }

  private tick() {
    if (this.astray) this.findCourses();
    const next: [number, Spot[]][] = [];
    for (const c of this.queue) {
      const old = this.spots.get(c) ?? [], now = this.want(c);
      if (old.length === now.length && old.every((o, i) => {
        const w = now[i];
        return Math.abs(o.head - w.head) < 1e-4 && Math.abs(o.rise - w.rise) < 1e-4 && Math.abs(o.floor - w.floor) < 1e-4 && (o.fall === w.fall || Math.abs(o.fall - w.fall) < 1e-4) && o.roof === w.roof && o.src === w.src && o.s === w.s && o.free === w.free && o.dx === w.dx && o.dz === w.dz;
      })) continue;
      next.push([c, now]);
    }
    this.queue = new Set();
    for (const [c, now] of next) {
      const had = this.spots.get(c)?.length ?? 0;
      if (now.length && this.count > MOST && !had) continue;
      this.count += now.length - had;
      if (now.length) this.spots.set(c, now);
      else this.spots.delete(c);
      for (const [d] of this.neighbours(c)) this.queue.add(d);
    }
    if (next.length) this.changed = true;
  }

  /** Call every frame. */
  update(dt: number) {
    tickWater();
    this.sinceMesh += dt;
    if (this.queue.size) {
      const speed = this.springs.reduce((m, s) => Math.max(m, s.speed), 0) || 4;
      this.wait -= dt;
      for (let i = 0; this.wait <= 0 && i < 6; i++) {
        this.tick();
        this.wait += C / speed;
      }
      this.wait = Math.max(this.wait, 0);
    }
    if (this.changed && this.sinceMesh > Math.max(0.07, this.took * 5)) {
      this.changed = false;
      this.sinceMesh = 0;
      const start = performance.now();
      this.draw();
      this.took = (performance.now() - start) / 1000;
    }
  }

  /** The water at a place, for a body at height y, or null. `dx`, `dz` is where it flows to. */
  at(x: number, z: number, y: number): { top: number; src: boolean; dx: number; dz: number; color: string } | null {
    if (!this.spots.size || !this.world) return null;
    const ix = Math.floor((x + this.world.half) / C), iz = Math.floor((z + this.world.half) / C);
    if (ix < 0 || iz < 0 || ix >= this.n || iz >= this.n) return null;
    for (const s of this.spots.get(ix + this.n * iz) ?? [])
      if (y >= s.floor - 0.3 && y < s.head && this.springs[s.s]) return { top: s.head, src: s.src, dx: s.dx, dz: s.dz, color: this.springs[s.s].color };
    return null;
  }

  /** Calls back for every place with water: its middle, and the height of the surface. */
  surfaces(each: (x: number, z: number, top: number) => void) {
    const half = this.world?.half ?? 0;
    for (const [c, list] of this.spots) each(((c % this.n) + 0.5) * C - half, (Math.floor(c / this.n) + 0.5) * C - half, Math.max(...list.map((s) => s.head)));
  }

  // ---------- drawing ----------

  /** Everything is made of boxes: columns for the water itself, and cubes that stick out of high sides and fall in waterfalls. */
  private draw() {
    this.version++;
    const n = this.n, half = this.world!.half, sea = this.world!.sea, springs = this.springs, drops: Parameters<typeof emit>[0] = [];
    let room = 24000;
    let buf = new Float32Array(room * 12), count = 0;
    const put = (kind: number, s: number, vox: number, x: number, y0: number, z: number, y1: number, edge: number, run: number, dx: number, dz: number, seed: number) => {
      if (count >= room) {
        const old = buf;
        buf = new Float32Array((room *= 2) * 12);
        buf.set(old);
      }
      const o = 12 * count++;
      buf[o] = x; buf[o + 1] = y0; buf[o + 2] = z; buf[o + 3] = y1;
      buf[o + 4] = edge; buf[o + 5] = run; buf[o + 6] = kind; buf[o + 7] = s;
      buf[o + 8] = vox; buf[o + 9] = dx; buf[o + 10] = dz; buf[o + 11] = seed;
    };
    springs.forEach((s, i) => {
      const c = new THREE.Color(s.color), f = new THREE.Color(s.foamColor);
      this.look.uTint.value[i].set(c.r, c.g, c.b, 0.95 - 0.6 * s.clarity);
      this.look.uLook.value[i].set(1 / s.res, s.waves, s.foam, s.foamWide);
      this.look.uBody.value[i].set(3.5 * 0.05 ** s.clarity, s.shine, 0, 0);
      this.look.uFoamTint.value[i].set(f.r, f.g, f.b, s.speed / 4);
    });
    // fewer, bigger voxels when there is very much of it
    let total = 0;
    for (const list of this.spots.values()) for (const s of list) total += (springs[s.s].res * C) ** 2;
    const coarser = Math.max(1, Math.sqrt(total / MOST_VOXELS));
    const parts = (s: number) => Math.max(1, Math.round((springs[s].res * C) / coarser));

    const near = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    const column = (x: number, z: number) => (x < 0 || z < 0 || x >= n || z >= n ? -1 : x + n * z);
    const open = (c: number, y: number) => {
      if (c < 0) return true;
      const a = this.spaces(c);
      for (let i = 0; i < a.length; i += 2) if (y > a[i] && y < a[i + 1]) return true;
      return false;
    };
    // how far it is to the edge of the water, or to where it lands
    const away = new Map<number, number>();
    const queue: number[] = [];
    for (const [c, list] of this.spots) {
      const x = c % n, z = Math.floor(c / n), low = list[0];
      let d = low.fall > low.head + 0.05 ? 0 : Infinity;
      if (d) for (const [dx, dz] of near) {
        const o = this.spots.get(column(x + dx, z + dz));
        if (!o || o.every((q) => q.head < low.floor)) d = C / 2;
      }
      if (d === Infinity) continue;
      away.set(c, d);
      queue.push(c);
    }
    for (let i = 0; i < queue.length; i++) {
      const c = queue[i], d = away.get(c)!, x = c % n, z = Math.floor(c / n);
      if (d > 3) continue;
      for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) {
        const o = column(x + a, z + b), e = d + (a && b ? C * Math.SQRT2 : C);
        if (o < 0 || !this.spots.has(o) || e >= (away.get(o) ?? 9) - 1e-3) continue;
        away.set(o, e);
        queue.push(o);
      }
    }
    const edgeAt = (x: number, z: number) => {
      const c = column(x, z);
      return c >= 0 && this.spots.has(c) ? Math.min(4, away.get(c) ?? 4) : -C / 2;
    };

    for (const list of this.spots.values())
      for (const s of list) {
        const spring = springs[s.s], x = s.c % n, z = Math.floor(s.c / n), x0 = x * C - half, z0 = z * C - half;
        const k = parts(s.s), v = C / k, step = s.src ? 0 : this.stepOf(s.s, this.depthOf(s.s)) / C;
        const run = s.src ? 0 : Math.max(0, ((s.floor + this.liftOf(s.s) - s.rise) * C) / this.stepOf(s.s));
        const sink = s.floor < sea - EPS, falls = s.fall > s.head + 0.05;
        /** Is the side of this water open to the air at height y? */
        const bare = near.map(([dx, dz]) => {
          const c = column(x + dx, z + dz);
          return { dx, dz, c, next: c < 0 ? [] : this.spots.get(c) ?? [] };
        });
        if (!sink)
          for (let b = 0; b < k; b++) for (let a = 0; a < k; a++) {
            const ox = (a + 0.5) * v - C / 2, oz = (b + 0.5) * v - C / 2, on = ox * s.dx + oz * s.dz;
            // between the middles of four cells
            const fx = ox / C, fz = oz / C, ix = fx < 0 ? -1 : 1, iz = fz < 0 ? -1 : 1, wx = Math.abs(fx), wz = Math.abs(fz);
            const edge = (edgeAt(x, z) * (1 - wx) + edgeAt(x + ix, z) * wx) * (1 - wz) + (edgeAt(x, z + iz) * (1 - wx) + edgeAt(x + ix, z + iz) * wx) * wz;
            put(0, s.s, v, x0 + C / 2 + ox, s.floor, z0 + C / 2 + oz, Math.max(s.floor + 0.03, s.head - on * step), s.src && !falls ? edge + 0.05 : edge, run + on, s.src || s.free ? 0 : s.dx, s.src || s.free ? 0 : s.dz, s.src ? 1 : 0);
          }
        // cubes that move in and out of the sides of a block
        if (s.src && !sink)
          for (const { dx, dz, c, next } of bare) {
            const low = Math.max(s.floor, ...next.filter((o) => o.floor < s.head).map((o) => o.head));
            if (s.head - low < 1.5 * v || !open(c, (low + s.head) / 2)) continue;
            for (let y = low + v / 2; y < s.head - v * 0.4; y += v)
              for (let a = 0; a < k; a++) {
                const u = (a + 0.5) * v - C / 2;
                put(1, s.s, v, x0 + C / 2 + (dx ? dx * (C / 2 - v / 2) : u), y, z0 + C / 2 + (dz ? dz * (C / 2 - v / 2) : u), 0, 9, 0, dx, dz, 0);
              }
          }
        if (falls) {
          put(3, s.s, v, x0 + C / 2, s.head - 0.05, z0 + C / 2, s.fall - v * 0.25, 9, 0, C, 0, 0);
          if (bare.some(({ next, c }) => !next.some((o) => o.fall >= s.fall - 0.3 && o.floor < s.fall) && open(c, (s.head + s.fall) / 2)))
            for (let b = 0; b < k; b++) for (let a = 0; a < k; a++) {
              const m = Math.min(40, Math.ceil((s.fall - s.head) / (v * 4)));
              for (let q = 0; q < m; q++) put(2, s.s, v, x0 + (a + 0.5) * v, s.head, z0 + (b + 0.5) * v, s.fall, 9, 0, s.dx, s.dz, (q + hash3(s.c, a, b)) / m);
            }
          emit(drops, spring, x0 + C / 2, s.head, z0 + C / 2, 0, 0, 1 + 6 * Math.min(1, (s.fall - s.head) / 0.8), 1 + Math.min(1.5, (s.fall - s.head) * 0.3), s.c); // hardly any where it only runs down a step
        } else if (!sink && !s.src) {
          const out = bare.find(({ next }) => !next.length);
          if (out) emit(drops, spring, x0 + C / 2, s.head, z0 + C / 2, -out.dx, -out.dz, 1.2, 0.7, s.c);
        }
      }
    // blocks that hang in the air, wholly or in part
    springs.forEach((s, i) => {
      if (s.up < 0.05) return;
      const y0 = s.base + s.up, y1 = y0 + s.h, bits = (w: number, v: number) => Math.max(1, Math.round(w / v));
      const v = Math.max(C / parts(i), Math.sqrt((s.sx * s.sz) / 16000)), a = bits(s.sx, v), b = bits(s.sz, v);
      for (let iz = 0; iz < b; iz++) for (let ix = 0; ix < a; ix++) {
        const x = s.x + ((ix + 0.5) / a - 0.5) * s.sx, z = s.z + ((iz + 0.5) / b - 0.5) * s.sz;
        put(0, i, v, x, y0, z, y1, 9, 0, 0, 0, 1);
        for (const [dx, dz] of near) {
          if (dx ? ix !== (dx > 0 ? a - 1 : 0) : iz !== (dz > 0 ? b - 1 : 0)) continue;
          for (let y = y0 + v / 2; y < y1 - v * 0.4; y += v) put(1, i, v, x, y, z, 0, 9, 0, dx, dz, 0);
        }
      }
    });
    this.spray.set('flow', drops);
    const g = cubes(), data = new THREE.InstancedInterleavedBuffer(buf.subarray(0, 12 * count), 12);
    ['aA', 'aB', 'aC'].forEach((name, i) => g.setAttribute(name, new THREE.InterleavedBufferAttribute(data, 4, 4 * i)));
    g.instanceCount = count;
    this.meshes[0].geometry.dispose();
    for (const m of this.meshes) {
      m.geometry = g;
      m.visible = count > 0;
    }
  }
}

/** The mirror image on it, and glints on single voxels. */
const WATERY = `
  waterM *= 1.0 - waterF;
  if (waterM > 0.0 && dot(waterN, waterN) > 0.0) {
    vec3 in_ = normalize(waterAt - cameraPosition), R = reflect(in_, waterN);
    vec3 even = waterN.y > 0.7 ? normalize(vec3(waterN.x, waterN.y * 20.0, waterN.z)) : waterN; // waves would tear the image to pieces
    float m = mirrorBy(waterM, dot(-in_, waterN));
    vec4 image = mirrorImage(waterAt, waterN, reflect(in_, even), 0.06);
    image.rgb += sunOn(R, image.a);
    if (waterN.y > 0.7) {
      vec2 cell = floor(vWaterS.zw / vWaterK.x + 0.01);
      image.rgb += uSunLit * image.a * 5.0 * step(0.985, sideHash(cell + floor(uWaterTime * 1.5 + sideHash(cell) * 7.0))) * min(1.0, 20.0 * length(vWaterS.xy));
    }
    float all_ = 1.0 - (1.0 - diffuseColor.a) * (1.0 - m);
    outgoingLight = (outgoingLight * diffuseColor.a * (1.0 - m) + image.rgb * m) / all_;
    diffuseColor.a = all_;
  }`;
const MOST_VOXELS = 60000; // on the surface of all flowing water
function vectors() {
  return Array.from({ length: LIMITS.springs }, () => new THREE.Vector4());
}

/** Places and colours the boxes of Flow.draw. On top they look like the lake, see water.ts. `first`: only how far away they are. */
function flowMaterial(look: Record<string, THREE.IUniform>, first: boolean): THREE.MeshLambertMaterial {
  const mat = new THREE.MeshLambertMaterial({ transparent: true });
  mat.defines = { NO_COVER: '' }; // nothing lies on it
  mat.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, bounced, look, { uWaterTime: waterTime });
    s.vertexShader = `
      attribute vec4 aA, aB, aC; // x, bottom, z, top; way to the edge, way it ran, kind, block; size, direction, seed
      uniform vec4 uTint[${LIMITS.springs}], uLook[${LIMITS.springs}], uFoamTint[${LIMITS.springs}], uBody[${LIMITS.springs}]; uniform float uWaterTime;
      varying vec4 vWater; varying vec3 vWaterP; flat varying vec3 vWaterK; flat varying vec4 vWaterB, vWaterS;
      ${FOAM}
      ${NOISE}
      float swellAt(vec2 p) {
        return noise(vec3(p * 0.9 + uWaterTime * vec2(0.25, 0.12), uWaterTime * 0.3)) + 0.45 * noise(vec3(p * 2.7 - uWaterTime * vec2(0.2, 0.42), uWaterTime * 0.55 + 9.0));
      }
      ${s.vertexShader}`.replace('#include <begin_vertex>', `
        int block = int(aB.w + 0.5);
        vec4 tint = uTint[block], look = uLook[block], white = uFoamTint[block];
        float v = aC.x, time = uWaterTime, pace = white.w, tone, foam = 0.0;
        vec3 transformed;
        vec2 cell = floor(aA.xz / v + 0.01);
        vWaterB = vec4(uBody[block].xy, aA.y, aA.w - (0.1 + v * 1.1) * look.y - v * 0.6);
        vWaterS = vec4(0.0, 0.0, aA.xz);
        if (aB.z < 0.5) {
          // waves run away from the source, and rise and fall by half voxels
          float run = aB.y, swell = foamPatch(aA.xz * 1.3 + vec2(time * 0.35, -time * 0.28));
          float w = sin(run * 3.2 - time * pace * 3.4 + swell * 5.0) * 0.6 + (foamPatch(aA.xz * 2.9 - time * 0.6) - 0.5) * 1.1, e = 0.06;
          bool still = aC.w > 0.5;
          float s0 = swellAt(aA.xz);
          vWaterS.xy = vec2(swellAt(aA.xz + vec2(e, 0.0)) - s0, swellAt(aA.xz + vec2(0.0, e)) - s0) / e * 0.22 * look.y;
          if (!still) vWaterS.xy += aC.yz * cos(run * 3.2 - time * pace * 3.4 + swell * 5.0) * 0.12 * look.y;
          float q = v * 0.5, tall = aA.w - aA.y;
          foam = foamOn((cell + 0.5) * v, max(aB.x, 0.0), look.w, look.z, time);
          float fleck = aC.w < 0.5 && w > 0.5 && foamHash(cell + floor(run * 2.0 - time * pace * 1.2)) < 0.4 * look.z ? 0.7 : 0.0;
          foam = max(foam, fleck);
          float wave = still ? clamp(floor((s0 - 0.72) * (0.1 + v * 1.1) * 1.5 * look.y / q + 0.5) * q, -tall * 0.7, tall) : floor(w * look.y * min(0.05 + v * 0.8, tall * 0.7) / q + 0.5) * q;
          float top = max(q * 0.4, tall + wave) + foam * q * 0.6;
          transformed = vec3(aA.x + position.x * v, aA.y + (position.y + 0.5) * top, aA.z + position.z * v);
          tone = floor(clamp(foamHash(cell) * 0.45 + (still ? s0 - 0.45 : w * 0.3 + 0.25), 0.0, 0.999) * 4.0) / 3.0;
        } else if (aB.z < 1.5) {
          float n = foamPatch(vec2((aA.x + aA.z) * 3.0, aA.y * 3.0 + time * 0.9) + aC.yz * 7.0), out_ = floor(n * 4.0 - 1.2) * 0.22 * look.y;
          float size = out_ > 0.0 ? v : 0.0;
          transformed = vec3(aA.x, aA.y, aA.z) + vec3(aC.y, 0.0, aC.z) * out_ * v + position * size;
          tone = n * 0.9 + 0.1 * foamHash(cell + aA.y);
          foam = n > 0.8 ? 0.35 * min(1.0, look.z * 1.5) : 0.0;
        } else if (aB.z < 2.5) {
          // off a high edge they fall; down the small steps of a slope they tumble along with the water, long enough to be followed by eye
          float tall = aA.w - aA.y, fall = smoothstep(0.4, 1.2, tall), far = length(aC.yz) * 0.8 * (1.0 - fall);
          float way = aC.w + time / max(tall / 4.5, mix(0.8 / (0.4 + 0.6 * pace), 0.25, fall)), turn = floor(way), down = fract(way);
          vec2 r = vec2(foamHash(cell + turn * 0.37 + aC.w * 31.0), foamHash(cell.yx + turn * 0.71 + aC.w * 17.0));
          vec3 at = vec3(aA.x, aA.w - down * tall * max(1.0, far * 4.0), aA.z) + vec3(r.x - 0.5, 0.0, r.y - 0.5) * v * (0.7 + 1.6 * down);
          at += vec3(aC.y, 0.0, aC.z) * far * (down - 0.3) + vec3(0.0, (1.0 - fall) * v * (0.3 + 2.0 * r.x) * 4.0 * down * (1.0 - down), 0.0);
          // they grow and shrink, so that none pops up or vanishes
          float size = v * (0.6 + 0.6 * r.y) * smoothstep(0.0, 0.2, down) * (1.0 - smoothstep(0.75, 1.0, down));
          transformed = at + position * vec3(size, size * (1.4 + 1.6 * r.x), size);
          tone = 0.4 + 0.6 * r.x;
          foam = r.x + 0.35 * down < 0.75 * look.z ? 0.9 : 0.0;
        } else {
          transformed = vec3(aA.x + position.x * aC.y, mix(aA.y, aA.w, position.y + 0.5), aA.z + position.z * aC.y);
          tone = 0.3;
        }
        if (aB.z > 0.5) tone = floor(clamp(tone, 0.0, 0.999) * 5.0) / 4.0;
        vec3 deep = tint.rgb * 0.62, plain_ = tint.rgb * 0.5 * (mix(0.78, 1.12, tone) + 0.32 * tone * tone), light = mix(tint.rgb * 1.45, vec3(1.0), 0.07);
        vWater = vec4(mix(aB.z < 0.5 ? plain_ : mix(deep, light, tone) * (aB.z < 1.5 ? 0.6 : 1.0), white.rgb * (0.9 + 0.1 * foamHash(cell + 3.0)), foam), aB.z < 0.5 ? foam : min(1.0, tint.a + foam * 0.5));
        vWaterP = transformed;
        vWaterK = vec3(v, aB.z, mix(0.4, 4.5, smoothstep(0.4, 1.2, aA.w - aA.y))); // the last: how fast a waterfall runs`);
    s.fragmentShader = `varying vec4 vWater; varying vec3 vWaterP; flat varying vec3 vWaterK; flat varying vec4 vWaterB, vWaterS; uniform float uWaterTime;
      float sideHash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
      ${s.fragmentShader}`.replace('#include <color_fragment>', `
        diffuseColor = vWater;
        float waterM = vWaterB.y, waterF = 0.0; vec3 waterN = vec3(0.0), waterAt = vWaterP;
        if (vWaterK.y < 0.5 || vWaterK.y > 2.5) {
          // tall sides are voxels on top of each other; those of a waterfall run down
          vec3 N = normalize(cross(dFdx(vWaterP), dFdy(vWaterP)));
          vec3 in_ = normalize(vWaterP - cameraPosition);
          if (dot(N, in_) > 0.0) N = -N;
          waterN = N;
          if (vWaterK.y < 0.5) {
            // how much water is behind it; foam hides that
            waterF = vWater.a;
            float thick = clamp((vWaterP.y - vWaterB.z) / max(-in_.y, 0.25), abs(N.y) < 0.5 ? 0.8 : 0.0, 6.0);
            diffuseColor.a = mix(1.0 - 0.8 * exp(-thick * vWaterB.x), 1.0, waterF * 0.92);
          }
          if (vWaterK.y < 0.5 && abs(N.y) < 0.5 && vWaterP.y > vWaterB.w) {
            // the side of a wave
            diffuseColor.rgb *= abs(N.x) > 0.5 ? 0.72 : 0.84;
            waterM = 0.0;
          } else if (abs(N.y) < 0.5) {
            float y = floor(vWaterP.y / vWaterK.x + (vWaterK.y > 2.5 ? uWaterTime * vWaterK.z / vWaterK.x : 0.0));
            float u = floor(dot(vWaterP.xz, abs(N.zx)) / vWaterK.x + 0.01);
            float own = sideHash(vec2(u, y));
            diffuseColor.rgb *= vWaterK.y > 2.5 ? 0.75 + 0.45 * floor(own * 4.0) / 3.0 : 0.85 + 0.25 * floor(own * 4.0) / 3.0;
            waterN = normalize(N + 0.09 * (vec3(own, sideHash(vec2(y, u)), sideHash(vec2(u + 7.0, y))) - 0.5));
            if (vWaterK.y > 2.5) waterM *= 0.45;
          } else {
            // each voxel mirrors one thing, like on the lake
            waterN = normalize(vec3(-vWaterS.x, 1.0, -vWaterS.y));
            waterAt.xz = vWaterS.zw;
          }
        }`);
    if (!first) mirrors(s, WATERY);
  };
  return cutaway(mat, first ? 'flow-first' : 'flow'); // it may run over the hill that is cut open
}

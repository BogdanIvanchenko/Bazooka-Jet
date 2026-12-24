import * as THREE from 'three';
import type { SpringDef } from './leveldata';
import { bounced } from './light';

/**
 * Flowing water, like a bucket of it in Minecraft. A water block never runs dry. From it, water
 * spreads over the ground, a little lower with every step, until its reach is used up. Where
 * the ground ends it falls, and starts to spread anew at the bottom. When something gives way or
 * gets in the way, it finds its new course step by step, and drains where nothing feeds it.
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
const MOST = 40000; // cells with water

interface Spot {
  c: number; // column
  floor: number;
  roof: number;
  head: number; // height of the surface
  fall: number; // height it falls from, or -Infinity
  src: boolean; // inside a water block
  s: number; // which one feeds it
  dx: number; // where it flows to
  dz: number;
}

export class Flow {
  readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshLambertMaterial>;
  private n = 0;
  private springs: PlacedSpring[] = [];
  private world: FlowWorld | null = null;
  private spots = new Map<number, Spot[]>();
  private readonly air = new Map<number, number[]>();
  private readonly sources = new Map<number, number[]>(); // springs over a column
  private queue = new Set<number>();
  private count = 0;
  private wait = 0;
  private changed = false;
  private sinceMesh = 0;
  private readonly time = { value: 0 };
  /** Goes up when the water changes. */
  version = 0;

  constructor(scene: THREE.Scene) {
    this.mesh = new THREE.Mesh(new THREE.BufferGeometry(), flowMaterial(this.time));
    this.mesh.frustumCulled = this.mesh.visible = false;
    this.mesh.receiveShadow = true;
    scene.add(this.mesh);
  }

  /** Starts over with these water blocks. */
  start(world: FlowWorld, springs: PlacedSpring[]) {
    this.world = world;
    this.springs = springs;
    this.n = Math.ceil((2 * world.half) / C - 1e-6);
    this.spots.clear();
    this.count = 0;
    this.queue.clear();
    this.place();
    this.changed = true;
  }

  /** Lets it flow until nothing changes, or for this many milliseconds. */
  solve(ms: number) {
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
      for (let z = at(s.z - s.sz / 2 + 0.01); z <= at(s.z + s.sz / 2 - 0.01); z++)
        for (let x = at(s.x - s.sx / 2 + 0.01); x <= at(s.x + s.sx / 2 - 0.01); x++) {
          const c = x + this.n * z, list = this.sources.get(c);
          if (list) list.push(i);
          else this.sources.set(c, [i]);
        }
    });
    this.invalidate();
  }

  /** Something solid changed, anywhere or within r of p. */
  invalidate(p?: THREE.Vector3, r = 0) {
    if (!this.active) return;
    this.changed = true;
    if (p) {
      const at = (v: number) => Math.min(this.n - 1, Math.max(0, Math.floor((v + this.world!.half) / C)));
      for (let z = at(p.z - r - 2 * C); z <= at(p.z + r + 2 * C); z++)
        for (let x = at(p.x - r - 2 * C); x <= at(p.x + r + 2 * C); x++) {
          this.air.delete(x + this.n * z);
          this.queue.add(x + this.n * z);
        }
      return;
    }
    this.air.clear();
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
  private stepOf(s: number) {
    const { reach } = this.springs[s];
    return reach > 0 ? this.depthOf(s) / (reach / C) : Infinity;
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
      const spot: Spot = { c, floor, roof, head: -Infinity, fall: -Infinity, src: false, s: 0, dx: 0, dz: 0 };
      const feed = (head: number, fall: number, s: number, dx: number, dz: number) => {
        spot.fall = Math.max(spot.fall, fall);
        if (head <= spot.head) return;
        Object.assign(spot, { head, s, dx, dz });
      };
      for (const s of this.sources.get(c) ?? []) {
        const q = this.springs[s], bottom = q.base + q.up, top = bottom + q.h;
        if (top <= floor + EPS || bottom >= roof - EPS) continue;
        if (bottom <= floor + EPS || (q.up < 0.05 && bottom - floor < 1.5)) {
          feed(Math.min(top, roof), -Infinity, s, 0, 0);
          spot.src = true;
        } else feed(Math.min(floor + this.depthOf(s), bottom), bottom, s, 0, 0);
      }
      if (!spot.src)
        for (const [d, dx, dz] of this.neighbours(c))
          for (const m of this.spots.get(d) ?? []) {
            if (m.floor < sea - EPS || m.head <= floor + EPS || m.roof <= floor + EPS || m.floor >= roof - EPS) continue;
            const deep = this.depthOf(m.s), h = Math.min(m.head, m.floor + deep) - this.stepOf(m.s);
            if (h <= floor + EPS) continue;
            if (h - floor <= deep + EPS) feed(Math.min(h, roof), -Infinity, m.s, -dx, -dz);
            else feed(Math.min(floor + deep, roof), Math.min(h, roof), m.s, -dx, -dz);
          }
      if (spot.head === -Infinity) continue;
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
    const next: [number, Spot[]][] = [];
    for (const c of this.queue) {
      const old = this.spots.get(c) ?? [], now = this.want(c);
      if (old.length === now.length && old.every((o, i) => {
        const w = now[i];
        return Math.abs(o.head - w.head) < 1e-4 && Math.abs(o.floor - w.floor) < 1e-4 && (o.fall === w.fall || Math.abs(o.fall - w.fall) < 1e-4) && o.roof === w.roof && o.src === w.src && o.s === w.s && o.dx === w.dx && o.dz === w.dz;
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
    this.time.value += dt;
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
    if (this.changed && this.sinceMesh > 0.07) {
      this.changed = false;
      this.sinceMesh = 0;
      this.draw();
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

  private draw() {
    this.version++;
    const pos: number[] = [], nor: number[] = [], col: number[] = [], flow: number[] = [], idx: number[] = [];
    const n = this.n, half = this.world!.half, tints = this.springs.map((s) => [...new THREE.Color(s.color).toArray(), 0.92 - 0.6 * s.clarity]);
    let v = 0;
    const quad = (p: number[][], N: number[], s: number, f: [number, number, number], deep: number[]) => {
      p.forEach((q, i) => {
        pos.push(q[0], q[1], q[2]);
        nor.push(N[0], N[1], N[2]);
        col.push(...(tints[s] ?? tints[0] ?? [0.2, 0.4, 0.8, 0.6]));
        flow.push(f[0], f[1], f[2], deep[i]);
      });
      idx.push(v, v + 1, v + 2, v, v + 2, v + 3);
      v += 4;
    };
    /** Water next to a spot that it runs together with. */
    const joined = (s: Spot, c: number): Spot | undefined => (this.spots.get(c) ?? []).find((o) => o.floor < s.head && o.head > s.floor && o.src === s.src && Math.abs(o.head - s.head) < 0.6);
    const column = (x: number, z: number) => (x < 0 || z < 0 || x >= n || z >= n ? -1 : x + n * z);
    const open = (c: number, y: number) => {
      if (c < 0) return true;
      const a = this.spaces(c);
      for (let i = 0; i < a.length; i += 2) if (y > a[i] && y < a[i + 1]) return true;
      return false;
    };
    for (const list of this.spots.values())
      for (const s of list) {
        const x = s.c % n, z = Math.floor(s.c / n), x0 = x * C - half, z0 = z * C - half, x1 = x0 + C, z1 = z0 + C;
        /** Height of the surface at a corner: the mean of the cells around it, or that of the block. */
        const corner = (a: number, b: number): number => {
          if (s.src) return s.head;
          let sum = 0, k = 0, top = -Infinity;
          for (const [i, j] of [[0, 0], [a, 0], [0, b], [a, b]]) {
            const c = column(x + i, z + j), o = c < 0 ? undefined : c === s.c ? s : joined(s, c);
            if (!o) continue;
            if (o.src) top = Math.max(top, o.head);
            sum += o.head;
            k++;
          }
          return top > -Infinity ? top : sum / k;
        };
        const h = [corner(-1, -1), corner(-1, 1), corner(1, 1), corner(1, -1)], deep = h.map((y) => (s.src ? 1 : y - s.floor));
        const sink = s.floor < this.world!.sea - EPS;
        if (!sink) quad([[x0, h[0], z0], [x0, h[1], z1], [x1, h[2], z1], [x1, h[3], z0]], [0, 1, 0], s.s, [s.dx, s.dz, s.fall > s.head ? 2 : 0], deep);
        const sides: [number, number, number, number, number, number][] = [[-1, 0, x0, z0, x0, z1], [0, 1, x0, z1, x1, z1], [1, 0, x1, z1, x1, z0], [0, -1, x1, z0, x0, z0]];
        const at = [[0, 1], [1, 2], [2, 3], [3, 0]];
        sides.forEach(([dx, dz, ax, az, bx, bz], k) => {
          const c = column(x + dx, z + dz), next = c < 0 ? [] : this.spots.get(c) ?? [];
          const ha = h[at[k][0]], hb = h[at[k][1]];
          if (!sink && !joined(s, c) && !next.some((o) => o.src && o.head >= s.head && o.floor < s.head) && open(c, (s.floor + s.head) / 2)) {
            const low = Math.max(s.floor, ...next.filter((o) => o.head < s.head).map((o) => o.head));
            if (Math.min(ha, hb) > low + 0.01) quad([[ax, ha, az], [ax, low, az], [bx, low, bz], [bx, hb, bz]], [dx, 0, dz], s.s, [0, 0, s.src ? 0 : 1], [1, 1, 1, 1]);
          }
          if (s.fall > s.head + 0.05 && !next.some((o) => o.fall >= s.fall - 0.3 && o.floor < s.fall) && open(c, (s.head + s.fall) / 2))
            quad([[ax, s.fall, az], [ax, s.head, az], [bx, s.head, bz], [bx, s.fall, bz]], [dx, 0, dz], s.s, [0, 0, 1], [1, 1, 1, 1]);
        });
      }
    // blocks that hang in the air, wholly or in part
    this.springs.forEach((s, k) => {
      const y0 = s.base + s.up, y1 = y0 + s.h, x0 = s.x - s.sx / 2, x1 = s.x + s.sx / 2, z0 = s.z - s.sz / 2, z1 = s.z + s.sz / 2;
      if (s.up < 0.05) return;
      const D = [1, 1, 1, 1], S: [number, number, number] = [0, 0, 0];
      quad([[x0, y1, z0], [x0, y1, z1], [x1, y1, z1], [x1, y1, z0]], [0, 1, 0], k, S, D);
      quad([[x0, y1, z0], [x0, y0, z0], [x0, y0, z1], [x0, y1, z1]], [-1, 0, 0], k, S, D);
      quad([[x0, y1, z1], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1]], [0, 0, 1], k, S, D);
      quad([[x1, y1, z1], [x1, y0, z1], [x1, y0, z0], [x1, y1, z0]], [1, 0, 0], k, S, D);
      quad([[x1, y1, z0], [x1, y0, z0], [x0, y0, z0], [x0, y1, z0]], [0, 0, -1], k, S, D);
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 4));
    g.setAttribute('aFlow', new THREE.Float32BufferAttribute(flow, 4));
    g.setIndex(idx);
    this.mesh.geometry.dispose();
    this.mesh.geometry = g;
    this.mesh.visible = v > 0;
  }
}

/** Water with a pattern of small squares that runs along with it. */
function flowMaterial(time: { value: number }): THREE.MeshLambertMaterial {
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true, transparent: true, side: THREE.DoubleSide });
  mat.defines = { NO_COVER: '' }; // nothing lies on it
  mat.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, bounced, { uFlowTime: time });
    s.vertexShader = `attribute vec4 aFlow; varying vec4 vFlow; varying vec3 vFlowP;\n${s.vertexShader}`
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFlow = aFlow; vFlowP = position;');
    s.fragmentShader = `varying vec4 vFlow; varying vec3 vFlowP; uniform float uFlowTime;
      float flowHash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
      float flowPatch(vec2 p) {
        vec2 i = floor(p), f = p - i; f = f * f * (3.0 - 2.0 * f);
        return mix(mix(flowHash(i), flowHash(i + vec2(1.0, 0.0)), f.x), mix(flowHash(i + vec2(0.0, 1.0)), flowHash(i + 1.0), f.x), f.y);
      }
      ${s.fragmentShader}`
      .replace('#include <color_fragment>', `#include <color_fragment>
        {
          bool falling = vFlow.z > 0.5 && vFlow.z < 1.5;
          float still = step(abs(vFlow.x) + abs(vFlow.y), 0.01);
          vec2 q = falling ? vec2(vFlowP.x + vFlowP.z, (vFlowP.y + uFlowTime * 4.5) * 0.35) : vFlowP.xz - vFlow.xy * uFlowTime * 1.7;
          q = floor(q / 0.083);
          float n = flowPatch(q * vec2(0.45, falling ? 0.8 : 0.45) + still * vec2(uFlowTime * 0.5, uFlowTime * 0.3));
          float foam = smoothstep(0.66, 0.72, n) * 0.14 + smoothstep(0.84, 0.88, n) * (still > 0.5 ? 0.1 : 0.4);
          if (!falling) foam += (1.0 - smoothstep(0.02, 0.09, vFlow.w)) * step(0.45, flowHash(q)) * 0.35;
          if (vFlow.z > 1.5) foam += step(0.45, flowHash(q + floor(uFlowTime * 9.0))) * 0.55; // where it lands
          diffuseColor.rgb = mix(diffuseColor.rgb * (0.85 + 0.3 * n), vec3(0.9, 0.96, 1.0), min(foam, 0.9));
          diffuseColor.a = min(1.0, diffuseColor.a + foam * 0.5);
        }`);
  };
  mat.customProgramCacheKey = () => 'flow';
  return mat;
}

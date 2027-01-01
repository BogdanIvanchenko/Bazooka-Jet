import * as THREE from 'three';
import { CONFIG } from './config';
import type { Effects } from './effects';
import { fireAir } from './fire';
import type { Flames } from './flame';
import { BURN, burntOf, scorch } from './grass';
import type { Level } from './level';
import { hash3 } from './voxel';

/**
 * Burning grass. Where fire touches it, a front of flames runs out through the grass, faster with the wind, until it has burned down a
 * circle with an uneven, soft edge. It leaps over small gaps, but not over roads or water. All of that is worked out when it starts, from a seed,
 * so that all players see the same. Then every tuft knows when its turn is, and the shader in grass.ts burns it down.
 */
const CELL = 0.5; // metres: in such steps the fire spreads
const LEAP = 3; // cells it leaps over at most
const FINE = 0.25; // metres: cells of the black ground
const OVER = 1.35; // the unevenness may take it this much further than its radius
const SHEET = 5; // metres: the black ground is laid in pieces, as those that are shot at are made again
const MOST = 8; // fires at once
const SLOT = 0.05; // seconds, for sorting
const WORK = 2.5; // ms per frame for working out a new fire
const rnd = (a: number, b: number) => a + Math.random() * (b - a);

/** Soft noise between −1 and 1. */
function noise(x: number, z: number, seed: number): number {
  const i = Math.floor(x), j = Math.floor(z), u = x - i, v = z - j, a = u * u * (3 - 2 * u), b = v * v * (3 - 2 * v);
  const h = (p: number, q: number) => hash3(i + p, 7, j + q, seed);
  return 2 * ((h(0, 0) * (1 - a) + h(1, 0) * a) * (1 - b) + (h(0, 1) * (1 - a) + h(1, 1) * a) * b) - 1;
}

/** A place where grass burns from the second `at` on; `h` is how tall the grass is, `k` how much of it burns. */
interface Site { x: number; y: number; z: number; h: number; k: number; at: number }
interface Sheet { x: number; y: number; z: number; at: number }
/** `began` is on the clock of the shader. Of `sites`, which are sorted by time, those from `first` on are not burned down yet. */
interface Burn { id: number; x: number; z: number; r: number; began: number; end: number; sites: Site[]; first: number; sheets: Sheet[]; mat: THREE.Material; map: THREE.DataTexture; plan: Generator<void> | null }

/** Black ground. The texture says for every cell when it burns, and how much. */
function soil(map: THREE.DataTexture, x: number, z: number, half: number, began: number): THREE.Material {
  const mat = new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, depthWrite: false });
  mat.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, { uBurn: BURN, uWhen: { value: map }, uSpot: { value: new THREE.Vector4(x, z, half, began) } });
    s.vertexShader = `varying vec2 vSpot;\n${s.vertexShader}`.replace('#include <begin_vertex>', '#include <begin_vertex>\nvSpot = (modelMatrix * vec4(position, 1.0)).xz;');
    s.fragmentShader = `varying vec2 vSpot; uniform highp sampler2D uWhen; uniform float uBurn; uniform vec4 uSpot;\n${s.fragmentShader}`.replace('#include <map_fragment>', `
      vec2 when = texture2D(uWhen, (vSpot - uSpot.xy) / (2.0 * uSpot.z) + 0.5).xy;
      diffuseColor.a = when.y * smoothstep(0.1, 1.8, uBurn - uSpot.w - when.x);
      if (diffuseColor.a < 0.02) discard;`);
  };
  mat.customProgramCacheKey = () => 'burnt-soil';
  return mat;
}

export class Wildfires {
  private burns: Burn[] = [];
  private old: Burn[] = []; // burned out; their ground stays black
  private count = 0;
  private readonly near = new THREE.Vector3();

  constructor(scene: THREE.Scene, private readonly level: Level, private readonly effects: Effects, private readonly flames: Flames) {
    // drawn once, so that the shader is ready before the first fire
    const none = new THREE.Mesh(new THREE.PlaneGeometry(0.001, 0.001).translate(0, -500, 0), soil(this.texture(new Float32Array(2), 1), 0, 0, 1, 0));
    none.frustumCulled = false;
    scene.add(none);
  }

  private texture(data: Float32Array<ArrayBuffer>, n: number) {
    const t = new THREE.DataTexture(data, n, n, THREE.RGFormat, THREE.FloatType);
    t.needsUpdate = true;
    return t;
  }

  /** Would fire at this place start a new one? Only if it touches grass that isn't about to burn anyway. */
  catches(p: THREE.Vector3): boolean {
    if (!CONFIG.effects.wildfire.across || this.burns.length >= MOST || this.burns.some((b) => Math.hypot(p.x - b.x, p.z - b.z) < b.r)) return false;
    for (const t of this.level.scenery.grassNear(p.x, p.z, 0.45)) if (p.y > t.y - 0.4 && p.y < t.y + t.size + 0.2 && burntOf(t) < 0.5) return true;
    return false;
  }

  /** Grass catches fire at `p` and burns down `r` metres around it. `wind`: metres per second to x and z. `age`: that was so long ago. */
  start(p: THREE.Vector3, r: number, seed: number, wind: [number, number], age = 0) {
    const half = Math.ceil((r * OVER) / CELL) * CELL, m = Math.round((2 * half) / FINE), map = this.texture(new Float32Array(m * m * 2), m), began = BURN.value - age;
    const b: Burn = { id: this.count++, x: p.x, z: p.z, r, began, end: Infinity, sites: [], first: 0, sheets: [], map, mat: soil(map, p.x, p.z, half, began), plan: null };
    b.plan = this.spread(b, half, seed, wind);
    this.burns.push(b);
  }

  /** Works out the way of a fire, in many small steps, so that no frame takes long. */
  private *spread(burn: Burn, half: number, seed: number, wind: [number, number]): Generator<void> {
    const c = CONFIG.effects.wildfire, { r, began } = burn, p = burn, x0 = p.x - half, z0 = p.z - half, rough = c.rough / 100;
    const tufts = [...this.level.scenery.grassNear(p.x, p.z, half - 0.01)].filter((t) => burntOf(t) < 0.7);
    yield;

    // how much burns: all of it in the middle, less and less at the edge
    const m = Math.round((2 * half) / FINE), share = new Float32Array(m * m);
    for (let j = 0; j < m; j++, yield) for (let i = 0; i < m; i++) {
      const x = x0 + (i + 0.5) * FINE, z = z0 + (j + 0.5) * FINE, far = Math.hypot(x - p.x, z - p.z) / r;
      if (far > OVER) continue;
      share[i + m * j] = THREE.MathUtils.clamp((1.12 - far - rough * far * (0.1 * noise(x / 3.1, z / 3.1, seed) + 0.09 * noise(x / 1.1, z / 1.1, seed + 1))) / 0.24, 0, 1);
    }
    const fine = (x: number, z: number) => Math.floor((x - x0) / FINE) + m * Math.floor((z - z0) / FINE);

    // the way of the fire: from cell to cell with grass
    const n = Math.round((2 * half) / CELL), tall = new Float32Array(n * n), ground = new Float32Array(n * n), when = new Float32Array(n * n).fill(Infinity);
    const cell = (x: number, z: number) => Math.floor((x - x0) / CELL) + n * Math.floor((z - z0) / CELL);
    for (const t of tufts) {
      const i = cell(t.x, t.z);
      if (t.size > tall[i]) [tall[i], ground[i]] = [t.size, t.y];
    }
    const blow = Math.hypot(...wind), push = Math.min(1, blow / 6) * 0.45, steps: [number, number, number, number][] = [];
    for (let b = -LEAP; b <= LEAP; b++) for (let a = -LEAP; a <= LEAP; a++) {
      const long = Math.hypot(a, b);
      if (long && long <= LEAP) steps.push([a, b, (long * CELL) / c.speed, blow ? 1 - (push * (a * wind[0] + b * wind[1])) / (long * blow) : 1]);
    }
    const queue: number[][] = [], reach = (i: number, t: number) => {
      if (t >= when[i]) return;
      when[i] = t;
      (queue[Math.floor(t / SLOT)] ??= []).push(i);
    };
    for (let b = -2; b <= 2; b++) for (let a = -2; a <= 2; a++) {
      const i = cell(p.x + a * CELL, p.z + b * CELL);
      if (tall[i] && Math.hypot(a, b) < 2.5) reach(i, (Math.hypot(a, b) * CELL) / c.speed);
    }
    for (let q = 0; q < queue.length; q++, yield) for (let k = 0; k < (queue[q]?.length ?? 0); k++) {
      const i = queue[q][k], x = i % n, z = (i - x) / n;
      if (Math.floor(when[i] / SLOT) !== q) continue; // it was quicker another way
      for (const [a, b, secs, air] of steps) {
        const u = x + a, v = z + b, to = u + n * v;
        if (u < 0 || v < 0 || u >= n || v >= n || !tall[to] || when[to] <= when[i] || Math.abs(ground[to] - ground[i]) > 2) continue;
        if (share[fine(x0 + (u + 0.5) * CELL, z0 + (v + 0.5) * CELL)] > 0.02) reach(to, when[i] + secs * air * (0.75 + 0.5 * hash3(u, 3, v, seed)));
      }
    }

    // every tuft learns when and how much it burns
    const black = burn.map.image.data as unknown as Float32Array, sheets = new Map<number, Sheet>(), side = Math.ceil((2 * half) / SHEET);
    let end = 0, done = 0;
    for (const t of tufts) {
      if (!(++done % 64)) yield;
      const at = when[cell(t.x, t.z)];
      if (at === Infinity) continue;
      const i = Math.round(t.x * 50), j = Math.round(t.z * 50), luck = hash3(i, 1, j, seed), s = share[fine(t.x, t.z)], k = s >= 1 ? 1 : s + (luck - 0.5) * 0.7 * Math.min(1, s * 4), start = at + 0.4 * hash3(i, 2, j, seed);
      if (k < 0.1) continue;
      scorch(t, began + start, Math.min(1, k) * (0.84 + 0.12 * luck));
      end = Math.max(end, start);
      // the ground around it turns black
      const u = Math.floor((t.x - x0) / FINE), v = Math.floor((t.z - z0) / FINE);
      for (let b = -2; b <= 2; b++) for (let a = -2; a <= 2; a++) {
        const x = u + a, z = v + b, o = 2 * (x + m * z), d = Math.hypot(a, b);
        if (x < 0 || z < 0 || x >= m || z >= m || d > 2.3) continue;
        const much = Math.min(1, k) * (d > 1.5 ? 0.6 : 1) * (0.62 + 0.3 * hash3(x, 5, z, seed));
        if (!black[o + 1] || start < black[o]) black[o] = start;
        if (much > black[o + 1]) black[o + 1] = much;
      }
      const e = Math.floor((t.x - x0) / SHEET), f = Math.floor((t.z - z0) / SHEET), sheet = sheets.get(e + side * f);
      if (!sheet) sheets.set(e + side * f, { x: x0 + (e + 0.5) * SHEET, y: t.y, z: z0 + (f + 0.5) * SHEET, at: start });
      else [sheet.y, sheet.at] = [Math.max(sheet.y, t.y), Math.min(sheet.at, start)];
    }
    const sites: Site[] = [];
    when.forEach((at, i) => {
      const x = x0 + ((i % n) + 0.5) * CELL, z = z0 + (Math.floor(i / n) + 0.5) * CELL;
      if (at < Infinity) sites.push({ x, y: ground[i], z, h: tall[i], k: share[fine(x, z)], at });
    });
    sites.sort((a, b) => a.at - b.at);
    burn.map.needsUpdate = true;
    Object.assign(burn, { end: end + 3, sites, sheets: [...sheets.values()].sort((a, b) => a.at - b.at) });
  }

  /** Seconds that one place is in flames: taller grass burns longer. */
  private static lasts = (s: Site) => 1.5 + 0.9 * Math.min(1.5, s.h);

  update(dt: number) {
    BURN.value += dt;
    const c = CONFIG.effects.wildfire, wind = fireAir.uWind.value, much = c.flames / 100;
    const until = performance.now() + WORK;
    for (const b of this.burns) {
      while (b.plan && performance.now() < until) if (b.plan.next().done) b.plan = null;
      if (b.plan) continue;
      const now = BURN.value - b.began;
      // the ground turns black piece by piece; whoever comes later gets more of them at once
      for (let i = 0; i < (now > b.end ? 4 : 1) && b.sheets.length && b.sheets[0].at <= now; i++) {
        const s = b.sheets.shift()!;
        this.effects.burnt(new THREE.Vector3(s.x, s.y, s.z), SHEET / 2, b.mat);
      }
      while (b.first < b.sites.length && now - b.sites[b.first].at > Wildfires.lasts(b.sites[b.first])) b.first++;
      let last = b.first;
      while (last < b.sites.length && b.sites[last].at <= now) last++;
      const alight = last - b.first, rate = Math.min(11, 2800 / (alight + 1)) * much * dt;
      for (let i = b.first; i < last; i++) {
        const s = b.sites[i], age = (now - s.at) / Wildfires.lasts(s), k = Math.min(1, age * 5) * Math.min(1, (1 - age) * 2) * (0.35 + 0.65 * s.k);
        if (k <= 0 || Math.random() > rate) continue;
        const big = Math.min(1.25, 0.55 + 0.55 * s.h);
        this.flames.puff(s.x + rnd(-0.3, 0.3), s.y + s.h * (1 - age) * rnd(0.1, 0.8), s.z + rnd(-0.3, 0.3), rnd(-0.3, 0.3) + wind.x * 0.18, rnd(0.8, 2.1) * big, rnd(-0.3, 0.3) + wind.z * 0.18, rnd(0.35, 0.8), rnd(0.2, 0.36) * big * (0.4 + 0.6 * k), 0.06);
      }
      // smoke and sparks from somewhere in the flames, and a little smoke from where they were
      const some = (from: number, to: number, perSecond: number, run: (s: Site) => void) => {
        for (let q = perSecond * dt; to > from && Math.random() < q; q--) run(b.sites[from + Math.floor(Math.random() * (to - from))]);
      };
      some(b.first, last, Math.min(24, alight * 0.5) * (c.smoke / 100), (s) => this.flames.onSmoke(s.x, s.y + s.h + 0.5, s.z));
      some(Math.max(0, b.first - 250), b.first, Math.min(5, b.first * 0.05) * (c.smoke / 100), (s) => this.flames.onSmoke(s.x, s.y + 0.1, s.z));
      some(b.first, last, Math.min(16, alight * 0.3) * much, (s) => this.effects.sparks.spawn(s.x, s.y + s.h * 0.6, s.z, rnd(-0.8, 0.8) + wind.x * 0.3, rnd(1.5, 4), rnd(-0.8, 0.8) + wind.z * 0.3, 0xffa040, 0.03, rnd(0.5, 1.1)));
    }
    const over = this.burns.filter((b) => BURN.value - b.began > b.end && !b.sheets.length);
    if (over.length) {
      this.burns = this.burns.filter((b) => !over.includes(b));
      for (const b of over) b.sites = [];
      this.old.push(...over);
    }
    this.flames.update(dt);
  }

  /** What is in flames, as seen from a place: the nearest flames, the middle of those around, and how much burns there, 0–1. */
  blazes(eye: THREE.Vector3): { id: number; at: THREE.Vector3; middle: THREE.Vector3; k: number }[] {
    return this.burns.flatMap((b) => {
      const at = new THREE.Vector3(), middle = new THREE.Vector3(), now = BURN.value - b.began;
      let best = Infinity, sum = 0;
      for (let i = b.first; i < b.sites.length && b.sites[i].at <= now; i++) {
        const s = b.sites[i], d = this.near.set(s.x, s.y, s.z).distanceTo(eye), w = s.k / (1 + (d / 5) ** 3);
        sum += w;
        middle.addScaledVector(this.near, w);
        if (d < best) [best] = [d, at.copy(this.near)];
      }
      return sum > 0 ? [{ id: b.id, at, middle: middle.divideScalar(sum), k: Math.min(1, sum / 12) }] : [];
    });
  }

  /** An explosion puts out what is less than `r` metres away: what burns there stops, and what didn't yet, won't. The fire goes on around it. */
  blowOut(c: THREE.Vector3, r: number) {
    for (const b of this.burns) {
      if (Math.hypot(c.x - b.x, c.z - b.z) > b.r * OVER + r) continue;
      const now = BURN.value - b.began, off = (x: number, y: number, z: number) => Math.hypot(x - c.x, y - c.y, z - c.z) < r;
      b.sites = b.sites.filter((s, i) => i < b.first || !off(s.x, s.y, s.z));
      const data = b.map.image.data as unknown as Float32Array, m = b.map.image.width, half = (m * FINE) / 2;
      for (let j = 0; j < m; j++) for (let i = 0; i < m; i++) {
        const o = 2 * (i + m * j);
        if (data[o] > now && off(b.x - half + (i + 0.5) * FINE, c.y, b.z - half + (j + 0.5) * FINE)) data[o + 1] = 0;
      }
      b.map.needsUpdate = true;
    }
    if (this.burns.length) for (const t of this.level.scenery.grassNear(c.x, c.z, r)) if (Math.hypot(t.x - c.x, t.y - c.y, t.z - c.z) < r) scorch(t, null);
  }

  clear() {
    for (const b of [...this.burns, ...this.old]) {
      b.mat.dispose();
      b.map.dispose();
    }
    this.burns = [];
    this.old = [];
    this.flames.clear();
  }
}

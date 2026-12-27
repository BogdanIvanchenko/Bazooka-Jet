import * as THREE from 'three';
import { cutaway } from './cutaway';
import { hash3 } from './voxel';
import { bounced } from './light';

/** How water looks, for the water of a level (water.ts) and that of water blocks (flow.ts). */
export interface WaterLook {
  res: number; // voxels per metre
  waves: number; // how much the voxels go up and down, 0–1
  foam: number; // along the edges, 0–1
  foamWide: number; // metres
  foamColor: string;
  spray: number; // drops along the edges, 0–1
  sprayTall: number; // how high they fly, metres
}
export const WATER_LOOK = { foamWide: [0.1, 4], sprayTall: [0.1, 4] } as const;

/** Seconds, for everything that moves on the water. */
export const waterTime = { value: 0 };
export const tickWater = () => void (waterTime.value = (performance.now() / 1000) % 3600);

/** Is the voxel at p (its middle) foam, d metres from the edge? 0–1 for how white it is. Needs uTime. */
export const FOAM = /* glsl */ `
  float foamHash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
  float foamPatch(vec2 p) {
    vec2 i = floor(p), f = p - i; f = f * f * (3.0 - 2.0 * f);
    return mix(mix(foamHash(i), foamHash(i + vec2(1.0, 0.0)), f.x), mix(foamHash(i + vec2(0.0, 1.0)), foamHash(i + 1.0), f.x), f.y);
  }
  float foamOn(vec2 p, float d, float wide, float amount, float time) {
    if (amount <= 0.0 || d > wide * 1.4) return 0.0;
    // it comes and goes like small waves at a beach
    float lap = 1.0 + 0.35 * sin(time * 1.4 + foamPatch(p * 0.45) * 9.0);
    float cover = (1.0 - smoothstep(0.0, wide * lap, d)) * (0.35 + 0.95 * amount) * min(1.0, amount * 4.0);
    float n = foamPatch(p * 2.3 + vec2(time * 0.22, -time * 0.17)) * 0.6 + foamHash(floor(p * 64.0)) * 0.4;
    return n < cover ? (n < cover * 0.6 ? 1.0 : 0.6) : 0.0;
  }`;

const FAR = 4; // metres, the most the map tells apart
const none = new THREE.DataTexture(new Uint8Array([255]), 1, 1, THREE.RedFormat);
none.needsUpdate = true;
/** For water.ts: how far it is to what sticks out of the water, in every place of the arena. */
export const shoreMap = { uShore: { value: none }, uShoreK: { value: new THREE.Vector2() } };

/** The edges of the level's water: along the ground and everything else that sticks out of it. */
export class Banks {
  static readonly CELL = 0.25;
  private n = 0;
  private half = 0;
  private level = 0;
  private solids: ((x: number, z: number) => number[]) | null = null;
  private solid = new Uint8Array(0);
  private away = new Float32Array(0);
  private stale: [THREE.Vector3, number][] = [];
  private wait = 0;

  constructor(private readonly spray: Spray) {}

  /** `level` null is no water. */
  build(half: number, level: number | null, solids: (x: number, z: number) => number[], look: WaterLook & { color: string } | null) {
    this.stale = [];
    this.solids = level === null ? null : solids;
    this.look = look;
    if (level === null) {
      shoreMap.uShoreK.value.set(0, 0);
      this.spray.set('banks', []);
      return;
    }
    const n = Math.ceil((2 * half) / Banks.CELL - 1e-6);
    if (n !== this.n) {
      this.solid = new Uint8Array(n * n);
    }
    Object.assign(this, { n, half, level });
    this.map?.dispose();
    this.map = null;
    this.scan(0, n - 1, 0, n - 1);
    this.finish([0, n - 1, 0, n - 1]);
  }
  private map: THREE.DataTexture | null = null;
  private look: (WaterLook & { color: string }) | null = null;

  /** Another look for the same water. */
  restyle(look: WaterLook & { color: string }) {
    this.look = look;
    if (this.solids) this.drops();
  }

  /** Something solid changed within r of p, or anywhere. */
  invalidate(p = new THREE.Vector3(), r = 1000) {
    if (this.solids) this.stale.push([p.clone(), r]);
  }

  update(dt: number) {
    this.wait -= dt;
    if (!this.stale.length || this.wait > 0) return;
    this.wait = 0.12;
    const at = (v: number) => Math.min(this.n - 1, Math.max(0, Math.floor((v + this.half) / Banks.CELL)));
    const new_ = [this.n, -1, this.n, -1];
    for (const [p, r] of this.stale.some((s) => s[1] >= 1000) ? [[new THREE.Vector3(), 1000] as const] : this.stale) {
      const b = this.scan(at(p.x - r), at(p.x + r), at(p.z - r), at(p.z + r));
      for (let k = 0; k < 4; k++) new_[k] = k & 1 ? Math.max(new_[k], b[k]) : Math.min(new_[k], b[k]);
    }
    this.stale = [];
    if (new_[1] >= 0) this.finish(new_); // most shots don't change the edge
  }

  /** Returns where it changed: x from–to, z from–to, or from > to. */
  private scan(x0: number, x1: number, z0: number, z1: number): number[] {
    const { n, half, level } = this, c = Banks.CELL, b = [n, -1, n, -1];
    for (let z = z0; z <= z1; z++)
      for (let x = x0; x <= x1; x++) {
        const s = this.solids!((x + 0.5) * c - half, (z + 0.5) * c - half);
        let hit = 0;
        for (let i = 0; i < s.length; i += 2) if (s[i] < level - 0.01 && s[i + 1] > level - 0.01) hit = 1;
        if (this.solid[x + n * z] === hit) continue;
        this.solid[x + n * z] = hit;
        b[0] = Math.min(b[0], x);
        b[1] = Math.max(b[1], x);
        b[2] = Math.min(b[2], z);
        b[3] = Math.max(b[3], z);
      }
    return b;
  }

  /** Works out how far it is to the edge, around where that changed. */
  private finish([x0, x1, z0, z1]: number[]) {
    const { n, solid } = this, c = Banks.CELL, f = Math.ceil(FAR / c);
    // what is up to FAR away can be different now, and that depends on what is as far away again
    const m = Math.min(n, Math.max(x1 - x0, z1 - z0) + 1 + 4 * f), ax = Math.max(0, Math.min(n - m, x0 - 2 * f)), az = Math.max(0, Math.min(n - m, z0 - 2 * f));
    if (this.away.length < m * m) this.away = new Float32Array(m * m);
    const { away } = this, at = (i: number) => ax + (i % m) + n * (az + Math.floor(i / m));
    for (let i = 0; i < m * m; i++) away[i] = solid[at(i)] ? -c / 2 : FAR;
    spread(away, m, c, (i) => !solid[at(i)]);
    if (!this.map) {
      this.map = new THREE.DataTexture(new Uint8Array(n * n), n, n, THREE.RedFormat);
      this.map.minFilter = this.map.magFilter = THREE.LinearFilter;
      this.map.unpackAlignment = 1;
    }
    const data = this.map.image.data;
    for (let z = Math.max(0, z0 - f); z <= Math.min(n - 1, z1 + f); z++)
      for (let x = Math.max(0, x0 - f); x <= Math.min(n - 1, x1 + f); x++) data[x + n * z] = Math.max(0, Math.min(255, Math.round((away[x - ax + m * (z - az)] / FAR) * 255)));
    this.map.needsUpdate = true;
    shoreMap.uShore.value = this.map;
    shoreMap.uShoreK.value.set(this.half, n);
    this.drops();
  }

  private drops() {
    const { n, solid, half, level, look } = this, c = Banks.CELL, out: Drop[] = [];
    if (look && look.spray > 0)
      for (let z = 1; z < n - 1; z++)
        for (let x = 1; x < n - 1; x++) {
          const i = x + n * z;
          if (solid[i]) continue;
          const dx = solid[i - 1] - solid[i + 1], dz = solid[i - n] - solid[i + n];
          if (dx || dz) emit(out, look, (x + 0.5) * c - half, level, (z + 0.5) * c - half, dx, dz, 2.2, 1, i);
        }
    this.spray.set('banks', out);
  }
}

/** Distances from the cells that have one to all others, for which `open` is true. */
export function spread(d: Float32Array, n: number, c: number, open: (i: number) => boolean) {
  const s = c * Math.SQRT2;
  const pull = (i: number, j: number, k: number) => {
    if (d[j] + k < d[i]) d[i] = d[j] + k;
  };
  for (let z = 0; z < n; z++)
    for (let x = 0; x < n; x++) {
      const i = x + n * z;
      if (!open(i)) continue;
      if (x) pull(i, i - 1, c);
      if (z) {
        pull(i, i - n, c);
        if (x) pull(i, i - n - 1, s);
        if (x < n - 1) pull(i, i - n + 1, s);
      }
    }
  for (let z = n - 1; z >= 0; z--)
    for (let x = n - 1; x >= 0; x--) {
      const i = x + n * z;
      if (!open(i)) continue;
      if (x < n - 1) pull(i, i + 1, c);
      if (z < n - 1) {
        pull(i, i + n, c);
        if (x < n - 1) pull(i, i + n + 1, s);
        if (x) pull(i, i + n - 1, s);
      }
    }
}

/** Where a drop starts, its size, the way it goes, how high, its colour. */
type Drop = [x: number, y: number, z: number, size: number, dx: number, dz: number, tall: number, seed: number, r: number, g: number, b: number];
const tint = new THREE.Color(), white = new THREE.Color();

/** Adds the drops of one place: `most` of them at full spray. The same place always gets the same. */
export function emit(out: Drop[], look: WaterLook & { color: string }, x: number, y: number, z: number, dx: number, dz: number, most: number, tall: number, seed: number) {
  const want = look.spray * most, n = Math.floor(want + hash3(seed, 1, 0));
  if (!n) return;
  const size = 0.55 / look.res;
  white.set(look.foamColor);
  tint.set(look.color);
  for (let k = 0; k < n; k++) {
    const r = (q: number) => hash3(seed, k, q, 7), mix = 0.45 * r(4);
    out.push([
      x + (r(1) - 0.5) * 0.25, y, z + (r(2) - 0.5) * 0.25, Math.min(0.14, Math.max(0.03, size * (0.5 + 0.7 * r(3)))), dx, dz, look.sprayTall * tall, r(5),
      white.r + (tint.r - white.r) * mix, white.g + (tint.g - white.g) * mix, white.b + (tint.b - white.b) * mix,
    ]);
  }
}

const MOST_DROPS = 5000;

/** Drops that jump off the water, as small cubes. The shader moves them. */
export class Spray {
  private readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.MeshLambertMaterial>;
  private readonly lists: Record<string, Drop[]> = {};

  constructor(scene: THREE.Scene) {
    this.mesh = new THREE.Mesh(cubes(), cutaway(dropMaterial(), 'drops'));
    this.mesh.frustumCulled = this.mesh.visible = false;
    scene.add(this.mesh);
  }

  set(who: string, drops: Drop[]) {
    if (!drops.length && !this.lists[who]?.length) return;
    this.lists[who] = drops;
    let all = Object.values(this.lists).flat();
    if (all.length > MOST_DROPS) {
      const step = all.length / MOST_DROPS;
      all = Array.from({ length: MOST_DROPS }, (_, i) => all[Math.floor(i * step)]);
    }
    const g = cubes(), a = new Float32Array(all.length * 4), b = new Float32Array(all.length * 4), c = new Float32Array(all.length * 3);
    all.forEach((d, i) => {
      a.set(d.slice(0, 4), i * 4);
      b.set(d.slice(4, 8), i * 4);
      c.set(d.slice(8), i * 3);
    });
    g.setAttribute('aAt', new THREE.InstancedBufferAttribute(a, 4));
    g.setAttribute('aGo', new THREE.InstancedBufferAttribute(b, 4));
    g.setAttribute('aTint', new THREE.InstancedBufferAttribute(c, 3));
    g.instanceCount = all.length;
    this.mesh.geometry.dispose();
    this.mesh.geometry = g;
    this.mesh.visible = all.length > 0;
  }
}

const cube = new THREE.BoxGeometry(1, 1, 1);
export function cubes(): THREE.InstancedBufferGeometry {
  const g = new THREE.InstancedBufferGeometry();
  g.setIndex([...cube.index!.array]);
  g.setAttribute('position', cube.getAttribute('position').clone());
  g.setAttribute('normal', cube.getAttribute('normal').clone());
  return g;
}

function dropMaterial(): THREE.MeshLambertMaterial {
  const mat = new THREE.MeshLambertMaterial();
  mat.defines = { NO_COVER: '' };
  mat.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, bounced, { uWaterTime: waterTime });
    s.vertexShader = `attribute vec4 aAt, aGo; attribute vec3 aTint; varying vec3 vTint; uniform float uWaterTime;
      vec3 rnd3(vec2 p) { return fract(sin(vec3(dot(p, vec2(12.9898, 78.233)), dot(p, vec2(39.346, 11.135)), dot(p, vec2(73.156, 52.235)))) * 43758.5453); }
      ${s.vertexShader}`.replace('#include <begin_vertex>', `
        vTint = aTint;
        // a jump that ends where it began, then a rest
        float speed = sqrt(19.6 * aGo.z), air = speed / 4.9, turn = uWaterTime / (air * (1.3 + 1.7 * aGo.w)) + aGo.w * 17.0;
        vec3 r = rnd3(vec2(aGo.w * 91.0, floor(turn)));
        float high = 0.35 + 0.65 * r.x, k = fract(turn) * (1.3 + 1.7 * aGo.w) / sqrt(high), t = k * air * sqrt(high);
        vec3 at = aAt.xyz + vec3(aGo.x * 0.7 + (r.y - 0.5) * 1.3, 0.0, aGo.y * 0.7 + (r.z - 0.5) * 1.3) * t * min(1.0, 0.4 + aGo.z);
        at.y += speed * sqrt(high) * t - 4.9 * t * t;
        vec3 transformed = at + position * (k < 1.0 ? aAt.w * (1.0 - 0.45 * k) : 0.0);`);
    s.fragmentShader = `varying vec3 vTint;\n${s.fragmentShader}`.replace('#include <color_fragment>', 'diffuseColor.rgb = vTint;');
  };
  mat.customProgramCacheKey = () => 'drops';
  return mat;
}

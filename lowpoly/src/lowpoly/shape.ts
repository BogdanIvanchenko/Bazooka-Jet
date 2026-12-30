import * as THREE from 'three';

/** Tools to build meshes out of flat faces, and the random numbers and noise that the low-poly world is made with. */
export type V3 = [number, number, number];
export type RGB = [number, number, number];

export function random(seed: number) {
  let s = (seed * 2654435761) >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
/** The same place always gives the same number, 0–1. */
export function hash(x: number, y: number, seed = 0): number {
  let h = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 144665);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
/** Soft noise, -1 to 1. */
export function noise(x: number, y: number, seed = 0): number {
  const i = Math.floor(x), j = Math.floor(y), u = x - i, v = y - j;
  const g = (a: number, b: number) => {
    const t = hash(i + a, j + b, seed) * 6.2831853;
    return Math.cos(t) * (u - a) + Math.sin(t) * (v - b);
  };
  const s = u * u * u * (u * (u * 6 - 15) + 10), t = v * v * v * (v * (v * 6 - 15) + 10);
  const p = g(0, 0), q = g(0, 1);
  return 1.5 * (p + (g(1, 0) - p) * s + (q + (g(1, 1) - q) * s - p - (g(1, 0) - p) * s) * t);
}
export function fbm(x: number, y: number, octaves: number, seed = 0): number {
  let v = 0, a = 0.5;
  for (let i = 0; i < octaves; i++) {
    v += a * noise(x, y, seed + i);
    x *= 2.03;
    y *= 2.03;
    a *= 0.5;
  }
  return v;
}
export const clamp = THREE.MathUtils.clamp, mix = THREE.MathUtils.lerp;
/** 0 at a, 1 at b, soft in between; a may be the larger one. */
export const smooth = (a: number, b: number, v: number) => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
export const rgb = (hex: number): RGB => {
  const c = new THREE.Color(hex);
  return [c.r, c.g, c.b];
};
export const shade = (c: RGB, k: number): RGB => [c[0] * k, c[1] * k, c[2] * k];
export const blend = (a: RGB, b: RGB, t: number): RGB => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];
export const add = (a: V3, b: V3, k = 1): V3 => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
export const sub = (a: V3, b: V3): V3 => add(a, b, -1);
export const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const unit = (a: V3): V3 => {
  const l = Math.hypot(...a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

/** Collects triangles. Each has its own corners, so that faces stay flat and can have their own colours. */
export class Builder {
  readonly pos: number[] = [];
  readonly nor: number[] = [];
  readonly col: number[] = [];
  readonly sway: number[] = [];
  readonly part: number[] = [];
  /** What the next triangles belong to, how much the wind moves them, and how much their brightness differs. */
  now = 0;
  wind: (p: V3) => number = () => 0;
  differ = 0.04;
  private readonly r = random(77);

  tri(a: V3, b: V3, c: V3, color: RGB, normal?: V3 | [V3, V3, V3]) {
    const flat = unit(cross(sub(b, a), sub(c, a))), k = 1 + (this.r() * 2 - 1) * this.differ;
    [a, b, c].forEach((p, i) => {
      this.pos.push(...p);
      this.nor.push(...(!normal ? flat : Array.isArray(normal[0]) ? (normal as [V3, V3, V3])[i] : (normal as V3)));
      this.col.push(color[0] * k, color[1] * k, color[2] * k);
      this.sway.push(this.wind(p));
      this.part.push(this.now);
    });
  }
  /** Turned so that it looks away from `inside`. */
  outer(a: V3, b: V3, c: V3, inside: V3, color: RGB) {
    const n = cross(sub(b, a), sub(c, a));
    if (dot(n, n) < 1e-16) return;
    if (dot(n, sub(a, inside)) + dot(n, sub(b, inside)) + dot(n, sub(c, inside)) < 0) this.tri(a, c, b, color);
    else this.tri(a, b, c, color);
  }
  /** A skin over rings of points, which all have as many. */
  loft(rings: V3[][], color: RGB | ((p: V3) => RGB), ends: 0 | 1 | 2 | 3 = 3) {
    const mid = (r: V3[]): V3 => [0, 1, 2].map((k) => r.reduce((s, p) => s + p[k], 0) / r.length) as V3;
    const tone = (...p: V3[]) => (typeof color === 'function' ? color(mid(p)) : color), mids = rings.map(mid);
    for (let i = 1; i < rings.length; i++) {
      const a = rings[i - 1], b = rings[i], inside = mid([mids[i - 1], mids[i]]);
      for (let j = 0; j < a.length; j++) {
        const k = (j + 1) % a.length;
        // the shorter diagonal follows the form better
        if (Math.hypot(...sub(a[j], b[k])) < Math.hypot(...sub(a[k], b[j]))) {
          this.outer(a[j], a[k], b[k], inside, tone(a[j], a[k], b[k]));
          this.outer(a[j], b[k], b[j], inside, tone(a[j], b[k], b[j]));
        } else {
          this.outer(a[j], a[k], b[j], inside, tone(a[j], a[k], b[j]));
          this.outer(a[k], b[k], b[j], inside, tone(a[k], b[k], b[j]));
        }
      }
    }
    const cap = (r: V3[], c: V3, next: V3) => r.forEach((p, j) => this.outer(p, r[(j + 1) % r.length], c, next, tone(p, c)));
    const n = rings.length - 1;
    if (ends & 1) cap(rings[0], mids[0], mids[1]);
    if (ends & 2) cap(rings[n], mids[n], mids[n - 1]);
  }
  /** A round pipe through points. */
  pipe(at: V3[], radius: number[], sides: number, color: RGB | ((p: V3) => RGB), ends: 0 | 1 | 2 | 3 = 3, turn = 0) {
    let u: V3 = [1, 0, 0];
    this.loft(at.map((p, i) => {
      const w = unit(sub(at[Math.min(i + 1, at.length - 1)], at[Math.max(0, i - 1)]));
      if (i === 0 && Math.abs(w[0]) > 0.9) u = [0, 1, 0];
      u = unit(add(u, w, -dot(u, w)));
      const v = cross(w, u);
      return Array.from({ length: sides }, (_, j): V3 => {
        const a = (j / sides) * 2 * Math.PI + turn;
        return add(add(p, u, Math.cos(a) * radius[i]), v, Math.sin(a) * radius[i]);
      });
    }), color, ends);
  }
  /** A box with bevelled edges, turned around its middle. */
  box(c: V3, size: V3, color: RGB, bevel = 0, turn: V3 = [0, 0, 0]) {
    const e = new THREE.Euler(...turn), [x, y, z] = size.map((s) => s / 2), b = Math.min(bevel, x, y, z);
    const at = (px: number, py: number, pz: number): V3 => {
      const v = new THREE.Vector3(px, py, pz).applyEuler(e);
      return [v.x + c[0], v.y + c[1], v.z + c[2]];
    };
    const ring = (w: number, h: number, d: number): V3[] => b
      ? [at(w, h, d - b), at(w - b, h, d), at(-w + b, h, d), at(-w, h, d - b), at(-w, h, -d + b), at(-w + b, h, -d), at(w - b, h, -d), at(w, h, -d + b)]
      : [at(w, h, d), at(-w, h, d), at(-w, h, -d), at(w, h, -d)];
    this.loft(b ? [ring(x - b, -y, z - b), ring(x, -y + b, z), ring(x, y - b, z), ring(x - b, y, z - b)] : [ring(x, -y, z), ring(x, y, z)], color);
  }
  /** An outline in the plane of z and y, `half` thick to both sides, with its edges taken off. */
  plate(outline: [z: number, y: number][], half: number, color: RGB, bevel = 0.003) {
    const n = outline.length, mz = outline.reduce((s, p) => s + p[0], 0) / n, my = outline.reduce((s, p) => s + p[1], 0) / n;
    const inner = outline.map(([z, y]): [number, number] => {
      const l = Math.hypot(z - mz, y - my) || 1;
      return [z + ((mz - z) / l) * bevel, y + ((my - y) / l) * bevel];
    });
    const side = (o: [number, number][], x: number) => o.map(([z, y]): V3 => [x, y, z]);
    const rings = [side(inner, -half), side(outline, -half + bevel), side(outline, half - bevel), side(inner, half)];
    const area = THREE.ShapeUtils.area(outline.map(([z, y]) => new THREE.Vector2(z, y))) > 0;
    for (let i = 1; i < 4; i++) for (let j = 0; j < n; j++) {
      const k = (j + 1) % n, [a, b, c, d] = [rings[i - 1][j], rings[i - 1][k], rings[i][k], rings[i][j]];
      if (area) {
        this.tri(a, c, b, color);
        this.tri(a, d, c, color);
      } else {
        this.tri(a, b, c, color);
        this.tri(a, c, d, color);
      }
    }
    for (const [a, b, c] of THREE.ShapeUtils.triangulateShape(inner.map(([z, y]) => new THREE.Vector2(z, y)), [])) {
      for (const x of [half, -half]) {
        const p = [a, b, c].map((i): V3 => [x, inner[i][1], inner[i][0]]) as [V3, V3, V3];
        this.outer(...p, [0, p[0][1], p[0][2]], color);
      }
    }
  }
  get triangles() {
    return this.pos.length / 9;
  }
  geometry(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    if (this.sway.some((v) => v)) g.setAttribute('sway', new THREE.Float32BufferAttribute(this.sway, 1));
    g.computeBoundingSphere();
    return g;
  }
}

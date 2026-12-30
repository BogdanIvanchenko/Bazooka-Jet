import * as THREE from 'three';
import { coverAt, groundAt, HALF, HOUSE, pathAt, surfaceAt } from './land';
import { Builder, add, blend, clamp, cross, fbm, hash, mix, noise, random, rgb, shade, smooth, unit, type RGB, type V3 } from './shape';

/** Trees, bushes and grass in their real sizes. Leaves are folded sprigs, needles are jagged boughs, and each blade of grass is bent. */
export const air = { time: { value: 0 }, me: { value: new THREE.Vector3() }, open: { value: 1 }, reach: { value: new THREE.Vector2(38, 52) } };

/** For everything that grows: the wind moves it, both sides are lit alike, and it opens up between the camera and the player. */
function living(cut: boolean, grass = false) {
  const m = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, { uTime: air.time, uMe: air.me, uOpen: air.open, uReach: air.reach });
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>\nattribute float sway;\nuniform float uTime;\nuniform vec3 uMe;\nuniform vec2 uReach;\nvarying vec3 vMine;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vec3 root = instanceMatrix[3].xyz;
        ${grass ? `float gone = smoothstep(uReach.x, uReach.y, distance(root.xz, cameraPosition.xz));
        transformed.y *= 1.0 - gone;` : ''}
        vec4 blown = instanceMatrix * vec4(transformed, 1.0);
        float gust = 0.6 + 0.4 * sin(uTime * 0.7 + root.x * 0.05 + root.z * 0.03);
        vec2 off = vec2(sin(uTime * 1.6 + root.x * 0.31 + blown.y * 0.5), cos(uTime * 1.3 + root.z * 0.27 + blown.x * 0.6)) * gust * sway;
        ${grass ? `vec2 away = blown.xz - uMe.xz;
        float near = 1.0 - smoothstep(0.15, 0.75, length(away));
        off += normalize(away + 0.001) * near * sway * 3.0 * step(abs(root.y - uMe.y), 1.0);
        blown.y -= near * sway * 1.5 * step(abs(root.y - uMe.y), 1.0);` : ''}
        blown.xz += off;`)
      .replace('#include <project_vertex>', `vec4 mvPosition = modelViewMatrix * blown;\nvMine = (viewMatrix * vec4(uMe + vec3(0.0, 1.0, 0.0), 1.0)).xyz;\ngl_Position = projectionMatrix * mvPosition;`);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>\nuniform float uOpen;\nvarying vec3 vMine;`)
      .replace('#include <normal_fragment_begin>', THREE.ShaderChunk.normal_fragment_begin.replace('gl_FrontFacing ? 1.0 : - 1.0', '1.0'));
    if (cut) s.fragmentShader = s.fragmentShader.replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
        vec3 here = -vViewPosition;
        float along = dot(here, vMine) / dot(vMine, vMine);
        if (along < 0.96) {
          float off = length(here - vMine * along) / (uOpen * (0.25 + 0.75 * max(along, 0.0)));
          float grain = fract(52.9829189 * fract(dot(floor(gl_FragCoord.xy), vec2(0.06711056, 0.00583715))));
          if (off < 0.75 + 0.45 * grain) discard;
        }`);
  };
  return m;
}

// ---------- trees ----------
interface Kind { bark: RGB; bark2: RGB; leaf: RGB; leaf2: RGB; high: [number, number]; thick: number; clear: number; wide: number; clump: number; droop: number }
const OAK: Kind = { bark: rgb(0x5d5042), bark2: rgb(0x463c32), leaf: rgb(0x4d6b2a), leaf2: rgb(0x7d9440), high: [10, 13], thick: 0.31, clear: 0.24, wide: 1, clump: 0.98, droop: 0 };
const BIRCH: Kind = { bark: rgb(0xd6d2c6), bark2: rgb(0x3f3b36), leaf: rgb(0x6f8a35), leaf2: rgb(0xa3b052), high: [11, 14], thick: 0.15, clear: 0.3, wide: 0.52, clump: 0.78, droop: 0.45 };
const BUSH: Kind = { bark: rgb(0x5a4c3c), bark2: rgb(0x44392e), leaf: rgb(0x506c30), leaf2: rgb(0x86964a), high: [1.7, 1.9], thick: 0.04, clear: 0, wide: 1.5, clump: 0.42, droop: 0 };

const turned = (d: V3, by: number, round: number): V3 => {
  const side = unit(cross(d, Math.abs(d[1]) > 0.95 ? [1, 0, 0] : [0, 1, 0])), other = cross(d, side);
  return unit(add(add(add([0, 0, 0], d, Math.cos(by)), side, Math.sin(by) * Math.cos(round)), other, Math.sin(by) * Math.sin(round)));
};

/** A tree with leaves. `level`: 0 from close by, 1 further away, 2 far away; it always has the same branches. */
function leafy(kind: Kind, seed: number, level: number): Builder {
  const b = new Builder(), r = random(seed), leaves = random(seed + 500), high = mix(...kind.high, r()), bush = kind === BUSH;
  const tips: { at: V3; size: number }[] = [];
  b.wind = (p) => 0.035 * smooth(high * 0.2, high, p[1]);
  const bark = (p: V3): RGB => {
    if (kind === BIRCH) return p[1] < 0.7 || hash(Math.round(p[1] * 9), Math.round(Math.atan2(p[2], p[0]) * 2), seed) < 0.16 ? kind.bark2 : kind.bark;
    return blend(kind.bark2, kind.bark, clamp(0.5 + 0.5 * noise(p[0] * 5 + p[1], p[2] * 5, seed), 0, 1));
  };
  const grow = (from: V3, dir: V3, long: number, thick: number, depth: number) => {
    const n = depth ? 3 : 7, at: V3[] = [from], width = [thick];
    let d = dir;
    for (let i = 1; i <= n; i++) {
      const k = depth ? 0.24 : 0.1;
      d = unit(add(d, [(r() - 0.5) * 2 * k, depth ? 0.12 - kind.droop * 0.25 * depth : 0.12, (r() - 0.5) * 2 * k]));
      at.push(add(at[i - 1], d, long / n));
      width.push(thick * (1 - (depth ? 0.72 : 0.78) * (i / n)));
    }
    if (depth === 0 && !bush) {
      // the foot of the trunk spreads into its roots
      at.splice(1, 0, add(from, dir, 0.45));
      width.splice(1, 0, thick);
      width[0] = thick * 1.65;
      at[0] = add(at[0], [0, -0.35, 0]);
    }
    const sides = [[9, 6, 4, 3], [6, 4, 3, 3], [4, 3, 3, 3]][level][depth];
    if (depth <= [3, 2, 0][level]) b.pipe(at, width, sides, bark, 0);
    const on = (t: number): V3 => {
      const q = t * (at.length - 1), i = Math.min(at.length - 2, Math.floor(q));
      return add(at[i], [at[i + 1][0] - at[i][0], at[i + 1][1] - at[i][1], at[i + 1][2] - at[i][2]], q - i);
    };
    const last = bush ? 1 : 2;
    if (depth >= last) {
      tips.push({ at: at[n], size: kind.clump * mix(0.8, 1.2, r()) });
      if (!bush) tips.push({ at: on(0.55), size: kind.clump * mix(0.55, 0.85, r()) });
      return;
    }
    const many = bush ? 9 : depth ? 4 : 11;
    let round = r() * 6.28;
    for (let i = 0; i < many; i++) {
      const t = depth ? mix(0.35, 0.95, i / (many - 1)) : bush ? 0.1 : mix(kind.clear, 0.97, i / (many - 1));
      round += 2.4 + (r() - 0.5) * 0.7;
      // the crown is widest a little below its middle
      const crown = depth ? 1 : bush ? 1 : mix(0.38, 1, Math.sin(Math.PI * clamp(0.2 + 0.78 * (i / (many - 1)), 0, 1)));
      grow(on(t), turned(d, depth ? mix(0.5, 0.95, r()) : mix(1.2, 0.55, i / (many - 1)) + (r() - 0.5) * 0.2, round), (depth ? long * mix(0.45, 0.65, r()) : high * 0.34 * kind.wide * crown * mix(0.85, 1.15, r())), thick * (depth ? 0.5 : mix(0.46, 0.28, i / many)), depth + 1);
    }
    tips.push({ at: at[at.length - 1], size: kind.clump });
  };
  grow([0, 0, 0], unit([(r() - 0.5) * 0.12, 1, (r() - 0.5) * 0.12]), high * (bush ? 0.35 : 0.86), kind.thick * (high / 12) ** (bush ? 0 : 1), 0);

  const heart: V3 = [0, tips.reduce((s, t) => s + t.at[1], 0) / tips.length, 0], many = [bush ? 40 : 62, 14, 3][level], grown = [1, 2.1, 4.3][level];
  const lowest = Math.min(...tips.map((t) => t.at[1])), highest = Math.max(...tips.map((t) => t.at[1]));
  b.wind = (p) => 0.05 + 0.05 * smooth(high * 0.2, high, p[1]);
  for (const t of tips) {
    const hue = leaves();
    for (let i = 0; i < many; i++) {
      const way = unit([leaves() * 2 - 1, leaves() * 2 - 0.85, leaves() * 2 - 1]), far = Math.cbrt(mix(0.25, 1, leaves())) * t.size * (level === 2 ? 0.55 : 1);
      const at: V3 = [t.at[0] + way[0] * far, t.at[1] + way[1] * far * 0.72 - kind.droop * 0.5 * leaves(), t.at[2] + way[2] * far];
      if (bush && at[1] < 0.05) at[1] = 0.05 + 0.2 * leaves();
      const out = unit([at[0] - heart[0], (at[1] - heart[1]) * 0.8 + 0.6, at[2] - heart[2]]), n = unit(add(way, out, 1.1));
      // inside and below it is darker
      const light = mix(0.5, 1.1, clamp((far / t.size) * 0.5 + 0.5 * ((at[1] - lowest) / (highest - lowest + 0.1)), 0, 1)) * (way[1] < -0.2 ? 0.78 : 1);
      const color = shade(blend(kind.leaf, kind.leaf2, clamp(hue * 0.5 + leaves() * 0.5, 0, 1)), light);
      const size = (bush ? 0.12 : kind === BIRCH ? 0.17 : 0.215) * grown * mix(0.75, 1.25, leaves());
      const along = unit(add(turned(n, 1.35, leaves() * 6.28), [0, -kind.droop * 1.2, 0])), side = unit(cross(n, along));
      // a sprig: folded along its middle, its tip bent down
      const p0 = add(at, along, -size * 0.55), p1 = add(add(at, along, size * 0.6), n, -size * 0.18), m = add(at, n, size * 0.1), l = add(add(at, side, size * 0.34), along, -size * 0.05), q = add(add(at, side, -size * 0.34), along, size * 0.08);
      if (level === 0) {
        b.tri(p0, l, m, color, n);
        b.tri(l, p1, m, shade(color, 1.08), n);
        b.tri(p0, m, q, shade(color, 0.9), n);
        b.tri(m, p1, q, color, n);
      } else {
        b.tri(p0, l, p1, color, n);
        b.tri(p0, p1, q, shade(color, 0.92), n);
      }
    }
  }
  return b;
}

const NEEDLE = [rgb(0x263c24), rgb(0x3d5a35), rgb(0x5c7844)], SPRUCE_BARK = [rgb(0x5a4636), rgb(0x43352a)];
/** A spruce: rings of boughs that hang at their sides, shorter towards the top. */
function spruce(seed: number, level: number): Builder {
  const b = new Builder(), r = random(seed), high = mix(13, 19, r()), wide = high * mix(0.155, 0.185, r()), thick = high * 0.0135, start = high * mix(0.07, 0.13, r());
  b.wind = (p) => 0.05 * (p[1] / high) ** 2;
  const tall = [0, 0.03, 0.3, 0.6, 0.86, 1];
  b.pipe(tall.map((t): V3 => [0, t * high - (t ? 0 : 0.4), 0]), [1.7, 1.05, 0.8, 0.5, 0.2, 0.04].map((k) => k * thick), [8, 5, 3][level], (p) => blend(SPRUCE_BARK[0], SPRUCE_BARK[1], clamp(0.5 + noise(p[0] * 9 + p[1], p[2] * 9, seed), 0, 1)), 0);
  if (level === 2) {
    // far away: jagged skirts
    for (let i = 0; i < 7; i++) {
      const t = i / 7, y = mix(start, high, t), w = wide * (1 - t) ** 0.85 + 0.12, top = Math.min(high, y + (high - start) * 0.24), turn = r() * 6;
      for (let k = 0; k < 7; k++) {
        const p = [k, k + 0.5, k + 1].map((q, m): V3 => {
          const a = turn + (q / 7) * 6.283, d = w * (m === 1 ? 1.12 : 0.72);
          return [Math.cos(a) * d, y - (m === 1 ? 0.12 * w : 0), Math.sin(a) * d];
        });
        const n = p.map((q) => unit([q[0], wide * 0.55, q[2]])), c: V3 = [0, top, 0], color = blend(NEEDLE[0], NEEDLE[1], 0.35 + 0.5 * r());
        b.tri(p[0], c, p[1], color, [n[0], n[1], n[1]]);
        b.tri(p[1], c, p[2], color, [n[1], n[1], n[2]]);
      }
    }
    return b;
  }
  const rings = level ? 26 : 40, boughs = level ? 7 : 9, parts = level ? 2 : 4;
  let turn = 0;
  for (let i = 0; i < rings; i++) {
    const t = (i + r() * 0.6) / rings, y = mix(start, high * 0.985, t), full = wide * (1 - t) ** 0.8 * smooth(-0.1, 0.12, t) + 0.16, count = t > 0.85 ? 6 : boughs;
    turn += 1.1;
    for (let k = 0; k < count; k++) {
      const a = turn + ((k + (r() - 0.5) * 0.5) / count) * 6.283, long = full * mix(0.78, 1.12, r()), out: V3 = [Math.cos(a), 0, Math.sin(a)], side: V3 = [-out[2], 0, out[0]];
      const rise = mix(-0.32, 0.55, t ** 1.4) + (r() - 0.5) * 0.12, w = Math.min(long * 0.36, 0.6) * (level ? 1.7 : 1.1) + 0.1;
      const spine = (s: number): V3 => add([0, y + long * (rise * s - 0.26 * Math.sin(Math.PI * s * 0.8) + 0.12 * s * s), 0], out, long * s);
      const tone = r() * 0.3;
      b.wind = (p) => 0.05 * (p[1] / high) ** 2 + 0.035 * Math.hypot(p[0], p[2]) / wide;
      for (let q = 0; q < parts; q++) {
        const s0 = q / parts, s1 = (q + 1) / parts, m0 = spine(s0), m1 = spine(s1), broad = w * (Math.sin(Math.PI * Math.min(1, 0.22 + s0 * 0.72)) * 0.9 + 0.1);
        for (const f of [1, -1]) {
          // each twig points outwards and hangs a little
          const tip = add(add(add(m0, side, f * broad), out, (long / parts) * 0.95), [0, -broad * mix(0.55, 0.3, t), 0]);
          const n = unit(add(add([0, 0.9, 0], out, 0.55), side, f * 0.45)), dark = blend(NEEDLE[0], NEEDLE[1], clamp(s0 * 0.8 + tone, 0, 1)), light = blend(NEEDLE[1], NEEDLE[2], clamp(s1 * 0.7 + tone - 0.1, 0, 1));
          b.tri(m0, tip, m1, blend(dark, light, 0.35), n);
          if (!level) {
            const tip2 = add(add(add(m0, side, f * broad * 0.62), out, (long / parts) * 0.2), [0, -broad * 0.55, 0]);
            b.tri(m0, tip2, add(m0, out, (long / parts) * 0.5), dark, n);
          }
        }
      }
    }
  }
  return b;
}

// ---------- the forest ----------
interface Tree { x: number; y: number; z: number; r: number; high: number; kind: number; m: THREE.Matrix4 }
const FAR = [30, 135];
/** All trees and bushes. Which of its three shapes each has depends on how far away it is. */
export class Forest {
  readonly group = new THREE.Group();
  readonly trees: Tree[] = [];
  private readonly shapes: THREE.InstancedMesh[][] = [];
  private readonly from = new THREE.Vector3(1e9, 0, 0);
  private readonly way = new THREE.Vector3();
  constructor() {
    const make: ((level: number) => Builder)[] = [(l) => spruce(3, l), (l) => spruce(8, l), (l) => spruce(21, l), (l) => leafy(OAK, 5, l), (l) => leafy(OAK, 12, l), (l) => leafy(BIRCH, 7, l), (l) => leafy(BIRCH, 15, l), (l) => leafy(BUSH, 4, l), (l) => leafy(BUSH, 9, l)];
    this.plant();
    const mat = living(true);
    make.forEach((f, kind) => {
      const many = this.trees.filter((t) => t.kind === kind).length;
      this.shapes.push([0, 1, 2].map((level) => {
        const m = new THREE.InstancedMesh(f(level).geometry(), mat, Math.max(1, many));
        m.castShadow = level < 2;
        m.receiveShadow = true;
        m.frustumCulled = false;
        m.count = 0;
        this.group.add(m);
        return m;
      }));
    });
  }
  private plant() {
    const cell = 6.2, n = Math.floor((2 * HALF - 16) / cell), up = new THREE.Vector3(0, 1, 0);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const x = -HALF + 8 + (i + 0.1 + 0.8 * hash(i, j, 71)) * cell, z = -HALF + 8 + (j + 0.1 + 0.8 * hash(i, j, 72)) * cell, y = groundAt(x, z);
      if (y < 1.3 || y > 92 || pathAt(x, z) < 2.6) continue;
      const { ny } = surfaceAt(x, z), start = Math.hypot(x, z), house = Math.hypot(x - HOUSE.x, z - HOUSE.z), wood = fbm(x / 95, z / 95, 3, 81), luck = hash(i, j, 73);
      if (ny < 0.72 || house < 12) continue;
      const dense = clamp(0.1 + 1.5 * smooth(-0.12, 0.3, wood + smooth(25, 60, y) * 0.25), 0, 0.9) * smooth(9, 42, start + 6 * noise(x / 20, z / 20, 3)) * smooth(92, 70, y) * smooth(0.72, 0.84, ny);
      let kind = -1;
      if (luck < dense) {
        const cold = smooth(12, 34, y) + 0.7 * noise(x / 60, z / 60, 83), pick = hash(i, j, 74);
        kind = pick < 0.12 ? 7 + Math.floor(hash(i, j, 75) * 2) : cold > 0.32 + 0.3 * (pick - 0.5) ? Math.floor(hash(i, j, 75) * 3) : noise(x / 38, z / 38, 85) > 0.12 ? 5 + Math.floor(hash(i, j, 75) * 2) : 3 + Math.floor(hash(i, j, 75) * 2);
      } else if (luck > 0.955 && start > 8) kind = 7 + Math.floor(hash(i, j, 75) * 2);
      if (kind < 0) continue;
      const s = mix(0.72, 1.18, hash(i, j, 76)), m = new THREE.Matrix4().compose(new THREE.Vector3(x, y - 0.05, z), new THREE.Quaternion().setFromAxisAngle(up, hash(i, j, 77) * 6.28), new THREE.Vector3(s, s * mix(0.92, 1.1, hash(i, j, 78)), s));
      this.trees.push({ x, y, z, r: kind < 3 ? 0.25 * s : kind < 5 ? 0.36 * s : kind < 7 ? 0.17 * s : 0, high: (kind < 7 ? 19 : 2) * s, kind, m });
    }
  }
  /** Sorts the trees that the camera sees, or that throw shadows into its picture, by how far they are. */
  update(camera: THREE.PerspectiveCamera, me: THREE.Vector3) {
    const way = camera.getWorldDirection(new THREE.Vector3());
    if (this.from.distanceTo(camera.position) < 1 && this.way.dot(way) > 0.9985) return;
    this.from.copy(camera.position);
    this.way.copy(way);
    const view = new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)), ball = new THREE.Sphere();
    for (const s of this.shapes) for (const m of s) m.count = 0;
    for (const t of this.trees) {
      const d = Math.hypot(t.x - camera.position.x, t.z - camera.position.z), near = Math.hypot(t.x - me.x, t.z - me.z) < 70;
      if (t.r === 0 && d > 230) continue;
      ball.center.set(t.x, t.y + t.high / 2, t.z);
      ball.radius = t.high * 0.55 + 2 + d * 0.06; // some more, as this isn't done for every picture
      if (!near && !view.intersectsSphere(ball)) continue;
      const m = this.shapes[t.kind][d < FAR[0] ? 0 : d < FAR[1] ? 1 : 2];
      t.m.toArray(m.instanceMatrix.array, 16 * m.count++);
    }
    for (const s of this.shapes) for (const m of s) {
      m.visible = m.count > 0;
      m.instanceMatrix.clearUpdateRanges();
      m.instanceMatrix.addUpdateRange(0, 16 * m.count);
      m.instanceMatrix.needsUpdate = true;
    }
  }
  /** Corners of each shape, for the numbers on the screen. */
  get sizes() {
    return this.shapes.map((s) => s.map((m) => m.geometry.getAttribute('position').count / 3));
  }
}

// ---------- grass ----------
/** A tuft: blades that bend over, thin at the tip. The whole is lit like the ground it stands on. */
function tuft(seed: number, blades: number, parts: number, wide: number, spread: number, flower?: RGB): THREE.BufferGeometry {
  const b = new Builder(), r = random(seed);
  b.differ = 0.1;
  b.wind = (p) => 0.35 * p[1] * p[1] + 0.02 * p[1];
  for (let i = 0; i < blades; i++) {
    const a = r() * 6.283, far = Math.sqrt(r()) * spread, foot: V3 = [Math.cos(a) * far, -0.03, Math.sin(a) * far], lean = a + (r() - 0.5) * 2.4, long = mix(0.16, 0.42, r() ** 1.3), bow = mix(0.25, 1.05, r());
    const d: V3 = [Math.cos(lean), 0, Math.sin(lean)], side: V3 = [-d[2], 0, d[0]];
    const at = (t: number) => add(add(foot, [0, 1, 0], long * (t - 0.3 * bow * t * t)), d, long * bow * 0.6 * t * t), w = wide * mix(0.7, 1.2, r()), dry = r() < 0.16;
    const tone = (t: number): RGB => {
      const k = mix(0.55, 1.32, t);
      return dry ? [1.5 * k, 1.2 * k, 0.95 * k] : [k, k * 1.03, k * 0.9];
    };
    for (let p = 0; p < parts; p++) {
      const t0 = p / parts, t1 = (p + 1) / parts, w0 = w * (1 - t0 ** 1.8), w1 = w * (1 - t1 ** 1.8), m0 = at(t0), m1 = at(t1), n = unit(add([0, 1, 0], d, 0.25));
      const [l0, r0, l1, r1] = [add(m0, side, w0), add(m0, side, -w0), add(m1, side, w1), add(m1, side, -w1)];
      b.tri(l0, r0, l1, tone(t0 + 0.3 / parts), n);
      if (p < parts - 1) b.tri(r0, r1, l1, tone(t0 + 0.6 / parts), n);
    }
  }
  if (flower) for (let i = 0; i < 3; i++) {
    const a = r() * 6.283, long = mix(0.26, 0.42, r()), foot: V3 = [Math.cos(a) * 0.1, 0, Math.sin(a) * 0.1], top: V3 = [Math.cos(a) * 0.17, long, Math.sin(a) * 0.17];
    b.tri(add(foot, [0.004, 0, 0]), add(foot, [-0.004, 0, 0]), top, [0.8, 1, 0.6], [0, 1, 0]);
    for (let k = 0; k < 5; k++) {
      const q = (k / 5) * 6.283, o: V3 = [Math.cos(q), 0.25, Math.sin(q)], s: V3 = [-Math.sin(q), 0, Math.cos(q)];
      b.tri(top, add(add(top, o, 0.022), s, 0.009), add(add(top, o, 0.022), s, -0.009), shade(flower, 6), [0, 1, 0]);
    }
  }
  return b.geometry();
}

const PATCH = 8, AROUND = 7; // metres, patches
interface Patch { i: number; j: number; near: THREE.InstancedMesh; far: THREE.InstancedMesh; bloom: THREE.InstancedMesh }
/** Grass around the camera, in patches that are filled as it moves on. */
export class Grass {
  readonly group = new THREE.Group();
  private readonly patches: Patch[] = [];
  private readonly mat = living(false, true);
  private readonly many = [1450, 420, 14];
  constructor() {
    const shapes = [tuft(1, 8, 3, 0.0065, 0.13), tuft(2, 7, 2, 0.013, 0.2), tuft(3, 5, 3, 0.006, 0.1, rgb(0xf4efe0))];
    for (let k = 0; k < (2 * AROUND + 1) ** 2; k++) {
      const [near, far, bloom] = shapes.map((g, i) => {
        const m = new THREE.InstancedMesh(g, this.mat, this.many[i]);
        m.receiveShadow = true;
        m.setColorAt(0, new THREE.Color());
        m.count = 0;
        this.group.add(m);
        return m;
      });
      this.patches.push({ i: NaN, j: NaN, near, far, bloom });
    }
  }
  private fill(p: Patch, i: number, j: number) {
    p.i = i;
    p.j = j;
    const r = random(Math.floor(hash(i, j, 55) * 1e9)), m = new THREE.Matrix4(), at = new THREE.Vector3(), turn = new THREE.Quaternion(), size = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0), c = new THREE.Color();
    // what the ground is like is looked up once per metre, and mixed in between
    const side = PATCH + 1, cover = Array.from({ length: side * side }, (_, k) => {
      const x = clamp(i * PATCH + (k % side), 1 - HALF, HALF - 1), z = clamp(j * PATCH + Math.floor(k / side), 1 - HALF, HALF - 1), s = surfaceAt(x, z), { h, ny } = s, { color, grass } = coverAt(x, z, h, ny);
      return [...color, grass, noise(x / 11, z / 11, 57)];
    }), v = [0, 0, 0, 0, 0];
    [p.near, p.far, p.bloom].forEach((mesh, kind) => {
      let n = 0, top = -Infinity, low = Infinity;
      for (let k = 0; k < this.many[kind]; k++) {
        const x = (i + r()) * PATCH, z = (j + r()) * PATCH, luck = r(), spin = r() * 6.28, grown = r();
        if (Math.abs(x) > HALF - 1 || Math.abs(z) > HALF - 1 || (Math.abs(x - HOUSE.x) < 4.7 && Math.abs(z - HOUSE.z) < 4.9)) continue;
        const a = x - i * PATCH, b = z - j * PATCH, a0 = Math.min(PATCH - 1, Math.floor(a)), b0 = Math.min(PATCH - 1, Math.floor(b)), o = b0 * side + a0;
        for (let q = 0; q < 5; q++) v[q] = mix(mix(cover[o][q], cover[o + 1][q], a - a0), mix(cover[o + side][q], cover[o + side + 1][q], a - a0), b - b0);
        const grass = v[3], wide = v[4];
        if (luck > grass) continue;
        const h = groundAt(x, z);
        if (luck > grass * (kind === 2 ? smooth(0.05, 0.4, wide) : 1) || h < 0.35) continue;
        const tall = mix(0.65, 1.15, grown) * mix(0.75, 1.35, smooth(-0.4, 0.5, wide)) * mix(0.45, 1, grass);
        size.set(mix(0.85, 1.2, grown), tall, mix(0.85, 1.2, grown));
        m.compose(at.set(x, h, z), turn.setFromAxisAngle(up, spin), size).toArray(mesh.instanceMatrix.array, 16 * n);
        mesh.setColorAt(n++, c.setRGB(v[0], v[1], v[2]));
        top = Math.max(top, h);
        low = Math.min(low, h);
      }
      mesh.count = n;
      mesh.userData.full = n;
      mesh.instanceMatrix.needsUpdate = true;
      mesh.instanceColor!.needsUpdate = true;
      const y = n ? (top + low) / 2 : 0;
      mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3((i + 0.5) * PATCH, y, (j + 0.5) * PATCH), n ? Math.hypot(PATCH * 0.75, (top - low) / 2 + 0.6) : 0);
    });
  }
  /** Fills at most `most` patches anew. */
  update(eye: THREE.Vector3, most = 1) {
    const ci = Math.floor(eye.x / PATCH), cj = Math.floor(eye.z / PATCH), side = 2 * AROUND + 1, mod = (v: number) => ((v % side) + side) % side;
    const old: [number, number, number, Patch][] = [];
    for (let b = -AROUND; b <= AROUND; b++) for (let a = -AROUND; a <= AROUND; a++) {
      const i = ci + a, j = cj + b, p = this.patches[mod(i) + side * mod(j)], fits = p.i === i && p.j === j;
      if (!fits) old.push([Math.hypot(a, b), i, j, p]);
      const d = Math.hypot((i + 0.5) * PATCH - eye.x, (j + 0.5) * PATCH - eye.z);
      p.near.visible = fits && d < 15;
      p.far.visible = fits && d >= 15;
      p.bloom.visible = fits && d < 34;
    }
    old.sort((a, b) => a[0] - b[0]);
    for (const [, i, j, p] of old.slice(0, most)) this.fill(p, i, j);
  }
}

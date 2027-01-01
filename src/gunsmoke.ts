import * as THREE from 'three';
import { CONFIG } from './config';
import { Dashes } from './dashes';
import { fireAir } from './fire';

/**
 * Smoke of the rifle and the pistol. Each shot blows a few see-through cubes out of the barrel, moved by the shader. When
 * a rifle stops, thin smoke rises from its muzzle: a veil between two strands that wind around each other, and one
 * strand by itself. The veil is bright at its edges, and where it is seen from the side.
 */
const PUFFS = 600, NODES = 1600;
const EVERY = 1 / 40; // s between two nodes of a veil
const LIFE = 1.45; // s a node lives: it makes the smoke about 0.8 m long without wind
const PAUSE = 0.13; // s without a shot until it rises

const rnd = (a: number, b: number) => a + Math.random() * (b - a);
const END = '\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n';

const puffShader = {
  vertexShader: /* glsl */ `
    attribute vec4 aFrom, aWay; attribute vec3 aLook; varying vec4 vColor;
    uniform float uTime; uniform vec3 uWind, uLit;
    void main() {
      float t = uTime - aFrom.w, k = t / aWay.w;
      if (k < 0.0 || k >= 1.0) { gl_Position = vec4(0.0, 0.0, 2.0, 1.0); vColor = vec4(0.0); return; }
      // the air stops it soon, then it rises
      vec3 p = aFrom.xyz + aWay.xyz * (1.0 - exp(-6.0 * t)) / 6.0;
      p.y += 0.45 * t * t / (0.35 + t);
      p.xz += uWind.xz * 0.12 * t * t;
      float s = aLook.x * (0.3 + 0.7 * sqrt(k)) * (1.0 - 0.35 * k * k), q = aLook.y * 6.28 + t * (aLook.y - 0.5) * 3.0;
      mat2 r = mat2(cos(q), sin(q), -sin(q), cos(q));
      vec3 v = position * s, n = normal;
      v.xz = r * v.xz; v.xy = r * v.xy; n.xz = r * n.xz; n.xy = r * n.xy;
      vColor = vec4(vec3(0.8, 0.81, 0.84) * (uLit + 0.05) * (0.85 + 0.15 * n.y) + vec3(1.6, 0.75, 0.25) * exp(-22.0 * t), aLook.z * (1.0 - k) * smoothstep(0.0, 0.06, k));
      gl_Position = projectionMatrix * viewMatrix * vec4(p + v, 1.0);
    }`,
  fragmentShader: `varying vec4 vColor; void main() { gl_FragColor = vColor; ${END} }`,
};
const veilShader = {
  vertexShader: /* glsl */ `
    attribute vec4 aLook; varying vec4 vLook;
    void main() { vLook = aLook; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }`,
  // aLook: across it 0–1, how dense, how much of a veil it is (0 is a mere strand), along it
  fragmentShader: /* glsl */ `
    varying vec4 vLook; uniform vec3 uLit;
    void main() {
      float e = abs(vLook.x * 2.0 - 1.0), strand = 1.0 - e * e;
      float folds = pow(0.5 + 0.5 * sin(vLook.x * 9.0 + vLook.w), 6.0) * 0.3;
      float veil = (0.24 + folds + 0.95 * smoothstep(0.62, 0.93, e)) * (1.0 - smoothstep(0.93, 1.0, e));
      gl_FragColor = vec4(vec3(0.88, 0.92, 1.0) * (uLit * 1.1 + 0.07), clamp(vLook.y * mix(strand, veil, vLook.z), 0.0, 1.0));
      ${END}
    }`,
};

/** One piece of rising smoke, where it left the muzzle. */
interface Node { x: number; y: number; z: number; age: number; dense: number; roof: number; first: boolean }
interface Barrel { nodes: Node[]; heat: number; quiet: number; left: number; owed: number; phase: number; at: THREE.Vector3; held: boolean; on: boolean; roof: number; count: number }

export class GunSmoke {
  /** Metres of free room above a place. */
  roof: (p: THREE.Vector3) => number = () => Infinity;
  /** Under water there is no smoke. */
  wet: (p: THREE.Vector3) => boolean = () => false;
  private time = 0;
  private next = 0;
  private readonly barrels = new Map<number, Barrel>();
  private readonly from: THREE.InstancedBufferAttribute;
  private readonly way: THREE.InstancedBufferAttribute;
  private readonly look: THREE.InstancedBufferAttribute;
  private readonly uTime = { value: 0 };
  private readonly geo = new THREE.BufferGeometry();
  private readonly pos = new Float32Array(NODES * 6);
  private readonly shade = new Float32Array(NODES * 8);
  private readonly index = new Uint16Array(NODES * 6);
  private readonly pts = new Float32Array((LIFE / EVERY + 8) * 7); // of one strip: middle, from one strand to the other, density

  constructor(scene: THREE.Scene) {
    const box = new THREE.BoxGeometry(1, 1, 1), g = new THREE.InstancedBufferGeometry();
    g.setIndex([...box.index!.array]);
    g.setAttribute('position', box.getAttribute('position'));
    g.setAttribute('normal', box.getAttribute('normal'));
    const each = (n: number) => new THREE.InstancedBufferAttribute(new Float32Array(PUFFS * n), n).setUsage(THREE.DynamicDrawUsage) as THREE.InstancedBufferAttribute;
    g.setAttribute('aFrom', (this.from = each(4)));
    g.setAttribute('aWay', (this.way = each(4)));
    g.setAttribute('aLook', (this.look = each(3)));
    g.instanceCount = PUFFS;
    const air = { uWind: fireAir.uWind, uLit: fireAir.uLit };
    const puffs = new THREE.Mesh(g, new THREE.ShaderMaterial({ ...puffShader, transparent: true, depthWrite: false, uniforms: { ...air, uTime: this.uTime } }));
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('aLook', new THREE.BufferAttribute(this.shade, 4).setUsage(THREE.DynamicDrawUsage));
    this.geo.setIndex(new THREE.BufferAttribute(this.index, 1).setUsage(THREE.DynamicDrawUsage));
    const veils = new THREE.Mesh(this.geo, new THREE.ShaderMaterial({ ...veilShader, transparent: true, depthWrite: false, side: THREE.DoubleSide, uniforms: { uLit: air.uLit } }));
    // both are always drawn, if only as nothing, so that the graphics card is ready before the first shot
    for (const m of [puffs, veils]) {
      m.frustumCulled = false;
      m.renderOrder = 11;
      scene.add(m);
    }
    this.clear();
  }

  private barrel(who: number): Barrel {
    let b = this.barrels.get(who);
    if (!b) this.barrels.set(who, (b = { nodes: [], heat: 0, quiet: 9, left: 0, owed: 0, phase: 0, at: new THREE.Vector3(), held: false, on: false, roof: Infinity, count: 0 }));
    return b;
  }

  /** A shot of player `who` out of a muzzle along `dir`. */
  shot(who: number, at: THREE.Vector3, dir: THREE.Vector3, rifle: boolean) {
    const k = CONFIG.effects.smoke.firing / 100;
    if (rifle) {
      const b = this.barrel(who);
      b.heat = Math.min(1, b.heat + 0.08);
      b.quiet = 0;
    }
    if (this.wet(at)) return;
    for (let n = (rifle ? 5 : 10) * Math.min(k, 2) + Math.random(); n >= 1; n--) {
      const i = this.next++ % PUFFS, v = rnd(0.4, 5.5), wide = 0.6;
      this.from.setXYZW(i, at.x + dir.x * 0.04, at.y + dir.y * 0.04, at.z + dir.z * 0.04, this.time);
      this.way.setXYZW(i, dir.x * v + rnd(-wide, wide), dir.y * v + rnd(-wide, wide), dir.z * v + rnd(-wide, wide), rnd(0.5, 1.25));
      this.look.setXYZ(i, rnd(0.05, 0.13), Math.random(), rnd(0.14, 0.27) * Math.min(1.6, 0.5 + 0.5 * k));
      for (const a of [this.from, this.way, this.look]) {
        a.addUpdateRange(i * a.itemSize, a.itemSize);
        a.needsUpdate = true;
      }
    }
  }

  /** Call every frame for each player with a rifle in hand: where its muzzle is. */
  hold(who: number, muzzle: THREE.Vector3) {
    const b = this.barrels.get(who);
    if (!b) return;
    b.at.copy(muzzle);
    b.held = true;
  }

  update(dt: number, eye: THREE.Vector3) {
    this.uTime.value = this.time += dt;
    const { after, time } = CONFIG.effects.smoke;
    let n = 0, m = 0;
    for (const [who, b] of this.barrels) {
      for (const q of b.nodes) q.age += dt;
      while (b.nodes.length && b.nodes[0].age > LIFE) b.nodes.shift();
      const was = b.quiet;
      b.quiet += dt;
      if (was < PAUSE && b.quiet >= PAUSE) {
        b.left = time * (0.4 + 0.6 * b.heat);
        b.phase = Math.random() * 40;
      } else if (b.quiet < PAUSE) b.left = 0;
      if (b.quiet > PAUSE) b.heat = Math.max(0, b.heat - dt / 5);
      const on = b.left > 0 && b.held && after > 0 && !this.wet(b.at);
      if (on) {
        // thinner towards the end, and when the wind of a run tears it apart
        const last = b.nodes[b.nodes.length - 1], gone = last && b.on ? Math.hypot(b.at.x - last.x, b.at.z - last.z) / Math.max(last.age, 0.01) : 0;
        const dense = (0.55 + 0.45 * b.heat) * Math.min(1, b.left / (time * 0.5)) / (1 + 0.35 * gone);
        b.owed += dt;
        if (!b.on || b.owed >= EVERY) {
          if (!b.on || b.count % 8 === 0) b.roof = b.at.y + this.roof(b.at) - 0.03;
          b.nodes.push({ x: b.at.x, y: b.at.y, z: b.at.z, age: 0, dense, roof: b.roof, first: !b.on });
          b.count++;
          b.owed = b.on ? Math.min(b.owed - EVERY, EVERY) : 0;
        }
      }
      b.on = on;
      b.left -= dt;
      b.held = false;
      if (!b.nodes.length && b.quiet > PAUSE && b.left <= 0 && !b.heat) this.barrels.delete(who);
      for (const veil of [true, false]) [n, m] = this.strips(b, veil, eye, after / 100, n, m);
    }
    this.geo.setDrawRange(0, Math.max(6, m));
    if (!n) this.index.fill(0, 0, 6);
    for (const [a, k] of [[this.geo.attributes.position, n * 6], [this.geo.attributes.aLook, n * 8], [this.geo.index!, Math.max(6, m)]] as [THREE.BufferAttribute, number][]) {
      a.clearUpdateRanges();
      a.addUpdateRange(0, k);
      a.needsUpdate = k > 0;
    }
  }

  /** How far the air has carried a strand to the side at an age: hardly at first, then in wider and wider curls. */
  private curl(y: number, age: number, ph: number, out: number[]) {
    const t = this.time, a = 0.004 + 0.135 * Math.min(1, age / 1.7) ** 1.15, w = fireAir.uWind.value, by = 0.1 * age * age;
    out[0] = a * (Math.sin(5.2 * y - 1.5 * t + ph) + 0.5 * Math.sin(11.5 * y - 2.6 * t + 2.1 * ph)) + w.x * by;
    out[1] = a * (Math.cos(4.6 * y - 1.8 * t + 1.6 * ph) + 0.5 * Math.sin(10.3 * y - 2.2 * t + 0.7 * ph)) + w.z * by;
  }
  private readonly one = [0, 0];
  private readonly two = [0, 0];

  /** Writes the veil or the single strand of a barrel into the buffers. Returns how many nodes and corners there are now. */
  private strips(b: Barrel, veil: boolean, eye: THREE.Vector3, power: number, n: number, m: number): [number, number] {
    const { nodes } = b, { pts, one, two, pos, shade, index } = this, ph = b.phase + (veil ? 0 : 3.4), count = nodes.length + (b.on ? 1 : 0);
    if (count < 2) return [n, m];
    for (let i = 0; i < count; i++) {
      const q = nodes[i], age = q ? q.age : 0, x = q ? q.x : b.at.x, y0 = q ? q.y : b.at.y, z = q ? q.z : b.at.z, up = 0.42 * age + 0.1 * age * age;
      this.curl(up, age, ph, one);
      this.curl(up, age, ph + 1.4, two);
      if (!veil) two[0] = one[0], two[1] = one[1];
      const fade = 1.25 * (1 - age / LIFE) ** 1.2 * (q ?? nodes[nodes.length - 1]).dense;
      pts.set([x + (one[0] + two[0]) / 2, Math.min(y0 + up, Math.max(y0, q ? q.roof : Infinity)), z + (one[1] + two[1]) / 2, two[0] - one[0], 0, two[1] - one[1], fade], i * 7);
    }
    // both ends of a strip fade out, but not the one that still comes out of the muzzle
    for (let i = 0, k = 0; i < count; i++) {
      k = i === 0 || nodes[i]?.first ? 0 : k + 1;
      pts[i * 7 + 6] *= Math.min(1, k / 14);
    }
    for (let i = count - 1, k = b.on ? 99 : 0; i >= 0; i--) {
      pts[i * 7 + 6] *= Math.min(1, k / 14);
      k = nodes[i]?.first ? 0 : k + 1;
    }
    for (let i = 0; i < count && n < NODES; i++) {
      const o = i * 7, first = i === 0 || !!nodes[i]?.first, last = i === count - 1 || !!nodes[i + 1]?.first, p = first ? o : o - 7, q = last ? o : o + 7;
      // across the picture, at right angles to the way it goes
      const tx = pts[q] - pts[p], ty = pts[q + 1] - pts[p + 1] || 1e-4, tz = pts[q + 2] - pts[p + 2], ex = eye.x - pts[o], ey = eye.y - pts[o + 1], ez = eye.z - pts[o + 2];
      let sx = ty * ez - tz * ey, sy = tz * ex - tx * ez, sz = tx * ey - ty * ex;
      const l = Math.hypot(sx, sy, sz) || 1;
      sx /= l; sy /= l; sz /= l;
      const far = Math.hypot(ex, ey, ez), least = Math.max(veil ? 0.012 : 0.009, far * Dashes.pixel * 2.2), wide = Math.abs(sx * pts[o + 3] + sz * pts[o + 5]) + least, h = wide / 2;
      pos.set([pts[o] - sx * h, pts[o + 1] - sy * h, pts[o + 2] - sz * h, pts[o] + sx * h, pts[o + 1] + sy * h, pts[o + 2] + sz * h], n * 6);
      const sheet = veil ? THREE.MathUtils.smoothstep(wide / least, 1.5, 5) : 0, dense = pts[o + 6] * power * (veil ? 0.85 * Math.max(0.55, Math.min(1, (0.05 / wide) ** 0.5)) : 0.5), along = pts[o + 1] * 7 + ph;
      shade.set([0, dense, sheet, along, 1, dense, sheet, along], n * 8);
      if (!last && n + 1 < NODES) {
        const v = n * 2;
        index.set([v, v + 1, v + 2, v + 2, v + 1, v + 3], m);
        m += 6;
      }
      n++;
    }
    return [n, m];
  }

  clear() {
    this.barrels.clear();
    for (const a of [this.from, this.way, this.look]) {
      a.clearUpdateRanges();
      (a.array as Float32Array).fill(0);
      a.needsUpdate = true;
    }
    for (let i = 0; i < PUFFS; i++) this.from.setW(i, -99); // long gone
    for (let i = 0; i < PUFFS; i++) this.way.setW(i, 1);
  }
}

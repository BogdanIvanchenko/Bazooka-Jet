import * as THREE from 'three';
import type { FireDef } from './leveldata';
import type { PlacedBox } from './light';

/** A fire of glowing cubes, with sparks and smoke. All of it moves in the shader. */
export interface PlacedFire extends FireDef {
  id: number;
  y: number; // height of the ground
}

const MOST_FLAMES = 800, MOST_SPARKS = 160, MOST_SMOKE = 130;
/** The same for all fires. */
export const fireAir = { uTime: { value: 0 }, uWind: { value: new THREE.Vector3() }, uLit: { value: new THREE.Color(0.5, 0.5, 0.5) } };

const cube = new THREE.BoxGeometry(1, 1, 1);
function swarm(n: number): THREE.InstancedBufferGeometry {
  const g = new THREE.InstancedBufferGeometry(), seeds = new Float32Array(n * 4);
  for (let i = 0; i < seeds.length; i++) seeds[i] = Math.random();
  g.setIndex([...cube.index!.array]);
  g.setAttribute('position', cube.getAttribute('position').clone());
  g.setAttribute('normal', cube.getAttribute('normal').clone());
  g.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 4));
  return g;
}
const RND = 'vec2 rnd(vec2 p) { return fract(sin(vec2(dot(p, vec2(12.9898, 78.233)), dot(p, vec2(39.346, 11.135)))) * 43758.5453); }';
const END = '\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n';

const flameShader = {
  vertexShader: /* glsl */ `
    attribute vec4 aSeed; varying vec3 vColor;
    uniform float uTime, uW, uH, uBit, uPower, uSparkTall; uniform int uFlames; uniform vec3 uWind, uColor;
    ${RND}
    void main() {
      bool spark = gl_InstanceID >= uFlames;
      float tall = spark ? uSparkTall : uH, t = uTime * (0.8 + 0.6 * aSeed.y) * (spark ? 0.45 : 1.25 / sqrt(max(uH, 0.3))) + aSeed.w * 9.0, turn = floor(t), k = fract(t);
      vec2 r = rnd(aSeed.xy + turn * 0.0137);
      float a = r.x * 6.2831853, out_ = sqrt(r.y);
      vec3 p; float s, heat;
      if (spark) {
        p = vec3(cos(a), 0.0, sin(a)) * out_ * uW * (0.4 + 0.5 * k);
        p.y = uH * 0.3 + k * tall * (0.6 + 0.4 * aSeed.z);
        p.xz += (0.12 + 0.25 * k) * vec2(sin(uTime * 3.1 + aSeed.z * 50.0), cos(uTime * 2.6 + aSeed.x * 50.0));
        s = uBit * 0.32 * (1.0 - k * k); heat = 0.9 - 0.5 * k;
      } else {
        // higher and hotter in the middle
        float lift = k * tall * (0.55 + 0.45 * aSeed.z) * (1.15 - 0.65 * r.y);
        p = vec3(cos(a), 0.0, sin(a)) * out_ * uW * 0.5 * (1.0 - 0.75 * k);
        p.y = lift;
        p.xz += 0.09 * uW * k * vec2(sin(uTime * 5.3 + lift * 5.0 + aSeed.z * 3.0), cos(uTime * 4.7 + lift * 6.0 + aSeed.x * 3.0));
        s = uBit * (0.65 + 0.8 * aSeed.z) * pow(1.0 - k, 0.6); heat = 1.0 - 0.95 * k - 0.3 * r.y;
      }
      p.xz += uWind.xz * 0.035 * p.y * (spark ? 2.0 : 1.0);
      vec3 hot = mix(uColor, vec3(1.0, 0.85, 0.5), 0.45) * 2.8, mid = uColor * 2.4, low = uColor * vec3(0.8, 0.25, 0.15);
      vColor = (heat > 0.5 ? mix(mid, hot, (heat - 0.5) * 2.0) : mix(low, mid, clamp(heat, 0.0, 0.5) * 2.0)) * (0.82 + 0.18 * normal.y + 0.06 * normal.x) * (0.55 + 0.45 * min(uPower, 1.6));
      gl_Position = projectionMatrix * viewMatrix * (modelMatrix * vec4(p, 1.0) + vec4(position * s, 0.0));
    }`,
  fragmentShader: `varying vec3 vColor; void main() { gl_FragColor = vec4(vColor, 1.0); ${END} }`,
};
const smokeShader = {
  vertexShader: /* glsl */ `
    attribute vec4 aSeed; varying vec4 vColor;
    uniform float uTime, uW, uH, uSmoke, uTall, uPower; uniform vec3 uWind, uLit, uSmokeColor, uColor;
    ${RND}
    void main() {
      float t = uTime * (0.7 + 0.3 * aSeed.y) * 1.1 / sqrt(uTall + 1.0) + aSeed.w * 9.0, turn = floor(t), k = fract(t);
      vec2 r = rnd(aSeed.yz + turn * 0.0171);
      float a = r.x * 6.2831853;
      vec3 p = vec3(cos(a), 0.0, sin(a)) * sqrt(r.y) * uW * (0.25 + 0.45 * k);
      p.y = uH * 0.55 + k * uTall;
      p.xz += 0.22 * k * uW * vec2(sin(uTime * 0.9 + aSeed.x * 30.0), cos(uTime * 0.7 + aSeed.z * 30.0)) + uWind.xz * 0.09 * k * k * uTall;
      float s = (0.12 + 0.3 * k) * (0.6 + 0.7 * aSeed.x) * (0.5 + 0.5 * uW), q = aSeed.z * 6.28 + uTime * 0.3 * (aSeed.x - 0.5);
      vec3 v = position * s; v.xz = mat2(cos(q), sin(q), -sin(q), cos(q)) * v.xz;
      vColor = vec4(uSmokeColor * uLit * (0.8 + 0.2 * normal.y) + uColor * 0.5 * uPower * pow(1.0 - k, 4.0), uSmoke * 0.85 * smoothstep(0.0, 0.12, k) * (1.0 - k));
      gl_Position = projectionMatrix * viewMatrix * (modelMatrix * vec4(p, 1.0) + vec4(v, 0.0));
    }`,
  fragmentShader: `varying vec4 vColor; void main() { gl_FragColor = vColor; ${END} }`,
};

export function makeFireBody(): THREE.Group {
  const g = new THREE.Group(), num = () => ({ value: 0 });
  const flames = new THREE.Mesh(swarm(MOST_FLAMES + MOST_SPARKS), new THREE.ShaderMaterial({
    ...flameShader, uniforms: { ...fireAir, uW: num(), uH: num(), uBit: num(), uPower: num(), uSparkTall: num(), uFlames: num(), uColor: { value: new THREE.Color() } },
  }));
  const smoke = new THREE.Mesh(swarm(MOST_SMOKE), new THREE.ShaderMaterial({
    ...smokeShader, transparent: true, depthWrite: false,
    uniforms: { ...fireAir, uW: num(), uH: num(), uSmoke: num(), uTall: num(), uPower: num(), uColor: { value: new THREE.Color() }, uSmokeColor: { value: new THREE.Color() } },
  }));
  smoke.renderOrder = 10;
  for (const m of [flames, smoke]) m.frustumCulled = false;
  g.add(flames, smoke);
  return g;
}

/** `burn` is how much of it burns: 0 when it was put out. */
export function shapeFireBody(g: THREE.Object3D, f: FireDef, burn = 1) {
  const [flames, smoke] = g.children as THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>[];
  const power = f.power * burn, u = flames.material.uniforms, v = smoke.material.uniforms;
  const n = power > 0.01 ? Math.round(THREE.MathUtils.clamp((50 + 190 * Math.sqrt(f.w * f.w * f.h)) * Math.sqrt(power), 24, MOST_FLAMES)) : 0;
  const sparks = Math.round(MOST_SPARKS * f.sparks * burn);
  flames.geometry.instanceCount = n + sparks;
  flames.visible = n + sparks > 0;
  u.uFlames.value = n;
  u.uW.value = v.uW.value = f.w;
  u.uH.value = v.uH.value = f.h * (0.6 + 0.4 * Math.min(1.5, power));
  u.uBit.value = THREE.MathUtils.clamp(0.07 + 0.075 * Math.sqrt(f.w * f.h), 0.08, 0.3);
  u.uPower.value = v.uPower.value = power;
  u.uSparkTall.value = f.sparkTall;
  u.uColor.value.set(f.color);
  v.uColor.value.set(f.color);
  smoke.geometry.instanceCount = Math.round(MOST_SMOKE * Math.min(1, 0.25 + 0.75 * f.smoke));
  smoke.visible = f.smoke > 0 && burn > 0.02;
  v.uSmoke.value = f.smoke * Math.min(1, burn * 1.5);
  v.uTall.value = f.smokeTall;
  v.uSmokeColor.value.set(f.smokeColor);
}

/** The light of a fire, as a lantern that nobody sees. */
export function fireLight(f: PlacedFire, burn = 1): PlacedBox | null {
  const power = f.light * f.power * burn * Math.sqrt(f.w * f.h);
  if (power <= 0.01) return null;
  return {
    id: 100000 + f.id, lantern: true, x: f.x, z: f.z, y: f.y + Math.max(0.4, f.h * 0.5), up: 0, w: THREE.MathUtils.clamp(f.w * 0.6, 0.2, 2), d: THREE.MathUtils.clamp(f.w * 0.6, 0.2, 2),
    turn: 0, tilt: 0, color: f.color, power: 0.8 * power, range: Math.min(30, 6 + 5 * Math.sqrt(power)), soft: 1, sway: 0.12, flicker: 0.75,
  };
}

/** The fires of a level in play. */
export class Fires {
  private readonly group = new THREE.Group();
  private list: PlacedFire[] = [];
  private burn: number[] = [];
  private out: boolean[] = [];
  /** Water or an explosion put this one out. */
  onOut: (f: PlacedFire) => void = () => {};

  constructor(scene: THREE.Scene) {
    scene.add(this.group);
  }

  show(list: PlacedFire[]) {
    for (const g of this.group.children) disposeFireBody(g);
    this.group.clear();
    this.list = list;
    this.burn = list.map((f) => (f.off ? 0 : 1));
    this.out = list.map((f) => !!f.off);
    list.forEach((f, i) => {
      const g = makeFireBody();
      g.position.set(f.x, f.y, f.z);
      shapeFireBody(g, f, this.burn[i]);
      this.group.add(g);
    });
  }

  isOn(i: number): boolean {
    return !this.out[i];
  }

  /** Lights fire number i, or puts it out. */
  turn(i: number, on: boolean) {
    if (i < this.out.length) this.out[i] = !on;
  }

  /** An explosion puts out the fires whose flames are less than `r` metres away. `seen`: with a puff of smoke. */
  blowOut(c: THREE.Vector3, r: number, seen: boolean) {
    this.list.forEach((f, i) => {
      const aside = Math.max(0, Math.hypot(c.x - f.x, c.z - f.z) - f.w / 2), up = Math.max(0, f.y - c.y, c.y - f.y - f.h);
      if (this.out[i] || Math.hypot(aside, up) >= r) return;
      this.out[i] = true;
      if (seen) this.onOut(f);
    });
  }

  /** `wet` tells whether water reaches the foot of a fire. */
  update(dt: number, wet: (f: PlacedFire) => boolean, ground: (f: PlacedFire) => number) {
    this.list.forEach((f, i) => {
      // it sinks into craters
      const y = ground(f);
      if (y !== f.y) this.group.children[i].position.y = f.y = y < f.y ? Math.max(y, f.y - dt * 6) : y;
      if (!this.out[i] && wet(f)) {
        this.out[i] = true;
        this.onOut(f);
      }
      if (this.burn[i] === (this.out[i] ? 0 : 1)) return;
      this.burn[i] = THREE.MathUtils.clamp(this.burn[i] + (this.out[i] ? -dt : dt) * 1.4, 0, 1);
      shapeFireBody(this.group.children[i], f, this.burn[i]);
    });
  }

  /** The burning ones whose flames are less than `r` metres away from a body that stands at `p`. */
  near(p: THREE.Vector3, r: number): { id: number; fire: PlacedFire; far: number; burn: number }[] {
    return this.list.flatMap((fire, id) => {
      const aside = Math.max(0, Math.hypot(p.x - fire.x, p.z - fire.z) - fire.w / 2), up = Math.max(0, fire.y - p.y - 1.7, p.y - fire.y - fire.h), far = Math.hypot(aside, up), burn = this.burn[id];
      return burn > 0 && far < r ? [{ id, fire, far, burn }] : [];
    });
  }

  /** Do the flames touch a body that stands at `p` and is `tall` metres high? */
  touch(p: THREE.Vector3, tall: number): boolean {
    return this.list.some((f, i) => this.burn[i] > 0.4 && Math.hypot(p.x - f.x, p.z - f.z) < f.w * 0.45 + 0.2 && p.y < f.y + f.h * 0.75 && p.y + tall > f.y);
  }

  /** Those that are out have no power, but stay in the list: the shaders depend on how many lights there are, see Lighting.fresh. */
  get lights(): PlacedBox[] {
    return this.list.flatMap((f, i) => {
      const full = fireLight(f);
      return fireLight(f, this.burn[i]) ?? (full ? { ...full, power: 0 } : []);
    });
  }
}

export function disposeFireBody(g: THREE.Object3D) {
  for (const m of g.children as THREE.Mesh<THREE.BufferGeometry, THREE.Material>[]) {
    m.geometry.dispose();
    m.material.dispose();
  }
}

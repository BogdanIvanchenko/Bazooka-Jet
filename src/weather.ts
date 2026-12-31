import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { LightingDef, WeatherDef } from './leveldata';
import { nightOf } from './sky';
import { lampUniforms } from './lampmap';
import { LAMPS, bounced } from './light';
import { SKYLINE, type Skyline } from './skyline';

const MOST = 14000; // drops at full amount
const MOST_SPLASHES = 2600;
const HIGH = 18; // metres of air that is filled with it
const FLASH = 0.55; // seconds
/** Once a minute lightning is very powerful: `first` and `every` in seconds, `calm` until the next usual one, and how much longer and brighter it flashes. */
const GREAT = { first: 15, every: 60, calm: 4, long: 2, bright: 1.7 };

/** Colour of light that falls on things in the air. */
export function airLight(def: LightingDef, out: THREE.Color): THREE.Color {
  return out.set(def.ambientColor).multiplyScalar(0.6 * def.ambient).add(new THREE.Color(def.sunColor).multiplyScalar(0.5 * def.sun));
}

/** The air without weather. */
export const BREEZE = { turn: 60, wind: 1.5 };

/** Where the wind blows to, metres per second. */
export function windOf(w: Pick<WeatherDef, 'turn' | 'wind'> | null, out = new THREE.Vector3()): THREE.Vector3 {
  if (!w) return out.set(0, 0, 0);
  const a = THREE.MathUtils.degToRad(w.turn);
  return out.set(Math.sin(a) * w.wind, 0, Math.cos(a) * w.wind);
}

function cloud(n: number, shape: THREE.BufferGeometry): THREE.InstancedBufferGeometry {
  const g = new THREE.InstancedBufferGeometry(), seeds = new Float32Array(n * 4);
  for (let i = 0; i < seeds.length; i++) seeds[i] = Math.random();
  g.index = shape.index;
  g.setAttribute('position', shape.getAttribute('position'));
  g.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 4));
  g.instanceCount = 0;
  return g;
}

/** How much of the sunlight that weather keeps away comes back from all around. */
const SPREAD = { sun: 0, cloud: 0.7, rain: 0.35, snow: 0.6, sand: 0.25 };
const blend = (a: string, b: THREE.Color, x: number) => `#${new THREE.Color(a).lerp(b, x).getHexString()}`;
/** Takes the hue out of a colour. */
const paler = (a: string, x: number) => {
  const c = new THREE.Color(a), grey = 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
  return blend(a, new THREE.Color(grey, grey, grey), x);
};

/** Rain, snow, sand and lightning. The drops fill a block of air that moves with the view. */
export class Weather {
  private readonly shared = {
    uSky: bounced.uSky, uSkyK: bounced.uSkyK, ...lampUniforms, uMid: { value: new THREE.Vector3() }, uRoom: { value: new THREE.Vector3(1, HIGH, 1) },
    uLit: { value: new THREE.Color() }, uColor: { value: new THREE.Color() }, uTime: { value: 0 }, uSea: { value: -1e6 }, uSize: { value: 1 },
  };
  private readonly drops: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  private readonly splashes: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  private bolt: THREE.Mesh | null = null;
  private readonly boltMat = new THREE.MeshBasicMaterial();
  private wait = 1.5; // until the next lightning
  private great = GREAT.first; // until the next very powerful one
  private mighty = false; // the last one was
  private age = 99; // of the last one
  private readonly wind = new THREE.Vector3();
  /** How far the wind has carried the mist. */
  readonly drift = new THREE.Vector3();
  /** Lightning struck here. `great`: the very powerful one. */
  onStrike: (p: THREE.Vector3, great: boolean) => void = () => {};

  constructor(private readonly scene: THREE.Scene) {
    const quad = new THREE.PlaneGeometry(1, 1);
    const common = { transparent: true, depthWrite: false, side: THREE.DoubleSide };
    const lamps = /* glsl */ `
      ${LAMPS}
      ${SKYLINE}
      uniform vec3 uMid, uRoom, uLit, uColor; uniform float uTime, uSea, uSize;
      vec3 litAt(vec3 p) {
        return (uLit + lampsLight(p, 1.0) * 0.05) * uColor;
      }`;
    const end = /* glsl */ `
      #include <tonemapping_fragment>
      #include <colorspace_fragment>`;
    this.drops = new THREE.Mesh(cloud(MOST, quad), new THREE.ShaderMaterial({
      ...common,
      uniforms: { ...this.shared, uShift: { value: new THREE.Vector3() }, uWay: { value: new THREE.Vector3(0, -1, 0) }, uLong: { value: 0.5 }, uWide: { value: 0.02 }, uSway: { value: 0 }, uAlpha: { value: 0.4 } },
      vertexShader: /* glsl */ `
        attribute vec4 aSeed; varying vec4 vColor;
        uniform vec3 uShift, uWay; uniform float uLong, uWide, uSway, uAlpha;
        ${lamps}
        void main() {
          vec3 p = aSeed.xyz * uRoom + uShift * (0.8 + 0.4 * aSeed.w), from = uMid - uRoom * 0.5;
          p = mod(p - from, uRoom) + from;
          p += uSway * vec3(sin(uTime * 1.3 + aSeed.w * 40.0), 0.3 * sin(uTime * 1.9 + aSeed.x * 40.0), cos(uTime * 1.1 + aSeed.y * 40.0));
          vec3 to = p - cameraPosition; float away = length(to);
          vec2 e = abs(p.xz - uMid.xz) / (uRoom.xz * 0.5);
          float a = smoothstep(5.0, 11.0, away) * (1.0 - smoothstep(0.8, 1.0, max(e.x, e.y)));
          if (a <= 0.0 || p.y < max(skyAt(p.xz), uSea)) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
          float s = uSize * (0.7 + 0.6 * aSeed.w);
          vec3 up = uWay, side;
          if (uLong <= uWide * 1.01) { up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]); side = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]); }
          else side = normalize(cross(uWay, to));
          vColor = vec4(litAt(p), a * uAlpha);
          gl_Position = projectionMatrix * viewMatrix * vec4(p + (up * position.y * uLong + side * position.x * max(uWide, away * 0.0011 / uSize)) * s, 1.0);
        }`,
      fragmentShader: `varying vec4 vColor; void main() { gl_FragColor = vColor;
${end}
}`,
    }));
    this.splashes = new THREE.Mesh(cloud(MOST_SPLASHES, quad.clone().rotateX(-Math.PI / 2)), new THREE.ShaderMaterial({
      ...common,
      uniforms: { ...this.shared },
      vertexShader: /* glsl */ `
        attribute vec4 aSeed; varying vec4 vColor; varying vec3 vAt;
        ${lamps}
        float rnd(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
        void main() {
          float t = uTime * (2.2 + aSeed.w) + aSeed.z * 9.0, turn = floor(t), k = fract(t);
          vec2 p = (vec2(rnd(aSeed.xy + turn * 0.013), rnd(aSeed.yx + turn * 0.017)) - 0.5) * uRoom.xz + uMid.xz;
          float y = max(skyAt(p), uSea) + 0.03;
          vAt = vec3(position.xz * 2.0, k);
          vColor = vec4(litAt(vec3(p.x, y, p.y)), 0.5 * (1.0 - k));
          gl_Position = projectionMatrix * viewMatrix * vec4(vec3(p.x, y, p.y) + position * uSize * (0.08 + 0.26 * k), 1.0);
        }`,
      fragmentShader: `varying vec4 vColor; varying vec3 vAt; void main() {
        float r = max(abs(vAt.x), abs(vAt.y)); // a square ring that opens up
        if (r < vAt.z * 0.75) discard;
        gl_FragColor = vColor;
${end}
}`,
    }));
    for (const m of [this.drops, this.splashes]) {
      m.frustumCulled = m.visible = false;
      m.renderOrder = 20;
      scene.add(m);
    }
  }

  // what the weather does to the light by now: another one draws in slowly
  private started = false;
  private readonly air = { shine: 0, dim: 0, spread: 0, haze: 0, high: 6, patches: 0.35 };
  private readonly tint = new THREE.Color();
  private readonly mist = new THREE.Color();

  /** Forgets lightning that is under way, and the weather there was. */
  clear() {
    this.started = false;
    this.age = 99;
    this.wait = 1.5;
    this.great = GREAT.first;
    this.dropBolt();
  }

  /** Call every frame. Returns the light of the level with what the weather does to it. */
  update(dt: number, w: WeatherDef | null, def: LightingDef, focus: THREE.Vector3, reach: number, sky: Skyline, sea: number): LightingDef {
    windOf(w, this.wind);
    this.drift.addScaledVector(this.wind, dt);
    const s = this.shared, cover = bounced.uCover.value;
    cover.w = w?.cover ?? 0;
    this.drops.visible = !!w && w.kind !== 'sun' && w.kind !== 'cloud' && w.amount > 0;
    this.splashes.visible = !!w && w.kind === 'rain' && w.amount > 0;
    const now = this.lightOf(dt, w, def);
    if (!w || w.kind === 'sun') {
      cover.w = 0;
      this.dropBolt();
      return now;
    }
    if (w.kind === 'cloud') {
      cover.w = 0;
      this.lightning(dt, w, focus, sky, now);
      return now;
    }
    const c = new THREE.Color(w.kind === 'rain' ? 0 : w.color);
    cover.set(c.r, c.g, c.b, w.cover);
    bounced.uWet.value = Number(w.kind === 'rain');

    this.lightning(dt, w, focus, sky, now);
    s.uTime.value += dt;
    s.uSea.value = sea;
    s.uSize.value = w.size;
    s.uColor.value.set(w.color);
    airLight(now, s.uLit.value);
    s.uRoom.value.set(2 * reach, HIGH, 2 * reach);
    s.uMid.value.set(focus.x, focus.y + HIGH / 2 - 2, focus.z - reach * 0.1);
    const u = this.drops.material.uniforms, v = this.wind.clone();
    v.y = -w.speed * { rain: 17, snow: 1.5, sand: 0.5 }[w.kind];
    if (w.kind === 'sand') v.multiply(new THREE.Vector3(w.speed, 1, w.speed));
    u.uShift.value.addScaledVector(v, dt);
    u.uWay.value.copy(v).normalize();
    u.uLong.value = { rain: 0.55 * Math.sqrt(w.speed), snow: 0.075, sand: 0.05 + 0.02 * Math.hypot(v.x, v.z) }[w.kind];
    u.uWide.value = { rain: 0.018, snow: 0.075, sand: 0.035 }[w.kind];
    u.uSway.value = { rain: 0, snow: 0.3, sand: 0.35 }[w.kind];
    u.uAlpha.value = { rain: 0.38, snow: 0.95, sand: 0.75 }[w.kind];
    this.drops.geometry.instanceCount = Math.round(MOST * w.amount);
    this.splashes.geometry.instanceCount = Math.round(MOST_SPLASHES * w.amount);
    return now;
  }

  /** The light of the level, as the weather lets it through. */
  private lightOf(dt: number, w: WeatherDef | null, def: LightingDef): LightingDef {
    const { air, tint, mist } = this, sand = w?.kind === 'sand', k = this.started ? 1 - Math.exp(-dt * 1.2) : 1;
    this.started = true;
    const to = (key: keyof typeof air, v: number) => (air[key] = Math.abs(air[key] - v) < 0.002 ? v : THREE.MathUtils.lerp(air[key], v, k));
    // colours and the like only change at once where nothing is seen of them
    if (w?.kind === 'sun') tint.lerp(new THREE.Color(w.color), air.shine ? k : 1);
    if (w?.haze) {
      const now = air.haze ? k : 1;
      mist.lerp(new THREE.Color(w.color), now);
      air.high = THREE.MathUtils.lerp(air.high, sand ? 9 : 6, now);
      air.patches = THREE.MathUtils.lerp(air.patches, sand ? 0.75 : 0.35, now);
    }
    if (w?.dim) {
      const spread = w.kind === 'rain' && w.bolts ? 0.15 : SPREAD[w.kind];
      if (air.dim) to('spread', spread);
      else air.spread = spread;
    }
    to('shine', w?.kind === 'sun' ? w.amount : 0);
    to('dim', w?.dim ?? 0);
    to('haze', w?.haze ?? 0);

    const out = { ...def }, day = 1 - nightOf(def);
    if (air.shine) { // bright and clear, with crisp shadows. At night it only clears the air
      const x = air.shine * day;
      out.sun *= 1 + 0.5 * x;
      out.sunColor = blend(out.sunColor, tint, 0.5 * x);
      out.ambient *= 1 + 0.15 * x;
      out.ambientColor = blend(out.ambientColor, new THREE.Color('#b4d2ff'), 0.35 * x);
      out.shadow *= 1 - 0.6 * air.shine;
      out.fog *= 1 - air.shine;
      out.saturation += 0.12 * x;
    }
    if (air.dim) { // clouds or dust before the sun: what is left of its light comes from everywhere, and has less colour. Nights are dark enough already
      const x = this.dim * (0.4 + 0.6 * day);
      out.ambient += x * out.sun * air.spread;
      out.sun *= 1 - x;
      out.sunColor = paler(out.sunColor, 0.8 * x * day);
      out.ambientColor = paler(out.ambientColor, Math.min(1, 1.2 * x) * day);
      out.shadow += (1 - out.shadow) * this.dim;
      out.saturation *= 1 - 0.3 * x;
    }
    if (air.haze) { // dust, or rain and snow in the air, as mist
      const share = air.haze / (air.haze + out.fog);
      out.fogColor = blend(out.fogColor, mist, share);
      out.fogHeight = Math.max(out.fogHeight, air.high);
      out.fogPatches = THREE.MathUtils.lerp(out.fogPatches, air.patches, share);
      out.fog = 1 - (1 - out.fog) * (1 - air.haze);
    }
    return out;
  }
  /** How much of the sunlight is kept away right now, 0–1. */
  get dim(): number {
    return this.air.dim;
  }

  private lightning(dt: number, w: WeatherDef, focus: THREE.Vector3, sky: Skyline, now: LightingDef) {
    this.age += dt;
    if (w.bolts) {
      this.wait = Math.min(this.wait, 100 / w.bolts) - dt;
      this.great -= dt;
      if (this.great <= 0) {
        this.great += GREAT.every;
        this.wait = Math.max(this.wait, GREAT.calm);
        this.strike(focus, sky, true);
      } else if (this.wait <= 0) {
        this.wait = (60 / w.bolts) * (0.4 + 1.2 * Math.random());
        this.strike(focus, sky);
      }
    } else {
      this.great = GREAT.first;
      this.dropBolt();
    }
    const long = FLASH * (this.mighty ? GREAT.long : 1), power = w.boltPower * (this.mighty ? GREAT.bright : 1);
    if (this.age > long || !w.bolts) {
      this.dropBolt();
      return;
    }
    // two or three quick pulses that die away
    const t = this.age / long, k = (1 - t) ** 2 * (0.55 + 0.45 * Math.cos(this.age * 42)) * power;
    const blend = (a: string, x: number) => `#${new THREE.Color(a).lerp(new THREE.Color(w.boltColor), Math.min(1, x)).getHexString()}`;
    now.ambient += 1.6 * k;
    now.sun += 2.2 * k;
    now.ambientColor = blend(now.ambientColor, k * 1.5);
    now.sunColor = blend(now.sunColor, k * 2);
    now.background = blend(now.background, k * 0.25);
    if (this.bolt) {
      this.bolt.visible = this.age < 0.73 * long && k > 0.12 * power;
      this.boltMat.color.set(w.boltColor).multiplyScalar(2 + 10 * k);
    }
  }

  private dropBolt() {
    if (!this.bolt) return;
    this.scene.remove(this.bolt);
    this.bolt.geometry.dispose();
    this.bolt = null;
  }

  /** A crooked line of blocks from the sky to a place in view. */
  private strike(focus: THREE.Vector3, sky: Skyline, great = false) {
    this.dropBolt();
    this.mighty = great;
    const lim = Math.max(1, sky.half - 1), near = (v: number, r: number) => THREE.MathUtils.clamp(v + (Math.random() - 0.5) * 2 * r, -lim, lim);
    const x = near(focus.x, 13), z = near(focus.z - 4, 10), hit = new THREE.Vector3(x, Math.max(sky.at(x, z), this.shared.uSea.value), z);
    const parts: THREE.BufferGeometry[] = [], up = new THREE.Vector3(0, 1, 0);
    const line = (from: THREE.Vector3, climb: number, thick: number, lean: THREE.Vector3) => {
      const p = from.clone();
      for (let y = 0; y < climb; ) {
        const step = 0.7 + Math.random() * 1.1, q = p.clone().add(new THREE.Vector3((Math.random() - 0.5) * 1.6 + lean.x, step, (Math.random() - 0.5) * 1.6 + lean.z));
        const way = q.clone().sub(p), long = way.length();
        parts.push(new THREE.BoxGeometry(thick, long + thick * 0.6, thick)
          .applyQuaternion(new THREE.Quaternion().setFromUnitVectors(up, way.normalize())).translate((p.x + q.x) / 2, (p.y + q.y) / 2, (p.z + q.z) / 2));
        // thin side arms point down again
        if (thick > 0.1 && Math.random() < 0.3) {
          const arm = q.clone(), side = new THREE.Vector3(Math.random() - 0.5, 0, Math.random() - 0.5).normalize();
          for (let i = 0; i < 3; i++) {
            const e = arm.clone().addScaledVector(side, 0.5 + Math.random() * 0.6).add(new THREE.Vector3(0, -0.5 - Math.random() * 0.5, 0)), d = e.clone().sub(arm), l = d.length();
            parts.push(new THREE.BoxGeometry(0.05, l, 0.05).applyQuaternion(new THREE.Quaternion().setFromUnitVectors(up, d.normalize())).translate((arm.x + e.x) / 2, (arm.y + e.y) / 2, (arm.z + e.z) / 2));
            arm.copy(e);
          }
        }
        p.copy(q);
        y += step;
      }
    };
    line(hit, 26, great ? 0.34 : 0.13, new THREE.Vector3((Math.random() - 0.5) * 0.4, 0, -0.35));
    // the powerful one comes down in several branches
    if (great) for (let i = 0; i < 3; i++) line(hit, 26, 0.12, new THREE.Vector3((i - 1) * 0.55 + (Math.random() - 0.5) * 0.3, 0, -0.35 - Math.random() * 0.3));
    this.bolt = new THREE.Mesh(mergeGeometries(parts), this.boltMat);
    this.bolt.frustumCulled = false;
    this.scene.add(this.bolt);
    for (const g of parts) g.dispose();
    this.age = 0;
    this.onStrike(hit, great);
  }
}

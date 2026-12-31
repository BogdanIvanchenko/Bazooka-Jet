import * as THREE from 'three';
import type { LightingDef, WeatherDef } from './leveldata';
import { bounced, sunWay } from './light';
import { pass } from './pass';

/** The sky box and its clouds. */
export interface SkyDef {
  amount: number; // share of the sky that clouds cover, 0–1
  size: number; // of the clouds, metres
  height: number; // above the base line, metres
  thick: number; // metres
  voxel: number; // of the clouds, metres
  speed: number; // 1 = with the wind
  shade: number; // how dark their shadows on the ground are, 0–1
  color: string;
  seed: number;
}
export const SKY: Record<Exclude<keyof SkyDef, 'color'>, [min: number, max: number]> = {
  amount: [0, 1], size: [8, 120], height: [40, 200], thick: [2, 30], voxel: [1, 8], speed: [0, 5], shade: [0, 1], seed: [0, 999],
};
export const defaultSky = (): SkyDef => ({ amount: 0.4, size: 36, height: 60, thick: 9, voxel: 3, speed: 1, shade: 0.35, color: '#ffffff', seed: 1 });

const N = 256; // cells of the pattern, which repeats
const PARTS = [0.6, 0.28, 0.12]; // of large, middle and small bumps

/** 1 for light that comes from the moon: it is blue. */
export function nightOf(def: LightingDef): number {
  const c = new THREE.Color(def.sunColor);
  return 1 - THREE.MathUtils.smoothstep(c.r / Math.max(c.b, 1e-3), 0.5, 0.8);
}

/** How dull the weather makes the sky, 0–1. */
function gloomOf(w: WeatherDef | null): number {
  if (!w || w.kind === 'sun') return 0;
  if (w.kind === 'cloud') return w.amount;
  return (w.kind === 'rain' ? (w.bolts ? 1 : 0.95) : 0.9) * (0.7 + 0.3 * w.amount);
}

// The same noise as CLOUDS in light.ts, in whole numbers, so that shadows lie under their clouds.
function hash(x: number, y: number, part: number, seed: number): number {
  let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(part * 1000 + seed, 144665)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) & 0xffff) / 65535;
}

const HEAD = /* glsl */ `
        varying vec3 vDir;`;
/** A box around everything, drawn where nothing else is: the sky, the sun or moon, stars, and clouds of voxels. */
export class Sky {
  readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly u = {
    uTop: { value: new THREE.Color() }, uRim: { value: new THREE.Color() }, uGlow: { value: new THREE.Color() }, uDown: { value: new THREE.Color() },
    uDisc: { value: new THREE.Color() }, uSunWay: { value: new THREE.Vector3() }, uNight: { value: 0 }, uTime: { value: 0 },
    tCloud: { value: null as THREE.DataTexture | null }, uCell: { value: 1 }, uShift: { value: new THREE.Vector2() }, uLimit: { value: 2 }, uHeight: { value: 60 }, uThick: { value: 3 },
    uCloudLit: { value: new THREE.Color() }, uCloudDark: { value: new THREE.Color() }, uFlash: { value: new THREE.Color(0, 0, 0) }, uFlashWay: { value: new THREE.Vector3(0, 1, 0) },
  };
  /** All of the sky in one square picture, for mirrors: the middle is straight up, the rim the horizon. */
  private readonly all: THREE.ShaderMaterial;
  private made = ''; // what the pattern was made for
  private sorted = new Float32Array(0);
  private period = 8;
  private readonly shift = new THREE.Vector2(); // how far the wind has carried the clouds, metres
  private gloom = -1;
  private more = 0; // clouds that the weather brings, below 0 takes away
  private readonly tint = new THREE.Color(1, 1, 1);
  /** How much it is the time between sun and moon, 0–1. */
  twilight = 0;

  constructor(scene: THREE.Scene) {
    this.mesh = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, uniforms: this.u,
      vertexShader: /* glsl */ `
        varying vec3 vDir;
        void main() {
          vDir = position;
          gl_Position = (projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0)).xyww; // as far away as can be
        }`,
      fragmentShader: /* glsl */ `${HEAD}
        uniform vec3 uTop, uRim, uGlow, uDown, uDisc, uSunWay, uCloudLit, uCloudDark, uFlash, uFlashWay; uniform float uNight, uTime, uCell, uLimit, uHeight, uThick;
        uniform sampler2D tCloud; uniform vec2 uShift;
        float rnd(vec3 p) { return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453); }
        /** The middle of the square of the box that d goes through, n to an edge. */
        vec3 square(vec3 d, float n) {
          vec3 a = abs(d); float m = max(a.x, max(a.y, a.z));
          vec3 q = d / m, on = step(vec3(m), a);
          return mix((floor(q * n * 0.5) + 0.5) / n * 2.0, sign(d), on);
        }
        vec3 skyOf(vec3 d) {
          float up = max(d.y, 0.0);
          vec3 c = mix(uRim, uTop, 1.0 - pow(1.0 - up, 3.0));
          float side = max(dot(normalize(d.xz + 1e-5), normalize(uSunWay.xz + 1e-5)), 0.0);
          c += uGlow * pow(side, 4.0) * exp(-up * 5.0);
          return mix(c, uDown, smoothstep(0.02, 0.5, -d.y));
        }
        /** Voxels at a place in the pattern: how many from the middle down and up. */
        vec2 cloudAt(ivec2 c) {
          float k = (texelFetch(tCloud, c & ${N - 1}, 0).r - uLimit) / max(1.0 - uLimit, 0.15);
          if (k <= 0.0) return vec2(-1.0);
          k = min(1.0, k * 1.6);
          return vec2(floor(sqrt(k) * uThick * 0.35), 1.0 + floor(k * uThick * 0.65));
        }
        vec4 clouds(vec3 d, vec3 sky) {
          float low = uHeight - floor(uThick * 0.35) * uCell, high = uHeight + (1.0 + floor(uThick * 0.65)) * uCell;
          if (uLimit >= 1.0 || d.y < 0.02 || cameraPosition.y > low) return vec4(0.0);
          float t = (low - cameraPosition.y) / d.y, end = (high - cameraPosition.y) / d.y, far = uHeight * 11.0;
          if (t > far) return vec4(0.0);
          vec2 at = (cameraPosition.xz + d.xz * t - uShift) / uCell, cell = floor(at), way = sign(d.xz), per = uCell / max(abs(d.xz), 1e-5);
          vec2 next = t + (way * (cell - at) + max(way, 0.0)) * per;
          vec3 N = vec3(0.0, -1.0, 0.0);
          for (int i = 0; i < 80; i++) {
            float out_ = min(min(next.x, next.y), end), y0 = cameraPosition.y + d.y * t, y1 = cameraPosition.y + d.y * out_;
            vec2 h = cloudAt(ivec2(cell));
            float a = uHeight - h.x * uCell, b = uHeight + h.y * uCell;
            if (h.x >= 0.0 && y1 > a && y0 < b) {
              if (y0 < a) { t += (a - y0) / d.y; N = vec3(0.0, -1.0, 0.0); }
              vec3 P = cameraPosition + d * t;
              float level_ = clamp((floor((P.y - uHeight) / uCell + 0.01) + uThick * 0.35) / uThick, 0.0, 1.0);
              float lit = 0.45 * level_ + 0.4 * max(dot(N, uSunWay), 0.0) + (N.y < 0.0 ? 0.0 : 0.18);
              lit += 0.35 * pow(max(dot(d, uSunWay), 0.0), 6.0) * (1.0 - clamp((h.x + h.y) / (uThick + 1.0), 0.0, 1.0)); // the sun shines through thin ones
              lit += (rnd(vec3(mod(cell, ${N}.0), floor((P.y - uHeight) / uCell + 0.01))) - 0.5) * 0.07;
              vec3 c = mix(uCloudDark, uCloudLit, clamp(lit, 0.0, 1.0));
              float gone = smoothstep(0.35, 1.0, t / far);
              return vec4(mix(c, sky, gone * 0.7), (1.0 - gone * gone) * (1.0 - smoothstep(60.0, 80.0, float(i))));
            }
            if (out_ >= end) break;
            t = out_;
            vec2 step_ = next.x < next.y ? vec2(way.x, 0.0) : vec2(0.0, way.y);
            N = -vec3(step_.x, 0.0, step_.y);
            cell += step_; next += abs(step_) * per;
          }
          return vec4(0.0);
        }
        void main() {
          vec3 d = normalize(vDir), q = square(d, 64.0), c = skyOf(normalize(q));
          c *= 0.985 + 0.03 * rnd(q);
          if (uNight > 0.0 && d.y > 0.0) {
            vec3 s = square(d, 220.0);
            float r = rnd(s + 0.5);
            if (r > 0.9972) c += uNight * smoothstep(0.0, 0.25, d.y) * (0.35 + 0.65 * rnd(s + 3.0)) * (0.75 + 0.25 * sin(uTime * 2.0 + r * 9e4)) * vec3(0.75, 0.85, 1.0);
          }
          // the sun or moon is a square, too
          float front = dot(d, uSunWay);
          if (front > 0.0) {
            vec3 R = normalize(cross(vec3(0.0, 1.0, 0.0), uSunWay)), U = cross(uSunWay, R);
            vec2 p = vec2(dot(d, R), dot(d, U)) / front; float wide = mix(0.055, 0.045, uNight), e = max(abs(p.x), abs(p.y));
            float ring = floor(max(e - wide, 0.0) / 0.018) * 0.018;
            if (e < wide) c = uDisc * mix(1.0, 0.72 + 0.28 * step(0.3, rnd(vec3(floor(p / wide * 3.0), 5.0))), uNight);
            else c += uDisc * (0.09 * exp(-ring * 14.0) + 0.035 * exp(-ring * 3.5)) * mix(1.0, 0.5, uNight);
          }
          vec4 k = clouds(d, c);
          c = mix(c, k.rgb, k.a);
          if (uFlash.r + uFlash.g + uFlash.b > 0.0) {
            // lightning somewhere behind the clouds: they light up around it, some more than others
            vec3 b = normalize(square(d, 40.0)); float near = max(dot(b, uFlashWay), 0.0), lump = 0.8 + 0.4 * rnd(floor(b * 9.0) + 7.0);
            float glow = (0.1 + 0.5 * pow(near, 4.0) + 1.1 * pow(near, 22.0) * lump) * smoothstep(-0.05, 0.12, d.y);
            c += uFlash * glow * (0.35 + 0.65 * k.a) * (0.45 + 1.6 * dot(c, vec3(0.333)));
          }
          gl_FragColor = vec4(c, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    }));
    const own = this.mesh.material.fragmentShader;
    this.all = pass(own.replace(HEAD, 'varying vec2 vUv; uniform vec3 uEyeAt; vec3 vDir;').replaceAll('cameraPosition', 'uEyeAt').replace('void main() {', `void main() {
          vec2 t = vUv * 2.0 - 1.0, on = vec2(t.x + t.y, t.x - t.y) * 0.5;
          vDir = vec3(on.x, 1.0 - abs(on.x) - abs(on.y), on.y);`), { ...this.u, uEyeAt: { value: new THREE.Vector3() } });
    this.mesh.frustumCulled = this.mesh.visible = false;
    this.mesh.renderOrder = 900; // after everything solid, so only what is seen of it is worked out
    scene.add(this.mesh);
  }

  /** The material that draws all of it, as seen from there. */
  whole(camera: THREE.Camera): THREE.ShaderMaterial {
    this.all.uniforms.uEyeAt.value.setFromMatrixPosition(camera.matrixWorld);
    return this.all;
  }

  /** Makes the pattern of the clouds. */
  private make(def: SkyDef) {
    const key = [def.size, def.voxel, def.seed].join();
    if (key === this.made) return;
    this.made = key;
    const P = (this.period = Math.max(2, Math.round((N * def.voxel) / def.size))), data = new Float32Array(N * N);
    PARTS.forEach((share, part) => {
      const n = P * 2 ** part, corner = new Float32Array(n * n);
      for (let i = 0; i < corner.length; i++) corner[i] = hash(i % n, Math.floor(i / n), part, def.seed);
      for (let z = 0; z < N; z++)
        for (let x = 0; x < N; x++) {
          const px = ((x + 0.5) / N) * n, pz = ((z + 0.5) / N) * n, ix = Math.floor(px), iz = Math.floor(pz), smooth = (f: number) => f * f * (3 - 2 * f);
          const fx = smooth(px - ix), fz = smooth(pz - iz), jx = (ix + 1) % n, jz = (iz + 1) % n;
          data[x + N * z] += share * THREE.MathUtils.lerp(THREE.MathUtils.lerp(corner[ix + n * iz], corner[jx + n * iz], fx), THREE.MathUtils.lerp(corner[ix + n * jz], corner[jx + n * jz], fx), fz);
        }
    });
    this.sorted = data.slice().sort();
    this.u.tCloud.value?.dispose();
    const t = (this.u.tCloud.value = new THREE.DataTexture(data, N, N, THREE.RedFormat, THREE.FloatType));
    t.needsUpdate = true;
  }

  /**
   * Call every frame, once the camera is in its place. `light` is what the weather made of `def`, the light of the level.
   * `kept` is how much of the sunlight the weather keeps away: under thick clouds they throw no shadows of their own. `flash` is lightning.
   * Returns it with the colour that distant things fade into, which is that of the sky behind them.
   */
  update(dt: number, camera: THREE.Camera, def: SkyDef | null, w: WeatherDef | null, wind: THREE.Vector3, light: LightingDef, kept: number, flash: { way: THREE.Vector3; light: THREE.Color }): LightingDef {
    const { u } = this, { lerp, smoothstep, clamp } = THREE.MathUtils;
    this.mesh.visible = !!def;
    u.uFlash.value.copy(flash.light);
    u.uFlashWay.value.copy(flash.way);
    bounced.uCloudB.value.z = 0;
    if (!def) {
      this.gloom = -1;
      return light;
    }
    // other weather draws in slowly
    const k = this.gloom < 0 ? 1 : 1 - Math.exp(-dt * 1.2), wants = gloomOf(w), own = new THREE.Color(1, 1, 1);
    if (w?.kind === 'sand') own.set(w.color).multiplyScalar(1.3);
    else if (w?.kind === 'rain') w.bolts ? own.setRGB(0.24, 0.27, 0.34) : own.setRGB(0.42, 0.47, 0.54);
    else if (w?.kind === 'snow') own.setRGB(0.82, 0.86, 0.92);
    else if (w?.kind === 'cloud') own.setRGB(0.7, 0.75, 0.82);
    this.gloom = lerp(Math.max(0, this.gloom), wants, k);
    this.more = lerp(this.more, w?.kind === 'sun' ? -0.6 * w.amount : wants * (w?.kind === 'cloud' ? 1 : 0.75), k);
    this.tint.lerp(own, k);

    const night = nightOf(light), amb = new THREE.Color(light.ambientColor).multiplyScalar(light.ambient), sun = new THREE.Color(light.sunColor).multiplyScalar(light.sun);
    // little sun for so much light means that it is overcast anyway, unless the sun has just set
    const dull = Math.max(this.gloom, (1 - night) * 0.8 * (1 - this.twilight) * (1 - smoothstep(light.sun / Math.max(light.ambient, 0.01), 0.25, 0.6)));
    const low = 1 - smoothstep(light.sunHeight, 14, 45), dim = lerp(1, 0.2, night);
    const grey = (amb.r + amb.g + amb.b) / 3, mist = new THREE.Color(grey, grey, grey).lerp(amb, 0.4).multiply(this.gloom > 0.01 ? this.tint : new THREE.Color(1, 1, 1)).multiplyScalar(dim);
    u.uTop.value.setRGB(amb.r * 0.24, amb.g * 0.46, amb.b * 0.95).multiplyScalar(dim * 0.95).lerp(mist.clone().multiplyScalar(0.62), dull);
    u.uRim.value.copy(amb).multiplyScalar(0.95 * dim).lerp(sun.clone().multiplyScalar(0.5), (0.12 + 0.3 * low) * (1 - night)).lerp(mist, dull);
    for (const c of [u.uTop.value, u.uRim.value]) c.setRGB(clamp(c.r, 0, 1), clamp(c.g, 0, 1), clamp(c.b, 0, 1));
    u.uGlow.value.copy(sun).multiplyScalar(0.45 * low * (1 - night) * (1 - dull));
    u.uDown.value.set(light.background);
    u.uDisc.value.copy(sun).multiplyScalar(lerp(5, 1.1, night) * (1 - smoothstep(dull, 0.25, 0.75)));
    sunWay(light, u.uSunWay.value).negate();
    u.uNight.value = night * (1 - dull);
    u.uTime.value = (u.uTime.value + dt) % 3600;

    this.make(def);
    const span = N * def.voxel;
    this.shift.x = (this.shift.x + wind.x * def.speed * dt) % span;
    this.shift.y = (this.shift.y + wind.z * def.speed * dt) % span;
    const amount = def.amount && clamp(this.more > 0 ? 1 - (1 - def.amount) * (1 - this.more) : def.amount * (1 + this.more), 0, 1);
    u.uLimit.value = amount ? (this.sorted[Math.min(N * N - 1, Math.floor((1 - amount) * N * N))] ?? 2) : 2;
    u.uCell.value = def.voxel;
    u.uHeight.value = def.height;
    u.uThick.value = Math.max(1, Math.round(def.thick / def.voxel));
    u.uShift.value.copy(this.shift);
    const paint = new THREE.Color(def.color).multiply(new THREE.Color(1, 1, 1).lerp(this.tint, this.gloom));
    u.uCloudLit.value.copy(amb).multiplyScalar(0.6 * dim).add(sun.clone().multiplyScalar(0.8 * lerp(1, 0.18, night) * (1 - 0.7 * dull))).multiply(paint);
    u.uCloudDark.value.copy(amb).multiplyScalar(0.68 * dim * (1 - 0.35 * this.gloom)).multiply(paint);
    bounced.uCloudA.value.set(this.shift.x, this.shift.y, this.period / span, this.period);
    bounced.uCloudB.value.set(u.uLimit.value, def.height, amount ? def.shade * (1 - kept) : 0, def.seed);

    // the same as skyOf in the shader, for the middle of the view
    const down = -camera.getWorldDirection(new THREE.Vector3()).y;
    return { ...light, background: `#${u.uRim.value.clone().lerp(u.uDown.value, smoothstep(down, 0.15, 0.6)).getHexString()}` };
  }
}

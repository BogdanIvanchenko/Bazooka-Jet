import * as THREE from 'three';

/**
 * The light of an explosion that runs out over everything around it: a bright, soft front that
 * lights the ground, trees and walls it reaches, and the seams between the ground's voxels like the
 * streets of a city at night. What it has passed fades away. It is part of the light in the
 * shaders (light.ts), so it costs hardly anything, and nothing at all while there is none.
 */
const MOST = 4; // at once
/** `reach` in radii of the blast; `quick`: how fast the front runs, per second, and slows down; `life` in seconds. */
const WAVE = { reach: 6.5, quick: 2.6, life: 2.2, colour: [1, 0.56, 0.22], power: 1 };

// typed arrays are shared by all materials
const data = new Float32Array(MOST * 8), count = new Float32Array(1);
Object.assign(THREE.ShaderLib.lambert.uniforms, { uWave: { value: data }, uWaveN: { value: count } });

/** `waveLight` is the light at P that falls on a surface, `waveSeams` what shines by itself in the seams of a grid of `cell` metres. */
export const WAVES = /* glsl */ `
uniform vec4 uWave[${MOST * 2}]; // middle + how far the front is; how far it gets, strength, height of a roof over it: what lies on top of that stays dark
uniform float uWaveN[1];
/** Brightness at P: x of the front, y of what glows on behind it. */
vec2 waveAt(vec3 P, vec3 N) {
  vec2 sum = vec2(0.0);
  for (int i = 0; i < int(uWaveN[0]); i++) {
    vec4 a = uWave[i * 2], b = uWave[i * 2 + 1];
    if (N.y > 0.5 && P.y > b.z) continue;
    vec3 v = P - a.xyz;
    float d = length(v), past = a.w - d;
    if (d > b.x || past < -1.6) continue;
    float out_ = 1.0 - d / b.x, on = smoothstep(-1.6, 0.4, past) * out_ * b.y;
    sum += on * vec2(exp(-max(past, 0.0) * 0.6), exp(-max(past, 0.0) * 0.13));
  }
  return sum;
}
vec3 waveLight(vec2 w, vec3 own) {
  vec3 c = vec3(${WAVE.colour.map((v) => v.toFixed(2)).join(', ')});
  // dark ground shows it too
  return c * (own + 0.07) * (w.x * 3.6 + w.y * 1.1);
}
float waveHash(vec3 p) { return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453); }
vec3 waveSeams(vec2 w, vec3 P, vec3 N, float cell) {
  vec3 n = abs(N);
  vec2 p = (n.y > 0.5 ? P.xz : n.x > 0.5 ? P.zy : P.xy) / cell;
  vec2 line = floor(p + 0.5), away = abs(p - line), px = max(fwidth(p), vec2(1e-4)), wide = max(vec2(0.07), px * 0.75);
  vec2 lit = (1.0 - smoothstep(wide * 0.4, wide + px * 0.5, away)) * min(vec2(1.0), 0.07 / px);
  // not all of them: some stretches are bright, some dark
  vec2 part = floor(p.yx / 6.0);
  float side = n.y > 0.5 ? 0.0 : 5.0;
  vec2 much = vec2(waveHash(vec3(line.x, part.x, side + 1.0)), waveHash(vec3(line.y, part.y, side + 2.0)));
  much = smoothstep(0.55, 1.0, much);
  return mix(vec3(1.0, 0.55, 0.2), vec3(1.0, 0.86, 0.6), min(1.0, w.x)) * max(lit.x * much.x, lit.y * much.y) * (w.x * 3.0 + w.y * 1.5);
}`;

interface Wave { at: THREE.Vector3; reach: number; top: number; age: number }

export class Shockwaves {
  private list: Wave[] = [];

  /** `radius` is that of the blast. The ground above `top`, the roof over it, stays dark. */
  fire(at: THREE.Vector3, radius: number, top = Infinity) {
    if (this.list.length >= MOST) this.list.shift();
    this.list.push({ at: at.clone(), reach: radius * WAVE.reach, top: Math.min(top, 1e6), age: 0 });
    this.write();
  }

  update(dt: number) {
    if (!this.list.length) return;
    for (const w of this.list) w.age += dt;
    this.list = this.list.filter((w) => w.age < WAVE.life);
    this.write();
  }

  clear() {
    this.list = [];
    this.write();
  }

  private write() {
    count[0] = this.list.length;
    this.list.forEach((w, i) => {
      const t = w.age, front = w.reach * 1.12 * (1 - Math.exp(-WAVE.quick * t)), left = 1 - t / WAVE.life;
      data.set([w.at.x, w.at.y, w.at.z, front, w.reach, WAVE.power * left ** 1.4, w.top, 0], i * 8);
    });
  }
}

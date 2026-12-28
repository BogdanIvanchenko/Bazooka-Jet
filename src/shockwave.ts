import * as THREE from 'three';
import { CONFIG, onConfig } from './config';

/**
 * The light of an explosion that runs out over everything around it: a bright, soft front that
 * lights the ground, trees and walls it reaches. What it has passed fades away. It is part of the
 * light in the shaders (light.ts), so it costs hardly anything, and nothing at all while there is none.
 */
const MOST = 4; // at once
/** How fast the front runs, per second, and slows down, at a speed of 100 %. The rest is set in the configurator (config.ts). */
export const QUICK = 2.6;

// typed arrays are shared by all materials
const data = new Float32Array(MOST * 8), count = new Float32Array(1), look = new Float32Array(8);
Object.assign(THREE.ShaderLib.lambert.uniforms, { uWave: { value: data }, uWaveN: { value: count }, uWaveK: { value: look } });
onConfig(() => {
  const w = CONFIG.effects.wave, c = new THREE.Color(w.color);
  look.set([c.r, c.g, c.b, w.glow / 100, w.soft]);
});

/** `waveLight` is the light at P that falls on a surface. */
export const WAVES = /* glsl */ `
uniform vec4 uWave[${MOST * 2}]; // middle + how far the front is; how far it gets, strength, height of a roof over it: what lies on top of that stays dark
uniform float uWaveN[1];
uniform vec4 uWaveK[2]; // colour, afterglow; width of the soft edge
/** Brightness at P: x of the front, y of what glows on behind it. */
vec2 waveAt(vec3 P, vec3 N) {
  vec2 sum = vec2(0.0);
  for (int i = 0; i < int(uWaveN[0]); i++) {
    vec4 a = uWave[i * 2], b = uWave[i * 2 + 1];
    if (N.y > 0.5 && P.y > b.z) continue;
    vec3 v = P - a.xyz;
    float d = length(v), past = a.w - d;
    if (d > b.x || past < -0.8 * uWaveK[1].x) continue;
    float out_ = 1.0 - d / b.x, on = smoothstep(-0.8 * uWaveK[1].x, 0.2 * uWaveK[1].x, past) * out_ * b.y;
    sum += on * vec2(exp(-max(past, 0.0) * 0.6), exp(-max(past, 0.0) * 0.13));
  }
  return sum;
}
vec3 waveLight(vec2 w, vec3 own) {
  // dark ground shows it too
  return uWaveK[0].rgb * (own + 0.07) * (w.x * 3.6 + w.y * 1.1 * uWaveK[0].a);
}`;

interface Wave { at: THREE.Vector3; reach: number; top: number; age: number }

export class Shockwaves {
  private list: Wave[] = [];

  /** `radius` is that of the blast. The ground above `top`, the roof over it, stays dark. */
  fire(at: THREE.Vector3, radius: number, top = Infinity) {
    if (!CONFIG.effects.wave.power) return;
    if (this.list.length >= MOST) this.list.shift();
    this.list.push({ at: at.clone(), reach: radius * CONFIG.effects.wave.reach, top: Math.min(top, 1e6), age: 0 });
    this.write();
  }

  /** Seconds until the wave of a blast is `d` metres away. */
  static arrival(d: number, radius: number): number {
    const { power, reach, speed } = CONFIG.effects.wave, share = d / (radius * reach * 1.12);
    return power && share < 0.95 ? Math.min(1, (-Math.log(1 - share) * 100) / (QUICK * speed)) : d / 30;
  }

  update(dt: number) {
    if (!this.list.length) return;
    for (const w of this.list) w.age += dt;
    this.list = this.list.filter((w) => w.age < CONFIG.effects.wave.life);
    this.write();
  }

  clear() {
    this.list = [];
    this.write();
  }

  private write() {
    const { power, speed, life } = CONFIG.effects.wave;
    count[0] = this.list.length;
    this.list.forEach((w, i) => {
      const t = w.age, front = w.reach * 1.12 * (1 - Math.exp((-QUICK * speed * t) / 100)), left = Math.max(0, 1 - t / life);
      data.set([w.at.x, w.at.y, w.at.z, front, w.reach, (power / 100) * left ** 1.4, w.top, 0], i * 8);
    });
  }
}

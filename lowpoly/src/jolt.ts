import * as THREE from 'three';
import { CONFIG } from './config';
import { QUICK } from './shockwave';

/**
 * What explosions do to plants: as the wave reaches them, grass and trees bend away from it, swing back and calm down. It is worked out
 * in the shaders of grass.ts and tree.ts, so any number of plants can take part, and costs nothing while there is no explosion.
 */
const MOST = 4; // at once
const LOOSE = 9; // metres per second that loose leaves are blown away with, right next to it
interface Jolt { at: THREE.Vector3; radius: number; age: number }
let list: Jolt[] = [];

/** For the shaders: x, y, z of each explosion and its age; how far its light gets, which plants wait for. Then: how strong, reach, how quick that light is, seconds until all is calm. */
export const JOLTS = {
  uJolt: { value: Array.from({ length: MOST }, () => new THREE.Vector4()) }, uJoltFar: { value: new Float32Array(MOST) }, uJoltN: { value: 0 }, uJoltK: { value: new THREE.Vector4(1, 1, 1, 1) },
};
const strength = (d: number) => (CONFIG.effects.plants.power / 100) * Math.max(0, 1 - d / CONFIG.effects.plants.reach);

export const JOLT = /* glsl */ `
uniform vec4 uJolt[${MOST}], uJoltK; uniform float uJoltFar[${MOST}], uJoltN;
/** Which way and how far explosions bend something at P that swings \`pace\` times a second; 1 is a lot. */
vec3 jolts(vec3 P, float pace) {
  vec3 sum = vec3(0.0);
  for (int i = 0; i < int(uJoltN); i++) {
    vec3 way = P - uJolt[i].xyz;
    float d = length(way);
    if (d >= uJoltK.y) continue;
    float t = uJolt[i].w - (uJoltFar[i] > 0.0 ? min(1.0, -log(max(0.05, 1.0 - d / uJoltFar[i])) / uJoltK.z) : d / 30.0);
    if (t <= 0.0 || t >= uJoltK.w) continue;
    float on = smoothstep(0.0, 0.09, t) * exp(-3.2 * t / uJoltK.w) * (1.0 - smoothstep(0.7, 1.0, t / uJoltK.w)) * cos(6.2832 * pace * max(0.0, t - 0.12));
    sum += way / max(d, 1.2) * uJoltK.x * (1.0 - d / uJoltK.y) * on;
  }
  return sum;
}
`;

/** An explosion. The wave gets to plants when it gets to characters, see `Shockwaves.arrival`. */
export function jolt(at: THREE.Vector3, radius: number) {
  if (!CONFIG.effects.plants.power) return;
  if (list.length >= MOST) list.shift();
  list.push({ at: at.clone(), radius, age: 0 });
  write();
}
export function updateJolts(dt: number) {
  if (!list.length) return;
  for (const j of list) j.age += dt;
  list = list.filter((j) => j.age < CONFIG.effects.plants.time + 1.2);
  write();
}
export function clearJolts() {
  list = [];
  write();
}
function write() {
  const { plants: p, wave: w } = CONFIG.effects;
  JOLTS.uJoltN.value = list.length;
  JOLTS.uJoltK.value.set(p.power / 100, p.reach, (QUICK * w.speed) / 100, p.time);
  list.forEach((j, i) => {
    JOLTS.uJolt.value[i].set(j.at.x, j.at.y, j.at.z, j.age);
    JOLTS.uJoltFar.value[i] = w.power ? j.radius * w.reach * 1.12 : 0;
  });
}

/** The wind of explosions at a place, for loose leaves, metres per second. False if there is none. */
export function blowAt(x: number, y: number, z: number, out: THREE.Vector3): boolean {
  out.set(0, 0, 0);
  for (const j of list) {
    const dx = x - j.at.x, dy = y - j.at.y, dz = z - j.at.z, d = Math.hypot(dx, dy, dz), t = j.age - d / 30, k = t > 0 ? strength(d) * LOOSE * Math.exp(-4 * t) : 0;
    if (k < 0.05) continue;
    const by = k / Math.max(d, 0.5);
    out.x += dx * by;
    out.y += (dy + 0.4 * d) * by;
    out.z += dz * by;
  }
  return out.lengthSq() > 0.01;
}
/** How many leaves an explosion shakes off a tree that is `d` metres away. */
export const shaken = (d: number) => Math.round((strength(d) * 60 * CONFIG.effects.plants.leaves) / 100);

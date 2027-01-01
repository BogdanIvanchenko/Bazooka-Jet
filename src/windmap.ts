import * as THREE from 'three';
import { hash3 } from './voxel';

/**
 * A map like one of temperatures: soft hot and cold spots, which repeat without a seam. Where it is hot, the wind of the grass turns
 * one way, where it is cold the other. The shader lays two pieces of it over each other that drift apart, so that
 * the spots wander, grow, melt into each other and never come back the same.
 */
const N = 64;
const WAVES = 3.5; // across the map, at most
export const SPOTS = 5; // spots next to each other on one map, about

function field(seed: number): Float32Array {
  const out = new Float32Array(N * N), top = Math.floor(WAVES);
  for (let u = 0; u <= top; u++) for (let v = -top; v <= top; v++) {
    const f = Math.hypot(u, v);
    if (f < 1.3 || f > WAVES || (!u && v < 0)) continue;
    const phase = hash3(u, v + 8, 1, seed) * 2 * Math.PI, high = 0.5 + hash3(u, v + 8, 2, seed);
    for (let z = 0; z < N; z++) for (let x = 0; x < N; x++) out[z * N + x] += high * Math.cos((2 * Math.PI * (u * x + v * z)) / N + phase);
  }
  // so that two of them together are mostly between -1 and 1
  const most = Math.sqrt(out.reduce((a, b) => a + b * b, 0) / out.length);
  return out.map((v) => (v / most) * 0.4);
}

/** Two maps in each half: one for where the wind turns, one for where it is strong. */
function draw(): THREE.DataTexture {
  const maps = [11, 23, 37, 51].map(field), data = new Uint16Array(N * N * 4);
  for (let i = 0; i < N * N; i++) for (let c = 0; c < 4; c++) data[i * 4 + c] = THREE.DataUtils.toHalfFloat(maps[c][i]);
  const t = new THREE.DataTexture(data, N, N, THREE.RGBAFormat, THREE.HalfFloatType);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = t.minFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

/** uHeatAir: how far the maps have drifted, and how far the hottest spots turn the wind, radians. */
export const HEAT = { uHeat: { value: draw() }, uHeatAir: { value: new THREE.Vector2(0, 1) } };

export const HEATMAP = /* glsl */ `
uniform highp sampler2D uHeat; uniform vec2 uHeatAir;
/** How hot it is at a place, for the direction and for the strength of the wind. \`scale\`: maps per metre, \`pace\`: how fast they change. */
vec2 heatAt(vec2 at, float scale, float pace) {
  float t = uHeatAir.x * pace;
  vec2 p = at * scale;
  return textureLod(uHeat, p + t * vec2(0.021, 0.013), 0.0).xy + textureLod(uHeat, mat2(0.66, 0.56, -0.56, 0.66) * p + t * vec2(-0.017, 0.024), 0.0).zw;
}
`;

/** Call every frame with the speed of the wind: a storm changes faster, but hardly turns. */
export function updateHeat(dt: number, speed: number) {
  const u = HEAT.uHeatAir.value;
  u.x += dt * (0.8 + 0.12 * speed);
  u.y = 0.5 + 2.2 / (1 + (speed / 5) ** 2);
}

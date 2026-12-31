import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { GlowPanel } from './glow';
import { LAMP_MAP, LampMap, lampUniforms } from './lampmap';
import { taps } from './quality';
import { WAVES } from './shockwave';
import type { LightingDef, SoftBoxDef } from './leveldata';

/**
 * Sun, sky and soft boxes. A soft box is a glowing box that lights what its front faces, as an
 * area light: the bigger it is, the softer its light and shadows. The shaders below replace
 * three.js's spot lights (used here only to draw the shadow maps) and its shadow filter, in all
 * Lambert materials. A lantern is a soft box that shines all round, like a ball; it sways and
 * flickers. Point lights without brightness draw its shadow map. Only the nearest lights cast
 * shadows; all others light what they reach without them, see lampmap.ts.
 */

/** Most soft boxes that cast shadows at once: those nearest to the view. */
export const SHADOW_BOXES = 6;
/** Pool sizes. Changing the size recompiles the shaders, so it goes in steps. */
const POOL = [0, 1, 2, 4, SHADOW_BOXES];
/** The same for lanterns. Their shadow maps look six ways, so there are fewer. */
export const SHADOW_LANTERNS = 4;
const LANTERN_POOL = [0, 1, 2, SHADOW_LANTERNS];
const LANTERN_MAP = 512; // one of the six sides, texels
const CASTING = SHADOW_BOXES + SHADOW_LANTERNS; // lights with shadows, at most
const LANTERN_LIGHT = 36; // of brightness 1
const BOX_MAP = 1024; // shadow map of a soft box, texels
/** All of these lie side by side in one texture, as a material may only use 16. */
export const BOX_SHEET = { across: 3, down: SHADOW_BOXES / 3, size: BOX_MAP };
const HALF_ANGLE = 65; // of the light cone, degrees
const NEAR = 0.15;
const SUN_NEAR = 1, SUN_FAR = 230; // the highest ground stands between
/** The sun's map reaches further than its shadows, so that it can stay where it is while the player walks (see stillshadow.ts). */
const SUN_MORE = 1.125, SUN_MAP = 2048 * SUN_MORE;
const UP = new THREE.Vector3(0, 1, 0);
/** Light from below, compared with the light from above. */
const GROUND_SHARE = new THREE.Color(0x3a3430);
{
  const sky = new THREE.Color(0xb8cce8);
  GROUND_SHARE.setRGB(GROUND_SHARE.r / sky.r, GROUND_SHARE.g / sky.g, GROUND_SHARE.b / sky.b);
}

/** A soft box in the world; (x, y, z) is the middle of the box. */
export interface PlacedBox extends SoftBoxDef {
  id: number;
  y: number;
  /** Width of its beam in degrees, for flashlights; else it is wide. */
  beam?: number;
  /** One of many small ones, which never cast shadows. */
  plain?: true;
}
/** How the shaders get the edge of a beam: less than half, which tells it from the marks of other lights. */
const beamEdge = (b: PlacedBox) => (b.beam ? Math.cos(THREE.MathUtils.degToRad(b.beam / 2)) * 0.49 : 0);

const LANTERN_TALL = 1.35;

/** Height of the box itself, metres. */
export const boxDepth = (b: { w: number; d: number; lantern?: true }) => b.lantern ? b.w * LANTERN_TALL : THREE.MathUtils.clamp(Math.min(b.w, b.d) * 0.4, 0.12, 0.6);

/** Turned by `turn` degrees around Y after leaning `tilt` degrees from straight down towards -Z. */
export function boxRotation(b: { turn: number; tilt: number }, out = new THREE.Euler()): THREE.Euler {
  return out.set(THREE.MathUtils.degToRad(b.tilt), THREE.MathUtils.degToRad(b.turn), 0, 'YXZ');
}

const unit = new THREE.BoxGeometry(1, 1, 1);

/** Dark frame of a lantern of 1 m: posts, a floor, and a roof in two steps. */
const lanternFrame = mergeGeometries([
  ...[[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, z]) => new THREE.BoxGeometry(0.12, 1.1, 0.12).translate(x * 0.41, -0.06, z * 0.41)),
  new THREE.BoxGeometry(1, 0.1, 1).translate(0, -0.625, 0),
  new THREE.BoxGeometry(1, 0.1, 1).translate(0, 0.47, 0),
  new THREE.BoxGeometry(0.6, 0.155, 0.6).translate(0, 0.5975, 0),
]);

/** The visible box: glowing sides, and a brighter front. A lantern has glass and a frame instead. */
export function makeBoxBody(lantern = false): THREE.Group {
  const g = new THREE.Group();
  for (let i = 0; i < 2; i++) g.add(new THREE.Mesh(lantern && i ? lanternFrame : unit, new THREE.MeshBasicMaterial()));
  return g;
}

let time = 0; // seconds, for lanterns

/** How far a lantern is from its place now, how it leans, and how bright it is (1 = full). */
function lanternNow(b: PlacedBox | (SoftBoxDef & { id: number })) {
  const s = b.sway ?? 0, p = b.id * 2.4, w = (speed: number, k: number) => Math.sin(time * speed + p * k);
  const n = 0.5 + 0.22 * w(7.3, 1) + 0.16 * w(12.1, 1.7) + 0.12 * w(2.9, 2.3); // 0–1
  return {
    x: s * (0.22 * w(0.83, 1) + 0.1 * w(1.37, 1.9)),
    y: s * (0.12 * w(1.07, 1.3) + 0.05 * w(1.9, 2.1)),
    z: s * (0.22 * w(0.71, 2.7) + 0.1 * w(1.51, 0.6)),
    leanX: s * 0.14 * w(1.13, 1.5),
    leanZ: s * 0.14 * w(0.97, 0.8),
    bright: 1 - (b.flicker ?? 0) * 0.7 * n,
  };
}

/** Moves the body of a lantern; (x, y, z) is where it hangs. */
export function swingBody(g: THREE.Object3D, b: SoftBoxDef & { id: number }, x: number, y: number, z: number) {
  const now = lanternNow(b);
  g.position.set(x + now.x, y + now.y, z + now.z);
  g.rotation.set(now.leanX, THREE.MathUtils.degToRad(b.turn), now.leanZ, 'YXZ');
  (g.children[0] as THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>).material.color.set(b.color).multiplyScalar(3.2 * Math.min(2, Math.sqrt(b.power)) * now.bright);
}
export function shapeBoxBody(g: THREE.Object3D, b: SoftBoxDef) {
  const [shell, front] = g.children as THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>[];
  const h = boxDepth(b), glow = Math.min(2, Math.sqrt(b.power));
  if (b.lantern) {
    shell.scale.set(b.w * 0.84, b.w * 1.1, b.w * 0.84);
    shell.position.y = -b.w * 0.06;
    shell.material.color.set(b.color).multiplyScalar(3.2 * glow);
    front.scale.setScalar(b.w);
    front.material.color.set(b.color).multiplyScalar(0.1);
    return;
  }
  g.rotation.copy(boxRotation(b));
  shell.scale.set(b.w, h, b.d);
  shell.material.color.set(b.color).multiplyScalar(2.2 * glow);
  front.scale.set(b.w * 0.92, 0.04, b.d * 0.92);
  front.position.y = -h / 2;
  front.material.color.set(b.color).multiplyScalar(5 * glow);
}

// ---------- shaders ----------

// Typed arrays are shared, not copied, when three.js clones the uniforms for each material.
const STRIDE = 4;
const box = new Float32Array(CASTING * STRIDE * 4);
const sunData = new Float32Array(20);
Object.assign(THREE.ShaderLib.lambert.uniforms, { uBox: { value: box }, uTaps: { value: taps }, uSun: { value: sunData } });

/** Bounced light, made by bounce.ts from the frame before. Off when uBounceK is 0. */
export const bounced = {
  uBounce: { value: null as THREE.Texture | null }, uBounceView: { value: new THREE.Matrix4() },
  uBouncePx: { value: new THREE.Vector2() }, uBounceK: { value: 0 },
  // from skyline.ts and weather.ts: height of the topmost surfaces, and what lies on them
  uSky: { value: null as THREE.Texture | null }, uSkyK: { value: new THREE.Vector2() }, uCover: { value: new THREE.Vector4() }, uWet: { value: 0 },
  // from sky.ts, for the shadows of the clouds: how far they moved + bumps per metre + when the pattern repeats; from where on it is a cloud + height + how dark + seed
  uCloudA: { value: new THREE.Vector4() }, uCloudB: { value: new THREE.Vector4() },
  // from stillshadow.ts: the shadow maps of the soft boxes
  uBoxMaps: { value: null as THREE.Texture | null },
  ...lampUniforms,
};
/** What no Lambert material can do without. A texture isn't shared like the arrays above: those with an onBeforeCompile of their own add these, or all of `bounced`. */
export const needed = { uBoxMaps: bounced.uBoxMaps, ...lampUniforms };
THREE.MeshLambertMaterial.prototype.onBeforeCompile = (s) => void Object.assign(s.uniforms, bounced);

const T = Math.tan(THREE.MathUtils.degToRad(HALF_ANGLE)).toFixed(5);
THREE.ShaderChunk.shadowmap_pars_fragment += /* glsl */ `
#ifdef LAMBERT
${WAVES}
${LAMP_MAP}
uniform vec4 uBox[${CASTING * STRIDE}]; // position + reach, light + size for shadows, half width + shadow strength, half length
// a flashlight has the edge of its beam at the end, the side of a glowing wall -1 and no shadow; a lantern has instead: where its shadow map was drawn + shadow strength, radius + 0 + 0 + 1
uniform float uTaps[4]; // see quality.ts
uniform vec4 uSun[5]; // position + half width of the map, right + softness, up + how bright the level is, direction, middle of the shadows on the map + how far they reach

uniform sampler2D uBounce; uniform mat4 uBounceView; uniform vec2 uBouncePx; uniform float uBounceK;
float bounceExtra = 0.0; // how much of the bounced light is more than natural
vec3 bouncedLight(vec3 P) {
  vec4 q = uBounceView * vec4(P, 1.0);
  if (q.w <= 0.0) return vec3(0.0);
  vec2 uv = q.xy / q.w * 0.5 + 0.5, off = max(abs(uv - 0.5) - 0.5, 0.0);
  float near = 1.0 - smoothstep(0.0, 0.15, max(off.x, off.y));
  if (near <= 0.0) return vec3(0.0);
  vec2 p = clamp(uv, 0.0, 1.0) / uBouncePx - 0.5, b = floor(p), f = p - b;
  vec3 sum = vec3(0.0);
  float w = 0.0;
  for (int i = 0; i < 4; i++) {
    vec2 o = vec2(i & 1, i >> 1), m = mix(1.0 - f, f, o);
    vec4 c = textureLod(uBounce, (b + o + 0.5) * uBouncePx, 0.0);
    float k = (m.x * m.y + 1e-3) / (1e-3 + abs(c.a - q.w) / q.w);
    sum += c.rgb * k; w += k;
  }
  return sum / w * near;
}

/** Snow or sand that lies on things under the open sky, or how they darken in the rain. In patches of small squares. */
uniform sampler2D uSky; uniform vec2 uSkyK; uniform vec4 uCover; uniform float uWet;
float coverHash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
vec3 covered(vec3 own, vec3 P, vec3 N) {
  #ifdef NO_COVER
    return own;
  #endif
  if (uCover.w <= 0.0 || N.y < 0.5) return own;
  ivec2 i = ivec2(floor((P.xz - N.xz * 0.1 + uSkyK.x) * 4.0));
  float top = i.x < 0 || i.y < 0 || i.x >= int(uSkyK.y) || i.y >= int(uSkyK.y) ? 0.0 : texelFetch(uSky, i, 0).r;
  if (abs(P.y - top) > 0.3) return own;
  vec2 k = floor(P.xz * 8.0 + 0.001), q = k * 0.09, b = floor(q), f = q - b;
  f = f * f * (3.0 - 2.0 * f);
  float n = mix(mix(coverHash(b), coverHash(b + vec2(1.0, 0.0)), f.x), mix(coverHash(b + vec2(0.0, 1.0)), coverHash(b + 1.0), f.x), f.y);
  n = n * 0.6 + coverHash(k) * 0.4;
  float on = smoothstep(n - 0.12, n + 0.12, uCover.w * 1.3 - 0.12);
  return uWet > 0.5 ? own * (1.0 - 0.55 * on) : mix(own, uCover.rgb * (0.8 + 0.15 * coverHash(k + 7.0)), on * 0.95);
}

uniform vec4 uCloudA, uCloudB;
float cloudHash(ivec2 c, int part) {
  uint h = uint(c.x) * 374761393u + uint(c.y) * 668265263u + uint(part * 1000 + int(uCloudB.w)) * 144665u;
  h = (h ^ (h >> 13)) * 1274126177u;
  return float((h ^ (h >> 16)) & 65535u) / 65535.0;
}
/** How much of the sun's light the clouds let through to P. The same noise as in sky.ts. */
float cloudShade(vec3 P) {
  if (uCloudB.z <= 0.0) return 1.0;
  vec3 D = uSun[3].xyz;
  vec2 p = (P.xz - D.xz / min(D.y, -0.1) * (P.y - uCloudB.y) - uCloudA.xy) * uCloudA.z;
  float sum = 0.0, share = 0.6;
  int n = int(uCloudA.w);
  p = mod(p, uCloudA.w);
  for (int part = 0; part < 3; part++) {
    ivec2 a = ivec2(floor(p)), b = (a + 1) % n;
    vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
    a = a % n;
    sum += share * mix(mix(cloudHash(a, part), cloudHash(ivec2(b.x, a.y), part), f.x), mix(cloudHash(ivec2(a.x, b.y), part), cloudHash(b, part), f.x), f.y);
    share = part == 0 ? 0.28 : 0.12;
    p *= 2.0; n *= 2;
  }
  return 1.0 - uCloudB.z * smoothstep(uCloudB.x - 0.02, uCloudB.x + 0.06, sum);
}

vec3 boxEdge(vec3 a, vec3 b) {
  float x = dot(a, b), y = abs(x);
  float v = (0.8543985 + (0.4965155 + 0.0145206 * y) * y) / (3.4175940 + (4.1616724 + y) * y);
  return cross(a, b) * (x > 0.0 ? v : 0.5 * inversesqrt(max(1.0 - x * x, 1e-7)) - v);
}

/** Light of a soft box at P: the share of the sky over the surface that the box fills. */
vec3 boxLight(vec4 a, vec4 c, vec4 x, vec4 y, vec3 P, vec3 N) {
  vec3 L = a.xyz - P;
  float d2 = dot(L, L), far2 = a.w * a.w;
  if (d2 >= far2 || c.r + c.g + c.b <= 0.0) return vec3(0.0);
  if (y.w > 0.5) {
    float ball = y.x, share = ball * ball / (d2 + ball * ball), edge = 1.0 - (d2 * d2) / (far2 * far2);
    return c.rgb * max(share * (share + dot(L, N) / sqrt(d2 + 1e-6)) / (share + 1.0), 0.0) * edge * edge;
  }
  vec3 X = x.xyz, Y = y.xyz, across = cross(Y, X);
  float quarter = length(across), front = -dot(L, across) / quarter;
  if (front <= 0.0) return vec3(0.0);
  float mark = y.w, edge = mark / 0.49;
  float cone = mark < -0.5 ? 1.0 : mark > 0.0 ? smoothstep(edge, mix(edge, 1.0, 0.6), front / sqrt(d2)) : smoothstep(${Math.cos(THREE.MathUtils.degToRad(HALF_ANGLE)).toFixed(4)}, 0.68, front / sqrt(d2));
  float fade = 1.0 - (d2 * d2) / (far2 * far2);
  if (d2 > 100.0 * (dot(X, X) + dot(Y, Y))) { // from here it is as good as a point
    float d = sqrt(d2), s = quarter * 1.2732395 * front / (d * d2);
    return c.rgb * max((s * s + s * dot(N, L) / d) / (s + 1.0), 0.0) * cone * fade * fade;
  }
  vec3 p0 = normalize(L - X - Y), p1 = normalize(L + X - Y), p2 = normalize(L + X + Y), p3 = normalize(L - X + Y);
  vec3 F = boxEdge(p0, p1) + boxEdge(p1, p2) + boxEdge(p2, p3) + boxEdge(p3, p0);
  if (dot(F, L) < 0.0) F = -F;
  float l = length(F);
  return c.rgb * max((l * l + dot(F, N)) / (l + 1.0), 0.0) * cone * fade * fade;
}
vec3 castingLight(int k, vec3 P, vec3 N) { return boxLight(uBox[k * 4], uBox[k * 4 + 1], uBox[k * 4 + 2], uBox[k * 4 + 3], P, N); }
/** All those that cast no shadows. */
vec3 plainLights(vec3 P, vec3 N) {
  vec3 sum = vec3(0.0);
  ivec2 list = lampsAt(P.xz);
  for (int i = list.x; i < list.x + list.y; i++) {
    int k = lampNo(i);
    vec4 a = lampData(k, 0);
    vec3 L = a.xyz - P;
    if (dot(L, L) < a.w * a.w) sum += boxLight(a, lampData(k, 1), lampData(k, 2), lampData(k, 3), P, N);
  }
  return sum;
}

float shadowNoise() {
  return 6.2831853 * fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
}
vec2 shadowDisk(int i, float n, float phi) {
  float t = float(i) * 2.3999632 + phi;
  return sqrt((float(i) + 0.5) / n) * vec2(cos(t), sin(t));
}
#if defined( USE_SHADOWMAP )
/**
 * Both filters look for what blocks the light first: the further it is from the surface, the
 * softer the shadow. They compare with the plane of the surface, so wide filters don't make it
 * shadow itself.
 */
float sunShadow(sampler2D map, vec3 P, vec3 N) {
  vec3 R = uSun[1].xyz, U = uSun[2].xyz, D = uSun[3].xyz, V = P + N * 0.02 - uSun[0].xyz;
  float reach = uSun[0].w, soft = uSun[1].w, z = dot(V, D), nz = dot(N, D);
  vec2 q = vec2(dot(V, R), dot(V, U));
  if (nz >= 0.0 || max(abs(q.x - uSun[4].x), abs(q.y - uSun[4].y)) >= uSun[4].z) return 1.0;
  vec2 slope = -vec2(dot(N, R), dot(N, U)) / min(nz, -0.15);
  float phi = shadowNoise(), texel = 2.0 * reach / ${SUN_MAP.toFixed(1)}, search = clamp(soft * 8.0, texel, 2.5), sum = 0.0, n = 0.0;
  for (int i = 0; i < int(uTaps[0]); i++) {
    vec2 o = shadowDisk(i, uTaps[0], phi) * search;
    float s = mix(${SUN_NEAR.toFixed(1)}, ${SUN_FAR.toFixed(1)}, unpackRGBAToDepth(textureLod(map, (q + o) / reach * 0.5 + 0.5, 0.0)));
    if (s < z + dot(slope, o) - 0.04) { sum += s; n += 1.0; }
  }
  if (n < 0.5) return 1.0;
  float r = clamp(soft * (z - sum / n), 1.4 * texel, search), lit = 0.0;
  for (int i = 0; i < int(uTaps[1]); i++) {
    vec2 o = shadowDisk(i, uTaps[1], phi) * r;
    float s = mix(${SUN_NEAR.toFixed(1)}, ${SUN_FAR.toFixed(1)}, unpackRGBAToDepth(textureLod(map, (q + o) / reach * 0.5 + 0.5, 0.0)));
    lit += step(z + dot(slope, o) - 0.04, s);
  }
  return lit / uTaps[1];
}

#if NUM_SPOT_LIGHT_SHADOWS > 0
uniform sampler2D uBoxMaps;
float boxMap(int k, vec2 q) {
  const vec2 all = vec2(${BOX_SHEET.across}.0, ${BOX_SHEET.down}.0);
  vec2 uv = clamp(q / ${T} * 0.5 + 0.5, ${0.5 / BOX_MAP}, ${1 - 0.5 / BOX_MAP});
  return unpackRGBAToDepth(textureLod(uBoxMaps, (uv + vec2(k % ${BOX_SHEET.across}, k / ${BOX_SHEET.across})) / all, 0.0));
}
float boxShadow(int k, vec3 P, vec3 N) {
  vec3 R = normalize(uBox[k * 4 + 2].xyz), U = normalize(uBox[k * 4 + 3].xyz), D = cross(U, R), V = P + N * 0.02 - uBox[k * 4].xyz;
  float far = uBox[k * 4].w, size = uBox[k * 4 + 1].w, z = dot(V, D);
  vec2 q = vec2(dot(V, R), dot(V, U)) / z;
  if (z <= ${NEAR} || max(abs(q.x), abs(q.y)) >= ${T}) return 1.0;
  vec3 n = vec3(dot(N, R), dot(N, U), dot(N, D));
  float plane = dot(V, N), phi = shadowNoise(), texel = 2.0 * ${T} / ${BOX_MAP}.0;
  float search = clamp(size * 1.8 / z, texel, 0.4), sum = 0.0, hits = 0.0;
  for (int i = 0; i < int(uTaps[2]); i++) {
    vec2 o = q + shadowDisk(i, uTaps[2], phi) * search;
    float s = ${NEAR} * far / (far - (far - ${NEAR}) * boxMap(k, o));
    float c = dot(vec3(o, 1.0), n);
    if (c < -0.01 && s < plane / c - 0.04) { sum += s; hits += 1.0; }
  }
  if (hits < 0.5) return 1.0;
  float r = clamp(size * (hits / sum - 1.0 / z), 1.4 * texel, search), lit = 0.0;
  for (int i = 0; i < int(uTaps[3]); i++) {
    vec2 o = q + shadowDisk(i, uTaps[3], phi) * r;
    float s = ${NEAR} * far / (far - (far - ${NEAR}) * boxMap(k, o));
    float c = dot(vec3(o, 1.0), n);
    lit += c < -0.01 && s < plane / c - 0.04 ? 0.0 : 1.0;
  }
  return lit / uTaps[3];
}
#endif

#if NUM_POINT_LIGHT_SHADOWS > 0
float lanternShadow(sampler2D map, int k, vec3 P, vec3 N) {
  vec3 V = P + N * 0.02 - uBox[k * 4 + 2].xyz;
  float far = uBox[k * 4].w, size = uBox[k * 4 + 1].w, z = length(V);
  if (z <= ${NEAR} || z >= far) return 1.0;
  vec3 D = V / z, R = normalize(cross(D, abs(D.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0))), U = cross(R, D);
  float plane = dot(V, N), phi = shadowNoise(), texel = 2.0 / ${LANTERN_MAP.toFixed(1)};
  float search = clamp(size * 1.8 / z, texel, 0.4), sum = 0.0, hits = 0.0;
  for (int i = 0; i < int(uTaps[2]); i++) {
    vec2 o = shadowDisk(i, uTaps[2], phi) * search;
    vec3 way = normalize(D + R * o.x + U * o.y);
    float s = mix(${NEAR}, far, unpackRGBAToDepth(textureLod(map, cubeToUV(way, ${0.5 / LANTERN_MAP}), 0.0)));
    float c = dot(way, N);
    if (c < -0.01 && s < plane / c - 0.05) { sum += s; hits += 1.0; }
  }
  if (hits < 0.5) return 1.0;
  float r = clamp(size * (hits / sum - 1.0 / z), 1.4 * texel, search), lit = 0.0;
  for (int i = 0; i < int(uTaps[3]); i++) {
    vec2 o = shadowDisk(i, uTaps[3], phi) * r;
    vec3 way = normalize(D + R * o.x + U * o.y);
    float s = mix(${NEAR}, far, unpackRGBAToDepth(textureLod(map, cubeToUV(way, ${0.5 / LANTERN_MAP}), 0.0)));
    float c = dot(way, N);
    lit += c < -0.01 && s < plane / c - 0.05 ? 0.0 : 1.0;
  }
  return lit / uTaps[3];
}
#endif
#endif
#endif
`;

{
  const chunk = THREE.ShaderChunk.lights_fragment_begin;
  const from = chunk.indexOf('#if ( NUM_SPOT_LIGHTS > 0 )'), to = chunk.indexOf('#if ( NUM_DIR_LIGHTS > 0 )');
  const sun = /getShadow\( directionalShadowMap\[ i \].*?vDirectionalShadowCoord\[ i \] \)/;
  if (from < 0 || to < from || !sun.test(chunk)) throw new Error('light.ts does not fit this version of three.js');
  const boxes = /* glsl */ `
#ifdef LAMBERT
  vec3 worldP = cameraPosition + (vec4(geometryPosition, 0.0) * viewMatrix).xyz;
  vec3 worldN = normalize((vec4(geometryNormal, 0.0) * viewMatrix).xyz);
  material.diffuseColor = covered(material.diffuseColor, worldP, worldN);
  #if defined( USE_SHADOWMAP ) && NUM_SPOT_LIGHT_SHADOWS > 0
    vec3 boxE; float boxS;
    #pragma unroll_loop_start
    for ( int i = 0; i < NUM_SPOT_LIGHT_SHADOWS; i ++ ) {
      boxE = castingLight(UNROLLED_LOOP_INDEX, worldP, worldN);
      boxS = uBox[UNROLLED_LOOP_INDEX * 4 + 2].w;
      if (receiveShadow && boxS > 0.0 && boxE.r + boxE.g + boxE.b > 0.001) boxE *= mix(1.0, boxShadow(UNROLLED_LOOP_INDEX, worldP, worldN), boxS);
      reflectedLight.directDiffuse += boxE * material.diffuseColor;
    }
    #pragma unroll_loop_end
  #endif
  #if defined( USE_SHADOWMAP ) && NUM_POINT_LIGHT_SHADOWS > 0
    vec3 lampE; float lampS;
    #pragma unroll_loop_start
    for ( int i = 0; i < NUM_POINT_LIGHT_SHADOWS; i ++ ) {
      lampE = castingLight(${SHADOW_BOXES} + UNROLLED_LOOP_INDEX, worldP, worldN);
      lampS = uBox[(${SHADOW_BOXES} + UNROLLED_LOOP_INDEX) * 4 + 2].w;
      if (receiveShadow && lampS > 0.0 && lampE.r + lampE.g + lampE.b > 0.001) lampE *= mix(1.0, lanternShadow(pointShadowMap[ i ], ${SHADOW_BOXES} + UNROLLED_LOOP_INDEX, worldP, worldN), lampS);
      reflectedLight.directDiffuse += lampE * material.diffuseColor;
    }
    #pragma unroll_loop_end
  #endif
  if (uBounceK > 0.0) {
    // stronger than natural on dark surfaces, like the ground, which would hardly show it
    vec3 own = material.diffuseColor;
    float k = uBounceK * clamp(0.8 / max(max(own.r, max(own.g, own.b)), 1e-3), 1.0, 16.0);
    vec3 bounce = bouncedLight(worldP) * own * k;
    reflectedLight.indirectDiffuse += bounce;
    bounceExtra = max(bounce.r, max(bounce.g, bounce.b)) * max(1.0 - 1.0 / k, 0.0);
  }
  if (uWaveN[0] > 0.5) {
    vec2 wave = waveAt(worldP, worldN);
    if (wave.y > 0.001) {
      reflectedLight.directDiffuse += waveLight(wave, material.diffuseColor);
    }
  }
  reflectedLight.directDiffuse += plainLights(worldP, worldN) * material.diffuseColor;
#endif
`;
  THREE.ShaderChunk.lights_fragment_begin = (chunk.slice(0, from) + boxes + chunk.slice(to))
    .replace(sun, 'sunShadow( directionalShadowMap[ i ], worldP, worldN ) * cloudShade( worldP )');
}

// Alpha tells bounce.ts how much of the colour bounces on. Without this, a white room would light itself up more and more.
THREE.ShaderChunk.opaque_fragment += /* glsl */ `
#if defined( LAMBERT ) && defined( OPAQUE )
  gl_FragColor.a = 1.0 - clamp(bounceExtra / max(max(outgoingLight.r, max(outgoingLight.g, outgoingLight.b)), 1e-5), 0.0, 1.0);
#endif
`;

const lampMap = new LampMap();
/** How many lights the haze shows. */
export const hazeLamps = () => lampMap.inAir;
/** For the passes over the whole picture and the weather, with `lampUniforms`: how much of its light a lamp sends towards p, and what reaches p from all of them. */
export const LAMPS = /* glsl */ `
  ${LAMP_MAP}
  /** at: position + reach, d: direction + 1 for a lantern, or the edge of a beam. */
  float beam(vec4 at, vec4 d, vec3 p) {
    vec3 v = p - at.xyz;
    float r = at.w, e = max(1.0 - dot(v, v) / (r * r), 0.0);
    if (d.w > 0.0 && d.w < 0.5) return e * e * smoothstep(d.w / 0.49, mix(d.w / 0.49, 1.0, 0.6), dot(v, d.xyz) / (length(v) + 1e-3)); // the beam of a flashlight
    return e * e * (d.w > 0.5 ? 1.0 : smoothstep(0.42, 0.85, dot(v, d.xyz) / (length(v) + 1e-3))); // soft boxes shine to the front
  }
  vec3 lampsLight(vec3 p, float soft) {
    vec3 sum = vec3(0.0);
    ivec2 list = lampsAt(p.xz);
    for (int i = list.x; i < list.x + list.y; i++) {
      int k = lampNo(i);
      if (float(k) >= uLampArea.w) break; // glowing walls
      vec4 at = lampData(k, 5);
      vec3 v = p - at.xyz;
      float d2 = dot(v, v);
      if (d2 < at.w * at.w) sum += lampData(k, 4).rgb * beam(at, lampData(k, 6), p) / (d2 + soft);
    }
    return sum;
  }`;
/** Where the sun shines to. */
export function sunWay(def: LightingDef, out: THREE.Vector3): THREE.Vector3 {
  const a = THREE.MathUtils.degToRad(def.sunTurn), h = THREE.MathUtils.degToRad(def.sunHeight);
  return out.set(-Math.sin(a) * Math.cos(h), -Math.sin(h), -Math.cos(a) * Math.cos(h));
}
/** What the air needs to know of a light: light + size, position + reach, direction + 1 for a lantern. */
function forAir(b: PlacedBox): number[] {
  const c = new THREE.Color(b.color).multiplyScalar((b.lantern ? LANTERN_LIGHT : 130 / Math.PI) * b.power), d = new THREE.Vector3(0, -1, 0).applyEuler(boxRotation(b));
  return [c.r, c.g, c.b, Math.sqrt(b.w * b.d) / 2, b.x, b.y, b.z, b.power > 0 ? b.range : 0, d.x, d.y, d.z, b.lantern ? 1 : beamEdge(b)];
}

// ---------- lights ----------

/** The beam of a flashlight that has a shadow map, drawn by `camera`. `half` is half its width, radians. */
export interface Beam {
  camera: THREE.Camera;
  at: THREE.Vector3;
  dir: THREE.Vector3;
  half: number;
  range: number;
}

interface Slot {
  light: THREE.SpotLight | THREE.PointLight;
  box: PlacedBox | null;
  fade: number; // 0–1, strength of its shadow
  drawn: string; // what its shadow map was drawn for
}

export class Lighting {
  readonly sun = new THREE.DirectionalLight(0xfff0dc, 2.4);
  private readonly sky = new THREE.HemisphereLight(0xb8cce8, 0x3a3430, 2.1);
  private readonly slots: Slot[] = [];
  private readonly lanternSlots: Slot[] = [];
  /** How many lights cast shadows. Another number means other shaders. */
  get pools() {
    return `${this.slots.length} ${this.lanternSlots.length}`;
  }
  /**
   * Another level: there may be fewer lights with shadows from now on. In the middle of one their number never goes down, as all
   * shaders would have to be made again, which takes seconds. Those without a lamp cost next to nothing.
   */
  fresh = true;
  private shown: PlacedBox[] = [];
  private readonly bodies = new THREE.Group();
  private readonly right = new THREE.Vector3();
  private readonly up = new THREE.Vector3();
  private readonly dir = new THREE.Vector3();
  private turn = 0;
  /** Where the sun's map is: its middle along `right`, `up` and `dir`, the way of the sun and how far the shadows reach. */
  private readonly held = { a: 0, b: 0, c: 0, dir: new THREE.Vector3(), reach: 0 };

  constructor(private readonly scene: THREE.Scene) {
    const s = this.sun.shadow;
    this.sun.castShadow = true;
    s.mapSize.setScalar(SUN_MAP);
    Object.assign(s.camera, { near: SUN_NEAR, far: SUN_FAR });
    scene.add(this.sky, this.sun, this.sun.target, this.bodies);
  }

  /** Shows these boxes (in the editor there are none: it draws its own). */
  show(list: PlacedBox[]) {
    for (const b of this.bodies.children) for (const m of b.children) ((m as THREE.Mesh).material as THREE.Material).dispose();
    this.bodies.clear();
    this.shown = list;
    for (const b of list) {
      const g = makeBoxBody(b.lantern);
      shapeBoxBody(g, b);
      g.position.set(b.x, b.y, b.z);
      this.bodies.add(g);
    }
  }

  /** Lamp number i was changed. */
  reshape(i: number) {
    shapeBoxBody(this.bodies.children[i], this.shown[i]);
  }

  /** Call every frame in play: boxes between the eye and the player turn see-through. */
  clearView(dt: number, eye: THREE.Vector3, player: THREE.Vector3) {
    const line = new THREE.Line3(eye, player), p = new THREE.Vector3();
    this.shown.forEach((b, i) => {
      const g = this.bodies.children[i];
      const hides = line.closestPointToPoint(g.position, true, p).distanceTo(g.position) < Math.hypot(b.w, b.d) / 2 + 0.7;
      for (const m of g.children as THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>[]) {
        const o = THREE.MathUtils.clamp(m.material.opacity + (hides ? -dt : dt) * 5, 0.12, 1);
        m.material.opacity = o;
        if (m.material.transparent !== o < 1) {
          m.material.transparent = o < 1;
          m.material.depthWrite = o >= 1;
          m.material.needsUpdate = true;
        }
      }
    });
  }

  /** Call every frame. `panels` are the sides of glowing walls. The sun's shadows reach `reach` metres around `focus`. */
  update(dt: number, def: LightingDef, boxes: PlacedBox[], panels: GlowPanel[], focus: THREE.Vector3, reach: number) {
    this.sun.intensity = 2.4 * def.sun;
    this.sun.color.set(def.sunColor);
    this.sky.intensity = 2.1 * def.ambient;
    this.sky.color.set(def.ambientColor);
    this.sky.groundColor.copy(this.sky.color).multiply(GROUND_SHARE);
    // where the sun shines to, and the other axes of its shadow camera
    sunWay(def, this.dir);
    this.right.crossVectors(this.dir, UP).normalize();
    this.up.crossVectors(this.right, this.dir);
    this.placeSun(focus, reach, def.shadow, Math.min(1, def.sun * 0.6 + def.ambient * 0.4));

    time += dt;
    this.shown.forEach((b, i) => b.lantern && swingBody(this.bodies.children[i], b, b.x, b.y, b.z));
    const now = boxes.map((b) => {
      if (!b.lantern) return b;
      const n = lanternNow(b);
      return { ...b, x: b.x + n.x, y: b.y + n.y, z: b.z + n.z, power: b.power * n.bright };
    });
    box.fill(0);
    lampMap.clear();
    this.turn++;
    const rest = new Set([
      ...this.assign(dt, now.filter((b) => !b.lantern), focus, this.slots, POOL, 0),
      ...this.assign(dt, now.filter((b) => b.lantern && !b.plain), focus, this.lanternSlots, LANTERN_POOL, SHADOW_BOXES),
      ...now.filter((b) => b.plain),
    ]);
    this.fresh = false;
    for (const b of now) if (b.power > 0) lampMap.add([...this.numbers(b, 0).v, ...forAir(b)], !rest.has(b), !!b.beam);
    const X = new THREE.Vector3();
    for (const { at, out, half, light: c, reach: far } of panels) {
      X.crossVectors(out, UP).multiplyScalar(half.x);
      lampMap.add([at.x, at.y, at.z, far, c.r, c.g, c.b, 0, X.x, X.y, X.z, 0, 0, half.y, 0, -1]);
    }
    lampMap.done();
  }

  /** The burning flashlight nearest to `focus`, if there is one. Call after `update`. */
  beam(focus: THREE.Vector3): Beam | null {
    let best: Slot | null = null, d = Infinity;
    for (const s of this.slots) {
      if (!s.box?.beam || s.box.power <= 0) continue;
      const away = Math.hypot(s.box.x - focus.x, s.box.z - focus.z);
      if (away < d) [best, d] = [s, away];
    }
    if (!best) return null;
    const l = best.light as THREE.SpotLight, b = best.box!;
    return { camera: l.shadow.camera, at: l.position, dir: l.target.position.clone().sub(l.position).normalize(), half: THREE.MathUtils.degToRad(b.beam! / 2), range: b.range };
  }

  private placeSun(focus: THREE.Vector3, reach: number, shadow: number, bright: number) {
    const { sun, held, right: R, up: U, dir: D } = this;
    // moves in whole texels, so that still shadows don't crawl
    const texel = (2 * reach) / 2048, snap = (v: number) => Math.round(v / texel) * texel;
    const a = snap(focus.dot(R)), b = snap(focus.dot(U)), d = focus.dot(D), wide = reach * SUN_MORE, room = wide - reach;
    const turned = held.reach !== reach || !held.dir.equals(D), x = a - held.a, y = b - held.b;
    if (turned || Math.max(Math.abs(x), Math.abs(y)) > room || Math.abs(d - held.c) > 10) {
      // further on the way one goes, so that it lasts longer
      const on = (v: number) => (turned || Math.max(Math.abs(x), Math.abs(y)) > 2 * room ? 0 : THREE.MathUtils.clamp(v, -room, room) * 0.8);
      Object.assign(held, { a: snap(a + on(x)), b: snap(b + on(y)), c: d, reach });
      held.dir.copy(D);
    }
    sun.target.position.set(0, 0, 0).addScaledVector(R, held.a).addScaledVector(U, held.b).addScaledVector(D, held.c);
    sun.position.copy(sun.target.position).addScaledVector(D, -110);
    const c = sun.shadow.camera;
    if (c.right !== wide) {
      Object.assign(c, { left: -wide, right: wide, top: wide, bottom: -wide });
      c.updateProjectionMatrix();
    }
    const p = sun.position;
    sunData.set([a - held.a, b - held.b, reach, 0], 16);
    sunData.set([p.x, p.y, p.z, wide, R.x, R.y, R.z, 0.4 * shadow * shadow, U.x, U.y, U.z, bright, D.x, D.y, D.z, 0]);
  }

  /** Gives the slots, from number `base` on, to the nearest of these. Returns those left without. */
  private assign(dt: number, boxes: PlacedBox[], focus: THREE.Vector3, slots: Slot[], sizes: number[], base: number): PlacedBox[] {
    const need = sizes.find((n) => n >= Math.min(sizes[sizes.length - 1], boxes.length))!, pool = this.fresh ? need : Math.max(need, slots.length);
    while (slots.length > pool) {
      const { light } = slots.pop()!;
      this.scene.remove(light);
      if (light instanceof THREE.SpotLight) this.scene.remove(light.target);
      light.dispose();
    }
    while (slots.length < pool) slots.push(this.makeSlot(slots === this.lanternSlots));

    // the nearest ones get the shadow maps; others fade their shadow out before giving theirs up
    const away = (b: PlacedBox) => b.power <= 0 ? Infinity : Math.hypot(b.x - focus.x, b.z - focus.z) - b.range * 0.5;
    const near = boxes.length <= pool ? boxes : [...boxes].sort((a, b) => (away(a) - away(b) || 0)).slice(0, pool);
    const wanted = new Set(near.map((b) => b.id)), byId = new Map(boxes.map((b) => [b.id, b]));
    for (const s of slots) {
      s.box = (s.box && byId.get(s.box.id)) ?? null;
      if (!s.box) continue;
      s.fade = THREE.MathUtils.clamp(s.fade + (wanted.has(s.box.id) ? dt : -dt) * 4, 0, 1);
      if (!s.fade && !wanted.has(s.box.id)) s.box = null;
    }
    const held = new Set(slots.map((s) => s.box?.id));
    for (const b of near) {
      const s = held.has(b.id) ? null : slots.find((q) => !q.box);
      if (!s) continue;
      Object.assign(s, { box: b, fade: boxes.length <= pool ? 1 : 0.01, drawn: '' });
      held.add(b.id);
    }

    const first = near[0]?.id;
    slots.forEach((s, i) => {
      if (!s.box) return;
      // a map is drawn when its light changed, and often enough to follow what moves
      const due = s.box.power > 0 && (s.box.id === first || this.turn % slots.length === i);
      const key = this.write(base + i, s.box, s.fade, s.light, due || !s.drawn);
      if (s.box.power > 0 && (key !== s.drawn || due)) s.light.shadow.needsUpdate = true;
      s.drawn = key;
    });
    return boxes.filter((b) => !held.has(b.id));
  }

  private makeSlot(lantern: boolean): Slot {
    const light = lantern ? new THREE.PointLight(0xffffff, 0, 10) : new THREE.SpotLight(0xffffff, 1, 10, THREE.MathUtils.degToRad(HALF_ANGLE));
    light.castShadow = true;
    light.shadow.mapSize.setScalar(lantern ? LANTERN_MAP : BOX_MAP);
    light.userData.place = this.slots.length; // on the sheet
    light.shadow.camera.near = NEAR;
    light.shadow.autoUpdate = false;
    this.scene.add(light);
    if (light instanceof THREE.SpotLight) this.scene.add(light.target);
    return { light, box: null, fade: 0, drawn: '' };
  }

  /** Fills in one box that has a shadow map. Returns what tells whether the map has to be drawn. */
  private write(i: number, b: PlacedBox, fade: number, light: Slot['light'], due: boolean): string {
    const { v, key } = this.numbers(b, fade, light, due);
    box.set(v, i * STRIDE * 4);
    return key;
  }

  /**
   * What the shaders need to know of a box, and aims its shadow camera. The one of a lantern moves only when `due`,
   * and when it swung so far that its soft shadows would show it: until then its map can be kept.
   */
  private numbers(b: PlacedBox, fade: number, light?: Slot['light'], due = true): { v: number[]; key: string } {
    if (b.lantern) {
      const ball = b.w * 0.55, key = String(b.range);
      const c = new THREE.Color(b.color).multiplyScalar((LANTERN_LIGHT * b.power) / (ball * ball));
      if (light && (light.distance !== b.range || (due && light.position.distanceTo(b as unknown as THREE.Vector3) > 0.05 * ball * b.soft))) {
        light.position.set(b.x, b.y, b.z);
        light.distance = b.range;
      }
      const at = light?.position ?? b;
      return { v: [b.x, b.y, b.z, b.range, c.r, c.g, c.b, ball * b.soft, at.x, at.y, at.z, fade, ball, 0, 0, 1], key };
    }
    const rot = boxRotation(b);
    const X = new THREE.Vector3(1, 0, 0).applyEuler(rot), Y = new THREE.Vector3(0, 0, -1).applyEuler(rot), D = new THREE.Vector3(0, -1, 0).applyEuler(rot);
    const p = new THREE.Vector3(b.x, b.y, b.z).addScaledVector(D, boxDepth(b) / 2 + 0.03);
    // the same amount of light whatever the size
    const c = new THREE.Color(b.color).multiplyScalar((130 * b.power) / (b.w * b.d));
    const v = [p.x, p.y, p.z, b.range, c.r, c.g, c.b, (Math.sqrt(b.w * b.d) / 2) * b.soft,
      (X.x * b.w) / 2, (X.y * b.w) / 2, (X.z * b.w) / 2, fade, (Y.x * b.d) / 2, (Y.y * b.d) / 2, (Y.z * b.d) / 2, beamEdge(b)];
    if (light instanceof THREE.SpotLight) {
      light.position.copy(p);
      light.target.position.copy(p).add(D);
      light.shadow.camera.up.copy(Y);
      light.distance = b.range;
    }
    return { v, key: [p.x, p.y, p.z, b.range, b.turn, b.tilt].join() };
  }
}

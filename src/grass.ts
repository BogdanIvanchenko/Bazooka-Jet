import * as THREE from 'three';
import { cutaway } from './cutaway';
import { JOLT, JOLTS } from './jolt';
import { needed, sunWay, type Beam } from './light';
import type { LightingDef } from './leveldata';
import type { PatchDef } from './scatter';
import { HEAT, HEATMAP, updateHeat } from './windmap';
import { lookOf } from './species';
import { MOST, type Look } from './tufts';

/** One tuft: where it stands, and its number in its mesh. */
export interface Tuft {
  x: number;
  y: number;
  z: number;
  size: number;
  def: PatchDef;
  mesh: THREE.InstancedMesh;
  i: number;
  patch: number;
}

/** What a mesh of grass has: `n` tufts, the first `up` of which are drawn, of these patches, all in one look; the blades or cubes are `wide` metres at least and at most. It shows the forms `first` to `last` of the look. */
interface Field {
  n: number;
  up: number;
  kinds: PatchDef[];
  look: Look;
  wide: [number, number];
  first: number;
  last: number;
}
interface Style {
  look: Look;
  mat: THREE.Material;
  depth: THREE.Material;
}

/** Someone who walks through the grass; (x, y, z) is where the feet are. */
export interface Walker {
  id: number;
  x: number;
  y: number;
  z: number;
}

/** A tuft that was pushed: how far it leans to x and z, in radians, and how fast that changes. */
interface Swing {
  x: number;
  z: number;
  vx: number;
  vz: number;
}

/** Without weather there is still a light breeze, metres per second. */
const CALM = new THREE.Vector2(1.27, 0.8);
/** The wind for the shaders of all plants: direction, steady lean and gusts, and how far the gusts have come. */
export const AIR = { wind: { value: new THREE.Vector4(1, 0, 0, 0) }, phase: { value: 0 } };
const BODY = 1.6;
const STEP = 1 / 60; // seconds
const LOW = 0.6; // height of the shadow blades at most, metres: else tall grass would swallow a flashlight, which is held at 1.3 m
const SHADE = [8, 13]; // metres from a flashlight: where the shadows of grass get fewer, and where they end
/**
 * Grass gets thinner with distance: once its blades look too narrow to be seen one by one, more and more of them sink into the
 * ground, and those that stay get wider, so that the meadow covers as much as before. Grass that stands far apart keeps its blades for longer.
 */
const THIN = {
  size: 0.8, // blades are too narrow from this share of the smallest size on, see detail.ts
  gap: 3, // tufts stay at most this many times as far apart as the smallest blade is wide, on the screen
  least: 0.2, // share of the tufts that is always there
  band: 0.2, // share of the tufts that is on its way into the ground
};
const MIX = 0.06; // share of the distance where grass gets simpler, before and after it, over which one blade after the other does
/** Where it is seen from, and from how many metres on something 1 m wide would be too small; see detail.ts. */
const SEEN = { uSeen: { value: new THREE.Vector4(0, 0, 0, 1e6) }, uBack: { value: new THREE.Vector4(0, 1, 0, 0) } }; // and where the sun is, and how bright
const sun = new THREE.Vector3();
/** Tells grass about the sun, which shines through its blades. */
export function sunOnGrass(light: LightingDef) {
  sunWay(light, sun).negate();
  SEEN.uBack.value.set(sun.x, sun.y, sun.z, Math.min(1, light.sun));
}
/** Share of the tufts that are up at `away` metres, and those that are on their way. The shader has the same. */
function growing(away: number, reach: number, { wide, density }: PatchDef, stout: number) {
  const k = reach / Math.max(away, 0.01);
  return Math.min(1, Math.max(THIN.least * THIN.size, wide * stout * k, (k * k) / (THIN.gap ** 2 * density)) / THIN.size) * (1 + THIN.band);
}
/** Seconds on the clock of burning grass, see wildfire.ts. */
export const BURN = { value: 0 };
const BURNS = 2.2; // seconds until a tuft has burned down
/** How much of a tuft burns or burned away, 0–1. */
export const burntOf = (t: Tuft) => t.mesh.geometry.getAttribute('aPush').getW(t.i);
/** A tuft catches fire at a time on that clock, and so much of it burns away. null: its fire goes out now. */
export function scorch(t: Tuft, at: number | null, much = 1) {
  const a = t.mesh.geometry.getAttribute('aPush') as THREE.BufferAttribute, was = a.getW(t.i);
  if (at === null) {
    const go = (BURN.value - a.getZ(t.i)) / BURNS;
    if (!was || go >= 1) return;
    a.setZ(t.i, go <= 0 ? 0 : BURN.value - 2 * BURNS);
    a.setW(t.i, go <= 0 ? 0 : was * THREE.MathUtils.smoothstep(go, 0.1, 1));
  } else {
    if (was >= much) return;
    a.setZ(t.i, at);
    a.setW(t.i, much);
  }
  a.needsUpdate = true;
}
/** For a blade that has no ground to grow on: it isn't drawn. */
export const BARE = 1000;

/**
 * How grass moves. The wind is worked out in the shader. Characters push tufts aside, and these
 * swing back like springs; only those that move are worked out. Every player's computer does this
 * by itself, as grass is only for the eye.
 */
export class GrassMotion {
  private readonly styles = new Map<string, Style>();
  private beam: Beam | null = null;
  private readonly air = CALM.clone();
  private readonly swings = new Map<Tuft, Swing>();
  private readonly before = new Map<number, { x: number; z: number }>();

  /** The materials of a look, made when it is needed first. */
  private style({ look: made, sort }: PatchDef): Style {
    const kind = `${sort ?? 'meadow'}-${made ?? 'blades'}`, known = this.styles.get(kind);
    if (known) return known;
    const look = lookOf(made, sort), mat = new THREE.MeshLambertMaterial({ vertexColors: !look.heads, shadowSide: THREE.DoubleSide }), depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
    const turn = (k: number) => `fract(aKind.z * 61.8${look.cubes ? '' : ' + float(blade) * 0.25'}) * ${(2 * MIX).toFixed(2)} + ${k.toFixed(2)}`;
    const compile = (s: THREE.WebGLProgramParametersWithUniforms, colour: string, seen: boolean) => {
      Object.assign(s.uniforms, { uBreeze: AIR.wind, uGust: AIR.phase, uBurn: BURN, ...HEAT, ...SEEN, ...JOLTS, ...needed });
      s.vertexShader = `${JOLT}${HEATMAP}uniform vec4 uBreeze, uSeen, uBack; uniform float uGust, uBurn; varying float vEmber; attribute float aBlade; attribute vec2 aWide; attribute vec4 aPush, aPart, aMap, aFoot, aKind${look.heads ? ', aHead' : ''}; // sway, width, rank, density; aMap: see MAP in scatter.ts, then the colour of heads\n${look.uses ?? ''}${s.vertexShader}`.replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>${look.normal}`).replace('#include <begin_vertex>', `#include <begin_vertex>
        int blade = int(mod(aBlade + 0.5, 4.0)), form = int(aBlade + 0.5) / 4;
        float away = max(distance(instanceMatrix[3].xyz, uSeen.xyz), 0.01), k = uSeen.w / away, tall = length(instanceMatrix[1].xyz);
        float grown = 1.0, covers = 1.0;
        ${look.cubes ? '' : `// how much of the grass is up here, and how much of this blade; see THIN
        float up = clamp(max(aKind.y * length(instanceMatrix[0].xyz) * k * ${(look.stout ?? 1).toFixed(1)}, k * k / (${(THIN.gap ** 2).toFixed(1)} * aKind.w)) / ${THIN.size.toFixed(2)}, ${THIN.least.toFixed(2)}, 1.0) * ${(1 + THIN.band).toFixed(2)}, over = max(0.0, up - 1.0);
        grown = clamp((up - aKind.z) / ${THIN.band.toFixed(2)} * 2.5 - 0.5 * float(blade), 0.0, 1.0);
        covers = up - ${(THIN.band / 2).toFixed(2)} - over * over / ${(THIN.band * 2).toFixed(2)};`}
        // aPush: pushed to x and z, catches fire then, so much of it burns. It gets black and short; embers glow on for a while
        float burnt = 0.0, ember = 0.0;
        if (aPush.w > 0.0) {
          float on = (uBurn - aPush.z) / ${BURNS.toFixed(1)} - 0.25 * fract(aKind.z * 37.0 + float(blade) * 0.31);
          grown *= 1.0 - aPush.w * smoothstep(0.1, 1.0, on);
          burnt = smoothstep(0.0, 0.25, on) * min(1.0, aPush.w * 1.5);
          ember = burnt * (1.0 - smoothstep(0.5, 1.7, on)) * (0.5 + 0.5 * sin(uBurn * 9.0 + aKind.z * 400.0));
        }
        // which form is seen here
        float small = k * (${turn(1 - MIX)})${look.cubes ? ' * aKind.y * length(instanceMatrix[0].xyz)' : ''};
        int shown = 1${look.steps.map((v) => ` + int(small * ${v.toFixed(3)} < 1.0)`).join('')};
        vec2 root = instanceMatrix[3].xz, base = mat2(instanceMatrix[0].xz, instanceMatrix[2].xz) * position.xz, dir = uBreeze.xy, push = vec2(0.0);
        float down = dot(root, dir), side = dot(root, vec2(-dir.y, dir.x)); // gusts run with the wind
        vec2 heat = aMap.x > 0.0 ? aMap.x * heatAt(root, aMap.y, aMap.z) : vec2(0.0);
        float wave = sin(down * 0.6 + side * 0.15 - uGust + 2.0 * heat.y) + 0.5 * sin(down * 1.9 + side * 1.3 - uGust * 2.4);
        vec2 lean = aPush.xy + aKind.x * (dir * (uBreeze.z + uBreeze.w * wave) + vec2(-dir.y, dir.x) * uBreeze.w * 0.35 * sin(side * 2.1 + down * 0.7 - uGust * 1.8));
        // hot and cold spots of the wind map turn the wind, and make it stronger and weaker
        float turned = heat.x * uHeatAir.y, c = cos(turned), s = sin(turned);
        lean = aPush.xy + mat2(c, s, -s, c) * (lean - aPush.xy) * exp(1.3 * heat.y) * (1.0 + 0.45 * aMap.x * uHeatAir.y);
        if (uJoltN > 0.0) lean += 1.9 * jolts(instanceMatrix[3].xyz, 1.5 + 0.7 * fract(aKind.z * 53.0)).xz;
        float foot = aFoot[blade] / tall; // every blade stands on the ground right below it
        ${look.bend}${colour}${seen ? `
        vColor.rgb = mix(vColor.rgb, vec3(0.012, 0.01, 0.009), burnt);
        vEmber = ember;` : ''}
        transformed.x += dot(push, instanceMatrix[0].xz) / max(dot(instanceMatrix[0].xz, instanceMatrix[0].xz), 1e-6);
        transformed.z += dot(push, instanceMatrix[2].xz) / max(dot(instanceMatrix[2].xz, instanceMatrix[2].xz), 1e-6);
        if (aFoot[blade] > ${(BARE / 2).toFixed(1)} || grown <= 0.0 || transformed.y < -1e3 || (form > 0 && form != shown)) transformed = vec3(0.0);`);
      if (seen) s.fragmentShader = `varying float vEmber;\n${s.fragmentShader}`.replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += vec3(1.5, 0.33, 0.04) * vEmber;');
    };
    mat.onBeforeCompile = (s) => compile(s, look.colour, true);
    depth.onBeforeCompile = (s) => {
      compile(s, '', false);
      s.vertexShader = s.vertexShader.replace('#include <project_vertex>', `transformed.y = foot + (transformed.y - foot) * min(1.0, ${LOW} / tall);\n#include <project_vertex>`);
    };
    depth.customProgramCacheKey = () => `grass-depth-${kind}`;
    cutaway(mat, `grass-${kind}`);
    const s = { look, mat, depth };
    this.styles.set(kind, s);
    return s;
  }

  /** A mesh for tufts of these patches, one entry for each, which all have the same look. Its first ones should be spread over all of it: they are those that cast shadows and that are there far away too. */
  field(of: PatchDef[]): THREE.InstancedMesh {
    const n = of.length, style = this.style(of[0]), { look } = style, m = new THREE.InstancedMesh(look.geo.clone(), style.mat, n), wides = of.map(look.wide);
    m.userData.grass = { n, up: n, kinds: [...new Set(of)], look, wide: [Math.min(...wides), Math.max(...wides)], first: 0, last: look.steps.length } satisfies Field;
    m.geometry.setAttribute('aKind', new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4));
    m.geometry.setAttribute('aMap', new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4));
    m.geometry.setAttribute('aPush', new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4).setUsage(THREE.DynamicDrawUsage));
    m.geometry.setAttribute('aFoot', new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4));
    m.receiveShadow = true;
    m.customDepthMaterial = style.depth;
    // only the flashlight gets it, not the sun and other lights
    m.onBeforeShadow = (_r, _o, _c, camera) => {
      m.count = camera === this.beam?.camera ? Math.min(m.userData.casts, m.userData.grass.up) : 0;
      m.geometry.setDrawRange(0, look.from[0]);
    };
    m.onAfterShadow = () => {
      m.count = m.userData.grass.up;
      this.range(m);
    };
    return m;
  }
  private range(m: THREE.InstancedMesh) {
    const { look: { from }, first, last } = m.userData.grass as Field;
    m.geometry.setDrawRange(from[first], (from[last + 1] ?? Infinity) - from[first]);
  }

  /** Call before drawing: grass far from `eye` gets thinner and simpler. `reach`: from how many metres on something 1 m wide does. */
  simplify(eye: THREE.Vector3, reach: number, fields: Iterable<THREE.InstancedMesh>) {
    reach = Math.min(reach, 1e6);
    SEEN.uSeen.value.set(eye.x, eye.y, eye.z, reach);
    for (const m of fields) {
      // the shader decides for each blade; this leaves out what it wouldn't show anywhere in this mesh
      const { center, radius } = m.boundingSphere!, f = m.userData.grass as Field, d = eye.distanceTo(center), { steps, cubes } = f.look, [lo, hi] = cubes ? f.wide : [1, 1];
      f.up = m.count = cubes ? f.n : Math.min(f.n, Math.ceil(f.n * Math.max(...f.kinds.map((p) => growing(d - radius, reach, p, f.look.stout ?? 1)))));
      f.first = steps.filter((v) => d - radius > v * hi * reach * (1 + MIX)).length;
      f.last = steps.filter((v) => d + radius > v * lo * reach * (1 - MIX)).length;
      this.range(m);
    }
  }

  /** Call before drawing: the grass in this beam casts shadows, `share` (0–1) of it. */
  shade(beam: Beam | null, share: number, fields: Iterable<THREE.InstancedMesh>) {
    this.beam = beam;
    const v = new THREE.Vector3();
    for (const m of fields) {
      m.castShadow = false;
      if (!beam || !share) continue;
      const { center, radius } = m.boundingSphere!, along = v.subVectors(center, beam.at).dot(beam.dir), side = Math.sqrt(Math.max(0, v.lengthSq() - along * along));
      if (side * Math.cos(beam.half) - along * Math.sin(beam.half) > radius || along < -radius) continue;
      const near = Math.max(0, v.length() - radius);
      if (near > beam.range) continue;
      m.userData.casts = Math.round(m.userData.grass.n * share * THREE.MathUtils.clamp((SHADE[1] - near) / (SHADE[1] - SHADE[0]), 0, 1));
      m.castShadow = m.userData.casts > 0;
      m.userData.only = beam.camera; // for stillshadow.ts
    }
  }

  clear() {
    this.swings.clear();
  }

  /** Call every frame. `near` gives the tufts around a place; `wind` is where it blows to, metres per second, null without weather. */
  update(dt: number, wind: THREE.Vector3 | null, walkers: Walker[], near: (x: number, z: number) => Iterable<Tuft>) {
    this.blow(dt, wind);
    const push = new Map<Tuft, { x: number; z: number }>();
    for (const w of walkers) {
      const b = this.before.get(w.id) ?? w, sx = (w.x - b.x) / Math.max(dt, 1e-3), sz = (w.z - b.z) / Math.max(dt, 1e-3), speed = Math.hypot(sx, sz);
      for (const t of near(w.x, w.z)) {
        const dx = t.x - w.x, dz = t.z - w.z, d = Math.hypot(dx, dz), { reach, push: force } = t.def;
        if (d >= reach || !force || w.y > t.y + t.size + 0.1 || w.y < t.y - BODY) continue;
        // aside, and a little along with someone who is on the move
        const k = force * MOST * Math.min(1, (1 - d / reach) * 1.6), drag = speed > 0.1 && speed < 40 ? (0.4 * Math.min(1.5, speed / 6)) / speed : 0;
        const p = push.get(t) ?? { x: 0, z: 0 };
        p.x += k * ((d > 0.01 ? dx / d : 0) + sx * drag);
        p.z += k * ((d > 0.01 ? dz / d : 0) + sz * drag);
        push.set(t, p);
        if (!this.swings.has(t)) this.swings.set(t, { x: 0, z: 0, vx: 0, vz: 0 });
      }
    }
    this.before.clear();
    for (const { id, x, z } of walkers) this.before.set(id, { x, z });

    const steps = Math.max(1, Math.ceil(dt / STEP - 0.01)), h = dt / steps, touched = new Set<THREE.BufferAttribute>();
    for (const [t, s] of this.swings) {
      const to = push.get(t), much = to ? Math.max(1, Math.hypot(to.x, to.z) / MOST) : 1, tx = to ? to.x / much : 0, tz = to ? to.z / much : 0;
      // how soon the swinging dies out: 1 is at once. Held aside, it hardly swings
      const w = 2 * Math.PI * t.def.pace, damp = 0.03 ** t.def.wobble, c = 2 * w * (to ? Math.max(0.6, damp) : damp);
      for (let i = 0; i < steps; i++) {
        s.vx += (w * w * (tx - s.x) - c * s.vx) * h;
        s.vz += (w * w * (tz - s.z) - c * s.vz) * h;
        s.x += s.vx * h;
        s.z += s.vz * h;
      }
      const a = t.mesh.geometry.getAttribute('aPush') as THREE.BufferAttribute;
      if (!to && Math.hypot(s.x, s.z) < 0.004 && Math.hypot(s.vx, s.vz) < 0.004 * w) {
        this.swings.delete(t);
        a.setXY(t.i, 0, 0);
      } else a.setXY(t.i, s.x, s.z);
      touched.add(a);
    }
    for (const a of touched) a.needsUpdate = true;
  }

  private blow(dt: number, wind: THREE.Vector3 | null) {
    const k = 1 - Math.exp(-1.5 * dt);
    this.air.x += ((wind?.x ?? CALM.x) - this.air.x) * k;
    this.air.y += ((wind?.z ?? CALM.y) - this.air.y) * k;
    const s = this.air.length(), u = AIR.wind.value;
    if (s > 0.01) Object.assign(u, { x: this.air.x / s, y: this.air.y / s });
    updateHeat(dt, s);
    u.z = (1.6 * s) / (s + 6);
    u.w = 0.1 + (0.5 * s) / (s + 4);
    AIR.phase.value = (AIR.phase.value + dt * (1.2 + 0.35 * s)) % (Math.PI * 10);
  }
}

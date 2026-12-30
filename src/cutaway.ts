import * as THREE from 'three';
import { LOOK } from './quality';
import { GROUND_MIN } from './sculpt';

/** A hole in what hides the player. Things only have the shader for it while `open`: it costs a lot, as the graphics card can't skip hidden pixels then. */
export interface Hole {
  at: { value: THREE.Vector3 };
  y: { value: number };
  r: { value: number };
  open: boolean;
  /** Its edge is soft: up to this share of `r` nothing is drawn, and from there on more and more. */
  soft?: number;
}
/**
 * While the player is in a tunnel, everything above `y` in a cone from the camera to
 * the player, where it is `r` metres wide to each side, isn't drawn, so the tunnel can be seen from above. With `cap`
 * one doesn't see on through the inside of what is cut open: it is filled with darkness.
 */
export const cut = { at: { value: new THREE.Vector3() }, y: { value: 0 }, r: { value: 0 }, cap: { value: 0 }, open: false };
/** Trees between the camera and the player are drawn with a hole in them, like `cut` does it for tunnels, but with a soft edge. */
export const treeCut: Hole = { at: cut.at, y: { value: 0 }, r: { value: 0 }, open: false, soft: 0.74 };
const BEHIND = 4; // what is behind the player hides nothing: the hole is this much flatter there

const axis = new THREE.Vector3(), off = new THREE.Vector3();
/** Is a point of a tree in the hole, up to the middle of its soft edge? The same as in the shader below. */
export function inTreeCut(p: THREE.Vector3, eye: THREE.Vector3): boolean {
  if (p.y <= treeCut.y.value) return false;
  const far = axis.copy(eye).sub(treeCut.at.value).length(), along = off.copy(p).sub(treeCut.at.value).dot(axis.divideScalar(far));
  off.addScaledVector(axis, along < 0 ? (BEHIND - 1) * along : -along);
  return off.length() < treeCut.r.value * (1 - Math.max(along, 0) / far) * ((1 + treeCut.soft!) / 2);
}

// what is lit or laid over the picture later knows it by its alpha, see water.ts
const DARK = 'gl_FragColor = vec4(0.004, 0.0035, 0.003, -1.0);';

/** Below all ground, for when one looks down into it. */
export const bedrock = new THREE.Mesh(new THREE.PlaneGeometry(800, 800).rotateX(-Math.PI / 2).translate(0, GROUND_MIN - 2, 0), new THREE.MeshBasicMaterial());
bedrock.material.onBeforeCompile = (s) => {
  s.fragmentShader = s.fragmentShader.replace('#include <dithering_fragment>', DARK);
};
bedrock.visible = false;

const levels = { value: 1 }; // how many steps from nothing to all one pixel can show
const known = new WeakMap<THREE.Material, { solid: boolean; thin: boolean; own: THREE.Material['onBeforeCompile']; key: string; by: Hole }>();
/** Is it the outside of something massive that hides what is behind it? */
export const isSolid = (m: THREE.Material) => !!known.get(m)?.solid && !known.get(m)!.thin;

/** Which of its two shaders a material uses. three.js keeps both. */
function withHoles(mat: THREE.Material, solid: boolean, open: boolean, soft: boolean) {
  const { HOLES: _, ...rest } = mat.defines ?? {};
  mat.defines = open ? { ...rest, HOLES: '' } : rest;
  if (solid) mat.side = open ? THREE.DoubleSide : THREE.FrontSide;
  if (soft) {
    // the alpha says how many of the samples of a pixel are drawn. The picture keeps its own alpha, which means something else, see motion.ts
    mat.alphaToCoverage = open;
    mat.blending = open ? THREE.CustomBlending : THREE.NormalBlending;
    Object.assign(mat, { blendSrc: THREE.OneFactor, blendDst: THREE.ZeroFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneFactor, blendEquationAlpha: THREE.MaxEquation });
  }
  mat.needsUpdate = true;
}
/** Does a material draw the soft edge? One without colour only has to leave it out. */
const isSoft = (mat: THREE.Material, by: Hole) => !!by.soft && mat.colorWrite;

const HARD = `float grain = fract(sin(dot(floor(gl_FragCoord.xy / 2.0), vec2(12.9898, 78.233))) * 43758.5453);
          float along = max(dot(q, d), 0.0);
          if (length(q - d * along) < uCutR * (1.0 - along / distance(cameraPosition, uCutAt)) * (1.0 - 0.2 * grain)) discard;`;
/** All leaves behind each other in a pixel are left out alike, so one sees through all of them. */
const soft = (from: number, drawn: boolean) => `float along = dot(q, d);
          q -= d * (along < 0.0 ? ${(1 - BEHIND).toFixed(1)} * along : along);
          there = smoothstep(${from.toFixed(2)}, 1.0, length(q) / max(0.001, uCutR * (1.0 - max(along, 0.0) / distance(cameraPosition, uCutAt))));
          ${drawn ? `float grain = fract(52.9829189 * fract(dot(floor(gl_FragCoord.xy), vec2(0.06711056, 0.00583715))));
          there = floor(there * uCutLevels + grain * 0.999) / uCutLevels;
          if (there <= 0.0) discard;` : 'if (there < 1.0) discard;'}`;

/** Makes a material take part. `key` must differ between materials with different shaders. `solid`: it is the outside of something massive. */
export function cutaway<T extends THREE.Material>(mat: T, key: string, by: Hole = cut, solid = false): T {
  const own = mat.onBeforeCompile;
  let open = false;
  known.set(mat, { solid, thin: false, own, key, by });
  if (solid) mat.shadowSide = THREE.BackSide;
  mat.onBeforeRender = () => {
    levels.value = LOOK.samples || 1;
    if (open !== by.open) withHoles(mat, solid, (open = by.open), isSoft(mat, by));
  };
  mat.onBeforeCompile = (s, r) => {
    own.call(mat, s, r);
    Object.assign(s.uniforms, { uCutAt: by.at, uCutY: by.y, uCutR: by.r, uCutCap: cut.cap, uCutLevels: levels });
    s.vertexShader = `#ifdef HOLES\nvarying vec3 vCut;\n#endif\n${s.vertexShader}`
      .replace('#include <project_vertex>', `#include <project_vertex>
        #ifdef HOLES
        vec4 cutAt = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          cutAt = instanceMatrix * cutAt;
        #endif
        vCut = (modelMatrix * cutAt).xyz;
        #endif`);
    s.fragmentShader = `#ifdef HOLES\nvarying vec3 vCut; uniform vec3 uCutAt; uniform float uCutY, uCutR, uCutCap, uCutLevels;\n#endif\n${s.fragmentShader}`
      .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
        #ifdef HOLES
        ${solid ? 'if (!gl_FrontFacing && uCutCap < 0.5) discard;' : ''}
        float there = 1.0;
        if (uCutR > 0.0 && vCut.y > uCutY) {
          vec3 q = vCut - uCutAt, d = normalize(cameraPosition - uCutAt);
          ${by.soft ? soft(by.soft, isSoft(mat, by)) : HARD}
        }
        #endif`);
    if (isSoft(mat, by)) s.fragmentShader = s.fragmentShader.replace('#include <dithering_fragment>', '#include <dithering_fragment>\n#ifdef HOLES\ngl_FragColor.a = there;\n#endif');
    if (solid) s.fragmentShader = s.fragmentShader.replace('#include <dithering_fragment>', `#include <dithering_fragment>\n#ifdef HOLES\nif (!gl_FrontFacing) ${key === 'ground' ? DARK : 'gl_FragColor = vec4(diffuse * 0.12, -1.0);'}\n#endif`);
  };
  mat.customProgramCacheKey = () => `cutaway-${key}`;
  return mat;
}

/**
 * The same material for something that comes or goes: `at` is the share of its pixels that are there, or below 0 that of those
 * that aren't. With one minus the other, two versions of a thing make up a whole picture.
 */
export function fading<T extends THREE.Material>(mat: T, at: { value: number }): T {
  const { own, key, by, solid } = known.get(mat)!, m = mat.clone();
  m.onBeforeCompile = (s, r) => {
    own.call(m, s, r);
    s.uniforms.uThere = at;
    s.fragmentShader = `uniform float uThere;\n${s.fragmentShader}`.replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
      float grit = fract(52.9829189 * fract(dot(floor(gl_FragCoord.xy), vec2(0.06711056, 0.00583715))));
      if (uThere < 0.0 ? grit < 1.0 + uThere : grit >= uThere) discard;`);
  };
  cutaway(m, `${key}-fading`, by, solid);
  known.get(m)!.thin = true;
  m.userData.as = mat.id;
  return m;
}

/**
 * Opens and closes the holes. Their shaders are made in the background soon after a level was
 * started, so the game doesn't stop at the first tunnel. A hole that comes before they are done waits for them, but not long.
 */
export class Holes {
  private ready = ''; // the lights for which the shaders are done
  private busy = '';
  private twins: THREE.Material[] = []; // materials that keep these shaders
  private calm = 0;
  private waits = 0;
  /** Make the shaders at once. */
  hurry = false;
  /** They are there. */
  done = false;

  constructor(private readonly renderer: THREE.WebGLRenderer, private readonly scene: THREE.Scene, private readonly camera: THREE.Camera) {}

  /** Call every frame. `lights`: how many cast shadows, as each number has shaders of its own. `target` is where the scene is drawn. */
  update(dt: number, lights: string, target: THREE.WebGLRenderTarget) {
    const wanted = cut.r.value > 0 || treeCut.r.value > 0;
    this.waits = this.ready !== lights && wanted ? this.waits + dt : 0;
    if (this.waits > 2) this.ready = lights;
    const done = (this.done = this.ready === lights);
    this.calm = done || this.busy ? 0 : this.calm + dt;
    if (!done && !this.busy && (wanted || this.hurry || this.calm > 1.5)) this.prepare(lights, target);
    // once open they stay open: other lights stop the game for all shaders anyway
    if (!done && !cut.open) cut.r.value = cut.cap.value = 0;
    if (!done && !treeCut.open) treeCut.r.value = 0;
    if (!cut.r.value) bedrock.visible = false;
    this.set();
  }

  /** Without waiting, for when they were closed. */
  set() {
    cut.open = cut.r.value > 0;
    treeCut.open = treeCut.r.value > 0;
  }

  private prepare(lights: string, target: THREE.WebGLRenderTarget) {
    const all = new THREE.Object3D(), have = new Set<string>(), twins: THREE.Material[] = [];
    this.scene.traverse((o) => {
      const { material: m, geometry } = o as THREE.Mesh<THREE.BufferGeometry, THREE.Material>, k = m && known.get(m);
      if (!k) return;
      const many = (o as THREE.InstancedMesh).isInstancedMesh ? (o as THREE.InstancedMesh) : null, { map, vertexColors } = m as THREE.MeshLambertMaterial;
      const key = [m.type, m.customProgramCacheKey(), vertexColors, !!map, m.transparent, !!many, !!many?.instanceColor].join();
      if (have.has(key)) return;
      have.add(key);
      const t = m.clone();
      t.onBeforeCompile = m.onBeforeCompile;
      t.customProgramCacheKey = m.customProgramCacheKey;
      t.defines = { ...m.defines };
      withHoles(t, k.solid, true, isSoft(m, k.by));
      twins.push(t);
      const mesh = many ? new THREE.InstancedMesh(geometry, t, 1) : new THREE.Mesh(geometry, t);
      if (many) (mesh as THREE.InstancedMesh).instanceColor = many.instanceColor;
      all.add(mesh);
    });
    this.busy = lights;
    const was = this.renderer.getRenderTarget();
    this.renderer.setRenderTarget(target);
    const made = this.renderer.compileAsync(all, this.camera, this.scene);
    this.renderer.setRenderTarget(was);
    void made.then(() => {
      for (const m of this.twins) m.dispose();
      this.twins = twins;
      this.ready = lights;
      this.busy = '';
    });
  }
}

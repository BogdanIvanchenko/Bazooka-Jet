import * as THREE from 'three';
import { MINE } from './config';
import { DEPTH, pass } from './pass';

const MOVERS = 8; // characters that are blurred by their own movement
const SHUTTER = 1 / 48; // seconds that a film camera leaves open: strength 100%
const CUT = 1.5; // metres in one frame: that is a jump to somewhere else

/** Somebody who moves by himself: his feet, and where he faces. */
export interface Mover { id: number; at: THREE.Vector3; yaw: number }

/**
 * How `Dashes`, the crosshair and other marks are drawn, so that they stay sharp: they take what covers them away
 * from the alpha of the picture, which nothing else does. Water is `WET` there.
 */
export const SHARP_MARK = {
  blending: THREE.CustomBlending, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendEquation: THREE.AddEquation,
  blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneFactor, blendEquationAlpha: THREE.ReverseSubtractEquation,
} as const;
export const WET = 64;

/**
 * Motion blur. From the depth it finds out where everything was on the screen a moment before, as the camera moved on, and
 * smears it along that way. Characters move by themselves, so the one the camera goes along with stays sharp. It
 * lasts as long as a shutter would be open, not a frame, so it looks the same at any number of frames per second.
 */
export class Motion {
  readonly out = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false });
  /** For each pixel: its way over the screen, how far away it is, and whether it is a mark that stays sharp. */
  private readonly ways = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
  private readonly eye = new THREE.Vector3();
  private readonly view = new THREE.Matrix4(); // of the camera now, without shaking
  private readonly wasEye = new THREE.Vector3(Infinity, 0, 0);
  private readonly wasView = new THREE.Matrix4();
  private readonly was = new Map<number, { at: THREE.Vector3; yaw: number }>();
  private ready = false; // the shaders have been used once, so that the first step doesn't have to wait for them

  private readonly wayMat = pass(/* glsl */ `
    varying vec2 vUv; uniform sampler2D tMarks; uniform mat4 uWorld, uNow, uWas; uniform float uScale, uLongest, uAspect;
    uniform vec4 uAt[${MOVERS}], uMoved[${MOVERS}]; uniform int uCount;
    ${DEPTH}
    void main() {
      vec3 V = viewPos(vUv);
      float a = textureLod(tMarks, vUv, 0.0).a, mark = a > ${(WET / 2).toFixed(1)} ? ${WET.toFixed(1)} - a : a < -0.01 ? 0.0 : 1.0 - a;
      gl_FragColor = vec4(0.0, 0.0, -V.z, clamp(mark, 0.0, 1.0));
      if (mark > 0.05) return;
      vec4 P = uWorld * vec4(V, 1.0), before = P;
      if (textureLod(tDepth, vUv, 0.0).r < 1.0) for (int i = 0; i < uCount; i++) {
        vec3 d = P.xyz - uAt[i].xyz;
        if (d.y < 0.03 || d.y > 2.3) continue;
        float in_ = 1.0 - smoothstep(0.7, 1.1, length(d.xz)), s = sin(uAt[i].w), c = cos(uAt[i].w);
        // where this part of him was: turned back, and moved back
        before.xyz = mix(before.xyz, uAt[i].xyz - uMoved[i].xyz + vec3(c * d.x - s * d.z, d.y, s * d.x + c * d.z), in_);
      }
      vec4 now = uNow * P, old = uWas * before;
      if (now.w < 0.01 || old.w < 0.01) return;
      vec2 way = (now.xy / now.w - old.xy / old.w) * 0.5 * uScale;
      float trail = length(way * vec2(uAspect, 1.0));
      gl_FragColor.xy = way * min(1.0, uLongest / max(trail, 1e-6));
    }`, {
    tMarks: { value: null }, tDepth: { value: null }, uInv: { value: null }, uWorld: { value: null }, uNow: { value: new THREE.Matrix4() }, uWas: { value: new THREE.Matrix4() },
    uScale: { value: 0 }, uLongest: { value: 0 }, uAspect: { value: 1 }, uCount: { value: 0 },
    uAt: { value: Array.from({ length: MOVERS }, () => new THREE.Vector4()) }, uMoved: { value: Array.from({ length: MOVERS }, () => new THREE.Vector4()) },
  });
  private readonly smearMat = pass(/* glsl */ `
    varying vec2 vUv; uniform sampler2D tMap, tWays; uniform vec2 uSize;
    void main() {
      vec4 own = textureLod(tWays, vUv, 0.0);
      vec3 c = textureLod(tMap, vUv, 0.0).rgb;
      gl_FragColor = vec4(c, 1.0);
      float reach = length(own.xy * uSize) * 0.5; // pixels to each side
      if (reach < 0.3) return;
      float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5, all = 1.0;
      for (int i = -4; i <= 4; i++) {
        if (i == 0) continue;
        float k = (float(i) + jitter) / 4.5;
        vec2 uv = vUv + own.xy * 0.5 * k;
        if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) continue;
        vec4 way = textureLod(tWays, uv, 0.0);
        float w = 1.0 - way.w;
        // something in front that doesn't move as far leaves no trail here
        if (way.z < own.z * 0.95 - 0.1) w *= min(1.0, length(way.xy * uSize) * 0.5 / max(abs(k) * reach, 0.5));
        c += min(textureLod(tMap, uv, 0.0).rgb, vec3(20.0)) * w;
        all += w;
      }
      gl_FragColor.rgb = c / all;
    }`, { tMap: { value: null }, tWays: { value: this.ways.texture }, uSize: { value: new THREE.Vector2() } });

  resize(w: number, h: number) {
    this.out.setSize(w, h);
    this.ways.setSize(w, h);
  }

  /** Where the camera is before explosions and shots shake it: shaking doesn't blur, or one couldn't aim. */
  hold(camera: THREE.PerspectiveCamera) {
    camera.updateMatrixWorld();
    this.eye.setFromMatrixPosition(camera.matrixWorld);
    this.view.copy(camera.matrixWorldInverse);
  }

  /** Call every frame, after hold(). False if nothing moved enough to be seen. */
  prepare(camera: THREE.PerspectiveCamera, movers: Mover[], dt: number): boolean {
    const u = this.wayMat.uniforms, { motion } = MINE, on = motion.on === 'on' && motion.power > 0 && motion.longest > 0;
    let moved = this.eye.distanceTo(this.wasEye), some = false;
    const cut = !(moved < CUT) || dt <= 0;
    if (on && !cut) {
      const a = this.view.elements, b = this.wasView.elements;
      for (let i = 0; i < 11; i++) moved = Math.max(moved, Math.abs(a[i] - b[i]));
      some = moved > 1e-4;
      const near = movers.length > MOVERS ? [...movers].sort((p, q) => p.at.distanceToSquared(this.eye) - q.at.distanceToSquared(this.eye)).slice(0, MOVERS) : movers;
      near.forEach(({ id, at, yaw }, i) => {
        const was = this.was.get(id), far = was ? was.at.distanceTo(at) : Infinity, go = far < CUT, turn = go ? Math.atan2(Math.sin(was!.yaw - yaw), Math.cos(was!.yaw - yaw)) : 0;
        // turned by −turn, as the shader's x and z go the other way round
        u.uAt.value[i].set(at.x, at.y, at.z, -turn);
        if (go) u.uMoved.value[i].set(at.x - was!.at.x, at.y - was!.at.y, at.z - was!.at.z, 0);
        else u.uMoved.value[i].set(0, 0, 0, 0);
        some ||= go && (far > 1e-3 || Math.abs(turn) > 1e-3);
      });
      u.uCount.value = near.length;
      u.uNow.value.multiplyMatrices(camera.projectionMatrix, this.view);
      u.uWas.value.multiplyMatrices(camera.projectionMatrix, this.wasView);
      u.uScale.value = ((motion.power / 100) * SHUTTER) / dt;
      u.uLongest.value = motion.longest / 100;
      u.uAspect.value = camera.aspect;
    }
    this.wasEye.copy(this.eye);
    this.wasView.copy(this.view);
    this.was.clear();
    for (const { id, at, yaw } of movers) this.was.set(id, { at: at.clone(), yaw });
    if (!on) return false;
    if (!this.ready) {
      this.ready = true;
      if (!some) u.uScale.value = 0;
      return true;
    }
    return some;
  }

  /** The next picture has nothing to do with the last one. */
  forget() {
    this.wasEye.setX(Infinity);
    this.was.clear();
  }

  /** Blurs `from` into `out`. The alpha of `marks` says what stays sharp. */
  update(run: (m: THREE.ShaderMaterial, to: THREE.WebGLRenderTarget) => void, from: THREE.WebGLRenderTarget, marks: THREE.WebGLRenderTarget, depth: THREE.Texture | null, camera: THREE.PerspectiveCamera) {
    const u = this.wayMat.uniforms, s = this.smearMat.uniforms;
    u.tMarks.value = marks.texture;
    u.tDepth.value = depth;
    u.uInv.value = camera.projectionMatrixInverse;
    u.uWorld.value = camera.matrixWorld;
    run(this.wayMat, this.ways);
    s.tMap.value = from.texture;
    s.uSize.value.set(from.width, from.height);
    run(this.smearMat, this.out);
  }
}

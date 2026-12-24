import * as THREE from 'three';
import type { LightingDef, WaterDef } from './leveldata';
import { LAMPS, hazeLamps, sunWay } from './light';
import { DEPTH, NOISE, pass } from './pass';

/**
 * The water surface: a level plane over the whole arena, drawn on top of the finished scene. What
 * lies under it is tinted by how much water is in front of it; the reflection is the scene drawn
 * once more from below the surface. Things that leave no trace in the depth (marks, trails, tracers)
 * would seem to be under water, so post.ts draws them after it.
 */
export class Water {
  readonly mat = pass(/* glsl */ `
    varying vec2 vUv; uniform sampler2D tMap, tMirror, tMirrorDepth; uniform mat4 uWorld, uMirror;
    uniform vec3 uEye, uTint, uSky, uSunLight, uSunWay; uniform float uLevel, uHalf, uMurk, uWaves, uShine, uTime;
    ${DEPTH}
    ${NOISE}
    ${LAMPS}
    float swell(vec2 p) {
      return noise(vec3(p * 0.9 + uTime * vec2(0.25, 0.12), uTime * 0.3)) + 0.45 * noise(vec3(p * 2.7 - uTime * vec2(0.2, 0.42), uTime * 0.55 + 9.0));
    }
    void main() {
      gl_FragColor = vec4(textureLod(tMap, vUv, 0.0).rgb, 1.0);
      gl_FragDepth = textureLod(tDepth, vUv, 0.0).r; // for what is drawn on top afterwards
      vec3 to = mat3(uWorld) * viewPos(vUv);
      float end = length(to);
      vec3 dir = to / end;
      float t = (uLevel - uEye.y) / min(dir.y, -1e-4);
      vec3 P = uEye + dir * t;
      if (dir.y > -1e-3 || t <= 0.0 || t >= end || max(abs(P.x), abs(P.z)) > uHalf) return;

      float s = swell(P.xz), e = 0.06;
      vec2 slope = vec2(swell(P.xz + vec2(e, 0.0)) - s, swell(P.xz + vec2(0.0, e)) - s) / e * 0.22 * uWaves;
      vec3 N = normalize(vec3(-slope.x, 1.0, -slope.y));

      // what is under water, bent by the waves
      float deep = (end - t) * -dir.y;
      vec2 uv = vUv + slope * 0.05 * min(deep, 1.0);
      float far = length(viewPos(uv));
      if (far <= t) { uv = vUv; far = end; } // that is something in front of the water
      far = min(far, t + 40.0);
      vec3 under = textureLod(tMap, uv, 0.0).rgb;
      vec3 soak = exp(-(far - t) * uMurk * (1.15 - uTint));
      vec3 light = uSky + uSunLight * max(uSunWay.y, 0.0);
      for (int i = 0; i < int(uCount); i++) {
        vec3 v = P - uLamp[i * 3].xyz;
        float d2 = dot(v, v), r = uLamp[i * 3].w;
        if (d2 < r * r) light += uLamp[i * 3 + 1].rgb * beam(i, P) * 0.09 / (d2 + 0.5);
      }
      vec3 c = under * soak + uTint * light * (1.0 - exp(-(far - t) * uMurk));

      // mirror image; the steeper the look, the weaker
      float face = max(dot(-dir, N), 0.0), mirror = clamp(uShine * (0.22 + 0.9 * pow(1.0 - face, 3.0)), 0.0, 1.0);
      vec4 m = uMirror * vec4(P, 1.0);
      vec2 at = clamp(m.xy / m.w * 0.5 + 0.5 + slope * 0.09, 0.001, 0.999);
      vec3 image = min(textureLod(tMirror, at, 0.0).rgb, vec3(12.0));
      if (textureLod(tMirrorDepth, at, 0.0).r >= 1.0) image += uSky * 1.6;
      vec3 R = reflect(dir, N);
      image += uSunLight * 14.0 * pow(max(dot(R, uSunWay), 0.0), 240.0);
      c = mix(c, image, mirror);

      // foam where it is shallow
      float edge = 0.05 + 0.1 * uWaves * noise(vec3(P.xz * 3.0, uTime * 0.5));
      float foam = (1.0 - smoothstep(edge * 0.5, edge, deep)) * smoothstep(0.35, 0.6, noise(vec3(P.xz * 7.0 + uTime * 0.2, uTime * 0.4)));
      c = mix(c, light * 2.2, foam * 0.55 * min(1.0, uWaves * 2.0));
      gl_FragColor = vec4(c, 0.0);
    }`, {
    tMap: { value: null }, tDepth: { value: null }, uInv: { value: null }, tMirror: { value: null }, tMirrorDepth: { value: null },
    uWorld: { value: null }, uMirror: { value: new THREE.Matrix4() }, uEye: { value: null }, uTint: { value: new THREE.Color() }, uSky: { value: new THREE.Color() },
    uSunLight: { value: new THREE.Color() }, uSunWay: { value: new THREE.Vector3() }, uLevel: { value: 0 }, uHalf: { value: 0 }, uMurk: { value: 1 }, uWaves: { value: 1 },
    uShine: { value: 1 }, uTime: { value: 0 }, uLamp: { value: hazeLamps.data }, uCount: { value: 0 },
  });
  constructor() {
    Object.assign(this.mat, { depthTest: true, depthFunc: THREE.AlwaysDepth, depthWrite: true });
  }

  private readonly target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthTexture: new THREE.DepthTexture(1, 1, THREE.UnsignedIntType) });
  private readonly eye = new THREE.PerspectiveCamera();

  resize(w: number, h: number) {
    this.target.setSize(Math.max(1, Math.ceil(w / 2)), Math.max(1, Math.ceil(h / 2)));
  }

  /** Draws the mirror image and sets the material up. Call after the scene itself, which draws the shadows. */
  prepare(r: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera, def: LightingDef, water: WaterDef, half: number, from: THREE.WebGLRenderTarget) {
    const eye = this.eye, u = this.mat.uniforms, flip = (v: THREE.Vector3) => v.setY(2 * water.level - v.y);
    camera.updateMatrixWorld();
    const p = new THREE.Vector3().setFromMatrixPosition(camera.matrixWorld);
    const ahead = camera.getWorldDirection(new THREE.Vector3()).add(p), up = new THREE.Vector3(0, 1, 0).transformDirection(camera.matrixWorld);
    eye.position.copy(flip(p.clone()));
    eye.up.set(up.x, -up.y, up.z);
    eye.lookAt(flip(ahead));
    eye.near = camera.near;
    eye.far = camera.far;
    eye.updateMatrixWorld();
    // the near side of what it sees is the water, so nothing below shows up (Lengyel's oblique near plane)
    const e = eye.projectionMatrix.copy(camera.projectionMatrix).elements;
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -water.level + 0.01).applyMatrix4(eye.matrixWorldInverse);
    const clip = new THREE.Vector4(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant);
    const q = new THREE.Vector4((Math.sign(clip.x) + e[8]) / e[0], (Math.sign(clip.y) + e[9]) / e[5], -1, (1 + e[10]) / e[14]);
    clip.multiplyScalar(2 / clip.dot(q));
    [e[2], e[6], e[10], e[14]] = [clip.x, clip.y, clip.z + 1, clip.w];
    eye.projectionMatrixInverse.copy(eye.projectionMatrix).invert();

    const auto = r.shadowMap.autoUpdate;
    r.shadowMap.autoUpdate = false;
    r.setRenderTarget(this.target);
    r.render(scene, eye);
    r.shadowMap.autoUpdate = auto;

    u.tMap.value = from.texture;
    u.tDepth.value = from.depthTexture;
    u.uInv.value = camera.projectionMatrixInverse;
    u.uWorld.value = camera.matrixWorld;
    u.uEye.value = camera.position;
    u.tMirror.value = this.target.texture;
    u.tMirrorDepth.value = this.target.depthTexture;
    u.uMirror.value.multiplyMatrices(camera.projectionMatrix, eye.matrixWorldInverse);
    u.uTint.value.set(water.color);
    u.uSky.value.set(def.ambientColor).multiplyScalar(0.16 * def.ambient);
    u.uSunLight.value.set(def.sunColor).multiplyScalar(0.16 * def.sun);
    sunWay(def, u.uSunWay.value).negate();
    u.uLevel.value = water.level;
    u.uHalf.value = half;
    u.uMurk.value = 3.5 * 0.05 ** water.clarity;
    u.uWaves.value = water.waves;
    u.uShine.value = water.shine;
    u.uTime.value = performance.now() / 1000;
    u.uCount.value = hazeLamps.count;
  }
}

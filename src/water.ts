import * as THREE from 'three';
import type { LightingDef, WaterDef } from './leveldata';
import { lampUniforms } from './lampmap';
import { LAMPS, sunWay } from './light';
import { FOAM, shoreMap } from './foam';
import { WET } from './motion';
import { DEPTH, NOISE, pass } from './pass';

/**
 * The water surface: columns of voxels over the whole arena that go up and down with the waves, found by
 * following each line of sight through them, and drawn on top of the finished scene. What
 * lies under it is tinted by how much water is in front of it; the reflection is the scene drawn
 * once more from below the surface. Things that leave no trace in the depth (marks, trails, tracers)
 * would seem to be under water, so post.ts draws them after it.
 */
export class Water {
  readonly mat = pass(/* glsl */ `
    varying vec2 vUv; uniform sampler2D tMap, tMirror, tMirrorDepth; uniform mat4 uWorld, uMirror;
    uniform vec3 uEye, uTint, uSky, uSunLight, uSunWay; uniform float uOpen, uLevel, uHalf, uMurk, uWaves, uShine, uTime, uVox, uFoam, uFoamWide;
    uniform vec3 uFoamColor; uniform sampler2D uShore; uniform vec2 uShoreK;
    ${DEPTH}
    ${NOISE}
    ${LAMPS}
    float swell(vec2 p) {
      return noise(vec3(p * 0.9 + uTime * vec2(0.25, 0.12), uTime * 0.3)) + 0.45 * noise(vec3(p * 2.7 - uTime * vec2(0.2, 0.42), uTime * 0.55 + 9.0));
    }
    ${FOAM}
    float flatter; // far away, where voxels are smaller than pixels
    float shoreAt(vec2 p) {
      vec2 uv = (p + uShoreK.x) * 4.0 / max(uShoreK.y, 1.0);
      return uShoreK.y < 1.0 || max(abs(uv.x - 0.5), abs(uv.y - 0.5)) > 0.5 ? 9.0 : textureLod(uShore, uv, 0.0).r * 4.0;
    }
    /** Height of the voxels in a column over the still water, and how much foam is on them. */
    vec2 column(vec2 cell) {
      vec2 p = (cell + 0.5) * uVox;
      float foam = foamOn(p, shoreAt(p), uFoamWide, uFoam, uTime), step_ = uVox * 0.5;
      float h = floor((swell(p) - 0.72) * (0.1 + uVox * 1.1) * 1.5 * uWaves / step_ + 0.5) * step_;
      return vec2((h + foam * step_ * 0.7) * flatter, foam);
    }
    void main() {
      gl_FragColor = vec4(textureLod(tMap, vUv, 0.0).rgb, 1.0);
      gl_FragDepth = textureLod(tDepth, vUv, 0.0).r; // for what is drawn on top afterwards
      if (textureLod(tMap, vUv, 0.0).a < -0.5) return; // the inside of a hill that is cut open
      vec3 to = mat3(uWorld) * viewPos(vUv);
      float end = length(to);
      vec3 dir = to / end;
      float t = (uLevel - uEye.y) / min(dir.y, -1e-4);
      vec3 P = uEye + dir * t;
      if (dir.y > -1e-3 || t <= 0.0 || t >= end || max(abs(P.x), abs(P.z)) > uHalf) return;

      // from the highest wave down through the columns
      flatter = 1.0 - smoothstep(45.0, 90.0, t);
      float high = ((0.1 + uVox * 1.1) * 1.1 * uWaves + uVox * 0.6) * flatter;
      t = (uLevel + high - uEye.y) / dir.y;
      vec2 at0 = (uEye.xz + dir.xz * t) / uVox, cell = floor(at0), way = sign(dir.xz), per = uVox / max(abs(dir.xz), 1e-5);
      vec2 next = t + (way * (cell - at0) + max(way, 0.0)) * per, wet = vec2(0.0);
      vec3 N = vec3(0.0, 1.0, 0.0);
      bool side = false;
      vec2 from = vec2(0.0);
      for (int i = 0; i < 48; i++) {
        wet = column(cell);
        float top = uLevel + wet.x;
        if (i > 0 && uEye.y + dir.y * t < top) { side = true; N = vec3(-from.x, 0.0, -from.y); break; }
        float down = (top - uEye.y) / dir.y, edge = min(next.x, next.y);
        if (down <= edge || i == 47) { t = down; break; }
        t = edge;
        from = next.x < next.y ? vec2(way.x, 0.0) : vec2(0.0, way.y);
        cell += from; next += abs(from) * per;
      }
      if (t >= end) return;
      P = uEye + dir * t;
      vec2 mid = (cell + 0.5) * uVox;
      float s = swell(mid), e = 0.06, own = foamHash(cell), foam = wet.y;
      vec2 slope = vec2(swell(mid + vec2(e, 0.0)) - s, swell(mid + vec2(0.0, e)) - s) / e * 0.22 * uWaves;
      if (!side) N = normalize(vec3(-slope.x, 1.0, -slope.y));

      // what is under water, bent by the waves
      float deep = (end - t) * -dir.y;
      vec2 uv = vUv + slope * 0.05 * min(deep, 1.0);
      float far = length(viewPos(uv));
      if (far <= t) { uv = vUv; far = end; } // that is something in front of the water
      far = min(far, t + 40.0);
      vec3 under = textureLod(tMap, uv, 0.0).rgb;
      vec3 soak = exp(-(far - t) * uMurk * (1.15 - uTint));
      vec3 light = uSky + uSunLight * max(uSunWay.y, 0.0) + lampsLight(P, 0.5) * 0.09;
      vec3 c = under * soak + uTint * light * (1.0 - exp(-(far - t) * uMurk));
      // every voxel has a tone of its own, lighter on the waves
      float tone = floor(clamp(own * 0.45 + (s - 0.45) * 1.0, 0.0, 0.999) * 4.0) / 3.0;
      c = c * mix(0.78, 1.12, tone) + uTint * light * 0.32 * tone * tone;
      if (side) c *= abs(N.x) > 0.5 ? 0.72 : 0.84;

      // mirror image; the steeper the look, the weaker
      float face = max(dot(-dir, N), 0.0), mirror = side ? 0.0 : clamp(uShine * (0.22 + 0.9 * pow(1.0 - face, 3.0)), 0.0, 1.0);
      vec4 m = uMirror * vec4(mid.x, uLevel, mid.y, 1.0);
      vec2 at = clamp(m.xy / m.w * 0.5 + 0.5 + slope * 0.09, 0.001, 0.999);
      vec3 image = min(textureLod(tMirror, at, 0.0).rgb, vec3(12.0));
      if (textureLod(tMirrorDepth, at, 0.0).r >= 1.0) image += uSky * uOpen;
      vec3 R = reflect(dir, N);
      // glints on single voxels
      float glint = foamHash(cell + floor(uTime * 1.5 + own * 7.0));
      image += uSunLight * (14.0 * pow(max(dot(R, uSunWay), 0.0), 240.0) + 5.0 * step(0.985, glint) * uWaves);
      c = mix(c, image, mirror);

      c = mix(c, uFoamColor * light * (side ? 1.9 : 2.7) * (0.88 + 0.12 * own), foam * 0.92);
      gl_FragColor = vec4(c, ${WET.toFixed(1)});
    }`, {
    tMap: { value: null }, tDepth: { value: null }, uInv: { value: null }, tMirror: { value: null }, tMirrorDepth: { value: null },
    uWorld: { value: null }, uMirror: { value: new THREE.Matrix4() }, uEye: { value: null }, uTint: { value: new THREE.Color() }, uSky: { value: new THREE.Color() },
    uSunLight: { value: new THREE.Color() }, uSunWay: { value: new THREE.Vector3() }, uOpen: { value: 0 }, uLevel: { value: 0 }, uHalf: { value: 0 }, uMurk: { value: 1 }, uWaves: { value: 1 },
    uShine: { value: 1 }, uTime: { value: 0 }, ...lampUniforms,
    ...shoreMap, uVox: { value: 0.25 }, uFoam: { value: 0 }, uFoamWide: { value: 1 }, uFoamColor: { value: new THREE.Color() },
  });
  private readonly start = performance.now();
  constructor() {
    Object.assign(this.mat, { depthTest: true, depthFunc: THREE.AlwaysDepth, depthWrite: true });
  }

  private readonly target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthTexture: new THREE.DepthTexture(1, 1, THREE.UnsignedIntType) });
  private readonly eye = new THREE.PerspectiveCamera();

  /** Draws something in which all is simpler than it is, as waves blur the mirror image anyway. */
  simpler: (eye: THREE.Vector3, draw: () => void) => void = (_, draw) => draw();

  resize(w: number, h: number) {
    this.target.setSize(Math.max(1, Math.ceil(w)), Math.max(1, Math.ceil(h)));
  }

  /** Draws the mirror image and sets the material up. Call after the scene itself, which draws the shadows. */
  prepare(r: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera, def: LightingDef, water: WaterDef, half: number, from: THREE.WebGLRenderTarget, open: boolean) {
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
    this.simpler(camera.position, () => r.render(scene, eye));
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
    u.uOpen.value = open ? 0 : 1.6; // without a sky, some light comes from where nothing is
    u.uLevel.value = water.level;
    u.uHalf.value = half;
    u.uMurk.value = 3.5 * 0.05 ** water.clarity;
    u.uWaves.value = water.waves;
    u.uShine.value = water.shine;
    u.uTime.value = ((performance.now() - this.start) / 1000) % 3600;
    u.uVox.value = 1 / water.res;
    u.uFoam.value = water.foam;
    u.uFoamWide.value = water.foamWide;
    u.uFoamColor.value.set(water.foamColor);
  }
}

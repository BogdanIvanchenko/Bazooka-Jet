import * as THREE from 'three';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import type { LightingDef, WaterDef } from './leveldata';
import { LAMP_MAP, lampUniforms } from './lampmap';
import { LAMPS, hazeLamps } from './light';
import { Blur, type Sharp } from './blur';
import { Bounce } from './bounce';
import { DepthFirst } from './depthfirst';
import { Film } from './film';
import { Motion, WET, type Mover } from './motion';
import { DEPTH, NOISE, NORMAL, pass } from './pass';
import { Mirrors } from './mirror';
import { LOOK } from './quality';
import { Water } from './water';

const LEVELS = 6;

/** Of a pass through the air: a random number per pixel, and how far one sees. */
const AIR = /* glsl */ `
    uniform mat4 uWorld; uniform vec3 uEye; uniform float uSurface;
    #define JITTER fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))))
    vec3 lookAt(vec2 uv, out float end) {
      vec3 to = mat3(uWorld) * viewPos(uv);
      end = length(to);
      vec3 dir = to / end;
      if (textureLod(tDepth, uv, 0.0).r >= 1.0) end = dir.y < -0.01 ? min(end, (-1.0 - uEye.y) / dir.y) : min(end, 80.0);
      if (dir.y < 0.0) end = min(end, max(uSurface - uEye.y, -1e6) / dir.y); // the mist lies on the water
      return dir;
    }`;

/**
 * Draws the scene with ambient occlusion (corners and gaps get darker) and glow (anything brighter
 * than white bleeds into its surroundings), mist
 * over the ground and haze around lights, bounced light, distance and motion blur, and grades the picture.
 */
export class Post {
  private readonly quad = new FullScreenQuad();
  private readonly size = new THREE.Vector2();
  private readonly flat = new THREE.Camera();
  /** What the scene is drawn into. */
  readonly scene: THREE.WebGLRenderTarget;
  readonly depthFirst: DepthFirst;
  private readonly ao: THREE.WebGLRenderTarget[];
  private readonly down: THREE.WebGLRenderTarget[];
  private readonly upward: THREE.WebGLRenderTarget[];
  private readonly fog: THREE.WebGLRenderTarget[];
  private readonly wet: THREE.WebGLRenderTarget;
  readonly water = new Water();
  /** Of glass and water blocks. */
  readonly mirrors = new Mirrors();
  private readonly bounce = new Bounce();
  private readonly blur = new Blur();
  readonly motion = new Motion();
  private readonly film = new Film();
  /** How far the wind has carried the mist. */
  readonly drift = new THREE.Vector3();
  /** Is there a sky box? */
  sky = false;
  private readonly mixed: THREE.WebGLRenderTarget; // the picture before it is blurred
  private made = ''; // what the targets are made for

  private readonly aoMat = pass(/* glsl */ `
    varying vec2 vUv; uniform float uRadius, uScale; uniform vec2 uPx;
    ${DEPTH}
    ${NORMAL}
    void main() {
      vec3 P = viewPos(vUv);
      gl_FragColor = vec4(1.0, -P.z, 0.0, 1.0);
      if (textureLod(tDepth, vUv, 0.0).r >= 1.0) return;
      vec3 N = normalAt(vUv, P);
      float phi = 6.2831853 * fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
      float reach = min(uRadius * uScale / -P.z, 0.25), sum = 0.0, r2 = uRadius * uRadius;
      vec2 aspect = vec2(uPx.x / uPx.y, 1.0);
      for (int i = 0; i < 16; i++) {
        float t = float(i) * 2.3999632 + phi, k = (float(i) + 0.5) / 16.0;
        vec3 v = viewPos(vUv + vec2(cos(t), sin(t)) * aspect * reach * k) - P;
        float vv = dot(v, v), vn = dot(v, N) - 0.02 - 0.0015 * -P.z;
        float f = max(1.0 - vv / r2, 0.0);
        sum += f * max(vn / sqrt(vv + 1e-4), 0.0);
      }
      gl_FragColor.r = clamp(1.0 - sum / 16.0 * 2.2, 0.0, 1.0);
    }`, { tDepth: { value: null }, uInv: { value: null }, uRadius: { value: 1 }, uScale: { value: 1 }, uPx: { value: new THREE.Vector2() } });
  private readonly blurMat = pass(/* glsl */ `
    varying vec2 vUv; uniform sampler2D tMap; uniform vec2 uStep;
    void main() {
      vec2 c = textureLod(tMap, vUv, 0.0).rg;
      float sum = c.r, w = 1.0;
      for (int i = -4; i <= 4; i++) {
        if (i == 0) continue;
        vec2 s = textureLod(tMap, vUv + uStep * float(i), 0.0).rg;
        float k = exp(-float(i * i) / 10.0) * max(0.0, 1.0 - abs(s.g - c.g) / (0.02 * c.g));
        sum += s.r * k; w += k;
      }
      gl_FragColor = vec4(sum / w, c.g, 0.0, 1.0);
    }`, { tMap: { value: null }, uStep: { value: new THREE.Vector2() } });
  /** Light that the air adds (rgb), and how much it lets through (a). */
  private readonly fogMat = pass(/* glsl */ `
    varying vec2 vUv; uniform vec3 uLit;
    uniform float uFog, uTop, uPatches, uAura, uTime; uniform vec3 uDrift;
    ${DEPTH}
    ${AIR}
    ${NOISE}
    ${LAMPS}
    float thickness(vec3 p) {
      float k = clamp(1.0 - max(p.y, 0.0) / uTop, 0.0, 1.0);
      if (k <= 0.0) return 0.0;
      float n = 1.0;
      if (uPatches > 0.0) {
        vec3 q = (p - uDrift) * vec3(0.28, 0.5, 0.28) + vec3(uTime * 0.09, -uTime * 0.02, uTime * 0.05);
        n = mix(1.0, 2.2 * smoothstep(0.35, 0.72, noise(q) * 0.65 + noise(q * 2.3 + 7.0) * 0.35), uPatches);
      }
      return uFog * k * k * n;
    }
    void main() {
      float end, jitter = JITTER, through = 1.0;
      vec3 dir = lookAt(vUv, end), sum = vec3(0.0);

      if (uFog > 0.0) {
        // only the part of the ray below the top of the mist
        float a = 0.0, b = end, top = (uTop - uEye.y) / (abs(dir.y) < 1e-4 ? 1e-4 : dir.y);
        if (uEye.y > uTop) a = dir.y < 0.0 ? top : b;
        else if (dir.y > 0.0) b = min(b, top);
        if (b > a) {
          float len = (b - a) / 10.0;
          for (int s = 0; s < 10; s++) {
            vec3 p = uEye + dir * (a + (float(s) + jitter) * len);
            float t = exp(-thickness(p) * len);
            if (t > 0.999) continue;
            sum += (uLit + lampsLight(p, 0.5) * uAura * 0.022) * through * (1.0 - t);
            through *= t;
          }
        }
      }
      gl_FragColor = vec4(sum, through);
    }`, {
    tDepth: { value: null }, uInv: { value: null }, uWorld: { value: null }, uEye: { value: null }, uLit: { value: new THREE.Color() }, ...lampUniforms, uSurface: { value: -1e6 }, uFog: { value: 0 }, uTop: { value: 1 }, uPatches: { value: 0 }, uAura: { value: 1 }, uDrift: { value: this.drift }, uTime: { value: 0 },
  });
  /** Light that the air adds around each lamp: drawn only over the part of the picture that the lamp reaches. */
  private readonly halos = new THREE.Mesh(new THREE.InstancedBufferGeometry().copy(new THREE.PlaneGeometry(2, 2) as unknown as THREE.InstancedBufferGeometry), new THREE.ShaderMaterial({
    depthTest: false, depthWrite: false, toneMapped: false, transparent: true,
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
    uniforms: { ...this.fogMat.uniforms, uHaze: { value: 0 }, uView: { value: null }, uZoom: { value: new THREE.Vector2() } },
    vertexShader: /* glsl */ `
      varying vec2 vUv; flat varying int vLamp; uniform mat4 uView; uniform vec2 uZoom;
      ${LAMP_MAP}
      /** From where to where a ball reaches in the picture, along one side of it. */
      vec2 span(float x, float ahead, float r, float zoom) {
        float d = length(vec2(x, ahead));
        if (d <= r) return vec2(-1.0, 1.0);
        float mid = atan(x, ahead), half_ = asin(r / d), a = mid - half_, b = mid + half_;
        if (b < -1.55 || a > 1.55) return vec2(0.0);
        return clamp(vec2(a < -1.55 ? -1.0 : tan(a) * zoom, b > 1.55 ? 1.0 : tan(b) * zoom), -1.0, 1.0);
      }
      void main() {
        vLamp = gl_InstanceID;
        vec4 at = lampData(vLamp, 5);
        vec3 c = (uView * vec4(at.xyz, 1.0)).xyz;
        vec2 x = span(c.x, -c.z, at.w, uZoom.x), y = span(c.y, -c.z, at.w, uZoom.y);
        vec2 p = at.w > 0.0 ? mix(vec2(x.x, y.x), vec2(x.y, y.y), step(0.0, position.xy)) : vec2(0.0);
        vUv = p * 0.5 + 0.5;
        gl_Position = vec4(p, 0.0, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      varying vec2 vUv; flat varying int vLamp; uniform float uHaze;
      ${DEPTH}
      ${AIR}
      ${LAMPS}
      void main() {
        float end;
        vec3 dir = lookAt(vUv, end);
        vec4 c = lampData(vLamp, 4), at = lampData(vLamp, 5), d = lampData(vLamp, 6);
        vec3 L = at.xyz - uEye;
        float r = at.w, b = dot(L, dir), h2 = dot(L, L) - b * b, jitter = JITTER;
        if (h2 >= r * r || b < -r || b - r > end) discard;
        // steps of the same angle seen from the light: many close to it, few far away
        float H = sqrt(h2 + c.w * c.w + 0.12), from = atan(max(-b, -r) / H), upto = atan((min(end, b + r) - b) / H), part = 0.0;
        for (int s = 0; s < 6; s++) part += beam(at, d, uEye + dir * (b + H * tan(mix(from, upto, (float(s) + jitter) / 6.0))));
        gl_FragColor = vec4(c.rgb * uHaze * 0.006 * max(upto - from, 0.0) / H * part / 6.0, 0.0);
      }`,
  }));
  private readonly fogBlurMat = pass(/* glsl */ `
    varying vec2 vUv; uniform sampler2D tMap; uniform vec2 uStep;
    ${DEPTH}
    void main() {
      float z = viewPos(vUv).z, w = 1.0;
      vec4 sum = textureLod(tMap, vUv, 0.0);
      for (int i = -3; i <= 3; i++) {
        if (i == 0) continue;
        vec2 p = vUv + uStep * float(i);
        float k = exp(-float(i * i) / 8.0) * max(0.0, 1.0 - abs(viewPos(p).z - z) / (0.03 * -z));
        sum += textureLod(tMap, p, 0.0) * k; w += k;
      }
      gl_FragColor = sum / w;
    }`, { tMap: { value: null }, tDepth: { value: null }, uInv: { value: null }, uStep: { value: new THREE.Vector2() } });
  private readonly downMat = pass(/* glsl */ `
    varying vec2 vUv; uniform sampler2D tMap; uniform vec2 uPx; uniform bool uFirst;
    vec4 get(vec2 o) {
      vec3 c = min(textureLod(tMap, vUv + o * uPx, 0.0).rgb, vec3(30.0));
      if (!uFirst) return vec4(c, 1.0);
      float l = max(c.r, max(c.g, c.b)), soft = clamp(l - 0.8, 0.0, 0.6);
      c *= max(l - 1.1, soft * soft / 1.2) / max(l, 1e-4); // only what is brighter than white
      return vec4(c, 1.0) / (1.0 + l); // single bright pixels must not flicker
    }
    void main() {
      vec4 s = get(vec2(0.0)) * 4.0 + get(vec2(-1.0)) + get(vec2(1.0)) + get(vec2(-1.0, 1.0)) + get(vec2(1.0, -1.0));
      gl_FragColor = vec4(s.rgb / s.a, 1.0);
    }`, { tMap: { value: null }, uPx: { value: new THREE.Vector2() }, uFirst: { value: false } });
  private readonly upMat = pass(/* glsl */ `
    varying vec2 vUv; uniform sampler2D tMap, tAdd; uniform vec2 uPx; uniform float uSpread;
    vec3 get(float x, float y) { return textureLod(tMap, vUv + vec2(x, y) * uPx, 0.0).rgb; }
    void main() {
      vec3 s = get(0.0, 0.0) * 4.0 + (get(1.0, 0.0) + get(-1.0, 0.0) + get(0.0, 1.0) + get(0.0, -1.0)) * 2.0
        + get(1.0, 1.0) + get(-1.0, 1.0) + get(1.0, -1.0) + get(-1.0, -1.0);
      gl_FragColor = vec4(mix(textureLod(tAdd, vUv, 0.0).rgb, s / 16.0, uSpread), 1.0);
    }`, { tMap: { value: null }, tAdd: { value: null }, uPx: { value: new THREE.Vector2() }, uSpread: { value: 0.5 } });
  private readonly outMat = pass(/* glsl */ `
    #ifdef FILM
      #include <tonemapping_pars_fragment>
    #endif
    varying vec2 vUv; uniform sampler2D tMap, tAo, tGlow, tDepth, tFog; uniform bool uAir, uWet; uniform vec2 uFogPx; uniform float uAo, uGlow, uNear, uFar, uContrast, uSaturation, uVignette; uniform vec2 uAoPx;
    float away(vec2 uv) { return uNear * uFar / (uFar - textureLod(tDepth, uv, 0.0).r * (uFar - uNear)); }
    void main() {
      vec4 seen = textureLod(tMap, vUv, 0.0);
      vec3 c = seen.rgb;
      if (uAo > 0.0 && !(uWet && seen.a > ${(WET / 2).toFixed(1)})) { // not on water
        // the occlusion is half as fine: mix only pixels at the same distance
        float z = away(vUv);
        vec2 p = vUv / uAoPx - 0.5, b = floor(p), f = p - b;
        float sum = 0.0, w = 0.0;
        for (int i = 0; i < 4; i++) {
          vec2 o = vec2(i & 1, i >> 1), k = mix(1.0 - f, f, o);
          vec2 s = textureLod(tAo, (b + o + 0.5) * uAoPx, 0.0).rg;
          float q = (k.x * k.y + 1e-3) / (1e-3 + abs(s.g - z) / z);
          sum += s.r * q; w += q;
        }
        // what shines doesn't get darker
        float light = max(c.r, max(c.g, c.b));
        c *= mix(1.0, mix(pow(sum / w, 1.0 + uAo), 1.0, smoothstep(0.8, 2.0, light)), min(1.0, uAo * 1.4));
      }
      if (uAir) {
        float z = away(vUv), w = 0.0;
        vec2 p = vUv / uFogPx - 0.5, b = floor(p), f = p - b;
        vec4 sum = vec4(0.0);
        for (int i = 0; i < 4; i++) {
          vec2 o = vec2(i & 1, i >> 1), k = mix(1.0 - f, f, o), at = (b + o + 0.5) * uFogPx;
          float q = (k.x * k.y + 1e-3) / (1e-2 + abs(away(at) - z) / z);
          sum += textureLod(tFog, at, 0.0) * q; w += q;
        }
        c = c * sum.a / w + sum.rgb / w;
      }
      #ifdef MIX
        gl_FragColor = vec4(c, 1.0);
        return;
      #endif
      c += textureLod(tGlow, vUv, 0.0).rgb * uGlow;
      c *= 1.0 - uVignette * smoothstep(0.35, 1.05, length(vUv - 0.5) * 1.4142);
      gl_FragColor = vec4(c, 1.0);
      #ifdef FILM
        gl_FragColor = sRGBTransferOETF(vec4(ACESFilmicToneMapping(gl_FragColor.rgb), 1.0)); // three.js does this only for the screen
      #else
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      #endif
      c = mix(vec3(dot(gl_FragColor.rgb, vec3(0.2126, 0.7152, 0.0722))), gl_FragColor.rgb, uSaturation);
      c = 0.35 * pow(max(c, 0.0) / 0.35, vec3(uContrast)); // black stays black, dark tones aren't cut off
      // a little noise, so dark gradients have no visible steps
      c += (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5) / 255.0;
      gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
    }`, {
    tMap: { value: null }, tAo: { value: null }, tGlow: { value: null }, tDepth: { value: null },
    uAo: { value: 0 }, uGlow: { value: 0 }, uNear: { value: 0 }, uFar: { value: 1 }, uAoPx: { value: new THREE.Vector2() },
    uContrast: { value: 1 }, uSaturation: { value: 1 }, uVignette: { value: 0 },
    tFog: { value: null }, uAir: { value: false }, uWet: { value: false }, uFogPx: { value: new THREE.Vector2() },
  });

  /** Only the first part of it: occlusion and mist. For the blurs, which come in between. */
  private readonly mixMat = Object.assign(pass(this.outMat.fragmentShader, this.outMat.uniforms), { defines: { MIX: '' } });
  /** The same as `outMat`, for the film look, which comes after it. */
  private readonly gradeMat = Object.assign(pass(this.outMat.fragmentShader, this.outMat.uniforms), { defines: { FILM: '' } });

  constructor(private readonly renderer: THREE.WebGLRenderer) {
    const target = (o: THREE.RenderTargetOptions = {}) => new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false, ...o });
    this.depthFirst = new DepthFirst(renderer);
    this.scene = target({ samples: 4, depthBuffer: true, depthTexture: new THREE.DepthTexture(1, 1, THREE.UnsignedIntType) });
    this.ao = [target(), target()];
    this.fog = [target(), target()];
    this.mixed = target();
    this.wet = target({ samples: 4, depthBuffer: true });
    this.down = Array.from({ length: LEVELS }, () => target());
    this.upward = Array.from({ length: LEVELS - 1 }, () => target());
    this.outMat.toneMapped = true;
    this.halos.frustumCulled = false;
  }

  private resize() {
    const s = this.renderer.getDrawingBufferSize(this.size);
    const { samples, mirror } = LOOK, fine = Math.max(LOOK.fine, this.renderer.getPixelRatio() > 1.4 ? 3 : 2); // very fine pixels don't show the difference
    const made = [s.x, s.y, samples, fine, mirror].join();
    if (made === this.made) return;
    this.made = made;
    for (const t of [this.scene, this.wet]) if (t.samples !== samples) {
      t.samples = samples;
      t.dispose();
    }
    this.scene.setSize(s.x, s.y);
    const at = (t: THREE.WebGLRenderTarget, k: number) => t.setSize(Math.max(1, Math.ceil(s.x / k)), Math.max(1, Math.ceil(s.y / k)));
    this.ao.forEach((t) => at(t, fine));
    this.fog.forEach((t) => at(t, LOOK.fine));
    this.wet.setSize(s.x, s.y);
    this.water.resize(s.x / mirror, s.y / mirror);
    this.mirrors.resize(s.x / mirror, s.y / mirror);
    this.bounce.resize(s.x / LOOK.fine, s.y / LOOK.fine);
    this.mixed.setSize(s.x, s.y);
    this.blur.resize(s.x, s.y);
    this.motion.resize(s.x, s.y);
    this.down.forEach((t, i) => at(t, 2 ** (i + 1)));
    this.upward.forEach((t, i) => at(t, 2 ** (i + 1)));
  }

  private run(mat: THREE.ShaderMaterial, to: THREE.WebGLRenderTarget | null) {
    this.renderer.setRenderTarget(to);
    this.quad.material = mat;
    this.quad.render(this.renderer);
  }

  /** Puts what leaves no trace in the depth on layer 1. */
  private sortLayers(scene: THREE.Scene) {
    scene.traverseVisible((o) => {
      const m = (o as THREE.Mesh).material as THREE.Material | undefined;
      if (m && !o.userData.underWater) o.layers.set(!m.depthTest || (m.transparent && !m.depthWrite) ? 1 : 0);
    });
  }

  /** `half` is half the width of the arena, which the water fills. Without `sharp` there is no distance blur, without `play` no film look and no motion blur. */
  render(scene: THREE.Scene, camera: THREE.PerspectiveCamera, def: LightingDef, water: WaterDef | null, half: number, sharp: Sharp | null, play: { movers: Mover[]; dt: number } | null = null) {
    const r = this.renderer;
    camera.layers.enableAll();
    r.toneMappingExposure = def.exposure;
    (scene.background as THREE.Color).set(def.background);
    scene.fog?.color.set(def.background);
    const air = def.fog > 0 || (def.haze > 0 && hazeLamps() > 0);
    const blur = sharp && def.blur > 0, moved = !!play && this.motion.prepare(camera, play.movers, play.dt);
    if (!play) this.motion.forget();
    if (!def.bounce) this.bounce.off();
    this.resize();
    this.mirrors.prepare((m, to) => this.run(m, to), camera, def);
    if (water) {
      this.sortLayers(scene);
      camera.layers.set(0);
    }
    r.setRenderTarget(this.scene);
    this.depthFirst.render(scene, camera);
    const depth = this.scene.depthTexture, out = this.outMat.uniforms;
    let picture = this.scene;
    if (water) {
      this.mirrors.simply(() => this.water.prepare(r, scene, camera, def, water, half, this.scene, this.sky));
      this.run(this.water.mat, this.wet);
      camera.layers.set(1);
      const { background } = scene, shadows = r.shadowMap.autoUpdate;
      scene.background = null;
      r.autoClear = r.shadowMap.autoUpdate = false;
      r.render(scene, camera);
      r.autoClear = true;
      r.shadowMap.autoUpdate = shadows;
      scene.background = background;
      picture = this.wet;
    }
    this.mirrors.keep((m, to) => this.run(m, to), picture.texture, depth!, camera);
    out.uWet.value = !!water;
    const halo = THREE.MathUtils.smoothstep(def.glowSize, 0, 0.3); // below 30 % all halos fade away
    if (def.bounce) this.bounce.update((m, to) => this.run(m, to), this.scene, camera, def.bounce);

    if (def.ao) {
      const u = this.aoMat.uniforms, [a, b] = this.ao;
      u.tDepth.value = depth;
      u.uInv.value = camera.projectionMatrixInverse;
      u.uRadius.value = def.aoSize;
      u.uScale.value = camera.projectionMatrix.elements[5] / 2;
      u.uPx.value.set(1 / this.scene.width, 1 / this.scene.height);
      this.run(this.aoMat, a);
      const v = this.blurMat.uniforms;
      v.tMap.value = a.texture;
      v.uStep.value.set(1 / a.width, 0);
      this.run(this.blurMat, b);
      v.tMap.value = b.texture;
      v.uStep.value.set(0, 1 / a.height);
      this.run(this.blurMat, a);
      out.tAo.value = a.texture;
      out.uAoPx.value.set(1 / a.width, 1 / a.height);
    }

    out.uAir.value = air;
    if (air) {
      const u = this.fogMat.uniforms, [a, b] = this.fog;
      u.tDepth.value = depth;
      u.uInv.value = camera.projectionMatrixInverse;
      u.uWorld.value = camera.matrixWorld;
      u.uEye.value = camera.position;
      // the mist is as bright as what lights it
      const lit = u.uLit.value as THREE.Color, sky = new THREE.Color(def.ambientColor), sun = new THREE.Color(def.sunColor), own = new THREE.Color(def.fogColor);
      lit.setRGB(0, 0, 0).add(sky.multiplyScalar(0.1 * def.ambient)).add(sun.multiplyScalar(0.1 * def.sun)).multiply(own);
      u.uSurface.value = water ? water.level : -1e6;
      u.uFog.value = 0.3 * def.fog + 1.5 * def.fog ** 2;
      u.uTop.value = def.fogHeight;
      u.uPatches.value = def.fogPatches;
      u.uAura.value = 0.03 + 0.97 * halo;
      u.uTime.value = performance.now() / 1000;
      this.run(this.fogMat, a);
      if (def.haze > 0) {
        const { geometry, material: { uniforms: h } } = this.halos, e = camera.projectionMatrix.elements;
        geometry.instanceCount = hazeLamps();
        h.uHaze.value = def.haze * u.uAura.value;
        h.uView.value = camera.matrixWorldInverse;
        h.uZoom.value.set(e[0], e[5]);
        r.autoClear = false;
        r.render(this.halos as unknown as THREE.Scene, this.flat);
        r.autoClear = true;
      }
      const v = this.fogBlurMat.uniforms;
      v.tDepth.value = depth;
      v.uInv.value = camera.projectionMatrixInverse;
      v.tMap.value = a.texture;
      v.uStep.value.set(1 / a.width, 0);
      this.run(this.fogBlurMat, b);
      v.tMap.value = b.texture;
      v.uStep.value.set(0, 1 / a.height);
      this.run(this.fogBlurMat, a);
      out.tFog.value = a.texture;
      out.uFogPx.value.set(1 / a.width, 1 / a.height);
    }

    out.uAo.value = def.ao;
    out.uNear.value = camera.near;
    out.uFar.value = camera.far;
    out.tDepth.value = depth;
    out.tGlow.value = null;
    if (blur || moved) {
      const run = (m: THREE.ShaderMaterial, to: THREE.WebGLRenderTarget) => this.run(m, to), marks = picture;
      out.tMap.value = picture.texture;
      this.run(this.mixMat, this.mixed);
      picture = this.mixed;
      if (blur) {
        this.blur.update(run, picture, depth, camera, def.blur, def.blurNear, sharp);
        picture = this.blur.out;
      }
      if (moved) {
        this.motion.update(run, picture, marks, depth, camera);
        picture = this.motion.out;
      }
      out.uAo.value = 0; // these are in it now
      out.uAir.value = false;
    }
    if (def.glow) {
      const u = this.downMat.uniforms;
      let from = picture;
      this.down.forEach((t, i) => {
        u.tMap.value = from.texture;
        u.uPx.value.set(1 / from.width, 1 / from.height);
        u.uFirst.value = i === 0;
        this.run(this.downMat, t);
        from = t;
      });
      const v = this.upMat.uniforms;
      v.uSpread.value = THREE.MathUtils.lerp(0.05, 0.35 + 0.55 * def.glowSize, halo);
      for (let i = LEVELS - 2; i >= 0; i--) {
        v.tMap.value = from.texture;
        v.uPx.value.set(1 / from.width, 1 / from.height);
        v.tAdd.value = this.down[i].texture;
        this.run(this.upMat, this.upward[i]);
        from = this.upward[i];
      }
      out.tGlow.value = from.texture;
    }

    out.tMap.value = picture.texture;
    out.uGlow.value = def.glow * 1.5 * (0.06 + 0.94 * halo);
    out.uContrast.value = def.contrast;
    out.uSaturation.value = def.saturation;
    out.uVignette.value = def.vignette;
    if (play && this.film.on) {
      this.film.prepare(this.scene.width, this.scene.height, performance.now());
      this.run(this.gradeMat, this.film.from);
      this.run(this.film.mat, null);
    } else this.run(this.outMat, null);
  }
}

import * as THREE from 'three';
import type { LightingDef } from './leveldata';
import { bounced, sunWay } from './light';
import { DEPTH, pass } from './pass';
import { LOOK } from './quality';
import type { Sky } from './sky';

/**
 * Mirror images on glass and on water blocks. There may be many of them, at any height and angle, so none gets a picture of its own
 * like the lake does (water.ts). Each pixel follows its ray through the picture of the frame before instead, which also tells how far
 * away everything in it was. A ray that finds nothing there goes to the sky, or, where the ground, a roof or a house is in the way, to a dim blur.
 */
const HEAVEN = 1024; // pixels: the picture of the sky, all of it
const EVERY = 3; // frames: how often that is drawn
const STEPS = { 1: 56, 2: 40, 3: 28, 4: 18 } as const; // along a ray, by how fine mirror images are

/** For the materials that mirror. */
export const mirrored = {
  uSeen: { value: null as THREE.Texture | null }, uSeenView: { value: new THREE.Matrix4() }, uSeenK: { value: new THREE.Vector4() },
  uHeaven: { value: null as THREE.Texture | null }, uHeavenOn: { value: 0 },
  uAirLit: { value: new THREE.Color(0.5, 0.55, 0.6) }, uSunLit: { value: new THREE.Color() }, uSunTo: { value: new THREE.Vector3(0, 1, 0) },
};
/** The same for pictures that don't belong to the game, like those in the editors' lists: only a bit of light everywhere. */
export const plainMirror = Object.fromEntries(Object.entries(mirrored).map(([k, { value: v }]) => [k, { value: v && typeof v === 'object' && 'clone' in v ? v.clone() : v }])) as unknown as typeof mirrored;

/** How strongly something mirrors: the steeper the look, the weaker. The same as on the lake. */
const STRENGTH = /* glsl */ `
  float mirrorBy(float shine, float face) { return clamp(shine * (0.22 + 0.9 * pow(1.0 - clamp(face, 0.0, 1.0), 3.0)), 0.0, 1.0); }`;

/** For the fragment shaders of Lambert materials, after shadowmap_pars_fragment. */
export const MIRROR = /* glsl */ `
  uniform sampler2D uSeen, uHeaven; uniform mat4 uSeenView; uniform vec4 uSeenK; // size, steps
  uniform float uHeavenOn; uniform vec3 uAirLit, uSunLit, uSunTo;
  ${STRENGTH}
  float topAt(vec2 p) {
    ivec2 i = ivec2(floor((p + uSkyK.x) * 4.0));
    return i.x < 0 || i.y < 0 || i.x >= int(uSkyK.y) || i.y >= int(uSkyK.y) ? -1e3 : texelFetch(uSky, i, 0).r;
  }
  /** What one sees from P along R; a: how much of it is the open sky. N points away from the surface. */
  vec4 mirrorImage(vec3 P, vec3 N, vec3 R, float gap) {
    vec3 from = P + N * gap, found = vec3(0.0);
    vec2 last = vec2(0.5);
    float got = 0.0;
    int n = int(uSeenK.z);
    vec4 a = uSeenView * vec4(from, 1.0), b = uSeenView * vec4(from + R * 60.0, 1.0);
    if (n > 0 && a.w > 0.1) {
      if (b.w < 0.1) b = mix(a, b, (a.w - 0.1) / (a.w - b.w));
      vec2 s0 = a.xy / a.w * 0.5 + 0.5, way = b.xy / b.w * 0.5 + 0.5 - s0;
      float k0 = 1.0 / a.w, k1 = 1.0 / b.w;
      vec2 leaves = (step(0.0, way) - s0) / (sign(way) * max(abs(way), 1e-6) + step(abs(way), vec2(0.0)) * 1e-6);
      float reach = min(1.0, min(leaves.x, leaves.y)), was = 0.0;
      last = clamp(s0 + way * max(reach, 0.0), 0.0, 1.0);
      bool behind = false;
      if (reach > 0.0) for (int i = 1; i <= n; i++) {
        float s = reach * pow(float(i) / float(n), 1.5), w = 1.0 / mix(k0, k1, s), thin = 0.12 + 0.015 * w;
        float there = texelFetch(uSeen, ivec2(min(s0 + way * s, 0.9999) * uSeenK.xy), 0).a;
        if (w > there + 0.03) {
          float hit = s;
          if (!behind) {
            // it went behind something since the last step: where?
            float lo = was, deep = w - there;
            for (int k = 0; k < 6; k++) {
              float m = 0.5 * (lo + hit), mw = 1.0 / mix(k0, k1, m), d = mw - texelFetch(uSeen, ivec2((s0 + way * m) * uSeenK.xy), 0).a;
              if (d > 0.03) { hit = m; deep = d; }
              else lo = m;
            }
            thin += 1.0 / mix(k0, k1, hit) - 1.0 / mix(k0, k1, lo);
            behind = deep > thin;
          } else if (w - there < thin) behind = false;
          if (!behind) {
            vec2 uv = s0 + way * hit, rim = min(uv, 1.0 - uv);
            found = textureLod(uSeen, uv, 0.0).rgb;
            got = smoothstep(0.0, 0.05, min(rim.x, rim.y));
            break;
          }
        } else behind = false;
        was = s;
      }
    }
    if (got >= 1.0) return vec4(found, 0.0);
    // is something in the way to the sky?
    bool shut = R.y < 0.02;
    float t = 0.5;
    for (int i = 0; i < 9 && !shut; i++, t *= 1.65) {
      vec3 q = from + N * 0.25 + R * t;
      shut = topAt(q.xz) > q.y + 0.45;
    }
    vec3 back;
    if (shut) back = n > 0 ? textureLod(uSeen, clamp(last, 0.15, 0.85), 6.5).rgb * 0.7 : uAirLit * 0.25;
    else if (uHeavenOn > 0.5) {
      vec2 q = R.xz / (abs(R.x) + abs(R.y) + abs(R.z));
      back = textureLod(uHeaven, vec2(q.x + q.y, q.x - q.y) * 0.5 + 0.5, 0.0).rgb;
    } else back = uAirLit;
    return vec4(mix(back, found, got), shut ? 0.0 : 1.0 - got);
  }
  /** The sun itself, which would be larger than white on something that isn't quite even. */
  vec3 sunOn(vec3 R, float open) { return uSunLit * open * 14.0 * pow(max(dot(R, uSunTo), 0.0), 240.0); }`;

const SHINE = 0.75; // of glass
const LOOKS = /* glsl */ `
  vec3 paneIn = normalize(worldP - cameraPosition), paneR = reflect(paneIn, worldN);
  float paneM = mirrorBy(${SHINE.toFixed(2)}, dot(-paneIn, worldN));
  vec4 paneI = mirrorImage(worldP, worldN, paneR, 0.03);
  paneI.rgb += sunOn(paneR, paneI.a) * 0.6;`;
type Shader = Parameters<THREE.Material['onBeforeCompile']>[0];
const PARS = '#include <shadowmap_pars_fragment>', END = '#include <opaque_fragment>';

/** Gives a shader of a Lambert material what MIRROR needs, and does this right before its colour is final. */
export function mirrors(s: Shader, before: string, by = mirrored) {
  Object.assign(s.uniforms, by);
  s.fragmentShader = s.fragmentShader.replace(PARS, `${PARS}\n${MIRROR}`).replace(END, `${before}\n${END}`);
}
/** For glass that one sees through. */
export const paneMirror = (s: Shader, by = mirrored) => mirrors(s, `{
    ${LOOKS}
    float all_ = 1.0 - (1.0 - diffuseColor.a) * (1.0 - paneM);
    outgoingLight = (outgoingLight * diffuseColor.a * (1.0 - paneM) + paneI.rgb * paneM) / all_;
    diffuseColor.a = all_;
  }`, by);
/** For voxels: those without alpha in their colour are panes, see voxel.ts. */
export function panedMaterial(): THREE.MeshLambertMaterial {
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
  mat.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, bounced);
    mirrors(s, `
    #ifdef USE_COLOR_ALPHA
    if (vColor.a < 0.5) {
      ${LOOKS}
      outgoingLight = mix(outgoingLight, paneI.rgb, paneM);
    }
    #endif`);
  };
  return mat;
}

/** Keeps what the mirrors need to know. */
export class Mirrors {
  /** Set by main.ts. */
  sky: Sky | null = null;
  private seen: THREE.WebGLRenderTarget | null = null;
  private readonly heaven = new THREE.WebGLRenderTarget(HEAVEN, HEAVEN, { type: THREE.HalfFloatType, depthBuffer: false });
  private readonly view = new THREE.Matrix4();
  private frame = 0;
  private readonly keepMat = pass(/* glsl */ `
    varying vec2 vUv; uniform sampler2D tMap;
    ${DEPTH}
    void main() {
      float far = textureLod(tDepth, vUv, 0.0).r >= 1.0 ? 6e4 : -viewPos(vUv).z;
      gl_FragColor = vec4(min(textureLod(tMap, vUv, 0.0).rgb, vec3(12.0)), far);
    }`, { tMap: { value: null }, tDepth: { value: null }, uInv: { value: null } });

  resize(w: number, h: number) {
    [w, h] = [w, h].map((v) => Math.max(1, Math.ceil(v)));
    this.seen?.dispose();
    this.seen = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
    mirrored.uSeen.value = this.seen.texture;
    mirrored.uSeenK.value.set(w, h, 0, 0); // nothing in it yet
  }

  /** Call before the scene is drawn. */
  prepare(run: (m: THREE.ShaderMaterial, to: THREE.WebGLRenderTarget) => void, camera: THREE.Camera, def: LightingDef) {
    const { sky } = this, m = mirrored, open = !!sky?.mesh.visible;
    m.uSunLit.value.set(def.sunColor).multiplyScalar(0.16 * def.sun);
    sunWay(def, m.uSunTo.value).negate();
    // without a sky, some light comes from where nothing is
    m.uAirLit.value.set(def.ambientColor).multiplyScalar(0.16 * 1.6 * def.ambient).add(new THREE.Color(def.background));
    if (open && (!m.uHeavenOn.value || this.frame++ % EVERY === 0)) run(sky!.whole(camera), this.heaven);
    m.uHeavenOn.value = open ? 1 : 0;
    m.uHeaven.value = this.heaven.texture;
  }

  /** For something that is only seen in another mirror image: it shows no more than the sky. */
  simply(draw: () => void) {
    const k = mirrored.uSeenK.value, was = k.z;
    k.z = 0;
    draw();
    k.z = was;
  }

  /** Keeps the finished picture for the next frame. */
  keep(run: (m: THREE.ShaderMaterial, to: THREE.WebGLRenderTarget) => void, picture: THREE.Texture, depth: THREE.Texture, camera: THREE.PerspectiveCamera) {
    const u = this.keepMat.uniforms;
    u.tMap.value = picture;
    u.tDepth.value = depth;
    u.uInv.value = camera.projectionMatrixInverse;
    run(this.keepMat, this.seen!);
    mirrored.uSeenView.value.copy(this.view.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    mirrored.uSeenK.value.z = STEPS[LOOK.mirror];
  }
}

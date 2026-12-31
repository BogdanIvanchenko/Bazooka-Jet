import * as THREE from 'three';
import { CONFIG } from './config';
import { Dashes } from './dashes';

/**
 * Dragon's breath of the shotgun: an oval cloud of glowing bits that flies ahead of the muzzle. There one hardly sees it.
 * The further it gets the wider and brighter it is, until the air has stopped it and it burns out. All of it moves in the
 * shader; for each shot only 9 rays are cast, to know where something is in its way. It does no damage: the pellets do.
 */
const BITS = 1300, SHOTS = 6; // of one cloud, and clouds at once
const LONGEST = 1.05; // s until the last bit is out
const DRAG = 3.4; // 1/s, how the air slows it down
const CONE = 0.15; // half its width for each metre it has flown
const RAYS = 9; // one in the middle, the others around it at RING of its width
const RING = 0.65;

const shader = {
  vertexShader: /* glsl */ `
    attribute vec4 aSeed; varying vec3 vColor;
    uniform float uAge, uFar, uSize, uPixel, uTurn, uReach[${RAYS}]; uniform vec3 uFrom, uDir, uSide, uOver;
    float hash(float n) { return fract(sin(n * 78.233 + uTurn) * 43758.5453); }
    void main() {
      float a = fract(aSeed.x + uTurn) * 6.2831853, rad = sqrt(aSeed.y), kind = hash(aSeed.w * 91.0), own = hash(aSeed.z * 57.0 + aSeed.x);
      bool haze = kind < 0.16, tail = kind > 0.9; // soft glow that fills it, and what lags behind
      float t = uAge, life = haze ? 0.42 + 0.3 * own : 0.45 + 0.6 * own * own, k = t / life;
      if (k >= 1.0) { gl_Position = vec4(0.0, 0.0, 2.0, 1.0); vColor = vec3(0.0); return; }
      if (haze) rad *= 0.8;
      // where it is in the oval, front to back
      float along = (aSeed.z * 2.0 - 1.0) * sqrt(1.0 - rad * rad);
      float v = uFar * ${DRAG.toFixed(1)} * (tail ? 0.25 + 0.6 * aSeed.z : 1.0 + 0.27 * along), slow = exp(-${DRAG.toFixed(1)} * t);
      float d = v * (1.0 - slow) / ${DRAG.toFixed(1)}, wide = rad * ${CONE.toFixed(2)} * uSize * d * (tail ? 0.35 : 1.0), speed = v * slow;
      vec3 out_ = uSide * cos(a) + uOver * sin(a);
      // something is in its way: it bursts apart there
      float reach = uReach[rad < 0.35 ? 0 : 1 + int(a / 6.2831853 * 8.0 + 0.5) % 8], past = d - reach;
      vec3 way = uDir * speed + out_ * speed * rad * ${CONE.toFixed(2)};
      if (past > 0.0) {
        float w = sqrt(past);
        d = max(0.0, reach - 0.04 - w * 0.4 * own);
        wide += w * (0.15 + 0.6 * aSeed.w);
        way = out_ * (1.5 + 3.0 * own) - uDir * own;
      }
      vec3 p = uFrom + uDir * d + out_ * wide;
      p += (haze ? 0.03 : 0.07) * uSize * t * d * 0.5 * vec3(sin(t * 19.0 + aSeed.x * 40.0), cos(t * 23.0 + aSeed.y * 40.0), sin(t * 21.0 + aSeed.w * 40.0));
      if (!haze) p.y -= 1.9 * t * t * own; // sparks fall
      float far = distance(p, cameraPosition), grown = smoothstep(0.0, 0.55 * uFar, d); grown = max(grown * grown, 0.9 * smoothstep(0.0, 1.2, past)); // it flares up where it hits
      vec3 q;
      if (haze) {
        float s = (0.05 + 0.24 * grown) * (0.6 + 0.8 * aSeed.w) * uSize, r = own * 6.28 + t * 3.0;
        q = position * s; q.xz = mat2(cos(r), sin(r), -sin(r), cos(r)) * q.xz; q.xy = mat2(cos(r), sin(r), -sin(r), cos(r)) * q.xy;
      } else {
        // a streak as long as its way in a moment, like on a photo
        float s = max((0.012 + 0.026 * aSeed.w * aSeed.w) * sqrt(uSize), 1.3 * uPixel * far) * (1.0 - 0.5 * k * k), pace = length(way);
        vec3 f = pace > 0.01 ? way / pace : uDir, r = normalize(abs(f.y) > 0.95 ? cross(f, vec3(1.0, 0.0, 0.0)) : cross(f, vec3(0.0, 1.0, 0.0)));
        q = (r * position.x + cross(r, f) * position.y) * s + f * (position.z - 0.5) * min(max(s, pace * 0.014), d + s);
      }
      float hot = (1.0 - k) * (1.0 - 0.45 * rad);
      vec3 c = mix(mix(vec3(0.7, 0.09, 0.01), vec3(1.0, 0.36, 0.05), smoothstep(0.0, 0.4, hot)), vec3(1.0, 0.78, 0.42), smoothstep(0.35, 0.85, hot));
      if (haze) vColor = c * 0.55 * grown * (1.0 - k) * (1.0 - k) * (1.15 - rad);
      else {
        float blink = k < 0.45 ? 1.0 : 0.25 + 0.95 * step(0.4, hash(floor(t * 38.0) + aSeed.x * 17.0));
        vColor = c * 2.4 * (tail ? 0.14 + 0.7 * grown : 0.015 + grown) * blink * (1.0 - k * k);
      }
      gl_Position = projectionMatrix * viewMatrix * vec4(p + q, 1.0);
    }`,
  fragmentShader: 'varying vec3 vColor; void main() { gl_FragColor = vec4(vColor, 1.0);\n#include <colorspace_fragment>\n}',
};

interface Cloud { mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>; age: number; light: (to: THREE.Vector3) => void }

const still = () => {};
const spot = new THREE.Vector3();

export class Breath {
  private readonly clouds: Cloud[] = [];
  private next = 0;
  /** How many metres it can fly from a place in a direction, at most `far`. */
  reach: (from: THREE.Vector3, dir: THREE.Vector3, far: number) => number = (_from, _dir, far) => far;
  /** Lights up what is around. Returns what moves the light, which flies along. */
  onLight: (at: THREE.Vector3, power: number, secs: number) => (to: THREE.Vector3) => void = () => still;

  constructor(scene: THREE.Scene) {
    const box = new THREE.BoxGeometry(1, 1, 1), seeds = new Float32Array(BITS * 4).map(() => Math.random()), seed = new THREE.InstancedBufferAttribute(seeds, 4);
    for (let i = 0; i < SHOTS; i++) {
      const g = new THREE.InstancedBufferGeometry(), v3 = () => ({ value: new THREE.Vector3() });
      g.setIndex(box.index);
      g.setAttribute('position', box.getAttribute('position'));
      g.setAttribute('aSeed', seed);
      const mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({
        ...shader, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
        uniforms: { uAge: { value: 9 }, uFar: { value: 1 }, uSize: { value: 1 }, uPixel: { value: 0 }, uTurn: { value: 0 }, uReach: { value: new Float32Array(RAYS) }, uFrom: v3(), uDir: v3(), uSide: v3(), uOver: v3() },
      }));
      mesh.frustumCulled = false;
      mesh.renderOrder = 12;
      scene.add(mesh);
      this.clouds.push({ mesh, age: 9, light: still });
    }
    this.clear();
  }

  /** A shot out of a muzzle along `dir`. */
  shoot(from: THREE.Vector3, dir: THREE.Vector3) {
    const { breath, breathFar: far } = CONFIG.effects.smoke, size = breath / 100;
    if (!size) return;
    const c = this.clouds[this.next++ % SHOTS], u = c.mesh.material.uniforms, side: THREE.Vector3 = u.uSide.value, over: THREE.Vector3 = u.uOver.value, ray = new THREE.Vector3(), reach: Float32Array = u.uReach.value;
    side.set(-dir.z, 0, dir.x);
    if (side.lengthSq() < 1e-4) side.set(1, 0, 0);
    side.normalize();
    over.crossVectors(side, dir);
    const wide = CONE * size * RING;
    for (let i = 0; i < RAYS; i++) {
      const a = ((i - 1) / (RAYS - 1)) * Math.PI * 2;
      ray.copy(dir);
      if (i) ray.addScaledVector(side, Math.cos(a) * wide).addScaledVector(over, Math.sin(a) * wide);
      const long = ray.length();
      // in metres along the middle
      const free = this.reach(from, ray.divideScalar(long), far * 1.4 * long) / long;
      reach[i] = free > far * 1.39 ? 1e3 : free;
    }
    u.uFrom.value.copy(from);
    u.uDir.value.copy(dir);
    u.uFar.value = far;
    u.uSize.value = size;
    u.uTurn.value = Math.random();
    c.mesh.geometry.instanceCount = Math.round(BITS * Math.min(1, 0.35 + 0.65 * size));
    c.age = 0;
    c.light = this.onLight(from, 70 * Math.min(2, size), 0.75);
  }

  update(dt: number) {
    this.clouds.forEach((c, i) => {
      if (c.age > LONGEST) {
        if (i) c.mesh.visible = false;
        else c.mesh.geometry.instanceCount = 1; // always drawn, if only as nothing, so that the graphics card is ready before the first shot
        c.light = still;
        return;
      }
      const u = c.mesh.material.uniforms;
      c.mesh.visible = true;
      u.uAge.value = c.age;
      u.uPixel.value = Dashes.pixel;
      c.light(spot.copy(u.uFrom.value).addScaledVector(u.uDir.value, Math.max(0, Math.min(u.uFar.value * (1 - Math.exp(-DRAG * c.age)), u.uReach.value[0] - 0.5))));
      c.age += dt;
    });
  }

  clear() {
    for (const c of this.clouds) {
      c.age = c.mesh.material.uniforms.uAge.value = 9;
      c.light = still;
    }
    this.update(0);
  }
}

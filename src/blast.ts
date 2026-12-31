import * as THREE from 'three';
import { fireAir } from './fire';

/**
 * Explosions of small cubes: a fireball that rises and turns to smoke, burning pieces that draw
 * trails, and a ring of dust along the ground. Where every cube is, how big and how hot, is worked
 * out by the graphics card from the age of the blast alone, so a blast is one draw call and costs the
 * processor nothing once it has started.
 */

interface Land {
  under(x: number, z: number, y: number): number;
  ceiling(x: number, z: number, r: number, y: number): number;
  readonly hollow: boolean;
}

const LIFE = 3.1; // seconds
const POOL = 8;
const BODY = 15, CAP = 15, TRAILS = 28, RAYS = 32; // puffs of the fireball, puffs that rise, burning pieces, directions of the ring
const CUBES = { puff: 260, bead: 84, ring: 1700 };
const DRAG = 1.5, FALL = 9; // of the burning pieces

/** The cubes of a blast, in random order, so that drawing fewer thins out all of it. */
function swarm(): THREE.InstancedBufferGeometry {
  const list: number[][] = []; // kind, which one, two random numbers
  for (let i = 0; i < BODY + CAP; i++) for (let k = 0; k < CUBES.puff; k++) list.push([i < BODY ? 0 : 1, i, Math.random(), Math.random()]);
  for (let i = 0; i < TRAILS; i++) for (let k = 0; k < CUBES.bead; k++) list.push([2, i, (k + Math.random()) / CUBES.bead, Math.random()]);
  for (let k = 0; k < CUBES.ring; k++) list.push([3, 0, Math.random(), Math.random()]);
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  // the middle of each puff, so that nobody sees through it
  for (let i = 0; i < BODY + CAP; i++) list.unshift([i < BODY ? 0 : 1, i, -1, 0]);
  // only three sides of a cube: the shader turns them to the camera
  const cube = new THREE.BoxGeometry(1, 1, 1), g = new THREE.InstancedBufferGeometry(), index = [...cube.index!.array];
  g.setIndex([0, 2, 4].flatMap((side) => index.slice(side * 6, side * 6 + 6)));
  g.setAttribute('position', cube.getAttribute('position'));
  g.setAttribute('normal', cube.getAttribute('normal'));
  g.setAttribute('aWhat', new THREE.InstancedBufferAttribute(new Float32Array(list.flat()), 4));
  g.setAttribute('aSeed', new THREE.InstancedBufferAttribute(Float32Array.from({ length: list.length * 4 }, Math.random), 4));
  g.instanceCount = list.length;
  return g;
}

const shader = {
  vertexShader: /* glsl */ `
    attribute vec4 aWhat, aSeed; varying vec3 vColor;
    uniform float uAge, uR, uSeed, uFloor, uTop; uniform vec3 uWind, uLit;
    uniform vec4 uTrail[${TRAILS}], uRing[${RAYS}];
    vec4 rnd(float n) { return fract(sin(vec4(n, n + 17.3, n + 41.9, n + 73.1) * 12.9898 + uSeed) * 43758.5453); }
    vec3 ball(vec2 r) { float y = r.x * 2.0 - 1.0, a = r.y * 6.2831853, s = sqrt(1.0 - y * y); return vec3(cos(a) * s, y, sin(a) * s); }
    float lumps(vec3 p) { return 0.5 + 0.25 * (sin(p.x * 2.1 + p.z * 1.3) * sin(p.y * 2.4 - p.x) + sin(p.z * 3.7 + p.y * 1.9) * sin(p.x * 3.3 + 1.7)); }
    void main() {
      // all cubes are about one size, a little coarser than the voxels of things
      float cell = 0.07 + 0.042 * uR, t = uAge, s = 0.0, heat = 0.0, warm = 0.0;
      vec3 p = vec3(0.0), n = vec3(0.0, 1.0, 0.0);
      if (aWhat.x < 1.5) {
        // puffs: cubes on the skin of a ball that grows, rises and thins out
        bool cap = aWhat.x > 0.5, core = aWhat.z < 0.0;
        vec4 r = rnd(aWhat.y * 3.17 + 1.0), q = rnd(aWhat.y * 5.31 + 9.0);
        float open = 1.0 - exp(-t * 9.0), late, end;
        vec3 dir = ball(vec2(r.x, r.y)), c;
        float size;
        if (cap) {
          float climb = 0.3 + 0.7 * pow((aWhat.y - ${BODY}.0) / ${CAP}.0, 0.6);
          float up = 1.0 - exp(-t * 1.7);
          c = vec3(dir.x, 0.0, dir.z) * (0.16 + 0.46 * r.z * climb) * (0.5 + 0.5 * open + 0.35 * up);
          c.y = 0.4 + 0.3 * open + climb * (0.42 * open + 0.85 * up) + 0.22 * dir.y * open;
          size = (0.27 + 0.2 * q.x) * (0.35 + 0.65 * open) * (0.75 + 0.35 * climb + 0.25 * up);
          late = 0.55 + 0.45 * climb; end = 1.5 + 0.7 * climb + 0.3 * q.y;
        } else {
          dir.y = abs(dir.y);
          c = dir * vec3(0.72, 0.62, 0.72) * (0.45 + 0.55 * r.z) * (0.2 + 0.8 * open) + vec3(0.0, 0.12 + 0.2 * t, 0.0);
          size = (0.36 + 0.24 * q.x) * (0.3 + 0.7 * open) * (1.0 + 0.12 * t);
          late = 0.4 + 0.25 * q.y; end = 1.5 + 0.9 * q.z;
        }
        n = core ? vec3(0.0, 1.0, 0.0) : ball(vec2(aWhat.z, aWhat.w));
        float bump = lumps(n * 3.4 + r.xyz * 20.0 + vec3(0.0, -t * 1.6, 0.0));
        float gone = smoothstep(end - 1.1, end, t + 0.5 * (aSeed.x - 0.5));
        p = c * uR;
        if (!core) p += n * size * uR * (0.72 + 0.5 * bump + 0.1 * aSeed.y + 0.25 * gone);
        s = core ? (uTop < 1e5 ? 0.0 : 1.0) * size * uR * 0.6 * smoothstep(0.55, 0.0, gone) * smoothstep(end - 0.5, end - 1.2, t) : cell * (0.85 + 0.35 * aSeed.z) * (1.0 - gone);
        // it cools from the outside, in patches; the upper part burns longest
        heat = 1.08 - 0.68 * t / late + 0.4 * exp(-t * 16.0) + (bump - 0.5) * 1.5 - (n.y > 0.0 ? 0.0 : 0.12) - (core ? 0.6 : 0.0) + 0.1 * (aSeed.w - 0.5);
        warm = 1.0 - smoothstep(0.2, 1.5, t);
      } else if (aWhat.x < 2.5) {
        // trails: a cube stays where the burning piece was when it dropped it
        vec4 v = uTrail[int(aWhat.y)];
        float all = min(v.w + 0.12, 1.7), born = 0.03 + all * pow(aWhat.z, 1.35), old = t - born, fly = min(born, v.w), k = (1.0 - exp(-${DRAG} * fly)) / ${DRAG};
        if (old >= 0.0) {
          p = v.xyz * k; p.y -= ${FALL.toFixed(1)} / ${DRAG} * (fly - k);
          n = ball(aSeed.xy);
          float fat = uR * (0.045 + 0.085 * (1.0 - exp(-old * 3.0))) * (0.75 + 0.5 * fract(aWhat.y * 0.37)), end = 0.75 + 0.75 * aSeed.z, gone = smoothstep(end * 0.45, end, old);
          p += n * fat * (0.5 + 0.8 * aSeed.w);
          p.y += 0.14 * old * uR * 0.5;
          s = cell * (0.55 + 0.35 * aSeed.w) * min(1.0, 0.6 + old * 2.0) * (1.0 - gone);
          heat = 1.0 - old * (1.3 + 0.9 * aSeed.z) - 0.35 * smoothstep(0.7, 1.7, born) + 0.6 * (lumps(p * 5.0 / uR + aWhat.y) - 0.5);
        }
      } else {
        // dust along the ground, with a rolling edge
        float a = aWhat.z * float(${RAYS}), rim = step(0.36, aSeed.x), front = 0.2 + 0.8 * (1.0 - exp(-t * 4.2));
        vec4 h = mix(uRing[int(a)], uRing[int(mod(a + 1.0, float(${RAYS})))], fract(a));
        float turn = a / float(${RAYS}) * 6.2831853, wave = 0.86 + 0.14 * sin(turn * 5.0 + uSeed) * sin(turn * 3.0 - uSeed * 2.0);
        float far = front * wave * (rim > 0.5 ? 1.0 : 0.3 + 0.65 * aSeed.y);
        far = min(far, h.w); // walls stop it
        float thick = uR * (rim > 0.5 ? 0.11 + 0.09 * front : 0.07) * (0.7 + 0.6 * lumps(vec3(turn * 7.0, uSeed, turn * 4.0)));
        n = ball(vec2(aWhat.w, aSeed.z));
        float high = far < 0.5 ? mix(h.x, h.y, far * 2.0) : mix(h.y, h.z, far * 2.0 - 1.0);
        p = vec3(cos(turn), 0.0, sin(turn)) * far * uR * 2.1 + n * thick;
        p.y = high + thick * 0.55 + n.y * thick * 0.8;
        float end = 0.85 + 0.7 * aSeed.w, gone = smoothstep(end * 0.5, end, t);
        s = cell * (0.6 + 0.4 * aSeed.y) * (1.0 - gone);
        heat = 0.95 * smoothstep(0.62, 0.85, lumps(vec3(turn * 3.0 + uSeed, turn * 5.0, uSeed))) * (1.0 - t * 1.4) + 0.5 * (1.0 - smoothstep(0.0, 0.16, t));
        warm = 0.5 * (1.0 - smoothstep(0.1, 0.8, t));
      }
      p.xz += uWind.xz * 0.05 * t * max(p.y, 0.0);
      if (uTop < 1e5) {
        // in a tunnel: the walls hold it, so it goes along
        float a = fract(atan(p.z, p.x) / 6.2831853) * float(${RAYS});
        if (aWhat.x < 1.5) p.xz *= 1.45;
        float room = mix(uRing[int(a)].w, uRing[int(mod(a + 1.0, float(${RAYS})))].w, fract(a)) * uR * 2.1 + 0.2, far = length(p.xz);
        if (far > room) p.xz *= room * (0.75 + 0.25 * aSeed.x) / far;
      }
      vec3 at = p + (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
      if (aWhat.x < 1.5) at.y = max(at.y, uFloor + s * 0.3);
      if (at.y > uTop - 0.5) at.y = min(at.y, uTop - s * 0.5 - 0.45 * aSeed.y);
      vec3 face = mix(vec3(-1.0), vec3(1.0), step(at, cameraPosition));
      // light: from above and one side, soft, as on the ball and not on the cube
      vec3 N = normalize(n * 1.4 + normal * face);
      float sun = 0.5 + 0.5 * dot(N, vec3(0.42, 0.82, 0.39));
      vec3 smoke = mix(vec3(0.035, 0.035, 0.06), vec3(0.34, 0.31, 0.295), sun * sun) * (0.85 + 0.3 * aSeed.y) * (0.12 + uLit) + vec3(0.3, 0.05, 0.015) * warm * (1.0 - sun * 0.6);
      vec3 c = mix(smoke, vec3(0.62, 0.055, 0.02) * (0.7 + 0.5 * sun), smoothstep(0.14, 0.36, heat));
      c = mix(c, vec3(1.45, 0.24, 0.06) * (0.75 + 0.35 * sun), smoothstep(0.36, 0.62, heat));
      c = mix(c, vec3(2.0, 0.72, 0.09), smoothstep(0.62, 0.92, heat));
      vColor = mix(c, vec3(2.9, 1.9, 0.4), smoothstep(0.95, 1.45, heat));
      if (s < 0.004) gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
      else gl_Position = projectionMatrix * viewMatrix * vec4(at + position * face * s, 1.0);
    }`,
  fragmentShader: 'varying vec3 vColor; void main() { gl_FragColor = vec4(vColor, 1.0);\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n}',
};

interface Blast {
  mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  age: number;
}

export class Blasts {
  private readonly pool: Blast[] = [];
  private readonly total: number;
  private frame = 1 / 60; // seconds a frame takes, on average

  constructor(scene: THREE.Scene) {
    const cubes = swarm();
    this.total = cubes.instanceCount;
    for (let i = 0; i < POOL; i++) {
      // the cubes are the same for all, only their number differs
      const g = new THREE.InstancedBufferGeometry();
      g.setIndex(cubes.index);
      for (const k of Object.keys(cubes.attributes)) g.setAttribute(k, cubes.attributes[k]);
      const mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({
        ...shader, side: THREE.DoubleSide,
        uniforms: {
          uWind: fireAir.uWind, uLit: fireAir.uLit, uAge: { value: 0 }, uR: { value: 1 }, uSeed: { value: 0 }, uFloor: { value: 0 }, uTop: { value: 1e6 },
          uTrail: { value: Array.from({ length: TRAILS }, () => new THREE.Vector4()) }, uRing: { value: Array.from({ length: RAYS }, () => new THREE.Vector4()) },
        },
      }));
      mesh.frustumCulled = false;
      // each is drawn once, too small to see: the shader is ready before the first grenade. All of them, as one that is first drawn later would get a new shader for the lights there are then
      g.instanceCount = 1;
      mesh.material.uniforms.uAge.value = LIFE;
      scene.add(mesh);
      this.pool.push({ mesh, age: LIFE - 0.5 });
    }
  }

  get active(): number {
    return this.pool.filter((b) => b.mesh.visible).length;
  }

  /** `radius` is that of the fireball, metres; `top` tells what stands at a place, also walls. */
  fire(pos: THREE.Vector3, radius: number, land: Land, top: (x: number, z: number, y: number) => number) {
    const b = this.pool.reduce((a, c) => (c.age > a.age ? c : a)), u = b.mesh.material.uniforms, floor = land.under(pos.x, pos.z, pos.y);
    const y = Math.max(floor + 0.1, Math.min(pos.y, floor + radius * 0.4));
    if (pos.y > floor + radius) b.mesh.position.copy(pos); // in the air
    else b.mesh.position.set(pos.x, y, pos.z);
    const at = b.mesh.position;
    b.age = 0;
    b.mesh.visible = true;
    // many at once, or a slow computer (below 50 frames per second): fewer cubes each
    const slow = THREE.MathUtils.clamp(0.02 / this.frame, 0.4, 1);
    b.mesh.geometry.instanceCount = Math.round(this.total * Math.max(0.3, slow * THREE.MathUtils.clamp(1.25 - 0.13 * this.active, 0.4, 1)));
    u.uAge.value = 0;
    u.uR.value = radius;
    u.uSeed.value = Math.random() * 6.28;
    u.uFloor.value = floor;
    const roof = land.hollow ? land.ceiling(at.x, at.z, 0.1, at.y) : Infinity;
    u.uTop.value = Number.isFinite(roof) ? roof : 1e6;

    // where each burning piece flies, and when it lands
    const start = Math.random() * 6.28;
    (u.uTrail.value as THREE.Vector4[]).forEach((v, i) => {
      const a = start + i * 2.39996, up = 0.12 + 0.95 * Math.random() ** 1.3, sp = radius * (3.6 + 3.4 * Math.random()) * (1 - 0.25 * up);
      v.set(Math.cos(a) * Math.cos(up) * sp, Math.sin(up) * sp + 1.2, Math.sin(a) * Math.cos(up) * sp, 1.7);
      for (let t = 0.06; t < 1.7; t += 0.06) {
        const k = (1 - Math.exp(-DRAG * t)) / DRAG, h = at.y + v.y * k - (FALL / DRAG) * (t - k);
        // out of its own crater first
        if (t < 0.25 && !Number.isFinite(roof)) continue;
        if (h > top(at.x + v.x * k, at.z + v.z * k, h + 0.1) + 0.05 && h < u.uTop.value) continue;
        v.w = t;
        break;
      }
    });
    // the ground under the ring: its height at three distances, and where a wall stops it
    (u.uRing.value as THREE.Vector4[]).forEach((v, i) => {
      const a = (i / RAYS) * Math.PI * 2, h = [floor, floor, floor];
      let stop = 1, last = floor;
      for (let k = 1; k <= 6; k++) {
        const d = (k / 6) * radius * 2.1, climb = k < 5 && !Number.isFinite(roof) ? 1.3 : 0.6; // out of the crater
        const g = top(at.x + Math.cos(a) * d, at.z + Math.sin(a) * d, last + climb);
        if (g > last + climb) {
          stop = Math.max(0.05, (k - 0.6) / 6);
          break;
        }
        last = Math.max(g, last - 0.9);
        if (k === 3) h[1] = last;
        h[2] = last;
        if (k < 3) h[1] = last;
      }
      v.set(h[0] - at.y, h[1] - at.y, h[2] - at.y, at.y - floor > radius ? 0 : stop);
    });
  }

  update(dt: number) {
    this.frame += (dt - this.frame) * Math.min(1, dt * 1.5);
    for (const b of this.pool) {
      if (!b.mesh.visible) continue;
      b.age += dt;
      b.mesh.material.uniforms.uAge.value = b.age;
      if (b.age > LIFE) b.mesh.visible = false;
    }
  }

  clear() {
    for (const b of this.pool) if (b.age < LIFE - 0.6) {
      b.age = LIFE;
      b.mesh.visible = false;
    }
  }
}

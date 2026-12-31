import * as THREE from 'three';

/**
 * Many small things that the graphics card moves: the processor only says where each one starts and which way it goes, and again when that
 * changes, for instance when it hits the ground. In between the shader works out where it is. Each has 16 numbers, whose meaning is up to who uses it.
 */
const EACH = 16;

export class Swarm {
  readonly mesh: THREE.InstancedMesh;
  readonly d: Float32Array;
  readonly col: Float32Array;
  n = 0;
  private readonly data: THREE.InstancedInterleavedBuffer;
  private readonly now = { value: 0 };
  private readonly fresh = new Set<number>();
  private painted = false;
  private warm = 90; // frames in which one is drawn that is too small to see, so that the graphics card has the shaders before they are needed

  /** `code` defines `vec3 turned(vec3 v)`, which turns and sizes a corner or a normal (length 1 again afterwards), and `vec3 placed()`, where it is. */
  constructor(scene: THREE.Scene, shape: THREE.BufferGeometry, readonly most: number, code: string, key: string) {
    this.data = new THREE.InstancedInterleavedBuffer((this.d = new Float32Array(most * EACH)), EACH);
    this.data.setUsage(THREE.DynamicDrawUsage);
    ['aOne', 'aTwo', 'aThree', 'aFour'].forEach((name, i) => shape.setAttribute(name, new THREE.InterleavedBufferAttribute(this.data, 4, 4 * i)));
    const moved = <T extends THREE.Material>(m: T): T => {
      const own = m.onBeforeCompile; // the lighting adds textures of its own there, see light.ts: without them nothing is drawn
      m.onBeforeCompile = (s, r) => {
        own.call(m, s, r);
        s.uniforms.uNow = this.now;
        s.vertexShader = `uniform float uNow; attribute vec4 aOne, aTwo, aThree, aFour;\n${code}\n${s.vertexShader}`
          .replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\nobjectNormal = turned(objectNormal);')
          .replace('#include <begin_vertex>', '#include <begin_vertex>\ntransformed = turned(transformed) * sized() + placed();');
      };
      m.customProgramCacheKey = () => `swarm-${key}`;
      return m;
    };
    const mesh = (this.mesh = new THREE.InstancedMesh(shape, moved(new THREE.MeshLambertMaterial()), most));
    for (let i = 0; i < most; i++) mesh.instanceMatrix.array.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], 16 * i);
    mesh.instanceColor = new THREE.InstancedBufferAttribute((this.col = new Float32Array(most * 3)), 3);
    mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
    mesh.customDepthMaterial = moved(new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking }));
    mesh.customDistanceMaterial = moved(new THREE.MeshDistanceMaterial());
    mesh.count = 0;
    mesh.visible = mesh.frustumCulled = false;
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.userData.alive = true; // its shadows always have to be drawn anew
    scene.add(mesh);
  }

  /** Something about number i changed. */
  touch(i: number) {
    this.fresh.add(i);
  }
  paint(i: number, r: number, g: number, b: number) {
    this.col[3 * i] = r;
    this.col[3 * i + 1] = g;
    this.col[3 * i + 2] = b;
    this.painted = true;
    this.fresh.add(i);
  }
  /** Number i is gone: the last one takes its place. */
  remove(i: number) {
    const last = --this.n;
    this.fresh.delete(last);
    if (i === last) return;
    this.d.copyWithin(i * EACH, last * EACH, (last + 1) * EACH);
    this.col.copyWithin(i * 3, last * 3, last * 3 + 3);
    this.painted = true;
    this.fresh.add(i);
  }

  /** Sends what changed to the graphics card. `now`: seconds, on the clock of the numbers. */
  send(now: number) {
    const { mesh, fresh, data } = this, color = mesh.instanceColor!;
    this.now.value = now;
    mesh.count = this.n;
    mesh.visible = this.n > 0;
    if (!fresh.size) return;
    data.clearUpdateRanges();
    color.clearUpdateRanges();
    const range = (from: number, n: number) => {
      data.addUpdateRange(from * EACH, n * EACH);
      if (this.painted) color.addUpdateRange(from * 3, n * 3);
    };
    if (fresh.size > 24) {
      let lo = Infinity, hi = 0;
      for (const i of fresh) {
        if (i < lo) lo = i;
        if (i > hi) hi = i;
      }
      range(lo, hi - lo + 1);
    } else for (const i of fresh) range(i, 1);
    data.needsUpdate = true;
    if (this.painted) color.needsUpdate = true;
    fresh.clear();
    this.painted = false;
  }

  /** Call instead when there are none. */
  rest() {
    const { mesh } = this;
    if (this.warm > 0 && this.warm-- === 90) this.d.fill(0, 0, EACH);
    mesh.count = Number(this.warm > 0);
    mesh.visible = this.warm > 0;
    if (this.fresh.size) this.fresh.clear();
  }
  clear() {
    this.n = 0;
    this.warm = 90;
    this.fresh.clear();
    this.rest();
    this.data.clearUpdateRanges();
    this.data.addUpdateRange(0, EACH);
    this.data.needsUpdate = true;
  }
}

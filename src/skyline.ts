import * as THREE from 'three';
import type { Flow } from './flow';
import { bounced } from './light';

/** Height of the topmost surface everywhere: where rain and snow land, and what they cover. */
export class Skyline {
  static readonly CELL = 0.25;
  n = 0;
  half = 0;
  data = new Float32Array(0);
  private tex: THREE.DataTexture | null = null;

  /** `ground` gives the height of the ground; `tops` calls back for every other surface. */
  build(half: number, ground: (x: number, z: number) => number, tops: { box: THREE.Box3; top?: (x: number, z: number) => number }[], flow: Flow) {
    const c = Skyline.CELL, n = Math.ceil((2 * half) / c);
    if (n !== this.n || !this.tex) {
      this.tex?.dispose();
      this.data = new Float32Array(n * n);
      this.tex = new THREE.DataTexture(this.data, n, n, THREE.RedFormat, THREE.FloatType);
    }
    this.n = n;
    this.half = half;
    const at = (i: number) => (i + 0.5) * c - half, index = (v: number) => Math.min(n - 1, Math.max(0, Math.floor((v + half) / c)));
    for (let z = 0; z < n; z++) for (let x = 0; x < n; x++) this.data[x + n * z] = ground(at(x), at(z));
    for (const { box, top } of tops)
      for (let z = index(box.min.z + 0.01); z <= index(box.max.z - 0.01); z++)
        for (let x = index(box.min.x + 0.01); x <= index(box.max.x - 0.01); x++) {
          const h = top ? top(at(x), at(z)) : box.max.y, i = x + n * z;
          if (h > this.data[i]) this.data[i] = h;
        }
    // a bit above water, so nothing lies on the ground under it
    flow.surfaces((x, z, y) => {
      const i = index(x) + n * index(z);
      if (y > this.data[i]) this.data[i] = y + 0.32;
    });
    this.tex.needsUpdate = true;
    bounced.uSky.value = this.tex;
    bounced.uSkyK.value.set(half, n);
  }

  at(x: number, z: number): number {
    const ix = Math.floor((x + this.half) / Skyline.CELL), iz = Math.floor((z + this.half) / Skyline.CELL);
    return ix < 0 || iz < 0 || ix >= this.n || iz >= this.n ? 0 : this.data[ix + this.n * iz];
  }
}

/** For shaders: the height at a place. */
export const SKYLINE = /* glsl */ `
  uniform sampler2D uSky; uniform vec2 uSkyK;
  float skyAt(vec2 p) {
    ivec2 i = ivec2(floor((p + uSkyK.x) / ${Skyline.CELL}));
    return i.x < 0 || i.y < 0 || i.x >= int(uSkyK.y) || i.y >= int(uSkyK.y) ? 0.0 : texelFetch(uSky, i, 0).r;
  }`;

import * as THREE from 'three';
import { cut, cutaway, isSolid } from './cutaway';
import { drawn } from './indoors';
import { treeDepth, treeMat } from './tree';

const SMALL = 0.02; // things that look smaller than this (radius : distance) hide too little
const depthOnly = () => new THREE.MeshBasicMaterial({ colorWrite: false, fog: false, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });

/**
 * Finds out what is in front before anything is lit: ground, houses, walls and other massive things
 * are first drawn without colour, only how far away they are. When the scene is drawn after that, the
 * graphics card skips all that lies behind them, so no light is worked out for what nobody sees.
 * That depth is a little too far, so what is seen is always in front of it, whichever shader draws it.
 */
export class DepthFirst {
  /** Off: to compare. */
  on = true;
  private armed = false;
  private readonly flat = cutaway(depthOnly(), 'depth', cut, true);
  private readonly tree = treeDepth(depthOnly()); // most of a crown is behind other leaves of it
  /** three.js draws this first of all; it shows nothing itself. */
  private readonly first = new THREE.Mesh(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array(9), 3)), this.flat);

  constructor(private readonly renderer: THREE.WebGLRenderer) {
    this.first.frustumCulled = false;
    this.first.renderOrder = -1e9;
    this.first.onBeforeRender = (_, scene, camera) => this.armed && this.draw(scene as THREE.Scene, camera);
  }

  /** Draws the scene. */
  render(scene: THREE.Scene, camera: THREE.Camera) {
    if (this.first.parent !== scene) scene.add(this.first);
    this.armed = this.on;
    this.renderer.render(scene, camera);
    this.armed = false;
  }

  private draw(scene: THREE.Scene, camera: THREE.Camera) {
    const { flat, tree, renderer: r } = this, eye = new THREE.Vector3().setFromMatrixPosition(camera.matrixWorld), mid = new THREE.Vector3();
    for (const m of [flat, tree]) m.onBeforeRender(r, scene, camera, this.first.geometry, this.first, null as unknown as THREE.Group);
    // what three.js is about to draw: only what is in view, the nearest first
    for (const { object: o, material, geometry } of r.renderLists.get(scene, 0).opaque) {
      const by = isSolid(material) ? flat : material === treeMat ? tree : null;
      if (!geometry || !by || o === this.first || (o as THREE.InstancedMesh).isInstancedMesh || !o.layers.test(camera.layers)) continue;
      if (!geometry.boundingSphere) geometry.computeBoundingSphere();
      const { center, radius } = geometry.boundingSphere!, away = mid.copy(center).applyMatrix4(o.matrixWorld).distanceTo(eye);
      if (radius * o.matrixWorld.getMaxScaleOnAxis() < SMALL * away) continue;
      o.modelViewMatrix.multiplyMatrices(camera.matrixWorldInverse, o.matrixWorld);
      drawn(o, r, scene, camera, geometry, by, () => r.renderBufferDirect(camera, scene, geometry, by, o as THREE.Mesh, null as unknown as THREE.Group));
    }
  }
}

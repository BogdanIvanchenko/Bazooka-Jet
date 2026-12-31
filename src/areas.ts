import * as THREE from 'three';

const SIZE = 32; // metres
const SHADE = 45; // metres behind what the camera can see from which shadows still reach into the picture
const IDLE = 20000; // ms until the graphics card forgets what is in an area that one is far away from

interface Area { group: THREE.Group; x: number; z: number; high: number; since: number; asleep: boolean }

/**
 * Everything in the level by where it is. Areas that are farther away than one can see are skipped as a whole, by all that goes through the scene:
 * drawing, shadows, simpler versions. After a while the graphics card also lets go of their meshes, and gets them again when one comes back.
 */
export class Areas {
  private readonly all = new Map<string, Area>();
  constructor(private readonly root: THREE.Object3D) {}

  add(m: THREE.Mesh, x: number, z: number) {
    const a = Math.floor(x / SIZE), b = Math.floor(z / SIZE), key = `${a},${b}`;
    let c = this.all.get(key);
    if (!c) {
      this.all.set(key, (c = { group: new THREE.Group(), x: (a + 0.5) * SIZE, z: (b + 0.5) * SIZE, high: SIZE / 2, since: 0, asleep: false }));
      this.root.add(c.group);
    }
    c.group.add(m);
    // large things reach out of it
    const g = (m as THREE.InstancedMesh).isInstancedMesh ? (m as unknown as THREE.InstancedMesh) : m.geometry, s = g.boundingSphere;
    if (s) c.high = Math.max(c.high, Math.max(Math.abs(m.position.x + s.center.x - c.x), Math.abs(m.position.z + s.center.z - c.z)) + s.radius);
  }

  /** Call before drawing. `far`: how far the camera sees, metres. */
  update(eye: THREE.Vector3, far: number) {
    const now = performance.now();
    let tired = false;
    for (const c of this.all.values()) {
      const on = Math.hypot(Math.max(0, Math.abs(eye.x - c.x) - c.high), Math.max(0, Math.abs(eye.z - c.z) - c.high)) < far + SHADE;
      if (on) c.asleep = false;
      else if (c.group.visible) c.since = now;
      else if (!c.asleep && now - c.since > IDLE) tired = true;
      c.group.visible = on;
    }
    if (tired) this.rest(now);
  }

  private rest(now: number) {
    const used = new Set<THREE.BufferGeometry>(), look = (c: Area, run: (g: THREE.BufferGeometry) => void) => c.group.traverse((o) => (o as THREE.Mesh).isMesh && run((o as THREE.Mesh).geometry));
    for (const c of this.all.values()) if (c.group.visible) look(c, (g) => used.add(g));
    for (const c of this.all.values()) {
      if (c.group.visible || c.asleep || now - c.since <= IDLE) continue;
      c.asleep = true;
      look(c, (g) => used.has(g) || g.dispose()); // its numbers stay in memory, and three.js uploads them again when they are needed
    }
  }

  *meshes(): Generator<THREE.Mesh> {
    for (const c of this.all.values()) yield* c.group.children as THREE.Mesh[];
  }
  clear() {
    for (const c of this.all.values()) {
      c.group.clear();
      c.group.removeFromParent();
    }
    this.all.clear();
  }
}

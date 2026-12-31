import * as THREE from 'three';
import { fading } from './cutaway';
import { unpack } from './jobs';
import { knowSimple, type VoxelPiece } from './piece';
import { crew } from './pool';
import { LOOK } from './quality';
import { Maker } from './simpler';

/**
 * Simpler versions of trees, houses and vehicles that are far away: made of voxels that are two and four
 * times as large. Other processor cores make them, see simpler.ts. Only what is drawn
 * changes. Bullets, players and everything else always meet the real voxels.
 */

const CALM = 700; // ms after the last hit until they are made again. It is drawn in full until then
const FADE = 350; // ms from one version to another
const SLOTS = 10; // so many can fade at once
const BACK = 1.2; // so much closer it must be to get its details back, so that it doesn't go to and fro

interface Item {
  p: VoxelPiece;
  base: THREE.Material;
  level: number; // what is drawn: 0 all voxels, 1 and 2 the simpler ones
  made: THREE.BufferGeometry[] | null; // these, once there are any
  own: boolean; // nobody else uses them
  as: number; // how many voxels were gone in them
  seen: number; // how many when it was looked at last
  far: THREE.Mesh | null; // draws them
  old: THREE.Mesh | null; // while it changes from one of these to the other
  slot: Slot | null;
  from: number;
  since: number; // ms: when it began to change to another version, or was hit
}
interface Slot {
  come: { value: number };
  go: { value: number };
  mats: Map<THREE.Material, [THREE.Material, THREE.Material]>;
  used: boolean;
}

export class Details {
  /** Off: everything is drawn in full, to compare. */
  on = true;
  private readonly items: Item[] = [];
  private readonly slots: Slot[] = Array.from({ length: SLOTS }, () => ({ come: { value: 1 }, go: { value: -1 }, mats: new Map(), used: false }));
  private readonly asked = new Set<Uint32Array>(); // the voxels of those that are being made
  private readonly view = new THREE.Frustum();
  private readonly m = new THREE.Matrix4();

  /** `fresh`: it may be about to move or change again, so it is drawn in full for a moment. */
  add(p: VoxelPiece, fresh = false) {
    this.items.push({ p, base: p.mesh!.material as THREE.Material, level: 0, made: null, own: false, as: 0, seen: 0, far: null, old: null, slot: null, from: 0, since: fresh ? performance.now() : -CALM });
  }
  /** All of it is drawn again. */
  remove(p: VoxelPiece) {
    const at = this.items.findIndex((i) => i.p === p);
    if (at < 0) return;
    const [i] = this.items.splice(at, 1);
    this.show(i, 0, 0, false);
    this.end(i);
    if (i.own) for (const g of i.made!) g.dispose();
  }

  /** Materials that things fade with, for the graphics card to get ready for. */
  sample(base: THREE.Material): THREE.Material {
    return this.fade(this.slots[0], base)[0];
  }

  clear() {
    for (const i of this.items) {
      this.end(i);
      if (i.own) for (const g of i.made!) g.dispose();
    }
    this.items.length = 0;
  }

  private one = 1; // pixels of a metre that is one metre away
  /** From how many metres on things with voxels of this size are drawn simpler. */
  reach(voxel: number): number {
    return this.on ? (voxel * this.one) / LOOK.far : Infinity;
  }

  /** Call every frame before drawing. `lines`: height of the picture in pixels. `busy` tells which ones aren't drawn as they are now yet. */
  update(camera: THREE.PerspectiveCamera, lines: number, busy: ReadonlySet<VoxelPiece>) {
    const now = performance.now(), eye = camera.position, one = (this.one = lines / (2 * Math.tan(THREE.MathUtils.degToRad(camera.getEffectiveFOV() / 2))));
    this.view.setFromProjectionMatrix(this.m.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    let next: Item | null = null, nearest = Infinity;
    for (const i of this.items) {
      const { p } = i;
      if (!i.slot && p.mesh?.parent?.visible === false) continue; // out of sight, see areas.ts
      if (p.changes !== i.as && i.seen !== p.changes) {
        // it was hit: all of it is drawn until the simpler ones look like that too
        this.show(i, 0, now, false);
        i.seen = p.changes;
        i.since = now;
      }
      if (!p.alive) {
        this.show(i, 0, now, false);
        continue;
      }
      if (i.slot) {
        const t = (now - i.since) / FADE;
        if (t >= 1) this.end(i);
        else {
          i.slot.come.value = t;
          i.slot.go.value = t - 1;
          continue;
        }
      }
      const px = (p.cell.x * one) / Math.max(1, p.box.distanceToPoint(eye)), want = this.on ? this.wish(px, i.level) : 0;
      if (want && (!i.made || i.as !== p.changes)) {
        if (busy.has(p) || p.wait === Infinity || now - i.since < CALM) continue;
        const known = p.changes ? null : p.simple;
        if (known) this.give(i, known, false, 0);
        else if (1 / px < nearest && !this.asked.has(p.fine().cells)) [next, nearest] = [i, 1 / px];
        continue;
      }
      if (want !== i.level) this.show(i, want, now, this.view.intersectsBox(p.box));
    }
    if (next && crew.free) this.ask(next);
  }

  /** Draws something with a simpler version of all that is farther than `near` metres. */
  simpler(eye: THREE.Vector3, near: number, draw: () => void) {
    const back: [THREE.Mesh, THREE.BufferGeometry][] = [];
    if (this.on) for (const i of this.items) {
      const m = i.p.mesh!;
      if (i.level || i.slot || !i.made || i.as !== i.p.changes || !m.visible || m.children.length || !m.parent!.visible || i.p.box.distanceToPoint(eye) < near) continue;
      back.push([m, m.geometry]);
      m.geometry = i.made[0];
    }
    draw();
    for (const [m, g] of back) m.geometry = g;
  }

  /** Makes the simpler versions of everything ahead of time, until then (performance.now()). True once all are there. */
  prepare(until: number): boolean {
    for (const i of this.items) {
      const { p } = i;
      if (i.made || p.changes || !p.alive || p.wait === Infinity) continue;
      if (performance.now() > until) return false;
      if (!p.simple) {
        const maker = new Maker(p.fine());
        while (!maker.work(Infinity));
        p.simple = maker.made.map((g) => p.dress(g));
      }
      this.give(i, p.simple, false, 0);
    }
    return true;
  }

  private wish(px: number, level: number): number {
    const far = LOOK.far, two = far / 2;
    if (level === 2) return px < two * BACK ? 2 : px < far * BACK ? 1 : 0;
    return px < two ? 2 : px < (level ? far * BACK : far) ? 1 : 0;
  }

  /** Has the simpler versions of one made. It takes a few frames. If that fails it stays as it is, and isn't tried again. */
  private async ask(i: Item) {
    const { p } = i, { changes } = p, fine = p.fine();
    this.asked.add(fine.cells);
    const made = (await crew.run({ do: 'simpler', fine })).map((m) => p.dress(unpack(m)));
    this.asked.delete(fine.cells);
    if (!changes) knowSimple(fine.cells, made); // for all of the same model
    else if (p.changes === changes && p.alive && this.items.includes(i)) this.give(i, made, true, changes);
  }

  private give(i: Item, made: THREE.BufferGeometry[], own: boolean, changes: number) {
    if (i.own) for (const g of i.made!) g.dispose();
    Object.assign(i, { made, own, as: changes, seen: changes });
  }

  /** Draws another version from now on; `soft`: one fades into the other. */
  private show(i: Item, level: number, now: number, soft: boolean) {
    if (i.level === level && !i.slot) return;
    const slot = soft ? this.slots.find((s) => !s.used) : null;
    if (soft && !slot) return; // the next time
    this.end(i);
    if (i.level === level) return;
    const fine = i.p.mesh!, before = i.level ? i.far! : fine;
    let after = fine;
    if (level) {
      after = new THREE.Mesh(i.made![level - 1], i.base);
      after.position.copy(fine.position);
      after.castShadow = after.receiveShadow = true;
      after.customDepthMaterial = fine.customDepthMaterial;
      fine.parent!.add(after);
    }
    i.from = i.level;
    i.level = level;
    i.old = i.from ? before : null;
    i.far = level ? after : null;
    after.visible = i.p.alive;
    if (!slot) return this.end(i);
    slot.used = true;
    i.slot = slot;
    i.since = now;
    slot.come.value = 0;
    slot.go.value = -1;
    const [come, go] = this.fade(slot, i.base);
    this.paint(after, come);
    this.paint(before, go);
    after.castShadow = false;
  }

  /** Only one version is there from now on. */
  private end(i: Item) {
    const fine = i.p.mesh!;
    if (i.slot) {
      i.slot.used = false;
      i.slot = null;
      this.paint(fine, i.base);
      if (i.far) this.paint(i.far, i.base);
      (i.far ?? fine).castShadow = true;
    }
    i.old?.removeFromParent();
    i.old = null;
    fine.visible = !i.level && i.p.alive;
  }

  private paint(m: THREE.Mesh, mat: THREE.Material) {
    m.material = mat;
    for (const c of m.children) (c as THREE.Mesh).material = mat;
  }

  private fade(s: Slot, base: THREE.Material) {
    let m = s.mats.get(base);
    if (!m) s.mats.set(base, (m = [fading(base, s.come), fading(base, s.go)]));
    return m;
  }
}
